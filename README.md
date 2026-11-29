<div align="center">

<img src="assets/images/rcms-logo-transparent.png" alt="RCMS Logo" width="180" />

# RCMS — Rental Car Management System

**Hệ thống Quản lý Thuê Xe Tự Lái & Có Tài Xế Toàn Diện**

[![Project Views](https://api.visitorbadge.io/api/visitors?path=https%3A%2F%2Fgithub.com%2Ffitnguyenthaiz%2Frental-car-management-system&label=PROJECT%20VIEWS&labelColor=%230f172a&countColor=%230284c7&style=for-the-badge)](https://github.com/fitnguyenthaiz/rental-car-management-system)
[![Rust](https://img.shields.io/badge/Backend-Rust%20%2B%20Axum%200.7-orange?style=for-the-badge&logo=rust)](https://www.rust-lang.org/)
[![MongoDB](https://img.shields.io/badge/Database-MongoDB%20Atlas-47A248?style=for-the-badge&logo=mongodb&logoColor=white)](https://www.mongodb.com/)
[![Three.js](https://img.shields.io/badge/3D%20Showcase-Three.js-000000?style=for-the-badge&logo=three.js&logoColor=white)](https://threejs.org/)
[![Render](https://img.shields.io/badge/Deploy-Render%20Ready-46E3B7?style=for-the-badge&logo=render&logoColor=black)](https://render.com/)

[Giới thiệu](#-giới-thiệu) •
[Tính năng nổi bật](#-tính-năng-nổi-bật) •
[Kiến trúc hệ thống](#-kiến-trúc-hệ-thống) •
[Cài đặt & Chạy local](#-cài-đặt--chạy-local) •
[API Endpoints](#-api-endpoints-chính) •
[Triển khai Render](#-triển-khai-lên-render)

</div>

---

## 📖 Giới thiệu

**RCMS (Rental Car Management System)** là nền tảng web quản lý vận hành bãi thuê xe tự lái và có tài xế. Hệ thống kết hợp **Backend Rust (Axum)** hiệu năng cao, **MongoDB Atlas** lưu trữ dữ liệu phi quan hệ linh hoạt, cùng giao diện **Frontend Vanilla ES Modules + Three.js** mượt mà với mô hình xe 3D trực quan ngay tại trang chủ.

Hệ thống được thiết kế theo mô hình phân quyền chặt chẽ (**RBAC**), hỗ trợ đầy đủ vòng đời thuê xe từ lúc khách hàng đặt xe, duyệt hợp đồng điện tử, thanh toán QR/tiền mặt, giao nhận xe tại bãi đỗ 2D cho đến bảo trì, xử lý phạt nguội và tính lương nhân sự.

---

## ✨ Tính năng nổi bật

### 🚗 Trải nghiệm Khách hàng & Showroom 3D
- **Hero 3D Showcase**: Tích hợp `Three.js` & `GLTFLoader` hiển thị mô hình xe 3D (`porschecarreragt2004.glb`) kết hợp hiệu ứng cuộn mượt `Lenis`.
- **Đặt xe linh hoạt**: Chọn thuê xe tự lái hoặc có tài xế, kiểm tra lịch trống theo thời gian thực với khóa đồng thời (`booking_lock`) chống đặt trùng.
- **Hợp đồng điện tử**: Xem chi tiết và xác nhận ký hợp đồng trực tuyến (`/api/contracts/:id/review`, `/api/contracts/:id/accept`).
- **Thanh toán đa phương thức**: Hỗ trợ tiền mặt, thanh toán online và chuyển khoản qua mã QR (`/payment/:id`) kèm luồng xác nhận/từ chối/hủy giao dịch.

### 🧭 Phân hệ Vận hành (Ops) & Quản trị (Admin)
- **Phân quyền đa vai trò**:
  - `Customer` (`/dashboard`): Quản lý hồ sơ, bằng lái (GPLX), CCCD, điểm uy tín, hạng thành viên, lịch sử đặt xe và thanh toán.
  - `Admin` (`/dashboard/admin`): Quản trị người dùng, xem sơ đồ ERD trực quan (`erd-view.js`), tải mô hình dữ liệu MongoDB Compass (`.mdm`), cấu hình và reseed dữ liệu.
  - `Manager / Ops` (`/dashboard/manager`, `/dashboard/ops`): Điều phối hợp đồng, giao/nhận xe (`handover` / `return`), tính phụ phí quá giờ & nhiên liệu, phân công tài xế và ca trực.
  - `Staff` (`/dashboard/staff`): Kiểm tra thông tin khách hàng, ghi nhận phạt nguội, điểm danh và xử lý thanh toán tại quầy.
  - `Tech` (`/dashboard/tech`): Quản lý phiếu bảo trì xe, cập nhật số km và trạng thái kỹ thuật.
  - `Driver` (`/dashboard/driver`): Nhận/từ chối chuyến xe được điều phối và theo dõi bảng lương.
- **Bản đồ bãi đỗ xe 2D (`parking-2d.js`)**: Theo dõi và cập nhật vị trí ô đỗ (`vi_tri_o`) của từng xe trong bãi trực quan.
- **Báo cáo & Tác vụ định kỳ**: Tự động chạy scheduler nền bằng Tokio (`run_scheduler`), hỗ trợ tính lương nhân viên/tài xế, tổng hợp doanh thu và chạy các batch job.

### 🔒 Bảo mật
- Mã hóa mật khẩu bằng thuật toán **Argon2**.
- Xác thực phiên làm việc bằng **JWT (HMAC-SHA256)** lưu trong Cookie bảo mật (`COOKIE_SECURE`).
- Middleware chặn truy cập các file nhạy cảm (`.env`, mã nguồn Rust, tài liệu nội bộ) và kiểm soát cache hợp lý.

---

## 🏗 Kiến trúc hệ thống

```mermaid
flowchart LR
    Client["🌐 Browser Frontend<br/>(HTML/CSS/JS + Three.js + Lenis)"]
    Axum["🦀 Rust Backend<br/>(Axum 0.7 + Tokio)"]
    Scheduler["⏱ Background Scheduler<br/>(Tokio Task)"]
    Mongo[("🍃 MongoDB Atlas<br/>(rcms_db)")]

    Client <-->|"HTTP / REST API & Static Assets"| Axum
    Axum <-->|"MongoDB Rust Driver 3.2"| Mongo
    Scheduler <-->|"Cron / Expiry Checks"| Mongo
```

### Cấu trúc thư mục

```text
rental-car-management-system/
├── backend/                  # Mã nguồn Rust Backend (Axum + MongoDB)
│   ├── src/
│   │   ├── main.rs           # Entry point, routing, middleware, static serving
│   │   ├── auth.rs           # Xác thực Argon2 & JWT HMAC-SHA256
│   │   ├── db.rs             # Kết nối MongoDB Atlas & đánh index
│   │   ├── models.rs         # Định nghĩa Struct dữ liệu (Xe, LoaiXe, KhachHang...)
│   │   ├── handlers.rs       # Xử lý nghiệp vụ & background scheduler
│   │   ├── contracts.rs      # Luồng duyệt & xác nhận hợp đồng
│   │   ├── payments.rs       # Luồng thanh toán & xác nhận chuyển khoản
│   │   ├── seed.rs           # Khởi tạo dữ liệu mẫu (khi bật opt-in)
│   │   └── time.rs           # Tiện ích xử lý thời gian
│   ├── examples/             # Script kiểm tra schema thanh toán
│   ├── Cargo.toml            # Dependencies của Rust
│   └── .env.example          # Mẫu biến môi trường
├── assets/
│   ├── images/               # Hình ảnh xe, logo, QR thanh toán & file 3D .glb
│   └── vendor/               # Thư viện frontend (Three.js, GLTFLoader, Lenis)
├── css/                      # Design tokens, layout, components & pages CSS
├── js/
│   ├── views/                # Các module giao diện theo vai trò & chức năng
│   ├── api.js                # Giao tiếp REST API với backend
│   ├── hero-3d-stage.js      # Khởi tạo sân khấu 3D trang chủ
│   └── ...
├── index.html                # Trang chủ Showroom 3D
├── login.html / signup.html  # Trang đăng nhập & đăng ký
├── dashboard.html            # Cổng thông tin khách hàng
├── ops.html                  # Bảng điều khiển vận hành (Manager/Staff/Tech/Driver)
├── admin.html                # Bảng điều khiển quản trị viên
├── payment.html              # Trang thanh toán & hiển thị QR
├── rcms_db_27_11_2026.mdm    # File mô hình cơ sở dữ liệu MongoDB Compass
├── render.yaml               # Cấu hình Render Blueprint
└── server.py                 # HTTP server Python thuần để preview nhanh Frontend
```

---

## 🚀 Cài đặt & Chạy local

### Yêu cầu hệ thống
- [Rust & Cargo](https://www.rust-lang.org/tools/install) (khuyên dùng toolchain `1.100.0` hoặc bản stable mới)
- Tài khoản [MongoDB Atlas](https://www.mongodb.com/atlas) (hoặc MongoDB server có kết nối URI)
- *(Tùy chọn)* Python 3 nếu chỉ muốn preview giao diện tĩnh bằng `server.py`

### 1. Clone dự án
```bash
git clone https://github.com/fitnguyenthaiz/rental-car-management-system.git
cd rental-car-management-system
```

### 2. Cấu hình biến môi trường
Sao chép file mẫu `backend/.env.example` thành `backend/.env`:
```bash
cp backend/.env.example backend/.env
```
Mở `backend/.env` và cập nhật các thông số của bạn:
```env
MONGODB_URI=mongodb+srv://<db_username>:<url_encoded_db_password>@<cluster_hostname>/?retryWrites=true&w=majority
MONGODB_DB=rcms_db
JWT_SECRET=<chuoi_ngau_nhien_toi_thieu_32_bytes>
PORT=8080
COOKIE_SECURE=false
SEED_DEMO_DATA=false
```
> **Lưu ý:** Nếu mật khẩu MongoDB chứa ký tự đặc biệt, hãy URL-encode trước khi đưa vào `MONGODB_URI`. `JWT_SECRET` bắt buộc phải có độ dài tối thiểu **32 bytes**.

### 3. Khởi chạy Fullstack (Rust Backend + Frontend)
```bash
cargo run --manifest-path backend/Cargo.toml
```
Sau khi kết nối MongoDB Atlas thành công, server sẽ lắng nghe tại:
👉 **http://localhost:8080**

*(Nếu chỉ muốn xem nhanh giao diện tĩnh không cần backend/database, bạn có thể chạy `python server.py --port 8080`, tuy nhiên các chức năng đăng nhập và API sẽ không hoạt động.)*

---

## 🔌 API Endpoints chính

| Nhóm | Method & Endpoint | Mô tả |
| :--- | :--- | :--- |
| **System** | `GET /api/health` | Kiểm tra trạng thái sống của server |
| | `GET /api/bootstrap` | Tải dữ liệu khởi tạo cho ứng dụng |
| **Auth** | `POST /api/auth/login` \| `/register` \| `/logout` | Đăng nhập, đăng ký, đăng xuất |
| | `GET /api/auth/me` | Lấy thông tin phiên đăng nhập hiện tại |
| | `POST /api/auth/change-password` | Đổi mật khẩu tài khoản |
| **Fleet & Parking** | `POST /api/cars` \| `/api/car-types` | Thêm, cập nhật hoặc xóa xe / loại xe |
| | `POST /api/parking` | Cập nhật vị trí xe trong bãi đỗ 2D |
| | `POST /api/maintenance/complete` | Hoàn tất phiếu bảo trì xe |
| **Booking & Contract** | `POST /api/bookings` \| `/cancel` \| `/refund` | Đặt xe, hủy đơn, hoàn tiền |
| | `POST /api/contracts` \| `/handover` \| `/return` | Tạo hợp đồng, giao xe và nhận lại xe |
| | `GET /api/contracts/:id/review` \| `POST .../accept` | Xem và xác nhận hợp đồng |
| **Payment** | `POST /api/payments/requests` | Tạo yêu cầu thanh toán QR |
| | `POST /api/payments/:id/confirm` \| `/reject` \| `/cancel` | Xác nhận, từ chối hoặc hủy giao dịch |
| | `POST /api/payments/cash` \| `/online` | Ghi nhận thanh toán tiền mặt / online |
| **Ops & Admin** | `POST /api/drivers/*` \| `/api/staff/*` | Quản lý tài xế, nhân viên, ca trực, lương |
| | `POST /api/reports` \| `/api/batch/:job` | Xuất báo cáo & chạy tác vụ hàng loạt |
| | `GET /api/schema/compass-model` | Tải file mô hình `.mdm` cho MongoDB Compass |

---

## ☁️ Triển khai lên Render

Dự án đã tích hợp sẵn file `render.yaml` và hướng dẫn chi tiết tại [HUONG-DAN-DEPLOY-RENDER.md](HUONG-DAN-DEPLOY-RENDER.md).

Tóm tắt nhanh:
1. Tạo nhánh sạch (hoặc sử dụng nhánh `render-deploy` theo cấu hình `render.yaml`).
2. Trên Render, chọn **New → Blueprint** và kết nối repository này.
3. Nhập biến môi trường `MONGODB_URI` (Render sẽ tự sinh `JWT_SECRET` và thiết lập `COOKIE_SECURE=true`).
4. Thêm các dải **Outbound IP** của Render service vào **Network Access** trên MongoDB Atlas.
5. Kiểm tra endpoint `/api/health` sau khi build hoàn tất.

---

## 📊 Theo dõi lượt xem dự án (Project View Counter)

Badge **Project Views** ở đầu trang được tích hợp thông qua `visitorbadge.io` gắn trực tiếp với URL repository này. Mỗi lượt truy cập trang GitHub của dự án sẽ được tự động thống kê theo thời gian thực mà không cần cấu hình thêm máy chủ hay database riêng.

---

<div align="center">

Được xây dựng với 🦀 **Rust**, 🍃 **MongoDB** và ✨ **Three.js**

</div>
