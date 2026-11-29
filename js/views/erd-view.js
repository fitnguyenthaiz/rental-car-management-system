import { escapeHtml } from "../api.js?v=9";

const GROUP_META = [
  { key: "fleet", label: "Đội xe & Bãi đỗ" },
  { key: "customer", label: "Khách hàng & Giao dịch" },
  { key: "hr", label: "Tài xế & Nhân sự" },
  { key: "auth", label: "Tài khoản" },
];

const TABLE_FALLBACK_GROUP = {
  d1_loai_xe: "fleet",
  d2_xe: "fleet",
  d3_phieu_bao_tri: "fleet",
  d11_bai_do: "fleet",
  d4_khach_hang: "customer",
  d5_vi_pham: "customer",
  d8_phieu_dat_xe: "customer",
  d9_hop_dong_thue: "customer",
  d10_hoa_don: "customer",
  d13_voucher: "customer",
  d6_nhan_vien: "hr",
  d7_cham_cong: "hr",
  d12_tai_xe: "hr",
  d14_phan_ca: "hr",
  d15_di_tre: "hr",
  users: "auth",
};

const erdState = {
  filterGroup: "all",
  selectedTable: "",
};

let lastSchemaData = null;

function resolveGroupKey(table) {
  const raw = String(table.group || "").toLowerCase();
  const col = String(table.collection || table.key || "").toLowerCase();
  if (TABLE_FALLBACK_GROUP[col]) return TABLE_FALLBACK_GROUP[col];
  if (raw.includes("fleet") || raw.includes("đội xe") || raw.includes("bãi")) return "fleet";
  if (raw.includes("customer") || raw.includes("khách") || raw.includes("giao dịch")) return "customer";
  if (raw.includes("hr") || raw.includes("driver") || raw.includes("tài xế") || raw.includes("nhân sự")) return "hr";
  if (raw.includes("auth") || raw.includes("tài khoản") || raw.includes("user")) return "auth";
  return "customer";
}

function normalizePkSet(table) {
  const pk = table.pk;
  if (Array.isArray(pk)) return new Set(pk.map(String));
  if (typeof pk === "string" && pk.trim()) {
    return new Set(
      pk
        .split(/[,+]/)
        .map((s) => s.trim())
        .filter(Boolean),
    );
  }
  return new Set();
}

function normalizeFkSet(table, relationships) {
  const set = new Set();
  if (Array.isArray(table.fks)) {
    for (const f of table.fks) {
      if (typeof f === "string") set.add(f);
      else if (f && f.field) set.add(String(f.field));
    }
  }
  const tKey = table.key || table.collection;
  for (const r of relationships) {
    if (r.fromTable === tKey || r.fromTable === table.collection) {
      if (r.fromField) set.add(String(r.fromField));
    }
  }
  return set;
}

function normalizeFields(table, pkSet, fkSet) {
  const out = [];
  const seen = new Set();
  const pushField = (name) => {
    const clean = String(name || "").trim();
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    out.push(clean);
  };
  pkSet.forEach(pushField);
  fkSet.forEach(pushField);
  if (Array.isArray(table.fields)) {
    for (const f of table.fields) {
      pushField(typeof f === "string" ? f : f?.name);
    }
  }
  return out;
}

function findTableMatch(table, name) {
  return table.key === name || table.collection === name;
}

function cleanLabel(str) {
  return String(str || "")
    .replace(/\bD1[0-5]\b_?/g, "")
    .replace(/\bD[1-9]\b_?/g, "")
    .trim();
}

function parseCardinalityEnds(card = "N:1") {
  const parts = String(card).split(":");
  const left = (parts[0] || "N").trim();
  const right = (parts[1] || "1").trim();
  return { left, right };
}

