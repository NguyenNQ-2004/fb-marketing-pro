# Deploy FE Vercel + API/worker Render + PostgreSQL Supabase

Đây là hướng dẫn thao tác triển khai, chưa phải kết quả deploy hay kiểm thử. Chưa tạo tài nguyên trả phí, chạy build hoặc chuyển dữ liệu lên cloud. Cấu hình mới vẫn IMPLEMENTED_NOT_TESTED.

| Thành phần | Nơi chạy |
|---|---|
| React frontend | Vercel, build từ root monorepo |
| Express API | Render Web Service, Docker |
| Scheduler/worker | Render Background Worker, Docker |
| PostgreSQL | Supabase |
| Ảnh/video | Bucket private trên Supabase Storage qua S3 API hoặc dịch vụ S3 khác |
| Extension | Chrome của từng người dùng |

Source full-stack hiện ở branch **feature/complete-fb-post-pro**, PR #3 chưa merge. Chọn đúng branch này trên các dịch vụ nếu triển khai bản thử; không tự merge PR hoặc lấy main cũ rồi đặt API mode. Khi nghiệm thu/merge, đổi production branch về main.

## 1. Tạo database Supabase

1. Tạo project riêng cho ứng dụng; chọn khu vực gần backend. Bản triển khai mới nên bắt đầu bằng project rỗng, không tự đưa các tài khoản DEMO local ra công khai.
2. Trong **Connect**, lấy connection string **Session pooler**, cổng **5432**, để dùng với API/worker chạy liên tục qua IPv4. Sao chép host và username từ dashboard, không tự suy ra. Điền mật khẩu, percent-encode ký tự đặc biệt và cấu hình SSL theo Supabase.
3. Đặt chuỗi này thành DATABASE_URL trong backend/worker và file bí mật dùng migration. Không đưa DATABASE_URL vào VITE_* hoặc trình duyệt.
4. Vì hệ thống dùng Prisma và xác thực riêng, **tắt Supabase Data API** trong API settings nếu không dùng nó. Không mở trực tiếp các bảng private qua anon key khi chưa có RLS phù hợp. Không thay AuthService hiện tại bằng Supabase Auth trong lần deploy này.

Tạo file **.env.deploy** tại root máy thao tác, chỉ dùng local, không commit. File này được Git và Docker ignore. Nội dung ban đầu chỉ cần:

```dotenv
DATABASE_URL="CHUOI_KET_NOI_SUPABASE_THUC_TE"
```

Trên máy có Node >=22.12 và Bun 1.4.5, chạy khi sẵn sàng áp dụng schema vào project đã chọn:

```sh
bun install --frozen-lockfile
bun run db:generate
node --env-file=.env.deploy packages/database/node_modules/prisma/build/index.js migrate deploy --config packages/database/prisma.config.ts
```

Lệnh cuối áp dụng migration 001–005 vào đích DATABASE_URL. Không chạy seed/reset/db push. Root db:migrate:* giữ nguyên guard local; lệnh Prisma trực tiếp ở đây là thao tác cloud tường minh. Nếu project đã có dữ liệu, kiểm tra/backup trước; không restore đè project đang dùng. Hướng dẫn này chưa chuyển các bản ghi local lên Supabase.

## 2. Tạo API trên Render

Render → **New → Web Service** → kết nối repository fb-marketing-pro.

| Setting | Giá trị |
|---|---|
| Branch | feature/complete-fb-post-pro |
| Language/runtime | Docker |
| Root Directory | Để trống, dùng root repository |
| Dockerfile Path | infrastructure/Dockerfile.server |
| Docker Build Context | Root repository (.) |
| Docker Command | Để trống, dùng CMD trong Dockerfile |
| Health Check Path | /api/ready |

Đặt biến môi trường:

