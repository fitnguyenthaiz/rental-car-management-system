import { apiRequest, escapeHtml, formatDate, formatDateTime, formatVND } from "../api.js?v=13";

const text = (value) => escapeHtml(String(value ?? ""));
const info = (label, value) => `<div><dt>${text(label)}</dt><dd>${text(value === 0 ? "0" : value || "Chưa có")}</dd></div>`;
const time = (value) => value ? formatDateTime(value) : "Chưa xác định";
const money = (value) => formatVND(Number(value) || 0);

export function renderContractReview(review) {
  const { contract: c = {}, booking: b = {}, customer: customer = {}, car = {}, carType = {}, driver, rental = {}, confirmation = {} } = review;
  const accepted = Boolean(confirmation.acceptedAt || c.customerAcceptedAt);
  const lines = (Array.isArray(rental.lineItems) ? rental.lineItems : []).map((item) => `<tr><td>${text(item.label)}</td><td>${money(item.amount)}</td></tr>`).join("");
  return `<section class="contract-review" aria-labelledby="contract-review-title">
    <header class="modal-header"><div><h2 id="contract-review-title">${accepted ? "Thông tin hợp đồng" : "Xác nhận hợp đồng thuê xe"}</h2><p class="field-hint">${text(c.maHD)} · Phiếu ${text(b.maDatXe || c.maDatXe)}</p></div><button type="button" class="modal-close" data-contract-close aria-label="Đóng thông tin hợp đồng">×</button></header>
    <p class="contract-review-intro">Kiểm tra toàn bộ thông tin trước khi xác nhận. Các thông tin bên dưới chỉ để xem và không thể chỉnh sửa tại đây.</p>
    <section class="contract-review-section"><h3>Thông tin khách hàng</h3><dl class="contract-review-details">
      ${info("Mã khách hàng", customer.maKH)}${info("Họ và tên", customer.hoTen)}${info("Ngày sinh", customer.ngaySinh ? formatDate(customer.ngaySinh) : "Chưa có")}${info("Số điện thoại", customer.sdt)}${info("Email", customer.email)}${info("CCCD", customer.soCCCD)}${info("Giấy phép lái xe", customer.soGPLX || "Không sử dụng cho chuyến có tài xế")}${info("Hạng khách hàng", customer.hangKH)}${info("Điểm uy tín", customer.diemUyTin)}${info("Trạng thái hồ sơ", customer.trangThai)}
    </dl></section>
    <section class="contract-review-section"><h3>Thông tin thuê xe</h3><dl class="contract-review-details">
      ${info("Mã hợp đồng", c.maHD)}${info("Mã phiếu đặt xe", b.maDatXe || c.maDatXe)}${info("Xe thuê", carType.tenLoaiXe || car.maLoaiXe)}${info("Biển số", car.bienSo)}${info("Hình thức thuê", c.hinhThucThue || b.hinhThucThue)}${info("Nhận xe dự kiến", time(c.thoiGianNhanDuKien || b.thoiGianNhan))}${info("Trả xe dự kiến", time(c.thoiGianTraDuKien || b.thoiGianTraDuKien))}${info("Số ngày tính tiền dự kiến", rental.days)}${info("Địa điểm đón / nhận xe", c.diemDon || b.diemDon || "Nhận xe tại bãi của cửa hàng")}${info("Trạng thái hợp đồng", c.trangThai)}${info("Đơn giá thuê / ngày", money(c.donGiaThue ?? b.donGiaThue))}${info("Phụ phí quá giờ / giờ", money(c.phuPhiQuaGio ?? b.phuPhiQuaGio))}${info("Phí thiếu pin / nhiên liệu mỗi đơn vị", money(c.phuPhiThieuNhienLieu ?? b.phuPhiThieuNhienLieu))}${info("Mã voucher", c.maVoucher || b.maVoucher || "Không sử dụng")}
    </dl></section>
    <section class="contract-review-section"><h3>Thông tin tài xế</h3>${driver ? `<dl class="contract-review-details">${info("Mã tài xế", driver.maTaiXe)}${info("Họ và tên", driver.hoTen)}${info("Số điện thoại", driver.sdt)}${info("Giấy phép lái xe", driver.soGPLX)}${info("Hạng giấy phép", driver.hangGPLX)}${info("Phí tài xế / ngày", money(c.phiTaiXeNgay ?? b.phiTaiXeNgay))}${info("Trạng thái phân công", b.trangThaiPhanCong)}</dl>` : `<p class="field-hint">${text((c.hinhThucThue || b.hinhThucThue) === "Có tài xế" ? "Cửa hàng đang hoàn tất phân công tài xế. Chưa thể xác nhận hợp đồng." : "Thuê tự lái, không có tài xế đi kèm.")}</p>`}</section>
    <section class="contract-review-section"><h3>Tiền cọc và chi phí dự kiến</h3><dl class="contract-review-details">${info("Cọc đã được đối soát", money(rental.deposit ?? c.tienCocDaThu ?? b.tienCoc))}${info("Thời điểm ghi nhận cọc", time(b.thoiDiemCoc))}${info("Mã giao dịch cọc", b.maGiaoDichCoc)}${info("Hình thức thanh toán cọc", b.hinhThucTrucTuyen)}</dl>
      <table class="contract-review-costs"><thead><tr><th scope="col">Khoản tiền</th><th scope="col">Dự kiến</th></tr></thead><tbody>${lines}<tr><th scope="row">Tổng chi phí dự kiến</th><td>${money(rental.estimatedTotal)}</td></tr><tr><th scope="row">Tiền cọc được khấu trừ</th><td>-${money(rental.deposit)}</td></tr><tr class="contract-review-balance"><th scope="row">Còn lại dự kiến phải trả</th><td>${money(rental.estimatedRemainder)}</td></tr></tbody></table>
      <p class="field-hint">Số tiền còn lại được quyết toán khi trả xe. Phụ phí thực tế như trả trễ, nhiên liệu hoặc hư hỏng, nếu có, được ghi nhận theo biên bản trả xe và điều khoản thuê.</p>
    </section>
    <section class="contract-review-terms" aria-labelledby="contract-deadline-title"><h3 id="contract-deadline-title">Thời hạn xác nhận hợp đồng</h3><p><strong>${accepted ? "Đã xác nhận lúc: " + text(time(confirmation.acceptedAt || c.customerAcceptedAt)) : confirmation.deadline ? "Xác nhận chậm nhất: " + text(time(confirmation.deadline)) : "Chưa bắt đầu tính thời hạn xác nhận."}</strong></p><p>${text(confirmation.forfeitNote || "Chỉ áp dụng mất cọc khi quá hạn theo điều khoản và cửa hàng đã đáp ứng điều kiện xe, tài xế. Nếu cửa hàng chưa sẵn sàng, cần được xử lý trước khi tính quá hạn.")}</p>${confirmation.reason ? `<p>${text(confirmation.reason)}</p>` : ""}</section>
    <p id="contract-review-error" class="contract-review-error" role="alert" tabindex="-1" hidden></p>
    <footer class="contract-review-actions"><button type="button" class="btn btn-outline" data-contract-close>${accepted ? "Đóng" : "Để sau"}</button>${confirmation.canAccept === true && !accepted ? '<button type="button" class="btn btn-primary" id="contract-accept">Xác nhận hợp đồng</button>' : ""}</footer>
  </section>`;
}

