import { api, escapeHtml } from "./api.js?v=9";
import { icon } from "./icons.js?v=9";

const CCCD_RE = /^0\d{11}$/;

function dashboardPathForRole(role) {
  if (["admin", "manager", "staff", "tech", "driver"].includes(role)) {
    return `/dashboard/${role}`;
  }
  return "/dashboard";
}

function destinationAfterLogin(role) {
  const next = new URLSearchParams(window.location.search).get("next");
  if (next) {
    try {
      const url = new URL(next, window.location.origin);
      if (url.origin === window.location.origin && (url.pathname === "/payment" || url.pathname.startsWith("/payment/"))) {
        return url.pathname + url.search;
      }
    } catch {}
  }
  return dashboardPathForRole(role);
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

function bindHamburger() {
  document.getElementById("nav-hamburger")?.addEventListener("click", () => {
    const drawer = document.getElementById("mobile-nav-drawer");
    const btn = document.getElementById("nav-hamburger");
    if (!drawer || !btn) return;
    drawer.hidden = !drawer.hidden;
    btn.setAttribute("aria-expanded", String(!drawer.hidden));
  });
}

function showInlineError(boxId, textId, msg) {
  const box = document.getElementById(boxId);
  const text = document.getElementById(textId);
  if (!box || !text) return;
  if (!msg) {
    box.hidden = true;
    text.textContent = "";
    return;
  }
  box.hidden = false;
  text.textContent = msg;
}

function initLoginPage() {
  const params = new URLSearchParams(window.location.search);
  let activeMode = params.get("mode") === "internal" ? "internal" : "customer";

  const tabs = document.querySelectorAll("[data-login-tab]");
  const hint = document.getElementById("login-domain-hint");
  const emailInput = document.getElementById("lg-email");
  const passInput = document.getElementById("lg-pass");
  const demoSlot = document.getElementById("demo-accounts-slot");
  const signupRow = document.getElementById("login-signup-row");
  const form = document.getElementById("login-form");

  const renderMode = (mode) => {
    activeMode = mode;
    showInlineError("login-error-box", "login-error-text", "");
    tabs.forEach((t) => {
      const selected = t.getAttribute("data-login-tab") === mode;
      t.classList.toggle("is-active", selected);
      t.setAttribute("aria-selected", String(selected));
    });

    if (mode === "customer") {
      if (hint) hint.hidden = true;
      if (emailInput) emailInput.placeholder = "khachhang@gmail.com";
      if (signupRow) signupRow.hidden = false;
    } else {
      if (hint) {
        hint.hidden = false;
        hint.textContent = "Hệ thống nội bộ (Admin, Quản lý, Nhân viên, Bộ phận kỹ thuật, Tài xế)";
      }
      if (emailInput) emailInput.placeholder = "nhansu@rcms.com";
      if (signupRow) signupRow.hidden = true;
    }

    if (demoSlot) {
      const demoBox = demoSlot.closest(".demo-accounts, .demo-account-box, .auth-demo, .field");
      if (demoBox) demoBox.hidden = true;
      demoSlot.replaceChildren();
      demoSlot.hidden = true;
    }
  };

  tabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      renderMode(tab.getAttribute("data-login-tab") || "customer");
    });
  });

  form?.addEventListener("submit", async (e) => {
    e.preventDefault();
    showInlineError("login-error-box", "login-error-text", "");
    const email = (emailInput?.value || "").trim().toLowerCase();
    const password = passInput?.value || "";

    if (!email || !password) {
      const msg = "Vui lòng nhập đầy đủ Email và Mật khẩu.";
      showInlineError("login-error-box", "login-error-text", msg);
      toast(msg, "error");
      return;
    }

    if (activeMode === "customer" && !email.endsWith("@gmail.com")) {
      const msg = "Tài khoản Khách hàng phải sử dụng email kết thúc bằng @gmail.com.";
      showInlineError("login-error-box", "login-error-text", msg);
      toast(msg, "error");
      return;
    }

    if (activeMode === "internal" && !email.endsWith("@rcms.com")) {
      const msg = "Tài khoản Hệ thống nội bộ phải sử dụng email kết thúc bằng @rcms.com.";
      showInlineError("login-error-box", "login-error-text", msg);
      toast(msg, "error");
      return;
    }

    const res = await api.login({
      email,
      password,
      loginType: activeMode,
    });
    if (!res || !res.ok) {
      const msg = res?.reason || "Đăng nhập không thành công.";
      showInlineError("login-error-box", "login-error-text", msg);
      toast(msg, "error");
      return;
    }
    window.location.href = destinationAfterLogin(res.user?.role);
  });

  renderMode(activeMode);
}

