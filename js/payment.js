import { api, apiRequest } from "./api.js?v=12";
import { renderPaymentPage, renderPaymentQueue, renderPaymentEmpty, renderPaymentError } from "./views/payment-view.js?v=20";
import { operationsDashboardPath, paymentReviewerRoles, renderOpsSidebar } from "./ops-navigation.js?v=20";

const root = document.getElementById("payment-root");
let workspace = null;
let current = null;
let canConfirm = false;
let loading = false;

function dashboardPath() {
  return workspace ? operationsDashboardPath(workspace.role) : "/dashboard";
}

function renderContent(html) {
  document.body.classList.toggle("payment-internal", Boolean(workspace));
  root.innerHTML = workspace
    ? `<div class="ops-shell">${renderOpsSidebar(workspace.state, workspace.role, "payments", { links: true })}<div class="ops-main">${html}</div></div>`
    : html;
}

function showMessage(message) {
  const box = document.getElementById("payment-toast");
  box.textContent = message;
  setTimeout(() => { if (box.textContent === message) box.textContent = ""; }, 5000);
}

function showActionError(message) {
  const el = document.getElementById("payment-action-error");
  if (!el) return showMessage(message);
  el.textContent = message;
  el.hidden = false;
  el.focus();
}

function requestId() {
  const path = window.location.pathname.match(/^\/payment\/([^/]+)\/?$/);
  return path ? decodeURIComponent(path[1]) : new URLSearchParams(window.location.search).get("id");
}

async function loadPayment() {
  if (loading) return;
  loading = true;
  current = null;
  canConfirm = false;
  root.setAttribute("aria-busy", "true");
  try {
    let id = requestId();
    const initialDetailPromise = id ? apiRequest("/api/payments/" + encodeURIComponent(id)) : null;
    const boot = await api.bootstrap();
    if (!boot?.ok) throw new Error(boot?.reason || "Không thể kết nối máy chủ. Hãy thử lại.");
    if (!boot.user) {
      workspace = null;
      const next = window.location.pathname + window.location.search;
      renderContent(renderPaymentError("Đăng nhập bằng tài khoản sở hữu đơn để xem và thanh toán.", "/login?next=" + encodeURIComponent(next)));
      return;
    }
    const role = boot.role || boot.user.role;
    workspace = paymentReviewerRoles.includes(role) ? { state: boot, role } : null;
    const dashboard = document.getElementById("payment-dashboard-link");
    if (dashboard) {
      dashboard.href = dashboardPath();
      dashboard.textContent = workspace ? "Bảng điều khiển" : "Tài khoản";
    }
    const params = new URLSearchParams(window.location.search);
    if (!id && params.get("referenceId") && ["deposit", "rental"].includes(params.get("kind"))) {
      const created = await apiRequest("/api/payments/requests", { method: "POST", body: { kind: params.get("kind"), referenceId: params.get("referenceId") } });
      if (!created?.ok) throw new Error(created?.reason || "Chưa thể tạo yêu cầu thanh toán.");
      id = created.payment?.id || created.paymentId;
      if (!id) throw new Error("Máy chủ chưa trả về mã thanh toán. Vui lòng thử lại.");
      history.replaceState(null, "", "/payment/" + encodeURIComponent(id));
    }
    if (!id) {
      current = null;
      canConfirm = false;
      if (paymentReviewerRoles.includes(role)) {
        const list = await apiRequest("/api/payments/pending");
        if (!list?.ok) throw new Error(list?.reason || "Không tải được danh sách đối soát.");
        renderContent(renderPaymentQueue(list.payments || []));
      } else {
        const list = await apiRequest("/api/payments/mine");
        if (!list?.ok) throw new Error(list?.reason || "Không tải được yêu cầu thanh toán của bạn.");
        renderContent(list.payments?.length ? renderPaymentQueue(list.payments, true) : renderPaymentEmpty());
      }
      return;
    }
    const result = await (initialDetailPromise || apiRequest("/api/payments/" + encodeURIComponent(id)));
    if (!result?.ok || !result.payment) throw new Error(result?.reason || "Không tìm thấy yêu cầu hoặc bạn không có quyền xem.");
    current = result.payment;
    canConfirm = result.canConfirm === true;
    renderContent(renderPaymentPage(current, result.paymentConfig, canConfirm, {
      dashboardUrl: dashboardPath(),
      queueUrl: workspace ? `${dashboardPath()}#/ops/payments` : "/payment",
      internal: Boolean(workspace),
    }));
  } catch (err) {
    renderContent(renderPaymentError(err.message || "Không tải được thông tin thanh toán.", null, dashboardPath()));
  } finally {
    loading = false;
    root.removeAttribute("aria-busy");
  }
}

