import { escapeHtml, formatDate, formatVND } from "../api.js?v=9";

function bayCode(bayNum) {
  const rowIdx = Math.floor((bayNum - 1) / 10);
  const colIdx = ((bayNum - 1) % 10) + 1;
  const letter = String.fromCharCode(65 + rowIdx);
  return `${letter}${String(colIdx).padStart(2, "0")}`;
}

function mini2DTopCarSvg(colorHex = "#d1d5db") {
  return `
    <svg viewBox="0 0 64 34" width="44" height="24" aria-hidden="true">
      <rect x="6" y="4" width="52" height="26" rx="9" fill="${colorHex}" stroke="#ffffff" stroke-opacity="0.45" stroke-width="1.5"/>
      <rect x="18" y="8" width="24" height="18" rx="4" fill="#050505" fill-opacity="0.72"/>
      <rect x="52" y="7" width="4" height="5" rx="1" fill="#fde047"/>
      <rect x="52" y="22" width="4" height="5" rx="1" fill="#fde047"/>
      <rect x="7" y="7" width="3" height="6" rx="1" fill="#ef4444"/>
      <rect x="7" y="21" width="3" height="6" rx="1" fill="#ef4444"/>
    </svg>
  `;
}

function hexFromColorName(mau = "") {
  const c = mau.toLowerCase();
  if (c.includes("đỏ đô")) return "#7f1d1d";
  if (c.includes("đỏ")) return "#c81e2b";
  if (c.includes("nâu")) return "#382520";
  if (c.includes("đen") && !c.includes("trắng")) return "#272930";
  if (c.includes("xám")) return "#525866";
  if (c.includes("bạc")) return "#b8c0cc";
  if (c.includes("trắng đen")) return "#e2e5ea";
  if (c.includes("trắng")) return "#f3f4f6";
  if (c.includes("xanh rêu")) return "#2d4a3e";
  if (c.includes("xanh")) return "#1d4ed8";
  if (c.includes("vàng") || c.includes("cam")) return "#d97706";
  return "#e5e7eb";
}

function computeParkingData(state) {
  const bai = state.D11_baiDo || {
    tenBai: "Bãi đỗ Trung tâm RCMS",
    diaChi: "248 Điện Biên Phủ, Phường Bình Thạnh, TP.HCM",
    sucChua: 50,
    tramSac: "Có",
  };
  const totalBays = Math.max(1, Math.floor(Number(bai.sucChua) || 50));
  const parked = state.D2_xe.filter((x) => x.trangThai !== "Đang thuê");
  const rentedOut = state.D2_xe.filter((x) => x.trangThai === "Đang thuê").length;
  const readyCount = state.D2_xe.filter((x) => x.trangThai === "Sẵn sàng").length;
  const freeSlots = Math.max(0, totalBays - parked.length);

  const byBay = new Map();
  for (const car of parked) {
    byBay.set(Number(car.viTriO) || 1, car);
  }
  return { totalBays, rentedOut, readyCount, freeSlots, byBay };
}

function renderSlots2DHtml(totalBays, byBay, selectedBay) {
  return Array.from({ length: totalBays }, (_, idx) => {
    const bay = idx + 1;
    const car = byBay.get(bay);
    const selectedCls = selectedBay === bay ? "is-selected" : "";
    if (!car) {
      return `
        <button type="button" class="bay-2d-slot bay-2d-slot--empty ${selectedCls}" data-bay-pick="${bay}">
          <span class="bay-2d-code">${bayCode(bay)}</span>
          <span style="font-size:0.72rem;color:#4dbd90;font-weight:600;">Trống</span>
        </button>
      `;
    }
    const statusDot =
      car.trangThai === "Sẵn sàng" ? "#4dbd90" : car.trangThai === "Chờ bảo trì" ? "#f59e0b" : "#e72b3b";
    return `
      <button type="button" class="bay-2d-slot ${selectedCls}" data-bay-pick="${bay}">
        <div style="display:flex;align-items:center;justify-content:space-between;width:100%;">
          <span class="bay-2d-code">${bayCode(bay)}</span>
          <span style="width:8px;height:8px;border-radius:50%;background:${statusDot};"></span>
        </div>
        ${mini2DTopCarSvg(hexFromColorName(car.mau))}
        <span class="bay-2d-plate">${escapeHtml(car.bienSo)}</span>
      </button>
    `;
  }).join("");
}

