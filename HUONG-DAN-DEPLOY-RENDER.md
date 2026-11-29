# Đưa RCMS lên GitHub và Render

Ứng dụng triển khai bằng **một Render Web Service chạy Rust**, phục vụ cả HTML/CSS/JS và API. MongoDB vẫn ở Atlas. Không dùng `server.py` làm máy chủ trên Render vì file đó chỉ phục vụ giao diện.

## 1. Bảo vệ thông tin riêng trước khi đẩy code

`.gitignore` đã loại `.env`, Rust `target`, thư mục `output`, ghi chú tài khoản riêng, log và bằng chứng kiểm thử. Các file mã nguồn, `backend/Cargo.lock`, tài nguyên trong `assets` và file mô hình `.mdm` vẫn được giữ. Tài liệu môn học đã được chuyển ra ngoài folder dự án và không cần đưa vào bản triển khai.

Giữ `rcms_db_27_11_2026.mdm` ở thư mục gốc: trang quản trị vẫn dùng file này cho chức năng tải mô hình MongoDB Compass. Giao diện nằm ở các file HTML cùng `css`, `js`, `assets`; backend Rust nằm trong `backend`.

Lịch sử Git local hiện có một commit cũ chứa `.env`, bảng mật khẩu, dữ liệu xuất và file build quá lớn. Thêm `.gitignore` hoặc tạo commit dọn dẹp thông thường không loại chúng khỏi commit cũ. Remote `main` đã tồn tại và khác commit local, vì vậy không force-push đè lên nó.

Trước khi công khai web:

- Trong MongoDB Atlas, đổi mật khẩu database user đã dùng trong URI cũ. Cập nhật URI mới trong `backend/.env` trên máy và biến `MONGODB_URI` trên Render; mật khẩu có ký tự đặc biệt cần URL-encode.
- Dùng một `JWT_SECRET` mới trên Render. Blueprint đã cấu hình Render tự tạo.
- Đổi mật khẩu các tài khoản ứng dụng dùng mật khẩu demo, đặc biệt admin, quản lý và nhân viên. Xóa mật khẩu khỏi mã nguồn không đổi mật khẩu đang nằm trên Atlas.
- Nếu commit cũ đã xuất hiện trên GitHub, nhánh mới bên dưới không xóa bản cũ khỏi GitHub. Cần xử lý riêng lịch sử đã công bố; không dùng lại những thông tin xác thực đó.

## 2. Tạo nhánh deploy có lịch sử sạch

Mở PowerShell tại thư mục dự án hiện tại. Các lệnh này tạo nhánh mới không có commit cha, giữ nhánh `main` cũ ở local và không ghi đè `main` trên GitHub. `git rm --cached` chỉ bỏ theo dõi trong index, không xóa file trên ổ đĩa.

Chạy lần lượt, dừng ngay nếu một lệnh báo lỗi:

```powershell
git checkout --orphan render-deploy
git rm -r --cached .
git add .
git status --short
```

Nếu `render-deploy` đã tồn tại thì dừng, không xóa nhánh hay force-push. Chọn tên nhánh mới và thay đúng tên đó trong `render.yaml` cùng các lệnh bên dưới.

Kiểm tra trước khi commit:

```powershell
git ls-files backend/.env output backend/target tests/evidence "docs-web/New Text Document.txt"
git ls-files .gitignore render.yaml backend/.env.example backend/Cargo.lock index.html
```

Lệnh đầu phải không có kết quả. Lệnh sau phải có các file cấu hình và mã nguồn tương ứng. Chỉ tiếp tục sau khi kiểm tra này đạt:

```powershell
git commit -m "Prepare RCMS for Render deployment"
git rev-list --count HEAD
git push -u origin render-deploy
```

Số commit phải là `1` ở nhánh sạch mới tạo. Chỉ push nhánh `render-deploy`, không dùng `--all`, `--mirror` hoặc force-push. Trong lần chuẩn bị này chưa có thao tác commit, đổi nhánh hay push được thực hiện giúp bạn.

## 3. Tạo dịch vụ Render

### Cách dùng cấu hình có sẵn

Trên Render chọn **New → Blueprint**, kết nối GitHub, chọn repository và nhánh **render-deploy**, dùng file **render.yaml** ở gốc repository. Kiểm tra plan Free, region Singapore và tên service rồi tạo tài nguyên.

Render sẽ yêu cầu nhập `MONGODB_URI`: dùng URI Atlas mới của bạn. Các biến khác được định nghĩa trong Blueprint; `JWT_SECRET` được tự tạo. Giữ `SEED_DEMO_DATA=false` để không khởi tạo dữ liệu mẫu trong database đang dùng.

