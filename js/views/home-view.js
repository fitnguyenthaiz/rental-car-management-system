import { api, escapeHtml, formatVND, intervalsOverlap, nowIsoLocal, roundUpDays } from "../api.js?v=9";
import { icon } from "../icons.js?v=9";
import { hydrateParking50Section, renderParking50Section } from "./parking-2d.js?v=9";

function defaultTimes() {
  const start = new Date();
  start.setDate(start.getDate() + 1);
  start.setHours(9, 0, 0, 0);
  const end = new Date(start.getTime() + 2 * 24 * 60 * 60 * 1000);
  const pad = (n) => String(n).padStart(2, "0");
  const fmt = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return { start: fmt(start), end: fmt(end) };
}

const filters = {
  hinhThucThue: "Tự lái",
  soCho: "Tất cả",
  nhienLieu: "Tất cả",
  ...defaultTimes(),
};

let boundRef = { state: null, ctx: null };
const expandedCarDescriptions = new Set();
const expandedCarTags = new Set();
let catalogTagGrid = null;
let catalogTagObserver = null;
let catalogTagFrame = 0;

function buildCarTag(carTypeId, key, label, className, iconHtml = "") {
  const tagKey = `${carTypeId}:${key}`;
  const expanded = expandedCarTags.has(tagKey);
  return `<button type="button" class="${className} car-tag-toggle" data-car-tag-toggle="${escapeHtml(tagKey)}" aria-expanded="${expanded}"${expanded ? "" : " disabled"}>${iconHtml}<span class="car-tag-text">${escapeHtml(label)}</span></button>`;
}

function queueCatalogTagUpdate() {
  if (catalogTagFrame) return;
  catalogTagFrame = requestAnimationFrame(() => {
    catalogTagFrame = 0;
    if (!catalogTagGrid?.isConnected) {
      catalogTagObserver?.disconnect();
      catalogTagGrid = null;
      return;
    }
    const measurements = [...catalogTagGrid.querySelectorAll("[data-car-tag-toggle]")].map((button) => {
      const text = button.querySelector(".car-tag-text");
      const expanded = button.getAttribute("aria-expanded") === "true";
      return { button, expanded, label: text.textContent, truncated: text.scrollWidth > text.clientWidth + 1 };
    });
    for (const { button, expanded, label, truncated } of measurements) {
      button.disabled = !expanded && !truncated;
      if (button.disabled) {
        button.removeAttribute("aria-expanded");
        button.removeAttribute("aria-label");
      } else {
        button.setAttribute("aria-expanded", String(expanded));
        button.setAttribute("aria-label", `${expanded ? "Thu gọn" : "Hiển thị đầy đủ"}: ${label}`);
      }
    }
  });
}

function observeCatalogTags(grid) {
  catalogTagObserver?.disconnect();
  catalogTagGrid = grid;
  if (!grid) return;
  if (typeof ResizeObserver !== "undefined") {
    catalogTagObserver = new ResizeObserver(queueCatalogTagUpdate);
    catalogTagObserver.observe(grid);
  }
  queueCatalogTagUpdate();
  document.fonts?.ready.then(queueCatalogTagUpdate);
}

function findAvailableCarsCount(state, maLoaiXe, start, end) {
  const busyWindows = state.D8_busyWindows && state.D8_busyWindows.length ? state.D8_busyWindows : state.D8_phieuDatXe || [];
  return (state.D2_xe || []).filter((car) => {
    if (car.maLoaiXe !== maLoaiXe) return false;
    if (car.trangThai === "Chờ bảo trì" || car.trangThai === "Đang bảo trì") return false;
    return !busyWindows.some(
      (b) =>
        b.maXe === car.maXe &&
        ["Chờ thanh toán cọc", "Đã xác nhận", "Đã lập HĐ"].includes(b.trangThai) &&
        intervalsOverlap(start, end, b.thoiGianNhan, b.thoiGianTraDuKien),
    );
  }).length;
}

