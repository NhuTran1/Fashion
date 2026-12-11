# Bản demo trợ lý mua sắm và vận hành cửa hàng

## Bật Groq

Thu hồi khóa đã xuất hiện trong cuộc trò chuyện. Tạo khóa mới trong Groq Console và ghi vào file `.env` của NestJS ở gốc repo. [Quản lý khóa Groq](https://console.groq.com/keys)

```dotenv
GROQ_API_KEY=<điền khóa mới trong file local>
GROQ_MODEL=openai/gpt-oss-20b
```

Khởi động lại NestJS sau khi lưu `.env`. Giữ khóa ngoài Git và cấu hình Expo. Model có thể đổi qua `GROQ_MODEL` theo quyền của dự án Groq. [Danh sách model Groq](https://console.groq.com/docs/models)

Trợ lý nhận một câu hỏi đầy đủ mỗi lượt tư vấn. Sau khi thấy danh sách, gõ `Thêm món 1 vào giỏ` hoặc bấm **Chọn để thêm giỏ**, chọn màu và size rồi xác nhận thêm một món. Các yêu cầu như `Mở giỏ hàng`, `Đi thanh toán`, `Xem đơn hàng` và `Mở phòng thử đồ` hiện nút đi đến trang tương ứng. Backend tách từ khóa mua sắm, kiểm tra danh mục công khai, lọc màu, ngân sách và tồn kho, rồi gửi từ khóa đã nhận diện và thẻ sản phẩm công khai cho Groq. Số đo, địa chỉ, nội dung thô của câu hỏi, tài khoản và đơn hàng không được đưa vào yêu cầu Groq. Model chỉ xếp hạng ID đã xác minh và chọn lời khuyên trong danh sách định sẵn. Backend lấy lại nội dung sản phẩm từ catalog. Khi thiếu khóa hoặc API lỗi, giao diện ghi **Tra cứu catalog**. Giới hạn là 6 lượt mỗi Customer và 80 lượt toàn API trong một cửa sổ 60 giây cho mỗi tiến trình.

## Chạy và tự kiểm tra

1. Chạy MySQL và Web như [hướng dẫn Web](11-WEB-CATALOG.md). Trước khi chạy API, chạy `node --env-file=.env node_modules/prisma/build/index.js migrate deploy --config apps/api/prisma.config.ts` và `npm run db:generate -w @fashioncommerce/api`. Bản cập nhật thêm tọa độ và các trường địa chỉ. Địa chỉ đã lưu vẫn dùng được.
2. Đăng nhập Customer và bấm **Chat tư vấn** ở góc dưới của trang cửa hàng. Thử `Áo đen dưới 350 nghìn`. Hãy dùng loại áo, màu và mức giá đang có trong catalog. Thẻ chỉ hiện SKU đang bán, còn tồn và nằm trong ngân sách; chỉ nhánh trả lời đã được Groq xác nhận hiện nhãn **Groq · Dữ liệu cửa hàng**.
3. Mở **Sản phẩm → Bộ lọc** và gõ tên hoặc SKU để thấy gợi ý. Lọc chất liệu và đánh giá trung bình. Điểm đánh giá tính trên nhận xét công khai. Mục **Bán chạy** chỉ xuất hiện khi có hàng còn tồn từng được giao. **Gợi ý cho bạn** ưu tiên danh mục từng mua hoặc lưu yêu thích của tài khoản; danh sách có dữ liệu khởi đầu cho Customer mới.
4. Trong phần quản trị của một sản phẩm, nhập bảng size theo dạng `M | Ngực 86–94 cm, Eo 70–78 cm, Mông 88–96 cm`, mỗi size một dòng. Vào chi tiết sản phẩm, bấm **Gợi ý size theo số đo** và nhập số đo. Kết quả đối chiếu các khoảng do Admin nhập và chỉ hiện size còn tồn.
5. Từ chi tiết một đơn, bấm **Mua lại · Thêm vào giỏ**. Giá và tồn hiện tại được kiểm tra. Nếu có dòng không còn đủ hàng, cả lượt thêm được hoàn tác. Trong **Hồ sơ → Sổ địa chỉ**, bấm **Xóa địa chỉ → Xác nhận xóa**. Các đơn đã tạo giữ địa chỉ, bao gồm điểm ghim nếu có, tại thời điểm đặt.
6. Với đơn đã giao, gửi yêu cầu **Đổi hàng** hoặc **Trả hàng** cho một dòng hàng. Tài khoản Admin xử lý tại **Quản trị → Đổi trả**. Có thể duyệt, từ chối kèm lý do, hoặc xác nhận đã nhận hàng sau khi duyệt. Mỗi dòng hàng có một yêu cầu. Điều chỉnh tồn, gửi hàng thay thế và hoàn tiền chưa tự động.
7. Mở **Quản trị → Báo cáo bán hàng**. Dữ liệu 30 ngày nhóm theo ngày đặt và giờ Việt Nam. Doanh số demo chỉ cộng đơn **Đã giao** có COD **Đã ghi thu**. Nút CSV xuất dữ liệu tổng hợp.

## Địa chỉ giao hàng trên web

1. Đăng nhập Customer rồi mở **Hồ sơ → Sổ địa chỉ giao hàng → Thêm địa chỉ mới**. Nhập người nhận, điện thoại, số nhà và đường, phường hoặc xã, tỉnh hoặc thành phố.
2. Bấm **Chọn điểm giao trên bản đồ** và ghim cổng nhận hàng. Có thể bấm **Dùng vị trí của tôi** và cấp quyền vị trí. Lưu rồi mở lại địa chỉ để kiểm tra ghim và số km. Đơn mới giữ một bản sao địa chỉ với điểm ghim để khách và Admin mở lại.
3. Khoảng cách trong cửa hàng tính theo đường chim bay. Bấm **Xem đường đi trên bản đồ** để mở tuyến trong Google Maps. Phí vận chuyển theo địa chỉ chưa được tích hợp.

Có thể đặt tọa độ điểm gửi trong `.env` gốc và khởi động lại NestJS. Để trống dùng điểm gửi demo ở TP.HCM. OpenFreeMap hiển thị dữ liệu OpenStreetMap khi khách mở bản đồ. Dùng `EXPO_PUBLIC_MAP_STYLE_URL` nếu cần đổi sang một style MapLibre khác hoặc máy chủ riêng. [Hướng dẫn tích hợp OpenFreeMap](https://openfreemap.org/quick_start/)

```dotenv
STORE_LOCATION=10.7769,106.7009
STORE_LOCATION_LABEL=Kho SỞI
```

## Xem sản phẩm nhiều góc

Trong Admin, tải ảnh thật mặt trước, mặt sau và các góc bên. Đặt mô tả dạng `Mặt trước | Đen`, `Mặt sau | Đen` với màu trùng tên biến thể. Xếp ảnh mặt trước lên đầu để trang sản phẩm và phòng thử dùng đúng mặt ảnh. Trong trang chi tiết, chọn màu rồi bấm **Góc tiếp theo**, lướt ngang hoặc bấm ảnh thu nhỏ. Có thể đổi góc trong màn hình phóng to. Để bật **Xem 360°**, tải 12 ảnh thật cho mỗi màu, chụp đều cách 30° từ 0° đến 330°. Đặt mô tả như `0° | Đen`, `30° | Đen`, …, `180° | Đen` cho mặt sau. Web sắp xếp ảnh theo số độ. Nút 360° hiện khi có ít nhất 8 góc riêng, có 0° và 180°, và khoảng cách giữa hai góc liên tiếp tối đa 60°. Sản phẩm có ít ảnh vẫn dùng bộ ảnh thường.

## Thử áo mẫu qua camera

Trên Web, mở **Thử đồ AI → Thử áo qua camera → Bật camera** và cấp quyền. MediaPipe theo dõi vai và hông ngay trên trình duyệt để đặt áo mẫu vào khung hình. Ảnh từ camera chỉ được gửi khi Customer chủ động chụp, chọn trang phục trong catalog và xác nhận. Luồng tạo ảnh từ món thật dùng worker FASHN hiện có. Xem [cách chạy worker](../services/ai/README.md).

## Phạm vi còn mở

| Nhóm | Phần chưa triển khai |
| --- | --- |
| Giao hàng | Báo giá vận chuyển theo địa chỉ, chọn hãng, nhãn vận đơn và đồng bộ theo dõi. |
| Giá và khuyến mãi | Lịch giảm giá, voucher quản trị và giảm trực tiếp vào đơn. |
| Checkout và hậu mãi | Mua ngay hoặc chọn một phần giỏ, gửi sản phẩm thay thế, tự nhập lại tồn và hoàn tiền. |
| Tài khoản và thông báo | Xác minh email, đặt lại mật khẩu, OAuth Google, ảnh đại diện, thông báo email/SMS và cảnh báo tồn. |
| Khám phá và quản trị | Thương hiệu, bộ sưu tập, lịch sử xem, ảnh/báo cáo đánh giá, hóa đơn, nhập sản phẩm hàng loạt, CMS và Staff. |
| AI | Tìm bằng ảnh, gợi ý bộ phối nhiều món, ngữ cảnh nhiều lượt, lịch sử thử đồ đồng bộ và kiểm định ảnh sinh trên GPU. |
| Thanh toán online | Giữ luồng COD demo. Xem [lộ trình VNPay sandbox](13-VNPAY-SANDBOX.md) khi muốn tích hợp. |

## Kiểm thử ngày 2026-12-10

- 19 ca NestJS/Node và 100 ca trong 13 bộ kiểm thử tích hợp MySQL đạt. Áp dụng đủ 11 migration trên database thử nghiệm.
- Kiểm thử Groq dùng phản hồi thay thế trong tiến trình kiểm thử. Đã xác minh giới hạn ID catalog, định dạng và xử lý lỗi nhà cung cấp. Cần khóa mới để kiểm thử gọi Groq trực tiếp.
- Expo Web build được. Chrome xác nhận hiển thị catalog, gợi ý theo tài khoản và luồng mua sắm qua trợ lý ở chế độ tra cứu catalog.
