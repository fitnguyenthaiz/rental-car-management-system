import { escapeHtml, formatVND, formatDateTime } from "../api.js?v=12";

const STATUS = {
  awaiting_transfer: "Chờ chuyển khoản",
  awaiting_review: "Chờ đối soát",
  confirmed: "Đã xác nhận",
  cancelled: "Đã hủy",
};
const text = (value) => escapeHtml(String(value ?? ""));
const money = (value) => formatVND(Number(value) || 0);
const date = (value) => value ? formatDateTime(value) : "Chưa có";
const badge = (status) => '<span class="payment-status payment-status--' + text(Object.hasOwn(STATUS, status) ? status : "awaiting_transfer") + '">' + text(STATUS[status] || "Đang kiểm tra") + "</span>";
const detail = (label, value) => "<div><dt>" + text(label) + "</dt><dd>" + text(value || "Chưa có") + "</dd></div>";

function copyRow(label, value, copiedValue) {
  return '<div class="payment-copy-row"><div><span>' + text(label) + "</span><strong>" + text(value) + '</strong></div><button type="button" class="payment-copy" data-payment-copy="' + text(copiedValue ?? value) + '" aria-label="Sao chép ' + text(label.toLowerCase()) + '">Sao chép</button></div>';
}

export function renderPaymentError(message, loginUrl, dashboardUrl = "/dashboard") {
  return '<section class="card payment-empty"><h1>Chưa thể mở thanh toán</h1><p role="alert">' + text(message) + '</p><div class="payment-inline-actions">' +
    (loginUrl ? '<a class="btn btn-primary" href="' + text(loginUrl) + '">Đăng nhập</a>' : '<button type="button" class="btn btn-primary" id="payment-retry">Thử lại</button>') +
    '<a class="btn btn-outline" href="' + text(dashboardUrl) + '">Về tài khoản</a></div></section>';
}

export function renderPaymentEmpty() {
  return '<section class="card payment-empty"><h1>Chưa có yêu cầu thanh toán đang mở</h1><p>Chọn xe và tiếp tục đến trang thanh toán cọc. Phiếu đặt xe và hợp đồng được ghi nhận sau khi nhân viên đối soát cọc. Với hợp đồng đã trả xe, mở tài khoản để thanh toán phần chi phí còn lại.</p><div class="payment-inline-actions"><a class="btn btn-primary" href="/#catalog-section">Chọn xe thuê</a><a class="btn btn-outline" href="/dashboard">Tài khoản của tôi</a></div></section>';
}