function buildTypeCardsHtml(state) {
  const carTypes = state.D1_loaiXe || [];
  const filteredTypes = carTypes.filter((t) => {
    if (filters.soCho !== "Tất cả" && String(t.soCho) !== filters.soCho) return false;
    if (filters.nhienLieu !== "Tất cả" && t.nhienLieu !== filters.nhienLieu) return false;
    return true;
  });

  if (!filteredTypes.length) {
    return '<div class="card field-span-2 empty-state">Không có loại xe nào khớp bộ lọc hiện tại.</div>';
  }

  return filteredTypes
    .map((t) => {
      const availCnt = findAvailableCarsCount(state, t.maLoaiXe, filters.start, filters.end);
      const isAvail = availCnt > 0;
      const fuelIcon = t.nhienLieu === "Điện" ? icon("bolt", "svg-icon--sm") : icon("fuel", "svg-icon--sm");
      const statusBadge = isAvail
        ? `<span class="badge car-status-badge car-status-badge--avail">Còn ${availCnt} xe</span>`
        : `<span class="badge car-status-badge car-status-badge--out">Tạm hết lịch này</span>`;
      const amenities = Array.isArray(t.tienNghi) ? t.tienNghi.filter(Boolean) : [];
      const descriptionId = `car-description-${encodeURIComponent(String(t.maLoaiXe))}`;
      const descriptionExpanded = expandedCarDescriptions.has(t.maLoaiXe);

      return `
        <article class="car-card">
          <div class="car-media">
            <img src="${escapeHtml(t.image)}" alt="${escapeHtml(t.tenLoaiXe)}" loading="lazy"  width="640" height="400"/>
            <div class="car-media-badges">
              <span class="badge badge-neutral">${escapeHtml(t.hang)}</span>
              <span class="car-availability-desktop">${statusBadge}</span>
            </div>
          </div>
          <div class="car-body">
            <div class="car-title-row">
              <h3>${escapeHtml(t.tenLoaiXe)}</h3>
              <span class="badge badge-info">${t.soCho} chỗ</span>
            </div>
            <div class="car-availability-compact">${statusBadge}</div>
            <div id="${descriptionId}" class="car-description ${descriptionExpanded ? "is-expanded" : ""}">
              <p class="car-configuration">${escapeHtml(t.cauHinh)}</p>
              ${t.moTaXe ? `<p class="car-description-text">${escapeHtml(t.moTaXe)}</p>` : ""}
            </div>
            ${t.cauHinh || t.moTaXe ? `<button type="button" class="car-description-toggle" data-car-description-toggle="${escapeHtml(t.maLoaiXe)}" aria-expanded="${descriptionExpanded}" aria-controls="${descriptionId}" aria-label="${descriptionExpanded ? "Thu gọn" : "Xem thêm"} thông tin ${escapeHtml(t.tenLoaiXe)}">${descriptionExpanded ? "Thu gọn" : "Xem thêm"}</button>` : ""}
            <div class="car-specs">
              ${buildCarTag(t.maLoaiXe, "fuel", t.nhienLieu, "car-spec-item", fuelIcon)}
              ${t.hopSo ? buildCarTag(t.maLoaiXe, "transmission", t.hopSo, "car-spec-item") : ""}
              ${t.mucTieuThu ? buildCarTag(t.maLoaiXe, "consumption", t.mucTieuThu, "car-spec-item") : ""}
              ${buildCarTag(t.maLoaiXe, "deposit", `Cọc ${formatVND(t.tienCoc)}`, "car-spec-item", icon("shield", "svg-icon--sm"))}
              ${buildCarTag(t.maLoaiXe, "driver", `+TX ${formatVND(t.phiTaiXeNgay)}/ng`, "car-spec-item", icon("steering", "svg-icon--sm"))}
            </div>
            ${
              amenities.length
                ? `<div class="car-amenities">${amenities
                    .slice(0, 4)
                    .map((item, index) => buildCarTag(t.maLoaiXe, `amenity-${index}`, item, "car-amenity-tag"))
                    .join("")}</div>`
                : ""
            }
            <div class="car-pricing">
              <div>
                <div class="price-main tabular-nums">${escapeHtml(formatVND(t.giaThueNgay))}<span class="price-unit"> / ngày</span></div>
                <div class="price-meta">Quá giờ ${escapeHtml(formatVND(t.phuPhiQuaGio))}/h · Thiếu 10% NL ${escapeHtml(formatVND(t.phuPhiThieuNhienLieu))}</div>
              </div>
              <button type="button" class="btn btn-primary btn-sm" data-book-type="${escapeHtml(t.maLoaiXe)}">
                Đặt xe
              </button>
            </div>
          </div>
        </article>
      `;
    })
    .join("");
}

