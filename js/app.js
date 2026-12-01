import { api, apiRequest, escapeHtml, formatDateTime } from "./api.js?v=9";
import { icon } from "./icons.js?v=9";
import { bindPaginationEvents, paginateItems, renderPaginationBar, sortRecentFirst } from "./pagination.js?v=9";
import { bindAccountSettingsEvents, renderAccountSettingsSection } from "./views/account-settings.js?v=9";
import { bindAdminEvents, renderAdminView } from "./views/admin-view.js?v=9";
import { bindCustomerEvents, renderCustomerView } from "./views/customer-view.js?v=9";
import { bindHomeEvents, hydrateHomeView, renderHomeView } from "./views/home-view.js?v=20";
import { bindOpsFleetEvents, renderOpsFleetView } from "./views/ops-fleet-view.js?v=9";
import { bindOpsPeopleEvents, renderOpsPeopleView } from "./views/ops-people-view.js?v=9";
import { bindOpsRentalEvents, renderOpsRentalView } from "./views/ops-rental-view.js?v=9";
import { bindOpsReportsEvents, ensureReportsLoaded, renderOpsReportsView } from "./views/ops-reports-view.js?v=9";
import { renderPaymentError, renderPaymentPage, renderPaymentQueue } from "./views/payment-view.js?v=20";
import { getOpsMenuForRole, paymentReviewerRoles, renderOpsSidebar, roleLabel } from "./ops-navigation.js?v=20";

const isDashboard =
  window.location.pathname.startsWith("/dashboard") || document.body.dataset.page === "dashboard";

const uiState = {
  data: null,
  heroPausedRef: { paused: false },
  selectedBayRef: { value: 1 },
};

const paymentOpsState = {
  loaded: false,
  error: "",
  loadingPromise: null,
  pendingList: [],
  detailsById: new Map(),
};

let sceneModulePromise = null;
const sceneMounts = { hero: null, parking: null };
let parkingVisibilityObserver = null;
const staticScenePreference = window.matchMedia?.("(prefers-reduced-motion: reduce), (hover: none) and (pointer: coarse)");
const sceneConnection = window.navigator?.connection;
let lastCtxForParking = null;
let dialogReturnFocus = null;

function getVisibleNotifications(state) {
  const user = state?.user;
  const role = state?.role || "guest";
  if (!user || role === "guest") return [];
  const linked = user.linkedEntityId || "";
  return (state.notifications || []).filter((n) => {
    if (!n) return false;
    if (n.targetRole && n.targetRole !== role) return false;
    if (role === "customer" || role === "driver") {
      if (!linked) return false;
      if (n.targetEntityId) return n.targetEntityId === linked;
    } else if (n.targetEntityId && n.targetEntityId !== linked) {
      return false;
    }
    return true;
  });
}

function focusDialog(container) {
  const dialog = container?.querySelector('[role="dialog"]');
  if (!dialog) return;
  const title = dialog.querySelector("h2");
  if (title) {
    title.id = `${container.id}-title`;
    dialog.setAttribute("aria-labelledby", title.id);
  }
  dialog.tabIndex = -1;
  requestAnimationFrame(() => {
    if (!dialog.isConnected) return;
    (dialog.querySelector('input:not([type="hidden"]), select, textarea, button, a[href]') || dialog).focus();
  });
}

function closeDrawer() {
  const drawer = document.getElementById("drawer-root");
  if (drawer) drawer.innerHTML = "";
  if (dialogReturnFocus?.isConnected) dialogReturnFocus.focus();
}

function handleDialogKeyboard(event) {
  const dialog = document.querySelector('#modal-root [role="dialog"], #drawer-root [role="dialog"]');
  if (!dialog) return;
  if (event.key === "Escape") {
    event.preventDefault();
    if (dialog.closest("#modal-root")) closeModal();
    else closeDrawer();
    return;
  }
  if (event.key !== "Tab") return;
  const focusable = [...dialog.querySelectorAll('button:not(:disabled), a[href], input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]')].filter((el) => el.getClientRects().length);
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (!first) { event.preventDefault(); dialog.focus(); return; }
  if (event.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) {
    event.preventDefault(); last.focus();
  } else if (!event.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) {
    event.preventDefault(); first.focus();
  }
}

function dashboardPathForRole(role) {
  if (["admin", "manager", "staff", "tech", "driver"].includes(role)) {
    return `/dashboard/${role}`;
  }
  return "/dashboard";
}

function getDashboardPathSub() {
  const clean = window.location.pathname.replace(/^\/dashboard\/?/, "").replace(/\/+$/, "");
  return clean.split("/")[0].toLowerCase();
}

