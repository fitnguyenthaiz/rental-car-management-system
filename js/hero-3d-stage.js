// Canvas renderer dự phòng cho sân khấu xe, độc lập với Three.js.

const IMAGE_CACHE = new Map();

function createMatteCutout(img) {
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  const off = document.createElement("canvas");
  off.width = w;
  off.height = h;
  const octx = off.getContext("2d", { willReadFrequently: true });
  octx.drawImage(img, 0, 0);

  const imgData = octx.getImageData(0, 0, w, h);
  const data = imgData.data;
  const total = w * h;
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  const isBgLike = (idx) => {
    const p = idx * 4;
    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];
    const mx = Math.max(r, g, b);
    const mn = Math.min(r, g, b);
    // Neutral studio gray/white background + soft studio floor shadows
    return mn > 165 && mx - mn < 34;
  };

  // Seed flood fill from all 4 outer edges so bright car body highlights inside silhouette stay intact
  for (let x = 0; x < w; x++) {
    const topIdx = x;
    const botIdx = (h - 1) * w + x;
    if (!visited[topIdx] && isBgLike(topIdx)) {
      visited[topIdx] = 1;
      queue[tail++] = topIdx;
    }
    if (!visited[botIdx] && isBgLike(botIdx)) {
      visited[botIdx] = 1;
      queue[tail++] = botIdx;
    }
  }
  for (let y = 1; y < h - 1; y++) {
    const leftIdx = y * w;
    const rightIdx = y * w + (w - 1);
    if (!visited[leftIdx] && isBgLike(leftIdx)) {
      visited[leftIdx] = 1;
      queue[tail++] = leftIdx;
    }
    if (!visited[rightIdx] && isBgLike(rightIdx)) {
      visited[rightIdx] = 1;
      queue[tail++] = rightIdx;
    }
  }

  while (head < tail) {
    const cur = queue[head++];
    const cx = cur % w;
    const cy = (cur - cx) / w;
    const neighbors = [];
    if (cx > 0) neighbors.push(cur - 1);
    if (cx < w - 1) neighbors.push(cur + 1);
    if (cy > 0) neighbors.push(cur - w);
    if (cy < h - 1) neighbors.push(cur + w);

    for (const n of neighbors) {
      if (!visited[n] && isBgLike(n)) {
        visited[n] = 1;
        queue[tail++] = n;
      }
    }
  }

  // Prune small disconnected foreground islands (e.g. ceiling vignette slivers at image top edge)
  const compIds = new Int32Array(total);
  const compSizes = [0];
  let currentComp = 0;
  let maxCompSize = 0;
  for (let i = 0; i < total; i++) {
    if (visited[i] || compIds[i] !== 0) continue;
    currentComp++;
    let cHead = 0;
    let cTail = 0;
    compIds[i] = currentComp;
    queue[cTail++] = i;
    while (cHead < cTail) {
      const cur = queue[cHead++];
      const cx = cur % w;
      const cy = (cur - cx) / w;
      if (cx > 0 && !visited[cur - 1] && compIds[cur - 1] === 0) {
        compIds[cur - 1] = currentComp;
        queue[cTail++] = cur - 1;
      }
      if (cx < w - 1 && !visited[cur + 1] && compIds[cur + 1] === 0) {
        compIds[cur + 1] = currentComp;
        queue[cTail++] = cur + 1;
      }
      if (cy > 0 && !visited[cur - w] && compIds[cur - w] === 0) {
        compIds[cur - w] = currentComp;
        queue[cTail++] = cur - w;
      }
      if (cy < h - 1 && !visited[cur + w] && compIds[cur + w] === 0) {
        compIds[cur + w] = currentComp;
        queue[cTail++] = cur + w;
      }
    }
    compSizes.push(cTail);
    if (cTail > maxCompSize) maxCompSize = cTail;
  }

  const minKeepSize = maxCompSize * 0.12;
  for (let i = 0; i < total; i++) {
    const cid = compIds[i];
    if (cid > 0 && compSizes[cid] < minKeepSize) {
      visited[i] = 1;
    }
  }

  // Soft edge feather across pixels adjacent to transparent mask
  for (let i = 0; i < total; i++) {
    if (visited[i]) {
      data[i * 4 + 3] = 0;
    } else {
      const x = i % w;
      const y = (i - x) / w;
      let bgNeighbors = 0;
      if (x > 0 && visited[i - 1]) bgNeighbors++;
      if (x < w - 1 && visited[i + 1]) bgNeighbors++;
      if (y > 0 && visited[i - w]) bgNeighbors++;
      if (y < h - 1 && visited[i + w]) bgNeighbors++;
      if (bgNeighbors > 0) {
        const p = i * 4;
        const lum = (data[p] + data[p + 1] + data[p + 2]) / 3;
        if (lum > 155) {
          data[p + 3] = Math.max(40, Math.round(data[p + 3] * (bgNeighbors >= 2 ? 0.35 : 0.68)));
        }
      }
    }
  }

  octx.putImageData(imgData, 0, 0);
  return off;
}