function buildTestimonialsHtml(state) {
  return (state.testimonials || [])
    .map((tm) => {
      const initials = tm.tenKhachHang
        .split(" ")
        .filter(Boolean)
        .slice(-2)
        .map((w) => w[0])
        .join("")
        .toUpperCase();
      return `
        <article class="testimonial-card">
          <div class="testimonial-stars" aria-label="${tm.soSao} trên 5 sao">
            ${"★★★★★".slice(0, tm.soSao)}
          </div>
          <p class="testimonial-quote">“${escapeHtml(tm.noiDung)}”</p>
          <div class="testimonial-author">
            <span class="testimonial-avatar" aria-hidden="true">${escapeHtml(initials)}</span>
            <div>
              <strong style="display:block;font-size:0.9rem;">${escapeHtml(tm.tenKhachHang)}</strong>
              <span style="font-size:0.76rem;color:var(--ink-muted);">${escapeHtml(tm.vaiTro)} · ${escapeHtml(tm.xeDaThue)}</span>
            </div>
          </div>
        </article>
      `;
    })
    .join("");
}

export function hydrateHomeView(root, state, ctx) {
  const carTypes = state.D1_loaiXe || [];
  const minPrice = carTypes.reduce((m, t) => Math.min(m, t.giaThueNgay), Infinity);
  const heroMinPrice = Number.isFinite(minPrice) ? formatVND(minPrice) : "600.000₫";

  const priceEl = root.querySelector("#hero-min-price");
  if (priceEl) priceEl.textContent = heroMinPrice;

  const searchIconEl = root.querySelector("#qf-search-icon");
  if (searchIconEl && !searchIconEl.innerHTML.trim()) {
    searchIconEl.innerHTML = icon("search", "svg-icon--sm");
  }

  const modeEl = root.querySelector("#qf-mode");
  if (modeEl) modeEl.value = filters.hinhThucThue;
  const seatsEl = root.querySelector("#qf-seats");
  if (seatsEl) seatsEl.value = filters.soCho;
  const fuelEl = root.querySelector("#qf-fuel");
  if (fuelEl) fuelEl.value = filters.nhienLieu;
  const startEl = root.querySelector("#qf-start");
  if (startEl && !startEl.value) startEl.value = filters.start;
  const endEl = root.querySelector("#qf-end");
  if (endEl && !endEl.value) endEl.value = filters.end;

  const totalCountEl = root.querySelector("#catalog-total-count");
  if (totalCountEl) totalCountEl.textContent = String(carTypes.length);

  root.querySelectorAll("[data-chip-seat]").forEach((btn) => {
    const val = btn.getAttribute("data-chip-seat");
    const active = val === "Tất cả" ? filters.soCho === "Tất cả" && filters.nhienLieu === "Tất cả" : filters.soCho === val;
    btn.classList.toggle("is-active", active);
  });

  root.querySelectorAll("[data-chip-fuel]").forEach((btn) => {
    const val = btn.getAttribute("data-chip-fuel");
    btn.classList.toggle("is-active", filters.nhienLieu === val);
  });

  const catalogGrid = root.querySelector("#catalog-grid");
  if (catalogGrid) catalogGrid.innerHTML = buildTypeCardsHtml(state);

  const parkingSec = root.querySelector("#parking-section");
  if (parkingSec && typeof hydrateParking50Section === "function") {
    hydrateParking50Section(parkingSec, state, ctx.selectedBay || 1);
  }

  const testimonialsGrid = root.querySelector("#testimonials-grid");
  if (testimonialsGrid) testimonialsGrid.innerHTML = buildTestimonialsHtml(state);
}

