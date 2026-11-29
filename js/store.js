import { createInitialSeedData } from "./seed-data.js";

const STORAGE_KEY = "autoflow_rental_state_v1";

let _state = null;
const _listeners = new Set();

export function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

export function loadState() {
  if (_state) return _state;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.D1_loaiXe) && parsed.D11_baiDo) {
        _state = parsed;
        return _state;
      }
    }
  } catch {
    // Fallback to initial seed data if localStorage is unavailable or malformed
  }
  _state = createInitialSeedData();
  saveState();
  return _state;
}

export function saveState() {
  if (!_state) return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(_state));
  } catch {
    // Ignore storage quota errors in restricted browser contexts
  }
}

export function getState() {
  return _state || loadState();
}

export function subscribe(fn) {
  _listeners.add(fn);
  return () => _listeners.delete(fn);
}

export function notifySubscribers() {
  saveState();
  for (const fn of _listeners) {
    fn(getState());
  }
}

export function mutate(mutator) {
  const current = getState();
  const result = mutator(current);
  notifySubscribers();
  return result;
}

export function resetState() {
  _state = createInitialSeedData();
  notifySubscribers();
  return _state;
}

export function nextId(prefix, list, field) {
  let maxNum = 0;
  for (const item of list) {
    const val = String(item[field] || "");
    const m = val.match(/(\d+)$/);
    if (m) {
      const num = parseInt(m[1], 10);
      if (num > maxNum) maxNum = num;
    }
  }
  return `${prefix}${String(maxNum + 1).padStart(2, "0")}`;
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

// DateTime_RoundUpDays(): Tối thiểu 1 ngày nếu > 0ms
export function roundUpDays(startIso, endIso) {
  const ms = new Date(endIso).getTime() - new Date(startIso).getTime();
  if (!Number.isFinite(ms) || ms <= 0) return 0;
  return Math.max(1, Math.ceil(ms / (24 * 60 * 60 * 1000)));
}

// DateTime_RoundUpHours(): Trễ > 0 phút thì làm tròn lên theo giờ
export function roundUpHours(expectedIso, actualIso) {
  const ms = new Date(actualIso).getTime() - new Date(expectedIso).getTime();
  if (!Number.isFinite(ms) || ms <= 0) return 0;
  return Math.ceil(ms / (60 * 60 * 1000));
}

export function intervalsOverlap(aStart, aEnd, bStart, bEnd) {
  const as = new Date(aStart).getTime();
  const ae = new Date(aEnd).getTime();
  const bs = new Date(bStart).getTime();
  const be = new Date(bEnd).getTime();
  return as < be && bs < ae;
}

export function addNotification(state, actor, title, detail) {
  const id = nextId("TB", state.notifications, "id");
  state.notifications.unshift({
    id,
    actor,
    title,
    detail,
    createdAt: nowIsoLocal(),
    read: false,
  });
}

export function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