function svgMarkerEndpoint(x, y, dir, kind, stroke, strokeWidth) {
  const s = dir;
  if (kind.includes("N") || kind.includes("n") || kind.includes("*")) {
    return `
      <line x1="${x}" y1="${y}" x2="${x + s * 10}" y2="${y - 6}" stroke="${stroke}" stroke-width="${strokeWidth}" stroke-linecap="round" />
      <line x1="${x}" y1="${y}" x2="${x + s * 10}" y2="${y}" stroke="${stroke}" stroke-width="${strokeWidth}" stroke-linecap="round" />
      <line x1="${x}" y1="${y}" x2="${x + s * 10}" y2="${y + 6}" stroke="${stroke}" stroke-width="${strokeWidth}" stroke-linecap="round" />
      <line x1="${x + s * 10}" y1="${y - 5}" x2="${x + s * 10}" y2="${y + 5}" stroke="${stroke}" stroke-width="${strokeWidth}" stroke-linecap="round" />
    `;
  }
  if (kind.includes("0..1")) {
    return `
      <circle cx="${x + s * 11}" cy="${y}" r="3.5" fill="#f5f5f5" stroke="${stroke}" stroke-width="${strokeWidth}" />
      <line x1="${x + s * 5}" y1="${y - 6}" x2="${x + s * 5}" y2="${y + 6}" stroke="${stroke}" stroke-width="${strokeWidth}" stroke-linecap="round" />
    `;
  }
  return `
    <line x1="${x + s * 5}" y1="${y - 6}" x2="${x + s * 5}" y2="${y + 6}" stroke="${stroke}" stroke-width="${strokeWidth}" stroke-linecap="round" />
    <line x1="${x + s * 9}" y1="${y - 6}" x2="${x + s * 9}" y2="${y + 6}" stroke="${stroke}" stroke-width="${strokeWidth}" stroke-linecap="round" />
  `;
}

function drawErdLines(root, tables, relationships) {
  const stage = root.querySelector(".erd-stage");
  const svg = root.querySelector(".erd-svg-layer");
  if (!stage || !svg) return;

  const stageRect = stage.getBoundingClientRect();
  const width = Math.max(stage.scrollWidth, stageRect.width);
  const height = Math.max(stage.scrollHeight, stageRect.height);
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  svg.setAttribute("width", String(width));
  svg.setAttribute("height", String(height));

  const visibleTables = new Set(
    Array.from(stage.querySelectorAll(".erd-entity-card")).map((el) => el.getAttribute("data-erd-table")),
  );

  const selected = erdState.selectedTable;
  const isTwoColTablet = stageRect.width < 960;
  const parts = [];

  for (const rel of relationships) {
    const fromKey = tables.find((t) => findTableMatch(t, rel.fromTable))?.key || rel.fromTable;
    const toKey = tables.find((t) => findTableMatch(t, rel.toTable))?.key || rel.toTable;
    if (!visibleTables.has(fromKey) || !visibleTables.has(toKey)) continue;

    const fromFieldEl = stage.querySelector(`[data-erd-port="${CSS.escape(`${fromKey}.${rel.fromField}`)}"]`);
    const toFieldEl = stage.querySelector(`[data-erd-port="${CSS.escape(`${toKey}.${rel.toField}`)}"]`);
    const fromCard = stage.querySelector(`.erd-entity-card[data-erd-table="${CSS.escape(fromKey)}"]`);
    const toCard = stage.querySelector(`.erd-entity-card[data-erd-table="${CSS.escape(toKey)}"]`);
    if (!fromCard || !toCard) continue;

    const fRect = (fromFieldEl || fromCard).getBoundingClientRect();
    const tRect = (toFieldEl || toCard).getBoundingClientRect();
    const fCardRect = fromCard.getBoundingClientRect();
    const tCardRect = toCard.getBoundingClientRect();

    const y1 = fRect.top - stageRect.top + fRect.height / 2;
    const y2 = tRect.top - stageRect.top + tRect.height / 2;

    const sameCol = Math.abs(fCardRect.left - tCardRect.left) < 40;
    let x1;
    let x2;
    let d1;
    let d2;
    let pathD;
    let mxRaw;

    if (sameCol) {
      const cardLeft = fCardRect.left - stageRect.left;
      const routeInwardLeft = isTwoColTablet && cardLeft > stageRect.width * 0.4;
      if (routeInwardLeft) {
        x1 = fCardRect.left - stageRect.left;
        x2 = tCardRect.left - stageRect.left;
        d1 = -1;
        d2 = -1;
        const offset = Math.min(24, Math.max(12, x1 - 8));
        const cx1 = Math.max(8, x1 - offset);
        const cx2 = Math.max(8, x2 - offset);
        pathD = `M ${x1} ${y1} C ${cx1} ${y1}, ${cx2} ${y2}, ${x2} ${y2}`;
        mxRaw = Math.min(x1, x2) - offset * 0.72;
      } else {
        x1 = fCardRect.right - stageRect.left;
        x2 = tCardRect.right - stageRect.left;
        d1 = 1;
        d2 = 1;
        const maxRight = Math.max(8, width - 8);
        const desiredOffset = 28 + Math.abs(y1 - y2) * 0.06;
        const cx1 = Math.min(maxRight, x1 + desiredOffset);
        const cx2 = Math.min(maxRight, x2 + desiredOffset);
        pathD = `M ${x1} ${y1} C ${cx1} ${y1}, ${cx2} ${y2}, ${x2} ${y2}`;
        mxRaw = Math.min(maxRight - 22, (cx1 + cx2) / 2);
      }
    } else if (fCardRect.right <= tCardRect.left) {
      x1 = fCardRect.right - stageRect.left;
      x2 = tCardRect.left - stageRect.left;
      d1 = 1;
      d2 = -1;
      const dx = Math.max(24, (x2 - x1) * 0.48);
      pathD = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
      mxRaw = (x1 + x2) / 2;
    } else {
      x1 = fCardRect.left - stageRect.left;
      x2 = tCardRect.right - stageRect.left;
      d1 = -1;
      d2 = 1;
      const dx = Math.max(24, (x1 - x2) * 0.48);
      pathD = `M ${x1} ${y1} C ${x1 - dx} ${y1}, ${x2 + dx} ${y2}, ${x2} ${y2}`;
      mxRaw = (x1 + x2) / 2;
    }

    const isActive = selected && (fromKey === selected || toKey === selected);
    const isMuted = selected && !isActive;
    const stroke = isActive ? (fromKey === selected ? "#e72b3b" : "#116df8") : "#9ca3af";
    const strokeWidth = isActive ? 2.2 : 1.35;
    const opacity = isMuted ? 0.16 : isActive ? 1 : 0.72;

    const { left, right } = parseCardinalityEnds(rel.cardinality);
    const startMark = svgMarkerEndpoint(x1, y1, d1, left, stroke, strokeWidth);
    const endMark = svgMarkerEndpoint(x2, y2, d2, right, stroke, strokeWidth);

    const mx = Math.max(24, Math.min(width - 24, mxRaw));
    const my = (y1 + y2) / 2;
    const badgeHtml = isActive
      ? `
        <rect x="${mx - 20}" y="${my - 9}" width="40" height="18" rx="9" fill="#1c1c1c" />
        <text x="${mx}" y="${my + 3.5}" text-anchor="middle" font-size="10" font-weight="600" fill="#ffffff" font-family="Open Sans, sans-serif">${escapeHtml(rel.cardinality || "N:1")}</text>
      `
      : "";

    parts.push(`
      <g opacity="${opacity}">
        <path d="${pathD}" fill="none" stroke="${stroke}" stroke-width="${strokeWidth}" />
        ${startMark}
        ${endMark}
        ${badgeHtml}
      </g>
    `);
  }

  svg.innerHTML = parts.join("");
}