export function renderHomeView(state, ctx) {
  const carTypes = state.D1_loaiXe || [];
  const minPrice = carTypes.reduce((m, t) => Math.min(m, t.giaThueNgay), Infinity);
  const heroMinPrice = Number.isFinite(minPrice) ? formatVND(minPrice) : "600.000₫";

  return `
    <section class="hero-section">
      <div class="hero-stage hero-stage-card">
        <picture class="hero-scene-poster" aria-hidden="true">
          <source media="(max-width: 720px)" srcset="/assets/images/hero-scene-poster-mobile.webp?v=20" type="image/webp" />
          <source srcset="/assets/images/hero-scene-poster.webp?v=20" type="image/webp" />
          <img src="/assets/images/hero-scene-poster.jpg?v=20" alt="" width="3840" height="2667" fetchpriority="high" decoding="async" />
        </picture>
        <canvas id="hero-3d-canvas" class="hero-bg-canvas" aria-hidden="true"></canvas>
        <div class="hero-scrim" aria-hidden="true"></div>

        <div class="hero-inner">
          <div class="hero-copy hero-copy-left">
            <h1>Thuê xe tự lái &amp; có tài xế ngay tại bãi.</h1>
          </div>

          <div class="hero-cta-capsule">
            <span class="hero-cta-price tabular-nums">Từ <span id="hero-min-price">${escapeHtml(heroMinPrice)}</span>/ngày</span>
            <a href="#catalog-section" class="hero-cta-buy-btn" id="hero-cta-book">Đặt xe</a>
          </div>
        </div>
      </div>
    </section>

    <section class="page-section" style="padding-top:24px;">
      <div class="container">
        <form id="quick-filter-form" class="quick-search-card">
          <div class="quick-search-grid">
            <div class="field">
              <label for="qf-mode">Hình thức thuê</label>
              <select id="qf-mode" class="select" name="qf-mode">
                <option value="Tự lái" ${filters.hinhThucThue === "Tự lái" ? "selected" : ""}>Tự lái (cần GPLX)</option>
                <option value="Có tài xế" ${filters.hinhThucThue === "Có tài xế" ? "selected" : ""}>Có tài xế (kèm điểm đón)</option>
              </select>
            </div>
            <div class="field">
              <label for="qf-seats">Số chỗ &amp; Nhiên liệu</label>
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
                <select id="qf-seats" class="select" aria-label="Số chỗ" name="qf-seats">
                  <option value="Tất cả" ${filters.soCho === "Tất cả" ? "selected" : ""}>Mọi chỗ</option>
                  <option value="4" ${filters.soCho === "4" ? "selected" : ""}>4 chỗ</option>
                  <option value="5" ${filters.soCho === "5" ? "selected" : ""}>5 chỗ</option>
                  <option value="7" ${filters.soCho === "7" ? "selected" : ""}>7 chỗ</option>
                </select>
                <select id="qf-fuel" class="select" aria-label="Nhiên liệu" name="qf-fuel">
                  <option value="Tất cả" ${filters.nhienLieu === "Tất cả" ? "selected" : ""}>Xăng / Điện</option>
                  <option value="Điện" ${filters.nhienLieu === "Điện" ? "selected" : ""}>Xe Điện</option>
                  <option value="Xăng" ${filters.nhienLieu === "Xăng" ? "selected" : ""}>Xe Xăng</option>
                </select>
              </div>
            </div>
            <div class="field">
              <label for="qf-start">Thời gian nhận xe</label>
              <input id="qf-start" type="datetime-local" class="input" value="${escapeHtml(filters.start)}"  name="qf-start"/>
            </div>
            <div class="field">
              <label for="qf-end">Thời gian trả dự kiến</label>
              <input id="qf-end" type="datetime-local" class="input" value="${escapeHtml(filters.end)}"  name="qf-end"/>
            </div>
            <button type="submit" class="btn btn-dark">
              <span id="qf-search-icon" aria-hidden="true">${icon("search", "svg-icon--sm")}</span> Kiểm tra xe trống
            </button>
          </div>
        </form>
      </div>
    </section>

    <section id="catalog-section" class="page-section">
      <div class="container">
        <div class="section-head">
          <div>
            <h2>Đội xe cho thuê &amp; Biểu giá chi tiết</h2>
            <p class="section-sub">
              Thông số kỹ thuật, hình ảnh thực tế và bảng giá thuê minh bạch — tiền cọc giữ xe tối đa 90% giá thuê ngày.
            </p>
          </div>
          <div class="filter-bar">
            <button type="button" class="chip-btn ${filters.soCho === "Tất cả" && filters.nhienLieu === "Tất cả" ? "is-active" : ""}" data-chip-seat="Tất cả">Tất cả (<span id="catalog-total-count">${carTypes.length}</span>)</button>
            <button type="button" class="chip-btn ${filters.soCho === "4" ? "is-active" : ""}" data-chip-seat="4">4 chỗ</button>
            <button type="button" class="chip-btn ${filters.soCho === "5" ? "is-active" : ""}" data-chip-seat="5">5 chỗ</button>
            <button type="button" class="chip-btn ${filters.soCho === "7" ? "is-active" : ""}" data-chip-seat="7">7 chỗ</button>
            <button type="button" class="chip-btn ${filters.nhienLieu === "Điện" ? "is-active" : ""}" data-chip-fuel="Điện">Xe Điện</button>
          </div>
        </div>

        <div id="catalog-grid" class="fleet-grid car-grid">
          ${buildTypeCardsHtml(state)}
        </div>
      </div>
    </section>

    ${renderParking50Section(state, ctx.selectedBay || 1)}

    <section id="testimonials-section" class="page-section">
      <div class="container">
        <div class="section-head">
          <div>
            <h2>Khách hàng nói gì về dịch vụ RCMS</h2>
            <p class="section-sub">Phản hồi thực tế từ khách hàng thuê xe tự lái và thuê xe có tài xế tại bãi Bình Thạnh.</p>
          </div>
        </div>
        <div id="testimonials-grid" class="testimonial-grid">
          ${buildTestimonialsHtml(state)}
        </div>
      </div>
    </section>
  `;
}

