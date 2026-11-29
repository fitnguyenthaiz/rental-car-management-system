const pendingRequests = new Map();

export async function apiRequest(url, options = {}) {
  const requestKey = `${options.method || "GET"} ${url} ${JSON.stringify(options.body ?? null)}`;
  if (pendingRequests.has(requestKey)) return pendingRequests.get(requestKey);
  const initiator = typeof document === "undefined" ? null : document.activeElement;
  const form = initiator?.closest?.("form");
  const busyElement = form || (initiator?.tagName === "BUTTON" ? initiator : null);
  const buttons = form ? [...form.querySelectorAll('button[type="submit"], button:not([type])')] : busyElement ? [busyElement] : [];
  const originalDisabled = buttons.map((button) => button.disabled);
  if (busyElement) busyElement.setAttribute("aria-busy", "true");
  buttons.forEach((button) => { button.disabled = true; });
  const request = performRequest(url, options);
  pendingRequests.set(requestKey, request);
  try {
    return await request;
  } finally {
    pendingRequests.delete(requestKey);
    busyElement?.removeAttribute("aria-busy");
    buttons.forEach((button, index) => { button.disabled = originalDisabled[index]; });
  }
}

async function performRequest(url, options = {}) {
  const opts = {
    method: options.method || "GET",
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
    credentials: "same-origin",
  };
  if (options.body !== undefined) {
    opts.body = typeof options.body === "string" ? options.body : JSON.stringify(options.body);
  }
  let resp;
  try {
    resp = await fetch(url, opts);
  } catch {
    return { ok: false, reason: "Không thể kết nối máy chủ. Kiểm tra kết nối rồi thử lại." };
  }
  let data = null;
  try {
    data = await resp.json();
  } catch {
    data = { ok: false, reason: `HTTP ${resp.status}` };
  }
  if (!resp.ok && data && data.ok !== false) {
    data.ok = false;
    data.reason = data.reason || `HTTP ${resp.status}`;
  }
  return data;
}

export const api = {
  health: () => apiRequest("/api/health"),
  bootstrap: () => apiRequest("/api/bootstrap"),
  login: (payload) => apiRequest("/api/auth/login", { method: "POST", body: payload }),
  register: (payload) => apiRequest("/api/auth/register", { method: "POST", body: payload }),
  logout: () => apiRequest("/api/auth/logout", { method: "POST" }),
  changePassword: (payload) => apiRequest("/api/auth/change-password", { method: "POST", body: payload }),
  markNotifRead: () => apiRequest("/api/notifications/read", { method: "POST" }),

  upsertCar: (payload) => apiRequest("/api/cars", { method: "POST", body: payload }),
  upsertCarType: (payload) => apiRequest("/api/car-types", { method: "POST", body: payload }),
  completeMaintenance: (payload) => apiRequest("/api/maintenance/complete", { method: "POST", body: payload }),
  upsertCustomerProfile: (payload) => apiRequest("/api/customers/profile", { method: "POST", body: payload }),
  lookupCustomer: (q) => apiRequest(`/api/customers/lookup?q=${encodeURIComponent(q || "")}`),
  recordFine: (payload) => apiRequest("/api/violations/fine", { method: "POST", body: payload }),

  upsertDriver: (payload) => apiRequest("/api/drivers", { method: "POST", body: payload }),
  assignDriver: (payload) => apiRequest("/api/drivers/assign", { method: "POST", body: payload }),
  driverRespond: (payload) => apiRequest("/api/drivers/respond", { method: "POST", body: payload }),
  driverPayroll: (payload) => apiRequest("/api/drivers/payroll", { method: "POST", body: payload }),

  upsertStaff: (payload) => apiRequest("/api/staff", { method: "POST", body: payload }),
  assignShift: (payload) => apiRequest("/api/shifts", { method: "POST", body: payload }),
  recordAttendance: (payload) => apiRequest("/api/attendance", { method: "POST", body: payload }),
  resolveLateness: (payload) => apiRequest("/api/lateness/resolve", { method: "POST", body: payload }),
  staffPayroll: (payload) => apiRequest("/api/staff/payroll", { method: "POST", body: payload }),

  submitBooking: (payload) => apiRequest("/api/bookings", { method: "POST", body: payload }),
  cancelBooking: (payload) => apiRequest("/api/bookings/cancel", { method: "POST", body: payload }),
  storeRefund: (payload) => apiRequest("/api/bookings/refund", { method: "POST", body: payload }),

  createContract: (payload) => apiRequest("/api/contracts", { method: "POST", body: payload }),
  handoverCar: (payload) => apiRequest("/api/contracts/handover", { method: "POST", body: payload }),
  returnCar: (payload) => apiRequest("/api/contracts/return", { method: "POST", body: payload }),
  payCash: (payload) => apiRequest("/api/payments/cash", { method: "POST", body: payload }),
  payOnline: (payload) => apiRequest("/api/payments/online", { method: "POST", body: payload }),

  updateParking: (payload) => apiRequest("/api/parking", { method: "POST", body: payload }),
  getReports: (payload) => apiRequest("/api/reports", { method: "POST", body: payload }),
  runBatch: (job) => apiRequest(`/api/batch/${encodeURIComponent(job)}`, { method: "POST" }),

  adminUsers: (payload) => apiRequest("/api/admin/users", { method: "POST", body: payload }),
  adminReseed: (payload) => apiRequest("/api/admin/reseed", { method: "POST", body: payload }),
  schemaRelationships: () => apiRequest("/api/schema/relationships"),
};