export async function openContractReview(contractId, ctx) {
  const closeHtml = '<button type="button" class="modal-close" data-contract-close aria-label="Đóng thông tin hợp đồng">×</button>';
  const wireClose = () => {
    document.querySelectorAll("#modal-root [data-contract-close]").forEach((button) => button.addEventListener("click", ctx.closeModal));
    const heading = document.querySelector("#modal-root h2");
    if (heading) heading.id = "contract-review-title";
    document.querySelector("#modal-root [role=dialog]")?.setAttribute("aria-labelledby", "contract-review-title");
  };
  ctx.openModal(`<header class="modal-header"><h2 id="contract-review-title">Thông tin hợp đồng</h2>${closeHtml}</header><p role="status">Đang tải thông tin hợp đồng…</p>`);
  wireClose();
  const loadingDialog = document.querySelector("#modal-root .modal-panel");
  const result = await apiRequest("/api/contracts/" + encodeURIComponent(contractId) + "/review");
  if (!loadingDialog?.isConnected) return;
  if (!result?.ok || !result.contract || result.readOnly !== true) {
    ctx.openModal(`<header class="modal-header"><h2 id="contract-review-title">Chưa thể mở hợp đồng</h2>${closeHtml}</header><p role="alert">${text(result?.reason || "Không tải được thông tin hợp đồng. Hãy đóng và thử lại.")}</p>`);
    wireClose();
    return;
  }
  ctx.openModal(renderContractReview(result));
  wireClose();
  const accept = document.getElementById("contract-accept");
  accept?.addEventListener("click", async () => {
    if (accept.disabled) return;
    accept.disabled = true;
    accept.textContent = "Đang xác nhận…";
    const response = await apiRequest("/api/contracts/" + encodeURIComponent(contractId) + "/accept", { method: "POST", body: {} });
    if (!response?.ok) {
      const error = document.getElementById("contract-review-error");
      if (error) { error.textContent = response?.reason || "Chưa xác nhận được. Hãy đóng và mở lại thông tin hợp đồng."; error.hidden = false; error.focus(); }
      accept.disabled = false;
      accept.textContent = "Xác nhận hợp đồng";
      return;
    }
    ctx.closeModal();
    ctx.toast(response.message || "Đã xác nhận hợp đồng. Cửa hàng sẽ chuẩn bị giao xe.", "success");
    await ctx.refreshState();
  });
}
