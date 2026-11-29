let threePromise = null;
let gltfLoaderPromise = null;

const texCache = {
  asphalt: null,
  paver: null,
  bark: null,
  groundPool: null,
  rainSprite: null,
  arrow: null,
  facadeMain: null,
  facadeUrban: null,
  stencils: new Map(),
};

let compactCarGeos = null;

async function getThree() {
  if (!threePromise) {
    threePromise = import("/assets/vendor/three.module.min.js").catch(() => null);
  }
  return threePromise;
}

async function getGLTFLoader() {
  if (!gltfLoaderPromise) {
    gltfLoaderPromise = import("/assets/vendor/GLTFLoader.js")
      .then((m) => m.GLTFLoader || null)
      .catch(() => null);
  }
  return gltfLoaderPromise;
}

function colorHexFromCarColor(mau = "") {
  const c = mau.toLowerCase();
  if (c.includes("đỏ đô")) return 0x7f1d1d;
  if (c.includes("đỏ")) return 0xc81e2b;
  if (c.includes("nâu")) return 0x382520;
  if (c.includes("đen") && !c.includes("trắng")) return 0x22252b;
  if (c.includes("xám")) return 0x525866;
  if (c.includes("bạc")) return 0xc0c7d1;
  if (c.includes("trắng đen")) return 0xe5e7eb;
  if (c.includes("trắng")) return 0xf2f4f7;
  if (c.includes("xanh rêu")) return 0x2b473b;
  if (c.includes("xanh")) return 0x1b2c5c;
  if (c.includes("vàng") || c.includes("cam")) return 0xd97706;
  return 0xe5e7eb;
}

function seededRand(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function packRGBA(r, g, b, a = 255) {
  return ((a & 255) << 24) | ((b & 255) << 16) | ((g & 255) << 8) | (r & 255);
}

function getAsphaltTexture(THREE, repeatX = 8, repeatY = 6, maxAniso = 2) {
  if (!texCache.asphalt) {
    const size = 256;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    const img = ctx.createImageData(size, size);
    const buf = new Uint32Array(img.data.buffer);
    const rand = seededRand(4207);

    for (let i = 0; i < buf.length; i++) {
      const n = rand();
      const base = n > 0.88 ? 46 + Math.floor(rand() * 14) : 25 + Math.floor(rand() * 16);
      buf[i] = packRGBA(base, base + 2, base + 6, 255);
    }
    ctx.putImageData(img, 0, 0);

    for (let p = 0; p < 16; p++) {
      const px = rand() * size;
      const py = rand() * size;
      const pr = 14 + rand() * 28;
      const g = ctx.createRadialGradient(px, py, 2, px, py, pr);
      g.addColorStop(0, "rgba(10,13,18,0.34)");
      g.addColorStop(1, "rgba(10,13,18,0)");
      ctx.fillStyle = g;
      ctx.fillRect(px - pr, py - pr, pr * 2, pr * 2);
    }

    const baseTex = new THREE.CanvasTexture(canvas);
    baseTex.wrapS = THREE.RepeatWrapping;
    baseTex.wrapT = THREE.RepeatWrapping;
    baseTex.anisotropy = maxAniso;
    if (THREE.SRGBColorSpace) baseTex.colorSpace = THREE.SRGBColorSpace;
    baseTex.userData = { sharedCache: true };
    texCache.asphalt = baseTex;
  }

  const tex = texCache.asphalt.clone();
  tex.needsUpdate = true;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = maxAniso;
  tex.userData = { sharedCache: true };
  return tex;
}

function getPaverTexture(THREE, repeatX = 12, repeatY = 3, maxAniso = 2) {
  if (!texCache.paver) {
    const size = 256;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    const img = ctx.createImageData(size, size);
    const buf = new Uint32Array(img.data.buffer);
    const rand = seededRand(9011);
    const cols = 4;
    const rows = 8;
    const pw = size / cols;
    const ph = size / rows;

    for (let y = 0; y < size; y++) {
      const r = Math.floor(y / ph);
      const ry = y - r * ph;
      const offset = (r % 2) * (pw * 0.5);
      for (let x = 0; x < size; x++) {
        const sx = (x + offset) % size;
        const c = Math.floor(sx / pw);
        const rx = sx - c * pw;
        const isMortar = rx < 2 || ry < 2;
        if (isMortar) {
          buf[y * size + x] = packRGBA(36, 40, 48, 255);
        } else {
          const tileHash = ((r * 31 + c * 17) % 13) + Math.floor(rand() * 6);
          const shade = 64 + tileHash;
          buf[y * size + x] = packRGBA(shade, shade + 3, shade + 8, 255);
        }
      }
    }
    ctx.putImageData(img, 0, 0);

    const baseTex = new THREE.CanvasTexture(canvas);
    baseTex.wrapS = THREE.RepeatWrapping;
    baseTex.wrapT = THREE.RepeatWrapping;
    baseTex.anisotropy = maxAniso;
    if (THREE.SRGBColorSpace) baseTex.colorSpace = THREE.SRGBColorSpace;
    baseTex.userData = { sharedCache: true };
    texCache.paver = baseTex;
  }

  const tex = texCache.paver.clone();
  tex.needsUpdate = true;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = maxAniso;
  tex.userData = { sharedCache: true };
  return tex;
}

function getBarkTexture(THREE) {
  if (!texCache.bark) {
    const size = 128;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    const img = ctx.createImageData(size, size);
    const buf = new Uint32Array(img.data.buffer);
    const rand = seededRand(1337);

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const stripe = ((x * 7 + (y >> 3) * 3) % 11) < 3 ? -14 : 6;
        const jitter = Math.floor((rand() - 0.5) * 14);
        const r = Math.max(20, Math.min(120, 72 + stripe + jitter));
        const g = Math.max(15, Math.min(95, 55 + stripe + jitter));
        const b = Math.max(12, Math.min(75, 40 + stripe + jitter));
        buf[y * size + x] = packRGBA(r, g, b, 255);
      }
    }
    ctx.putImageData(img, 0, 0);

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(2, 3);
    if (THREE.SRGBColorSpace) tex.colorSpace = THREE.SRGBColorSpace;
    tex.userData = { sharedCache: true };
    texCache.bark = tex;
  }
  return texCache.bark;
}

function getFacadeTextures(THREE, key, floors = 6, bays = 8, seed = 7721) {
  if (texCache[key]) return texCache[key];

  const w = 512;
  const h = 512;
  const albedo = document.createElement("canvas");
  albedo.width = w;
  albedo.height = h;
  const actx = albedo.getContext("2d");

  const emissive = document.createElement("canvas");
  emissive.width = w;
  emissive.height = h;
  const ectx = emissive.getContext("2d");

  actx.fillStyle = "#141922";
  actx.fillRect(0, 0, w, h);
  ectx.fillStyle = "#000000";
  ectx.fillRect(0, 0, w, h);

  const rand = seededRand(seed);
  const padX = 9;
  const padY = 10;
  const cw = w / bays;
  const ch = h / floors;

  for (let f = 0; f < floors; f++) {
    actx.fillStyle = "#222938";
    actx.fillRect(0, f * ch, w, 4);
    for (let b = 0; b < bays; b++) {
      const rx = b * cw + padX;
      const ry = f * ch + padY + 2;
      const rw = cw - padX * 2;
      const rh = ch - padY * 2;

      const litRoll = rand();
      const isLobby = f === floors - 1;
      if (isLobby || litRoll > 0.34) {
        const warm = isLobby || litRoll > 0.58;
        const grad = ectx.createLinearGradient(rx, ry, rx, ry + rh);
        if (warm) {
          grad.addColorStop(0, "#fbbf24");
          grad.addColorStop(0.55, "#fde68a");
          grad.addColorStop(1, "#b45309");
        } else {
          grad.addColorStop(0, "#7dd3fc");
          grad.addColorStop(0.55, "#bae6fd");
          grad.addColorStop(1, "#0284c7");
        }
        ectx.fillStyle = grad;
        ectx.fillRect(rx, ry, rw, rh);
        ectx.fillStyle = `rgba(6,9,14,${0.12 + rand() * 0.3})`;
        ectx.fillRect(rx, ry, rw, rh);

        actx.fillStyle = warm ? "#8a683e" : "#365c78";
        actx.fillRect(rx, ry, rw, rh);

        const curtainWidth = rw * (0.09 + rand() * 0.14);
        ectx.fillStyle = warm ? "rgba(69,39,26,0.4)" : "rgba(20,40,62,0.45)";
        ectx.fillRect(rx, ry, curtainWidth, rh);
        ectx.fillRect(rx + rw - curtainWidth * 0.8, ry, curtainWidth * 0.8, rh);
        if (!isLobby && rand() > 0.5) {
          ectx.fillStyle = "rgba(10,16,24,0.62)";
          ectx.fillRect(rx + rw * 0.12, ry + rh * 0.8, rw * 0.62, rh * 0.035);
          ectx.fillRect(rx + rw * 0.62, ry + rh * 0.56, rw * 0.025, rh * 0.24);
          ectx.fillStyle = "rgba(255,234,184,0.68)";
          ectx.fillRect(rx + rw * 0.54, ry + rh * 0.55, rw * 0.18, rh * 0.04);
        }

        const blindDrop = 0.12 + rand() * 0.45;
        for (let sy = ry + 3; sy < ry + rh * blindDrop; sy += 4) {
          ectx.fillStyle = "rgba(8,11,16,0.55)";
          ectx.fillRect(rx, sy, rw, 2);
          actx.fillStyle = "rgba(13,22,32,0.35)";
          actx.fillRect(rx, sy, rw, 2);
        }
        if (rand() > 0.55) {
          const interiorX = rx + rw * (0.16 + rand() * 0.45);
          ectx.fillStyle = "rgba(8,11,16,0.72)";
          ectx.fillRect(interiorX, ry + rh * 0.72, rw * 0.28, rh * 0.28);
          ectx.fillRect(interiorX + rw * 0.1, ry + rh * 0.5, rw * 0.07, rh * 0.22);
        }
        ectx.fillStyle = "rgba(8,11,16,0.65)";
        ectx.fillRect(rx + rw * 0.48, ry, 2.5, rh);
        ectx.fillRect(rx, ry + rh * 0.55, rw, 2);
        actx.fillStyle = "rgba(10,18,28,0.55)";
        actx.fillRect(rx + rw * 0.48, ry, 2.5, rh);
        actx.fillRect(rx, ry + rh * 0.55, rw, 2);
      } else {
        actx.fillStyle = "#0e131e";
        actx.fillRect(rx, ry, rw, rh);
      }

      actx.strokeStyle = "#485061";
      actx.lineWidth = 2;
      actx.strokeRect(rx, ry, rw, rh);
      actx.fillStyle = "#242b35";
      actx.fillRect(rx - 2, ry + rh + 2, rw + 4, 3);
    }
  }

  const map = new THREE.CanvasTexture(albedo);
  if (THREE.SRGBColorSpace) map.colorSpace = THREE.SRGBColorSpace;
  map.userData = { sharedCache: true };

  const emissiveMap = new THREE.CanvasTexture(emissive);
  if (THREE.SRGBColorSpace) emissiveMap.colorSpace = THREE.SRGBColorSpace;
  emissiveMap.userData = { sharedCache: true };

  texCache[key] = { map, emissiveMap };
  return texCache[key];
}

