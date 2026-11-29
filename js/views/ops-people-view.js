import { api, escapeHtml, formatDate, formatDateTime, formatVND, todayDateStr } from "../api.js?v=9";
import { icon } from "../icons.js?v=9";
import { bindPaginationEvents, paginateItems, renderPaginationBar, sortRecentFirst } from "../pagination.js?v=9";

let driverPayCache = null;
let staffPayCache = null;
const periodEnd = todayDateStr();
const payrollPeriods = {
  driver: { fromDate: `${periodEnd.slice(0, 7)}-01`, toDate: periodEnd },
  staff: { fromDate: `${periodEnd.slice(0, 7)}-01`, toDate: periodEnd },
};

function renderPayrollPeriod(kind) {
  const period = payrollPeriods[kind];
  return `<form id="${kind}-pay-period-form" class="form-grid payroll-period-form">
    <div class="field"><label for="${kind}-pay-from">Kỳ tính: từ ngày</label><input id="${kind}-pay-from" name="fromDate" type="date" class="input" value="${period.fromDate}" required /></div>
    <div class="field"><label for="${kind}-pay-to">Đến ngày</label><input id="${kind}-pay-to" name="toDate" type="date" class="input" value="${period.toDate}" required /></div>
  </form>`;
}

function resolveCarInfo(state, maXe, maLoaiXe) {
  const car = (state.D2_xe || []).find((x) => x.maXe === maXe);
  const type = (state.D1_loaiXe || []).find((t) => t.maLoaiXe === (car?.maLoaiXe || maLoaiXe));
  const modelName = type?.tenLoaiXe || "Xe thuê";
  const plate = car?.bienSo || "";
  return { modelName, plate, fullLabel: plate ? `${modelName} (${plate})` : modelName };
}

function resolveCustomer(state, maKH) {
  return (state.D4_khachHang || []).find((k) => k.maKH === maKH) || null;
}

function resolveDriver(state, maTaiXe) {
  return (state.D12_taiXe || []).find((d) => d.maTaiXe === maTaiXe) || null;
}

function deduplicateByKey(list, key) {
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const val = item?.[key];
    if (!val || seen.has(val)) continue;
    seen.add(val);
    out.push(item);
  }
  return out;
}

