import { api, escapeHtml, formatDateTime, formatVND, nowIsoLocal } from "../api.js?v=9";
import { icon } from "../icons.js?v=9";
import { bindPaginationEvents, paginateItems, renderPaginationBar, resetPage, sortRecentFirst } from "../pagination.js?v=9";

let lookupQuery = "Nguyễn";
let lastLookupResults = null;

function resolveCarInfo(state, maXe, maLoaiXe) {
  const car = (state.D2_xe || []).find((x) => x.maXe === maXe);
  const type = (state.D1_loaiXe || []).find((t) => t.maLoaiXe === (car?.maLoaiXe || maLoaiXe));
  const modelName = type?.tenLoaiXe || "Xe thuê";
  const plate = car?.bienSo || "";
  return { car, type, modelName, plate, fullLabel: plate ? `${modelName} · ${plate}` : modelName };
}

function resolveCustomer(state, maKH) {
  return (state.D4_khachHang || []).find((k) => k.maKH === maKH) || null;
}

function resolveDriver(state, maTaiXe) {
  if (!maTaiXe) return null;
  return (state.D12_taiXe || []).find((d) => d.maTaiXe === maTaiXe) || null;
}

function resolveStaff(state, maNV) {
  if (!maNV) return null;
  return (state.D6_nhanVien || []).find((n) => n.maNV === maNV) || null;
}

