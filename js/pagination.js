import { escapeHtml } from "./api.js?v=9";

export const DEFAULT_PAGE_SIZE = 5;

const pageState = new Map();

export function extractTrailingNumber(val = "") {
  const match = String(val || "").match(/(\d+)$/);
  return match ? Number.parseInt(match[1], 10) : 0;
}

export function sortRecentFirst(items = [], opts = {}) {
  const { dateField = "", fallbackDateField = "", idField = "", getItem = null } = opts;
  return items
    .map((item, idx) => ({ item, idx }))
    .sort((a, b) => {
      const ra = getItem ? getItem(a.item) : a.item;
      const rb = getItem ? getItem(b.item) : b.item;
      const da = String((dateField && ra?.[dateField]) || (fallbackDateField && ra?.[fallbackDateField]) || "");
      const db = String((dateField && rb?.[dateField]) || (fallbackDateField && rb?.[fallbackDateField]) || "");
      if (da !== db) return db.localeCompare(da);
      if (idField) {
        const na = extractTrailingNumber(ra?.[idField]);
        const nb = extractTrailingNumber(rb?.[idField]);
        if (nb !== na) return nb - na;
        const ia = String(ra?.[idField] || "");
        const ib = String(rb?.[idField] || "");
        if (ib !== ia) return ib.localeCompare(ia);
      }
      return b.idx - a.idx;
    })
    .map((entry) => entry.item);
}

export function paginateItems(items = [], pageKey, pageSize = DEFAULT_PAGE_SIZE) {
  const totalItems = items.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const rawPage = pageState.get(pageKey) || 1;
  const page = Math.min(Math.max(1, rawPage), totalPages);
  pageState.set(pageKey, page);
  const startIdx = (page - 1) * pageSize;
  const endIdx = Math.min(totalItems, startIdx + pageSize);
  return {
    items: items.slice(startIdx, endIdx),
    page,
    totalPages,
    totalItems,
    startIdx,
    endIdx,
    pageSize,
  };
}

export function setPage(pageKey, nextPage) {
  pageState.set(pageKey, Math.max(1, Number(nextPage) || 1));
}

export function resetPage(pageKey) {
  pageState.set(pageKey, 1);
}

function buildPageList(page, totalPages) {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  const pages = [1];
  if (page > 3) pages.push("...");
  for (let p = Math.max(2, page - 1); p <= Math.min(totalPages - 1, page + 1); p += 1) {
    pages.push(p);
  }
  if (page < totalPages - 2) pages.push("...");
  pages.push(totalPages);
  return pages;
}

export function renderPaginationBar(pageKey, meta) {
  if (!meta || meta.totalItems <= 0) return "";
  const keyAttr = escapeHtml(pageKey);
  let controlsHtml = "";
  if (meta.totalPages === 1) {
    controlsHtml = `<span class="page-btn is-active" aria-current="page">1</span>`;
  } else {
    const prevBtn = `<button type="button" class="page-btn" data-page-key="${keyAttr}" data-page-to="${meta.page - 1}" ${meta.page <= 1 ? "disabled" : ""}>‹ Trước</button>`;
    const nextBtn = `<button type="button" class="page-btn" data-page-key="${keyAttr}" data-page-to="${meta.page + 1}" ${meta.page >= meta.totalPages ? "disabled" : ""}>Sau ›</button>`;
    const pageBtns = buildPageList(meta.page, meta.totalPages)
      .map((item) => {
        if (item === "...") {
          return `<span class="page-ellipsis" aria-hidden="true">…</span>`;
        }
        const activeCls = item === meta.page ? "is-active" : "";
        const aria = item === meta.page ? 'aria-current="page"' : "";
        return `<button type="button" class="page-btn ${activeCls}" data-page-key="${keyAttr}" data-page-to="${item}" ${aria}>${item}</button>`;
      })
      .join("");
    controlsHtml = `${prevBtn}${pageBtns}${nextBtn}`;
  }

  return `
    <div class="pagination-bar" data-pagination-wrap="${keyAttr}">
      <span class="pagination-info tabular-nums">Hiển thị ${meta.startIdx + 1}–${meta.endIdx} / ${meta.totalItems} mục · Gần đây nhất</span>
      <div class="pagination-controls">${controlsHtml}</div>
    </div>
  `;
}

export function bindPaginationEvents(root, onPageChange) {
  if (!root) return;
  root.querySelectorAll("button[data-page-key][data-page-to]").forEach((btn) => {
    if (btn.dataset.pgBound === "1") return;
    btn.dataset.pgBound = "1";
    btn.addEventListener("click", () => {
      const key = btn.getAttribute("data-page-key");
      const to = Number(btn.getAttribute("data-page-to"));
      if (!key || !Number.isFinite(to)) return;
      setPage(key, to);
      if (typeof onPageChange === "function") {
        onPageChange(key, to);
      }
    });
  });
}
