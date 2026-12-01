use axum::{
    extract::{Path, Query, State},
    http::{header, HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use chrono::{Duration, Months, NaiveTime};
use futures::TryStreamExt;
use mongodb::bson::doc;
use serde::Deserialize;
use serde_json::{json, Value};

use crate::auth::{
    account_group_for_role, hash_password, is_internal_role, normalize_email, require_roles,
    session_cookie, sign_jwt, validate_role_email_domain, verify_password, AuthUser, Claims,
};
use crate::db::AppState;
use crate::models::{
    BaiDo, BangTinhTien, ChamCong, ChiTietPhatNguoi, DiTre, HoaDon, HopDongThue, KhachHang, LoaiXe,
    NhanVien, NotificationItem, PhanCa, PhieuBaoTri, PhieuDatXe, PublicUser, TaiXe, UserAccount,
    ViPham, Voucher, Xe,
};
use crate::seed::seed_all_force;
use crate::time::{parse_datetime_ms, vietnam_now};

fn today_str() -> String {
    vietnam_now().format("%Y-%m-%d").to_string()
}

fn now_iso_local() -> String {
    vietnam_now().format("%Y-%m-%dT%H:%M").to_string()
}

fn date_offset_str(days: i64) -> String {
    (vietnam_now() + Duration::days(days))
        .format("%Y-%m-%d")
        .to_string()
}

fn parse_dt_ms(s: &str) -> Option<i64> {
    parse_datetime_ms(s)
}

fn round_up_days(start_iso: &str, end_iso: &str) -> i64 {
    match (parse_dt_ms(start_iso), parse_dt_ms(end_iso)) {
        (Some(s), Some(e)) if e > s => {
            let diff = e - s;
            let day_ms = 24 * 60 * 60 * 1000;
            std::cmp::max(1, (diff + day_ms - 1) / day_ms)
        }
        _ => 0,
    }
}

fn round_up_hours(expected_iso: &str, actual_iso: &str) -> i64 {
    match (parse_dt_ms(expected_iso), parse_dt_ms(actual_iso)) {
        (Some(e), Some(a)) if a > e => {
            let diff = a - e;
            let hr_ms = 60 * 60 * 1000;
            (diff + hr_ms - 1) / hr_ms
        }
        _ => 0,
    }
}

fn intervals_overlap(a_s: &str, a_e: &str, b_s: &str, b_e: &str) -> bool {
    match (parse_dt_ms(a_s), parse_dt_ms(a_e), parse_dt_ms(b_s), parse_dt_ms(b_e)) {
        (Some(as_ms), Some(ae_ms), Some(bs_ms), Some(be_ms)) => as_ms < be_ms && bs_ms < ae_ms,
        _ => false,
    }
}

fn time_to_minutes(hhmm: &str) -> Option<i64> {
    NaiveTime::parse_from_str(hhmm.trim(), "%H:%M")
        .or_else(|_| NaiveTime::parse_from_str(hhmm.trim(), "%H:%M:%S"))
        .ok()
        .map(|t| (t.hour() as i64) * 60 + (t.minute() as i64))
}

use chrono::Timelike;

fn next_prefixed_id<I: Iterator<Item = String>>(prefix: &str, iter: I) -> String {
    let mut max_num = 0usize;
    for val in iter {
        let digits: String = val
            .chars()
            .rev()
            .take_while(|c| c.is_ascii_digit())
            .collect::<String>()
            .chars()
            .rev()
            .collect();
        if let Ok(n) = digits.parse::<usize>() {
            if n > max_num {
                max_num = n;
            }
        }
    }
    format!("{prefix}{:02}", max_num + 1)
}

pub(crate) async fn push_notif_to(
    state: &AppState,
    actor: &str,
    target_role: &str,
    target_entity_id: &str,
    title: &str,
    detail: &str,
) {
    if let Ok(cur) = state.col_notifications().find(doc! {}).await {
        if let Ok(all) = cur.try_collect::<Vec<_>>().await {
            let id = next_prefixed_id("NT", all.iter().map(|n| n.id.clone()));
            let _ = state
                .col_notifications()
                .insert_one(NotificationItem {
                    id,
                    actor: actor.into(),
                    target_role: target_role.into(),
                    target_entity_id: target_entity_id.trim().into(),
                    read_by: vec![],
                    title: title.into(),
                    detail: detail.into(),
                    created_at: now_iso_local(),
                    read: false,
                })
                .await;
            return;
        }
    }
    let _ = state
        .col_notifications()
        .insert_one(NotificationItem {
            id: format!("NT{}", vietnam_now().timestamp() % 100000),
            actor: actor.into(),
            target_role: target_role.into(),
            target_entity_id: target_entity_id.trim().into(),
            read_by: vec![],
            title: title.into(),
            detail: detail.into(),
            created_at: now_iso_local(),
            read: false,
        })
        .await;
}

fn contains_exact_code(haystack: &str, code: &str) -> bool {
    let trimmed = code.trim();
    if trimmed.is_empty() {
        return false;
    }
    let bytes = haystack.as_bytes();
    let needle = trimmed.as_bytes();
    for (idx, _) in haystack.match_indices(trimmed) {
        let prev_ok = idx == 0 || !bytes[idx - 1].is_ascii_alphanumeric();
        let end = idx + needle.len();
        let next_ok = end >= bytes.len() || !bytes[end].is_ascii_alphanumeric();
        if prev_ok && next_ok {
            return true;
        }
    }
    false
}

fn scope_notifications_for_user(
    all_notifs: Vec<NotificationItem>,
    role: &str,
    user_id: &str,
    linked: &str,
    owned_codes: &[String],
    own_staff_name: Option<&str>,
) -> Vec<NotificationItem> {
    if role == "guest" || user_id.is_empty() {
        return vec![];
    }
    all_notifs
        .into_iter()
        .filter(|n| {
            let eff_role = if !n.target_role.is_empty() {
                n.target_role.as_str()
            } else if n.id == "NT01" {
                "staff"
            } else if n.id == "NT02" {
                "driver"
            } else if n.id == "NT03" || n.actor.contains("Quản lí") {
                "manager"
            } else if n.id == "NT04" || n.actor.contains("kỹ thuật") {
                "tech"
            } else if n.actor.contains("Nhân viên") {
                "staff"
            } else if n.actor.contains("Tài xế") {
                "driver"
            } else if n.actor.contains("Khách hàng") {
                "customer"
            } else {
                ""
            };

            if eff_role != role {
                return false;
            }

            let eff_entity = if !n.target_entity_id.is_empty() {
                n.target_entity_id.as_str()
            } else if n.id == "NT02" {
                "TX01"
            } else {
                ""
            };

            match role {
                "customer" | "driver" => {
                    if linked.is_empty() {
                        return false;
                    }
                    if !n.target_role.is_empty() || !eff_entity.is_empty() {
                        return eff_entity == linked;
                    }
                    let combined = format!("{} {}", n.title, n.detail);
                    owned_codes.iter().any(|c| contains_exact_code(&combined, c))
                }
                "staff" => {
                    if !eff_entity.is_empty() {
                        return !linked.is_empty() && eff_entity == linked;
                    }
                    if n.target_role.is_empty()
                        && (n.title.starts_with("Lịch ca làm") || n.title.starts_with("Xử lí đi trễ"))
                    {
                        return own_staff_name
                            .filter(|s| !s.trim().is_empty())
                            .is_some_and(|name| n.detail.contains(name));
                    }
                    true
                }
                "tech" | "manager" | "admin" => {
                    eff_entity.is_empty() || (!linked.is_empty() && eff_entity == linked)
                }
                _ => false,
            }
        })
        .map(|mut n| {
            let is_read = n.read || n.read_by.iter().any(|u| u == user_id);
            n.read = is_read;
            n.read_by.clear();
            n
        })
        .collect()
}

fn err_resp(status: StatusCode, reason: impl Into<String>) -> (StatusCode, Json<Value>) {
    (status, Json(json!({ "ok": false, "reason": reason.into() })))
}

fn is_valid_cccd(cccd: &str) -> bool {
    cccd.len() == 12 && cccd.starts_with('0') && cccd.bytes().all(|b| b.is_ascii_digit())
}

async fn fetch_all<T: serde::de::DeserializeOwned + Send + Sync>(
    col: mongodb::Collection<T>,
) -> Result<Vec<T>, (StatusCode, Json<Value>)> {
    let cursor = col
        .find(doc! {})
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, format!("Lỗi đọc DB: {e}")))?;
    cursor
        .try_collect::<Vec<T>>()
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, format!("Lỗi duyệt DB: {e}")))
}

pub async fn health(State(state): State<AppState>) -> impl IntoResponse {
    let ping_ok = state.db.run_command(doc! { "ping": 1 }).await.is_ok();
    let d1 = state.col_d1().count_documents(doc! {}).await.unwrap_or(0);
    let d2 = state.col_d2().count_documents(doc! {}).await.unwrap_or(0);
    let d8 = state.col_d8().count_documents(doc! {}).await.unwrap_or(0);
    let d9 = state.col_d9().count_documents(doc! {}).await.unwrap_or(0);
    let d10 = state.col_d10().count_documents(doc! {}).await.unwrap_or(0);
    let users = state.col_users().count_documents(doc! {}).await.unwrap_or(0);
    let testimonials = state.col_testimonials().count_documents(doc! {}).await.unwrap_or(0);
    let bai_do = state.col_d11().find_one(doc! {}).await.ok().flatten();

    Json(json!({
        "ok": ping_ok,
        "engine": "Rust Axum + MongoDB Native Driver",
        "paymentMode": "manual_bank_transfer",
        "gatewayIntegrated": false,
        "mongoAtlas": if ping_ok { "connected" } else { "error" },
        "dbName": state.db.name(),
        "sucChuaBaiDo": bai_do.map(|b| b.suc_chua).unwrap_or(50),
        "collections": {
            "d1_loai_xe": d1,
            "d2_xe": d2,
            "d8_phieu_dat_xe": d8,
            "d9_hop_dong_thue": d9,
            "d10_hoa_don": d10,
            "users": users,
            "testimonials": testimonials
        }
    }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoginReq {
    pub email: String,
    pub password: String,
    #[serde(default, alias = "login_type")]
    pub login_type: String,
}

pub async fn auth_login(
    State(state): State<AppState>,
    Json(req): Json<LoginReq>,
) -> impl IntoResponse {
    let email_clean = normalize_email(&req.email);
    let login_type = req.login_type.trim().to_lowercase();

    if login_type == "internal" {
        if !email_clean.ends_with("@rcms.com") || email_clean.len() <= "@rcms.com".len() {
            return Ok(err_resp(
                StatusCode::BAD_REQUEST,
                "Cổng nội bộ chỉ chấp nhận email tên miền @rcms.com.",
            )
            .into_response());
        }
    } else if login_type == "customer" {
        if !email_clean.ends_with("@gmail.com") || email_clean.len() <= "@gmail.com".len() {
            return Ok(err_resp(
                StatusCode::BAD_REQUEST,
                "Cổng khách hàng chỉ chấp nhận email tên miền @gmail.com.",
            )
            .into_response());
        }
    } else if !login_type.is_empty() {
        return Ok(err_resp(
            StatusCode::BAD_REQUEST,
            "Loại cổng đăng nhập không hợp lệ.",
        )
        .into_response());
    }

    let user_opt = state
        .col_users()
        .find_one(doc! { "email": &email_clean })
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    let user = match user_opt {
        Some(u) => u,
        None => return Ok(err_resp(StatusCode::UNAUTHORIZED, "Email hoặc mật khẩu không chính xác.").into_response()),
    };
    if !user.active {
        return Ok(err_resp(StatusCode::FORBIDDEN, "Tài khoản này đã bị vô hiệu hóa.").into_response());
    }
    if !verify_password(&req.password, &user.password_hash) {
        return Ok(err_resp(StatusCode::UNAUTHORIZED, "Email hoặc mật khẩu không chính xác.").into_response());
    }

    if user.role == "customer" && !email_clean.ends_with("@gmail.com") {
        return Ok(err_resp(
            StatusCode::FORBIDDEN,
            "Tài khoản khách hàng phải sử dụng email @gmail.com.",
        )
        .into_response());
    }
    if is_internal_role(&user.role) && !email_clean.ends_with("@rcms.com") {
        return Ok(err_resp(
            StatusCode::FORBIDDEN,
            "Tài khoản nội bộ phải sử dụng email @rcms.com.",
        )
        .into_response());
    }
    if login_type == "internal" && user.role == "customer" {
        return Ok(err_resp(
            StatusCode::FORBIDDEN,
            "Tài khoản khách hàng không được phép đăng nhập tại cổng nội bộ.",
        )
        .into_response());
    }
    if login_type == "customer" && user.role != "customer" {
        return Ok(err_resp(
            StatusCode::FORBIDDEN,
            "Tài khoản nội bộ không được phép đăng nhập tại cổng khách hàng.",
        )
        .into_response());
    }

    let group = account_group_for_role(&user.role);
    let claims = Claims {
        sub: user.user_id.clone(),
        email: email_clean,
        role: user.role.clone(),
        account_group: group,
        linked_entity_id: user.linked_entity_id.clone(),
        ho_ten: user.ho_ten.clone(),
        exp: (chrono::Utc::now() + chrono::Duration::hours(24)).timestamp(),
    };
    let token = sign_jwt(&claims, &state.jwt_secret)
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e))?;

    let cookie = session_cookie(&token, 86400, state.cookie_secure);
    let mut headers = HeaderMap::new();
    headers.insert(header::SET_COOKIE, cookie.parse().unwrap());

    let pub_user = PublicUser::from(&user);
    Ok::<_, (StatusCode, Json<Value>)>((
        StatusCode::OK,
        headers,
        Json(json!({ "ok": true, "user": pub_user, "token": token })),
    )
        .into_response())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RegisterReq {
    pub ho_ten: String,
    pub ngay_sinh: String,
    pub sdt: String,
    pub email: String,
    #[serde(rename = "soCCCD")]
    pub so_cccd: String,
    #[serde(rename = "soGPLX", default)]
    pub so_gplx: String,
    pub password: String,
}

pub async fn auth_register(
    State(state): State<AppState>,
    Json(req): Json<RegisterReq>,
) -> Result<impl IntoResponse, (StatusCode, Json<Value>)> {
    let email_clean = normalize_email(&req.email);
    let name_clean = req.ho_ten.trim();
    let cccd_clean = req.so_cccd.trim();
    let gplx_clean = req.so_gplx.trim();
    let phone_clean = req.sdt.trim();

    if name_clean.is_empty()
        || req.ngay_sinh.trim().is_empty()
        || phone_clean.is_empty()
        || email_clean.is_empty()
        || cccd_clean.is_empty()
        || req.password.len() < 6
    {
        return Err(err_resp(
            StatusCode::BAD_REQUEST,
            "Vui lòng nhập đầy đủ Họ tên, Ngày sinh, SĐT, Email, CCCD và Mật khẩu (>= 6 ký tự).",
        ));
    }

    if !email_clean.ends_with("@gmail.com")
        || email_clean.len() <= "@gmail.com".len()
        || email_clean.matches('@').count() != 1
        || email_clean.contains(' ')
    {
        return Err(err_resp(
            StatusCode::BAD_REQUEST,
            "Đăng ký khách hàng bắt buộc sử dụng địa chỉ email @gmail.com.",
        ));
    }

    if !is_valid_cccd(cccd_clean) {
        return Err(err_resp(
            StatusCode::BAD_REQUEST,
            "Số CCCD phải gồm đúng 12 chữ số và bắt đầu bằng số 0.",
        ));
    }

    if state
        .col_users()
        .find_one(doc! { "email": &email_clean })
        .await
        .unwrap_or(None)
        .is_some()
    {
        return Err(err_resp(StatusCode::CONFLICT, "Email đã được đăng ký tài khoản."));
    }

    let customers = fetch_all(state.col_d4()).await?;
    if customers.iter().any(|k| k.so_cccd == cccd_clean) {
        return Err(err_resp(StatusCode::CONFLICT, "Số CCCD đã tồn tại trong hồ sơ khách hàng."));
    }
    if !gplx_clean.is_empty() && customers.iter().any(|k| k.so_gplx == gplx_clean) {
        return Err(err_resp(StatusCode::CONFLICT, "Số GPLX đã tồn tại trong hồ sơ khách hàng."));
    }

    let ma_kh = next_prefixed_id("KH", customers.iter().map(|c| c.ma_kh.clone()));
    let new_cus = KhachHang {
        ma_kh: ma_kh.clone(),
        ho_ten: name_clean.into(),
        ngay_sinh: req.ngay_sinh.trim().into(),
        sdt: phone_clean.into(),
        email: email_clean.clone(),
        so_cccd: cccd_clean.into(),
        so_gplx: gplx_clean.into(),
        diem_uy_tin: 100,
        trang_thai: "Bình thường".into(),
        hang_kh: "Thường".into(),
    };
    state
        .col_d4()
        .insert_one(new_cus)
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    let all_users = fetch_all(state.col_users()).await?;
    let user_id = next_prefixed_id("USR", all_users.iter().map(|u| u.user_id.clone()));
    let pass_hash =
        hash_password(&req.password).map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e))?;
    let user = UserAccount {
        user_id: user_id.clone(),
        email: email_clean,
        password_hash: pass_hash,
        ho_ten: name_clean.into(),
        role: "customer".into(),
        account_group: "customer".into(),
        linked_entity_id: ma_kh.clone(),
        active: true,
        created_at: now_iso_local(),
    };
    state
        .col_users()
        .insert_one(&user)
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    let claims = Claims {
        sub: user.user_id.clone(),
        email: user.email.clone(),
        role: user.role.clone(),
        account_group: user.account_group.clone(),
        linked_entity_id: user.linked_entity_id.clone(),
        ho_ten: user.ho_ten.clone(),
        exp: (chrono::Utc::now() + chrono::Duration::hours(24)).timestamp(),
    };
    let token = sign_jwt(&claims, &state.jwt_secret)
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e))?;

    let cookie = session_cookie(&token, 86400, state.cookie_secure);
    let mut headers = HeaderMap::new();
    headers.insert(header::SET_COOKIE, cookie.parse().unwrap());

    Ok((
        StatusCode::OK,
        headers,
        Json(json!({ "ok": true, "user": PublicUser::from(&user), "maKH": ma_kh, "token": token })),
    ))
}

pub async fn auth_logout(State(state): State<AppState>) -> impl IntoResponse {
    let cookie = session_cookie("", 0, state.cookie_secure);
    let mut headers = HeaderMap::new();
    headers.insert(header::SET_COOKIE, cookie.parse().unwrap());
    (StatusCode::OK, headers, Json(json!({ "ok": true })))
}

pub async fn auth_me(auth: AuthUser) -> impl IntoResponse {
    match auth.0 {
        Some(c) => Json(json!({
            "ok": true,
            "user": {
                "userId": c.sub,
                "email": c.email,
                "role": c.role,
                "accountGroup": c.account_group,
                "linkedEntityId": c.linked_entity_id,
                "hoTen": c.ho_ten
            }
        })),
        None => Json(json!({ "ok": true, "user": Value::Null })),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChangePasswordReq {
    pub old_password: String,
    pub new_password: String,
    #[serde(default)]
    pub confirm_password: String,
}

pub async fn change_password(
    State(state): State<AppState>,
    AuthUser(claims_opt): AuthUser,
    Json(req): Json<ChangePasswordReq>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let claims = claims_opt
        .ok_or_else(|| err_resp(StatusCode::UNAUTHORIZED, "Vui lòng đăng nhập để đổi mật khẩu."))?;
    let user = state
        .col_users()
        .find_one(doc! { "userId": &claims.sub })
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, format!("Lỗi truy vấn tài khoản: {e}")))?
        .ok_or_else(|| err_resp(StatusCode::UNAUTHORIZED, "Không tìm thấy tài khoản đăng nhập."))?;
    if !user.active {
        return Err(err_resp(StatusCode::FORBIDDEN, "Tài khoản đang bị tạm khóa."));
    }
    if req.old_password.is_empty() || !verify_password(&req.old_password, &user.password_hash) {
        return Err(err_resp(StatusCode::BAD_REQUEST, "Mật khẩu hiện tại không chính xác."));
    }
    if req.new_password.len() < 6 {
        return Err(err_resp(StatusCode::BAD_REQUEST, "Mật khẩu mới phải có ít nhất 6 ký tự."));
    }
    if req.new_password != req.confirm_password {
        return Err(err_resp(StatusCode::BAD_REQUEST, "Mật khẩu xác nhận không khớp với mật khẩu mới."));
    }
    if req.new_password == req.old_password {
        return Err(err_resp(StatusCode::BAD_REQUEST, "Mật khẩu mới phải khác mật khẩu hiện tại."));
    }
    let new_hash = hash_password(&req.new_password)
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, format!("Không thể mã hóa mật khẩu mới: {e}")))?;
    state
        .col_users()
        .update_one(
            doc! { "userId": &user.user_id },
            doc! { "$set": { "passwordHash": new_hash } },
        )
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, format!("Không thể cập nhật mật khẩu: {e}")))?;
    Ok(Json(json!({
        "ok": true,
        "message": "Đã cập nhật mật khẩu tài khoản thành công."
    })))
}