function parseDashboardRoute(role) {
  const pathSub = getDashboardPathSub();
  const rawHash = window.location.hash || "";
  const [pathPart] = rawHash.replace(/^#\/?/, "").split("?");
  const parts = pathPart.split("/");
  const hashArea = parts[0] || "";
  const hashSub = parts[1] || "";
  const hashItem = parts[2] ? decodeURIComponent(parts[2]) : "";

  if (role === "admin") {
    if (hashArea === "ops" || pathSub === "ops") {
      return { area: "ops", sub: hashSub, itemId: hashItem };
    }
    return { area: "admin", sub: "", itemId: "" };
  }

  return {
    area: "ops",
    sub: hashArea === "ops" ? hashSub : "",
    itemId: hashArea === "ops" ? hashItem : "",
  };
}

function syncDashboardUrl(role) {
  if (!isDashboard) return;
  const pathSub = getDashboardPathSub();
  const hash = window.location.hash || "";

  if (role === "customer") {
    if (window.location.pathname !== "/dashboard") {
      history.replaceState(null, "", `/dashboard${hash}`);
    }
    return;
  }

  if (role === "admin") {
    const targetPath = pathSub === "ops" || hash.startsWith("#/ops") ? "/dashboard/ops" : "/dashboard/admin";
    if (window.location.pathname !== targetPath) {
      history.replaceState(null, "", `${targetPath}${hash}`);
    }
    return;
  }

  if (["manager", "staff", "tech", "driver"].includes(role)) {
    const targetPath = `/dashboard/${role}`;
    if (window.location.pathname !== targetPath) {
      history.replaceState(null, "", `${targetPath}${hash}`);
    }
  }
}

function defaultOpsSubForRole(role) {
  if (role === "tech") return "fleet";
  if (role === "driver") return "drivers";
  if (role === "staff") return "rentals";
  return "reports";
}

function toast(message, kind = "success") {
  const root = document.getElementById("toast-root");
  if (!root) return;
  const el = document.createElement("div");
  el.className = `toast toast--${kind}`;
  el.innerHTML = `<span>${escapeHtml(message)}</span><button type="button" class="modal-close" style="width:24px;height:24px;background:transparent;color:#fff;border:none;" aria-label="Đóng">${icon("x", "svg-icon--sm")}</button>`;
  el.querySelector("button")?.addEventListener("click", () => el.remove());
  root.appendChild(el);
  setTimeout(() => el.remove(), 4500);
}

function openModal(html) {
  const mr = document.getElementById("modal-root");
  if (!mr) return;
  if (!mr.firstElementChild) dialogReturnFocus = document.activeElement;
  mr.innerHTML = `<div class="modal-backdrop" role="dialog" aria-modal="true"><div class="modal-panel" data-lenis-prevent>${html}</div></div>`;
  mr.querySelectorAll("button.modal-close:not([aria-label])").forEach((button) => button.setAttribute("aria-label", "Đóng hộp thoại"));
  focusDialog(mr);
  mr.querySelector(".modal-backdrop")?.addEventListener("click", (e) => {
    if (e.target.classList.contains("modal-backdrop")) closeModal();
  });
}

function closeModal() {
  const mr = document.getElementById("modal-root");
  if (mr) mr.innerHTML = "";
  if (dialogReturnFocus?.isConnected) dialogReturnFocus.focus();
}

function openNotificationsDrawer(state) {
  const dr = document.getElementById("drawer-root");
  if (!dr) return;
  dialogReturnFocus = document.activeElement;
  const visible = getVisibleNotifications(state);
  const sorted = sortRecentFirst(visible, { dateField: "createdAt", idField: "id" });
  const pg = paginateItems(sorted, "nav-notifs");
  dr.innerHTML = `
    <div class="drawer-backdrop" role="dialog" aria-modal="true" aria-label="Thông báo">
      <div class="drawer-panel" data-lenis-prevent>
        <div class="modal-header" style="margin-bottom:0;">
          <div><h2>Hộp thông báo (${sorted.length})</h2><p class="card-muted-desc">Cập nhật tự động từ hệ thống RCMS.</p></div>
          <button type="button" class="modal-close" id="close-drawer" aria-label="Đóng thông báo">${icon("x", "svg-icon--sm")}</button>
        </div>
        <button type="button" class="btn btn-outline btn-sm" id="mark-all-read">Đánh dấu đã đọc</button>
        <div style="display:flex;flex-direction:column;gap:10px;">
          ${
            pg.items
              .map(
                (n) => `
                <div class="card card-compact" style="${n.read ? "opacity:0.7;background:var(--bg-canvas);" : "background:var(--info-soft);"}">
                  <div style="display:flex;justify-content:space-between;gap:8px;margin-bottom:4px;">
                    <span class="badge badge-info">${escapeHtml(n.actor)}</span>
                    <span class="field-hint">${formatDateTime(n.createdAt)}</span>
                  </div>
                  <strong style="font-size:0.88rem;display:block;">${escapeHtml(n.title)}</strong>
                  <p style="font-size:0.82rem;color:var(--ink-secondary);">${escapeHtml(n.detail)}</p>
                </div>
              `,
              )
              .join("") || '<div class="empty-state">Chưa có thông báo nào.</div>'
          }
        </div>
        ${renderPaginationBar("nav-notifs", pg)}
      </div>
    </div>
  `;
  dr.querySelector(".drawer-backdrop")?.addEventListener("click", (e) => {
    if (e.target.classList.contains("drawer-backdrop")) closeDrawer();
  });
  dr.querySelector("#close-drawer")?.addEventListener("click", closeDrawer);
  dr.querySelector("#mark-all-read")?.addEventListener("click", async () => {
    await api.markNotifRead();
    closeDrawer();
    await refreshState();
  });
  bindPaginationEvents(dr, () => openNotificationsDrawer(state));
  focusDialog(dr);
}

function updateChrome(state) {
  const user = state.user;
  const role = state.role || "guest";
  const dashUrl = dashboardPathForRole(role);

  const navDashboard = document.getElementById("nav-link-dashboard");
  if (navDashboard) {
    navDashboard.hidden = !isDashboard && !user;
    if (user) navDashboard.setAttribute("href", dashUrl);
  }

  document.querySelectorAll(".nav-link").forEach((el) => {
    const r = el.getAttribute("data-route");
    if (isDashboard) el.classList.toggle("is-active", r === "dashboard");
    else el.classList.toggle("is-active", r === "home");
  });

  const userPill = document.getElementById("nav-user-pill");
  const userLabel = document.getElementById("nav-user-label");
  const bellBtn = document.getElementById("btn-notifications");
  const loginBtn = document.getElementById("btn-open-login");
  const regBtn = document.getElementById("btn-open-register");
  const goDashBtn = document.getElementById("btn-go-dashboard");

  if (user) {
    if (userPill) userPill.hidden = false;
    if (userLabel) userLabel.textContent = roleLabel(role);
    if (bellBtn) bellBtn.hidden = false;
    if (loginBtn) loginBtn.hidden = true;
    if (regBtn) regBtn.hidden = true;
    if (goDashBtn) {
      goDashBtn.hidden = isDashboard;
      goDashBtn.setAttribute("href", dashUrl);
    }
  } else {
    if (userPill) userPill.hidden = true;
    if (bellBtn) bellBtn.hidden = true;
    if (loginBtn) loginBtn.hidden = false;
    if (regBtn) regBtn.hidden = false;
    if (goDashBtn) goDashBtn.hidden = true;
  }

  const unread = getVisibleNotifications(state).filter((n) => !n.read).length;
  const badge = document.getElementById("notif-badge");
  if (badge) {
    badge.hidden = unread === 0;
    badge.textContent = String(unread);
  }

  const mLinks = document.getElementById("mobile-nav-links");
  const mActions = document.getElementById("mobile-nav-actions");
  if (mLinks && mActions) {
    mLinks.innerHTML = [
      `<a href="/" class="nav-link ${!isDashboard ? "is-active" : ""}">Trang chủ</a>`,
      user ? `<a href="${escapeHtml(dashUrl)}" class="nav-link ${isDashboard ? "is-active" : ""}">Bảng điều khiển</a>` : "",
    ].join("");
    mActions.innerHTML = user
      ? `<div class="nav-user-pill" style="width:100%;"><span class="nav-user-role-dot"></span><span>${escapeHtml(roleLabel(role))}</span></div>
         ${!isDashboard ? `<a href="${escapeHtml(dashUrl)}" class="nav-auth-btn nav-auth-btn--accent" style="width:100%;justify-content:center;">Tài khoản</a>` : ""}`
      : `<a href="/login" class="nav-auth-btn nav-auth-btn--accent" style="width:100%;justify-content:center;">Đăng nhập</a>
         <a href="/signup" class="nav-auth-btn" style="width:100%;justify-content:center;">Đăng ký Khách hàng</a>`;

    mLinks.querySelectorAll("a").forEach((a) => {
      a.addEventListener("click", () => {
        document.getElementById("mobile-nav-drawer").hidden = true;
      });
    });
  }
}

async function doLogout() {
  paymentOpsState.loaded = false;
  paymentOpsState.error = "";
  paymentOpsState.pendingList = [];
  paymentOpsState.detailsById.clear();
  await api.logout();
  if (isDashboard) {
    window.location.href = "/login";
    return;
  }
  toast("Đã đăng xuất.", "success");
  await refreshState();
}

function fetchPendingPayments(force = false) {
  if (!force && paymentOpsState.loadingPromise) return paymentOpsState.loadingPromise;
  const p = apiRequest("/api/payments/pending")
    .then((res) => {
      if (!res?.ok) throw new Error(res?.reason || "Không tải được danh sách đối soát.");
      paymentOpsState.pendingList = Array.isArray(res.payments) ? res.payments : [];
      paymentOpsState.loaded = true;
      paymentOpsState.error = "";
      return paymentOpsState.pendingList;
    })
    .catch((err) => {
      paymentOpsState.error = err?.message || "Không tải được danh sách đối soát.";
      throw err;
    })
    .finally(() => {
      if (paymentOpsState.loadingPromise === p) paymentOpsState.loadingPromise = null;
    });
  paymentOpsState.loadingPromise = p;
  return p;
}

async function fetchPaymentDetail(paymentId) {
  const res = await apiRequest(`/api/payments/${encodeURIComponent(paymentId)}`);
  if (!res?.ok || !res.payment) {
    throw new Error(res?.reason || "Không tìm thấy yêu cầu hoặc bạn không có quyền xem.");
  }
  const entry = {
    payment: res.payment,
    paymentConfig: res.paymentConfig || {},
    canConfirm: res.canConfirm === true,
  };
  paymentOpsState.detailsById.set(paymentId, entry);
  return entry;
}

function renderOpsPaymentSection(role, paymentId) {
  const homeHash = `#/ops/${defaultOpsSubForRole(role)}`;
  if (!paymentId) {
    if (paymentOpsState.loaded) {
      return renderPaymentQueue(paymentOpsState.pendingList, false, { itemHrefPrefix: "#/ops/payments/" });
    }
    if (paymentOpsState.error) {
      return renderPaymentError(paymentOpsState.error, null, homeHash);
    }
    return `<section class="payment-queue"><div class="payment-queue-header"><div><h1>Đối soát chuyển khoản</h1><p>Kiểm tra giao dịch tiền vào ngân hàng trước khi xác nhận cho khách hàng.</p></div></div><p class="payment-help" role="status">Đang tải danh sách đối soát…</p></section>`;
  }

  const cached = paymentOpsState.detailsById.get(paymentId);
  if (cached?.payment) {
    return renderPaymentPage(cached.payment, cached.paymentConfig, cached.canConfirm, {
      dashboardUrl: homeHash,
      queueUrl: "#/ops/payments",
      internal: true,
    });
  }
  return `<section class="card payment-empty"><h1>Đối soát chuyển khoản</h1><p role="status">Đang tải thông tin thanh toán…</p></section>`;
}

function showOpsPaymentActionError(opsMain, message, ctx) {
  const el = opsMain?.querySelector("#payment-action-error");
  if (!el) {
    ctx.toast(message, "error");
    return;
  }
  el.textContent = message;
  el.hidden = false;
  el.focus();
}

function syncOpsPaymentView(root, role) {
  const cur = parseDashboardRoute(role);
  if (cur.sub !== "payments") return;
  const opsMain = root.querySelector(".ops-main");
  if (!opsMain) return;
  opsMain.innerHTML = renderOpsPaymentSection(role, cur.itemId);
}

function bindOpsPaymentEvents(root, state, ctx, role, paymentId) {
  const opsMain = root.querySelector(".ops-main");
  if (!opsMain) return;

  const homeHash = `#/ops/${defaultOpsSubForRole(role)}`;
  if (!paymentId) {
    const hadLoaded = paymentOpsState.loaded;
    const prevSnapshot = hadLoaded ? JSON.stringify(paymentOpsState.pendingList) : "";
    fetchPendingPayments(true)
      .then((list) => {
        const cur = parseDashboardRoute(role);
        if (cur.sub !== "payments" || cur.itemId || !opsMain.isConnected) return;
        if (!hadLoaded || JSON.stringify(list) !== prevSnapshot) {
          opsMain.innerHTML = renderPaymentQueue(list, false, { itemHrefPrefix: "#/ops/payments/" });
        }
      })
      .catch((err) => {
        const cur = parseDashboardRoute(role);
        if (cur.sub !== "payments" || cur.itemId || !opsMain.isConnected) return;
        if (!hadLoaded) {
          opsMain.innerHTML = renderPaymentError(err.message || "Không tải được danh sách đối soát.", null, homeHash);
        }
      });
  } else {
    fetchPaymentDetail(paymentId)
      .then((entry) => {
        const cur = parseDashboardRoute(role);
        if (cur.sub !== "payments" || cur.itemId !== paymentId || !opsMain.isConnected) return;
        if (opsMain.querySelector("#payment-confirm-form [data-dirty='1']")) return;
        opsMain.innerHTML = renderPaymentPage(entry.payment, entry.paymentConfig, entry.canConfirm, {
          dashboardUrl: homeHash,
          queueUrl: "#/ops/payments",
          internal: true,
        });
      })
      .catch((err) => {
        const cur = parseDashboardRoute(role);
        if (cur.sub !== "payments" || cur.itemId !== paymentId || !opsMain.isConnected) return;
        opsMain.innerHTML = renderPaymentError(err.message || "Không tải được thông tin thanh toán.", null, "#/ops/payments");
      });
  }

  if (opsMain.dataset.paymentBound === "1") return;
  opsMain.dataset.paymentBound = "1";

  opsMain.addEventListener("input", (event) => {
    const input = event.target.closest("#payment-confirm-form input, #payment-reject-form textarea");
    if (input) input.dataset.dirty = "1";
  });

  opsMain.addEventListener("click", async (event) => {
    if (event.target.closest("#payment-refresh, #payment-retry")) {
      const cur = parseDashboardRoute(role);
      if (cur.sub !== "payments") return;
      try {
        if (cur.itemId) {
          await fetchPaymentDetail(cur.itemId);
        } else {
          await fetchPendingPayments(true);
        }
        syncOpsPaymentView(root, role);
      } catch (err) {
        ctx.toast(err.message || "Không thể làm mới dữ liệu đối soát.", "error");
      }
      return;
    }

    const copy = event.target.closest("[data-payment-copy]");
    if (copy) {
      try {
        await navigator.clipboard.writeText(copy.dataset.paymentCopy);
        ctx.toast("Đã sao chép.", "success");
      } catch {
        ctx.toast("Không thể tự sao chép. Bạn có thể chọn và sao chép thủ công.", "error");
      }
    }
  });

  opsMain.addEventListener("submit", async (event) => {
    const cur = parseDashboardRoute(role);
    if (cur.sub !== "payments" || !cur.itemId) return;
    const entry = paymentOpsState.detailsById.get(cur.itemId);
    const current = entry?.payment;
    const canConfirm = entry?.canConfirm === true;

    const review = event.target.closest("#payment-reject-form");
    if (review) {
      event.preventDefault();
      if (!canConfirm || current?.status !== "awaiting_review" || !review.reportValidity() || review.dataset.pending) return;
      const reason = review.elements.reason.value.trim();
      if (Array.from(reason).length < 10 || Array.from(reason).length > 500 || /[\u0000-\u001f\u007f]/.test(reason)) {
        showOpsPaymentActionError(opsMain, "Nhập lý do từ 10 đến 500 ký tự trên một dòng để khách kiểm tra.", ctx);
        review.elements.reason.focus();
        return;
      }
      review.dataset.pending = "true";
      const button = review.querySelector('button[type="submit"]');
      if (button) {
        button.disabled = true;
        button.textContent = "Đang gửi…";
      }
      try {
        const result = await apiRequest(`/api/payments/${encodeURIComponent(current.id)}/reject`, {
          method: "POST",
          body: { reason },
        });
        if (!result?.ok) throw new Error(result?.reason || "Chưa gửi được ghi chú đối soát.");
        await Promise.all([fetchPaymentDetail(current.id), fetchPendingPayments(true).catch(() => {})]);
        syncOpsPaymentView(root, role);
        ctx.toast("Đã gửi ghi chú để khách kiểm tra. Chưa xác nhận nhận tiền.", "success");
        refreshState();
      } catch (err) {
        showOpsPaymentActionError(opsMain, err.message || "Chưa gửi được ghi chú đối soát.", ctx);
        delete review.dataset.pending;
        if (button) {
          button.disabled = false;
          button.textContent = "Gửi lại để kiểm tra";
        }
      }
      return;
    }

    const form = event.target.closest("#payment-confirm-form");
    if (!form) return;
    event.preventDefault();
    if (!canConfirm || !current || !form.reportValidity() || form.dataset.pending) return;
    const amountReceived = Number(form.elements.amountReceived.value);
    if (!Number.isSafeInteger(amountReceived) || amountReceived !== current.amount) {
      showOpsPaymentActionError(
        opsMain,
        "Số tiền thực nhận phải đúng bằng số tiền của yêu cầu. Chưa xác nhận nếu giao dịch đang thiếu, thừa hoặc chưa rõ.",
        ctx,
      );
      form.elements.amountReceived.focus();
      return;
    }
    form.dataset.pending = "true";
    const button = form.querySelector('button[type="submit"]');
    if (button) {
      button.disabled = true;
      button.textContent = "Đang xác nhận…";
    }
    try {
      const result = await apiRequest(`/api/payments/${encodeURIComponent(current.id)}/confirm`, {
        method: "POST",
        body: { bankReference: form.elements.bankReference.value.trim(), amountReceived },
      });
      if (!result?.ok) throw new Error(result?.reason || "Chưa thể xác nhận giao dịch.");
      await Promise.all([fetchPaymentDetail(current.id), fetchPendingPayments(true).catch(() => {})]);
      syncOpsPaymentView(root, role);
      ctx.toast("Đã xác nhận nhận đủ tiền.", "success");
      refreshState();
    } catch (err) {
      showOpsPaymentActionError(opsMain, err.message || "Chưa thể xác nhận giao dịch.", ctx);
      delete form.dataset.pending;
      if (button) {
        button.disabled = false;
        button.textContent = "Xác nhận đã nhận đủ tiền";
      }
    }
  });
}

function renderAdminSwitcher(activeArea) {
  return `
    <div class="container" style="padding-top:16px;">
      <div class="card card-compact" style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;">
        <div>
          <strong style="font-size:0.95rem;">Không gian làm việc Quản trị viên (Admin)</strong>
          <div class="field-hint">Chuyển nhanh giữa quản lý tài khoản hệ thống và bàn điều hành nghiệp vụ.</div>
        </div>
        <div class="filter-bar">
          <button type="button" class="chip-btn ${activeArea === "admin" ? "is-active" : ""}" data-admin-switch="admin">
            Quản trị tài khoản &amp; hệ thống
          </button>
          <button type="button" class="chip-btn ${activeArea === "ops" ? "is-active" : ""}" data-admin-switch="ops">
            Bàn điều hành
          </button>
        </div>
      </div>
    </div>
  `;
}

function renderOpsWrapper(state, ctx, subPage, itemId = "") {
  const role = state.role || "guest";
  const menu = getOpsMenuForRole(state, role);
  if (!menu.length) {
    return `<section class="page-section"><div class="container"><div class="card empty-state">Tài khoản này không có quyền truy cập Bàn điều hành.</div></div></section>`;
  }

  const resolvedSub = menu.some((m) => m.key === subPage) ? subPage : menu[0].key;
  let innerHtml = "";
  if (resolvedSub === "reports") innerHtml = renderOpsReportsView(state, ctx);
  else if (resolvedSub === "rentals" || resolvedSub === "customers") innerHtml = renderOpsRentalView(state, ctx, resolvedSub);
  else if (resolvedSub === "fleet" || resolvedSub === "parking") innerHtml = renderOpsFleetView(state, ctx, resolvedSub);
  else if (resolvedSub === "drivers" || resolvedSub === "hr") innerHtml = renderOpsPeopleView(state, ctx, resolvedSub);
  else if (resolvedSub === "settings") innerHtml = renderAccountSettingsSection(state, ctx);
  else if (resolvedSub === "payments") innerHtml = renderOpsPaymentSection(role, itemId);

  return `
    <div class="container">
      <div class="ops-shell">
        ${renderOpsSidebar(state, role, resolvedSub)}
        <div class="ops-main">
          ${innerHtml}
        </div>
      </div>
    </div>
  `;
}

function loadSceneModule() {
  if (!sceneModulePromise) {
    sceneModulePromise = import("./three-scenes.js?v=16").catch((error) => {
      sceneModulePromise = null;
      throw error;
    });
  }
  return sceneModulePromise;
}

function stopScene(kind) {
  if (kind === "parking" && parkingVisibilityObserver) {
    parkingVisibilityObserver.disconnect();
    parkingVisibilityObserver = null;
  }
  const mount = sceneMounts[kind];
  sceneMounts[kind] = null;
  if (!mount) return;
  mount.canvas.removeAttribute("data-scene-ready");
  mount.controller.abort();
  if (typeof mount.cleanup === "function") mount.cleanup();
  mount.cleanup = null;
}

function isCurrentScene(kind, mount) {
  return sceneMounts[kind] === mount && !mount.controller.signal.aborted &&
    mount.canvas.isConnected && canRender3D();
}

function canRender3D() {
  return window.innerWidth > 1024 && !staticScenePreference?.matches && !sceneConnection?.saveData;
}

async function startScene(kind, canvas, method, options) {
  stopScene(kind);
  const mount = { canvas, controller: new AbortController(), cleanup: null };
  sceneMounts[kind] = mount;
  try {
    const scenes = await loadSceneModule();
    if (!isCurrentScene(kind, mount)) return;
    const cleanup = await scenes[method](canvas, { ...options, signal: mount.controller.signal });
    if (isCurrentScene(kind, mount)) {
      mount.cleanup = cleanup;
    } else if (typeof cleanup === "function") {
      cleanup();
    }
  } catch {
    if (sceneMounts[kind] === mount) stopScene(kind);
  } finally {
    if (sceneMounts[kind] === mount && !mount.cleanup) stopScene(kind);
  }
}

function cleanup3D() {
  stopScene("hero");
  stopScene("parking");
  lastCtxForParking = null;
}

function syncHero3DBreakpoint() {
  const canvas = document.getElementById("hero-3d-canvas");
  if (!canvas || getComputedStyle(canvas).display === "none" || !canRender3D()) {
    stopScene("hero");
    return;
  }
  if (sceneMounts.hero?.canvas === canvas) return;
  startScene("hero", canvas, "mountHero3DScene", { pausedRef: uiState.heroPausedRef });
}

function mountParkingSceneNow(canvas, state, ctx) {
  if (sceneMounts.parking?.canvas === canvas) return;
  startScene("parking", canvas, "mountParking50D3Scene", {
    cars: state.D2_xe || [],
    sucChua: state.D11_baiDo?.sucChua || 50,
    selectedBayRef: uiState.selectedBayRef,
    onSelectBay: (bay) => ctx.setSelectedBay(bay),
  });
}

function syncParking3DBreakpoint(state, ctx) {
  const canvas = document.getElementById("parking-50-canvas");
  const use3D = canRender3D();
  canvas?.closest(".parking-canvas-card")?.classList.toggle("parking-canvas-card--2d", !use3D);
  if (!canvas || !use3D) {
    stopScene("parking");
    return;
  }
  if (sceneMounts.parking?.canvas === canvas) return;

  const rect = canvas.getBoundingClientRect();
  const nearViewport = rect.top < window.innerHeight + 400 && rect.bottom > -400;
  if (nearViewport || typeof IntersectionObserver === "undefined") {
    mountParkingSceneNow(canvas, state, ctx);
    return;
  }

  parkingVisibilityObserver?.disconnect();
  parkingVisibilityObserver = new IntersectionObserver(
    (entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        parkingVisibilityObserver?.disconnect();
        parkingVisibilityObserver = null;
        if (canvas.isConnected && canRender3D()) {
          mountParkingSceneNow(canvas, state, ctx);
        }
      }
    },
    { rootMargin: "400px 0px" },
  );
  parkingVisibilityObserver.observe(canvas);
}

