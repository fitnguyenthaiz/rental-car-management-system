use chrono::{Duration, NaiveDate};
use mongodb::bson::doc;

use crate::auth::hash_password;
use crate::db::AppState;
use crate::time::vietnam_now;
use crate::models::{
    BaiDo, BangTinhTien, ChamCong, ChiTietPhatNguoi, DiTre, HoaDon, HopDongThue, KhachHang, LoaiXe,
    NhanVien, NotificationItem, PhanCa, PhieuBaoTri, PhieuDatXe, TaiXe, TestimonialItem,
    UserAccount, ViPham, Voucher, Xe,
};

fn d_offset(days: i64) -> String {
    (vietnam_now() + Duration::days(days))
        .format("%Y-%m-%d")
        .to_string()
}

fn dt_offset(days: i64, hour: u32, min: u32) -> String {
    let target = vietnam_now() + Duration::days(days);
    format!("{}T{:02}:{:02}", target.format("%Y-%m-%d"), hour, min)
}

pub async fn seed_if_empty(state: &AppState) -> Result<(), String> {
    if !state.seed_demo_data {
        return Ok(());
    }
    // Even a partially populated database belongs to the user. Never reset it
    // merely because it differs from this version of the demonstration data.
    let mut counts = Vec::new();
    for name in state.db.list_collection_names().await.map_err(|e| e.to_string())? {
        let count = state.db.collection::<mongodb::bson::Document>(&name)
            .count_documents(doc! {}).await
            .map_err(|e| format!("Cannot safely inspect collection {name}: {e}"))?;
        counts.push(count);
    }
    if !database_is_empty(&counts) {
        return Ok(());
    }
    let password_hashes = demo_password_hashes()?;
    seed_data(state, password_hashes).await
}

fn database_is_empty(counts: &[u64]) -> bool {
    counts.iter().all(|count| *count == 0)
}

fn demo_passwords_from(
    mut lookup: impl FnMut(&str) -> Option<String>,
) -> Result<[String; 17], String> {
    let mut passwords = std::array::from_fn(|_| String::new());
    for (index, password) in passwords.iter_mut().enumerate() {
        let name = format!("SEED_PASSWORD_USR{:02}", index + 1);
        let value = lookup(&name).ok_or_else(|| format!("{name} is required for demo seeding"))?;
        if value.chars().count() < 12 {
            return Err(format!("{name} must contain at least 12 characters"));
        }
        *password = value;
    }
    Ok(passwords)
}

fn demo_password_hashes() -> Result<[String; 17], String> {
    let passwords = demo_passwords_from(|name| std::env::var(name).ok())?;
    let mut hashes = std::array::from_fn(|_| String::new());
    for (hash, password) in hashes.iter_mut().zip(passwords) {
        *hash = hash_password(&password)?;
    }
    Ok(hashes)
}

#[cfg(test)]
mod tests {
    use super::{database_is_empty, demo_passwords_from};

    #[test]
    fn demo_passwords_have_no_public_default() {
        assert!(demo_passwords_from(|_| None).unwrap_err().contains("SEED_PASSWORD_USR01"));
        assert!(demo_passwords_from(|_| Some("short".into())).is_err());
        let configured = demo_passwords_from(|_| Some("x".repeat(12))).unwrap();
        assert_eq!(configured.len(), 17);
        assert!(demo_passwords_from(|name| {
            if name == "SEED_PASSWORD_USR17" { None } else { Some("x".repeat(12)) }
        }).unwrap_err().contains("SEED_PASSWORD_USR17"));
    }

    #[test]
    fn startup_never_reseeds_partially_populated_database() {
        assert!(!database_is_empty(&[0, 0, 1, 0]));
        assert!(!database_is_empty(&[20, 35, 1]));
        assert!(database_is_empty(&[]));
        assert!(database_is_empty(&[0, 0]));
    }
}

pub async fn seed_all_force(state: &AppState) -> Result<(), String> {
    if !state.seed_demo_data {
        return Err("Demo reseeding is disabled; SEED_DEMO_DATA must be true".into());
    }
    // Validate every password and hash before deleting or inserting any data.
    let password_hashes = demo_password_hashes()?;
    let cols = [
        "d1_loai_xe",
        "d2_xe",
        "d3_phieu_bao_tri",
        "d4_khach_hang",
        "d5_vi_pham",
        "d6_nhan_vien",
        "d7_cham_cong",
        "d8_phieu_dat_xe",
        "d9_hop_dong_thue",
        "d10_hoa_don",
        "d11_bai_do",
        "d12_tai_xe",
        "d13_voucher",
        "d14_phan_ca",
        "d15_di_tre",
        "users",
        "notifications",
        "testimonials",
    ];
    for c in cols {
        state.db.collection::<mongodb::bson::Document>(c).drop().await
            .map_err(|e| format!("Cannot reset collection {c}: {e}"))?;
    }
    seed_data(state, password_hashes).await
}

