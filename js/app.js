import { api, escapeHtml, formatDateTime } from "./api.js?v=9";
import { icon } from "./icons.js?v=9";
import { bindPaginationEvents, paginateItems, renderPaginationBar, sortRecentFirst } from "./pagination.js?v=9";
import { mountHero3DScene, mountParking50D3Scene } from "./three-scenes.js?v=9";
import { bindAccountSettingsEvents, renderAccountSettingsSection } from "./views/account-settings.js?v=9";
import { bindAdminEvents, renderAdminView } from "./views/admin-view.js?v=9";
import { bindCustomerEvents, renderCustomerView } from "./views/customer-view.js?v=9";
import { bindHomeEvents, hydrateHomeView, renderHomeView } from "./views/home-view.js?v=9";
import { bindOpsFleetEvents, renderOpsFleetView } from "./views/ops-fleet-view.js?v=9";
import { bindOpsPeopleEvents, renderOpsPeopleView } from "./views/ops-people-view.js?v=9";
import { bindOpsRentalEvents, renderOpsRentalView } from "./views/ops-rental-view.js?v=9";
import { bindOpsReportsEvents, ensureReportsLoaded, renderOpsReportsView } from "./views/ops-reports-view.js?v=9";

const isDashboard =
  window.location.pathname.startsWith("/dashboard") || document.body.dataset.page === "dashboard";

const uiState = {
  data: null,
  heroPausedRef: { paused: false },
  selectedBayRef: { value: 1 },
};

let cleanupHero = null;
let cleanupParking50 = null;
let lastCtxForParking = null;
let dialogReturnFocus = null;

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

  if (role === "admin") {
    if (hashArea === "ops" || pathSub === "ops") {
      return { area: "ops", sub: hashSub };
    }
    return { area: "admin", sub: "" };
  }

  return { area: "ops", sub: hashArea === "ops" ? hashSub : "" };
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

function getOpsMenuForRole(state, role) {
  const openMaint = (state.D3_phieuBaoTri || []).filter((t) => t.trangThai === "Đang mở").length;
  const pendingAssign = (state.D8_phieuDatXe || []).filter(
    (b) => b.trangThai === "Đã xác nhận" && b.hinhThucThue === "Có tài xế" && b.trangThaiPhanCong === "Chưa phân công",
  ).length;
  const openLate = (state.D15_diTre || []).filter((d) => d.trangThai === "Chưa xử lí").length;

  const allItems = [
    { key: "reports", label: "Báo cáo & Tác vụ định kỳ", iconName: "chart", roles: ["manager", "admin"], badge: "" },
    { key: "rentals", label: "Đặt xe & Hợp đồng", iconName: "receipt", roles: ["staff", "admin"], badge: "" },
    { key: "fleet", label: "Đội xe & Bảo trì", iconName: "car", roles: ["staff", "tech", "manager", "admin"], badge: openMaint || "" },
    { key: "parking", label: "Bãi đỗ xe", iconName: "parking", roles: ["staff", "manager", "admin"], badge: "" },
    { key: "customers", label: "Khách hàng & Phạt nguội", iconName: "user", roles: ["staff", "manager", "admin"], badge: "" },
    { key: "drivers", label: "Tài xế & Lịch chạy", iconName: "steering", roles: ["staff", "driver", "manager", "admin"], badge: pendingAssign || "" },
    { key: "hr", label: "Nhân sự & Chấm công", iconName: "users", roles: ["staff", "manager", "admin"], badge: openLate || "" },
    { key: "settings", label: "Cài đặt tài khoản", iconName: "settings", roles: ["staff", "tech", "driver", "manager", "admin"], badge: "" },
  ];
  return allItems.filter((i) => i.roles.includes(role));
}