function sync3DBreakpoints() {
  syncHero3DBreakpoint();
  if (uiState.data && lastCtxForParking) {
    syncParking3DBreakpoint(uiState.data, lastCtxForParking);
  }
}

function mount3DIfPresent(state, ctx) {
  lastCtxForParking = ctx;
  syncHero3DBreakpoint();
  syncParking3DBreakpoint(state, ctx);
}

function bindAdminSwitcherEvents(root, role) {
  root.querySelectorAll("[data-admin-switch]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.getAttribute("data-admin-switch");
      if (target === "admin") {
        history.pushState(null, "", "/dashboard/admin#/admin");
        renderApp();
      } else {
        history.pushState(null, "", `/dashboard/ops#/ops/${defaultOpsSubForRole(role)}`);
        renderApp();
      }
    });
  });
}

function renderDashboard(state, ctx, root) {
  const role = state.role || "guest";
  if (role === "guest" || !state.user) {
    window.location.replace("/login");
    return;
  }

  syncDashboardUrl(role);

  if (role === "customer") {
    root.innerHTML = renderCustomerView(state, ctx);
    bindCustomerEvents(root, state, ctx);
    cleanup3D();
    return;
  }

  const route = parseDashboardRoute(role);

  if (role === "admin" && route.area !== "ops") {
    root.innerHTML = `${renderAdminSwitcher("admin")}<div class="container">${renderAdminView(state, ctx)}</div>`;
    bindAdminSwitcherEvents(root, role);
    bindAdminEvents(root, state, ctx);
    cleanup3D();
    return;
  }

  const menu = getOpsMenuForRole(state, role);
  const sub = route.sub && menu.some((m) => m.key === route.sub) ? route.sub : menu[0]?.key || "reports";
  const itemId = sub === "payments" ? route.itemId : "";
  const prefix = role === "admin" ? renderAdminSwitcher("ops") : "";
  root.innerHTML = `${prefix}${renderOpsWrapper(state, ctx, sub, itemId)}`;

  if (role === "admin") bindAdminSwitcherEvents(root, role);

  root.querySelectorAll("[data-ops-nav]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const targetSub = btn.getAttribute("data-ops-nav");
      const targetHash = `#/ops/${targetSub}`;
      if (window.location.hash === targetHash) {
        if (targetSub === "payments") {
          fetchPendingPayments(true).then(() => syncOpsPaymentView(root, role)).catch(() => {});
        }
        return;
      }
      window.location.hash = targetHash;
    });
  });

  if (sub === "reports") {
    ensureReportsLoaded().then(() => {
      const cur = parseDashboardRoute(role);
      if ((cur.area === "ops" || (role !== "admin" && cur.area !== "admin")) && (!cur.sub || cur.sub === "reports")) {
        const opsMain = root.querySelector(".ops-main");
        if (opsMain) {
          opsMain.innerHTML = renderOpsReportsView(state, ctx);
          bindOpsReportsEvents(root, state, ctx);
        }
      }
    });
    bindOpsReportsEvents(root, state, ctx);
  } else if (sub === "rentals" || sub === "customers") {
    bindOpsRentalEvents(root, state, ctx);
  } else if (sub === "fleet" || sub === "parking") {
    bindOpsFleetEvents(root, state, ctx);
  } else if (sub === "drivers" || sub === "hr") {
    bindOpsPeopleEvents(root, state, ctx);
  } else if (sub === "settings") {
    bindAccountSettingsEvents(root, state, ctx);
  } else if (sub === "payments") {
    bindOpsPaymentEvents(root, state, ctx, role, itemId);
  }
  mount3DIfPresent(state, ctx);
}

