import { api, apiRequest, escapeHtml } from "../api.js?v=9";
import { icon } from "../icons.js?v=9";
import { bindPaginationEvents, paginateItems, renderPaginationBar, sortRecentFirst } from "../pagination.js?v=9";
import { bindAccountSettingsEvents, renderAccountSettingsSection } from "./account-settings.js?v=9";
import { bindErdEvents, renderErdSection } from "./erd-view.js?v=9";
import {
  bindAnnualRevenueEvents,
  ensureReportsLoaded,
  renderAnnualRevenueWidget,
} from "./ops-reports-view.js?v=9";

let adminTab = "users";
let schemaCache = null;
let schemaLoading = false;
let schemaError = "";
let revenueRequested = false;

const ROLE_OPTIONS = [
  { key: "customer", label: "Khách hàng (customer)" },
  { key: "staff", label: "Nhân viên (staff)" },
  { key: "tech", label: "Bộ phận kỹ thuật (tech)" },
  { key: "driver", label: "Tài xế (driver)" },
  { key: "manager", label: "Quản lý (manager)" },
  { key: "admin", label: "Quản trị viên (admin)" },
];

function expectedDomainForRole(role) {
  return role === "customer" ? "@gmail.com" : "@rcms.com";
}

function resolveAdminTab() {
  if (window.location.hash === "#erd") {
    adminTab = "erd";
  } else if (window.location.hash === "#revenue") {
    adminTab = "revenue";
  } else if (window.location.hash === "#settings") {
    adminTab = "settings";
  }
  return adminTab;
}

function resolveLinkedEntityLabel(state, user) {
  const id = (user?.linkedEntityId || "").trim();
  if (!id) return "Toàn hệ thống";
  if (user.role === "customer") {
    const cus = (state.D4_khachHang || []).find((k) => k.maKH === id);
    return cus ? `Khách hàng: ${cus.hoTen}` : "Hồ sơ khách hàng";
  }
  if (user.role === "staff") {
    const nv = (state.D6_nhanVien || []).find((n) => n.maNV === id);
    return nv ? `Nhân viên: ${nv.hoTen}` : "Hồ sơ nhân viên";
  }
  if (user.role === "driver") {
    const tx = (state.D12_taiXe || []).find((d) => d.maTaiXe === id);
    return tx ? `Tài xế: ${tx.hoTen}` : "Hồ sơ tài xế";
  }
  return "Toàn hệ thống";
}

async function ensureSchemaLoaded(ctx) {
  if (schemaCache || schemaLoading) return;
  schemaLoading = true;
  schemaError = "";
  const res = await (api.schemaRelationships ? api.schemaRelationships() : apiRequest("/api/schema/relationships"));
  schemaLoading = false;
  if (res && res.ok) {
    schemaCache = res;
  } else {
    schemaError = res?.reason || "Không thể tải sơ đồ quan hệ CSDL.";
  }
  ctx.rerender();
}

