# Cài FB POST PRO Companion 1.6.5 — tự kết nối

1. Nếu đang cài từ `apps/extension/dist` trên máy này, mở `chrome://extensions` và bấm Reload ở FB POST PRO Companion. Chrome có thể yêu cầu cho phép truy cập đúng website FB POST PRO sau cập nhật; hãy chấp nhận nếu muốn dùng kết nối tự động.
2. Nếu cài từ ZIP, giải nén `FB-POST-PRO-Extension-1.6.5.zip`, bấm Load unpacked và chọn thư mục chứa `manifest.json`. Khi cập nhật, thay file trong thư mục đã cài rồi Reload.
3. Đăng nhập `https://fb-marketing-pro.vercel.app` trong cùng Chrome profile. Extension tự nhận sự kiện đăng nhập/đăng xuất của web và tự kết nối thầm lặng (thay thế phiên thiết bị cũ trước đó bằng `previousDeviceId` để không sinh nhiều bản ghi trùng).
4. Bạn cũng có thể mở biểu tượng extension để xem trạng thái ghép nối, tự đọc hồ sơ Facebook đang mở và đồng bộ nhóm bổ sung. Không nhập API hoặc sao chép mã.
5. Muốn đọc hồ sơ/nhóm Facebook và đăng bài tự động tuần tự, đăng nhập Facebook trong cùng Chrome profile và bấm **Cho phép đọc Facebook** trong popup một lần khi Chrome hỏi quyền. Host media Supabase (`ipafnkgivbqsomylwqzy.supabase.co`) đã được khai báo sẵn trong `manifest.json`.

## Thêm hồ sơ Facebook vào web

Trên web vào Tài khoản → Thêm hồ sơ Facebook → Facebook trình duyệt → Đọc Facebook đang đăng nhập. Hoặc mở Facebook để extension tự đồng bộ hồ sơ lên server; mở lại web vẫn hiển thị danh sách đã lưu. Hồ sơ được lưu dưới dạng MANUAL_PROFILE/UNVERIFIED, chưa phải quyền Meta OAuth hay quyền đăng Fanpage. Không đoán UID nếu URL dùng username.

## Đọc và nhập nhóm

- Danh sách nhóm gắn với từng hồ sơ Facebook đã chọn và chống trùng theo URL/UID ngay trên server và giao diện web.
- Thêm nhóm: dán link rồi bấm Lấy tên nhóm từ link, hoặc bấm Thêm nhóm để đọc tên trước khi lưu.
- Lấy nhóm từ Facebook / Quét tiếp: đọc danh sách hiển thị ở mục Nhóm của bạn (`groups/joins`), loại bỏ nhãn nút bấm/thống kê rác, hiển thị tình trạng đồng bộ và nhắc mở trang Nhóm FB cuộn thêm nếu Facebook mới nạp một phần danh sách (không khẳng định đã lấy hết toàn bộ nhóm).
- Tạo tác vụ đăng Nhóm trên web (chọn nội dung, ảnh, nhóm thuộc hồ sơ đó và đặt giãn cách phút giữa các lần đăng), rồi chạy tuần tự qua Extension (bắt đầu ngay hoặc từ popup). Trạng thái luôn giữ `NEEDS_REVIEW` sau khi bấm Đăng để bạn kiểm tra bài thực tế trên Facebook; không tự ghi `SUCCESS` chỉ vì đã bấm nút Đăng.

## Kết nối tự động, khôi phục và ngắt kết nối

Kết nối dựa trên tài khoản WEB FB POST PRO đang đăng nhập, không thu thập mật khẩu/cookie Facebook. Phiên thiết bị và hàng đợi chạy tuần tự (`autoQueueState`, `postDelayMinutes`) được lưu bền vững để khôi phục nếu extension sleep hoặc trình duyệt khởi động lại, không bắn bù trùng lặp. Khi đăng xuất trên web hoặc bấm Ngắt kết nối thiết bị, phiên thiết bị được thu hồi trên server (chỉ còn lịch sử đối soát ẩn khỏi danh sách thiết bị đang dùng).

ID cố định: `jfpdjcolhdoepjofifnjfhpfmlcdlnhh`. Package không chứa mật khẩu, cookie, JWT hoặc khóa bí mật. Các kiểm thử build/unit được thực hiện tự động; phần thao tác Facebook thật cần kiểm chứng trực tiếp trên Chrome đã đăng nhập Facebook thử nghiệm.