export function renderOpsPeopleView(state, ctx, subPage = "drivers") {
  if (subPage === "hr") {
    return renderHrSubView(state, ctx);
  }
  const role = ctx.user?.role || "guest";
  const myDriverId = ctx.user?.linkedEntityId || "";
  const canAssign = ["staff", "admin"].includes(role);
  const canRespond = ["driver", "admin"].includes(role);
  const canManageDrv = ["manager", "admin"].includes(role);

  const pendingAssign = deduplicateByKey(
    sortRecentFirst(
      (state.D8_phieuDatXe || []).filter(
        (b) => b.trangThai === "Đã xác nhận" && b.hinhThucThue === "Có tài xế" && b.trangThaiPhanCong === "Chưa phân công",
      ),
      { dateField: "thoiDiemCoc", fallbackDateField: "thoiGianNhan", idField: "maDatXe" },
    ),
    "maDatXe",
  );

  const waitingConfirmAll = deduplicateByKey(
    (state.D8_phieuDatXe || []).filter(
      (b) => b.trangThai === "Đã xác nhận" && b.trangThaiPhanCong === "Chờ xác nhận",
    ),
    "maDatXe",
  );
  const waitingConfirm = sortRecentFirst(
    role === "driver" && myDriverId
      ? waitingConfirmAll.filter((b) => b.maTaiXe === myDriverId)
      : waitingConfirmAll,
    { dateField: "thoiDiemCoc", fallbackDateField: "thoiGianNhan", idField: "maDatXe" },
  );
  const pgWaiting = paginateItems(waitingConfirm, "ops-drv-wait");

  const driverContracts =
    role === "driver" || role === "admin"
      ? (state.D9_hopDongThue || []).filter(
          (hd) =>
            hd.hinhThucThue === "Có tài xế" &&
            (role !== "driver" || !myDriverId || hd.maTaiXe === myDriverId),
        )
      : [];

  const confirmedPendingContract =
    role === "driver" || role === "admin"
      ? deduplicateByKey(
          (state.D8_phieuDatXe || []).filter(
            (b) =>
              b.trangThai === "Đã xác nhận" &&
              b.hinhThucThue === "Có tài xế" &&
              b.trangThaiPhanCong === "Đã nhận" &&
              (role !== "driver" || !myDriverId || b.maTaiXe === myDriverId),
          ),
          "maDatXe",
        )
      : [];

  const allDriverTrips = sortRecentFirst(
    [
      ...confirmedPendingContract.map((b) => ({
        kind: "booking",
        sortDate: b.thoiDiemCoc || b.thoiGianNhan || "",
        sortId: b.maDatXe,
        maKH: b.maKH,
        maTaiXe: b.maTaiXe,
        maXe: b.maXe,
        maLoaiXe: b.maLoaiXe,
        status: "Đã nhận",
        badgeCls: "badge-success",
        detail: `Đón lúc ${formatDateTime(b.thoiGianNhan)} tại ${b.diemDon}`,
      })),
      ...driverContracts.map((hd) => ({
        kind: "contract",
        sortDate: hd.ngayLap || hd.thoiGianNhanDuKien || "",
        sortId: hd.maHD,
        maKH: hd.maKH,
        maTaiXe: hd.maTaiXe,
        maXe: hd.maXe,
        maLoaiXe: "",
        status: hd.trangThai,
        badgeCls:
          hd.trangThai === "Đang thuê"
            ? "badge-info"
            : hd.trangThai === "Đã thanh toán" || hd.trangThai === "Đã trả xe"
              ? "badge-success"
              : "badge-warning",
        detail: `${formatDateTime(hd.thoiGianGiao || hd.thoiGianNhanDuKien)} → ${formatDateTime(hd.thoiGianTra || hd.thoiGianTraDuKien)}`,
      })),
    ],
    { dateField: "sortDate", idField: "sortId" },
  );
  const pgTrips = paginateItems(allDriverTrips, "ops-drv-trips");

  const driverList = sortRecentFirst(
    role === "driver" && myDriverId
      ? (state.D12_taiXe || []).filter((d) => d.maTaiXe === myDriverId)
      : state.D12_taiXe || [],
    { idField: "maTaiXe" },
  );
  const pgDrivers = paginateItems(driverList, "ops-drivers");

  return `
    <div class="grid-2">
      ${
        canAssign
          ? `
        <div class="card">
          <div class="card-header">
            <div><h3>Phân công tài xế cho chuyến</h3><p class="card-muted-desc">Chỉ gán tài xế Đang làm, Điểm &gt; 0 và không trùng lịch.</p></div>
            <span class="badge badge-warning">${pendingAssign.length} chờ phân công</span>
          </div>
          ${
            pendingAssign.length
              ? `<form id="assign-driver-form" style="display:flex;flex-direction:column;gap:12px;">
                  <div class="field">
                    <label for="as-bk">Phiếu đặt xe</label>
                    <select id="as-bk" class="select" name="as-bk">${pendingAssign
                      .map((b) => {
                        const cus = resolveCustomer(state, b.maKH);
                        const car = resolveCarInfo(state, b.maXe, b.maLoaiXe);
                        return `<option value="${escapeHtml(b.maDatXe)}">${escapeHtml(cus?.hoTen || "Khách hàng")} · ${escapeHtml(car.fullLabel)} · ${formatDateTime(b.thoiGianNhan)} (${escapeHtml(b.diemDon)})</option>`;
                      })
                      .join("")}</select>
                  </div>
                  <div class="field">
                    <label for="as-drv">Tài xế</label>
                    <select id="as-drv" class="select" name="as-drv">${(state.D12_taiXe || [])
                      .map((d) => `<option value="${escapeHtml(d.maTaiXe)}">${escapeHtml(d.hoTen)} · ${escapeHtml(d.sdt)} (${d.diemUyTin}đ · ${escapeHtml(d.trangThai)})</option>`)
                      .join("")}</select>
                  </div>
                  <button type="submit" class="btn btn-primary btn-sm">Gửi lịch chạy</button>
                </form>`
              : '<div class="callout callout-success">Tất cả phiếu Có tài xế đã phân công xong.</div>'
          }
        </div>`
          : ""
      }

      ${
        canRespond
          ? `
        <div class="card">
          <div class="card-header">
            <div><h3>Cổng Tài xế phản hồi lịch chạy</h3><p class="card-muted-desc">Bấm Nhận sẽ gửi thông báo tài xế phụ trách cho Khách hàng.</p></div>
          </div>
          ${
            pgWaiting.items.length
              ? pgWaiting.items
                  .map((t) => {
                    const cus = resolveCustomer(state, t.maKH);
                    const drv = resolveDriver(state, t.maTaiXe);
                    const car = resolveCarInfo(state, t.maXe, t.maLoaiXe);
                    return `
                      <div class="summary-box" style="margin-bottom:10px;">
                        <div class="summary-row">
                          <strong>Khách hàng: ${escapeHtml(cus?.hoTen || "Khách hàng")} · ${escapeHtml(car.fullLabel)}</strong>
                          <span class="badge badge-warning">${escapeHtml(t.trangThaiPhanCong)}</span>
                        </div>
                        <div style="font-size:0.83rem;color:var(--ink-secondary);">Tài xế: ${escapeHtml(drv?.hoTen || "Tài xế")} (${escapeHtml(drv?.sdt || "—")}) · SĐT khách: ${escapeHtml(cus?.sdt || "—")}</div>
                        <div style="font-size:0.83rem;">Đón lúc ${formatDateTime(t.thoiGianNhan)} tại ${escapeHtml(t.diemDon)}</div>
                        <div style="display:flex;gap:8px;margin-top:6px;">
                          <button type="button" class="btn btn-primary btn-sm" data-drv-ok="${escapeHtml(t.maDatXe)}" data-drv-id="${escapeHtml(t.maTaiXe)}">Nhận chuyến</button>
                          <button type="button" class="btn btn-danger-outline btn-sm" data-drv-no="${escapeHtml(t.maDatXe)}" data-drv-id="${escapeHtml(t.maTaiXe)}">Từ chối</button>
                        </div>
                      </div>
                    `;
                  })
                  .join("")
              : '<div class="empty-state">Không có lịch chạy đang chờ xác nhận.</div>'
          }
          ${renderPaginationBar("ops-drv-wait", pgWaiting)}

          ${
            allDriverTrips.length
              ? `<div style="margin-top:14px;display:flex;flex-direction:column;gap:8px;">
                   <strong style="font-size:0.86rem;">Chuyến đã nhận &amp; lịch sử chuyến chạy</strong>
                   ${pgTrips.items
                     .map((item) => {
                       const cus = resolveCustomer(state, item.maKH);
                       const drv = resolveDriver(state, item.maTaiXe);
                       const car = resolveCarInfo(state, item.maXe, item.maLoaiXe);
                       return `
                         <div class="summary-box">
                           <div class="summary-row">
                             <strong>Khách hàng: ${escapeHtml(cus?.hoTen || "Khách hàng")} · ${escapeHtml(car.fullLabel)}</strong>
                             <span class="badge ${item.badgeCls}">${escapeHtml(item.status)}</span>
                           </div>
                           <div style="font-size:0.82rem;color:var(--ink-secondary);">Tài xế: ${escapeHtml(drv?.hoTen || "Tài xế")} (${escapeHtml(drv?.sdt || "—")}) · SĐT khách: ${escapeHtml(cus?.sdt || "—")}</div>
                           <div style="font-size:0.82rem;">${escapeHtml(item.detail)}</div>
                         </div>
                       `;
                     })
                     .join("")}
                   ${renderPaginationBar("ops-drv-trips", pgTrips)}
                 </div>`
              : ""
          }
        </div>`
          : ""
      }
    </div>

    <div class="card">
      <div class="card-header">
        <div>
          <h3>Hồ sơ Tài xế &amp; Tính tiền công theo hệ số uy tín</h3>
          <p class="card-muted-desc">Hệ số: ≥ 50đ (×1.0) · 20–49đ (×0.8) · &lt; 20đ (×0.5).</p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          ${(canManageDrv || role === "driver") ? `<button type="submit" form="driver-pay-period-form" class="btn btn-dark btn-sm" id="btn-calc-drv-pay">Tính bảng tiền công</button>` : ""}
          ${canManageDrv ? `<button type="button" class="btn btn-primary btn-sm" id="btn-add-drv">${icon("plus", "svg-icon--sm")} Thêm tài xế</button>` : ""}
        </div>
      </div>

      ${(canManageDrv || role === "driver") ? renderPayrollPeriod("driver") : ""}
      ${
        driverPayCache
          ? `<div class="callout callout-info" style="margin-bottom:14px;">Quỹ tiền công tài xế kỳ: <strong>${formatVND(driverPayCache.grandTotal)}</strong> (${driverPayCache.rows.length} tài xế)</div>`
          : ""
      }

      <div class="table-wrap">
        <table>
          <thead><tr><th>Tài xế</th><th>GPLX &amp; Liên hệ</th><th>Điểm uy tín</th><th>Đơn giá công/ng</th><th>Tiền công</th><th>Trạng thái</th>${canManageDrv ? "<th>Thao tác</th>" : ""}</tr></thead>
          <tbody>
            ${pgDrivers.items
              .map((d) => {
                const payRow = driverPayCache?.rows?.find((r) => r.maTaiXe === d.maTaiXe);
                const hs = d.diemUyTin >= 50 ? 1.0 : d.diemUyTin >= 20 ? 0.8 : 0.5;
                return `
                  <tr>
                    <td><strong>${escapeHtml(d.hoTen)}</strong></td>
                    <td>Hạng ${escapeHtml(d.hangGPLX)} · ${escapeHtml(d.soGPLX)}<br><span class="field-hint">${escapeHtml(d.sdt)}</span></td>
                    <td class="tabular-nums"><strong>${d.diemUyTin}đ</strong> (×${hs})</td>
                    <td class="tabular-nums">${formatVND(d.donGiaCongNgay)}</td>
                    <td class="tabular-nums">${payRow ? `<strong>${formatVND(payRow.tienCong)}</strong> (${payRow.tongNgayChay} ng)<br><button type="button" class="btn btn-outline btn-sm" data-driver-slip="${escapeHtml(d.maTaiXe)}">Xem phiếu tiền công</button>` : "Bấm Tính tiền công"}</td>
                    <td><span class="badge ${d.trangThai === "Đang làm" ? "badge-success" : "badge-neutral"}">${escapeHtml(d.trangThai)}</span></td>
                    ${canManageDrv ? `<td><button type="button" class="btn btn-outline btn-sm" data-edit-drv="${escapeHtml(d.maTaiXe)}">Sửa</button></td>` : ""}
                  </tr>
                `;
              })
              .join("")}
          </tbody>
        </table>
      </div>
      ${renderPaginationBar("ops-drivers", pgDrivers)}
    </div>
  `;
}

