import { addDaysDateStr, api, escapeHtml, formatVND, todayDateStr } from "../api.js?v=9";
import {
  renderAnnualRevenueChart,
  renderDailyRevenueChart,
  renderRevenueBreakdownChart,
  renderUtilizationBars,
} from "../charts.js?v=9";
import { icon } from "../icons.js?v=9";
import { bindPaginationEvents, paginateItems, renderPaginationBar, sortRecentFirst } from "../pagination.js?v=9";

const reportRange = {
  fromDate: addDaysDateStr(todayDateStr(), -30),
  toDate: todayDateStr(),
};

const annualFilters = {
  year: 2026,
  hinhThucThue: "Tất cả",
  nhienLieu: "Tất cả",
  hang: "Tất cả",
  metric: "net",
};

let reportCache = null;
let reportLoading = false;

export async function ensureReportsLoaded(force = false) {
  if (!force && reportLoading) return reportCache;
  reportLoading = true;
  const res = await api.getReports({
    fromDate: reportRange.fromDate,
    toDate: reportRange.toDate,
    year: Number(annualFilters.year) || 2026,
    hinhThucThue: annualFilters.hinhThucThue === "Tất cả" ? "" : annualFilters.hinhThucThue,
    nhienLieu: annualFilters.nhienLieu === "Tất cả" ? "" : annualFilters.nhienLieu,
    hang: annualFilters.hang === "Tất cả" ? "" : annualFilters.hang,
  });
  reportLoading = false;
  if (res && res.ok) reportCache = res;
  return res;
}

function buildBrandsList(state, annual) {
  const set = new Set();
  for (const t of state?.D1_loaiXe || []) {
    if (t.hang) set.add(t.hang);
  }
  for (const b of annual?.brands || []) {
    if (b) set.add(b);
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b, "vi"));
}

function resolveCarModelPlate(state, row) {
  const car = (state?.D2_xe || []).find((x) => x.maXe === row.maXe);
  const loai = car ? (state?.D1_loaiXe || []).find((t) => t.maLoaiXe === car.maLoaiXe) : null;
  const model = row.tenLoaiXe || loai?.tenLoaiXe || "Xe thuê";
  const plate = row.bienSo || car?.bienSo || "";
  return plate ? `${model} · ${plate}` : model;
}