function getGroundPoolTexture(THREE) {
  if (!texCache.groundPool) {
    const size = 128;
    const c = document.createElement("canvas");
    c.width = size;
    c.height = size;
    const ctx = c.getContext("2d");
    const cx = size * 0.5;
    const g = ctx.createRadialGradient(cx, cx, 2, cx, cx, cx);
    g.addColorStop(0, "rgba(255, 232, 185, 0.48)");
    g.addColorStop(0.45, "rgba(255, 222, 165, 0.2)");
    g.addColorStop(1, "rgba(255, 210, 145, 0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    const tex = new THREE.CanvasTexture(c);
    if (THREE.SRGBColorSpace) tex.colorSpace = THREE.SRGBColorSpace;
    tex.userData = { sharedCache: true };
    texCache.groundPool = tex;
  }
  return texCache.groundPool;
}

function getRainDropSprite(THREE) {
  if (!texCache.rainSprite) {
    const size = 32;
    const c = document.createElement("canvas");
    c.width = size;
    c.height = size;
    const ctx = c.getContext("2d");
    const cx = size * 0.5;
    const g = ctx.createRadialGradient(cx, cx, 1, cx, cx, cx);
    g.addColorStop(0, "rgba(224, 242, 254, 0.95)");
    g.addColorStop(0.5, "rgba(186, 230, 253, 0.55)");
    g.addColorStop(1, "rgba(186, 230, 253, 0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    const tex = new THREE.CanvasTexture(c);
    if (THREE.SRGBColorSpace) tex.colorSpace = THREE.SRGBColorSpace;
    tex.userData = { sharedCache: true };
    texCache.rainSprite = tex;
  }
  return texCache.rainSprite;
}

function getBayStencilTexture(THREE, label = "A-01") {
  if (!texCache.stencils.has(label)) {
    const c = document.createElement("canvas");
    c.width = 256;
    c.height = 128;
    const ctx = c.getContext("2d");
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.fillStyle = "rgba(241, 245, 249, 0.86)";
    ctx.font = "bold 74px sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, 128, 66);
    const tex = new THREE.CanvasTexture(c);
    if (THREE.SRGBColorSpace) tex.colorSpace = THREE.SRGBColorSpace;
    tex.userData = { sharedCache: true };
    texCache.stencils.set(label, tex);
  }
  return texCache.stencils.get(label);
}

function getLaneArrowTexture(THREE) {
  if (!texCache.arrow) {
    const c = document.createElement("canvas");
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext("2d");
    ctx.clearRect(0, 0, 128, 128);
    ctx.fillStyle = "rgba(248, 250, 252, 0.9)";
    ctx.beginPath();
    ctx.moveTo(64, 14);
    ctx.lineTo(104, 58);
    ctx.lineTo(80, 58);
    ctx.lineTo(80, 114);
    ctx.lineTo(48, 114);
    ctx.lineTo(48, 58);
    ctx.lineTo(24, 58);
    ctx.closePath();
    ctx.fill();
    const tex = new THREE.CanvasTexture(c);
    if (THREE.SRGBColorSpace) tex.colorSpace = THREE.SRGBColorSpace;
    tex.userData = { sharedCache: true };
    texCache.arrow = tex;
  }
  return texCache.arrow;
}

function createProceduralNightEnv(THREE, renderer) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x090d16);

  const skyDome = new THREE.Mesh(
    new THREE.SphereGeometry(40, 16, 12),
    new THREE.MeshBasicMaterial({ color: 0x0d1424, side: THREE.BackSide }),
  );
  envScene.add(skyDome);

  const horizonGlow = new THREE.Mesh(
    new THREE.CylinderGeometry(35, 35, 8, 16, 1, true),
    new THREE.MeshBasicMaterial({ color: 0x1d2b48, side: THREE.BackSide }),
  );
  horizonGlow.position.y = 2;
  envScene.add(horizonGlow);

  const panelSpecs = [
    [10, 14, 8, 5, 2, 0xffedd5],
    [-12, 12, -8, 6, 2.5, 0xbae6fd],
    [0, 18, -10, 8, 2.5, 0xfef3c7],
    [-8, 9, 12, 4, 2, 0x93c5fd],
  ];
  for (const [px, py, pz, pw, ph, col] of panelSpecs) {
    const panel = new THREE.Mesh(
      new THREE.PlaneGeometry(pw, ph),
      new THREE.MeshBasicMaterial({ color: col, side: THREE.DoubleSide }),
    );
    panel.position.set(px, py, pz);
    panel.lookAt(0, 0, 0);
    envScene.add(panel);
  }

  const rt = pmrem.fromScene(envScene, 0.04);
  pmrem.dispose();
  envScene.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    if (o.material) o.material.dispose();
  });
  return { envMap: rt.texture, dispose: () => rt.dispose() };
}

function getCompactCarGeometries(THREE) {
  if (!compactCarGeos) {
    const profile = new THREE.Shape();
    profile.moveTo(-2.1, 0.24);
    profile.lineTo(2.08, 0.22);
    profile.quadraticCurveTo(2.24, 0.4, 2.12, 0.58);
    profile.quadraticCurveTo(1.75, 0.78, 1.0, 0.84);
    profile.quadraticCurveTo(0.4, 1.28, -0.25, 1.28);
    profile.quadraticCurveTo(-1.12, 1.26, -1.86, 0.88);
    profile.quadraticCurveTo(-2.14, 0.78, -2.14, 0.24);

    const chassisGeo = new THREE.ExtrudeGeometry(profile, {
      depth: 1.54,
      bevelEnabled: true,
      bevelThickness: 0.1,
      bevelSize: 0.08,
      bevelSegments: 2,
      curveSegments: 8,
    });
    chassisGeo.translate(0, 0, -0.77);
    chassisGeo.userData = { sharedCache: true };

    const cabinGeo = new THREE.BoxGeometry(1.75, 0.44, 1.38);
    cabinGeo.userData = { sharedCache: true };

    const hlGeo = new THREE.BoxGeometry(0.1, 0.12, 1.36);
    hlGeo.userData = { sharedCache: true };

    const tlGeo = new THREE.BoxGeometry(0.1, 0.09, 1.46);
    tlGeo.userData = { sharedCache: true };

    const tireGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.24, 12);
    tireGeo.rotateX(Math.PI / 2);
    tireGeo.userData = { sharedCache: true };

    compactCarGeos = { chassisGeo, cabinGeo, hlGeo, tlGeo, tireGeo };
  }
  return compactCarGeos;
}

function buildCompactCar(THREE, paintColor = 0x1b2c5c, scale = 1, sharedMats = null) {
  const group = new THREE.Group();
  const geos = getCompactCarGeometries(THREE);

  const bodyMat = new THREE.MeshStandardMaterial({ color: paintColor, metalness: 0.45, roughness: 0.28 });
  const glassMat = sharedMats?.glassMat || new THREE.MeshStandardMaterial({ color: 0x111827, metalness: 0.3, roughness: 0.15 });
  const trimMat = sharedMats?.trimMat || new THREE.MeshStandardMaterial({ color: 0x121316, roughness: 0.8 });
  const headlightMat = sharedMats?.headlightMat || new THREE.MeshBasicMaterial({ color: 0xf8fafc });
  const taillightMat = sharedMats?.taillightMat || new THREE.MeshBasicMaterial({ color: 0xef4444 });

  const chassis = new THREE.Mesh(geos.chassisGeo, bodyMat);
  chassis.castShadow = true;
  group.add(chassis);

  const cabin = new THREE.Mesh(geos.cabinGeo, glassMat);
  cabin.position.set(-0.22, 1.0, 0);
  group.add(cabin);

  const hl = new THREE.Mesh(geos.hlGeo, headlightMat);
  hl.position.set(2.14, 0.56, 0);
  group.add(hl);

  const tl = new THREE.Mesh(geos.tlGeo, taillightMat);
  tl.position.set(-2.14, 0.72, 0);
  group.add(tl);

  for (const [wx, wy, wz] of [
    [1.32, 0.34, 0.86],
    [1.32, 0.34, -0.86],
    [-1.3, 0.35, 0.88],
    [-1.3, 0.35, -0.88],
  ]) {
    const tire = new THREE.Mesh(geos.tireGeo, trimMat);
    tire.position.set(wx, wy, wz);
    group.add(tire);
  }

  group.scale.setScalar(scale);
  return group;
}