export function bindHomeEvents(root, state, ctx) {
  boundRef = { state, ctx };
  observeCatalogTags(root.querySelector("#catalog-grid"));
  if (root.dataset.homeBound === "1") return;
  root.dataset.homeBound = "1";

  root.addEventListener("submit", (e) => {
    if (e.target?.id !== "quick-filter-form") return;
    e.preventDefault();
    filters.hinhThucThue = root.querySelector("#qf-mode")?.value || "Tự lái";
    filters.soCho = root.querySelector("#qf-seats")?.value || "Tất cả";
    filters.nhienLieu = root.querySelector("#qf-fuel")?.value || "Tất cả";
    filters.start = root.querySelector("#qf-start")?.value || filters.start;
    filters.end = root.querySelector("#qf-end")?.value || filters.end;
    boundRef.ctx.rerender();
    boundRef.ctx.toast("Đã kiểm tra lịch trống theo khung giờ đã chọn.", "success");
  });

  root.addEventListener("click", (e) => {
    const tagBtn = e.target.closest("[data-car-tag-toggle]");
    if (tagBtn && !tagBtn.disabled) {
      const expanded = tagBtn.getAttribute("aria-expanded") !== "true";
      const tagKey = tagBtn.getAttribute("data-car-tag-toggle");
      if (expanded) expandedCarTags.add(tagKey);
      else expandedCarTags.delete(tagKey);
      tagBtn.setAttribute("aria-expanded", String(expanded));
      tagBtn.setAttribute("aria-label", `${expanded ? "Thu gọn" : "Hiển thị đầy đủ"}: ${tagBtn.querySelector(".car-tag-text").textContent}`);
      queueCatalogTagUpdate();
      return;
    }

    const descriptionBtn = e.target.closest("[data-car-description-toggle]");
    if (descriptionBtn) {
      const description = descriptionBtn.closest(".car-body")?.querySelector(".car-description");
      if (!description) return;
      const expanded = descriptionBtn.getAttribute("aria-expanded") !== "true";
      const carTypeId = descriptionBtn.getAttribute("data-car-description-toggle");
      if (expanded) expandedCarDescriptions.add(carTypeId);
      else expandedCarDescriptions.delete(carTypeId);
      description.classList.toggle("is-expanded", expanded);
      descriptionBtn.setAttribute("aria-expanded", String(expanded));
      descriptionBtn.textContent = expanded ? "Thu gọn" : "Xem thêm";
      const carName = descriptionBtn.closest(".car-card")?.querySelector("h3")?.textContent?.trim() || "xe";
      descriptionBtn.setAttribute("aria-label", `${expanded ? "Thu gọn" : "Xem thêm"} thông tin ${carName}`);
      return;
    }

    const seatBtn = e.target.closest("[data-chip-seat]");
    if (seatBtn) {
      filters.soCho = seatBtn.getAttribute("data-chip-seat") || "Tất cả";
      filters.nhienLieu = "Tất cả";
      boundRef.ctx.rerender();
      return;
    }

    const fuelBtn = e.target.closest("[data-chip-fuel]");
    if (fuelBtn) {
      filters.nhienLieu = filters.nhienLieu === "Điện" ? "Tất cả" : "Điện";
      boundRef.ctx.rerender();
      return;
    }

    const bayBtn = e.target.closest("[data-bay-pick]");
    if (bayBtn) {
      boundRef.ctx.setSelectedBay(Number(bayBtn.getAttribute("data-bay-pick")));
      return;
    }

    const bookBtn = e.target.closest("[data-book-type]");
    if (bookBtn) {
      const curState = boundRef.state;
      const curCtx = boundRef.ctx;
      if (!curCtx.user) {
        window.location.href = "/login";
        return;
      }
      if (curCtx.user.role !== "customer" && curCtx.user.role !== "admin") {
        curCtx.toast("Theo quy trình hệ thống, chỉ tài khoản Khách hàng mới thực hiện đặt xe trực tuyến.", "error");
        return;
      }
      openBookingModal(bookBtn.getAttribute("data-book-type"), curState, curCtx);
    }
  });

  root.addEventListener("change", (e) => {
    if (e.target?.id === "bay-jump-select") {
      boundRef.ctx.setSelectedBay(Number(e.target.value));
    }
  });
}

