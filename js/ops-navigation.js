import { escapeHtml } from "./api.js?v=9";
import { icon } from "./icons.js?v=9";

export const paymentReviewerRoles = ["admin", "manager", "staff"];

export function getOpsMenuForRole(state, role) {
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

export function roleLabel(role) {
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


export function operationsDashboardPath(role) {
  return role === "admin" ? "/dashboard/ops" : "/dashboard/" + encodeURIComponent(role);
}

export function renderOpsSidebar(state, role, activeSub, { links = false } = {}) {
  const menu = getOpsMenuForRole(state, role);
  if (!menu.length) return "";
  const items = menu.map((item) => {
    const active = activeSub === item.key;
    const attributes = links
      ? `href="${operationsDashboardPath(role)}#/ops/${item.key}"`
      : `type="button" data-ops-nav="${item.key}"`;
    const tag = links ? "a" : "button";
    return `<${tag} ${attributes} class="ops-nav-btn ${active ? "is-active" : ""}"${active ? ' aria-current="page"' : ""}>
      <span class="ops-nav-btn-left">${icon(item.iconName, "svg-icon--sm")} <span>${item.label}</span></span>
      ${item.badge ? `<span class="badge badge-info ops-nav-count">${item.badge}</span>` : ""}
    </${tag}>`;
  }).join("");
  const paymentActive = activeSub === "payments";
  const payments = paymentReviewerRoles.includes(role)
    ? `<a class="ops-nav-btn ${paymentActive ? "is-active" : ""}" href="/payment"${paymentActive ? ' aria-current="page"' : ""}><span class="ops-nav-btn-left">${icon("receipt", "svg-icon--sm")} <span>Đối soát chuyển khoản</span></span></a>`
    : "";
  return `<aside class="ops-sidebar" aria-label="Menu điều hành">
    <div class="ops-sidebar-title"><strong>Bàn điều hành RCMS</strong><span>${escapeHtml(roleLabel(role))}</span></div>
    ${items}${payments}
  </aside>`;
}