export function renderOpsRentalView(state, ctx, subPage = "rentals") {
  if (subPage === "customers") {
    return renderCustomersOps(state);
  }

  const sortedBookings = sortRecentFirst(state.D8_phieuDatXe || [], {
    dateField: "thoiDiemCoc",
    fallbackDateField: "thoiGianNhan",
    idField: "maDatXe",
  });
  const pgBookings = paginateItems(sortedBookings, "ops-bookings");

  const sortedContracts = sortRecentFirst(state.D9_hopDongThue || [], {
    dateField: "ngayLap",
    fallbackDateField: "thoiGianNhanDuKien",
    idField: "maHD",
  });
  const pgContracts = paginateItems(sortedContracts, "ops-contracts");

  return `
    <div class="card">
      <div class="card-header">
        <div>
          <h2>Phiếu đặt xe → Lập Hợp đồng &amp; Hoàn cọc</h2>
          <p class="card-muted-desc">Cọc được đối soát trước khi tạo phiếu và hợp đồng chờ khách xác nhận. Chỉ giao xe sau khi khách xác nhận hợp đồng và nhân viên kiểm tra đủ điều kiện.</p>
        </div>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Mã phiếu</th><th>Khách hàng</th><th>Xe thuê</th><th>Hình thức / Tài xế</th><th>Nhận → Trả</th><th>Cọc</th><th>Trạng thái</th><th>Xử lý</th></tr></thead>
          <tbody>
            ${pgBookings.items
              .map((b) => {
                const cus = resolveCustomer(state, b.maKH);
                const carInfo = resolveCarInfo(state, b.maXe, b.maLoaiXe);
                const drv = resolveDriver(state, b.maTaiXe);
                const bookingContract = (state.D9_hopDongThue || []).find((contract) => contract.maDatXe === b.maDatXe);
                const cls = b.trangThai === "Đã xác nhận" ? "badge-info" : ["Đã lập HĐ", "Đã hoàn cọc"].includes(b.trangThai) ? "badge-success" : b.trangThai === "Chờ hoàn cọc" ? "badge-warning" : "badge-danger";
                return `
                  <tr>
                    <td><strong>${escapeHtml(b.maDatXe)}</strong></td>
                    <td><strong>${escapeHtml(cus?.hoTen || "Khách hàng")}</strong><br><span class="field-hint">${escapeHtml(cus?.sdt || "")} · ${cus?.diemUyTin ?? 0}đ · ${escapeHtml(cus?.trangThai || "")}</span></td>
                    <td><strong>${escapeHtml(carInfo.modelName)}</strong><br><span class="field-hint">${escapeHtml(carInfo.plate)} · ${escapeHtml(carInfo.car?.trangThai || "")}</span></td>
                    <td>${escapeHtml(b.hinhThucThue)}<br><span class="field-hint">${drv ? `Tài xế: ${escapeHtml(drv.hoTen)} (${escapeHtml(drv.sdt)})` : escapeHtml(b.trangThaiPhanCong)}</span></td>
                    <td class="tabular-nums">${formatDateTime(b.thoiGianNhan)}<br>${formatDateTime(b.thoiGianTraDuKien)}</td>
                    <td class="tabular-nums">${formatVND(b.tienCoc)}</td>
                    <td><span class="badge ${cls}">${escapeHtml(b.trangThai)}</span></td>
                    <td>
                      <div style="display:flex;gap:6px;flex-wrap:wrap;">
                        ${b.trangThai === "Đã xác nhận" && !bookingContract ? `<button type="button" class="btn btn-primary btn-sm" data-make-hd="${escapeHtml(b.maDatXe)}">Lập Hợp đồng</button>` : bookingContract?.trangThai === "Chờ KH xác nhận" ? '<span class="field-hint">Chờ khách xác nhận hợp đồng</span>' : ""}
                        ${["Đã xác nhận", "Chờ hoàn cọc"].includes(b.trangThai) ? `<button type="button" class="btn btn-danger-outline btn-sm" data-store-refund="${escapeHtml(b.maDatXe)}">Hủy &amp; Hoàn cọc</button>` : ""}
                      </div>
                    </td>
                  </tr>
                `;
              })
              .join("")}
          </tbody>
        </table>
      </div>
      ${renderPaginationBar("ops-bookings", pgBookings)}
    </div>

    <div class="card">
      <div class="card-header">
        <div>
          <h2>Hợp đồng thuê → Giao xe, Trả xe &amp; Thanh toán</h2>
          <p class="card-muted-desc">Mọi biên bản giao/trả đều cập nhật tức thì vào cơ sở dữ liệu và điều chỉnh điểm uy tín tự động.</p>
        </div>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Hợp đồng</th><th>Khách &amp; Xe</th><th>Hình thức / Phụ trách</th><th>Dự kiến</th><th>Thanh toán</th><th>Trạng thái</th><th>Xử lý</th></tr></thead>
          <tbody>
            ${pgContracts.items
              .map((hd) => {
                const cus = resolveCustomer(state, hd.maKH);
                const carInfo = resolveCarInfo(state, hd.maXe, "");
                const drv = resolveDriver(state, hd.maTaiXe);
                const staff = resolveStaff(state, hd.maNVLap);
                const inv = (state.D10_hoaDon || []).find((i) => i.maHD === hd.maHD);
                const cls = hd.trangThai === "Đã thanh toán" ? "badge-success" : hd.trangThai === "Đã trả xe" ? "badge-warning" : hd.trangThai === "Đang thuê" ? "badge-info" : "badge-neutral";
                return `
                  <tr>
                    <td><strong>${escapeHtml(hd.maHD)}</strong><br><span class="field-hint">${escapeHtml(hd.maDatXe)}</span></td>
                    <td><strong>${escapeHtml(cus?.hoTen || "Khách hàng")}</strong> · <span class="field-hint">${escapeHtml(cus?.sdt || "")}</span><br><span class="field-hint">${escapeHtml(carInfo.fullLabel)}</span></td>
                    <td>${escapeHtml(hd.hinhThucThue)}${drv ? `<br><span class="field-hint">Tài xế: ${escapeHtml(drv.hoTen)}</span>` : ""}${staff ? `<br><span class="field-hint">Lập HĐ: ${escapeHtml(staff.hoTen)}</span>` : ""}</td>
                    <td class="tabular-nums">${formatDateTime(hd.thoiGianNhanDuKien)}<br>${formatDateTime(hd.thoiGianTraDuKien)}</td>
                    <td class="tabular-nums">${hd.bangTinhTien ? `<strong>${formatVND(hd.bangTinhTien.soTienPhaiTra)}</strong>` : inv ? `<strong>${formatVND(inv.tongTien)}</strong>` : `Cọc ${formatVND(hd.tienCocDaThu)}`}</td>
                    <td><span class="badge ${cls}">${escapeHtml(hd.trangThai)}</span></td>
                    <td>
                      ${hd.trangThai === "Chờ giao xe" ? `<button type="button" class="btn btn-dark btn-sm" data-handover="${escapeHtml(hd.maHD)}">Giao xe</button>` : ""}
                      ${hd.trangThai === "Đang thuê" ? `<button type="button" class="btn btn-primary btn-sm" data-return="${escapeHtml(hd.maHD)}">Nhận trả xe</button>` : ""}
                      ${hd.trangThai === "Đã trả xe" ? `<button type="button" class="btn btn-primary btn-sm" data-cash-pay="${escapeHtml(hd.maHD)}">Thu tiền mặt</button>` : ""}
                      ${hd.trangThai === "Đã trả xe" && Number(hd.bangTinhTien?.soTienPhaiTra) > 0 ? '<a class="btn btn-outline btn-sm" href="/payment?kind=rental&amp;referenceId=' + encodeURIComponent(hd.maHD) + '">Chuyển khoản QR</a>' : ""}
                      ${inv ? `<span class="field-hint">${escapeHtml(inv.maHoaDon)}</span>` : ""}
                    </td>
                  </tr>
                `;
              })
              .join("")}
          </tbody>
        </table>
      </div>
      ${renderPaginationBar("ops-contracts", pgContracts)}
    </div>
  `;
}

