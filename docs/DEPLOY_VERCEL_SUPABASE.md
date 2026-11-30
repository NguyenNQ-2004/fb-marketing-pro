# Deploy Vercel + Supabase, không cần Render

Trạng thái: IMPLEMENTED_NOT_TESTED. Đây là hướng triển khai được chủ dự án chọn mới nhất. Chưa deploy Edge Functions, chạy migration cloud hay kiểm thử. Không cần API service hoặc Background Worker trên Render cho hướng này.

Cập nhật vận hành: owner đã yêu cầu triển khai trực tiếp; frontend đã deploy, schema 001–007 và bucket private đã tạo trên project đích. Xem IMPLEMENTATION_STATUS.md để phân biệt trạng thái thực tế của từng phần. Việc deploy không thay thế nghiệm thu nghiệp vụ.

## Kiến trúc

- Vercel phục vụ giao diện V3 hiện tại, không đổi màn hình.
- `/api/*` được Vercel proxy sang Supabase Edge Function `fb-api`. Cookie refresh vẫn cùng origin với web, HttpOnly/Secure/SameSite=Strict, access token chỉ nằm trong bộ nhớ.
- `fb-api` tái sử dụng Express routes, Prisma, quyền sở hữu, live session checks, refresh rotation/replay revocation và one-use challenges hiện tại. Không dùng Supabase Auth để tạo một hệ người dùng khác.
- Supabase Postgres là database duy nhất. 19 bảng nghiệp vụ giữ nguyên; migration 006 thêm một bảng vận hành `api_rate_limits` cho hạn chế đăng nhập/pairing xuyên nhiều Edge isolate. Bảng này có RLS, không có policy public.
- Supabase Storage bucket private chứa media. Backend ký URL sau khi kiểm tra quyền, không đưa service-role key vào frontend.
- Supabase Cron gọi `fb-worker` có secret trong Vault. Mỗi lượt xử lý tối đa một item fanpage, có deadline cho Meta API, lease/heartbeat/fencing và conservative recovery. Cấu hình mặc định một lượt/phút, không hứa hẹn đăng đúng từng giây hoặc hàng loạt tức thì.
- Group vẫn do extension trên Chrome của người dùng thực hiện, một lượt khởi chạy rõ ràng; cần máy và Chrome hoạt động. Server không đăng nhập Facebook thay người dùng, không báo SUCCESS từ một lần click.

## 1. Cấu hình Vercel

Branch `feature/complete-fb-post-pro` cho đến khi PR #3 được merge. Root Directory để trống. `vercel.json` đã trỏ `/api` tới project URL chủ dự án cung cấp; đây là URL công khai, không có credential. Nếu đổi project, dùng lệnh setup bên dưới.

| Setting | Value |
|---|---|
| Framework | Vite |
| Install | `bun install --frozen-lockfile` |
| Build | `bun run build:web` |
| Output | `apps/web/dist` |
| `VITE_DEMO_MODE` | `false` |
| `VITE_API_BASE_URL` | `/api` |

Lấy URL production chính thức `https://YOUR-WEB.vercel.app`. Dùng URL đó cho APP_ORIGIN, không dùng preview domain ngẫu nhiên. Chưa có function/config thì giao diện chưa đăng nhập/lưu dữ liệu được.

## 2. Tạo file cấu hình một lần trên máy

Chạy ở root repository với Bun 1.4.5 và Node >=22.12:

```powershell
bun install --frozen-lockfile
bun run db:generate
bun run setup:supabase https://YOUR-PROJECT.supabase.co https://YOUR-WEB.vercel.app
```

Lệnh cuối cập nhật public rewrite trong `vercel.json` và tạo `.env.supabase` riêng tư với JWT_SECRET, encryption key và Cron secret ngẫu nhiên. Không ghi đè file secrets đã có, không in khóa ra terminal, không thay đổi cloud. Commit/push riêng `vercel.json` nếu đổi URL; `.env.supabase` bị Git/Docker ignore.

Mở `.env.supabase` trên máy, điền các placeholder còn lại:

| Variable | Nguồn |
|---|---|
| `DATABASE_URL` | Supabase Connect, URI PostgreSQL có `?sslmode=require`. Transaction pooler cổng 6543 phù hợp các lượt serverless ngắn; Session pooler 5432 cũng được hỗ trợ nhưng cần theo dõi số kết nối. Prisma migration/bootstrap dùng Session pooler 5432 hoặc Direct, không dùng transaction pooler cho migration. |
| `APP_ORIGIN` | URL HTTPS production của Vercel, không có dấu `/` cuối |
| `RESEND_API_KEY` | API key Resend dùng gửi email xác minh/reset qua HTTPS |
| `EMAIL_FROM` | Địa chỉ gửi thuộc domain đã xác minh với Resend, không tự đặt một địa chỉ chưa có quyền gửi |

Chủ sở hữu đã chọn chạy web trước: đặt `EMAIL_PROVIDER=unconfigured`, bỏ `RESEND_API_KEY` và `EMAIL_FROM`. Đăng ký/đăng nhập vẫn hoạt động; xác minh email và quên mật khẩu trả `CONFIGURATION_REQUIRED`, không giả vờ gửi mail hoặc tự xác minh tài khoản. Để bật email sau, đổi `EMAIL_PROVIDER=resend` và điền hai giá trị trên rồi upload secrets. Resend API key không phải Supabase API key. Supabase tự cấp `SUPABASE_URL` và `SUPABASE_SERVICE_ROLE_KEY` cho Edge runtime; không đặt chúng vào Vercel, không upload lại tên reserved `SUPABASE_*`.

