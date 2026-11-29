use std::{path::PathBuf, sync::Arc};

use mongodb::{
    bson::{doc, Document},
    options::{ClientOptions, IndexOptions, ResolverConfig},
    Client, Database, IndexModel,
};
use serde_json::{json, Value};
use tokio::sync::Mutex;

use crate::models::{
    BaiDo, ChamCong, DiTre, HoaDon, HopDongThue, KhachHang, LoaiXe, NotificationItem, NhanVien,
    PhanCa, PhieuBaoTri, PhieuDatXe, TaiXe, TestimonialItem, UserAccount, ViPham, Voucher, Xe,
};

#[derive(Clone)]
pub struct AppState {
    pub client: Client,
    pub db: Database,
    pub jwt_secret: String,
    pub cookie_secure: bool,
    pub seed_demo_data: bool,
    pub booking_lock: Arc<Mutex<()>>,
    pub static_dir: PathBuf,
    pub assets_dir: PathBuf,
}

impl AppState {
    pub fn col_payments(&self) -> mongodb::Collection<crate::payments::PaymentRequest> {
        self.db.collection("payment_requests")
    }
    pub fn col_d1(&self) -> mongodb::Collection<LoaiXe> {
        self.db.collection("d1_loai_xe")
    }
    pub fn col_d2(&self) -> mongodb::Collection<Xe> {
        self.db.collection("d2_xe")
    }
    pub fn col_d3(&self) -> mongodb::Collection<PhieuBaoTri> {
        self.db.collection("d3_phieu_bao_tri")
    }
    pub fn col_d4(&self) -> mongodb::Collection<KhachHang> {
        self.db.collection("d4_khach_hang")
    }
    pub fn col_d5(&self) -> mongodb::Collection<ViPham> {
        self.db.collection("d5_vi_pham")
    }
    pub fn col_d6(&self) -> mongodb::Collection<NhanVien> {
        self.db.collection("d6_nhan_vien")
    }
    pub fn col_d7(&self) -> mongodb::Collection<ChamCong> {
        self.db.collection("d7_cham_cong")
    }
    pub fn col_d8(&self) -> mongodb::Collection<PhieuDatXe> {
        self.db.collection("d8_phieu_dat_xe")
    }
    pub fn col_d9(&self) -> mongodb::Collection<HopDongThue> {
        self.db.collection("d9_hop_dong_thue")
    }
    pub fn col_d10(&self) -> mongodb::Collection<HoaDon> {
        self.db.collection("d10_hoa_don")
    }
    pub fn col_d11(&self) -> mongodb::Collection<BaiDo> {
        self.db.collection("d11_bai_do")
    }
    pub fn col_d12(&self) -> mongodb::Collection<TaiXe> {
        self.db.collection("d12_tai_xe")
    }
    pub fn col_d13(&self) -> mongodb::Collection<Voucher> {
        self.db.collection("d13_voucher")
    }
    pub fn col_d14(&self) -> mongodb::Collection<PhanCa> {
        self.db.collection("d14_phan_ca")
    }
    pub fn col_d15(&self) -> mongodb::Collection<DiTre> {
        self.db.collection("d15_di_tre")
    }
    pub fn col_users(&self) -> mongodb::Collection<UserAccount> {
        self.db.collection("users")
    }
    pub fn col_notifications(&self) -> mongodb::Collection<NotificationItem> {
        self.db.collection("notifications")
    }
    pub fn col_testimonials(&self) -> mongodb::Collection<TestimonialItem> {
        self.db.collection("testimonials")
    }
}

