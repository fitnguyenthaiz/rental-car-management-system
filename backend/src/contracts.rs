use axum::{body::Bytes, extract::{Path, State}, http::StatusCode, Json};
use mongodb::{bson::{doc, oid::ObjectId}, ClientSession};
use serde::Deserialize;
use serde_json::{json, Value};
use crate::{auth::{require_roles, AuthUser, Claims}, db::AppState,
    models::{HopDongThue, PhieuDatXe}, payments::PaymentRequest, time::{parse_datetime_ms, vietnam_now}};

type ApiError = (StatusCode, Json<Value>);
pub const PENDING_ACCEPTANCE: &str = "Chờ KH xác nhận";
fn err(status:StatusCode, reason:&str)->ApiError{(status,Json(json!({"ok":false,"reason":reason})))}
fn db_err(_:mongodb::error::Error)->ApiError{err(StatusCode::SERVICE_UNAVAILABLE,"Chưa lưu được hợp đồng. Hãy tải lại trạng thái trước khi thao tác lại.")}
fn stamp()->String{vietnam_now().to_rfc3339()}
fn owner(claims:&Claims, id:&str)->bool{claims.role=="customer"&&!claims.linked_entity_id.is_empty()&&claims.linked_entity_id==id}

pub fn deadline(pickup:&str,ready:&str)->String{
    let ready_ms=parse_datetime_ms(ready).unwrap_or_else(||vietnam_now().timestamp_millis());
    let ms=parse_datetime_ms(pickup).unwrap_or(ready_ms).max(ready_ms)+86_400_000;
    chrono::DateTime::from_timestamp_millis(ms).unwrap().with_timezone(&vietnam_now().offset().to_owned()).to_rfc3339()
}