Tên bucket dùng biến `MEDIA_BUCKET`, mặc định `fb-post-media`. Lệnh chuẩn bị file upload bên dưới chỉ xuất whitelist cấu hình ứng dụng, không xuất biến reserved `SUPABASE_*`.

## 3. Tạo schema và bucket

Giữ Supabase Data API tắt: ứng dụng dùng Prisma và custom auth, không cung cấp public RLS policies cho các bảng nghiệp vụ. Tạo **Storage → New bucket → `fb-post-media`**, Public bucket **OFF**. Không thêm policy cho anonymous upload/read.

Migration cloud là thao tác riêng do owner chạy, không reset/seed. Với project trống, sao chép URI Session pooler 5432 có TLS vào một file riêng `.env.deploy` với duy nhất DATABASE_URL, sau đó:

```powershell
node --env-file=.env.deploy packages/database/node_modules/prisma/build/index.js migrate deploy --config packages/database/prisma.config.ts
```

Giữ toàn bộ migrations 001–006; không `db push`, reset, truncate hay chạy DEMO seed. Backup trước nếu database đã có dữ liệu. Database local không tự động chuyển lên Supabase.

Migration 007 cũng bắt buộc trên Supabase: bật RLS và thu hồi quyền anon/authenticated cho các bảng custom-auth, kể cả khi Data API vô tình được bật. Backend dùng database owner và kiểm tra tenant ở API. Client pg nhận Supabase CA công khai đã pin trong packages/database/src/supabaseRootCa.ts, xác minh CA/hostname; không dùng rejectUnauthorized=false.

## 4. Upload secrets và deploy Functions

Cài Supabase CLI theo tài liệu chính thức, đăng nhập/link đúng project. Chạy ở root repository; Prisma Client đã generate ở bước 2. Deno import map dùng cùng phiên bản dependency với bun.lock, không tạo thêm lockfile. CLI theo các relative imports để đóng gói source hiện tại và generated Prisma Client.

```powershell
supabase login
supabase link --project-ref YOUR_PROJECT_REF
bun run supabase:secrets-file
supabase secrets set --env-file .env.supabase.upload
supabase functions deploy fb-api
supabase functions deploy fb-worker
```

`.env.supabase.upload` cũng là file riêng tư ignored. Lệnh chuẩn bị file sẽ từ chối nếu còn placeholder/missing values. Không paste file vào chat/log/Git. Supabase config đặt `verify_jwt=false` cho hai function vì `fb-api` kiểm tra JWT/session riêng và `fb-worker` kiểm tra Cron secret; **không được bỏ các kiểm tra trong handler**.

`fb-api` nhận URL `/functions/v1/fb-api/api/...`; middleware gỡ đúng function prefix. Vercel proxy giữ các route hiện tại. Extension API base vẫn là `https://YOUR-WEB.vercel.app/api`, không dùng Supabase database key.

## 5. Bật lịch chạy không cần Render worker

Trong Supabase bật **Cron (pg_cron)**, **pg_net**, **Vault** nếu chưa bật. File `.env.supabase` dùng để operator kết nối ở bước này phải có URI Session pooler 5432 hoặc Direct. Khóa Cron cần trùng với secret đã upload cho function.

```powershell
$env:ALLOW_SUPABASE_CRON_SETUP='true'
node --env-file=.env.supabase --import ./apps/api/node_modules/tsx/dist/loader.mjs scripts/configure-supabase-cron.ts https://YOUR-PROJECT.supabase.co
Remove-Item Env:ALLOW_SUPABASE_CRON_SETUP
```

Lệnh kiểm tra database/project reference/TLS trước khi ghi; chỉ tạo/cập nhật hai secret có tên `fb_worker_url`, `fb_worker_key` trong Vault và job `fb-post-pro-worker`. Job gọi function mỗi phút bằng `x-worker-secret`; credential không nằm trong cron SQL hoặc output. Chạy lại cập nhật cùng job, không tạo nhiều lịch tên khác. Không dùng Supabase anon key để bảo vệ worker.

## 6. Admin, Meta và extension

Admin bootstrap dùng script hiện tại với local-only explicit consent flag và file env riêng; hướng dẫn trong docs/DEPLOYMENT.md. Không tự grant gói trả phí, không tạo fake payment. Real payment provider vẫn CONFIGURATION_REQUIRED.

Fanpage cần META_APP_ID, META_APP_SECRET, phiên bản Graph được Meta hỗ trợ, quyền hợp lệ và callback `https://YOUR-WEB.vercel.app/api/accounts/oauth/callback`. Group cần cài extension và cấu hình `EXTENSION_ORIGINS` đúng extension ID rồi upload lại secrets. Không đổi khóa mã hóa sau khi đã lưu Meta credentials nếu chưa có quy trình re-encryption.

Giới hạn upload Edge là 16 MiB/file để giảm peak memory so với local/server 100 MiB. JWT/auth throttling dùng PostgreSQL; Edge không tin X-Forwarded-For do client gửi, nên có thể áp dụng chung bucket cho các client chung edge peer. Cần manual acceptance cho proxy/cookie, Deno/npm compatibility, WASM CPU budget, upload, quyền sở hữu, Cron concurrency và kết quả Meta thực trước khi phục vụ người dùng thật. Không có test hoặc deployment PASS được suy đoán từ source.

Tài liệu chính thức: [Express routing](https://supabase.com/docs/guides/functions/routing), [Edge limits](https://supabase.com/docs/guides/functions/limits), [Cron](https://supabase.com/docs/guides/functions/schedule-functions), [Vault](https://supabase.com/docs/guides/database/vault), [private Storage](https://supabase.com/docs/guides/storage/security/access-control).
