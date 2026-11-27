# FB POST PRO — fb-marketing-pro

Công cụ thương mại hỗ trợ soạn nội dung và điều phối lịch đăng Facebook. Frontend V3 dùng React, TypeScript, Vite và Tailwind; hiện vẫn chạy bằng `MockAppService`, localStorage và IndexedDB. Phase 02 bổ sung nền tảng PostgreSQL/Prisma phía server, chưa kết nối frontend với database hay triển khai API xác thực, Meta API, thanh toán hoặc Extension runtime.

Frontend chính thức lấy từ [GIAODIENTOOLFB](https://github.com/NguyenNQ-2004/GIAODIENTOOLFB), branch `main`, baseline `c8f508a6be903d717dbd3506f9a7df99168c13db`. Mã nguồn được import trực tiếp, không dùng submodule hay cần clone repository nguồn khi chạy.

```text
apps/web/                       React Frontend V3, assets, contracts và tests
packages/database/              Prisma schema, migrations, client, seed và tests PostgreSQL
docs/database/                  Audit, ERD, dictionary, constraints và hướng dẫn vận hành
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

Kiến trúc frontend: components/pages → AppContext với `useSyncExternalStore` → service contracts/MockAppService → localStorage + IndexedDB media. Database package phía server dùng Prisma 7.10.1, pg adapter và PostgreSQL 17.12; browser không import Prisma. Backend API và Extension runtime chưa triển khai.

Nền tảng database gồm 19 bảng logic, 17 enums, migrations SQL, ownership constraints, snapshot preservation và seed DEMO. Cần Docker Compose v2 để chạy PostgreSQL local thông thường. Sao chép `.env.example` thành `.env`, chọn mật khẩu local và cập nhật cả hai URL trước khi chạy:

```sh
bun run db:up
bun run db:validate
bun run db:generate
bun run db:migrate:deploy
bun run db:migrate:status
bun run db:test
bun run typecheck:database
bun run db:drift
```

Seed chỉ chạy khi bật `ALLOW_DEMO_SEED=true` rõ ràng trên database local dev/test. `db:down` giữ named volumes. Không có lệnh reset hoặc production deployment. Xem [Database README](packages/database/README.md), [Contract Audit](docs/database/CONTRACT_AUDIT.md), [ERD](docs/database/ERD.md), [Data Dictionary](docs/database/DATA_DICTIONARY.md), [Migration Guide](docs/database/MIGRATION_GUIDE.md), [Backup/Restore](docs/database/BACKUP_RESTORE.md) và [kết quả kiểm thử Phase 02](docs/database/TEST_REPORT.md).

Tham chiếu [Data Contract](docs/frontend/DATA_CONTRACT.md) cho 19 bảng logic, [API Mapping](docs/frontend/API_MAPPING.md), [Actions](docs/frontend/ACTIONS.md), [Screen Mapping](docs/frontend/SCREEN_MAPPING.md) và [Task State Machine](docs/frontend/TASK_STATE_MACHINE.md). Tài liệu nguồn giữ nguyên đường dẫn cũ để đối chiếu: `src/` nay là `apps/web/src/`, `docs/` nay là `docs/frontend/`, `design/` nay là `docs/design/archive/stitch-v1/`.

Phase 01 đã được chủ dự án nghiệm thu và merge qua PR #1. Phase 02 được gửi review riêng; chỉ bắt đầu Phase 03 (authentication/authorization) sau khi nghiệm thu. Các phase API thật, scheduler, Chrome Extension MV3, thanh toán, bảo mật và deployment vẫn là công việc tương lai; xem [ROADMAP.md](ROADMAP.md).
