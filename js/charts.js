import { escapeHtml, formatDate, formatVND } from "./api.js?v=9";

const STEP = 10000000;

export function renderDailyRevenueChart(byDay) {
  if (!byDay || byDay.length === 0) {
    return '<div class="empty-state">Chưa có hóa đơn phát sinh trong khoảng thời gian đã chọn.</div>';
  }
  const width = 680;
  const height = 250;
  const pad = { top: 26, right: 20, bottom: 42, left: 74 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const maxVal = Math.max(...byDay.map((d) => Number(d.doanhThu || 0)), 0);
  const yMax = Math.max(STEP, Math.ceil(maxVal / STEP) * STEP);
  const stepX = plotW / byDay.length;
  const barW = Math.min(44, Math.max(16, stepX * 0.56));

  const ticks = [];
  for (let v = yMax; v >= 0; v -= STEP) {
    ticks.push(v);
  }

  const gridLines = ticks
    .map((val) => {
      const y = pad.top + ((yMax - val) / yMax) * plotH;
      const isZero = val === 0;
      const label = `${Math.round(val / 1000000)}tr`;
      return `
        <line x1="${pad.left}" y1="${y}" x2="${width - pad.right}" y2="${y}" stroke="${isZero ? "#9ca3af" : "#e5e7eb"}" ${isZero ? "" : 'stroke-dasharray="3 3"'} />
        <text x="${pad.left - 10}" y="${y + 4}" text-anchor="end" font-size="11" font-weight="500" fill="${isZero ? "#111827" : "#6b7280"}">${label}</text>
      `;
    })
    .join("");

  const bars = byDay
    .map((d, idx) => {
      const val = Number(d.doanhThu || 0);
      const x = pad.left + idx * stepX + (stepX - barW) / 2;
      const barH = val === 0 ? 2 : Math.max(3, (val / yMax) * plotH);
      const y = pad.top + plotH - barH;
      const shortDate = formatDate(d.ngayLap).slice(0, 5);
      const valMil = (val / 1000000).toFixed(1);
      return `
        <g>
          <title>${escapeHtml(formatDate(d.ngayLap))}: ${escapeHtml(formatVND(val))} (${d.soHoaDon} hóa đơn)</title>
          <rect x="${x}" y="${y}" width="${barW}" height="${barH}" rx="6" fill="#4dbd90" />
          <text x="${x + barW / 2}" y="${y - 6}" text-anchor="middle" font-size="10.5" font-weight="600" fill="#111827">${valMil}tr</text>
          <text x="${x + barW / 2}" y="${height - 16}" text-anchor="middle" font-size="11" font-weight="500" fill="#4b5563">${escapeHtml(shortDate)}</text>
        </g>
      `;
    })
    .join("");

  return `
    <div class="chart-box">
      <svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Biểu đồ doanh thu hóa đơn theo ngày">
        ${gridLines}
        ${bars}
      </svg>
    </div>
  `;
}

export function renderAnnualRevenueChart(byMonth = [], metric = "net") {
  const byNum = new Map();
  for (const row of byMonth || []) {
    byNum.set(Number(row.month), row);
  }
  const months = Array.from({ length: 12 }, (_, idx) => {
    const m = idx + 1;
    const item = byNum.get(m) || {};
    return {
      month: m,
      label: item.label || `T${m}`,
      doanhThuGop: Number(item.doanhThuGop || 0),
      chiPhiBaoTri: Number(item.chiPhiBaoTri || 0),
      doanhThuRong: Number(item.doanhThuRong || 0),
      tangTruongThang: Number(item.tangTruongThang || 0),
      soHoaDon: Number(item.soHoaDon || 0),
    };
  });

  const pickVal = (d) => {
    if (metric === "gross") return d.doanhThuGop;
    if (metric === "delta" || metric === "change" || metric === "growth" || metric === "tangTruongThang") {
      return d.tangTruongThang;
    }
    return d.doanhThuRong;
  };

  const vals = months.map(pickVal);
  const maxPos = Math.max(...vals, 0);
  const minNeg = Math.min(...vals, 0);

  const yMax = Math.max(STEP, Math.ceil(maxPos / STEP) * STEP);
  let yMin = 0;
  if (minNeg < 0 && minNeg > -STEP) {
    yMin = -STEP;
  } else if (minNeg <= -STEP) {
    yMin = Math.floor(minNeg / STEP) * STEP;
  }
  const span = Math.max(STEP, yMax - yMin);

  const ticks = [];
  for (let v = yMax; v >= 0; v -= STEP) {
    ticks.push(v);
  }
  if (minNeg <= -STEP) {
    for (let v = -STEP; v >= yMin; v -= STEP) {
      ticks.push(v);
    }
  }

  const width = 780;
  const height = 290;
  const pad = { top: 28, right: 20, bottom: 44, left: 72 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const zeroY = pad.top + (yMax / span) * plotH;
  const stepX = plotW / 12;
  const barW = Math.min(36, Math.max(16, stepX * 0.56));

  const gridLines = ticks
    .map((val) => {
      const y = pad.top + ((yMax - val) / span) * plotH;
      const isZero = val === 0;
      const mil = Math.round(val / 1000000);
      return `
        <line x1="${pad.left}" y1="${y}" x2="${width - pad.right}" y2="${y}" stroke="${isZero ? "#9ca3af" : "#e5e7eb"}" ${isZero ? "" : 'stroke-dasharray="3 3"'} />
        <text x="${pad.left - 10}" y="${y + 4}" text-anchor="end" font-size="11" font-weight="${isZero ? "600" : "500"}" fill="${isZero ? "#111827" : "#6b7280"}">${mil}tr</text>
      `;
    })
    .join("");

  const bars = months
    .map((d, idx) => {
      const val = pickVal(d);
      const x = pad.left + idx * stepX + (stepX - barW) / 2;
      const isNeg = val < 0;
      const barH = val === 0 ? 2 : Math.max(4, (Math.abs(val) / span) * plotH);
      const y = isNeg ? zeroY : zeroY - barH;
      const fill = isNeg ? "#e72b3b" : "#4dbd90";
      const milNum = val / 1000000;
      const valText =
        val === 0
          ? "0tr"
          : `${val > 0 ? "+" : "-"}${Math.abs(milNum) >= 10 ? Math.abs(milNum).toFixed(0) : Math.abs(milNum).toFixed(1)}tr`;
      const labelY = isNeg ? Math.min(pad.top + plotH + 14, y + barH + 13) : Math.max(pad.top - 6, y - 6);
      const monthLabelY = height - 12;

      return `
        <g>
          <title>${escapeHtml(d.label)}: Doanh thu gộp ${escapeHtml(formatVND(d.doanhThuGop))} · Chi phí bảo trì ${escapeHtml(formatVND(d.chiPhiBaoTri))} · Doanh thu ròng ${escapeHtml(formatVND(d.doanhThuRong))} · ${d.soHoaDon} hóa đơn</title>
          <rect x="${x}" y="${y}" width="${barW}" height="${barH}" rx="5" fill="${fill}" />
          <text x="${x + barW / 2}" y="${labelY}" text-anchor="middle" font-size="10" font-weight="600" fill="${isNeg ? "#c92130" : "#111827"}">${valText}</text>
          <text x="${x + barW / 2}" y="${monthLabelY}" text-anchor="middle" font-size="11" font-weight="500" fill="#4b5563">${escapeHtml(d.label)}</text>
        </g>
      `;
    })
    .join("");

  return `
    <div style="display:flex;flex-direction:column;gap:10px;">
      <div style="display:flex;flex-wrap:wrap;gap:14px;font-size:0.8rem;color:#4b5563;">
        <span style="display:inline-flex;align-items:center;gap:6px;"><span style="width:10px;height:10px;border-radius:3px;background:#4dbd90;display:inline-block;"></span> Dương / Tăng trưởng</span>
        <span style="display:inline-flex;align-items:center;gap:6px;"><span style="width:10px;height:10px;border-radius:3px;background:#e72b3b;display:inline-block;"></span> Âm / Sụt giảm</span>
      </div>
      <div class="chart-box">
        <svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Biểu đồ doanh thu 12 tháng">
          ${gridLines}
          ${bars}
        </svg>
      </div>
    </div>
  `;
}

export function renderRevenueBreakdownChart(report) {
  const items = [
    { label: "Tiền thuê gốc", value: report.tongTienThue, color: "#1c1c1c" },
    { label: "Phí tài xế", value: report.tongPhiTaiXe, color: "#2563eb" },
    { label: "Phụ phí phát sinh", value: report.tongPhuPhi, color: "#d97706" },
    { label: "Phụ thu uy tín", value: report.tongPhuThuUyTin, color: "#e72b3b" },
    { label: "Cọc giữ (hủy/quá hạn)", value: report.tongCocMat, color: "#4dbd90" },
  ];
  const maxVal = Math.max(...items.map((i) => i.value), 1000000);

  return `
    <div style="display:flex;flex-direction:column;gap:12px;">
      ${items
        .map((item) => {
          const pct = Math.min(100, Math.round((item.value / maxVal) * 100));
          return `
            <div>
              <div style="display:flex;justify-content:space-between;font-size:0.84rem;margin-bottom:5px;">
                <span style="font-weight:500;color:#111827;">${escapeHtml(item.label)}</span>
                <span class="tabular-nums" style="font-weight:600;">${escapeHtml(formatVND(item.value))}</span>
              </div>
              <div style="height:10px;border-radius:999px;background:#f3f4f6;overflow:hidden;">
                <div style="height:100%;width:${pct}%;background:${item.color};border-radius:999px;"></div>
              </div>
            </div>
          `;
        })
        .join("")}
      <div style="display:flex;justify-content:space-between;font-size:0.84rem;padding-top:8px;">
        <span style="color:#4b5563;">Giảm giá Voucher VIP đã trừ</span>
        <span class="tabular-nums" style="font-weight:600;color:#e72b3b;">-${escapeHtml(formatVND(report.tongGiamGia))}</span>
      </div>
    </div>
  `;
}

export function renderUtilizationBars(rows) {
  const top = rows.slice(0, 8);
  return `
    <div style="display:flex;flex-direction:column;gap:11px;">
      ${top
        .map((r) => {
          const barColor = r.tiLeKhaiThac >= 45 ? "#4dbd90" : r.tiLeKhaiThac >= 20 ? "#2563eb" : "#9ca3af";
          return `
            <div>
              <div style="display:flex;justify-content:space-between;gap:10px;font-size:0.84rem;margin-bottom:4px;">
                <span><strong>${escapeHtml(r.bienSo)}</strong> · <span style="color:#4b5563;">${escapeHtml(r.tenLoaiXe)}</span></span>
                <span class="tabular-nums" style="font-weight:600;">${r.tiLeKhaiThac}% (${r.soNgayThue} ngày / ${r.soLuotThue} lượt)</span>
              </div>
              <div style="height:9px;border-radius:999px;background:#f3f4f6;overflow:hidden;">
                <div style="height:100%;width:${Math.max(2, r.tiLeKhaiThac)}%;background:${barColor};border-radius:999px;"></div>
              </div>
            </div>
          `;
        })
        .join("")}
    </div>
  `;
}
