import {
  addDaysDateStr,
  addNotification,
  intervalsOverlap,
  nextId,
  nowIsoLocal,
  roundUpDays,
  roundUpHours,
  todayDateStr,
} from "./store.js";

// Bộ mô phỏng nghiệp vụ dùng cho kiểm thử; ứng dụng live gọi backend Rust qua api.js.


export function process11_upsertOrDeleteCar(state, payload) {
  const { action = "save", maXe = "", bienSo = "", maLoaiXe = "", mau = "", namSanXuat, soKm, mucNhienLieu } = payload;
  const cleanPlate = String(bienSo).trim().toUpperCase();

  if (action === "delete") {
    const idx = state.D2_xe.findIndex((x) => x.maXe === maXe);
    if (idx === -1) return { ok: false, reason: "Không tìm thấy Mã xe trong D2." };
    const car = state.D2_xe[idx];
    if (car.trangThai === "Đang thuê" || car.trangThai === "Đang bảo trì") {
      return { ok: false, reason: `Không thể xóa xe đang ở trạng thái "${car.trangThai}".` };
    }
    state.D2_xe.splice(idx, 1);
    return { ok: true, maXe, message: `Đã xóa xe ${car.bienSo} (${maXe}).` };
  }

  const typeExists = state.D1_loaiXe.some((t) => t.maLoaiXe === maLoaiXe);
  const kmNum = Number(soKm);
  const fuelNum = Number(mucNhienLieu);
  const yearNum = Number(namSanXuat) || new Date().getFullYear();

  if (!cleanPlate || !typeExists || !Number.isFinite(kmNum) || kmNum < 0 || !Number.isFinite(fuelNum) || fuelNum < 0 || fuelNum > 100) {
    return { ok: false, reason: "Thông tin kỹ thuật không hợp lệ (Loại xe, Biển số, Km >= 0, Pin/nhiên liệu 0–100%)." };
  }

  if (!maXe) {
    if (state.D2_xe.some((x) => x.bienSo.toUpperCase() === cleanPlate)) {
      return { ok: false, reason: `Biển số ${cleanPlate} đã tồn tại trong D2.` };
    }
    const newId = nextId("XE", state.D2_xe, "maXe");
    state.D2_xe.push({
      maXe: newId,
      bienSo: cleanPlate,
      maLoaiXe,
      mau: String(mau || "Trắng").trim(),
      namSanXuat: yearNum,
      soKm: kmNum,
      mucNhienLieu: fuelNum,
      trangThai: "Sẵn sàng",
      ngayBaoTriGanNhat: todayDateStr(),
      kmBaoTriGanNhat: kmNum,
    });
    return { ok: true, maXe: newId, message: `Đã thêm xe mới ${cleanPlate} (${newId}) — Sẵn sàng.` };
  }

  const car = state.D2_xe.find((x) => x.maXe === maXe);
  if (!car) return { ok: false, reason: "Không tìm thấy Mã xe để cập nhật." };
  if (state.D2_xe.some((x) => x.maXe !== maXe && x.bienSo.toUpperCase() === cleanPlate)) {
    return { ok: false, reason: `Biển số ${cleanPlate} trùng với xe khác trong đội xe.` };
  }
  car.bienSo = cleanPlate;
  car.maLoaiXe = maLoaiXe;
  car.mau = String(mau || car.mau).trim();
  car.namSanXuat = yearNum;
  car.soKm = kmNum;
  car.mucNhienLieu = fuelNum;
  return { ok: true, maXe, message: `Đã cập nhật hồ sơ xe ${cleanPlate}.` };
}

export function process12_upsertOrDeleteCarType(state, payload) {
  const {
    action = "save",
    maLoaiXe = "",
    tenLoaiXe = "",
    nhienLieu = "Xăng",
    hang = "",
    soCho = 4,
    cauHinh = "",
    giaThueNgay,
    phuPhiQuaGio,
    phuPhiThieuNhienLieu,
    phiTaiXeNgay,
    tienCoc,
    image = "/assets/images/car-vios.jpg",
  } = payload;

  if (action === "delete") {
    const idx = state.D1_loaiXe.findIndex((t) => t.maLoaiXe === maLoaiXe);
    if (idx === -1) return { ok: false, reason: "Không tìm thấy loại xe trong D1." };
    state.D1_loaiXe.splice(idx, 1);
    return { ok: true, maLoaiXe, message: `Đã xóa loại xe ${maLoaiXe}.` };
  }

  const cleanName = String(tenLoaiXe).trim();
  const gia = Number(giaThueNgay);
  const ppGio = Number(phuPhiQuaGio);
  const ppNL = Number(phuPhiThieuNhienLieu);
  const phiTX = Number(phiTaiXeNgay);
  const coc = Number(tienCoc);

  if (!cleanName || !["Điện", "Xăng"].includes(nhienLieu) || !(gia > 0) || ppGio < 0 || ppNL < 0 || phiTX < 0) {
    return { ok: false, reason: "Thông số loại xe hoặc biểu giá không hợp lệ." };
  }
  if (coc < 0 || coc > 0.9 * gia) {
    return {
      ok: false,
      reason: `Tiền cọc phải từ 0₫ đến tối đa 90% giá thuê theo ngày (tối đa ${Math.floor(0.9 * gia).toLocaleString("vi-VN")}₫).`,
    };
  }

  if (!maLoaiXe) {
    if (state.D1_loaiXe.some((t) => t.tenLoaiXe.toLowerCase() === cleanName.toLowerCase())) {
      return { ok: false, reason: `Tên loại xe "${cleanName}" đã tồn tại trong D1.` };
    }
    const newId = nextId("LX", state.D1_loaiXe, "maLoaiXe");
    state.D1_loaiXe.push({
      maLoaiXe: newId,
      tenLoaiXe: cleanName,
      nhienLieu,
      hang: String(hang || "Khác").trim(),
      soCho: Number(soCho) || 4,
      cauHinh: String(cauHinh || "").trim(),
      giaThueNgay: gia,
      phuPhiQuaGio: ppGio,
      phuPhiThieuNhienLieu: ppNL,
      phiTaiXeNgay: phiTX,
      tienCoc: coc,
      image,
    });
    return { ok: true, maLoaiXe: newId, message: `Đã thêm loại xe ${cleanName} (${newId}).` };
  }

  const carType = state.D1_loaiXe.find((t) => t.maLoaiXe === maLoaiXe);
  if (!carType) return { ok: false, reason: "Không tìm thấy Mã loại xe trong D1." };
  if (state.D1_loaiXe.some((t) => t.maLoaiXe !== maLoaiXe && t.tenLoaiXe.toLowerCase() === cleanName.toLowerCase())) {
    return { ok: false, reason: `Tên loại xe "${cleanName}" bị trùng với loại xe khác.` };
  }
  Object.assign(carType, {
    tenLoaiXe: cleanName,
    nhienLieu,
    hang: String(hang || carType.hang).trim(),
    soCho: Number(soCho) || carType.soCho,
    cauHinh: String(cauHinh || carType.cauHinh).trim(),
    giaThueNgay: gia,
    phuPhiQuaGio: ppGio,
    phuPhiThieuNhienLieu: ppNL,
    phiTaiXeNgay: phiTX,
    tienCoc: coc,
  });
  return { ok: true, maLoaiXe, message: `Đã cập nhật biểu giá ${cleanName} (áp dụng cho các lượt đặt mới).` };
}

export function process13_lookupCarHistory(state, { query = "", maLoaiXe = "", trangThai = "" } = {}) {
  const q = String(query).trim().toLowerCase();
  const matched = state.D2_xe.filter((car) => {
    if (q) {
      return car.maXe.toLowerCase().includes(q) || car.bienSo.toLowerCase().includes(q);
    }
    if (maLoaiXe && car.maLoaiXe !== maLoaiXe) return false;
    if (trangThai && car.trangThai !== trangThai) return false;
    return true;
  });

  return matched.map((car) => {
    const loai = state.D1_loaiXe.find((t) => t.maLoaiXe === car.maLoaiXe);
    const contracts = state.D9_hopDongThue
      .filter((hd) => hd.maXe === car.maXe)
      .map((hd) => ({
        maHD: hd.maHD,
        hinhThucThue: hd.hinhThucThue,
        thoiGianGiao: hd.thoiGianGiao || hd.thoiGianNhanDuKien,
        thoiGianTra: hd.thoiGianTra || hd.thoiGianTraDuKien,
        trangThai: hd.trangThai,
      }));
    const maintenances = state.D3_phieuBaoTri
      .filter((bt) => bt.maXe === car.maXe)
      .map((bt) => ({
        maPhieuBT: bt.maPhieuBT,
        ngayHoanThanh: bt.ngayHoanThanh || "Đang mở",
        noiDungDaLam: bt.noiDungDaLam || bt.noiDungYeuCau,
        liDo: bt.liDo,
        chiPhi: bt.chiPhi,
      }));
    return { car, loai, contracts, maintenances };
  });
}

export function process141_createMaintenanceDamage(state, { maXe, moTaHuHong }) {
  const car = state.D2_xe.find((x) => x.maXe === maXe);
  if (!car) return { ok: false, reason: "Không tìm thấy xe trong D2." };
  const maPhieuBT = nextId("BT", state.D3_phieuBaoTri, "maPhieuBT");
  state.D3_phieuBaoTri.push({
    maPhieuBT,
    maXe: car.maXe,
    bienSo: car.bienSo,
    liDo: "Hư hỏng",
    noiDungYeuCau: moTaHuHong || "Hư hỏng phát hiện lúc trả xe",
    ngayYeuCau: todayDateStr(),
    ngayHoanThanh: "",
    noiDungDaLam: "",
    chiPhi: 0,
    trangThai: "Đang mở",
  });
  car.trangThai = "Đang bảo trì";
  addNotification(state, "Bộ phận kỹ thuật", `Phiếu bảo trì hư hỏng ${maPhieuBT}`, `Xe ${car.bienSo}: ${moTaHuHong}`);
  return { ok: true, maPhieuBT };
}