export function renderAdminView(state, ctx) {
  const users = state.users || [];
  const activeTab = resolveAdminTab();

  let tabBody = "";
  if (activeTab === "erd") {
    tabBody = schemaCache
      ? renderErdSection(schemaCache)
      : schemaError
        ? `<div class="card"><div class="callout callout-danger">${escapeHtml(schemaError)}</div></div>`
        : `<div class="card empty-state">Đang tải sơ đồ quan hệ CSDL RCMS...</div>`;
  } else if (activeTab === "revenue") {
    tabBody = renderAnnualRevenueWidget(state);
  } else if (activeTab === "settings") {
    tabBody = renderAccountSettingsSection(state, ctx);
  } else {
    const sortedUsers = sortRecentFirst(users, { dateField: "createdAt", idField: "userId" });
    const pgUsers = paginateItems(sortedUsers, "adm-users");
    tabBody = `
      <div class="card">
        <div class="card-header">
          <h3>Danh sách tài khoản (${users.length})</h3>
          <span class="badge badge-vip">Cơ sở dữ liệu RCMS</span>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr><th>Họ tên</th><th>Email</th><th>Vai trò</th><th>Liên kết hồ sơ</th><th>Trạng thái</th><th>Thao tác</th></tr>
            </thead>
            <tbody>
              ${pgUsers.items
                .map(
                  (u) => `
                    <tr>
                      <td><strong>${escapeHtml(u.hoTen)}</strong></td>
                      <td>${escapeHtml(u.email)}</td>
                      <td>
                        <select class="select" style="min-height:34px;padding:4px 8px;" aria-label="Vai trò tài khoản ${escapeHtml(u.hoTen)}" data-adm-role="${escapeHtml(u.userId)}" data-adm-link="${escapeHtml(u.linkedEntityId)}">
                          ${ROLE_OPTIONS.map((r) => `<option value="${r.key}" ${u.role === r.key ? "selected" : ""}>${escapeHtml(r.label)}</option>`).join("")}
                        </select>
                      </td>
                      <td>${escapeHtml(resolveLinkedEntityLabel(state, u))}</td>
                      <td><span class="badge ${u.active ? "badge-success" : "badge-danger"}">${u.active ? "Hoạt động" : "Đã khóa"}</span></td>
                      <td>
                        <button type="button" class="btn btn-outline btn-sm" data-adm-toggle="${escapeHtml(u.userId)}">${u.active ? "Khóa" : "Mở khóa"}</button>
                      </td>
                    </tr>
                  `,
                )
                .join("")}
            </tbody>
          </table>
        </div>
        ${renderPaginationBar("adm-users", pgUsers)}
      </div>
    `;
  }

  return `
    <section class="page-section" style="padding-top:8px;">
      <div class="container" style="display:flex;flex-direction:column;gap:20px;padding-inline:0;">
        <div class="section-head" style="margin-bottom:0;">
          <div>
            <h2>Quản trị Tài khoản &amp; Hệ thống</h2>
            <p class="section-sub">Quản lý tài khoản đa cấp (Admin, Quản lý, Nhân viên, Bộ phận kỹ thuật, Tài xế dùng @rcms.com; Khách hàng dùng @gmail.com).</p>
          </div>
          <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;">
            <div class="filter-bar">
              <button type="button" class="chip-btn ${activeTab === "users" ? "is-active" : ""}" data-adm-tab="users">Quản lý tài khoản</button>
              <button type="button" class="chip-btn ${activeTab === "erd" ? "is-active" : ""}" data-adm-tab="erd">Sơ đồ quan hệ CSDL (ERD)</button>
              <button type="button" class="chip-btn ${activeTab === "revenue" ? "is-active" : ""}" data-adm-tab="revenue">Doanh thu theo năm</button>
              <button type="button" class="chip-btn ${activeTab === "settings" ? "is-active" : ""}" data-adm-tab="settings">${icon("settings", "svg-icon--sm")} Cài đặt tài khoản</button>
            </div>
            ${
              activeTab === "users"
                ? `<button type="button" class="btn btn-primary btn-sm" id="adm-new-user">${icon("plus", "svg-icon--sm")} Tạo tài khoản mới</button>
                   <button type="button" class="btn btn-danger-outline btn-sm" id="adm-reseed">Khôi phục dữ liệu mẫu</button>`
                : activeTab === "erd"
                  ? `<button type="button" class="btn btn-outline btn-sm" id="adm-reload-erd">${icon("refresh", "svg-icon--sm")} Làm mới sơ đồ</button>`
                  : ""
            }
          </div>
        </div>

        ${tabBody}
      </div>
    </section>
  `;
}

