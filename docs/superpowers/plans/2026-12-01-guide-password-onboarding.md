# Đổi mật khẩu trên TripOps Guide

**Mục tiêu** — HDV dùng mật khẩu tạm do agency cung cấp trước khi vào app Android. HDV cũng có thể tự đổi mật khẩu ở tab **Cá nhân** sau khi hoàn tất bước này.

**Quy ước đề xuất** — Yêu cầu đổi mật khẩu gắn với tài khoản và lần cấp mật khẩu tạm. Cài lại app hoặc đăng nhập trên máy khác không kích hoạt lại bước này. Tài khoản đang sử dụng tiếp tục hoạt động sau migration. Khi Agency cấp lại mật khẩu, HDV phải đổi mật khẩu tạm ở lần đăng nhập tiếp theo.

## 1. Lưu trạng thái ở backend

- Thêm `MustChangePassword` vào `User` và migration EF Core với giá trị mặc định `false` cho dữ liệu hiện có. Bật cờ khi Agency tạo tài khoản HDV trong `AgencyGuideService.Create` hoặc cấp lại mật khẩu qua `AccountService.ChangeGuidePassword`.
- Trả `mustChangePassword` trong `AccountDto` của `POST /api/v1/auth/login` và `GET /api/v1/auth/me`. Chỉ áp dụng yêu cầu này với role `guide`.
- Dùng lại `PUT /api/v1/me/password` với `currentPassword`, `newPassword` và `confirmPassword`. Xóa cờ trong cùng lần lưu mật khẩu mới. Duy trì kiểm tra mật khẩu hiện tại, quy tắc mật khẩu, giới hạn tần suất và cơ chế cấp lại cookie. Nếu HDV tự đặt mật khẩu mới qua luồng khôi phục OTP, xóa cờ trong cùng lần lưu.
- Điều kiện truy cập nghiệp vụ HDV đọc trạng thái tài khoản từ backend, kể cả khi dùng bản app cũ. Với tài khoản còn cờ, trả `403` kèm mã `PASSWORD_CHANGE_REQUIRED` cho API tour và thao tác nghiệp vụ. Vẫn cho phép đọc phiên, đổi mật khẩu, đăng xuất và tải APK mới trên web portal. Kiểm tra dấu phiên đổi khi Agency cấp lại mật khẩu hoặc HDV tự đổi, kể cả hai lần cập nhật cùng giây.

## 2. Thêm màn hình dùng chung trong Flutter

- Bổ sung `mustChangePassword` vào `GuideAccount` và hàm gọi API đổi mật khẩu trong `AuthRepository`. Dùng cookie do API trả về.
- Thêm `ChangePasswordScreen` với ba ô mật khẩu, nút hiện hoặc ẩn nội dung, trạng thái đang gửi và lỗi tiếng Việt. Dùng quy tắc hiện có của API tự đổi mật khẩu, gồm tối thiểu 8 ký tự, nhập lại khớp và mật khẩu mới khác mật khẩu hiện tại.
- Sau đăng nhập hoặc khôi phục phiên, `GuideEntry` mở màn hình đổi mật khẩu nếu cờ đang bật. Chưa khởi tạo `GuideShell` hoặc đăng ký thông báo push trong bước này. Cho phép đăng xuất. Khi đổi thành công, đọc lại `auth/me` và chỉ vào app khi backend xác nhận cờ đã tắt.
- Thêm mục **Cá nhân → Đổi mật khẩu** cho HDV đã onboarding. Dùng cùng màn hình với chế độ có nút quay lại.
- Mất mạng hoặc nhập sai giữ nguyên màn hình và cho thử lại. Nếu máy chủ đã lưu nhưng thiết bị mất phản hồi, đọc lại phiên. Nếu cookie còn hiệu lực thì tiếp tục theo trạng thái mới, nếu hết hiệu lực thì yêu cầu đăng nhập lại bằng mật khẩu mới.

## 3. Kiểm thử và triển khai

| Kiểm tra | Kết quả mong đợi |
| --- | --- |
| HDV mới và HDV được Agency cấp lại mật khẩu | Mở màn hình đổi mật khẩu sau login và sau khi mở lại app. API nghiệp vụ bị chặn đến khi đổi xong. |
| Mật khẩu hiện tại sai, mật khẩu mới trùng, nhập lại lệch, mất mạng | Hiện thông báo phù hợp. Giữ yêu cầu đổi cho đến khi backend xác nhận đã lưu. |
| Đổi thành công | Vào app bằng cookie mới. Mật khẩu cũ và phiên cũ bị vô hiệu. Đăng nhập lại hoặc cài lại app không hiện bước bắt buộc lần nữa. |
| HDV đang sử dụng, khách, Agency và Admin | Migration không làm phát sinh yêu cầu đổi. HDV hiện có vẫn có thể tự đổi trong **Cá nhân**. |
| HDV còn yêu cầu đổi nhưng cần cập nhật app | Đăng nhập web và tải APK vẫn dùng được. |

- Mở rộng `PasswordFlowTests` và test luồng cấp tài khoản HDV. Thêm Flutter widget test cho login, khôi phục phiên và màn hình đổi mật khẩu. Chạy test backend liên quan, `flutter analyze`, `flutter test` và kiểm thử trên Android.
- Áp dụng migration trước. Phát hành APK có màn hình đổi mật khẩu trước khi bật chặn API nghiệp vụ cho tài khoản đang dùng mật khẩu tạm. Kiểm thử luồng tải APK từ web bằng tài khoản còn yêu cầu đổi.