export function process141_batchPeriodicMaintenance(state, { kmThreshold = 5000, dayThreshold = 180 } = {}) {
  const now = new Date();
  const created = [];
  for (const car of state.D2_xe) {
    if (car.trangThai !== "Sẵn sàng") continue;
    const kmDelta = car.soKm - (car.kmBaoTriGanNhat || 0);
    const lastDate = car.ngayBaoTriGanNhat ? new Date(`${car.ngayBaoTriGanNhat}T00:00:00`) : new Date(0);
    const dayDelta = Math.floor((now.getTime() - lastDate.getTime()) / (24 * 60 * 60 * 1000));
    if (kmDelta >= kmThreshold || dayDelta >= dayThreshold) {
      const maPhieuBT = nextId("BT", state.D3_phieuBaoTri, "maPhieuBT");
      const noiDung = `Bảo trì định kỳ (đã đi +${kmDelta.toLocaleString("vi-VN")} km, ${dayDelta} ngày từ mốc trước)`;
      state.D3_phieuBaoTri.push({
        maPhieuBT,
        maXe: car.maXe,
        bienSo: car.bienSo,
        liDo: "Định kỳ",
        noiDungYeuCau: noiDung,
        ngayYeuCau: todayDateStr(),
        ngayHoanThanh: "",
        noiDungDaLam: "",
        chiPhi: 0,
        trangThai: "Đang mở",
      });
      car.trangThai = "Đang bảo trì";
      created.push({ maPhieuBT, bienSo: car.bienSo, noiDung });
      addNotification(state, "Bộ phận kỹ thuật", `Yêu cầu bảo trì định kỳ ${maPhieuBT}`, `Xe ${car.bienSo}: ${noiDung}`);
    }
  }
  state.meta.lastBatchRuns.b141 = `${nowIsoLocal()} (${created.length} xe)`;
  return { ok: true, count: created.length, created };
}

export function process142_completeMaintenance(state, { maPhieuBT, ngayHoanThanh, noiDungDaLam, chiPhi }) {
  const ticket = state.D3_phieuBaoTri.find((t) => t.maPhieuBT === maPhieuBT);
  if (!ticket || ticket.trangThai !== "Đang mở") {
    return { ok: false, reason: "Mã phiếu bảo trì không tồn tại hoặc không còn ở trạng thái Đang mở." };
  }
  const cost = Number(chiPhi);
  if (!ngayHoanThanh || ngayHoanThanh < ticket.ngayYeuCau || !Number.isFinite(cost) || cost < 0) {
    return { ok: false, reason: "Ngày hoàn thành phải >= ngày yêu cầu và chi phí >= 0." };
  }
  ticket.ngayHoanThanh = ngayHoanThanh;
  ticket.noiDungDaLam = String(noiDungDaLam || "Đã hoàn tất bảo dưỡng/sửa chữa").trim();
  ticket.chiPhi = cost;
  ticket.trangThai = "Hoàn tất";

  const car = state.D2_xe.find((x) => x.maXe === ticket.maXe);
  if (car) {
    car.trangThai = "Sẵn sàng";
    car.ngayBaoTriGanNhat = ngayHoanThanh;
    car.kmBaoTriGanNhat = car.soKm;
  }
  return { ok: true, maPhieuBT, message: `Đã hoàn tất ${maPhieuBT}; xe ${ticket.bienSo} trở lại trạng thái Sẵn sàng.` };
}


export function process21_upsertCustomer(state, payload) {
  const { maKH = "", hoTen = "", ngaySinh = "", sdt = "", email = "", soCCCD = "", soGPLX = "" } = payload;
  const cleanName = String(hoTen).trim();
  const cleanCCCD = String(soCCCD).trim();
  const cleanGPLX = String(soGPLX || "").trim();
  const cleanPhone = String(sdt).trim();
  const cleanEmail = String(email).trim();

  if (!cleanName || !ngaySinh || !cleanPhone || !cleanEmail || !cleanCCCD) {
    return { ok: false, reason: "Thiếu thông tin bắt buộc (Họ tên, Ngày sinh, SĐT, Email, Số CCCD)." };
  }

  if (!maKH) {
    if (state.D4_khachHang.some((k) => k.soCCCD === cleanCCCD)) {
      return { ok: false, reason: "Số CCCD đã tồn tại trong hệ thống." };
    }
    if (cleanGPLX && state.D4_khachHang.some((k) => k.soGPLX === cleanGPLX)) {
      return { ok: false, reason: "Số GPLX đã tồn tại trong hệ thống." };
    }
    const newId = nextId("KH", state.D4_khachHang, "maKH");
    state.D4_khachHang.push({
      maKH: newId,
      hoTen: cleanName,
      ngaySinh,
      sdt: cleanPhone,
      email: cleanEmail,
      soCCCD: cleanCCCD,
      soGPLX: cleanGPLX,
      diemUyTin: 100,
      trangThai: "Bình thường",
      hangKH: "Thường",
    });
    return { ok: true, maKH: newId, message: `Đăng ký thành công hồ sơ ${cleanName} (${newId}, 100 điểm, hạng Thường).` };
  }

  const cus = state.D4_khachHang.find((k) => k.maKH === maKH);
  if (!cus) return { ok: false, reason: "Không tìm thấy khách hàng." };
  if (state.D4_khachHang.some((k) => k.maKH !== maKH && k.soCCCD === cleanCCCD)) {
    return { ok: false, reason: "Số CCCD trùng với khách hàng khác." };
  }
  if (cleanGPLX && state.D4_khachHang.some((k) => k.maKH !== maKH && k.soGPLX === cleanGPLX)) {
    return { ok: false, reason: "Số GPLX trùng với khách hàng khác." };
  }
  Object.assign(cus, {
    hoTen: cleanName,
    ngaySinh,
    sdt: cleanPhone,
    email: cleanEmail,
    soCCCD: cleanCCCD,
    soGPLX: cleanGPLX,
  });
  return { ok: true, maKH, message: `Đã cập nhật thông tin cá nhân cho ${cleanName} (giữ nguyên điểm/hạng).` };
}

export function process22_lookupCustomerHistory(state, query = "") {
  const q = String(query).trim().toLowerCase();
  if (!q) return [];
  const customers = state.D4_khachHang.filter(
    (k) => k.maKH.toLowerCase().includes(q) || k.soCCCD.toLowerCase().includes(q) || k.sdt.toLowerCase().includes(q) || k.hoTen.toLowerCase().includes(q),
  );
  return customers.map((customer) => ({
    customer,
    contracts: state.D9_hopDongThue.filter((h) => h.maKH === customer.maKH),
    violations: state.D5_viPham.filter((v) => v.doiTuong === "KH" && v.maDoiTuong === customer.maKH),
  }));
}

export function process232_updateCustomerTrust(state, { maKH, delta, viPhamInfo = null }) {
  const cus = state.D4_khachHang.find((k) => k.maKH === maKH);
  if (!cus) return { ok: false };
  if (viPhamInfo) {
    let nextScore = cus.diemUyTin - Math.abs(delta);
    if (nextScore <= 0) {
      nextScore = 0;
      cus.trangThai = "Cấm thuê";
    }
    cus.diemUyTin = nextScore;
    addNotification(
      state,
      "Khách hàng",
      `Thông báo vi phạm (${viPhamInfo.loaiViPham})`,
      `HĐ ${viPhamInfo.maHD}: trừ ${viPhamInfo.diemTru} điểm. Điểm còn lại: ${cus.diemUyTin} (${cus.trangThai}).`,
    );
    return { ok: true, diemMoi: cus.diemUyTin, trangThai: cus.trangThai };
  }
  cus.diemUyTin = Math.min(100, cus.diemUyTin + 5);
  return { ok: true, diemMoi: cus.diemUyTin, trangThai: cus.trangThai };
}

export function process231_recordViolationOrFine(state, payload) {
  const { source = "fine", maHD, loaiViPham, moTa = "", soTien = 0, soThongBaoPhat = "", thoiDiemViPham = "", noiViPham = "", loiViPham = "", coQuan = "", maNVNhap = "NV01" } = payload;

  const contract = state.D9_hopDongThue.find((h) => h.maHD === maHD);
  if (!contract) return { ok: false, reason: "Không tìm thấy Mã hợp đồng trong D9." };

  if (source === "return_self") {
    const diemTru = loaiViPham === "Trả trễ" ? 5 : 10;
    const maViPham = nextId("VP", state.D5_viPham, "maViPham");
    const rec = {
      maViPham,
      doiTuong: "KH",
      maDoiTuong: contract.maKH,
      maHD,
      loaiViPham,
      moTa,
      soTien: Number(soTien) || 0,
      cachXuLi: "Tính vào hóa đơn",
      soThongBaoPhat: "",
      chiTietPhatNguoi: null,
      diemTru,
      ngayGhiNhan: todayDateStr(),
    };
    state.D5_viPham.push(rec);
    process232_updateCustomerTrust(state, { maKH: contract.maKH, delta: diemTru, viPhamInfo: rec });
    return { ok: true, target: "KH", maDoiTuong: contract.maKH, maViPham };
  }

  // Nhánh Phạt nguội do Nhân viên nhập
  const fineAmt = Number(soTien);
  if (!soThongBaoPhat || !(fineAmt > 0) || !noiViPham || !loiViPham || !coQuan) {
    return { ok: false, reason: "Vui lòng nhập đầy đủ số thông báo, mức phạt > 0, nơi/lỗi vi phạm và cơ quan ra thông báo." };
  }

  if (contract.hinhThucThue === "Có tài xế") {
    const res341 = process341_recordDriverFine(state, {
      maHD,
      maTaiXe: contract.maTaiXe,
      soThongBaoPhat,
      thoiDiemViPham,
      noiViPham,
      loiViPham,
      mucPhat: fineAmt,
      coQuan,
      maNVNhap,
    });
    if (!res341.ok) return res341;
    return {
      ok: true,
      target: "Tài xế",
      maDoiTuong: contract.maTaiXe,
      message: `HĐ ${maHD} có tài xế → đã định tuyến 2.3.1 → 3.4.1 cho tài xế ${contract.maTaiXe} (trừ ${res341.diemTru} điểm).`,
    };
  }

  const diemTru = fineAmt < 1000000 ? 10 : 20;
  const maViPham = nextId("VP", state.D5_viPham, "maViPham");
  const rec = {
    maViPham,
    doiTuong: "KH",
    maDoiTuong: contract.maKH,
    maHD,
    loaiViPham: "Phạt nguội",
    moTa: loiViPham,
    soTien: fineAmt,
    cachXuLi: "Người vi phạm tự nộp cho cơ quan CSGT",
    soThongBaoPhat,
    chiTietPhatNguoi: {
      soThongBaoPhat,
      thoiDiemViPham,
      noiViPham,
      loiViPham,
      mucPhat: fineAmt,
      coQuan,
      maNVNhap,
    },
    diemTru,
    ngayGhiNhan: todayDateStr(),
  };
  state.D5_viPham.push(rec);
  process232_updateCustomerTrust(state, { maKH: contract.maKH, delta: diemTru, viPhamInfo: rec });
  return {
    ok: true,
    target: "KH",
    maDoiTuong: contract.maKH,
    message: `Đã ghi nhận phạt nguội ${soThongBaoPhat} cho KH ${contract.maKH} (trừ ${diemTru} điểm).`,
  };
}

