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

  var PRESETS = {
    full:     { cam: [0, 22000, 21000],       target: [0, 0, -1000] },
    marunouchi: { cam: [11800, 1450, -9600],  target: [11700, 20, -11400] },
    shinjuku: { cam: [5400, 1400, -10900],    target: [5450, 40, -12800] },
    bay:      { cam: [13000, 2600, -5600],    target: [12500, 0, -8800] },
    west:     { cam: [2800, 2800, -3200],     target: [2500, 0, -6800] },
    yokohama: { cam: [300, 2200, 15400],      target: [-100, 0, 12800] }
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
      return { color: owned ? 0x52f2b0 : 0xffdf6b, emissive: owned ? 0x165e40 : 0x5c4200 };
    }
    if (hovered) {
      return { color: owned ? 0x3ce09b : 0xffcc42, emissive: owned ? 0x0d3d29 : 0x3d2b00 };
    }
    if (owned) {
      return { color: 0x2ebd85, emissive: 0x093020 };
    }
    return { color: 0xe2a93b, emissive: 0x241803 };
  }

  function applyParcelColors() {
    var ids = Object.keys(state.parcelMeshes);
    for (var i = 0; i < ids.length; i++) {
      var id = ids[i];
      var mesh = state.parcelMeshes[id];
      if (!mesh || !mesh.material) continue;
      var st = styleForParcel(id);
      mesh.material.color.setHex(st.color);
      mesh.material.emissive.setHex(st.emissive);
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
    state.controls.target.set(p.cx, Math.min(40, p.topY * 0.4), p.cz);
    state.camera.position.set(p.cx + 420, Math.max(850, p.topY * 4 + 620), p.cz + 1150);
    state.controls.update();
  }

  function flyPreset(presetKey) {
    var preset = PRESETS[presetKey] || PRESETS.full;
    if (!state.camera || !state.controls) return;
    state.camera.position.set(preset.cam[0], preset.cam[1], preset.cam[2]);
    state.controls.target.set(preset.target[0], preset.target[1], preset.target[2]);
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
      scene.fog = new THREE.FogExp2(0x0b0e11, 0.000018);
      state.scene = scene;

      var camera = new THREE.PerspectiveCamera(45, 16 / 10, 20, 120000);
      camera.position.set(11800, 3200, -7200);
      state.camera = camera;

      var controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = true;
      controls.dampingFactor = 0.08;
      controls.maxPolarAngle = Math.PI * 0.47;
      controls.minDistance = 260;
      controls.maxDistance = 46000;
      controls.target.set(11200, 0, -11000);
      controls.update();
      state.controls = controls;

      // Tactical lighting
      scene.add(new THREE.HemisphereLight(0xcfe0ff, 0x1a2230, 0.95));
      var dirLight = new THREE.DirectionalLight(0xfff4dd, 1.05);
      dirLight.position.set(12000, 18000, 9000);
      scene.add(dirLight);

      // 1. Baked ground plane with albedo + Sobel normal map
      var texLoader = new THREE.TextureLoader();
      var albedoTex = texLoader.load(baseUrl + manifest.files.groundAlbedo);
      albedoTex.colorSpace = THREE.SRGBColorSpace;
      albedoTex.anisotropy = renderer.capabilities.getMaxAnisotropy();
      var normalTex = texLoader.load(baseUrl + manifest.files.groundNormal);
      var groundGeo = new THREE.PlaneGeometry(manifest.world.widthM, manifest.world.heightM);
      groundGeo.rotateX(-Math.PI / 2);
      var groundMat = new THREE.MeshStandardMaterial({
        map: albedoTex,
        normalMap: normalTex,
        normalScale: new THREE.Vector2(1.8, 1.8),
        roughness: 0.92,
        metalness: 0.05
      });
      var groundMesh = new THREE.Mesh(groundGeo, groundMat);
      groundMesh.position.set(
        (manifest.world.minX + manifest.world.maxX) / 2,
        -0.5,
        (manifest.world.minZ + manifest.world.maxZ) / 2
      );
      scene.add(groundMesh);

      // 2. Background skyline mesh (tall landmarks outside purchasable parcels)
      var skyGeo = new THREE.BufferGeometry();
      skyGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(skyPosBuf), 3));
      skyGeo.setAttribute('color', new THREE.BufferAttribute(new Uint8Array(skyColBuf), 3, true));
      var skyMat = new THREE.MeshBasicMaterial({ vertexColors: true, color: 0x8e9aab });
      scene.add(new THREE.Mesh(skyGeo, skyMat));

      // 3. 60 individually colored 3D parcel building groups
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
          var mat = new THREE.MeshLambertMaterial({ vertexColors: true, color: 0xe2a93b });
          var mesh = new THREE.Mesh(geo, mat);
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