function openBookingModal(maLoaiXe, state, ctx) {
  const carType = (state.D1_loaiXe || []).find((t) => t.maLoaiXe === maLoaiXe);
  if (!carType) return;
  const activeCus =
    ctx.user.role === "customer"
      ? (state.D4_khachHang || []).find((k) => k.maKH === ctx.user.linkedEntityId) || state.D4_khachHang[0]
      : (state.D4_khachHang || [])[0];
  const isStaffOrAdmin = ctx.user.role === "staff" || ctx.user.role === "admin";

  const renderPricingBox = () => {
    const cusId = isStaffOrAdmin ? document.getElementById("bk-cus")?.value : activeCus?.maKH;
    const cus = (state.D4_khachHang || []).find((k) => k.maKH === cusId) || activeCus;
    const mode = document.getElementById("bk-mode")?.value || filters.hinhThucThue;
    const start = document.getElementById("bk-start")?.value || filters.start;
    const end = document.getElementById("bk-end")?.value || filters.end;
    const vCode = document.getElementById("bk-voucher")?.value || "";
    const days = roundUpDays(start, end);
    const base = days * carType.giaThueNgay;
    const surchargeRate = !cus ? 0 : cus.diemUyTin >= 50 ? 0 : cus.diemUyTin >= 20 ? 0.2 : 0.5;
    const discountRate = vCode ? 0.1 : 0;
    const surcharge = Math.round(base * surchargeRate);
    const discount = Math.round(base * discountRate);
    const driverFee = mode === "Có tài xế" ? days * carType.phiTaiXeNgay : 0;
    const total = base + surcharge - discount + driverFee;

    const preview = document.getElementById("bk-pricing-preview");
    if (!preview) return;
    if (!cus || days <= 0) {
      preview.innerHTML = `<div class="callout callout-danger">Vui lòng chọn thời gian trả sau thời gian nhận.</div>`;
      return;
    }
    preview.innerHTML = `
      <div class="summary-box">
        <div class="summary-row"><span>Số ngày thuê (làm tròn lên)</span><strong class="tabular-nums">${days} ngày</strong></div>
        <div class="summary-row"><span>Tiền thuê gốc (${formatVND(carType.giaThueNgay)}/ng)</span><span class="tabular-nums">${formatVND(base)}</span></div>
        ${driverFee > 0 ? `<div class="summary-row"><span>Phí tài xế (${formatVND(carType.phiTaiXeNgay)}/ng)</span><span class="tabular-nums">+${formatVND(driverFee)}</span></div>` : ""}
        ${surcharge > 0 ? `<div class="summary-row" style="color:var(--warning);"><span>Phụ thu uy tín (+${Math.round(surchargeRate * 100)}%)</span><span class="tabular-nums">+${formatVND(surcharge)}</span></div>` : ""}
        ${discount > 0 ? `<div class="summary-row" style="color:#167953;"><span>Giảm giá Voucher VIP (-10%)</span><span class="tabular-nums">-${formatVND(discount)}</span></div>` : ""}
        <div class="summary-row summary-row--total"><span>Dự kiến tổng tiền thuê</span><span class="tabular-nums">${formatVND(total)}</span></div>
        <div class="summary-row" style="color:var(--accent-brand);font-weight:600;"><span>Tiền cọc giữ chỗ thanh toán ngay</span><span class="tabular-nums">${formatVND(carType.tienCoc)}</span></div>
      </div>
    `;
  };

  ctx.openModal(`
    <div class="modal-header">
      <div>
        <h2>Đặt xe &amp; Chuyển khoản tiền cọc</h2>
        <p class="card-muted-desc">${escapeHtml(carType.tenLoaiXe)} · ${carType.soCho} chỗ · ${escapeHtml(carType.nhienLieu)}</p>
        ${state.paymentMode === "demo" ? '<p class="callout callout-warning" role="status">Cọc mô phỏng phục vụ đồ án; không chuyển tiền thật.</p>' : ""}
      </div>
      <button type="button" class="modal-close" id="bk-close" aria-label="Đóng">${icon("x", "svg-icon--sm")}</button>
    </div>

    <form id="booking-modal-form" class="form-grid">
      <div class="field">
        <label for="bk-cus">Khách hàng</label>
        ${
          isStaffOrAdmin
            ? `<select id="bk-cus" class="select" name="bk-cus">
                ${(state.D4_khachHang || []).map((k) => `<option value="${k.maKH}">${escapeHtml(k.hoTen)} (${k.maKH} · ${k.diemUyTin}đ · ${k.hangKH})</option>`).join("")}
               </select>`
            : `<input id="bk-cus" class="input" value="${escapeHtml(activeCus ? `${activeCus.hoTen} (${activeCus.maKH} · ${activeCus.diemUyTin}đ · ${activeCus.hangKH})` : "")}" readonly  name="bk-cus"/>`
        }
      </div>

      <div class="field">
        <label for="bk-mode">Hình thức thuê</label>
        <select id="bk-mode" class="select" name="bk-mode">
          <option value="Tự lái" ${filters.hinhThucThue === "Tự lái" ? "selected" : ""}>Tự lái (yêu cầu GPLX)</option>
          <option value="Có tài xế" ${filters.hinhThucThue === "Có tài xế" ? "selected" : ""}>Có tài xế (kèm điểm đón)</option>
        </select>
      </div>

      <div class="field">
        <label for="bk-start">Thời gian nhận dự kiến</label>
        <input id="bk-start" type="datetime-local" class="input" value="${escapeHtml(filters.start)}" required  name="bk-start"/>
      </div>

      <div class="field">
        <label for="bk-end">Thời gian trả dự kiến</label>
        <input id="bk-end" type="datetime-local" class="input" value="${escapeHtml(filters.end)}" required  name="bk-end"/>
      </div>

      <div class="field field-span-2" id="bk-pickup-wrap" ${filters.hinhThucThue === "Có tài xế" ? "" : "hidden"}>
        <label for="bk-pickup">Điểm đón khách (bắt buộc khi Có tài xế)</label>
        <input id="bk-pickup" class="input" placeholder="VD: địa chỉ đón khách tại TP.HCM…" name="bk-pickup" />
      </div>

      <div class="field">
        <label for="bk-voucher">Voucher ưu đãi VIP</label>
        <select id="bk-voucher" class="select" name="bk-voucher">
          <option value="">Không áp dụng voucher</option>
          ${(state.D13_voucher || [])
            .filter((v) => v.trangThai === "Chưa dùng" && v.hanDung >= nowIsoLocal().slice(0, 10))
            .map((v) => `<option value="${v.maVoucher}">${escapeHtml(v.maVoucher)} (-10%, HSD ${v.hanDung})</option>`)
            .join("")}
        </select>
      </div>

      <div class="field">
        <label for="bk-pay-method">Hình thức thanh toán tiền cọc</label>
        <select id="bk-pay-method" class="select" name="bk-pay-method">
          <option value="Chuyển khoản">Chuyển khoản MB - Đối soát thủ công</option>
        </select>
      </div>

      <div class="field field-span-2" id="bk-pricing-preview"></div>
      <p class="field-span-2 field-hint">Phiếu đã xác nhận không đổi được. Hủy trước giờ nhận và trong 24 giờ từ lúc cọc hoặc còn ít nhất 24 giờ trước giờ nhận: hoàn đủ cọc, trả voucher. Hủy muộn hoặc quá hạn nhận xe: mất cọc và voucher. Cửa hàng không giao được xe: hoàn đủ cọc. Hoàn chưa thành công sẽ ở trạng thái chờ hoàn.</p>

      <div class="field field-span-2" style="display:flex;justify-content:flex-end;gap:10px;">
        <button type="button" class="btn btn-outline" id="bk-cancel-btn">Đóng</button>
        <button type="submit" class="btn btn-primary" id="bk-submit-btn">Tiếp tục đến thanh toán cọc</button>
      </div>
    </form>
  `);

  renderPricingBox();
  document.getElementById("bk-close")?.addEventListener("click", ctx.closeModal);
  document.getElementById("bk-cancel-btn")?.addEventListener("click", ctx.closeModal);
  document.getElementById("bk-mode")?.addEventListener("change", (e) => {
    document.getElementById("bk-pickup-wrap").hidden = e.target.value !== "Có tài xế";
    renderPricingBox();
  });
  ["bk-cus", "bk-start", "bk-end", "bk-voucher"].forEach((id) => {
    document.getElementById(id)?.addEventListener("change", renderPricingBox);
  });

  document.getElementById("booking-modal-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const res = await api.submitBooking({
      maKH: isStaffOrAdmin ? document.getElementById("bk-cus").value : activeCus.maKH,
      maLoaiXe,
      hinhThucThue: document.getElementById("bk-mode").value,
      thoiGianNhan: document.getElementById("bk-start").value,
      thoiGianTraDuKien: document.getElementById("bk-end").value,
      diemDon: document.getElementById("bk-pickup").value,
      maVoucher: document.getElementById("bk-voucher").value,
      hinhThucTrucTuyen: document.getElementById("bk-pay-method").value,
    });
    if (!res.ok) {
      ctx.toast(res.reason, "error");
      await ctx.refreshState();
      return;
    }
    ctx.closeModal();
    if (res.paymentUrl) {
      window.location.href = res.paymentUrl;
      return;
    }
    ctx.toast(res.message, "success");
    await ctx.refreshState();
  });
}