export function process24_batchEvaluateTiers(state) {
  const cutoff = addDaysDateStr(todayDateStr(), -365);
  const changed = [];
  for (const cus of state.D4_khachHang) {
    const total12m = state.D10_hoaDon
      .filter((inv) => inv.maKH === cus.maKH && inv.ngayLap >= cutoff)
      .reduce((sum, inv) => sum + inv.tongTien, 0);
    const oldTier = cus.hangKH;
    const newTier = cus.trangThai === "Cấm thuê" ? "Thường" : total12m >= 10000000 ? "VIP" : "Thường";
    if (newTier !== oldTier) {
      cus.hangKH = newTier;
      changed.push({ maKH: cus.maKH, hoTen: cus.hoTen, oldTier, newTier, total12m });
      addNotification(
        state,
        "Khách hàng",
        `Cập nhật hạng thành viên: ${oldTier} → ${newTier}`,
        `${cus.hoTen} (${cus.maKH}) đạt chi tiêu 12 tháng ${total12m.toLocaleString("vi-VN")}₫.`,
      );
    }
  }
  state.meta.lastBatchRuns.b24 = `${nowIsoLocal()} (${changed.length} thay đổi)`;
  return { ok: true, count: changed.length, changed };
}

export function process25_batchIssueVipVouchers(state) {
  const today = todayDateStr();
  const expiry = addDaysDateStr(today, 30);
  const issued = [];
  for (const cus of state.D4_khachHang) {
    if (cus.hangKH === "VIP" && cus.trangThai !== "Cấm thuê") {
      const maVoucher = nextId("VIP-M", state.D13_voucher, "maVoucher");
      state.D13_voucher.push({
        maVoucher,
        maKH: cus.maKH,
        tiLeGiam: 0.1,
        ngayCap: today,
        hanDung: expiry,
        trangThai: "Chưa dùng",
        maDatXeDaDung: "",
      });
      issued.push({ maKH: cus.maKH, hoTen: cus.hoTen, maVoucher, hanDung: expiry });
      addNotification(state, "Khách hàng", `Tặng Voucher VIP ${maVoucher}`, `Giảm 10% tiền thuê cho ${cus.hoTen}, hạn dùng đến ${expiry}.`);
    }
  }
  state.meta.lastBatchRuns.b25 = `${nowIsoLocal()} (${issued.length} voucher)`;
  return { ok: true, count: issued.length, issued };
}


export function process31_upsertDriver(state, payload) {
  const { maTaiXe = "", hoTen = "", ngaySinh = "", sdt = "", soCCCD = "", soGPLX = "", hangGPLX = "B2", donGiaCongNgay, trangThai = "Đang làm" } = payload;
  const rate = Number(donGiaCongNgay);
  if (!String(hoTen).trim() || !ngaySinh || !sdt || !soCCCD || !soGPLX || !["B2", "C", "D", "E"].includes(hangGPLX) || !(rate > 0) || !["Đang làm", "Nghỉ việc"].includes(trangThai)) {
    return { ok: false, reason: "Dữ liệu tài xế không hợp lệ (hạng GPLX từ B2 trở lên, đơn giá công > 0)." };
  }
  if (!maTaiXe) {
    if (state.D12_taiXe.some((d) => d.soCCCD === soCCCD || d.soGPLX === soGPLX)) {
      return { ok: false, reason: "Trùng Số CCCD hoặc Số GPLX với tài xế đã có." };
    }
    const newId = nextId("TX", state.D12_taiXe, "maTaiXe");
    state.D12_taiXe.push({
      maTaiXe: newId,
      hoTen: String(hoTen).trim(),
      ngaySinh,
      sdt,
      soCCCD,
      soGPLX,
      hangGPLX,
      donGiaCongNgay: rate,
      diemUyTin: 100,
      trangThai: "Đang làm",
    });
    return { ok: true, maTaiXe: newId, message: `Đã thêm tài xế ${hoTen} (${newId}).` };
  }
  const drv = state.D12_taiXe.find((d) => d.maTaiXe === maTaiXe);
  if (!drv) return { ok: false, reason: "Không tìm thấy Mã tài xế." };
  if (state.D12_taiXe.some((d) => d.maTaiXe !== maTaiXe && (d.soCCCD === soCCCD || d.soGPLX === soGPLX))) {
    return { ok: false, reason: "Số CCCD hoặc Số GPLX trùng với tài xế khác." };
  }
  Object.assign(drv, { hoTen: String(hoTen).trim(), ngaySinh, sdt, soCCCD, soGPLX, hangGPLX, donGiaCongNgay: rate, trangThai });
  return { ok: true, maTaiXe, message: `Đã cập nhật hồ sơ tài xế ${drv.hoTen} (giữ nguyên ${drv.diemUyTin} điểm).` };
}

export function process321_assignDriver(state, { maDatXe, maTaiXe }) {
  const bk = state.D8_phieuDatXe.find((b) => b.maDatXe === maDatXe);
  if (!bk || bk.trangThai !== "Đã xác nhận" || bk.hinhThucThue !== "Có tài xế" || bk.trangThaiPhanCong !== "Chưa phân công") {
    return { ok: false, reason: "Phiếu không ở diện Đã xác nhận & Chưa phân công tài xế." };
  }
  const drv = state.D12_taiXe.find((d) => d.maTaiXe === maTaiXe);
  if (!drv || drv.trangThai !== "Đang làm" || drv.diemUyTin <= 0) {
    return { ok: false, reason: "Tài xế không tồn tại, đã nghỉ việc hoặc điểm uy tín <= 0." };
  }
  const conflict = state.D8_phieuDatXe.some(
    (other) =>
      other.maDatXe !== maDatXe &&
      other.maTaiXe === maTaiXe &&
      ["Đã xác nhận", "Đã lập HĐ"].includes(other.trangThai) &&
      ["Chờ xác nhận", "Đã nhận"].includes(other.trangThaiPhanCong) &&
      intervalsOverlap(bk.thoiGianNhan, bk.thoiGianTraDuKien, other.thoiGianNhan, other.thoiGianTraDuKien),
  );
  if (conflict) {
    return { ok: false, reason: `Tài xế ${drv.hoTen} bị trùng lịch với chuyến khác.` };
  }
  bk.maTaiXe = maTaiXe;
  bk.trangThaiPhanCong = "Chờ xác nhận";
  const cus = state.D4_khachHang.find((k) => k.maKH === bk.maKH);
  addNotification(
    state,
    "Tài xế",
    `Lịch chạy mới ${bk.maDatXe} cho ${drv.hoTen}`,
    `Khách: ${cus?.hoTen || bk.maKH} (${cus?.sdt || ""}) · Đón tại ${bk.diemDon}.`,
  );
  return { ok: true, message: `Đã gửi lịch chạy ${maDatXe} đến tài xế ${drv.hoTen}.` };
}

export function process322_driverRespond(state, { maDatXe, maTaiXe, traLoi, liDoTuChoi = "" }) {
  const bk = state.D8_phieuDatXe.find((b) => b.maDatXe === maDatXe);
  if (!bk || bk.trangThai !== "Đã xác nhận" || bk.trangThaiPhanCong !== "Chờ xác nhận" || bk.maTaiXe !== maTaiXe) {
    return { ok: false, reason: "Phiếu không còn chờ tài xế này xác nhận." };
  }
  const drv = state.D12_taiXe.find((d) => d.maTaiXe === maTaiXe);
  if (traLoi === "Nhận") {
    bk.trangThaiPhanCong = "Đã nhận";
    addNotification(
      state,
      "Khách hàng",
      `Đã có tài xế nhận chuyến ${bk.maDatXe}`,
      `Tài xế ${drv?.hoTen} (${drv?.sdt}) sẽ đón bạn tại ${bk.diemDon}.`,
    );
    addNotification(state, "Nhân viên quầy", `Tài xế đã nhận ${bk.maDatXe}`, `${drv?.hoTen} đã xác nhận lịch chạy.`);
    return { ok: true, message: `Tài xế ${drv?.hoTen} đã nhận chuyến ${maDatXe}.` };
  }
  bk.maTaiXe = "";
  bk.trangThaiPhanCong = "Chưa phân công";
  addNotification(
    state,
    "Nhân viên quầy",
    `Tài xế từ chối chuyến ${bk.maDatXe}`,
    `${drv?.hoTen} từ chối${liDoTuChoi ? `: ${liDoTuChoi}` : ""}. Vui lòng phân công lại.`,
  );
  return { ok: true, message: `Đã ghi nhận từ chối và trả ${maDatXe} về hàng chờ phân công.` };
}

export function process33_calculateDriverPay(state, { fromDate, toDate, maTaiXe = "" } = {}) {
  const drivers = maTaiXe ? state.D12_taiXe.filter((d) => d.maTaiXe === maTaiXe) : state.D12_taiXe;
  const rows = [];
  let grandTotal = 0;

  for (const drv of drivers) {
    const trips = state.D9_hopDongThue.filter((hd) => {
      if (hd.hinhThucThue !== "Có tài xế" || hd.maTaiXe !== drv.maTaiXe) return false;
      if (!["Đã trả xe", "Đã thanh toán"].includes(hd.trangThai)) return false;
      const retDate = String(hd.thoiGianTra || "").slice(0, 10);
      return (!fromDate || retDate >= fromDate) && (!toDate || retDate <= toDate);
    });
    let totalDays = 0;
    for (const hd of trips) {
      totalDays += roundUpDays(hd.thoiGianGiao, hd.thoiGianTra);
    }
    const heSo = drv.diemUyTin >= 50 ? 1.0 : drv.diemUyTin >= 20 ? 0.8 : 0.5;
    const tienCong = totalDays * drv.donGiaCongNgay * heSo;
    grandTotal += tienCong;
    rows.push({
      maTaiXe: drv.maTaiXe,
      hoTen: drv.hoTen,
      diemUyTin: drv.diemUyTin,
      soChuyen: trips.length,
      tongNgayChay: totalDays,
      donGiaCongNgay: drv.donGiaCongNgay,
      heSo,
      tienCong,
    });
  }
  return { rows, grandTotal };
}

