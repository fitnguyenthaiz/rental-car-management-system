import { api, apiRequest, escapeHtml } from "../api.js?v=9";
import { icon } from "../icons.js?v=9";

function roleLabelVi(role) {
  const map = {
    customer: "Khách hàng",
    staff: "Nhân viên",
    tech: "Bộ phận kỹ thuật",
    driver: "Tài xế",
    manager: "Quản lý",
    admin: "Quản trị viên",
  };
  return map[role] || role || "Tài khoản";
}

export function renderAccountSettingsSection(state, ctx) {
  const user = ctx?.user || state?.user || {};
  const role = state?.role || user?.role || "";

  return `
    <div class="card" id="account-settings-card">
      <div class="card-header">
        <div>
          <h2 style="display:flex;align-items:center;gap:8px;">${icon("settings")} Cài đặt tài khoản</h2>
          <p class="card-muted-desc">${escapeHtml(user.hoTen || "Người dùng")} · ${escapeHtml(user.email || "")}</p>
        </div>
      </div>

      <div class="account-settings-grid">
        <div class="summary-box" style="background:var(--bg-canvas);padding:18px;">
          <h3 style="font-size:1rem;margin-bottom:6px;">Đổi mật khẩu tài khoản</h3>
          <form id="account-change-pw-form" class="form-grid" novalidate>
            <div class="field field-span-2">
              <label for="acc-old-pw">Mật khẩu cũ</label>
              <div class="input-with-eye">
                <input id="acc-old-pw" type="password" class="input" placeholder="Nhập mật khẩu hiện tại" autocomplete="current-password" required  name="acc-old-pw"/>
                <button type="button" class="cccd-eye-btn" data-acc-pw-toggle="acc-old-pw" aria-label="Hiện mật khẩu" aria-pressed="false"></button>
              </div>
            </div>

            <div class="field field-span-2">
              <label for="acc-new-pw">Mật khẩu mới</label>
              <div class="input-with-eye">
                <input id="acc-new-pw" type="password" class="input" minlength="6" placeholder="Tối thiểu 6 ký tự" autocomplete="new-password" required  name="acc-new-pw"/>
                <button type="button" class="cccd-eye-btn" data-acc-pw-toggle="acc-new-pw" aria-label="Hiện mật khẩu" aria-pressed="false"></button>
              </div>
            </div>

            <div class="field field-span-2">
              <label for="acc-confirm-pw">Xác nhận lại mật khẩu mới</label>
              <div class="input-with-eye">
                <input id="acc-confirm-pw" type="password" class="input" minlength="6" placeholder="Nhập lại mật khẩu mới" autocomplete="new-password" required  name="acc-confirm-pw"/>
                <button type="button" class="cccd-eye-btn" data-acc-pw-toggle="acc-confirm-pw" aria-label="Hiện mật khẩu" aria-pressed="false"></button>
              </div>
            </div>

            <div class="field field-span-2" style="display:flex;justify-content:flex-end;">
              <button type="submit" class="btn btn-primary btn-sm" id="btn-acc-save-pw">Cập nhật mật khẩu</button>
            </div>
          </form>
        </div>

        <div class="summary-box" style="background:var(--bg-canvas);padding:18px;justify-content:space-between;">
          <div style="display:flex;flex-direction:column;gap:10px;">
            <h3 style="font-size:1rem;">Phiên đăng nhập &amp; Đăng xuất</h3>
            <div class="summary-row"><span>Họ tên</span><strong>${escapeHtml(user.hoTen || "—")}</strong></div>
            <div class="summary-row"><span>Email</span><span>${escapeHtml(user.email || "—")}</span></div>
            <div class="summary-row"><span>Vai trò</span><span class="badge badge-info">${escapeHtml(roleLabelVi(role))}</span></div>
          </div>

          <div style="padding-top:12px;">
            <button type="button" class="btn btn-danger-outline" id="btn-account-logout" style="width:100%;">
              Đăng xuất tài khoản
            </button>
          </div>
        </div>
      </div>
    </div>
  `;
}

export function bindAccountSettingsEvents(root, _state, ctx) {
  root.querySelectorAll("[data-acc-pw-toggle]").forEach((btn) => {
    const targetId = btn.getAttribute("data-acc-pw-toggle");
    const input = targetId ? root.querySelector(`#${targetId}`) : null;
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

  root.querySelector("#account-change-pw-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const oldPassword = root.querySelector("#acc-old-pw")?.value || "";
    const newPassword = root.querySelector("#acc-new-pw")?.value || "";
    const confirmPassword = root.querySelector("#acc-confirm-pw")?.value || "";

    if (!oldPassword || !newPassword || !confirmPassword) {
      ctx.toast("Vui lòng nhập đầy đủ mật khẩu hiện tại và mật khẩu mới.", "error");
      return;
    }
    if (newPassword.length < 6) {
      ctx.toast("Mật khẩu mới phải có ít nhất 6 ký tự.", "error");
      return;
    }
    if (newPassword !== confirmPassword) {
      ctx.toast("Xác nhận mật khẩu mới không khớp.", "error");
      return;
    }
    if (newPassword === oldPassword) {
      ctx.toast("Mật khẩu mới không được trùng với mật khẩu hiện tại.", "error");
      return;
    }

    const res = await (api.changePassword
      ? api.changePassword({ oldPassword, newPassword, confirmPassword })
      : apiRequest("/api/auth/change-password", {
          method: "POST",
          body: { oldPassword, newPassword, confirmPassword },
        }));
    ctx.toast(res?.ok ? res.message : res?.reason || "Đổi mật khẩu không thành công.", res?.ok ? "success" : "error");
    if (res?.ok) {
      root.querySelector("#account-change-pw-form")?.reset();
    }
  });

  root.querySelector("#btn-account-logout")?.addEventListener("click", async () => {
    if (typeof ctx.doLogout === "function") {
      await ctx.doLogout();
    } else {
      await api.logout();
      window.location.href = "/login";
    }
  });
}
