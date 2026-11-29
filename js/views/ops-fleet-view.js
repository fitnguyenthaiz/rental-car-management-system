import { api, escapeHtml, formatDate, formatVND, todayDateStr } from "../api.js?v=9";
import { icon } from "../icons.js?v=9";
import { bindPaginationEvents, paginateItems, renderPaginationBar, resetPage, sortRecentFirst } from "../pagination.js?v=9";
import { renderParking50Section } from "./parking-2d.js?v=9";

const fleetFilter = {
  q: "",
  type: "",
  status: "",
};

function resolveCarLabel(state, maXe, fallbackPlate = "") {
  const car = (state.D2_xe || []).find((x) => x.maXe === maXe);
  const loai = car ? (state.D1_loaiXe || []).find((t) => t.maLoaiXe === car.maLoaiXe) : null;
  const plate = car?.bienSo || fallbackPlate;
  if (loai && plate) return `${loai.tenLoaiXe} · ${plate}`;
  return loai?.tenLoaiXe || plate || "Xe thuê";
}

function resolveCustomerName(state, maKH) {
  return (state.D4_khachHang || []).find((k) => k.maKH === maKH)?.hoTen || "Khách hàng";
}

export function renderOpsFleetView(state, ctx, subPage = "fleet") {
  const role = ctx.user?.role || "guest";

  if (subPage === "parking") {
    const bai = state.D11_baiDo || { tenBai: "", diaChi: "", sucChua: 50, tramSac: "Có" };
    const canUpdateParking = ["staff", "admin"].includes(role);
    return `
      ${renderParking50Section(state, ctx.selectedBay || 1)}
      <div class="card">
        <div class="card-header">
          <div>
            <h3>${canUpdateParking ? "Cập nhật thông tin Bãi đỗ" : "Thông tin Bãi đỗ trung tâm"}</h3>
            <p class="card-muted-desc">Quản lý thông tin và sức chứa bãi đỗ trung tâm.</p>
          </div>
        </div>
        ${
          canUpdateParking
            ? `
              <form id="parking-update-form" class="form-grid">
                <div class="field"><label for="pk-name">Tên bãi đỗ</label><input id="pk-name" class="input" value="${escapeHtml(bai.tenBai)}" required  name="pk-name"/></div>
                <div class="field"><label for="pk-addr">Địa chỉ</label><input id="pk-addr" class="input" value="${escapeHtml(bai.diaChi)}" required  name="pk-addr"/></div>
                <div class="field"><label for="pk-cap">Sức chứa</label><input id="pk-cap" type="number" class="input" value="${bai.sucChua}" min="1" required  name="pk-cap"/></div>
                <div class="field">
                  <label for="pk-ev">Trạm sạc điện</label>
                  <select id="pk-ev" class="select" name="pk-ev">
                    <option value="Có" ${bai.tramSac === "Có" ? "selected" : ""}>Có</option>
                    <option value="Không" ${bai.tramSac === "Không" ? "selected" : ""}>Không</option>
                  </select>
                </div>
                <div class="field-span-2" style="display:flex;justify-content:flex-end;">
                  <button type="submit" class="btn btn-dark btn-sm">Lưu thông tin bãi đỗ</button>
                </div>
              </form>
            `
            : `
              <div class="summary-box">
                <div class="summary-row"><span>Tên bãi đỗ</span><strong>${escapeHtml(bai.tenBai)}</strong></div>
                <div class="summary-row"><span>Địa chỉ</span><strong>${escapeHtml(bai.diaChi)}</strong></div>
                <div class="summary-row"><span>Sức chứa</span><strong class="tabular-nums">${bai.sucChua} vị trí</strong></div>
                <div class="summary-row"><span>Trạm sạc điện</span><span class="badge badge-info">${escapeHtml(bai.tramSac)}</span></div>
              </div>
            `
        }
      </div>
    `;
  }

  const canEditCars = ["staff", "admin"].includes(role);
  const canEditTypes = ["manager", "admin"].includes(role);
  const canCompleteMaint = ["tech", "admin"].includes(role);
  const canRunPeriodic = ["manager", "admin"].includes(role);

  const filteredCars = (state.D2_xe || []).filter((car) => {
    const kw = fleetFilter.q.trim().toLowerCase();
    const loai = (state.D1_loaiXe || []).find((t) => t.maLoaiXe === car.maLoaiXe);
    if (
      kw &&
      !car.maXe.toLowerCase().includes(kw) &&
      !car.bienSo.toLowerCase().includes(kw) &&
      !(loai?.tenLoaiXe || "").toLowerCase().includes(kw)
    ) {
      return false;
    }
    if (fleetFilter.type && car.maLoaiXe !== fleetFilter.type) return false;
    if (fleetFilter.status && car.trangThai !== fleetFilter.status) return false;
    return true;
  });

  const sortedMaint = sortRecentFirst(state.D3_phieuBaoTri || [], {
    dateField: "ngayYeuCau",
    idField: "maPhieuBT",
  });
  const pgMaint = paginateItems(sortedMaint, "ops-maint");

  const sortedCars = sortRecentFirst(filteredCars, { idField: "maXe" });
  const pgCars = paginateItems(sortedCars, "ops-cars");

  const sortedTypes = sortRecentFirst(state.D1_loaiXe || [], { idField: "maLoaiXe" });
  const pgTypes = paginateItems(sortedTypes, "ops-car-types");

  const openTickets = (state.D3_phieuBaoTri || []).filter((t) => t.trangThai === "Đang mở");

  return `
    ${
      role === "tech"
        ? `
      <div class="callout callout-info">
        ${icon("wrench", "svg-icon--sm")}
        <div><strong>Bộ phận Kỹ thuật:</strong> Tiếp nhận yêu cầu bảo trì và cập nhật ngày hoàn thành, nội dung đã làm &amp; chi phí để đưa xe về trạng thái Sẵn sàng.</div>
      </div>`
        : ""
    }

    <div class="card">
      <div class="card-header">
        <div>
          <h2>Phiếu bảo trì &amp; sửa chữa</h2>
          <p class="card-muted-desc">Khi hoàn tất bảo trì, xe tự chuyển Sẵn sàng và cập nhật mốc ngày/km bảo trì mới.</p>
        </div>
        <div style="display:flex;gap:8px;align-items:center;">
          <span class="badge badge-warning">${openTickets.length} phiếu đang mở</span>
          ${canRunPeriodic ? `<button type="button" class="btn btn-dark btn-sm" id="btn-run-maint-scan">${icon("play", "svg-icon--sm")} Quét bảo trì định kỳ</button>` : ""}
        </div>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Xe bảo trì</th><th>Lý do</th><th>Nội dung yêu cầu</th><th>Ngày YC</th><th>Trạng thái / Chi phí</th><th>Xử lý</th></tr></thead>
          <tbody>
            ${pgMaint.items
              .map(
                (t) => `
                  <tr>
                    <td><strong>${escapeHtml(resolveCarLabel(state, t.maXe, t.bienSo))}</strong><br><span class="field-hint">${escapeHtml(t.maPhieuBT)}</span></td>
                    <td><span class="badge ${t.liDo === "Hư hỏng" ? "badge-danger" : "badge-info"}">${escapeHtml(t.liDo)}</span></td>
                    <td>${escapeHtml(t.noiDungYeuCau)}${t.noiDungDaLam ? `<br><span class="field-hint">Đã làm: ${escapeHtml(t.noiDungDaLam)}</span>` : ""}</td>
                    <td class="tabular-nums">${formatDate(t.ngayYeuCau)}</td>
                    <td>
                      <span class="badge ${t.trangThai === "Hoàn tất" ? "badge-success" : "badge-warning"}">${escapeHtml(t.trangThai)}</span>
                      <div class="field-hint tabular-nums">${t.trangThai === "Hoàn tất" ? formatVND(t.chiPhi) : "Chưa chốt"}</div>
                    </td>
                    <td>
                      ${
                        t.trangThai === "Đang mở" && canCompleteMaint
                          ? `<button type="button" class="btn btn-primary btn-sm" data-complete-bt="${escapeHtml(t.maPhieuBT)}">Hoàn tất</button>`
                          : `<span class="field-hint">${t.ngayHoanThanh ? formatDate(t.ngayHoanThanh) : "Chỉ BPKT cập nhật"}</span>`
                      }
                    </td>
                  </tr>
                `,
              )
              .join("")}
          </tbody>
        </table>
      </div>
      ${renderPaginationBar("ops-maint", pgMaint)}
    </div>

    <div class="card">
      <div class="card-header">
        <div>
          <h3>Đội xe &amp; Tra cứu lịch sử</h3>
          <p class="card-muted-desc">Mỗi xe được gán một vị trí theo sức chứa bãi để hiển thị trên sơ đồ 3D/2D.</p>
        </div>
        ${canEditCars ? `<button type="button" class="btn btn-primary btn-sm" id="btn-add-car">${icon("plus", "svg-icon--sm")} Thêm xe mới</button>` : ""}
      </div>

      <form id="car-lookup-form" class="form-grid-3" style="margin-bottom:14px;">
        <div class="field"><label for="lk-q">Tên xe hoặc Biển số</label><input id="lk-q" class="input" value="${escapeHtml(fleetFilter.q)}" placeholder="VinFast, 51K-..."  name="lk-q"/></div>
        <div class="field">
          <label for="lk-type">Loại xe</label>
          <select id="lk-type" class="select" name="lk-type">
            <option value="">Tất cả loại xe</option>
            ${(state.D1_loaiXe || []).map((t) => `<option value="${t.maLoaiXe}" ${fleetFilter.type === t.maLoaiXe ? "selected" : ""}>${escapeHtml(t.tenLoaiXe)}</option>`).join("")}
          </select>
        </div>
        <div class="field">
          <label for="lk-status">Trạng thái xe</label>
          <div style="display:flex;gap:8px;">
            <select id="lk-status" class="select" name="lk-status">
              <option value="">Tất cả trạng thái</option>
              ${["Sẵn sàng", "Đang thuê", "Chờ bảo trì", "Đang bảo trì"].map((s) => `<option value="${s}" ${fleetFilter.status === s ? "selected" : ""}>${s}</option>`).join("")}
            </select>
            <button type="submit" class="btn btn-dark btn-sm">Lọc</button>
          </div>
        </div>
      </form>

      <div class="table-wrap">
        <table>
          <thead><tr><th>Vị trí bãi</th><th>Biển số</th><th>Loại xe</th><th>Màu / Năm</th><th>Km / NL</th><th>Trạng thái</th><th>Thao tác</th></tr></thead>
          <tbody>
            ${pgCars.items
              .map((c) => {
                const loai = (state.D1_loaiXe || []).find((l) => l.maLoaiXe === c.maLoaiXe);
                const cls = c.trangThai === "Sẵn sàng" ? "badge-success" : c.trangThai === "Đang thuê" ? "badge-info" : c.trangThai === "Chờ bảo trì" ? "badge-warning" : "badge-danger";
                return `
                  <tr>
                    <td><strong>Ô #${String(c.viTriO || 1).padStart(2, "0")}</strong></td>
                    <td><strong>${escapeHtml(c.bienSo)}</strong></td>
                    <td>${escapeHtml(loai?.tenLoaiXe || "Xe thuê")}</td>
                    <td>${escapeHtml(c.mau)} · ${c.namSanXuat}</td>
                    <td class="tabular-nums">${c.soKm.toLocaleString("vi-VN")} km<br><span class="field-hint">${c.mucNhienLieu}%</span></td>
                    <td><span class="badge ${cls}">${escapeHtml(c.trangThai)}</span></td>
                    <td>
                      <div style="display:flex;gap:6px;flex-wrap:wrap;">
                        <button type="button" class="btn btn-outline btn-sm" data-car-hist="${escapeHtml(c.maXe)}">Lịch sử</button>
                        ${canEditCars ? `<button type="button" class="btn btn-outline btn-sm" data-edit-car="${escapeHtml(c.maXe)}">Sửa</button><button type="button" class="btn btn-danger-outline btn-sm" data-del-car="${escapeHtml(c.maXe)}">Xóa</button>` : ""}
                      </div>
                    </td>
                  </tr>
                `;
              })
              .join("")}
          </tbody>
        </table>
      </div>
      ${renderPaginationBar("ops-cars", pgCars)}
    </div>

    ${
      state.D1_loaiXe?.length
        ? `
      <div class="card">
        <div class="card-header">
          <h3>Danh mục Loại xe &amp; Biểu giá</h3>
          ${canEditTypes ? `<button type="button" class="btn btn-outline btn-sm" id="btn-add-type">${icon("plus", "svg-icon--sm")} Thêm loại xe</button>` : ""}
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Hãng</th><th>Tên loại xe</th><th>Nhiên liệu</th><th>Giá ngày</th><th>Trần cọc (≤90%)</th><th>Phí tài xế</th>${canEditTypes ? "<th>Sửa</th>" : ""}</tr></thead>
            <tbody>
              ${pgTypes.items
                .map(
                  (t) => `
                    <tr>
                      <td><strong>${escapeHtml(t.hang)}</strong></td>
                      <td>${escapeHtml(t.tenLoaiXe)} (${t.soCho} chỗ)</td>
                      <td>${escapeHtml(t.nhienLieu)}</td>
                      <td class="tabular-nums"><strong>${formatVND(t.giaThueNgay)}</strong></td>
                      <td class="tabular-nums">${formatVND(t.tienCoc)}</td>
                      <td class="tabular-nums">${formatVND(t.phiTaiXeNgay)}</td>
                      ${canEditTypes ? `<td><button type="button" class="btn btn-outline btn-sm" data-edit-type="${escapeHtml(t.maLoaiXe)}">Chỉnh giá</button></td>` : ""}
                    </tr>
                  `,
                )
                .join("")}
            </tbody>
          </table>
        </div>
        ${renderPaginationBar("ops-car-types", pgTypes)}
      </div>`
        : ""
    }
  `;
}