export function process342_updateDriverTrust(state, { maTaiXe, delta, viPhamInfo = null }) {
  const drv = state.D12_taiXe.find((d) => d.maTaiXe === maTaiXe);
  if (!drv) return { ok: false };
  if (viPhamInfo) {
    drv.diemUyTin = Math.max(0, drv.diemUyTin - Math.abs(delta));
    addNotification(
      state,
      "Tài xế",
      `Thông báo phạt nguội (${viPhamInfo.soThongBaoPhat})`,
      `HĐ ${viPhamInfo.maHD}: trừ ${viPhamInfo.diemTru} điểm. Tự nộp cơ quan CSGT. Điểm còn: ${drv.diemUyTin}.`,
    );
    return { ok: true, diemMoi: drv.diemUyTin };
  }
  drv.diemUyTin = Math.min(100, drv.diemUyTin + 5);
  return { ok: true, diemMoi: drv.diemUyTin };
}

export function process341_recordDriverFine(state, payload) {
  const { maHD, maTaiXe, soThongBaoPhat, thoiDiemViPham, noiViPham, loiViPham, mucPhat, coQuan, maNVNhap } = payload;
  if (state.D5_viPham.some((v) => v.soThongBaoPhat && v.soThongBaoPhat === soThongBaoPhat)) {
    return { ok: false, reason: `Số thông báo phạt ${soThongBaoPhat} đã tồn tại trong D5 (chống ghi trùng).` };
  }
  const diemTru = Number(mucPhat) < 1000000 ? 10 : 20;
  const maViPham = nextId("VP", state.D5_viPham, "maViPham");
  const rec = {
    maViPham,
    doiTuong: "Tài xế",
    maDoiTuong: maTaiXe,
    maHD,
    loaiViPham: "Phạt nguội",
    moTa: loiViPham,
    soTien: Number(mucPhat),
    cachXuLi: "Người vi phạm tự nộp cho cơ quan CSGT",
    soThongBaoPhat,
    chiTietPhatNguoi: { soThongBaoPhat, thoiDiemViPham, noiViPham, loiViPham, mucPhat: Number(mucPhat), coQuan, maNVNhap },
    diemTru,
    ngayGhiNhan: todayDateStr(),
  };
  state.D5_viPham.push(rec);
  process342_updateDriverTrust(state, { maTaiXe, delta: diemTru, viPhamInfo: rec });
  return { ok: true, maViPham, diemTru };
}


export function process41_upsertStaff(state, payload) {
  const { maNV = "", hoTen = "", ngaySinh = "", sdt = "", chucVu = "", luongTheoGio, trangThai = "Đang làm" } = payload;
  const rate = Number(luongTheoGio);
  if (!String(hoTen).trim() || !ngaySinh || !sdt || !chucVu || !(rate > 0) || !["Đang làm", "Nghỉ việc"].includes(trangThai)) {
    return { ok: false, reason: "Dữ liệu nhân viên không hợp lệ (Lương giờ > 0)." };
  }
  if (!maNV) {
    if (state.D6_nhanVien.some((n) => n.sdt === sdt)) {
      return { ok: false, reason: "Số điện thoại đã tồn tại trong D6." };
    }
    const newId = nextId("NV", state.D6_nhanVien, "maNV");
    state.D6_nhanVien.push({
      maNV: newId,
      hoTen: String(hoTen).trim(),
      ngaySinh,
      sdt,
      chucVu: String(chucVu).trim(),
      luongTheoGio: rate,
      trangThai: "Đang làm",
    });
    return { ok: true, maNV: newId, message: `Đã thêm nhân viên ${hoTen} (${newId}).` };
  }
  const nv = state.D6_nhanVien.find((n) => n.maNV === maNV);
  if (!nv) return { ok: false, reason: "Không tìm thấy Mã nhân viên." };
  if (state.D6_nhanVien.some((n) => n.maNV !== maNV && n.sdt === sdt)) {
    return { ok: false, reason: "Số điện thoại trùng nhân viên khác." };
  }
  Object.assign(nv, { hoTen: String(hoTen).trim(), ngaySinh, sdt, chucVu: String(chucVu).trim(), luongTheoGio: rate, trangThai });
  return { ok: true, maNV, message: `Đã cập nhật nhân viên ${nv.hoTen}.` };
}

export function process44_assignShift(state, { maNV, ngayLam, gioVaoQuyDinh, gioRaQuyDinh }) {
  const nv = state.D6_nhanVien.find((n) => n.maNV === maNV);
  if (!nv || nv.trangThai !== "Đang làm") {
    return { ok: false, reason: "Mã NV không tồn tại hoặc đã nghỉ việc." };
  }
  if (!ngayLam || ngayLam < todayDateStr()) {
    return { ok: false, reason: "Ngày làm đã qua, không thể phân ca." };
  }
  if (!gioVaoQuyDinh || !gioRaQuyDinh || gioRaQuyDinh <= gioVaoQuyDinh) {
    return { ok: false, reason: "Giờ ra ca quy định phải sau giờ vào ca quy định." };
  }
  const existing = state.D14_phanCa.find((s) => s.maNV === maNV && s.ngayLam === ngayLam);
  if (existing) {
    existing.gioVaoQuyDinh = gioVaoQuyDinh;
    existing.gioRaQuyDinh = gioRaQuyDinh;
  } else {
    state.D14_phanCa.push({ maNV, ngayLam, gioVaoQuyDinh, gioRaQuyDinh });
  }
  addNotification(state, "Nhân viên quầy", `Lịch ca làm ${ngayLam}`, `${nv.hoTen}: ${gioVaoQuyDinh} – ${gioRaQuyDinh}.`);
  return { ok: true, message: `Đã phân ca cho ${nv.hoTen} ngày ${ngayLam} (${gioVaoQuyDinh}–${gioRaQuyDinh}).` };
}

function timeToMinutes(hhmm) {
  const [h, m] = String(hhmm).split(":").map(Number);
  return h * 60 + m;
}

export function process42_recordAttendance(state, { maNV, ngayLam, loaiChamCong, gioThucTe }) {
  const nv = state.D6_nhanVien.find((n) => n.maNV === maNV);
  if (!nv || nv.trangThai !== "Đang làm") {
    return { ok: false, reason: "Mã NV không tồn tại hoặc đã nghỉ việc." };
  }
  if (!ngayLam || !gioThucTe) {
    return { ok: false, reason: "Vui lòng chọn Ngày làm và Giờ chấm công." };
  }
  let rec = state.D7_chamCong.find((c) => c.maNV === maNV && c.ngayLam === ngayLam);
  if (!rec) {
    rec = { maNV, ngayLam, gioVaoCa: "", gioRaCa: "" };
    state.D7_chamCong.push(rec);
  }
  if (loaiChamCong === "ra") {
    rec.gioRaCa = gioThucTe;
    return { ok: true, late: false, message: `Đã ghi Giờ ra ca (${gioThucTe}) cho ${nv.hoTen}.` };
  }
  rec.gioVaoCa = gioThucTe;
  const shift = state.D14_phanCa.find((s) => s.maNV === maNV && s.ngayLam === ngayLam);
  if (shift && gioThucTe > shift.gioVaoQuyDinh) {
    const soPhutTre = timeToMinutes(gioThucTe) - timeToMinutes(shift.gioVaoQuyDinh);
    const maDiTre = nextId("DT", state.D15_diTre, "maDiTre");
    state.D15_diTre.push({
      maDiTre,
      maNV,
      ngayLam,
      gioVaoQuyDinh: shift.gioVaoQuyDinh,
      gioVaoThucTe: gioThucTe,
      soPhutTre,
      trangThai: "Chưa xử lí",
      lanThu: null,
      hinhThucXuLi: "",
      danhGiaLiDo: "",
    });
    addNotification(
      state,
      "Quản lí",
      `Nhân viên đi trễ: ${nv.hoTen}`,
      `Ngày ${ngayLam}: vào lúc ${gioThucTe} (quy định ${shift.gioVaoQuyDinh}), trễ ${soPhutTre} phút.`,
    );
    return { ok: true, late: true, soPhutTre, message: `Đã ghi Giờ vào ca (Đi trễ ${soPhutTre} phút) và báo Quản lí.` };
  }
  return { ok: true, late: false, message: `Đã ghi Giờ vào ca (${gioThucTe}) cho ${nv.hoTen}.` };
}

export function process45_resolveLateness(state, { maDiTre, danhGiaLiDo }) {
  const rec = state.D15_diTre.find((d) => d.maDiTre === maDiTre);
  if (!rec || rec.trangThai !== "Chưa xử lí") {
    return { ok: false, reason: "Không tìm thấy lượt đi trễ Chưa xử lí." };
  }
  const nv = state.D6_nhanVien.find((n) => n.maNV === rec.maNV);
  if (danhGiaLiDo === "Có lí do chính đáng") {
    rec.trangThai = "Được miễn";
    rec.danhGiaLiDo = danhGiaLiDo;
    rec.hinhThucXuLi = "Được miễn";
    addNotification(state, "Nhân viên quầy", `Xử lí đi trễ ${rec.ngayLam}: Được miễn`, `${nv?.hoTen || rec.maNV} được miễn do có lí do chính đáng.`);
    return { ok: true, hinhThuc: "Được miễn", message: `Đã ghi nhận Được miễn cho ${nv?.hoTen || rec.maNV}.` };
  }

  const prevCount = state.D15_diTre.filter((d) => d.maNV === rec.maNV && d.trangThai === "Đã xử lí").length;
  const lanThu = prevCount + 1;
  const hinhThuc = lanThu === 1 ? "Cảnh báo" : lanThu === 2 ? "Khiển trách" : "Buộc thôi việc";
  rec.trangThai = "Đã xử lí";
  rec.danhGiaLiDo = "Không có lí do chính đáng";
  rec.lanThu = lanThu;
  rec.hinhThucXuLi = hinhThuc;
  addNotification(
    state,
    "Nhân viên quầy",
    `Xử lí đi trễ lần ${lanThu}: ${hinhThuc}`,
    `${nv?.hoTen || rec.maNV} ngày ${rec.ngayLam}: ${hinhThuc}.`,
  );
  return { ok: true, lanThu, hinhThuc, message: `Lần ${lanThu} không có lí do chính đáng → ${hinhThuc}.` };
}