// Called only inside the same transaction that records a real deposit receipt.
pub async fn insert_pending(state:&AppState,claims:&Claims,b:&PhieuDatXe,p:&PaymentRequest,session:&mut ClientSession)->Result<String,ApiError>{
    if let Some(h)=state.col_d9().find_one(doc!{"maDatXe":&b.ma_dat_xe}).session(&mut *session).await.map_err(db_err)?{
        return Ok(h.ma_hd);
    }
    let customer=match &p.customer_snapshot{Some(c)=>c.clone(),None=>state.col_d4().find_one(doc!{"maKH":&b.ma_kh}).session(&mut *session).await.map_err(db_err)?.ok_or_else(||err(StatusCode::CONFLICT,"Thiếu hồ sơ khách hàng để lập hợp đồng."))?};
    let car=match &p.car_snapshot{Some(c)=>c.clone(),None=>state.col_d2().find_one(doc!{"maXe":&b.ma_xe}).session(&mut *session).await.map_err(db_err)?.ok_or_else(||err(StatusCode::CONFLICT,"Thiếu hồ sơ xe để lập hợp đồng."))?};
    let car_type=match &p.car_type_snapshot{Some(c)=>Some(c.clone()),None=>state.col_d1().find_one(doc!{"maLoaiXe":&b.ma_loai_xe}).session(&mut *session).await.map_err(db_err)?};
    let current_car=state.col_d2().find_one(doc!{"maXe":&b.ma_xe}).session(&mut *session).await.map_err(db_err)?;
    let current_customer=state.col_d4().find_one(doc!{"maKH":&b.ma_kh}).session(&mut *session).await.map_err(db_err)?;
    let eligible=current_customer.as_ref().is_some_and(|c|c.trang_thai!="Cấm thuê"&&c.diem_uy_tin>0&&(b.hinh_thuc_thue!="Tự lái"||!c.so_gplx.trim().is_empty()));
    let ready=eligible&&b.hinh_thuc_thue!="Có tài xế"&&current_car.as_ref().is_some_and(|c|c.trang_thai=="Sẵn sàng")&&parse_datetime_ms(&b.thoi_gian_tra_du_kien).unwrap_or(0)>vietnam_now().timestamp_millis();
    let ready_at=if ready{stamp()}else{String::new()};
    let h=HopDongThue{
        ma_hd:format!("HD{}",ObjectId::new().to_hex().to_uppercase()),ma_dat_xe:b.ma_dat_xe.clone(),ngay_lap:vietnam_now().format("%Y-%m-%d").to_string(),
        ma_nv_lap:if claims.linked_entity_id.is_empty(){claims.sub.clone()}else{claims.linked_entity_id.clone()},ma_kh:b.ma_kh.clone(),ma_xe:b.ma_xe.clone(),
        hinh_thuc_thue:b.hinh_thuc_thue.clone(),ma_tai_xe:b.ma_tai_xe.clone(),thoi_gian_nhan_du_kien:b.thoi_gian_nhan.clone(),thoi_gian_tra_du_kien:b.thoi_gian_tra_du_kien.clone(),diem_don:b.diem_don.clone(),
        don_gia_thue:b.don_gia_thue,phu_phi_qua_gio:b.phu_phi_qua_gio,phu_phi_thieu_nhien_lieu:b.phu_phi_thieu_nhien_lieu,phi_tai_xe_ngay:b.phi_tai_xe_ngay,tien_coc_da_thu:b.tien_coc,
        ma_voucher:b.ma_voucher.clone(),ti_le_giam:b.ti_le_giam,ti_le_phu_thu:b.ti_le_phu_thu,trang_thai:PENDING_ACCEPTANCE.into(),
        thoi_gian_giao:String::new(),km_luc_giao:None,muc_nhien_lieu_luc_giao:None,tinh_trang_luc_giao:String::new(),ma_nv_giao:String::new(),
        thoi_gian_tra:String::new(),thoi_gian_don_khach:String::new(),thoi_gian_tra_khach:String::new(),km_luc_tra:None,muc_nhien_lieu_luc_tra:None,tinh_trang_luc_tra:String::new(),mo_ta_hu_hong:String::new(),chi_phi_hu_hong_uoc_tinh:0,ma_nv_nhan:String::new(),bang_tinh_tien:None,
        customer_acceptance_required:true,customer_accepted_at:String::new(),confirmation_deadline:if ready{deadline(&b.thoi_gian_nhan,&ready_at)}else{String::new()},confirmation_ready_at:ready_at,
        customer_snapshot:Some(customer),car_snapshot:Some(car),car_type_snapshot:car_type,driver_snapshot:None,
    };
    state.col_d9().insert_one(&h).session(&mut *session).await.map_err(db_err)?;
    Ok(h.ma_hd)
}