function loadCarCutout(src) {
  if (IMAGE_CACHE.has(src)) return IMAGE_CACHE.get(src);
  const promise = new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        resolve(createMatteCutout(img));
      } catch {
        resolve(img);
      }
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
  IMAGE_CACHE.set(src, promise);
  return promise;
}

export function mountHero3DStage(canvas, carSrc = "/assets/images/car-mazda3.jpg") {
  if (!canvas) return () => {};
  let disposed = false;
  let parallaxX = 0;
  let parallaxY = 0;
  let cutoutCanvas = null;

  const reducedMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function draw() {
    if (disposed || !canvas.isConnected) return;
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(340, rect.width || canvas.parentElement?.clientWidth || 1280);
    const h = Math.max(460, rect.height || canvas.parentElement?.clientHeight || 620);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }

    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const bgGrad = ctx.createLinearGradient(0, h, w, 0);
    bgGrad.addColorStop(0, "#0b101b");
    bgGrad.addColorStop(0.45, "#151f33");
    bgGrad.addColorStop(1, "#24344d");
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);

    const keyGlow = ctx.createRadialGradient(w * 0.72, h * 0.22, 20, w * 0.68, h * 0.36, w * 0.56);
    keyGlow.addColorStop(0, "rgba(255, 255, 255, 0.22)");
    keyGlow.addColorStop(0.42, "rgba(96, 165, 250, 0.14)");
    keyGlow.addColorStop(1, "rgba(15, 23, 42, 0)");
    ctx.fillStyle = keyGlow;
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = "rgba(255, 255, 255, 0.04)";
    ctx.lineWidth = 1;
    for (let gx = w * 0.3; gx < w; gx += 72) {
      ctx.beginPath();
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx - 180, h);
      ctx.stroke();
    }

    const isMobile = w < 768;
    const ox = w * (isMobile ? 0.56 : 0.65) + parallaxX * 5;
    const oy = h * (isMobile ? 0.30 : 0.43) + parallaxY * 4;
    const scale = isMobile ? Math.min(w / 620, h / 520) : Math.min(w / 1280, h / 620);

    // Isometric basis vectors (3D slab projection)
    const ux = 26 * scale;
    const uy = 11.2 * scale;
    const vx = -22 * scale;
    const vy = 11.8 * scale;
    const iso = (u, v, z = 0) => [ox + u * ux + v * vx, oy + u * uy + v * vy - z * scale];

    const uMin = -12,
      uMax = 12,
      vMin = -10.5,
      vMax = 10.5;
    const slabH = 26;

    const pFL = iso(uMin, vMax, 0);
    const pFR = iso(uMax, vMax, 0);
    const pBR = iso(uMax, vMin, 0);
    const pBL = iso(uMin, vMin, 0);

    // Drop shadow below floating 3D architectural slab
    ctx.save();
    ctx.fillStyle = "rgba(3, 7, 18, 0.58)";
    ctx.filter = "blur(26px)";
    ctx.beginPath();
    const sShift = 38 * scale;
    ctx.moveTo(pFL[0], pFL[1] + sShift);
    ctx.lineTo(pFR[0], pFR[1] + sShift);
    ctx.lineTo(pBR[0], pBR[1] + sShift);
    ctx.lineTo(pBL[0], pBL[1] + sShift);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Extruded left & right vertical slab thickness
    const pFL_b = iso(uMin, vMax, -slabH);
    const pFR_b = iso(uMax, vMax, -slabH);
    const pBR_b = iso(uMax, vMin, -slabH);

    const leftEdgeGrad = ctx.createLinearGradient(pFL[0], pFL[1], pFR[0], pFR_b[1]);
    leftEdgeGrad.addColorStop(0, "#64748b");
    leftEdgeGrad.addColorStop(1, "#334155");
    ctx.fillStyle = leftEdgeGrad;
    ctx.beginPath();
    ctx.moveTo(pFL[0], pFL[1]);
    ctx.lineTo(pFR[0], pFR[1]);
    ctx.lineTo(pFR_b[0], pFR_b[1]);
    ctx.lineTo(pFL_b[0], pFL_b[1]);
    ctx.closePath();
    ctx.fill();

    const rightEdgeGrad = ctx.createLinearGradient(pFR[0], pFR[1], pBR[0], pBR_b[1]);
    rightEdgeGrad.addColorStop(0, "#334155");
    rightEdgeGrad.addColorStop(1, "#1e293b");
    ctx.fillStyle = rightEdgeGrad;
    ctx.beginPath();
    ctx.moveTo(pFR[0], pFR[1]);
    ctx.lineTo(pBR[0], pBR[1]);
    ctx.lineTo(pBR_b[0], pBR_b[1]);
    ctx.lineTo(pFR_b[0], pFR_b[1]);
    ctx.closePath();
    ctx.fill();

    const deckGrad = ctx.createLinearGradient(pBL[0], pBL[1], pFR[0], pFR[1]);
    deckGrad.addColorStop(0, "#e5eaf1");
    deckGrad.addColorStop(0.55, "#cfd7e3");
    deckGrad.addColorStop(1, "#aeb8c7");
    ctx.fillStyle = deckGrad;
    ctx.beginPath();
    ctx.moveTo(pFL[0], pFL[1]);
    ctx.lineTo(pFR[0], pFR[1]);
    ctx.lineTo(pBR[0], pBR[1]);
    ctx.lineTo(pBL[0], pBL[1]);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = "rgba(255, 255, 255, 0.7)";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(pBL[0], pBL[1]);
    ctx.lineTo(pFL[0], pFL[1]);
    ctx.lineTo(pFR[0], pFR[1]);
    ctx.stroke();

    ctx.strokeStyle = "rgba(71, 85, 105, 0.16)";
    ctx.lineWidth = 1;
    for (let u = -8; u <= 8; u += 4) {
      const a = iso(u, vMin, 0.3);
      const b = iso(u, vMax, 0.3);
      ctx.beginPath();
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(b[0], b[1]);
      ctx.stroke();
    }

    // Drive lane strip (subtle darker asphalt stripe near front edge)
    const laneA = iso(uMin, 5.2, 0.4);
    const laneB = iso(uMax, 5.2, 0.4);
    const laneC = iso(uMax, vMax, 0.4);
    const laneD = iso(uMin, vMax, 0.4);
    ctx.fillStyle = "rgba(30, 41, 59, 0.12)";
    ctx.beginPath();
    ctx.moveTo(laneA[0], laneA[1]);
    ctx.lineTo(laneB[0], laneB[1]);
    ctx.lineTo(laneC[0], laneC[1]);
    ctx.lineTo(laneD[0], laneD[1]);
    ctx.closePath();
    ctx.fill();

    // Painted White Bay Divider Lines (Bays A-01, A-02, A-03)
    const stallBoundaries = [-10.2, -3.4, 3.4, 10.2];
    ctx.strokeStyle = "rgba(255, 255, 255, 0.92)";
    ctx.lineWidth = Math.max(2, 3 * scale);
    ctx.lineCap = "round";
    for (const u of stallBoundaries) {
      const s1 = iso(u, -8.8, 0.6);
      const s2 = iso(u, 4.4, 0.6);
      ctx.beginPath();
      ctx.moveTo(s1[0], s1[1]);
      ctx.lineTo(s2[0], s2[1]);
      ctx.stroke();
    }
    const backLineA = iso(-10.2, -8.8, 0.6);
    const backLineB = iso(10.2, -8.8, 0.6);
    ctx.beginPath();
    ctx.moveTo(backLineA[0], backLineA[1]);
    ctx.lineTo(backLineB[0], backLineB[1]);
    ctx.stroke();

    // Red highlight zone on active center bay (Bay A-01)
    const bayA = iso(-3.1, -8.5, 0.6);
    const bayB = iso(3.1, -8.5, 0.6);
    const bayC = iso(3.1, 4.1, 0.6);
    const bayD = iso(-3.1, 4.1, 0.6);
    ctx.fillStyle = "rgba(220, 38, 38, 0.08)";
    ctx.beginPath();
    ctx.moveTo(bayA[0], bayA[1]);
    ctx.lineTo(bayB[0], bayB[1]);
    ctx.lineTo(bayC[0], bayC[1]);
    ctx.lineTo(bayD[0], bayD[1]);
    ctx.closePath();
    ctx.fill();

    // Projected Bay Labels on Concrete
    const drawBayLabel = (uCenter, vCenter, label, color = "rgba(51,65,85,0.65)") => {
      const pt = iso(uCenter, vCenter, 0.8);
      ctx.save();
      ctx.translate(pt[0], pt[1]);
      ctx.transform(1, 0.41, -0.82, 0.5, 0, 0);
      ctx.font = `700 ${Math.round(13 * scale)}px Montserrat, sans-serif`;
      ctx.fillStyle = color;
      ctx.textAlign = "center";
      ctx.fillText(label, 0, 0);
      ctx.restore();
    };
    drawBayLabel(-6.8, 2.8, "BAY A-02");
    drawBayLabel(0, 2.8, "BAY A-01", "rgba(185, 28, 28, 0.78)");
    drawBayLabel(6.8, 2.8, "BAY A-03");

    const drawPrism = (u1, u2, v1, v2, zBase, zTop, topColor, leftColor, rightColor) => {
      const a = iso(u1, v2, zTop);
      const b = iso(u2, v2, zTop);
      const c = iso(u2, v1, zTop);
      const d = iso(u1, v1, zTop);
      const ab = iso(u1, v2, zBase);
      const bb = iso(u2, v2, zBase);
      const cb = iso(u2, v1, zBase);

      ctx.fillStyle = leftColor;
      ctx.beginPath();
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(b[0], b[1]);
      ctx.lineTo(bb[0], bb[1]);
      ctx.lineTo(ab[0], ab[1]);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = rightColor;
      ctx.beginPath();
      ctx.moveTo(b[0], b[1]);
      ctx.lineTo(c[0], c[1]);
      ctx.lineTo(cb[0], cb[1]);
      ctx.lineTo(bb[0], bb[1]);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = topColor;
      ctx.beginPath();
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(b[0], b[1]);
      ctx.lineTo(c[0], c[1]);
      ctx.lineTo(d[0], d[1]);
      ctx.closePath();
      ctx.fill();
    };

    for (const uC of [-6.8, 0, 6.8]) {
      drawPrism(uC - 2.1, uC + 2.1, -7.7, -7.0, 0.6, 5.2, "#475569", "#334155", "#1e293b");
    }

    drawPrism(-10.8, 10.8, -10.3, -9.3, 0, 18, "#64748b", "#475569", "#334155");

    // EV Fast-Charging Pillar beside Bay A-01 (back right of A-01)
    const evSpill = iso(3.4, -8.2, 1);
    const spillGrad = ctx.createRadialGradient(evSpill[0], evSpill[1], 4, evSpill[0], evSpill[1], 88 * scale);
    spillGrad.addColorStop(0, "rgba(37, 99, 235, 0.28)");
    spillGrad.addColorStop(1, "rgba(37, 99, 235, 0)");
    ctx.fillStyle = spillGrad;
    ctx.beginPath();
    ctx.ellipse(evSpill[0], evSpill[1], 88 * scale, 48 * scale, 0, 0, Math.PI * 2);
    ctx.fill();

    drawPrism(2.8, 4.1, -9.2, -7.8, 0.6, 56, "#334155", "#1e293b", "#0f172a");
    const ledA = iso(3.15, -7.78, 22);
    const ledB = iso(3.75, -7.78, 22);
    const ledC = iso(3.75, -7.78, 46);
    const ledD = iso(3.15, -7.78, 46);
    ctx.fillStyle = "#3b82f6";
    ctx.beginPath();
    ctx.moveTo(ledA[0], ledA[1]);
    ctx.lineTo(ledB[0], ledB[1]);
    ctx.lineTo(ledC[0], ledC[1]);
    ctx.lineTo(ledD[0], ledD[1]);
    ctx.closePath();
    ctx.fill();

    const carAnchor = iso(0, -1.3, 1);
    // Soft ambient-occlusion shadow directly beneath vehicle wheels & chassis
    ctx.save();
    const shadowGrad = ctx.createRadialGradient(
      carAnchor[0] + 6 * scale,
      carAnchor[1] + 28 * scale,
      14 * scale,
      carAnchor[0] + 6 * scale,
      carAnchor[1] + 28 * scale,
      175 * scale,
    );
    shadowGrad.addColorStop(0, "rgba(15, 23, 42, 0.58)");
    shadowGrad.addColorStop(0.6, "rgba(15, 23, 42, 0.28)");
    shadowGrad.addColorStop(1, "rgba(15, 23, 42, 0)");
    ctx.fillStyle = shadowGrad;
    ctx.beginPath();
    ctx.ellipse(carAnchor[0] + 6 * scale, carAnchor[1] + 28 * scale, 180 * scale, 78 * scale, -0.18, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    if (cutoutCanvas) {
      const cw = cutoutCanvas.width || 960;
      const ch = cutoutCanvas.height || 720;
      const targetW = 430 * scale;
      const targetH = targetW * (ch / cw);
      ctx.drawImage(
        cutoutCanvas,
        carAnchor[0] - targetW * 0.5 + parallaxX * 3,
        carAnchor[1] - targetH * 0.62 + parallaxY * 2,
        targetW,
        targetH,
      );
    }
  }

  function onMove(e) {
    if (reducedMotion) return;
    const rect = canvas.getBoundingClientRect();
    const nx = ((e.clientX - rect.left) / Math.max(1, rect.width) - 0.5) * 2;
    const ny = ((e.clientY - rect.top) / Math.max(1, rect.height) - 0.5) * 2;
    parallaxX = Math.max(-1, Math.min(1, nx));
    parallaxY = Math.max(-1, Math.min(1, ny));
    requestAnimationFrame(draw);
  }

  function onResize() {
    draw();
  }

  draw();
  loadCarCutout(carSrc).then((cutout) => {
    if (!disposed) {
      cutoutCanvas = cutout;
      draw();
    }
  });

  window.addEventListener("resize", onResize);
  const stageEl = canvas.parentElement;
  if (stageEl && !reducedMotion) {
    stageEl.addEventListener("pointermove", onMove);
  }

  return () => {
    disposed = true;
    window.removeEventListener("resize", onResize);
    if (stageEl && !reducedMotion) {
      stageEl.removeEventListener("pointermove", onMove);
    }
  };
}