export function process43_calculateStaffPayroll(state, { fromDate, toDate, maNV = "" } = {}) {
  const list = maNV ? state.D6_nhanVien.filter((n) => n.maNV === maNV) : state.D6_nhanVien;
  const rows = [];
  let grandTotal = 0;

  for (const nv of list) {
    const logs = state.D7_chamCong.filter(
      (c) => c.maNV === nv.maNV && c.gioVaoCa && c.gioRaCa && (!fromDate || c.ngayLam >= fromDate) && (!toDate || c.ngayLam <= toDate),
    );
    let totalHours = 0;
    for (const c of logs) {
      const mins = Math.max(0, timeToMinutes(c.gioRaCa) - timeToMinutes(c.gioVaoCa));
      totalHours += mins / 60;
    }
    const roundedHours = Math.round(totalHours * 100) / 100;
    const pay = Math.round(roundedHours * nv.luongTheoGio);
    grandTotal += pay;
    rows.push({
      maNV: nv.maNV,
      hoTen: nv.hoTen,
      chucVu: nv.chucVu,
      soCaDu: logs.length,
      tongGioLam: roundedHours,
      luongTheoGio: nv.luongTheoGio,
      tienLuong: pay,
    });
  }
  return { rows, grandTotal };
}


export function process511_validateBooking(state, payload) {
  const { maKH, maLoaiXe, hinhThucThue, thoiGianNhan, thoiGianTraDuKien, diemDon = "", maVoucher = "" } = payload;
  const cus = state.D4_khachHang.find((k) => k.maKH === maKH);
  if (!cus) return { ok: false, reason: "Khách hàng chưa đăng ký trong D4." };
  if (cus.trangThai === "Cấm thuê") {
    return { ok: false, reason: "Tài khoản đang ở trạng thái Cấm thuê (0 điểm uy tín)." };
  }
  if (!thoiGianNhan || !thoiGianTraDuKien || new Date(thoiGianNhan) <= new Date() || new Date(thoiGianTraDuKien) <= new Date(thoiGianNhan)) {
    return { ok: false, reason: "Thời gian nhận phải sau hiện tại và thời gian trả dự kiến phải sau thời gian nhận." };
  }
  if (hinhThucThue === "Tự lái" && !String(cus.soGPLX || "").trim()) {
    return { ok: false, reason: "Thuê Tự lái yêu cầu khách hàng có Số GPLX hợp lệ trong hồ sơ." };
  }
  if (hinhThucThue === "Có tài xế" && !String(diemDon || "").trim()) {
    return { ok: false, reason: "Thuê Có tài xế yêu cầu nhập Điểm đón khách." };
  }

  let tiLeGiam = 0;
  const cleanVoucher = String(maVoucher || "").trim();
  if (cleanVoucher) {
    const v = state.D13_voucher.find((item) => item.maVoucher === cleanVoucher);
    if (!v || v.maKH !== maKH || v.trangThai !== "Chưa dùng" || v.hanDung < todayDateStr()) {
      return { ok: false, reason: "Voucher không tồn tại, không thuộc khách hàng này, đã dùng hoặc đã hết hạn." };
    }
    tiLeGiam = v.tiLeGiam;
  }

  const tiLePhuThu = cus.diemUyTin >= 50 ? 0 : cus.diemUyTin >= 20 ? 0.2 : 0.5;
  return {
    ok: true,
    validated: {
      maKH,
      maLoaiXe,
      hinhThucThue,
      thoiGianNhan,
      thoiGianTraDuKien,
      diemDon: String(diemDon || "").trim(),
      maVoucher: cleanVoucher,
      tiLeGiam,
      tiLePhuThu,
    },
  };
}

export function process512_findAvailableCar(state, validated) {
  const candidates = state.D2_xe.filter(
    (x) => x.maLoaiXe === validated.maLoaiXe && x.trangThai !== "Chờ bảo trì" && x.trangThai !== "Đang bảo trì",
  );
  for (const car of candidates) {
    const busy = state.D8_phieuDatXe.some(
      (b) =>
        b.maXe === car.maXe &&
        ["Đã xác nhận", "Đã lập HĐ"].includes(b.trangThai) &&
        intervalsOverlap(validated.thoiGianNhan, validated.thoiGianTraDuKien, b.thoiGianNhan, b.thoiGianTraDuKien),
    );
    if (!busy) {
      return { ok: true, car };
    }
  }
  return { ok: false, reason: "Hết xe thuộc loại yêu cầu trong khung thời gian đã chọn." };
}

export function process513_checkAvailableDrivers(state, validated) {
  const totalEligible = state.D12_taiXe.filter((d) => d.trangThai === "Đang làm" && d.diemUyTin > 0).length;
  const overlappingWithDriver = state.D8_phieuDatXe.filter(
    (b) =>
      b.hinhThucThue === "Có tài xế" &&
      ["Đã xác nhận", "Đã lập HĐ"].includes(b.trangThai) &&
      intervalsOverlap(validated.thoiGianNhan, validated.thoiGianTraDuKien, b.thoiGianNhan, b.thoiGianTraDuKien),
  ).length;
  const remaining = totalEligible - overlappingWithDriver;
  if (remaining <= 0) {
    return { ok: false, reason: "Hết suất tài xế trống trong khung thời gian đã chọn." };
  }
  return { ok: true, remaining };
}

export function process514_previewPricing(state, validated) {
  const carType = state.D1_loaiXe.find((t) => t.maLoaiXe === validated.maLoaiXe);
  if (!carType) return null;
  const soNgay = roundUpDays(validated.thoiGianNhan, validated.thoiGianTraDuKien);
  const tienThueGoc = soNgay * carType.giaThueNgay;
  const tienPhuThu = Math.round(tienThueGoc * (validated.tiLePhuThu || 0));
  const tienGiam = Math.round(tienThueGoc * (validated.tiLeGiam || 0));
  const phiTaiXe = validated.hinhThucThue === "Có tài xế" ? soNgay * carType.phiTaiXeNgay : 0;
  const tienThueDuKien = tienThueGoc + tienPhuThu - tienGiam + phiTaiXe;
  return {
    carType,
    soNgay,
    tienThueGoc,
    tienPhuThu,
    tienGiam,
    phiTaiXe,
    tienThueDuKien,
    tienCoc: carType.tienCoc,
  };
}

export function process517_refundDeposit(state, { source, maDatXe = "", bookingSnapshot = null, liDoHoan = "", gatewaySuccess = true }) {
  // Nguồn b (5.1.5 tranh chấp trước khi lưu D8): tạo bản ghi phiếu lưu vết hoàn/chờ hoàn cọc
  if (source === "conflict" && bookingSnapshot) {
    const rec = {
      ...bookingSnapshot,
      trangThai: gatewaySuccess ? "Đã hoàn cọc" : "Chờ hoàn cọc",
      trangThaiPhanCong: bookingSnapshot.hinhThucThue === "Có tài xế" ? "Không cần" : "Không cần",
      maTaiXe: "",
      maGiaoDichHoan: gatewaySuccess ? `RF-${Date.now().toString().slice(-6)}` : "",
    };
    state.D8_phieuDatXe.push(rec);
    addNotification(
      state,
      "Khách hàng",
      gatewaySuccess ? `Đã hoàn cọc phiếu ${rec.maDatXe}` : `Chờ hoàn cọc phiếu ${rec.maDatXe}`,
      `${liDoHoan}. Số tiền: ${rec.tienCoc.toLocaleString("vi-VN")}₫.`,
    );
    return {
      ok: gatewaySuccess,
      maDatXe: rec.maDatXe,
      trangThai: rec.trangThai,
      reason: `${liDoHoan}. ${gatewaySuccess ? "Đã tự động hoàn đủ tiền cọc qua cổng thanh toán." : "Cổng hoàn tiền tạm bận — chuyển trạng thái Chờ hoàn cọc."}`,
    };
  }

  const bk = state.D8_phieuDatXe.find((b) => b.maDatXe === maDatXe);
  if (!bk || !["Đã xác nhận", "Chờ hoàn cọc"].includes(bk.trangThai)) {
    return { ok: false, reason: "Không thể hoàn cọc: phiếu không ở trạng thái Đã xác nhận hoặc Chờ hoàn cọc." };
  }

  if (gatewaySuccess) {
    bk.trangThai = "Đã hoàn cọc";
    bk.maGiaoDichHoan = `RF-${Date.now().toString().slice(-6)}`;
    if (bk.maVoucher) {
      const v = state.D13_voucher.find((x) => x.maVoucher === bk.maVoucher);
      if (v) {
        v.trangThai = "Chưa dùng";
        v.maDatXeDaDung = "";
      }
    }
    if (["Chờ xác nhận", "Đã nhận"].includes(bk.trangThaiPhanCong) && bk.maTaiXe) {
      addNotification(state, "Tài xế", `Hủy chuyến ${bk.maDatXe}`, `${liDoHoan || "Phiếu đặt đã được hủy và hoàn cọc."}`);
      bk.maTaiXe = "";
    }
    bk.trangThaiPhanCong = "Không cần";
    addNotification(
      state,
      "Khách hàng",
      `Hoàn tiền cọc thành công (${bk.maDatXe})`,
      `Đã hoàn ${bk.tienCoc.toLocaleString("vi-VN")}₫ về ${bk.hinhThucTrucTuyen}. Mã GD: ${bk.maGiaoDichHoan}.`,
    );
    return { ok: true, trangThai: "Đã hoàn cọc", message: `Đã hoàn đủ ${bk.tienCoc.toLocaleString("vi-VN")}₫ cọc cho ${bk.maDatXe}.` };
  }

  bk.trangThai = "Chờ hoàn cọc";
  return { ok: false, trangThai: "Chờ hoàn cọc", reason: "Cổng hoàn tiền thất bại — phiếu chuyển sang Chờ hoàn cọc để nhân viên xử lí lại." };
}