function renderCustomersOps(state) {
  const localMatches = (state.D4_khachHang || []).filter((k) => {
    const q = lookupQuery.trim().toLowerCase();
    if (!q) return true;
    return k.hoTen.toLowerCase().includes(q) || k.soCCCD.includes(q) || k.sdt.includes(q) || k.email.toLowerCase().includes(q);
  });
  const rawResults = lastLookupResults || localMatches.map((c) => ({
    customer: c,
    contracts: (state.D9_hopDongThue || []).filter((h) => h.maKH === c.maKH),
    violations: (state.D5_viPham || []).filter((v) => v.doiTuong === "KH" && v.maDoiTuong === c.maKH),
  }));
  const sortedResults = sortRecentFirst(rawResults, { idField: "maKH", getItem: (r) => r.customer });
  const pgResults = paginateItems(sortedResults, "ops-cus-lookup");
  const sortedContractsForFine = sortRecentFirst(state.D9_hopDongThue || [], {
    dateField: "ngayLap",
    fallbackDateField: "thoiGianNhanDuKien",
    idField: "maHD",
  });

  return `
    <div class="grid-2">
      <div class="card">
        <div class="card-header">
          <div>
            <h2>Tra cứu Khách hàng</h2>
            <p class="card-muted-desc">Tìm theo Họ tên, Số điện thoại, Email hoặc Số CCCD.</p>
          </div>
        </div>
        <form id="cus-lookup-form" style="display:flex;gap:10px;margin-bottom:14px;">
          <input id="clk-q" class="input" value="${escapeHtml(lookupQuery)}" placeholder="Tên, số điện thoại, email hoặc CCCD…" aria-label="Từ khóa tra cứu khách hàng"  name="clk-q"/>
          <button type="submit" class="btn btn-dark btn-sm">Tra cứu</button>
        </form>
        ${
          pgResults.items.length
            ? pgResults.items
                .map(
                  ({ customer, contracts, violations }) => `
                    <div class="summary-box" style="margin-bottom:10px;">
                      <div class="summary-row"><strong>${escapeHtml(customer.hoTen)}</strong><span class="badge ${customer.trangThai === "Cấm thuê" ? "badge-danger" : "badge-success"}">${customer.diemUyTin}đ · ${customer.trangThai} · ${customer.hangKH}</span></div>
                      <div style="font-size:0.83rem;color:var(--ink-secondary);">SĐT: ${escapeHtml(customer.sdt)} · CCCD: ${escapeHtml(customer.soCCCD)} · GPLX: ${escapeHtml(customer.soGPLX || "Chưa có")}</div>
                      <div style="font-size:0.83rem;"><strong>${contracts.length} hợp đồng</strong> · <strong>${violations.length} vi phạm</strong></div>
                    </div>
                  `,
                )
                .join("")
            : '<div class="empty-state">Không có kết quả khớp từ khóa.</div>'
        }
        ${renderPaginationBar("ops-cus-lookup", pgResults)}
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h2>Nhập thông báo Phạt nguội CSGT</h2>
            <p class="card-muted-desc">Hợp đồng Tự lái trừ điểm khách hàng; Hợp đồng Có tài xế tự động trừ điểm tài xế phụ trách. Chống trùng Số thông báo phạt.</p>
          </div>
        </div>
        <form id="fine-form" class="form-grid">
          <div class="field">
            <label for="fn-hd">Hợp đồng liên quan</label>
            <select id="fn-hd" class="select" name="fn-hd">
              ${sortedContractsForFine
                .map((h) => {
                  const cus = resolveCustomer(state, h.maKH);
                  const carInfo = resolveCarInfo(state, h.maXe, "");
                  return `<option value="${escapeHtml(h.maHD)}">${escapeHtml(cus?.hoTen || "Khách hàng")} · ${escapeHtml(carInfo.fullLabel)} (${escapeHtml(h.hinhThucThue)})</option>`;
                })
                .join("")}
            </select>
          </div>
          <div class="field"><label for="fn-tb">Số thông báo phạt</label><input id="fn-tb" class="input" placeholder="VD: TB-CSGT-2026-991" required  name="fn-tb"/></div>
          <div class="field"><label for="fn-time">Thời điểm vi phạm</label><input id="fn-time" type="datetime-local" class="input" value="${nowIsoLocal()}" required  name="fn-time"/></div>
          <div class="field"><label for="fn-amt">Mức phạt (VNĐ)</label><input id="fn-amt" type="number" class="input" value="900000" min="100000" required  name="fn-amt"/></div>
          <div class="field"><label for="fn-place">Nơi vi phạm</label><input id="fn-place" class="input" value="Xa lộ Hà Nội, TP. Thủ Đức" required  name="fn-place"/></div>
          <div class="field"><label for="fn-err">Lỗi vi phạm</label><input id="fn-err" class="input" value="Vượt đèn tín hiệu / Quá tốc độ" required  name="fn-err"/></div>
          <div class="field field-span-2"><label for="fn-org">Cơ quan ra thông báo</label><input id="fn-org" class="input" value="Phòng CSGT Đường bộ TP.HCM" required  name="fn-org"/></div>
          <div class="field field-span-2" style="display:flex;justify-content:flex-end;">
            <button type="submit" class="btn btn-primary btn-sm">Ghi nhận phạt nguội</button>
          </div>
        </form>
      </div>
    </div>
  `;
}