function renderHrSubView(state, ctx) {
  const role = ctx.user?.role || "guest";
  const canClock = ["staff", "admin"].includes(role);
  const canManageHr = ["manager", "admin"].includes(role);
  const myStaffId = ctx.user?.linkedEntityId || "";
  const lateNotices = sortRecentFirst(
    (state.D15_diTre || []).filter((d) => (!myStaffId || canManageHr ? true : d.maNV === myStaffId)),
    { dateField: "ngayLam", idField: "maDiTre" },
  );
  const pgLate = paginateItems(lateNotices, "ops-late");

  const staffAll = state.D6_nhanVien || [];
  const staffOptionsForClock =
    role === "staff" && myStaffId
      ? staffAll.filter((n) => n.maNV === myStaffId)
      : staffAll;

  const sortedStaff = sortRecentFirst(staffAll, { idField: "maNV" });
  const pgStaff = paginateItems(sortedStaff, "ops-staff");

  return `
    ${
      role === "staff"
        ? `
      <div class="callout ${lateNotices.some((x) => x.trangThai !== "Được miễn") ? "callout-warning" : "callout-info"}">
        ${icon("clock", "svg-icon--sm")}
        <div>
          <strong>Lịch ca &amp; Cảnh báo đi trễ (${escapeHtml(ctx.user?.hoTen || "Nhân viên")}):</strong>
          ${(state.D14_phanCa || []).filter((s) => s.maNV === myStaffId).map((s) => `Ca ${formatDate(s.ngayLam)}: ${s.gioVaoQuyDinh}–${s.gioRaQuyDinh}`).join(" · ") || "Chưa có ca phân mới"}
        </div>
      </div>`
        : ""
    }

    <div class="grid-2">
      ${
        canClock
          ? `
        <div class="card">
          <div class="card-header">
            <h3>Chấm công nhân viên</h3>
            ${role === "staff" && myStaffId ? '<span class="badge badge-info">Chấm công cá nhân</span>' : ""}
          </div>
          <form id="attendance-form" class="form-grid">
            <div class="field">
              <label for="at-nv">Nhân viên</label>
              <select id="at-nv" class="select" ${role === "staff" && myStaffId ? "disabled" : ""} name="at-nv">
                ${staffOptionsForClock.map((n) => `<option value="${escapeHtml(n.maNV)}" ${n.maNV === myStaffId ? "selected" : ""}>${escapeHtml(n.hoTen)} · ${escapeHtml(n.chucVu)}</option>`).join("")}
              </select>
            </div>
            <div class="field"><label for="at-date">Ngày làm</label><input id="at-date" type="date" class="input" value="${todayDateStr()}" required  name="at-date"/></div>
            <div class="field">
              <label for="at-type">Loại chấm công</label>
              <select id="at-type" class="select" name="at-type"><option value="vao">Giờ vào ca</option><option value="ra">Giờ ra ca</option></select>
            </div>
            <div class="field"><label for="at-time">Giờ thực tế</label><input id="at-time" type="time" class="input" value="08:20" required  name="at-time"/></div>
            <div class="field-span-2" style="display:flex;justify-content:flex-end;">
              <button type="submit" class="btn btn-primary btn-sm">Ghi nhận chấm công</button>
            </div>
          </form>
        </div>`
          : ""
      }

      ${
        canManageHr
          ? `
        <div class="card">
          <div class="card-header"><h3>Phân ca làm việc theo ngày</h3></div>
          <form id="shift-form" class="form-grid">
            <div class="field">
              <label for="sh-nv">Nhân viên</label>
              <select id="sh-nv" class="select" name="sh-nv">${staffAll.map((n) => `<option value="${escapeHtml(n.maNV)}">${escapeHtml(n.hoTen)} · ${escapeHtml(n.chucVu)}</option>`).join("")}</select>
            </div>
            <div class="field"><label for="sh-date">Ngày làm (≥ Hôm nay)</label><input id="sh-date" type="date" class="input" value="${todayDateStr()}" required  name="sh-date"/></div>
            <div class="field"><label for="sh-in">Giờ vào QĐ</label><input id="sh-in" type="time" class="input" value="08:00" required  name="sh-in"/></div>
            <div class="field"><label for="sh-out">Giờ ra QĐ</label><input id="sh-out" type="time" class="input" value="17:00" required  name="sh-out"/></div>
            <div class="field-span-2" style="display:flex;justify-content:flex-end;">
              <button type="submit" class="btn btn-dark btn-sm">Lưu phân ca</button>
            </div>
          </form>
        </div>`
          : ""
      }
    </div>

    <div class="card">
      <div class="card-header">
        <div><h3>Theo dõi Đi trễ &amp; Hình thức xử lý cộng dồn</h3><p class="card-muted-desc">Lần 1 Cảnh báo · Lần 2 Khiển trách · Từ lần 3 Buộc thôi việc (hiển thị thông báo tới nhân viên).</p></div>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Nhân viên</th><th>Chức vụ</th><th>Ngày / Giờ thực tế</th><th>Trễ</th><th>Trạng thái</th><th>Kết quả xử lý</th>${canManageHr ? "<th>Đánh giá</th>" : ""}</tr></thead>
          <tbody>
            ${pgLate.items
              .map((d) => {
                const nv = staffAll.find((n) => n.maNV === d.maNV);
                const cls = d.trangThai === "Chưa xử lí" ? "badge-warning" : d.trangThai === "Được miễn" ? "badge-success" : "badge-danger";
                return `
                  <tr>
                    <td><strong>${escapeHtml(nv?.hoTen || "Nhân viên")}</strong></td>
                    <td>${escapeHtml(nv?.chucVu || "—")}</td>
                    <td class="tabular-nums">${formatDate(d.ngayLam)} (${d.gioVaoThucTe} / QĐ ${d.gioVaoQuyDinh})</td>
                    <td class="tabular-nums">${d.soPhutTre} phút</td>
                    <td><span class="badge ${cls}">${escapeHtml(d.trangThai)}</span></td>
                    <td>${escapeHtml(d.hinhThucXuLi || "Chưa xử lý")}${d.lanThu ? ` (Lần ${d.lanThu})` : ""}</td>
                    ${
                      canManageHr
                        ? `<td>${
                            d.trangThai === "Chưa xử lí"
                              ? `<div style="display:flex;gap:6px;flex-wrap:wrap;">
                                   <button type="button" class="btn btn-outline btn-sm" data-late-exempt="${escapeHtml(d.maDiTre)}">Chính đáng (Miễn)</button>
                                   <button type="button" class="btn btn-danger-outline btn-sm" data-late-punish="${escapeHtml(d.maDiTre)}">Không chính đáng</button>
                                 </div>`
                              : `<span class="field-hint">${escapeHtml(d.danhGiaLiDo)}</span>`
                          }</td>`
                        : ""
                    }
                  </tr>
                `;
              })
              .join("")}
          </tbody>
        </table>
      </div>
      ${renderPaginationBar("ops-late", pgLate)}
    </div>

    <div class="card">
      <div class="card-header">
        <div><h3>Bảng lương Nhân viên theo giờ</h3></div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="submit" form="staff-pay-period-form" class="btn btn-dark btn-sm" id="btn-calc-staff-pay">Tính bảng lương</button>
          ${canManageHr ? `<button type="button" class="btn btn-primary btn-sm" id="btn-add-staff">${icon("plus", "svg-icon--sm")} Thêm nhân viên</button>` : ""}
        </div>
      </div>
      ${renderPayrollPeriod("staff")}
      ${
        staffPayCache
          ? `<div class="callout callout-info" style="margin-bottom:14px;">Tổng quỹ lương kỳ: <strong>${formatVND(staffPayCache.grandTotal)}</strong></div>`
          : ""
      }
      <div class="table-wrap">
        <table>
          <thead><tr><th>Nhân viên</th><th>Chức vụ &amp; SĐT</th><th>Lương/giờ</th><th>Tổng lương</th><th>Trạng thái</th>${canManageHr ? "<th>Thao tác</th>" : ""}</tr></thead>
          <tbody>
            ${pgStaff.items
              .map((n) => {
                const pr = staffPayCache?.rows?.find((r) => r.maNV === n.maNV);
                return `
                  <tr>
                    <td><strong>${escapeHtml(n.hoTen)}</strong></td>
                    <td>${escapeHtml(n.chucVu)}<br><span class="field-hint">${escapeHtml(n.sdt)}</span></td>
                    <td class="tabular-nums">${formatVND(n.luongTheoGio)}</td>
                    <td class="tabular-nums">${pr ? `<strong>${formatVND(pr.tienLuong)}</strong> (${pr.tongGioLam}h)<br><button type="button" class="btn btn-outline btn-sm" data-staff-slip="${escapeHtml(n.maNV)}">Xem phiếu lương</button>` : "Bấm Tính bảng lương"}</td>
                    <td><span class="badge ${n.trangThai === "Đang làm" ? "badge-success" : "badge-neutral"}">${escapeHtml(n.trangThai)}</span></td>
                    ${canManageHr ? `<td><button type="button" class="btn btn-outline btn-sm" data-edit-staff="${escapeHtml(n.maNV)}">Sửa</button></td>` : ""}
                  </tr>
                `;
              })
              .join("")}
          </tbody>
        </table>
      </div>
      ${renderPaginationBar("ops-staff", pgStaff)}
    </div>
  `;
}