export function renderPaymentPage(payment, config = {}, canConfirm = false, { dashboardUrl = "/dashboard", queueUrl = "/payment", internal = false } = {}) {
  const p = payment;
  const deposit = p.kind === "deposit";
  const active = ["awaiting_transfer", "awaiting_review"].includes(p.status);
  const lineItems = Array.isArray(p.lineItems) ? p.lineItems : [];
  const qrUrl = typeof config.qrImageUrl === "string" && /^\/assets\/images\/[a-zA-Z0-9_.-]+\.(png|jpg|jpeg|webp)$/.test(config.qrImageUrl)
    ? config.qrImageUrl : "/assets/images/payment-mb-qr.png";
  const rows = lineItems.map((item) => '<tr><td>' + text(item.label) + '</td><td>' + (Number(item.amount) < 0 ? "-" + money(-Number(item.amount)) : money(item.amount)) + "</td></tr>").join("");
  let qrPanel;
  if (active) {
    qrPanel = '<h2 class="payment-section-title">Quét mã để chuyển khoản</h2><p class="payment-qr-subtitle">VietQR · Ngân hàng ' + text(config.bankName || "MB") + '</p>' +
      '<div class="payment-qr-frame"><img id="payment-qr-image" src="' + text(qrUrl) + '" alt="Mã QR tài khoản MB do cửa hàng cung cấp" width="739" height="864" /></div>' +
      '<p class="payment-qr-warning">QR tài khoản cố định chưa có số tiền và nội dung theo đơn. Hãy nhập đúng hai thông tin bên dưới, đồng thời kiểm tra người nhận trong ứng dụng ngân hàng.</p>' +
      copyRow("Số tiền cần chuyển", money(p.amount), String(p.amount)) +
      copyRow("Nội dung chuyển khoản", p.transferContent) +
      '<a class="payment-copy" href="' + text(qrUrl) + '" download="RCMS-MB-QR.png">Tải ảnh QR</a>' +
      (p.status === "awaiting_review" ? '<div class="payment-message" role="status"><h2>Đã gửi yêu cầu đối soát</h2><p>Nhân viên đang kiểm tra tiền thực nhận. Bạn chưa cần chuyển thêm tiền. Dùng nút cập nhật để xem kết quả.</p></div>' :
        (canConfirm || internal ? "" : '<button class="btn btn-primary payment-submit" id="payment-submitted" type="button">Tôi đã chuyển khoản</button>')) +
      '<p class="payment-review-note">Chỉ bấm sau khi chuyển tiền thành công. Đơn chỉ được xác nhận đã thanh toán khi nhân viên hoàn tất đối soát.</p>' +
      (deposit && p.bookingDraft && p.status === "awaiting_transfer" && !canConfirm && !internal ? '<button class="btn btn-outline payment-submit" id="payment-cancel-request" type="button">Hủy yêu cầu chưa chuyển tiền</button>' : "");
  } else if (p.status === "confirmed") {
    qrPanel = '<div class="payment-message payment-message--success" role="status"><h2>Thanh toán đã được xác nhận</h2><p>Cửa hàng đã đối soát khoản chuyển tiền của bạn. Không cần chuyển thêm tiền cho yêu cầu này.</p></div>' +
      '<dl class="payment-details">' + detail("Thời điểm xác nhận", date(p.confirmedAt)) + detail("Số tiền", money(p.amount)) + '</dl>' +
      (internal ? '<a class="btn btn-primary" href="' + text(queueUrl) + '">Về danh sách đối soát</a>' : deposit ? '<p class="payment-review-note">Mở mục Phiếu đặt xe để xem hợp đồng và xác nhận thông tin thuê.</p><a class="btn btn-primary" href="/dashboard#customer-bookings">Mở phiếu và xác nhận hợp đồng</a>' : '<a class="btn btn-primary" href="/dashboard">Xem đơn thuê</a>');
  } else {
    qrPanel = '<div class="payment-message payment-message--error" role="status"><h2>Yêu cầu đã hủy</h2><p>Không chuyển tiền theo yêu cầu này. Nếu bạn đã chuyển, hãy liên hệ cửa hàng kèm mã yêu cầu để được kiểm tra.</p></div><a class="btn btn-outline" href="' + text(dashboardUrl) + '">' + (internal ? 'Về bàn điều hành' : 'Về tài khoản') + '</a>';
  }
  const staff = canConfirm && active ? '<form id="payment-confirm-form" class="payment-staff-panel"><h2>Đối soát của nhân viên</h2><p class="payment-help">Chỉ xác nhận sau khi kiểm tra giao dịch tiền vào trong tài khoản ngân hàng của cửa hàng.</p>' +
    '<div class="field"><label for="payment-bank-ref">Mã giao dịch ngân hàng</label><input id="payment-bank-ref" class="input" name="bankReference" maxlength="100" autocomplete="off" required placeholder="Nhập mã từ lịch sử ngân hàng…" /></div>' +
    '<div class="field"><label for="payment-amount-received">Số tiền thực nhận (VND)</label><input id="payment-amount-received" class="input" name="amountReceived" type="number" min="1" step="1" inputmode="numeric" required /></div>' +
    '<label class="payment-checkbox"><input type="checkbox" id="payment-verified" required /><span>Tôi đã kiểm tra đúng người chuyển, số tiền và nội dung trong lịch sử ngân hàng.</span></label>' +
    '<button class="btn btn-dark payment-submit" type="submit">Xác nhận đã nhận đủ tiền</button></form>' +
    (p.status === "awaiting_review" ? '<details class="payment-review-return"><summary>Chưa thể xác nhận giao dịch</summary><form id="payment-reject-form"><p class="payment-help">Ghi rõ thông tin cần khách kiểm tra. Thao tác này trả yêu cầu về trạng thái chờ chuyển khoản, chưa ghi nhận đã nhận tiền.</p><div class="field"><label for="payment-review-reason">Lý do cần kiểm tra lại</label><textarea class="input" id="payment-review-reason" name="reason" rows="3" minlength="10" maxlength="500" required></textarea></div><button class="btn btn-outline payment-submit" type="submit">Gửi lại để kiểm tra</button></form></details>' : "") : "";
  return '<nav class="payment-breadcrumb" aria-label="Đường dẫn"><a href="' + text(dashboardUrl) + '">' + (internal ? 'Bàn điều hành' : 'Tài khoản') + '</a><span aria-hidden="true">/</span>' +
    (internal ? '<a href="' + text(queueUrl) + '">Đối soát chuyển khoản</a><span aria-hidden="true">/</span>' : "") + '<span>Thanh toán</span></nav>' +
    '<header class="payment-heading"><p class="payment-eyebrow">RCMS PAYMENT</p><h1>' + (deposit ? "Thanh toán cọc giữ xe" : "Thanh toán tiền thuê xe") + '</h1><p>' +
    (deposit ? "Kiểm tra thông tin đặt xe và chuyển đúng tiền cọc để cửa hàng đối soát." : "Kiểm tra chi phí thuê, các khoản phát sinh và tiền cọc đã khấu trừ trước khi chuyển khoản.") + '</p></header>' +
    '<div class="payment-grid"><section class="payment-receipt" aria-labelledby="payment-receipt-title"><div class="payment-receipt-top"><div><h2 id="payment-receipt-title" class="payment-section-title">Chi tiết ' +
    (deposit ? "tiền cọc" : "chi phí thuê xe") + '</h2><p class="payment-receipt-code">Mã yêu cầu: ' + text(p.id) + '</p></div>' + badge(p.status) + '</div>' +
    '<dl class="payment-details">' + detail("Khách hàng", p.customerName) + detail(deposit ? p.bookingDraft && p.status !== "confirmed" ? "Mã yêu cầu đặt xe" : "Mã phiếu đặt xe" : "Mã hợp đồng", p.referenceId) +
    detail("Xe thuê", p.carName) + detail("Biển số", p.licensePlate) + detail("Nhận xe dự kiến", date(p.rentalStart)) + detail("Trả xe dự kiến", date(p.rentalEnd)) +
    detail("Mã hóa đơn", p.invoiceCode || "Chưa phát hành") + detail("Hình thức thanh toán", "Chuyển khoản - Đối soát thủ công") +
    (deposit && p.status === "awaiting_transfer" && p.expiresAt ? detail("Giữ xe chờ cọc đến", date(p.expiresAt)) : "") + '</dl>' +
    '<h3 class="payment-section-title">Các khoản thanh toán</h3><table class="payment-line-items"><thead><tr><th scope="col">Nội dung</th><th scope="col">Thành tiền</th></tr></thead><tbody>' + rows +
    (!deposit && Number(p.depositApplied) > 0 ? '<tr class="payment-deduction"><td>Tiền cọc đã khấu trừ</td><td>-' + money(p.depositApplied) + "</td></tr>" : "") + '</tbody></table>' +
    '<div class="payment-total"><span>' + (p.status === "confirmed" ? "Đã thanh toán" : deposit ? "Tiền cọc cần chuyển" : "Còn phải thanh toán") + '</span><strong>' + money(p.amount) + '</strong></div>' +
    '<p class="payment-help">' + (deposit ? "Phiếu đặt xe và hợp đồng chỉ được ghi nhận sau khi nhân viên đối soát tiền cọc. Sau đó khách cần mở Phiếu đặt xe và xác nhận hợp đồng. Cọc được khấu trừ khi quyết toán tiền thuê." : "Các phụ phí, nếu có, được lấy từ bảng quyết toán của hợp đồng. Nếu có khoản chưa rõ, hãy liên hệ cửa hàng trước khi chuyển tiền.") +
    '</p><p class="payment-help">Hóa đơn và trạng thái đơn được cập nhật sau khi cửa hàng xác nhận. <a href="' + text(dashboardUrl) + '">' + (internal ? 'Về bàn điều hành' : 'Xem lại hồ sơ thuê xe') + '</a>.</p></section>' +
    '<aside class="payment-qr-panel" aria-label="Chuyển khoản và đối soát">' +
    (p.reviewNote ? '<div class="payment-message payment-review-feedback" role="status"><h2>Ghi chú đối soát</h2><p>' + text(p.reviewNote) + '</p>' + (active ? '<p>Nếu đã chuyển tiền, hãy kiểm tra và liên hệ cửa hàng trước khi chuyển thêm.</p>' : "") + '</div>' : "") + qrPanel + staff +
    '<p id="payment-action-error" class="payment-error" role="alert" tabindex="-1" hidden></p><button type="button" class="btn btn-outline payment-submit" id="payment-refresh">Cập nhật trạng thái</button></aside></div>';
}