export function bindOpsRentalEvents(root, state, ctx) {
  bindPaginationEvents(root, () => ctx.rerender());

  root.querySelector("#cus-lookup-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    lookupQuery = root.querySelector("#clk-q").value;
    const res = await api.lookupCustomer(lookupQuery);
    if (res.ok) lastLookupResults = res.results;
    resetPage("ops-cus-lookup");
    ctx.rerender();
  });

  root.querySelector("#fine-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const res = await api.recordFine({
      maHD: root.querySelector("#fn-hd").value,
      soThongBaoPhat: root.querySelector("#fn-tb").value,
      thoiDiemViPham: root.querySelector("#fn-time").value,
      mucPhat: Number(root.querySelector("#fn-amt").value),
      noiViPham: root.querySelector("#fn-place").value,
      loiViPham: root.querySelector("#fn-err").value,
      coQuan: root.querySelector("#fn-org").value,
    });
    ctx.toast(res.ok ? res.message : res.reason, res.ok ? "success" : "error");
    if (res.ok) await ctx.refreshState();
  });

  root.querySelectorAll("[data-make-hd]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const maDatXe = btn.getAttribute("data-make-hd");
      const bk = (state.D8_phieuDatXe || []).find((b) => b.maDatXe === maDatXe);
      const cus = bk ? resolveCustomer(state, bk.maKH) : null;
      const drv = bk ? resolveDriver(state, bk.maTaiXe) : null;
      const carInfo = bk ? resolveCarInfo(state, bk.maXe, bk.maLoaiXe) : null;
      const isSelf = bk?.hinhThucThue === "Tự lái";
      ctx.openModal(`
        <div class="modal-header">
          <div>
            <h2>Lập Hợp đồng thuê · ${escapeHtml(cus?.hoTen || maDatXe)}</h2>
            <p class="card-muted-desc">${escapeHtml(carInfo?.fullLabel || "")}</p>
          </div>
          <button type="button" class="modal-close" id="hd-close" aria-label="Đóng hộp thoại">${icon("x", "svg-icon--sm")}</button>
        </div>
        <form id="hd-form" style="display:flex;flex-direction:column;gap:14px;">
          ${isSelf ? `<label style="display:flex;gap:8px;align-items:center;"><input type="checkbox" id="hd-verify-docs" required name="hd-verify-docs" /> Xác nhận đã kiểm tra bản chính CCCD &amp; GPLX hợp lệ</label>` : `<div class="callout callout-info">Chuyến Có tài xế · Tài xế phụ trách: <strong>${escapeHtml(drv ? `${drv.hoTen} (${drv.sdt})` : "Chưa phân công")}</strong></div>`}
          <div style="display:flex;justify-content:flex-end;gap:10px;">
            <button type="button" class="btn btn-outline" id="hd-cancel">Đóng</button>
            <button type="submit" class="btn btn-primary">Xác nhận lập Hợp đồng</button>
          </div>
        </form>
      `);
      document.getElementById("hd-close")?.addEventListener("click", ctx.closeModal);
      document.getElementById("hd-cancel")?.addEventListener("click", ctx.closeModal);
      document.getElementById("hd-form")?.addEventListener("submit", async (e) => {
        e.preventDefault();
        const res = await api.createContract({
          maDatXe,
          xacNhanGiayTo: isSelf ? Boolean(document.getElementById("hd-verify-docs")?.checked) : false,
        });
        ctx.toast(res.ok ? res.message : res.reason, res.ok ? "success" : "error");
        if (res.ok) {
          ctx.closeModal();
          await ctx.refreshState();
        }
      });
    });
  });

  root.querySelectorAll("[data-store-refund]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const maDatXe = btn.getAttribute("data-store-refund");
      if (!window.confirm(`Hủy phiếu ${maDatXe} do cửa hàng và yêu cầu hoàn đủ tiền cọc?`)) return;
      const res = await api.storeRefund({ maDatXe, liDoHoan: "Cửa hàng hủy & hoàn 100% cọc" });
      ctx.toast(res.ok ? res.message : res.reason, res.ok ? "success" : "error");
      await ctx.refreshState();
    });
  });

  root.querySelectorAll("[data-handover]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const maHD = btn.getAttribute("data-handover");
      const hd = (state.D9_hopDongThue || []).find((h) => h.maHD === maHD);
      const carInfo = hd ? resolveCarInfo(state, hd.maXe, "") : null;
      const cus = hd ? resolveCustomer(state, hd.maKH) : null;
      const drv = hd ? resolveDriver(state, hd.maTaiXe) : null;
      ctx.openModal(`
        <div class="modal-header">
          <div>
            <h2>Biên bản giao xe · ${escapeHtml(cus?.hoTen || maHD)}</h2>
            <p class="card-muted-desc">${escapeHtml(carInfo?.fullLabel || "")}</p>
          </div>
          <button type="button" class="modal-close" id="ho-close" aria-label="Đóng hộp thoại">${icon("x", "svg-icon--sm")}</button>
        </div>
        <form id="ho-form" class="form-grid">
          <div class="field"><label for="ho-time">Thời gian giao</label><input id="ho-time" type="datetime-local" class="input" value="${nowIsoLocal()}" required  name="ho-time"/></div>
          <div class="field"><label for="ho-km">Số km lúc giao</label><input id="ho-km" type="number" class="input" value="${carInfo?.car?.soKm ?? 0}" min="0" required  name="ho-km"/></div>
          <div class="field"><label for="ho-fuel">Pin / Nhiên liệu (%)</label><input id="ho-fuel" type="number" class="input" value="${carInfo?.car?.mucNhienLieu ?? 95}" min="0" max="100" required  name="ho-fuel"/></div>
          ${hd?.hinhThucThue === "Có tài xế" ? `<div class="field"><label for="ho-tx-label">Tài xế nhận xe</label><input id="ho-tx-label" class="input" value="${escapeHtml(drv ? `${drv.hoTen} (${drv.sdt})` : "Tài xế")}" readonly  name="ho-tx-label"/><input type="hidden" id="ho-tx" value="${escapeHtml(hd.maTaiXe)}"  name="ho-tx"/></div>` : `<div class="field"><label for="ho-tx-label">Hình thức</label><input id="ho-tx-label" class="input" value="Tự lái" disabled  name="ho-tx-label"/></div>`}
          <div class="field field-span-2"><label for="ho-cond">Tình trạng xe lúc giao</label><input id="ho-cond" class="input" value="Thân vỏ sạch, nội thất nguyên vẹn, đủ giấy tờ"  name="ho-cond"/></div>
          ${hd?.customerAcceptanceRequired === true && hd.hinhThucThue === "Tự lái" ? '<div class="field field-span-2"><label class="contract-handover-check"><input type="checkbox" id="ho-verify-docs" name="xacNhanGiayTo" required /> Đã kiểm tra bản gốc CCCD và GPLX của khách hàng</label></div>' : ""}
          <div class="field field-span-2" style="display:flex;justify-content:flex-end;gap:10px;">
            <button type="button" class="btn btn-outline" id="ho-cancel">Đóng</button>
            <button type="submit" class="btn btn-primary">Xác nhận giao xe</button>
          </div>
        </form>
      `);
      document.getElementById("ho-close")?.addEventListener("click", ctx.closeModal);
      document.getElementById("ho-cancel")?.addEventListener("click", ctx.closeModal);
      document.getElementById("ho-form")?.addEventListener("submit", async (e) => {
        e.preventDefault();
        const res = await api.handoverCar({
          maHD,
          maTaiXeNhanXe: hd?.hinhThucThue === "Có tài xế" ? document.getElementById("ho-tx").value : "",
          thoiGianGiao: document.getElementById("ho-time").value,
          kmLucGiao: Number(document.getElementById("ho-km").value),
          mucNhienLieuLucGiao: Number(document.getElementById("ho-fuel").value),
          tinhTrangLucGiao: document.getElementById("ho-cond").value,
          xacNhanGiayTo: Boolean(document.getElementById("ho-verify-docs")?.checked),
        });
        ctx.toast(res.ok ? res.message : res.reason, res.ok ? "success" : "error");
        if (res.ok) {
          ctx.closeModal();
          await ctx.refreshState();
        }
      });
    });
  });

  root.querySelectorAll("[data-return]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const maHD = btn.getAttribute("data-return");
      const hd = (state.D9_hopDongThue || []).find((h) => h.maHD === maHD);
      const carInfo = hd ? resolveCarInfo(state, hd.maXe, "") : null;
      const cus = hd ? resolveCustomer(state, hd.maKH) : null;
      const isChauffeured = hd?.hinhThucThue === "Có tài xế";
      const defaultPickup = (hd?.thoiGianDonKhach || hd?.thoiGianGiao || hd?.thoiGianNhanDuKien || nowIsoLocal()).slice(0, 16);
      const nowVal = nowIsoLocal();
      ctx.openModal(`
        <div class="modal-header">
          <div>
            <h2>Nhận xe trả &amp; Tính phí · ${escapeHtml(cus?.hoTen || maHD)}</h2>
            <p class="card-muted-desc">${escapeHtml(carInfo?.fullLabel || "")} · ${escapeHtml(hd?.hinhThucThue || "")}</p>
          </div>
          <button type="button" class="modal-close" id="rt-close" aria-label="Đóng hộp thoại">${icon("x", "svg-icon--sm")}</button>
        </div>
        <form id="rt-form" class="form-grid">
          ${
            isChauffeured
              ? `
                <div class="field"><label for="rt-pickup-time">Thời gian đón khách</label><input id="rt-pickup-time" type="datetime-local" class="input" value="${escapeHtml(defaultPickup)}" required  name="rt-pickup-time"/></div>
                <div class="field"><label for="rt-dropoff-time">Thời gian trả khách</label><input id="rt-dropoff-time" type="datetime-local" class="input" value="${escapeHtml(nowVal)}" required  name="rt-dropoff-time"/></div>
                <div class="field"><label for="rt-time">Thời gian xe về bãi</label><input id="rt-time" type="datetime-local" class="input" value="${escapeHtml(nowVal)}" required  name="rt-time"/></div>
              `
              : `<div class="field"><label for="rt-time">Thời gian trả xe</label><input id="rt-time" type="datetime-local" class="input" value="${escapeHtml(nowVal)}" required  name="rt-time"/></div>`
          }
          <div class="field"><label for="rt-km">Km lúc trả (≥ ${hd?.kmLucGiao || 0})</label><input id="rt-km" type="number" class="input" value="${(hd?.kmLucGiao || 0) + 180}" min="${hd?.kmLucGiao || 0}" required  name="rt-km"/></div>
          <div class="field"><label for="rt-fuel">Pin / Nhiên liệu lúc trả (%)</label><input id="rt-fuel" type="number" class="input" value="${hd?.mucNhienLieuLucGiao ?? 90}" min="0" max="100" required  name="rt-fuel"/></div>
          <div class="field">
            <label for="rt-dmg-cost">Chi phí hư hỏng ước tính (VNĐ)</label>
            <input id="rt-dmg-cost" type="number" class="input" value="0" min="0" ${isChauffeured ? "disabled" : ""}  name="rt-dmg-cost"/>
            ${isChauffeured ? '<span class="field-hint">Chuyến Có tài xế không thu phí hư hỏng từ khách hàng.</span>' : ""}
          </div>
          <div class="field field-span-2"><label for="rt-dmg">Mô tả hư hỏng (trống nếu xe đạt chuẩn)</label><input id="rt-dmg" class="input" placeholder="VD: Trầy cản trước phải"  name="rt-dmg"/></div>
          <div class="field field-span-2" style="display:flex;justify-content:flex-end;gap:10px;">
            <button type="button" class="btn btn-outline" id="rt-cancel">Đóng</button>
            <button type="submit" class="btn btn-primary">Lập biên bản trả &amp; Tính tiền</button>
          </div>
        </form>
      `);
      document.getElementById("rt-close")?.addEventListener("click", ctx.closeModal);
      document.getElementById("rt-cancel")?.addEventListener("click", ctx.closeModal);
      document.getElementById("rt-form")?.addEventListener("submit", async (e) => {
        e.preventDefault();
        const res = await api.returnCar({
          maHD,
          thoiGianTra: document.getElementById("rt-time").value,
          thoiGianDonKhach: isChauffeured ? document.getElementById("rt-pickup-time").value : "",
          thoiGianTraKhach: isChauffeured ? document.getElementById("rt-dropoff-time").value : "",
          kmLucTra: Number(document.getElementById("rt-km").value),
          mucNhienLieuLucTra: Number(document.getElementById("rt-fuel").value),
          moTaHuHong: document.getElementById("rt-dmg").value,
          chiPhiHuHongUocTinh: isChauffeured ? 0 : Number(document.getElementById("rt-dmg-cost").value) || 0,
        });
        ctx.toast(res.ok ? res.message : res.reason, res.ok ? "success" : "error");
        if (res.ok) {
          ctx.closeModal();
          await ctx.refreshState();
        }
      });
    });
  });

  root.querySelectorAll("[data-cash-pay]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const maHD = btn.getAttribute("data-cash-pay");
      const hd = (state.D9_hopDongThue || []).find((h) => h.maHD === maHD);
      const need = hd?.bangTinhTien?.soTienPhaiTra || 0;
      ctx.openModal(`<div class="modal-header"><h2>Xác nhận thu tiền mặt</h2><button type="button" class="modal-close" id="cash-close" aria-label="Đóng">${icon("x", "svg-icon--sm")}</button></div>
        <p>Hợp đồng ${escapeHtml(maHD)} — còn phải thu <strong>${formatVND(need)}</strong>.</p>
        <form id="cash-confirm-form" class="form-grid"><div class="field field-span-2"><label for="cash-received">Số tiền thực tế đã nhận (VNĐ)</label><input id="cash-received" name="soTienDaThu" type="number" class="input" min="${need}" step="1" required /></div><div class="field-span-2 form-actions-end"><button type="submit" class="btn btn-primary">Đã nhận tiền &amp; lập hóa đơn</button></div></form>`);
      document.getElementById("cash-close")?.addEventListener("click", ctx.closeModal);
      document.getElementById("cash-confirm-form")?.addEventListener("submit", async (event) => {
        event.preventDefault();
        const soTienDaThu = Number(document.getElementById("cash-received").value);
        if (!Number.isFinite(soTienDaThu) || soTienDaThu < need) { ctx.toast("Số tiền thực nhận phải đủ số tiền còn phải thu.", "error"); return; }
        const res = await api.payCash({ maHD, soTienDaThu });
        ctx.toast(res.ok ? res.message : res.reason, res.ok ? "success" : "error");
        if (res.ok) { ctx.closeModal(); await ctx.refreshState(); }
      });
    });
  });
}