### Nếu tạo Web Service bằng tay

Chọn **New → Web Service**, kết nối cùng repository rồi điền:

| Mục | Giá trị |
| --- | --- |
| Branch | `render-deploy` |
| Language / Runtime | `Rust` |
| Region | `Singapore` |
| Root Directory | Để trống, dùng gốc repository |
| Build Command | `cargo build --release --locked --jobs 2 --manifest-path backend/Cargo.toml` |
| Start Command | `./backend/target/release/rcms-backend` |
| Health Check Path | `/api/health` |
| Instance Type | `Free` để thử nghiệm môn học |

**Không đặt Root Directory là `backend`**: giao diện và `assets` nằm ở cấp thư mục cha và cần được triển khai cùng backend.

Trong Environment thêm:

| Biến | Giá trị |
| --- | --- |
| `RUSTUP_TOOLCHAIN` | `1.100.0` |
| `MONGODB_URI` | URI Atlas mới, nhập riêng trên Render |
| `MONGODB_DB` | `rcms_db` |
| `JWT_SECRET` | Chuỗi ngẫu nhiên mới, tối thiểu 32 byte |
| `COOKIE_SECURE` | `true` |
| `SEED_DEMO_DATA` | `false` |

Nếu tạo service bằng tay, có thể tạo JWT secret bằng PowerShell và chỉ dán giá trị vào Render, không lưu vào Git:

```powershell
$jwtBytes = New-Object byte[] 32
$jwtRng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
$jwtRng.GetBytes($jwtBytes)
[Convert]::ToBase64String($jwtBytes)
$jwtRng.Dispose()
```

Để Render tự cấp `PORT`. Backend đã lắng nghe trên `0.0.0.0` và đọc biến `PORT` này.

## 4. Cho phép Render kết nối Atlas

Trong trang chi tiết service Render mở **Connect → Outbound**, sao chép các dải IP/CIDR. Trong Atlas mở **Network Access / IP Access List → Add IP Address**, thêm các dải đó. Dịch vụ có thể dùng bất kỳ địa chỉ nào trong các dải được liệt kê, nên thêm đủ các dải của service.

Sau khi Atlas áp dụng cấu hình, chạy lại deploy nếu lần đầu bị lỗi kết nối. Giữ quyền database user phù hợp với database `rcms_db`. Không dùng tài khoản đăng nhập website Atlas thay cho database user.

## 5. Kiểm tra sau khi deploy

- Logs phải cho thấy dịch vụ đã khởi động; không có lỗi MongoDB, JWT hoặc không tìm thấy cổng.
- Mở `/api/health`, sau đó kiểm tra trang chủ, ảnh xe và mô hình 3D.
- Đăng nhập, tải lại dashboard và kiểm tra route `/payment`.
- Thử luồng đặt xe bằng tài khoản kiểm thử của nhóm. Chỉ bấm xác nhận nhận tiền sau khi kiểm tra khoản chuyển thực tế.

Dữ liệu ứng dụng nằm ở Atlas; không cần đưa file SQL hay toàn bộ thư mục `output` lên Render. Trên gói Free, service có thể ngủ sau 15 phút không có truy cập; cron nằm trong tiến trình Rust cũng không chạy khi service đang ngủ. Không dựa vào gói Free cho việc xử lý hạn xác nhận/giữ xe đúng từng phút hoặc vận hành nhận tiền liên tục. Dùng service luôn chạy nếu đưa hệ thống vào sử dụng thực tế.

## 6. Cập nhật các lần sau

Tiếp tục làm việc trên nhánh `render-deploy`, chỉ stage các file đã kiểm tra rồi commit và push. Render tự triển khai khi tính năng auto-deploy đang bật cho đúng nhánh.

```powershell
git status --short
git add .
git diff --cached --stat
git commit -m "Update RCMS"
git push
```

## Tài liệu chính thức đã đối chiếu

- Render Rust: `https://render.com/docs/deploy-rocket-rust`
- Rust toolchain: `https://render.com/docs/rust-toolchain`
- Web Service và PORT: `https://render.com/docs/web-services`
- Blueprint: `https://render.com/docs/blueprint-spec`
- Atlas: `https://render.com/docs/connect-to-mongodb-atlas`
- Outbound IP: `https://render.com/docs/outbound-ip-addresses`
- Giới hạn gói Free: `https://render.com/docs/free`
- Xử lý dữ liệu nhạy cảm trong Git: `https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/removing-sensitive-data-from-a-repository`