export function renderErdSection(schemaData) {
  lastSchemaData = schemaData || lastSchemaData;
  const rawTables = Array.isArray(schemaData?.tables) ? schemaData.tables : [];
  const relationships = Array.isArray(schemaData?.relationships) ? schemaData.relationships : [];

  const tables = rawTables.map((t) => {
    const key = t.key || t.collection;
    const pkSet = normalizePkSet(t);
    const fkSet = normalizeFkSet(t, relationships);
    return {
      ...t,
      key,
      groupKey: resolveGroupKey(t),
      pkSet,
      fkSet,
      allFields: normalizeFields(t, pkSet, fkSet),
    };
  });

  if (!tables.length) {
    return `<div class="card empty-state">Không tải được dữ liệu cấu trúc bảng cơ sở dữ liệu.</div>`;
  }

  const visibleTables =
    erdState.filterGroup === "all" ? tables : tables.filter((t) => t.groupKey === erdState.filterGroup);

  const selected = erdState.selectedTable;
  const connectedRels = selected
    ? relationships.filter((r) => {
        const fromT = tables.find((t) => findTableMatch(t, r.fromTable))?.key || r.fromTable;
        const toT = tables.find((t) => findTableMatch(t, r.toTable))?.key || r.toTable;
        return fromT === selected || toT === selected;
      })
    : relationships.filter((r) => {
        const fromT = tables.find((t) => findTableMatch(t, r.fromTable))?.key || r.fromTable;
        const toT = tables.find((t) => findTableMatch(t, r.toTable))?.key || r.toTable;
        return visibleTables.some((t) => t.key === fromT) && visibleTables.some((t) => t.key === toT);
      });

  const relatedSet = new Set();
  if (selected) {
    for (const r of connectedRels) {
      const fromT = tables.find((t) => findTableMatch(t, r.fromTable))?.key || r.fromTable;
      const toT = tables.find((t) => findTableMatch(t, r.toTable))?.key || r.toTable;
      relatedSet.add(fromT);
      relatedSet.add(toT);
    }
  }

  const columnsToShow =
    erdState.filterGroup === "all" ? GROUP_META : GROUP_META.filter((g) => g.key === erdState.filterGroup);

  const columnsHtml = columnsToShow
    .map((col) => {
      const colTables = visibleTables.filter((t) => t.groupKey === col.key);
      if (!colTables.length) return "";
      return `
        <div class="erd-col">
          <div class="erd-col-title">${escapeHtml(col.label)} (${colTables.length})</div>
          ${colTables
            .map((t) => {
              const isSelected = selected === t.key;
              const isRelated = !isSelected && selected && relatedSet.has(t.key);
              const isDimmed = selected && !isSelected && !isRelated;
              const cardCls = isSelected ? "is-selected" : isRelated ? "is-related" : isDimmed ? "is-dimmed" : "";
              const displayTitle = cleanLabel(t.title || t.collection);

              const fieldRows = t.allFields
                .slice(0, 8)
                .map((f) => {
                  const isPk = t.pkSet.has(f);
                  const isFk = t.fkSet.has(f);
                  const rowCls = isPk ? "erd-field-row--pk" : isFk ? "erd-field-row--fk" : "";
                  const tag = isPk
                    ? `<span class="erd-key-tag erd-key-tag--pk">PK</span>`
                    : isFk
                      ? `<span class="erd-key-tag erd-key-tag--fk">FK</span>`
                      : `<span class="erd-key-tag erd-key-tag--attr">ATTR</span>`;
                  return `
                    <div class="erd-field-row ${rowCls}" data-erd-port="${escapeHtml(`${t.key}.${f}`)}">
                      <span class="erd-field-name">${escapeHtml(f)}</span>
                      ${tag}
                    </div>
                  `;
                })
                .join("");

              const cardRels = relationships
                .filter((r) => {
                  const fromT = tables.find((tbl) => findTableMatch(tbl, r.fromTable))?.key || r.fromTable;
                  const toT = tables.find((tbl) => findTableMatch(tbl, r.toTable))?.key || r.toTable;
                  return fromT === t.key || toT === t.key;
                })
                .slice(0, 5)
                .map((r) => {
                  const fromT = tables.find((tbl) => findTableMatch(tbl, r.fromTable));
                  const toT = tables.find((tbl) => findTableMatch(tbl, r.toTable));
                  const fromName = cleanLabel(fromT?.title || r.fromTable);
                  const toName = cleanLabel(toT?.title || r.toTable);
                  const text =
                    (fromT?.key || r.fromTable) === t.key
                      ? `${r.fromField} → ${toName}.${r.toField} (${r.cardinality || "N:1"})`
                      : `${fromName}.${r.fromField} → ${r.toField} (${r.cardinality || "N:1"})`;
                  return `<span class="erd-mobile-rel-pill">${escapeHtml(text)}</span>`;
                })
                .join("");

              return `
                <button type="button" class="erd-entity-card ${cardCls}" data-erd-table="${escapeHtml(t.key)}">
                  <div class="erd-entity-head">
                    <div>
                      <div class="erd-entity-title">${escapeHtml(displayTitle)}</div>
                      <div class="erd-entity-collection">${escapeHtml(t.collection || t.key)}</div>
                    </div>
                    <span class="erd-doc-pill tabular-nums">${Number(t.docCount ?? 0)} dòng</span>
                  </div>
                  <div class="erd-fields-list">
                    ${fieldRows}
                    ${
                      t.allFields.length > 8
                        ? `<div class="field-hint" style="padding-left:4px;">+${t.allFields.length - 8} thuộc tính khác</div>`
                        : ""
                    }
                  </div>
                  ${cardRels ? `<div class="erd-mobile-rels">${cardRels}</div>` : ""}
                </button>
              `;
            })
            .join("")}
        </div>
      `;
    })
    .join("");

  const selectedObj = selected ? tables.find((t) => t.key === selected) : null;
  const relTitle = selectedObj
    ? `Quan hệ khóa ngoại của "${cleanLabel(selectedObj.title || selectedObj.collection)}" (${connectedRels.length})`
    : `Tất cả quan hệ khóa ngoại hiển thị (${connectedRels.length})`;

  const relItemsHtml = connectedRels
    .map((r) => {
      const fromT = tables.find((t) => findTableMatch(t, r.fromTable));
      const toT = tables.find((t) => findTableMatch(t, r.toTable));
      const fromName = cleanLabel(fromT?.title || r.fromTable);
      const toName = cleanLabel(toT?.title || r.toTable);
      return `
        <div class="erd-rel-item">
          <div class="erd-rel-top">
            <span class="erd-rel-path">${escapeHtml(fromName)}.${escapeHtml(r.fromField)} → ${escapeHtml(toName)}.${escapeHtml(r.toField)}</span>
            <span class="badge badge-info">${escapeHtml(r.cardinality || "N:1")}</span>
          </div>
          ${r.description ? `<div class="erd-rel-desc">${escapeHtml(cleanLabel(r.description))}</div>` : ""}
        </div>
      `;
    })
    .join("");

  return `
    <div class="erd-wrap" data-erd-root="1">
      <div class="erd-toolbar">
        <div class="filter-bar">
          <button type="button" class="chip-btn ${erdState.filterGroup === "all" ? "is-active" : ""}" data-erd-filter="all">Tất cả (${tables.length})</button>
          ${GROUP_META.map((g) => {
            const cnt = tables.filter((t) => t.groupKey === g.key).length;
            return `<button type="button" class="chip-btn ${erdState.filterGroup === g.key ? "is-active" : ""}" data-erd-filter="${g.key}">${escapeHtml(g.label)} (${cnt})</button>`;
          }).join("")}
        </div>

        <div class="erd-legend">
          <span class="erd-legend-item"><span class="erd-key-tag erd-key-tag--pk">PK</span> Khóa chính</span>
          <span class="erd-legend-item"><span class="erd-key-tag erd-key-tag--fk">FK</span> Khóa ngoại</span>
          <span class="erd-legend-item">Nhấp vào bảng để soi liên kết</span>
          <a href="/api/schema/compass-model" download="rcms_db_27_11_2026.mdm" class="btn btn-dark btn-sm">Tải file .mdm (Compass)</a>
          ${
            selected
              ? `<button type="button" class="btn btn-outline btn-sm" id="erd-clear-select">Bỏ chọn</button>`
              : ""
          }
        </div>
      </div>

      <div class="erd-canvas-scroll">
        <div class="erd-stage">
          <svg class="erd-svg-layer" aria-hidden="true"></svg>
          <div class="erd-columns" style="grid-template-columns: repeat(${Math.max(1, columnsToShow.length)}, minmax(220px, 1fr));">
            ${columnsHtml}
          </div>
        </div>
      </div>

      <div class="erd-rel-panel">
        <div class="card-header" style="margin-bottom:0;">
          <h3>${escapeHtml(relTitle)}</h3>
          <span class="badge badge-neutral">${tables.length} bảng · ${relationships.length} liên kết</span>
        </div>
        <div class="erd-rel-list">
          ${relItemsHtml || '<div class="empty-state">Chưa có quan hệ khóa ngoại trong nhóm này.</div>'}
        </div>
      </div>
    </div>
  `;
}