export function process514_515_submitBookingAndDeposit(state, payload) {
  const { hinhThucTrucTuyen = "Chuyển khoản", gatewayDepositSuccess = true, simulateConflict = false, refundGatewaySuccess = true } = payload;

  const vRes = process511_validateBooking(state, payload);
  if (!vRes.ok) return vRes;
  const validated = vRes.validated;

  const carRes = process512_findAvailableCar(state, validated);
  if (!carRes.ok) return carRes;

  if (validated.hinhThucThue === "Có tài xế") {
    const drvRes = process513_checkAvailableDrivers(state, validated);
    if (!drvRes.ok) return drvRes;
  }

  const pricing = process514_previewPricing(state, validated);
  const maDatXe = nextId("DX", state.D8_phieuDatXe, "maDatXe");

  // 5.1.4: Cổng thanh toán tiền cọc
  if (!gatewayDepositSuccess) {
    return { ok: false, reason: "Thanh toán tiền cọc thất bại trên Cổng thanh toán (phiếu chưa được lưu vào D8)." };
  }

  const maGiaoDichCoc = `GD-COC-${Date.now().toString().slice(-5)}`;
  const thoiDiemCoc = nowIsoLocal();
  const snapshot = {
    maDatXe,
    maKH: validated.maKH,
    maLoaiXe: validated.maLoaiXe,
    maXe: carRes.car.maXe,
    hinhThucThue: validated.hinhThucThue,
    thoiGianNhan: validated.thoiGianNhan,
    thoiGianTraDuKien: validated.thoiGianTraDuKien,
    diemDon: validated.diemDon,
    maVoucher: validated.maVoucher,
    tiLeGiam: validated.tiLeGiam,
    tiLePhuThu: validated.tiLePhuThu,
    donGiaThue: pricing.carType.giaThueNgay,
    phuPhiQuaGio: pricing.carType.phuPhiQuaGio,
    phuPhiThieuNhienLieu: pricing.carType.phuPhiThieuNhienLieu,
    phiTaiXeNgay: validated.hinhThucThue === "Có tài xế" ? pricing.carType.phiTaiXeNgay : 0,
    tienThueDuKien: pricing.tienThueDuKien,
    tienCoc: pricing.tienCoc,
    hinhThucTrucTuyen,
    maGiaoDichCoc,
    thoiDiemCoc,
    trangThai: "Đã xác nhận",
    trangThaiPhanCong: validated.hinhThucThue === "Có tài xế" ? "Chưa phân công" : "Không cần",
    maTaiXe: "",
    maGiaoDichHoan: "",
    thoiDiemHuyQuaHan: "",
  };

  // 5.1.5: Khóa giao dịch & kiểm tra lại tranh chấp xe / tài xế / voucher lúc tiền cọc về
  const carStillTaken =
    simulateConflict ||
    state.D8_phieuDatXe.some(
      (b) =>
        b.maXe === snapshot.maXe &&
        ["Đã xác nhận", "Đã lập HĐ"].includes(b.trangThai) &&
        intervalsOverlap(snapshot.thoiGianNhan, snapshot.thoiGianTraDuKien, b.thoiGianNhan, b.thoiGianTraDuKien),
    );
  if (carStillTaken) {
    const refundRes = process517_refundDeposit(state, {
      source: "conflict",
      bookingSnapshot: snapshot,
      liDoHoan: "Xe đã bị phiếu khác giữ lúc cọc hoàn tất (khóa giao dịch 5.1.5)",
      gatewaySuccess: refundGatewaySuccess,
    });
    return { ok: false, conflicted: true, maDatXe, reason: refundRes.reason };
  }

  if (snapshot.hinhThucThue === "Có tài xế" && !process513_checkAvailableDrivers(state, validated).ok) {
    const refundRes = process517_refundDeposit(state, {
      source: "conflict",
      bookingSnapshot: snapshot,
      liDoHoan: "Hết tài xế lúc cọc hoàn tất",
      gatewaySuccess: refundGatewaySuccess,
    });
    return { ok: false, conflicted: true, maDatXe, reason: refundRes.reason };
  }

  if (snapshot.maVoucher) {
    const v = state.D13_voucher.find((x) => x.maVoucher === snapshot.maVoucher);
    if (!v || v.trangThai !== "Chưa dùng") {
      const refundRes = process517_refundDeposit(state, {
        source: "conflict",
        bookingSnapshot: snapshot,
        liDoHoan: "Voucher đã dùng cho phiếu khác",
        gatewaySuccess: refundGatewaySuccess,
      });
      return { ok: false, conflicted: true, maDatXe, reason: refundRes.reason };
    }
    v.trangThai = "Đã dùng";
    v.maDatXeDaDung = maDatXe;
  }

  state.D8_phieuDatXe.unshift(snapshot);
  addNotification(
    state,
    "Khách hàng",
    `Biên nhận cọc & Xác nhận ${maDatXe}`,
    `Xe ${carRes.car.bienSo} · Cọc ${snapshot.tienCoc.toLocaleString("vi-VN")}₫ · Mã GD: ${maGiaoDichCoc}.`,
  );
  if (snapshot.hinhThucThue === "Có tài xế") {
    addNotification(state, "Nhân viên quầy", `Yêu cầu phân công tài xế ${maDatXe}`, `Xe ${carRes.car.bienSo} đón tại ${snapshot.diemDon}.`);
  }
  return { ok: true, booking: snapshot, car: carRes.car, message: `Đặt xe & cọc thành công (${maDatXe}).` };
}

export function isEarlyCancellation(booking, nowDate = new Date()) {
  const pickupMs = new Date(booking.thoiGianNhan).getTime();
  const depositMs = new Date(booking.thoiDiemCoc).getTime();
  const nowMs = nowDate.getTime();
  const hours24 = 24 * 60 * 60 * 1000;
  return nowMs < pickupMs && (nowMs - depositMs <= hours24 || pickupMs - nowMs >= hours24);
}

export function process516_customerCancelBooking(state, { maDatXe, maKH, liDoHuy = "Khách hàng yêu cầu hủy", refundGatewaySuccess = true }) {
  const bk = state.D8_phieuDatXe.find((b) => b.maDatXe === maDatXe);
  if (!bk || bk.maKH !== maKH || bk.trangThai !== "Đã xác nhận") {
    return { ok: false, reason: "Không thể hủy: phiếu không tồn tại, không đúng chủ sở hữu hoặc không ở trạng thái Đã xác nhận." };
  }

  if (isEarlyCancellation(bk)) {
    const res = process517_refundDeposit(state, {
      source: "customer_early",
      maDatXe,
      liDoHoan: `KH hủy sớm (${liDoHuy})`,
      gatewaySuccess: refundGatewaySuccess,
    });
    return {
      ok: true,
      early: true,
      trangThai: res.trangThai,
      message: res.ok
        ? `Hủy sớm hợp lệ — đã hoàn đủ ${bk.tienCoc.toLocaleString("vi-VN")}₫ tiền cọc và hoàn trả voucher (nếu có).`
        : "Hủy sớm hợp lệ nhưng cổng hoàn tiền chưa xong — phiếu chuyển Chờ hoàn cọc.",
    };
  }

  // Hủy muộn: mất cọc, mất voucher
  bk.trangThai = "Đã hủy";
  bk.thoiDiemHuyQuaHan = nowIsoLocal();
  if (["Chờ xác nhận", "Đã nhận"].includes(bk.trangThaiPhanCong) && bk.maTaiXe) {
    addNotification(state, "Tài xế", `Hủy chuyến ${bk.maDatXe}`, `Khách hàng hủy muộn: ${liDoHuy}`);
  }
  addNotification(
    state,
    "Khách hàng",
    `Đã hủy phiếu ${bk.maDatXe} (Mất cọc)`,
    `Hủy muộn không đạt điều kiện 24h nên không hoàn ${bk.tienCoc.toLocaleString("vi-VN")}₫ tiền cọc.`,
  );
  return { ok: true, early: false, trangThai: "Đã hủy", message: `Đã hủy muộn ${maDatXe} (mất cọc ${bk.tienCoc.toLocaleString("vi-VN")}₫).` };
}

export function process518_batchOverdueBookings(state) {
  const nowMs = Date.now();
  const hours24 = 24 * 60 * 60 * 1000;
  const expired = [];
  for (const bk of state.D8_phieuDatXe) {
    if (bk.trangThai !== "Đã xác nhận") continue;
    const pickupMs = new Date(bk.thoiGianNhan).getTime();
    if (nowMs <= pickupMs + hours24) continue;
    // Quy tắc 5.1.8: Có tài xế nhưng chưa có tài xế nhận -> bỏ qua (lỗi cửa hàng, tự hủy ở 5.1.7)
    if (bk.hinhThucThue === "Có tài xế" && bk.trangThaiPhanCong !== "Đã nhận") {
      continue;
    }
    bk.trangThai = "Quá hạn";
    bk.thoiDiemHuyQuaHan = nowIsoLocal();
    expired.push(bk.maDatXe);
    addNotification(
      state,
      "Khách hàng",
      `Phiếu đặt ${bk.maDatXe} quá hạn`,
      `Quá 24h so với giờ nhận dự kiến — tiền cọc ${bk.tienCoc.toLocaleString("vi-VN")}₫ không được hoàn.`,
    );
    if (bk.hinhThucThue === "Có tài xế" && bk.maTaiXe) {
      addNotification(state, "Tài xế", `Hủy chuyến quá hạn ${bk.maDatXe}`, "Khách không nhận xe quá 24 giờ.");
    }
  }
  state.meta.lastBatchRuns.b518 = `${nowIsoLocal()} (${expired.length} phiếu)`;
  return { ok: true, count: expired.length, expired };
}

export function process521_createContract(state, { maDatXe, xacNhanGiayTo = false }) {
  const bk = state.D8_phieuDatXe.find((b) => b.maDatXe === maDatXe);
  if (!bk || bk.trangThai !== "Đã xác nhận") {
    return { ok: false, reason: "Phiếu không tồn tại hoặc không ở trạng thái Đã xác nhận." };
  }
  const cus = state.D4_khachHang.find((k) => k.maKH === bk.maKH);
  if (!cus || cus.trangThai === "Cấm thuê") {
    return { ok: false, reason: "Khách hàng đang bị Cấm thuê." };
  }
  const car = state.D2_xe.find((x) => x.maXe === bk.maXe);
  if (!car || car.trangThai !== "Sẵn sàng") {
    return { ok: false, reason: "Xe hiện không ở trạng thái Sẵn sàng — đề nghị hủy do cửa hàng (5.1.7)." };
  }
  if (bk.hinhThucThue === "Tự lái" && (!xacNhanGiayTo || !cus.soGPLX)) {
    return { ok: false, reason: "Thuê Tự lái bắt buộc xác nhận đã kiểm tra CCCD và GPLX." };
  }
  if (bk.hinhThucThue === "Có tài xế" && bk.trangThaiPhanCong !== "Đã nhận") {
    return { ok: false, reason: "Chuyến Có tài xế cần tài xế xác nhận Đã nhận trước khi lập hợp đồng." };
  }

  const maHD = nextId("HD", state.D9_hopDongThue, "maHD");
  const contract = {
    maHD,
    maDatXe: bk.maDatXe,
    ngayLap: todayDateStr(),
    maKH: bk.maKH,
    maXe: bk.maXe,
    hinhThucThue: bk.hinhThucThue,
    maTaiXe: bk.maTaiXe || "",
    thoiGianNhanDuKien: bk.thoiGianNhan,
    thoiGianTraDuKien: bk.thoiGianTraDuKien,
    diemDon: bk.diemDon,
    donGiaThue: bk.donGiaThue,
    phuPhiQuaGio: bk.phuPhiQuaGio,
    phuPhiThieuNhienLieu: bk.phuPhiThieuNhienLieu,
    phiTaiXeNgay: bk.phiTaiXeNgay,
    tienCocDaThu: bk.tienCoc,
    maVoucher: bk.maVoucher,
    tiLeGiam: bk.tiLeGiam,
    tiLePhuThu: bk.tiLePhuThu,
    trangThai: "Chờ giao xe",
    thoiGianGiao: "",
    kmLucGiao: null,
    mucNhienLieuLucGiao: null,
    tinhTrangLucGiao: "",
    maNVGiao: "",
    thoiGianTra: "",
    thoiGianDonKhach: "",
    thoiGianTraKhach: "",
    kmLucTra: null,
    mucNhienLieuLucTra: null,
    tinhTrangLucTra: "",
    moTaHuHong: "",
    chiPhiHuHongUocTinh: 0,
    maNVNhan: "",
    bangTinhTien: null,
  };
  state.D9_hopDongThue.unshift(contract);
  bk.trangThai = "Đã lập HĐ";
  addNotification(state, "Khách hàng", `Đã lập Hợp đồng ${maHD}`, `Xe ${car.bienSo} (${bk.hinhThucThue}) đang chờ giao xe.`);
  return { ok: true, maHD, contract, message: `Đã lập Hợp đồng ${maHD} (Chờ giao xe).` };
}