export function renderAnnualRevenueWidget(state) {
  const annual = reportCache?.annual || {
    year: Number(annualFilters.year) || 2026,
    availableYears: [2026, 2025],
    brands: [],
    tongDoanhThuNam: 0,
    tongChiPhiBaoTriNam: 0,
    doanhThuRongNam: 0,
    byMonth: [],
  };
  const years = annual.availableYears?.length ? annual.availableYears : [2026, 2025];
  const brands = buildBrandsList(state, annual);
  const byMonth = annual.byMonth || [];
  const totalInvoices = byMonth.reduce((s, m) => s + Number(m.soHoaDon || 0), 0);

  return `
    <div class="card">
      <div class="card-header">
        <div>
          <h3>Doanh thu theo năm (${annual.year}) &amp; Phân tích biến động 12 tháng</h3>
          <p class="card-muted-desc">Lọc theo năm, hình thức thuê, nhiên liệu và hãng xe; cột xanh (#4dbd90) biểu thị dương/tăng, cột đỏ (#e72b3b) biểu thị âm/giảm.</p>
        </div>
        <button type="button" class="btn btn-outline btn-sm" id="rev-reset-btn">
          ${icon("refresh", "svg-icon--sm")} Đặt lại bộ lọc
        </button>
      </div>

      <div class="revenue-filter-grid" style="margin-bottom:18px;">
        <div class="field">
          <label for="rev-year">Năm thống kê</label>
          <select id="rev-year" class="select" name="rev-year">
            ${years.map((y) => `<option value="${y}" ${Number(annualFilters.year) === Number(y) ? "selected" : ""}>Năm ${y}</option>`).join("")}
          </select>
        </div>
        <div class="field">
          <label for="rev-mode">Hình thức thuê</label>
          <select id="rev-mode" class="select" name="rev-mode">
            ${["Tất cả", "Tự lái", "Có tài xế"].map((m) => `<option value="${m}" ${annualFilters.hinhThucThue === m ? "selected" : ""}>${m}</option>`).join("")}
          </select>
        </div>
        <div class="field">
          <label for="rev-fuel">Nhiên liệu</label>
          <select id="rev-fuel" class="select" name="rev-fuel">
            ${["Tất cả", "Xăng", "Điện"].map((f) => `<option value="${f}" ${annualFilters.nhienLieu === f ? "selected" : ""}>${f}</option>`).join("")}
          </select>
        </div>
        <div class="field">
          <label for="rev-brand">Hãng xe</label>
          <select id="rev-brand" class="select" name="rev-brand">
            <option value="Tất cả" ${annualFilters.hang === "Tất cả" ? "selected" : ""}>Tất cả hãng</option>
            ${brands.map((b) => `<option value="${escapeHtml(b)}" ${annualFilters.hang === b ? "selected" : ""}>${escapeHtml(b)}</option>`).join("")}
          </select>
        </div>
        <div class="field">
          <label for="rev-metric">Chế độ biểu đồ</label>
          <select id="rev-metric" class="select" name="rev-metric">
            <option value="net" ${annualFilters.metric === "net" ? "selected" : ""}>Doanh thu ròng (Thu − Bảo trì)</option>
            <option value="delta" ${annualFilters.metric === "delta" ? "selected" : ""}>Biến động tăng giảm theo tháng</option>
            <option value="gross" ${annualFilters.metric === "gross" ? "selected" : ""}>Doanh thu gộp</option>
          </select>
        </div>
      </div>

      <div class="grid-4" style="margin-bottom:18px;">
        <div class="kpi-card" style="background:var(--bg-canvas);">
          <div class="kpi-top"><span>Doanh thu gộp năm ${annual.year}</span>${icon("wallet", "svg-icon--sm")}</div>
          <div class="kpi-value tabular-nums" style="color:#4dbd90;">${formatVND(annual.tongDoanhThuNam)}</div>
          <div class="kpi-foot">${totalInvoices} hóa đơn trong năm</div>
        </div>
        <div class="kpi-card" style="background:var(--bg-canvas);">
          <div class="kpi-top"><span>Chi phí bảo trì năm ${annual.year}</span>${icon("wrench", "svg-icon--sm")}</div>
          <div class="kpi-value tabular-nums" style="color:#e72b3b;">${formatVND(annual.tongChiPhiBaoTriNam)}</div>
          <div class="kpi-foot">Phiếu bảo trì đã hoàn tất</div>
        </div>
        <div class="kpi-card" style="background:var(--bg-canvas);">
          <div class="kpi-top"><span>Doanh thu ròng năm ${annual.year}</span>${icon("chart", "svg-icon--sm")}</div>
          <div class="kpi-value tabular-nums" style="color:${Number(annual.doanhThuRongNam) >= 0 ? "#4dbd90" : "#e72b3b"};">${formatVND(annual.doanhThuRongNam)}</div>
          <div class="kpi-foot">Doanh thu gộp trừ chi phí bảo trì</div>
        </div>
        <div class="kpi-card" style="background:var(--bg-canvas);">
          <div class="kpi-top"><span>Bộ lọc đang áp dụng</span>${icon("filter", "svg-icon--sm")}</div>
          <div class="kpi-value" style="font-size:1.05rem;">${escapeHtml(annualFilters.hinhThucThue)} · ${escapeHtml(annualFilters.nhienLieu)}</div>
          <div class="kpi-foot">Hãng: ${escapeHtml(annualFilters.hang)}</div>
        </div>
      </div>

      ${renderAnnualRevenueChart(byMonth, annualFilters.metric)}

      <div class="table-wrap" style="margin-top:18px;">
        <table>
          <thead>
            <tr><th>Tháng</th><th>Số HĐ</th><th>Doanh thu gộp</th><th>Chi phí bảo trì</th><th>Doanh thu ròng</th><th>So với tháng trước</th></tr>
          </thead>
          <tbody>
            ${
              byMonth.length
                ? byMonth
                    .map((m) => {
                      const netVal = Number(m.doanhThuRong || 0);
                      const deltaVal = Number(m.tangTruongThang || 0);
                      const netColor = netVal > 0 ? "#4dbd90" : netVal < 0 ? "#e72b3b" : "var(--ink-secondary)";
                      const deltaColor = deltaVal > 0 ? "#4dbd90" : deltaVal < 0 ? "#e72b3b" : "var(--ink-muted)";
                      const deltaPrefix = deltaVal > 0 ? "+" : "";
                      return `
                        <tr>
                          <td><strong>${escapeHtml(m.label)}/${annual.year}</strong></td>
                          <td class="tabular-nums">${m.soHoaDon}</td>
                          <td class="tabular-nums">${formatVND(m.doanhThuGop)}</td>
                          <td class="tabular-nums" style="color:${m.chiPhiBaoTri > 0 ? "#e72b3b" : "var(--ink-muted)"};">${formatVND(m.chiPhiBaoTri)}</td>
                          <td class="tabular-nums" style="font-weight:600;color:${netColor};">${formatVND(netVal)}</td>
                          <td class="tabular-nums" style="font-weight:600;color:${deltaColor};">${deltaPrefix}${formatVND(deltaVal)}</td>
                        </tr>
                      `;
                    })
                    .join("")
                : '<tr><td colspan="6" class="empty-state">Đang tải dữ liệu doanh thu 12 tháng...</td></tr>'
            }
          </tbody>
        </table>
      </div>
    </div>
  `;
}