pub async fn connect_mongo(uri: &str, db_name: &str) -> Result<(Client, Database), String> {
    let opts = match ClientOptions::parse(uri)
        .resolver_config(ResolverConfig::google())
        .await
    {
        Ok(o) => o,
        Err(_) => match ClientOptions::parse(uri)
            .resolver_config(ResolverConfig::cloudflare())
            .await
        {
            Ok(o) => o,
            Err(_) => ClientOptions::parse(uri)
                .await
                .map_err(|e| format!("Failed parsing MongoDB URI: {e}"))?,
        },
    };

    let client = Client::with_options(opts).map_err(|e| format!("Mongo client init error: {e}"))?;
    let db = client.database(db_name);
    db.run_command(doc! { "ping": 1 })
        .await
        .map_err(|e| format!("MongoDB Atlas ping failed: {e}"))?;

    Ok((client, db))
}

async fn make_idx(db: &Database, col: &str, keys: Document, unique: bool) -> Result<(), String> {
    let opts = if unique {
        Some(IndexOptions::builder().unique(true).build())
    } else {
        None
    };
    let model = match opts {
        Some(o) => IndexModel::builder().keys(keys).options(o).build(),
        None => IndexModel::builder().keys(keys).build(),
    };
    db.collection::<Document>(col).create_index(model).await
        .map_err(|e| format!("Cannot create index for {col}: {e}"))?;
    Ok(())
}

pub async fn ensure_indexes(state: &AppState) -> Result<(), String> {
    let db = &state.db;

    make_idx(db, "payment_requests", doc! { "id": 1 }, true).await?;
    make_idx(db, "payment_requests", doc! { "kind": 1, "referenceId": 1 }, true).await?;
    make_idx(db, "payment_requests", doc! { "customerId": 1, "createdAt": -1 }, false).await?;
    make_idx(db, "payment_requests", doc! { "status": 1, "createdAt": -1 }, false).await?;
    make_idx(db, "payment_requests", doc! { "status": 1, "expiresAt": 1 }, false).await?;
    let bank_reference_index = IndexModel::builder()
        .keys(doc! { "bankReference": 1 })
        .options(IndexOptions::builder().unique(true)
            .partial_filter_expression(doc! { "bankReference": { "$type": "string" } }).build())
        .build();
    db.collection::<Document>("payment_requests").create_index(bank_reference_index)
        .await.map_err(|e| format!("Cannot create unique payment bank reference index: {e}"))?;

    make_idx(db, "d1_loai_xe", doc! { "maLoaiXe": 1 }, true).await?;

    make_idx(db, "d2_xe", doc! { "maXe": 1 }, true).await?;
    make_idx(db, "d2_xe", doc! { "bienSo": 1 }, true).await?;
    make_idx(db, "d2_xe", doc! { "maLoaiXe": 1 }, false).await?;

    make_idx(db, "d3_phieu_bao_tri", doc! { "maPhieuBT": 1 }, true).await?;
    make_idx(db, "d3_phieu_bao_tri", doc! { "maXe": 1 }, false).await?;

    make_idx(db, "d4_khach_hang", doc! { "maKH": 1 }, true).await?;
    make_idx(db, "d4_khach_hang", doc! { "soCCCD": 1 }, true).await?;

    make_idx(db, "d5_vi_pham", doc! { "maViPham": 1 }, true).await?;
    make_idx(db, "d5_vi_pham", doc! { "maKH": 1 }, false).await?;
    make_idx(db, "d5_vi_pham", doc! { "maTaiXe": 1 }, false).await?;
    make_idx(db, "d5_vi_pham", doc! { "maHD": 1 }, false).await?;

    make_idx(db, "d6_nhan_vien", doc! { "maNV": 1 }, true).await?;

    make_idx(db, "d7_cham_cong", doc! { "maNV": 1, "ngayLam": 1 }, true).await?;

    make_idx(db, "d8_phieu_dat_xe", doc! { "maDatXe": 1 }, true).await?;
    make_idx(db, "d8_phieu_dat_xe", doc! { "maKH": 1 }, false).await?;
    make_idx(db, "d8_phieu_dat_xe", doc! { "maLoaiXe": 1 }, false).await?;
    make_idx(db, "d8_phieu_dat_xe", doc! { "maXe": 1 }, false).await?;
    make_idx(db, "d8_phieu_dat_xe", doc! { "maTaiXe": 1 }, false).await?;

    make_idx(db, "d9_hop_dong_thue", doc! { "maHD": 1 }, true).await?;
    make_idx(db, "d9_hop_dong_thue", doc! { "maDatXe": 1 }, true).await?;
    make_idx(db, "d9_hop_dong_thue", doc! { "maKH": 1 }, false).await?;
    make_idx(db, "d9_hop_dong_thue", doc! { "maXe": 1 }, false).await?;
    make_idx(db, "d9_hop_dong_thue", doc! { "maTaiXe": 1 }, false).await?;

    make_idx(db, "d10_hoa_don", doc! { "maHoaDon": 1 }, true).await?;
    make_idx(db, "d10_hoa_don", doc! { "maHD": 1 }, true).await?;
    make_idx(db, "d10_hoa_don", doc! { "maKH": 1 }, false).await?;
    make_idx(db, "d10_hoa_don", doc! { "maXe": 1 }, false).await?;

    make_idx(db, "d12_tai_xe", doc! { "maTaiXe": 1 }, true).await?;
    make_idx(db, "d12_tai_xe", doc! { "soCCCD": 1 }, true).await?;

    make_idx(db, "d13_voucher", doc! { "maVoucher": 1 }, true).await?;
    make_idx(db, "d13_voucher", doc! { "maKH": 1 }, false).await?;

    make_idx(db, "d14_phan_ca", doc! { "maNV": 1, "ngayLam": 1 }, true).await?;

    make_idx(db, "d15_di_tre", doc! { "maDiTre": 1 }, true).await?;
    make_idx(db, "d15_di_tre", doc! { "maNV": 1 }, false).await?;
    make_idx(db, "d15_di_tre", doc! { "maNV": 1, "ngayLam": 1 }, true).await?;

    make_idx(db, "users", doc! { "userId": 1 }, true).await?;
    make_idx(db, "users", doc! { "email": 1 }, true).await?;
    make_idx(db, "users", doc! { "linkedEntityId": 1 }, false).await?;

    Ok(())
}