export function escapeHtml(str) {
  return String(str ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function formatVND(amount) {
  const num = Math.round(Number(amount) || 0);
  return `${new Intl.NumberFormat("vi-VN").format(num)}₫`;
}

export function formatDate(dateStr) {
  if (!dateStr) return "—";
  const parts = String(dateStr).slice(0, 10).split("-");
  if (parts.length !== 3) return dateStr;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

export function formatDateTime(isoStr) {
  if (!isoStr) return "—";
  const clean = String(isoStr).replace("T", " ");
  const [datePart, timePart = ""] = clean.split(" ");
  return `${formatDate(datePart)} ${timePart.slice(0, 5)}`.trim();
}

export function nowIsoLocal() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function todayDateStr() {
  return nowIsoLocal().slice(0, 10);
}

export function addDaysDateStr(dateStr, days) {
  const d = new Date(`${dateStr}T00:00:00`);
  d.setDate(d.getDate() + days);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function roundUpDays(startIso, endIso) {
  const ms = new Date(endIso).getTime() - new Date(startIso).getTime();
  if (!Number.isFinite(ms) || ms <= 0) return 0;
  return Math.max(1, Math.ceil(ms / (24 * 60 * 60 * 1000)));
}

export function intervalsOverlap(aStart, aEnd, bStart, bEnd) {
  const as = new Date(aStart).getTime();
  const ae = new Date(aEnd).getTime();
  const bs = new Date(bStart).getTime();
  const be = new Date(bEnd).getTime();
  return as < be && bs < ae;
}

export function isEarlyCancellation(booking, nowDate = new Date()) {
  const pickupMs = new Date(booking.thoiGianNhan).getTime();
  const depositMs = new Date(booking.thoiDiemCoc).getTime();
  const nowMs = nowDate.getTime();
  const h24 = 24 * 60 * 60 * 1000;
  return nowMs < pickupMs && (nowMs - depositMs <= h24 || pickupMs - nowMs >= h24);
}

export function personName(list, idField, idVal, fallback = "—") {
  if (!idVal) return fallback;
  const item = (list || []).find((x) => x[idField] === idVal);
  return item?.hoTen || fallback;
}

export function carFullLabel(state, maXe, maLoaiXe) {
  const car = (state?.D2_xe || []).find((x) => x.maXe === maXe);
  const typeId = car?.maLoaiXe || maLoaiXe;
  const type = (state?.D1_loaiXe || []).find((t) => t.maLoaiXe === typeId);
  if (type && car) return `${type.tenLoaiXe} · ${car.bienSo}`;
  if (type) return type.tenLoaiXe;
  if (car) return car.bienSo;
  return maLoaiXe || maXe || "—";
}

export function driverFullLabel(state, maTaiXe) {
  if (!maTaiXe) return "Chưa phân công";
  const drv = (state?.D12_taiXe || []).find((d) => d.maTaiXe === maTaiXe);
  if (!drv) return maTaiXe;
  return drv.sdt ? `${drv.hoTen} · ${drv.sdt}` : drv.hoTen;
}

export function staffFullLabel(state, maNV) {
  if (!maNV) return "—";
  return personName(state?.D6_nhanVien, "maNV", maNV, maNV);
}

export function customerFullLabel(state, maKH) {
  if (!maKH) return "—";
  const cus = (state?.D4_khachHang || []).find((k) => k.maKH === maKH);
  if (!cus) return maKH;
  return cus.sdt ? `${cus.hoTen} · ${cus.sdt}` : cus.hoTen;
}
