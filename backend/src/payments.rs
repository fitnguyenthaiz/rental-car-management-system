use axum::{extract::{Path, State}, http::StatusCode, Json};
use futures::TryStreamExt;
use mongodb::{bson::{doc, oid::ObjectId}, ClientSession};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use crate::{auth::{require_roles, AuthUser, Claims}, db::AppState,
    models::{BangTinhTien, HoaDon, PhieuDatXe, KhachHang, Xe, LoaiXe}, time::{parse_datetime_ms, vietnam_now}};

type ApiError = (StatusCode, Json<Value>);
pub const PENDING_DEPOSIT: &str = "Chờ thanh toán cọc";
const HOLD_MINUTES: i64 = 30;

fn error(status: StatusCode, reason: &str) -> ApiError {
    (status, Json(json!({"ok":false,"reason":reason})))
}
fn db_error(e: mongodb::error::Error) -> ApiError {
    if e.to_string().contains("E11000") {
        error(StatusCode::CONFLICT, "Mã giao dịch đã được sử dụng hoặc yêu cầu vừa được xử lý. Hãy tải lại trạng thái.")
    } else {
        error(StatusCode::INTERNAL_SERVER_ERROR, "Chưa thể lưu kết quả đối soát. Không xác nhận lại tiền trước khi kiểm tra trạng thái.")
    }
}
fn now() -> String { vietnam_now().to_rfc3339() }
fn staff_role(role: &str) -> bool { matches!(role, "staff" | "manager" | "admin") }
fn can_view(claims: &Claims, customer_id: &str) -> bool {
    staff_role(&claims.role) || (claims.role == "customer" && !claims.linked_entity_id.is_empty() && claims.linked_entity_id == customer_id)
}
fn normal_reference(reference: &str) -> Result<String, ApiError> {
    let value = reference.trim().to_ascii_uppercase();
    if !(6..=100).contains(&value.len()) || !value.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b,b'-'|b'_'|b'.'|b'/')) {
        return Err(error(StatusCode::BAD_REQUEST, "Nhập mã giao dịch ngân hàng 6-100 ký tự chữ/số, không phải ảnh chụp hoặc mật khẩu."));
    }
    Ok(value)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all="camelCase")]
pub struct PaymentLine {
    pub label: String,
    pub amount: i64,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all="camelCase")]
pub struct PaymentRequest {
    pub id: String,
    pub kind: String,
    pub reference_id: String,
    pub customer_id: String,
    pub customer_name: String,
    pub car_name: String,
    pub license_plate: String,
    pub rental_start: String,
    pub rental_end: String,
    pub line_items: Vec<PaymentLine>,
    pub total_amount: i64,
    pub deposit_applied: i64,
    pub amount: i64,
    pub status: String,
    pub transfer_content: String,
    pub created_at: String,
    pub expires_at: String,
    pub submitted_at: String,
    pub confirmed_at: String,
    pub confirmed_by: String,
    #[serde(default)]
    pub review_note: String,
    #[serde(default)]
    pub reviewed_by: String,
    #[serde(default,skip_serializing_if="Option::is_none")]
    pub bank_reference: Option<String>,
    #[serde(default)]
    pub invoice_code: String,
    #[serde(default,skip_serializing_if="Option::is_none")]
    pub booking_draft: Option<PhieuDatXe>,
    #[serde(default,skip_serializing_if="Option::is_none")]
    pub customer_snapshot: Option<KhachHang>,
    #[serde(default,skip_serializing_if="Option::is_none")]
    pub car_snapshot: Option<Xe>,
    #[serde(default,skip_serializing_if="Option::is_none")]
    pub car_type_snapshot: Option<LoaiXe>,
    #[serde(default)]
    pub contract_id: String,
}
pub fn config() -> Value {
    json!({"bankName":"MB","qrImageUrl":"/assets/images/payment-mb-qr.png",
        "mode":"manual_bank_transfer","qrStatic":true,"accountNumberMasked":"***3011",
        "qrNotice":"QR tĩnh do chủ dự án cung cấp, không chứa số tiền hoặc nội dung đơn. Kiểm tra người thụ hưởng trong ứng dụng ngân hàng; nhập đúng số tiền và nội dung bên dưới. Nhân viên đối soát thủ công."})
}
pub fn deposit_request(b:&PhieuDatXe,customer_name:&str,car_name:&str,plate:&str)->PaymentRequest{
    let id=format!("PAY{}",ObjectId::new().to_hex().to_uppercase());
    PaymentRequest {
        transfer_content:format!("RCMS{}",id.trim_start_matches("PAY")),id,kind:"deposit".into(),reference_id:b.ma_dat_xe.clone(),
        customer_id:b.ma_kh.clone(),customer_name:customer_name.into(),car_name:car_name.into(),license_plate:plate.into(),
        rental_start:b.thoi_gian_nhan.clone(),rental_end:b.thoi_gian_tra_du_kien.clone(),
        line_items:vec![PaymentLine{label:"Tiền cọc giữ xe".into(),amount:b.tien_coc}],
        total_amount:b.tien_coc,deposit_applied:0,amount:b.tien_coc,status:"awaiting_transfer".into(),created_at:now(),
        expires_at:(vietnam_now()+chrono::Duration::minutes(HOLD_MINUTES)).to_rfc3339(),submitted_at:String::new(),
        confirmed_at:String::new(),confirmed_by:String::new(),review_note:String::new(),reviewed_by:String::new(),
        bank_reference:None,invoice_code:String::new(),booking_draft:None,customer_snapshot:None,car_snapshot:None,car_type_snapshot:None,contract_id:String::new(),
    }
}
fn payment_response(payment: PaymentRequest, claims: &Claims) -> Json<Value> {
    Json(json!({"ok":true,"paymentUrl":format!("/payment/{}",payment.id),"bookingId":if payment.status=="confirmed" {payment.reference_id.as_str()}else{""},"contractId":payment.contract_id,"payment":payment,
        "canConfirm":staff_role(&claims.role),"paymentConfig":config(),"paymentMode":"manual_bank_transfer"}))
}
// Unpaid drafts reserve capacity without becoming accounting/booking records.
pub async fn pending_drafts(state:&AppState)->Result<Vec<PhieuDatXe>,ApiError>{
    let rows=state.col_payments().find(doc!{"kind":"deposit","status":{"$in":["awaiting_transfer","awaiting_review"]},"bookingDraft":{"$exists":true}})
        .await.map_err(db_error)?.try_collect::<Vec<_>>().await.map_err(db_error)?;
    Ok(rows.into_iter().filter(|p|p.status=="awaiting_review"||parse_datetime_ms(&p.expires_at).unwrap_or(0)>vietnam_now().timestamp_millis()).filter_map(|p|p.booking_draft).collect())
}
pub async fn pending_drafts_in_transaction(state:&AppState,session:&mut ClientSession)->Result<Vec<PhieuDatXe>,ApiError>{
    let mut cursor=state.col_payments().find(doc!{"kind":"deposit","status":{"$in":["awaiting_transfer","awaiting_review"]},"bookingDraft":{"$exists":true}})
        .session(&mut *session).await.map_err(db_error)?;
    let rows:Vec<PaymentRequest>=cursor.stream(&mut *session).try_collect().await.map_err(db_error)?;
    Ok(rows.into_iter().filter(|p|p.status=="awaiting_review"||parse_datetime_ms(&p.expires_at).unwrap_or(0)>vietnam_now().timestamp_millis()).filter_map(|p|p.booking_draft).collect())
}

#[derive(Deserialize)]
#[serde(rename_all="camelCase")]
pub struct CreateRequest {
    pub kind: String,
    pub reference_id: String,
}
pub async fn create(State(state): State<AppState>, auth: AuthUser, Json(req): Json<CreateRequest>) -> Result<Json<Value>, ApiError> {
    let claims = require_roles(&auth, &["customer","staff","manager"])?;
    let _guard=state.booking_lock.lock().await;
    let payment=create_for_reference(&state,claims,&req.kind,&req.reference_id).await?;
    Ok(payment_response(payment,claims))
}

