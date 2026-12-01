use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoaiXe {
    pub ma_loai_xe: String,
    pub ten_loai_xe: String,
    pub nhien_lieu: String,
    pub hang: String,
    pub so_cho: u32,
    pub cau_hinh: String,
    pub gia_thue_ngay: i64,
    pub phu_phi_qua_gio: i64,
    pub phu_phi_thieu_nhien_lieu: i64,
    pub phi_tai_xe_ngay: i64,
    pub tien_coc: i64,
    pub image: String,
    #[serde(default)]
    pub mo_ta_xe: String,
    #[serde(default)]
    pub hop_so: String,
    #[serde(default)]
    pub muc_tieu_thu: String,
    #[serde(default)]
    pub tien_nghi: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Xe {
    pub ma_xe: String,
    pub bien_so: String,
    pub ma_loai_xe: String,
    #[serde(default = "default_ma_bai")]
    pub ma_bai: String,
    pub mau: String,
    pub nam_san_xuat: u32,
    pub so_km: i64,
    pub muc_nhien_lieu: i64,
    pub trang_thai: String,
    pub ngay_bao_tri_gan_nhat: String,
    pub km_bao_tri_gan_nhat: i64,
    #[serde(default = "default_bay")]
    pub vi_tri_o: u32,
}

fn default_bay() -> u32 {
    1
}

fn default_ma_bai() -> String {
    "BAI01".into()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PhieuBaoTri {
    #[serde(rename = "maPhieuBT")]
    pub ma_phieu_bt: String,
    pub ma_xe: String,
    pub bien_so: String,
    pub li_do: String,
    pub noi_dung_yeu_cau: String,
    pub ngay_yeu_cau: String,
    pub ngay_hoan_thanh: String,
    pub noi_dung_da_lam: String,
    pub chi_phi: i64,
    pub trang_thai: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KhachHang {
    #[serde(rename = "maKH")]
    pub ma_kh: String,
    pub ho_ten: String,
    pub ngay_sinh: String,
    pub sdt: String,
    pub email: String,
    #[serde(rename = "soCCCD")]
    pub so_cccd: String,
    #[serde(rename = "soGPLX")]
    pub so_gplx: String,
    pub diem_uy_tin: i64,
    pub trang_thai: String,
    #[serde(rename = "hangKH")]
    pub hang_kh: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChiTietPhatNguoi {
    pub so_thong_bao_phat: String,
    pub thoi_diem_vi_pham: String,
    pub noi_vi_pham: String,
    pub loi_vi_pham: String,
    pub muc_phat: i64,
    pub co_quan: String,
    #[serde(rename = "maNVNhap")]
    pub ma_nv_nhap: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ViPham {
    pub ma_vi_pham: String,
    pub doi_tuong: String,
    pub ma_doi_tuong: String,
    #[serde(rename = "maKH", default)]
    pub ma_kh: String,
    #[serde(default)]
    pub ma_tai_xe: String,
    #[serde(rename = "maHD")]
    pub ma_hd: String,
    #[serde(alias = "ngayGhiNhan")]
    pub ngay_vi_pham: String,
    pub loai_vi_pham: String,
    pub mo_ta: String,
    pub so_tien: i64,
    pub cach_xu_li: String,
    pub so_thong_bao_phat: String,
    pub chi_tiet_phat_nguoi: Option<ChiTietPhatNguoi>,
    pub diem_tru: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NhanVien {
    #[serde(rename = "maNV")]
    pub ma_nv: String,
    pub ho_ten: String,
    pub ngay_sinh: String,
    pub sdt: String,
    pub chuc_vu: String,
    pub luong_theo_gio: i64,
    pub trang_thai: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChamCong {
    #[serde(rename = "maNV")]
    pub ma_nv: String,
    pub ngay_lam: String,
    pub gio_vao_ca: String,
    pub gio_ra_ca: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PhieuDatXe {
    pub ma_dat_xe: String,
    #[serde(rename = "maKH")]
    pub ma_kh: String,
    pub ma_loai_xe: String,
    pub ma_xe: String,
    pub hinh_thuc_thue: String,
    pub thoi_gian_nhan: String,
    pub thoi_gian_tra_du_kien: String,
    pub diem_don: String,
    pub ma_voucher: String,
    pub ti_le_giam: f64,
    pub ti_le_phu_thu: f64,
    pub don_gia_thue: i64,
    pub phu_phi_qua_gio: i64,
    pub phu_phi_thieu_nhien_lieu: i64,
    pub phi_tai_xe_ngay: i64,
    pub tien_thue_du_kien: i64,
    pub tien_coc: i64,
    pub hinh_thuc_truc_tuyen: String,
    pub ma_giao_dich_coc: String,
    pub thoi_diem_coc: String,
    pub trang_thai: String,
    pub trang_thai_phan_cong: String,
    pub ma_tai_xe: String,
    pub ma_giao_dich_hoan: String,
    pub thoi_diem_huy_qua_han: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BangTinhTien {
    #[serde(rename = "maHD")]
    pub ma_hd: String,
    #[serde(rename = "maKH")]
    pub ma_kh: String,
    pub ma_xe: String,
    pub thoi_gian_thue_thuc_te: String,
    pub so_ngay_thue: i64,
    pub so_gio_tre: i64,
    pub tien_thue: i64,
    pub phu_thu_uy_tin: i64,
    pub giam_gia: i64,
    pub phi_tai_xe: i64,
    pub phu_phi_tre_gio: i64,
    pub phu_phi_hu_hong: i64,
    pub phu_phi_nhien_lieu: i64,
    pub tong_tien: i64,
    pub tien_coc_da_tru: i64,
    pub so_tien_phai_tra: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HopDongThue {
    #[serde(rename = "maHD")]
    pub ma_hd: String,
    pub ma_dat_xe: String,
    pub ngay_lap: String,
    #[serde(rename = "maNVLap", default)]
    pub ma_nv_lap: String,
    #[serde(rename = "maKH")]
    pub ma_kh: String,
    pub ma_xe: String,
    pub hinh_thuc_thue: String,
    pub ma_tai_xe: String,
    pub thoi_gian_nhan_du_kien: String,
    pub thoi_gian_tra_du_kien: String,
    pub diem_don: String,
    pub don_gia_thue: i64,
    pub phu_phi_qua_gio: i64,
    pub phu_phi_thieu_nhien_lieu: i64,
    pub phi_tai_xe_ngay: i64,
    pub tien_coc_da_thu: i64,
    pub ma_voucher: String,
    pub ti_le_giam: f64,
    pub ti_le_phu_thu: f64,
    pub trang_thai: String,
    pub thoi_gian_giao: String,
    pub km_luc_giao: Option<i64>,
    pub muc_nhien_lieu_luc_giao: Option<i64>,
    pub tinh_trang_luc_giao: String,
    #[serde(rename = "maNVGiao")]
    pub ma_nv_giao: String,
    pub thoi_gian_tra: String,
    pub thoi_gian_don_khach: String,
    pub thoi_gian_tra_khach: String,
    pub km_luc_tra: Option<i64>,
    pub muc_nhien_lieu_luc_tra: Option<i64>,
    pub tinh_trang_luc_tra: String,
    pub mo_ta_hu_hong: String,
    pub chi_phi_hu_hong_uoc_tinh: i64,
    #[serde(rename = "maNVNhan")]
    pub ma_nv_nhan: String,
    pub bang_tinh_tien: Option<BangTinhTien>,
    #[serde(default)]
    pub customer_acceptance_required: bool,
    #[serde(default)]
    pub customer_accepted_at: String,
    #[serde(default)]
    pub confirmation_ready_at: String,
    #[serde(default)]
    pub confirmation_deadline: String,
    #[serde(default)]
    pub customer_snapshot: Option<KhachHang>,
    #[serde(default)]
    pub car_snapshot: Option<Xe>,
    #[serde(default)]
    pub car_type_snapshot: Option<LoaiXe>,
    #[serde(default)]
    pub driver_snapshot: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HoaDon {
    pub ma_hoa_don: String,
    #[serde(rename = "maHD")]
    pub ma_hd: String,
    #[serde(rename = "maKH")]
    pub ma_kh: String,
    pub ma_xe: String,
    pub ngay_lap: String,
    #[serde(default)]
    pub thoi_gian_thue_thuc_te: String,
    pub so_ngay_thue: i64,
    pub tien_thue: i64,
    pub phu_thu_uy_tin: i64,
    pub giam_gia: i64,
    pub phi_tai_xe: i64,
    pub phu_phi_tre_gio: i64,
    pub phu_phi_hu_hong: i64,
    pub phu_phi_nhien_lieu: i64,
    pub tong_tien: i64,
    pub tien_coc_da_tru: i64,
    pub so_tien_thanh_toan: i64,
    pub hinh_thuc_thanh_toan: String,
    pub ma_giao_dich: String,
    #[serde(rename = "maNVThu")]
    pub ma_nv_thu: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BaiDo {
    #[serde(default = "default_ma_bai")]
    pub ma_bai: String,
    pub ten_bai: String,
    pub dia_chi: String,
    pub suc_chua: u32,
    pub tram_sac: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaiXe {
    pub ma_tai_xe: String,
    pub ho_ten: String,
    pub ngay_sinh: String,
    pub sdt: String,
    #[serde(rename = "soCCCD")]
    pub so_cccd: String,
    #[serde(rename = "soGPLX")]
    pub so_gplx: String,
    #[serde(rename = "hangGPLX")]
    pub hang_gplx: String,
    pub don_gia_cong_ngay: i64,
    pub diem_uy_tin: i64,
    pub trang_thai: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Voucher {
    pub ma_voucher: String,
    #[serde(rename = "maKH")]
    pub ma_kh: String,
    pub ti_le_giam: f64,
    pub ngay_cap: String,
    pub han_dung: String,
    pub trang_thai: String,
    pub ma_dat_xe_da_dung: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PhanCa {
    #[serde(rename = "maNV")]
    pub ma_nv: String,
    pub ngay_lam: String,
    pub gio_vao_quy_dinh: String,
    pub gio_ra_quy_dinh: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiTre {
    pub ma_di_tre: String,
    #[serde(rename = "maNV")]
    pub ma_nv: String,
    pub ngay_lam: String,
    pub gio_vao_quy_dinh: String,
    pub gio_vao_thuc_te: String,
    pub so_phut_tre: i64,
    pub trang_thai: String,
    pub lan_thu: Option<i64>,
    pub hinh_thuc_xu_li: String,
    pub danh_gia_li_do: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UserAccount {
    pub user_id: String,
    pub email: String,
    pub password_hash: String,
    pub ho_ten: String,
    pub role: String,
    #[serde(default)]
    pub account_group: String,
    pub linked_entity_id: String,
    pub active: bool,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PublicUser {
    pub user_id: String,
    pub email: String,
    pub ho_ten: String,
    pub role: String,
    #[serde(default)]
    pub account_group: String,
    pub linked_entity_id: String,
    pub active: bool,
    pub created_at: String,
}

impl From<&UserAccount> for PublicUser {
    fn from(u: &UserAccount) -> Self {
        let group = if u.account_group.is_empty() {
            if u.role == "customer" {
                "customer".to_string()
            } else {
                "internal".to_string()
            }
        } else {
            u.account_group.clone()
        };
        Self {
            user_id: u.user_id.clone(),
            email: u.email.clone(),
            ho_ten: u.ho_ten.clone(),
            role: u.role.clone(),
            account_group: group,
            linked_entity_id: u.linked_entity_id.clone(),
            active: u.active,
            created_at: u.created_at.clone(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationItem {
    pub id: String,
    pub actor: String,
    #[serde(default)]
    pub target_role: String,
    #[serde(default)]
    pub target_entity_id: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub read_by: Vec<String>,
    pub title: String,
    pub detail: String,
    pub created_at: String,
    pub read: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TestimonialItem {
    pub id: String,
    pub ten_khach_hang: String,
    pub vai_tro: String,
    pub xe_da_thue: String,
    pub so_sao: u8,
    pub noi_dung: String,
    pub ngay_danh_gia: String,
}
