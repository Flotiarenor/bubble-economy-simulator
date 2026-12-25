(function (G) {
  'use strict';

  // Hybrid 3D Greater Tokyo & Yokohama land map powered by local Three.js.
  // - Ground: 2048x2048 baked albedo + Sobel normal map of all 2.15M buildings, roads & water.
  // - Skyline: 10k+ tall landmarks outside purchasable parcels.
  // - Parcels: 60 individually colored 3D building clusters (preserving low-rise houses/shops/warehouses)
  //   with hardware Z-buffer occlusion, raycast picking, and clean Arknights-style floating callouts.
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
    landById: {},
    selectedId: null,
    hoveredId: null,
    onSelect: null,
    rafId: 0,
    resizeObserver: null,
    pointerDownPos: null
  };

  // Projection constants matching build-land-map-3d.ts & res/地图预览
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

  // Highlight priority landmarks visible even when zoomed out
  var FAR_VISIBLE_IDS = {
    'L-001': 1, 'L-002': 1, 'L-009': 1, 'L-011': 1, 'L-019': 1,
    'L-028': 1, 'L-029': 1, 'L-040': 1, 'L-049': 1, 'L-055': 1, 'L-060': 1
  };

  function formatWan(yen) {
    var wan = Math.round(yen / 10000);
    if (wan >= 10000) {
      return (Math.round((wan / 10000) * 100) / 100) + '亿';
    }
    return String(wan).replace(/\B(?=(\d{3})+(?!\d))/g, ',') + '万';
  }

  function styleForParcel(id) {
    var info = state.landById[id];
    var owned = !!(info && info.owned);
    var selected = id === state.selectedId;
    var hovered = id === state.hoveredId;
    if (selected) {
      return { color: owned ? 0x4ef2ae : 0xffe478 };
    }
    if (hovered) {
      return { color: owned ? 0x3ad996 : 0xffcc47 };
    }
    if (owned) {
      return { color: 0x2ebd85 };
    }
    return { color: 0xe6ad3e };
  }

  function applyParcelColors() {
    var ids = Object.keys(state.parcelMeshes);
    for (var i = 0; i < ids.length; i++) {
      var id = ids[i];
      var mesh = state.parcelMeshes[id];
      if (!mesh || !mesh.material) continue;
      var st = styleForParcel(id);
      mesh.material.color.setHex(st.color);
    }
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
    var w = state.hostEl.clientWidth;
    var h = state.hostEl.clientHeight;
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
        el.style.display = 'none';
        continue;
      }
      var isSelected = p.id === state.selectedId;
      var isOwned = !!info.owned;
      var showWhenFar = isSelected || isOwned || !!FAR_VISIBLE_IDS[p.id];
      if (viewDist > 12500 && !showWhenFar) {
        el.style.display = 'none';
        continue;
      }

      v.set(p.cx, Math.max(18, p.topY + 18), p.cz);
      v.project(state.camera);
      if (v.z > 1 || v.z < -1 || v.x < -1.08 || v.x > 1.08 || v.y < -1.08 || v.y > 1.08) {
        el.style.display = 'none';
        continue;
      }
      var sx = (v.x * 0.5 + 0.5) * w;
      var sy = (-v.y * 0.5 + 0.5) * h;
      el.style.display = '';
      el.style.transform = 'translate3d(' + Math.round(sx) + 'px,' + Math.round(sy) + 'px,0) translate(-50%,-100%)';
      el.style.zIndex = isSelected ? '30' : (isOwned ? '20' : '10');
    }
  }

  function renderLoop() {
    state.rafId = requestAnimationFrame(renderLoop);
    if (!state.renderer || !state.scene || !state.camera) return;
    if (state.controls) state.controls.update();
    state.renderer.render(state.scene, state.camera);
    updatePinsProjection();
  }

  function resizeToHost() {
    if (!state.hostEl || !state.renderer || !state.camera) return;
    var w = state.hostEl.clientWidth || 800;
    var h = state.hostEl.clientHeight || 520;
    state.camera.aspect = w / h;
    state.camera.updateProjectionMatrix();
    state.renderer.setSize(w, h, false);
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
      + '<strong>3D 地图未在当前协议下启用</strong>'
      + '<p>' + msg + '</p>'
      + '<small>右侧 60 地块分区列表与买地/卖地操作仍完全可用。</small>'
      + '</div>';
  }

  function focusParcel(parcelId) {
    if (!state.manifest || !state.camera || !state.controls) return;
    var p = state.manifest.parcels.find(function (item) { return item.id === parcelId; });
    if (!p) return;
    state.controls.target.set(p.cx, Math.min(30, p.topY * 0.35), p.cz);
    state.camera.position.set(p.cx - 420, Math.max(720, p.topY * 3.5 + 520), p.cz + 1100);
    state.controls.update();
  }

  function flyPreset(presetKey) {
    var preset = PRESET_COORDS[presetKey] || PRESET_COORDS.full;
    if (!state.camera || !state.controls) return;
    var pt = lonLatToWorld(preset.lon, preset.lat);
    state.controls.target.set(pt.x, 0, pt.z);
    state.camera.position.set(pt.x + preset.dx, preset.dy, pt.z + preset.dz);
    state.controls.update();
  }

  async function initScene(hostEl, overlayEl) {
    if (state.loading || state.initialized) return;
    if (typeof window !== 'undefined' && window.location && window.location.protocol === 'file:') {
      state.failedReason = '当前通过 file:// 直接打开，浏览器安全策略会拦截 3D 二进制网格读取；请运行 npm run dev 或 npm run preview 打开以体验完整真 3D 东京地图。';
      showFallbackBanner(hostEl, state.failedReason);
      return;
    }
    state.loading = true;
    hostEl.innerHTML = '<div class="land-3d-loading">正在加载大东京–横滨 3D 建筑地图…</div>';

    try {
      var threeMod = await import('../lib/three/three.module.js');
      var orbitMod = await import('../lib/three/addons/controls/OrbitControls.js');
      var THREE = threeMod;
      var OrbitControls = orbitMod.OrbitControls;
      state.THREE = THREE;

      var baseUrl = 'img/map3d/';
      var manifestRes = await fetch(baseUrl + 'manifest.json');
      if (!manifestRes.ok) throw new Error('未找到 3D 地图资源 manifest.json（请先运行 npm run map:bake）');
      var manifest = await manifestRes.json();
      state.manifest = manifest;

      var [skyPosBuf, skyColBuf, parPosBuf, parColBuf] = await Promise.all([
        fetch(baseUrl + manifest.files.skylinePos).then(function (r) { return r.arrayBuffer(); }),
        fetch(baseUrl + manifest.files.skylineCol).then(function (r) { return r.arrayBuffer(); }),
        fetch(baseUrl + manifest.files.parcelsPos).then(function (r) { return r.arrayBuffer(); }),
        fetch(baseUrl + manifest.files.parcelsCol).then(function (r) { return r.arrayBuffer(); })
      ]);

      var renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setClearColor(0x0b0e11, 1);
      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = '100%';
      renderer.domElement.style.display = 'block';
      state.renderer = renderer;

      var scene = new THREE.Scene();
      state.scene = scene;

      // Exact camera & OrbitControls feel matched 1:1 to res/地图预览/index.html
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
      state.controls = controls;
      flyPreset('marunouchi');

      // Balanced lighting for baked ground normal map
      scene.add(new THREE.HemisphereLight(0xdbe8ff, 0x161d28, 1.05));
      var dirLight = new THREE.DirectionalLight(0xfff6e5, 0.85);
      dirLight.position.set(-14000, 22000, 12000);
      scene.add(dirLight);

      // Subtle dark base apron & tactical grid (matches res/地图预览)
      var apron = new THREE.Mesh(
        new THREE.PlaneGeometry(90000, 90000),
        new THREE.MeshBasicMaterial({ color: 0x0d1219 })
      );
      apron.rotation.x = -Math.PI / 2;
      apron.position.y = -1.2;
      scene.add(apron);

      // 1. Baked 3072x3072 ground plane with albedo + smoothed Sobel normal map
      var texLoader = new THREE.TextureLoader();
      var albedoTex = texLoader.load(baseUrl + manifest.files.groundAlbedo);
      albedoTex.colorSpace = THREE.SRGBColorSpace;
      albedoTex.anisotropy = renderer.capabilities.getMaxAnisotropy();
      var normalTex = texLoader.load(baseUrl + manifest.files.groundNormal);
      normalTex.anisotropy = renderer.capabilities.getMaxAnisotropy();
      var groundGeo = new THREE.PlaneGeometry(manifest.world.widthM, manifest.world.heightM);
      groundGeo.rotateX(-Math.PI / 2);
      var groundMat = new THREE.MeshStandardMaterial({
        map: albedoTex,
        normalMap: normalTex,
        normalScale: new THREE.Vector2(0.75, 0.75),
        roughness: 0.96,
        metalness: 0.02
      });
      var groundMesh = new THREE.Mesh(groundGeo, groundMat);
      groundMesh.position.set(
        (manifest.world.minX + manifest.world.maxX) / 2,
        -0.4,
        (manifest.world.minZ + manifest.world.maxZ) / 2
      );
      scene.add(groundMesh);

      // 2. Background skyline mesh (DoubleSide + baked vertex shading, matches res/地图预览 crisp greybox)
      var skyGeo = new THREE.BufferGeometry();
      skyGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(skyPosBuf), 3));
      skyGeo.setAttribute('color', new THREE.BufferAttribute(new Uint8Array(skyColBuf), 3, true));
      var skyMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
      var skyMesh = new THREE.Mesh(skyGeo, skyMat);
      skyMesh.frustumCulled = false;
      scene.add(skyMesh);

      // 3. 60 individually colored 3D parcel building groups (DoubleSide prevents any missing faces!)
      var parPosAll = new Float32Array(parPosBuf);
      var parColAll = new Uint8Array(parColBuf);
      var parcelMeshes = {};
      var parcelMeshList = [];
      var pinEls = {};

      for (var i = 0; i < manifest.parcels.length; i++) {
        var p = manifest.parcels[i];
        if (p.vertexCount > 0) {
          var subPos = parPosAll.subarray(p.vertexStart * 3, (p.vertexStart + p.vertexCount) * 3);
          var subCol = parColAll.subarray(p.vertexStart * 3, (p.vertexStart + p.vertexCount) * 3);
          var geo = new THREE.BufferGeometry();
          geo.setAttribute('position', new THREE.BufferAttribute(subPos, 3));
          geo.setAttribute('color', new THREE.BufferAttribute(subCol, 3, true));
          geo.computeBoundingSphere();
          var mat = new THREE.MeshBasicMaterial({
            vertexColors: true,
            color: 0xe6ad3e,
            side: THREE.DoubleSide
          });
          var mesh = new THREE.Mesh(geo, mat);
          mesh.frustumCulled = false;
          mesh.userData = { parcelId: p.id };
          scene.add(mesh);
          parcelMeshes[p.id] = mesh;
          parcelMeshList.push(mesh);
        }

        // Clean Arknights-style floating pin callout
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

      state.parcelMeshes = parcelMeshes;
      state.parcelMeshList = parcelMeshList;
      state.pinEls = pinEls;

      // Raycasting for direct 3D building click & hover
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
        var pid = hitParcel(ev);
        if (pid !== state.hoveredId) {
          state.hoveredId = pid;
          domEl.style.cursor = pid ? 'pointer' : 'grab';
          applyParcelColors();
        }
      });

      state.initialized = true;
      state.loading = false;
      attachDom(state.hostEl || hostEl, state.overlayEl || overlayEl);
      applyParcelColors();
      rebuildPinContent();
      if (!state.rafId) renderLoop();
    } catch (err) {
      state.loading = false;
      state.failedReason = err && err.message ? err.message : String(err);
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
      if (state.failedReason) {
        showFallbackBanner(hostEl, state.failedReason);
        return;
      }
      if (state.initialized) {
        attachDom(hostEl, overlayEl);
        applyParcelColors();
        rebuildPinContent();
        return;
      }
      state.hostEl = hostEl;
      state.overlayEl = overlayEl;
      initScene(hostEl, overlayEl);
    },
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