function buildNightTree(THREE, barkTex, seed = 101) {
  const tree = new THREE.Group();
  const rand = seededRand(seed);

  const barkMat = new THREE.MeshStandardMaterial({
    map: barkTex,
    color: 0x6b5342,
    roughness: 0.9,
  });

  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.22, 1.9, 8), barkMat);
  trunk.position.y = 0.95;
  trunk.castShadow = true;
  trunk.receiveShadow = true;
  tree.add(trunk);

  const branchSpecs = [
    { rotZ: 0.48, rotY: 0.3, len: 1.2, y: 1.5 },
    { rotZ: -0.44, rotY: 2.2, len: 1.25, y: 1.58 },
    { rotZ: 0.38, rotY: 4.1, len: 1.1, y: 1.7 },
    { rotZ: -0.32, rotY: 5.4, len: 0.98, y: 1.78 },
  ];

  const branchGeo = new THREE.CylinderGeometry(0.045, 0.09, 1, 7);
  const tipPositions = [[0, 2.8, 0]];
  for (const b of branchSpecs) {
    const pivot = new THREE.Group();
    pivot.position.y = b.y;
    pivot.rotation.y = b.rotY;
    const arm = new THREE.Mesh(branchGeo, barkMat);
    arm.scale.y = b.len;
    arm.position.y = b.len * 0.5;
    arm.rotation.z = b.rotZ;
    arm.position.x = -Math.sin(b.rotZ) * b.len * 0.45;
    arm.castShadow = true;
    pivot.add(arm);
    tree.add(pivot);

    const dx = -Math.sin(b.rotZ) * b.len * 0.95;
    const dy = b.y + Math.cos(b.rotZ) * b.len * 0.95;
    tipPositions.push([dx * Math.cos(b.rotY), dy, -dx * Math.sin(b.rotY)]);
    for (const side of [-1, 1]) {
      const twig = new THREE.Mesh(branchGeo, barkMat);
      twig.position.set(dx * 0.78, Math.cos(b.rotZ) * b.len * 0.78, 0);
      twig.rotation.set(side * 0.55, 0, b.rotZ + side * 0.75);
      twig.scale.set(0.38, 0.46, 0.38);
      pivot.add(twig);
    }
  }

  const rootGeo = new THREE.CylinderGeometry(0.025, 0.085, 0.58, 6);
  for (let r = 0; r < 5; r++) {
    const root = new THREE.Mesh(rootGeo, barkMat);
    const angle = (r / 5) * Math.PI * 2;
    root.position.set(Math.cos(angle) * 0.17, 0.18, Math.sin(angle) * 0.17);
    root.rotation.set(Math.sin(angle) * 0.85, 0, -Math.cos(angle) * 0.85);
    tree.add(root);
  }

  const leafColors = [0x244d33, 0x326849, 0x183c29, 0x437c4b];
  const leafMats = leafColors.map(
    (c) =>
      new THREE.MeshStandardMaterial({
        color: c,
        roughness: 0.84,
        metalness: 0.04,
      }),
  );

  const clumpGeo = new THREE.IcosahedronGeometry(1, 1);
  const leafGeo = new THREE.SphereGeometry(1, 5, 3);
  const pose = new THREE.Object3D();
  for (let color = 0; color < leafMats.length; color++) {
    const canopy = new THREE.InstancedMesh(clumpGeo, leafMats[color], tipPositions.length * 2);
    const leaves = new THREE.InstancedMesh(leafGeo, leafMats[color], tipPositions.length * 24);
    for (let t = 0; t < tipPositions.length; t++) {
      const [tx, ty, tz] = tipPositions[t];
      for (let j = 0; j < 2; j++) {
        const radius = 0.38 + rand() * 0.22;
        pose.position.set(tx + (rand() - 0.5) * 1.05, ty + (rand() - 0.3) * 0.65, tz + (rand() - 0.5) * 1.05);
        pose.scale.set(radius * 1.25, radius * (0.8 + rand() * 0.3), radius);
        pose.rotation.set(rand() * 2, rand() * 2, rand() * 2);
        pose.updateMatrix();
        canopy.setMatrixAt(t * 2 + j, pose.matrix);
      }
      for (let j = 0; j < 24; j++) {
        const angle = rand() * Math.PI * 2;
        const spread = 0.45 + rand() * 0.48;
        pose.position.set(tx + Math.cos(angle) * spread, ty + (rand() - 0.4) * 1.0, tz + Math.sin(angle) * spread);
        pose.scale.set(0.065 + rand() * 0.055, 0.018, 0.13 + rand() * 0.08);
        pose.rotation.set(rand() * 1.5, angle, rand() * 0.8);
        pose.updateMatrix();
        leaves.setMatrixAt(t * 24 + j, pose.matrix);
      }
    }
    canopy.castShadow = true;
    canopy.receiveShadow = true;
    leaves.receiveShadow = true;
    tree.add(canopy, leaves);
  }

  return tree;
}

function buildStreetlight(THREE, groundPoolTex, spotIntensity = 52) {
  const poleGroup = new THREE.Group();
  const poleMat = new THREE.MeshStandardMaterial({
    color: 0x20252e,
    metalness: 0.72,
    roughness: 0.38,
  });

  const baseFlange = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, 0.28, 10), poleMat);
  baseFlange.position.y = 0.14;
  poleGroup.add(baseFlange);

  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.09, 5.8, 10), poleMat);
  mast.position.y = 2.9;
  mast.castShadow = true;
  poleGroup.add(mast);

  const arm = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.065, 0.075), poleMat);
  arm.position.set(0.72, 5.76, 0);
  arm.rotation.z = 0.08;
  poleGroup.add(arm);

  const head = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.09, 0.28), poleMat);
  head.position.set(1.42, 5.8, 0);
  poleGroup.add(head);

  const bulb = new THREE.Mesh(
    new THREE.BoxGeometry(0.44, 0.03, 0.2),
    new THREE.MeshStandardMaterial({
      color: 0xfff7ed,
      emissive: 0xffd89b,
      emissiveIntensity: 3.8,
    }),
  );
  bulb.position.set(1.42, 5.75, 0);
  poleGroup.add(bulb);

  const groundPool = new THREE.Mesh(
    new THREE.PlaneGeometry(5.8, 5.2),
    new THREE.MeshBasicMaterial({
      map: groundPoolTex,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  groundPool.rotation.x = -Math.PI / 2;
  groundPool.position.set(1.42, -0.144, 0);
  poleGroup.add(groundPool);

  if (spotIntensity > 0) {
    const spot = new THREE.SpotLight(0xffe6bd, spotIntensity, 22, Math.PI * 0.34, 0.65, 1.2);
    spot.position.set(1.42, 5.7, 0);
    spot.castShadow = false;

    const target = new THREE.Object3D();
    target.position.set(1.42, 0, 0.65);
    poleGroup.add(target);
    spot.target = target;
    poleGroup.add(spot);
  }

  return poleGroup;
}

function buildFloodlightTower(THREE, groundPoolTex, horizTargetZ, withSpot = true) {
  const tower = new THREE.Group();
  const steelMat = new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.72, roughness: 0.35 });
  const housingMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.6, roughness: 0.4 });
  const lensMat = new THREE.MeshStandardMaterial({
    color: 0xfffbeb,
    emissive: 0xfef3c7,
    emissiveIntensity: 3.8,
  });

  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.42, 0.5, 8), steelMat);
  base.position.y = 0.25;
  tower.add(base);

  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.2, 8.6, 8), steelMat);
  pole.position.y = 4.5;
  pole.castShadow = true;
  tower.add(pole);

  const crossbar = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.14, 0.14), steelMat);
  crossbar.position.y = 8.8;
  tower.add(crossbar);

  const pitchDown = Math.atan2(8.78, Math.max(0.5, horizTargetZ - 0.16));

  for (const hx of [-0.45, 0.45]) {
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.32, 0.26), housingMat);
    head.position.set(hx, 8.92, 0.04);
    head.rotation.x = pitchDown;
    tower.add(head);

    const lens = new THREE.Mesh(new THREE.PlaneGeometry(0.46, 0.24), lensMat);
    lens.position.set(hx, 8.84, 0.18);
    lens.rotation.x = pitchDown;
    tower.add(lens);
  }

  const lampOrigin = new THREE.Vector3(0, 8.82, 0.16);
  const localTarget = new THREE.Vector3(0, 0.04, horizTargetZ);

  const groundPool = new THREE.Mesh(
    new THREE.PlaneGeometry(9.5, 9.5),
    new THREE.MeshBasicMaterial({
      map: groundPoolTex,
      transparent: true,
      opacity: 0.58,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  groundPool.rotation.x = -Math.PI / 2;
  groundPool.position.set(0, 0.026, horizTargetZ * 0.88);
  tower.add(groundPool);

  if (withSpot) {
    const beamTarget = new THREE.Object3D();
    beamTarget.position.copy(localTarget);
    const spot = new THREE.SpotLight(0xfff1d6, 75, 42, Math.PI * 0.34, 0.75, 1.15);
    spot.position.copy(lampOrigin);
    spot.castShadow = false;
    spot.target = beamTarget;
    tower.add(beamTarget);
    tower.add(spot);
  }

  return tower;
}

function disposeSceneResources(scene) {
  const geometries = new Set();
  const materials = new Set();
  const textures = new Set();
  const bitmaps = new Set();
  scene.traverse((obj) => {
    if (obj.geometry && !obj.geometry.userData?.sharedCache && !geometries.has(obj.geometry)) {
      geometries.add(obj.geometry);
      obj.geometry.dispose();
    }
    if (obj.material) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (!m || materials.has(m)) continue;
        materials.add(m);
        for (const value of Object.values(m)) {
          if (!value?.isTexture || value.userData?.sharedCache || textures.has(value)) continue;
          textures.add(value);
          value.dispose();
          const image = value.source?.data || value.image;
          if (typeof ImageBitmap !== "undefined" && image instanceof ImageBitmap) bitmaps.add(image);
        }
        m.dispose();
      }
    }
  });
  for (const bitmap of bitmaps) bitmap.close();
}