export function process522_handoverCar(state, { maHD, maTaiXeNhanXe = "", thoiGianGiao, kmLucGiao, mucNhienLieuLucGiao, tinhTrangLucGiao = "", maNVGiao = "NV01" }) {
  const hd = state.D9_hopDongThue.find((h) => h.maHD === maHD);
  if (!hd || hd.trangThai !== "Chờ giao xe") {
    return { ok: false, reason: "Hợp đồng không tồn tại hoặc không ở trạng thái Chờ giao xe." };
  }
  if (hd.hinhThucThue === "Có tài xế" && maTaiXeNhanXe !== hd.maTaiXe) {
    return { ok: false, reason: `Sai tài xế nhận xe (HĐ phân công cho ${hd.maTaiXe}).` };
  }
  const km = Number(kmLucGiao);
  const fuel = Number(mucNhienLieuLucGiao);
  if (!thoiGianGiao || !Number.isFinite(km) || km < 0 || !Number.isFinite(fuel) || fuel < 0 || fuel > 100) {
    return { ok: false, reason: "Số km hoặc mức pin/nhiên liệu lúc giao không hợp lệ." };
  }
  const car = state.D2_xe.find((x) => x.maXe === hd.maXe);
  hd.thoiGianGiao = thoiGianGiao;
  hd.kmLucGiao = km;
  hd.mucNhienLieuLucGiao = fuel;
  hd.tinhTrangLucGiao = tinhTrangLucGiao || "Xe đầy đủ giấy tờ, thân vỏ đạt chuẩn";
  hd.maNVGiao = maNVGiao;
  hd.trangThai = "Đang thuê";
  if (car) {
    car.trangThai = "Đang thuê";
    car.soKm = Math.max(car.soKm, km);
    car.mucNhienLieu = fuel;
  }
  if (hd.hinhThucThue === "Tự lái") {
    addNotification(state, "Khách hàng", `Biên bản giao xe ${maHD}`, `Xe ${car?.bienSo}: ${km} km, nhiên liệu ${fuel}%.`);
  }
  return { ok: true, message: `Đã giao xe ${car?.bienSo} theo Hợp đồng ${maHD} (Đang thuê).` };
}

export function process531_532_533_returnCarAndComputeBill(state, payload) {
  const {
    maHD,
    thoiGianTra = "",
    thoiGianDonKhach = "",
    thoiGianTraKhach = "",
    kmLucTra,
    mucNhienLieuLucTra,
    tinhTrangLucTra = "",
    moTaHuHong = "",
    chiPhiHuHongUocTinh = 0,
    maNVNhan = "NV01",
  } = payload;

  const hd = state.D9_hopDongThue.find((h) => h.maHD === maHD);
  if (!hd || hd.trangThai !== "Đang thuê") {
    return { ok: false, reason: "Hợp đồng không tồn tại hoặc không ở trạng thái Đang thuê." };
  }
  const kmEnd = Number(kmLucTra);
  const fuelEnd = Number(mucNhienLieuLucTra);
  if (!Number.isFinite(kmEnd) || kmEnd < (hd.kmLucGiao || 0) || !Number.isFinite(fuelEnd) || fuelEnd < 0 || fuelEnd > 100) {
    return { ok: false, reason: "Số km trả phải >= km lúc giao và mức pin/nhiên liệu từ 0–100%." };
  }

  const endTimestamp = hd.hinhThucThue === "Có tài xế" ? thoiGianTraKhach || thoiGianTra : thoiGianTra;
  if (!endTimestamp) return { ok: false, reason: "Thiếu thời điểm kết thúc/trả xe." };

  const soNgayThue = roundUpDays(hd.thoiGianNhanDuKien, hd.thoiGianTraDuKien);
  const soGioTre = roundUpHours(hd.thoiGianTraDuKien, endTimestamp);
  const mucThieu = Math.max(0, (hd.mucNhienLieuLucGiao || 0) - fuelEnd);
  const soMucThieu10 = Math.ceil(mucThieu / 10);

  const phuPhiTreGio = soGioTre * hd.phuPhiQuaGio;
  const phuPhiNhienLieu = soMucThieu10 * hd.phuPhiThieuNhienLieu;
  const cleanDamage = String(moTaHuHong || "").trim();
  const phuPhiHuHong = hd.hinhThucThue === "Tự lái" && cleanDamage ? Math.max(0, Number(chiPhiHuHongUocTinh) || 0) : 0;

  const tienThue = soNgayThue * hd.donGiaThue;
  const phuThuUyTin = Math.round(tienThue * (hd.tiLePhuThu || 0));
  const giamGia = Math.round(tienThue * (hd.tiLeGiam || 0));
  const phiTaiXe = hd.hinhThucThue === "Có tài xế" ? soNgayThue * hd.phiTaiXeNgay : 0;
  const tongTien = tienThue + phuThuUyTin - giamGia + phiTaiXe + phuPhiTreGio + phuPhiHuHong + phuPhiNhienLieu;
  const soTienPhaiTra = tongTien - hd.tienCocDaThu;

  hd.thoiGianTra = thoiGianTra || endTimestamp;
  hd.thoiGianDonKhach = thoiGianDonKhach || hd.thoiGianGiao;
  hd.thoiGianTraKhach = thoiGianTraKhach || endTimestamp;
  hd.kmLucTra = kmEnd;
  hd.mucNhienLieuLucTra = fuelEnd;
  hd.tinhTrangLucTra = tinhTrangLucTra || (cleanDamage ? cleanDamage : "Đạt chuẩn khi trả xe");
  hd.moTaHuHong = cleanDamage;
  hd.chiPhiHuHongUocTinh = phuPhiHuHong;
  hd.maNVNhan = maNVNhan;
  hd.trangThai = "Đã trả xe";
  hd.bangTinhTien = {
    maHD: hd.maHD,
    maKH: hd.maKH,
    maXe: hd.maXe,
    thoiGianThueThucTe: `${hd.hinhThucThue === "Có tài xế" ? hd.thoiGianDonKhach : hd.thoiGianGiao} → ${endTimestamp}`,
    soNgayThue,
    soGioTre,
    tienThue,
    phuThuUyTin,
    giamGia,
    phiTaiXe,
    phuPhiTreGio,
    phuPhiHuHong,
    phuPhiNhienLieu,
    tongTien,
    tienCocDaTru: hd.tienCocDaThu,
    soTienPhaiTra,
  };

  const car = state.D2_xe.find((x) => x.maXe === hd.maXe);
  if (car) {
    car.soKm = kmEnd;
    car.mucNhienLieu = fuelEnd;
    car.trangThai = cleanDamage ? "Chờ bảo trì" : "Sẵn sàng";
  }

  // 5.3.1 -> 1.4.1 nếu có hư hỏng
  if (cleanDamage) {
    process141_createMaintenanceDamage(state, { maXe: hd.maXe, moTaHuHong: cleanDamage });
  }

  // 5.3.2 -> 2.3.1 / 2.3.2 / 3.4.2
  if (hd.hinhThucThue === "Tự lái") {
    if (soGioTre > 0) {
      process231_recordViolationOrFine(state, {
        source: "return_self",
        maHD: hd.maHD,
        loaiViPham: "Trả trễ",
        moTa: `Trả xe muộn ${soGioTre} giờ`,
        soTien: phuPhiTreGio,
      });
    }
    if (cleanDamage) {
      process231_recordViolationOrFine(state, {
        source: "return_self",
        maHD: hd.maHD,
        loaiViPham: "Hư hỏng xe",
        moTa: cleanDamage,
        soTien: phuPhiHuHong,
      });
    }
    if (soGioTre === 0 && !cleanDamage) {
      process232_updateCustomerTrust(state, { maKH: hd.maKH, delta: 5 });
    }
  } else {
    process232_updateCustomerTrust(state, { maKH: hd.maKH, delta: 5 });
    if (hd.maTaiXe) {
      process342_updateDriverTrust(state, { maTaiXe: hd.maTaiXe, delta: 5 });
    }
  }

  return { ok: true, bangTinhTien: hd.bangTinhTien, message: `Đã lập biên bản trả xe ${maHD} — Tổng cần thanh toán: ${soTienPhaiTra.toLocaleString("vi-VN")}₫.` };
}