root.addEventListener("click", async (event) => {
  if (event.target.closest("#payment-refresh, #payment-retry")) return loadPayment();
  const copy = event.target.closest("[data-payment-copy]");
  if (copy) {
    try {
      await navigator.clipboard.writeText(copy.dataset.paymentCopy);
      showMessage("Đã sao chép.");
    } catch {
      showMessage("Không thể tự sao chép. Bạn có thể chọn và sao chép phần thông tin đang hiển thị.");
    }
    return;
  }
  const cancelled = event.target.closest("#payment-cancel-request");
  if (cancelled && current?.status === "awaiting_transfer" && !canConfirm && !cancelled.disabled) {
    if (!window.confirm("Chỉ hủy nếu bạn chưa chuyển tiền. Nếu đã chuyển, hãy chọn Tôi đã chuyển khoản hoặc liên hệ cửa hàng. Hủy yêu cầu chưa chuyển tiền này?")) return;
    cancelled.disabled = true;
    try {
      const result = await apiRequest("/api/payments/" + encodeURIComponent(current.id) + "/cancel", { method: "POST", body: {} });
      if (!result?.ok) throw new Error(result?.reason || "Chưa hủy được yêu cầu.");
      await loadPayment();
      showMessage("Đã hủy yêu cầu chưa chuyển tiền.");
    } catch (err) {
      showActionError(err.message);
      cancelled.disabled = false;
    }
    return;
  }
  const submitted = event.target.closest("#payment-submitted");
  if (!submitted || !current || canConfirm || submitted.disabled) return;
  submitted.disabled = true;
  submitted.textContent = "Đang gửi yêu cầu…";
  try {
    const result = await apiRequest("/api/payments/" + encodeURIComponent(current.id) + "/submitted", { method: "POST", body: {} });
    if (!result?.ok) throw new Error(result?.reason || "Chưa gửi được yêu cầu đối soát.");
    await loadPayment();
    showMessage("Đã gửi yêu cầu. Vui lòng chờ cửa hàng kiểm tra tiền thực nhận.");
  } catch (err) {
    showActionError(err.message);
    submitted.disabled = false;
    submitted.textContent = "Tôi đã chuyển khoản";
  }
});

root.addEventListener("submit", async (event) => {
  const review = event.target.closest("#payment-reject-form");
  if (review) {
    event.preventDefault();
    if (!canConfirm || current?.status !== "awaiting_review" || !review.reportValidity() || review.dataset.pending) return;
    const reason = review.elements.reason.value.trim();
    if (Array.from(reason).length < 10 || Array.from(reason).length > 500 || /[\u0000-\u001f\u007f]/.test(reason)) {
      showActionError("Nhập lý do từ 10 đến 500 ký tự trên một dòng để khách kiểm tra.");
      review.elements.reason.focus();
      return;
    }
    review.dataset.pending = "true";
    const button = review.querySelector('button[type="submit"]');
    button.disabled = true;
    button.textContent = "Đang gửi…";
    try {
      const result = await apiRequest("/api/payments/" + encodeURIComponent(current.id) + "/reject", { method: "POST", body: { reason } });
      if (!result?.ok) throw new Error(result?.reason || "Chưa gửi được ghi chú đối soát.");
      await loadPayment();
      showMessage("Đã gửi ghi chú để khách kiểm tra. Chưa xác nhận nhận tiền.");
    } catch (err) {
      showActionError(err.message);
      delete review.dataset.pending;
      button.disabled = false;
      button.textContent = "Gửi lại để kiểm tra";
    }
    return;
  }
  const form = event.target.closest("#payment-confirm-form");
  if (!form) return;
  event.preventDefault();
  if (!canConfirm || !current || !form.reportValidity() || form.dataset.pending) return;
  const amountReceived = Number(form.elements.amountReceived.value);
  if (!Number.isSafeInteger(amountReceived) || amountReceived !== current.amount) {
    showActionError("Số tiền thực nhận phải đúng bằng số tiền của yêu cầu. Chưa xác nhận nếu giao dịch đang thiếu, thừa hoặc chưa rõ.");
    form.elements.amountReceived.focus();
    return;
  }
  form.dataset.pending = "true";
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  button.textContent = "Đang xác nhận…";
  try {
    const result = await apiRequest("/api/payments/" + encodeURIComponent(current.id) + "/confirm", { method: "POST", body: { bankReference: form.elements.bankReference.value.trim(), amountReceived } });
    if (!result?.ok) throw new Error(result?.reason || "Chưa thể xác nhận giao dịch.");
    await loadPayment();
    showMessage("Đã xác nhận nhận đủ tiền.");
  } catch (err) {
    showActionError(err.message);
    delete form.dataset.pending;
    button.disabled = false;
    button.textContent = "Xác nhận đã nhận đủ tiền";
  }
});

loadPayment();