export async function mountHero3DScene(canvas, { pausedRef = { paused: false }, signal } = {}) {
  if (!canvas || signal?.aborted) return () => {};
  canvas.removeAttribute("data-scene-ready");
  const THREE = await getThree();
  if (signal?.aborted || !canvas.isConnected) return () => {};
  if (!THREE) return mountHeroFallback2D(canvas);

  let disposed = false;
  const motionPreference = window.matchMedia?.("(prefers-reduced-motion: reduce)");
  let reducedMotion = motionPreference?.matches || false;
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
  } catch {
    return mountHeroFallback2D(canvas);
  }

  const isCompactViewport = window.innerWidth <= 1024;
  canvas.style.pointerEvents = "none";
  canvas.style.userSelect = "none";
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.24;

  const maxAniso = Math.min(2, renderer.capabilities?.getMaxAnisotropy?.() || 2);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x050505);
  scene.fog = new THREE.FogExp2(0x050505, 0.012);

  const envBundle = createProceduralNightEnv(THREE, renderer);
  scene.environment = envBundle.envMap;

  const camera = new THREE.PerspectiveCamera(35, 16 / 9, 0.1, 140);
  camera.position.set(5.6, 2.65, 8.35);
  camera.lookAt(0.35, 0.85, -0.35);

  scene.add(new THREE.HemisphereLight(0x94a3b8, 0x0b0d12, 1.05));

  const keyLight = new THREE.DirectionalLight(0xffe9c8, 1.75);
  keyLight.position.set(6, 12, 8);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(512, 512);
  keyLight.shadow.camera.near = 1;
  keyLight.shadow.camera.far = 36;
  keyLight.shadow.camera.left = -10;
  keyLight.shadow.camera.right = 10;
  keyLight.shadow.camera.top = 10;
  keyLight.shadow.camera.bottom = -10;
  scene.add(keyLight);

  const moonLight = new THREE.DirectionalLight(0x93c5fd, 1.35);
  moonLight.position.set(-10, 13, 9);
  scene.add(moonLight);

  const world = new THREE.Group();
  world.position.set(0.95, -0.15, 0);
  world.rotation.y = -0.14;
  scene.add(world);

  const asphaltMap = getAsphaltTexture(THREE, 21, 8, maxAniso);
  const paverMap = getPaverTexture(THREE, 38, 4, maxAniso);
  const barkTex = getBarkTexture(THREE);
  const facadeTexMain = getFacadeTextures(THREE, "facadeMain", 6, 8, 7721);
  const facadeTexSide = getFacadeTextures(THREE, "facadeUrban", 5, 6, 4419);
  const groundPoolTex = getGroundPoolTexture(THREE);
  const rainSpriteTex = getRainDropSprite(THREE);

  const asphaltMat = new THREE.MeshStandardMaterial({
    map: asphaltMap,
    roughness: 0.24,
    metalness: 0.34,
    envMapIntensity: 1.35,
  });

  const slabEdgeMat = new THREE.MeshStandardMaterial({ color: 0x14161b, roughness: 0.9 });
  const asphaltDeck = new THREE.Mesh(new THREE.BoxGeometry(76.0, 0.34, 28.0), [
    slabEdgeMat,
    slabEdgeMat,
    asphaltMat,
    slabEdgeMat,
    slabEdgeMat,
    slabEdgeMat,
  ]);
  asphaltDeck.position.set(-2.0, -0.17, 1.8);
  asphaltDeck.receiveShadow = true;
  world.add(asphaltDeck);

  const sidewalkMat = new THREE.MeshStandardMaterial({
    map: paverMap,
    roughness: 0.56,
    metalness: 0.14,
  });
  const sidewalk = new THREE.Mesh(new THREE.BoxGeometry(76.0, 0.16, 4.4), sidewalkMat);
  sidewalk.position.set(-2.0, 0.08, -4.6);
  sidewalk.receiveShadow = true;
  world.add(sidewalk);

  const curbMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.78 });
  const frontCurb = new THREE.Mesh(new THREE.BoxGeometry(76.0, 0.17, 0.15), curbMat);
  frontCurb.position.set(-2.0, 0.085, -2.38);
  frontCurb.receiveShadow = true;
  world.add(frontCurb);

  const stripeMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.5 });
  const stallLineGeo = new THREE.BoxGeometry(0.08, 0.014, 5.4);
  for (let i = 0; i <= 18; i++) {
    const x = -25.65 + i * 2.7;
    const stallLine = new THREE.Mesh(stallLineGeo, stripeMat);
    stallLine.position.set(x, 0.008, 0.65);
    stallLine.receiveShadow = true;
    world.add(stallLine);
  }
  const rearStripe = new THREE.Mesh(new THREE.BoxGeometry(48.68, 0.014, 0.08), stripeMat);
  rearStripe.position.set(-1.35, 0.008, -2.02);
  world.add(rearStripe);

  for (const [bx, code] of [
    [-10.8, "A-05"],
    [-8.1, "A-04"],
    [-2.7, "A-02"],
    [0, "A-01"],
    [2.7, "A-03"],
    [5.4, "B-01"],
    [8.1, "B-02"],
  ]) {
    const stencil = new THREE.Mesh(
      new THREE.PlaneGeometry(1.05, 0.52),
      new THREE.MeshBasicMaterial({ map: getBayStencilTexture(THREE, code), transparent: true, opacity: 0.85 }),
    );
    stencil.rotation.x = -Math.PI / 2;
    stencil.position.set(bx, 0.012, 2.95);
    world.add(stencil);
  }

  const stopperMat = new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.6 });
  const stopperStripeMat = new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.55 });
  const stopGeo = new THREE.BoxGeometry(1.44, 0.12, 0.22);
  const stopBandGeo = new THREE.BoxGeometry(0.42, 0.124, 0.224);
  for (let i = 0; i < 18; i++) {
    const x = -24.3 + i * 2.7;
    const stop = new THREE.Mesh(stopGeo, stopperMat);
    stop.position.set(x, 0.06, -1.62);
    stop.castShadow = true;
    world.add(stop);

    const yellowBand = new THREE.Mesh(stopBandGeo, stopperStripeMat);
    yellowBand.position.set(x, 0.06, -1.62);
    world.add(yellowBand);
  }

  const concreteWallMat = new THREE.MeshStandardMaterial({ color: 0x1a1e26, roughness: 0.82 });
  const facadeMatMain = new THREE.MeshStandardMaterial({
    map: facadeTexMain.map,
    emissiveMap: facadeTexMain.emissiveMap,
    emissive: new THREE.Color(0xffffff),
    emissiveIntensity: 1.0,
    roughness: 0.3,
    metalness: 0.55,
  });
  const facadeMatSide = new THREE.MeshStandardMaterial({
    map: facadeTexSide.map,
    emissiveMap: facadeTexSide.emissiveMap,
    emissive: new THREE.Color(0xffffff),
    emissiveIntensity: 0.88,
    roughness: 0.35,
    metalness: 0.45,
  });

  const buildingGroup = new THREE.Group();
  buildingGroup.position.set(-1.1, 0, -7.8);
  const detailGeo = new THREE.BoxGeometry(1, 1, 1);
  const detailMaterials = {
    stone: new THREE.MeshStandardMaterial({ color: 0x3a424d, roughness: 0.72 }),
    metal: new THREE.MeshStandardMaterial({ color: 0x151c26, metalness: 0.65, roughness: 0.32 }),
    planter: new THREE.MeshStandardMaterial({ color: 0x73574a, roughness: 0.9 }),
    green: new THREE.MeshStandardMaterial({ color: 0x315b3b, roughness: 0.84 }),
    warm: new THREE.MeshStandardMaterial({ color: 0xf6d8a3, emissive: 0xffcd82, emissiveIntensity: 0.95 }),
  };
  const detailSpecs = Object.fromEntries(Object.keys(detailMaterials).map((key) => [key, []]));
  const detailBox = (material, x, y, z, w, h, d) => detailSpecs[material].push([x, y, z, w, h, d]);

  const tower = new THREE.Mesh(new THREE.BoxGeometry(12.4, 10.6, 4.2), [
    concreteWallMat,
    concreteWallMat,
    concreteWallMat,
    concreteWallMat,
    facadeMatMain,
    concreteWallMat,
  ]);
  tower.position.set(0, 5.3, 0);
  tower.receiveShadow = true;
  buildingGroup.add(tower);

  const cornice = new THREE.Mesh(new THREE.BoxGeometry(12.7, 0.3, 4.5), concreteWallMat);
  cornice.position.set(0, 10.65, 0);
  buildingGroup.add(cornice);

  const balconyGlassMat = new THREE.MeshPhysicalMaterial({
    color: 0x334155,
    metalness: 0.65,
    roughness: 0.15,
    transparent: true,
    opacity: 0.58,
  });
  for (const by of [4.2, 6.1, 8.0]) {
    for (const bx of [-3.4, 2.2]) {
      const slab = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.1, 0.65), concreteWallMat);
      slab.position.set(bx, by, 2.38);
      buildingGroup.add(slab);

      const rail = new THREE.Mesh(new THREE.BoxGeometry(2.56, 0.42, 0.05), balconyGlassMat);
      rail.position.set(bx, by + 0.25, 2.68);
      buildingGroup.add(rail);
      detailBox("metal", bx, by + 0.48, 2.68, 2.64, 0.035, 0.06);
      detailBox("warm", bx, by - 0.065, 2.55, 2.35, 0.025, 0.04);
      detailBox("planter", bx + 0.65, by + 0.15, 2.39, 0.65, 0.24, 0.3);
      for (let p = 0; p < 4; p++) {
        detailBox("green", bx + 0.42 + p * 0.15, by + 0.34 + (p % 2) * 0.08, 2.41, 0.17, 0.23, 0.25);
      }
    }
  }

  const canopy = new THREE.Mesh(new THREE.BoxGeometry(4.6, 0.14, 1.75), balconyGlassMat);
  canopy.position.set(-1.6, 2.45, 2.75);
  buildingGroup.add(canopy);

  const canopyGlow = new THREE.Mesh(
    new THREE.BoxGeometry(3.8, 0.04, 0.95),
    new THREE.MeshStandardMaterial({ color: 0xfef3c7, emissive: 0xfde68a, emissiveIntensity: 1.5 }),
  );
  canopyGlow.position.set(-1.6, 2.37, 2.7);
  buildingGroup.add(canopyGlow);

  for (const fy of [1.8, 3.55, 5.3, 7.05, 8.8, 10.45]) {
    detailBox("stone", 0, fy, 2.13, 12.48, 0.1, 0.12);
  }
  for (const fx of [-6.0, -4.5, -0.15, 4.5, 6.0]) {
    detailBox("stone", fx, 5.3, 2.15, 0.11, 10.6, 0.15);
  }
  detailBox("metal", -1.6, 1.22, 2.16, 3.2, 2.4, 0.12);
  detailBox("warm", -1.6, 1.22, 2.24, 2.9, 2.22, 0.04);
  for (const fx of [-3.05, -1.6, -0.15]) {
    detailBox("metal", fx, 1.22, 2.29, 0.055, 2.25, 0.05);
  }
  detailBox("metal", -1.6, 1.85, 2.29, 2.95, 0.055, 0.05);
  detailBox("metal", -1.6, 0.72, 2.29, 2.95, 0.035, 0.05);
  detailBox("metal", -1.48, 1.05, 2.35, 0.035, 0.38, 0.06);
  detailBox("stone", -1.6, 0.06, 2.85, 3.9, 0.12, 1.2);
  for (const fx of [-5.55, 1.35, 5.35]) {
    detailBox("metal", fx, 2.1, 2.23, 0.18, 0.5, 0.14);
    detailBox("warm", fx, 2.1, 2.31, 0.095, 0.34, 0.045);
  }
  for (const fx of [-3.5, -2.55, -0.65, 0.3]) {
    detailBox("metal", fx, 2.45, 2.72, 0.035, 0.15, 1.7);
  }
  detailBox("metal", 1.7, 10.96, -0.15, 3.3, 0.48, 2.5);
  detailBox("stone", 1.7, 11.22, -0.15, 3.48, 0.09, 2.65);
  for (const fx of [-4.4, -3.1]) {
    detailBox("metal", fx, 10.98, 0.1, 0.95, 0.5, 1.05);
    for (let vent = 0; vent < 4; vent++) {
      detailBox("stone", fx - 0.32 + vent * 0.2, 11.24, 0.1, 0.07, 0.025, 0.78);
    }
  }
  for (const fx of [-5.55, 4.8]) {
    detailBox("planter", fx, 10.95, 1.45, 0.9, 0.28, 0.52);
    detailBox("green", fx, 11.18, 1.45, 0.84, 0.32, 0.48);
  }
  const detailPose = new THREE.Object3D();
  for (const [material, specs] of Object.entries(detailSpecs)) {
    const mesh = new THREE.InstancedMesh(detailGeo, detailMaterials[material], specs.length);
    for (let i = 0; i < specs.length; i++) {
      const [x, y, z, w, h, d] = specs[i];
      detailPose.position.set(x, y, z);
      detailPose.scale.set(w, h, d);
      detailPose.updateMatrix();
      mesh.setMatrixAt(i, detailPose.matrix);
    }
    mesh.receiveShadow = true;
    buildingGroup.add(mesh);
  }

  const signCanvas = document.createElement("canvas");
  signCanvas.width = 512;
  signCanvas.height = 96;
  const signCtx = signCanvas.getContext("2d");
  signCtx.fillStyle = "#131c27";
  signCtx.fillRect(0, 0, 512, 96);
  signCtx.fillStyle = "#f5deb9";
  signCtx.font = "700 68px sans-serif";
  signCtx.textAlign = "center";
  signCtx.textBaseline = "middle";
  signCtx.fillText("RCMS", 256, 48);
  signCtx.fillStyle = "#b92938";
  signCtx.fillRect(149, 83, 214, 3);
  const signTexture = new THREE.CanvasTexture(signCanvas);
  if (THREE.SRGBColorSpace) signTexture.colorSpace = THREE.SRGBColorSpace;
  const sign = new THREE.Mesh(
    new THREE.PlaneGeometry(3.0, 0.56),
    new THREE.MeshBasicMaterial({ map: signTexture }),
  );
  sign.position.set(-1.6, 2.84, 2.16);
  buildingGroup.add(sign);

  world.add(buildingGroup);

  const flankBuildings = [
    { x: -30.4, z: -8.0, w: 9.0, h: 9.2, d: 4.6 },
    { x: -21.2, z: -8.1, w: 8.6, h: 7.8, d: 4.4 },
    { x: -11.4, z: -8.0, w: 7.8, h: 8.4, d: 4.4 },
    { x: 9.8, z: -8.0, w: 8.0, h: 9.4, d: 4.4 },
    { x: 19.4, z: -8.1, w: 8.6, h: 8.0, d: 4.4 },
    { x: 28.8, z: -8.0, w: 9.0, h: 9.6, d: 4.6 },
  ];
  for (const fb of flankBuildings) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(fb.w, fb.h, fb.d), [
      concreteWallMat,
      concreteWallMat,
      concreteWallMat,
      concreteWallMat,
      facadeMatSide,
      concreteWallMat,
    ]);
    m.position.set(fb.x, fb.h / 2, fb.z);
    world.add(m);
  }

  const skylineSpecs = [
    [-36, -17, 7.6, 15.5, 5],
    [-25, -18, 7.2, 17.5, 5],
    [-15, -17, 6.8, 15.0, 5],
    [-6.5, -18.5, 7.2, 18.5, 5],
    [4.5, -17.5, 6.8, 16.5, 5],
    [15.5, -17, 6.8, 14.5, 5],
    [25.5, -18, 7.2, 17.0, 5],
    [32, -16.5, 6.8, 14.0, 5],
  ];
  const skylineMat = new THREE.MeshStandardMaterial({
    map: facadeTexSide.map,
    emissiveMap: facadeTexSide.emissiveMap,
    emissive: new THREE.Color(0xffffff),
    emissiveIntensity: 0.48,
    roughness: 0.5,
  });
  for (const [sx, sz, sw, sh, sd] of skylineSpecs) {
    const towerBg = new THREE.Mesh(new THREE.BoxGeometry(sw, sh, sd), skylineMat);
    towerBg.position.set(sx, sh / 2, sz);
    world.add(towerBg);
  }

  const soilMat = new THREE.MeshStandardMaterial({ color: 0x1c1714, roughness: 0.95 });
  const planterPositions = [
    [-21.5, -4.4, 2.0, 1.55, 0.96, 405],
    [-14.8, -4.35, 2.1, 1.65, 1.04, 309],
    [-5.45, -3.55, 1.95, 1.55, 0.92, 207],
    [4.15, -3.55, 2.25, 1.75, 1.12, 101],
    [11.8, -4.35, 2.1, 1.65, 1.02, 508],
    [18.6, -4.4, 2.0, 1.55, 0.95, 612],
  ];
  for (const [px, pz, pw, pd, tScale, seed] of planterPositions) {
    const planterGroup = new THREE.Group();
    planterGroup.position.set(px, 0.16, pz);

    const wall = new THREE.Mesh(new THREE.BoxGeometry(pw, 0.34, pd), curbMat);
    wall.position.y = 0.17;
    wall.receiveShadow = true;
    planterGroup.add(wall);

    const soil = new THREE.Mesh(new THREE.BoxGeometry(pw - 0.25, 0.36, pd - 0.25), soilMat);
    soil.position.y = 0.175;
    planterGroup.add(soil);

    const tree = buildNightTree(THREE, barkTex, seed);
    tree.position.set(0, 0.32, 0);
    tree.scale.setScalar(tScale);
    planterGroup.add(tree);

    world.add(planterGroup);
  }

  const poleFarLeft = buildStreetlight(THREE, groundPoolTex, 40);
  poleFarLeft.position.set(-14.2, 0.16, -3.05);
  poleFarLeft.rotation.y = -Math.PI / 2;
  world.add(poleFarLeft);

  const poleLeft = buildStreetlight(THREE, groundPoolTex, 26);
  poleLeft.position.set(-7.9, 0.16, -2.75);
  poleLeft.rotation.y = -Math.PI / 2;
  world.add(poleLeft);

  const poleMain = buildStreetlight(THREE, groundPoolTex, 54);
  poleMain.position.set(-1.35, 0.16, -2.75);
  poleMain.rotation.y = -Math.PI / 2;
  world.add(poleMain);

  const poleRight = buildStreetlight(THREE, groundPoolTex, 48);
  poleRight.position.set(5.45, 0.16, -2.75);
  poleRight.rotation.y = -Math.PI / 2;
  world.add(poleRight);

  const carMount = new THREE.Group();
  carMount.position.set(0, 0.01, 0.55);
  world.add(carMount);

  const rainRand = seededRand(8842);
  const dropCount = isCompactViewport ? 280 : 680;
  const rainPos = new Float32Array(dropCount * 6);
  const rainVelY = new Float32Array(dropCount);
  const rainLen = new Float32Array(dropCount);
  const rainVx = -0.36;

  for (let i = 0; i < dropCount; i++) {
    const x = -24.0 + rainRand() * 44.0;
    const y = 0.02 + rainRand() * 10.48;
    const z = -6.5 + rainRand() * 13.8;
    const vy = -(7.5 + rainRand() * 3.0);
    const len = 0.22 + rainRand() * 0.2;
    const sx = (rainVx / Math.abs(vy)) * len;
    rainVelY[i] = vy;
    rainLen[i] = len;

    const base = i * 6;
    rainPos[base] = x;
    rainPos[base + 1] = y;
    rainPos[base + 2] = z;
    rainPos[base + 3] = x - sx;
    rainPos[base + 4] = y + len;
    rainPos[base + 5] = z;
  }

  const rainGeo = new THREE.BufferGeometry();
  const rainAttr = new THREE.BufferAttribute(rainPos, 3);
  rainAttr.setUsage(THREE.DynamicDrawUsage);
  rainGeo.setAttribute("position", rainAttr);
  const rainMesh = new THREE.LineSegments(
    rainGeo,
    new THREE.LineBasicMaterial({
      color: 0xdbeafe,
      transparent: true,
      opacity: 0.32,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  rainMesh.frustumCulled = false;
  world.add(rainMesh);

  const splashSlotCount = isCompactViewport ? 48 : 96;
  const dropletsPerSplash = 5;
  const splashVertCount = splashSlotCount * dropletsPerSplash;
  const splashPos = new Float32Array(splashVertCount * 3);
  const splashVel = new Float32Array(splashVertCount * 3);
  const splashColor = new Float32Array(splashVertCount * 3);
  const splashAge = new Float32Array(splashVertCount);
  const splashDuration = new Float32Array(splashVertCount);
  const splashActive = new Uint8Array(splashVertCount);
  for (let i = 0; i < splashVertCount; i++) {
    splashPos[i * 3 + 1] = -50;
  }
  const splashGeo = new THREE.BufferGeometry();
  const splashAttr = new THREE.BufferAttribute(splashPos, 3);
  splashAttr.setUsage(THREE.DynamicDrawUsage);
  splashGeo.setAttribute("position", splashAttr);
  const splashColorAttr = new THREE.BufferAttribute(splashColor, 3);
  splashColorAttr.setUsage(THREE.DynamicDrawUsage);
  splashGeo.setAttribute("color", splashColorAttr);
  const splashPoints = new THREE.Points(
    splashGeo,
    new THREE.PointsMaterial({
      map: rainSpriteTex,
      size: 0.06,
      transparent: true,
      opacity: 0.75,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexColors: true,
    }),
  );
  splashPoints.frustumCulled = false;
  world.add(splashPoints);

  const rippleCount = 24;
  const rippleGeo = new THREE.RingGeometry(0.03, 0.055, 16);
  rippleGeo.rotateX(-Math.PI / 2);
  const rippleMat = new THREE.MeshBasicMaterial({
    color: 0xbfdbfe,
    transparent: true,
    opacity: 0.34,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const rippleMesh = new THREE.InstancedMesh(rippleGeo, rippleMat, rippleCount);
  rippleMesh.frustumCulled = false;
  const rippleLife = new Float32Array(rippleCount);
  const rippleOriginX = new Float32Array(rippleCount);
  const rippleOriginZ = new Float32Array(rippleCount);
  const dummyObj = new THREE.Object3D();
  const tempColor = new THREE.Color();
  for (let r = 0; r < rippleCount; r++) {
    rippleLife[r] = -1;
    dummyObj.position.set(0, -50, 0);
    dummyObj.scale.setScalar(0.001);
    dummyObj.updateMatrix();
    rippleMesh.setMatrixAt(r, dummyObj.matrix);
    rippleMesh.setColorAt(r, tempColor.setRGB(0, 0, 0));
  }
  rippleMesh.instanceMatrix.needsUpdate = true;
  if (rippleMesh.instanceColor) rippleMesh.instanceColor.needsUpdate = true;
  world.add(rippleMesh);

  let nextSplashSlot = 0;
  let nextRippleSlot = 0;
  let splashBudget = 0;

  const spawnSplashAndRipple = (hx, hz) => {
    const startIdx = nextSplashSlot * dropletsPerSplash;
    nextSplashSlot = (nextSplashSlot + 1) % splashSlotCount;
    for (let k = 0; k < dropletsPerSplash; k++) {
      const idx = startIdx + k;
      const p3 = idx * 3;
      const ang = (k / dropletsPerSplash) * Math.PI * 2 + rainRand() * 0.6;
      const spd = 0.25 + rainRand() * 0.55;
      splashPos[p3] = hx;
      splashPos[p3 + 1] = 0.02;
      splashPos[p3 + 2] = hz;
      splashVel[p3] = Math.cos(ang) * spd;
      splashVel[p3 + 1] = 0.9 + rainRand() * 0.85;
      splashVel[p3 + 2] = Math.sin(ang) * spd;
      splashAge[idx] = 0;
      splashDuration[idx] = (2 * splashVel[p3 + 1]) / 9.8;
      splashColor[p3] = 0.7;
      splashColor[p3 + 1] = 0.85;
      splashColor[p3 + 2] = 1;
      splashActive[idx] = 1;
    }

    const rIdx = nextRippleSlot;
    nextRippleSlot = (nextRippleSlot + 1) % rippleCount;
    rippleLife[rIdx] = 0.001;
    rippleOriginX[rIdx] = hx;
    rippleOriginZ[rIdx] = hz;
  };

  let sceneReady = false;
  let renderWidth = 0;
  let renderHeight = 0;
  let renderPixelRatio = 0;

  const renderOnce = () => {
    if (disposed || !sceneReady || !canvas.isConnected) return;
    renderer.render(scene, camera);
  };

  const resize = () => {
    if (disposed || !canvas.isConnected) return;
    const w = Math.max(320, canvas.clientWidth || canvas.parentElement?.clientWidth || 1200);
    const h = Math.max(360, canvas.clientHeight || canvas.parentElement?.clientHeight || 600);
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 1.2, Math.sqrt((1920 * 1080) / (w * h)));
    if (w === renderWidth && h === renderHeight && pixelRatio === renderPixelRatio) return;
    renderWidth = w;
    renderHeight = h;
    renderPixelRatio = pixelRatio;
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderOnce();
  };
  resize();
  window.addEventListener("resize", resize);

  let rafId = 0;
  let isVisible = true;
  let lastTime = performance.now();
  let nextFrameTime = lastTime;
  const frameInterval = 1000 / 30;

  const resumeAnimation = () => {
    if (disposed || !sceneReady || !canvas.isConnected || !isVisible || document.hidden || rafId || reducedMotion) return;
    lastTime = performance.now();
    nextFrameTime = lastTime + frameInterval;
    rafId = requestAnimationFrame(tick);
  };

  const tick = (now) => {
    rafId = 0;
    if (disposed || !sceneReady || !canvas.isConnected || !isVisible || document.hidden || reducedMotion) return;
    if (now + 0.5 < nextFrameTime) {
      rafId = requestAnimationFrame(tick);
      return;
    }
    nextFrameTime += frameInterval;
    if (nextFrameTime <= now) nextFrameTime = now + frameInterval;
    const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) * 0.001));
    const splashDt = dt * 0.8;
    lastTime = now;
    if (pausedRef.paused) {
      rafId = requestAnimationFrame(tick);
      return;
    }

    splashBudget = Math.min(6, splashBudget + dt * (isCompactViewport ? 34 : 68));
    for (let i = 0; i < dropCount; i++) {
      const base = i * 6;
      const vy = rainVelY[i];
      let x = rainPos[base] + rainVx * dt;
      let y = rainPos[base + 1] + vy * dt;
      let z = rainPos[base + 2];

      const surfaceY = z < -2.38 ? 0.18 : 0.02;
      if (y <= surfaceY) {
        const overCar = x > -2.4 && x < 2.4 && z > -0.8 && z < 1.9;
        if (!overCar && splashBudget >= 1 && x >= -19.0 && x <= 16.0 && z >= -2.25 && z <= 6.2) {
          const hitTime = Math.max(0, (rainPos[base + 1] - surfaceY) / -vy);
          const hitX = rainPos[base] + rainVx * hitTime;
          spawnSplashAndRipple(hitX, z);
          splashBudget -= 1;
        }
        x = -24.0 + rainRand() * 44.0;
        y = 9.5 + rainRand() * 1.6;
        z = -6.5 + rainRand() * 13.8;
      }

      const len = rainLen[i];
      const sx = (rainVx / Math.abs(vy)) * len;
      rainPos[base] = x;
      rainPos[base + 1] = y;
      rainPos[base + 2] = z;
      rainPos[base + 3] = x - sx;
      rainPos[base + 4] = y + len;
      rainPos[base + 5] = z;
    }
    rainAttr.needsUpdate = true;

    let splashDirty = false;
    for (let i = 0; i < splashVertCount; i++) {
      if (!splashActive[i]) continue;
      splashDirty = true;
      const p3 = i * 3;
      splashAge[i] += splashDt;
      const age = splashAge[i];
      const fade = Math.max(0, 1 - age / splashDuration[i]);
      splashPos[p3] += splashVel[p3] * splashDt;
      splashPos[p3 + 1] = 0.02 + splashVel[p3 + 1] * age - 4.9 * age * age;
      splashPos[p3 + 2] += splashVel[p3 + 2] * splashDt;
      splashColor[p3] = fade * 0.7;
      splashColor[p3 + 1] = fade * 0.85;
      splashColor[p3 + 2] = fade;
      if (age >= splashDuration[i]) {
        splashActive[i] = 0;
        splashPos[p3 + 1] = -50;
      }
    }
    if (splashDirty) {
      splashAttr.needsUpdate = true;
      splashColorAttr.needsUpdate = true;
    }

    let rippleDirty = false;
    for (let r = 0; r < rippleCount; r++) {
      if (rippleLife[r] <= 0) continue;
      rippleDirty = true;
      rippleLife[r] += dt;
      const prog = rippleLife[r] / 0.75;
      if (prog >= 1) {
        rippleLife[r] = -1;
        dummyObj.position.set(0, -50, 0);
        dummyObj.scale.setScalar(0.001);
        dummyObj.updateMatrix();
        rippleMesh.setMatrixAt(r, dummyObj.matrix);
        rippleMesh.setColorAt(r, tempColor.setRGB(0, 0, 0));
      } else {
        const sc = 1.0 + prog * 3.8;
        const fade = (1 - prog) * 0.58;
        dummyObj.position.set(rippleOriginX[r], 0.019, rippleOriginZ[r]);
        dummyObj.scale.setScalar(sc);
        dummyObj.updateMatrix();
        rippleMesh.setMatrixAt(r, dummyObj.matrix);
        rippleMesh.setColorAt(r, tempColor.setRGB(fade * 0.75, fade * 0.86, fade));
      }
    }
    if (rippleDirty) {
      rippleMesh.instanceMatrix.needsUpdate = true;
      if (rippleMesh.instanceColor) rippleMesh.instanceColor.needsUpdate = true;
    }

    renderer.render(scene, camera);
    rafId = requestAnimationFrame(tick);
  };

  let observer = null;
  if (typeof IntersectionObserver !== "undefined") {
    observer = new IntersectionObserver(
      ([entry]) => {
        isVisible = entry.isIntersecting;
        if (isVisible) {
          resumeAnimation();
        } else if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
      },
      { threshold: 0.02 },
    );
    observer.observe(canvas);
  }
  const onVisibilityChange = () => {
    if (document.hidden || !isVisible) {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = 0;
    } else {
      resumeAnimation();
    }
  };
  const onMotionChange = () => {
    reducedMotion = motionPreference.matches;
    if (reducedMotion) {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = 0;
    } else {
      resumeAnimation();
    }
  };
  document.addEventListener("visibilitychange", onVisibilityChange);
  motionPreference?.addEventListener?.("change", onMotionChange);

  const cleanup = () => {
    if (disposed) return;
    disposed = true;
    signal?.removeEventListener("abort", cleanup);
    canvas.removeAttribute("data-scene-ready");
    if (rafId) cancelAnimationFrame(rafId);
    if (observer) observer.disconnect();
    window.removeEventListener("resize", resize);
    document.removeEventListener("visibilitychange", onVisibilityChange);
    motionPreference?.removeEventListener?.("change", onMotionChange);
    disposeSceneResources(scene);
    envBundle.dispose();
    renderer.setSize(1, 1, false);
    renderer.dispose();
  };
  if (signal?.aborted) {
    cleanup();
    return cleanup;
  }
  signal?.addEventListener("abort", cleanup, { once: true });

  const LoaderCtor = await getGLTFLoader();
  if (disposed || signal?.aborted) return cleanup;
  if (LoaderCtor) {
    try {
      const loader = new LoaderCtor();
      const response = await fetch("/assets/images/porschecarreragt2004.glb", { signal });
      if (!response.ok) throw new Error(`Hero model request failed: ${response.status}`);
      const buffer = await response.arrayBuffer();
      if (disposed || signal?.aborted) return cleanup;
      const gltf = await loader.parseAsync(buffer, "/assets/images/");
      if (disposed || signal?.aborted) {
        if (gltf?.scene) disposeSceneResources(gltf.scene);
        return cleanup;
      }
      if (!disposed && gltf?.scene) {
        const model = gltf.scene;
        const box = new THREE.Box3().setFromObject(model);
        const size = new THREE.Vector3();
        box.getSize(size);
        const maxHoriz = Math.max(size.x, size.z, 0.001);
        const normScale = 4.45 / maxHoriz;
        model.scale.setScalar(normScale);

        model.updateMatrixWorld(true);
        const scaledBox = new THREE.Box3().setFromObject(model);
        const center = new THREE.Vector3();
        scaledBox.getCenter(center);
        model.position.x -= center.x;
        model.position.z -= center.z;
        model.position.y -= scaledBox.min.y;

        if (size.x > size.z) {
          model.rotation.y = -Math.PI * 0.46;
        } else {
          model.rotation.y = Math.PI * 0.04;
        }

        model.traverse((obj) => {
          if (obj.isMesh) {
            obj.castShadow = true;
            obj.receiveShadow = true;
            const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            for (const m of mats) {
              if (!m) continue;
              m.envMapIntensity = 1.45;
              for (const k of ["map", "normalMap", "roughnessMap", "metalnessMap", "emissiveMap"]) {
                if (m[k]) m[k].anisotropy = maxAniso;
              }
            }
          }
        });
        carMount.add(model);
      }
    } catch {
      if (disposed || signal?.aborted) return cleanup;
      const fallback = buildCompactCar(THREE, 0x1b2c5c, 1.0);
      fallback.rotation.y = -Math.PI * 0.48;
      carMount.add(fallback);
    }
  } else {
    const fallback = buildCompactCar(THREE, 0x1b2c5c, 1.0);
    fallback.rotation.y = -Math.PI * 0.48;
    carMount.add(fallback);
  }

  if (!disposed) {
    scene.updateMatrix();
    scene.matrixAutoUpdate = false;
    world.traverse((object) => {
      object.updateMatrix();
      object.matrixAutoUpdate = false;
    });
    sceneReady = true;
    renderer.shadowMap.needsUpdate = true;
    renderOnce();
    canvas.dataset.sceneReady = "true";
    resumeAnimation();
  }
  return cleanup;
}