async fn seed_data(state: &AppState, password_hashes: [String; 17]) -> Result<(), String> {
    let today = d_offset(0);

    let d1 = vec![
        LoaiXe {
            ma_loai_xe: "LX01".into(),
            ten_loai_xe: "VinFast VF3 Plus".into(),
            nhien_lieu: "Điện".into(),
            hang: "VinFast".into(),
            so_cho: 4,
            cau_hinh: "Pin LFP 18.64 kWh · Số tự động · Đô thị".into(),
            gia_thue_ngay: 600_000,
            phu_phi_qua_gio: 60_000,
            phu_phi_thieu_nhien_lieu: 40_000,
            phi_tai_xe_ngay: 400_000,
            tien_coc: 500_000,
            image: "/assets/images/gdv-vf3.jpg".into(),
            mo_ta_xe: "Mẫu xe điện mini gọn nhẹ, dễ xoay trở nội đô, tầm hoạt động ~210 km/lần sạc.".into(),
            hop_so: "Số tự động (1 cấp)".into(),
            muc_tieu_thu: "8.9 kWh/100km".into(),
            tien_nghi: vec!["Màn hình cảm ứng 10 inch".into(), "Camera lùi".into(), "Kết nối Bluetooth".into()],
        },
        LoaiXe {
            ma_loai_xe: "LX02".into(),
            ten_loai_xe: "Toyota Vios 1.5G CVT".into(),
            nhien_lieu: "Xăng".into(),
            hang: "Toyota".into(),
            so_cho: 4,
            cau_hinh: "1.5L Dual VVT-i · Hộp số CVT · Sedan hạng B".into(),
            gia_thue_ngay: 600_000,
            phu_phi_qua_gio: 70_000,
            phu_phi_thieu_nhien_lieu: 60_000,
            phi_tai_xe_ngay: 450_000,
            tien_coc: 500_000,
            image: "/assets/images/gdv-vios.jpg".into(),
            mo_ta_xe: "Sedan bền bỉ tiết kiệm nhiên liệu, khoang hành lý rộng rãi cho công tác và gia đình.".into(),
            hop_so: "Tự động vô cấp CVT".into(),
            muc_tieu_thu: "5.8 L/100km".into(),
            tien_nghi: vec!["Apple CarPlay / Android Auto".into(), "Camera lùi".into(), "Ga tự động Cruise Control".into()],
        },
        LoaiXe {
            ma_loai_xe: "LX03".into(),
            ten_loai_xe: "Mazda 3 Luxury 1.5".into(),
            nhien_lieu: "Xăng".into(),
            hang: "Mazda".into(),
            so_cho: 4,
            cau_hinh: "1.5L SkyActiv-G · 6AT · Sedan hạng C".into(),
            gia_thue_ngay: 800_000,
            phu_phi_qua_gio: 80_000,
            phu_phi_thieu_nhien_lieu: 70_000,
            phi_tai_xe_ngay: 500_000,
            tien_coc: 700_000,
            image: "/assets/images/gdv-mazda3.jpg".into(),
            mo_ta_xe: "Thiết kế KODO sang trọng, màn hình HUD, nội thất da cao cấp và vận hành êm ái.".into(),
            hop_so: "Tự động 6 cấp".into(),
            muc_tieu_thu: "6.1 L/100km".into(),
            tien_nghi: vec!["Màn hình HUD kính lái".into(), "Ghế da chỉnh điện".into(), "Phanh tay điện tử & Auto Hold".into()],
        },
        LoaiXe {
            ma_loai_xe: "LX04".into(),
            ten_loai_xe: "Toyota Veloz Cross".into(),
            nhien_lieu: "Xăng".into(),
            hang: "Toyota".into(),
            so_cho: 7,
            cau_hinh: "1.5L Dual VVT-i · CVT · MPV 7 chỗ".into(),
            gia_thue_ngay: 900_000,
            phu_phi_qua_gio: 90_000,
            phu_phi_thieu_nhien_lieu: 80_000,
            phi_tai_xe_ngay: 500_000,
            tien_coc: 800_000,
            image: "/assets/images/gdv-veloz.jpg".into(),
            mo_ta_xe: "MPV 7 chỗ linh hoạt gập ghế, Toyota Safety Sense, phù hợp gia đình đi tỉnh.".into(),
            hop_so: "Tự động vô cấp CVT".into(),
            muc_tieu_thu: "6.3 L/100km".into(),
            tien_nghi: vec!["Camera 360 độ".into(), "Sạc không dây".into(), "Cảnh báo điểm mù".into()],
        },
        LoaiXe {
            ma_loai_xe: "LX05".into(),
            ten_loai_xe: "Mitsubishi Xpander Cross".into(),
            nhien_lieu: "Xăng".into(),
            hang: "Mitsubishi".into(),
            so_cho: 7,
            cau_hinh: "1.5L MIVEC · Gầm cao 225mm · 7 chỗ".into(),
            gia_thue_ngay: 1_000_000,
            phu_phi_qua_gio: 90_000,
            phu_phi_thieu_nhien_lieu: 80_000,
            phi_tai_xe_ngay: 500_000,
            tien_coc: 850_000,
            image: "/assets/images/gdv-xpander.jpg".into(),
            mo_ta_xe: "MPV lai SUV gầm cao, cách âm tốt và điều hòa 2 dàn mát sâu cho 7 hành khách.".into(),
            hop_so: "Tự động 4 cấp".into(),
            muc_tieu_thu: "6.9 L/100km".into(),
            tien_nghi: vec!["Camera 360 độ".into(), "Điều hòa 2 dàn độc lập".into(), "Kiểm soát vào cua AYC".into()],
        },
        LoaiXe {
            ma_loai_xe: "LX06".into(),
            ten_loai_xe: "Mitsubishi Xforce Ultimate".into(),
            nhien_lieu: "Xăng".into(),
            hang: "Mitsubishi".into(),
            so_cho: 5,
            cau_hinh: "1.5L MIVEC · CVT · Crossover 5 chỗ".into(),
            gia_thue_ngay: 1_200_000,
            phu_phi_qua_gio: 100_000,
            phu_phi_thieu_nhien_lieu: 80_000,
            phi_tai_xe_ngay: 550_000,
            tien_coc: 1_000_000,
            image: "/assets/images/gdv-xforce.jpg".into(),
            mo_ta_xe: "CUV đô thị thế hệ mới, 4 chế độ lái, loa Yamaha và cốp chỉnh điện rảnh tay.".into(),
            hop_so: "Tự động vô cấp CVT".into(),
            muc_tieu_thu: "6.4 L/100km".into(),
            tien_nghi: vec!["Âm thanh Yamaha Premium".into(), "Cốp điện rảnh tay".into(), "Màn hình giải trí 12.3 inch".into()],
        },
        LoaiXe {
            ma_loai_xe: "LX07".into(),
            ten_loai_xe: "Honda Civic RS 1.5 Turbo".into(),
            nhien_lieu: "Xăng".into(),
            hang: "Honda".into(),
            so_cho: 4,
            cau_hinh: "1.5L VTEC Turbo · CVT · Sedan thể thao".into(),
            gia_thue_ngay: 1_300_000,
            phu_phi_qua_gio: 110_000,
            phu_phi_thieu_nhien_lieu: 90_000,
            phi_tai_xe_ngay: 550_000,
            tien_coc: 1_100_000,
            image: "/assets/images/gdv-civic.jpg".into(),
            mo_ta_xe: "Động cơ Turbo mạnh mẽ 176 mã lực, Honda Sensing an toàn toàn diện.".into(),
            hop_so: "Tự động vô cấp CVT".into(),
            muc_tieu_thu: "6.5 L/100km".into(),
            tien_nghi: vec!["Honda Sensing".into(), "12 loa BOSE".into(), "Lẫy chuyển số thể thao".into()],
        },
        LoaiXe {
            ma_loai_xe: "LX08".into(),
            ten_loai_xe: "VinFast VF8 Eco".into(),
            nhien_lieu: "Điện".into(),
            hang: "VinFast".into(),
            so_cho: 5,
            cau_hinh: "Pin 87.7 kWh · Dual Motor AWD · 349HP".into(),
            gia_thue_ngay: 1_400_000,
            phu_phi_qua_gio: 120_000,
            phu_phi_thieu_nhien_lieu: 90_000,
            phi_tai_xe_ngay: 600_000,
            tien_coc: 1_200_000,
            image: "/assets/images/gdv-vf8.jpg".into(),
            mo_ta_xe: "SUV điện hạng D dẫn động 4 bánh, hỗ trợ ADAS thông minh và không gian rộng rãi.".into(),
            hop_so: "Số tự động (1 cấp)".into(),
            muc_tieu_thu: "19.5 kWh/100km".into(),
            tien_nghi: vec!["Màn hình trung tâm 15.6 inch".into(), "Gói hỗ trợ lái ADAS".into(), "Làm mát & sưởi ghế".into()],
        },
        LoaiXe {
            ma_loai_xe: "LX09".into(),
            ten_loai_xe: "Hyundai Custin 1.5T".into(),
            nhien_lieu: "Xăng".into(),
            hang: "Hyundai".into(),
            so_cho: 7,
            cau_hinh: "1.5L T-GDi · 8AT · Cửa trượt điện".into(),
            gia_thue_ngay: 1_500_000,
            phu_phi_qua_gio: 130_000,
            phu_phi_thieu_nhien_lieu: 100_000,
            phi_tai_xe_ngay: 600_000,
            tien_coc: 1_300_000,
            image: "/assets/images/gdv-custin.jpg".into(),
            mo_ta_xe: "MPV cửa lùa điện, hàng ghế thương gia ngả lưng và cửa sổ trời toàn cảnh.".into(),
            hop_so: "Tự động 8 cấp".into(),
            muc_tieu_thu: "7.4 L/100km".into(),
            tien_nghi: vec!["Cửa trượt điện 2 bên".into(), "Ghế thương gia chỉnh điện".into(), "Cửa sổ trời đôi".into()],
        },
        LoaiXe {
            ma_loai_xe: "LX10".into(),
            ten_loai_xe: "Toyota Camry 2.5Q".into(),
            nhien_lieu: "Xăng".into(),
            hang: "Toyota".into(),
            so_cho: 5,
            cau_hinh: "2.5L Dynamic Force · 8AT · Sedan hạng D".into(),
            gia_thue_ngay: 1_600_000,
            phu_phi_qua_gio: 140_000,
            phu_phi_thieu_nhien_lieu: 100_000,
            phi_tai_xe_ngay: 650_000,
            tien_coc: 1_400_000,
            image: "/assets/images/gdv-camry.jpg".into(),
            mo_ta_xe: "Sedan hạng sang đón đối tác, hàng ghế sau chỉnh điện và điều hòa 3 vùng độc lập.".into(),
            hop_so: "Tự động 8 cấp".into(),
            muc_tieu_thu: "7.1 L/100km".into(),
            tien_nghi: vec!["9 loa JBL".into(), "Điều hòa 3 vùng độc lập".into(), "Rèm che nắng chỉnh điện".into()],
        },
        LoaiXe {
            ma_loai_xe: "LX11".into(),
            ten_loai_xe: "VinFast VF9 Eco".into(),
            nhien_lieu: "Điện".into(),
            hang: "VinFast".into(),
            so_cho: 7,
            cau_hinh: "Pin 123 kWh · Dual Motor AWD · 7 chỗ Eco".into(),
            gia_thue_ngay: 2_100_000,
            phu_phi_qua_gio: 160_000,
            phu_phi_thieu_nhien_lieu: 110_000,
            phi_tai_xe_ngay: 700_000,
            tien_coc: 1_800_000,
            image: "/assets/images/gdv-vf9.jpg".into(),
            mo_ta_xe: "SUV điện cỡ lớn full-size, ghế cơ trưởng massage, vận hành êm tuyệt đối.".into(),
            hop_so: "Số tự động (1 cấp)".into(),
            muc_tieu_thu: "22.8 kWh/100km".into(),
            tien_nghi: vec!["Ghế cơ trưởng massage".into(), "Trần kính toàn cảnh".into(), "Cửa hít tự động".into()],
        },
        LoaiXe {
            ma_loai_xe: "LX12".into(),
            ten_loai_xe: "Kia Carnival Signature".into(),
            nhien_lieu: "Xăng".into(),
            hang: "Kia".into(),
            so_cho: 7,
            cau_hinh: "2.2L Smartstream · 8AT · MPV cao cấp".into(),
            gia_thue_ngay: 2_300_000,
            phu_phi_qua_gio: 180_000,
            phu_phi_thieu_nhien_lieu: 120_000,
            phi_tai_xe_ngay: 700_000,
            tien_coc: 2_000_000,
            image: "/assets/images/gdv-carnival.jpg".into(),
            mo_ta_xe: "Chuyên cơ mặt đất 7 chỗ rộng nhất phân khúc, lý tưởng cho gia đình & VIP.".into(),
            hop_so: "Tự động 8 cấp".into(),
            muc_tieu_thu: "7.8 L/100km".into(),
            tien_nghi: vec!["12 loa BOSE".into(), "Ghế VIP thư giãn 1 chạm".into(), "Camera 360 & ADAS".into()],
        },
        LoaiXe {
            ma_loai_xe: "LX13".into(),
            ten_loai_xe: "Kia K3 1.6 Premium".into(),
            nhien_lieu: "Xăng".into(),
            hang: "Kia".into(),
            so_cho: 5,
            cau_hinh: "1.6L Gamma · 6AT · Sedan hạng C".into(),
            gia_thue_ngay: 800_000,
            phu_phi_qua_gio: 80_000,
            phu_phi_thieu_nhien_lieu: 70_000,
            phi_tai_xe_ngay: 500_000,
            tien_coc: 700_000,
            image: "/assets/images/gdv-k3.jpg".into(),
            mo_ta_xe: "Sedan trẻ trung năng động, nội thất rộng rãi kèm cửa sổ trời và làm mát ghế trước.".into(),
            hop_so: "Tự động 6 cấp".into(),
            muc_tieu_thu: "6.4 L/100km".into(),
            tien_nghi: vec!["Cửa sổ trời".into(), "Sưởi & làm mát ghế trước".into(), "Sạc không dây Qi".into()],
        },
        LoaiXe {
            ma_loai_xe: "LX14".into(),
            ten_loai_xe: "Mazda CX-5 2.0L Premium".into(),
            nhien_lieu: "Xăng".into(),
            hang: "Mazda".into(),
            so_cho: 5,
            cau_hinh: "2.0L SkyActiv-G · 6AT · SUV 5 chỗ".into(),
            gia_thue_ngay: 1_100_000,
            phu_phi_qua_gio: 100_000,
            phu_phi_thieu_nhien_lieu: 80_000,
            phi_tai_xe_ngay: 550_000,
            tien_coc: 950_000,
            image: "/assets/images/gdv-cx5.jpg".into(),
            mo_ta_xe: "Crossover 5 chỗ thanh lịch, trang bị an toàn i-Activsense và 10 loa Bose sống động.".into(),
            hop_so: "Tự động 6 cấp".into(),
            muc_tieu_thu: "7.0 L/100km".into(),
            tien_nghi: vec!["10 loa BOSE".into(), "Cốp chỉnh điện".into(), "Gói an toàn i-Activsense".into()],
        },
        LoaiXe {
            ma_loai_xe: "LX15".into(),
            ten_loai_xe: "Hyundai Tucson 1.6 Turbo".into(),
            nhien_lieu: "Xăng".into(),
            hang: "Hyundai".into(),
            so_cho: 5,
            cau_hinh: "1.6L T-GDi · 7DCT AWD · SUV 5 chỗ".into(),
            gia_thue_ngay: 1_200_000,
            phu_phi_qua_gio: 110_000,
            phu_phi_thieu_nhien_lieu: 85_000,
            phi_tai_xe_ngay: 550_000,
            tien_coc: 1_000_000,
            image: "/assets/images/gdv-tucson.jpg".into(),
            mo_ta_xe: "SUV 5 chỗ tăng áp dẫn động 4 bánh HTRAC, thiết kế Parametric Dynamics ấn tượng.".into(),
            hop_so: "Ly hợp kép 7 cấp 7DCT".into(),
            muc_tieu_thu: "7.2 L/100km".into(),
            tien_nghi: vec!["Cửa sổ trời toàn cảnh".into(), "8 loa BOSE".into(), "Camera 360 & SmartSense".into()],
        },
        LoaiXe {
            ma_loai_xe: "LX16".into(),
            ten_loai_xe: "Toyota Innova Cross 2.0V".into(),
            nhien_lieu: "Xăng".into(),
            hang: "Toyota".into(),
            so_cho: 7,
            cau_hinh: "2.0L Dynamic Force · Direct Shift CVT · MPV 7 chỗ".into(),
            gia_thue_ngay: 1_300_000,
            phu_phi_qua_gio: 120_000,
            phu_phi_thieu_nhien_lieu: 90_000,
            phi_tai_xe_ngay: 600_000,
            tien_coc: 1_100_000,
            image: "/assets/images/gdv-innova.jpg".into(),
            mo_ta_xe: "MPV thế hệ khung gầm TNGA-C êm ái vượt trội, phù hợp di chuyển đường dài 7 người.".into(),
            hop_so: "Tự động vô cấp CVT".into(),
            muc_tieu_thu: "7.3 L/100km".into(),
            tien_nghi: vec!["Camera 360 độ".into(), "Cốp điện".into(), "Phanh tay điện tử & Auto Hold".into()],
        },
        LoaiXe {
            ma_loai_xe: "LX17".into(),
            ten_loai_xe: "Mercedes-Benz C200 Avantgarde".into(),
            nhien_lieu: "Xăng".into(),
            hang: "Mercedes-Benz".into(),
            so_cho: 5,
            cau_hinh: "1.5L Mild-Hybrid EQ Boost · 9G-TRONIC · Sedan hạng sang".into(),
            gia_thue_ngay: 2_500_000,
            phu_phi_qua_gio: 200_000,
            phu_phi_thieu_nhien_lieu: 150_000,
            phi_tai_xe_ngay: 800_000,
            tien_coc: 2_000_000,
            image: "/assets/images/gdv-c200.jpg".into(),
            mo_ta_xe: "Sedan hạng sang chuẩn Đức dành cho sự kiện, cưới hỏi và đưa đón lãnh đạo cấp cao.".into(),
            hop_so: "Tự động 9 cấp 9G-TRONIC".into(),
            muc_tieu_thu: "6.8 L/100km".into(),
            tien_nghi: vec!["MBUX 11.9 inch".into(), "Đèn viền nội thất 64 màu".into(), "Ghế da Artico nhớ 3 vị trí".into()],
        },
        LoaiXe {
            ma_loai_xe: "LX18".into(),
            ten_loai_xe: "VinFast VF9 Plus".into(),
            nhien_lieu: "Điện".into(),
            hang: "VinFast".into(),
            so_cho: 7,
            cau_hinh: "Pin 123 kWh · Dual Motor AWD 402HP · SUV hạng E".into(),
            gia_thue_ngay: 2_400_000,
            phu_phi_qua_gio: 180_000,
            phu_phi_thieu_nhien_lieu: 120_000,
            phi_tai_xe_ngay: 750_000,
            tien_coc: 2_000_000,
            image: "/assets/images/gdv-vf9.jpg".into(),
            mo_ta_xe: "Phiên bản VF9 Plus nâng cấp cấu hình ghế thương gia cao cấp, tầm hoạt động 602 km/lần sạc.".into(),
            hop_so: "Số tự động (1 cấp)".into(),
            muc_tieu_thu: "22.5 kWh/100km".into(),
            tien_nghi: vec!["Ghế cơ trưởng massage & thông gió".into(), "Màn hình hàng ghế sau".into(), "Hệ thống treo khí nén".into()],
        },
        LoaiXe {
            ma_loai_xe: "LX19".into(),
            ten_loai_xe: "Hyundai Accent 1.5AT Đặc Biệt".into(),
            nhien_lieu: "Xăng".into(),
            hang: "Hyundai".into(),
            so_cho: 5,
            cau_hinh: "1.5L Smartstream · IVT · Sedan hạng B".into(),
            gia_thue_ngay: 700_000,
            phu_phi_qua_gio: 70_000,
            phu_phi_thieu_nhien_lieu: 60_000,
            phi_tai_xe_ngay: 450_000,
            tien_coc: 600_000,
            image: "/assets/images/gdv-accent.jpg".into(),
            mo_ta_xe: "Sedan hạng B rộng rãi, vận hành êm ái, tiết kiệm nhiên liệu cho di chuyển hằng ngày.".into(),
            hop_so: "Tự động vô cấp IVT".into(),
            muc_tieu_thu: "5.9 L/100km".into(),
            tien_nghi: vec!["Màn hình giải trí 8 inch".into(), "Đề nổ từ xa Smart Key".into(), "Cửa gió hàng ghế sau".into()],
        },
        LoaiXe {
            ma_loai_xe: "LX20".into(),
            ten_loai_xe: "Honda City RS 1.5L".into(),
            nhien_lieu: "Xăng".into(),
            hang: "Honda".into(),
            so_cho: 5,
            cau_hinh: "1.5L DOHC i-VTEC · CVT · Sedan thể thao".into(),
            gia_thue_ngay: 750_000,
            phu_phi_qua_gio: 75_000,
            phu_phi_thieu_nhien_lieu: 65_000,
            phi_tai_xe_ngay: 450_000,
            tien_coc: 650_000,
            image: "/assets/images/gdv-city.jpg".into(),
            mo_ta_xe: "Sedan thể thao năng động, trang bị gói an toàn Honda Sensing và khoang cabin thoáng rộng.".into(),
            hop_so: "Tự động vô cấp CVT".into(),
            muc_tieu_thu: "5.7 L/100km".into(),
            tien_nghi: vec!["Gói an toàn Honda Sensing".into(), "Lẫy chuyển số trên vô lăng".into(), "Kết nối Honda CONNECT".into()],
        },
    ];
    state.col_d1().insert_many(d1.clone()).await.map_err(|e| e.to_string())?;

    let d2 = vec![
        Xe { ma_xe: "XE01".into(), bien_so: "51K-390.15".into(), ma_loai_xe: "LX01".into(), ma_bai: "BAI01".into(), mau: "Đỏ".into(), nam_san_xuat: 2025, so_km: 8400, muc_nhien_lieu: 92, trang_thai: "Sẵn sàng".into(), ngay_bao_tri_gan_nhat: d_offset(-35), km_bao_tri_gan_nhat: 6000, vi_tri_o: 1 },
        Xe { ma_xe: "XE02".into(), bien_so: "51K-412.08".into(), ma_loai_xe: "LX01".into(), ma_bai: "BAI01".into(), mau: "Đỏ".into(), nam_san_xuat: 2025, so_km: 14800, muc_nhien_lieu: 88, trang_thai: "Chờ bảo trì".into(), ngay_bao_tri_gan_nhat: d_offset(-95), km_bao_tri_gan_nhat: 9200, vi_tri_o: 2 },
        Xe { ma_xe: "XE03".into(), bien_so: "51H-682.19".into(), ma_loai_xe: "LX02".into(), ma_bai: "BAI01".into(), mau: "Trắng".into(), nam_san_xuat: 2024, so_km: 26300, muc_nhien_lieu: 95, trang_thai: "Sẵn sàng".into(), ngay_bao_tri_gan_nhat: d_offset(-20), km_bao_tri_gan_nhat: 25000, vi_tri_o: 3 },
        Xe { ma_xe: "XE04".into(), bien_so: "51G-883.41".into(), ma_loai_xe: "LX02".into(), ma_bai: "BAI01".into(), mau: "Trắng".into(), nam_san_xuat: 2024, so_km: 31200, muc_nhien_lieu: 78, trang_thai: "Đang thuê".into(), ngay_bao_tri_gan_nhat: d_offset(-45), km_bao_tri_gan_nhat: 29000, vi_tri_o: 4 },
        Xe { ma_xe: "XE05".into(), bien_so: "51K-704.22".into(), ma_loai_xe: "LX03".into(), ma_bai: "BAI01".into(), mau: "Đỏ Pha Lê".into(), nam_san_xuat: 2025, so_km: 19400, muc_nhien_lieu: 96, trang_thai: "Sẵn sàng".into(), ngay_bao_tri_gan_nhat: d_offset(-15), km_bao_tri_gan_nhat: 18500, vi_tri_o: 5 },
        Xe { ma_xe: "XE06".into(), bien_so: "51K-719.05".into(), ma_loai_xe: "LX03".into(), ma_bai: "BAI01".into(), mau: "Đỏ Pha Lê".into(), nam_san_xuat: 2024, so_km: 34100, muc_nhien_lieu: 85, trang_thai: "Đang bảo trì".into(), ngay_bao_tri_gan_nhat: d_offset(-160), km_bao_tri_gan_nhat: 28000, vi_tri_o: 6 },
        Xe { ma_xe: "XE07".into(), bien_so: "51K-999.68".into(), ma_loai_xe: "LX04".into(), ma_bai: "BAI01".into(), mau: "Trắng ngọc".into(), nam_san_xuat: 2025, so_km: 15200, muc_nhien_lieu: 94, trang_thai: "Sẵn sàng".into(), ngay_bao_tri_gan_nhat: d_offset(-28), km_bao_tri_gan_nhat: 14000, vi_tri_o: 8 },
        Xe { ma_xe: "XE08".into(), bien_so: "51H-441.23".into(), ma_loai_xe: "LX05".into(), ma_bai: "BAI01".into(), mau: "Đen bóng".into(), nam_san_xuat: 2025, so_km: 21500, muc_nhien_lieu: 90, trang_thai: "Sẵn sàng".into(), ngay_bao_tri_gan_nhat: d_offset(-32), km_bao_tri_gan_nhat: 20000, vi_tri_o: 9 },
        Xe { ma_xe: "XE09".into(), bien_so: "51K-518.92".into(), ma_loai_xe: "LX05".into(), ma_bai: "BAI01".into(), mau: "Đen bóng".into(), nam_san_xuat: 2024, so_km: 27900, muc_nhien_lieu: 68, trang_thai: "Đang thuê".into(), ngay_bao_tri_gan_nhat: d_offset(-40), km_bao_tri_gan_nhat: 26000, vi_tri_o: 10 },
        Xe { ma_xe: "XE10".into(), bien_so: "51K-812.44".into(), ma_loai_xe: "LX06".into(), ma_bai: "BAI01".into(), mau: "Trắng ngọc".into(), nam_san_xuat: 2025, so_km: 9800, muc_nhien_lieu: 92, trang_thai: "Sẵn sàng".into(), ngay_bao_tri_gan_nhat: d_offset(-22), km_bao_tri_gan_nhat: 8000, vi_tri_o: 12 },
        Xe { ma_xe: "XE11".into(), bien_so: "51K-672.11".into(), ma_loai_xe: "LX07".into(), ma_bai: "BAI01".into(), mau: "Trắng".into(), nam_san_xuat: 2025, so_km: 16200, muc_nhien_lieu: 90, trang_thai: "Sẵn sàng".into(), ngay_bao_tri_gan_nhat: d_offset(-18), km_bao_tri_gan_nhat: 15000, vi_tri_o: 13 },
        Xe { ma_xe: "XE12".into(), bien_so: "51K-888.12".into(), ma_loai_xe: "LX08".into(), ma_bai: "BAI01".into(), mau: "Bạc".into(), nam_san_xuat: 2025, so_km: 12300, muc_nhien_lieu: 94, trang_thai: "Sẵn sàng".into(), ngay_bao_tri_gan_nhat: d_offset(-25), km_bao_tri_gan_nhat: 11000, vi_tri_o: 15 },
        Xe { ma_xe: "XE13".into(), bien_so: "51K-889.03".into(), ma_loai_xe: "LX08".into(), ma_bai: "BAI01".into(), mau: "Bạc".into(), nam_san_xuat: 2025, so_km: 18600, muc_nhien_lieu: 45, trang_thai: "Đang bảo trì".into(), ngay_bao_tri_gan_nhat: d_offset(-190), km_bao_tri_gan_nhat: 12000, vi_tri_o: 45 },
        Xe { ma_xe: "XE14".into(), bien_so: "51K-621.77".into(), ma_loai_xe: "LX09".into(), ma_bai: "BAI01".into(), mau: "Trắng đen".into(), nam_san_xuat: 2025, so_km: 14100, muc_nhien_lieu: 89, trang_thai: "Sẵn sàng".into(), ngay_bao_tri_gan_nhat: d_offset(-20), km_bao_tri_gan_nhat: 12500, vi_tri_o: 17 },
        Xe { ma_xe: "XE15".into(), bien_so: "51H-905.33".into(), ma_loai_xe: "LX10".into(), ma_bai: "BAI01".into(), mau: "Nâu đen".into(), nam_san_xuat: 2024, so_km: 24500, muc_nhien_lieu: 91, trang_thai: "Sẵn sàng".into(), ngay_bao_tri_gan_nhat: d_offset(-30), km_bao_tri_gan_nhat: 22000, vi_tri_o: 20 },
        Xe { ma_xe: "XE16".into(), bien_so: "51K-936.19".into(), ma_loai_xe: "LX11".into(), ma_bai: "BAI01".into(), mau: "Xám titan".into(), nam_san_xuat: 2025, so_km: 10900, muc_nhien_lieu: 95, trang_thai: "Sẵn sàng".into(), ngay_bao_tri_gan_nhat: d_offset(-14), km_bao_tri_gan_nhat: 10000, vi_tri_o: 23 },
        Xe { ma_xe: "XE17".into(), bien_so: "51K-966.66".into(), ma_loai_xe: "LX12".into(), ma_bai: "BAI01".into(), mau: "Trắng".into(), nam_san_xuat: 2025, so_km: 11200, muc_nhien_lieu: 96, trang_thai: "Sẵn sàng".into(), ngay_bao_tri_gan_nhat: d_offset(-12), km_bao_tri_gan_nhat: 10000, vi_tri_o: 26 },
        Xe { ma_xe: "XE18".into(), bien_so: "51K-968.86".into(), ma_loai_xe: "LX12".into(), ma_bai: "BAI01".into(), mau: "Trắng".into(), nam_san_xuat: 2025, so_km: 13700, muc_nhien_lieu: 82, trang_thai: "Đang thuê".into(), ngay_bao_tri_gan_nhat: d_offset(-30), km_bao_tri_gan_nhat: 11000, vi_tri_o: 28 },
        Xe { ma_xe: "XE19".into(), bien_so: "51K-345.09".into(), ma_loai_xe: "LX03".into(), ma_bai: "BAI01".into(), mau: "Đỏ Pha Lê".into(), nam_san_xuat: 2025, so_km: 9300, muc_nhien_lieu: 93, trang_thai: "Sẵn sàng".into(), ngay_bao_tri_gan_nhat: d_offset(-19), km_bao_tri_gan_nhat: 8000, vi_tri_o: 31 },
        Xe { ma_xe: "XE20".into(), bien_so: "51H-277.84".into(), ma_loai_xe: "LX04".into(), ma_bai: "BAI01".into(), mau: "Trắng ngọc".into(), nam_san_xuat: 2024, so_km: 21400, muc_nhien_lieu: 90, trang_thai: "Sẵn sàng".into(), ngay_bao_tri_gan_nhat: d_offset(-27), km_bao_tri_gan_nhat: 19000, vi_tri_o: 34 },
        Xe { ma_xe: "XE21".into(), bien_so: "51K-502.18".into(), ma_loai_xe: "LX13".into(), ma_bai: "BAI01".into(), mau: "Đen bóng".into(), nam_san_xuat: 2025, so_km: 12100, muc_nhien_lieu: 94, trang_thai: "Sẵn sàng".into(), ngay_bao_tri_gan_nhat: d_offset(-16), km_bao_tri_gan_nhat: 10000, vi_tri_o: 7 },
        Xe { ma_xe: "XE22".into(), bien_so: "51K-615.49".into(), ma_loai_xe: "LX14".into(), ma_bai: "BAI01".into(), mau: "Trắng ngọc".into(), nam_san_xuat: 2025, so_km: 10400, muc_nhien_lieu: 92, trang_thai: "Sẵn sàng".into(), ngay_bao_tri_gan_nhat: d_offset(-14), km_bao_tri_gan_nhat: 9000, vi_tri_o: 11 },
        Xe { ma_xe: "XE23".into(), bien_so: "51K-738.26".into(), ma_loai_xe: "LX15".into(), ma_bai: "BAI01".into(), mau: "Đỏ đô".into(), nam_san_xuat: 2025, so_km: 9600, muc_nhien_lieu: 95, trang_thai: "Sẵn sàng".into(), ngay_bao_tri_gan_nhat: d_offset(-10), km_bao_tri_gan_nhat: 8000, vi_tri_o: 14 },
        Xe { ma_xe: "XE24".into(), bien_so: "51K-844.71".into(), ma_loai_xe: "LX16".into(), ma_bai: "BAI01".into(), mau: "Trắng ngọc".into(), nam_san_xuat: 2025, so_km: 11500, muc_nhien_lieu: 91, trang_thai: "Sẵn sàng".into(), ngay_bao_tri_gan_nhat: d_offset(-21), km_bao_tri_gan_nhat: 10000, vi_tri_o: 16 },
        Xe { ma_xe: "XE25".into(), bien_so: "51K-990.55".into(), ma_loai_xe: "LX17".into(), ma_bai: "BAI01".into(), mau: "Trắng".into(), nam_san_xuat: 2025, so_km: 7800, muc_nhien_lieu: 96, trang_thai: "Sẵn sàng".into(), ngay_bao_tri_gan_nhat: d_offset(-9), km_bao_tri_gan_nhat: 6000, vi_tri_o: 18 },
        Xe { ma_xe: "XE26".into(), bien_so: "51K-952.89".into(), ma_loai_xe: "LX18".into(), ma_bai: "BAI01".into(), mau: "Xám titan".into(), nam_san_xuat: 2025, so_km: 6400, muc_nhien_lieu: 97, trang_thai: "Sẵn sàng".into(), ngay_bao_tri_gan_nhat: d_offset(-8), km_bao_tri_gan_nhat: 5000, vi_tri_o: 19 },
        Xe { ma_xe: "XE27".into(), bien_so: "51K-391.27".into(), ma_loai_xe: "LX01".into(), ma_bai: "BAI01".into(), mau: "Đỏ".into(), nam_san_xuat: 2025, so_km: 5200, muc_nhien_lieu: 96, trang_thai: "Sẵn sàng".into(), ngay_bao_tri_gan_nhat: d_offset(-11), km_bao_tri_gan_nhat: 4000, vi_tri_o: 21 },
        Xe { ma_xe: "XE28".into(), bien_so: "51K-428.36".into(), ma_loai_xe: "LX02".into(), ma_bai: "BAI01".into(), mau: "Trắng".into(), nam_san_xuat: 2025, so_km: 11300, muc_nhien_lieu: 93, trang_thai: "Sẵn sàng".into(), ngay_bao_tri_gan_nhat: d_offset(-15), km_bao_tri_gan_nhat: 10000, vi_tri_o: 22 },
        Xe { ma_xe: "XE29".into(), bien_so: "51K-705.44".into(), ma_loai_xe: "LX03".into(), ma_bai: "BAI01".into(), mau: "Đỏ Pha Lê".into(), nam_san_xuat: 2025, so_km: 8900, muc_nhien_lieu: 95, trang_thai: "Sẵn sàng".into(), ngay_bao_tri_gan_nhat: d_offset(-13), km_bao_tri_gan_nhat: 8000, vi_tri_o: 24 },
        Xe { ma_xe: "XE30".into(), bien_so: "51K-998.12".into(), ma_loai_xe: "LX04".into(), ma_bai: "BAI01".into(), mau: "Trắng ngọc".into(), nam_san_xuat: 2025, so_km: 10200, muc_nhien_lieu: 92, trang_thai: "Sẵn sàng".into(), ngay_bao_tri_gan_nhat: d_offset(-17), km_bao_tri_gan_nhat: 9000, vi_tri_o: 25 },
        Xe { ma_xe: "XE31".into(), bien_so: "51K-509.63".into(), ma_loai_xe: "LX13".into(), ma_bai: "BAI01".into(), mau: "Đen bóng".into(), nam_san_xuat: 2025, so_km: 7600, muc_nhien_lieu: 94, trang_thai: "Sẵn sàng".into(), ngay_bao_tri_gan_nhat: d_offset(-12), km_bao_tri_gan_nhat: 6000, vi_tri_o: 27 },
        Xe { ma_xe: "XE32".into(), bien_so: "51K-601.19".into(), ma_loai_xe: "LX19".into(), ma_bai: "BAI01".into(), mau: "Trắng".into(), nam_san_xuat: 2025, so_km: 6800, muc_nhien_lieu: 95, trang_thai: "Sẵn sàng".into(), ngay_bao_tri_gan_nhat: d_offset(-9), km_bao_tri_gan_nhat: 5000, vi_tri_o: 29 },
        Xe { ma_xe: "XE33".into(), bien_so: "51K-602.85".into(), ma_loai_xe: "LX19".into(), ma_bai: "BAI01".into(), mau: "Trắng".into(), nam_san_xuat: 2025, so_km: 5900, muc_nhien_lieu: 97, trang_thai: "Sẵn sàng".into(), ngay_bao_tri_gan_nhat: d_offset(-7), km_bao_tri_gan_nhat: 5000, vi_tri_o: 30 },
        Xe { ma_xe: "XE34".into(), bien_so: "51K-771.24".into(), ma_loai_xe: "LX20".into(), ma_bai: "BAI01".into(), mau: "Trắng".into(), nam_san_xuat: 2025, so_km: 7200, muc_nhien_lieu: 94, trang_thai: "Sẵn sàng".into(), ngay_bao_tri_gan_nhat: d_offset(-10), km_bao_tri_gan_nhat: 6000, vi_tri_o: 32 },
        Xe { ma_xe: "XE35".into(), bien_so: "51K-772.90".into(), ma_loai_xe: "LX20".into(), ma_bai: "BAI01".into(), mau: "Trắng".into(), nam_san_xuat: 2025, so_km: 6100, muc_nhien_lieu: 96, trang_thai: "Sẵn sàng".into(), ngay_bao_tri_gan_nhat: d_offset(-6), km_bao_tri_gan_nhat: 5000, vi_tri_o: 33 },
    ];
    state.col_d2().insert_many(d2.clone()).await.map_err(|e| e.to_string())?;

    let d3 = vec![
        PhieuBaoTri {
            ma_phieu_bt: "BT01".into(),
            ma_xe: "XE13".into(),
            bien_so: "51K-889.03".into(),
            li_do: "Định kỳ".into(),
            noi_dung_yeu_cau: "Bảo dưỡng mốc 18.000 km & cân bằng pin cao áp".into(),
            ngay_yeu_cau: d_offset(-2),
            ngay_hoan_thanh: "".into(),
            noi_dung_da_lam: "".into(),
            chi_phi: 0,
            trang_thai: "Đang mở".into(),
        },
        PhieuBaoTri {
            ma_phieu_bt: "BT02".into(),
            ma_xe: "XE06".into(),
            bien_so: "51K-719.05".into(),
            li_do: "Hư hỏng".into(),
            noi_dung_yeu_cau: "Trầy cản trước bên phải & thay cảm biến áp suất lốp".into(),
            ngay_yeu_cau: d_offset(-1),
            ngay_hoan_thanh: "".into(),
            noi_dung_da_lam: "".into(),
            chi_phi: 0,
            trang_thai: "Đang mở".into(),
        },
        PhieuBaoTri {
            ma_phieu_bt: "BT03".into(),
            ma_xe: "XE05".into(),
            bien_so: "51K-704.22".into(),
            li_do: "Định kỳ".into(),
            noi_dung_yeu_cau: "Thay dầu nhớt, lọc gió điều hòa và đảo lốp 18.000 km".into(),
            ngay_yeu_cau: d_offset(-16),
            ngay_hoan_thanh: d_offset(-15),
            noi_dung_da_lam: "Đã thay nhớt Castrol 5W30, lọc gió và cân chỉnh thước lái".into(),
            chi_phi: 2_800_000,
            trang_thai: "Hoàn tất".into(),
        },
        PhieuBaoTri {
            ma_phieu_bt: "BT04".into(),
            ma_xe: "XE17".into(),
            bien_so: "51K-966.66".into(),
            li_do: "Định kỳ".into(),
            noi_dung_yeu_cau: "Kiểm tra tổng quát 10.000 km".into(),
            ngay_yeu_cau: d_offset(-13),
            ngay_hoan_thanh: d_offset(-12),
            noi_dung_da_lam: "Thay lọc dầu, vệ sinh phanh 4 bánh, cập nhật phần mềm".into(),
            chi_phi: 4_200_000,
            trang_thai: "Hoàn tất".into(),
        },
        PhieuBaoTri {
            ma_phieu_bt: "BT05".into(),
            ma_xe: "XE03".into(),
            bien_so: "51H-682.19".into(),
            li_do: "Định kỳ".into(),
            noi_dung_yeu_cau: "Bảo dưỡng 20.000 km".into(),
            ngay_yeu_cau: "2025-01-12".into(),
            ngay_hoan_thanh: "2025-01-14".into(),
            noi_dung_da_lam: "Thay nhớt, lọc gió động cơ và cân bằng động 4 bánh".into(),
            chi_phi: 800_000,
            trang_thai: "Hoàn tất".into(),
        },
        PhieuBaoTri {
            ma_phieu_bt: "BT06".into(),
            ma_xe: "XE05".into(),
            bien_so: "51K-704.22".into(),
            li_do: "Hư hỏng".into(),
            noi_dung_yeu_cau: "Thay bộ ly hợp và sửa hệ thống treo trước".into(),
            ngay_yeu_cau: "2025-03-10".into(),
            ngay_hoan_thanh: "2025-03-15".into(),
            noi_dung_da_lam: "Thay mới giảm xóc trước, cân chỉnh góc đặt bánh xe".into(),
            chi_phi: 6_800_000,
            trang_thai: "Hoàn tất".into(),
        },
        PhieuBaoTri {
            ma_phieu_bt: "BT07".into(),
            ma_xe: "XE16".into(),
            bien_so: "51K-936.19".into(),
            li_do: "Định kỳ".into(),
            noi_dung_yeu_cau: "Kiểm tra hệ thống pin & phanh tái sinh".into(),
            ngay_yeu_cau: "2025-04-19".into(),
            ngay_hoan_thanh: "2025-04-20".into(),
            noi_dung_da_lam: "Cập nhật phần mềm BMS, vệ sinh má phanh".into(),
            chi_phi: 1_500_000,
            trang_thai: "Hoàn tất".into(),
        },
        PhieuBaoTri {
            ma_phieu_bt: "BT08".into(),
            ma_xe: "XE14".into(),
            bien_so: "51K-621.77".into(),
            li_do: "Định kỳ".into(),
            noi_dung_yeu_cau: "Bảo dưỡng điều hòa 2 dàn".into(),
            ngay_yeu_cau: "2025-06-08".into(),
            ngay_hoan_thanh: "2025-06-09".into(),
            noi_dung_da_lam: "Vệ sinh dàn lạnh, bổ sung gas lạnh R134a".into(),
            chi_phi: 1_900_000,
            trang_thai: "Hoàn tất".into(),
        },
        PhieuBaoTri {
            ma_phieu_bt: "BT09".into(),
            ma_xe: "XE22".into(),
            bien_so: "51K-615.49".into(),
            li_do: "Hư hỏng".into(),
            noi_dung_yeu_cau: "Đại tu hệ thống phanh & thay 4 lốp Michelin".into(),
            ngay_yeu_cau: "2025-09-14".into(),
            ngay_hoan_thanh: "2025-09-18".into(),
            noi_dung_da_lam: "Thay 4 lốp mới, đĩa phanh trước và dầu phanh DOT4".into(),
            chi_phi: 7_900_000,
            trang_thai: "Hoàn tất".into(),
        },
        PhieuBaoTri {
            ma_phieu_bt: "BT10".into(),
            ma_xe: "XE25".into(),
            bien_so: "51K-990.55".into(),
            li_do: "Định kỳ".into(),
            noi_dung_yeu_cau: "Bảo dưỡng cấp B Mercedes-Benz".into(),
            ngay_yeu_cau: "2025-10-21".into(),
            ngay_hoan_thanh: "2025-10-22".into(),
            noi_dung_da_lam: "Thay nhớt tổng hợp, lọc gió cabin than hoạt tính".into(),
            chi_phi: 2_200_000,
            trang_thai: "Hoàn tất".into(),
        },
        PhieuBaoTri {
            ma_phieu_bt: "BT11".into(),
            ma_xe: "XE26".into(),
            bien_so: "51K-952.89".into(),
            li_do: "Định kỳ".into(),
            noi_dung_yeu_cau: "Kiểm tra hệ thống treo khí nén".into(),
            ngay_yeu_cau: "2025-12-05".into(),
            ngay_hoan_thanh: "2025-12-06".into(),
            noi_dung_da_lam: "Hiệu chuẩn cảm biến chiều cao và vệ sinh van khí nén".into(),
            chi_phi: 2_100_000,
            trang_thai: "Hoàn tất".into(),
        },
        PhieuBaoTri {
            ma_phieu_bt: "BT12".into(),
            ma_xe: "XE17".into(),
            bien_so: "51K-966.66".into(),
            li_do: "Định kỳ".into(),
            noi_dung_yeu_cau: "Bảo dưỡng định kỳ đầu năm".into(),
            ngay_yeu_cau: "2026-01-16".into(),
            ngay_hoan_thanh: "2026-01-17".into(),
            noi_dung_da_lam: "Thay dầu máy, kiểm tra hệ thống cửa lùa điện".into(),
            chi_phi: 1_600_000,
            trang_thai: "Hoàn tất".into(),
        },
        PhieuBaoTri {
            ma_phieu_bt: "BT13".into(),
            ma_xe: "XE15".into(),
            bien_so: "51H-905.33".into(),
            li_do: "Định kỳ".into(),
            noi_dung_yeu_cau: "Bảo dưỡng hộp số 8 cấp".into(),
            ngay_yeu_cau: "2026-03-11".into(),
            ngay_hoan_thanh: "2026-03-12".into(),
            noi_dung_da_lam: "Thay dầu hộp số tự động và vệ sinh kim phun".into(),
            chi_phi: 1_800_000,
            trang_thai: "Hoàn tất".into(),
        },
        PhieuBaoTri {
            ma_phieu_bt: "BT14".into(),
            ma_xe: "XE05".into(),
            bien_so: "51K-704.22".into(),
            li_do: "Hư hỏng".into(),
            noi_dung_yeu_cau: "Sửa chữa thân vỏ, thay đèn pha LED và sơn cản".into(),
            ngay_yeu_cau: "2026-04-15".into(),
            ngay_hoan_thanh: "2026-04-19".into(),
            noi_dung_da_lam: "Thay cụm đèn pha LED chính hãng, sơn đồng màu cản trước".into(),
            chi_phi: 8_700_000,
            trang_thai: "Hoàn tất".into(),
        },
        PhieuBaoTri {
            ma_phieu_bt: "BT15".into(),
            ma_xe: "XE16".into(),
            bien_so: "51K-936.19".into(),
            li_do: "Định kỳ".into(),
            noi_dung_yeu_cau: "Bảo dưỡng pin và hệ thống làm mát".into(),
            ngay_yeu_cau: "2026-05-20".into(),
            ngay_hoan_thanh: "2026-05-21".into(),
            noi_dung_da_lam: "Thay dung dịch làm mát pin cao áp và kiểm tra cách điện".into(),
            chi_phi: 2_400_000,
            trang_thai: "Hoàn tất".into(),
        },
        PhieuBaoTri {
            ma_phieu_bt: "BT16".into(),
            ma_xe: "XE32".into(),
            bien_so: "51K-601.19".into(),
            li_do: "Định kỳ".into(),
            noi_dung_yeu_cau: "Bảo dưỡng mốc 5.000 km".into(),
            ngay_yeu_cau: "2026-07-09".into(),
            ngay_hoan_thanh: "2026-07-10".into(),
            noi_dung_da_lam: "Thay nhớt động cơ, kiểm tra áp suất lốp và ắc quy".into(),
            chi_phi: 1_200_000,
            trang_thai: "Hoàn tất".into(),
        },
        PhieuBaoTri {
            ma_phieu_bt: "BT17".into(),
            ma_xe: "XE34".into(),
            bien_so: "51K-771.24".into(),
            li_do: "Hư hỏng".into(),
            noi_dung_yeu_cau: "Thay hộp thước lái điện và phục hồi gầm sau va quẹt".into(),
            ngay_yeu_cau: "2026-08-12".into(),
            ngay_hoan_thanh: "2026-08-18".into(),
            noi_dung_da_lam: "Thay mới thước lái điện, càng A và căn chỉnh chụm bánh".into(),
            chi_phi: 9_600_000,
            trang_thai: "Hoàn tất".into(),
        },
    ];
    state.col_d3().insert_many(d3).await.map_err(|e| e.to_string())?;

    let d4 = vec![
        KhachHang { ma_kh: "KH01".into(), ho_ten: "Nguyễn Minh Tuấn".into(), ngay_sinh: "1994-05-18".into(), sdt: "0903123456".into(), email: "khachvip@gmail.com".into(), so_cccd: "079094001234".into(), so_gplx: "790194008812".into(), diem_uy_tin: 100, trang_thai: "Bình thường".into(), hang_kh: "VIP".into() },
        KhachHang { ma_kh: "KH02".into(), ho_ten: "Trần Thị Thu Hà".into(), ngay_sinh: "1991-11-04".into(), sdt: "0918234567".into(), email: "thuha.tran@gmail.com".into(), so_cccd: "079191005521".into(), so_gplx: "790191003344".into(), diem_uy_tin: 85, trang_thai: "Bình thường".into(), hang_kh: "VIP".into() },
        KhachHang { ma_kh: "KH03".into(), ho_ten: "Lê Hoàng Nam".into(), ngay_sinh: "1996-02-22".into(), sdt: "0937345678".into(), email: "hoangnam.le@gmail.com".into(), so_cccd: "079096009911".into(), so_gplx: "790196002211".into(), diem_uy_tin: 40, trang_thai: "Bình thường".into(), hang_kh: "Thường".into() },
        KhachHang { ma_kh: "KH04".into(), ho_ten: "Phạm Quốc Bảo".into(), ngay_sinh: "1998-08-09".into(), sdt: "0979456789".into(), email: "quocbao@gmail.com".into(), so_cccd: "079098004412".into(), so_gplx: "790198007723".into(), diem_uy_tin: 15, trang_thai: "Bình thường".into(), hang_kh: "Thường".into() },
        KhachHang { ma_kh: "KH05".into(), ho_ten: "Võ Thị Mỹ Duyên".into(), ngay_sinh: "1999-03-14".into(), sdt: "0909567890".into(), email: "khachmoi@gmail.com".into(), so_cccd: "079199006688".into(), so_gplx: "".into(), diem_uy_tin: 100, trang_thai: "Bình thường".into(), hang_kh: "Thường".into() },
        KhachHang { ma_kh: "KH06".into(), ho_ten: "Đặng Ngọc Linh".into(), ngay_sinh: "1993-12-01".into(), sdt: "0988678901".into(), email: "ngoclinh.dang@gmail.com".into(), so_cccd: "079193007711".into(), so_gplx: "790193001129".into(), diem_uy_tin: 95, trang_thai: "Bình thường".into(), hang_kh: "VIP".into() },
        KhachHang { ma_kh: "KH07".into(), ho_ten: "Bùi Văn Kiên".into(), ngay_sinh: "1990-07-19".into(), sdt: "0945789012".into(), email: "vankien.bui@gmail.com".into(), so_cccd: "079090003388".into(), so_gplx: "790190009911".into(), diem_uy_tin: 0, trang_thai: "Cấm thuê".into(), hang_kh: "Thường".into() },
    ];
    state.col_d4().insert_many(d4).await.map_err(|e| e.to_string())?;

    let d12 = vec![
        TaiXe { ma_tai_xe: "TX01".into(), ho_ten: "Nguyễn Văn Hùng".into(), ngay_sinh: "1986-04-12".into(), sdt: "0902111222".into(), so_cccd: "079086001122".into(), so_gplx: "790186009901".into(), hang_gplx: "D".into(), don_gia_cong_ngay: 550_000, diem_uy_tin: 95, trang_thai: "Đang làm".into() },
        TaiXe { ma_tai_xe: "TX02".into(), ho_ten: "Trần Thanh Phong".into(), ngay_sinh: "1989-09-25".into(), sdt: "0902333444".into(), so_cccd: "079089003344".into(), so_gplx: "790189008811".into(), hang_gplx: "B2".into(), don_gia_cong_ngay: 480_000, diem_uy_tin: 80, trang_thai: "Đang làm".into() },
        TaiXe { ma_tai_xe: "TX03".into(), ho_ten: "Lê Minh Tâm".into(), ngay_sinh: "1992-01-30".into(), sdt: "0902555666".into(), so_cccd: "079092005566".into(), so_gplx: "790192007722".into(), hang_gplx: "C".into(), don_gia_cong_ngay: 500_000, diem_uy_tin: 40, trang_thai: "Đang làm".into() },
        TaiXe { ma_tai_xe: "TX04".into(), ho_ten: "Phạm Đức Huy".into(), ngay_sinh: "1988-06-15".into(), sdt: "0902777888".into(), so_cccd: "079088007788".into(), so_gplx: "790188006633".into(), hang_gplx: "E".into(), don_gia_cong_ngay: 600_000, diem_uy_tin: 100, trang_thai: "Đang làm".into() },
    ];
    state.col_d12().insert_many(d12).await.map_err(|e| e.to_string())?;

    let d6 = vec![
        NhanVien { ma_nv: "NV01".into(), ho_ten: "Hoàng Gia Hân".into(), ngay_sinh: "1997-03-10".into(), sdt: "0911100200".into(), chuc_vu: "Nhân viên quầy & điều phối".into(), luong_theo_gio: 55_000, trang_thai: "Đang làm".into() },
        NhanVien { ma_nv: "NV02".into(), ho_ten: "Phan Tấn Phát".into(), ngay_sinh: "1995-10-21".into(), sdt: "0911300400".into(), chuc_vu: "Nhân viên bãi xe".into(), luong_theo_gio: 50_000, trang_thai: "Đang làm".into() },
        NhanVien { ma_nv: "NV03".into(), ho_ten: "Lý Thảo Vy".into(), ngay_sinh: "1998-12-08".into(), sdt: "0911500600".into(), chuc_vu: "Nhân viên chăm sóc KH".into(), luong_theo_gio: 52_000, trang_thai: "Đang làm".into() },
    ];
    state.col_d6().insert_many(d6).await.map_err(|e| e.to_string())?;

    state.col_d11().insert_one(BaiDo {
        ma_bai: "BAI01".into(),
        ten_bai: "Bãi đỗ Trung tâm RCMS - Bình Thạnh".into(),
        dia_chi: "248 Điện Biên Phủ, Phường Bình Thạnh, TP.HCM".into(),
        suc_chua: 50,
        tram_sac: "Có".into(),
    }).await.map_err(|e| e.to_string())?;

    let d13 = vec![
        Voucher { ma_voucher: "VIP-KH02-A1".into(), ma_kh: "KH02".into(), ti_le_giam: 0.1, ngay_cap: d_offset(-5), han_dung: d_offset(25), trang_thai: "Chưa dùng".into(), ma_dat_xe_da_dung: "".into() },
        Voucher { ma_voucher: "VIP-KH01-OLD".into(), ma_kh: "KH01".into(), ti_le_giam: 0.1, ngay_cap: d_offset(-35), han_dung: d_offset(-5), trang_thai: "Đã dùng".into(), ma_dat_xe_da_dung: "DX092".into() },
    ];
    state.col_d13().insert_many(d13).await.map_err(|e| e.to_string())?;

    let d14 = vec![
        PhanCa { ma_nv: "NV01".into(), ngay_lam: d_offset(-2), gio_vao_quy_dinh: "08:00".into(), gio_ra_quy_dinh: "17:00".into() },
        PhanCa { ma_nv: "NV01".into(), ngay_lam: d_offset(-1), gio_vao_quy_dinh: "08:00".into(), gio_ra_quy_dinh: "17:00".into() },
        PhanCa { ma_nv: "NV01".into(), ngay_lam: today.clone(), gio_vao_quy_dinh: "08:00".into(), gio_ra_quy_dinh: "17:00".into() },
        PhanCa { ma_nv: "NV02".into(), ngay_lam: d_offset(-9), gio_vao_quy_dinh: "07:30".into(), gio_ra_quy_dinh: "16:30".into() },
        PhanCa { ma_nv: "NV02".into(), ngay_lam: today.clone(), gio_vao_quy_dinh: "07:30".into(), gio_ra_quy_dinh: "16:30".into() },
        PhanCa { ma_nv: "NV03".into(), ngay_lam: d_offset(-1), gio_vao_quy_dinh: "08:30".into(), gio_ra_quy_dinh: "17:30".into() },
        PhanCa { ma_nv: "NV03".into(), ngay_lam: d_offset(1), gio_vao_quy_dinh: "08:30".into(), gio_ra_quy_dinh: "17:30".into() },
    ];
    state.col_d14().insert_many(d14).await.map_err(|e| e.to_string())?;

    let d7 = vec![
        ChamCong { ma_nv: "NV01".into(), ngay_lam: d_offset(-2), gio_vao_ca: "07:56".into(), gio_ra_ca: "17:05".into() },
        ChamCong { ma_nv: "NV01".into(), ngay_lam: d_offset(-1), gio_vao_ca: "07:59".into(), gio_ra_ca: "17:10".into() },
        ChamCong { ma_nv: "NV02".into(), ngay_lam: d_offset(-9), gio_vao_ca: "07:48".into(), gio_ra_ca: "16:35".into() },
        ChamCong { ma_nv: "NV02".into(), ngay_lam: today.clone(), gio_vao_ca: "07:52".into(), gio_ra_ca: "".into() },
        ChamCong { ma_nv: "NV03".into(), ngay_lam: d_offset(-1), gio_vao_ca: "08:25".into(), gio_ra_ca: "17:32".into() },
    ];
    state.col_d7().insert_many(d7).await.map_err(|e| e.to_string())?;

    let d15 = vec![
        DiTre {
            ma_di_tre: "DT01".into(),
            ma_nv: "NV02".into(),
            ngay_lam: today.clone(),
            gio_vao_quy_dinh: "07:30".into(),
            gio_vao_thuc_te: "07:52".into(),
            so_phut_tre: 22,
            trang_thai: "Chưa xử lí".into(),
            lan_thu: None,
            hinh_thuc_xu_li: "".into(),
            danh_gia_li_do: "".into(),
        },
        DiTre {
            ma_di_tre: "DT02".into(),
            ma_nv: "NV02".into(),
            ngay_lam: d_offset(-9),
            gio_vao_quy_dinh: "07:30".into(),
            gio_vao_thuc_te: "07:48".into(),
            so_phut_tre: 18,
            trang_thai: "Đã xử lí".into(),
            lan_thu: Some(1),
            hinh_thuc_xu_li: "Cảnh báo".into(),
            danh_gia_li_do: "Không có lí do chính đáng".into(),
        },
    ];
    state.col_d15().insert_many(d15).await.map_err(|e| e.to_string())?;

    let d5 = vec![
        ViPham {
            ma_vi_pham: "VP01".into(),
            doi_tuong: "KH".into(),
            ma_doi_tuong: "KH03".into(),
            ma_kh: "KH03".into(),
            ma_tai_xe: "".into(),
            ma_hd: "HD195".into(),
            ngay_vi_pham: d_offset(-6),
            loai_vi_pham: "Trả trễ".into(),
            mo_ta: "Trả xe muộn 2 giờ so với dự kiến".into(),
            so_tien: 140_000,
            cach_xu_li: "Tính vào hóa đơn".into(),
            so_thong_bao_phat: "".into(),
            chi_tiet_phat_nguoi: None,
            diem_tru: 5,
        },
        ViPham {
            ma_vi_pham: "VP02".into(),
            doi_tuong: "Tài xế".into(),
            ma_doi_tuong: "TX02".into(),
            ma_kh: "".into(),
            ma_tai_xe: "TX02".into(),
            ma_hd: "HD194".into(),
            ngay_vi_pham: d_offset(-4),
            loai_vi_pham: "Phạt nguội".into(),
            mo_ta: "Quá tốc độ 68/60 km/h trên Cao tốc Long Thành".into(),
            so_tien: 900_000,
            cach_xu_li: "Người vi phạm tự nộp cho cơ quan CSGT".into(),
            so_thong_bao_phat: "TB-CSGT-2026-8812".into(),
            chi_tiet_phat_nguoi: Some(ChiTietPhatNguoi {
                so_thong_bao_phat: "TB-CSGT-2026-8812".into(),
                thoi_diem_vi_pham: dt_offset(-5, 14, 20),
                noi_vi_pham: "Km12 Cao tốc TP.HCM – Long Thành".into(),
                loi_vi_pham: "Quá tốc độ 68/60 km/h".into(),
                muc_phat: 900_000,
                co_quan: "Đội CSGT Đường bộ số 6".into(),
                ma_nv_nhap: "NV01".into(),
            }),
            diem_tru: 10,
        },
        ViPham {
            ma_vi_pham: "VP04".into(),
            doi_tuong: "KH".into(),
            ma_doi_tuong: "KH03".into(),
            ma_kh: "KH03".into(),
            ma_tai_xe: "".into(),
            ma_hd: "HD195".into(),
            ngay_vi_pham: d_offset(-6),
            loai_vi_pham: "Hư hỏng xe".into(),
            mo_ta: "Làm trầy xước cản sau và vi phạm vệ sinh nội thất".into(),
            so_tien: 0,
            cach_xu_li: "Tính vào hóa đơn".into(),
            so_thong_bao_phat: "".into(),
            chi_tiet_phat_nguoi: None,
            diem_tru: 10,
        },
        ViPham {
            ma_vi_pham: "VP06".into(),
            doi_tuong: "KH".into(),
            ma_doi_tuong: "KH06".into(),
            ma_kh: "KH06".into(),
            ma_tai_xe: "".into(),
            ma_hd: "HD118".into(),
            ngay_vi_pham: "2026-06-21".into(),
            loai_vi_pham: "Trả trễ".into(),
            mo_ta: "Trả xe trễ nhẹ trong khung giờ cao điểm".into(),
            so_tien: 0,
            cach_xu_li: "Nhắc nhở & trừ điểm uy tín".into(),
            so_thong_bao_phat: "".into(),
            chi_tiet_phat_nguoi: None,
            diem_tru: 5,
        },
        ViPham {
            ma_vi_pham: "VP09".into(),
            doi_tuong: "Tài xế".into(),
            ma_doi_tuong: "TX02".into(),
            ma_kh: "".into(),
            ma_tai_xe: "TX02".into(),
            ma_hd: "HD113".into(),
            ngay_vi_pham: "2026-01-24".into(),
            loai_vi_pham: "Phạt nguội".into(),
            mo_ta: "Đỗ xe sai quy định tại tuyến đường cấm đỗ".into(),
            so_tien: 500_000,
            cach_xu_li: "Người vi phạm tự nộp cho cơ quan CSGT".into(),
            so_thong_bao_phat: "TB-CSGT-2026-1130".into(),
            chi_tiet_phat_nguoi: Some(ChiTietPhatNguoi {
                so_thong_bao_phat: "TB-CSGT-2026-1130".into(),
                thoi_diem_vi_pham: "2026-01-23T10:15".into(),
                noi_vi_pham: "Đường Lê Thánh Tôn, Quận 1, TP.HCM".into(),
                loi_vi_pham: "Đỗ xe nơi có biển cấm đỗ".into(),
                muc_phat: 500_000,
                co_quan: "Đội CSGT Bến Thành".into(),
                ma_nv_nhap: "NV01".into(),
            }),
            diem_tru: 10,
        },
        ViPham {
            ma_vi_pham: "VP10".into(),
            doi_tuong: "Tài xế".into(),
            ma_doi_tuong: "TX03".into(),
            ma_kh: "".into(),
            ma_tai_xe: "TX03".into(),
            ma_hd: "HD106".into(),
            ngay_vi_pham: "2025-06-24".into(),
            loai_vi_pham: "Phạt nguội".into(),
            mo_ta: "Vượt đèn tín hiệu và vi phạm quy trình giao nhận xe".into(),
            so_tien: 2_500_000,
            cach_xu_li: "Người vi phạm tự nộp cho cơ quan CSGT".into(),
            so_thong_bao_phat: "TB-CSGT-2025-6021".into(),
            chi_tiet_phat_nguoi: Some(ChiTietPhatNguoi {
                so_thong_bao_phat: "TB-CSGT-2025-6021".into(),
                thoi_diem_vi_pham: "2025-06-23T16:40".into(),
                noi_vi_pham: "Ngã tư Hàng Xanh, Bình Thạnh, TP.HCM".into(),
                loi_vi_pham: "Không chấp hành hiệu lệnh đèn tín hiệu".into(),
                muc_phat: 2_500_000,
                co_quan: "Đội CSGT Hàng Xanh".into(),
                ma_nv_nhap: "NV01".into(),
            }),
            diem_tru: 20,
        },
    ];
    state.col_d5().insert_many(d5).await.map_err(|e| e.to_string())?;

    let d10 = vec![
        HoaDon { ma_hoa_don: "INV101".into(), ma_hd: "HD101".into(), ma_kh: "KH01".into(), ma_xe: "XE03".into(), ngay_lap: "2025-01-18".into(), thoi_gian_thue_thuc_te: "5 ngày".into(), so_ngay_thue: 5, tien_thue: 3_000_000, phu_thu_uy_tin: 0, giam_gia: 0, phi_tai_xe: 0, phu_phi_tre_gio: 0, phu_phi_hu_hong: 0, phu_phi_nhien_lieu: 0, tong_tien: 3_000_000, tien_coc_da_tru: 500_000, so_tien_thanh_toan: 2_500_000, hinh_thuc_thanh_toan: "Chuyển khoản".into(), ma_giao_dich: "VNP-101".into(), ma_nv_thu: "".into() },
        HoaDon { ma_hoa_don: "INV102".into(), ma_hd: "HD102".into(), ma_kh: "KH02".into(), ma_xe: "XE12".into(), ngay_lap: "2025-02-14".into(), thoi_gian_thue_thuc_te: "2 ngày".into(), so_ngay_thue: 2, tien_thue: 2_800_000, phu_thu_uy_tin: 0, giam_gia: 0, phi_tai_xe: 1_200_000, phu_phi_tre_gio: 0, phu_phi_hu_hong: 0, phu_phi_nhien_lieu: 0, tong_tien: 4_000_000, tien_coc_da_tru: 1_200_000, so_tien_thanh_toan: 2_800_000, hinh_thuc_thanh_toan: "Ví điện tử".into(), ma_giao_dich: "MOMO-102".into(), ma_nv_thu: "".into() },
        HoaDon { ma_hoa_don: "INV103".into(), ma_hd: "HD103".into(), ma_kh: "KH06".into(), ma_xe: "XE05".into(), ngay_lap: "2025-03-22".into(), thoi_gian_thue_thuc_te: "4 ngày".into(), so_ngay_thue: 4, tien_thue: 3_200_000, phu_thu_uy_tin: 0, giam_gia: 0, phi_tai_xe: 0, phu_phi_tre_gio: 0, phu_phi_hu_hong: 0, phu_phi_nhien_lieu: 0, tong_tien: 3_200_000, tien_coc_da_tru: 700_000, so_tien_thanh_toan: 2_500_000, hinh_thuc_thanh_toan: "Thẻ".into(), ma_giao_dich: "CARD-103".into(), ma_nv_thu: "".into() },
        HoaDon { ma_hoa_don: "INV104".into(), ma_hd: "HD104".into(), ma_kh: "KH01".into(), ma_xe: "XE16".into(), ngay_lap: "2025-04-11".into(), thoi_gian_thue_thuc_te: "2 ngày".into(), so_ngay_thue: 2, tien_thue: 4_200_000, phu_thu_uy_tin: 0, giam_gia: 0, phi_tai_xe: 1_400_000, phu_phi_tre_gio: 0, phu_phi_hu_hong: 0, phu_phi_nhien_lieu: 0, tong_tien: 5_600_000, tien_coc_da_tru: 1_800_000, so_tien_thanh_toan: 3_800_000, hinh_thuc_thanh_toan: "Chuyển khoản".into(), ma_giao_dich: "VNP-104".into(), ma_nv_thu: "".into() },
        HoaDon { ma_hoa_don: "INV105".into(), ma_hd: "HD105".into(), ma_kh: "KH02".into(), ma_xe: "XE15".into(), ngay_lap: "2025-05-19".into(), thoi_gian_thue_thuc_te: "3 ngày".into(), so_ngay_thue: 3, tien_thue: 4_800_000, phu_thu_uy_tin: 0, giam_gia: 0, phi_tai_xe: 0, phu_phi_tre_gio: 0, phu_phi_hu_hong: 0, phu_phi_nhien_lieu: 0, tong_tien: 4_800_000, tien_coc_da_tru: 1_400_000, so_tien_thanh_toan: 3_400_000, hinh_thuc_thanh_toan: "Tiền mặt".into(), ma_giao_dich: "".into(), ma_nv_thu: "NV01".into() },
        HoaDon { ma_hoa_don: "INV106".into(), ma_hd: "HD106".into(), ma_kh: "KH06".into(), ma_xe: "XE14".into(), ngay_lap: "2025-06-24".into(), thoi_gian_thue_thuc_te: "3 ngày".into(), so_ngay_thue: 3, tien_thue: 4_500_000, phu_thu_uy_tin: 0, giam_gia: 0, phi_tai_xe: 1_800_000, phu_phi_tre_gio: 0, phu_phi_hu_hong: 0, phu_phi_nhien_lieu: 0, tong_tien: 6_300_000, tien_coc_da_tru: 1_300_000, so_tien_thanh_toan: 5_000_000, hinh_thuc_thanh_toan: "Chuyển khoản".into(), ma_giao_dich: "VNP-106".into(), ma_nv_thu: "".into() },
        HoaDon { ma_hoa_don: "INV107".into(), ma_hd: "HD107".into(), ma_kh: "KH01".into(), ma_xe: "XE17".into(), ngay_lap: "2025-07-15".into(), thoi_gian_thue_thuc_te: "3 ngày".into(), so_ngay_thue: 3, tien_thue: 6_900_000, phu_thu_uy_tin: 0, giam_gia: 690_000, phi_tai_xe: 2_100_000, phu_phi_tre_gio: 0, phu_phi_hu_hong: 0, phu_phi_nhien_lieu: 0, tong_tien: 8_310_000, tien_coc_da_tru: 2_000_000, so_tien_thanh_toan: 6_310_000, hinh_thuc_thanh_toan: "Ví điện tử".into(), ma_giao_dich: "MOMO-107".into(), ma_nv_thu: "".into() },
        HoaDon { ma_hoa_don: "INV108".into(), ma_hd: "HD108".into(), ma_kh: "KH02".into(), ma_xe: "XE01".into(), ngay_lap: "2025-08-09".into(), thoi_gian_thue_thuc_te: "4 ngày".into(), so_ngay_thue: 4, tien_thue: 2_400_000, phu_thu_uy_tin: 0, giam_gia: 0, phi_tai_xe: 0, phu_phi_tre_gio: 0, phu_phi_hu_hong: 0, phu_phi_nhien_lieu: 0, tong_tien: 2_400_000, tien_coc_da_tru: 500_000, so_tien_thanh_toan: 1_900_000, hinh_thuc_thanh_toan: "Tiền mặt".into(), ma_giao_dich: "".into(), ma_nv_thu: "NV02".into() },
        HoaDon { ma_hoa_don: "INV109".into(), ma_hd: "HD109".into(), ma_kh: "KH06".into(), ma_xe: "XE22".into(), ngay_lap: "2025-09-20".into(), thoi_gian_thue_thuc_te: "3 ngày".into(), so_ngay_thue: 3, tien_thue: 3_300_000, phu_thu_uy_tin: 0, giam_gia: 0, phi_tai_xe: 0, phu_phi_tre_gio: 0, phu_phi_hu_hong: 0, phu_phi_nhien_lieu: 0, tong_tien: 3_300_000, tien_coc_da_tru: 950_000, so_tien_thanh_toan: 2_350_000, hinh_thuc_thanh_toan: "Thẻ".into(), ma_giao_dich: "CARD-109".into(), ma_nv_thu: "".into() },
        HoaDon { ma_hoa_don: "INV110".into(), ma_hd: "HD110".into(), ma_kh: "KH01".into(), ma_xe: "XE25".into(), ngay_lap: "2025-10-16".into(), thoi_gian_thue_thuc_te: "3 ngày".into(), so_ngay_thue: 3, tien_thue: 7_500_000, phu_thu_uy_tin: 0, giam_gia: 750_000, phi_tai_xe: 2_400_000, phu_phi_tre_gio: 0, phu_phi_hu_hong: 0, phu_phi_nhien_lieu: 0, tong_tien: 9_150_000, tien_coc_da_tru: 2_000_000, so_tien_thanh_toan: 7_150_000, hinh_thuc_thanh_toan: "Chuyển khoản".into(), ma_giao_dich: "VNP-110".into(), ma_nv_thu: "".into() },
        HoaDon { ma_hoa_don: "INV111".into(), ma_hd: "HD111".into(), ma_kh: "KH02".into(), ma_xe: "XE11".into(), ngay_lap: "2025-11-25".into(), thoi_gian_thue_thuc_te: "3 ngày".into(), so_ngay_thue: 3, tien_thue: 3_900_000, phu_thu_uy_tin: 0, giam_gia: 0, phi_tai_xe: 0, phu_phi_tre_gio: 0, phu_phi_hu_hong: 0, phu_phi_nhien_lieu: 0, tong_tien: 3_900_000, tien_coc_da_tru: 1_100_000, so_tien_thanh_toan: 2_800_000, hinh_thuc_thanh_toan: "Ví điện tử".into(), ma_giao_dich: "MOMO-111".into(), ma_nv_thu: "".into() },
        HoaDon { ma_hoa_don: "INV112".into(), ma_hd: "HD112".into(), ma_kh: "KH06".into(), ma_xe: "XE26".into(), ngay_lap: "2025-12-21".into(), thoi_gian_thue_thuc_te: "3 ngày".into(), so_ngay_thue: 3, tien_thue: 7_200_000, phu_thu_uy_tin: 0, giam_gia: 0, phi_tai_xe: 2_250_000, phu_phi_tre_gio: 0, phu_phi_hu_hong: 0, phu_phi_nhien_lieu: 0, tong_tien: 9_450_000, tien_coc_da_tru: 2_000_000, so_tien_thanh_toan: 7_450_000, hinh_thuc_thanh_toan: "Chuyển khoản".into(), ma_giao_dich: "VNP-112".into(), ma_nv_thu: "".into() },
        HoaDon { ma_hoa_don: "INV113".into(), ma_hd: "HD113".into(), ma_kh: "KH01".into(), ma_xe: "XE17".into(), ngay_lap: "2026-01-24".into(), thoi_gian_thue_thuc_te: "3 ngày".into(), so_ngay_thue: 3, tien_thue: 6_900_000, phu_thu_uy_tin: 0, giam_gia: 0, phi_tai_xe: 2_100_000, phu_phi_tre_gio: 0, phu_phi_hu_hong: 0, phu_phi_nhien_lieu: 0, tong_tien: 9_000_000, tien_coc_da_tru: 2_000_000, so_tien_thanh_toan: 7_000_000, hinh_thuc_thanh_toan: "Chuyển khoản".into(), ma_giao_dich: "VNP-113".into(), ma_nv_thu: "".into() },
        HoaDon { ma_hoa_don: "INV114".into(), ma_hd: "HD114".into(), ma_kh: "KH02".into(), ma_xe: "XE12".into(), ngay_lap: "2026-02-18".into(), thoi_gian_thue_thuc_te: "4 ngày".into(), so_ngay_thue: 4, tien_thue: 5_600_000, phu_thu_uy_tin: 0, giam_gia: 0, phi_tai_xe: 0, phu_phi_tre_gio: 0, phu_phi_hu_hong: 0, phu_phi_nhien_lieu: 0, tong_tien: 5_600_000, tien_coc_da_tru: 1_200_000, so_tien_thanh_toan: 4_400_000, hinh_thuc_thanh_toan: "Ví điện tử".into(), ma_giao_dich: "MOMO-114".into(), ma_nv_thu: "".into() },
        HoaDon { ma_hoa_don: "INV115".into(), ma_hd: "HD115".into(), ma_kh: "KH06".into(), ma_xe: "XE15".into(), ngay_lap: "2026-03-19".into(), thoi_gian_thue_thuc_te: "3 ngày".into(), so_ngay_thue: 3, tien_thue: 4_800_000, phu_thu_uy_tin: 0, giam_gia: 0, phi_tai_xe: 1_950_000, phu_phi_tre_gio: 0, phu_phi_hu_hong: 0, phu_phi_nhien_lieu: 0, tong_tien: 6_750_000, tien_coc_da_tru: 1_400_000, so_tien_thanh_toan: 5_350_000, hinh_thuc_thanh_toan: "Thẻ".into(), ma_giao_dich: "CARD-115".into(), ma_nv_thu: "".into() },
        HoaDon { ma_hoa_don: "INV116".into(), ma_hd: "HD116".into(), ma_kh: "KH01".into(), ma_xe: "XE05".into(), ngay_lap: "2026-04-22".into(), thoi_gian_thue_thuc_te: "5 ngày".into(), so_ngay_thue: 5, tien_thue: 4_000_000, phu_thu_uy_tin: 0, giam_gia: 0, phi_tai_xe: 0, phu_phi_tre_gio: 0, phu_phi_hu_hong: 0, phu_phi_nhien_lieu: 0, tong_tien: 4_000_000, tien_coc_da_tru: 700_000, so_tien_thanh_toan: 3_300_000, hinh_thuc_thanh_toan: "Tiền mặt".into(), ma_giao_dich: "".into(), ma_nv_thu: "NV01".into() },
        HoaDon { ma_hoa_don: "INV117".into(), ma_hd: "HD117".into(), ma_kh: "KH02".into(), ma_xe: "XE16".into(), ngay_lap: "2026-05-15".into(), thoi_gian_thue_thuc_te: "3 ngày".into(), so_ngay_thue: 3, tien_thue: 6_300_000, phu_thu_uy_tin: 0, giam_gia: 0, phi_tai_xe: 2_100_000, phu_phi_tre_gio: 0, phu_phi_hu_hong: 0, phu_phi_nhien_lieu: 0, tong_tien: 8_400_000, tien_coc_da_tru: 1_800_000, so_tien_thanh_toan: 6_600_000, hinh_thuc_thanh_toan: "Chuyển khoản".into(), ma_giao_dich: "VNP-117".into(), ma_nv_thu: "".into() },
        HoaDon { ma_hoa_don: "INV118".into(), ma_hd: "HD118".into(), ma_kh: "KH06".into(), ma_xe: "XE25".into(), ngay_lap: "2026-06-21".into(), thoi_gian_thue_thuc_te: "4 ngày".into(), so_ngay_thue: 4, tien_thue: 10_000_000, phu_thu_uy_tin: 0, giam_gia: 0, phi_tai_xe: 0, phu_phi_tre_gio: 0, phu_phi_hu_hong: 0, phu_phi_nhien_lieu: 0, tong_tien: 10_000_000, tien_coc_da_tru: 2_000_000, so_tien_thanh_toan: 8_000_000, hinh_thuc_thanh_toan: "Chuyển khoản".into(), ma_giao_dich: "VNP-118".into(), ma_nv_thu: "".into() },
        HoaDon { ma_hoa_don: "INV119".into(), ma_hd: "HD119".into(), ma_kh: "KH01".into(), ma_xe: "XE32".into(), ngay_lap: "2026-07-14".into(), thoi_gian_thue_thuc_te: "5 ngày".into(), so_ngay_thue: 5, tien_thue: 3_500_000, phu_thu_uy_tin: 0, giam_gia: 0, phi_tai_xe: 0, phu_phi_tre_gio: 0, phu_phi_hu_hong: 0, phu_phi_nhien_lieu: 0, tong_tien: 3_500_000, tien_coc_da_tru: 600_000, so_tien_thanh_toan: 2_900_000, hinh_thuc_thanh_toan: "Ví điện tử".into(), ma_giao_dich: "MOMO-119".into(), ma_nv_thu: "".into() },
        HoaDon { ma_hoa_don: "INV120".into(), ma_hd: "HD120".into(), ma_kh: "KH02".into(), ma_xe: "XE34".into(), ngay_lap: "2026-08-19".into(), thoi_gian_thue_thuc_te: "4 ngày".into(), so_ngay_thue: 4, tien_thue: 3_000_000, phu_thu_uy_tin: 0, giam_gia: 0, phi_tai_xe: 1_800_000, phu_phi_tre_gio: 0, phu_phi_hu_hong: 0, phu_phi_nhien_lieu: 0, tong_tien: 4_800_000, tien_coc_da_tru: 650_000, so_tien_thanh_toan: 4_150_000, hinh_thuc_thanh_toan: "Tiền mặt".into(), ma_giao_dich: "".into(), ma_nv_thu: "NV03".into() },
        HoaDon { ma_hoa_don: "INV189".into(), ma_hd: "HD189".into(), ma_kh: "KH01".into(), ma_xe: "XE12".into(), ngay_lap: d_offset(-65), thoi_gian_thue_thuc_te: "3 ngày".into(), so_ngay_thue: 3, tien_thue: 4_200_000, phu_thu_uy_tin: 0, giam_gia: 0, phi_tai_xe: 0, phu_phi_tre_gio: 0, phu_phi_hu_hong: 0, phu_phi_nhien_lieu: 0, tong_tien: 4_200_000, tien_coc_da_tru: 1_200_000, so_tien_thanh_toan: 3_000_000, hinh_thuc_thanh_toan: "Chuyển khoản".into(), ma_giao_dich: "VNP-189".into(), ma_nv_thu: "".into() },
        HoaDon { ma_hoa_don: "INV190".into(), ma_hd: "HD190".into(), ma_kh: "KH06".into(), ma_xe: "XE08".into(), ngay_lap: d_offset(-58), thoi_gian_thue_thuc_te: "5 ngày".into(), so_ngay_thue: 5, tien_thue: 5_000_000, phu_thu_uy_tin: 0, giam_gia: 0, phi_tai_xe: 0, phu_phi_tre_gio: 0, phu_phi_hu_hong: 0, phu_phi_nhien_lieu: 0, tong_tien: 5_000_000, tien_coc_da_tru: 850_000, so_tien_thanh_toan: 4_150_000, hinh_thuc_thanh_toan: "Ví điện tử".into(), ma_giao_dich: "MOMO-190".into(), ma_nv_thu: "".into() },
        HoaDon { ma_hoa_don: "INV191".into(), ma_hd: "HD191".into(), ma_kh: "KH02".into(), ma_xe: "XE17".into(), ngay_lap: d_offset(-19), thoi_gian_thue_thuc_te: "4 ngày".into(), so_ngay_thue: 4, tien_thue: 9_200_000, phu_thu_uy_tin: 0, giam_gia: 0, phi_tai_xe: 2_800_000, phu_phi_tre_gio: 0, phu_phi_hu_hong: 0, phu_phi_nhien_lieu: 0, tong_tien: 12_000_000, tien_coc_da_tru: 2_000_000, so_tien_thanh_toan: 10_000_000, hinh_thuc_thanh_toan: "Chuyển khoản".into(), ma_giao_dich: "VNP-191".into(), ma_nv_thu: "".into() },
        HoaDon { ma_hoa_don: "INV192".into(), ma_hd: "HD192".into(), ma_kh: "KH01".into(), ma_xe: "XE12".into(), ngay_lap: d_offset(-14), thoi_gian_thue_thuc_te: "5 ngày".into(), so_ngay_thue: 5, tien_thue: 7_000_000, phu_thu_uy_tin: 0, giam_gia: 700_000, phi_tai_xe: 0, phu_phi_tre_gio: 0, phu_phi_hu_hong: 0, phu_phi_nhien_lieu: 0, tong_tien: 6_300_000, tien_coc_da_tru: 1_200_000, so_tien_thanh_toan: 5_100_000, hinh_thuc_thanh_toan: "Ví điện tử".into(), ma_giao_dich: "MOMO-192".into(), ma_nv_thu: "".into() },
        HoaDon { ma_hoa_don: "INV193".into(), ma_hd: "HD193".into(), ma_kh: "KH02".into(), ma_xe: "XE07".into(), ngay_lap: d_offset(-12), thoi_gian_thue_thuc_te: "3 ngày".into(), so_ngay_thue: 3, tien_thue: 2_700_000, phu_thu_uy_tin: 0, giam_gia: 0, phi_tai_xe: 0, phu_phi_tre_gio: 0, phu_phi_hu_hong: 1_200_000, phu_phi_nhien_lieu: 80_000, tong_tien: 3_980_000, tien_coc_da_tru: 800_000, so_tien_thanh_toan: 3_180_000, hinh_thuc_thanh_toan: "Tiền mặt".into(), ma_giao_dich: "".into(), ma_nv_thu: "NV01".into() },
        HoaDon { ma_hoa_don: "INV194".into(), ma_hd: "HD194".into(), ma_kh: "KH06".into(), ma_xe: "XE08".into(), ngay_lap: d_offset(-8), thoi_gian_thue_thuc_te: "4 ngày".into(), so_ngay_thue: 4, tien_thue: 4_000_000, phu_thu_uy_tin: 0, giam_gia: 0, phi_tai_xe: 2_000_000, phu_phi_tre_gio: 0, phu_phi_hu_hong: 0, phu_phi_nhien_lieu: 80_000, tong_tien: 6_080_000, tien_coc_da_tru: 850_000, so_tien_thanh_toan: 5_230_000, hinh_thuc_thanh_toan: "Thẻ".into(), ma_giao_dich: "CARD-194".into(), ma_nv_thu: "".into() },
        HoaDon { ma_hoa_don: "INV195".into(), ma_hd: "HD195".into(), ma_kh: "KH03".into(), ma_xe: "XE03".into(), ngay_lap: d_offset(-6), thoi_gian_thue_thuc_te: "3 ngày".into(), so_ngay_thue: 3, tien_thue: 1_800_000, phu_thu_uy_tin: 360_000, giam_gia: 0, phi_tai_xe: 0, phu_phi_tre_gio: 140_000, phu_phi_hu_hong: 0, phu_phi_nhien_lieu: 60_000, tong_tien: 2_360_000, tien_coc_da_tru: 500_000, so_tien_thanh_toan: 1_860_000, hinh_thuc_thanh_toan: "Tiền mặt".into(), ma_giao_dich: "".into(), ma_nv_thu: "NV01".into() },
        HoaDon { ma_hoa_don: "INV196".into(), ma_hd: "HD196".into(), ma_kh: "KH01".into(), ma_xe: "XE10".into(), ngay_lap: d_offset(-3), thoi_gian_thue_thuc_te: "2 ngày".into(), so_ngay_thue: 2, tien_thue: 2_400_000, phu_thu_uy_tin: 0, giam_gia: 0, phi_tai_xe: 0, phu_phi_tre_gio: 0, phu_phi_hu_hong: 0, phu_phi_nhien_lieu: 80_000, tong_tien: 2_480_000, tien_coc_da_tru: 1_000_000, so_tien_thanh_toan: 1_480_000, hinh_thuc_thanh_toan: "Chuyển khoản".into(), ma_giao_dich: "VNP-196".into(), ma_nv_thu: "".into() },
    ];

    let mut d9 = vec![
        HopDongThue {
            customer_acceptance_required:false, customer_accepted_at:String::new(), confirmation_ready_at:String::new(), confirmation_deadline:String::new(), customer_snapshot:None, car_snapshot:None, car_type_snapshot:None, driver_snapshot:None,
            ma_hd: "HD201".into(), ma_dat_xe: "DX201".into(), ngay_lap: d_offset(-2), ma_nv_lap: "NV01".into(),
            ma_kh: "KH01".into(), ma_xe: "XE04".into(), hinh_thuc_thue: "Tự lái".into(), ma_tai_xe: "".into(),
            thoi_gian_nhan_du_kien: dt_offset(-2, 8, 0), thoi_gian_tra_du_kien: dt_offset(0, 20, 0), diem_don: "".into(),
            don_gia_thue: 600_000, phu_phi_qua_gio: 70_000, phu_phi_thieu_nhien_lieu: 60_000, phi_tai_xe_ngay: 0,
            tien_coc_da_thu: 500_000, ma_voucher: "".into(), ti_le_giam: 0.0, ti_le_phu_thu: 0.0, trang_thai: "Đang thuê".into(),
            thoi_gian_giao: dt_offset(-2, 8, 15), km_luc_giao: Some(30950), muc_nhien_lieu_luc_giao: Some(95),
            tinh_trang_luc_giao: "Xe sạch, không trầy xước, đủ giấy tờ".into(), ma_nv_giao: "NV01".into(),
            thoi_gian_tra: "".into(), thoi_gian_don_khach: "".into(), thoi_gian_tra_khach: "".into(),
            km_luc_tra: None, muc_nhien_lieu_luc_tra: None, tinh_trang_luc_tra: "".into(), mo_ta_hu_hong: "".into(),
            chi_phi_hu_hong_uoc_tinh: 0, ma_nv_nhan: "".into(), bang_tinh_tien: None,
        },
        HopDongThue {
            customer_acceptance_required:false, customer_accepted_at:String::new(), confirmation_ready_at:String::new(), confirmation_deadline:String::new(), customer_snapshot:None, car_snapshot:None, car_type_snapshot:None, driver_snapshot:None,
            ma_hd: "HD202".into(), ma_dat_xe: "DX202".into(), ngay_lap: d_offset(-1), ma_nv_lap: "NV01".into(),
            ma_kh: "KH06".into(), ma_xe: "XE09".into(), hinh_thuc_thue: "Có tài xế".into(), ma_tai_xe: "TX04".into(),
            thoi_gian_nhan_du_kien: dt_offset(-1, 7, 30), thoi_gian_tra_du_kien: dt_offset(1, 17, 30), diem_don: "Khu đô thị Sala, TP. Thủ Đức".into(),
            don_gia_thue: 1_000_000, phu_phi_qua_gio: 90_000, phu_phi_thieu_nhien_lieu: 80_000, phi_tai_xe_ngay: 500_000,
            tien_coc_da_thu: 850_000, ma_voucher: "".into(), ti_le_giam: 0.0, ti_le_phu_thu: 0.0, trang_thai: "Đang thuê".into(),
            thoi_gian_giao: dt_offset(-1, 7, 0), km_luc_giao: Some(27600), muc_nhien_lieu_luc_giao: Some(92),
            tinh_trang_luc_giao: "Đã kiểm tra điều hòa & lốp dự phòng".into(), ma_nv_giao: "NV02".into(),
            thoi_gian_tra: "".into(), thoi_gian_don_khach: dt_offset(-1, 7, 30), thoi_gian_tra_khach: "".into(),
            km_luc_tra: None, muc_nhien_lieu_luc_tra: None, tinh_trang_luc_tra: "".into(), mo_ta_hu_hong: "".into(),
            chi_phi_hu_hong_uoc_tinh: 0, ma_nv_nhan: "".into(), bang_tinh_tien: None,
        },
        HopDongThue {
            customer_acceptance_required:false, customer_accepted_at:String::new(), confirmation_ready_at:String::new(), confirmation_deadline:String::new(), customer_snapshot:None, car_snapshot:None, car_type_snapshot:None, driver_snapshot:None,
            ma_hd: "HD203".into(), ma_dat_xe: "DX203".into(), ngay_lap: d_offset(0), ma_nv_lap: "NV01".into(),
            ma_kh: "KH02".into(), ma_xe: "XE18".into(), hinh_thuc_thue: "Có tài xế".into(), ma_tai_xe: "TX01".into(),
            thoi_gian_nhan_du_kien: dt_offset(0, 11, 0), thoi_gian_tra_du_kien: dt_offset(2, 18, 0), diem_don: "Biệt thự Thảo Điền, Quận 2".into(),
            don_gia_thue: 2_300_000, phu_phi_qua_gio: 180_000, phu_phi_thieu_nhien_lieu: 120_000, phi_tai_xe_ngay: 700_000,
            tien_coc_da_thu: 2_000_000, ma_voucher: "".into(), ti_le_giam: 0.0, ti_le_phu_thu: 0.0, trang_thai: "Đang thuê".into(),
            thoi_gian_giao: dt_offset(0, 10, 30), km_luc_giao: Some(13550), muc_nhien_lieu_luc_giao: Some(94),
            tinh_trang_luc_giao: "Nội thất VIP đạt chuẩn".into(), ma_nv_giao: "NV01".into(),
            thoi_gian_tra: "".into(), thoi_gian_don_khach: dt_offset(0, 11, 0), thoi_gian_tra_khach: "".into(),
            km_luc_tra: None, muc_nhien_lieu_luc_tra: None, tinh_trang_luc_tra: "".into(), mo_ta_hu_hong: "".into(),
            chi_phi_hu_hong_uoc_tinh: 0, ma_nv_nhan: "".into(), bang_tinh_tien: None,
        },
        HopDongThue {
            customer_acceptance_required:false, customer_accepted_at:String::new(), confirmation_ready_at:String::new(), confirmation_deadline:String::new(), customer_snapshot:None, car_snapshot:None, car_type_snapshot:None, driver_snapshot:None,
            ma_hd: "HD199".into(), ma_dat_xe: "DX199".into(), ngay_lap: d_offset(-3), ma_nv_lap: "NV01".into(),
            ma_kh: "KH02".into(), ma_xe: "XE12".into(), hinh_thuc_thue: "Tự lái".into(), ma_tai_xe: "".into(),
            thoi_gian_nhan_du_kien: dt_offset(-3, 8, 0), thoi_gian_tra_du_kien: dt_offset(-1, 8, 0), diem_don: "".into(),
            don_gia_thue: 1_400_000, phu_phi_qua_gio: 120_000, phu_phi_thieu_nhien_lieu: 90_000, phi_tai_xe_ngay: 0,
            tien_coc_da_thu: 1_200_000, ma_voucher: "".into(), ti_le_giam: 0.0, ti_le_phu_thu: 0.0, trang_thai: "Đã trả xe".into(),
            thoi_gian_giao: dt_offset(-3, 8, 0), km_luc_giao: Some(11900), muc_nhien_lieu_luc_giao: Some(92),
            tinh_trang_luc_giao: "Xe mới 100%".into(), ma_nv_giao: "NV01".into(),
            thoi_gian_tra: dt_offset(-1, 8, 0), thoi_gian_don_khach: "".into(), thoi_gian_tra_khach: "".into(),
            km_luc_tra: Some(12300), muc_nhien_lieu_luc_tra: Some(82), tinh_trang_luc_tra: "Trả đúng giờ, pin thiếu 10%".into(), mo_ta_hu_hong: "".into(),
            chi_phi_hu_hong_uoc_tinh: 0, ma_nv_nhan: "NV01".into(),
            bang_tinh_tien: Some(BangTinhTien {
                ma_hd: "HD199".into(), ma_kh: "KH02".into(), ma_xe: "XE12".into(),
                thoi_gian_thue_thuc_te: format!("{} → {}", dt_offset(-3, 8, 0), dt_offset(-1, 8, 0)),
                so_ngay_thue: 2, so_gio_tre: 0, tien_thue: 2_800_000, phu_thu_uy_tin: 0, giam_gia: 0, phi_tai_xe: 0,
                phu_phi_tre_gio: 0, phu_phi_hu_hong: 0, phu_phi_nhien_lieu: 90_000, tong_tien: 2_890_000,
                tien_coc_da_tru: 1_200_000, so_tien_phai_tra: 1_690_000,
            }),
        },
        HopDongThue {
            customer_acceptance_required:false, customer_accepted_at:String::new(), confirmation_ready_at:String::new(), confirmation_deadline:String::new(), customer_snapshot:None, car_snapshot:None, car_type_snapshot:None, driver_snapshot:None,
            ma_hd: "HD191".into(), ma_dat_xe: "DX091".into(), ngay_lap: d_offset(-19), ma_nv_lap: "NV01".into(),
            ma_kh: "KH02".into(), ma_xe: "XE17".into(), hinh_thuc_thue: "Có tài xế".into(), ma_tai_xe: "TX01".into(),
            thoi_gian_nhan_du_kien: dt_offset(-23, 8, 0), thoi_gian_tra_du_kien: dt_offset(-19, 8, 0), diem_don: "Quận 7, TP.HCM".into(),
            don_gia_thue: 2_300_000, phu_phi_qua_gio: 180_000, phu_phi_thieu_nhien_lieu: 120_000, phi_tai_xe_ngay: 700_000,
            tien_coc_da_thu: 2_000_000, ma_voucher: "".into(), ti_le_giam: 0.0, ti_le_phu_thu: 0.0, trang_thai: "Đã thanh toán".into(),
            thoi_gian_giao: dt_offset(-23, 8, 0), km_luc_giao: Some(10000), muc_nhien_lieu_luc_giao: Some(95),
            tinh_trang_luc_giao: "Đạt chuẩn".into(), ma_nv_giao: "NV01".into(),
            thoi_gian_tra: dt_offset(-19, 8, 0), thoi_gian_don_khach: dt_offset(-23, 8, 0), thoi_gian_tra_khach: dt_offset(-19, 8, 0),
            km_luc_tra: Some(10800), muc_nhien_lieu_luc_tra: Some(95), tinh_trang_luc_tra: "Đạt chuẩn".into(), mo_ta_hu_hong: "".into(),
            chi_phi_hu_hong_uoc_tinh: 0, ma_nv_nhan: "NV01".into(), bang_tinh_tien: None,
        },
    ];

    let drivers_cycle = ["TX01", "TX02", "TX03", "TX04"];
    for inv in &d10 {
        if inv.ma_hd == "HD191" {
            continue;
        }
        let num: usize = inv.ma_hd.trim_start_matches("HD").parse().unwrap_or(101);
        let dx_id = format!("DX{:03}", num.saturating_sub(100));
        let xe = d2.iter().find(|x| x.ma_xe == inv.ma_xe);
        let lx = xe.and_then(|x| d1.iter().find(|l| l.ma_loai_xe == x.ma_loai_xe));
        let don_gia_thue = lx.map(|l| l.gia_thue_ngay).unwrap_or(1_000_000);
        let phu_phi_qua_gio = lx.map(|l| l.phu_phi_qua_gio).unwrap_or(100_000);
        let phu_phi_thieu_nhien_lieu = lx.map(|l| l.phu_phi_thieu_nhien_lieu).unwrap_or(80_000);
        let end_date = NaiveDate::parse_from_str(&inv.ngay_lap, "%Y-%m-%d")
            .unwrap_or_else(|_| vietnam_now().date_naive());
        let days = std::cmp::max(1, inv.so_ngay_thue);
        let start_date = end_date - Duration::days(days);
        let start_dt = format!("{}T08:00", start_date.format("%Y-%m-%d"));
        let end_dt = format!("{}T08:00", end_date.format("%Y-%m-%d"));
        let expected_end_dt = if inv.phu_phi_tre_gio > 0 {
            format!("{}T06:00", end_date.format("%Y-%m-%d"))
        } else {
            end_dt.clone()
        };
        let is_driver = inv.phi_tai_xe > 0;
        let hinh_thuc_thue = if is_driver { "Có tài xế" } else { "Tự lái" };
        let ma_tai_xe = if inv.ma_hd == "HD194" {
            "TX02".to_string()
        } else if is_driver {
            drivers_cycle[num % drivers_cycle.len()].to_string()
        } else {
            String::new()
        };
        let phi_tai_xe_ngay = if is_driver { inv.phi_tai_xe / days } else { 0 };
        let diem_don = if is_driver { "Quận 1, TP.HCM".to_string() } else { String::new() };
        let ma_voucher = if inv.ma_hd == "HD192" { "VIP-KH01-OLD".to_string() } else { String::new() };
        let ti_le_giam = if inv.ma_hd == "HD192" || inv.giam_gia > 0 { 0.1 } else { 0.0 };
        let ti_le_phu_thu = if inv.ma_hd == "HD195" || inv.phu_thu_uy_tin > 0 { 0.2 } else { 0.0 };
        let base_km = xe.map(|x| x.so_km).unwrap_or(10_000);
        let km_start = std::cmp::max(1000, base_km - days * 150);
        d9.push(HopDongThue {
            customer_acceptance_required:false, customer_accepted_at:String::new(), confirmation_ready_at:String::new(), confirmation_deadline:String::new(), customer_snapshot:None, car_snapshot:None, car_type_snapshot:None, driver_snapshot:None,
            ma_hd: inv.ma_hd.clone(),
            ma_dat_xe: dx_id,
            ngay_lap: inv.ngay_lap.clone(),
            ma_nv_lap: "NV01".into(),
            ma_kh: inv.ma_kh.clone(),
            ma_xe: inv.ma_xe.clone(),
            hinh_thuc_thue: hinh_thuc_thue.into(),
            ma_tai_xe,
            thoi_gian_nhan_du_kien: start_dt.clone(),
            thoi_gian_tra_du_kien: expected_end_dt,
            diem_don,
            don_gia_thue,
            phu_phi_qua_gio,
            phu_phi_thieu_nhien_lieu,
            phi_tai_xe_ngay,
            tien_coc_da_thu: inv.tien_coc_da_tru,
            ma_voucher,
            ti_le_giam,
            ti_le_phu_thu,
            trang_thai: "Đã thanh toán".into(),
            thoi_gian_giao: start_dt.clone(),
            km_luc_giao: Some(km_start),
            muc_nhien_lieu_luc_giao: Some(95),
            tinh_trang_luc_giao: "Đạt chuẩn".into(),
            ma_nv_giao: "NV01".into(),
            thoi_gian_tra: end_dt.clone(),
            thoi_gian_don_khach: if is_driver { start_dt } else { String::new() },
            thoi_gian_tra_khach: if is_driver { end_dt } else { String::new() },
            km_luc_tra: Some(km_start + days * 150),
            muc_nhien_lieu_luc_tra: Some(if inv.phu_phi_nhien_lieu > 0 { 85 } else { 95 }),
            tinh_trang_luc_tra: "Đạt chuẩn".into(),
            mo_ta_hu_hong: String::new(),
            chi_phi_hu_hong_uoc_tinh: inv.phu_phi_hu_hong,
            ma_nv_nhan: "NV01".into(),
            bang_tinh_tien: None,
        });
    }

    let mut d8 = vec![
        PhieuDatXe { ma_dat_xe: "DX101".into(), ma_kh: "KH01".into(), ma_loai_xe: "LX01".into(), ma_xe: "XE01".into(), hinh_thuc_thue: "Tự lái".into(), thoi_gian_nhan: dt_offset(2, 9, 0), thoi_gian_tra_du_kien: dt_offset(4, 9, 0), diem_don: "".into(), ma_voucher: "".into(), ti_le_giam: 0.0, ti_le_phu_thu: 0.0, don_gia_thue: 600_000, phu_phi_qua_gio: 60_000, phu_phi_thieu_nhien_lieu: 40_000, phi_tai_xe_ngay: 0, tien_thue_du_kien: 1_200_000, tien_coc: 500_000, hinh_thuc_truc_tuyen: "Chuyển khoản".into(), ma_giao_dich_coc: "VNP-DX101".into(), thoi_diem_coc: dt_offset(-1, 10, 15), trang_thai: "Đã xác nhận".into(), trang_thai_phan_cong: "Không cần".into(), ma_tai_xe: "".into(), ma_giao_dich_hoan: "".into(), thoi_diem_huy_qua_han: "".into() },
        PhieuDatXe { ma_dat_xe: "DX102".into(), ma_kh: "KH05".into(), ma_loai_xe: "LX12".into(), ma_xe: "XE17".into(), hinh_thuc_thue: "Có tài xế".into(), thoi_gian_nhan: dt_offset(1, 8, 0), thoi_gian_tra_du_kien: dt_offset(3, 18, 0), diem_don: "Sảnh A, Sân bay Tân Sơn Nhất".into(), ma_voucher: "".into(), ti_le_giam: 0.0, ti_le_phu_thu: 0.0, don_gia_thue: 2_300_000, phu_phi_qua_gio: 180_000, phu_phi_thieu_nhien_lieu: 120_000, phi_tai_xe_ngay: 700_000, tien_thue_du_kien: 9_000_000, tien_coc: 2_000_000, hinh_thuc_truc_tuyen: "Ví điện tử".into(), ma_giao_dich_coc: "MOMO-DX102".into(), thoi_diem_coc: dt_offset(0, 8, 30), trang_thai: "Đã xác nhận".into(), trang_thai_phan_cong: "Chưa phân công".into(), ma_tai_xe: "".into(), ma_giao_dich_hoan: "".into(), thoi_diem_huy_qua_han: "".into() },
        PhieuDatXe { ma_dat_xe: "DX103".into(), ma_kh: "KH02".into(), ma_loai_xe: "LX05".into(), ma_xe: "XE08".into(), hinh_thuc_thue: "Có tài xế".into(), thoi_gian_nhan: dt_offset(1, 10, 0), thoi_gian_tra_du_kien: dt_offset(2, 16, 0), diem_don: "12 Nguyễn Huệ, Quận 1".into(), ma_voucher: "".into(), ti_le_giam: 0.0, ti_le_phu_thu: 0.0, don_gia_thue: 1_000_000, phu_phi_qua_gio: 90_000, phu_phi_thieu_nhien_lieu: 80_000, phi_tai_xe_ngay: 500_000, tien_thue_du_kien: 3_000_000, tien_coc: 850_000, hinh_thuc_truc_tuyen: "Thẻ".into(), ma_giao_dich_coc: "CARD-DX103".into(), thoi_diem_coc: dt_offset(-1, 14, 0), trang_thai: "Đã xác nhận".into(), trang_thai_phan_cong: "Chờ xác nhận".into(), ma_tai_xe: "TX01".into(), ma_giao_dich_hoan: "".into(), thoi_diem_huy_qua_han: "".into() },
        PhieuDatXe { ma_dat_xe: "DX104".into(), ma_kh: "KH03".into(), ma_loai_xe: "LX02".into(), ma_xe: "XE03".into(), hinh_thuc_thue: "Tự lái".into(), thoi_gian_nhan: dt_offset(-2, 9, 0), thoi_gian_tra_du_kien: dt_offset(0, 9, 0), diem_don: "".into(), ma_voucher: "".into(), ti_le_giam: 0.0, ti_le_phu_thu: 0.2, don_gia_thue: 600_000, phu_phi_qua_gio: 70_000, phu_phi_thieu_nhien_lieu: 60_000, phi_tai_xe_ngay: 0, tien_thue_du_kien: 1_440_000, tien_coc: 500_000, hinh_thuc_truc_tuyen: "Chuyển khoản".into(), ma_giao_dich_coc: "VNP-DX104".into(), thoi_diem_coc: dt_offset(-4, 15, 0), trang_thai: "Đã xác nhận".into(), trang_thai_phan_cong: "Không cần".into(), ma_tai_xe: "".into(), ma_giao_dich_hoan: "".into(), thoi_diem_huy_qua_han: "".into() },
        PhieuDatXe { ma_dat_xe: "DX106".into(), ma_kh: "KH01".into(), ma_loai_xe: "LX07".into(), ma_xe: "XE11".into(), hinh_thuc_thue: "Có tài xế".into(), thoi_gian_nhan: dt_offset(0, 14, 0), thoi_gian_tra_du_kien: dt_offset(2, 14, 0), diem_don: "Landmark 81, Bình Thạnh".into(), ma_voucher: "".into(), ti_le_giam: 0.0, ti_le_phu_thu: 0.0, don_gia_thue: 1_300_000, phu_phi_qua_gio: 110_000, phu_phi_thieu_nhien_lieu: 90_000, phi_tai_xe_ngay: 550_000, tien_thue_du_kien: 3_700_000, tien_coc: 1_100_000, hinh_thuc_truc_tuyen: "Thẻ".into(), ma_giao_dich_coc: "CARD-DX106".into(), thoi_diem_coc: dt_offset(-1, 18, 0), trang_thai: "Đã xác nhận".into(), trang_thai_phan_cong: "Đã nhận".into(), ma_tai_xe: "TX01".into(), ma_giao_dich_hoan: "".into(), thoi_diem_huy_qua_han: "".into() },
        PhieuDatXe { ma_dat_xe: "DX098".into(), ma_kh: "KH06".into(), ma_loai_xe: "LX03".into(), ma_xe: "XE05".into(), hinh_thuc_thue: "Tự lái".into(), thoi_gian_nhan: dt_offset(-10, 9, 0), thoi_gian_tra_du_kien: dt_offset(-8, 9, 0), diem_don: "".into(), ma_voucher: "".into(), ti_le_giam: 0.0, ti_le_phu_thu: 0.0, don_gia_thue: 800_000, phu_phi_qua_gio: 80_000, phu_phi_thieu_nhien_lieu: 70_000, phi_tai_xe_ngay: 0, tien_thue_du_kien: 1_600_000, tien_coc: 700_000, hinh_thuc_truc_tuyen: "Chuyển khoản".into(), ma_giao_dich_coc: "VNP-DX098".into(), thoi_diem_coc: dt_offset(-12, 11, 0), trang_thai: "Đã hủy".into(), trang_thai_phan_cong: "Không cần".into(), ma_tai_xe: "".into(), ma_giao_dich_hoan: "".into(), thoi_diem_huy_qua_han: dt_offset(-10, 8, 30) },
        PhieuDatXe { ma_dat_xe: "DX099".into(), ma_kh: "KH04".into(), ma_loai_xe: "LX06".into(), ma_xe: "XE10".into(), hinh_thuc_thue: "Tự lái".into(), thoi_gian_nhan: dt_offset(-7, 8, 0), thoi_gian_tra_du_kien: dt_offset(-5, 8, 0), diem_don: "".into(), ma_voucher: "".into(), ti_le_giam: 0.0, ti_le_phu_thu: 0.5, don_gia_thue: 1_200_000, phu_phi_qua_gio: 100_000, phu_phi_thieu_nhien_lieu: 80_000, phi_tai_xe_ngay: 0, tien_thue_du_kien: 3_600_000, tien_coc: 1_000_000, hinh_thuc_truc_tuyen: "Ví điện tử".into(), ma_giao_dich_coc: "MOMO-DX099".into(), thoi_diem_coc: dt_offset(-9, 10, 0), trang_thai: "Quá hạn".into(), trang_thai_phan_cong: "Không cần".into(), ma_tai_xe: "".into(), ma_giao_dich_hoan: "".into(), thoi_diem_huy_qua_han: dt_offset(-6, 9, 0) },
    ];
    for hd in &d9 {
        let ma_loai_xe = d2
            .iter()
            .find(|x| x.ma_xe == hd.ma_xe)
            .map(|x| x.ma_loai_xe.clone())
            .unwrap_or_else(|| "LX01".into());
        let start_date_str = hd.thoi_gian_nhan_du_kien.get(..10).unwrap_or(&hd.ngay_lap);
        let start_d = NaiveDate::parse_from_str(start_date_str, "%Y-%m-%d")
            .unwrap_or_else(|_| vietnam_now().date_naive());
        let end_date_str = hd.thoi_gian_tra_du_kien.get(..10).unwrap_or(&hd.ngay_lap);
        let end_d = NaiveDate::parse_from_str(end_date_str, "%Y-%m-%d")
            .unwrap_or(start_d);
        let coc_date = start_d - Duration::days(2);
        let thoi_diem_coc = format!("{}T09:30", coc_date.format("%Y-%m-%d"));
        let days = std::cmp::max(1, (end_d - start_d).num_days());
        let tien_thue_du_kien = days * (hd.don_gia_thue + hd.phi_tai_xe_ngay);
        d8.push(PhieuDatXe {
            ma_dat_xe: hd.ma_dat_xe.clone(),
            ma_kh: hd.ma_kh.clone(),
            ma_loai_xe,
            ma_xe: hd.ma_xe.clone(),
            hinh_thuc_thue: hd.hinh_thuc_thue.clone(),
            thoi_gian_nhan: hd.thoi_gian_nhan_du_kien.clone(),
            thoi_gian_tra_du_kien: hd.thoi_gian_tra_du_kien.clone(),
            diem_don: hd.diem_don.clone(),
            ma_voucher: hd.ma_voucher.clone(),
            ti_le_giam: hd.ti_le_giam,
            ti_le_phu_thu: hd.ti_le_phu_thu,
            don_gia_thue: hd.don_gia_thue,
            phu_phi_qua_gio: hd.phu_phi_qua_gio,
            phu_phi_thieu_nhien_lieu: hd.phu_phi_thieu_nhien_lieu,
            phi_tai_xe_ngay: hd.phi_tai_xe_ngay,
            tien_thue_du_kien,
            tien_coc: hd.tien_coc_da_thu,
            hinh_thuc_truc_tuyen: "Chuyển khoản".into(),
            ma_giao_dich_coc: format!("VNP-{}", hd.ma_dat_xe),
            thoi_diem_coc,
            trang_thai: "Đã lập HĐ".into(),
            trang_thai_phan_cong: if hd.hinh_thuc_thue == "Có tài xế" { "Đã nhận".into() } else { "Không cần".into() },
            ma_tai_xe: hd.ma_tai_xe.clone(),
            ma_giao_dich_hoan: String::new(),
            thoi_diem_huy_qua_han: String::new(),
        });
    }

    state.col_d8().insert_many(d8).await.map_err(|e| e.to_string())?;
    state.col_d9().insert_many(d9).await.map_err(|e| e.to_string())?;
    state.col_d10().insert_many(d10).await.map_err(|e| e.to_string())?;

    let now_iso = dt_offset(0, 8, 0);
    let users = vec![
        UserAccount { user_id: "USR01".into(), email: "admin@rcms.com".into(), password_hash: password_hashes[0].clone(), ho_ten: "Lê Hoàng Quân".into(), role: "admin".into(), account_group: "internal".into(), linked_entity_id: "".into(), active: true, created_at: now_iso.clone() },
        UserAccount { user_id: "USR02".into(), email: "quanly@rcms.com".into(), password_hash: password_hashes[1].clone(), ho_ten: "Nguyễn Quốc Hưng".into(), role: "manager".into(), account_group: "internal".into(), linked_entity_id: "".into(), active: true, created_at: now_iso.clone() },
        UserAccount { user_id: "USR03".into(), email: "kythuat@rcms.com".into(), password_hash: password_hashes[2].clone(), ho_ten: "Trần Minh Khoa".into(), role: "tech".into(), account_group: "internal".into(), linked_entity_id: "".into(), active: true, created_at: now_iso.clone() },
        UserAccount { user_id: "USR04".into(), email: "nhanvien@rcms.com".into(), password_hash: password_hashes[3].clone(), ho_ten: "Hoàng Gia Hân".into(), role: "staff".into(), account_group: "internal".into(), linked_entity_id: "NV01".into(), active: true, created_at: now_iso.clone() },
        UserAccount { user_id: "USR05".into(), email: "tanphat.nv@rcms.com".into(), password_hash: password_hashes[4].clone(), ho_ten: "Phan Tấn Phát".into(), role: "staff".into(), account_group: "internal".into(), linked_entity_id: "NV02".into(), active: true, created_at: now_iso.clone() },
        UserAccount { user_id: "USR06".into(), email: "thaovy.nv@rcms.com".into(), password_hash: password_hashes[5].clone(), ho_ten: "Lý Thảo Vy".into(), role: "staff".into(), account_group: "internal".into(), linked_entity_id: "NV03".into(), active: true, created_at: now_iso.clone() },
        UserAccount { user_id: "USR07".into(), email: "taixe@rcms.com".into(), password_hash: password_hashes[6].clone(), ho_ten: "Nguyễn Văn Hùng".into(), role: "driver".into(), account_group: "internal".into(), linked_entity_id: "TX01".into(), active: true, created_at: now_iso.clone() },
        UserAccount { user_id: "USR08".into(), email: "thanhphong.tx@rcms.com".into(), password_hash: password_hashes[7].clone(), ho_ten: "Trần Thanh Phong".into(), role: "driver".into(), account_group: "internal".into(), linked_entity_id: "TX02".into(), active: true, created_at: now_iso.clone() },
        UserAccount { user_id: "USR09".into(), email: "minhtam.tx@rcms.com".into(), password_hash: password_hashes[8].clone(), ho_ten: "Lê Minh Tâm".into(), role: "driver".into(), account_group: "internal".into(), linked_entity_id: "TX03".into(), active: true, created_at: now_iso.clone() },
        UserAccount { user_id: "USR10".into(), email: "duchuy.tx@rcms.com".into(), password_hash: password_hashes[9].clone(), ho_ten: "Phạm Đức Huy".into(), role: "driver".into(), account_group: "internal".into(), linked_entity_id: "TX04".into(), active: true, created_at: now_iso.clone() },
        UserAccount { user_id: "USR11".into(), email: "khachvip@gmail.com".into(), password_hash: password_hashes[10].clone(), ho_ten: "Nguyễn Minh Tuấn".into(), role: "customer".into(), account_group: "customer".into(), linked_entity_id: "KH01".into(), active: true, created_at: now_iso.clone() },
        UserAccount { user_id: "USR12".into(), email: "thuha.tran@gmail.com".into(), password_hash: password_hashes[11].clone(), ho_ten: "Trần Thị Thu Hà".into(), role: "customer".into(), account_group: "customer".into(), linked_entity_id: "KH02".into(), active: true, created_at: now_iso.clone() },
        UserAccount { user_id: "USR13".into(), email: "hoangnam.le@gmail.com".into(), password_hash: password_hashes[12].clone(), ho_ten: "Lê Hoàng Nam".into(), role: "customer".into(), account_group: "customer".into(), linked_entity_id: "KH03".into(), active: true, created_at: now_iso.clone() },
        UserAccount { user_id: "USR14".into(), email: "quocbao@gmail.com".into(), password_hash: password_hashes[13].clone(), ho_ten: "Phạm Quốc Bảo".into(), role: "customer".into(), account_group: "customer".into(), linked_entity_id: "KH04".into(), active: true, created_at: now_iso.clone() },
        UserAccount { user_id: "USR15".into(), email: "khachmoi@gmail.com".into(), password_hash: password_hashes[14].clone(), ho_ten: "Võ Thị Mỹ Duyên".into(), role: "customer".into(), account_group: "customer".into(), linked_entity_id: "KH05".into(), active: true, created_at: now_iso.clone() },
        UserAccount { user_id: "USR16".into(), email: "ngoclinh.dang@gmail.com".into(), password_hash: password_hashes[15].clone(), ho_ten: "Đặng Ngọc Linh".into(), role: "customer".into(), account_group: "customer".into(), linked_entity_id: "KH06".into(), active: true, created_at: now_iso.clone() },
        UserAccount { user_id: "USR17".into(), email: "vankien.bui@gmail.com".into(), password_hash: password_hashes[16].clone(), ho_ten: "Bùi Văn Kiên".into(), role: "customer".into(), account_group: "customer".into(), linked_entity_id: "KH07".into(), active: true, created_at: now_iso },
    ];
    state.col_users().insert_many(users).await.map_err(|e| e.to_string())?;

    let testimonials = vec![
        TestimonialItem {
            id: "TM01".into(),
            ten_khach_hang: "Nguyễn Thái".into(),
            vai_tro: "Khách thuê VIP · Tự lái".into(),
            xe_da_thue: "VinFast VF8 Eco".into(),
            so_sao: 5,
            noi_dung: "Quy trình nhận xe tại bãi Bình Thạnh cực kỳ nhanh gọn, hợp đồng rõ từng điều khoản pin và tiền cọc. Xe sạch thơm như mới lấy hãng.".into(),
            ngay_danh_gia: d_offset(-3),
        },
        TestimonialItem {
            id: "TM02".into(),
            ten_khach_hang: "Lưu Đạt".into(),
            vai_tro: "Khách thuê có tài xế".into(),
            xe_da_thue: "Kia Carnival Signature".into(),
            so_sao: 5,
            noi_dung: "Bác tài đến đón đúng giờ trước sảnh sân bay, nói chuyện lịch sự, chạy cực kỳ êm và nhiệt tình hỗ trợ hành lý cho cả gia đình.".into(),
            ngay_danh_gia: d_offset(-5),
        },
        TestimonialItem {
            id: "TM03".into(),
            ten_khach_hang: "Trọng Trình".into(),
            vai_tro: "Khách doanh nghiệp".into(),
            xe_da_thue: "Toyota Camry 2.5Q".into(),
            so_sao: 5,
            noi_dung: "Thuê xe đón đối tác rất yên tâm vì xe bảo dưỡng định kỳ chuẩn chỉ, tài xế ăn mặc gọn gàng, am hiểu tuyến đường TP.HCM.".into(),
            ngay_danh_gia: d_offset(-7),
        },
        TestimonialItem {
            id: "TM04".into(),
            ten_khach_hang: "Minh Thống".into(),
            vai_tro: "Khách thuê tự lái".into(),
            xe_da_thue: "Honda Civic RS".into(),
            so_sao: 5,
            noi_dung: "Giá niêm yết rõ ràng, tiền cọc trừ thẳng vào hóa đơn khi trả xe, không phát sinh chi phí mập mờ. Sẽ quay lại dài lâu.".into(),
            ngay_danh_gia: d_offset(-9),
        },
        TestimonialItem {
            id: "TM05".into(),
            ten_khach_hang: "Quý Đông".into(),
            vai_tro: "Khách thuê có tài xế".into(),
            xe_da_thue: "Hyundai Custin 1.5T".into(),
            so_sao: 5,
            noi_dung: "Tài xế đối xử với người lớn tuổi trong nhà rất chu đáo, chủ động giữ tốc độ an toàn suốt chuyến đi Vũng Tàu cuối tuần.".into(),
            ngay_danh_gia: d_offset(-11),
        },
        TestimonialItem {
            id: "TM06".into(),
            ten_khach_hang: "Quốc Thịnh".into(),
            vai_tro: "Khách thuê tự lái".into(),
            xe_da_thue: "Mitsubishi Xpander Cross".into(),
            so_sao: 5,
            noi_dung: "Đặt cọc online xong khóa giữ xe ngay lập tức, nhân viên kiểm tra biên bản giao nhận minh bạch cả hai bên.".into(),
            ngay_danh_gia: d_offset(-14),
        },
        TestimonialItem {
            id: "TM07".into(),
            ten_khach_hang: "Minh Trí".into(),
            vai_tro: "Khách thuê xe điện".into(),
            xe_da_thue: "VinFast VF3 Plus".into(),
            so_sao: 5,
            noi_dung: "Bãi đỗ có sẵn trụ sạc, xe giao luôn trên 90% pin. Lần trước hủy sớm trước 24h được hoàn đủ 100% cọc cực uy tín.".into(),
            ngay_danh_gia: d_offset(-16),
        },
        TestimonialItem {
            id: "TM08".into(),
            ten_khach_hang: "Tấn Lộc".into(),
            vai_tro: "Khách thuê có tài xế".into(),
            xe_da_thue: "VinFast VF9 Plus".into(),
            so_sao: 5,
            noi_dung: "Dịch vụ quá tốt từ khâu tư vấn tại quầy đến bác tài phục vụ suốt hành trình. Voucher VIP 10% áp dụng ngay rất thiết thực.".into(),
            ngay_danh_gia: d_offset(-18),
        },
    ];
    state.col_testimonials().insert_many(testimonials).await.map_err(|e| e.to_string())?;

    let notifications = vec![
        NotificationItem { id: "NT01".into(), actor: "Nhân viên quầy".into(), target_role: "staff".into(), target_entity_id: "".into(), read_by: vec![], title: "Yêu cầu phân công tài xế".into(), detail: "Khách hàng Võ Thị Mỹ Duyên đặt Kia Carnival Signature (51K-966.66) có tài xế đang chờ phân công.".into(), created_at: dt_offset(0, 8, 35), read: false },
        NotificationItem { id: "NT02".into(), actor: "Tài xế".into(), target_role: "driver".into(), target_entity_id: "TX01".into(), read_by: vec![], title: "Lịch chạy chờ xác nhận".into(), detail: "Tài xế Nguyễn Văn Hùng vui lòng xác nhận Nhận hoặc Từ chối chuyến đón Trần Thị Thu Hà bằng Mitsubishi Xpander Cross (51H-441.23).".into(), created_at: dt_offset(0, 8, 40), read: false },
        NotificationItem { id: "NT03".into(), actor: "Quản lí".into(), target_role: "manager".into(), target_entity_id: "".into(), read_by: vec![], title: "Cảnh báo đi trễ: Phan Tấn Phát".into(), detail: "Vào ca lúc 07:52 (quy định 07:30) — Trễ 22 phút, chờ quản lý đánh giá.".into(), created_at: dt_offset(0, 7, 55), read: false },
        NotificationItem { id: "NT04".into(), actor: "Bộ phận kỹ thuật".into(), target_role: "tech".into(), target_entity_id: "".into(), read_by: vec![], title: "2 phiếu bảo trì đang mở".into(), detail: "VinFast VF8 Eco (51K-889.03) và Mazda 3 Luxury 1.5 (51K-719.05) đang chờ kỹ thuật cập nhật kết quả.".into(), created_at: dt_offset(-1, 16, 0), read: false },
    ];
    state.col_notifications().insert_many(notifications).await.map_err(|e| e.to_string())?;

    Ok(())
}
