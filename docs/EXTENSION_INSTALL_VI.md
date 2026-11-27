# Cài FB POST PRO Companion 1.6.3 — tự kết nối

1. Nếu đang cài từ apps/extension/dist trên máy này, mở chrome://extensions và bấm Reload ở FB POST PRO Companion. Chrome có thể yêu cầu cho phép truy cập đúng website FB POST PRO sau cập nhật; hãy chấp nhận nếu muốn dùng kết nối tự động.
2. Nếu cài từ ZIP, giải nén FB-POST-PRO-Extension-1.6.3.zip, bấm Load unpacked và chọn thư mục chứa manifest.json. Khi cập nhật, thay file trong thư mục đã cài rồi Reload.
3. Đăng nhập https://fb-marketing-pro.vercel.app trong cùng Chrome profile.
4. Mở biểu tượng extension. Nó tự mở một trang kết nối của website, dùng phiên đăng nhập hiện có và kết nối, rồi đóng trang kết nối khi thành công. Không nhập API hoặc sao chép mã. Nếu chưa đăng nhập, trang kết nối sẽ hướng bạn tới đăng nhập; đăng nhập rồi mở lại extension.
5. Muốn đọc hồ sơ/nhóm Facebook, đăng nhập Facebook trong cùng Chrome profile và bấm Cho phép đọc Facebook trong popup một lần khi Chrome hỏi quyền.

## Thêm hồ sơ Facebook vào web

Trên web vào Tài khoản → Thêm hồ sơ Facebook → Facebook trình duyệt → Đọc Facebook đang đăng nhập. Kiểm tra tên và link hồ sơ rồi bấm Xác nhận và thêm vào web. Phiên Facebook không tự chuyển theo nhãn tài khoản trong tool. Hồ sơ được lưu dưới dạng MANUAL_PROFILE/UNVERIFIED, chưa phải quyền Meta OAuth hay quyền đăng Fanpage. Không đoán UID nếu URL dùng username.

## Đọc và nhập nhóm

- Thêm nhóm: dán link rồi bấm Lấy tên nhóm từ link, hoặc bấm Thêm nhóm để đọc tên trước khi lưu. Không cần gõ tên trong chế độ thật.
- Lấy nhóm từ Facebook: đọc danh sách hiển thị ở mục Nhóm của bạn, xem trước/chọn nhóm rồi nhập. Không bảo đảm lấy đủ mọi nhóm vì Facebook có thể chưa tải toàn bộ.
- Tạo tác vụ đăng Nhóm trên web, mở extension và chủ động bắt đầu đúng lượt muốn đăng. Kiểm tra kết quả trên Facebook rồi xác nhận; không tự đăng lại khi kết quả chưa rõ.

## Kết nối tự động và ngắt kết nối

Kết nối dựa trên tài khoản WEB FB POST PRO đang đăng nhập, không phải đọc mật khẩu/cookie Facebook. Khi tab FB POST PRO đang mở, extension dùng chính tab đó để tự kết nối và không chuyển trang. Nếu chưa có tab web nào, extension mới mở một tab nền tạm thời. Website cấp challenge thiết bị một lần qua API có xác thực; extension nhận challenge chứ không nhận JWT/cookie web. Backend vẫn kiểm tra một lần/hết hạn/khóa người dùng như trước. Chuyển tài khoản web đóng phiên thiết bị cũ trước khi tạo phiên mới. Phiên thiết bị giữ trong chrome.storage.session; sau khởi động lại Chrome, mở extension để tự kết nối lại.

Khi cập nhật extension, Chrome yêu cầu xác nhận quyền Facebook một lần. Sau đó, mỗi khi bạn mở Facebook bằng cùng Chrome profile, extension tự đọc tên/link hồ sơ đang đăng nhập và đồng bộ nó vào web. Extension không lấy mật khẩu hoặc cookie Facebook. Chrome yêu cầu xác nhận quyền ban đầu này; không thể tự bỏ qua hộp quyền của trình duyệt.

Bạn soạn nội dung, ảnh/video và chọn nhóm trong web trước. Trong popup extension, đặt **Chờ giữa mỗi nhóm** theo số phút bạn muốn (1–1.440 phút). Khi tác vụ đến lượt, extension mở từng nhóm và xử lý theo thứ tự với thời gian chờ đó. Extension chỉ làm việc với tác vụ đã được tạo trong tài khoản web của bạn.

Bấm Ngắt kết nối thiết bị sẽ tắt tự kết nối cho tới khi bạn bấm Kết nối lại. Nếu server đã thu hồi/hết hiệu lực phiên hiện tại, popup báo lỗi và cần bấm Kết nối lại; không tự lặp tạo thiết bị mới vô hạn. Thiết bị cũ vẫn được quản lý/thu hồi trên web. Tự kết nối không tự cấp quyền đăng bài hoặc tự chạy tác vụ.

ID cố định: jfpdjcolhdoepjofifnjfhpfmlcdlnhh. Package không chứa mật khẩu, cookie, JWT hoặc khóa bí mật. Các chức năng mới IMPLEMENTED_NOT_TESTED; build đóng gói thành công, chưa kiểm thử kết nối Chrome/Facebook thực tế hoặc đăng bài thực tế.