function roleLabel(role) {
  const m = {
    guest: "Khách tham quan",
    customer: "Khách hàng",
    staff: "Nhân viên",
    tech: "Bộ phận kỹ thuật",
    driver: "Tài xế",
    manager: "Quản lý",
    admin: "Admin",
  };
  return m[role] || role;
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
  const sorted = sortRecentFirst(state.notifications || [], { dateField: "createdAt", idField: "id" });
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

  const unread = (state.notifications || []).filter((n) => !n.read).length;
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
  await api.logout();
  if (isDashboard) {
    window.location.href = "/login";
    return;
  }
  toast("Đã đăng xuất.", "success");
  await refreshState();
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

function renderOpsWrapper(state, ctx, subPage) {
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

  return `
    <div class="container">
      <div class="ops-shell">
        <aside class="ops-sidebar" aria-label="Menu điều hành">
          <div class="ops-sidebar-title">
            <strong>Bàn điều hành RCMS</strong>
            <span>${escapeHtml(roleLabel(role))}</span>
          </div>
          ${menu
            .map(
              (item) => `
                <button type="button" class="ops-nav-btn ${resolvedSub === item.key ? "is-active" : ""}" data-ops-nav="${item.key}">
                  <span class="ops-nav-btn-left">${icon(item.iconName, "svg-icon--sm")} <span>${item.label}</span></span>
                  ${item.badge ? `<span class="badge badge-info ops-nav-count">${item.badge}</span>` : ""}
                </button>
              `,
            )
            .join("")}
          ${["admin", "manager", "staff"].includes(role) ? '<a class="ops-nav-btn" href="/payment"><span class="ops-nav-btn-left">' + icon("receipt", "svg-icon--sm") + '<span>Đối soát chuyển khoản</span></span></a>' : ""}
        </aside>
        <div class="ops-main">
          ${innerHtml}
        </div>
      </div>
    </div>
  `;
}

function cleanup3D() {
  if (typeof cleanupHero === "function") {
    cleanupHero();
    cleanupHero = null;
  }
  if (typeof cleanupParking50 === "function") {
    cleanupParking50();
    cleanupParking50 = null;
  }
}

function syncParking3DBreakpoint(state, ctx) {
  const parkingCanvas = document.getElementById("parking-50-canvas");
  if (!parkingCanvas) {
    if (typeof cleanupParking50 === "function") cleanupParking50();
    if (cleanupParking50 !== "pending") cleanupParking50 = null;
    return;
  }
  if (window.innerWidth > 1024) {
    if (!cleanupParking50) {
      cleanupParking50 = "pending";
      mountParking50D3Scene(parkingCanvas, {
        cars: state.D2_xe || [],
        sucChua: state.D11_baiDo?.sucChua || 50,
        selectedBayRef: uiState.selectedBayRef,
        onSelectBay: (bay) => ctx.setSelectedBay(bay),
      }).then((fn) => {
        if (cleanupParking50 === "pending") cleanupParking50 = fn;
        else if (typeof fn === "function") fn();
      });
    }
  } else if (cleanupParking50) {
    if (typeof cleanupParking50 === "function") cleanupParking50();
    cleanupParking50 = null;
  }
}

function mount3DIfPresent(state, ctx) {
  lastCtxForParking = ctx;
  const heroCanvas = document.getElementById("hero-3d-canvas");
  if (heroCanvas && !cleanupHero) {
    cleanupHero = "pending";
    mountHero3DScene(heroCanvas, { pausedRef: uiState.heroPausedRef }).then((fn) => {
      if (cleanupHero === "pending") cleanupHero = fn;
      else if (typeof fn === "function") fn();
    });
  }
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
  const prefix = role === "admin" ? renderAdminSwitcher("ops") : "";
  root.innerHTML = `${prefix}${renderOpsWrapper(state, ctx, sub)}`;

  if (role === "admin") bindAdminSwitcherEvents(root, role);

  root.querySelectorAll("[data-ops-nav]").forEach((btn) => {
    btn.addEventListener("click", () => {
      window.location.hash = `#/ops/${btn.getAttribute("data-ops-nav")}`;
    });
  });

  if (sub === "reports") {
    ensureReportsLoaded().then(() => {
      const cur = parseDashboardRoute(role);
      if (cur.area === "ops" || (role !== "admin" && cur.area !== "admin")) {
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
    if (typeof cleanupParking50 === "function") {
      cleanupParking50();
      cleanupParking50 = null;
    }
    uiState.data = res;
    renderApp();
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
  window.addEventListener("resize", () => {
    if (uiState.data && lastCtxForParking) {
      syncParking3DBreakpoint(uiState.data, lastCtxForParking);
    }
  });
  await refreshState();
}

init();