export function process543_issueInvoice(state, { hd, hinhThucThanhToan, maGiaoDich = "", maNVThu = "" }) {
  const bill = hd.bangTinhTien;
  const maHoaDon = nextId("INV", state.D10_hoaDon, "maHoaDon");
  const invoice = {
    maHoaDon,
    maHD: hd.maHD,
    maKH: hd.maKH,
    maXe: hd.maXe,
    ngayLap: todayDateStr(),
    soNgayThue: bill.soNgayThue,
    tienThue: bill.tienThue,
    phuThuUyTin: bill.phuThuUyTin,
    giamGia: bill.giamGia,
    phiTaiXe: bill.phiTaiXe,
    phuPhiTreGio: bill.phuPhiTreGio,
    phuPhiHuHong: bill.phuPhiHuHong,
    phuPhiNhienLieu: bill.phuPhiNhienLieu,
    tongTien: bill.tongTien,
    tienCocDaTru: bill.tienCocDaTru,
    soTienThanhToan: bill.soTienPhaiTra,
    hinhThucThanhToan,
    maGiaoDich: hinhThucThanhToan === "Tiền mặt" ? "" : maGiaoDich,
    maNVThu: hinhThucThanhToan === "Tiền mặt" ? maNVThu : "",
  };
  state.D10_hoaDon.unshift(invoice);
  hd.trangThai = "Đã thanh toán";
  addNotification(
    state,
    "Khách hàng",
    `Hóa đơn thanh toán ${maHoaDon}`,
    `HĐ ${hd.maHD}: đã thanh toán ${bill.soTienPhaiTra.toLocaleString("vi-VN")}₫ (${hinhThucThanhToan}).`,
  );
  return { ok: true, invoice };
}

export function process541_payCash(state, { maHD, soTienDaThu, maNVThu = "NV01" }) {
  const hd = state.D9_hopDongThue.find((h) => h.maHD === maHD);
  if (!hd || hd.trangThai !== "Đã trả xe" || !hd.bangTinhTien) {
    return { ok: false, reason: "Hợp đồng không ở trạng thái Đã trả xe có bảng tính tiền." };
  }
  const paid = Number(soTienDaThu);
  if (!Number.isFinite(paid) || paid < hd.bangTinhTien.soTienPhaiTra) {
    return { ok: false, reason: `Số tiền thu (${paid.toLocaleString("vi-VN")}₫) nhỏ hơn số phải trả (${hd.bangTinhTien.soTienPhaiTra.toLocaleString("vi-VN")}₫).` };
  }
  const { invoice } = process543_issueInvoice(state, { hd, hinhThucThanhToan: "Tiền mặt", maNVThu });
  return { ok: true, invoice, message: `Thu tiền mặt thành công — đã xuất hóa đơn ${invoice.maHoaDon}.` };
}

export function process542_payOnline(state, { maHD, maKH, hinhThucTrucTuyen = "Chuyển khoản", gatewaySuccess = true }) {
  const hd = state.D9_hopDongThue.find((h) => h.maHD === maHD);
  if (!hd || hd.maKH !== maKH || hd.trangThai !== "Đã trả xe" || !hd.bangTinhTien) {
    return { ok: false, reason: "Hợp đồng không hợp lệ để thanh toán trực tuyến." };
  }
  if (!["Chuyển khoản", "Thẻ", "Ví điện tử"].includes(hinhThucTrucTuyen)) {
    return { ok: false, reason: "Hình thức thanh toán trực tuyến không hợp lệ." };
  }
  if (!gatewaySuccess) {
    return { ok: false, reason: "Giao dịch trực tuyến thất bại — vui lòng thử lại hoặc thanh toán tiền mặt tại quầy." };
  }
  const maGiaoDich = `PAY-${Date.now().toString().slice(-6)}`;
  const { invoice } = process543_issueInvoice(state, { hd, hinhThucThanhToan: hinhThucTrucTuyen, maGiaoDich });
  return { ok: true, invoice, message: `Thanh toán trực tuyến thành công — Hóa đơn ${invoice.maHoaDon} (${maGiaoDich}).` };
}


export function process61_updateParkingLot(state, { tenBai, diaChi, sucChua, tramSac }) {
  const cap = Number(sucChua);
  if (!String(tenBai).trim() || !String(diaChi).trim() || !Number.isFinite(cap) || cap <= 0 || !["Có", "Không"].includes(tramSac)) {
    return { ok: false, reason: "Tên bãi, Địa chỉ không được trống, Sức chứa > 0 và Trạm sạc phải là Có/Không." };
  }
  state.D11_baiDo = {
    tenBai: String(tenBai).trim(),
    diaChi: String(diaChi).trim(),
    sucChua: cap,
    tramSac,
  };
  return { ok: true, message: "Đã cập nhật thông tin bãi đỗ trung tâm (D11)." };
}

export function process62_getParkingStatus(state, filterTrangThai = "") {
  const parkedAll = state.D2_xe.filter((x) => x.trangThai !== "Đang thuê");
  const list = filterTrangThai ? state.D2_xe.filter((x) => x.trangThai === filterTrangThai) : parkedAll;
  const soXeDangDo = parkedAll.length;
  const sucChua = state.D11_baiDo.sucChua;
  const soChoTrong = Math.max(0, sucChua - soXeDangDo);
  return {
    baiDo: state.D11_baiDo,
    sucChua,
    soXeDangDo,
    soChoTrong,
    isFull: soXeDangDo > sucChua,
    list,
  };
}


export function process71_revenueReport(state, { fromDate, toDate }) {
  if (fromDate && toDate && fromDate > toDate) {
    return { ok: false, reason: "Khoảng thời gian không hợp lệ (Từ ngày phải <= Đến ngày)." };
  }
  const invoices = state.D10_hoaDon.filter((i) => (!fromDate || i.ngayLap >= fromDate) && (!toDate || i.ngayLap <= toDate));
  const forfeitedBookings = state.D8_phieuDatXe.filter((b) => {
    if (!["Đã hủy", "Quá hạn"].includes(b.trangThai)) return false;
    const d = String(b.thoiDiemHuyQuaHan || "").slice(0, 10);
    return d && (!fromDate || d >= fromDate) && (!toDate || d <= toDate);
  });

  const byDayMap = new Map();
  const byCarMap = new Map();
  let tongTienThue = 0;
  let tongPhuThuUyTin = 0;
  let tongGiamGia = 0;
  let tongPhiTaiXe = 0;
  let tongPhuPhi = 0;

  for (const inv of invoices) {
    tongTienThue += inv.tienThue;
    tongPhuThuUyTin += inv.phuThuUyTin;
    tongGiamGia += inv.giamGia;
    tongPhiTaiXe += inv.phiTaiXe;
    tongPhuPhi += inv.phuPhiTreGio + inv.phuPhiHuHong + inv.phuPhiNhienLieu;

    const dayRec = byDayMap.get(inv.ngayLap) || { ngayLap: inv.ngayLap, soHoaDon: 0, doanhThu: 0 };
    dayRec.soHoaDon += 1;
    dayRec.doanhThu += inv.tongTien;
    byDayMap.set(inv.ngayLap, dayRec);

    const car = state.D2_xe.find((x) => x.maXe === inv.maXe);
    const carRec = byCarMap.get(inv.maXe) || { maXe: inv.maXe, bienSo: car?.bienSo || inv.maXe, doanhThu: 0 };
    carRec.doanhThu += inv.tongTien;
    byCarMap.set(inv.maXe, carRec);
  }

  const tongCocMat = forfeitedBookings.reduce((s, b) => s + b.tienCoc, 0);
  const tongDoanhThu = tongTienThue + tongPhuThuUyTin - tongGiamGia + tongPhiTaiXe + tongPhuPhi + tongCocMat;

  return {
    ok: true,
    tongTienThue,
    tongPhuThuUyTin,
    tongGiamGia,
    tongPhiTaiXe,
    tongPhuPhi,
    tongCocMat,
    tongDoanhThu,
    soHoaDon: invoices.length,
    soCocMat: forfeitedBookings.length,
    byDay: Array.from(byDayMap.values()).sort((a, b) => a.ngayLap.localeCompare(b.ngayLap)),
    byCar: Array.from(byCarMap.values()).sort((a, b) => b.doanhThu - a.doanhThu),
  };
}

export function process72_utilizationReport(state, { fromDate, toDate }) {
  if (fromDate && toDate && fromDate > toDate) {
    return { ok: false, reason: "Khoảng thời gian không hợp lệ." };
  }
  const startMs = new Date(`${fromDate}T00:00:00`).getTime();
  const endMs = new Date(`${toDate}T23:59:59`).getTime();
  const periodDays = Math.max(1, Math.round((endMs - startMs) / (24 * 60 * 60 * 1000)));

  const rows = state.D2_xe.map((car) => {
    const loai = state.D1_loaiXe.find((t) => t.maLoaiXe === car.maLoaiXe);
    let soLuotThue = 0;
    let soNgayThue = 0;

    for (const hd of state.D9_hopDongThue) {
      if (hd.maXe !== car.maXe) continue;
      if (hd.trangThai === "Chờ giao xe") continue;
      const gStart = new Date(hd.thoiGianGiao || hd.thoiGianNhanDuKien).getTime();
      const gEnd = new Date(hd.thoiGianTra || hd.thoiGianTraDuKien).getTime();
      if (gStart <= endMs && gEnd >= startMs) {
        soLuotThue += 1;
        const overlapStart = Math.max(startMs, gStart);
        const overlapEnd = Math.min(endMs, gEnd);
        const daysInPeriod = Math.max(1, Math.ceil((overlapEnd - overlapStart) / (24 * 60 * 60 * 1000)));
        soNgayThue += daysInPeriod;
      }
    }
    const tiLeKhaiThac = Math.min(100, Math.round((soNgayThue / periodDays) * 1000) / 10);
    return {
      maXe: car.maXe,
      bienSo: car.bienSo,
      tenLoaiXe: loai?.tenLoaiXe || car.maLoaiXe,
      soLuotThue,
      soNgayThue,
      tiLeKhaiThac,
    };
  });

  return { ok: true, periodDays, rows: rows.sort((a, b) => b.tiLeKhaiThac - a.tiLeKhaiThac) };
}

export function process73_maintenanceReport(state, { fromDate, toDate }) {
  if (fromDate && toDate && fromDate > toDate) {
    return { ok: false, reason: "Khoảng thời gian không hợp lệ." };
  }
  const tickets = state.D3_phieuBaoTri.filter((t) => (!fromDate || t.ngayYeuCau >= fromDate) && (!toDate || t.ngayYeuCau <= toDate));
  const byCar = new Map();
  let tongChiPhi = 0;

  for (const t of tickets) {
    const rec = byCar.get(t.maXe) || { maXe: t.maXe, bienSo: t.bienSo, soLan: 0, liDoList: [], chiPhi: 0 };
    rec.soLan += 1;
    rec.liDoList.push(`${t.liDo}${t.trangThai === "Đang mở" ? " (Đang mở)" : ""}`);
    const cost = t.trangThai === "Hoàn tất" ? Number(t.chiPhi) || 0 : 0;
    rec.chiPhi += cost;
    tongChiPhi += cost;
    byCar.set(t.maXe, rec);
  }
  return { ok: true, tongChiPhi, rows: Array.from(byCar.values()) };
}