export function bindOpsFleetEvents(root, state, ctx) {
  bindPaginationEvents(root, () => ctx.rerender());

  root.querySelectorAll("[data-bay-pick]").forEach((btn) => {
    btn.addEventListener("click", () => ctx.setSelectedBay(Number(btn.getAttribute("data-bay-pick"))));
  });
  root.querySelector("#bay-jump-select")?.addEventListener("change", (e) => ctx.setSelectedBay(Number(e.target.value)));

  root.querySelector("#parking-update-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const res = await api.updateParking({
      tenBai: root.querySelector("#pk-name").value,
      diaChi: root.querySelector("#pk-addr").value,
      sucChua: Number(root.querySelector("#pk-cap").value),
      tramSac: root.querySelector("#pk-ev").value,
    });
    ctx.toast(res.ok ? res.message : res.reason, res.ok ? "success" : "error");
    if (res.ok) await ctx.refreshState();
  });

  root.querySelector("#car-lookup-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    fleetFilter.q = root.querySelector("#lk-q").value;
    fleetFilter.type = root.querySelector("#lk-type").value;
    fleetFilter.status = root.querySelector("#lk-status").value;
    resetPage("ops-cars");
    ctx.rerender();
  });

  root.querySelector("#btn-run-maint-scan")?.addEventListener("click", async () => {
    const res = await api.runBatch("141");
    ctx.toast(res.ok ? res.message : res.reason, res.ok ? "success" : "error");
    await ctx.refreshState();
  });

  root.querySelectorAll("[data-complete-bt]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const maPhieuBT = btn.getAttribute("data-complete-bt");
      const ticket = (state.D3_phieuBaoTri || []).find((t) => t.maPhieuBT === maPhieuBT);
      const carLabel = ticket ? resolveCarLabel(state, ticket.maXe, ticket.bienSo) : maPhieuBT;
      ctx.openModal(`
        <div class="modal-header">
          <h2>Hoàn tất bảo trì · ${escapeHtml(carLabel)}</h2>
          <button type="button" class="modal-close" id="bt-close" aria-label="Đóng hộp thoại">${icon("x", "svg-icon--sm")}</button>
        </div>
        <form id="bt-form" class="form-grid">
          <div class="field"><label for="bt-date">Ngày hoàn thành</label><input id="bt-date" type="date" class="input" value="${todayDateStr()}" required  name="bt-date"/></div>
          <div class="field"><label for="bt-cost">Chi phí bảo trì (VNĐ)</label><input id="bt-cost" type="number" class="input" value="1200000" min="0" required  name="bt-cost"/></div>
          <div class="field field-span-2"><label for="bt-note">Nội dung đã thực hiện</label><textarea id="bt-note" class="textarea" required name="bt-note">Đã bảo dưỡng, kiểm tra an toàn và thử xe đạt chuẩn.</textarea></div>
          <div class="field field-span-2" style="display:flex;justify-content:flex-end;gap:10px;">
            <button type="button" class="btn btn-outline" id="bt-cancel">Đóng</button>
            <button type="submit" class="btn btn-primary">Xác nhận hoàn tất</button>
          </div>
        </form>
      `);
      document.getElementById("bt-close")?.addEventListener("click", ctx.closeModal);
      document.getElementById("bt-cancel")?.addEventListener("click", ctx.closeModal);
      document.getElementById("bt-form")?.addEventListener("submit", async (e) => {
        e.preventDefault();
        const res = await api.completeMaintenance({
          maPhieuBT,
          ngayHoanThanh: document.getElementById("bt-date").value,
          noiDungDaLam: document.getElementById("bt-note").value,
          chiPhi: Number(document.getElementById("bt-cost").value),
        });
        ctx.toast(res.ok ? res.message : res.reason, res.ok ? "success" : "error");
        if (res.ok) {
          ctx.closeModal();
          await ctx.refreshState();
        }
      });
    });
  });

  root.querySelectorAll("[data-car-hist]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const maXe = btn.getAttribute("data-car-hist");
      const carLabel = resolveCarLabel(state, maXe);
      const contracts = (state.D9_hopDongThue || []).filter((h) => h.maXe === maXe);
      const maints = (state.D3_phieuBaoTri || []).filter((t) => t.maXe === maXe);
      ctx.openModal(`
        <div class="modal-header">
          <div><h2>Lịch sử xe ${escapeHtml(carLabel)}</h2><p class="card-muted-desc">${contracts.length} hợp đồng · ${maints.length} phiếu bảo trì</p></div>
          <button type="button" class="modal-close" id="ch-close" aria-label="Đóng hộp thoại">${icon("x", "svg-icon--sm")}</button>
        </div>
        <div style="display:flex;flex-direction:column;gap:12px;">
          ${contracts.map((h) => `<div class="summary-row"><span>${escapeHtml(resolveCustomerName(state, h.maKH))} (${escapeHtml(h.hinhThucThue)})</span><span>${escapeHtml(h.trangThai)}</span></div>`).join("") || '<p class="field-hint">Chưa có hợp đồng.</p>'}
          <div style="height:8px;"></div>
          ${maints.map((t) => `<div class="summary-row"><span>${escapeHtml(t.liDo)} · ${escapeHtml(t.noiDungYeuCau)}</span><span>${escapeHtml(t.trangThai)} (${formatVND(t.chiPhi)})</span></div>`).join("") || '<p class="field-hint">Chưa có bảo trì.</p>'}
        </div>
      `);
      document.getElementById("ch-close")?.addEventListener("click", ctx.closeModal);
    });
  });

  const openCarModal = (car = null) => {
    ctx.openModal(`
      <div class="modal-header">
        <h2>${car ? `Sửa hồ sơ xe ${escapeHtml(car.bienSo)}` : "Thêm xe mới vào đội xe"}</h2>
        <button type="button" class="modal-close" id="cm-close" aria-label="Đóng hộp thoại">${icon("x", "svg-icon--sm")}</button>
      </div>
      <form id="cm-form" class="form-grid">
        <div class="field"><label for="cm-plate">Biển số</label><input id="cm-plate" class="input" value="${escapeHtml(car?.bienSo || "")}" placeholder="51K-999.00" required  name="cm-plate"/></div>
        <div class="field">
          <label for="cm-type">Loại xe</label>
          <select id="cm-type" class="select" name="cm-type">${(state.D1_loaiXe || []).map((t) => `<option value="${t.maLoaiXe}" ${car?.maLoaiXe === t.maLoaiXe ? "selected" : ""}>${escapeHtml(t.tenLoaiXe)}</option>`).join("")}</select>
        </div>
        <div class="field"><label for="cm-color">Màu sắc</label><input id="cm-color" class="input" value="${escapeHtml(car?.mau || "Trắng")}"  name="cm-color"/></div>
        <div class="field"><label for="cm-year">Năm sản xuất</label><input id="cm-year" type="number" class="input" value="${car?.namSanXuat || 2025}"  name="cm-year"/></div>
        <div class="field"><label for="cm-km">Số km</label><input id="cm-km" type="number" class="input" value="${car?.soKm ?? 0}" min="0" required  name="cm-km"/></div>
        <div class="field"><label for="cm-fuel">Pin / Nhiên liệu (%)</label><input id="cm-fuel" type="number" class="input" value="${car?.mucNhienLieu ?? 95}" min="0" max="100" required  name="cm-fuel"/></div>
        <div class="field field-span-2" style="display:flex;justify-content:flex-end;gap:10px;">
          <button type="button" class="btn btn-outline" id="cm-cancel">Đóng</button>
          <button type="submit" class="btn btn-primary">Lưu xe</button>
        </div>
      </form>
    `);
    document.getElementById("cm-close")?.addEventListener("click", ctx.closeModal);
    document.getElementById("cm-cancel")?.addEventListener("click", ctx.closeModal);
    document.getElementById("cm-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const res = await api.upsertCar({
        maXe: car?.maXe || "",
        bienSo: document.getElementById("cm-plate").value,
        maLoaiXe: document.getElementById("cm-type").value,
        mau: document.getElementById("cm-color").value,
        namSanXuat: Number(document.getElementById("cm-year").value),
        soKm: Number(document.getElementById("cm-km").value),
        mucNhienLieu: Number(document.getElementById("cm-fuel").value),
      });
      ctx.toast(res.ok ? res.message : res.reason, res.ok ? "success" : "error");
      if (res.ok) {
        ctx.closeModal();
        await ctx.refreshState();
      }
    });
  };

  root.querySelector("#btn-add-car")?.addEventListener("click", () => openCarModal(null));
  root.querySelectorAll("[data-edit-car]").forEach((btn) => {
    btn.addEventListener("click", () => openCarModal((state.D2_xe || []).find((x) => x.maXe === btn.getAttribute("data-edit-car"))));
  });
  root.querySelectorAll("[data-del-car]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const maXe = btn.getAttribute("data-del-car");
      if (!window.confirm(`Xóa hồ sơ xe ${maXe}? Xe có lịch sử hoặc giao dịch liên quan sẽ được máy chủ kiểm tra trước khi xóa.`)) return;
      const res = await api.upsertCar({ action: "delete", maXe });
      ctx.toast(res.ok ? res.message : res.reason, res.ok ? "success" : "error");
      if (res.ok) await ctx.refreshState();
    });
  });

  const openTypeModal = (t = null) => {
    ctx.openModal(`
      <div class="modal-header">
        <h2>${t ? `Chỉnh giá ${escapeHtml(t.tenLoaiXe)}` : "Thêm loại xe mới"}</h2>
        <button type="button" class="modal-close" id="tm-close" aria-label="Đóng hộp thoại">${icon("x", "svg-icon--sm")}</button>
      </div>
      <form id="tm-form" class="form-grid">
        <div class="field"><label for="tm-name">Tên loại xe</label><input id="tm-name" class="input" value="${escapeHtml(t?.tenLoaiXe || "")}" required  name="tm-name"/></div>
        <div class="field"><label for="tm-brand">Hãng</label><input id="tm-brand" class="input" value="${escapeHtml(t?.hang || "Toyota")}" required  name="tm-brand"/></div>
        <div class="field"><label for="tm-fuel">Nhiên liệu</label><select id="tm-fuel" class="select" name="tm-fuel"><option value="Xăng" ${t?.nhienLieu === "Xăng" ? "selected" : ""}>Xăng</option><option value="Điện" ${t?.nhienLieu === "Điện" ? "selected" : ""}>Điện</option></select></div>
        <div class="field"><label for="tm-seats">Số chỗ</label><input id="tm-seats" type="number" class="input" value="${t?.soCho || 4}" required  name="tm-seats"/></div>
        <div class="field"><label for="tm-price">Giá thuê ngày (VNĐ)</label><input id="tm-price" type="number" class="input" value="${t?.giaThueNgay || 800000}" required  name="tm-price"/></div>
        <div class="field"><label for="tm-dep">Tiền cọc (≤ 90% giá ngày)</label><input id="tm-dep" type="number" class="input" value="${t?.tienCoc || 700000}" required  name="tm-dep"/></div>
        <div class="field"><label for="tm-ppg">Phụ phí quá giờ</label><input id="tm-ppg" type="number" class="input" value="${t?.phuPhiQuaGio || 80000}" required  name="tm-ppg"/></div>
        <div class="field"><label for="tm-ppnl">Phụ phí thiếu 10% NL</label><input id="tm-ppnl" type="number" class="input" value="${t?.phuPhiThieuNhienLieu || 70000}" required  name="tm-ppnl"/></div>
        <div class="field"><label for="tm-tx">Phí tài xế / ngày</label><input id="tm-tx" type="number" class="input" value="${t?.phiTaiXeNgay || 500000}" required  name="tm-tx"/></div>
        <div class="field"><label for="tm-cfg">Cấu hình động cơ</label><input id="tm-cfg" class="input" value="${escapeHtml(t?.cauHinh || "")}"  name="tm-cfg"/></div>
        <div class="field field-span-2" style="display:flex;justify-content:flex-end;gap:10px;">
          <button type="button" class="btn btn-outline" id="tm-cancel">Đóng</button>
          <button type="submit" class="btn btn-primary">Lưu biểu giá</button>
        </div>
      </form>
    `);
    document.getElementById("tm-close")?.addEventListener("click", ctx.closeModal);
    document.getElementById("tm-cancel")?.addEventListener("click", ctx.closeModal);
    document.getElementById("tm-form")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const res = await api.upsertCarType({
        maLoaiXe: t?.maLoaiXe || "",
        tenLoaiXe: document.getElementById("tm-name").value,
        hang: document.getElementById("tm-brand").value,
        nhienLieu: document.getElementById("tm-fuel").value,
        soCho: Number(document.getElementById("tm-seats").value),
        giaThueNgay: Number(document.getElementById("tm-price").value),
        tienCoc: Number(document.getElementById("tm-dep").value),
        phuPhiQuaGio: Number(document.getElementById("tm-ppg").value),
        phuPhiThieuNhienLieu: Number(document.getElementById("tm-ppnl").value),
        phiTaiXeNgay: Number(document.getElementById("tm-tx").value),
        cauHinh: document.getElementById("tm-cfg").value,
      });
      ctx.toast(res.ok ? res.message : res.reason, res.ok ? "success" : "error");
      if (res.ok) {
        ctx.closeModal();
        await ctx.refreshState();
      }
    });
  };
  root.querySelector("#btn-add-type")?.addEventListener("click", () => openTypeModal(null));
  root.querySelectorAll("[data-edit-type]").forEach((btn) => {
    btn.addEventListener("click", () => openTypeModal((state.D1_loaiXe || []).find((t) => t.maLoaiXe === btn.getAttribute("data-edit-type"))));
  });
}