export function renderPaymentQueue(payments = [], customer = false, { itemHrefPrefix = "/payment/" } = {}) {
  const rows = payments.map((p) => '<tr><td><strong>' + text(p.referenceId) + '</strong><br><small>' + text(p.kind === "deposit" ? "Cọc giữ xe" : "Tiền thuê xe") +
    '</small></td><td>' + (customer ? text(p.carName) + '<br><small>' + text(p.licensePlate) : text(p.customerName) + '<br><small>' + text(p.carName)) + '</small></td><td class="tabular-nums">' + money(p.amount) +
    '</td><td>' + badge(p.status) + '</td><td><a class="btn btn-outline btn-sm" href="' + text(itemHrefPrefix) + encodeURIComponent(p.id) + '">' + (customer ? "Mở thanh toán" : "Mở đối soát") + '</a></td></tr>').join("");
  return '<section class="payment-queue"><div class="payment-queue-header"><div><h1>' + (customer ? "Yêu cầu thanh toán cọc của tôi" : "Đối soát chuyển khoản") + '</h1><p>' + (customer ? "Các yêu cầu đang chờ chuyển khoản hoặc đối soát. Phiếu đặt xe và hợp đồng chỉ được tạo sau khi cửa hàng nhận và xác nhận tiền cọc." : "Kiểm tra giao dịch tiền vào ngân hàng trước khi xác nhận cho khách hàng.") + '</p></div><button class="btn btn-outline" type="button" id="payment-refresh">Làm mới</button></div>' +
    (rows ? '<div class="table-wrap"><table><thead><tr><th>Yêu cầu / Đơn thuê</th><th>' + (customer ? "Xe thuê" : "Khách hàng / Xe thuê") + '</th><th>Số tiền</th><th>Trạng thái</th><th>Xử lý</th></tr></thead><tbody>' + rows + '</tbody></table></div>' : '<p class="payment-help" role="status">Chưa có yêu cầu chuyển khoản đang chờ đối soát.</p>') + '</section>';
}
