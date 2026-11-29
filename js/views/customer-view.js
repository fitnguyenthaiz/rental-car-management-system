import { api, escapeHtml, formatDate, formatDateTime, formatVND, isEarlyCancellation } from "../api.js?v=9";
import { icon } from "../icons.js?v=9";
import { bindPaginationEvents, paginateItems, renderPaginationBar, sortRecentFirst } from "../pagination.js?v=9";
import { bindAccountSettingsEvents, renderAccountSettingsSection } from "./account-settings.js?v=9";
import { openContractReview } from "./contract-review.js?v=13";

const CCCD_RE = /^0\d{11}$/;

let showCccd = false;
let showEditCccd = false;

function maskCccd(val = "") {
  const s = String(val || "").trim();
  if (!s) return "—";
  if (s.length <= 6) return `${s.slice(0, 2)}${"•".repeat(Math.max(0, s.length - 2))}`;
  return `${s.slice(0, 3)}${"•".repeat(s.length - 6)}${s.slice(-3)}`;
}

function resolveCarInfo(state, maXe, maLoaiXe) {
  const car = (state.D2_xe || []).find((x) => x.maXe === maXe);
  const type = (state.D1_loaiXe || []).find((t) => t.maLoaiXe === (car?.maLoaiXe || maLoaiXe));
  const modelName = type?.tenLoaiXe || "Xe thuê";
  const plate = car?.bienSo || "";
  return { car, type, modelName, plate, fullLabel: plate ? `${modelName} · ${plate}` : modelName };
}

function resolveDriverInfo(state, maTaiXe) {
  if (!maTaiXe) return null;
  return (state.D12_taiXe || []).find((d) => d.maTaiXe === maTaiXe) || null;
}