function renderSelectedCardInnerHtml(state, totalBays, byBay, selectedBay) {
  const chosenCar = byBay.get(selectedBay);
  const chosenType = chosenCar ? state.D1_loaiXe.find((t) => t.maLoaiXe === chosenCar.maLoaiXe) : null;

  return `
    <div style="display:flex;justify-content:space-between;align-items:center;padding-bottom:6px;">
      <div>
        <span style="font-size:0.76rem;color:#9ca3af;">Vị trí đang chọn</span>
        <h3 style="font-size:1.2rem;">Ô ${bayCode(selectedBay)} (#${String(selectedBay).padStart(2, "0")})</h3>
      </div>
      <span class="badge ${chosenCar ? (chosenCar.trangThai === "Sẵn sàng" ? "badge-success" : "badge-warning") : "badge-success"}">
        ${chosenCar ? escapeHtml(chosenCar.trangThai) : "Ô trống tại bãi"}
      </span>
    </div>

    ${
      chosenCar
        ? `
          <div class="parking-car-detail-body">
            ${
              chosenType?.image
                ? `<div class="parking-car-detail-media"><img src="${escapeHtml(chosenType.image)}" alt="${escapeHtml(chosenType.tenLoaiXe)}" class="parking-car-detail-img"  width="640" height="400"/></div>`
                : ""
            }
            <div class="parking-car-detail-info">
              <div class="parking-car-detail-title">${escapeHtml(chosenType?.tenLoaiXe || chosenCar.maLoaiXe)}</div>
              <div class="parking-car-detail-rows">
                <div style="display:flex;justify-content:space-between;"><span>Biển số</span><strong style="color:#fff;">${escapeHtml(chosenCar.bienSo)}</strong></div>
                <div style="display:flex;justify-content:space-between;"><span>Màu / Năm SX</span><strong>${escapeHtml(chosenCar.mau)} · ${chosenCar.namSanXuat}</strong></div>
                <div style="display:flex;justify-content:space-between;"><span>Odo / Pin-Xăng</span><strong class="tabular-nums">${chosenCar.soKm.toLocaleString("vi-VN")} km · ${chosenCar.mucNhienLieu}%</strong></div>
                <div style="display:flex;justify-content:space-between;"><span>Bảo trì gần nhất</span><strong>${formatDate(chosenCar.ngayBaoTriGanNhat)}</strong></div>
                ${chosenType ? `<div style="display:flex;justify-content:space-between;"><span>Giá thuê ngày</span><strong style="color:#f87171;">${formatVND(chosenType.giaThueNgay)}</strong></div>` : ""}
              </div>
            </div>
          </div>
        `
        : `
          <div style="padding:20px 14px;background:#12151c;border-radius:12px;text-align:center;">
            <strong style="color:#4dbd90;display:block;margin-bottom:6px;">Ô đỗ ${bayCode(selectedBay)} đang trống</strong>
            <p style="font-size:0.83rem;color:#d1d5db;">Sẵn sàng tiếp nhận xe trả về bãi hoặc bố trí xe mới vào đội xe.</p>
          </div>
        `
    }

    <div style="margin-top:auto;">
      <label for="bay-jump-select" style="font-size:0.78rem;color:#9ca3af;display:block;margin-bottom:6px;">Chọn nhanh vị trí 1 – ${totalBays}:</label>
      <select id="bay-jump-select" class="select" style="background:#121212;color:#ffffff;border:none;" name="bay-jump-select">
        ${Array.from({ length: totalBays }, (_, i) => {
          const b = i + 1;
          const c = byBay.get(b);
          return `<option value="${b}" ${selectedBay === b ? "selected" : ""}>${bayCode(b)} — ${c ? escapeHtml(`${c.bienSo} (${c.trangThai})`) : "Còn chỗ trống"}</option>`;
        }).join("")}
      </select>
    </div>
  `;
}