pub async fn create_for_reference(state: &AppState, claims: &Claims, kind: &str, reference: &str) -> Result<PaymentRequest, ApiError> {
    if !matches!(kind,"deposit"|"rental") || reference.len()>100 || reference.trim().is_empty() {
        return Err(error(StatusCode::BAD_REQUEST,"Loại thanh toán hoặc mã đơn không hợp lệ."));
    }
    if let Some(existing)=state.col_payments().find_one(doc!{"kind":kind,"referenceId":reference}).await.map_err(db_error)? {
        if !can_view(claims,&existing.customer_id) {return Err(error(StatusCode::NOT_FOUND,"Không tìm thấy yêu cầu thanh toán."));}
        return Ok(existing);
    }
    let (customer_id,car_id,start,end,lines,total,deposit)=if kind=="deposit" {
        let b=state.col_d8().find_one(doc!{"maDatXe":reference}).await.map_err(db_error)?
            .ok_or_else(||error(StatusCode::NOT_FOUND,"Không tìm thấy phiếu đặt xe."))?;
        if !can_view(claims,&b.ma_kh) {return Err(error(StatusCode::NOT_FOUND,"Không tìm thấy phiếu đặt xe."));}
        if b.trang_thai != PENDING_DEPOSIT || !b.ma_giao_dich_coc.is_empty() {
            return Err(error(StatusCode::CONFLICT,"Phiếu này đã xác nhận cọc hoặc không còn chờ thanh toán. Không chuyển tiền lần nữa."));
        }
        let lines=vec![PaymentLine{label:"Tiền cọc giữ xe".into(),amount:b.tien_coc}];
        (b.ma_kh,b.ma_xe,b.thoi_gian_nhan,b.thoi_gian_tra_du_kien,lines,b.tien_coc,0)
    } else {
        let h=state.col_d9().find_one(doc!{"maHD":reference}).await.map_err(db_error)?
            .ok_or_else(||error(StatusCode::NOT_FOUND,"Không tìm thấy hợp đồng."))?;
        if !can_view(claims,&h.ma_kh) {return Err(error(StatusCode::NOT_FOUND,"Không tìm thấy hợp đồng."));}
        if h.trang_thai!="Đã trả xe" {return Err(error(StatusCode::CONFLICT,"Chỉ tạo thanh toán sau khi trả xe và chưa thanh toán."));}
        let b=h.bang_tinh_tien.ok_or_else(||error(StatusCode::CONFLICT,"Hợp đồng chưa có bảng tính tiền."))?;
        let lines=bill_lines(&b);
        if lines.iter().map(|l|l.amount).sum::<i64>()!=b.tong_tien || b.so_tien_phai_tra != b.tong_tien-b.tien_coc_da_tru {
            return Err(error(StatusCode::CONFLICT,"Bảng tính tiền cần nhân viên kiểm tra lại trước khi thanh toán."));
        }
        (h.ma_kh,h.ma_xe,h.thoi_gian_giao,h.thoi_gian_tra,lines,b.tong_tien,b.tien_coc_da_tru)
    };
    let amount=total-deposit;
    if amount<=0 {return Err(error(StatusCode::BAD_REQUEST,"Không còn khoản dương cần chuyển khoản. Liên hệ nhân viên để chốt hóa đơn hoặc hoàn phần dư."));}
    let customer=state.col_d4().find_one(doc!{"maKH":&customer_id}).await.map_err(db_error)?
        .ok_or_else(||error(StatusCode::NOT_FOUND,"Không tìm thấy hồ sơ khách hàng."))?;
    let car=state.col_d2().find_one(doc!{"maXe":&car_id}).await.map_err(db_error)?
        .ok_or_else(||error(StatusCode::NOT_FOUND,"Không tìm thấy xe thuê."))?;
    let car_type=state.col_d1().find_one(doc!{"maLoaiXe":&car.ma_loai_xe}).await.map_err(db_error)?;
    let id=format!("PAY{}",ObjectId::new().to_hex().to_uppercase());
    let payment=PaymentRequest {
        transfer_content:format!("RCMS{}",id.trim_start_matches("PAY")),id,kind:kind.into(),reference_id:reference.into(),
        customer_id,customer_name:customer.ho_ten,car_name:car_type.map(|t|t.ten_loai_xe).unwrap_or(car.ma_loai_xe),
        license_plate:car.bien_so,rental_start:start,rental_end:end,line_items:lines,total_amount:total,
        deposit_applied:deposit,amount,status:"awaiting_transfer".into(),created_at:now(),
        expires_at:if kind=="deposit" {(vietnam_now()+chrono::Duration::minutes(HOLD_MINUTES)).to_rfc3339()}else{String::new()},
        submitted_at:String::new(),confirmed_at:String::new(),confirmed_by:String::new(),review_note:String::new(),reviewed_by:String::new(),bank_reference:None,invoice_code:String::new(),booking_draft:None,customer_snapshot:None,car_snapshot:None,car_type_snapshot:None,contract_id:String::new(),
    };
    match state.col_payments().insert_one(&payment).await {
        Ok(_)=>Ok(payment),
        Err(e)=>{
            if let Some(existing)=state.col_payments().find_one(doc!{"kind":kind,"referenceId":reference}).await.map_err(db_error)? {
                if can_view(claims,&existing.customer_id) {return Ok(existing);}
            }
            Err(db_error(e))
        }
    }
}
fn bill_lines(b: &BangTinhTien) -> Vec<PaymentLine> {
    [
        ("Tiền thuê xe",b.tien_thue),("Phụ thu uy tín",b.phu_thu_uy_tin),("Giảm giá",-b.giam_gia),
        ("Phí tài xế",b.phi_tai_xe),("Phụ phí trả trễ",b.phu_phi_tre_gio),
        ("Phụ phí hư hỏng",b.phu_phi_hu_hong),("Phụ phí nhiên liệu",b.phu_phi_nhien_lieu),
    ].into_iter().filter(|(_,amount)|*amount!=0).map(|(label,amount)|PaymentLine{label:label.into(),amount}).collect()
}
async fn read_payment(state: &AppState,id: &str,claims: &Claims) -> Result<PaymentRequest,ApiError> {
    let p=state.col_payments().find_one(doc!{"id":id}).await.map_err(db_error)?
        .ok_or_else(||error(StatusCode::NOT_FOUND,"Không tìm thấy yêu cầu thanh toán."))?;
    if !can_view(claims,&p.customer_id) {return Err(error(StatusCode::NOT_FOUND,"Không tìm thấy yêu cầu thanh toán."));}
    Ok(p)
}
pub async fn get(State(state): State<AppState>,auth: AuthUser,Path(id): Path<String>) -> Result<Json<Value>,ApiError> {
    let claims=require_roles(&auth,&["customer","staff","manager"])?;
    expire_unpaid(&state).await?;
    Ok(payment_response(read_payment(&state,&id,claims).await?,claims))
}
pub async fn pending(State(state): State<AppState>,auth: AuthUser) -> Result<Json<Value>,ApiError> {
    require_roles(&auth,&["staff","manager"])?;
    let has_expired = state.col_payments()
        .find_one(doc!{"kind":"deposit","status":"awaiting_transfer","expiresAt":{"$lte":now()}})
        .await.map_err(db_error)?.is_some();
    if has_expired {
        expire_unpaid(&state).await?;
    }
    let rows=state.col_payments().find(doc!{"status":{"$in":["awaiting_transfer","awaiting_review"]}})
        .sort(doc!{"createdAt":-1}).limit(200).await.map_err(db_error)?
        .try_collect::<Vec<_>>().await.map_err(db_error)?;
    let summary_rows: Vec<Value> = rows.into_iter().map(|p| json!({
        "id": p.id,
        "kind": p.kind,
        "referenceId": p.reference_id,
        "customerId": p.customer_id,
        "customerName": p.customer_name,
        "carName": p.car_name,
        "licensePlate": p.license_plate,
        "rentalStart": p.rental_start,
        "rentalEnd": p.rental_end,
        "amount": p.amount,
        "status": p.status,
        "createdAt": p.created_at,
        "submittedAt": p.submitted_at,
        "expiresAt": p.expires_at
    })).collect();
    Ok(Json(json!({"ok":true,"payments":summary_rows,"paymentConfig":config()})))
}
pub async fn mine(State(state):State<AppState>,auth:AuthUser)->Result<Json<Value>,ApiError>{
    let claims=require_roles(&auth,&["customer"])?;
    if claims.linked_entity_id.is_empty(){return Err(error(StatusCode::NOT_FOUND,"Chưa có hồ sơ khách hàng."));}
    expire_unpaid(&state).await?;
    let rows=state.col_payments().find(doc!{"kind":"deposit","customerId":&claims.linked_entity_id,"status":{"$in":["awaiting_transfer","awaiting_review"]}})
        .sort(doc!{"createdAt":-1}).limit(100).await.map_err(db_error)?.try_collect::<Vec<_>>().await.map_err(db_error)?;
    let rows:Vec<Value>=rows.into_iter().map(|p|json!({"id":p.id,"kind":p.kind,"referenceId":p.reference_id,"carName":p.car_name,"licensePlate":p.license_plate,"rentalStart":p.rental_start,"rentalEnd":p.rental_end,"amount":p.amount,"status":p.status,"expiresAt":p.expires_at,"createdAt":p.created_at,"paymentUrl":format!("/payment/{}",p.id)})).collect();
    Ok(Json(json!({"ok":true,"payments":rows,"paymentConfig":config()})))
}
pub async fn submitted(State(state): State<AppState>,auth: AuthUser,Path(id): Path<String>) -> Result<Json<Value>,ApiError> {
    let claims=require_roles(&auth,&["customer"])?;
    let _guard=state.booking_lock.lock().await;
    expire_unpaid_locked(&state).await?;
    let p=read_payment(&state,&id,claims).await?;
    if p.status=="confirmed" || p.status=="awaiting_review" {return Ok(payment_response(p,claims));}
    if p.status!="awaiting_transfer" {return Err(error(StatusCode::CONFLICT,"Yêu cầu đã đóng. Nếu đã chuyển tiền, liên hệ nhân viên kèm mã đơn để đối soát."));}
    state.col_payments().update_one(doc!{"id":&id,"status":"awaiting_transfer"},doc!{"$set":{"status":"awaiting_review","submittedAt":now()}}).await.map_err(db_error)?;
    crate::handlers::push_notif_to(&state, "Nhân viên quầy", "staff", "", &format!("Yêu cầu đối soát {}", p.reference_id), &format!("Khách hàng {} vừa báo đã chuyển khoản {}₫ ({}).", p.customer_name, p.amount, p.transfer_content)).await;
    Ok(payment_response(read_payment(&state,&id,claims).await?,claims))
}
#[derive(Deserialize)]
#[serde(rename_all="camelCase")]
pub struct ConfirmRequest { pub bank_reference: String, pub amount_received: i64 }
#[derive(Deserialize)]
pub struct RejectRequest { pub reason: String }
pub async fn reject(State(state):State<AppState>,auth:AuthUser,Path(id):Path<String>,Json(req):Json<RejectRequest>)->Result<Json<Value>,ApiError>{
    let claims=require_roles(&auth,&["staff","manager"])?;
    let reason=req.reason.trim();
    if !(10..=500).contains(&reason.chars().count()) || reason.chars().any(char::is_control) {
        return Err(error(StatusCode::BAD_REQUEST,"Nhập lý do đối soát 10-500 ký tự, không có ký tự điều khiển."));
    }
    let _guard=state.booking_lock.lock().await;
    let p=read_payment(&state,&id,claims).await?;
    if p.status!="awaiting_review" {return Err(error(StatusCode::CONFLICT,"Chỉ trả lại yêu cầu đang chờ đối soát; không sửa yêu cầu đã xác nhận."));}
    let expires=if p.kind=="deposit"{(vietnam_now()+chrono::Duration::minutes(HOLD_MINUTES)).to_rfc3339()}else{String::new()};
    let r=state.col_payments().update_one(doc!{"id":&id,"status":"awaiting_review"},
        doc!{"$set":{"status":"awaiting_transfer","reviewNote":reason,"reviewedBy":&claims.sub,"expiresAt":expires}})
        .await.map_err(db_error)?;
    if r.modified_count!=1 {return Err(error(StatusCode::CONFLICT,"Yêu cầu vừa được xử lý, hãy tải lại."));}
    crate::handlers::push_notif_to(&state, "Khách hàng", "customer", &p.customer_id, &format!("Cần kiểm tra lại thanh toán {}", p.reference_id), reason).await;
    Ok(payment_response(read_payment(&state,&id,claims).await?,claims))
}
pub async fn confirm(State(state): State<AppState>,auth: AuthUser,Path(id): Path<String>,Json(req): Json<ConfirmRequest>) -> Result<Json<Value>,ApiError> {
    let claims=require_roles(&auth,&["staff","manager"])?;
    let bank_ref=normal_reference(&req.bank_reference)?;
    let _guard=state.booking_lock.lock().await;
    expire_unpaid_locked(&state).await?;
    let p=read_payment(&state,&id,claims).await?;
    if p.status=="confirmed" {
        if p.bank_reference.as_deref()==Some(&bank_ref) && req.amount_received==p.amount {return Ok(payment_response(p,claims));}
        return Err(error(StatusCode::CONFLICT,"Yêu cầu đã xác nhận, không thể ghi nhận lần nữa bằng giao dịch khác."));
    }
    if !matches!(p.status.as_str(),"awaiting_transfer"|"awaiting_review") || req.amount_received!=p.amount {
        return Err(error(StatusCode::BAD_REQUEST,"Yêu cầu không còn mở hoặc số tiền thực nhận không đúng số tiền cần thanh toán."));
    }
    let mut session=state.client.start_session().await.map_err(db_error)?;
    session.start_transaction().await.map_err(db_error)?;
    let result=confirm_in_transaction(&state,claims,&p,&bank_ref,&mut session).await;
    if let Err(e)=result {let _=session.abort_transaction().await;return Err(e);}
    // Unknown commit results are not reported as success. A repeated call reads the
    // confirmed request and is safe when the same bank reference was already used.
    session.commit_transaction().await.map_err(db_error)?;
    crate::handlers::push_notif_to(&state, "Khách hàng", "customer", &p.customer_id, &format!("Đã xác nhận chuyển khoản {}", p.reference_id), &format!("Cửa hàng đã đối soát thành công khoản chuyển {}₫.", p.amount)).await;
    Ok(payment_response(read_payment(&state,&id,claims).await?,claims))
}
async fn confirm_in_transaction(state:&AppState,claims:&Claims,p:&PaymentRequest,bank_ref:&str,session:&mut ClientSession)->Result<(),ApiError>{
    let stamp=now();
    let claimed=state.col_payments().update_one(doc!{"id":&p.id,"status":{"$in":["awaiting_transfer","awaiting_review"]}},
        doc!{"$set":{"status":"confirmed","confirmedAt":&stamp,"confirmedBy":&claims.sub,"bankReference":bank_ref}})
        .session(&mut *session).await.map_err(db_error)?;
    if claimed.modified_count!=1 {return Err(error(StatusCode::CONFLICT,"Yêu cầu vừa được xử lý. Hãy tải lại trạng thái."));}
    if p.kind=="deposit" {
        // Serialize against new reservations and cancellations across instances.
        state.db.collection::<mongodb::bson::Document>("d11_bai_do").update_one(doc!{},doc!{"$inc":{"bookingVersion":1_i64}}).session(&mut *session).await.map_err(db_error)?;
        let existing=state.col_d8().find_one(doc!{"maDatXe":&p.reference_id}).session(&mut *session).await.map_err(db_error)?;
        let mut b=match (&p.booking_draft,existing){
            (Some(draft),None)=>draft.clone(),
            (None,Some(legacy))=>legacy,
            _=>return Err(error(StatusCode::CONFLICT,"Phiếu giữ xe đã thay đổi hoặc bị trùng. Nhân viên cần kiểm tra trước khi xác nhận tiền.")),
        };
        if b.trang_thai!=PENDING_DEPOSIT || b.tien_coc!=p.amount || !b.ma_giao_dich_coc.is_empty() {
            return Err(error(StatusCode::CONFLICT,"Phiếu đặt không còn chờ cọc hoặc số tiền đã thay đổi. Cần kiểm tra giao dịch trước khi xử lý."));
        }
        // Late reconciliation records the actual receipt without instant forfeiture.
        b.trang_thai="Đã xác nhận".into();b.ma_giao_dich_coc=bank_ref.into();b.thoi_diem_coc=stamp.clone();b.hinh_thuc_truc_tuyen="Chuyển khoản MB - đối soát thủ công".into();
        if p.booking_draft.is_some(){state.col_d8().insert_one(&b).session(&mut *session).await.map_err(db_error)?;}
        else{state.col_d8().update_one(doc!{"maDatXe":&p.reference_id,"trangThai":PENDING_DEPOSIT},doc!{"$set":{"trangThai":"Đã xác nhận","maGiaoDichCoc":bank_ref,"thoiDiemCoc":&stamp,"hinhThucTrucTuyen":&b.hinh_thuc_truc_tuyen}}).session(&mut *session).await.map_err(db_error)?;}
        let contract_id=crate::contracts::insert_pending(state,claims,&b,p,session).await?;
        state.col_payments().update_one(doc!{"id":&p.id},doc!{"$set":{"contractId":contract_id},"$unset":{"bookingDraft":""}}).session(&mut *session).await.map_err(db_error)?;
    } else {
        let h=state.col_d9().find_one(doc!{"maHD":&p.reference_id}).session(&mut *session).await.map_err(db_error)?
            .ok_or_else(||error(StatusCode::CONFLICT,"Hợp đồng không còn tồn tại."))?;
        if h.trang_thai!="Đã trả xe" {return Err(error(StatusCode::CONFLICT,"Hợp đồng đã thanh toán hoặc chưa trả xe."));}
        let b=h.bang_tinh_tien.ok_or_else(||error(StatusCode::CONFLICT,"Chưa có bảng tính tiền."))?;
        if b.so_tien_phai_tra!=p.amount || b.tong_tien!=p.total_amount || b.tien_coc_da_tru!=p.deposit_applied {
            return Err(error(StatusCode::CONFLICT,"Bảng tính tiền đã thay đổi, không thể xác nhận yêu cầu cũ."));
        }
        let invoice_code=format!("INV-{}",p.id.trim_start_matches("PAY"));
        let inv=HoaDon{ma_hoa_don:invoice_code.clone(),ma_hd:b.ma_hd.clone(),ma_kh:b.ma_kh.clone(),ma_xe:b.ma_xe.clone(),
            ngay_lap:vietnam_now().format("%Y-%m-%d").to_string(),thoi_gian_thue_thuc_te:b.thoi_gian_thue_thuc_te,
            so_ngay_thue:b.so_ngay_thue,tien_thue:b.tien_thue,phu_thu_uy_tin:b.phu_thu_uy_tin,giam_gia:b.giam_gia,
            phi_tai_xe:b.phi_tai_xe,phu_phi_tre_gio:b.phu_phi_tre_gio,phu_phi_hu_hong:b.phu_phi_hu_hong,
            phu_phi_nhien_lieu:b.phu_phi_nhien_lieu,tong_tien:b.tong_tien,tien_coc_da_tru:b.tien_coc_da_tru,
            so_tien_thanh_toan:b.so_tien_phai_tra,hinh_thuc_thanh_toan:"Chuyển khoản MB - đối soát thủ công".into(),
            ma_giao_dich:bank_ref.into(),ma_nv_thu:if claims.linked_entity_id.is_empty(){claims.sub.clone()}else{claims.linked_entity_id.clone()}};
        state.col_d10().insert_one(inv).session(&mut *session).await.map_err(db_error)?;
        state.col_d9().update_one(doc!{"maHD":&p.reference_id,"trangThai":"Đã trả xe"},doc!{"$set":{"trangThai":"Đã thanh toán"}})
            .session(&mut *session).await.map_err(db_error)?;
        state.col_payments().update_one(doc!{"id":&p.id},doc!{"$set":{"invoiceCode":invoice_code}})
            .session(&mut *session).await.map_err(db_error)?;
    }
    Ok(())
}
pub async fn expire_unpaid(state:&AppState)->Result<(),ApiError>{
    let _guard=state.booking_lock.lock().await;
    expire_unpaid_locked(state).await
}
pub(crate) async fn expire_unpaid_locked(state:&AppState)->Result<(),ApiError>{
    let rows=state.col_payments().find(doc!{"kind":"deposit","status":"awaiting_transfer","expiresAt":{"$lte":now()}})
        .await.map_err(db_error)?.try_collect::<Vec<_>>().await.map_err(db_error)?;
    for p in rows {
        let mut session=state.client.start_session().await.map_err(db_error)?;
        session.start_transaction().await.map_err(db_error)?;
        let result=async{
            let r=state.col_payments().update_one(doc!{"id":&p.id,"status":"awaiting_transfer"},doc!{"$set":{"status":"cancelled"}})
                .session(&mut session).await.map_err(db_error)?;
            if r.modified_count==1 {
                state.col_d8().update_one(doc!{"maDatXe":&p.reference_id,"trangThai":PENDING_DEPOSIT},doc!{"$set":{"trangThai":"Đã hủy"}})
                    .session(&mut session).await.map_err(db_error)?;
                let b=state.col_d8().find_one(doc!{"maDatXe":&p.reference_id}).session(&mut session).await.map_err(db_error)?;
                if let Some(b)=b.or_else(||p.booking_draft.clone()) {release_voucher(state,&b,&mut session).await?;}
            }
            Ok::<(),ApiError>(())
        }.await;
        if let Err(e)=result {let _=session.abort_transaction().await;return Err(e);}
        session.commit_transaction().await.map_err(db_error)?;
    }
    Ok(())
}
pub async fn cancel(State(state):State<AppState>,auth:AuthUser,Path(id):Path<String>)->Result<Json<Value>,ApiError>{
    let claims=require_roles(&auth,&["customer"])?;
    let _guard=state.booking_lock.lock().await;
    expire_unpaid_locked(&state).await?;
    let p=read_payment(&state,&id,claims).await?;
    if p.status=="cancelled"{return Ok(payment_response(p,claims));}
    if p.kind!="deposit"||p.status!="awaiting_transfer"{return Err(error(StatusCode::CONFLICT,"Yêu cầu đã báo chuyển khoản hoặc đã được xử lý. Liên hệ nhân viên đối soát trước khi hủy."));}
    if let Some(b)=p.booking_draft.as_ref(){
        let mut session=state.client.start_session().await.map_err(db_error)?;session.start_transaction().await.map_err(db_error)?;
        let result=async{
            let r=state.col_payments().update_one(doc!{"id":&id,"status":"awaiting_transfer"},doc!{"$set":{"status":"cancelled"}}).session(&mut session).await.map_err(db_error)?;
            if r.modified_count!=1{return Err(error(StatusCode::CONFLICT,"Yêu cầu vừa được xử lý. Hãy tải lại."));}
            release_voucher(&state,b,&mut session).await?;Ok(())
        }.await;
        if let Err(e)=result{let _=session.abort_transaction().await;return Err(e);}session.commit_transaction().await.map_err(db_error)?;
    }else{
        let b=state.col_d8().find_one(doc!{"maDatXe":&p.reference_id}).await.map_err(db_error)?.ok_or_else(||error(StatusCode::NOT_FOUND,"Không tìm thấy phiếu đặt xe."))?;
        cancel_unpaid(&state,&b).await?;
    }
    Ok(payment_response(read_payment(&state,&id,claims).await?,claims))
}
pub async fn cancel_unpaid(state:&AppState,b:&PhieuDatXe)->Result<(),ApiError>{
    let mut session=state.client.start_session().await.map_err(db_error)?;
    session.start_transaction().await.map_err(db_error)?;
    let result=async{
        let p=state.col_payments().find_one(doc!{"kind":"deposit","referenceId":&b.ma_dat_xe}).session(&mut session).await.map_err(db_error)?;
        if p.as_ref().map(|p|p.status.as_str())==Some("awaiting_review") {
            return Err(error(StatusCode::CONFLICT,"Bạn đã báo chuyển khoản. Liên hệ nhân viên đối soát trước khi hủy để tránh bỏ sót khoản đã nhận."));
        }
        let r=state.col_d8().update_one(doc!{"maDatXe":&b.ma_dat_xe,"trangThai":PENDING_DEPOSIT},doc!{"$set":{"trangThai":"Đã hủy"}})
            .session(&mut session).await.map_err(db_error)?;
        if r.modified_count!=1 {return Err(error(StatusCode::CONFLICT,"Phiếu vừa được xử lý. Hãy tải lại trạng thái."));}
        state.col_payments().update_one(doc!{"kind":"deposit","referenceId":&b.ma_dat_xe,"status":"awaiting_transfer"},doc!{"$set":{"status":"cancelled"}})
            .session(&mut session).await.map_err(db_error)?;
        release_voucher(state,b,&mut session).await?;
        Ok(())
    }.await;
    if let Err(e)=result {let _=session.abort_transaction().await;return Err(e);}
    session.commit_transaction().await.map_err(db_error)?;
    Ok(())
}
async fn release_voucher(state:&AppState,b:&PhieuDatXe,session:&mut ClientSession)->Result<(),ApiError>{
    if !b.ma_voucher.is_empty() {
        state.col_d13().update_one(doc!{"maVoucher":&b.ma_voucher,"maDatXeDaDung":&b.ma_dat_xe},
            doc!{"$set":{"trangThai":"Chưa dùng","maDatXeDaDung":""}}).session(session).await.map_err(db_error)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn claims(role:&str,linked:&str)->Claims{Claims{sub:"u".into(),email:"".into(),role:role.into(),account_group:"".into(),linked_entity_id:linked.into(),ho_ten:"".into(),exp:i64::MAX}}
    #[test]
    fn payment_owner_acl_is_not_bypassed_by_empty_link(){
        assert!(can_view(&claims("customer","KH1"),"KH1"));
        assert!(!can_view(&claims("customer",""),"KH1"));
        assert!(!can_view(&claims("customer","KH2"),"KH1"));
        for role in ["driver","tech","guest"] {assert!(!can_view(&claims(role,"KH1"),"KH1"));}
        for role in ["staff","manager","admin"] {assert!(can_view(&claims(role,""),"KH1"));}
    }
    #[test]
    fn bank_references_are_normalized_and_not_free_form(){
        assert_eq!(normal_reference(" ft123456 ").unwrap(),"FT123456");
        for value in ["","123","BANK\n123456","<script>","giao dịch thành công"] {assert!(normal_reference(value).is_err());}
    }

    fn fixture_booking(code:&str)->PhieuDatXe{
        serde_json::from_value(json!({
            "maDatXe":code,"maKH":"KH-TEST","maLoaiXe":"LX-TEST","maXe":"XE-TEST","hinhThucThue":"Tự lái",
            "thoiGianNhan":(vietnam_now()+chrono::Duration::days(2)).to_rfc3339(),
            "thoiGianTraDuKien":(vietnam_now()+chrono::Duration::days(4)).to_rfc3339(),"diemDon":"",
            "maVoucher":"","tiLeGiam":0.0,"tiLePhuThu":0.0,"donGiaThue":1_000_000,
            "phuPhiQuaGio":100_000,"phuPhiThieuNhienLieu":20_000,"phiTaiXeNgay":0,"tienThueDuKien":2_000_000,
            "tienCoc":500_000,"hinhThucTrucTuyen":"Chuyển khoản","maGiaoDichCoc":"","thoiDiemCoc":"",
            "trangThai":PENDING_DEPOSIT,"trangThaiPhanCong":"Không cần","maTaiXe":"","maGiaoDichHoan":"","thoiDiemHuyQuaHan":""
        })).unwrap()
    }
    fn fixture_bill()->BangTinhTien{
        serde_json::from_value(json!({
            "maHD":"HD-TEST","maKH":"KH-TEST","maXe":"XE-TEST","thoiGianThueThucTe":"2 ngày","soNgayThue":2,"soGioTre":1,
            "tienThue":2_000_000,"phuThuUyTin":0,"giamGia":100_000,"phiTaiXe":200_000,
            "phuPhiTreGio":100_000,"phuPhiHuHong":0,"phuPhiNhienLieu":0,
            "tongTien":2_200_000,"tienCocDaTru":500_000,"soTienPhaiTra":1_700_000
        })).unwrap()
    }
    #[test]
    fn line_items_preserve_discount_and_keep_deposit_separate(){
        let b=fixture_bill();
        let lines=bill_lines(&b);
        assert_eq!(lines.iter().map(|l|l.amount).sum::<i64>(),2_200_000);
        assert!(lines.iter().any(|l|l.label=="Giảm giá"&&l.amount==-100_000));
        assert_eq!(b.tong_tien-b.tien_coc_da_tru,b.so_tien_phai_tra);
        assert!(!lines.iter().any(|l|l.label.contains("cọc")));
    }
    #[test]
    fn pending_deposit_does_not_claim_a_bank_transaction(){
        let p=deposit_request(&fixture_booking("DX-TEST"),"Customer","Car","TEST-001");
        let value=serde_json::to_value(&p).unwrap();
        assert_eq!(p.status,"awaiting_transfer");
        assert_eq!(p.amount,500_000);
        assert_eq!(p.total_amount,p.amount);
        assert_eq!(p.deposit_applied,0);
        assert!(p.confirmed_at.is_empty());
        assert!(value.get("bankReference").is_none());
        assert!(parse_datetime_ms(&p.expires_at).unwrap()>vietnam_now().timestamp_millis());
    }

    #[tokio::test]
    #[ignore="Opt-in integration uses only a newly created rcms_payment_test_<random> database and deletes that database."]
    async fn manual_payment_transactions_isolated_database(){
        use futures::FutureExt;
        use std::{panic::AssertUnwindSafe,sync::Arc};
        use tokio::sync::Mutex;
        let uri=std::env::var("RCMS_PAYMENT_TEST_URI").expect("Set isolated test connection through the local test runner.");
        // Atlas limits database names to 38 bytes. Keep 80 ObjectId bits after
        // the fixed safety prefix so this remains a fresh, isolated namespace.
        let object_id=ObjectId::new().to_hex();
        let name=format!("rcms_payment_test_{}",&object_id[4..]);
        let (client,db)=crate::db::connect_mongo(&uri,&name).await
            .unwrap_or_else(|_|panic!("Cannot connect isolated payment test database."));
        assert!(name.starts_with("rcms_payment_test_")&&name.len()==38);
        let state=AppState{client,db,jwt_secret:"isolated-test-only".into(),cookie_secure:false,seed_demo_data:false,booking_lock:Arc::new(Mutex::new(())),
            static_dir:std::env::temp_dir(),assets_dir:std::env::temp_dir()};
        assert!(state.db.list_collection_names().await.expect("Check isolated namespace before creating test fixtures.").is_empty(),
            "Refuse to modify or drop a pre-existing nonempty test database.");
        let outcome=AssertUnwindSafe(async{
            crate::db::ensure_indexes(&state).await.unwrap();
            let fixture=[
                ("d1_loai_xe",doc!{"maLoaiXe":"LX-TEST","tenLoaiXe":"Car","nhienLieu":"Xăng","hang":"TEST","soCho":4,
                    "cauHinh":"","giaThueNgay":1_000_000_i64,"phuPhiQuaGio":100_000_i64,"phuPhiThieuNhienLieu":20_000_i64,
                    "phiTaiXeNgay":100_000_i64,"tienCoc":500_000_i64,"image":""}),
                ("d2_xe",doc!{"maXe":"XE-TEST","bienSo":"TEST-001","maLoaiXe":"LX-TEST","maBai":"BAI01","mau":"Trắng",
                    "namSanXuat":2026,"soKm":0_i64,"mucNhienLieu":100_i64,"trangThai":"Sẵn sàng",
                    "ngayBaoTriGanNhat":"2026-11-01","kmBaoTriGanNhat":0_i64,"viTriO":1}),
                ("d4_khach_hang",doc!{"maKH":"KH-TEST","hoTen":"Test Customer","ngaySinh":"2000-01-01","sdt":"",
                    "email":"test@example.invalid","soCCCD":"000000000001","soGPLX":"TEST-LICENSE",
                    "diemUyTin":100_i64,"trangThai":"Bình thường","hangKH":"Thường"}),
                ("d11_bai_do",doc!{"maBai":"BAI01","tenBai":"Isolated test","diaChi":"Test only","sucChua":50,"tramSac":"Không"}),
                ("d12_tai_xe",doc!{"maTaiXe":"TX-TEST","hoTen":"Test Driver","ngaySinh":"1990-01-01","sdt":"0900000000","soCCCD":"000000000002","soGPLX":"DRIVER-TEST","hangGPLX":"B2","donGiaCongNgay":100_000_i64,"diemUyTin":100_i64,"trangThai":"Đang làm"}),
            ];
            for (collection,document) in fixture {state.db.collection::<mongodb::bson::Document>(collection).insert_one(document).await.unwrap();}
            let owner=claims("customer","KH-TEST");
            let staff=claims("staff","NV-TEST");
            let b1=fixture_booking("DX-ONE");
            state.col_d8().insert_one(&b1).await.unwrap();
            let p1=deposit_request(&b1,"Test Customer","Car","TEST-001");
            state.col_payments().insert_one(&p1).await.unwrap();
            assert_eq!(get(State(state.clone()),AuthUser(None),Path(p1.id.clone())).await.unwrap_err().0,StatusCode::UNAUTHORIZED);
            assert_eq!(get(State(state.clone()),AuthUser(Some(claims("customer","KH-OTHER"))),Path(p1.id.clone())).await.unwrap_err().0,StatusCode::NOT_FOUND);
            let existing=create_for_reference(&state,&owner,"deposit","DX-ONE").await.unwrap();
            assert_eq!(existing.id,p1.id);
            assert_eq!(state.col_payments().count_documents(doc!{}).await.unwrap(),1);
            let _ = submitted(State(state.clone()),AuthUser(Some(owner.clone())),Path(p1.id.clone())).await.unwrap();
            assert_eq!(state.col_d8().find_one(doc!{"maDatXe":"DX-ONE"}).await.unwrap().unwrap().trang_thai,PENDING_DEPOSIT);
            assert_eq!(state.col_payments().find_one(doc!{"id":&p1.id}).await.unwrap().unwrap().status,"awaiting_review");
            let response=confirm(State(state.clone()),AuthUser(Some(owner.clone())),Path(p1.id.clone()),
                Json(ConfirmRequest{bank_reference:"MB-TEST-001".into(),amount_received:p1.amount})).await;
            assert_eq!(response.unwrap_err().0,StatusCode::FORBIDDEN);
            let wrong_amount=confirm(State(state.clone()),AuthUser(Some(staff.clone())),Path(p1.id.clone()),
                Json(ConfirmRequest{bank_reference:"MB-TEST-001".into(),amount_received:1})).await;
            assert_eq!(wrong_amount.unwrap_err().0,StatusCode::BAD_REQUEST);
            let _ = confirm(State(state.clone()),AuthUser(Some(staff.clone())),Path(p1.id.clone()),
                Json(ConfirmRequest{bank_reference:"MB-TEST-001".into(),amount_received:p1.amount})).await.unwrap();
            let _ = confirm(State(state.clone()),AuthUser(Some(staff.clone())),Path(p1.id.clone()),
                Json(ConfirmRequest{bank_reference:"mb-test-001".into(),amount_received:p1.amount})).await.unwrap();
            let b=state.col_d8().find_one(doc!{"maDatXe":"DX-ONE"}).await.unwrap().unwrap();
            assert_eq!(b.trang_thai,"Đã xác nhận");assert_eq!(b.ma_giao_dich_coc,"MB-TEST-001");

            let b2=fixture_booking("DX-TWO");state.col_d8().insert_one(&b2).await.unwrap();
            let p2=deposit_request(&b2,"Test Customer","Car","TEST-001");state.col_payments().insert_one(&p2).await.unwrap();
            let duplicate=confirm(State(state.clone()),AuthUser(Some(staff.clone())),Path(p2.id.clone()),
                Json(ConfirmRequest{bank_reference:"MB-TEST-001".into(),amount_received:p2.amount})).await;
            assert_eq!(duplicate.unwrap_err().0,StatusCode::CONFLICT);
            let still=state.col_payments().find_one(doc!{"id":&p2.id}).await.unwrap().unwrap();
            assert_eq!(still.status,"awaiting_transfer");assert!(still.bank_reference.is_none());
            assert_eq!(state.col_d8().find_one(doc!{"maDatXe":"DX-TWO"}).await.unwrap().unwrap().trang_thai,PENDING_DEPOSIT);

            let bill=fixture_bill();
            let hd:crate::models::HopDongThue=serde_json::from_value(json!({
                "maHD":"HD-TEST","maDatXe":"DX-BILL","ngayLap":"2026-11-29","maNVLap":"NV-TEST","maKH":"KH-TEST",
                "maXe":"XE-TEST","hinhThucThue":"Tự lái","maTaiXe":"","thoiGianNhanDuKien":"","thoiGianTraDuKien":"","diemDon":"",
                "donGiaThue":1_000_000,"phuPhiQuaGio":100_000,"phuPhiThieuNhienLieu":20_000,"phiTaiXeNgay":0,
                "tienCocDaThu":500_000,"maVoucher":"","tiLeGiam":0.0,"tiLePhuThu":0.0,"trangThai":"Đã trả xe",
                "thoiGianGiao":"2026-11-26T09:00","kmLucGiao":0,"mucNhienLieuLucGiao":100,"tinhTrangLucGiao":"","maNVGiao":"NV-TEST",
                "thoiGianTra":"2026-11-28T09:00","thoiGianDonKhach":"","thoiGianTraKhach":"","kmLucTra":100,
                "mucNhienLieuLucTra":100,"tinhTrangLucTra":"","moTaHuHong":"","chiPhiHuHongUocTinh":0,"maNVNhan":"NV-TEST",
                "bangTinhTien":bill
            })).unwrap();
            state.col_d9().insert_one(&hd).await.unwrap();
            let rental=create_for_reference(&state,&owner,"rental","HD-TEST").await.unwrap();
            let _ = submitted(State(state.clone()),AuthUser(Some(owner.clone())),Path(rental.id.clone())).await.unwrap();
            let cash_rejected=crate::handlers::pay_cash(State(state.clone()),AuthUser(Some(staff.clone())),
                Json(crate::handlers::PayCashReq{ma_hd:"HD-TEST".into(),so_tien_da_thu:1_700_000})).await;
            assert_eq!(cash_rejected.unwrap_err().0,StatusCode::CONFLICT);
            assert_eq!(state.col_d10().count_documents(doc!{}).await.unwrap(),0);
            assert_eq!(reject(State(state.clone()),AuthUser(Some(owner.clone())),Path(rental.id.clone()),
                Json(RejectRequest{reason:"Customer cannot reject a bank transfer.".into()})).await.unwrap_err().0,StatusCode::FORBIDDEN);
            assert_eq!(reject(State(state.clone()),AuthUser(Some(staff.clone())),Path(rental.id.clone()),
                Json(RejectRequest{reason:"short".into()})).await.unwrap_err().0,StatusCode::BAD_REQUEST);
            let _ = reject(State(state.clone()),AuthUser(Some(staff.clone())),Path(rental.id.clone()),
                Json(RejectRequest{reason:"Test only - no matching bank transfer in isolated fixture.".into()})).await.unwrap();
            let cash = crate::handlers::pay_cash(State(state.clone()),AuthUser(Some(staff.clone())),
                Json(crate::handlers::PayCashReq{ma_hd:"HD-TEST".into(),so_tien_da_thu:1_700_000})).await.unwrap();
            assert_eq!(cash.0["paymentMode"],"cash");
            assert_eq!(state.col_payments().find_one(doc!{"id":&rental.id}).await.unwrap().unwrap().status,"cancelled");
            assert_eq!(state.col_d9().find_one(doc!{"maHD":"HD-TEST"}).await.unwrap().unwrap().trang_thai,"Đã thanh toán");
            assert_eq!(state.col_d10().count_documents(doc!{"maHD":"HD-TEST"}).await.unwrap(),1);
            let double_cash=crate::handlers::pay_cash(State(state.clone()),AuthUser(Some(staff.clone())),
                Json(crate::handlers::PayCashReq{ma_hd:"HD-TEST".into(),so_tien_da_thu:1_700_000})).await;
            assert!(double_cash.is_err());assert_eq!(state.col_d10().count_documents(doc!{}).await.unwrap(),1);

            // A reconciled rental transfer creates exactly one invoice and settles
            // the contract in the same transaction as the payment confirmation.
            let mut transfer_contract=hd.clone();
            transfer_contract.ma_hd="HD-TRANSFER".into();
            transfer_contract.ma_dat_xe="DX-TRANSFER".into();
            transfer_contract.bang_tinh_tien.as_mut().unwrap().ma_hd="HD-TRANSFER".into();
            state.col_d9().insert_one(&transfer_contract).await.unwrap();
            let transfer=create_for_reference(&state,&owner,"rental","HD-TRANSFER").await.unwrap();
            let confirmed=confirm(State(state.clone()),AuthUser(Some(staff.clone())),Path(transfer.id.clone()),
                Json(ConfirmRequest{bank_reference:"MB-RENTAL-002".into(),amount_received:transfer.amount})).await.unwrap();
            assert_eq!(confirmed.0["payment"]["status"],"confirmed");
            assert!(!confirmed.0["payment"]["invoiceCode"].as_str().unwrap().is_empty());
            let _ = confirm(State(state.clone()),AuthUser(Some(staff.clone())),Path(transfer.id.clone()),
                Json(ConfirmRequest{bank_reference:"mb-rental-002".into(),amount_received:transfer.amount})).await.unwrap();
            assert_eq!(state.col_d10().count_documents(doc!{"maHD":"HD-TRANSFER"}).await.unwrap(),1);
            assert_eq!(state.col_d9().find_one(doc!{"maHD":"HD-TRANSFER"}).await.unwrap().unwrap().trang_thai,"Đã thanh toán");
            let invoice=state.col_d10().find_one(doc!{"maHD":"HD-TRANSFER"}).await.unwrap().unwrap();
            assert_eq!(invoice.so_tien_thanh_toan,transfer.amount);
            assert_eq!(invoice.tien_coc_da_tru,transfer.deposit_applied);
            assert_eq!(invoice.ma_giao_dich,"MB-RENTAL-002");
            let changed_reference=confirm(State(state.clone()),AuthUser(Some(staff.clone())),Path(transfer.id.clone()),
                Json(ConfirmRequest{bank_reference:"MB-RENTAL-003".into(),amount_received:transfer.amount})).await;
            assert_eq!(changed_reference.unwrap_err().0,StatusCode::CONFLICT);
            assert!(crate::handlers::pay_cash(State(state.clone()),AuthUser(Some(staff.clone())),
                Json(crate::handlers::PayCashReq{ma_hd:"HD-TRANSFER".into(),so_tien_da_thu:transfer.amount})).await.is_err());

            let b3=fixture_booking("DX-EXPIRED");state.col_d8().insert_one(&b3).await.unwrap();
            let mut expired=deposit_request(&b3,"Test Customer","Car","TEST-001");
            expired.expires_at=(vietnam_now()-chrono::Duration::minutes(1)).to_rfc3339();
            state.col_payments().insert_one(&expired).await.unwrap();
            let expired_page=get(State(state.clone()),AuthUser(Some(owner.clone())),Path(expired.id.clone())).await.unwrap();
            assert_eq!(expired_page.0["payment"]["status"],"cancelled");
            assert_eq!(state.col_d8().find_one(doc!{"maDatXe":"DX-EXPIRED"}).await.unwrap().unwrap().trang_thai,"Đã hủy");
            assert_eq!(state.col_payments().find_one(doc!{"id":&expired.id}).await.unwrap().unwrap().bank_reference,None);

            for (code,operation) in [("DX-EXPIRED-PENDING","pending"),("DX-EXPIRED-CONFIRM","confirm")] {
                let booking=fixture_booking(code);state.col_d8().insert_one(&booking).await.unwrap();
                let mut payment=deposit_request(&booking,"Test Customer","Car","TEST-001");
                payment.expires_at=(vietnam_now()-chrono::Duration::minutes(1)).to_rfc3339();
                state.col_payments().insert_one(&payment).await.unwrap();
                if operation=="pending" {
                    let queue=pending(State(state.clone()),AuthUser(Some(staff.clone()))).await.unwrap();
                    assert!(!queue.0["payments"].as_array().unwrap().iter().any(|p|p["id"]==payment.id));
                } else {
                    let response=confirm(State(state.clone()),AuthUser(Some(staff.clone())),Path(payment.id.clone()),
                        Json(ConfirmRequest{bank_reference:"MB-EXPIRED-004".into(),amount_received:payment.amount})).await;
                    assert_eq!(response.unwrap_err().0,StatusCode::BAD_REQUEST);
                }
                let closed=state.col_payments().find_one(doc!{"id":&payment.id}).await.unwrap().unwrap();
                assert_eq!(closed.status,"cancelled");assert!(closed.bank_reference.is_none());
                assert_eq!(state.col_d8().find_one(doc!{"maDatXe":code}).await.unwrap().unwrap().trang_thai,"Đã hủy");
            }

            // Reported transfers remain held for staff even after their original
            // hold time, so expiry cannot discard an unreviewed transfer.
            let _ = submitted(State(state.clone()),AuthUser(Some(owner.clone())),Path(p2.id.clone())).await.unwrap();
            state.col_payments().update_one(doc!{"id":&p2.id},doc!{"$set":{"expiresAt":(vietnam_now()-chrono::Duration::minutes(1)).to_rfc3339()}}).await.unwrap();
            let _ = pending(State(state.clone()),AuthUser(Some(staff.clone()))).await.unwrap();
            assert_eq!(state.col_payments().find_one(doc!{"id":&p2.id}).await.unwrap().unwrap().status,"awaiting_review");
            assert_eq!(state.col_d8().find_one(doc!{"maDatXe":"DX-TWO"}).await.unwrap().unwrap().trang_thai,PENDING_DEPOSIT);

            // New flow: only a payment draft exists until an actual bank receipt.
            let make_request=|offset:i64,with_driver:bool,voucher:&str|{let start=vietnam_now()+chrono::Duration::days(offset);crate::handlers::SubmitBookingReq{
                ma_kh:"FORGED-CUSTOMER".into(),ma_loai_xe:"LX-TEST".into(),hinh_thuc_thue:if with_driver{"Có tài xế".into()}else{"Tự lái".into()},
                thoi_gian_nhan:start.to_rfc3339(),thoi_gian_tra_du_kien:(start+chrono::Duration::days(2)).to_rfc3339(),
                diem_don:if with_driver{"Test pickup".into()}else{String::new()},ma_voucher:voucher.into(),hinh_thuc_truc_tuyen:"Chuyển khoản".into()}};
            let draft=crate::handlers::submit_booking(State(state.clone()),AuthUser(Some(owner.clone())),Json(make_request(10,false,""))).await.unwrap().0;
            assert_eq!(draft["bookingRecorded"],false);assert!(draft.get("booking").is_none());
            let payment_id=draft["paymentId"].as_str().unwrap().to_string();
            let booking_id=draft["bookingDraft"]["maDatXe"].as_str().unwrap().to_string();
            assert_eq!(draft["bookingDraft"]["maKH"],"KH-TEST");
            assert!(state.col_d8().find_one(doc!{"maDatXe":&booking_id}).await.unwrap().is_none());
            assert!(state.col_d9().find_one(doc!{"maDatXe":&booking_id}).await.unwrap().is_none());
            assert!(pending_drafts(&state).await.unwrap().iter().any(|b|b.ma_dat_xe==booking_id));
            assert_eq!(crate::handlers::submit_booking(State(state.clone()),AuthUser(Some(owner.clone())),Json(make_request(10,false,""))).await.unwrap_err().0,StatusCode::CONFLICT);
            let own=mine(State(state.clone()),AuthUser(Some(owner.clone()))).await.unwrap().0;
            assert!(own["payments"].as_array().unwrap().iter().any(|p|p["id"]==payment_id));
            let other=mine(State(state.clone()),AuthUser(Some(claims("customer","KH-OTHER")))).await.unwrap().0;
            assert!(other["payments"].as_array().unwrap().is_empty());
            // A duplicate bank reference rolls back both booking and contract.
            assert_eq!(confirm(State(state.clone()),AuthUser(Some(staff.clone())),Path(payment_id.clone()),Json(ConfirmRequest{bank_reference:"MB-TEST-001".into(),amount_received:500_000})).await.unwrap_err().0,StatusCode::CONFLICT);
            assert!(state.col_d8().find_one(doc!{"maDatXe":&booking_id}).await.unwrap().is_none());
            assert!(state.col_d9().find_one(doc!{"maDatXe":&booking_id}).await.unwrap().is_none());
            let _=submitted(State(state.clone()),AuthUser(Some(owner.clone())),Path(payment_id.clone())).await.unwrap();
            assert!(state.col_d8().find_one(doc!{"maDatXe":&booking_id}).await.unwrap().is_none());
            assert_eq!(cancel(State(state.clone()),AuthUser(Some(owner.clone())),Path(payment_id.clone())).await.unwrap_err().0,StatusCode::CONFLICT);
            let paid=confirm(State(state.clone()),AuthUser(Some(staff.clone())),Path(payment_id.clone()),Json(ConfirmRequest{bank_reference:"MB-DRAFT-001".into(),amount_received:500_000})).await.unwrap().0;
            let contract_id=paid["contractId"].as_str().unwrap().to_string();assert!(!contract_id.is_empty());
            let again=confirm(State(state.clone()),AuthUser(Some(staff.clone())),Path(payment_id.clone()),Json(ConfirmRequest{bank_reference:"mb-draft-001".into(),amount_received:500_000})).await.unwrap().0;
            assert_eq!(again["contractId"],contract_id);
            assert_eq!(state.col_d8().count_documents(doc!{"maDatXe":&booking_id}).await.unwrap(),1);
            assert_eq!(state.col_d9().count_documents(doc!{"maDatXe":&booking_id}).await.unwrap(),1);
            assert!(state.col_payments().find_one(doc!{"id":&payment_id}).await.unwrap().unwrap().booking_draft.is_none());
            assert_eq!(state.col_d8().find_one(doc!{"maDatXe":&booking_id}).await.unwrap().unwrap().trang_thai,"Đã xác nhận");
            let review=crate::contracts::review(State(state.clone()),AuthUser(Some(owner.clone())),Path(contract_id.clone())).await.unwrap().0;
            assert_eq!(review["contract"]["trangThai"],crate::contracts::PENDING_ACCEPTANCE);assert_eq!(review["confirmation"]["canAccept"],true);assert_eq!(review["readOnly"],true);
            assert_eq!(review["rental"]["estimatedTotal"],2_000_000);assert_eq!(review["rental"]["estimatedRemainder"],1_500_000);
            assert_eq!(crate::contracts::review(State(state.clone()),AuthUser(Some(claims("customer","KH-OTHER"))),Path(contract_id.clone())).await.unwrap_err().0,StatusCode::NOT_FOUND);
            assert_eq!(crate::contracts::review(State(state.clone()),AuthUser(None),Path(contract_id.clone())).await.unwrap_err().0,StatusCode::UNAUTHORIZED);
            state.col_d4().update_one(doc!{"maKH":"KH-TEST"},doc!{"$set":{"hoTen":"Changed after deposit"}}).await.unwrap();
            state.col_d1().update_one(doc!{"maLoaiXe":"LX-TEST"},doc!{"$set":{"giaThueNgay":9_000_000_i64}}).await.unwrap();
            let frozen=crate::contracts::review(State(state.clone()),AuthUser(Some(owner.clone())),Path(contract_id.clone())).await.unwrap().0;
            assert_eq!(frozen["customer"]["hoTen"],"Test Customer");assert_eq!(frozen["carType"]["giaThueNgay"],1_000_000);assert_eq!(frozen["contract"]["donGiaThue"],1_000_000);
            state.col_d4().update_one(doc!{"maKH":"KH-TEST"},doc!{"$set":{"hoTen":"Test Customer"}}).await.unwrap();
            state.col_d1().update_one(doc!{"maLoaiXe":"LX-TEST"},doc!{"$set":{"giaThueNgay":1_000_000_i64}}).await.unwrap();
            let legacy_create=crate::handlers::create_contract(State(state.clone()),AuthUser(Some(staff.clone())),Json(crate::handlers::CreateContractReq{ma_dat_xe:booking_id.clone(),xac_nhan_giay_to:true})).await.unwrap().0;
            assert_eq!(legacy_create["maHD"],contract_id);assert_eq!(legacy_create["contract"]["trangThai"],crate::contracts::PENDING_ACCEPTANCE);
            let handover=|documents:bool|crate::handlers::HandoverReq{ma_hd:contract_id.clone(),xac_nhan_giay_to:documents,ma_tai_xe_nhan_xe:String::new(),thoi_gian_giao:vietnam_now().to_rfc3339(),km_luc_giao:0,muc_nhien_lieu_luc_giao:100,tinh_trang_luc_giao:String::new()};
            assert_eq!(crate::handlers::handover_car(State(state.clone()),AuthUser(Some(staff.clone())),Json(handover(true))).await.unwrap_err().0,StatusCode::CONFLICT);
            assert_eq!(crate::contracts::accept(State(state.clone()),AuthUser(Some(owner.clone())),Path(contract_id.clone()),axum::body::Bytes::from_static(br#"{"donGiaThue":1}"#)).await.unwrap_err().0,StatusCode::BAD_REQUEST);
            assert_eq!(crate::contracts::accept(State(state.clone()),AuthUser(Some(staff.clone())),Path(contract_id.clone()),axum::body::Bytes::new()).await.unwrap_err().0,StatusCode::FORBIDDEN);
            assert_eq!(crate::contracts::accept(State(state.clone()),AuthUser(Some(claims("customer","KH-OTHER"))),Path(contract_id.clone()),axum::body::Bytes::new()).await.unwrap_err().0,StatusCode::NOT_FOUND);
            // Eligibility checks use the current customer record, never the frozen display snapshot.
            state.col_d4().update_one(doc!{"maKH":"KH-TEST"},doc!{"$set":{"trangThai":"Cấm thuê","diemUyTin":0_i64}}).await.unwrap();
            assert_eq!(crate::contracts::accept(State(state.clone()),AuthUser(Some(owner.clone())),Path(contract_id.clone()),axum::body::Bytes::new()).await.unwrap_err().0,StatusCode::CONFLICT);
            let ineligible=crate::contracts::review(State(state.clone()),AuthUser(Some(owner.clone())),Path(contract_id.clone())).await.unwrap().0;
            assert_eq!(ineligible["confirmation"]["canAccept"],false);assert_eq!(ineligible["confirmation"]["deadline"],"");assert_eq!(ineligible["customer"]["trangThai"],"Bình thường");
            state.col_d9().update_one(doc!{"maHD":&contract_id},doc!{"$set":{"confirmationDeadline":(vietnam_now()-chrono::Duration::seconds(1)).to_rfc3339()}}).await.unwrap();
            assert_eq!(crate::contracts::expire_pending(&state).await.unwrap(),0);
            assert_eq!(state.col_d8().find_one(doc!{"maDatXe":&booking_id}).await.unwrap().unwrap().trang_thai,"Đã xác nhận");
            state.col_d4().update_one(doc!{"maKH":"KH-TEST"},doc!{"$set":{"trangThai":"Bình thường","diemUyTin":100_i64,"soGPLX":""}}).await.unwrap();
            assert_eq!(crate::contracts::accept(State(state.clone()),AuthUser(Some(owner.clone())),Path(contract_id.clone()),axum::body::Bytes::new()).await.unwrap_err().0,StatusCode::CONFLICT);
            state.col_d4().update_one(doc!{"maKH":"KH-TEST"},doc!{"$set":{"soGPLX":"TEST-LICENSE"}}).await.unwrap();
            let accepted=crate::contracts::accept(State(state.clone()),AuthUser(Some(owner.clone())),Path(contract_id.clone()),axum::body::Bytes::from_static(b"{}")).await.unwrap().0;
            assert_eq!(accepted["contract"]["trangThai"],"Chờ giao xe");assert!(!accepted["contract"]["customerAcceptedAt"].as_str().unwrap().is_empty());
            let repeated=crate::contracts::accept(State(state.clone()),AuthUser(Some(owner.clone())),Path(contract_id.clone()),axum::body::Bytes::new()).await.unwrap().0;
            assert_eq!(accepted["contract"]["customerAcceptedAt"],repeated["contract"]["customerAcceptedAt"]);
            assert_eq!(state.col_d8().find_one(doc!{"maDatXe":&booking_id}).await.unwrap().unwrap().trang_thai,"Đã lập HĐ");
            assert_eq!(crate::handlers::handover_car(State(state.clone()),AuthUser(Some(staff.clone())),Json(handover(false))).await.unwrap_err().0,StatusCode::BAD_REQUEST);
            state.col_d4().update_one(doc!{"maKH":"KH-TEST"},doc!{"$set":{"trangThai":"Cấm thuê","diemUyTin":0_i64}}).await.unwrap();
            assert_eq!(crate::handlers::handover_car(State(state.clone()),AuthUser(Some(staff.clone())),Json(handover(true))).await.unwrap_err().0,StatusCode::BAD_REQUEST);
            assert_eq!(state.col_d9().find_one(doc!{"maHD":&contract_id}).await.unwrap().unwrap().trang_thai,"Chờ giao xe");
            state.col_d4().update_one(doc!{"maKH":"KH-TEST"},doc!{"$set":{"trangThai":"Bình thường","diemUyTin":100_i64}}).await.unwrap();
            let after_accept_cancel=crate::handlers::cancel_booking_customer(State(state.clone()),AuthUser(Some(owner.clone())),Json(crate::handlers::CancelBookingReq{ma_dat_xe:booking_id.clone(),li_do_huy:"Cannot cancel after acceptance".into(),refund_gateway_success:true})).await;
            assert_eq!(after_accept_cancel.unwrap_err().0,StatusCode::BAD_REQUEST);
            assert_eq!(state.col_d9().find_one(doc!{"maHD":&contract_id}).await.unwrap().unwrap().trang_thai,"Chờ giao xe");
            let cancelled=crate::handlers::store_refund_booking(State(state.clone()),AuthUser(Some(staff.clone())),Json(crate::handlers::StoreRefundReq{ma_dat_xe:booking_id.clone(),li_do_hoan:"Store fault requires refund".into(),gateway_success:true})).await.unwrap().0;
            assert_eq!(cancelled["trangThai"],"Chờ hoàn cọc");assert_eq!(state.col_d9().find_one(doc!{"maHD":&contract_id}).await.unwrap().unwrap().trang_thai,"Đã hủy");
            assert!(state.col_d8().find_one(doc!{"maDatXe":&booking_id}).await.unwrap().unwrap().ma_giao_dich_hoan.is_empty());
            assert!(crate::handlers::handover_car(State(state.clone()),AuthUser(Some(staff.clone())),Json(handover(true))).await.is_err());

            // Unpaid draft expiry returns its reserved voucher without inventing D8.
            state.db.collection::<mongodb::bson::Document>("d13_voucher").insert_one(doc!{"maVoucher":"V-TEST","maKH":"KH-TEST","tiLeGiam":0.1,"ngayCap":"2026-01-01","hanDung":"2099-12-31","trangThai":"Chưa dùng","maDatXeDaDung":""}).await.unwrap();
            let unpaid=crate::handlers::submit_booking(State(state.clone()),AuthUser(Some(owner.clone())),Json(make_request(20,false,"V-TEST"))).await.unwrap().0;
            let unpaid_id=unpaid["paymentId"].as_str().unwrap();let unpaid_booking=unpaid["bookingDraft"]["maDatXe"].as_str().unwrap();
            assert_eq!(state.col_d13().find_one(doc!{"maVoucher":"V-TEST"}).await.unwrap().unwrap().trang_thai,"Đã dùng");
            state.col_payments().update_one(doc!{"id":unpaid_id},doc!{"$set":{"expiresAt":(vietnam_now()-chrono::Duration::minutes(1)).to_rfc3339()}}).await.unwrap();
            let _=get(State(state.clone()),AuthUser(Some(owner.clone())),Path(unpaid_id.into())).await.unwrap();
            assert!(state.col_d8().find_one(doc!{"maDatXe":unpaid_booking}).await.unwrap().is_none());assert!(state.col_d9().find_one(doc!{"maDatXe":unpaid_booking}).await.unwrap().is_none());
            assert_eq!(state.col_d13().find_one(doc!{"maVoucher":"V-TEST"}).await.unwrap().unwrap().trang_thai,"Chưa dùng");
            let unpaid2=crate::handlers::submit_booking(State(state.clone()),AuthUser(Some(owner.clone())),Json(make_request(20,false,"V-TEST"))).await.unwrap().0;
            let _=cancel(State(state.clone()),AuthUser(Some(owner.clone())),Path(unpaid2["paymentId"].as_str().unwrap().into())).await.unwrap();
            assert_eq!(state.col_d13().find_one(doc!{"maVoucher":"V-TEST"}).await.unwrap().unwrap().trang_thai,"Chưa dùng");

            // Customer cancellation before consent closes the pending contract atomically.
            let preaccept=crate::handlers::submit_booking(State(state.clone()),AuthUser(Some(owner.clone())),Json(make_request(25,false,""))).await.unwrap().0;
            let preaccept_booking=preaccept["bookingDraft"]["maDatXe"].as_str().unwrap().to_string();
            let preaccept_paid=confirm(State(state.clone()),AuthUser(Some(staff.clone())),Path(preaccept["paymentId"].as_str().unwrap().into()),Json(ConfirmRequest{bank_reference:"MB-CANCEL-001".into(),amount_received:500_000})).await.unwrap().0;
            let preaccept_contract=preaccept_paid["contractId"].as_str().unwrap().to_string();
            let before_accept_cancel=crate::handlers::cancel_booking_customer(State(state.clone()),AuthUser(Some(owner.clone())),Json(crate::handlers::CancelBookingReq{ma_dat_xe:preaccept_booking.clone(),li_do_huy:"Early cancellation before consent".into(),refund_gateway_success:true})).await.unwrap().0;
            assert_eq!(before_accept_cancel["trangThai"],"Chờ hoàn cọc");
            assert_eq!(state.col_d9().find_one(doc!{"maHD":&preaccept_contract}).await.unwrap().unwrap().trang_thai,"Đã hủy");
            assert!(crate::contracts::accept(State(state.clone()),AuthUser(Some(owner.clone())),Path(preaccept_contract),axum::body::Bytes::new()).await.is_err());

            // Driver delay is store fault: no customer deadline and no forfeiture.
            let driven=crate::handlers::submit_booking(State(state.clone()),AuthUser(Some(owner.clone())),Json(make_request(30,true,""))).await.unwrap().0;
            let driven_booking=driven["bookingDraft"]["maDatXe"].as_str().unwrap().to_string();
            let driven_paid=confirm(State(state.clone()),AuthUser(Some(staff.clone())),Path(driven["paymentId"].as_str().unwrap().into()),Json(ConfirmRequest{bank_reference:"MB-DRIVER-001".into(),amount_received:500_000})).await.unwrap().0;
            let driven_contract=driven_paid["contractId"].as_str().unwrap().to_string();
            let waiting=crate::contracts::review(State(state.clone()),AuthUser(Some(owner.clone())),Path(driven_contract.clone())).await.unwrap().0;
            assert_eq!(waiting["confirmation"]["canAccept"],false);assert_eq!(waiting["confirmation"]["deadline"],"");
            state.col_d9().update_one(doc!{"maHD":&driven_contract},doc!{"$set":{"confirmationReadyAt":(vietnam_now()-chrono::Duration::days(3)).to_rfc3339(),"confirmationDeadline":(vietnam_now()-chrono::Duration::days(1)).to_rfc3339()}}).await.unwrap();
            assert_eq!(crate::contracts::expire_pending(&state).await.unwrap(),0);
            assert_eq!(state.col_d8().find_one(doc!{"maDatXe":&driven_booking}).await.unwrap().unwrap().trang_thai,"Đã xác nhận");
            assert_eq!(crate::contracts::accept(State(state.clone()),AuthUser(Some(owner.clone())),Path(driven_contract.clone()),axum::body::Bytes::new()).await.unwrap_err().0,StatusCode::CONFLICT);
            let _=crate::handlers::assign_driver(State(state.clone()),AuthUser(Some(staff.clone())),Json(crate::handlers::AssignDriverReq{ma_dat_xe:driven_booking.clone(),ma_tai_xe:"TX-TEST".into()})).await.unwrap();
            let _=crate::handlers::driver_respond(State(state.clone()),AuthUser(Some(claims("driver","TX-TEST"))),Json(crate::handlers::DriverRespondReq{ma_dat_xe:driven_booking.clone(),ma_tai_xe:String::new(),tra_loi:"Nhận".into(),li_do_tu_choi:String::new()})).await.unwrap();
            let ready=crate::contracts::review(State(state.clone()),AuthUser(Some(owner.clone())),Path(driven_contract.clone())).await.unwrap().0;
            assert_eq!(ready["confirmation"]["canAccept"],true);assert_eq!(ready["driver"]["hoTen"],"Test Driver");assert!(ready["driver"].get("donGiaCongNgay").is_none());
            assert!(parse_datetime_ms(ready["confirmation"]["deadline"].as_str().unwrap()).unwrap()>=vietnam_now().timestamp_millis()+86_300_000);
            // Deliberately past deadline in this isolated fixture proves paired expiry.
            state.col_d9().update_one(doc!{"maHD":&driven_contract},doc!{"$set":{"confirmationDeadline":(vietnam_now()-chrono::Duration::seconds(1)).to_rfc3339()}}).await.unwrap();
            assert_eq!(crate::contracts::expire_pending(&state).await.unwrap(),1);
            assert_eq!(state.col_d8().find_one(doc!{"maDatXe":&driven_booking}).await.unwrap().unwrap().trang_thai,"Quá hạn");assert_eq!(state.col_d9().find_one(doc!{"maHD":&driven_contract}).await.unwrap().unwrap().trang_thai,"Quá hạn");
            assert!(crate::contracts::accept(State(state.clone()),AuthUser(Some(owner.clone())),Path(driven_contract.clone()),axum::body::Bytes::new()).await.is_err());

            // Entire new flow continues through handover, return and exact-once settlement.
            let journey=crate::handlers::submit_booking(State(state.clone()),AuthUser(Some(owner.clone())),Json(make_request(40,false,""))).await.unwrap().0;
            let journey_paid=confirm(State(state.clone()),AuthUser(Some(staff.clone())),Path(journey["paymentId"].as_str().unwrap().into()),Json(ConfirmRequest{bank_reference:"MB-JOURNEY-DEPOSIT".into(),amount_received:500_000})).await.unwrap().0;
            let journey_contract=journey_paid["contractId"].as_str().unwrap().to_string();
            assert_eq!(state.col_d10().count_documents(doc!{"maHD":&journey_contract}).await.unwrap(),0);
            let _=crate::contracts::accept(State(state.clone()),AuthUser(Some(owner.clone())),Path(journey_contract.clone()),axum::body::Bytes::new()).await.unwrap();
            let start=journey["bookingDraft"]["thoiGianNhan"].as_str().unwrap().to_string();
            let end=journey["bookingDraft"]["thoiGianTraDuKien"].as_str().unwrap().to_string();
            let _=crate::handlers::handover_car(State(state.clone()),AuthUser(Some(staff.clone())),Json(crate::handlers::HandoverReq{ma_hd:journey_contract.clone(),xac_nhan_giay_to:true,ma_tai_xe_nhan_xe:String::new(),thoi_gian_giao:start,km_luc_giao:0,muc_nhien_lieu_luc_giao:100,tinh_trang_luc_giao:"Isolated fixture handover".into()})).await.unwrap();
            assert_eq!(state.col_d9().find_one(doc!{"maHD":&journey_contract}).await.unwrap().unwrap().trang_thai,"Đang thuê");
            let _=crate::handlers::return_car(State(state.clone()),AuthUser(Some(staff.clone())),Json(crate::handlers::ReturnCarReq{ma_hd:journey_contract.clone(),thoi_gian_tra:end,thoi_gian_don_khach:String::new(),thoi_gian_tra_khach:String::new(),km_luc_tra:100,muc_nhien_lieu_luc_tra:100,tinh_trang_luc_tra:"Isolated fixture return".into(),mo_ta_hu_hong:String::new(),chi_phi_hu_hong_uoc_tinh:0})).await.unwrap();
            let returned=state.col_d9().find_one(doc!{"maHD":&journey_contract}).await.unwrap().unwrap();
            assert_eq!(returned.trang_thai,"Đã trả xe");
            let journey_bill=returned.bang_tinh_tien.unwrap();assert_eq!(journey_bill.tong_tien,2_000_000);assert_eq!(journey_bill.tien_coc_da_tru,500_000);assert_eq!(journey_bill.so_tien_phai_tra,1_500_000);
            let final_payment=create_for_reference(&state,&owner,"rental",&journey_contract).await.unwrap();
            let _=submitted(State(state.clone()),AuthUser(Some(owner.clone())),Path(final_payment.id.clone())).await.unwrap();
            assert_eq!(state.col_d10().count_documents(doc!{"maHD":&journey_contract}).await.unwrap(),0);
            let _=confirm(State(state.clone()),AuthUser(Some(staff.clone())),Path(final_payment.id.clone()),Json(ConfirmRequest{bank_reference:"MB-JOURNEY-FINAL".into(),amount_received:1_500_000})).await.unwrap();
            let _=confirm(State(state.clone()),AuthUser(Some(staff.clone())),Path(final_payment.id.clone()),Json(ConfirmRequest{bank_reference:"mb-journey-final".into(),amount_received:1_500_000})).await.unwrap();
            assert_eq!(state.col_d10().count_documents(doc!{"maHD":&journey_contract}).await.unwrap(),1);
            assert_eq!(state.col_d9().find_one(doc!{"maHD":&journey_contract}).await.unwrap().unwrap().trang_thai,"Đã thanh toán");
            let settled=state.col_d10().find_one(doc!{"maHD":&journey_contract}).await.unwrap().unwrap();assert_eq!(settled.tong_tien,2_000_000);assert_eq!(settled.tien_coc_da_tru,500_000);assert_eq!(settled.so_tien_thanh_toan,1_500_000);assert_eq!(settled.ma_giao_dich,"MB-JOURNEY-FINAL");
        }).catch_unwind().await;
        // The name is generated above, never read from an environment variable.
        assert_eq!(state.db.name(),name);
        assert!(name.starts_with("rcms_payment_test_"));
        state.db.drop().await.expect("Remove only the isolated test database.");
        assert!(state.db.list_collection_names().await.expect("Verify isolated database cleanup.").is_empty());
        println!("Isolated payment test database dropped and verified empty: {name}");
        if let Err(panic)=outcome {std::panic::resume_unwind(panic);}
    }
}