export function bindOpsPeopleEvents(root, state, ctx) {
  bindPaginationEvents(root, () => ctx.rerender());

  root.querySelector("#assign-driver-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const res = await api.assignDriver({
      maDatXe: root.querySelector("#as-bk").value,
      maTaiXe: root.querySelector("#as-drv").value,
    });
    ctx.toast(res.ok ? res.message : res.reason, res.ok ? "success" : "error");
    if (res.ok) await ctx.refreshState();
  });

  root.querySelectorAll("[data-drv-ok]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const res = await api.driverRespond({
        maDatXe: btn.getAttribute("data-drv-ok"),
        maTaiXe: btn.getAttribute("data-drv-id"),
        traLoi: "Nhận",
      });
      ctx.toast(res.ok ? res.message : res.reason, res.ok ? "success" : "error");
      await ctx.refreshState();
    });
  });

  root.querySelectorAll("[data-drv-no]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const liDoTuChoi = window.prompt("Lý do từ chối chuyến (có thể để trống):", "");
      if (liDoTuChoi === null) return;
      const res = await api.driverRespond({
        maDatXe: btn.getAttribute("data-drv-no"),
        maTaiXe: btn.getAttribute("data-drv-id"),
        traLoi: "Từ chối",
        liDoTuChoi: liDoTuChoi.trim(),
      });
      ctx.toast(res.ok ? res.message : res.reason, res.ok ? "success" : "error");
      await ctx.refreshState();
    });
  });

  root.querySelector("#driver-pay-period-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const period = { fromDate: root.querySelector("#driver-pay-from").value, toDate: root.querySelector("#driver-pay-to").value };
    if (!period.fromDate || !period.toDate || period.fromDate > period.toDate) {
      ctx.toast("Chọn kỳ tính hợp lệ: từ ngày không được sau đến ngày.", "error");
      return;
    }
    payrollPeriods.driver = period;
    const res = await api.driverPayroll(period);
    if (res.ok) {
      driverPayCache = res;
      ctx.toast(`Đã tính tiền công ${res.rows.length} tài xế.`, "success");
      ctx.rerender();
    } else ctx.toast(res.reason, "error");
  });

  const openDriverModal = (drv = null) => {
    ctx.openModal(`
      <div class="modal-header">
        <h2>${drv ? `Cập nhật hồ sơ Tài xế · ${escapeHtml(drv.hoTen)}` : "Thêm Tài xế"}</h2>
        <button type="button" class="modal-close" id="dr-close" aria-label="Đóng hộp thoại">${icon("x", "svg-icon--sm")}</button>
      </div>
      <form id="dr-form" class="form-grid">
        <div class="field"><label for="dr-name">Họ tên</label><input id="dr-name" class="input" value="${escapeHtml(drv?.hoTen || "")}" required  name="dr-name"/></div>
        <div class="field"><label for="dr-dob">Ngày sinh</label><input id="dr-dob" type="date" class="input" value="${escapeHtml(drv?.ngaySinh || "1990-05-05")}" required  name="dr-dob"/></div>
        <div class="field"><label for="dr-phone">SĐT</label><input type="tel" inputmode="tel" id="dr-phone" class="input" value="${escapeHtml(drv?.sdt || "")}" required  name="dr-phone"/></div>
        <div class="field"><label for="dr-cccd">Số CCCD (12 chữ số)</label><input id="dr-cccd" class="input" maxlength="12" inputmode="numeric" pattern="0[0-9]{11}" placeholder="079012345678" value="${escapeHtml(drv?.soCCCD || "")}" required  name="dr-cccd"/></div>
        <div class="field"><label for="dr-gplx">Số GPLX</label><input id="dr-gplx" class="input" value="${escapeHtml(drv?.soGPLX || "")}" required  name="dr-gplx"/></div>
        <div class="field"><label for="dr-tier">Hạng GPLX</label><select id="dr-tier" class="select" name="dr-tier">${["B2", "C", "D", "E"].map((t) => `<option ${drv?.hangGPLX === t ? "selected" : ""}>${t}</option>`).join("")}</select></div>
        <div class="field"><label for="dr-rate">Đơn giá công / ngày</label><input id="dr-rate" type="number" class="input" value="${drv?.donGiaCongNgay || 550000}" required  name="dr-rate"/></div>
        <div class="field">
          <label for="dr-status">Trạng thái</label>
          <select id="dr-status" class="select" name="dr-status">
            <option value="Đang làm" ${drv?.trangThai !== "Nghỉ việc" ? "selected" : ""}>Đang làm</option>
            <option value="Nghỉ việc" ${drv?.trangThai === "Nghỉ việc" ? "selected" : ""}>Nghỉ việc</option>
          </select>
        </div>
        <div class="field field-span-2" style="display:flex;justify-content:flex-end;gap:10px;">
          <button type="button" class="btn btn-outline" id="dr-cancel">Đóng</button>
          <button type="submit" class="btn btn-primary">${drv ? "Lưu cập nhật" : "Lưu tài xế"}</button>
        </div>
      </form>
    `);
    document.getElementById("dr-close")?.addEventListener("click", ctx.closeModal);
    document.getElementById("dr-cancel")?.addEventListener("click", ctx.closeModal);
    document.getElementById("dr-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const soCCCD = (document.getElementById("dr-cccd")?.value || "").trim();
      if (!/^0\d{11}$/.test(soCCCD)) {
        ctx.toast("Số CCCD phải gồm đúng 12 chữ số và bắt đầu bằng số 0.", "error");
        return;
      }
      const res = await api.upsertDriver({
        maTaiXe: drv?.maTaiXe || "",
        hoTen: document.getElementById("dr-name").value,
        ngaySinh: document.getElementById("dr-dob").value,
        sdt: document.getElementById("dr-phone").value,
        soCCCD,
        soGPLX: document.getElementById("dr-gplx").value,
        hangGPLX: document.getElementById("dr-tier").value,
        donGiaCongNgay: Number(document.getElementById("dr-rate").value),
        trangThai: document.getElementById("dr-status").value,
      });
      ctx.toast(res.ok ? res.message : res.reason, res.ok ? "success" : "error");
      if (res.ok) { ctx.closeModal(); await ctx.refreshState(); }
    });
  };

  root.querySelector("#btn-add-drv")?.addEventListener("click", () => openDriverModal(null));
  root.querySelectorAll("[data-edit-drv]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const drv = (state.D12_taiXe || []).find((d) => d.maTaiXe === btn.getAttribute("data-edit-drv"));
      if (drv) openDriverModal(drv);
    });
  });

  root.querySelector("#attendance-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const res = await api.recordAttendance({
      maNV: root.querySelector("#at-nv").value,
      ngayLam: root.querySelector("#at-date").value,
      loaiChamCong: root.querySelector("#at-type").value,
      gioThucTe: root.querySelector("#at-time").value,
    });
    ctx.toast(res.ok ? res.message : res.reason, res.ok ? "success" : "error");
    if (res.ok) await ctx.refreshState();
  });

  root.querySelector("#shift-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const res = await api.assignShift({
      maNV: root.querySelector("#sh-nv").value,
      ngayLam: root.querySelector("#sh-date").value,
      gioVaoQuyDinh: root.querySelector("#sh-in").value,
      gioRaQuyDinh: root.querySelector("#sh-out").value,
    });
    ctx.toast(res.ok ? res.message : res.reason, res.ok ? "success" : "error");
    if (res.ok) await ctx.refreshState();
  });

  root.querySelectorAll("[data-late-exempt]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const res = await api.resolveLateness({ maDiTre: btn.getAttribute("data-late-exempt"), danhGiaLiDo: "Có lí do chính đáng" });
      ctx.toast(res.ok ? res.message : res.reason, res.ok ? "success" : "error");
      await ctx.refreshState();
    });
  });

  root.querySelectorAll("[data-late-punish]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const res = await api.resolveLateness({ maDiTre: btn.getAttribute("data-late-punish"), danhGiaLiDo: "Không có lí do chính đáng" });
      ctx.toast(res.ok ? res.message : res.reason, res.ok ? "success" : "error");
      await ctx.refreshState();
    });
  });

  root.querySelector("#staff-pay-period-form")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const period = { fromDate: root.querySelector("#staff-pay-from").value, toDate: root.querySelector("#staff-pay-to").value };
    if (!period.fromDate || !period.toDate || period.fromDate > period.toDate) {
      ctx.toast("Chọn kỳ tính hợp lệ: từ ngày không được sau đến ngày.", "error");
      return;
    }
    payrollPeriods.staff = period;
    const res = await api.staffPayroll(period);
    if (res.ok) {
      staffPayCache = res;
      ctx.toast(`Đã tính lương ${res.rows.length} nhân viên.`, "success");
      ctx.rerender();
    } else ctx.toast(res.reason, "error");
  });

  const bindPayslips = (attribute, cache, kind) => {
    root.querySelectorAll(`[${attribute}]`).forEach((button) => {
      button.addEventListener("click", () => {
        const id = button.getAttribute(attribute);
        const row = cache?.rows?.find((entry) => (kind === "driver" ? entry.maTaiXe : entry.maNV) === id);
        if (!row) return;
        const period = payrollPeriods[kind];
        ctx.openModal(`<div class="modal-header"><h2>${kind === "driver" ? "Phiếu tiền công tài xế" : "Phiếu lương nhân viên"}</h2><button type="button" class="modal-close" data-close-payslip aria-label="Đóng phiếu">${icon("x", "svg-icon--sm")}</button></div>
          <div class="summary-box"><div class="summary-row"><span>Họ tên</span><strong>${escapeHtml(row.hoTen || id)}</strong></div>
          <div class="summary-row"><span>Kỳ tính</span><span>${formatDate(period.fromDate)} – ${formatDate(period.toDate)}</span></div>
          ${kind === "driver" ? `<div class="summary-row"><span>Số chuyến / ngày chạy</span><span>${row.soChuyen} chuyến / ${row.tongNgayChay} ngày</span></div><div class="summary-row"><span>Đơn giá / hệ số uy tín</span><span>${formatVND(row.donGiaCongNgay)} / ×${row.heSo}</span></div>` : `<div class="summary-row"><span>Giờ làm / đơn giá giờ</span><span>${row.tongGioLam} giờ / ${formatVND(row.luongTheoGio)}</span></div>`}
          <div class="summary-row summary-row--total"><span>${kind === "driver" ? "Tiền công" : "Tiền lương"}</span><strong>${formatVND(kind === "driver" ? row.tienCong : row.tienLuong)}</strong></div></div>`);
        document.querySelector("[data-close-payslip]")?.addEventListener("click", ctx.closeModal);
      });
    });
  };
  bindPayslips("data-driver-slip", driverPayCache, "driver");
  bindPayslips("data-staff-slip", staffPayCache, "staff");

  const openStaffModal = (nv = null) => {
    ctx.openModal(`
      <div class="modal-header">
        <h2>${nv ? `Cập nhật hồ sơ Nhân viên · ${escapeHtml(nv.hoTen)}` : "Thêm Nhân viên"}</h2>
        <button type="button" class="modal-close" id="st-close" aria-label="Đóng hộp thoại">${icon("x", "svg-icon--sm")}</button>
      </div>
      <form id="st-form" class="form-grid">
        <div class="field"><label for="st-name">Họ tên</label><input id="st-name" class="input" value="${escapeHtml(nv?.hoTen || "")}" required  name="st-name"/></div>
        <div class="field"><label for="st-dob">Ngày sinh</label><input id="st-dob" type="date" class="input" value="${escapeHtml(nv?.ngaySinh || "1997-04-10")}" required  name="st-dob"/></div>
        <div class="field"><label for="st-phone">SĐT</label><input type="tel" inputmode="tel" id="st-phone" class="input" value="${escapeHtml(nv?.sdt || "")}" required  name="st-phone"/></div>
        <div class="field"><label for="st-role">Chức vụ</label><input id="st-role" class="input" value="${escapeHtml(nv?.chucVu || "Nhân viên quầy")}" required  name="st-role"/></div>
        <div class="field"><label for="st-rate">Lương theo giờ (VNĐ)</label><input id="st-rate" type="number" class="input" value="${nv?.luongTheoGio || 55000}" required  name="st-rate"/></div>
        <div class="field">
          <label for="st-status">Trạng thái</label>
          <select id="st-status" class="select" name="st-status">
            <option value="Đang làm" ${nv?.trangThai !== "Nghỉ việc" ? "selected" : ""}>Đang làm</option>
            <option value="Nghỉ việc" ${nv?.trangThai === "Nghỉ việc" ? "selected" : ""}>Nghỉ việc</option>
          </select>
        </div>
        <div class="field field-span-2" style="display:flex;justify-content:flex-end;gap:10px;">
          <button type="button" class="btn btn-outline" id="st-cancel">Đóng</button>
          <button type="submit" class="btn btn-primary">${nv ? "Lưu cập nhật" : "Lưu nhân viên"}</button>
        </div>
      </form>
    `);
    document.getElementById("st-close")?.addEventListener("click", ctx.closeModal);
    document.getElementById("st-cancel")?.addEventListener("click", ctx.closeModal);
    document.getElementById("st-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const res = await api.upsertStaff({
        maNV: nv?.maNV || "",
        hoTen: document.getElementById("st-name").value,
        ngaySinh: document.getElementById("st-dob").value,
        sdt: document.getElementById("st-phone").value,
        chucVu: document.getElementById("st-role").value,
        luongTheoGio: Number(document.getElementById("st-rate").value),
        trangThai: document.getElementById("st-status").value,
      });
      ctx.toast(res.ok ? res.message : res.reason, res.ok ? "success" : "error");
      if (res.ok) { ctx.closeModal(); await ctx.refreshState(); }
    });
  };

  root.querySelector("#btn-add-staff")?.addEventListener("click", () => openStaffModal(null));
  root.querySelectorAll("[data-edit-staff]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const nv = (state.D6_nhanVien || []).find((n) => n.maNV === btn.getAttribute("data-edit-staff"));
      if (nv) openStaffModal(nv);
    });
  });
}