pub async fn readiness(state:&AppState,h:&HopDongThue,b:&PhieuDatXe)->Result<(bool,String,Option<Value>),ApiError>{
    if b.trang_thai!="Đã xác nhận"&&b.trang_thai!="Đã lập HĐ"{return Ok((false,"Phiếu đặt xe đã đóng hoặc đang chờ hoàn cọc.".into(),None));}
    let customer=state.col_d4().find_one(doc!{"maKH":&h.ma_kh}).await.map_err(db_err)?;
    let Some(customer)=customer else{return Ok((false,"Chưa xác minh được hồ sơ khách hàng. Nhân viên cần xử lý; chưa tính quá hạn xác nhận.".into(),None));};
    if customer.trang_thai=="Cấm thuê"||customer.diem_uy_tin<=0{return Ok((false,"Hồ sơ hiện không đủ điều kiện thuê xe (Cấm thuê hoặc 0 điểm uy tín). Liên hệ nhân viên xử lý, không tự xác nhận hay tính mất cọc.".into(),None));}
    if h.hinh_thuc_thue=="Tự lái"&&customer.so_gplx.trim().is_empty(){return Ok((false,"Hồ sơ tự lái chưa có GPLX hợp lệ. Nhân viên cần kiểm tra; chưa tính quá hạn xác nhận hay mất cọc.".into(),None));}
    if h.confirmation_ready_at.is_empty()&&parse_datetime_ms(&b.thoi_gian_tra_du_kien).unwrap_or(0)<=vietnam_now().timestamp_millis(){return Ok((false,"Lịch thuê dự kiến đã qua trước khi cửa hàng sẵn sàng. Cần sắp xếp lại hoặc hoàn cọc; không tự tính mất cọc.".into(),None));}
    let car=state.col_d2().find_one(doc!{"maXe":&h.ma_xe}).await.map_err(db_err)?;
    if car.as_ref().map(|c|c.trang_thai.as_str())!=Some("Sẵn sàng"){return Ok((false,"Cửa hàng chưa có xe sẵn sàng. Chưa tính quá hạn xác nhận; liên hệ nhân viên sắp xếp hoặc hoàn cọc.".into(),None));}
    if h.hinh_thuc_thue=="Có tài xế"{
        if b.trang_thai_phan_cong!="Đã nhận"||b.ma_tai_xe.is_empty(){return Ok((false,"Đang chờ tài xế nhận chuyến. Chưa tính quá hạn xác nhận hợp đồng.".into(),None));}
        let d=state.col_d12().find_one(doc!{"maTaiXe":&b.ma_tai_xe,"trangThai":"Đang làm","diemUyTin":{"$gt":0}}).await.map_err(db_err)?;
        if let Some(d)=d{return Ok((true,String::new(),Some(json!({"maTaiXe":d.ma_tai_xe,"hoTen":d.ho_ten,"sdt":d.sdt,"soGPLX":d.so_gplx,"hangGPLX":d.hang_gplx}))));}
        return Ok((false,"Tài xế chưa sẵn sàng. Nhân viên cần phân công lại; chưa tính quá hạn xác nhận.".into(),None));
    }
    Ok((true,String::new(),None))
}

// Store/driver delays stop the clock; becoming ready starts a full 24h window.
pub async fn refresh_readiness(state:&AppState,h:&mut HopDongThue,b:&PhieuDatXe)->Result<(bool,String),ApiError>{
    let (ready,reason,driver)=readiness(state,h,b).await?;
    if !h.customer_acceptance_required||h.trang_thai!=PENDING_ACCEPTANCE{return Ok((ready,reason));}
    let mut changed=false;
    if ready&&h.confirmation_ready_at.is_empty(){h.confirmation_ready_at=stamp();h.confirmation_deadline=deadline(&h.thoi_gian_nhan_du_kien,&h.confirmation_ready_at);changed=true;}
    if !ready&&!h.confirmation_ready_at.is_empty(){h.confirmation_ready_at.clear();h.confirmation_deadline.clear();changed=true;}
    if h.ma_tai_xe!=b.ma_tai_xe||h.driver_snapshot!=driver{h.ma_tai_xe=b.ma_tai_xe.clone();h.driver_snapshot=driver.clone();changed=true;}
    if changed{
        state.col_d9().update_one(doc!{"maHD":&h.ma_hd,"trangThai":PENDING_ACCEPTANCE,"customerAcceptedAt":""},doc!{"$set":{"confirmationReadyAt":&h.confirmation_ready_at,"confirmationDeadline":&h.confirmation_deadline,"maTaiXe":&h.ma_tai_xe,"driverSnapshot":mongodb::bson::to_bson(&driver).unwrap_or(mongodb::bson::Bson::Null)}}).await.map_err(db_err)?;
    }
    Ok((ready,reason))
}
pub async fn refresh_booking(state:&AppState,id:&str)->Result<(),ApiError>{
    if let Some(mut h)=state.col_d9().find_one(doc!{"maDatXe":id,"trangThai":PENDING_ACCEPTANCE,"customerAcceptanceRequired":true}).await.map_err(db_err)?{
        if let Some(b)=state.col_d8().find_one(doc!{"maDatXe":id}).await.map_err(db_err)?{refresh_readiness(state,&mut h,&b).await?;}
    }Ok(())
}