pub async fn bootstrap(
    State(state): State<AppState>,
    auth: AuthUser,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let col_d11 = state.col_d11();
    let (d1_res, d2_res, d11_res, tm_res, bk_res, drv_res, ntf_res) = tokio::join!(
        fetch_all(state.col_d1()),
        fetch_all(state.col_d2()),
        col_d11.find_one(doc! {}),
        fetch_all(state.col_testimonials()),
        fetch_all(state.col_d8()),
        fetch_all(state.col_d12()),
        fetch_all(state.col_notifications())
    );
    let d1 = d1_res?;
    let d2 = d2_res?;
    let d11 = d11_res
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
        .unwrap_or(BaiDo {
            ma_bai: "BAI01".into(),
            ten_bai: "Bãi đỗ Trung tâm RCMS - Bình Thạnh".into(),
            dia_chi: "248 Điện Biên Phủ, Phường Bình Thạnh, TP.HCM".into(),
            suc_chua: 50,
            tram_sac: "Có".into(),
        });
    let testimonials = tm_res?;
    let mut seen_bk = std::collections::HashSet::new();
    let all_bookings: Vec<PhieuDatXe> = bk_res?
        .into_iter()
        .filter(|b| seen_bk.insert(b.ma_dat_xe.clone()))
        .collect();
    let unpaid_drafts = crate::payments::pending_drafts(&state).await?;
    let busy_windows: Vec<Value> = all_bookings
        .iter().chain(unpaid_drafts.iter())
        .filter(|b| b.trang_thai == "Đã xác nhận" || b.trang_thai == "Đã lập HĐ" || b.trang_thai == crate::payments::PENDING_DEPOSIT)
        .map(|b| {
            json!({
                "maXe": b.ma_xe,
                "thoiGianNhan": b.thoi_gian_nhan,
                "thoiGianTraDuKien": b.thoi_gian_tra_du_kien,
                "hinhThucThue": b.hinh_thuc_thue,
                "trangThai": b.trang_thai
            })
        })
        .collect();

    let all_notifs = ntf_res?;

    let claims_opt = auth.0;
    let role = claims_opt
        .as_ref()
        .map(|c| c.role.as_str())
        .unwrap_or("guest");
    let user_id = claims_opt
        .as_ref()
        .map(|c| c.sub.as_str())
        .unwrap_or("");
    let linked = claims_opt
        .as_ref()
        .map(|c| c.linked_entity_id.as_str())
        .unwrap_or("");

    let d12_all = drv_res?;
    let active_driver_slots = d12_all
        .iter()
        .filter(|d| d.trang_thai == "Đang làm" && d.diem_uy_tin > 0)
        .count();

    let (d3, d4, d5, d6, d7, d8, d9, d10, d12, d13, d14, d15, users_pub, notifs) = match role {
        "admin" | "manager" => {
            let d3 = fetch_all(state.col_d3()).await?;
            let d4 = fetch_all(state.col_d4()).await?;
            let d5 = fetch_all(state.col_d5()).await?;
            let d6 = fetch_all(state.col_d6()).await?;
            let d7 = fetch_all(state.col_d7()).await?;
            let d9 = fetch_all(state.col_d9()).await?;
            let d10 = fetch_all(state.col_d10()).await?;
            let d13 = fetch_all(state.col_d13()).await?;
            let d14 = fetch_all(state.col_d14()).await?;
            let d15 = fetch_all(state.col_d15()).await?;
            let u_pub = if role == "admin" {
                fetch_all(state.col_users())
                    .await?
                    .iter()
                    .map(PublicUser::from)
                    .collect()
            } else {
                vec![]
            };
            let n = scope_notifications_for_user(all_notifs, role, user_id, linked, &[], None);
            (d3, d4, d5, d6, d7, all_bookings, d9, d10, d12_all, d13, d14, d15, u_pub, n)
        }
        "staff" => {
            let d3 = fetch_all(state.col_d3()).await?;
            let d4 = fetch_all(state.col_d4()).await?;
            let d5 = fetch_all(state.col_d5()).await?;
            let d6 = fetch_all(state.col_d6()).await?;
            let d7 = fetch_all(state.col_d7()).await?;
            let d9 = fetch_all(state.col_d9()).await?;
            let d10 = fetch_all(state.col_d10()).await?;
            let d13 = fetch_all(state.col_d13()).await?;
            let d14 = fetch_all(state.col_d14()).await?;
            let d15_own: Vec<DiTre> = fetch_all(state.col_d15())
                .await?
                .into_iter()
                .filter(|d| linked.is_empty() || d.ma_nv == linked)
                .collect();
            let own_staff_name = d6.iter().find(|nv| nv.ma_nv == linked).map(|nv| nv.ho_ten.clone());
            let n = scope_notifications_for_user(
                all_notifs,
                role,
                user_id,
                linked,
                &[],
                own_staff_name.as_deref(),
            );
            (d3, d4, d5, d6, d7, all_bookings, d9, d10, d12_all, d13, d14, d15_own, vec![], n)
        }
        "tech" => {
            let d3 = fetch_all(state.col_d3()).await?;
            let d4 = fetch_all(state.col_d4()).await?;
            let d6 = fetch_all(state.col_d6()).await?;
            let d9 = fetch_all(state.col_d9()).await?;
            let n = scope_notifications_for_user(all_notifs, role, user_id, linked, &[], None);
            (d3, d4, vec![], d6, vec![], vec![], d9, vec![], d12_all, vec![], vec![], vec![], vec![], n)
        }
        "driver" => {
            let d4 = fetch_all(state.col_d4()).await?;
            let d5: Vec<ViPham> = fetch_all(state.col_d5())
                .await?
                .into_iter()
                .filter(|v| v.doi_tuong == "Tài xế" && v.ma_doi_tuong == linked)
                .collect();
            let d6 = fetch_all(state.col_d6()).await?;
            let d8: Vec<PhieuDatXe> = all_bookings
                .into_iter()
                .filter(|b| b.ma_tai_xe == linked)
                .collect();
            let d9: Vec<HopDongThue> = fetch_all(state.col_d9())
                .await?
                .into_iter()
                .filter(|h| h.ma_tai_xe == linked)
                .collect();
            let mut owned_codes = Vec::new();
            if !linked.is_empty() {
                owned_codes.push(linked.to_string());
            }
            owned_codes.extend(d8.iter().map(|b| b.ma_dat_xe.clone()));
            owned_codes.extend(d9.iter().map(|h| h.ma_hd.clone()));
            owned_codes.extend(
                d5.iter()
                    .filter(|v| !v.so_thong_bao_phat.is_empty())
                    .map(|v| v.so_thong_bao_phat.clone()),
            );
            let n = scope_notifications_for_user(all_notifs, role, user_id, linked, &owned_codes, None);
            (vec![], d4, d5, d6, vec![], d8, d9, vec![], d12_all, vec![], vec![], vec![], vec![], n)
        }
        "customer" => {
            let d4: Vec<KhachHang> = fetch_all(state.col_d4())
                .await?
                .into_iter()
                .filter(|k| k.ma_kh == linked)
                .collect();
            let d5: Vec<ViPham> = fetch_all(state.col_d5())
                .await?
                .into_iter()
                .filter(|v| v.doi_tuong == "KH" && v.ma_doi_tuong == linked)
                .collect();
            let d8: Vec<PhieuDatXe> = all_bookings
                .into_iter()
                .filter(|b| b.ma_kh == linked)
                .collect();
            let d9: Vec<HopDongThue> = fetch_all(state.col_d9())
                .await?
                .into_iter()
                .filter(|h| h.ma_kh == linked)
                .collect();
            let d10: Vec<HoaDon> = fetch_all(state.col_d10())
                .await?
                .into_iter()
                .filter(|i| i.ma_kh == linked)
                .collect();
            let d13: Vec<Voucher> = fetch_all(state.col_d13())
                .await?
                .into_iter()
                .filter(|v| v.ma_kh == linked)
                .collect();
            let mut owned_codes = Vec::new();
            if !linked.is_empty() {
                owned_codes.push(linked.to_string());
            }
            owned_codes.extend(d8.iter().map(|b| b.ma_dat_xe.clone()));
            owned_codes.extend(d9.iter().map(|h| h.ma_hd.clone()));
            owned_codes.extend(d10.iter().map(|i| i.ma_hoa_don.clone()));
            owned_codes.extend(d13.iter().map(|v| v.ma_voucher.clone()));
            owned_codes.extend(
                d5.iter()
                    .filter(|v| !v.so_thong_bao_phat.is_empty())
                    .map(|v| v.so_thong_bao_phat.clone()),
            );
            let n = scope_notifications_for_user(all_notifs, role, user_id, linked, &owned_codes, None);
            (vec![], d4, d5, vec![], vec![], d8, d9, d10, d12_all, d13, vec![], vec![], vec![], n)
        }
        _ => (vec![], vec![], vec![], vec![], vec![], vec![], vec![], vec![], vec![], vec![], vec![], vec![], vec![], vec![]),
    };

    Ok(Json(json!({
        "ok": true,
        "role": role,
        "user": claims_opt.map(|c| json!({
            "userId": c.sub,
            "email": c.email,
            "role": c.role,
            "accountGroup": c.account_group,
            "linkedEntityId": c.linked_entity_id,
            "hoTen": c.ho_ten
        })),
        "activeDriverSlots": active_driver_slots,
        "paymentMode": "manual_bank_transfer",
        "paymentConfig": crate::payments::config(),
        "D1_loaiXe": d1,
        "D2_xe": d2,
        "D3_phieuBaoTri": d3,
        "D4_khachHang": d4,
        "D5_viPham": d5,
        "D6_nhanVien": d6,
        "D7_chamCong": d7,
        "D8_phieuDatXe": d8,
        "D8_busyWindows": busy_windows,
        "D9_hopDongThue": d9,
        "D10_hoaDon": d10,
        "D11_baiDo": d11,
        "D12_taiXe": d12,
        "D13_voucher": d13,
        "D14_phanCa": d14,
        "D15_diTre": d15,
        "users": users_pub,
        "notifications": notifs,
        "testimonials": testimonials
    })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpsertCarReq {
    #[serde(default = "def_save")]
    pub action: String,
    #[serde(default)]
    pub ma_xe: String,
    #[serde(default)]
    pub bien_so: String,
    #[serde(default)]
    pub ma_loai_xe: String,
    #[serde(default)]
    pub mau: String,
    #[serde(default)]
    pub nam_san_xuat: u32,
    #[serde(default)]
    pub so_km: i64,
    #[serde(default)]
    pub muc_nhien_lieu: i64,
    #[serde(default)]
    pub vi_tri_o: Option<u32>,
}

fn def_save() -> String {
    "save".into()
}

pub async fn upsert_or_delete_car(
    State(state): State<AppState>,
    auth: AuthUser,
    Json(req): Json<UpsertCarReq>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    require_roles(&auth, &["staff"])?;
    if req.action == "delete" {
        let car = state
            .col_d2()
            .find_one(doc! { "maXe": &req.ma_xe })
            .await
            .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
            .ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "Không tìm thấy mã xe trong hệ thống."))?;
        if car.trang_thai == "Đang thuê" || car.trang_thai == "Đang bảo trì" {
            return Err(err_resp(
                StatusCode::BAD_REQUEST,
                format!("Không thể xóa xe đang ở trạng thái \"{}\".", car.trang_thai),
            ));
        }
        state
            .col_d2()
            .delete_one(doc! { "maXe": &req.ma_xe })
            .await
            .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
        return Ok(Json(json!({ "ok": true, "message": format!("Đã xóa xe {} ({}).", car.bien_so, req.ma_xe) })));
    }

    let clean_plate = req.bien_so.trim().to_uppercase();
    let types = fetch_all(state.col_d1()).await?;
    if clean_plate.is_empty()
        || !types.iter().any(|t| t.ma_loai_xe == req.ma_loai_xe)
        || req.so_km < 0
        || req.muc_nhien_lieu < 0
        || req.muc_nhien_lieu > 100
    {
        return Err(err_resp(
            StatusCode::BAD_REQUEST,
            "Thông tin kỹ thuật không hợp lệ (Biển số, Mã loại xe, Km >= 0, Pin/nhiên liệu 0–100%).",
        ));
    }

    let cars = fetch_all(state.col_d2()).await?;
    let year = if req.nam_san_xuat > 1990 { req.nam_san_xuat } else { 2025 };

    if req.ma_xe.trim().is_empty() {
        if cars.iter().any(|x| x.bien_so.to_uppercase() == clean_plate) {
            return Err(err_resp(StatusCode::CONFLICT, format!("Biển số {clean_plate} đã tồn tại trong hệ thống.")));
        }
        let ma_xe = next_prefixed_id("XE", cars.iter().map(|c| c.ma_xe.clone()));
        let used_bays: Vec<u32> = cars.iter().map(|c| c.vi_tri_o).collect();
        let bay = req
            .vi_tri_o
            .filter(|&b| (1..=50).contains(&b))
            .unwrap_or_else(|| (1..=50).find(|b| !used_bays.contains(b)).unwrap_or(50));
        let new_car = Xe {
            ma_xe: ma_xe.clone(),
            bien_so: clean_plate.clone(),
            ma_loai_xe: req.ma_loai_xe,
            ma_bai: "BAI01".into(),
            mau: if req.mau.trim().is_empty() { "Trắng".into() } else { req.mau.trim().into() },
            nam_san_xuat: year,
            so_km: req.so_km,
            muc_nhien_lieu: req.muc_nhien_lieu,
            trang_thai: "Sẵn sàng".into(),
            ngay_bao_tri_gan_nhat: today_str(),
            km_bao_tri_gan_nhat: req.so_km,
            vi_tri_o: bay,
        };
        state
            .col_d2()
            .insert_one(&new_car)
            .await
            .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
        return Ok(Json(json!({ "ok": true, "maXe": ma_xe, "message": format!("Đã thêm xe {clean_plate} ({ma_xe}) vào ô #{bay:02}.") })));
    }

    if cars.iter().any(|x| x.ma_xe != req.ma_xe && x.bien_so.to_uppercase() == clean_plate) {
        return Err(err_resp(StatusCode::CONFLICT, format!("Biển số {clean_plate} trùng với xe khác.")));
    }
    let mau = if req.mau.trim().is_empty() { "Trắng" } else { req.mau.trim() };
    let mut update_doc = doc! {
        "bienSo": &clean_plate,
        "maLoaiXe": &req.ma_loai_xe,
        "mau": mau,
        "namSanXuat": year as i32,
        "soKm": req.so_km,
        "mucNhienLieu": req.muc_nhien_lieu
    };
    if let Some(bay) = req.vi_tri_o.filter(|&b| (1..=50).contains(&b)) {
        update_doc.insert("viTriO", bay as i32);
    }
    state
        .col_d2()
        .update_one(
            doc! { "maXe": &req.ma_xe },
            doc! { "$set": update_doc },
        )
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    Ok(Json(json!({ "ok": true, "message": format!("Đã cập nhật hồ sơ xe {clean_plate}.") })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpsertCarTypeReq {
    #[serde(default = "def_save")]
    pub action: String,
    #[serde(default)]
    pub ma_loai_xe: String,
    #[serde(default)]
    pub ten_loai_xe: String,
    #[serde(default)]
    pub nhien_lieu: String,
    #[serde(default)]
    pub hang: String,
    #[serde(default)]
    pub so_cho: u32,
    #[serde(default)]
    pub cau_hinh: String,
    #[serde(default)]
    pub gia_thue_ngay: i64,
    #[serde(default)]
    pub phu_phi_qua_gio: i64,
    #[serde(default)]
    pub phu_phi_thieu_nhien_lieu: i64,
    #[serde(default)]
    pub phi_tai_xe_ngay: i64,
    #[serde(default)]
    pub tien_coc: i64,
    #[serde(default)]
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

pub async fn upsert_or_delete_car_type(
    State(state): State<AppState>,
    auth: AuthUser,
    Json(req): Json<UpsertCarTypeReq>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    require_roles(&auth, &["manager"])?;
    if req.action == "delete" {
        let res = state
            .col_d1()
            .delete_one(doc! { "maLoaiXe": &req.ma_loai_xe })
            .await
            .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
        if res.deleted_count == 0 {
            return Err(err_resp(StatusCode::NOT_FOUND, "Không tìm thấy loại xe trong danh mục."));
        }
        return Ok(Json(json!({ "ok": true, "message": format!("Đã xóa loại xe {}.", req.ma_loai_xe) })));
    }

    let clean_name = req.ten_loai_xe.trim();
    if clean_name.is_empty()
        || (req.nhien_lieu != "Điện" && req.nhien_lieu != "Xăng")
        || req.gia_thue_ngay <= 0
        || req.phu_phi_qua_gio < 0
        || req.phu_phi_thieu_nhien_lieu < 0
        || req.phi_tai_xe_ngay < 0
    {
        return Err(err_resp(StatusCode::BAD_REQUEST, "Thông số loại xe hoặc biểu giá không hợp lệ."));
    }
    let max_coc = (req.gia_thue_ngay as f64 * 0.9).floor() as i64;
    if req.tien_coc < 0 || req.tien_coc > max_coc {
        return Err(err_resp(
            StatusCode::BAD_REQUEST,
            format!("Tiền cọc phải từ 0₫ đến tối đa 90% giá thuê ngày (tối đa {max_coc}₫)."),
        ));
    }

    let types = fetch_all(state.col_d1()).await?;
    if req.ma_loai_xe.trim().is_empty() {
        if types.iter().any(|t| t.ten_loai_xe.eq_ignore_ascii_case(clean_name)) {
            return Err(err_resp(StatusCode::CONFLICT, format!("Tên loại xe \"{clean_name}\" đã tồn tại trong danh mục.")));
        }
        let new_id = next_prefixed_id("LX", types.iter().map(|t| t.ma_loai_xe.clone()));
        let rec = LoaiXe {
            ma_loai_xe: new_id.clone(),
            ten_loai_xe: clean_name.into(),
            nhien_lieu: req.nhien_lieu,
            hang: if req.hang.trim().is_empty() { "Khác".into() } else { req.hang.trim().into() },
            so_cho: if req.so_cho > 0 { req.so_cho } else { 4 },
            cau_hinh: req.cau_hinh.trim().into(),
            gia_thue_ngay: req.gia_thue_ngay,
            phu_phi_qua_gio: req.phu_phi_qua_gio,
            phu_phi_thieu_nhien_lieu: req.phu_phi_thieu_nhien_lieu,
            phi_tai_xe_ngay: req.phi_tai_xe_ngay,
            tien_coc: req.tien_coc,
            image: if req.image.trim().is_empty() { "/assets/images/gdv-vios.jpg".into() } else { req.image.trim().into() },
            mo_ta_xe: req.mo_ta_xe.trim().into(),
            hop_so: req.hop_so.trim().into(),
            muc_tieu_thu: req.muc_tieu_thu.trim().into(),
            tien_nghi: req.tien_nghi,
        };
        state
            .col_d1()
            .insert_one(&rec)
            .await
            .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
        return Ok(Json(json!({ "ok": true, "maLoaiXe": new_id, "message": format!("Đã thêm loại xe {clean_name} ({new_id}).") })));
    }

    if types.iter().any(|t| t.ma_loai_xe != req.ma_loai_xe && t.ten_loai_xe.eq_ignore_ascii_case(clean_name)) {
        return Err(err_resp(StatusCode::CONFLICT, format!("Tên loại xe \"{clean_name}\" bị trùng.")));
    }
    let mut set_doc = doc! {
        "tenLoaiXe": clean_name,
        "nhienLieu": &req.nhien_lieu,
        "hang": req.hang.trim(),
        "soCho": (if req.so_cho > 0 { req.so_cho } else { 4 }) as i32,
        "cauHinh": req.cau_hinh.trim(),
        "giaThueNgay": req.gia_thue_ngay,
        "phuPhiQuaGio": req.phu_phi_qua_gio,
        "phuPhiThieuNhienLieu": req.phu_phi_thieu_nhien_lieu,
        "phiTaiXeNgay": req.phi_tai_xe_ngay,
        "tienCoc": req.tien_coc
    };
    if !req.image.trim().is_empty() {
        set_doc.insert("image", req.image.trim());
    }
    if !req.mo_ta_xe.trim().is_empty() {
        set_doc.insert("moTaXe", req.mo_ta_xe.trim());
    }
    if !req.hop_so.trim().is_empty() {
        set_doc.insert("hopSo", req.hop_so.trim());
    }
    if !req.muc_tieu_thu.trim().is_empty() {
        set_doc.insert("mucTieuThu", req.muc_tieu_thu.trim());
    }
    if !req.tien_nghi.is_empty() {
        set_doc.insert("tienNghi", &req.tien_nghi);
    }
    state
        .col_d1()
        .update_one(
            doc! { "maLoaiXe": &req.ma_loai_xe },
            doc! { "$set": set_doc },
        )
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    Ok(Json(json!({ "ok": true, "message": format!("Đã cập nhật biểu giá {clean_name} (áp dụng cho đặt mới).") })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompleteMaintReq {
    #[serde(rename = "maPhieuBT")]
    pub ma_phieu_bt: String,
    pub ngay_hoan_thanh: String,
    pub noi_dung_da_lam: String,
    pub chi_phi: i64,
}

pub async fn complete_maintenance(
    State(state): State<AppState>,
    auth: AuthUser,
    Json(req): Json<CompleteMaintReq>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    require_roles(&auth, &["tech"])?;
    let ticket = state
        .col_d3()
        .find_one(doc! { "maPhieuBT": &req.ma_phieu_bt })
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
        .ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "Không tìm thấy phiếu bảo trì."))?;
    if ticket.trang_thai != "Đang mở" {
        return Err(err_resp(StatusCode::BAD_REQUEST, "Phiếu bảo trì không còn ở trạng thái Đang mở."));
    }
    if req.ngay_hoan_thanh.trim().is_empty() || req.ngay_hoan_thanh < ticket.ngay_yeu_cau || req.chi_phi < 0 {
        return Err(err_resp(StatusCode::BAD_REQUEST, "Ngày hoàn thành phải >= ngày yêu cầu và chi phí >= 0."));
    }
    let done_text = if req.noi_dung_da_lam.trim().is_empty() {
        "Đã hoàn tất bảo dưỡng/sửa chữa"
    } else {
        req.noi_dung_da_lam.trim()
    };
    state
        .col_d3()
        .update_one(
            doc! { "maPhieuBT": &req.ma_phieu_bt },
            doc! { "$set": {
                "ngayHoanThanh": &req.ngay_hoan_thanh,
                "noiDungDaLam": done_text,
                "chiPhi": req.chi_phi,
                "trangThai": "Hoàn tất"
            }},
        )
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    if let Ok(Some(car)) = state.col_d2().find_one(doc! { "maXe": &ticket.ma_xe }).await {
        let _ = state
            .col_d2()
            .update_one(
                doc! { "maXe": &car.ma_xe },
                doc! { "$set": {
                    "trangThai": "Sẵn sàng",
                    "ngayBaoTriGanNhat": &req.ngay_hoan_thanh,
                    "kmBaoTriGanNhat": car.so_km
                }},
            )
            .await;
    }

    Ok(Json(json!({ "ok": true, "message": format!("Đã hoàn tất {}; xe {} trở lại Sẵn sàng.", req.ma_phieu_bt, ticket.bien_so) })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpsertCustomerReq {
    #[serde(rename = "maKH", default)]
    pub ma_kh: String,
    pub ho_ten: String,
    pub ngay_sinh: String,
    pub sdt: String,
    pub email: String,
    #[serde(rename = "soCCCD")]
    pub so_cccd: String,
    #[serde(rename = "soGPLX", default)]
    pub so_gplx: String,
}

pub async fn upsert_customer_profile(
    State(state): State<AppState>,
    auth: AuthUser,
    Json(req): Json<UpsertCustomerReq>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let claims = require_roles(&auth, &["customer"])?;
    let name_clean = req.ho_ten.trim();
    let cccd_clean = req.so_cccd.trim();
    let gplx_clean = req.so_gplx.trim();
    let email_clean = normalize_email(&req.email);
    if name_clean.is_empty() || req.ngay_sinh.trim().is_empty() || req.sdt.trim().is_empty() || email_clean.is_empty() || cccd_clean.is_empty() {
        return Err(err_resp(StatusCode::BAD_REQUEST, "Thiếu thông tin bắt buộc (Họ tên, Ngày sinh, SĐT, Email, CCCD)."));
    }
    if !is_valid_cccd(cccd_clean) {
        return Err(err_resp(StatusCode::BAD_REQUEST, "Số CCCD phải gồm đúng 12 chữ số và bắt đầu bằng số 0."));
    }
    if !email_clean.ends_with("@gmail.com")
        || email_clean.len() <= "@gmail.com".len()
        || email_clean.matches('@').count() != 1
        || email_clean.contains(' ')
    {
        return Err(err_resp(StatusCode::BAD_REQUEST, "Email khách hàng phải kết thúc bằng @gmail.com."));
    }

    let target_id = if claims.role == "customer" {
        claims.linked_entity_id.clone()
    } else {
        req.ma_kh.clone()
    };

    let customers = fetch_all(state.col_d4()).await?;
    if target_id.is_empty() {
        if customers.iter().any(|k| k.so_cccd == cccd_clean) {
            return Err(err_resp(StatusCode::CONFLICT, "Số CCCD đã tồn tại trong hệ thống."));
        }
        if !gplx_clean.is_empty() && customers.iter().any(|k| k.so_gplx == gplx_clean) {
            return Err(err_resp(StatusCode::CONFLICT, "Số GPLX đã tồn tại trong hệ thống."));
        }
        let new_id = next_prefixed_id("KH", customers.iter().map(|c| c.ma_kh.clone()));
        let rec = KhachHang {
            ma_kh: new_id.clone(),
            ho_ten: name_clean.into(),
            ngay_sinh: req.ngay_sinh.trim().into(),
            sdt: req.sdt.trim().into(),
            email: email_clean,
            so_cccd: cccd_clean.into(),
            so_gplx: gplx_clean.into(),
            diem_uy_tin: 100,
            trang_thai: "Bình thường".into(),
            hang_kh: "Thường".into(),
        };
        state.col_d4().insert_one(&rec).await.map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
        return Ok(Json(json!({ "ok": true, "maKH": new_id, "message": format!("Đã tạo hồ sơ {name_clean} ({new_id}, 100 điểm, hạng Thường).") })));
    }

    if customers.iter().any(|k| k.ma_kh != target_id && k.so_cccd == cccd_clean) {
        return Err(err_resp(StatusCode::CONFLICT, "Số CCCD trùng với khách hàng khác."));
    }
    if !gplx_clean.is_empty() && customers.iter().any(|k| k.ma_kh != target_id && k.so_gplx == gplx_clean) {
        return Err(err_resp(StatusCode::CONFLICT, "Số GPLX trùng với khách hàng khác."));
    }
    if state
        .col_users()
        .find_one(doc! { "email": &email_clean, "linkedEntityId": { "$ne": &target_id } })
        .await
        .ok()
        .flatten()
        .is_some()
    {
        return Err(err_resp(StatusCode::CONFLICT, "Email đã được tài khoản khác sử dụng."));
    }
    state
        .col_d4()
        .update_one(
            doc! { "maKH": &target_id },
            doc! { "$set": {
                "hoTen": name_clean,
                "ngaySinh": req.ngay_sinh.trim(),
                "sdt": req.sdt.trim(),
                "email": &email_clean,
                "soCCCD": cccd_clean,
                "soGPLX": gplx_clean
            }},
        )
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    let _ = state
        .col_users()
        .update_many(
            doc! { "linkedEntityId": &target_id, "role": "customer" },
            doc! { "$set": {
                "hoTen": name_clean,
                "email": &email_clean
            }},
        )
        .await;
    Ok(Json(json!({ "ok": true, "maKH": target_id, "message": format!("Đã cập nhật hồ sơ {name_clean}.") })))
}

#[derive(Deserialize)]
pub struct LookupQ {
    pub q: Option<String>,
}

pub async fn lookup_customer(
    State(state): State<AppState>,
    auth: AuthUser,
    Query(query): Query<LookupQ>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    require_roles(&auth, &["staff", "manager"])?;
    let kw = query.q.unwrap_or_default().trim().to_lowercase();
    if kw.is_empty() {
        return Ok(Json(json!({ "ok": true, "results": [] })));
    }
    let customers = fetch_all(state.col_d4()).await?;
    let contracts = fetch_all(state.col_d9()).await?;
    let violations = fetch_all(state.col_d5()).await?;

    let matches: Vec<Value> = customers
        .into_iter()
        .filter(|k| {
            k.ma_kh.to_lowercase().contains(&kw)
                || k.so_cccd.to_lowercase().contains(&kw)
                || k.sdt.to_lowercase().contains(&kw)
                || k.ho_ten.to_lowercase().contains(&kw)
        })
        .map(|cus| {
            let cus_hd: Vec<&HopDongThue> = contracts.iter().filter(|h| h.ma_kh == cus.ma_kh).collect();
            let cus_vp: Vec<&ViPham> = violations.iter().filter(|v| v.doi_tuong == "KH" && v.ma_doi_tuong == cus.ma_kh).collect();
            json!({ "customer": cus, "contracts": cus_hd, "violations": cus_vp })
        })
        .collect();
    Ok(Json(json!({ "ok": true, "results": matches })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordFineReq {
    #[serde(rename = "maHD")]
    pub ma_hd: String,
    pub so_thong_bao_phat: String,
    #[serde(default)]
    pub thoi_diem_vi_pham: String,
    pub noi_vi_pham: String,
    pub loi_vi_pham: String,
    pub muc_phat: i64,
    pub co_quan: String,
}

pub async fn record_fine(
    State(state): State<AppState>,
    auth: AuthUser,
    Json(req): Json<RecordFineReq>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let claims = require_roles(&auth, &["staff"])?;
    let contract = state
        .col_d9()
        .find_one(doc! { "maHD": req.ma_hd.trim() })
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
        .ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "Không tìm thấy mã hợp đồng trong hệ thống."))?;

    let tb_clean = req.so_thong_bao_phat.trim();
    if tb_clean.is_empty() || req.muc_phat <= 0 || req.noi_vi_pham.trim().is_empty() || req.loi_vi_pham.trim().is_empty() || req.co_quan.trim().is_empty() {
        return Err(err_resp(StatusCode::BAD_REQUEST, "Vui lòng nhập đầy đủ số thông báo, mức phạt > 0, nơi/lỗi vi phạm và cơ quan ra thông báo."));
    }

    let violations = fetch_all(state.col_d5()).await?;
    if violations.iter().any(|v| !v.so_thong_bao_phat.is_empty() && v.so_thong_bao_phat == tb_clean) {
        return Err(err_resp(StatusCode::CONFLICT, format!("Số thông báo phạt {tb_clean} đã tồn tại trong hệ thống (tránh ghi trùng).")));
    }

    let diem_tru = if req.muc_phat < 1_000_000 { 10 } else { 20 };
    let ma_vp = next_prefixed_id("VP", violations.iter().map(|v| v.ma_vi_pham.clone()));
    let ma_nv_nhap = if claims.linked_entity_id.is_empty() { "NV01".into() } else { claims.linked_entity_id.clone() };
    let detail = ChiTietPhatNguoi {
        so_thong_bao_phat: tb_clean.into(),
        thoi_diem_vi_pham: req.thoi_diem_vi_pham.trim().into(),
        noi_vi_pham: req.noi_vi_pham.trim().into(),
        loi_vi_pham: req.loi_vi_pham.trim().into(),
        muc_phat: req.muc_phat,
        co_quan: req.co_quan.trim().into(),
        ma_nv_nhap,
    };

    if contract.hinh_thuc_thue == "Có tài xế" && !contract.ma_tai_xe.is_empty() {
        let rec = ViPham {
            ma_vi_pham: ma_vp,
            doi_tuong: "Tài xế".into(),
            ma_doi_tuong: contract.ma_tai_xe.clone(),
            ma_kh: "".into(),
            ma_tai_xe: contract.ma_tai_xe.clone(),
            ma_hd: contract.ma_hd.clone(),
            ngay_vi_pham: today_str(),
            loai_vi_pham: "Phạt nguội".into(),
            mo_ta: req.loi_vi_pham.trim().into(),
            so_tien: req.muc_phat,
            cach_xu_li: "Người vi phạm tự nộp cho cơ quan CSGT".into(),
            so_thong_bao_phat: tb_clean.into(),
            chi_tiet_phat_nguoi: Some(detail),
            diem_tru,
        };
        state.col_d5().insert_one(&rec).await.map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
        let mut drv_label = contract.ma_tai_xe.clone();
        if let Ok(Some(drv)) = state.col_d12().find_one(doc! { "maTaiXe": &contract.ma_tai_xe }).await {
            drv_label = drv.ho_ten.clone();
            let next_pt = std::cmp::max(0, drv.diem_uy_tin - diem_tru);
            let _ = state.col_d12().update_one(doc! { "maTaiXe": &drv.ma_tai_xe }, doc! { "$set": { "diemUyTin": next_pt } }).await;
            push_notif_to(&state, "Tài xế", "driver", &contract.ma_tai_xe, &format!("Thông báo phạt nguội ({tb_clean})"), &format!("Tài xế {drv_label} · Hợp đồng {}: trừ {diem_tru} điểm (Tự nộp CSGT). Còn {next_pt} điểm.", contract.ma_hd)).await;
        }
        return Ok(Json(json!({
            "ok": true,
            "target": "Tài xế",
            "maDoiTuong": contract.ma_tai_xe,
            "message": format!("Hợp đồng {} có tài xế → đã ghi nhận vi phạm cho tài xế {} (trừ {} điểm uy tín).", contract.ma_hd, drv_label, diem_tru)
        })));
    }

    let rec = ViPham {
        ma_vi_pham: ma_vp,
        doi_tuong: "KH".into(),
        ma_doi_tuong: contract.ma_kh.clone(),
        ma_kh: contract.ma_kh.clone(),
        ma_tai_xe: "".into(),
        ma_hd: contract.ma_hd.clone(),
        ngay_vi_pham: today_str(),
        loai_vi_pham: "Phạt nguội".into(),
        mo_ta: req.loi_vi_pham.trim().into(),
        so_tien: req.muc_phat,
        cach_xu_li: "Người vi phạm tự nộp cho cơ quan CSGT".into(),
        so_thong_bao_phat: tb_clean.into(),
        chi_tiet_phat_nguoi: Some(detail),
        diem_tru,
    };
    state.col_d5().insert_one(&rec).await.map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    let mut cus_label = contract.ma_kh.clone();
    if let Ok(Some(cus)) = state.col_d4().find_one(doc! { "maKH": &contract.ma_kh }).await {
        cus_label = cus.ho_ten.clone();
        let next_pt = std::cmp::max(0, cus.diem_uy_tin - diem_tru);
        let next_st = if next_pt == 0 { "Cấm thuê" } else { "Bình thường" };
        let _ = state.col_d4().update_one(doc! { "maKH": &cus.ma_kh }, doc! { "$set": { "diemUyTin": next_pt, "trangThai": next_st } }).await;
        push_notif_to(&state, "Khách hàng", "customer", &contract.ma_kh, &format!("Thông báo phạt nguội ({tb_clean})"), &format!("Khách hàng {cus_label} · Hợp đồng {}: trừ {diem_tru} điểm (Tự nộp CSGT). Còn {next_pt} điểm ({next_st}).", contract.ma_hd)).await;
    }

    Ok(Json(json!({
        "ok": true,
        "target": "KH",
        "maDoiTuong": contract.ma_kh,
        "message": format!("Đã ghi nhận phạt nguội {tb_clean} cho khách hàng {cus_label} (trừ {diem_tru} điểm).")
    })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpsertDriverReq {
    #[serde(default)]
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
    #[serde(default = "def_working")]
    pub trang_thai: String,
}

fn def_working() -> String {
    "Đang làm".into()
}

pub async fn upsert_driver(
    State(state): State<AppState>,
    auth: AuthUser,
    Json(req): Json<UpsertDriverReq>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    require_roles(&auth, &["manager"])?;
    if req.ho_ten.trim().is_empty()
        || !["B2", "C", "D", "E"].contains(&req.hang_gplx.as_str())
        || req.don_gia_cong_ngay <= 0
        || !["Đang làm", "Nghỉ việc"].contains(&req.trang_thai.as_str())
    {
        return Err(err_resp(StatusCode::BAD_REQUEST, "Dữ liệu tài xế không hợp lệ (hạng GPLX từ B2 trở lên, đơn giá công > 0)."));
    }
    let cccd_clean = req.so_cccd.trim();
    if !is_valid_cccd(cccd_clean) {
        return Err(err_resp(StatusCode::BAD_REQUEST, "Số CCCD phải gồm đúng 12 chữ số và bắt đầu bằng số 0."));
    }
    let drivers = fetch_all(state.col_d12()).await?;
    if req.ma_tai_xe.trim().is_empty() {
        if drivers.iter().any(|d| d.so_cccd == req.so_cccd.trim() || d.so_gplx == req.so_gplx.trim()) {
            return Err(err_resp(StatusCode::CONFLICT, "Trùng CCCD hoặc GPLX với tài xế đã có."));
        }
        let id = next_prefixed_id("TX", drivers.iter().map(|d| d.ma_tai_xe.clone()));
        let rec = TaiXe {
            ma_tai_xe: id.clone(),
            ho_ten: req.ho_ten.trim().into(),
            ngay_sinh: req.ngay_sinh.trim().into(),
            sdt: req.sdt.trim().into(),
            so_cccd: req.so_cccd.trim().into(),
            so_gplx: req.so_gplx.trim().into(),
            hang_gplx: req.hang_gplx,
            don_gia_cong_ngay: req.don_gia_cong_ngay,
            diem_uy_tin: 100,
            trang_thai: "Đang làm".into(),
        };
        state.col_d12().insert_one(&rec).await.map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
        return Ok(Json(json!({ "ok": true, "maTaiXe": id, "message": format!("Đã thêm tài xế {} ({id}).", req.ho_ten.trim()) })));
    }
    let id_clean = req.ma_tai_xe.trim();
    if drivers.iter().any(|d| d.ma_tai_xe != id_clean && (d.so_cccd == cccd_clean || d.so_gplx == req.so_gplx.trim())) {
        return Err(err_resp(StatusCode::CONFLICT, "Trùng CCCD hoặc GPLX với tài xế đã có."));
    }
    state
        .col_d12()
        .update_one(
            doc! { "maTaiXe": id_clean },
            doc! { "$set": {
                "hoTen": req.ho_ten.trim(),
                "ngaySinh": req.ngay_sinh.trim(),
                "sdt": req.sdt.trim(),
                "soCCCD": req.so_cccd.trim(),
                "soGPLX": req.so_gplx.trim(),
                "hangGPLX": &req.hang_gplx,
                "donGiaCongNgay": req.don_gia_cong_ngay,
                "trangThai": &req.trang_thai
            }},
        )
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    Ok(Json(json!({ "ok": true, "message": format!("Đã cập nhật tài xế {}.", req.ho_ten.trim()) })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssignDriverReq {
    pub ma_dat_xe: String,
    pub ma_tai_xe: String,
}

pub async fn assign_driver(
    State(state): State<AppState>,
    auth: AuthUser,
    Json(req): Json<AssignDriverReq>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    require_roles(&auth, &["staff"])?;
    let _guard=state.booking_lock.lock().await;
    let bk = state
        .col_d8()
        .find_one(doc! { "maDatXe": &req.ma_dat_xe })
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
        .ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "Không tìm thấy phiếu đặt xe."))?;

    if bk.trang_thai != "Đã xác nhận" || bk.hinh_thuc_thue != "Có tài xế" || bk.trang_thai_phan_cong != "Chưa phân công" {
        return Err(err_resp(StatusCode::BAD_REQUEST, "Phiếu không ở diện Đã xác nhận & Chưa phân công tài xế."));
    }
    let drv = state
        .col_d12()
        .find_one(doc! { "maTaiXe": &req.ma_tai_xe })
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
        .ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "Không tìm thấy tài xế."))?;
    if drv.trang_thai != "Đang làm" || drv.diem_uy_tin <= 0 {
        return Err(err_resp(StatusCode::BAD_REQUEST, "Tài xế đã nghỉ việc hoặc điểm uy tín <= 0."));
    }
    let all_bk = fetch_all(state.col_d8()).await?;
    let conflict = all_bk.iter().any(|o| {
        o.ma_dat_xe != req.ma_dat_xe
            && o.ma_tai_xe == req.ma_tai_xe
            && (o.trang_thai == "Đã xác nhận" || o.trang_thai == "Đã lập HĐ")
            && (o.trang_thai_phan_cong == "Chờ xác nhận" || o.trang_thai_phan_cong == "Đã nhận")
            && intervals_overlap(&bk.thoi_gian_nhan, &bk.thoi_gian_tra_du_kien, &o.thoi_gian_nhan, &o.thoi_gian_tra_du_kien)
    });
    if conflict {
        return Err(err_resp(StatusCode::CONFLICT, format!("Tài xế {} bị trùng lịch với chuyến khác.", drv.ho_ten)));
    }
    state
        .col_d8()
        .update_one(
            doc! { "maDatXe": &req.ma_dat_xe },
            doc! { "$set": { "maTaiXe": &req.ma_tai_xe, "trangThaiPhanCong": "Chờ xác nhận" } },
        )
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    crate::contracts::refresh_booking(&state,&req.ma_dat_xe).await?;
    let cus_name = state
        .col_d4()
        .find_one(doc! { "maKH": &bk.ma_kh })
        .await
        .ok()
        .flatten()
        .map(|k| k.ho_ten)
        .unwrap_or_else(|| bk.ma_kh.clone());
    let plate = state
        .col_d2()
        .find_one(doc! { "maXe": &bk.ma_xe })
        .await
        .ok()
        .flatten()
        .map(|c| c.bien_so)
        .unwrap_or_else(|| bk.ma_xe.clone());

    push_notif_to(&state, "Tài xế", "driver", &drv.ma_tai_xe, &format!("Lịch chạy mới ({plate})"), &format!("Tài xế {}: đón khách {cus_name} tại {}.", drv.ho_ten, bk.diem_don)).await;
    Ok(Json(json!({ "ok": true, "message": format!("Đã gửi lịch chạy xe {plate} (khách {cus_name}) đến tài xế {}.", drv.ho_ten) })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DriverRespondReq {
    pub ma_dat_xe: String,
    #[serde(default)]
    pub ma_tai_xe: String,
    pub tra_loi: String,
    #[serde(default)]
    pub li_do_tu_choi: String,
}

pub async fn driver_respond(
    State(state): State<AppState>,
    auth: AuthUser,
    Json(req): Json<DriverRespondReq>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let claims = require_roles(&auth, &["driver"])?;
    let driver_id = if claims.role == "driver" && !claims.linked_entity_id.is_empty() {
        claims.linked_entity_id.clone()
    } else {
        req.ma_tai_xe.clone()
    };

    let _guard=state.booking_lock.lock().await;
    let bk = state
        .col_d8()
        .find_one(doc! { "maDatXe": &req.ma_dat_xe })
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
        .ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "Không tìm thấy phiếu."))?;

    if bk.trang_thai != "Đã xác nhận" || bk.trang_thai_phan_cong != "Chờ xác nhận" || bk.ma_tai_xe != driver_id {
        return Err(err_resp(StatusCode::BAD_REQUEST, "Phiếu không còn chờ tài xế này xác nhận."));
    }
    let drv = state.col_d12().find_one(doc! { "maTaiXe": &driver_id }).await.ok().flatten();
    let drv_name = drv.as_ref().map(|d| d.ho_ten.as_str()).unwrap_or(&driver_id);
    let cus_name = state
        .col_d4()
        .find_one(doc! { "maKH": &bk.ma_kh })
        .await
        .ok()
        .flatten()
        .map(|k| k.ho_ten)
        .unwrap_or_else(|| bk.ma_kh.clone());
    let plate = state
        .col_d2()
        .find_one(doc! { "maXe": &bk.ma_xe })
        .await
        .ok()
        .flatten()
        .map(|c| c.bien_so)
        .unwrap_or_else(|| bk.ma_xe.clone());

    if req.tra_loi == "Nhận" {
        state
            .col_d8()
            .update_one(doc! { "maDatXe": &req.ma_dat_xe }, doc! { "$set": { "trangThaiPhanCong": "Đã nhận" } })
            .await
            .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
        crate::contracts::refresh_booking(&state,&req.ma_dat_xe).await?;
        push_notif_to(&state, "Khách hàng", "customer", &bk.ma_kh, &format!("Đã có tài xế nhận chuyến {plate}"), &format!("Tài xế {drv_name} ({}) sẽ đón {cus_name} tại {}.", drv.as_ref().map(|d| d.sdt.as_str()).unwrap_or(""), bk.diem_don)).await;
        push_notif_to(&state, "Nhân viên quầy", "staff", "", &format!("Tài xế {drv_name} đã nhận chuyến"), &format!("Chuyến {plate} đón {cus_name} đã được xác nhận.")).await;
        return Ok(Json(json!({ "ok": true, "message": format!("Tài xế {drv_name} đã nhận chuyến xe {plate} (khách {cus_name}).") })));
    }

    state
        .col_d8()
        .update_one(doc! { "maDatXe": &req.ma_dat_xe }, doc! { "$set": { "maTaiXe": "", "trangThaiPhanCong": "Chưa phân công" } })
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    crate::contracts::refresh_booking(&state,&req.ma_dat_xe).await?;
    push_notif_to(&state, "Nhân viên quầy", "staff", "", &format!("Tài xế {drv_name} từ chối chuyến {plate}"), &format!("Chuyến khách {cus_name} bị từ chối ({}). Cần phân công lại.", req.li_do_tu_choi)).await;
    Ok(Json(json!({ "ok": true, "message": format!("Đã ghi nhận từ chối và trả chuyến {plate} về hàng chờ.") })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PeriodQuery {
    #[serde(default)]
    pub from_date: String,
    #[serde(default)]
    pub to_date: String,
    #[serde(default)]
    pub year: i32,
    #[serde(default)]
    pub hinh_thuc_thue: String,
    #[serde(default)]
    pub nhien_lieu: String,
    #[serde(default)]
    pub hang: String,
}

pub async fn driver_payroll(
    State(state): State<AppState>,
    auth: AuthUser,
    Json(req): Json<PeriodQuery>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let claims = require_roles(&auth, &["manager", "driver"])?;
    let drivers = fetch_all(state.col_d12()).await?;
    let contracts = fetch_all(state.col_d9()).await?;

    let target_drivers: Vec<TaiXe> = if claims.role == "driver" && !claims.linked_entity_id.is_empty() {
        drivers.into_iter().filter(|d| d.ma_tai_xe == claims.linked_entity_id).collect()
    } else {
        drivers
    };

    let mut rows = Vec::new();
    let mut grand_total = 0i64;
    for drv in target_drivers {
        let mut total_days = 0i64;
        let mut so_chuyen = 0usize;
        for hd in &contracts {
            if hd.hinh_thuc_thue != "Có tài xế" || hd.ma_tai_xe != drv.ma_tai_xe {
                continue;
            }
            if hd.trang_thai != "Đã trả xe" && hd.trang_thai != "Đã thanh toán" {
                continue;
            }
            let ret_date: String = hd.thoi_gian_tra.chars().take(10).collect();
            if (!req.from_date.is_empty() && ret_date < req.from_date) || (!req.to_date.is_empty() && ret_date > req.to_date) {
                continue;
            }
            so_chuyen += 1;
            total_days += round_up_days(&hd.thoi_gian_giao, &hd.thoi_gian_tra);
        }
        let he_so = if drv.diem_uy_tin >= 50 { 1.0 } else if drv.diem_uy_tin >= 20 { 0.8 } else { 0.5 };
        let tien_cong = (total_days as f64 * drv.don_gia_cong_ngay as f64 * he_so).round() as i64;
        grand_total += tien_cong;
        rows.push(json!({
            "maTaiXe": drv.ma_tai_xe,
            "hoTen": drv.ho_ten,
            "diemUyTin": drv.diem_uy_tin,
            "soChuyen": so_chuyen,
            "tongNgayChay": total_days,
            "donGiaCongNgay": drv.don_gia_cong_ngay,
            "heSo": he_so,
            "tienCong": tien_cong
        }));
    }
    Ok(Json(json!({ "ok": true, "rows": rows, "grandTotal": grand_total })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpsertStaffReq {
    #[serde(rename = "maNV", default)]
    pub ma_nv: String,
    pub ho_ten: String,
    pub ngay_sinh: String,
    pub sdt: String,
    pub chuc_vu: String,
    pub luong_theo_gio: i64,
    #[serde(default = "def_working")]
    pub trang_thai: String,
}

pub async fn upsert_staff(
    State(state): State<AppState>,
    auth: AuthUser,
    Json(req): Json<UpsertStaffReq>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    require_roles(&auth, &["manager"])?;
    if req.ho_ten.trim().is_empty() || req.chuc_vu.trim().is_empty() || req.luong_theo_gio <= 0 || !["Đang làm", "Nghỉ việc"].contains(&req.trang_thai.as_str()) {
        return Err(err_resp(StatusCode::BAD_REQUEST, "Dữ liệu nhân viên không hợp lệ (Lương theo giờ > 0)."));
    }
    let staff = fetch_all(state.col_d6()).await?;
    if req.ma_nv.trim().is_empty() {
        if staff.iter().any(|n| n.sdt == req.sdt.trim()) {
            return Err(err_resp(StatusCode::CONFLICT, "Số điện thoại đã tồn tại trong hồ sơ nhân viên."));
        }
        let id = next_prefixed_id("NV", staff.iter().map(|n| n.ma_nv.clone()));
        let rec = NhanVien {
            ma_nv: id.clone(),
            ho_ten: req.ho_ten.trim().into(),
            ngay_sinh: req.ngay_sinh.trim().into(),
            sdt: req.sdt.trim().into(),
            chuc_vu: req.chuc_vu.trim().into(),
            luong_theo_gio: req.luong_theo_gio,
            trang_thai: "Đang làm".into(),
        };
        state.col_d6().insert_one(&rec).await.map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
        return Ok(Json(json!({ "ok": true, "maNV": id, "message": format!("Đã thêm nhân viên {} ({id}).", req.ho_ten.trim()) })));
    }
    let id_clean = req.ma_nv.trim();
    if staff.iter().any(|n| n.ma_nv != id_clean && n.sdt == req.sdt.trim()) {
        return Err(err_resp(StatusCode::CONFLICT, "Số điện thoại đã tồn tại trong hồ sơ nhân viên."));
    }
    state
        .col_d6()
        .update_one(
            doc! { "maNV": id_clean },
            doc! { "$set": {
                "hoTen": req.ho_ten.trim(),
                "ngaySinh": req.ngay_sinh.trim(),
                "sdt": req.sdt.trim(),
                "chucVu": req.chuc_vu.trim(),
                "luongTheoGio": req.luong_theo_gio,
                "trangThai": &req.trang_thai
            }},
        )
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    Ok(Json(json!({ "ok": true, "message": format!("Đã cập nhật nhân viên {}.", req.ho_ten.trim()) })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssignShiftReq {
    #[serde(rename = "maNV")]
    pub ma_nv: String,
    pub ngay_lam: String,
    pub gio_vao_quy_dinh: String,
    pub gio_ra_quy_dinh: String,
}

pub async fn assign_shift(
    State(state): State<AppState>,
    auth: AuthUser,
    Json(req): Json<AssignShiftReq>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    require_roles(&auth, &["manager"])?;
    let nv = state
        .col_d6()
        .find_one(doc! { "maNV": &req.ma_nv })
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
        .ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "Không tìm thấy Mã nhân viên."))?;
    if nv.trang_thai != "Đang làm" {
        return Err(err_resp(StatusCode::BAD_REQUEST, "Nhân viên đã nghỉ việc."));
    }
    if req.ngay_lam < today_str() {
        return Err(err_resp(StatusCode::BAD_REQUEST, "Ngày làm đã qua, không thể phân hay chỉnh sửa ca làm."));
    }
    if req.gio_ra_quy_dinh <= req.gio_vao_quy_dinh {
        return Err(err_resp(StatusCode::BAD_REQUEST, "Giờ ra ca quy định phải sau giờ vào ca quy định."));
    }
    let filter = doc! { "maNV": &req.ma_nv, "ngayLam": &req.ngay_lam };
    if state.col_d14().find_one(filter.clone()).await.ok().flatten().is_some() {
        state
            .col_d14()
            .update_one(filter, doc! { "$set": { "gioVaoQuyDinh": &req.gio_vao_quy_dinh, "gioRaQuyDinh": &req.gio_ra_quy_dinh } })
            .await
            .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    } else {
        state
            .col_d14()
            .insert_one(PhanCa {
                ma_nv: req.ma_nv.clone(),
                ngay_lam: req.ngay_lam.clone(),
                gio_vao_quy_dinh: req.gio_vao_quy_dinh.clone(),
                gio_ra_quy_dinh: req.gio_ra_quy_dinh.clone(),
            })
            .await
            .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    }
    push_notif_to(&state, "Nhân viên quầy", "staff", &req.ma_nv, &format!("Lịch ca làm {}", req.ngay_lam), &format!("{}: {} – {}.", nv.ho_ten, req.gio_vao_quy_dinh, req.gio_ra_quy_dinh)).await;
    Ok(Json(json!({ "ok": true, "message": format!("Đã phân ca cho {} ngày {} ({}–{}).", nv.ho_ten, req.ngay_lam, req.gio_vao_quy_dinh, req.gio_ra_quy_dinh) })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AttendanceReq {
    #[serde(rename = "maNV")]
    pub ma_nv: String,
    pub ngay_lam: String,
    pub loai_cham_cong: String,
    pub gio_thuc_te: String,
}

pub async fn record_attendance(
    State(state): State<AppState>,
    auth: AuthUser,
    Json(req): Json<AttendanceReq>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let claims = require_roles(&auth, &["staff"])?;
    let ma_nv = if claims.role == "staff" && !claims.linked_entity_id.is_empty() {
        claims.linked_entity_id.clone()
    } else {
        req.ma_nv.clone()
    };
    let nv = state
        .col_d6()
        .find_one(doc! { "maNV": &ma_nv })
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
        .ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "Mã NV không tồn tại."))?;
    if nv.trang_thai != "Đang làm" {
        return Err(err_resp(StatusCode::BAD_REQUEST, "Nhân viên đã nghỉ việc — không thể chấm công."));
    }
    let filter = doc! { "maNV": &ma_nv, "ngayLam": &req.ngay_lam };
    let existing = state.col_d7().find_one(filter.clone()).await.ok().flatten();
    if req.loai_cham_cong == "ra" {
        if existing.is_some() {
            state.col_d7().update_one(filter, doc! { "$set": { "gioRaCa": &req.gio_thuc_te } }).await.map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
        } else {
            state.col_d7().insert_one(ChamCong { ma_nv: ma_nv.clone(), ngay_lam: req.ngay_lam.clone(), gio_vao_ca: "".into(), gio_ra_ca: req.gio_thuc_te.clone() }).await.map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
        }
        return Ok(Json(json!({ "ok": true, "late": false, "message": format!("Đã ghi Giờ ra ca ({}) cho {}.", req.gio_thuc_te, nv.ho_ten) })));
    }

    if existing.is_some() {
        state.col_d7().update_one(filter.clone(), doc! { "$set": { "gioVaoCa": &req.gio_thuc_te } }).await.map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    } else {
        state.col_d7().insert_one(ChamCong { ma_nv: ma_nv.clone(), ngay_lam: req.ngay_lam.clone(), gio_vao_ca: req.gio_thuc_te.clone(), gio_ra_ca: "".into() }).await.map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    }

    if let Ok(Some(shift)) = state.col_d14().find_one(filter.clone()).await {
        if req.gio_thuc_te > shift.gio_vao_quy_dinh {
            let so_phut_tre = time_to_minutes(&req.gio_thuc_te).unwrap_or(0) - time_to_minutes(&shift.gio_vao_quy_dinh).unwrap_or(0);
            if let Ok(Some(dt_existing)) = state.col_d15().find_one(filter).await {
                if dt_existing.trang_thai == "Chưa xử lí" {
                    state
                        .col_d15()
                        .update_one(
                            doc! { "maDiTre": &dt_existing.ma_di_tre },
                            doc! { "$set": { "gioVaoThucTe": &req.gio_thuc_te, "soPhutTre": so_phut_tre } },
                        )
                        .await
                        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
                    return Ok(Json(json!({ "ok": true, "late": true, "soPhutTre": so_phut_tre, "message": format!("Đã cập nhật Giờ vào ca (Đi trễ {so_phut_tre} phút).") })));
                }
                return Ok(Json(json!({ "ok": true, "late": true, "soPhutTre": so_phut_tre, "message": format!("Đã cập nhật Giờ vào ca ({}) cho {}.", req.gio_thuc_te, nv.ho_ten) })));
            }
            let all_dt = fetch_all(state.col_d15()).await?;
            let ma_dt = next_prefixed_id("DT", all_dt.iter().map(|d| d.ma_di_tre.clone()));
            let rec = DiTre {
                ma_di_tre: ma_dt,
                ma_nv: ma_nv.clone(),
                ngay_lam: req.ngay_lam.clone(),
                gio_vao_quy_dinh: shift.gio_vao_quy_dinh.clone(),
                gio_vao_thuc_te: req.gio_thuc_te.clone(),
                so_phut_tre,
                trang_thai: "Chưa xử lí".into(),
                lan_thu: None,
                hinh_thuc_xu_li: "".into(),
                danh_gia_li_do: "".into(),
            };
            state.col_d15().insert_one(&rec).await.map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
            push_notif_to(&state, "Quản lí", "manager", "", &format!("Nhân viên đi trễ: {}", nv.ho_ten), &format!("Ngày {}: vào {} (QĐ {}), trễ {} phút.", req.ngay_lam, req.gio_thuc_te, shift.gio_vao_quy_dinh, so_phut_tre)).await;
            return Ok(Json(json!({ "ok": true, "late": true, "soPhutTre": so_phut_tre, "message": format!("Đã ghi Giờ vào ca (Đi trễ {so_phut_tre} phút) và báo Quản lí.") })));
        }
    }
    Ok(Json(json!({ "ok": true, "late": false, "message": format!("Đã ghi Giờ vào ca ({}) cho {}.", req.gio_thuc_te, nv.ho_ten) })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResolveLatenessReq {
    #[serde(default)]
    pub ma_di_tre: String,
    #[serde(rename = "maNV", default)]
    pub ma_nv: String,
    #[serde(default)]
    pub ngay_lam: String,
    pub danh_gia_li_do: String,
}

pub async fn resolve_lateness(
    State(state): State<AppState>,
    auth: AuthUser,
    Json(req): Json<ResolveLatenessReq>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    require_roles(&auth, &["manager"])?;
    let all_dt = fetch_all(state.col_d15()).await?;
    let rec = all_dt
        .iter()
        .find(|d| {
            d.trang_thai == "Chưa xử lí"
                && ((!req.ma_di_tre.is_empty() && d.ma_di_tre == req.ma_di_tre)
                    || (!req.ma_nv.is_empty() && d.ma_nv == req.ma_nv && d.ngay_lam == req.ngay_lam))
        })
        .cloned()
        .ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "Không có lượt đi trễ Chưa xử lí nào khớp."))?;

    let nv = state.col_d6().find_one(doc! { "maNV": &rec.ma_nv }).await.ok().flatten();
    let nv_name = nv.as_ref().map(|n| n.ho_ten.as_str()).unwrap_or(&rec.ma_nv);

    if req.danh_gia_li_do == "Có lí do chính đáng" {
        state
            .col_d15()
            .update_one(
                doc! { "maDiTre": &rec.ma_di_tre },
                doc! { "$set": { "trangThai": "Được miễn", "danhGiaLiDo": &req.danh_gia_li_do, "hinhThucXuLi": "Được miễn" } },
            )
            .await
            .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
        push_notif_to(&state, "Nhân viên quầy", "staff", &rec.ma_nv, &format!("Xử lí đi trễ {}: Được miễn", rec.ngay_lam), &format!("{nv_name} được miễn do có lí do chính đáng.")).await;
        return Ok(Json(json!({ "ok": true, "hinhThuc": "Được miễn", "message": format!("Đã ghi nhận Được miễn cho {nv_name}.") })));
    }

    let prev_count = all_dt.iter().filter(|d| d.ma_nv == rec.ma_nv && d.trang_thai == "Đã xử lí").count() as i64;
    let lan_thu = prev_count + 1;
    let hinh_thuc = if lan_thu == 1 { "Cảnh báo" } else if lan_thu == 2 { "Khiển trách" } else { "Buộc thôi việc" };
    state
        .col_d15()
        .update_one(
            doc! { "maDiTre": &rec.ma_di_tre },
            doc! { "$set": {
                "trangThai": "Đã xử lí",
                "danhGiaLiDo": "Không có lí do chính đáng",
                "lanThu": lan_thu,
                "hinhThucXuLi": hinh_thuc
            }},
        )
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    push_notif_to(&state, "Nhân viên quầy", "staff", &rec.ma_nv, &format!("Xử lí đi trễ lần {lan_thu}: {hinh_thuc}"), &format!("{nv_name} ngày {}: {hinh_thuc}.", rec.ngay_lam)).await;
    Ok(Json(json!({ "ok": true, "lanThu": lan_thu, "hinhThuc": hinh_thuc, "message": format!("Lần {lan_thu} không có lí do chính đáng → {hinh_thuc}.") })))
}

pub async fn staff_payroll(
    State(state): State<AppState>,
    auth: AuthUser,
    Json(req): Json<PeriodQuery>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let claims = require_roles(&auth, &["manager", "staff"])?;
    let staff = fetch_all(state.col_d6()).await?;
    let logs = fetch_all(state.col_d7()).await?;

    let list: Vec<NhanVien> = if claims.role == "staff" && !claims.linked_entity_id.is_empty() {
        staff.into_iter().filter(|n| n.ma_nv == claims.linked_entity_id).collect()
    } else {
        staff
    };

    let mut rows = Vec::new();
    let mut grand_total = 0i64;
    for nv in list {
        let mut mins_total = 0i64;
        let mut ca_cnt = 0usize;
        for c in &logs {
            if c.ma_nv != nv.ma_nv || c.gio_vao_ca.is_empty() || c.gio_ra_ca.is_empty() {
                continue;
            }
            if (!req.from_date.is_empty() && c.ngay_lam < req.from_date) || (!req.to_date.is_empty() && c.ngay_lam > req.to_date) {
                continue;
            }
            if let (Some(i_m), Some(o_m)) = (time_to_minutes(&c.gio_vao_ca), time_to_minutes(&c.gio_ra_ca)) {
                ca_cnt += 1;
                mins_total += std::cmp::max(0, o_m - i_m);
            }
        }
        let hours = ((mins_total as f64 / 60.0) * 100.0).round() / 100.0;
        let pay = (hours * nv.luong_theo_gio as f64).round() as i64;
        grand_total += pay;
        rows.push(json!({
            "maNV": nv.ma_nv,
            "hoTen": nv.ho_ten,
            "chucVu": nv.chuc_vu,
            "soCaDu": ca_cnt,
            "tongGioLam": hours,
            "luongTheoGio": nv.luong_theo_gio,
            "tienLuong": pay
        }));
    }
    Ok(Json(json!({ "ok": true, "rows": rows, "grandTotal": grand_total })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubmitBookingReq {
    #[serde(rename = "maKH", default)]
    pub ma_kh: String,
    pub ma_loai_xe: String,
    pub hinh_thuc_thue: String,
    pub thoi_gian_nhan: String,
    pub thoi_gian_tra_du_kien: String,
    #[serde(default)]
    pub diem_don: String,
    #[serde(default)]
    pub ma_voucher: String,
    #[serde(default = "def_online_method")]
    pub hinh_thuc_truc_tuyen: String,
}

fn def_online_method() -> String {
    "Chuyển khoản".into()
}
fn def_true() -> bool {
    true
}

pub async fn submit_booking(
    State(state): State<AppState>,
    auth: AuthUser,
    Json(req): Json<SubmitBookingReq>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let claims = require_roles(&auth, &["customer"])?;
    let ma_kh = if claims.role == "customer" {
        claims.linked_entity_id.clone()
    } else {
        req.ma_kh.clone()
    };

    let _guard = state.booking_lock.lock().await;
    crate::payments::expire_unpaid_locked(&state).await?;

    let cus = state
        .col_d4()
        .find_one(doc! { "maKH": &ma_kh })
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
        .ok_or_else(|| err_resp(StatusCode::BAD_REQUEST, "Khách hàng chưa đăng ký hồ sơ trong hệ thống."))?;

    if cus.trang_thai == "Cấm thuê" || cus.diem_uy_tin<=0 {
        return Err(err_resp(StatusCode::BAD_REQUEST, "Tài khoản đang bị Cấm thuê (0 điểm uy tín)."));
    }
    if !matches!(req.hinh_thuc_thue.as_str(), "Tự lái" | "Có tài xế") {
        return Err(err_resp(StatusCode::BAD_REQUEST, "Hình thức thuê không hợp lệ."));
    }
    let now_ms = vietnam_now().timestamp_millis();
    let (nhan_ms, tra_ms) = match (parse_dt_ms(&req.thoi_gian_nhan), parse_dt_ms(&req.thoi_gian_tra_du_kien)) {
        (Some(n), Some(t)) => (n, t),
        _ => return Err(err_resp(StatusCode::BAD_REQUEST, "Định dạng thời gian nhận/trả không hợp lệ.")),
    };
    if nhan_ms <= now_ms - 60_000 || tra_ms <= nhan_ms {
        return Err(err_resp(StatusCode::BAD_REQUEST, "Thời gian nhận phải ở tương lai và thời gian trả phải sau thời gian nhận."));
    }
    if req.hinh_thuc_thue == "Tự lái" && cus.so_gplx.trim().is_empty() {
        return Err(err_resp(StatusCode::BAD_REQUEST, "Thuê tự lái bắt buộc có số GPLX hợp lệ trong hồ sơ khách hàng."));
    }
    if req.hinh_thuc_thue == "Có tài xế" && req.diem_don.trim().is_empty() {
        return Err(err_resp(StatusCode::BAD_REQUEST, "Thuê Có tài xế bắt buộc nhập Điểm đón."));
    }

    let mut ti_le_giam = 0.0f64;
    let clean_v = req.ma_voucher.trim().to_string();
    if !clean_v.is_empty() {
        let v = state
            .col_d13()
            .find_one(doc! { "maVoucher": &clean_v })
            .await
            .ok()
            .flatten()
            .ok_or_else(|| err_resp(StatusCode::BAD_REQUEST, "Voucher không tồn tại."))?;
        if v.ma_kh != ma_kh || v.trang_thai != "Chưa dùng" || v.han_dung < today_str() {
            return Err(err_resp(StatusCode::BAD_REQUEST, "Voucher không hợp lệ, đã dùng hoặc đã hết hạn."));
        }
        ti_le_giam = v.ti_le_giam;
    }
    let ti_le_phu_thu = if cus.diem_uy_tin >= 50 { 0.0 } else if cus.diem_uy_tin >= 20 { 0.2 } else { 0.5 };

    let cars = fetch_all(state.col_d2()).await?;
    let mut all_bk = fetch_all(state.col_d8()).await?;
    all_bk.extend(crate::payments::pending_drafts(&state).await?);
    let chosen_car = cars
        .into_iter()
        .filter(|x| x.ma_loai_xe == req.ma_loai_xe && x.trang_thai != "Chờ bảo trì" && x.trang_thai != "Đang bảo trì")
        .find(|car| {
            !all_bk.iter().any(|b| {
                b.ma_xe == car.ma_xe
                    && (b.trang_thai == "Đã xác nhận" || b.trang_thai == "Đã lập HĐ" || b.trang_thai == crate::payments::PENDING_DEPOSIT)
                    && intervals_overlap(&req.thoi_gian_nhan, &req.thoi_gian_tra_du_kien, &b.thoi_gian_nhan, &b.thoi_gian_tra_du_kien)
            })
        })
        .ok_or_else(|| err_resp(StatusCode::CONFLICT, "Hết xe thuộc loại yêu cầu trong khung thời gian đã chọn."))?;

    if req.hinh_thuc_thue == "Có tài xế" {
        let eligible_drv = fetch_all(state.col_d12())
            .await?
            .into_iter()
            .filter(|d| d.trang_thai == "Đang làm" && d.diem_uy_tin > 0)
            .count();
        let busy_drv = all_bk
            .iter()
            .filter(|b| {
                b.hinh_thuc_thue == "Có tài xế"
                    && (b.trang_thai == "Đã xác nhận" || b.trang_thai == "Đã lập HĐ" || b.trang_thai == crate::payments::PENDING_DEPOSIT)
                    && intervals_overlap(&req.thoi_gian_nhan, &req.thoi_gian_tra_du_kien, &b.thoi_gian_nhan, &b.thoi_gian_tra_du_kien)
            })
            .count();
        if eligible_drv <= busy_drv {
            return Err(err_resp(StatusCode::CONFLICT, "Hết suất tài xế trống trong khung thời gian này."));
        }
    }

    let car_type = state
        .col_d1()
        .find_one(doc! { "maLoaiXe": &req.ma_loai_xe })
        .await
        .ok()
        .flatten()
        .ok_or_else(|| err_resp(StatusCode::BAD_REQUEST, "Không tìm thấy loại xe trong hệ thống."))?;

    let so_ngay = round_up_days(&req.thoi_gian_nhan, &req.thoi_gian_tra_du_kien);
    let tien_thue_goc = so_ngay * car_type.gia_thue_ngay;
    let tien_phu_thu = (tien_thue_goc as f64 * ti_le_phu_thu).round() as i64;
    let tien_giam = (tien_thue_goc as f64 * ti_le_giam).round() as i64;
    let phi_tx = if req.hinh_thuc_thue == "Có tài xế" { so_ngay * car_type.phi_tai_xe_ngay } else { 0 };
    let tien_thue_du_kien = tien_thue_goc + tien_phu_thu - tien_giam + phi_tx;
    let ma_dat_xe = format!("DX{}", mongodb::bson::oid::ObjectId::new().to_hex().to_uppercase());


    let snapshot = PhieuDatXe {
        ma_dat_xe: ma_dat_xe.clone(),
        ma_kh: ma_kh.clone(),
        ma_loai_xe: req.ma_loai_xe,
        ma_xe: chosen_car.ma_xe.clone(),
        hinh_thuc_thue: req.hinh_thuc_thue.clone(),
        thoi_gian_nhan: req.thoi_gian_nhan,
        thoi_gian_tra_du_kien: req.thoi_gian_tra_du_kien,
        diem_don: req.diem_don.trim().into(),
        ma_voucher: clean_v.clone(),
        ti_le_giam,
        ti_le_phu_thu,
        don_gia_thue: car_type.gia_thue_ngay,
        phu_phi_qua_gio: car_type.phu_phi_qua_gio,
        phu_phi_thieu_nhien_lieu: car_type.phu_phi_thieu_nhien_lieu,
        phi_tai_xe_ngay: if req.hinh_thuc_thue == "Có tài xế" { car_type.phi_tai_xe_ngay } else { 0 },
        tien_thue_du_kien,
        tien_coc: car_type.tien_coc,
        hinh_thuc_truc_tuyen: req.hinh_thuc_truc_tuyen,
        ma_giao_dich_coc: String::new(),
        thoi_diem_coc: String::new(),
        trang_thai: crate::payments::PENDING_DEPOSIT.into(),
        trang_thai_phan_cong: if req.hinh_thuc_thue == "Có tài xế" { "Chưa phân công".into() } else { "Không cần".into() },
        ma_tai_xe: "".into(),
        ma_giao_dich_hoan: "".into(),
        thoi_diem_huy_qua_han: "".into(),
    };

    let mut payment = crate::payments::deposit_request(&snapshot, &cus.ho_ten, &car_type.ten_loai_xe, &chosen_car.bien_so);
    payment.booking_draft=Some(snapshot.clone());
    payment.customer_snapshot=Some(cus.clone());
    payment.car_snapshot=Some(chosen_car.clone());
    payment.car_type_snapshot=Some(car_type.clone());
    let mut session = state.client.start_session().await
        .map_err(|_| err_resp(StatusCode::SERVICE_UNAVAILABLE, "Chưa tạo được phiên giữ xe, vui lòng thử lại."))?;
    session.start_transaction().await
        .map_err(|_| err_resp(StatusCode::SERVICE_UNAVAILABLE, "Chưa tạo được giao dịch giữ xe."))?;
    let result = async {
        // Write a shared reservation version before the transactional schedule read.
        // Concurrent backend instances then conflict instead of both reserving the
        // last car or driver from an older, independently read snapshot.
        let lock = state.db.collection::<mongodb::bson::Document>("d11_bai_do")
            .update_one(doc! {}, doc! { "$inc": { "bookingVersion": 1_i64 } })
            .session(&mut session).await
            .map_err(|_| err_resp(StatusCode::CONFLICT, "Lịch xe vừa thay đổi, vui lòng kiểm tra và đặt lại."))?;
        if lock.matched_count != 1 {
            return Err(err_resp(StatusCode::SERVICE_UNAVAILABLE, "Chưa có cấu hình bãi đỗ để giữ xe."));
        }
        let mut cursor = state.col_d8().find(doc! { "trangThai": { "$in": ["Đã xác nhận", "Đã lập HĐ", crate::payments::PENDING_DEPOSIT] } })
            .session(&mut session).await
            .map_err(|_| err_resp(StatusCode::SERVICE_UNAVAILABLE, "Chưa kiểm tra được lịch giữ xe."))?;
        let mut reserved: Vec<PhieuDatXe> = cursor.stream(&mut session).try_collect().await
            .map_err(|_| err_resp(StatusCode::SERVICE_UNAVAILABLE, "Chưa đọc được lịch giữ xe."))?;
        drop(cursor);
        reserved.extend(crate::payments::pending_drafts_in_transaction(&state,&mut session).await?);
        if reserved.iter().any(|b| b.ma_xe == snapshot.ma_xe &&
            intervals_overlap(&snapshot.thoi_gian_nhan, &snapshot.thoi_gian_tra_du_kien, &b.thoi_gian_nhan, &b.thoi_gian_tra_du_kien)) {
            return Err(err_resp(StatusCode::CONFLICT, "Xe vừa được phiếu khác giữ. Chưa phát sinh tiền cọc; hãy chọn lại lịch."));
        }
        let current_car = state.col_d2().find_one(doc! { "maXe": &snapshot.ma_xe })
            .session(&mut session).await
            .map_err(|_| err_resp(StatusCode::SERVICE_UNAVAILABLE, "Chưa kiểm tra được xe."))?
            .ok_or_else(|| err_resp(StatusCode::CONFLICT, "Xe không còn tồn tại."))?;
        if current_car.trang_thai == "Chờ bảo trì" || current_car.trang_thai == "Đang bảo trì" {
            return Err(err_resp(StatusCode::CONFLICT, "Xe vừa chuyển sang bảo trì; chưa giữ xe hoặc nhận tiền."));
        }
        if snapshot.hinh_thuc_thue == "Có tài xế" {
            let eligible = state.col_d12().count_documents(doc! { "trangThai": "Đang làm", "diemUyTin": { "$gt": 0 } })
                .session(&mut session).await
                .map_err(|_| err_resp(StatusCode::SERVICE_UNAVAILABLE, "Chưa kiểm tra được tài xế."))?;
            let busy = reserved.iter().filter(|b| b.hinh_thuc_thue == "Có tài xế" &&
                intervals_overlap(&snapshot.thoi_gian_nhan, &snapshot.thoi_gian_tra_du_kien, &b.thoi_gian_nhan, &b.thoi_gian_tra_du_kien)).count() as u64;
            if eligible <= busy {
                return Err(err_resp(StatusCode::CONFLICT, "Suất tài xế vừa hết, chưa giữ xe hoặc nhận tiền."));
            }
        }
        if !clean_v.is_empty() {
            let updated = state.col_d13().update_one(
                doc! { "maVoucher": &clean_v, "trangThai": "Chưa dùng", "maKH": &ma_kh },
                doc! { "$set": { "trangThai": "Đã dùng", "maDatXeDaDung": &ma_dat_xe } },
            ).session(&mut session).await
                .map_err(|_| err_resp(StatusCode::CONFLICT, "Không thể giữ voucher, hãy tải lại trước khi đặt."))?;
            if updated.modified_count != 1 {
                return Err(err_resp(StatusCode::CONFLICT, "Voucher vừa được sử dụng ở phiếu khác."));
            }
        }
        state.col_payments().insert_one(&payment).session(&mut session).await
            .map_err(|_| err_resp(StatusCode::SERVICE_UNAVAILABLE, "Chưa tạo được yêu cầu thanh toán."))?;
        Ok::<(), (StatusCode, Json<Value>)>(())
    }.await;
    if let Err(e) = result { let _ = session.abort_transaction().await; return Err(e); }
    session.commit_transaction().await
        .map_err(|_| err_resp(StatusCode::SERVICE_UNAVAILABLE, "Chưa xác định kết quả giữ xe. Kiểm tra trang tài khoản trước khi đặt lại; chưa chuyển tiền nếu chưa có mã yêu cầu."))?;
    Ok(Json(json!({ "ok": true, "paymentMode": "manual_bank_transfer", "gatewayIntegrated": false,
        "bookingDraft": snapshot, "bookingRecorded": false, "car": chosen_car, "payment": payment,
        "paymentId": payment.id, "paymentUrl": format!("/payment/{}",payment.id),
        "message": format!("Đã tạo yêu cầu thanh toán {ma_dat_xe}. Phiếu đặt xe và hợp đồng chỉ được ghi nhận sau khi nhân viên xác nhận đã nhận cọc.") })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CancelBookingReq {
    pub ma_dat_xe: String,
    #[serde(default)]
    pub li_do_huy: String,
    #[serde(default = "def_true")]
    pub refund_gateway_success: bool,
}

pub async fn cancel_booking_customer(
    State(state): State<AppState>,
    auth: AuthUser,
    Json(req): Json<CancelBookingReq>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let claims = require_roles(&auth, &["customer"])?;
    let _guard = state.booking_lock.lock().await;
    let bk = state
        .col_d8()
        .find_one(doc! { "maDatXe": &req.ma_dat_xe })
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
        .ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "Không tìm thấy phiếu đặt xe."))?;

    if claims.role == "customer" && (claims.linked_entity_id.is_empty() || bk.ma_kh != claims.linked_entity_id) {
        return Err(err_resp(StatusCode::NOT_FOUND, "Không tìm thấy phiếu đặt xe."));
    }
    if bk.trang_thai == crate::payments::PENDING_DEPOSIT {
        crate::payments::cancel_unpaid(&state, &bk).await?;
        return Ok(Json(json!({ "ok": true, "trangThai": "Đã hủy", "message": "Đã hủy yêu cầu chưa xác nhận cọc; không phát sinh giao dịch hoàn tiền tự động." })));
    }

    if (!claims.linked_entity_id.is_empty() && bk.ma_kh != claims.linked_entity_id && claims.role != "admin")
        || bk.trang_thai != "Đã xác nhận"
    {
        return Err(err_resp(StatusCode::BAD_REQUEST, "Không thể hủy: phiếu không thuộc bạn hoặc không ở trạng thái Đã xác nhận."));
    }

    let now_ms = vietnam_now().timestamp_millis();
    let pickup_ms = parse_dt_ms(&bk.thoi_gian_nhan).unwrap_or(0);
    let deposit_ms = parse_dt_ms(&bk.thoi_diem_coc).unwrap_or(0);
    let mut is_early = cancellation_is_early(now_ms, pickup_ms, deposit_ms);
    if let Some(mut h)=state.col_d9().find_one(doc!{"maDatXe":&bk.ma_dat_xe}).await.map_err(|_|err_resp(StatusCode::SERVICE_UNAVAILABLE,"Chưa đọc được hợp đồng."))?{
        if !matches!(h.trang_thai.as_str(),crate::contracts::PENDING_ACCEPTANCE|"Chờ giao xe"){
            return Err(err_resp(StatusCode::CONFLICT,"Hợp đồng đã bắt đầu thực hiện, không thể hủy phiếu đặt."));
        }
        if h.customer_acceptance_required{
            let (ready,_)=crate::contracts::refresh_readiness(&state,&mut h,&bk).await?;
            if !ready{is_early=true;}
        }
    }

    if is_early {
        return exec_refund(&state, &bk, &format!("KH hủy sớm ({})", req.li_do_huy), req.refund_gateway_success).await;
    }

    crate::contracts::close_booking(&state, &bk, "Đã hủy", false).await?;

    if !bk.ma_tai_xe.is_empty() {
        push_notif_to(&state, "Tài xế", "driver", &bk.ma_tai_xe, &format!("Hủy chuyến {}", bk.ma_dat_xe), &format!("Khách hàng hủy muộn: {}", req.li_do_huy)).await;
    }
    push_notif_to(&state, "Khách hàng", "customer", &bk.ma_kh, &format!("Đã hủy phiếu {} (Mất cọc)", bk.ma_dat_xe), &format!("Hủy muộn không đạt mốc 24h nên mất cọc {}₫.", bk.tien_coc)).await;
    Ok(Json(json!({ "ok": true, "early": false, "trangThai": "Đã hủy", "message": format!("Đã hủy muộn {} (mất cọc {}₫).", bk.ma_dat_xe, bk.tien_coc) })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoreRefundReq {
    pub ma_dat_xe: String,
    #[serde(default)]
    pub li_do_hoan: String,
    #[serde(default = "def_true")]
    pub gateway_success: bool,
}

pub async fn store_refund_booking(
    State(state): State<AppState>,
    auth: AuthUser,
    Json(req): Json<StoreRefundReq>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    require_roles(&auth, &["staff"])?;
    let _guard=state.booking_lock.lock().await;
    let bk = state
        .col_d8()
        .find_one(doc! { "maDatXe": &req.ma_dat_xe })
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
        .ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "Không tìm thấy phiếu."))?;

    if !matches!(bk.trang_thai.as_str(), "Đã xác nhận" | "Đã lập HĐ" | "Chờ hoàn cọc") {
        return Err(err_resp(StatusCode::BAD_REQUEST, "Phiếu không ở trạng thái Đã xác nhận hoặc Chờ hoàn cọc."));
    }
    exec_refund(&state, &bk, &req.li_do_hoan, req.gateway_success).await
}

async fn exec_refund(
    state: &AppState,
    bk: &PhieuDatXe,
    reason: &str,
    _gateway_success: bool,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    // A request is not proof of a bank refund. Never invent a transfer reference.
    crate::contracts::close_booking(state, bk, "Chờ hoàn cọc", true).await?;
    push_notif_to(state, "Nhân viên quầy", "staff", "", &format!("Yêu cầu hoàn cọc {}", bk.ma_dat_xe), reason).await;
    Ok(Json(json!({ "ok": true, "early": true, "trangThai": "Chờ hoàn cọc", "paymentMode": "manual_bank_transfer",
        "message": "Đã ghi nhận yêu cầu hoàn cọc. Nhân viên phải chuyển tiền hoàn thực tế và đối soát; hệ thống chưa chuyển hoặc xác nhận hoàn tiền tự động." })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateContractReq {
    pub ma_dat_xe: String,
    #[serde(default)]
    pub xac_nhan_giay_to: bool,
}

pub async fn create_contract(
    State(state): State<AppState>, auth: AuthUser, Json(req): Json<CreateContractReq>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let claims=require_roles(&auth,&["staff"])?;
    let _legacy_document_check=req.xac_nhan_giay_to;
    let _guard=state.booking_lock.lock().await;
    let bk=state.col_d8().find_one(doc!{"maDatXe":&req.ma_dat_xe}).await
        .map_err(|_|err_resp(StatusCode::SERVICE_UNAVAILABLE,"Chưa đọc được phiếu đặt xe."))?
        .ok_or_else(||err_resp(StatusCode::NOT_FOUND,"Không tìm thấy phiếu."))?;
    if let Some(h)=state.col_d9().find_one(doc!{"maDatXe":&req.ma_dat_xe}).await.map_err(|_|err_resp(StatusCode::SERVICE_UNAVAILABLE,"Chưa đọc được hợp đồng."))?{
        return Ok(Json(json!({"ok":true,"maHD":h.ma_hd,"contract":h,"message":"Hợp đồng đã được tạo. Cần khách hàng tự xác nhận trước khi giao xe."})));
    }
    // Legacy paid bookings can enter the new review flow, never skip consent.
    if bk.trang_thai!="Đã xác nhận"||bk.ma_giao_dich_coc.is_empty(){return Err(err_resp(StatusCode::CONFLICT,"Chỉ lập hợp đồng cho phiếu đã đối soát tiền cọc."));}
    let payment=crate::payments::deposit_request(&bk,"","","");
    let mut session=state.client.start_session().await.map_err(|_|err_resp(StatusCode::SERVICE_UNAVAILABLE,"Chưa tạo được phiên hợp đồng."))?;
    session.start_transaction().await.map_err(|_|err_resp(StatusCode::SERVICE_UNAVAILABLE,"Chưa tạo được giao dịch hợp đồng."))?;
    let result=crate::contracts::insert_pending(&state,claims,&bk,&payment,&mut session).await;
    let id=match result{Ok(id)=>id,Err(e)=>{let _=session.abort_transaction().await;return Err(e);}};
    session.commit_transaction().await.map_err(|_|err_resp(StatusCode::SERVICE_UNAVAILABLE,"Chưa rõ kết quả lập hợp đồng; hãy tải lại."))?;
    let h=state.col_d9().find_one(doc!{"maHD":&id}).await.map_err(|_|err_resp(StatusCode::SERVICE_UNAVAILABLE,"Chưa tải được hợp đồng."))?;
    Ok(Json(json!({"ok":true,"maHD":id,"contract":h,"message":"Đã tạo hợp đồng chờ khách hàng xác nhận. Nhân viên không thể xác nhận thay khách."})))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HandoverReq {
    #[serde(rename = "maHD")]
    pub ma_hd: String,
    #[serde(default)]
    pub xac_nhan_giay_to: bool,
    #[serde(default)]
    pub ma_tai_xe_nhan_xe: String,
    pub thoi_gian_giao: String,
    pub km_luc_giao: i64,
    pub muc_nhien_lieu_luc_giao: i64,
    #[serde(default)]
    pub tinh_trang_luc_giao: String,
}

pub async fn handover_car(
    State(state): State<AppState>,
    auth: AuthUser,
    Json(req): Json<HandoverReq>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let claims = require_roles(&auth, &["staff"])?;
    let _guard=state.booking_lock.lock().await;
    let hd = state.col_d9().find_one(doc! { "maHD": &req.ma_hd }).await.ok().flatten().ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "Không tìm thấy HĐ."))?;
    if hd.customer_acceptance_required && hd.customer_accepted_at.is_empty() {
        return Err(err_resp(StatusCode::CONFLICT, "Khách hàng chưa xác nhận hợp đồng; chưa thể giao xe."));
    }
    let cus=state.col_d4().find_one(doc!{"maKH":&hd.ma_kh}).await
            .map_err(|_|err_resp(StatusCode::SERVICE_UNAVAILABLE,"Chưa kiểm tra được hồ sơ khách hàng."))?
            .ok_or_else(||err_resp(StatusCode::NOT_FOUND,"Không tìm thấy khách hàng."))?;
    if cus.trang_thai=="Cấm thuê"||cus.diem_uy_tin<=0{return Err(err_resp(StatusCode::BAD_REQUEST,"Khách hàng hiện đang bị Cấm thuê hoặc 0 điểm uy tín. Chưa thể giao xe; cần nhân viên xử lý."));}
    if hd.customer_acceptance_required && hd.hinh_thuc_thue=="Tự lái" {
        if !req.xac_nhan_giay_to||cus.so_gplx.trim().is_empty(){return Err(err_resp(StatusCode::BAD_REQUEST,"Nhân viên phải kiểm tra bản gốc CCCD và GPLX hợp lệ trước khi giao xe tự lái."));}
    }
    if hd.trang_thai != "Chờ giao xe" {
        return Err(err_resp(StatusCode::BAD_REQUEST, "Hợp đồng không ở trạng thái Chờ giao xe."));
    }
    if hd.hinh_thuc_thue == "Có tài xế" && req.ma_tai_xe_nhan_xe != hd.ma_tai_xe {
        let drv_name = state
            .col_d12()
            .find_one(doc! { "maTaiXe": &hd.ma_tai_xe })
            .await
            .ok()
            .flatten()
            .map(|d| d.ho_ten)
            .unwrap_or_else(|| hd.ma_tai_xe.clone());
        return Err(err_resp(StatusCode::BAD_REQUEST, format!("Sai tài xế nhận xe (Hợp đồng phân công cho {drv_name}).")));
    }
    if req.km_luc_giao < 0 || req.muc_nhien_lieu_luc_giao < 0 || req.muc_nhien_lieu_luc_giao > 100 {
        return Err(err_resp(StatusCode::BAD_REQUEST, "Số km hoặc mức pin/nhiên liệu không hợp lệ."));
    }
    let cond = if req.tinh_trang_luc_giao.trim().is_empty() { "Xe đầy đủ giấy tờ, thân vỏ đạt chuẩn" } else { req.tinh_trang_luc_giao.trim() };
    let ma_nv_giao = if claims.linked_entity_id.is_empty() { "NV01".into() } else { claims.linked_entity_id.clone() };
    let handed_over=state
        .col_d9()
        .update_one(
            doc! { "maHD": &req.ma_hd, "trangThai": "Chờ giao xe" },
            doc! { "$set": {
                "thoiGianGiao": &req.thoi_gian_giao,
                "kmLucGiao": req.km_luc_giao,
                "mucNhienLieuLucGiao": req.muc_nhien_lieu_luc_giao,
                "tinhTrangLucGiao": cond,
                "maNVGiao": &ma_nv_giao,
                "trangThai": "Đang thuê"
            }},
        )
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    if handed_over.modified_count!=1{return Err(err_resp(StatusCode::CONFLICT,"Hợp đồng vừa được xử lý hoặc đã đóng; chưa thể giao xe."));}

    state
        .col_d2()
        .update_one(
            doc! { "maXe": &hd.ma_xe },
            doc! { "$set": { "trangThai": "Đang thuê", "soKm": req.km_luc_giao, "mucNhienLieu": req.muc_nhien_lieu_luc_giao } },
        )
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    let plate = state.col_d2().find_one(doc! { "maXe": &hd.ma_xe }).await.ok().flatten().map(|c| c.bien_so).unwrap_or_else(|| hd.ma_xe.clone());
    let cus_name = state.col_d4().find_one(doc! { "maKH": &hd.ma_kh }).await.ok().flatten().map(|k| k.ho_ten).unwrap_or_else(|| hd.ma_kh.clone());
    Ok(Json(json!({ "ok": true, "message": format!("Đã giao xe {plate} cho khách {cus_name} theo hợp đồng {} (Đang thuê).", hd.ma_hd) })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReturnCarReq {
    #[serde(rename = "maHD")]
    pub ma_hd: String,
    #[serde(default)]
    pub thoi_gian_tra: String,
    #[serde(default)]
    pub thoi_gian_don_khach: String,
    #[serde(default)]
    pub thoi_gian_tra_khach: String,
    pub km_luc_tra: i64,
    pub muc_nhien_lieu_luc_tra: i64,
    #[serde(default)]
    pub tinh_trang_luc_tra: String,
    #[serde(default)]
    pub mo_ta_hu_hong: String,
    #[serde(default)]
    pub chi_phi_hu_hong_uoc_tinh: i64,
}

pub async fn return_car(
    State(state): State<AppState>,
    auth: AuthUser,
    Json(req): Json<ReturnCarReq>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let claims = require_roles(&auth, &["staff"])?;
    let _guard=state.booking_lock.lock().await;
    let hd = state.col_d9().find_one(doc! { "maHD": &req.ma_hd }).await.ok().flatten().ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "Không tìm thấy HĐ."))?;
    if hd.trang_thai != "Đang thuê" {
        return Err(err_resp(StatusCode::BAD_REQUEST, "Hợp đồng không ở trạng thái Đang thuê."));
    }
    let km_start = hd.km_luc_giao.unwrap_or(0);
    if req.km_luc_tra < km_start || req.muc_nhien_lieu_luc_tra < 0 || req.muc_nhien_lieu_luc_tra > 100 {
        return Err(err_resp(StatusCode::BAD_REQUEST, "Số km trả phải >= km lúc giao và mức pin/nhiên liệu từ 0–100%."));
    }
    let end_ts = if hd.hinh_thuc_thue == "Có tài xế" && !req.thoi_gian_tra_khach.trim().is_empty() {
        req.thoi_gian_tra_khach.clone()
    } else if !req.thoi_gian_tra.trim().is_empty() {
        req.thoi_gian_tra.clone()
    } else {
        now_iso_local()
    };

    let so_ngay_thue = round_up_days(&hd.thoi_gian_nhan_du_kien, &hd.thoi_gian_tra_du_kien);
    let so_gio_tre = round_up_hours(&hd.thoi_gian_tra_du_kien, &end_ts);
    let muc_thieu = std::cmp::max(0, hd.muc_nhien_lieu_luc_giao.unwrap_or(0) - req.muc_nhien_lieu_luc_tra);
    let so_muc_10 = (muc_thieu + 9) / 10;

    let pp_tre = so_gio_tre * hd.phu_phi_qua_gio;
    let pp_nl = so_muc_10 * hd.phu_phi_thieu_nhien_lieu;
    let clean_dmg = req.mo_ta_hu_hong.trim().to_string();
    let pp_hu_hong = if hd.hinh_thuc_thue == "Tự lái" && !clean_dmg.is_empty() {
        std::cmp::max(0, req.chi_phi_hu_hong_uoc_tinh)
    } else {
        0
    };

    let tien_thue = so_ngay_thue * hd.don_gia_thue;
    let phu_thu = (tien_thue as f64 * hd.ti_le_phu_thu).round() as i64;
    let giam_gia = (tien_thue as f64 * hd.ti_le_giam).round() as i64;
    let phi_tx = if hd.hinh_thuc_thue == "Có tài xế" { so_ngay_thue * hd.phi_tai_xe_ngay } else { 0 };
    let tong_tien = tien_thue + phu_thu - giam_gia + phi_tx + pp_tre + pp_hu_hong + pp_nl;
    let phai_tra = tong_tien - hd.tien_coc_da_thu;

    let start_actual = if hd.hinh_thuc_thue == "Có tài xế" && !req.thoi_gian_don_khach.trim().is_empty() {
        req.thoi_gian_don_khach.trim().to_string()
    } else {
        hd.thoi_gian_giao.clone()
    };
    let lot_ret_ts = if !req.thoi_gian_tra.trim().is_empty() {
        req.thoi_gian_tra.trim().to_string()
    } else {
        end_ts.clone()
    };
    let save_don_khach = if hd.hinh_thuc_thue == "Có tài xế" { start_actual.as_str() } else { "" };
    let save_tra_khach = if hd.hinh_thuc_thue == "Có tài xế" { end_ts.as_str() } else { "" };

    let bill = BangTinhTien {
        ma_hd: hd.ma_hd.clone(),
        ma_kh: hd.ma_kh.clone(),
        ma_xe: hd.ma_xe.clone(),
        thoi_gian_thue_thuc_te: format!("{start_actual} → {end_ts}"),
        so_ngay_thue,
        so_gio_tre,
        tien_thue,
        phu_thu_uy_tin: phu_thu,
        giam_gia,
        phi_tai_xe: phi_tx,
        phu_phi_tre_gio: pp_tre,
        phu_phi_hu_hong: pp_hu_hong,
        phu_phi_nhien_lieu: pp_nl,
        tong_tien,
        tien_coc_da_tru: hd.tien_coc_da_thu,
        so_tien_phai_tra: phai_tra,
    };

    let ma_nv_nhan = if claims.linked_entity_id.is_empty() { "NV01".into() } else { claims.linked_entity_id.clone() };
    let cond_ret = if req.tinh_trang_luc_tra.trim().is_empty() {
        if clean_dmg.is_empty() { "Đạt chuẩn khi trả xe".into() } else { clean_dmg.clone() }
    } else {
        req.tinh_trang_luc_tra.trim().into()
    };
    let bill_bson = mongodb::bson::to_bson(&bill).map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    let returned=state
        .col_d9()
        .update_one(
            doc! { "maHD": &hd.ma_hd, "trangThai": "Đang thuê" },
            doc! { "$set": {
                "thoiGianTra": &lot_ret_ts,
                "thoiGianDonKhach": save_don_khach,
                "thoiGianTraKhach": save_tra_khach,
                "kmLucTra": req.km_luc_tra,
                "mucNhienLieuLucTra": req.muc_nhien_lieu_luc_tra,
                "tinhTrangLucTra": &cond_ret,
                "moTaHuHong": &clean_dmg,
                "chiPhiHuHongUocTinh": pp_hu_hong,
                "maNVNhan": &ma_nv_nhan,
                "trangThai": "Đã trả xe",
                "bangTinhTien": bill_bson
            }},
        )
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    if returned.modified_count!=1{return Err(err_resp(StatusCode::CONFLICT,"Hợp đồng vừa được trả xe hoặc đã thanh toán; không ghi đè bảng tính tiền."));}

    let next_car_status = if !clean_dmg.is_empty() { "Đang bảo trì" } else { "Sẵn sàng" };
    let car = state.col_d2().find_one(doc! { "maXe": &hd.ma_xe }).await.ok().flatten();
    state
        .col_d2()
        .update_one(
            doc! { "maXe": &hd.ma_xe },
            doc! { "$set": { "soKm": req.km_luc_tra, "mucNhienLieu": req.muc_nhien_lieu_luc_tra, "trangThai": next_car_status } },
        )
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    if !clean_dmg.is_empty() {
        let all_bt = fetch_all(state.col_d3()).await?;
        let ma_bt = next_prefixed_id("BT", all_bt.iter().map(|t| t.ma_phieu_bt.clone()));
        let plate = car.as_ref().map(|c| c.bien_so.clone()).unwrap_or_else(|| hd.ma_xe.clone());
        let bt = PhieuBaoTri {
            ma_phieu_bt: ma_bt.clone(),
            ma_xe: hd.ma_xe.clone(),
            bien_so: plate.clone(),
            li_do: "Hư hỏng".into(),
            noi_dung_yeu_cau: clean_dmg.clone(),
            ngay_yeu_cau: today_str(),
            ngay_hoan_thanh: "".into(),
            noi_dung_da_lam: "".into(),
            chi_phi: 0,
            trang_thai: "Đang mở".into(),
        };
        state.col_d3().insert_one(&bt).await.map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
        push_notif_to(&state, "Bộ phận kỹ thuật", "tech", "", &format!("Phiếu bảo trì hư hỏng {ma_bt}"), &format!("Xe {plate}: {clean_dmg}")).await;
    }

    if hd.hinh_thuc_thue == "Tự lái" {
        let mut penalty = 0i64;
        if so_gio_tre > 0 {
            let vps = fetch_all(state.col_d5()).await?;
            let ma_vp = next_prefixed_id("VP", vps.iter().map(|v| v.ma_vi_pham.clone()));
            let _ = state.col_d5().insert_one(ViPham {
                ma_vi_pham: ma_vp, doi_tuong: "KH".into(), ma_doi_tuong: hd.ma_kh.clone(),
                ma_kh: hd.ma_kh.clone(), ma_tai_xe: "".into(), ma_hd: hd.ma_hd.clone(),
                ngay_vi_pham: today_str(), loai_vi_pham: "Trả trễ".into(),
                mo_ta: format!("Trả xe muộn {so_gio_tre} giờ"), so_tien: pp_tre,
                cach_xu_li: "Tính vào hóa đơn".into(), so_thong_bao_phat: "".into(), chi_tiet_phat_nguoi: None, diem_tru: 5,
            }).await;
            penalty += 5;
        }
        if !clean_dmg.is_empty() {
            let vps = fetch_all(state.col_d5()).await?;
            let ma_vp = next_prefixed_id("VP", vps.iter().map(|v| v.ma_vi_pham.clone()));
            let _ = state.col_d5().insert_one(ViPham {
                ma_vi_pham: ma_vp, doi_tuong: "KH".into(), ma_doi_tuong: hd.ma_kh.clone(),
                ma_kh: hd.ma_kh.clone(), ma_tai_xe: "".into(), ma_hd: hd.ma_hd.clone(),
                ngay_vi_pham: today_str(), loai_vi_pham: "Hư hỏng xe".into(),
                mo_ta: clean_dmg.clone(), so_tien: pp_hu_hong,
                cach_xu_li: "Tính vào hóa đơn".into(), so_thong_bao_phat: "".into(), chi_tiet_phat_nguoi: None, diem_tru: 10,
            }).await;
            penalty += 10;
        }
        if let Ok(Some(cus)) = state.col_d4().find_one(doc! { "maKH": &hd.ma_kh }).await {
            if penalty > 0 {
                let next_pt = std::cmp::max(0, cus.diem_uy_tin - penalty);
                let next_st = if next_pt == 0 { "Cấm thuê" } else { "Bình thường" };
                let _ = state.col_d4().update_one(doc! { "maKH": &cus.ma_kh }, doc! { "$set": { "diemUyTin": next_pt, "trangThai": next_st } }).await;
                push_notif_to(&state, "Khách hàng", "customer", &hd.ma_kh, &format!("Thông báo vi phạm HĐ {}", hd.ma_hd), &format!("Trừ {penalty} điểm uy tín. Điểm còn {next_pt}.")).await;
            } else {
                let next_pt = std::cmp::min(100, cus.diem_uy_tin + 5);
                let _ = state.col_d4().update_one(doc! { "maKH": &cus.ma_kh }, doc! { "$set": { "diemUyTin": next_pt } }).await;
            }
        }
    } else {
        if let Ok(Some(cus)) = state.col_d4().find_one(doc! { "maKH": &hd.ma_kh }).await {
            let next_pt = std::cmp::min(100, cus.diem_uy_tin + 5);
            let _ = state.col_d4().update_one(doc! { "maKH": &cus.ma_kh }, doc! { "$set": { "diemUyTin": next_pt } }).await;
        }
        if !hd.ma_tai_xe.is_empty() {
            if let Ok(Some(drv)) = state.col_d12().find_one(doc! { "maTaiXe": &hd.ma_tai_xe }).await {
                let next_pt = std::cmp::min(100, drv.diem_uy_tin + 5);
                let _ = state.col_d12().update_one(doc! { "maTaiXe": &drv.ma_tai_xe }, doc! { "$set": { "diemUyTin": next_pt } }).await;
            }
        }
    }

    let plate_ret = car.as_ref().map(|c| c.bien_so.as_str()).unwrap_or(&hd.ma_xe);
    Ok(Json(json!({ "ok": true, "bangTinhTien": bill, "message": format!("Đã lập biên bản trả xe {plate_ret} ({}) — Cần thanh toán: {}₫.", hd.ma_hd, phai_tra) })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PayCashReq {
    #[serde(rename = "maHD")]
    pub ma_hd: String,
    pub so_tien_da_thu: i64,
}

pub async fn pay_cash(
    State(state): State<AppState>,
    auth: AuthUser,
    Json(req): Json<PayCashReq>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let claims = require_roles(&auth, &["staff"])?;
    let _guard = state.booking_lock.lock().await;
    let hd = state.col_d9().find_one(doc! { "maHD": &req.ma_hd }).await.ok().flatten().ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "Không tìm thấy HĐ."))?;
    let bill = hd.bang_tinh_tien.ok_or_else(|| err_resp(StatusCode::BAD_REQUEST, "HĐ chưa lập biên bản trả xe."))?;
    if hd.trang_thai != "Đã trả xe" || req.so_tien_da_thu < bill.so_tien_phai_tra {
        return Err(err_resp(StatusCode::BAD_REQUEST, "Số tiền thu nhỏ hơn số phải trả hoặc HĐ không ở trạng thái Đã trả xe."));
    }
    let ma_nv_thu = if claims.linked_entity_id.is_empty() { "NV01".into() } else { claims.linked_entity_id.clone() };
    let inv = issue_invoice_rec(&state, &bill, "Tiền mặt", "", &ma_nv_thu).await?;
    Ok(Json(json!({ "ok": true, "paymentMode": "cash", "gatewayIntegrated": false, "invoice": inv, "message": format!("Thu tiền mặt thành công — Hóa đơn {}.", inv.ma_hoa_don) })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PayOnlineReq {
    #[serde(rename = "maHD")]
    pub ma_hd: String,
}

pub async fn pay_online(
    State(state): State<AppState>,
    auth: AuthUser,
    Json(req): Json<PayOnlineReq>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let claims = require_roles(&auth, &["customer"])?;
    let _guard = state.booking_lock.lock().await;
    let payment = crate::payments::create_for_reference(&state, claims, "rental", &req.ma_hd).await?;
    Ok(Json(json!({ "ok": true, "paymentMode": "manual_bank_transfer", "gatewayIntegrated": false,
        "paymentId": payment.id, "paymentUrl": format!("/payment/{}", payment.id), "payment": payment,
        "message": "Chuyển khoản theo yêu cầu và chờ nhân viên kiểm tra giao dịch thực nhận." })))
}

async fn issue_invoice_rec(
    state: &AppState,
    bill: &BangTinhTien,
    method: &str,
    ma_gd: &str,
    ma_nv_thu: &str,
) -> Result<HoaDon, (StatusCode, Json<Value>)> {
    let all_inv = fetch_all(state.col_d10()).await?;
    let ma_hoa_don = next_prefixed_id("INV", all_inv.iter().map(|i| i.ma_hoa_don.clone()));
    let inv = HoaDon {
        ma_hoa_don: ma_hoa_don.clone(),
        ma_hd: bill.ma_hd.clone(),
        ma_kh: bill.ma_kh.clone(),
        ma_xe: bill.ma_xe.clone(),
        ngay_lap: today_str(),
        thoi_gian_thue_thuc_te: bill.thoi_gian_thue_thuc_te.clone(),
        so_ngay_thue: bill.so_ngay_thue,
        tien_thue: bill.tien_thue,
        phu_thu_uy_tin: bill.phu_thu_uy_tin,
        giam_gia: bill.giam_gia,
        phi_tai_xe: bill.phi_tai_xe,
        phu_phi_tre_gio: bill.phu_phi_tre_gio,
        phu_phi_hu_hong: bill.phu_phi_hu_hong,
        phu_phi_nhien_lieu: bill.phu_phi_nhien_lieu,
        tong_tien: bill.tong_tien,
        tien_coc_da_tru: bill.tien_coc_da_tru,
        so_tien_thanh_toan: bill.so_tien_phai_tra,
        hinh_thuc_thanh_toan: method.into(),
        ma_giao_dich: ma_gd.into(),
        ma_nv_thu: ma_nv_thu.into(),
    };
    let mut session = state.client.start_session().await
        .map_err(|_| err_resp(StatusCode::SERVICE_UNAVAILABLE, "Chưa tạo được phiên ghi nhận tiền mặt."))?;
    session.start_transaction().await
        .map_err(|_| err_resp(StatusCode::SERVICE_UNAVAILABLE, "Chưa tạo được giao dịch ghi nhận tiền mặt."))?;
    let result = async {
        let current = state.col_d9().find_one(doc! { "maHD": &bill.ma_hd }).session(&mut session).await
            .map_err(|_| err_resp(StatusCode::SERVICE_UNAVAILABLE, "Chưa đọc được hợp đồng."))?
            .ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "Không tìm thấy hợp đồng."))?;
        if current.trang_thai != "Đã trả xe" ||
            current.bang_tinh_tien.as_ref().map(|b| b.so_tien_phai_tra) != Some(bill.so_tien_phai_tra) {
            return Err(err_resp(StatusCode::CONFLICT, "Hợp đồng vừa thay đổi hoặc đã thanh toán. Kiểm tra trạng thái trước khi thu tiền."));
        }
        let transfer = state.col_payments().find_one(doc! { "kind": "rental", "referenceId": &bill.ma_hd })
            .session(&mut session).await
            .map_err(|_| err_resp(StatusCode::SERVICE_UNAVAILABLE, "Chưa kiểm tra được yêu cầu chuyển khoản."))?;
        if transfer.as_ref().map(|p| p.status.as_str()) == Some("awaiting_review") {
            return Err(err_resp(StatusCode::CONFLICT, "Khách đã báo chuyển khoản. Đối soát hoặc trả lại yêu cầu trước khi thu tiền mặt để tránh thu trùng."));
        }
        if transfer.as_ref().map(|p| p.status.as_str()) == Some("confirmed") {
            return Err(err_resp(StatusCode::CONFLICT, "Yêu cầu chuyển khoản đã được xác nhận; không thu thêm tiền mặt."));
        }
        state.col_d10().insert_one(&inv).session(&mut session).await
            .map_err(|_| err_resp(StatusCode::CONFLICT, "Chưa ghi nhận được hóa đơn, kiểm tra hóa đơn đã có trước khi thu lại."))?;
        let changed = state.col_d9().update_one(doc! { "maHD": &bill.ma_hd, "trangThai": "Đã trả xe" },
            doc! { "$set": { "trangThai": "Đã thanh toán" } }).session(&mut session).await
            .map_err(|_| err_resp(StatusCode::CONFLICT, "Hợp đồng vừa được xử lý, hãy tải lại trạng thái."))?;
        if changed.modified_count != 1 {
            return Err(err_resp(StatusCode::CONFLICT, "Hợp đồng đã được xử lý, không ghi nhận tiền hai lần."));
        }
        state.col_payments().update_one(doc! { "kind": "rental", "referenceId": &bill.ma_hd, "status": "awaiting_transfer" },
            doc! { "$set": { "status": "cancelled", "reviewNote": "Đã thu tiền mặt và đóng yêu cầu chuyển khoản." } })
            .session(&mut session).await
            .map_err(|_| err_resp(StatusCode::SERVICE_UNAVAILABLE, "Chưa đóng được yêu cầu chuyển khoản."))?;
        Ok::<(), (StatusCode, Json<Value>)>(())
    }.await;
    if let Err(e) = result { let _ = session.abort_transaction().await; return Err(e); }
    session.commit_transaction().await
        .map_err(|_| err_resp(StatusCode::SERVICE_UNAVAILABLE, "Chưa xác định kết quả ghi nhận tiền mặt. Kiểm tra hóa đơn trước khi thao tác lại."))?;
    push_notif_to(state, "Khách hàng", "customer", &bill.ma_kh, &format!("Hóa đơn thanh toán {ma_hoa_don}"), &format!("HĐ {}: đã thanh toán {}₫ ({method}).", bill.ma_hd, bill.so_tien_phai_tra)).await;
    Ok(inv)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateParkingReq {
    pub ten_bai: String,
    pub dia_chi: String,
    pub suc_chua: u32,
    pub tram_sac: String,
}

pub async fn update_parking(
    State(state): State<AppState>,
    auth: AuthUser,
    Json(req): Json<UpdateParkingReq>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    require_roles(&auth, &["staff"])?;
    if req.ten_bai.trim().is_empty() || req.dia_chi.trim().is_empty() || req.suc_chua == 0 || (req.tram_sac != "Có" && req.tram_sac != "Không") {
        return Err(err_resp(StatusCode::BAD_REQUEST, "Thông tin bãi đỗ không hợp lệ (Sức chứa > 0, Trạm sạc Có/Không)."));
    }
    state
        .col_d11()
        .update_one(
            doc! {},
            doc! { "$set": {
                "tenBai": req.ten_bai.trim(),
                "diaChi": req.dia_chi.trim(),
                "sucChua": req.suc_chua as i32,
                "tramSac": &req.tram_sac
            }},
        )
        .await
        .map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    Ok(Json(json!({ "ok": true, "message": format!("Đã cập nhật thông tin bãi đỗ (sức chứa {} chỗ).", req.suc_chua) })))
}

pub async fn compute_reports(
    State(state): State<AppState>,
    auth: AuthUser,
    Json(req): Json<PeriodQuery>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    require_roles(&auth, &["manager", "admin"])?;
    if !req.from_date.is_empty() && !req.to_date.is_empty() && req.from_date > req.to_date {
        return Err(err_resp(StatusCode::BAD_REQUEST, "Từ ngày phải <= Đến ngày."));
    }
    let invoices = fetch_all(state.col_d10()).await?;
    let bookings = fetch_all(state.col_d8()).await?;
    let contracts = fetch_all(state.col_d9()).await?;
    let cars = fetch_all(state.col_d2()).await?;
    let types = fetch_all(state.col_d1()).await?;
    let tickets = fetch_all(state.col_d3()).await?;

    let mode_filter = req.hinh_thuc_thue.trim();
    let fuel_filter = req.nhien_lieu.trim();
    let brand_filter = req.hang.trim();

    let lookup_type = |ma_xe: &str| -> Option<&LoaiXe> {
        cars.iter()
            .find(|c| c.ma_xe == ma_xe)
            .and_then(|c| types.iter().find(|t| t.ma_loai_xe == c.ma_loai_xe))
    };

    let matches_vehicle = |ma_xe: &str, ma_loai_xe_opt: Option<&str>| -> bool {
        let ct = lookup_type(ma_xe).or_else(|| {
            ma_loai_xe_opt.and_then(|id| types.iter().find(|t| t.ma_loai_xe == id))
        });
        if !fuel_filter.is_empty() && fuel_filter != "Tất cả" {
            match ct {
                Some(t) if t.nhien_lieu == fuel_filter => {}
                _ => return false,
            }
        }
        if !brand_filter.is_empty() && brand_filter != "Tất cả" {
            match ct {
                Some(t) if t.hang == brand_filter => {}
                _ => return false,
            }
        }
        true
    };

    let matches_mode = |mode: &str| -> bool {
        mode_filter.is_empty() || mode_filter == "Tất cả" || mode == mode_filter
    };

    let invoice_mode = |inv: &HoaDon| -> &str {
        if let Some(hd) = contracts.iter().find(|h| h.ma_hd == inv.ma_hd) {
            hd.hinh_thuc_thue.as_str()
        } else if inv.phi_tai_xe > 0 {
            "Có tài xế"
        } else {
            "Tự lái"
        }
    };

    let mut tong_thue = 0i64;
    let mut tong_phuthu = 0i64;
    let mut tong_giam = 0i64;
    let mut tong_tx = 0i64;
    let mut tong_pp = 0i64;
    let mut inv_count = 0usize;
    let mut day_map: std::collections::BTreeMap<String, (usize, i64)> = std::collections::BTreeMap::new();
    let mut car_rev: std::collections::HashMap<String, i64> = std::collections::HashMap::new();

    for inv in &invoices {
        if (!req.from_date.is_empty() && inv.ngay_lap < req.from_date) || (!req.to_date.is_empty() && inv.ngay_lap > req.to_date) {
            continue;
        }
        if !matches_mode(invoice_mode(inv)) || !matches_vehicle(&inv.ma_xe, None) {
            continue;
        }
        inv_count += 1;
        tong_thue += inv.tien_thue;
        tong_phuthu += inv.phu_thu_uy_tin;
        tong_giam += inv.giam_gia;
        tong_tx += inv.phi_tai_xe;
        tong_pp += inv.phu_phi_tre_gio + inv.phu_phi_hu_hong + inv.phu_phi_nhien_lieu;

        let e = day_map.entry(inv.ngay_lap.clone()).or_insert((0, 0));
        e.0 += 1;
        e.1 += inv.tong_tien;
        *car_rev.entry(inv.ma_xe.clone()).or_insert(0) += inv.tong_tien;
    }

    let mut coc_mat = 0i64;
    let mut coc_mat_cnt = 0usize;
    for bk in &bookings {
        if bk.trang_thai != "Đã hủy" && bk.trang_thai != "Quá hạn" {
            continue;
        }
        let d: String = bk.thoi_diem_huy_qua_han.chars().take(10).collect();
        if d.is_empty() || (!req.from_date.is_empty() && d < req.from_date) || (!req.to_date.is_empty() && d > req.to_date) {
            continue;
        }
        if !matches_mode(&bk.hinh_thuc_thue) || !matches_vehicle(&bk.ma_xe, Some(&bk.ma_loai_xe)) {
            continue;
        }
        coc_mat_cnt += 1;
        coc_mat += bk.tien_coc;
    }
    let tong_doanh_thu = tong_thue + tong_phuthu - tong_giam + tong_tx + tong_pp + coc_mat;

    let by_day: Vec<Value> = day_map.into_iter().map(|(ngay_lap, (so_hd, dt))| json!({ "ngayLap": ngay_lap, "soHoaDon": so_hd, "doanhThu": dt })).collect();
    let by_car: Vec<Value> = car_rev.into_iter().map(|(ma_xe, dt)| {
        let bien_so = cars.iter().find(|c| c.ma_xe == ma_xe).map(|c| c.bien_so.clone()).unwrap_or_else(|| ma_xe.clone());
        let ten_loai = lookup_type(&ma_xe).map(|t| t.ten_loai_xe.clone()).unwrap_or_default();
        json!({ "maXe": ma_xe, "bienSo": bien_so, "tenLoaiXe": ten_loai, "doanhThu": dt })
    }).collect();

    let start_ms = parse_dt_ms(if req.from_date.is_empty() { "2025-01-01" } else { &req.from_date }).unwrap_or(0);
    let end_ms = parse_dt_ms(&format!("{}T23:59:59", if req.to_date.is_empty() { today_str() } else { req.to_date.clone() })).unwrap_or(vietnam_now().timestamp_millis());
    let period_days = std::cmp::max(1, (end_ms - start_ms) / (24 * 60 * 60 * 1000));
    let mut util_rows: Vec<Value> = cars
        .iter()
        .filter(|c| matches_vehicle(&c.ma_xe, Some(&c.ma_loai_xe)))
        .map(|c| {
            let ten_loai = types.iter().find(|t| t.ma_loai_xe == c.ma_loai_xe).map(|t| t.ten_loai_xe.clone()).unwrap_or_else(|| c.ma_loai_xe.clone());
            let mut luot = 0usize;
            let mut ngay = 0i64;
            for hd in &contracts {
                if hd.ma_xe != c.ma_xe || hd.trang_thai == "Chờ giao xe" || !matches_mode(&hd.hinh_thuc_thue) {
                    continue;
                }
                let gs = parse_dt_ms(if hd.thoi_gian_giao.is_empty() { &hd.thoi_gian_nhan_du_kien } else { &hd.thoi_gian_giao }).unwrap_or(0);
                let ge = parse_dt_ms(if hd.thoi_gian_tra.is_empty() { &hd.thoi_gian_tra_du_kien } else { &hd.thoi_gian_tra }).unwrap_or(0);
                if gs <= end_ms && ge >= start_ms {
                    luot += 1;
                    let os = std::cmp::max(start_ms, gs);
                    let oe = std::cmp::min(end_ms, ge);
                    ngay += std::cmp::max(1, ((oe - os) + 86_399_999) / 86_400_000);
                }
            }
            let pct = ((ngay as f64 / period_days as f64) * 1000.0).round() / 10.0;
            json!({ "maXe": c.ma_xe, "bienSo": c.bien_so, "tenLoaiXe": ten_loai, "soLuotThue": luot, "soNgayThue": ngay, "tiLeKhaiThac": pct.min(100.0) })
        })
        .collect();
    util_rows.sort_by(|a, b| b["tiLeKhaiThac"].as_f64().unwrap_or(0.0).partial_cmp(&a["tiLeKhaiThac"].as_f64().unwrap_or(0.0)).unwrap_or(std::cmp::Ordering::Equal));

    let mut maint_map: std::collections::HashMap<String, (String, String, usize, Vec<String>, i64)> = std::collections::HashMap::new();
    let mut tong_chi_phi_bt = 0i64;
    for t in &tickets {
        if (!req.from_date.is_empty() && t.ngay_yeu_cau < req.from_date) || (!req.to_date.is_empty() && t.ngay_yeu_cau > req.to_date) {
            continue;
        }
        if !matches_vehicle(&t.ma_xe, None) {
            continue;
        }
        let ten_loai = lookup_type(&t.ma_xe).map(|lt| lt.ten_loai_xe.clone()).unwrap_or_default();
        let entry = maint_map.entry(t.ma_xe.clone()).or_insert_with(|| (t.bien_so.clone(), ten_loai, 0, vec![], 0));
        entry.2 += 1;
        entry.3.push(format!("{}{}", t.li_do, if t.trang_thai == "Đang mở" { " (Đang mở)" } else { "" }));
        if t.trang_thai == "Hoàn tất" {
            entry.4 += t.chi_phi;
            tong_chi_phi_bt += t.chi_phi;
        }
    }
    let maint_rows: Vec<Value> = maint_map.into_iter().map(|(ma_xe, (bien_so, ten_loai, so_lan, li_do_list, chi_phi))| {
        json!({ "maXe": ma_xe, "bienSo": bien_so, "tenLoaiXe": ten_loai, "soLan": so_lan, "liDoList": li_do_list, "chiPhi": chi_phi })
    }).collect();

    let selected_year = if req.year > 0 { req.year } else { 2026 };
    let mut year_set: std::collections::BTreeSet<i32> = [2025, 2026].into_iter().collect();
    for inv in &invoices {
        if let Some(y) = inv.ngay_lap.get(0..4).and_then(|s| s.parse::<i32>().ok()) {
            year_set.insert(y);
        }
    }
    let available_years: Vec<i32> = year_set.into_iter().rev().collect();
    let mut brand_set: std::collections::BTreeSet<String> = std::collections::BTreeSet::new();
    for t in &types {
        if !t.hang.trim().is_empty() {
            brand_set.insert(t.hang.clone());
        }
    }
    let brands: Vec<String> = brand_set.into_iter().collect();

    let mut gross_by_m = [0i64; 12];
    let mut inv_by_m = [0usize; 12];
    let mut maint_by_m = [0i64; 12];
    let year_prefix = format!("{selected_year:04}-");

    for inv in &invoices {
        if !inv.ngay_lap.starts_with(&year_prefix) {
            continue;
        }
        if !matches_mode(invoice_mode(inv)) || !matches_vehicle(&inv.ma_xe, None) {
            continue;
        }
        if let Some(m) = inv.ngay_lap.get(5..7).and_then(|s| s.parse::<usize>().ok()) {
            if (1..=12).contains(&m) {
                gross_by_m[m - 1] += inv.tong_tien;
                inv_by_m[m - 1] += 1;
            }
        }
    }

    for bk in &bookings {
        if bk.trang_thai != "Đã hủy" && bk.trang_thai != "Quá hạn" {
            continue;
        }
        if !bk.thoi_diem_huy_qua_han.starts_with(&year_prefix) {
            continue;
        }
        if !matches_mode(&bk.hinh_thuc_thue) || !matches_vehicle(&bk.ma_xe, Some(&bk.ma_loai_xe)) {
            continue;
        }
        if let Some(m) = bk.thoi_diem_huy_qua_han.get(5..7).and_then(|s| s.parse::<usize>().ok()) {
            if (1..=12).contains(&m) {
                gross_by_m[m - 1] += bk.tien_coc;
            }
        }
    }

    for t in &tickets {
        if t.trang_thai != "Hoàn tất" || !matches_vehicle(&t.ma_xe, None) {
            continue;
        }
        let d_ref = if t.ngay_hoan_thanh.trim().is_empty() { &t.ngay_yeu_cau } else { &t.ngay_hoan_thanh };
        if !d_ref.starts_with(&year_prefix) {
            continue;
        }
        if let Some(m) = d_ref.get(5..7).and_then(|s| s.parse::<usize>().ok()) {
            if (1..=12).contains(&m) {
                maint_by_m[m - 1] += t.chi_phi;
            }
        }
    }

    let mut by_month = Vec::with_capacity(12);
    let mut tong_doanh_thu_nam = 0i64;
    let mut tong_chi_phi_bt_nam = 0i64;
    let mut prev_net = 0i64;
    for idx in 0..12 {
        let g = gross_by_m[idx];
        let mc = maint_by_m[idx];
        let net = g - mc;
        let delta = if idx == 0 { 0 } else { net - prev_net };
        prev_net = net;
        tong_doanh_thu_nam += g;
        tong_chi_phi_bt_nam += mc;
        by_month.push(json!({
            "month": idx + 1,
            "label": format!("T{}", idx + 1),
            "doanhThuGop": g,
            "chiPhiBaoTri": mc,
            "doanhThuRong": net,
            "tangTruongThang": delta,
            "soHoaDon": inv_by_m[idx]
        }));
    }

    Ok(Json(json!({
        "ok": true,
        "revenue": {
            "tongTienThue": tong_thue,
            "tongPhuThuUyTin": tong_phuthu,
            "tongGiamGia": tong_giam,
            "tongPhiTaiXe": tong_tx,
            "tongPhuPhi": tong_pp,
            "tongCocMat": coc_mat,
            "tongDoanhThu": tong_doanh_thu,
            "soHoaDon": inv_count,
            "soCocMat": coc_mat_cnt,
            "byDay": by_day,
            "byCar": by_car
        },
        "utilization": { "periodDays": period_days, "rows": util_rows },
        "maintenance": { "tongChiPhi": tong_chi_phi_bt, "rows": maint_rows },
        "annual": {
            "year": selected_year,
            "availableYears": available_years,
            "brands": brands,
            "tongDoanhThuNam": tong_doanh_thu_nam,
            "tongChiPhiBaoTriNam": tong_chi_phi_bt_nam,
            "doanhThuRongNam": tong_doanh_thu_nam - tong_chi_phi_bt_nam,
            "byMonth": by_month
        }
    })))
}

fn cancellation_is_early(now_ms: i64, pickup_ms: i64, deposit_ms: i64) -> bool {
    let day_ms = 86_400_000;
    now_ms < pickup_ms && (now_ms - deposit_ms <= day_ms || pickup_ms - now_ms >= day_ms)
}

pub async fn run_scheduler(state: AppState) {
    let mut timer = tokio::time::interval(std::time::Duration::from_secs(60));
    timer.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    let mut completed_month = String::new();
    loop {
        timer.tick().await;
        if crate::payments::expire_unpaid(&state).await.is_err() {
            eprintln!("[RCMS] Cannot expire unpaid reservations; retrying next minute.");
        }
        let month = vietnam_now().format("%Y-%m").to_string();
        let monthly_due = completed_month != month;
        let jobs: &[&str] = if monthly_due { &["141", "518", "24", "25"] } else { &["141", "518"] };
        let mut monthly_ok = true;
        for job in jobs {
            if *job == "25" && !monthly_ok { continue; }
            let _guard = state.booking_lock.lock().await;
            if execute_batch(&state, job).await.is_err() {
                eprintln!("[RCMS] Scheduled job {job} failed; retrying next minute.");
                if *job == "24" || *job == "25" { monthly_ok = false; }
            }
        }
        if monthly_due && monthly_ok { completed_month = month; }
    }
}

pub async fn run_batch(
    State(state): State<AppState>,
    auth: AuthUser,
    Path(job): Path<String>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    require_roles(&auth, &["manager"])?;
    let _guard = state.booking_lock.lock().await;
    execute_batch(&state, &job).await
}

async fn execute_batch(state: &AppState, job: &str) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    match job {
        "141" => {
            let cars = fetch_all(state.col_d2()).await?;
            let mut all_bt = fetch_all(state.col_d3()).await?;
            let mut created = Vec::new();
            let now_ms = vietnam_now().timestamp_millis();
            for car in cars {
                if all_bt.iter().any(|b| b.ma_xe == car.ma_xe && b.trang_thai != "Hoàn tất") {
                    continue;
                }
                let km_delta = car.so_km - car.km_bao_tri_gan_nhat;
                let last_ms = parse_dt_ms(&car.ngay_bao_tri_gan_nhat).unwrap_or(0);
                let day_delta = (now_ms - last_ms) / 86_400_000;
                let due = car.trang_thai == "Chờ bảo trì"
                    || (car.trang_thai == "Sẵn sàng" && (km_delta >= 5000 || day_delta >= 180));
                if due {
                    let ma_bt = next_prefixed_id("BT", all_bt.iter().map(|t| t.ma_phieu_bt.clone()));
                    let desc = format!("Bảo trì định kỳ (+{km_delta} km, {day_delta} ngày)");
                    let ticket = PhieuBaoTri {
                        ma_phieu_bt: ma_bt.clone(),
                        ma_xe: car.ma_xe.clone(),
                        bien_so: car.bien_so.clone(),
                        li_do: "Định kỳ".into(),
                        noi_dung_yeu_cau: desc.clone(),
                        ngay_yeu_cau: today_str(),
                        ngay_hoan_thanh: "".into(),
                        noi_dung_da_lam: "".into(),
                        chi_phi: 0,
                        trang_thai: "Đang mở".into(),
                    };
                    state.col_d3().insert_one(&ticket).await.map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
                    all_bt.push(ticket);
                    state.col_d2().update_one(doc! { "maXe": &car.ma_xe }, doc! { "$set": { "trangThai": "Đang bảo trì" } }).await.map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
                    push_notif_to(&state, "Bộ phận kỹ thuật", "tech", "", &format!("Bảo trì định kỳ {ma_bt}"), &format!("Xe {}: {desc}", car.bien_so)).await;
                    created.push(ma_bt);
                }
            }
            Ok(Json(json!({ "ok": true, "count": created.len(), "message": format!("Kiểm tra bảo trì định kỳ hoàn tất: tạo {} phiếu bảo trì mới.", created.len()) })))
        }
        "24" => {
            let cutoff = vietnam_now().date_naive().checked_sub_months(Months::new(12)).expect("12-month cutoff is valid").format("%Y-%m-%d").to_string();
            let customers = fetch_all(state.col_d4()).await?;
            let invoices = fetch_all(state.col_d10()).await?;
            let mut changed = 0usize;
            for cus in customers {
                let sum12m: i64 = invoices.iter().filter(|i| i.ma_kh == cus.ma_kh && i.ngay_lap >= cutoff).map(|i| i.tong_tien).sum();
                let new_tier = if cus.trang_thai == "Cấm thuê" { "Thường" } else if sum12m >= 10_000_000 { "VIP" } else { "Thường" };
                if new_tier != cus.hang_kh {
                    state.col_d4().update_one(doc! { "maKH": &cus.ma_kh }, doc! { "$set": { "hangKH": new_tier } }).await.map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
                    push_notif_to(&state, "Khách hàng", "customer", &cus.ma_kh, &format!("Đổi hạng thành viên: {}", new_tier), &format!("{} ({}) đạt chi tiêu 12 tháng {}₫.", cus.ho_ten, cus.ma_kh, sum12m)).await;
                    changed += 1;
                }
            }
            Ok(Json(json!({ "ok": true, "count": changed, "message": format!("Đánh giá hạng thành viên hoàn tất: {changed} khách hàng thay đổi hạng.") })))
        }
        "25" => {
            let today = today_str();
            let expiry = date_offset_str(30);
            let customers = fetch_all(state.col_d4()).await?;
            let existing_v = fetch_all(state.col_d13()).await?;
            let mut vouchers = existing_v;
            let mut issued = 0usize;
            for cus in customers {
                if cus.hang_kh == "VIP" && cus.trang_thai != "Cấm thuê" {
                    let has_active = vouchers.iter().any(|v| v.ma_kh == cus.ma_kh && voucher_blocks_issue(&v.ngay_cap, &v.han_dung, v.trang_thai == "Chưa dùng", &today));
                    if has_active {
                        continue;
                    }
                    let code = next_prefixed_id("VIP-M", vouchers.iter().map(|v| v.ma_voucher.clone()));
                    let rec = Voucher {
                        ma_voucher: code.clone(), ma_kh: cus.ma_kh.clone(), ti_le_giam: 0.1,
                        ngay_cap: today.clone(), han_dung: expiry.clone(), trang_thai: "Chưa dùng".into(), ma_dat_xe_da_dung: "".into(),
                    };
                    state.col_d13().insert_one(&rec).await.map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
                    vouchers.push(rec);
                    push_notif_to(&state, "Khách hàng", "customer", &cus.ma_kh, &format!("Tặng Voucher VIP {code}"), &format!("Giảm 10% tiền thuê cho {}, hạn {expiry}.", cus.ho_ten)).await;
                    issued += 1;
                }
            }
            Ok(Json(json!({ "ok": true, "count": issued, "message": format!("Phát hành voucher VIP hoàn tất: cấp mới {issued} voucher (không cộng dồn).") })))
        }
        "518" => {
            let now_ms = vietnam_now().timestamp_millis();
            let h24 = 24 * 60 * 60 * 1000;
            let bookings = fetch_all(state.col_d8()).await?;
            let mut count = crate::contracts::expire_pending(state).await?;
            for bk in bookings {
                if bk.trang_thai != "Đã xác nhận" { continue; }
                if state.col_d9().find_one(doc!{"maDatXe":&bk.ma_dat_xe,"customerAcceptanceRequired":true}).await
                    .map_err(|_|err_resp(StatusCode::SERVICE_UNAVAILABLE,"Chưa kiểm tra được hạn hợp đồng."))?.is_some(){continue;}
                let p_ms = parse_dt_ms(&bk.thoi_gian_nhan).unwrap_or(now_ms);
                if now_ms <= p_ms + h24 { continue; }
                if bk.hinh_thuc_thue == "Có tài xế" && bk.trang_thai_phan_cong != "Đã nhận" { continue; }
                state.col_d8().update_one(doc! { "maDatXe": &bk.ma_dat_xe }, doc! { "$set": { "trangThai": "Quá hạn", "thoiDiemHuyQuaHan": now_iso_local() } }).await.map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
                push_notif_to(&state, "Khách hàng", "customer", &bk.ma_kh, &format!("Phiếu {} quá hạn nhận xe", bk.ma_dat_xe), &format!("Quá 24h không nhận xe — mất cọc {}₫.", bk.tien_coc)).await;
                if !bk.ma_tai_xe.is_empty() {
                    push_notif_to(&state, "Tài xế", "driver", &bk.ma_tai_xe, &format!("Hủy chuyến quá hạn {}", bk.ma_dat_xe), "Khách không nhận xe quá 24 giờ.").await;
                }
                count += 1;
            }
            Ok(Json(json!({ "ok": true, "count": count, "message": format!("Kiểm tra phiếu quá hạn hoàn tất: {count} phiếu chuyển trạng thái Quá hạn.") })))
        }
        _ => Err(err_resp(StatusCode::BAD_REQUEST, "Mã tác vụ định kỳ không hợp lệ.")),
    }
}

pub async fn mark_notifications_read(
    State(state): State<AppState>,
    auth: AuthUser,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let claims = require_roles(&auth, &["customer", "staff", "tech", "driver", "manager", "admin"])?;
    let all_notifs = fetch_all(state.col_notifications()).await?;
    let role = claims.role.as_str();
    let linked = claims.linked_entity_id.as_str();
    let mut owned_codes = Vec::new();
    let mut own_staff_name: Option<String> = None;

    if role == "customer" && !linked.is_empty() {
        owned_codes.push(linked.to_string());
        if let Ok(rows) = fetch_all(state.col_d8()).await {
            owned_codes.extend(rows.into_iter().filter(|b| b.ma_kh == linked).map(|b| b.ma_dat_xe));
        }
        if let Ok(rows) = fetch_all(state.col_d9()).await {
            owned_codes.extend(rows.into_iter().filter(|h| h.ma_kh == linked).map(|h| h.ma_hd));
        }
        if let Ok(rows) = fetch_all(state.col_d10()).await {
            owned_codes.extend(rows.into_iter().filter(|i| i.ma_kh == linked).map(|i| i.ma_hoa_don));
        }
        if let Ok(rows) = fetch_all(state.col_d13()).await {
            owned_codes.extend(rows.into_iter().filter(|v| v.ma_kh == linked).map(|v| v.ma_voucher));
        }
    } else if role == "driver" && !linked.is_empty() {
        owned_codes.push(linked.to_string());
        if let Ok(rows) = fetch_all(state.col_d8()).await {
            owned_codes.extend(rows.into_iter().filter(|b| b.ma_tai_xe == linked).map(|b| b.ma_dat_xe));
        }
        if let Ok(rows) = fetch_all(state.col_d9()).await {
            owned_codes.extend(rows.into_iter().filter(|h| h.ma_tai_xe == linked).map(|h| h.ma_hd));
        }
    } else if role == "staff" && !linked.is_empty() {
        if let Ok(Some(nv)) = state.col_d6().find_one(doc! { "maNV": linked }).await {
            own_staff_name = Some(nv.ho_ten);
        }
    }

    let visible_ids: Vec<String> = scope_notifications_for_user(
        all_notifs,
        role,
        &claims.sub,
        linked,
        &owned_codes,
        own_staff_name.as_deref(),
    )
    .into_iter()
    .map(|n| n.id)
    .collect();

    if !visible_ids.is_empty() {
        state
            .col_notifications()
            .update_many(
                doc! { "id": { "$in": visible_ids } },
                doc! { "$addToSet": { "readBy": &claims.sub } },
            )
            .await
            .ok();
    }
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdminUserReq {
    #[serde(default)]
    pub action: String,
    #[serde(default)]
    pub user_id: String,
    #[serde(default)]
    pub email: String,
    #[serde(default)]
    pub password: String,
    #[serde(default)]
    pub ho_ten: String,
    #[serde(default)]
    pub role: String,
    #[serde(default)]
    pub linked_entity_id: String,
}

async fn validate_linked_entity(
    state: &AppState,
    role: &str,
    linked: &str,
) -> Result<(), (StatusCode, Json<Value>)> {
    if linked.is_empty() {
        return Ok(());
    }
    match role {
        "customer" => {
            if state.col_d4().find_one(doc! { "maKH": linked }).await.ok().flatten().is_none() {
                return Err(err_resp(StatusCode::BAD_REQUEST, format!("Mã khách hàng liên kết '{linked}' không tồn tại.")));
            }
        }
        "staff" => {
            if state.col_d6().find_one(doc! { "maNV": linked }).await.ok().flatten().is_none() {
                return Err(err_resp(StatusCode::BAD_REQUEST, format!("Mã nhân viên liên kết '{linked}' không tồn tại.")));
            }
        }
        "driver" => {
            if state.col_d12().find_one(doc! { "maTaiXe": linked }).await.ok().flatten().is_none() {
                return Err(err_resp(StatusCode::BAD_REQUEST, format!("Mã tài xế liên kết '{linked}' không tồn tại.")));
            }
        }
        _ => {
            if state.col_d6().find_one(doc! { "maNV": linked }).await.ok().flatten().is_none() {
                return Err(err_resp(StatusCode::BAD_REQUEST, format!("Mã nhân viên liên kết '{linked}' không tồn tại.")));
            }
        }
    }
    Ok(())
}

pub async fn admin_users(
    State(state): State<AppState>,
    auth: AuthUser,
    Json(req): Json<AdminUserReq>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    require_roles(&auth, &["admin"])?;
    if req.action == "toggle_active" {
        let u = state.col_users().find_one(doc! { "userId": &req.user_id }).await.ok().flatten().ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "Không tìm thấy tài khoản."))?;
        let next_active = !u.active;
        state.col_users().update_one(doc! { "userId": &req.user_id }, doc! { "$set": { "active": next_active } }).await.ok();
        return Ok(Json(json!({ "ok": true, "active": next_active, "message": format!("Đã đổi trạng thái tài khoản {} thành {}.", u.email, if next_active { "Hoạt động" } else { "Khóa" }) })));
    }
    if req.action == "update_role" {
        if !["customer", "staff", "tech", "driver", "manager", "admin"].contains(&req.role.as_str()) {
            return Err(err_resp(StatusCode::BAD_REQUEST, "Vai trò không hợp lệ."));
        }
        let u = state.col_users().find_one(doc! { "userId": &req.user_id }).await.ok().flatten().ok_or_else(|| err_resp(StatusCode::NOT_FOUND, "Không tìm thấy tài khoản."))?;
        if let Err(msg) = validate_role_email_domain(&req.role, &u.email) {
            return Err(err_resp(StatusCode::BAD_REQUEST, msg));
        }
        let linked = req.linked_entity_id.trim();
        validate_linked_entity(&state, &req.role, linked).await?;
        let group = account_group_for_role(&req.role);
        state.col_users().update_one(
            doc! { "userId": &req.user_id },
            doc! { "$set": { "role": &req.role, "accountGroup": &group, "linkedEntityId": linked } },
        ).await.ok();
        return Ok(Json(json!({ "ok": true, "message": format!("Đã cập nhật quyền {} thành {}.", req.user_id, req.role) })));
    }

    let email_clean = normalize_email(&req.email);
    if email_clean.is_empty() || req.password.len() < 6 || req.ho_ten.trim().is_empty() || !["customer", "staff", "tech", "driver", "manager", "admin"].contains(&req.role.as_str()) {
        return Err(err_resp(StatusCode::BAD_REQUEST, "Thiếu Email, Mật khẩu (>= 6), Họ tên hoặc Vai trò."));
    }
    if let Err(msg) = validate_role_email_domain(&req.role, &email_clean) {
        return Err(err_resp(StatusCode::BAD_REQUEST, msg));
    }
    let linked = req.linked_entity_id.trim().to_string();
    validate_linked_entity(&state, &req.role, &linked).await?;

    let users = fetch_all(state.col_users()).await?;
    if users.iter().any(|u| u.email == email_clean) {
        return Err(err_resp(StatusCode::CONFLICT, "Email đã tồn tại."));
    }
    let uid = next_prefixed_id("USR", users.iter().map(|u| u.user_id.clone()));
    let pass_hash = hash_password(&req.password).map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e))?;
    let account_group = account_group_for_role(&req.role);
    let u = UserAccount {
        user_id: uid.clone(),
        email: email_clean,
        password_hash: pass_hash,
        ho_ten: req.ho_ten.trim().into(),
        role: req.role,
        account_group,
        linked_entity_id: linked,
        active: true,
        created_at: now_iso_local(),
    };
    state.col_users().insert_one(&u).await.map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    Ok(Json(json!({ "ok": true, "user": PublicUser::from(&u), "message": format!("Đã tạo tài khoản {} ({uid}).", u.email) })))
}

#[derive(Deserialize)]
pub struct AdminReseedReq {
    pub confirmation: String,
}

pub async fn admin_reseed(
    State(state): State<AppState>,
    auth: AuthUser,
    Json(req): Json<AdminReseedReq>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    require_roles(&auth, &["admin"])?;
    if req.confirmation != "RESET RCMS DEMO DATA" {
        return Err(err_resp(StatusCode::BAD_REQUEST, "Xác nhận RESET RCMS DEMO DATA là bắt buộc để xóa và tạo lại dữ liệu mẫu."));
    }
    let _guard = state.booking_lock.lock().await;
    if state.col_payments().count_documents(doc! {}).await
        .map_err(|_| err_resp(StatusCode::SERVICE_UNAVAILABLE, "Chưa kiểm tra được dữ liệu thanh toán."))? > 0 {
        return Err(err_resp(StatusCode::CONFLICT, "Không reset dữ liệu mẫu khi đã có yêu cầu thanh toán. Cần lưu trữ và đối soát dữ liệu thật trước."));
    }
    seed_all_force(&state).await.map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e))?;
    crate::db::ensure_indexes(&state).await.map_err(|e| err_resp(StatusCode::INTERNAL_SERVER_ERROR, e))?;
    Ok(Json(json!({ "ok": true, "message": "Đã khôi phục toàn bộ dữ liệu mẫu RCMS trên MongoDB Atlas." })))
}

pub async fn schema_relationships(
    State(state): State<AppState>,
    auth: AuthUser,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    require_roles(&auth, &["admin", "manager", "staff"])?;
    Ok(Json(crate::db::build_schema_relationships(&state).await))
}

pub async fn download_compass_model(
    State(state): State<AppState>,
    auth: AuthUser,
) -> Result<Response, (StatusCode, Json<Value>)> {
    compass_model_response(&state.static_dir, &auth).await
}

async fn compass_model_response(
    static_dir: &std::path::Path,
    auth: &AuthUser,
) -> Result<Response, (StatusCode, Json<Value>)> {
    require_roles(auth, &["admin"])?;
    // The filename is fixed: callers cannot request arbitrary project files.
    let model_path = static_dir.join("rcms_db_27_11_2026.mdm");
    let bytes = tokio::fs::read(model_path).await
        .map_err(|_| err_resp(StatusCode::NOT_FOUND, "Không tìm thấy file mô hình MongoDB Compass."))?;
    Ok(([
        (header::CONTENT_TYPE, "application/json"),
        (header::CONTENT_DISPOSITION, "attachment; filename=\"rcms_db_27_11_2026.mdm\""),
        (header::CACHE_CONTROL, "no-store"),
    ], bytes).into_response())
}

fn voucher_blocks_issue(issued: &str, expires: &str, unused: bool, today: &str) -> bool {
    issued.starts_with(&today[..7]) || (unused && expires >= today)
}

#[cfg(test)]
mod business_tests {
    use super::*;

    fn model_download_user(role: &str) -> AuthUser {
        AuthUser(Some(Claims {
            sub: "test-user".into(), email: "test@rcms.com".into(), role: role.into(),
            account_group: "internal".into(), linked_entity_id: String::new(),
            ho_ten: "Test".into(), exp: i64::MAX,
        }))
    }

    #[tokio::test]
    async fn compass_download_requires_admin_before_reading_files() {
        let missing = std::path::Path::new("missing-private-project-directory");
        assert_eq!(compass_model_response(missing, &AuthUser(None)).await.unwrap_err().0, StatusCode::UNAUTHORIZED);
        for role in ["customer", "staff", "driver", "tech", "manager"] {
            assert_eq!(compass_model_response(missing, &model_download_user(role)).await.unwrap_err().0, StatusCode::FORBIDDEN);
        }
    }

    #[tokio::test]
    async fn compass_download_returns_fixed_attachment_and_handles_missing_model() {
        let folder = std::env::temp_dir().join(format!("rcms-compass-download-test-{}", std::process::id()));
        tokio::fs::create_dir(&folder).await.unwrap();
        let model_path = folder.join("rcms_db_27_11_2026.mdm");
        let content = br#"{"type":"model","name":"test schema only"}"#;
        tokio::fs::write(&model_path, content).await.unwrap();
        let admin = model_download_user("admin");
        let response = compass_model_response(&folder, &admin).await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(response.headers()[header::CONTENT_TYPE], "application/json");
        assert_eq!(response.headers()[header::CONTENT_DISPOSITION], "attachment; filename=\"rcms_db_27_11_2026.mdm\"");
        let body = axum::body::to_bytes(response.into_body(), 65_536).await.unwrap();
        assert_eq!(body.as_ref(), content);
        tokio::fs::remove_file(&model_path).await.unwrap();
        assert_eq!(compass_model_response(&folder, &admin).await.unwrap_err().0, StatusCode::NOT_FOUND);
        tokio::fs::remove_dir(&folder).await.unwrap();
    }

    #[test]
    fn cancellation_refund_obeys_both_24_hour_boundaries() {
        let day = 86_400_000;
        let now = 10 * day;
        assert!(cancellation_is_early(now, now + day, now - 2 * day));
        assert!(cancellation_is_early(now, now + 1, now - day));
        assert!(!cancellation_is_early(now, now + day - 1, now - day - 1));
        assert!(!cancellation_is_early(now, now, now - 1));
    }

    #[test]
    fn monthly_vouchers_are_not_reissued_after_use_or_restart() {
        assert!(voucher_blocks_issue("2026-11-01", "2026-12-01", false, "2026-11-29"));
        assert!(voucher_blocks_issue("2026-10-31", "2026-11-30", true, "2026-11-29"));
        assert!(!voucher_blocks_issue("2026-10-01", "2026-10-31", true, "2026-11-29"));
    }

    #[test]
    fn billing_rounding_does_not_double_bill_late_hours_as_days() {
        assert_eq!(round_up_days("2026-11-29T08:00", "2026-11-30T08:00"), 1);
        assert_eq!(round_up_hours("2026-11-30T08:00", "2026-11-30T08:01"), 1);
        assert_eq!(round_up_days("2026-11-29T08:00", "2026-11-29T08:01"), 1);
        assert!(!intervals_overlap("2026-11-29T08:00", "2026-11-30T08:00", "2026-11-30T08:00", "2026-12-01T08:00"));
    }

    #[test]
    fn notifications_are_strictly_isolated_per_account_and_role() {
        let fixtures = vec![
            NotificationItem {
                id: "NT01".into(),
                actor: "Nhân viên quầy".into(),
                target_role: "staff".into(),
                target_entity_id: "".into(),
                read_by: vec!["USR04".into()],
                title: "Yêu cầu phân công tài xế".into(),
                detail: "Chuyến mới chờ phân công.".into(),
                created_at: "2026-12-01T08:00".into(),
                read: false,
            },
            NotificationItem {
                id: "NT02".into(),
                actor: "Tài xế".into(),
                target_role: "driver".into(),
                target_entity_id: "TX01".into(),
                read_by: vec![],
                title: "Lịch chạy mới".into(),
                detail: "Đón khách tại Quận 1.".into(),
                created_at: "2026-12-01T08:05".into(),
                read: false,
            },
            NotificationItem {
                id: "NT10".into(),
                actor: "Khách hàng".into(),
                target_role: "customer".into(),
                target_entity_id: "KH01".into(),
                read_by: vec![],
                title: "Hóa đơn INV192".into(),
                detail: "Đã thanh toán hợp đồng HD192.".into(),
                created_at: "2026-12-01T09:00".into(),
                read: false,
            },
            NotificationItem {
                id: "NT11".into(),
                actor: "Khách hàng".into(),
                target_role: "customer".into(),
                target_entity_id: "KH02".into(),
                read_by: vec![],
                title: "Tặng Voucher VIP-KH02".into(),
                detail: "Ưu đãi riêng cho KH02.".into(),
                created_at: "2026-12-01T09:10".into(),
                read: false,
            },
            NotificationItem {
                id: "NT12".into(),
                actor: "Nhân viên quầy".into(),
                target_role: "staff".into(),
                target_entity_id: "NV02".into(),
                read_by: vec![],
                title: "Xử lí đi trễ lần 1".into(),
                detail: "Cảnh báo đi trễ.".into(),
                created_at: "2026-12-01T09:20".into(),
                read: false,
            },
            NotificationItem {
                id: "NT13".into(),
                actor: "Khách hàng".into(),
                target_role: "".into(),
                target_entity_id: "".into(),
                read_by: vec![],
                title: "Hóa đơn thanh toán INV999".into(),
                detail: "HĐ HD999 đã thanh toán.".into(),
                created_at: "2026-11-28T09:00".into(),
                read: false,
            },
        ];

        let kh01 = scope_notifications_for_user(fixtures.clone(), "customer", "USR11", "KH01", &["KH01".into(), "HD192".into()], None);
        assert_eq!(kh01.iter().map(|n| n.id.as_str()).collect::<Vec<_>>(), vec!["NT10"]);

        let kh02 = scope_notifications_for_user(fixtures.clone(), "customer", "USR12", "KH02", &["KH02".into()], None);
        assert_eq!(kh02.iter().map(|n| n.id.as_str()).collect::<Vec<_>>(), vec!["NT11"]);

        let tx01 = scope_notifications_for_user(fixtures.clone(), "driver", "USR07", "TX01", &["TX01".into()], None);
        assert_eq!(tx01.iter().map(|n| n.id.as_str()).collect::<Vec<_>>(), vec!["NT02"]);
        let tx02 = scope_notifications_for_user(fixtures.clone(), "driver", "USR08", "TX02", &["TX02".into()], None);
        assert!(tx02.is_empty());

        let nv01 = scope_notifications_for_user(fixtures.clone(), "staff", "USR04", "NV01", &[], Some("Hoàng Gia Hân"));
        assert_eq!(nv01.iter().map(|n| n.id.as_str()).collect::<Vec<_>>(), vec!["NT01"]);
        assert!(nv01[0].read);

        let nv02 = scope_notifications_for_user(fixtures.clone(), "staff", "USR05", "NV02", &[], Some("Phan Tấn Phát"));
        assert_eq!(nv02.iter().map(|n| n.id.as_str()).collect::<Vec<_>>(), vec!["NT01", "NT12"]);
        assert!(!nv02[0].read);

        let admin = scope_notifications_for_user(fixtures.clone(), "admin", "USR01", "", &[], None);
        assert!(admin.is_empty());

        let guest = scope_notifications_for_user(fixtures, "guest", "", "", &[], None);
        assert!(guest.is_empty());
    }
}
