mod auth;
mod contracts;
mod db;
mod handlers;
mod models;
mod payments;
mod seed;
mod time;

use std::{path::PathBuf, sync::Arc};

use axum::{
    extract::{OriginalUri, Path, Request, State},
    http::{header, HeaderValue, StatusCode},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post},
    Router,
};
use tokio::sync::Mutex;
use tower_http::services::{ServeDir, ServeFile};

use crate::db::AppState;

async fn no_stale_cache_middleware(req: Request, next: Next) -> Response {
    let path = req.uri().path().to_lowercase();
    let is_long_lived_asset = path.starts_with("/assets/images/")
        && (path.ends_with(".glb")
            || path.ends_with(".jpg")
            || path.ends_with(".jpeg")
            || path.ends_with(".webp")
            || path.ends_with(".png")
            || path.ends_with(".avif"));
    let mut resp = next.run(req).await;
    let headers = resp.headers_mut();
    if is_long_lived_asset {
        headers.insert(
            header::CACHE_CONTROL,
            HeaderValue::from_static("public, max-age=3600"),
        );
    } else {
        headers.insert(
            header::CACHE_CONTROL,
            HeaderValue::from_static("no-store, no-cache, must-revalidate"),
        );
        headers.insert(header::PRAGMA, HeaderValue::from_static("no-cache"));
        headers.insert(header::EXPIRES, HeaderValue::from_static("0"));
    }
    resp
}

async fn serve_custom_asset(
    State(state): State<AppState>,
    Path(filename): Path<String>,
    OriginalUri(uri): OriginalUri,
) -> impl IntoResponse {
    if !is_public_asset_filename(&filename) {
        return (StatusCode::BAD_REQUEST, "Invalid asset path").into_response();
    }
    let folder = if uri.path().starts_with("/assets/vendor/") { "vendor" } else { "images" };
    let nested = state.assets_dir.join(folder).join(&filename);
    let path = if nested.is_file() { nested } else { state.assets_dir.join(&filename) };
    match tokio::fs::read(&path).await {
        Ok(bytes) => {
            let lower = filename.to_lowercase();
            let mime = if lower.ends_with(".avif") {
                "image/avif"
            } else if lower.ends_with(".jpg") || lower.ends_with(".jpeg") {
                "image/jpeg"
            } else if lower.ends_with(".png") {
                "image/png"
            } else if lower.ends_with(".webp") {
                "image/webp"
            } else if lower.ends_with(".gif") {
                "image/gif"
            } else if lower.ends_with(".svg") {
                "image/svg+xml"
            } else if lower.ends_with(".glb") {
                "model/gltf-binary"
            } else if lower.ends_with(".gltf") {
                "model/gltf+json"
            } else if lower.ends_with(".js") || lower.ends_with(".mjs") {
                "application/javascript; charset=utf-8"
            } else {
                "application/octet-stream"
            };
            ([(header::CONTENT_TYPE, mime)], bytes).into_response()
        }
        Err(_) => (StatusCode::NOT_FOUND, "Asset not found").into_response(),
    }
}

fn is_public_asset_filename(filename: &str) -> bool {
    let lower = filename.to_lowercase();
    !filename.starts_with('.')
        && !filename.contains("..")
        && !filename.contains('/')
        && !filename.contains('\\')
        && [".avif", ".jpg", ".jpeg", ".png", ".svg", ".webp", ".gif", ".glb", ".gltf", ".bin", ".js", ".mjs"]
            .iter().any(|extension| lower.ends_with(extension))
}

fn frontend_routes<S: Clone + Send + Sync + 'static>(static_dir: &PathBuf) -> Router<S> {
    let index_file = static_dir.join("index.html");
    let login_file = static_dir.join("login.html");
    let signup_file = static_dir.join("signup.html");
    let dashboard_file = static_dir.join("dashboard.html");
    let admin_file = static_dir.join("admin.html");
    let ops_file = static_dir.join("ops.html");

    Router::new()
        .route_service("/", ServeFile::new(index_file.clone()))
        .route_service("/index.html", ServeFile::new(index_file.clone()))
        .route_service("/login.html", ServeFile::new(static_dir.join("login.html")))
        .route_service("/signup.html", ServeFile::new(static_dir.join("signup.html")))
        .route_service("/dashboard.html", ServeFile::new(static_dir.join("dashboard.html")))
        .route_service("/admin.html", ServeFile::new(static_dir.join("admin.html")))
        .route_service("/ops.html", ServeFile::new(static_dir.join("ops.html")))
        .route_service("/payment", ServeFile::new(static_dir.join("payment.html")))
        .route_service("/payment/", ServeFile::new(static_dir.join("payment.html")))
        .route_service("/payment.html", ServeFile::new(static_dir.join("payment.html")))
        .route_service("/payment/:id", ServeFile::new(static_dir.join("payment.html")))
        .route_service("/payment/:id/", ServeFile::new(static_dir.join("payment.html")))
        .route_service("/login", ServeFile::new(login_file))
        .route_service("/signup", ServeFile::new(signup_file))
        .route_service("/dashboard", ServeFile::new(dashboard_file))
        .route_service("/dashboard/admin", ServeFile::new(admin_file))
        .route_service("/dashboard/manager", ServeFile::new(ops_file.clone()))
        .route_service("/dashboard/staff", ServeFile::new(ops_file.clone()))
        .route_service("/dashboard/tech", ServeFile::new(ops_file.clone()))
        .route_service("/dashboard/driver", ServeFile::new(ops_file.clone()))
        .route_service("/dashboard/ops", ServeFile::new(ops_file.clone()))
        .route_service("/dashboard/:sub", ServeFile::new(ops_file))
        .nest_service("/js", ServeDir::new(static_dir.join("js")))
        .nest_service("/css", ServeDir::new(static_dir.join("css")))
        .fallback(|| async { StatusCode::NOT_FOUND })
}