function mountHeroFallback2D(canvas) {
  canvas.removeAttribute("data-scene-ready");
  return () => {};
}

export async function mountParking50D3Scene(canvas, { cars = [], sucChua = 50, selectedBayRef, onSelectBay, signal }) {
  if (!canvas || signal?.aborted) return () => {};
  const THREE = await getThree();
  if (!THREE || signal?.aborted || !canvas.isConnected) return () => {};

  let disposed = false;
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  } catch {
    return () => {};
  }

  const isCompactViewport = window.innerWidth <= 1024;
  canvas.style.touchAction = "pan-y";
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isCompactViewport ? 1.1 : 1.35));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.24;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x090b10);
  scene.fog = new THREE.FogExp2(0x090b10, 0.0085);

  const camera = new THREE.PerspectiveCamera(40, 16 / 9, 0.1, 260);
  camera.position.set(-16.5, 19.5, 27.0);
  camera.lookAt(-1.2, 0.2, 0.5);

  scene.add(new THREE.HemisphereLight(0xcbd5e1, 0x111318, 0.95));
  const dir = new THREE.DirectionalLight(0xfff7ed, 1.4);
  dir.position.set(18, 30, 18);
  dir.castShadow = true;
  dir.shadow.mapSize.set(512, 512);
  dir.shadow.camera.near = 2;
  dir.shadow.camera.far = 80;
  dir.shadow.camera.left = -22;
  dir.shadow.camera.right = 22;
  dir.shadow.camera.top = 22;
  dir.shadow.camera.bottom = -22;
  scene.add(dir);

  const rim = new THREE.DirectionalLight(0x93c5fd, 0.65);
  rim.position.set(-18, 12, -14);
  scene.add(rim);

  const lotGroup = new THREE.Group();
  scene.add(lotGroup);

  const maxAniso = Math.min(2, renderer.capabilities?.getMaxAnisotropy?.() || 2);
  const asphaltMap = getAsphaltTexture(THREE, 10, 7, maxAniso);
  const paverMap = getPaverTexture(THREE, 12, 4, maxAniso);
  const barkTex = getBarkTexture(THREE);
  const groundPoolTex = getGroundPoolTexture(THREE);
  const urbanTex = getFacadeTextures(THREE, "facadeUrban", 5, 6, 4419);

  const deckAsphaltMat = new THREE.MeshStandardMaterial({
    map: asphaltMap,
    color: 0x454b55,
    roughness: 0.82,
    metalness: 0.08,
  });
  const cityGroundMat = new THREE.MeshStandardMaterial({ color: 0x161920, roughness: 0.94 });
  const sidewalkMat = new THREE.MeshStandardMaterial({ map: paverMap, roughness: 0.8 });
  const concreteSkirtMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.85 });
  const yellowCurbMat = new THREE.MeshStandardMaterial({ color: 0xd9b80b, roughness: 0.5, metalness: 0.08 });
  const laneDividerMat = new THREE.MeshBasicMaterial({ color: 0xe2e8f0 });
  const lineMat = new THREE.MeshBasicMaterial({ color: 0x9ca3af });
  const greenMat = new THREE.MeshBasicMaterial({ color: 0x4dbd90 });
  const amberMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b });
  const redMat = new THREE.MeshBasicMaterial({ color: 0xe72b3b });
  const selectedMat = new THREE.MeshBasicMaterial({ color: 0xffffff });

  const sharedCarMats = {
    glassMat: new THREE.MeshStandardMaterial({ color: 0x111827, metalness: 0.3, roughness: 0.15 }),
    trimMat: new THREE.MeshStandardMaterial({ color: 0x121316, roughness: 0.8 }),
    headlightMat: new THREE.MeshBasicMaterial({ color: 0xf8fafc }),
    taillightMat: new THREE.MeshBasicMaterial({ color: 0xef4444 }),
  };

  const padGeo = new THREE.BoxGeometry(1.94, 0.04, 2.55);
  const ledGeo = new THREE.BoxGeometry(1.42, 0.055, 0.13);
  const divLineGeo = new THREE.BoxGeometry(0.05, 0.02, 2.55);

  const urbanGround = new THREE.Mesh(new THREE.BoxGeometry(68, 0.4, 52), cityGroundMat);
  urbanGround.position.set(0, -0.82, 0);
  urbanGround.receiveShadow = true;
  lotGroup.add(urbanGround);

  const deckW = 29.0;
  const deckD = 20.6;
  const floor = new THREE.Mesh(new THREE.BoxGeometry(deckW, 0.62, deckD), [
    concreteSkirtMat,
    concreteSkirtMat,
    deckAsphaltMat,
    concreteSkirtMat,
    concreteSkirtMat,
    concreteSkirtMat,
  ]);
  floor.position.set(0.6, -0.31, 0);
  floor.receiveShadow = true;
  lotGroup.add(floor);

  const rampShape = new THREE.Shape();
  rampShape.moveTo(0, -0.62);
  rampShape.lineTo(5.6, -0.62);
  rampShape.lineTo(5.6, 0);
  rampShape.lineTo(2.4, 0);
  rampShape.lineTo(0, -0.62);

  const rampBaseGeo = new THREE.ExtrudeGeometry(rampShape, {
    depth: 5.2,
    bevelEnabled: false,
  });
  rampBaseGeo.translate(-19.5, 0, -2.6);
  const rampMesh = new THREE.Mesh(rampBaseGeo, concreteSkirtMat);
  rampMesh.position.set(0, 0, 5.2);
  rampMesh.receiveShadow = true;
  lotGroup.add(rampMesh);

  const rampTopSlope = new THREE.Mesh(new THREE.BoxGeometry(2.58, 0.06, 5.16), deckAsphaltMat);
  rampTopSlope.rotation.z = Math.atan2(0.62, 2.4);
  rampTopSlope.position.set(-18.3, -0.29, 5.2);
  rampTopSlope.receiveShadow = true;
  lotGroup.add(rampTopSlope);

  const rampFlatBridge = new THREE.Mesh(new THREE.BoxGeometry(3.3, 0.06, 5.16), deckAsphaltMat);
  rampFlatBridge.position.set(-15.5, 0.0, 5.2);
  rampFlatBridge.receiveShadow = true;
  lotGroup.add(rampFlatBridge);

  const rampMedianFlat = new THREE.Mesh(new THREE.BoxGeometry(3.35, 0.14, 0.24), yellowCurbMat);
  rampMedianFlat.position.set(-15.5, 0.07, 5.2);
  lotGroup.add(rampMedianFlat);

  const rampMedianSlope = new THREE.Mesh(new THREE.BoxGeometry(2.58, 0.14, 0.24), yellowCurbMat);
  rampMedianSlope.rotation.z = Math.atan2(0.62, 2.4);
  rampMedianSlope.position.set(-18.3, -0.23, 5.2);
  lotGroup.add(rampMedianSlope);

  const leftIsland = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.14, 11.4), yellowCurbMat);
  leftIsland.position.set(-13.65, 0.07, -3.1);
  lotGroup.add(leftIsland);

  const topCurb = new THREE.Mesh(new THREE.BoxGeometry(25.2, 0.14, 0.32), yellowCurbMat);
  topCurb.position.set(0.6, 0.07, -10.1);
  lotGroup.add(topCurb);

  const rightCurb = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.14, 16.8), yellowCurbMat);
  rightCurb.position.set(14.9, 0.07, -0.4);
  lotGroup.add(rightCurb);

  const cornerCurveGeo = new THREE.CylinderGeometry(1.5, 1.5, 0.13, 14, 1, false, 0, Math.PI / 2);
  const cornerSE = new THREE.Mesh(cornerCurveGeo, yellowCurbMat);
  cornerSE.position.set(13.5, 0.065, 8.7);
  lotGroup.add(cornerSE);

  const cornerNW = new THREE.Mesh(cornerCurveGeo, yellowCurbMat);
  cornerNW.rotation.y = Math.PI;
  cornerNW.position.set(-12.3, 0.065, -8.7);
  lotGroup.add(cornerNW);

  const arrowTex = getLaneArrowTexture(THREE);
  const arrowMat = new THREE.MeshBasicMaterial({ map: arrowTex, transparent: true, opacity: 0.9 });
  for (const ax of [-8.8, -3.2, 2.4, 8.0]) {
    const arrow = new THREE.Mesh(new THREE.PlaneGeometry(1.05, 1.05), arrowMat);
    arrow.rotation.x = -Math.PI / 2;
    arrow.rotation.z = -Math.PI / 2;
    arrow.position.set(ax, 0.015, 8.55);
    lotGroup.add(arrow);
  }
  const rampArrowIn = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 1.0), arrowMat);
  rampArrowIn.rotation.x = -Math.PI / 2;
  rampArrowIn.rotation.z = -Math.PI / 2;
  rampArrowIn.position.set(-15.5, 0.04, 6.4);
  lotGroup.add(rampArrowIn);

  const rampArrowOut = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 1.0), arrowMat);
  rampArrowOut.rotation.x = -Math.PI / 2;
  rampArrowOut.rotation.z = Math.PI / 2;
  rampArrowOut.position.set(-15.5, 0.04, 4.0);
  lotGroup.add(rampArrowOut);

  const lotCenter = [0.6, 0.05, 0];
  const cornerPositions = [
    [-13.4, 0, -9.8],
    [14.6, 0, -9.8],
    [-13.4, 0, 9.6],
    [14.6, 0, 9.6],
  ];
  for (const [tx, ty, tz] of cornerPositions) {
    const dx = lotCenter[0] - tx;
    const dz = lotCenter[2] - tz;
    const yaw = Math.atan2(dx, dz);
    const horizDist = Math.hypot(dx, dz) * 0.68;
    const ft = buildFloodlightTower(THREE, groundPoolTex, horizDist, true);
    ft.position.set(tx, ty, tz);
    ft.rotation.y = yaw;
    lotGroup.add(ft);
  }

  const perimSidewalkBack = new THREE.Mesh(new THREE.BoxGeometry(36, 0.16, 2.8), sidewalkMat);
  perimSidewalkBack.position.set(0.6, -0.54, -12.8);
  lotGroup.add(perimSidewalkBack);

  const perimSidewalkRight = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.16, 26), sidewalkMat);
  perimSidewalkRight.position.set(17.4, -0.54, 0);
  lotGroup.add(perimSidewalkRight);

  const urbanMat = new THREE.MeshStandardMaterial({
    map: urbanTex.map,
    emissiveMap: urbanTex.emissiveMap,
    emissive: new THREE.Color(0xffffff),
    emissiveIntensity: 0.75,
    roughness: 0.45,
  });
  const urbanRoofMat = new THREE.MeshStandardMaterial({ color: 0x1e2430, roughness: 0.85 });

  const cityBlocks = [
    [-12.5, -17.5, 7.2, 6.8, 5.2],
    [-1.2, -18.2, 9.0, 9.4, 5.6],
    [11.4, -17.4, 6.8, 5.8, 5.0],
    [21.6, -8.8, 5.4, 7.6, 7.2],
    [22.0, 4.2, 5.2, 5.2, 6.6],
    [-21.5, -11.5, 5.6, 6.4, 6.8],
  ];
  for (const [bx, bz, bw, bh, bd] of cityBlocks) {
    const bldg = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, bd), [
      urbanMat,
      urbanMat,
      urbanRoofMat,
      urbanRoofMat,
      urbanMat,
      urbanMat,
    ]);
    bldg.position.set(bx, -0.62 + bh / 2, bz);
    lotGroup.add(bldg);
  }

  for (const [tx, tz, sc, sd] of [
    [-8.2, -12.8, 0.9, 501],
    [3.8, -12.8, 1.0, 502],
    [17.4, -5.5, 0.92, 503],
    [17.4, 5.8, 0.88, 504],
  ]) {
    const t = buildNightTree(THREE, barkTex, sd);
    t.position.set(tx, -0.46, tz);
    t.scale.setScalar(sc);
    lotGroup.add(t);
  }

  const parkedByBay = new Map();
  for (const c of cars) {
    if (c.trangThai !== "Đang thuê") {
      parkedByBay.set(Number(c.viTriO) || 1, c);
    }
  }

  const padOccupiedMat = new THREE.MeshStandardMaterial({ color: 0x22252c, roughness: 0.78 });
  const padEmptyMat = new THREE.MeshStandardMaterial({ color: 0x102920, roughness: 0.78 });
  const padSelectedMat = new THREE.MeshStandardMaterial({ color: 0x2563eb, roughness: 0.78 });

  const pickMeshes = [];
  const bayEntries = [];
  const totalBays = Math.max(1, Math.floor(Number(sucChua) || 50));
  const cols = 10;

  const rowZOffsets = [-6.8, -3.3, -0.5, 3.0, 5.8];
  const spineCenters = [-6.8, -1.9, 4.4];
  for (const sz of spineCenters) {
    const spineLine = new THREE.Mesh(new THREE.BoxGeometry(22.4, 0.02, 0.07), laneDividerMat);
    spineLine.position.set(1.2, 0.015, sz === -6.8 ? -8.1 : sz);
    lotGroup.add(spineLine);
  }

  for (let bay = 1; bay <= totalBays; bay++) {
    const rIdx = Math.floor((bay - 1) / cols);
    const cIdx = (bay - 1) % cols;
    const bx = 1.2 + (cIdx - (cols - 1) / 2) * 2.18;
    const bz = rowZOffsets[rIdx] !== undefined ? rowZOffsets[rIdx] : 5.8 + (rIdx - 4) * 3.1;

    const car = parkedByBay.get(bay);
    const isSelected = selectedBayRef.value === bay;
    const defaultPadMat = car ? padOccupiedMat : padEmptyMat;
    const defaultBeaconMat = !car
      ? greenMat
      : car.trangThai === "Sẵn sàng"
        ? greenMat
        : car.trangThai === "Chờ bảo trì"
          ? amberMat
          : redMat;

    const pad = new THREE.Mesh(padGeo, isSelected ? padSelectedMat : defaultPadMat);
    pad.position.set(bx, 0.02, bz);
    pad.userData = { bayNumber: bay };
    pad.receiveShadow = true;
    lotGroup.add(pad);
    pickMeshes.push(pad);

    const led = new THREE.Mesh(ledGeo, isSelected ? selectedMat : defaultBeaconMat);
    const faceSign = rIdx === 1 || rIdx === 3 ? -1 : 1;
    led.position.set(bx, 0.048, bz + faceSign * 1.12);
    lotGroup.add(led);
    bayEntries.push({ bay, pad, led, defaultPadMat, defaultBeaconMat });

    const divLine = new THREE.Mesh(divLineGeo, lineMat);
    divLine.position.set(bx - 1.07, 0.015, bz);
    lotGroup.add(divLine);
    if (cIdx === cols - 1) {
      const endLine = new THREE.Mesh(divLineGeo, lineMat);
      endLine.position.set(bx + 1.07, 0.015, bz);
      lotGroup.add(endLine);
    }

    if (car) {
      const mini = buildCompactCar(THREE, colorHexFromCarColor(car.mau), 0.36, sharedCarMats);
      mini.position.set(bx, 0.04, bz);
      mini.rotation.y = faceSign > 0 ? Math.PI / 2 : -Math.PI / 2;
      mini.traverse((obj) => {
        obj.userData = { bayNumber: bay };
      });
      lotGroup.add(mini);
      pickMeshes.push(mini);
    }
  }

  let yaw = 0.14;
  let pitch = 0;
  let dragging = false;
  let downX = 0;
  let downY = 0;
  let moved = 0;

  const resize = () => {
    if (disposed || !canvas.isConnected) return;
    const w = Math.max(320, canvas.clientWidth || 720);
    const h = Math.max(320, canvas.clientHeight || 460);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  resize();

  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();

  const onDown = (e) => {
    if (e.pointerType === "touch") return;
    dragging = true;
    moved = 0;
    downX = e.clientX;
    downY = e.clientY;
  };
  const onMove = (e) => {
    if (!dragging || e.pointerType === "touch") return;
    const dx = e.clientX - downX;
    const dy = e.clientY - downY;
    moved += Math.abs(dx) + Math.abs(dy);
    downX = e.clientX;
    downY = e.clientY;
    yaw += dx * 0.008;
    pitch = Math.max(-0.25, Math.min(0.25, pitch + dy * 0.004));
  };
  const onUp = (e) => {
    if (dragging && moved < 8 && e.pointerType !== "touch") {
      const rect = canvas.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(pickMeshes, true);
      if (hits.length > 0 && hits[0].object?.userData?.bayNumber) {
        onSelectBay(hits[0].object.userData.bayNumber);
      }
    }
    dragging = false;
  };

  canvas.addEventListener("pointerdown", onDown);
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("resize", resize);

  let rafId = 0;
  let t = 0;
  let isVisible = true;
  let currentSelectedBay = selectedBayRef?.value || 1;

  const tick = () => {
    if (disposed || !canvas.isConnected || !isVisible) {
      rafId = 0;
      return;
    }
    const wantedBay = selectedBayRef?.value || 1;
    if (wantedBay !== currentSelectedBay) {
      currentSelectedBay = wantedBay;
      for (const entry of bayEntries) {
        const active = entry.bay === wantedBay;
        entry.pad.material = active ? padSelectedMat : entry.defaultPadMat;
        entry.led.material = active ? selectedMat : entry.defaultBeaconMat;
      }
    }
    if (!dragging && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) t += 0.0025;
    lotGroup.rotation.y = yaw + Math.sin(t) * 0.1;
    lotGroup.rotation.x = pitch;
    renderer.render(scene, camera);
    rafId = requestAnimationFrame(tick);
  };

  let observer = null;
  if (typeof IntersectionObserver !== "undefined") {
    observer = new IntersectionObserver(
      ([entry]) => {
        isVisible = entry.isIntersecting;
        if (isVisible && !rafId && !disposed) {
          tick();
        } else if (!isVisible && rafId) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
      },
      { threshold: 0.02 },
    );
    observer.observe(canvas);
  }
  tick();

  const cleanup = () => {
    if (disposed) return;
    disposed = true;
    signal?.removeEventListener("abort", cleanup);
    if (rafId) cancelAnimationFrame(rafId);
    if (observer) observer.disconnect();
    canvas.removeEventListener("pointerdown", onDown);
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("resize", resize);
    disposeSceneResources(scene);
    renderer.setSize(1, 1, false);
    renderer.dispose();
  };
  if (signal?.aborted) cleanup();
  else signal?.addEventListener("abort", cleanup, { once: true });
  return cleanup;
}