export function bindErdEvents(root, schemaData = lastSchemaData) {
  const erdRoot = root.querySelector('[data-erd-root="1"]');
  if (!erdRoot || !schemaData) return;

  const tables = Array.isArray(schemaData?.tables)
    ? schemaData.tables.map((t) => ({ ...t, key: t.key || t.collection }))
    : [];
  const relationships = Array.isArray(schemaData?.relationships) ? schemaData.relationships : [];

  const redraw = () => {
    requestAnimationFrame(() => drawErdLines(erdRoot, tables, relationships));
  };
  redraw();

  const rerenderErd = () => {
    const parent = erdRoot.parentElement;
    if (!parent) return;
    parent.innerHTML = renderErdSection(schemaData);
    bindErdEvents(parent, schemaData);
  };

  erdRoot.querySelectorAll("[data-erd-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      erdState.filterGroup = btn.getAttribute("data-erd-filter") || "all";
      erdState.selectedTable = "";
      rerenderErd();
    });
  });

  erdRoot.querySelectorAll("[data-erd-table]").forEach((card) => {
    card.addEventListener("click", () => {
      const clicked = card.getAttribute("data-erd-table") || "";
      erdState.selectedTable = erdState.selectedTable === clicked ? "" : clicked;
      rerenderErd();
    });
  });

  erdRoot.querySelector("#erd-clear-select")?.addEventListener("click", () => {
    erdState.selectedTable = "";
    rerenderErd();
  });

  if (typeof ResizeObserver !== "undefined") {
    const ro = new ResizeObserver(() => {
      if (!erdRoot.isConnected) {
        ro.disconnect();
        return;
      }
      drawErdLines(erdRoot, tables, relationships);
    });
    const stage = erdRoot.querySelector(".erd-stage");
    if (stage) ro.observe(stage);
  }
}