async fn col_count(db: &Database, name: &str) -> Result<u64, mongodb::error::Error> {
    db.collection::<Document>(name).count_documents(doc! {}).await
}

pub async fn build_schema_relationships(state: &AppState) -> Value {
    let db = &state.db;
    let (
        c_d1,
        c_d2,
        c_d3,
        c_d4,
        c_d5,
        c_d6,
        c_d7,
        c_d8,
        c_d9,
        c_d10,
        c_d11,
        c_d12,
        c_d13,
        c_d14,
        c_d15,
        c_users,
    ) = tokio::join!(
        col_count(db, "d1_loai_xe"),
        col_count(db, "d2_xe"),
        col_count(db, "d3_phieu_bao_tri"),
        col_count(db, "d4_khach_hang"),
        col_count(db, "d5_vi_pham"),
        col_count(db, "d6_nhan_vien"),
        col_count(db, "d7_cham_cong"),
        col_count(db, "d8_phieu_dat_xe"),
        col_count(db, "d9_hop_dong_thue"),
        col_count(db, "d10_hoa_don"),
        col_count(db, "d11_bai_do"),
        col_count(db, "d12_tai_xe"),
        col_count(db, "d13_voucher"),
        col_count(db, "d14_phan_ca"),
        col_count(db, "d15_di_tre"),
        col_count(db, "users"),
    );

    let tables = json!([
        {
            "key": "loai_xe",
            "collection": "d1_loai_xe",
            "title": "Loại xe & Biểu giá",
            "group": "Đội xe & Bãi đỗ",
            "pk": "maLoaiXe",
            "fks": [],
            "docCount": c_d1.unwrap_or(0),
            "fields": [
                { "name": "maLoaiXe", "kind": "PK", "type": "String" },
                { "name": "tenLoaiXe", "kind": "ATTR", "type": "String" },
                { "name": "nhienLieu", "kind": "ATTR", "type": "String" },
                { "name": "soCho", "kind": "ATTR", "type": "Number" },
                { "name": "giaThueNgay", "kind": "ATTR", "type": "Int64" },
                { "name": "tienCoc", "kind": "ATTR", "type": "Int64" }
            ]
        },
        {
            "key": "xe",
            "collection": "d2_xe",
            "title": "Hồ sơ xe thực tế",
            "group": "Đội xe & Bãi đỗ",
            "pk": "maXe",
            "fks": ["maLoaiXe"],
            "docCount": c_d2.unwrap_or(0),
            "fields": [
                { "name": "maXe", "kind": "PK", "type": "String" },
                { "name": "bienSo", "kind": "UK", "type": "String" },
                { "name": "maLoaiXe", "kind": "FK", "type": "String" },
                { "name": "mau", "kind": "ATTR", "type": "String" },
                { "name": "trangThai", "kind": "ATTR", "type": "String" },
                { "name": "viTriO", "kind": "ATTR", "type": "Number" }
            ]
        },
        {
            "key": "phieu_bao_tri",
            "collection": "d3_phieu_bao_tri",
            "title": "Phiếu bảo trì xe",
            "group": "Đội xe & Bãi đỗ",
            "pk": "maPhieuBT",
            "fks": ["maXe"],
            "docCount": c_d3.unwrap_or(0),
            "fields": [
                { "name": "maPhieuBT", "kind": "PK", "type": "String" },
                { "name": "maXe", "kind": "FK", "type": "String" },
                { "name": "liDo", "kind": "ATTR", "type": "String" },
                { "name": "chiPhi", "kind": "ATTR", "type": "Int64" },
                { "name": "trangThai", "kind": "ATTR", "type": "String" }
            ]
        },
        {
            "key": "bai_do",
            "collection": "d11_bai_do",
            "title": "Bãi đỗ trung tâm",
            "group": "Đội xe & Bãi đỗ",
            "pk": "tenBai",
            "fks": [],
            "docCount": c_d11.unwrap_or(0),
            "fields": [
                { "name": "tenBai", "kind": "PK", "type": "String" },
                { "name": "diaChi", "kind": "ATTR", "type": "String" },
                { "name": "sucChua", "kind": "ATTR", "type": "Number" },
                { "name": "tramSac", "kind": "ATTR", "type": "String" }
            ]
        },
        {
            "key": "khach_hang",
            "collection": "d4_khach_hang",
            "title": "Khách hàng",
            "group": "Khách hàng & Giao dịch",
            "pk": "maKH",
            "fks": [],
            "docCount": c_d4.unwrap_or(0),
            "fields": [
                { "name": "maKH", "kind": "PK", "type": "String" },
                { "name": "soCCCD", "kind": "UK", "type": "String" },
                { "name": "hoTen", "kind": "ATTR", "type": "String" },
                { "name": "email", "kind": "ATTR", "type": "String" },
                { "name": "diemUyTin", "kind": "ATTR", "type": "Int64" },
                { "name": "hangKH", "kind": "ATTR", "type": "String" }
            ]
        },
        {
            "key": "voucher",
            "collection": "d13_voucher",
            "title": "Voucher ưu đãi VIP",
            "group": "Khách hàng & Giao dịch",
            "pk": "maVoucher",
            "fks": ["maKH"],
            "docCount": c_d13.unwrap_or(0),
            "fields": [
                { "name": "maVoucher", "kind": "PK", "type": "String" },
                { "name": "maKH", "kind": "FK", "type": "String" },
                { "name": "tiLeGiam", "kind": "ATTR", "type": "Float" },
                { "name": "hanDung", "kind": "ATTR", "type": "Date" },
                { "name": "trangThai", "kind": "ATTR", "type": "String" }
            ]
        },
        {
            "key": "phieu_dat_xe",
            "collection": "d8_phieu_dat_xe",
            "title": "Phiếu đặt xe & Cọc",
            "group": "Khách hàng & Giao dịch",
            "pk": "maDatXe",
            "fks": ["maKH", "maLoaiXe", "maXe", "maTaiXe", "maVoucher"],
            "docCount": c_d8.unwrap_or(0),
            "fields": [
                { "name": "maDatXe", "kind": "PK", "type": "String" },
                { "name": "maKH", "kind": "FK", "type": "String" },
                { "name": "maLoaiXe", "kind": "FK", "type": "String" },
                { "name": "maXe", "kind": "FK", "type": "String" },
                { "name": "maTaiXe", "kind": "FK", "type": "String" },
                { "name": "maVoucher", "kind": "FK", "type": "String" },
                { "name": "trangThai", "kind": "ATTR", "type": "String" }
            ]
        },
        {
            "key": "hop_dong_thue",
            "collection": "d9_hop_dong_thue",
            "title": "Hợp đồng thuê xe",
            "group": "Khách hàng & Giao dịch",
            "pk": "maHD",
            "fks": ["maDatXe", "maKH", "maXe", "maTaiXe", "maNVLap"],
            "docCount": c_d9.unwrap_or(0),
            "fields": [
                { "name": "maHD", "kind": "PK", "type": "String" },
                { "name": "maDatXe", "kind": "FK/UK", "type": "String" },
                { "name": "maKH", "kind": "FK", "type": "String" },
                { "name": "maXe", "kind": "FK", "type": "String" },
                { "name": "maTaiXe", "kind": "FK", "type": "String" },
                { "name": "maNVLap", "kind": "FK", "type": "String" },
                { "name": "trangThai", "kind": "ATTR", "type": "String" }
            ]
        },
        {
            "key": "hoa_don",
            "collection": "d10_hoa_don",
            "title": "Hóa đơn thanh toán",
            "group": "Khách hàng & Giao dịch",
            "pk": "maHoaDon",
            "fks": ["maHD", "maKH", "maXe", "maNVThu"],
            "docCount": c_d10.unwrap_or(0),
            "fields": [
                { "name": "maHoaDon", "kind": "PK", "type": "String" },
                { "name": "maHD", "kind": "FK/UK", "type": "String" },
                { "name": "maKH", "kind": "FK", "type": "String" },
                { "name": "maXe", "kind": "FK", "type": "String" },
                { "name": "maNVThu", "kind": "FK", "type": "String" },
                { "name": "tongTien", "kind": "ATTR", "type": "Int64" }
            ]
        },
        {
            "key": "vi_pham",
            "collection": "d5_vi_pham",
            "title": "Vi phạm & Phạt nguội",
            "group": "Khách hàng & Giao dịch",
            "pk": "maViPham",
            "fks": ["maHD", "maKH", "maTaiXe"],
            "docCount": c_d5.unwrap_or(0),
            "fields": [
                { "name": "maViPham", "kind": "PK", "type": "String" },
                { "name": "maHD", "kind": "FK", "type": "String" },
                { "name": "maKH", "kind": "FK", "type": "String" },
                { "name": "maTaiXe", "kind": "FK", "type": "String" },
                { "name": "loaiViPham", "kind": "ATTR", "type": "String" },
                { "name": "diemTru", "kind": "ATTR", "type": "Int64" }
            ]
        },
        {
            "key": "tai_xe",
            "collection": "d12_tai_xe",
            "title": "Đội ngũ tài xế",
            "group": "Tài xế & Nhân sự",
            "pk": "maTaiXe",
            "fks": [],
            "docCount": c_d12.unwrap_or(0),
            "fields": [
                { "name": "maTaiXe", "kind": "PK", "type": "String" },
                { "name": "soCCCD", "kind": "UK", "type": "String" },
                { "name": "hoTen", "kind": "ATTR", "type": "String" },
                { "name": "hangGPLX", "kind": "ATTR", "type": "String" },
                { "name": "diemUyTin", "kind": "ATTR", "type": "Int64" }
            ]
        },
        {
            "key": "nhan_vien",
            "collection": "d6_nhan_vien",
            "title": "Nhân viên vận hành",
            "group": "Tài xế & Nhân sự",
            "pk": "maNV",
            "fks": [],
            "docCount": c_d6.unwrap_or(0),
            "fields": [
                { "name": "maNV", "kind": "PK", "type": "String" },
                { "name": "hoTen", "kind": "ATTR", "type": "String" },
                { "name": "chucVu", "kind": "ATTR", "type": "String" },
                { "name": "luongTheoGio", "kind": "ATTR", "type": "Int64" },
                { "name": "trangThai", "kind": "ATTR", "type": "String" }
            ]
        },
        {
            "key": "phan_ca",
            "collection": "d14_phan_ca",
            "title": "Phân ca làm việc",
            "group": "Tài xế & Nhân sự",
            "pk": "maNV + ngayLam",
            "fks": ["maNV"],
            "docCount": c_d14.unwrap_or(0),
            "fields": [
                { "name": "maNV", "kind": "PK/FK", "type": "String" },
                { "name": "ngayLam", "kind": "PK", "type": "Date" },
                { "name": "gioVaoQuyDinh", "kind": "ATTR", "type": "Time" },
                { "name": "gioRaQuyDinh", "kind": "ATTR", "type": "Time" }
            ]
        },
        {
            "key": "cham_cong",
            "collection": "d7_cham_cong",
            "title": "Chấm công thực tế",
            "group": "Tài xế & Nhân sự",
            "pk": "maNV + ngayLam",
            "fks": ["maNV"],
            "docCount": c_d7.unwrap_or(0),
            "fields": [
                { "name": "maNV", "kind": "PK/FK", "type": "String" },
                { "name": "ngayLam", "kind": "PK", "type": "Date" },
                { "name": "gioVaoCa", "kind": "ATTR", "type": "Time" },
                { "name": "gioRaCa", "kind": "ATTR", "type": "Time" }
            ]
        },
        {
            "key": "di_tre",
            "collection": "d15_di_tre",
            "title": "Ghi nhận & Xử lý đi trễ",
            "group": "Tài xế & Nhân sự",
            "pk": "maDiTre",
            "fks": ["maNV"],
            "docCount": c_d15.unwrap_or(0),
            "fields": [
                { "name": "maDiTre", "kind": "PK", "type": "String" },
                { "name": "maNV", "kind": "FK", "type": "String" },
                { "name": "ngayLam", "kind": "ATTR", "type": "Date" },
                { "name": "soPhutTre", "kind": "ATTR", "type": "Int64" },
                { "name": "trangThai", "kind": "ATTR", "type": "String" }
            ]
        },
        {
            "key": "users",
            "collection": "users",
            "title": "Tài khoản & Phân quyền",
            "group": "Tài khoản",
            "pk": "userId",
            "fks": ["linkedEntityId"],
            "docCount": c_users.unwrap_or(0),
            "fields": [
                { "name": "userId", "kind": "PK", "type": "String" },
                { "name": "email", "kind": "UK", "type": "String" },
                { "name": "role", "kind": "ATTR", "type": "String" },
                { "name": "accountGroup", "kind": "ATTR", "type": "String" },
                { "name": "linkedEntityId", "kind": "FK", "type": "String" }
            ]
        }
    ]);

    let relationships = json!([
        { "id": "rel_xe_loaixe", "fromTable": "xe", "fromField": "maLoaiXe", "toTable": "loai_xe", "toField": "maLoaiXe", "cardinality": "N:1", "fromCard": "N", "toCard": "1", "description": "Mỗi xe thuộc về một loại xe và biểu giá" },
        { "id": "rel_bt_xe", "fromTable": "phieu_bao_tri", "fromField": "maXe", "toTable": "xe", "toField": "maXe", "cardinality": "N:1", "fromCard": "N", "toCard": "1", "description": "Một xe có nhiều phiếu bảo trì định kỳ hoặc hư hỏng" },
        { "id": "rel_vc_kh", "fromTable": "voucher", "fromField": "maKH", "toTable": "khach_hang", "toField": "maKH", "cardinality": "N:1", "fromCard": "N", "toCard": "1", "description": "Khách hàng VIP được cấp nhiều voucher theo kỳ" },
        { "id": "rel_dx_kh", "fromTable": "phieu_dat_xe", "fromField": "maKH", "toTable": "khach_hang", "toField": "maKH", "cardinality": "N:1", "fromCard": "N", "toCard": "1", "description": "Khách hàng tạo nhiều phiếu đặt giữ xe" },
        { "id": "rel_dx_lx", "fromTable": "phieu_dat_xe", "fromField": "maLoaiXe", "toTable": "loai_xe", "toField": "maLoaiXe", "cardinality": "N:1", "fromCard": "N", "toCard": "1", "description": "Phiếu đặt chốt đơn giá theo loại xe tại thời điểm đặt" },
        { "id": "rel_dx_xe", "fromTable": "phieu_dat_xe", "fromField": "maXe", "toTable": "xe", "toField": "maXe", "cardinality": "N:1", "fromCard": "N", "toCard": "1", "description": "Mỗi phiếu đặt giữ lịch cho một xe cụ thể" },
        { "id": "rel_dx_tx", "fromTable": "phieu_dat_xe", "fromField": "maTaiXe", "toTable": "tai_xe", "toField": "maTaiXe", "cardinality": "N:0..1", "fromCard": "N", "toCard": "0..1", "description": "Chuyến có tài xế được phân công cho một tài xế" },
        { "id": "rel_dx_vc", "fromTable": "phieu_dat_xe", "fromField": "maVoucher", "toTable": "voucher", "toField": "maVoucher", "cardinality": "0..1:0..1", "fromCard": "0..1", "toCard": "0..1", "description": "Mỗi voucher VIP dùng tối đa cho một phiếu đặt" },
        { "id": "rel_hd_dx", "fromTable": "hop_dong_thue", "fromField": "maDatXe", "toTable": "phieu_dat_xe", "toField": "maDatXe", "cardinality": "0..1:1", "fromCard": "0..1", "toCard": "1", "description": "Mỗi phiếu đặt sinh tối đa một hợp đồng thuê (chỉ mục duy nhất)" },
        { "id": "rel_hd_kh", "fromTable": "hop_dong_thue", "fromField": "maKH", "toTable": "khach_hang", "toField": "maKH", "cardinality": "N:1", "fromCard": "N", "toCard": "1", "description": "Khách hàng đứng tên hợp đồng thuê xe" },
        { "id": "rel_hd_xe", "fromTable": "hop_dong_thue", "fromField": "maXe", "toTable": "xe", "toField": "maXe", "cardinality": "N:1", "fromCard": "N", "toCard": "1", "description": "Hợp đồng gắn liền biên bản giao nhận của một xe" },
        { "id": "rel_hd_tx", "fromTable": "hop_dong_thue", "fromField": "maTaiXe", "toTable": "tai_xe", "toField": "maTaiXe", "cardinality": "N:0..1", "fromCard": "N", "toCard": "0..1", "description": "Tài xế điều khiển chuyến thuê có tài xế" },
        { "id": "rel_hd_nv", "fromTable": "hop_dong_thue", "fromField": "maNVLap", "toTable": "nhan_vien", "toField": "maNV", "cardinality": "N:1", "fromCard": "N", "toCard": "1", "description": "Nhân viên quầy lập hợp đồng tại bãi" },
        { "id": "rel_inv_hd", "fromTable": "hoa_don", "fromField": "maHD", "toTable": "hop_dong_thue", "toField": "maHD", "cardinality": "0..1:1", "fromCard": "0..1", "toCard": "1", "description": "Mỗi hợp đồng thanh toán một hóa đơn duy nhất" },
        { "id": "rel_inv_kh", "fromTable": "hoa_don", "fromField": "maKH", "toTable": "khach_hang", "toField": "maKH", "cardinality": "N:1", "fromCard": "N", "toCard": "1", "description": "Hóa đơn tích lũy doanh số xét hạng VIP 12 tháng" },
        { "id": "rel_inv_xe", "fromTable": "hoa_don", "fromField": "maXe", "toTable": "xe", "toField": "maXe", "cardinality": "N:1", "fromCard": "N", "toCard": "1", "description": "Hóa đơn thống kê doanh thu theo xe" },
        { "id": "rel_inv_nv", "fromTable": "hoa_don", "fromField": "maNVThu", "toTable": "nhan_vien", "toField": "maNV", "cardinality": "N:0..1", "fromCard": "N", "toCard": "0..1", "description": "Nhân viên thu tiền mặt tại quầy" },
        { "id": "rel_vp_hd", "fromTable": "vi_pham", "fromField": "maHD", "toTable": "hop_dong_thue", "toField": "maHD", "cardinality": "N:1", "fromCard": "N", "toCard": "1", "description": "Vi phạm phát sinh từ hợp đồng thuê hoặc phạt nguội" },
        { "id": "rel_vp_kh", "fromTable": "vi_pham", "fromField": "maKH", "toTable": "khach_hang", "toField": "maKH", "cardinality": "N:0..1", "fromCard": "N", "toCard": "0..1", "description": "Trừ điểm uy tín khách hàng tự lái" },
        { "id": "rel_vp_tx", "fromTable": "vi_pham", "fromField": "maTaiXe", "toTable": "tai_xe", "toField": "maTaiXe", "cardinality": "N:0..1", "fromCard": "N", "toCard": "0..1", "description": "Trừ điểm uy tín tài xế khi bị phạt nguội" },
        { "id": "rel_pc_nv", "fromTable": "phan_ca", "fromField": "maNV", "toTable": "nhan_vien", "toField": "maNV", "cardinality": "N:1", "fromCard": "N", "toCard": "1", "description": "Kế hoạch ca làm việc theo ngày của nhân viên" },
        { "id": "rel_cc_nv", "fromTable": "cham_cong", "fromField": "maNV", "toTable": "nhan_vien", "toField": "maNV", "cardinality": "N:1", "fromCard": "N", "toCard": "1", "description": "Giờ vào/ra ca thực tế dùng tính lương theo giờ" },
        { "id": "rel_dt_nv", "fromTable": "di_tre", "fromField": "maNV", "toTable": "nhan_vien", "toField": "maNV", "cardinality": "N:1", "fromCard": "N", "toCard": "1", "description": "Lịch sử đi trễ và mức xử lý cộng dồn của nhân viên" },
        { "id": "rel_usr_kh", "fromTable": "users", "fromField": "linkedEntityId", "toTable": "khach_hang", "toField": "maKH", "cardinality": "0..1:1", "fromCard": "0..1", "toCard": "1", "description": "Tài khoản khách hàng liên kết hồ sơ khách hàng" },
        { "id": "rel_usr_nv", "fromTable": "users", "fromField": "linkedEntityId", "toTable": "nhan_vien", "toField": "maNV", "cardinality": "0..1:1", "fromCard": "0..1", "toCard": "1", "description": "Tài khoản nhân viên liên kết hồ sơ nhân sự" },
        { "id": "rel_usr_tx", "fromTable": "users", "fromField": "linkedEntityId", "toTable": "tai_xe", "toField": "maTaiXe", "cardinality": "0..1:1", "fromCard": "0..1", "toCard": "1", "description": "Tài khoản tài xế liên kết hồ sơ tài xế" }
    ]);

    json!({
        "ok": true,
        "dbName": state.db.name(),
        "tables": tables,
        "relationships": relationships
    })
}