```dotenv
SERVICE=api
NODE_ENV=production
API_HOST=0.0.0.0
API_PORT=10000
PORT=10000
TRUST_PROXY_HOPS=1
DATABASE_URL=CHUOI_SUPABASE
APP_ORIGIN=https://TEN_PROJECT_VERCEL.vercel.app
COOKIE_SECURE=true
JWT_SECRET=CHUOI_NGAU_NHIEN_TOI_THIEU_43_KY_TU
CREDENTIAL_ENCRYPTION_KEY=KHOA_32_BYTE_BASE64
EMAIL_PROVIDER=smtp
SMTP_HOST=SMTP_HOST_THUC_TE
SMTP_PORT=465
SMTP_SECURE=true
SMTP_USER=SMTP_USER_THUC_TE
SMTP_PASSWORD=SMTP_PASSWORD_THUC_TE
EMAIL_FROM=EMAIL_GUI_DA_XAC_THUC
ALLOW_DEMO_SEED=false
ALLOW_MANUAL_PAYMENT_CONFIRMATION=false
ALLOW_ADMIN_SUBSCRIPTION_GRANTS=false
PAYMENT_PROVIDER=unconfigured
```

SERVICE được Render truyền làm Docker build argument và runtime env. API và worker dùng cùng Dockerfile nhưng biên dịch đúng service. Runtime làm việc trong workspace tương ứng để resolve tsx đúng với Bun isolated workspaces.

APP_ORIGIN phải là domain frontend production chính xác, HTTPS, không có dấu / cuối. Nếu chưa có URL frontend, có thể tạo project Vercel để lấy tên trước, rồi điền và deploy API. Production hiện bắt buộc SMTP TLS thật; capture không khởi động được ở production. Thiếu SMTP cần cấu hình dịch vụ email trước khi chạy API, không bỏ validation.

Có thể tự tạo hai secret mới trên máy của bạn, rồi nhập riêng vào Render Environment:

```sh
node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
```

Không đổi khóa mã hóa khi đã có Meta grants được mã hóa, trừ khi có kế hoạch chuyển khóa. Không đưa secret vào Docker ARG, Vercel frontend env hay Git. Các secret ứng dụng chỉ dùng ở runtime.

Sau deploy, ghi lại URL API, ví dụ https://fb-post-pro-api.onrender.com. Đây là ví dụ; dùng URL Render cấp thực tế.

## 3. Cấu hình FE trên Vercel

Khi đã có URL API, từ root repository chạy:

```sh
node scripts/configure-vercel.mjs https://URL_API_THUC_TE.onrender.com
```