export function hydrateParking50Section(sectionEl, state, selectedBay = 1) {
  if (!sectionEl) return;
  const { totalBays, rentedOut, readyCount, freeSlots, byBay } = computeParkingData(state);
  const heading = sectionEl.querySelector(".section-head h2");
  const address = sectionEl.querySelector(".section-head .section-sub");
  if (heading) heading.textContent = state.D11_baiDo?.tenBai || "Bãi đỗ trung tâm";
  if (address) address.textContent = state.D11_baiDo?.diaChi || "Chưa cập nhật địa chỉ bãi đỗ";

  const badgeEl = sectionEl.querySelector("#pk-free-badge");
  if (badgeEl) badgeEl.textContent = `${freeSlots}/${totalBays} ô trống sẵn sàng`;

  const totalEl = sectionEl.querySelector("#pk-stat-total");
  if (totalEl) totalEl.textContent = `${totalBays} ô đỗ`;

  const readyEl = sectionEl.querySelector("#pk-stat-ready");
  if (readyEl) readyEl.textContent = `${readyCount} xe`;

  const freeEl = sectionEl.querySelector("#pk-stat-free");
  if (freeEl) freeEl.textContent = `${freeSlots} chỗ`;

  const outEl = sectionEl.querySelector("#pk-stat-out");
  if (outEl) outEl.textContent = `${rentedOut} xe`;

  const gridEl = sectionEl.querySelector("#parking-2d-grid");
  if (gridEl) gridEl.innerHTML = renderSlots2DHtml(totalBays, byBay, selectedBay);

  const cardEl = sectionEl.querySelector("#parking-selected-card");
  if (cardEl) cardEl.innerHTML = renderSelectedCardInnerHtml(state, totalBays, byBay, selectedBay);
}

export function renderParking50Section(state, selectedBay = 1) {
  const { totalBays, rentedOut, readyCount, freeSlots, byBay } = computeParkingData(state);
  const slots2DHtml = renderSlots2DHtml(totalBays, byBay, selectedBay);
  const selectedCardInner = renderSelectedCardInnerHtml(state, totalBays, byBay, selectedBay);

  return `
    <section id="parking-section" class="parking-dark-section">
      <div class="container">
        <div class="section-head">
          <div>
            <h2>${escapeHtml(state.D11_baiDo?.tenBai || "Bãi đỗ trung tâm")}</h2>
            <p class="section-sub">${escapeHtml(state.D11_baiDo?.diaChi || "Chưa cập nhật địa chỉ bãi đỗ")}</p>
          </div>
          <span id="pk-free-badge" class="badge badge-success tabular-nums">${freeSlots}/${totalBays} ô trống sẵn sàng</span>
        </div>

        <div class="parking-stats-bar">
          <div class="dark-card">
            <span class="dark-stat-label">Tổng sức chứa</span>
            <div id="pk-stat-total" class="dark-stat-val tabular-nums">${totalBays} ô đỗ</div>
          </div>
          <div class="dark-card">
            <span class="dark-stat-label">Xe sẵn sàng tại bãi</span>
            <div id="pk-stat-ready" class="dark-stat-val tabular-nums" style="color:#4dbd90;">${readyCount} xe</div>
          </div>
          <div class="dark-card">
            <span class="dark-stat-label">Ô trống còn lại</span>
            <div id="pk-stat-free" class="dark-stat-val tabular-nums" style="color:#60a5fa;">${freeSlots} chỗ</div>
          </div>
          <div class="dark-card">
            <span class="dark-stat-label">Xe đang chạy ngoài đường</span>
            <div id="pk-stat-out" class="dark-stat-val tabular-nums">${rentedOut} xe</div>
          </div>
        </div>

        <div class="parking-stage-shell">
          <div class="parking-canvas-card">
            <div class="parking-3d-only">
              <canvas id="parking-50-canvas" class="parking-canvas-desktop" aria-label="Mô hình 3D bãi đỗ xe ${totalBays} ô RCMS"></canvas>
              <div class="parking-legend-overlay">
                <div class="parking-legend-items">
                  <span class="legend-dot-item"><span class="legend-dot" style="background:#4dbd90;"></span> Sẵn sàng / Ô trống</span>
                  <span class="legend-dot-item"><span class="legend-dot" style="background:#f59e0b;"></span> Chờ bảo trì</span>
                  <span class="legend-dot-item"><span class="legend-dot" style="background:#e72b3b;"></span> Đang bảo trì</span>
                  <span class="legend-dot-item"><span class="legend-dot legend-dot--selected"></span> Ô đang chọn</span>
                </div>
              </div>
            </div>

            <div class="parking-2d-panel">
              <div class="parking-2d-head">
                <strong style="font-size:0.9rem;">Sơ đồ bãi đỗ xe (Khu A – E)</strong>
                <span class="parking-2d-legend" style="font-size:0.76rem;color:#4dbd90;">Xanh: Ô trống / Sẵn sàng</span>
              </div>
              <div id="parking-2d-grid" class="parking-2d-blueprint">
                ${slots2DHtml}
              </div>
            </div>
          </div>

          <div id="parking-selected-card" class="dark-card parking-detail-card" style="display:flex;flex-direction:column;gap:14px;">
            ${selectedCardInner}
          </div>
        </div>
      </div>
    </section>
  `;
}