export function bindAnnualRevenueEvents(root, _state, ctx) {
  if (!reportCache && !reportLoading) {
    ensureReportsLoaded().then((res) => {
      if (res?.ok) ctx.rerender();
    });
  }

  const triggerReload = async () => {
    const res = await ensureReportsLoaded(true);
    if (res?.ok) ctx.rerender();
    else ctx.toast(res?.reason || "Không thể tải báo cáo năm.", "error");
  };

  root.querySelector("#rev-year")?.addEventListener("change", (e) => {
    annualFilters.year = Number(e.target.value) || 2026;
    triggerReload();
  });
  root.querySelector("#rev-mode")?.addEventListener("change", (e) => {
    annualFilters.hinhThucThue = e.target.value;
    triggerReload();
  });
  root.querySelector("#rev-fuel")?.addEventListener("change", (e) => {
    annualFilters.nhienLieu = e.target.value;
    triggerReload();
  });
  root.querySelector("#rev-brand")?.addEventListener("change", (e) => {
    annualFilters.hang = e.target.value;
    triggerReload();
  });
  root.querySelector("#rev-metric")?.addEventListener("change", (e) => {
    annualFilters.metric = e.target.value;
    ctx.rerender();
  });
  root.querySelector("#rev-reset-btn")?.addEventListener("click", () => {
    annualFilters.year = 2026;
    annualFilters.hinhThucThue = "Tất cả";
    annualFilters.nhienLieu = "Tất cả";
    annualFilters.hang = "Tất cả";
    annualFilters.metric = "net";
    triggerReload();
  });
}

