# Cài FB POST PRO Companion 1.1.0

1. Giải nén FB-POST-PRO-Extension-1.1.0.zip vào một thư mục cố định.
2. Mở Chrome bằng đúng profile đã đăng nhập Facebook của bạn.
3. Nhập chrome://extensions vào thanh địa chỉ, bật Developer mode (Chế độ dành cho nhà phát triển).
4. Bấm Load unpacked (Tải tiện ích đã giải nén), chọn thư mục chứa manifest.json vừa giải nén. Không chọn trực tiếp file ZIP.
5. Ghim FB POST PRO Companion lên thanh công cụ Chrome.
6. Mở https://fb-marketing-pro.vercel.app, đăng nhập tài khoản web. Vào Tài khoản, mở phần kết nối Extension và tạo mã ghép nối dùng một lần.
7. Bấm biểu tượng extension. Địa chỉ API đã điền sẵn https://fb-marketing-pro.vercel.app/api. Dán mã ghép nối và bấm Ghép nối; chấp nhận quyền truy cập website khi Chrome hỏi.
8. Tạo một tác vụ đăng Nhóm trên web với nội dung và đích đăng bạn đã chọn. Mở extension, bấm Đăng tự động lượt này khi muốn thực hiện lượt đang hiển thị. Extension có thể yêu cầu quyền thao tác trên Facebook và tải media.
9. Kiểm tra kết quả trực tiếp trên Facebook rồi xác nhận kết quả trong tool. Nếu kết quả chưa rõ, không bấm đăng lại.

Phiên Facebook được sử dụng là phiên đang đăng nhập trong Chrome profile này. Nhãn tài khoản trong web không tự chuyển tài khoản Facebook. Bản này chưa có tự nhận diện tài khoản Facebook, chưa được kiểm thử đăng Facebook thực tế, không chạy hàng loạt không giám sát. Với nhiều tài khoản, dùng các Chrome profile riêng.

Mã ghép nối hết hạn sau 5 phút và chỉ dùng một lần. Nếu khởi động lại trình duyệt, hãy tạo mã mới để ghép nối lại. Giữ thư mục extension ở vị trí cố định; nếu cập nhật bản ZIP, giải nén rồi bấm Reload trong chrome://extensions.

Extension ID cố định: jfpdjcolhdoepjofifnjfhpfmlcdlnhh. API đã cho phép đúng ID này. Gói không chứa mật khẩu, cookie Facebook, khóa bí mật hoặc tài khoản đăng nhập mặc định.
