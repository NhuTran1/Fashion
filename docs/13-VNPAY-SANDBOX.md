# Hướng dẫn bổ sung VNPay sandbox cho CKDNT

Có thể giữ nguyên luồng đặt đơn COD trong bản demo hiện tại và triển khai VNPay sandbox thành phương thức riêng khi cần. Làm theo tài liệu tích hợp chính thức để đăng ký tài khoản thử, lấy mã terminal `vnp_TmnCode` và khóa ký `vnp_HashSecret`. Giữ thông tin sandbox ở môi trường NestJS. [Tài liệu tích hợp VNPay](https://sandbox.vnpayment.vn/apis/docs/thanh-toan-pay/pay.html)

## Luồng đề xuất trong NestJS

1. **Tạo đơn chờ thanh toán.** Tái sử dụng kiểm tra Customer, địa chỉ, giỏ, tồn kho, tính tổng phía server và idempotency của checkout hiện tại. Bổ sung trạng thái chờ trả online, thời hạn và quy tắc giữ hoặc hoàn tồn. Ghi riêng mỗi lần thử thanh toán để có thể truy vấn hoặc thử lại cùng đơn.
2. **Tạo URL thanh toán phía server.** Dùng số tiền của đơn, `vnp_TxnRef` duy nhất của lần thử, terminal sandbox và Return URL. Với VND, VNPay nhận `vnp_Amount` theo quy tắc nhân 100. Ký tham số theo chỉ dẫn HMAC SHA-512 của VNPay. Chuyển hướng trình duyệt sang URL ký sẵn. [Thông số thanh toán VNPay](https://sandbox.vnpayment.vn/apis/docs/thanh-toan-pay/pay.html)
3. **Đăng ký IPN HTTPS của backend.** Tại IPN, xác minh chữ ký, terminal, mã tham chiếu, số tiền và trạng thái giao dịch trước khi cập nhật. Chỉ coi thanh toán thành công khi mã phản hồi và trạng thái giao dịch đều báo thành công, theo spec VNPay. Ghi trạng thái trong giao dịch MySQL và xử lý IPN lặp một lần duy nhất. [Hướng dẫn IPN và mã phản hồi](https://sandbox.vnpayment.vn/apis/docs/thanh-toan-pay/pay.html)
4. **Hiển thị kết quả cho khách.** Return URL đưa khách về trang đọc trạng thái của đơn thuộc tài khoản đang đăng nhập. Nếu IPN chưa về, hiện chờ xác nhận rồi tải lại trạng thái. Hủy hoặc hết hạn cần ghi rõ trạng thái và hoàn tồn theo đúng quy tắc của đơn.
5. **Đối soát và hoàn tiền.** Lưu mã giao dịch cổng, lịch sử thay đổi và kết quả truy vấn. Áp dụng quyền quản trị riêng cho hoàn tiền. Chỉ cập nhật trạng thái đã hoàn sau khi nhận được kết quả hoàn thành hợp lệ. [Giới thiệu API VNPay](https://sandbox.vnpayment.vn/apis/docs/gioi-thieu/)

## Ca thử cần chạy trong sandbox

| Tình huống | Kết quả cần thấy |
| --- | --- |
| Thanh toán thành công và IPN đến trước/sau Return URL | Khách đọc được cùng kết quả. Đơn và giao dịch ghi thành công đúng một lần. |
| IPN sai chữ ký, sai số tiền hoặc tham chiếu không tồn tại | Trạng thái đơn không thay đổi. Backend trả mã phù hợp theo spec. |
| IPN lặp hoặc người dùng tải lại trang | Không ghi thu hai lần và không trừ tồn thêm. |
| Người dùng đóng trang, hủy hoặc giao dịch hết hạn | Đơn hiển thị trạng thái phù hợp. Quy tắc giải phóng tồn chỉ chạy một lần. |
| Hoàn tiền thành công hoặc nhà cung cấp trả lỗi | Hiển thị trạng thái phản hồi thật và có dữ liệu đối soát. |

Hướng dẫn này mô tả thiết kế tích hợp. Bản demo hiện tại chưa gọi API VNPay.
