use argon2::{
    password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
    Argon2,
};
use axum::{
    extract::FromRequestParts,
    http::{header, request::Parts, StatusCode},
    Json,
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use hmac::{Hmac, Mac};
use mongodb::bson::doc;
use rand_core::OsRng;
use serde::{Deserialize, Serialize};
use sha2::Sha256;

use crate::db::AppState;
use crate::models::UserAccount;

type HmacSha256 = Hmac<Sha256>;

pub const COOKIE_NAME: &str = "rcms_token";

pub fn session_cookie(token: &str, max_age: u32, secure: bool) -> String {
    let secure_attribute = if secure { "; Secure" } else { "" };
    format!("{COOKIE_NAME}={token}; HttpOnly; Path=/; SameSite=Lax; Max-Age={max_age}{secure_attribute}")
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Claims {
    pub sub: String,
    pub email: String,
    pub role: String,
    #[serde(default)]
    pub account_group: String,
    pub linked_entity_id: String,
    pub ho_ten: String,
    pub exp: i64,
}

pub fn normalize_email(email: &str) -> String {
    email.trim().to_lowercase()
}

pub fn is_internal_role(role: &str) -> bool {
    matches!(role, "admin" | "manager" | "staff" | "tech" | "driver")
}

pub fn account_group_for_role(role: &str) -> String {
    if role == "customer" {
        "customer".into()
    } else {
        "internal".into()
    }
}

pub fn validate_role_email_domain(role: &str, email: &str) -> Result<(), &'static str> {
    let clean = normalize_email(email);
    if clean.contains(' ') || clean.matches('@').count() != 1 {
        return Err("Định dạng email không hợp lệ.");
    }
    if role == "customer" {
        if clean.ends_with("@gmail.com") && clean.len() > "@gmail.com".len() {
            Ok(())
        } else {
            Err("Tài khoản khách hàng bắt buộc sử dụng email @gmail.com.")
        }
    } else if is_internal_role(role) {
        if clean.ends_with("@rcms.com") && clean.len() > "@rcms.com".len() {
            Ok(())
        } else {
            Err("Tài khoản nội bộ bắt buộc sử dụng email @rcms.com.")
        }
    } else {
        Err("Vai trò tài khoản không hợp lệ.")
    }
}

pub fn hash_password(password: &str) -> Result<String, String> {
    let salt = SaltString::generate(&mut OsRng);
    let argon2 = Argon2::default();
    argon2
        .hash_password(password.as_bytes(), &salt)
        .map(|h| h.to_string())
        .map_err(|e| format!("Hash error: {e}"))
}

pub fn verify_password(password: &str, hash: &str) -> bool {
    let parsed = match PasswordHash::new(hash) {
        Ok(p) => p,
        Err(_) => return false,
    };
    Argon2::default()
        .verify_password(password.as_bytes(), &parsed)
        .is_ok()
}

pub fn sign_jwt(claims: &Claims, secret: &str) -> Result<String, String> {
    let header_b64 = URL_SAFE_NO_PAD.encode(r#"{"alg":"HS256","typ":"JWT"}"#);
    let payload_json = serde_json::to_string(claims).map_err(|e| e.to_string())?;
    let payload_b64 = URL_SAFE_NO_PAD.encode(payload_json.as_bytes());
    let signing_input = format!("{header_b64}.{payload_b64}");

    let mut mac =
        HmacSha256::new_from_slice(secret.as_bytes()).map_err(|e| format!("JWT key err: {e}"))?;
    mac.update(signing_input.as_bytes());
    let sig_b64 = URL_SAFE_NO_PAD.encode(mac.finalize().into_bytes());
    Ok(format!("{signing_input}.{sig_b64}"))
}

pub fn verify_jwt(token: &str, secret: &str) -> Option<Claims> {
    let parts: Vec<&str> = token.split('.').collect();
    if parts.len() != 3 {
        return None;
    }
    let signing_input = format!("{}.{}", parts[0], parts[1]);
    let sig_bytes = URL_SAFE_NO_PAD.decode(parts[2]).ok()?;

    let mut mac = HmacSha256::new_from_slice(secret.as_bytes()).ok()?;
    mac.update(signing_input.as_bytes());
    mac.verify_slice(&sig_bytes).ok()?;

    let payload_bytes = URL_SAFE_NO_PAD.decode(parts[1]).ok()?;
    let mut claims: Claims = serde_json::from_slice(&payload_bytes).ok()?;
    claims.email = normalize_email(&claims.email);
    if claims.account_group.is_empty() {
        claims.account_group = account_group_for_role(&claims.role);
    }
    let now = chrono::Utc::now().timestamp();
    if claims.exp < now {
        return None;
    }
    Some(claims)
}

#[derive(Debug, Clone)]
pub struct AuthUser(pub Option<Claims>);

#[axum::async_trait]
impl FromRequestParts<AppState> for AuthUser {
    type Rejection = (StatusCode, Json<serde_json::Value>);

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let mut token_opt: Option<String> = None;

        if let Some(auth_hdr) = parts.headers.get(header::AUTHORIZATION) {
            if let Ok(s) = auth_hdr.to_str() {
                if let Some(stripped) = s.strip_prefix("Bearer ") {
                    token_opt = Some(stripped.trim().to_string());
                }
            }
        }

        if token_opt.is_none() {
            if let Some(cookie_hdr) = parts.headers.get(header::COOKIE) {
                if let Ok(cookie_str) = cookie_hdr.to_str() {
                    for part in cookie_str.split(';') {
                        let kv = part.trim();
                        if let Some(val) = kv.strip_prefix(&format!("{COOKIE_NAME}=")) {
                            if !val.is_empty() {
                                token_opt = Some(val.to_string());
                                break;
                            }
                        }
                    }
                }
            }
        }

        let claims = match token_opt.and_then(|t| verify_jwt(&t, &state.jwt_secret)) {
            Some(claims) => {
                let account = state.col_users().find_one(doc! { "userId": &claims.sub })
                    .await.map_err(|_| (StatusCode::SERVICE_UNAVAILABLE,
                        Json(serde_json::json!({ "ok": false, "reason": "Không thể xác minh trạng thái tài khoản. Vui lòng thử lại." }))))?;
                account.and_then(|account| refresh_account_claims(claims, &account))
            }
            None => None,
        };
        Ok(AuthUser(claims))
    }
}

fn refresh_account_claims(mut claims: Claims, account: &UserAccount) -> Option<Claims> {
    if !account.active || account.user_id != claims.sub {
        return None;
    }
    claims.email = normalize_email(&account.email);
    claims.role = account.role.clone();
    claims.account_group = account_group_for_role(&account.role);
    claims.linked_entity_id = account.linked_entity_id.clone();
    claims.ho_ten = account.ho_ten.clone();
    Some(claims)
}

pub fn require_roles<'a>(
    user: &'a AuthUser,
    allowed: &[&str],
) -> Result<&'a Claims, (StatusCode, Json<serde_json::Value>)> {
    let claims = match &user.0 {
        Some(c) => c,
        None => {
            return Err((
                StatusCode::UNAUTHORIZED,
                Json(serde_json::json!({
                    "ok": false,
                    "reason": "Vui lòng đăng nhập để thực hiện chức năng này."
                })),
            ))
        }
    };
    if claims.role == "admin" || allowed.contains(&claims.role.as_str()) {
        return Ok(claims);
    }
    Err((
        StatusCode::FORBIDDEN,
        Json(serde_json::json!({
            "ok": false,
            "reason": format!("Vai trò '{}' không có quyền thực hiện thao tác này.", claims.role)
        })),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn https_cookie_setting_applies_to_login_and_logout() {
        for (token, max_age) in [("test-token", 86400), ("", 0)] {
            let secure_cookie = session_cookie(token, max_age, true);
            assert!(secure_cookie.ends_with("; Secure"));
            assert!(secure_cookie.contains("; HttpOnly; Path=/; SameSite=Lax;"));
            assert!(!session_cookie(token, max_age, false).contains("; Secure"));
        }
    }

    fn fixtures() -> (Claims, UserAccount) {
        let claims = Claims { sub: "USR1".into(), email: "old@rcms.com".into(), role: "admin".into(),
            account_group: "internal".into(), linked_entity_id: String::new(), ho_ten: "Old".into(), exp: i64::MAX };
        let account = UserAccount { user_id: "USR1".into(), email: "user@gmail.com".into(), password_hash: String::new(),
            ho_ten: "Current".into(), role: "customer".into(), account_group: "customer".into(), linked_entity_id: "KH1".into(), active: true, created_at: String::new() };
        (claims, account)
    }

    #[test]
    fn disabled_account_cannot_reuse_existing_token() {
        let (claims, mut account) = fixtures();
        account.active = false;
        assert!(refresh_account_claims(claims, &account).is_none());
    }

    #[test]
    fn changed_role_and_profile_replace_stale_token_claims() {
        let (claims, account) = fixtures();
        let refreshed = refresh_account_claims(claims, &account).unwrap();
        assert_eq!(refreshed.role, "customer");
        assert_eq!(refreshed.linked_entity_id, "KH1");
        assert_eq!(refreshed.email, "user@gmail.com");
    }
}