fn parse_bool_setting(name: &str, value: Option<&str>) -> Result<bool, String> {
    match value {
        None | Some("false") => Ok(false),
        Some("true") => Ok(true),
        Some(_) => Err(format!("{name} must be true or false")),
    }
}

fn bool_setting(name: &str) -> bool {
    let value = std::env::var(name).ok();
    parse_bool_setting(name, value.as_deref()).unwrap_or_else(|message| panic!("{message}"))
}

#[tokio::main]
async fn main() {
    let args: Vec<String> = std::env::args().collect();
    let mut static_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent().expect("backend must be inside the project directory").to_path_buf();
    let mut assets_override: Option<PathBuf> = None;

    let mut i = 1;
    while i < args.len() {
        if args[i] == "--static-dir" && i + 1 < args.len() {
            static_dir = PathBuf::from(&args[i + 1]);
            i += 2;
        } else if args[i] == "--assets-dir" && i + 1 < args.len() {
            assets_override = Some(PathBuf::from(&args[i + 1]));
            i += 2;
        } else {
            i += 1;
        }
    }

    let assets_dir = assets_override.unwrap_or_else(|| static_dir.join("assets"));

    let env_path = static_dir.join("backend").join(".env");
    if env_path.exists() {
        let _ = dotenvy::from_path(&env_path);
    } else {
        let _ = dotenvy::dotenv();
    }

    let mongo_uri = std::env::var("MONGODB_URI")
        .expect("MONGODB_URI must be set in the environment or backend/.env");
    let db_name = std::env::var("MONGODB_DB").unwrap_or_else(|_| "rcms_db".into());
    let jwt_secret = std::env::var("JWT_SECRET")
        .expect("JWT_SECRET must be set in the environment or backend/.env");
    assert!(jwt_secret.trim().len() >= 32, "JWT_SECRET must contain at least 32 bytes");
    let cookie_secure = bool_setting("COOKIE_SECURE");
    let seed_demo_data = bool_setting("SEED_DEMO_DATA");
    let port: u16 = std::env::var("PORT")
        .unwrap_or_else(|_| "8080".into())
        .parse()
        .expect("PORT must be a valid TCP port number");

    println!("[RCMS] Connecting to MongoDB Atlas ({db_name})...");
    let (client, db) = db::connect_mongo(&mongo_uri, &db_name)
        .await
        .expect("Could not connect to MongoDB Atlas");
    println!("[RCMS] MongoDB Atlas ping OK.");

    let state = AppState {
        client,
        db,
        jwt_secret,
        cookie_secure,
        seed_demo_data,
        booking_lock: Arc::new(Mutex::new(())),
        static_dir: static_dir.clone(),
        assets_dir,
    };

    seed::seed_if_empty(&state)
        .await
        .expect("Failed seeding initial RCMS data");
    db::ensure_indexes(&state)
        .await
        .expect("Failed creating indexes");
    println!("[RCMS] Startup checks completed (demo seeding enabled: {seed_demo_data}).");
    tokio::spawn(handlers::run_scheduler(state.clone()));


    let app = Router::new()
        .route("/api/health", get(handlers::health))
        .route("/api/auth/login", post(handlers::auth_login))
        .route("/api/auth/register", post(handlers::auth_register))
        .route("/api/auth/logout", post(handlers::auth_logout))
        .route("/api/auth/me", get(handlers::auth_me))
        .route("/api/auth/change-password", post(handlers::change_password))
        .route("/api/bootstrap", get(handlers::bootstrap))
        .route("/api/schema/relationships", get(handlers::schema_relationships))
        .route("/api/schema/compass-model", get(handlers::download_compass_model))
        .route("/api/notifications/read", post(handlers::mark_notifications_read))
        .route("/api/cars", post(handlers::upsert_or_delete_car))
        .route("/api/car-types", post(handlers::upsert_or_delete_car_type))
        .route("/api/maintenance/complete", post(handlers::complete_maintenance))
        .route("/api/customers/profile", post(handlers::upsert_customer_profile))
        .route("/api/customers/lookup", get(handlers::lookup_customer))
        .route("/api/violations/fine", post(handlers::record_fine))
        .route("/api/drivers", post(handlers::upsert_driver))
        .route("/api/drivers/assign", post(handlers::assign_driver))
        .route("/api/drivers/respond", post(handlers::driver_respond))
        .route("/api/drivers/payroll", post(handlers::driver_payroll))
        .route("/api/staff", post(handlers::upsert_staff))
        .route("/api/shifts", post(handlers::assign_shift))
        .route("/api/attendance", post(handlers::record_attendance))
        .route("/api/lateness/resolve", post(handlers::resolve_lateness))
        .route("/api/staff/payroll", post(handlers::staff_payroll))
        .route("/api/bookings", post(handlers::submit_booking))
        .route("/api/bookings/cancel", post(handlers::cancel_booking_customer))
        .route("/api/bookings/refund", post(handlers::store_refund_booking))
        .route("/api/contracts", post(handlers::create_contract))
        .route("/api/contracts/:id/review", get(contracts::review))
        .route("/api/contracts/:id/accept", post(contracts::accept))
        .route("/api/contracts/handover", post(handlers::handover_car))
        .route("/api/contracts/return", post(handlers::return_car))
        .route("/api/payments/requests", post(payments::create))
        .route("/api/payments/pending", get(payments::pending))
        .route("/api/payments/mine", get(payments::mine))
        .route("/api/payments/:id/submitted", post(payments::submitted))
        .route("/api/payments/:id/confirm", post(payments::confirm))
        .route("/api/payments/:id/reject", post(payments::reject))
        .route("/api/payments/:id/cancel", post(payments::cancel))
        .route("/api/payments/:id", get(payments::get))
        .route("/api/payments/cash", post(handlers::pay_cash))
        .route("/api/payments/online", post(handlers::pay_online))
        .route("/api/parking", post(handlers::update_parking))
        .route("/api/reports", post(handlers::compute_reports))
        .route("/api/batch/:job", post(handlers::run_batch))
        .route("/api/admin/users", post(handlers::admin_users))
        .route("/api/admin/reseed", post(handlers::admin_reseed))
        .route("/assets/images/:filename", get(serve_custom_asset))
        .route("/assets/vendor/:filename", get(serve_custom_asset))
        .merge(frontend_routes(&static_dir))
        .layer(middleware::from_fn(no_stale_cache_middleware))
        .with_state(state);

    let addr = format!("0.0.0.0:{port}");
    println!("[RCMS] Server listening on http://{addr}");
    let listener = tokio::net::TcpListener::bind(&addr)
        .await
        .expect("Failed binding HTTP port");
    axum::serve(listener, app).await.expect("Axum serve failed");
}