// Close only unstarted contracts, together with their booking and voucher.
pub async fn close_booking(state:&AppState,b:&PhieuDatXe,status:&str,release_voucher:bool)->Result<(),ApiError>{
    let mut session=state.client.start_session().await.map_err(db_err)?;session.start_transaction().await.map_err(db_err)?;
    let result=async{
        let h=state.col_d9().find_one(doc!{"maDatXe":&b.ma_dat_xe}).session(&mut session).await.map_err(db_err)?;
        if h.as_ref().is_some_and(|h|!matches!(h.trang_thai.as_str(),PENDING_ACCEPTANCE|"Chờ giao xe"|"Đã hủy"|"Quá hạn")){return Err(err(StatusCode::CONFLICT,"Hợp đồng đã bắt đầu thực hiện, không thể hủy phiếu đặt."));}
        let r=state.col_d8().update_one(doc!{"maDatXe":&b.ma_dat_xe,"trangThai":&b.trang_thai},doc!{"$set":{"trangThai":status,"trangThaiPhanCong":"Không cần","maTaiXe":"","thoiDiemHuyQuaHan":stamp()}}).session(&mut session).await.map_err(db_err)?;
        if r.modified_count!=1{return Err(err(StatusCode::CONFLICT,"Phiếu đặt vừa được xử lý. Hãy tải lại trạng thái."));}
        state.col_d9().update_one(doc!{"maDatXe":&b.ma_dat_xe,"trangThai":{"$in":[PENDING_ACCEPTANCE,"Chờ giao xe"]}},doc!{"$set":{"trangThai":if status=="Quá hạn"{"Quá hạn"}else{"Đã hủy"}}}).session(&mut session).await.map_err(db_err)?;
        if release_voucher&&!b.ma_voucher.is_empty(){state.col_d13().update_one(doc!{"maVoucher":&b.ma_voucher,"maDatXeDaDung":&b.ma_dat_xe},doc!{"$set":{"trangThai":"Chưa dùng","maDatXeDaDung":""}}).session(&mut session).await.map_err(db_err)?;}
        Ok(())
    }.await;
    if let Err(e)=result{let _=session.abort_transaction().await;return Err(e);}session.commit_transaction().await.map_err(db_err)?;Ok(())
}

pub async fn expire_pending(state:&AppState)->Result<usize,ApiError>{
    use futures::TryStreamExt;
    let rows=state.col_d9().find(doc!{"customerAcceptanceRequired":true,"trangThai":PENDING_ACCEPTANCE}).await.map_err(db_err)?.try_collect::<Vec<_>>().await.map_err(db_err)?;
    let mut count=0;
    for mut h in rows{
        let Some(b)=state.col_d8().find_one(doc!{"maDatXe":&h.ma_dat_xe}).await.map_err(db_err)?else{continue;};
        let (ready,_)=refresh_readiness(state,&mut h,&b).await?;
        if ready&&!h.confirmation_deadline.is_empty()&&parse_datetime_ms(&h.confirmation_deadline).unwrap_or(i64::MAX)<=vietnam_now().timestamp_millis(){
            close_booking(state,&b,"Quá hạn",false).await?;count+=1;
        }
    }
    Ok(count)
}