export function renderOpsReportsView(state) {
  const rev = reportCache?.revenue || {
    tongTienThue: 0,
    tongPhuThuUyTin: 0,
    tongGiamGia: 0,
    tongPhiTaiXe: 0,
    tongPhuPhi: 0,
    tongCocMat: 0,
    tongDoanhThu: 0,
    soHoaDon: 0,
    soCocMat: 0,
    byDay: [],
    byCar: [],
  };
  const util = reportCache?.utilization || { periodDays: 30, rows: [] };
  const maint = reportCache?.maintenance || { tongChiPhi: 0, rows: [] };

  const pgUtil = paginateItems(util.rows || [], "ops-rep-util");
  const maintSorted = sortRecentFirst(maint.rows || [], { idField: "maXe" });
  const pgMaint = paginateItems(maintSorted, "ops-rep-maint");

  const avgUtil =
    util.rows && util.rows.length
      ? (util.rows.reduce((s, r) => s + r.tiLeKhaiThac, 0) / util.rows.length).toFixed(1)
      : "0.0";

  return `
    ${renderAnnualRevenueWidget(state)}

    <div class="card card-compact">
      <form id="report-range-form" style="display:flex;flex-wrap:wrap;gap:14px;align-items:end;justify-content:space-between;">
        <div style="display:flex;flex-wrap:wrap;gap:14px;align-items:end;">
          <div class="field"><label for="rp-from">Từ ngày</label><input id="rp-from" type="date" class="input" value="${escapeHtml(reportRange.fromDate)}"  name="rp-from"/></div>
          <div class="field"><label for="rp-to">Đến ngày</label><input id="rp-to" type="date" class="input" value="${escapeHtml(reportRange.toDate)}"  name="rp-to"/></div>
          <button type="submit" class="btn btn-dark btn-sm">Cập nhật báo cáo kỳ</button>
        </div>
        <span class="field-hint">Kỳ thống kê: <strong>${util.periodDays} ngày</strong></span>
      </form>
    </div>

    <div class="grid-4">
      <div class="kpi-card">
        <div class="kpi-top"><span>Tổng doanh thu kỳ</span>${icon("wallet", "svg-icon--sm")}</div>
        <div class="kpi-value tabular-nums" style="color:#4dbd90;">${formatVND(rev.tongDoanhThu)}</div>
        <div class="kpi-foot">${rev.soHoaDon} hóa đơn + ${rev.soCocMat} cọc giữ</div>
      </div>

      <div class="kpi-card">
        <div class="kpi-top"><span>Hiệu suất khai thác TB</span>${icon("chart", "svg-icon--sm")}</div>
        <div class="kpi-value tabular-nums">${avgUtil}%</div>
        <div class="kpi-foot">Trên tổng ${(state.D2_xe || []).length} xe đội xe</div>
      </div>

      <div class="kpi-card">
        <div class="kpi-top"><span>Tổng chi phí bảo trì</span>${icon("wrench", "svg-icon--sm")}</div>
        <div class="kpi-value tabular-nums" style="color:#e72b3b;">${formatVND(maint.tongChiPhi)}</div>
        <div class="kpi-foot">${(state.D3_phieuBaoTri || []).filter((t) => t.trangThai === "Đang mở").length} phiếu bảo trì đang mở</div>
      </div>

      <div class="kpi-card">
        <div class="kpi-top"><span>Biên gộp tạm tính</span>${icon("award", "svg-icon--sm")}</div>
        <div class="kpi-value tabular-nums" style="color:${rev.tongDoanhThu - maint.tongChiPhi >= 0 ? "#4dbd90" : "#e72b3b"};">${formatVND(rev.tongDoanhThu - maint.tongChiPhi)}</div>
        <div class="kpi-foot">Doanh thu trừ chi phí bảo trì</div>
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <div>
          <h3>Trung tâm Tác vụ định kỳ (Quản lý &amp; Admin)</h3>
          <p class="card-muted-desc">Chạy đồng bộ tự động: quét bảo trì định kỳ, xét hạng thành viên VIP, cấp Voucher ưu đãi (không cộng dồn) và quét phiếu đặt xe quá hạn nhận.</p>
        </div>
      </div>
      <div class="grid-4">
        <button type="button" class="btn btn-outline" data-job-code="141" style="justify-content:flex-start;">${icon("wrench", "svg-icon--sm")} <span>Quét bảo trì định kỳ</span></button>
        <button type="button" class="btn btn-outline" data-job-code="24" style="justify-content:flex-start;">${icon("award", "svg-icon--sm")} <span>Xét hạng thành viên VIP</span></button>
        <button type="button" class="btn btn-outline" data-job-code="25" style="justify-content:flex-start;">${icon("ticket", "svg-icon--sm")} <span>Cấp Voucher VIP</span></button>
        <button type="button" class="btn btn-outline" data-job-code="518" style="justify-content:flex-start;">${icon("clock", "svg-icon--sm")} <span>Quét đặt xe quá hạn</span></button>
      </div>
    </div>

    <div class="grid-2">
      <div class="card">
        <div class="card-header"><h3>Doanh thu hóa đơn theo ngày</h3></div>
        ${renderDailyRevenueChart(rev.byDay || [])}
      </div>

      <div class="card">
        <div class="card-header"><h3>Cơ cấu thành phần doanh thu</h3></div>
        ${renderRevenueBreakdownChart(rev)}
      </div>
    </div>

    <div class="card">
      <div class="card-header"><h3>Hiệu suất khai thác từng xe</h3></div>
      ${renderUtilizationBars(pgUtil.items)}
      ${renderPaginationBar("ops-rep-util", pgUtil)}
    </div>

    <div class="card">
      <div class="card-header">
        <div>
          <h3>Báo cáo bảo trì theo xe</h3>
          <p class="card-muted-desc">Tổng hợp số lần phát sinh và chi phí bảo trì trong kỳ thống kê.</p>
        </div>
        <span class="badge badge-danger tabular-nums">Tổng: ${formatVND(maint.tongChiPhi)}</span>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Xe</th><th>Số lần</th><th>Lý do / Hạng mục</th><th>Chi phí bảo trì</th></tr></thead>
          <tbody>
            ${
              pgMaint.items.length
                ? pgMaint.items
                    .map(
                      (r) => `
                        <tr>
                          <td><strong>${escapeHtml(resolveCarModelPlate(state, r))}</strong></td>
                          <td class="tabular-nums">${r.soLan} lần</td>
                          <td>${escapeHtml((r.liDoList || []).join(", ") || "—")}</td>
                          <td class="tabular-nums" style="font-weight:600;color:#e72b3b;">${formatVND(r.chiPhi)}</td>
                        </tr>
                      `,
                    )
                    .join("")
                : '<tr><td colspan="4" class="empty-state">Chưa có chi phí bảo trì phát sinh trong kỳ này.</td></tr>'
            }
          </tbody>
        </table>
      </div>
      ${renderPaginationBar("ops-rep-maint", pgMaint)}
    </div>
  `;
}

export function bindOpsReportsEvents(root, state, ctx) {
  bindAnnualRevenueEvents(root, state, ctx);
  bindPaginationEvents(root, () => ctx.rerender());

  root.querySelector("#report-range-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    reportRange.fromDate = root.querySelector("#rp-from").value;
    reportRange.toDate = root.querySelector("#rp-to").value;
    const res = await ensureReportsLoaded(true);
    if (!res?.ok) ctx.toast(res?.reason || "Không thể cập nhật báo cáo.", "error");
    else {
      ctx.toast("Đã cập nhật báo cáo mới nhất.", "success");
      ctx.rerender();
    }
  });

  root.querySelectorAll("[data-job-code]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const code = btn.getAttribute("data-job-code");
      const res = await api.runBatch(code);
      ctx.toast(res.ok ? res.message : res.reason, res.ok ? "success" : "error");
      await ensureReportsLoaded(true);
      await ctx.refreshState();
    });
  });
}