Lệnh tạo root vercel.json từ template, proxy /api/* sang đúng API và fallback các route giao diện về index.html. Nếu đã có vercel.json, script không ghi đè; sửa destination của rewrite /api trong file đó. Commit/push vercel.json để Vercel đọc được cấu hình.

Vercel → **Add New → Project** → import repository, rồi đặt:

| Setting | Giá trị |
|---|---|
| Root Directory | . (root repository) |
| Framework | Vite |
| Install Command | bun install --frozen-lockfile |
| Build Command | bun run build:web |
| Output Directory | apps/web/dist |
| Node.js | 24.x (hoặc phiên bản >=22.12 được Vercel hỗ trợ) |
| Production Branch | feature/complete-fb-post-pro cho bản thử hiện tại |

Environment variables cho frontend:

```dotenv
VITE_DEMO_MODE=false
VITE_API_BASE_URL=/api
```

Deploy bằng domain production cố định; không lấy URL preview ngẫu nhiên để đăng nhập với backend đang dùng APP_ORIGIN khác. Sau khi có domain chính xác, cập nhật APP_ORIGIN trên Render và redeploy API. Nếu đổi tên miền, cập nhật APP_ORIGIN, Meta callback và extension API base tương ứng.

Proxy /api là cần thiết cho cách triển khai này: cookie refresh hiện có SameSite=Strict, HttpOnly và Secure; trình duyệt gửi nó tới cùng domain frontend. Không tự thay VITE_API_BASE_URL thành URL Render khác site rồi mong cookie hoạt động giống local. Upload và các HTTP request đi qua proxy phải tuân giới hạn của dịch vụ hosting đã chọn; kiểm tra file ảnh/video trong lượt nghiệm thu triển khai.

## 4. Tạo worker trên Render

Render → **New → Background Worker**, cùng repo, branch, khu vực, Dockerfile và build context như API. Đặt:

```dotenv
SERVICE=worker
NODE_ENV=production
DATABASE_URL=CUNG_DATABASE_URL_VOI_API
CREDENTIAL_ENCRYPTION_KEY=CUNG_KHOA_VOI_API
WORKER_POLL_MS=3000
WORKER_HEARTBEAT_FILE=/tmp/fb-worker-heartbeat
```

Thêm cùng S3_* và META_* khi bật đăng Fanpage. Để Docker Command trống. Worker chạy liên tục trên PostgreSQL queue; không thay bằng frontend hoặc cron của Vercel. Chọn loại dịch vụ có worker chạy liên tục; không giả định toàn bộ stack miễn phí.

## 5. Storage, Admin và đăng Facebook

- Tạo bucket private. Điền S3_ENDPOINT, S3_REGION, S3_BUCKET, S3_ACCESS_KEY, S3_SECRET_KEY và S3_FORCE_PATH_STYLE theo S3 provider; Supabase Storage có S3 compatibility. API và worker dùng cùng bucket/khóa service. Không dùng anon key thay S3 secret key.
- Để tạo Admin đầu tiên trên project rỗng, bổ sung vào file .env.deploy các biến ALLOW_ADMIN_BOOTSTRAP=true, ADMIN_BOOTSTRAP_EMAIL, ADMIN_BOOTSTRAP_NAME, ADMIN_BOOTSTRAP_PASSWORD do bạn chọn; chạy lệnh dưới rồi xóa các biến bootstrap khỏi file/môi trường. Công cụ từ chối ghi đè tài khoản/Admin đã tồn tại.

```sh
node --env-file=.env.deploy --import ./apps/api/node_modules/tsx/dist/loader.mjs scripts/bootstrap-admin.ts
```

- Đăng nhập Admin, tạo gói dịch vụ. Subscription không được tự cấp từ frontend. Manual grant/payment flags chỉ bật theo chính sách bạn cho phép; real payment provider vẫn chưa được chọn.
- Fanpage cần META_APP_ID, META_APP_SECRET, META_GRAPH_VERSION và quyền Meta được duyệt. META_REDIRECT_URI là https://DOMAIN_FE/api/accounts/oauth/callback để callback đi qua cùng proxy.
- Group cần build/cài extension trên Chrome từng người, thêm exact chrome-extension://ID vào EXTENSION_ORIGINS trên API, dùng API base https://DOMAIN_FE/api để pairing. Xem docs/EXTENSION.md. Browser adapter vẫn cần kiểm thử trên Facebook thực tế.

## 6. Sau deploy

Người dùng mở https://DOMAIN_FE, đăng ký/đăng nhập qua backend, dữ liệu ghi vào Supabase. Máy phát triển có thể tắt mà web/API/worker vẫn chạy trên hosting. Trong lượt nghiệm thu cần kiểm tra đăng nhập/refresh/logout, quyền giữa hai tài khoản, upload/private media, worker và extension. Không tuyên bố các luồng đã PASS chỉ vì build hoặc /api/ready hoạt động.

Nguồn: https://vercel.com/docs/frameworks/frontend/vite ; https://vercel.com/docs/routing/rewrites ; https://render.com/docs/docker ; https://render.com/docs/background-workers ; https://supabase.com/docs/guides/database/prisma ; https://supabase.com/docs/guides/storage/s3/compatibility .
# Superseded default

Owner now selected Vercel + Supabase without Render. Follow [the current guide](DEPLOY_VERCEL_SUPABASE.md). This file remains as an optional Docker/Render alternative for the existing Node runtime.