async fn read_owned(state:&AppState,claims:&Claims,id:&str)->Result<(HopDongThue,PhieuDatXe),ApiError>{
    let h=state.col_d9().find_one(doc!{"maHD":id}).await.map_err(db_err)?.ok_or_else(||err(StatusCode::NOT_FOUND,"Không tìm thấy hợp đồng."))?;
    if !owner(claims,&h.ma_kh){return Err(err(StatusCode::NOT_FOUND,"Không tìm thấy hợp đồng."));}
    let b=state.col_d8().find_one(doc!{"maDatXe":&h.ma_dat_xe}).await.map_err(db_err)?.ok_or_else(||err(StatusCode::NOT_FOUND,"Không tìm thấy phiếu đặt xe."))?;
    Ok((h,b))
}
pub async fn review(State(state):State<AppState>,auth:AuthUser,Path(id):Path<String>)->Result<Json<Value>,ApiError>{
    let claims=require_roles(&auth,&["customer"])?;
    let _guard=state.booking_lock.lock().await;
    let (mut h,b)=read_owned(&state,claims,&id).await?;
    let (ready,mut reason)=refresh_readiness(&state,&mut h,&b).await?;
    let expired=!h.confirmation_deadline.is_empty()&&parse_datetime_ms(&h.confirmation_deadline).unwrap_or(i64::MAX)<=vietnam_now().timestamp_millis();
    if expired{reason="Đã hết hạn xác nhận. Liên hệ nhân viên kiểm tra tình trạng và tiền cọc.".into();}
    if h.trang_thai!=PENDING_ACCEPTANCE{reason=if h.customer_accepted_at.is_empty(){"Hợp đồng không còn chờ xác nhận.".into()}else{"Bạn đã xác nhận hợp đồng này.".into()};}
    let customer=match &h.customer_snapshot{Some(v)=>Some(v.clone()),None=>state.col_d4().find_one(doc!{"maKH":&h.ma_kh}).await.map_err(db_err)?};
    let car=match &h.car_snapshot{Some(v)=>Some(v.clone()),None=>state.col_d2().find_one(doc!{"maXe":&h.ma_xe}).await.map_err(db_err)?};
    let car_type=match &h.car_type_snapshot{Some(v)=>Some(v.clone()),None=>state.col_d1().find_one(doc!{"maLoaiXe":&b.ma_loai_xe}).await.map_err(db_err)?};
    let days=((parse_datetime_ms(&h.thoi_gian_tra_du_kien).unwrap_or(0)-parse_datetime_ms(&h.thoi_gian_nhan_du_kien).unwrap_or(0)) as f64/86_400_000.0).ceil().max(1.0) as i64;
    let base=days*h.don_gia_thue;let surcharge=(base as f64*h.ti_le_phu_thu).round() as i64;let discount=(base as f64*h.ti_le_giam).round() as i64;let driver_fee=days*h.phi_tai_xe_ngay;
    let total=base+surcharge-discount+driver_fee;
    Ok(Json(json!({"ok":true,"readOnly":true,"contract":h,"booking":b,"customer":customer,"car":car,"carType":car_type,"driver":h.driver_snapshot,
        "rental":{"days":days,"estimatedTotal":total,"deposit":h.tien_coc_da_thu,"estimatedRemainder":total-h.tien_coc_da_thu,"lineItems":[{"label":"Tiền thuê xe dự kiến","amount":base},{"label":"Phụ thu uy tín","amount":surcharge},{"label":"Giảm giá","amount":-discount},{"label":"Phí tài xế","amount":driver_fee}]},
        "confirmation":{"required":h.customer_acceptance_required,"acceptedAt":h.customer_accepted_at,"readyAt":h.confirmation_ready_at,"deadline":h.confirmation_deadline,"canAccept":ready&&!expired&&h.trang_thai==PENDING_ACCEPTANCE,"reason":reason,
            "forfeitNote":"Vui lòng xác nhận hợp đồng trước hạn hiển thị. Hạn áp dụng là mốc muộn hơn giữa 24 giờ sau giờ nhận xe dự kiến và 24 giờ sau khi hợp đồng, xe và tài xế đã sẵn sàng. Quá hạn do khách không xác nhận có thể hủy phiếu và mất cọc. Không tính quá hạn hoặc mất cọc do cửa hàng hay tài xế chưa sẵn sàng. Tổng thanh toán cuối cùng được quyết toán khi trả xe; mọi hoàn cọc được nhân viên đối soát thủ công."}})))
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct EmptyAcceptance{}
pub async fn accept(State(state):State<AppState>,auth:AuthUser,Path(id):Path<String>,body:Bytes)->Result<Json<Value>,ApiError>{
    let claims=require_roles(&auth,&["customer"])?;
    if !body.is_empty()&&serde_json::from_slice::<EmptyAcceptance>(&body).is_err(){return Err(err(StatusCode::BAD_REQUEST,"Xác nhận hợp đồng không nhận dữ liệu chỉnh sửa hồ sơ, lịch thuê hoặc giá."));}
    let _guard=state.booking_lock.lock().await;
    let (mut h,b)=read_owned(&state,claims,&id).await?;
    if h.customer_acceptance_required&&!h.customer_accepted_at.is_empty()&&matches!(h.trang_thai.as_str(),"Chờ giao xe"|"Đang thuê"|"Đã trả xe"|"Đã thanh toán"){return Ok(Json(json!({"ok":true,"contract":h,"message":"Hợp đồng đã được bạn xác nhận."})));}
    if !h.customer_acceptance_required||h.trang_thai!=PENDING_ACCEPTANCE||b.trang_thai!="Đã xác nhận"{return Err(err(StatusCode::CONFLICT,"Hợp đồng không còn chờ khách hàng xác nhận."));}
    let (ready,reason)=refresh_readiness(&state,&mut h,&b).await?;
    if !ready{return Err(err(StatusCode::CONFLICT,&reason));}
    if parse_datetime_ms(&h.confirmation_deadline).unwrap_or(0)<=vietnam_now().timestamp_millis(){return Err(err(StatusCode::CONFLICT,"Đã hết hạn xác nhận hợp đồng. Liên hệ nhân viên để kiểm tra tiền cọc."));}
    let mut session=state.client.start_session().await.map_err(db_err)?;session.start_transaction().await.map_err(db_err)?;
    let accepted_at=stamp();
    let result=async{
        let r=state.col_d9().update_one(doc!{"maHD":&id,"trangThai":PENDING_ACCEPTANCE,"customerAcceptedAt":""},doc!{"$set":{"trangThai":"Chờ giao xe","customerAcceptedAt":&accepted_at}}).session(&mut session).await.map_err(db_err)?;
        if r.modified_count!=1{return Err(err(StatusCode::CONFLICT,"Hợp đồng vừa được xử lý, hãy tải lại."));}
        let r=state.col_d8().update_one(doc!{"maDatXe":&b.ma_dat_xe,"trangThai":"Đã xác nhận","maTaiXe":&b.ma_tai_xe,"trangThaiPhanCong":&b.trang_thai_phan_cong},doc!{"$set":{"trangThai":"Đã lập HĐ"}}).session(&mut session).await.map_err(db_err)?;
        if r.modified_count!=1{return Err(err(StatusCode::CONFLICT,"Phiếu đặt xe vừa thay đổi, chưa thể xác nhận."));}Ok(())
    }.await;
    if let Err(e)=result{let _=session.abort_transaction().await;return Err(e);}session.commit_transaction().await.map_err(db_err)?;
    let h=state.col_d9().find_one(doc!{"maHD":&id}).await.map_err(db_err)?.ok_or_else(||err(StatusCode::NOT_FOUND,"Không tìm thấy hợp đồng."))?;
    Ok(Json(json!({"ok":true,"contract":h,"message":"Bạn đã xác nhận hợp đồng. Vui lòng nhận xe đúng lịch đã ghi trong hợp đồng."})))
}

#[cfg(test)]mod tests{use super::*;
    #[test]fn acceptance_rejects_editable_payload(){assert!(serde_json::from_str::<EmptyAcceptance>("{}").is_ok());for value in [r#"{"maXe":"fake"}"#,r#"{"donGiaThue":1}"#,r#"{"customer":{"hoTen":"changed"}}"#]{assert!(serde_json::from_str::<EmptyAcceptance>(value).is_err());}}
    #[test]fn delayed_readiness_gets_full_day(){let ready="2026-12-05T10:00:00+07:00";assert_eq!(parse_datetime_ms(&deadline("2026-12-01T09:00:00+07:00",ready)).unwrap()-parse_datetime_ms(ready).unwrap(),86_400_000);assert_eq!(parse_datetime_ms(&deadline("2026-12-10T09:00:00+07:00",ready)).unwrap(),parse_datetime_ms("2026-12-11T09:00:00+07:00").unwrap());}
}
