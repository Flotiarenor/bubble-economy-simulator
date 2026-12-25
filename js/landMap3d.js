(function (G) {
  'use strict';

  // Full-3D Greater Tokyo & Yokohama land map (v10 architecture):
  // - True vector base (water, green, roads, railways) via 2D Int16 quantized indexed geometry.
  // - 2.15M buildings: 200-archetype GPU InstancedMesh (2.41M matrices) + skyline + exact fallback.
  // - 60 individually colored & raycast-pickable 3D parcel building groups with dFdx/dFdy facet shading
  //   and clean Arknights-style floating callouts.
  // - Loads via classic lazy <script> bundles (lib/three-bundle.js + img/map3d/v10-*.js) so both
  //   direct file:// double-click launch and http:// dev/preview work seamlessly.
  var state = {
    initialized: false,
    loading: false,
    failedReason: null,
    hostEl: null,
    overlayEl: null,
    THREE: null,
    renderer: null,
    scene: null,
    camera: null,
    controls: null,
    manifest: null,
    parcelMeshes: {},
    parcelMeshList: [],
    pinEls: {},
    pinVisible: {},
    pinZ: {},
    pinXY: {},
    landById: {},
    selectedId: null,
    hoveredId: null,
    onSelect: null,
    rafId: 0,
    inRenderLoop: false,
    active: false,
    needsRender: false,
    interacting: false,
    idleFrames: 0,
    lastCamSig: '',
    lastHoverTs: 0,
    viewportW: 800,
    viewportH: 520,
    resizeObserver: null,
    pointerDownPos: null
  };

  var CENTER_LON = 139.6347974;
  var CENTER_LAT = 35.57542345;
  var M_PER_DEG_LAT = 111320;
  var M_PER_DEG_LON = 111320 * Math.cos(35.575 * Math.PI / 180);

  function lonLatToWorld(lon, lat) {
    return {
      x: (lon - CENTER_LON) * M_PER_DEG_LON,
      z: -(lat - CENTER_LAT) * M_PER_DEG_LAT
    };
  }

  var PRESET_COORDS = {
    full:       { lon: 139.655, lat: 35.585, dx: 0,    dy: 26000, dz: 24000 },
    marunouchi: { lon: 139.765, lat: 35.678, dx: -520, dy: 1150,  dz: 1550 },
    shinjuku:   { lon: 139.696, lat: 35.691, dx: -480, dy: 1050,  dz: 1450 },
    bay:        { lon: 139.768, lat: 35.642, dx: -800, dy: 2200,  dz: 2900 },
    west:       { lon: 139.648, lat: 35.632, dx: -700, dy: 2400,  dz: 3100 },
    yokohama:   { lon: 139.634, lat: 35.456, dx: -650, dy: 1450,  dz: 1950 }
  };

  var FAR_VISIBLE_IDS = {
    'L-001': 1, 'L-002': 1, 'L-009': 1, 'L-011': 1, 'L-019': 1,
    'L-028': 1, 'L-029': 1, 'L-040': 1, 'L-049': 1, 'L-055': 1, 'L-060': 1
  };

  // Directional 4-tone palettes (roof, wallL, wallM, wallR) for parcel states
  var PARCEL_PALETTES = {
    default:  ['#e7c377', '#c9a35d', '#b58e4e', '#8f6c38'],
    hover:    ['#ffd985', '#e3b968', '#cca254', '#a67f3d'],
    selected: ['#ffea9c', '#f5cb6e', '#deb255', '#b88e3e'],
    owned:    ['#4ee3a6', '#33bd85', '#279e6e', '#1c7853'],
    ownedHov: ['#6bf0b8', '#42d197', '#30b07d', '#228a60'],
    ownedSel: ['#8affcc', '#57e3aa', '#3dc48e', '#2b9c6f']
  };

  var loadedScripts = {};
  function loadScriptOnce(src) {
    if (loadedScripts[src]) return loadedScripts[src];
    loadedScripts[src] = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.onload = function () { resolve(); };
      s.onerror = function () { reject(new Error('无法加载资源脚本：' + src)); };
      document.head.appendChild(s);
    });
    return loadedScripts[src];
  }

  async function decodeB64Gz(b64) {
    var bytes;
    if (typeof Uint8Array.fromBase64 === 'function') {
      bytes = Uint8Array.fromBase64(b64);
    } else {
      var bin = atob(b64);
      var len = bin.length;
      bytes = new Uint8Array(len);
      for (var i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);
    }
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('当前浏览器不支持原生 DecompressionStream(gzip)，请使用 Chrome/Edge 80+ 打开。');
    }
    var ds = new DecompressionStream('gzip');
    return new Response(new Blob([bytes]).stream().pipeThrough(ds)).arrayBuffer();
  }

  function makeFacetMaterial(THREE, pal) {
    return new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      uniforms: {
        uRoof:  { value: new THREE.Color(pal[0]) },
        uWallL: { value: new THREE.Color(pal[1]) },
        uWallM: { value: new THREE.Color(pal[2]) },
        uWallR: { value: new THREE.Color(pal[3]) }
      },
      vertexShader:
        'varying vec3 vWorldPos;\n' +
        'void main(){\n' +
        '  vec4 wp = modelMatrix * vec4(position, 1.0);\n' +
        '  vWorldPos = wp.xyz;\n' +
        '  gl_Position = projectionMatrix * viewMatrix * wp;\n' +
        '}',
      fragmentShader:
        'uniform vec3 uRoof;\n' +
        'uniform vec3 uWallL;\n' +
        'uniform vec3 uWallM;\n' +
        'uniform vec3 uWallR;\n' +
        'varying vec3 vWorldPos;\n' +
        'void main(){\n' +
        '  vec3 n = normalize(cross(dFdx(vWorldPos), dFdy(vWorldPos)));\n' +
        '  if (!gl_FrontFacing) n = -n;\n' +
        '  vec3 col = abs(n.y) > 0.5 ? uRoof : (n.x < -0.25 ? uWallL : (n.x > 0.25 ? uWallR : uWallM));\n' +
        '  gl_FragColor = vec4(col, 1.0);\n' +
        '}'
    });
  }

  function extrudeFootprintRange(THREE, fpBuf, byteStart, byteLength, expectedTris) {
    var dv = new DataView(fpBuf, byteStart, byteLength);
    var pos = new Float32Array(Math.max(9, expectedTris * 9));
    var p = 0, o = 0;
    while (o < byteLength) {
      var header = dv.getUint16(o, true); o += 2;
      var wide = (header & 0x8000) !== 0;
      var n = header & 0x7fff;
      var h = dv.getUint16(o, true) * 0.01; o += 2;
      var x0 = dv.getInt32(o, true); o += 4;
      var z0 = dv.getInt32(o, true); o += 4;
      var xs = new Float32Array(n), zs = new Float32Array(n);
      xs[0] = x0 * 0.01; zs[0] = z0 * 0.01;
      if (wide) {
        for (var i = 1; i < n; i++) {
          xs[i] = (x0 + dv.getInt32(o, true)) * 0.01; o += 4;
          zs[i] = (z0 + dv.getInt32(o, true)) * 0.01; o += 4;
        }
      } else {
        for (var i2 = 1; i2 < n; i2++) {
          xs[i2] = (x0 + dv.getInt16(o, true)) * 0.01; o += 2;
          zs[i2] = (z0 + dv.getInt16(o, true)) * 0.01; o += 2;
        }
      }
      for (var ei = 0; ei < n; ei++) {
        var ej = (ei + 1) % n;
        var ax = xs[ei], az = zs[ei], bx = xs[ej], bz = zs[ej];
        if (Math.hypot(bx - ax, bz - az) < 1e-4) continue;
        pos[p] = ax; pos[p + 1] = 0; pos[p + 2] = az;
        pos[p + 3] = bx; pos[p + 4] = 0; pos[p + 5] = bz;
        pos[p + 6] = bx; pos[p + 7] = h; pos[p + 8] = bz;
        p += 9;
        pos[p] = ax; pos[p + 1] = 0; pos[p + 2] = az;
        pos[p + 3] = bx; pos[p + 4] = h; pos[p + 5] = bz;
        pos[p + 6] = ax; pos[p + 7] = h; pos[p + 8] = az;
        p += 9;
      }
      var contour = new Array(n);
      for (var ci = 0; ci < n; ci++) contour[ci] = new THREE.Vector2(xs[ci], zs[ci]);
      var faces = THREE.ShapeUtils.triangulateShape(contour, []);
      for (var fi = 0; fi < faces.length; fi++) {
        var f = faces[fi];
        pos[p] = xs[f[0]]; pos[p + 1] = h; pos[p + 2] = zs[f[0]];
        pos[p + 3] = xs[f[1]]; pos[p + 4] = h; pos[p + 5] = zs[f[1]];
        pos[p + 6] = xs[f[2]]; pos[p + 7] = h; pos[p + 8] = zs[f[2]];
        p += 9;
      }
    }
    var geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(p === pos.length ? pos : pos.subarray(0, p), 3));
    return geom;
  }

  function formatWan(yen) {
    var wan = Math.round(yen / 10000);
    if (wan >= 10000) {
      return (Math.round((wan / 10000) * 100) / 100) + '亿';
    }
    return String(wan).replace(/\B(?=(\d{3})+(?!\d))/g, ',') + '万';
  }

  function paletteForParcel(id) {
    var info = state.landById[id];
    var owned = !!(info && info.owned);
    var selected = id === state.selectedId;
    var hovered = id === state.hoveredId;
    if (owned) return selected ? PARCEL_PALETTES.ownedSel : (hovered ? PARCEL_PALETTES.ownedHov : PARCEL_PALETTES.owned);
    return selected ? PARCEL_PALETTES.selected : (hovered ? PARCEL_PALETTES.hover : PARCEL_PALETTES.default);
  }

  function applyParcelColors() {
    var ids = Object.keys(state.parcelMeshes);
    for (var i = 0; i < ids.length; i++) {
      var id = ids[i];
      var mesh = state.parcelMeshes[id];
      if (!mesh || !mesh.material || !mesh.material.uniforms) continue;
      var pal = paletteForParcel(id);
      var u = mesh.material.uniforms;
      u.uRoof.value.set(pal[0]);
      u.uWallL.value.set(pal[1]);
      u.uWallM.value.set(pal[2]);
      u.uWallR.value.set(pal[3]);
    }
    requestRender();
  }

  function rebuildPinContent() {
    var ids = Object.keys(state.pinEls);
    for (var i = 0; i < ids.length; i++) {
      var id = ids[i];
      var el = state.pinEls[id];
      var info = state.landById[id];
      if (!el || !info) continue;
      el.classList.toggle('is-owned', !!info.owned);
      el.classList.toggle('is-selected', id === state.selectedId);
      var priceEl = el.querySelector('.map-pin-price');
      if (priceEl) priceEl.textContent = formatWan(info.marketValueYen);
    }
  }

  function updatePinsProjection() {
    if (!state.camera || !state.manifest || !state.hostEl) return;
    var w = state.viewportW;
    var h = state.viewportH;
    if (!w || !h) return;

    var THREE = state.THREE;
    var camPos = state.camera.position;
    var target = state.controls ? state.controls.target : new THREE.Vector3();
    var viewDist = camPos.distanceTo(target);
    var v = new THREE.Vector3();
    var parcels = state.manifest.parcels;

    for (var i = 0; i < parcels.length; i++) {
      var p = parcels[i];
      var el = state.pinEls[p.id];
      if (!el) continue;
      var info = state.landById[p.id];
      if (!info) {
        if (state.pinVisible[p.id] !== false) { el.style.display = 'none'; state.pinVisible[p.id] = false; }
        continue;
      }
      var isSelected = p.id === state.selectedId;
      var isOwned = !!info.owned;
      var showWhenFar = isSelected || isOwned || !!FAR_VISIBLE_IDS[p.id];
      if (viewDist > 12500 && !showWhenFar) {
        if (state.pinVisible[p.id] !== false) { el.style.display = 'none'; state.pinVisible[p.id] = false; }
        continue;
      }

      v.set(p.cx, Math.max(18, (p.topY || 24) + 18), p.cz);
      v.project(state.camera);
      if (v.z > 1 || v.z < -1 || v.x < -1.08 || v.x > 1.08 || v.y < -1.08 || v.y > 1.08) {
        if (state.pinVisible[p.id] !== false) { el.style.display = 'none'; state.pinVisible[p.id] = false; }
        continue;
      }
      var sx = Math.round((v.x * 0.5 + 0.5) * w);
      var sy = Math.round((-v.y * 0.5 + 0.5) * h);
      if (state.pinVisible[p.id] !== true) { el.style.display = ''; state.pinVisible[p.id] = true; }
      var xyKey = sx + ',' + sy;
      if (state.pinXY[p.id] !== xyKey) {
        state.pinXY[p.id] = xyKey;
        el.style.transform = 'translate3d(' + sx + 'px,' + sy + 'px,0) translate(-50%,-100%)';
      }
      var zStr = isSelected ? '30' : (isOwned ? '20' : '10');
      if (state.pinZ[p.id] !== zStr) {
        state.pinZ[p.id] = zStr;
        el.style.zIndex = zStr;
      }
    }
  }

  function stopLoop() {
    if (state.rafId) {
      cancelAnimationFrame(state.rafId);
      state.rafId = 0;
    }
  }

  function requestRender() {
    state.needsRender = true;
    state.idleFrames = 0;
    // Never schedule a second rAF while already inside renderLoop or if one is pending
    if (state.inRenderLoop || !state.active || !state.initialized || state.rafId) return;
    state.rafId = requestAnimationFrame(renderLoop);
  }

  function setActive(active) {
    var next = !!active;
    if (state.active === next) return;
    state.active = next;
    if (!next) {
      stopLoop();
      state.interacting = false;
    } else if (state.initialized) {
      requestRender();
    }
  }

  function renderLoop() {
    state.rafId = 0;
    if (!state.active || !state.renderer || !state.scene || !state.camera) return;
    state.inRenderLoop = true;
    try {
      if (state.controls) state.controls.update();
      var p = state.camera.position;
      var t = state.controls ? state.controls.target : { x: 0, y: 0, z: 0 };
      var sig = Math.round(p.x * 100) + ',' + Math.round(p.y * 100) + ',' + Math.round(p.z * 100)
        + '|' + Math.round(t.x * 100) + ',' + Math.round(t.y * 100) + ',' + Math.round(t.z * 100);
      var moved = sig !== state.lastCamSig;
      state.lastCamSig = sig;

      if (moved || state.needsRender || state.interacting) {
        state.renderer.render(state.scene, state.camera);
        updatePinsProjection();
        state.needsRender = false;
        state.idleFrames = 0;
      } else {
        state.idleFrames++;
      }
    } finally {
      state.inRenderLoop = false;
    }
    // Single-instance rAF guard: stay warm ~2s for smooth damping, then sleep at 0% GPU
    if (!state.rafId && state.active && (state.interacting || moved || state.idleFrames < 120)) {
      state.rafId = requestAnimationFrame(renderLoop);
    }
  }

  function resizeToHost() {
    if (!state.hostEl || !state.renderer || !state.camera) return;
    var w = state.hostEl.clientWidth || 800;
    var h = state.hostEl.clientHeight || 520;
    state.viewportW = w;
    state.viewportH = h;
    state.camera.aspect = w / h;
    state.camera.updateProjectionMatrix();
    state.renderer.setSize(w, h, false);
    requestRender();
  }

  function attachDom(hostEl, overlayEl) {
    state.hostEl = hostEl;
    state.overlayEl = overlayEl;
    if (state.renderer && state.renderer.domElement && hostEl) {
      hostEl.innerHTML = '';
      hostEl.appendChild(state.renderer.domElement);
      resizeToHost();
      if (state.resizeObserver) state.resizeObserver.disconnect();
      if (typeof ResizeObserver !== 'undefined') {
        state.resizeObserver = new ResizeObserver(resizeToHost);
        state.resizeObserver.observe(hostEl);
      }
    }
    if (overlayEl && state.manifest) {
      overlayEl.innerHTML = '';
      var ids = Object.keys(state.pinEls);
      for (var i = 0; i < ids.length; i++) {
        overlayEl.appendChild(state.pinEls[ids[i]]);
      }
      rebuildPinContent();
    }
  }

  function showFallbackBanner(hostEl, msg) {
    if (!hostEl) return;
    hostEl.innerHTML = '<div class="land-3d-fallback">'
      + '<strong>3D 地图加载失败</strong>'
      + '<p>' + msg + '</p>'
      + '<small>右侧 60 地块分区列表与买地/卖地操作仍完全可用。</small>'
      + '</div>';
  }

  function focusParcel(parcelId) {
    if (!state.manifest || !state.camera || !state.controls) return;
    var p = state.manifest.parcels.find(function (item) { return item.id === parcelId; });
    if (!p) return;
    var topY = p.topY || 24;
    state.controls.target.set(p.cx, Math.min(30, topY * 0.35), p.cz);
    state.camera.position.set(p.cx - 420, Math.max(720, topY * 3.5 + 520), p.cz + 1100);
    state.controls.update();
    requestRender();
  }

  function flyPreset(presetKey) {
    var preset = PRESET_COORDS[presetKey] || PRESET_COORDS.full;
    if (!state.camera || !state.controls) return;
    var pt = lonLatToWorld(preset.lon, preset.lat);
    state.controls.target.set(pt.x, 0, pt.z);
    state.camera.position.set(pt.x + preset.dx, preset.dy, pt.z + preset.dz);
    state.controls.update();
    requestRender();
  }

  function setLoadingText(hostEl, text) {
    if (!hostEl) return;
    var el = hostEl.querySelector('.land-3d-loading');
    if (el) el.textContent = text;
  }

  async function initScene(hostEl, overlayEl) {
    if (state.loading || state.initialized) return;
    state.loading = true;
    hostEl.innerHTML = '<div class="land-3d-loading">正在加载大东京–横滨全 3D 建筑地图（215 万栋）…</div>';

    try {
      await Promise.all([
        loadScriptOnce('lib/three-bundle.js'),
        loadScriptOnce('img/map3d/v10-core.js'),
        loadScriptOnce('img/map3d/v10-vector.js'),
        loadScriptOnce('img/map3d/v10-instances.js')
      ]);

      var bundle = window.THREE_BUNDLE;
      var pack = window.__MAP3D_V10__;
      if (!bundle || !bundle.THREE || !bundle.OrbitControls) {
        throw new Error('缺少 Three.js 本地运行包（请先运行 npm run map:three-bundle）');
      }
      if (!pack || !pack.meta || !pack.vectorB64 || !pack.instancesB64) {
        throw new Error('缺少 v10 3D 地图资源包（请先运行 npm run map:bake）');
      }

      var THREE = bundle.THREE;
      var OrbitControls = bundle.OrbitControls;
      state.THREE = THREE;
      var meta = pack.meta;
      state.manifest = meta;

      setLoadingText(hostEl, '正在解压矢量底图与 215 万栋建筑数据…');
      var decoded = await Promise.all([
        decodeB64Gz(pack.vectorB64),
        decodeB64Gz(pack.skylineFpB64),
        decodeB64Gz(pack.parcelsFpB64),
        decodeB64Gz(pack.exactFpB64),
        decodeB64Gz(pack.archetypesB64),
        decodeB64Gz(pack.instancesB64)
      ]);
      // Release large base64 strings immediately after decoding
      pack.vectorB64 = pack.skylineFpB64 = pack.parcelsFpB64 = pack.exactFpB64 = pack.archetypesB64 = pack.instancesB64 = null;

      var vecBuf = decoded[0];
      var skyFpBuf = decoded[1];
      var parFpBuf = decoded[2];
      var exactFpBuf = decoded[3];
      var archBuf = decoded[4];
      var instBuf = decoded[5];

      var renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
      renderer.setClearColor(0x0b0e11, 1);
      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = '100%';
      renderer.domElement.style.display = 'block';
      renderer.domElement.style.touchAction = 'none';
      state.renderer = renderer;

      var scene = new THREE.Scene();
      scene.background = new THREE.Color('#0b0e11');
      state.scene = scene;

      var camera = new THREE.PerspectiveCamera(42, 16 / 10, 30, 250000);
      state.camera = camera;

      var controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = true;
      controls.dampingFactor = 0.09;
      controls.screenSpacePanning = false;
      controls.minDistance = 50;
      controls.maxDistance = 180000;
      controls.minPolarAngle = 0.12;
      controls.maxPolarAngle = Math.PI * 0.49;
      controls.zoomSpeed = 1.1;
      controls.addEventListener('start', function () { state.interacting = true; requestRender(); });
      controls.addEventListener('change', requestRender);
      controls.addEventListener('end', function () { state.interacting = false; requestRender(); });
      state.controls = controls;
      flyPreset('marunouchi');

      // Dark land base apron sized exactly to the clipped sandbox world extent
      var apronW = (meta.world && meta.world.widthM) ? meta.world.widthM : 34000;
      var apronH = (meta.world && meta.world.heightM) ? meta.world.heightM : 35000;
      var apron = new THREE.Mesh(
        new THREE.PlaneGeometry(apronW, apronH),
        new THREE.MeshBasicMaterial({ color: 0x0f151e, depthWrite: false })
      );
      apron.rotation.x = -Math.PI / 2;
      apron.position.set(
        meta.world && meta.world.minX != null ? (meta.world.minX + meta.world.maxX) * 0.5 : 0,
        -0.35,
        meta.world && meta.world.minZ != null ? (meta.world.minZ + meta.world.maxZ) * 0.5 : 0
      );
      apron.renderOrder = -100;
      scene.add(apron);

      // 1. True vector base (sea, islands, green, inland water, seawalls, roads, railways)
      // Strict painter's order (renderOrder) + depthWrite=false -> zero ground Z-fighting.
      var vMeta = meta.vector;
      var vScale = vMeta.coordScale;
      for (var gi = 0; gi < vMeta.groups.length; gi++) {
        var g = vMeta.groups[gi];
        var qv = new Int16Array(vecBuf, g.vertByteOffset, g.vertCount * 2);
        var vPos = new Float32Array(g.vertCount * 3);
        for (var vi = 0; vi < g.vertCount; vi++) {
          vPos[vi * 3] = qv[vi * 2] * vScale;
          vPos[vi * 3 + 1] = 0;
          vPos[vi * 3 + 2] = qv[vi * 2 + 1] * vScale;
        }
        var vIdx = g.indexType === 'u16'
          ? new Uint16Array(vecBuf, g.indexByteOffset, g.indexCount)
          : new Uint32Array(vecBuf, g.indexByteOffset, g.indexCount);
        var vGeom = new THREE.BufferGeometry();
        vGeom.setAttribute('position', new THREE.BufferAttribute(vPos, 3));
        vGeom.setIndex(new THREE.BufferAttribute(vIdx.slice(), 1));
        var vMesh = new THREE.Mesh(vGeom, new THREE.MeshBasicMaterial({
          color: g.color,
          side: THREE.DoubleSide,
          depthWrite: false,
          depthTest: true
        }));
        vMesh.position.y = -0.25;
        vMesh.frustumCulled = false;
        vMesh.renderOrder = g.order != null ? g.order : -10;
        scene.add(vMesh);
      }

      // 2. Skyline & exact fallback (2D footprint real-time extrusion + dFdx/dFdy facet shader)
      var greyFacetMat = makeFacetMaterial(THREE, ['#c9d0d8', '#95a0ad', '#788592', '#5f6a76']);
      var skyMesh = new THREE.Mesh(extrudeFootprintRange(THREE, skyFpBuf, 0, skyFpBuf.byteLength, meta.counts.skylineTriangles), greyFacetMat);
      skyMesh.frustumCulled = false;
      scene.add(skyMesh);

      var exactMesh = new THREE.Mesh(extrudeFootprintRange(THREE, exactFpBuf, 0, exactFpBuf.byteLength, meta.counts.exactTriangles), greyFacetMat);
      exactMesh.frustumCulled = false;
      scene.add(exactMesh);

      // 3. 60 individually colored & raycast-pickable 3D parcel groups
      var parcelMeshes = {};
      var parcelMeshList = [];
      var pinEls = {};
      for (var pi = 0; pi < meta.parcels.length; pi++) {
        var p = meta.parcels[pi];
        if (p.byteLength > 0 && p.triangles > 0) {
          var pGeom = extrudeFootprintRange(THREE, parFpBuf, p.byteOffset, p.byteLength, p.triangles);
          pGeom.computeBoundingSphere();
          var pMat = makeFacetMaterial(THREE, PARCEL_PALETTES.default);
          var pMesh = new THREE.Mesh(pGeom, pMat);
          pMesh.frustumCulled = false;
          pMesh.userData = { parcelId: p.id };
          scene.add(pMesh);
          parcelMeshes[p.id] = pMesh;
          parcelMeshList.push(pMesh);
        }

        var pin = document.createElement('button');
        pin.type = 'button';
        pin.className = 'map-pin-callout';
        pin.setAttribute('data-parcel-id', p.id);
        pin.innerHTML = '<span class="map-pin-dot" aria-hidden="true"></span>'
          + '<span class="map-pin-name">' + p.name + '</span>'
          + '<span class="map-pin-price"></span>';
        pin.addEventListener('click', (function (pid) {
          return function (ev) {
            ev.stopPropagation();
            if (typeof state.onSelect === 'function') state.onSelect(pid, false);
          };
        })(p.id));
        pinEls[p.id] = pin;
      }

      // 4. 2.41M instanced background buildings across 200 shared archetypes
      var q = meta.quantization;
      var archPosBytes = q.totalArchVerts * 3 * 4;
      var archPos = new Float32Array(archBuf, 0, q.totalArchVerts * 3);
      var archCol = new Uint8Array(archBuf, archPosBytes, q.totalArchVerts * 3);
      var count = meta.counts.instances;
      var qx = new Uint16Array(instBuf, 0, count);
      var qz = new Uint16Array(instBuf, count * 2, count);
      var qYawTint = new Uint16Array(instBuf, count * 4, count);
      var qsx = new Uint8Array(instBuf, count * 6, count);
      var qsz = new Uint8Array(instBuf, count * 7, count);
      var qsy = new Uint8Array(instBuf, count * 8, count);

      var sxLut = new Float32Array(256), szLut = new Float32Array(256), syLut = new Float32Array(256);
      var rSx = q.maxSx / q.minSx, rSz = q.maxSz / q.minSz, rSy = q.maxSy / q.minSy;
      for (var li = 0; li < 256; li++) {
        var f = li / 255;
        sxLut[li] = q.minSx * Math.pow(rSx, f);
        szLut[li] = q.minSz * Math.pow(rSz, f);
        syLut[li] = q.minSy * Math.pow(rSy, f);
      }
      var spanX = (q.maxX - q.minX) / 65535, spanZ = (q.maxZ - q.minZ) / 65535;
      var minX = q.minX, minZ = q.minZ;
      var yawStep = (Math.PI * 2) / 8192;
      var tintColors = q.tints.map(function (t) { return new THREE.Color(t[0] / 255, t[1] / 255, t[2] / 255); });
      var instMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });

      var offset = 0;
      for (var t = 0; t < meta.archetypes.length; t++) {
        var a = meta.archetypes[t];
        var c = meta.archetypeCounts[t];
        if (!c) continue;
        var aGeom = new THREE.BufferGeometry();
        aGeom.setAttribute('position', new THREE.BufferAttribute(archPos.slice(a.vertexStart * 3, (a.vertexStart + a.vertexCount) * 3), 3));
        aGeom.setAttribute('color', new THREE.BufferAttribute(archCol.slice(a.vertexStart * 3, (a.vertexStart + a.vertexCount) * 3), 3, true));
        var iMesh = new THREE.InstancedMesh(aGeom, instMat, c);
        iMesh.frustumCulled = false;
        iMesh.count = c;
        var matArr = iMesh.instanceMatrix.array;
        var colArr = new Float32Array(c * 3);
        for (var j = 0; j < c; j++) {
          var idx = offset + j;
          var cx = minX + qx[idx] * spanX;
          var cz = minZ + qz[idx] * spanZ;
          var yt = qYawTint[idx];
          var yaw = (yt >> 3) * yawStep;
          var tint = tintColors[yt & 7];
          var sx = sxLut[qsx[idx]], sz = szLut[qsz[idx]], sy = syLut[qsy[idx]];
          var cos = Math.cos(yaw), sin = Math.sin(yaw);
          var m = j * 16;
          matArr[m] = cos * sx; matArr[m + 1] = 0; matArr[m + 2] = -sin * sx; matArr[m + 3] = 0;
          matArr[m + 4] = 0; matArr[m + 5] = sy; matArr[m + 6] = 0; matArr[m + 7] = 0;
          matArr[m + 8] = sin * sz; matArr[m + 9] = 0; matArr[m + 10] = cos * sz; matArr[m + 11] = 0;
          matArr[m + 12] = cx; matArr[m + 13] = 0; matArr[m + 14] = cz; matArr[m + 15] = 1;
          var co = j * 3;
          colArr[co] = tint.r; colArr[co + 1] = tint.g; colArr[co + 2] = tint.b;
        }
        iMesh.instanceColor = new THREE.InstancedBufferAttribute(colArr, 3);
        iMesh.instanceMatrix.needsUpdate = true;
        iMesh.instanceColor.needsUpdate = true;
        scene.add(iMesh);
        offset += c;
      }

      state.parcelMeshes = parcelMeshes;
      state.parcelMeshList = parcelMeshList;
      state.pinEls = pinEls;

      // Raycasting for direct 3D parcel click & hover
      var raycaster = new THREE.Raycaster();
      var pointer = new THREE.Vector2();
      var domEl = renderer.domElement;

      function hitParcel(ev) {
        var rect = domEl.getBoundingClientRect();
        pointer.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
        pointer.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointer, camera);
        var hits = raycaster.intersectObjects(state.parcelMeshList, false);
        return hits.length ? hits[0].object.userData.parcelId : null;
      }

      domEl.addEventListener('pointerdown', function (ev) {
        state.pointerDownPos = { x: ev.clientX, y: ev.clientY };
      });
      domEl.addEventListener('pointerup', function (ev) {
        if (!state.pointerDownPos) return;
        var dist = Math.hypot(ev.clientX - state.pointerDownPos.x, ev.clientY - state.pointerDownPos.y);
        state.pointerDownPos = null;
        if (dist > 6) return;
        var pid = hitParcel(ev);
        if (pid && typeof state.onSelect === 'function') {
          state.onSelect(pid, false);
        }
      });
      domEl.addEventListener('pointermove', function (ev) {
        if (state.interacting || ev.buttons !== 0) return;
        var now = performance.now();
        if (now - state.lastHoverTs < 40) return;
        state.lastHoverTs = now;
        var pid = hitParcel(ev);
        if (pid !== state.hoveredId) {
          state.hoveredId = pid;
          domEl.style.cursor = pid ? 'pointer' : 'grab';
          applyParcelColors();
        }
      });
      domEl.addEventListener('wheel', function (ev) {
        ev.preventDefault();
      }, { passive: false });

      state.initialized = true;
      state.loading = false;
      window.__LAND_MAP_3D_READY__ = true;
      attachDom(state.hostEl || hostEl, state.overlayEl || overlayEl);
      applyParcelColors();
      rebuildPinContent();
      requestRender();
    } catch (err) {
      state.loading = false;
      state.failedReason = err && err.message ? err.message : String(err);
      window.__LAND_MAP_3D_ERROR__ = state.failedReason;
      showFallbackBanner(state.hostEl || hostEl, state.failedReason);
    }
  }

  G.landMap3d = {
    mount: function (hostEl, overlayEl, landList, selectedId, onSelect) {
      state.onSelect = onSelect;
      state.selectedId = selectedId;
      state.landById = {};
      for (var i = 0; i < landList.length; i++) {
        state.landById[landList[i].parcelId] = landList[i];
      }
      setActive(true);
      if (state.failedReason) {
        showFallbackBanner(hostEl, state.failedReason);
        return;
      }
      if (state.initialized) {
        attachDom(hostEl, overlayEl);
        applyParcelColors();
        rebuildPinContent();
        requestRender();
        return;
      }
      state.hostEl = hostEl;
      state.overlayEl = overlayEl;
      initScene(hostEl, overlayEl);
    },
    setActive: setActive,
    sync: function (landList, selectedId) {
      state.selectedId = selectedId;
      state.landById = {};
      for (var i = 0; i < landList.length; i++) {
        state.landById[landList[i].parcelId] = landList[i];
      }
      if (state.initialized) {
        applyParcelColors();
        rebuildPinContent();
      }
    },
    focusParcel: focusParcel,
    flyPreset: flyPreset
  };
})(window.Game = window.Game || {});