export function renderCustomerView(state, ctx) {
  const cus =
    (state.D4_khachHang || []).find((k) => k.maKH === ctx.user?.linkedEntityId) ||
    (state.D4_khachHang || [])[0];
  if (!cus) {
    return `
      <section class="page-section">
        <div class="container">
          <div class="card empty-state">
            Vui lòng đăng nhập bằng tài khoản Khách hàng để truy cập Cổng Khách hàng.
          </div>
        </div>
      </section>
    `;
  }

  const bookings = sortRecentFirst(state.D8_phieuDatXe || [], {
    dateField: "thoiDiemCoc",
    fallbackDateField: "thoiGianNhan",
    idField: "maDatXe",
  });
  const contracts = sortRecentFirst(state.D9_hopDongThue || [], {
    dateField: "ngayLap",
    fallbackDateField: "thoiGianNhanDuKien",
    idField: "maHD",
  });
  const invoices = sortRecentFirst(state.D10_hoaDon || [], {
    dateField: "ngayLap",
    idField: "maHoaDon",
  });
  const vouchers = sortRecentFirst(state.D13_voucher || [], {
    dateField: "ngayCap",
    idField: "maVoucher",
  });
  const violations = sortRecentFirst(state.D5_viPham || [], {
    dateField: "ngayViPham",
    idField: "maViPham",
  });

  const pgVouchers = paginateItems(vouchers, "cus-vouchers");
  const pgViolations = paginateItems(violations, "cus-violations");
  const pgBookings = paginateItems(bookings, "cus-bookings");
  const pgContracts = paginateItems(contracts.filter((contract) => !(contract.customerAcceptanceRequired === true && !contract.customerAcceptedAt && contract.trangThai === "Chờ KH xác nhận")), "cus-contracts");
  const pgInvoices = paginateItems(invoices, "cus-invoices");

  const cutoff12m = new Date();
  cutoff12m.setFullYear(cutoff12m.getFullYear() - 1);
  const cutoffDate = `${cutoff12m.getFullYear()}-${String(cutoff12m.getMonth() + 1).padStart(2, "0")}-${String(cutoff12m.getDate()).padStart(2, "0")}`;
  const today = new Date();
  const todayDate = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  const total12m = invoices
    .filter((invoice) => invoice.ngayLap >= cutoffDate && invoice.ngayLap.slice(0, 10) <= todayDate)
    .reduce((sum, invoice) => sum + Number(invoice.tongTien || 0), 0);
  const vipPct = Math.min(100, Math.round((total12m / 10000000) * 100));

  return `
    <section class="page-section">
      <div class="container" style="display:flex;flex-direction:column;gap:20px;">
        <div class="section-head" style="margin-bottom:0;">
          <div>
            <h1 class="dashboard-title">Chào, ${escapeHtml(cus.hoTen)}</h1>
            <p class="section-sub">Theo dõi điểm uy tín, tiến độ hạng VIP, phiếu đặt xe, hợp đồng &amp; thanh toán hóa đơn trực tuyến.</p>
          </div>
          <button type="button" class="btn btn-outline btn-sm" id="btn-cus-scroll-settings">
            ${icon("settings", "svg-icon--sm")} Cài đặt tài khoản
          </button>
        </div>

        <div class="grid-4">
          <div class="kpi-card">
            <div class="kpi-top"><span>Điểm uy tín hiện tại</span>${icon("shield", "svg-icon--sm")}</div>
            <div class="kpi-value tabular-nums">${cus.diemUyTin} / 100</div>
            <div class="kpi-foot">
              <span class="badge ${cus.trangThai === "Cấm thuê" ? "badge-danger" : cus.diemUyTin >= 50 ? "badge-success" : "badge-warning"}">
                ${escapeHtml(cus.trangThai)} ${cus.diemUyTin < 50 && cus.diemUyTin > 0 ? `(Phụ thu +${cus.diemUyTin >= 20 ? "20" : "50"}%)` : ""}
              </span>
            </div>
          </div>

          <div class="kpi-card">
            <div class="kpi-top"><span>Hạng thành viên</span>${icon("award", "svg-icon--sm")}</div>
            <div class="kpi-value">${cus.hangKH === "VIP" ? '<span class="vip-image-text">VIP</span>' : escapeHtml(cus.hangKH)}</div>
            <div class="vip-progress-wrap">
              <div class="kpi-foot tabular-nums">Chi tiêu 12 tháng: ${formatVND(total12m)} / 10.000.000₫</div>
              <div class="vip-progress-track" role="progressbar" aria-valuenow="${vipPct}" aria-valuemin="0" aria-valuemax="100" aria-label="Tiến độ hạng VIP">
                <div class="vip-progress-fill" style="width:${vipPct}%;background:#116df8;"></div>
              </div>
            </div>
          </div>

          <div class="kpi-card">
            <div class="kpi-top"><span>Voucher VIP khả dụng</span>${icon("ticket", "svg-icon--sm")}</div>
            <div class="kpi-value tabular-nums">${vouchers.filter((v) => v.trangThai === "Chưa dùng").length}</div>
            <div class="kpi-foot">Giảm 10% tiền thuê gốc mỗi lượt đặt</div>
          </div>

          <div class="kpi-card">
            <div class="kpi-top"><span>Hồ sơ GPLX &amp; CCCD</span>${icon("fileText", "svg-icon--sm")}</div>
            <div class="kpi-value" style="font-size:1.18rem;line-height:1.25;">${cus.soGPLX ? "Đủ điều kiện Tự lái" : "Chỉ thuê Có tài xế"}</div>
            <div class="kpi-foot">
              <div class="cccd-mask-row">
                <span class="tabular-nums">CCCD: <strong id="kpi-cccd-val">${escapeHtml(showCccd ? cus.soCCCD : maskCccd(cus.soCCCD))}</strong></span>
                <button type="button" class="cccd-eye-btn" data-toggle-cccd aria-label="${showCccd ? "Ẩn số CCCD" : "Hiện số CCCD"}">${icon(showCccd ? "eyeOff" : "eye", "svg-icon--sm")}</button>
              </div>
            </div>
          </div>
        </div>

        <div class="grid-2">
          <div class="card">
            <div class="card-header">
              <h3>Cập nhật thông tin cá nhân</h3>
            </div>
            <form id="cus-profile-form" class="form-grid">
              <div class="field"><label for="cp-name">Họ và tên</label><input id="cp-name" class="input" value="${escapeHtml(cus.hoTen)}" required  name="cp-name"/></div>
              <div class="field"><label for="cp-dob">Ngày sinh</label><input id="cp-dob" type="date" class="input" value="${escapeHtml(cus.ngaySinh)}" required  name="cp-dob"/></div>
              <div class="field"><label for="cp-phone">Số điện thoại</label><input type="tel" inputmode="tel" id="cp-phone" class="input" value="${escapeHtml(cus.sdt)}" required  name="cp-phone"/></div>
              <div class="field"><label for="cp-email">Email (@gmail.com)</label><input spellcheck="false" id="cp-email" type="email" class="input" value="${escapeHtml(cus.email)}" required  name="cp-email"/></div>
              <div class="field">
                <label for="cp-cccd">Số CCCD (12 chữ số)</label>
                <div class="input-with-eye">
                  <input id="cp-cccd" class="input tabular-nums" maxlength="12" inputmode="numeric" value="${escapeHtml(showEditCccd ? cus.soCCCD : maskCccd(cus.soCCCD))}" required  name="cp-cccd"/>
                  <button type="button" class="cccd-eye-btn" data-toggle-edit-cccd aria-label="${showEditCccd ? "Ẩn số CCCD" : "Hiện số CCCD"}">${icon(showEditCccd ? "eyeOff" : "eye", "svg-icon--sm")}</button>
                </div>
              </div>
              <div class="field"><label for="cp-gplx">Số GPLX (trống nếu chỉ thuê Có tài xế)</label><input id="cp-gplx" class="input" value="${escapeHtml(cus.soGPLX)}"  name="cp-gplx"/></div>
              <div class="field-span-2" style="display:flex;justify-content:flex-end;">
                <button type="submit" class="btn btn-dark btn-sm">${icon("check", "svg-icon--sm")} Lưu thay đổi hồ sơ</button>
              </div>
            </form>
          </div>

          <div class="card">
            <div class="card-header"><h3>Kho Voucher &amp; Lịch sử vi phạm</h3></div>
            <div style="display:flex;flex-direction:column;gap:12px;">
              ${
                pgVouchers.items.length
                  ? pgVouchers.items
                      .map(
                        (v) => `
                          <div class="summary-row" style="padding:10px 12px;background:var(--bg-canvas);border-radius:10px;">
                            <div>
                              <strong>${escapeHtml(v.maVoucher)}</strong> · Giảm ${Math.round(v.tiLeGiam * 100)}%
                              <div class="field-hint">Cấp ${formatDate(v.ngayCap)} · HSD ${formatDate(v.hanDung)}</div>
                            </div>
                            <span class="badge ${v.trangThai === "Chưa dùng" ? "badge-success" : "badge-neutral"}">${escapeHtml(v.trangThai)}</span>
                          </div>
                        `,
                      )
                      .join("")
                  : '<div class="empty-state" style="padding:14px;">Chưa có voucher VIP nào.</div>'
              }
              ${renderPaginationBar("cus-vouchers", pgVouchers)}

              <h4 style="font-size:0.9rem;margin-top:4px;">Lịch sử vi phạm (${violations.length})</h4>
              ${
                pgViolations.items.length
                  ? pgViolations.items
                      .map((vp) => {
                        const hd = contracts.find((h) => h.maHD === vp.maHD);
                        const carInfo = hd ? resolveCarInfo(state, hd.maXe, "") : null;
                        return `
                          <div class="callout callout-danger" style="padding:10px 12px;">
                            ${icon("alert", "svg-icon--sm")}
                            <div>
                              <strong>${escapeHtml(vp.loaiViPham)}</strong> (${carInfo ? escapeHtml(carInfo.fullLabel) : escapeHtml(vp.maHD)} · Trừ ${vp.diemTru}đ)
                              <div style="font-size:0.8rem;">${escapeHtml(vp.moTa)} · Xử lý: ${escapeHtml(vp.cachXuLi)}</div>
                            </div>
                          </div>
                        `;
                      })
                      .join("")
                  : '<div class="callout callout-success" style="padding:10px 12px;">Không có vi phạm nào.</div>'
              }
              ${renderPaginationBar("cus-violations", pgViolations)}
            </div>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <div>
              <h3 id="customer-bookings">Phiếu đặt xe</h3>
              <p class="card-muted-desc">Hủy sớm trong vòng 24h từ lúc cọc hoặc trước giờ nhận ≥ 24h sẽ hoàn 100% cọc và trả voucher.</p>
            </div>
            <div class="booking-customer-actions"><a href="/payment" class="btn btn-outline btn-sm">Yêu cầu thanh toán cọc</a><a href="/#catalog-section" class="btn btn-primary btn-sm">${icon("plus", "svg-icon--sm")} Đặt chuyến mới</a></div>
          </div>
          <div class="table-wrap">
            <table>
              <thead>
                <tr><th>Mã phiếu</th><th>Xe thuê</th><th>Hình thức / Tài xế</th><th>Nhận → Trả dự kiến</th><th>Tiền cọc</th><th>Trạng thái</th><th>Thao tác</th></tr>
              </thead>
              <tbody>
                ${
                  pgBookings.items.length
                    ? pgBookings.items
                        .map((b) => {
                          const carInfo = resolveCarInfo(state, b.maXe, b.maLoaiXe);
                          const drv = resolveDriverInfo(state, b.maTaiXe);
                          const contract = contracts.find((item) => item.maDatXe === b.maDatXe);
                          const pendingAcceptance = contract?.customerAcceptanceRequired === true && !contract.customerAcceptedAt && contract.trangThai === "Chờ KH xác nhận";
                          const early = b.trangThai === "Đã xác nhận" && isEarlyCancellation(b);
                          const badgeCls =
                            b.trangThai === "Chờ thanh toán cọc" ? "badge-warning" : b.trangThai === "Đã xác nhận" ? "badge-info" : b.trangThai === "Đã lập HĐ" || b.trangThai === "Đã hoàn cọc" ? "badge-success" : "badge-danger";
                          return `
                            <tr>
                              <td><strong>${escapeHtml(b.maDatXe)}</strong></td>
                              <td><strong>${escapeHtml(carInfo.modelName)}</strong><br><span class="field-hint">${escapeHtml(carInfo.plate)}</span></td>
                              <td>${escapeHtml(b.hinhThucThue)}<br><span class="field-hint">${drv ? `Tài xế: ${escapeHtml(drv.hoTen)} · ${escapeHtml(drv.sdt)}` : escapeHtml(b.trangThaiPhanCong)}</span></td>
                              <td class="tabular-nums">${formatDateTime(b.thoiGianNhan)}<br>${formatDateTime(b.thoiGianTraDuKien)}</td>
                              <td class="tabular-nums"><strong>${formatVND(b.tienCoc)}</strong></td>
                              <td><span class="badge ${badgeCls}">${escapeHtml(b.trangThai)}</span></td>
                              <td>
                                ${
                                  b.trangThai === "Chờ thanh toán cọc"
                                    ? '<div style="display:flex;flex-wrap:wrap;gap:6px"><a class="btn btn-primary btn-sm" href="/payment?kind=deposit&amp;referenceId=' + encodeURIComponent(b.maDatXe) + '">Thanh toán cọc</a><button type="button" class="btn btn-outline btn-sm" data-cus-cancel="' + escapeHtml(b.maDatXe) + '">Hủy phiếu</button></div>'
                                    : b.trangThai === "Đã xác nhận"
                                    ? `<div class="booking-customer-actions"><button type="button" class="btn btn-danger-outline btn-sm" data-cus-cancel="${escapeHtml(b.maDatXe)}">${early ? "Hủy sớm (Hoàn 100%)" : "Hủy muộn (Mất cọc)"}</button>${pendingAcceptance ? `<button type="button" class="btn btn-primary btn-sm" data-contract-review="${escapeHtml(contract.maHD)}">Xác nhận hợp đồng</button>` : ""}</div>`
                                    : `<span class="field-hint">${b.maGiaoDichHoan ? `GD hoàn ${escapeHtml(b.maGiaoDichHoan)}` : "Đã chốt"}</span>`
                                }
                              </td>
                            </tr>
                          `;
                        })
                        .join("")
                    : '<tr><td colspan="7" class="empty-state">Chưa có phiếu đặt xe nào.</td></tr>'
                }
              </tbody>
            </table>
          </div>
          ${renderPaginationBar("cus-bookings", pgBookings)}
        </div>

        <div class="grid-2">
          <div class="card">
            <div class="card-header"><h3>Hợp đồng thuê &amp; Thanh toán trực tuyến</h3></div>
            <div style="display:flex;flex-direction:column;gap:12px;">
              ${
                pgContracts.items.length
                  ? pgContracts.items
                      .map((hd) => {
                        const bill = hd.bangTinhTien;
                        const carInfo = resolveCarInfo(state, hd.maXe, "");
                        const drv = resolveDriverInfo(state, hd.maTaiXe);
                        return `
                          <div class="summary-box">
                            <div class="summary-row">
                              <strong>${escapeHtml(carInfo.fullLabel)}</strong>
                              <span class="badge ${hd.trangThai === "Đã thanh toán" ? "badge-success" : hd.trangThai === "Đã trả xe" ? "badge-warning" : "badge-info"}">${escapeHtml(hd.trangThai)}</span>
                            </div>
                            <div style="font-size:0.82rem;color:var(--ink-secondary);">${escapeHtml(hd.hinhThucThue)}${drv ? ` · Tài xế: ${escapeHtml(drv.hoTen)} · ${escapeHtml(drv.sdt)}` : ""}</div>
                            <div style="font-size:0.82rem;color:var(--ink-secondary);">${formatDateTime(hd.thoiGianNhanDuKien)} → ${formatDateTime(hd.thoiGianTraDuKien)} · Cọc đã trừ: ${formatVND(hd.tienCocDaThu)}</div>
                            ${hd.customerAcceptanceRequired === true ? `<button type="button" class="btn btn-outline btn-sm" data-contract-review="${escapeHtml(hd.maHD)}">${hd.trangThai === "Chờ KH xác nhận" ? "Xác nhận hợp đồng" : "Xem hợp đồng"}</button>` : ""}
                            ${
                              hd.trangThai === "Đã trả xe" && bill
                                ? `<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding-top:8px;">
                                     <span>Còn phải trả: <strong style="color:var(--accent);">${formatVND(bill.soTienPhaiTra)}</strong></span>
                                     ${Number(bill.soTienPhaiTra) > 0 ? `<button type="button" class="btn btn-primary btn-sm" data-pay-online="${escapeHtml(hd.maHD)}">Thanh toán ngay</button>` : '<span class="muted">Liên hệ nhân viên để chốt hóa đơn.</span>'}
                                   </div>`
                                : ""
                            }
                          </div>
                        `;
                      })
                      .join("")
                  : '<div class="empty-state">Chưa có hợp đồng thuê.</div>'
              }
            </div>
            ${renderPaginationBar("cus-contracts", pgContracts)}
          </div>

          <div class="card">
            <div class="card-header"><h3>Hóa đơn đã thanh toán</h3></div>
            <div class="table-wrap">
              <table>
                <thead><tr><th>Chuyến / Hóa đơn</th><th>Ngày</th><th>Tổng tiền</th><th>Đã cọc</th><th>Thanh toán</th></tr></thead>
                <tbody>
                  ${
                    pgInvoices.items.length
                      ? pgInvoices.items
                          .map((inv) => {
                            const carInfo = resolveCarInfo(state, inv.maXe, "");
                            return `
                              <tr>
                                <td><strong>${escapeHtml(carInfo.fullLabel)}</strong><br><span class="field-hint">${escapeHtml(inv.maHoaDon)}</span></td>
                                <td class="tabular-nums">${formatDate(inv.ngayLap)}</td>
                                <td class="tabular-nums">${formatVND(inv.tongTien)}</td>
                                <td class="tabular-nums">-${formatVND(inv.tienCocDaTru)}</td>
                                <td class="tabular-nums"><strong>${formatVND(inv.soTienThanhToan)}</strong><br><span class="field-hint">${escapeHtml(inv.hinhThucThanhToan)}</span></td>
                              </tr>
                            `;
                          })
                          .join("")
                      : '<tr><td colspan="5" class="empty-state">Chưa có hóa đơn.</td></tr>'
                  }
                </tbody>
              </table>
            </div>
            ${renderPaginationBar("cus-invoices", pgInvoices)}
          </div>
        </div>

        ${renderAccountSettingsSection(state, ctx)}
      </div>
    </section>
  `;
}