function renderApp() {
  const state = uiState.data;
  if (!state) return;
  const root = document.getElementById("app-root");
  if (!root) return;

  updateChrome(state);

  const ctx = {
    user: state.user,
    selectedBay: uiState.selectedBayRef.value,
    setSelectedBay: (bay) => {
      uiState.selectedBayRef.value = bay;
      renderApp();
    },
    rerender: () => renderApp(),
    refreshState: () => refreshState(),
    doLogout,
    toast,
    openModal,
    closeModal,
  };

  if (isDashboard) {
    renderDashboard(state, ctx, root);
    return;
  }

  if (root.querySelector("#hero-3d-canvas") && root.querySelector("#catalog-grid")) {
    hydrateHomeView(root, state, ctx);
  } else {
    root.innerHTML = renderHomeView(state, ctx);
  }
  bindHomeEvents(root, state, ctx);
  mount3DIfPresent(state, ctx);
}

async function refreshState() {
  const res = await api.bootstrap();
  if (res && res.ok) {
    stopScene("parking");
    uiState.data = res;
    renderApp();
    if (isDashboard && paymentReviewerRoles.includes(res.role)) {
      fetchPendingPayments(true).catch(() => {});
    }
  } else {
    toast("Không thể kết nối tới máy chủ hệ thống.", "error");
    if (!uiState.data) {
      const root = document.getElementById("app-root");
      if (root) root.innerHTML = '<section class="page-section"><div class="container"><div class="card"><h1>Chưa tải được dữ liệu</h1><p class="card-muted-desc" role="alert">Kiểm tra máy chủ ứng dụng và kết nối, sau đó tải lại trang.</p><button type="button" class="btn btn-primary" id="retry-bootstrap">Thử lại</button></div></div></section>';
      document.getElementById("retry-bootstrap")?.addEventListener("click", refreshState);
    }
  }
}

async function init() {
  document.addEventListener("keydown", handleDialogKeyboard);
  const bellSlot = document.getElementById("bell-icon-slot");
  if (bellSlot) bellSlot.innerHTML = icon("bell");
  document.getElementById("btn-notifications")?.addEventListener("click", () => {
    if (uiState.data) openNotificationsDrawer(uiState.data);
  });

  document.getElementById("nav-hamburger")?.addEventListener("click", () => {
    const drawer = document.getElementById("mobile-nav-drawer");
    const btn = document.getElementById("nav-hamburger");
    if (!drawer || !btn) return;
    drawer.hidden = !drawer.hidden;
    btn.setAttribute("aria-expanded", String(!drawer.hidden));
  });

  if (isDashboard) {
    window.addEventListener("hashchange", renderApp);
    window.addEventListener("popstate", renderApp);
  }
  window.addEventListener("resize", sync3DBreakpoints);
  staticScenePreference?.addEventListener?.("change", sync3DBreakpoints);
  sceneConnection?.addEventListener?.("change", sync3DBreakpoints);
  await refreshState();
}

init();
