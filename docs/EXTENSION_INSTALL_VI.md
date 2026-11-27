# Cài FB POST PRO Companion 1.3.0

1. Giải nén FB-POST-PRO-Extension-1.3.0.zip vào một thư mục cố định. Nếu đã cài bản cũ, thay các file trong thư mục cũ bằng bản mới rồi bấm Reload tại chrome://extensions; ID giữ nguyên.
2. Mở Chrome bằng đúng profile đã đăng nhập Facebook của bạn.
3. Nhập chrome://extensions vào thanh địa chỉ, bật Developer mode (Chế độ dành cho nhà phát triển).
4. Bấm Load unpacked (Tải tiện ích đã giải nén), chọn thư mục chứa manifest.json vừa giải nén. Không chọn trực tiếp file ZIP.
5. Ghim FB POST PRO Companion lên thanh công cụ Chrome.
6. Mở https://fb-marketing-pro.vercel.app, đăng nhập tài khoản web. Vào Tài khoản, mở phần kết nối Extension và tạo mã ghép nối dùng một lần.
7. Bấm biểu tượng extension. Địa chỉ API đã điền sẵn https://fb-marketing-pro.vercel.app/api. Dán mã ghép nối và bấm Ghép nối; chấp nhận quyền truy cập website khi Chrome hỏi.
8. Tạo một tác vụ đăng Nhóm trên web với nội dung và đích đăng bạn đã chọn. Mở extension, bấm Đăng tự động lượt này khi muốn thực hiện lượt đang hiển thị. Extension có thể yêu cầu quyền thao tác trên Facebook và tải media.
9. Kiểm tra kết quả trực tiếp trên Facebook rồi xác nhận kết quả trong tool. Nếu kết quả chưa rõ, không bấm đăng lại.

Phiên Facebook được sử dụng là phiên đang đăng nhập trong Chrome profile này. Nhãn tài khoản trong web không tự chuyển tài khoản Facebook. Bản này có bước đọc hồ sơ /me để người dùng xác nhận, chưa được kiểm thử trên Facebook thực tế và không chạy hàng loạt không giám sát. Với nhiều tài khoản, dùng các Chrome profile riêng.

## Đọc tên nhóm và lấy danh sách nhóm

Sau khi ghép nối, mở extension và bấm **Cho phép đọc Facebook**. Sau đó quay về web:

- **Thêm nhóm**: dán link Facebook và bấm **Lấy tên nhóm từ link**, hoặc bấm Thêm nhóm để tool đọc tên rồi lưu. Tên nhóm tự điền, không cần nhập tay. Nếu Facebook yêu cầu đăng nhập/xác nhận hoặc không đọc được tên rõ ràng, xử lý trên tab Facebook rồi thử lại.
- **Lấy nhóm từ Facebook**: bấm **Lấy danh sách nhóm**. Extension mở mục Nhóm của bạn, đọc và cuộn danh sách trong thời gian giới hạn. Quay về web, kiểm tra tên/link, bỏ chọn nhóm không muốn lưu rồi bấm **Nhập nhóm đã chọn**. Nhóm trùng link đã có trong tool được bỏ qua trên giao diện.
- Facebook có thể chưa tải đủ mọi nhóm; bản này không cam kết danh sách đầy đủ. Có thể mở mục Nhóm của bạn, cuộn và đọc lại. Không tự tham gia/rời nhóm hoặc đăng bài khi đọc danh sách. Không truy cập cookie/token hay API riêng của Facebook.

Các chức năng đọc nhóm mới ở trạng thái IMPLEMENTED_NOT_TESTED, cần bạn kiểm thử thủ công trên Facebook thực tế. Website được phép kết nối tới extension chỉ là https://fb-marketing-pro.vercel.app và phải ghép nối cùng tài khoản web. Thông tin nhóm vẫn được lưu qua API có xác thực/kiểm tra quyền của tài khoản web hiện tại.

Mã ghép nối hết hạn sau 5 phút và chỉ dùng một lần. Nếu khởi động lại trình duyệt, hãy tạo mã mới để ghép nối lại. Giữ thư mục extension ở vị trí cố định; nếu cập nhật bản ZIP, giải nén rồi bấm Reload trong chrome://extensions.

Extension ID cố định: jfpdjcolhdoepjofifnjfhpfmlcdlnhh. API đã cho phép đúng ID này. Gói không chứa mật khẩu, cookie Facebook, khóa bí mật hoặc tài khoản đăng nhập mặc định.

## Thêm hồ sơ Facebook đang đăng nhập vào web

1. Cập nhật extension lên 1.3.0 bằng cách bấm Reload tại chrome://extensions nếu đang cài từ apps/extension/dist. Nếu phiên ghép nối mất sau cập nhật, tạo mã mới và ghép nối lại.
2. Trong popup extension, bấm Cho phép đọc Facebook.
3. Trên web vào Tài khoản → Thêm hồ sơ Facebook → Facebook trình duyệt → Đọc Facebook đang đăng nhập.
4. Extension mở https://www.facebook.com/me bằng phiên đăng nhập hiện tại. Nếu có yêu cầu đăng nhập/xác nhận, hãy xử lý trên Facebook rồi thử lại.
5. Kiểm tra tên và link hồ sơ hiển thị trên web. Bấm Xác nhận và thêm vào web để lưu. Tool đọc lại /me trước khi lưu; nếu hồ sơ thay đổi thì cần xác nhận lại.

Hồ sơ được lưu bằng API có xác thực hiện tại dưới dạng MANUAL_PROFILE / UNVERIFIED, không tạo quyền Meta hoặc quyền đăng Fanpage. UID chỉ được lưu khi thấy số trong URL; nếu Facebook dùng username thì UID giữ trống. Link hồ sơ là thông tin xem trước trong lần đọc, chưa có trường lưu link riêng trong database. Đây là metadata quan sát từ trình duyệt được người dùng xác nhận, không phải bằng chứng xác minh danh tính từ Meta. Nếu đổi tài khoản Facebook sau đó, hồ sơ đã lưu không tự chuyển phiên trình duyệt và chưa có đối chiếu danh tính trước mọi lần đăng. Module IMPLEMENTED_NOT_TESTED.