export function bindCustomerEvents(root, state, ctx) {
  bindAccountSettingsEvents(root, state, ctx);
  bindPaginationEvents(root, () => ctx.rerender());

  root.querySelector("#btn-cus-scroll-settings")?.addEventListener("click", () => {
    root.querySelector("#account-settings-card")?.scrollIntoView({ behavior: "smooth", block: "start" });
  });

  const cus =
    (state.D4_khachHang || []).find((k) => k.maKH === ctx.user?.linkedEntityId) ||
    (state.D4_khachHang || [])[0];
  if (!cus) return;

  root.querySelectorAll("[data-contract-review]").forEach((button) => {
    button.addEventListener("click", () => openContractReview(button.getAttribute("data-contract-review"), ctx));
  });

  root.querySelector("[data-toggle-cccd]")?.addEventListener("click", () => {
    showCccd = !showCccd;
    const valEl = root.querySelector("#kpi-cccd-val");
    const btnEl = root.querySelector("[data-toggle-cccd]");
    if (valEl) valEl.textContent = showCccd ? cus.soCCCD : maskCccd(cus.soCCCD);
    if (btnEl) {
      btnEl.innerHTML = icon(showCccd ? "eyeOff" : "eye", "svg-icon--sm");
      btnEl.setAttribute("aria-label", showCccd ? "Ẩn số CCCD" : "Hiện số CCCD");
    }
  });

  root.querySelector("[data-toggle-edit-cccd]")?.addEventListener("click", () => {
    showEditCccd = !showEditCccd;
    const inp = root.querySelector("#cp-cccd");
    const btnEl = root.querySelector("[data-toggle-edit-cccd]");
    const masked = maskCccd(cus.soCCCD);
    if (inp) {
      const cur = inp.value.trim();
      if (cur === cus.soCCCD || cur === masked) {
        inp.value = showEditCccd ? cus.soCCCD : masked;
      }
    }
    if (btnEl) {
      btnEl.innerHTML = icon(showEditCccd ? "eyeOff" : "eye", "svg-icon--sm");
      btnEl.setAttribute("aria-label", showEditCccd ? "Ẩn số CCCD" : "Hiện số CCCD");
    }
  });

  root.querySelector("#cus-profile-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = (root.querySelector("#cp-email")?.value || "").trim().toLowerCase();
    const rawCccd = (root.querySelector("#cp-cccd")?.value || "").trim();
    const soCCCD = rawCccd === maskCccd(cus.soCCCD) ? cus.soCCCD : rawCccd;

    if (!email.endsWith("@gmail.com")) {
      ctx.toast("Email khách hàng bắt buộc phải có đuôi @gmail.com.", "error");
      return;
    }
    if (!CCCD_RE.test(soCCCD)) {
      ctx.toast("Số CCCD phải gồm đúng 12 chữ số và bắt đầu bằng số 0.", "error");
      return;
    }

    const res = await api.upsertCustomerProfile({
      maKH: cus.maKH,
      hoTen: root.querySelector("#cp-name").value,
      ngaySinh: root.querySelector("#cp-dob").value,
      sdt: root.querySelector("#cp-phone").value,
      email,
      soCCCD,
      soGPLX: root.querySelector("#cp-gplx").value,
    });
    ctx.toast(res.ok ? res.message : res.reason, res.ok ? "success" : "error");
    if (res.ok) await ctx.refreshState();
  });

  root.querySelectorAll("[data-cus-cancel]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const maDatXe = btn.getAttribute("data-cus-cancel");
        const booking = (state.D8_phieuDatXe || []).find((item) => item.maDatXe === maDatXe);
        const consequence = booking?.trangThai === "Chờ thanh toán cọc" ? "Phiếu chưa được đối soát tiền cọc. Nếu đã chuyển tiền, cần liên hệ cửa hàng kiểm tra trước khi hủy." : booking && isEarlyCancellation(booking) ? "Bạn sẽ được hoàn đủ tiền cọc và trả voucher (nếu có)." : "Bạn sẽ mất tiền cọc và voucher (nếu có).";
        if (!window.confirm(`Hủy phiếu ${maDatXe}? ${consequence}`)) return;
        const res = await api.cancelBooking({ maDatXe, liDoHuy: "Khách hàng hủy qua Cổng Khách hàng" });
      ctx.toast(res.ok ? res.message : res.reason, res.ok ? "success" : "error");
      await ctx.refreshState();
    });
  });

  root.querySelectorAll("[data-pay-online]").forEach((btn) => {
    btn.addEventListener("click", () => {
      window.location.href = "/payment?kind=rental&referenceId=" + encodeURIComponent(btn.getAttribute("data-pay-online"));
    });
  });

}