#[cfg(test)]
mod tests {
    use super::is_public_asset_filename;

    #[test]
    fn deployment_flags_require_explicit_opt_in() {
        for name in ["COOKIE_SECURE", "SEED_DEMO_DATA"] {
            assert!(!super::parse_bool_setting(name, None).unwrap());
            assert!(!super::parse_bool_setting(name, Some("false")).unwrap());
            assert!(super::parse_bool_setting(name, Some("true")).unwrap());
            assert!(super::parse_bool_setting(name, Some("yes")).is_err());
        }
    }

    #[tokio::test]
    async fn payment_routes_serve_payment_page_without_home_redirect() {
        use axum::{body::{to_bytes, Body}, http::{header, Request, StatusCode}};
        use tower::ServiceExt;
        let root = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..");
        for path in ["/payment", "/payment/", "/payment.html", "/payment?id=PAY-TEST", "/payment/PAY-TEST", "/payment/PAY-TEST/"] {
            let app = super::frontend_routes::<()>(&root);
            let response = app.oneshot(Request::builder().uri(path).body(Body::empty()).unwrap()).await.unwrap();
            assert_eq!(response.status(), StatusCode::OK, "{path}");
            assert!(response.headers().get(header::LOCATION).is_none(), "{path}");
            let body = to_bytes(response.into_body(), 1024 * 1024).await.unwrap();
            let html = std::str::from_utf8(&body).unwrap();
            assert!(html.contains("id=\"payment-root\""), "{path}");
            assert!(html.contains("/js/payment.js"), "{path}");
            assert!(!html.contains("class=\"page-home\""), "{path}");
        }
    }

    #[tokio::test]
    async fn frontend_routes_reject_private_project_paths() {
        use axum::{body::Body, http::{Request, StatusCode}};
        use tower::ServiceExt;
        let root = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..");
        for path in ["/backend/.env", "/backend/src/main.rs", "/docs-web/test.pdf", "/deliverables/export.sql", "/server.py", "/js/../backend/.env"] {
            let app = super::frontend_routes::<()>(&root);
            let response = app.oneshot(Request::builder().uri(path).body(Body::empty()).unwrap()).await.unwrap();
            assert_eq!(response.status(), StatusCode::NOT_FOUND, "{path}");
        }
    }

    #[test]
    fn custom_assets_reject_secrets_and_traversal() {
        for name in [".env", "../backend/.env", "..\\backend\\.env", "Cargo.toml", "notes.pdf"] {
            assert!(!is_public_asset_filename(name), "{name}");
        }
        for name in ["car.jpg", "model.glb", "three.module.js"] {
            assert!(is_public_asset_filename(name), "{name}");
        }
    }
}
