# FB POST PRO — fb-marketing-pro

Công cụ thương mại hỗ trợ soạn nội dung và điều phối lịch đăng Facebook. Phase 01 tích hợp **Frontend V3 prototype** dùng React, TypeScript, Vite và Tailwind; hiện chạy bằng `MockAppService`, localStorage và IndexedDB. Chưa kết nối PostgreSQL, API xác thực thật, Meta API, thanh toán hoặc Extension runtime.

Frontend chính thức lấy từ [GIAODIENTOOLFB](https://github.com/NguyenNQ-2004/GIAODIENTOOLFB), branch `main`, baseline `c8f508a6be903d717dbd3506f9a7df99168c13db`. Mã nguồn được import trực tiếp, không dùng submodule hay cần clone repository nguồn khi chạy.

```text
apps/web/                       React Frontend V3, assets, contracts và tests
docs/frontend/                  Tài liệu nguồn được bảo toàn
docs/design/archive/stitch-v1/   HTML Stitch cũ, chỉ dùng tham khảo
docs/FRONTEND_IMPORT.md          Nguồn import, manifest và kết quả kiểm tra
AGENTS.md                       Quy tắc phát triển
ROADMAP.md                      Phase 01–10
bun.lock                        Lockfile duy nhất của workspace
```

Yêu cầu: **Node.js >=22.12** (đã kiểm tra với 24.14.1), **Bun 1.4.5**. Chạy lệnh từ root repository:

```sh
bun install --frozen-lockfile
bun run dev:web
bun run typecheck:web
bun run test:web
```

Development server: `http://localhost:3000`. DEMO được bật mặc định khi phát triển; màn hình `/login` có tài khoản mẫu khách hàng Pro, hết hạn và Admin. Không nhập mật khẩu hay thông tin Facebook thật. Dữ liệu mô phỏng lưu riêng trên trình duyệt; blob media lưu trong IndexedDB.

Để build bản **DEMO**, bật cờ rõ ràng. PowerShell:

```powershell
$env:VITE_DEMO_MODE = 'true'
bun run build:web
Remove-Item Env:VITE_DEMO_MODE
```

Trên POSIX: `VITE_DEMO_MODE=true bun run build:web`. Có thể sao chép `apps/web/.env.example` thành `apps/web/.env.local` để cấu hình cục bộ. Vite đọc env trong `apps/web/`, không phải env cấp root. Bundle xuất tại `apps/web/dist/`; không commit bundle.

Build bị chặn khi thiếu `VITE_DEMO_MODE=true` hoặc đặt `false`: backend xác thực thật chưa có. Cờ `false` của prototype chỉ ẩn một số điều khiển DEMO, không biến mock thành xác thực an toàn. Không triển khai bundle DEMO như sản phẩm thương mại. Không có secrets nào được phép đưa vào biến `VITE_*`.

Đã tích hợp 13 màn hình: 4 Customer (`/post`, `/dashboard`, `/accounts`, `/pricing`), 4 Authentication (`/login`, `/register`, `/forgot-password`, `/reset-password`), 4 tab Admin tại `/admin`, và `/extension-preview` trong DEMO. Giữ nguyên 10 tab soạn bài, gán đích từng bài, CSV, bộ sưu tập nhóm, snapshots, tiến trình tác vụ, subscription và quản lý thiết bị trong mock.

Kiến trúc hiện tại: components/pages → AppContext với `useSyncExternalStore` → service contracts/MockAppService → localStorage + IndexedDB media. Các package backend, database và Extension chưa tồn tại và không được tạo rỗng trong phase này.

Tham chiếu [Data Contract](docs/frontend/DATA_CONTRACT.md) cho 19 bảng logic, [API Mapping](docs/frontend/API_MAPPING.md), [Actions](docs/frontend/ACTIONS.md), [Screen Mapping](docs/frontend/SCREEN_MAPPING.md) và [Task State Machine](docs/frontend/TASK_STATE_MACHINE.md). Tài liệu nguồn giữ nguyên đường dẫn cũ để đối chiếu: `src/` nay là `apps/web/src/`, `docs/` nay là `docs/frontend/`, `design/` nay là `docs/design/archive/stitch-v1/`.

Các phase tiếp theo gồm PostgreSQL/Prisma, authentication/authorization, API thật, scheduler, Chrome Extension MV3, thanh toán, bảo mật và deployment. Xem [ROADMAP.md](ROADMAP.md); chỉ bắt đầu Phase 02 sau khi chủ dự án nghiệm thu Phase 01.