export function bindAdminEvents(root, state, ctx) {
  const activeTab = resolveAdminTab();
  bindPaginationEvents(root, () => ctx.rerender());

  if (activeTab === "erd") {
    if (!schemaCache && !schemaLoading) {
      ensureSchemaLoaded(ctx);
    } else if (schemaCache) {
      bindErdEvents(root);
    }
  } else if (activeTab === "revenue") {
    if (!revenueRequested) {
      revenueRequested = true;
      ensureReportsLoaded().then((res) => {
        if (res?.ok) ctx.rerender();
      });
    }
    bindAnnualRevenueEvents(root, state, ctx);
  } else if (activeTab === "settings") {
    bindAccountSettingsEvents(root, state, ctx);
  }

  root.querySelectorAll("[data-adm-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const next = btn.getAttribute("data-adm-tab") || "users";
      adminTab = next;
      const targetUrl =
        next === "erd"
          ? "/dashboard/admin#erd"
          : next === "revenue"
            ? "/dashboard/admin#revenue"
            : next === "settings"
              ? "/dashboard/admin#settings"
              : "/dashboard/admin#/admin";
      if (window.location.pathname + window.location.hash !== targetUrl) {
        history.replaceState(null, "", targetUrl);
      }
      if (next === "erd" && !schemaCache) {
        ctx.rerender();
        ensureSchemaLoaded(ctx);
        return;
      }
      if (next === "revenue" && !revenueRequested) {
        revenueRequested = true;
        ctx.rerender();
        ensureReportsLoaded().then((res) => {
          if (res?.ok) ctx.rerender();
        });
        return;
      }
      ctx.rerender();
    });
  });

  root.querySelector("#adm-reload-erd")?.addEventListener("click", async () => {
    schemaCache = null;
    schemaError = "";
    ctx.rerender();
    await ensureSchemaLoaded(ctx);
  });

  root.querySelectorAll("[data-adm-toggle]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const res = await api.adminUsers({ action: "toggle_active", userId: btn.getAttribute("data-adm-toggle") });
      ctx.toast(res.ok ? res.message : res.reason, res.ok ? "success" : "error");
      await ctx.refreshState();
    });
  });

  root.querySelectorAll("[data-adm-role]").forEach((sel) => {
    sel.addEventListener("change", async () => {
      const res = await api.adminUsers({
        action: "update_role",
        userId: sel.getAttribute("data-adm-role"),
        role: sel.value,
        linkedEntityId: sel.getAttribute("data-adm-link") || "",
      });
      ctx.toast(res.ok ? res.message : res.reason, res.ok ? "success" : "error");
      await ctx.refreshState();
    });
  });

  root.querySelector("#adm-reseed")?.addEventListener("click", () => {
    ctx.openModal(`<div class="modal-header"><h2>Khôi phục dữ liệu mẫu</h2><button type="button" class="modal-close" id="reset-close" aria-label="Đóng">${icon("x", "svg-icon--sm")}</button></div>
      <p class="callout callout-danger">Thao tác này sẽ thay thế dữ liệu hiện tại bằng dữ liệu mẫu. Chỉ dùng trên cơ sở dữ liệu demo đã được sao lưu.</p>
      <form id="reset-confirm-form" class="form-grid"><div class="field field-span-2"><label for="reset-confirmation">Nhập RESET RCMS DEMO DATA để xác nhận</label><input id="reset-confirmation" name="confirmation" class="input" autocomplete="off" spellcheck="false" required /></div>
      <div class="field-span-2 form-actions-end"><button type="button" class="btn btn-outline" id="reset-cancel">Hủy</button><button type="submit" class="btn btn-primary">Xác nhận khôi phục</button></div></form>`);
    document.getElementById("reset-close")?.addEventListener("click", ctx.closeModal);
    document.getElementById("reset-cancel")?.addEventListener("click", ctx.closeModal);
    document.getElementById("reset-confirm-form")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const confirmation = document.getElementById("reset-confirmation").value;
      if (confirmation !== "RESET RCMS DEMO DATA") {
        ctx.toast("Nhập đúng cụm xác nhận trước khi khôi phục.", "error");
        document.getElementById("reset-confirmation").focus();
        return;
      }
      const res = await api.adminReseed({ confirmation });
      ctx.toast(res.ok ? res.message : res.reason, res.ok ? "success" : "error");
      if (res.ok) { ctx.closeModal(); await ctx.refreshState(); }
    });
  });

  root.querySelector("#adm-new-user")?.addEventListener("click", () => {
    ctx.openModal(`
      <div class="modal-header">
        <h2>Tạo tài khoản nhân sự / khách hàng</h2>
        <button type="button" class="modal-close" id="au-close" aria-label="Đóng hộp thoại">${icon("x", "svg-icon--sm")}</button>
      </div>
      <form id="au-form" class="form-grid">
        <div class="field"><label for="au-name">Họ tên</label><input id="au-name" class="input" required  name="au-name"/></div>
        <div class="field">
          <label for="au-email">Email</label>
          <input spellcheck="false" id="au-email" type="email" class="input" placeholder="ten@rcms.com" required  name="au-email"/>
          <span class="field-hint" id="au-domain-hint">Tài khoản nội bộ phải dùng đuôi @rcms.com.</span>
        </div>
        <div class="field"><label for="au-pass">Mật khẩu (≥ 6 ký tự)</label><input id="au-pass" type="password" class="input" value="RcMs#2026!NewUser9" required  name="au-pass"/></div>
        <div class="field">
          <label for="au-role">Vai trò</label>
          <select id="au-role" class="select" name="au-role">
            ${ROLE_OPTIONS.map((r) => `<option value="${r.key}">${escapeHtml(r.label)}</option>`).join("")}
          </select>
        </div>
        <div class="field field-span-2">
          <label for="au-link">Liên kết hồ sơ</label>
          <select id="au-link" class="select" name="au-link"></select>
        </div>
        <div class="field field-span-2" style="display:flex;justify-content:flex-end;gap:10px;"><button type="submit" class="btn btn-primary">Tạo tài khoản</button></div>
      </form>
    `);

    const syncRoleFields = () => {
      const role = document.getElementById("au-role")?.value || "staff";
      const domain = expectedDomainForRole(role);
      const emailInput = document.getElementById("au-email");
      const hint = document.getElementById("au-domain-hint");
      const linkSel = document.getElementById("au-link");

      if (emailInput) emailInput.placeholder = role === "customer" ? "khachhang@gmail.com" : "nhansu@rcms.com";
      if (hint) {
        hint.textContent =
          role === "customer"
            ? "Tài khoản Khách hàng bắt buộc dùng email @gmail.com."
            : `Tài khoản nội bộ (${role}) bắt buộc dùng email ${domain}.`;
      }
      if (linkSel) {
        if (role === "staff") {
          linkSel.innerHTML = [
            `<option value="">Toàn hệ thống</option>`,
            ...(state.D6_nhanVien || []).map((n) => `<option value="${escapeHtml(n.maNV)}">Nhân viên: ${escapeHtml(n.hoTen)} · ${escapeHtml(n.chucVu)}</option>`),
          ].join("");
        } else if (role === "driver") {
          linkSel.innerHTML = [
            `<option value="">Toàn hệ thống</option>`,
            ...(state.D12_taiXe || []).map((d) => `<option value="${escapeHtml(d.maTaiXe)}">Tài xế: ${escapeHtml(d.hoTen)} · ${escapeHtml(d.sdt)}</option>`),
          ].join("");
        } else if (role === "customer") {
          linkSel.innerHTML = [
            `<option value="">Chọn hồ sơ khách hàng</option>`,
            ...(state.D4_khachHang || []).map((k) => `<option value="${escapeHtml(k.maKH)}">Khách hàng: ${escapeHtml(k.hoTen)} · ${escapeHtml(k.sdt)}</option>`),
          ].join("");
        } else {
          linkSel.innerHTML = `<option value="">Toàn hệ thống</option>`;
        }
      }
    };

    syncRoleFields();
    document.getElementById("au-role")?.addEventListener("change", syncRoleFields);
    document.getElementById("au-close")?.addEventListener("click", ctx.closeModal);
    document.getElementById("au-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const role = document.getElementById("au-role").value;
      const email = document.getElementById("au-email").value.trim().toLowerCase();
      const expected = expectedDomainForRole(role);
      if (!email.endsWith(expected)) {
        ctx.toast(
          role === "customer"
            ? "Tài khoản Khách hàng phải sử dụng email @gmail.com."
            : "Tài khoản nội bộ phải sử dụng email @rcms.com.",
          "error",
        );
        return;
      }
      const res = await api.adminUsers({
        action: "create",
        hoTen: document.getElementById("au-name").value,
        email,
        password: document.getElementById("au-pass").value,
        role,
        linkedEntityId: document.getElementById("au-link").value,
      });
      ctx.toast(res.ok ? res.message : res.reason, res.ok ? "success" : "error");
      if (res.ok) {
        ctx.closeModal();
        await ctx.refreshState();
      }
    });
  });
}