function initSignupPage() {
  const form = document.getElementById("signup-form");
  form?.addEventListener("submit", async (e) => {
    e.preventDefault();
    showInlineError("signup-error-box", "signup-error-text", "");

    const hoTen = (document.getElementById("rg-name")?.value || "").trim();
    const ngaySinh = (document.getElementById("rg-dob")?.value || "").trim();
    const sdt = (document.getElementById("rg-phone")?.value || "").trim();
    const email = (document.getElementById("rg-email")?.value || "").trim().toLowerCase();
    const soCCCD = (document.getElementById("rg-cccd")?.value || "").trim();
    const soGPLX = (document.getElementById("rg-gplx")?.value || "").trim();
    const password = document.getElementById("rg-pass")?.value || "";

    if (!hoTen || !ngaySinh || !sdt || !email || !soCCCD) {
      const msg = "Vui lòng điền đầy đủ Họ tên, Ngày sinh, Số điện thoại, Email và Số CCCD.";
      showInlineError("signup-error-box", "signup-error-text", msg);
      toast(msg, "error");
      return;
    }

    if (!email.endsWith("@gmail.com")) {
      const msg = "Email đăng ký khách hàng bắt buộc phải có đuôi @gmail.com.";
      showInlineError("signup-error-box", "signup-error-text", msg);
      toast(msg, "error");
      return;
    }

    if (!CCCD_RE.test(soCCCD)) {
      const msg = "Số CCCD phải gồm đúng 12 chữ số và bắt đầu bằng số 0.";
      showInlineError("signup-error-box", "signup-error-text", msg);
      toast(msg, "error");
      return;
    }

    if (password.length < 6) {
      const msg = "Mật khẩu phải có ít nhất 6 ký tự.";
      showInlineError("signup-error-box", "signup-error-text", msg);
      toast(msg, "error");
      return;
    }

    const res = await api.register({
      hoTen,
      ngaySinh,
      sdt,
      email,
      soCCCD,
      soGPLX,
      password,
    });
    if (!res || !res.ok) {
      const msg = res?.reason || "Đăng ký không thành công.";
      showInlineError("signup-error-box", "signup-error-text", msg);
      toast(msg, "error");
      return;
    }
    window.location.href = "/dashboard";
  });
}

function bindPasswordToggles() {
  document.querySelectorAll("[data-pass-toggle]").forEach((btn) => {
    const targetId = btn.getAttribute("data-pass-toggle");
    const input = targetId ? document.getElementById(targetId) : null;
    if (!input) return;
    btn.innerHTML = icon("eye", "svg-icon--sm");
    btn.setAttribute("aria-label", "Hiện mật khẩu");
    btn.setAttribute("aria-pressed", "false");
    btn.addEventListener("click", () => {
      const show = input.type === "password";
      input.type = show ? "text" : "password";
      btn.innerHTML = icon(show ? "eyeOff" : "eye", "svg-icon--sm");
      btn.setAttribute("aria-label", show ? "Ẩn mật khẩu" : "Hiện mật khẩu");
      btn.setAttribute("aria-pressed", String(show));
    });
  });
}

async function init() {
  bindHamburger();
  bindPasswordToggles();
  try {
    const boot = await api.bootstrap();
    if (boot && boot.ok && boot.user && boot.role && boot.role !== "guest") {
      window.location.replace(destinationAfterLogin(boot.role));
      return;
    }
  } catch {
  }

  const page = document.body.dataset.page || "";
  if (page === "signup" || window.location.pathname.startsWith("/signup")) {
    initSignupPage();
  } else {
    initLoginPage();
  }
}

init();
