# Chạy Web và kiểm tra sản phẩm đã lưu

## Khởi động trên Mac

Mở Docker Desktop. Nếu macOS đang hỏi quyền để Docker khởi động, hoàn tất hộp thoại của Docker trước. Mở Terminal ở thư mục gốc `ckdnt`. Máy đã có `node_modules` có thể dùng lại. Với bản sao mới, chạy `npm ci` và tạo `.env` từ `.env.example` trước.

Giữ `AUTH_WEB_ORIGIN=http://localhost:8081` và `AUTH_DEV_HTTP_CORS=true` cho phiên Web local. Đặt `DATABASE_URL` trong `.env` trỏ tới MySQL dev của dự án. Bản cập nhật có hai migration mới, một bảng nối cho danh sách yêu thích và ba cột tùy chọn cho thông tin sản phẩm.

**Terminal 1**

```bash
docker compose up -d --wait mysql
node --env-file=.env node_modules/prisma/build/index.js migrate deploy --config apps/api/prisma.config.ts
npm run db:generate -w @fashioncommerce/api
npm run start:dev -w @fashioncommerce/api
```

Nếu chưa có tài khoản Admin để nhập sản phẩm, dùng mục **Seed dữ liệu demo** của README. Seed hiện tạo tài khoản, danh mục, một áo mẫu và SKU. Ảnh được tải qua giao diện Admin theo các bước ở dưới.

**Terminal 2**

```bash
EXPO_PUBLIC_USE_MOCK=false EXPO_PUBLIC_API_BASE_URL=http://localhost:3000/api/v1 npm run web -w @fashioncommerce/mobile
```

Vào [http://localhost:8081](http://localhost:8081). Kiểm tra [API health](http://localhost:3000/api/v1/health) nếu Web báo không tải được dữ liệu. Catalog và mua hàng chạy khi worker AI chưa sẵn sàng.

## Lưu một áo hoặc quần và kiểm tra trên cửa hàng

1. Đăng nhập Admin, vào **Quản trị → Danh mục**. Tạo hoặc chọn danh mục đang bật rồi lưu áo/quần ở trạng thái **Bản nháp**.
2. Chọn sản phẩm vừa tạo trong danh sách. Thêm biến thể với SKU riêng, size, màu và giá như `280000.00`. Biến thể mới có tồn bằng 0. Vào tab **Tồn kho** để nhập số lượng nếu muốn khách đặt thử. Bạn có thể thử áo với file `samples/test-images/ao-thun-heavyweight.jpg`. Dùng ảnh quần của bạn khi thử quần.
3. Nhập mô tả ảnh rồi bấm **Tải ảnh JPG/PNG**. Với nhiều màu, gõ ví dụ `Chính diện | Đen` và `Chính diện | Xanh` khi tải từng tệp. Tên sau dấu `|` cần khớp tên màu trong biến thể. Dùng **Sửa ảnh** để sửa mô tả hoặc thứ tự. Ảnh có số thứ tự thấp hơn đứng trước, ảnh trùng số được sắp theo thứ tự tải.
4. Nhập chất liệu, bảo quản và số đo thực tế theo từng size trong **Lưu thông tin**. Nhấn **Xuất bản**, rồi bấm **Xem trên cửa hàng**.
5. Mở trang Sản phẩm và tìm bằng tên hoặc SKU. Chọn màu để đối chiếu ảnh, bấm **Phóng to ảnh**. Tải lại trang Web hoặc khởi động lại API, rồi tìm lại sản phẩm để kiểm tra dữ liệu và ảnh vẫn tải được.
6. Đăng nhập Customer, mở sản phẩm, bấm **Lưu yêu thích**. Vào **Hồ sơ → Sản phẩm yêu thích**. Mở lại sản phẩm để chọn size, màu và thêm vào giỏ. Thử đăng xuất, đăng nhập lại cùng tài khoản và đối chiếu danh sách đã lưu.

### Phân biệt tình huống không thấy sản phẩm hoặc ảnh

| Dấu hiệu | Kiểm tra |
| --- | --- |
| Admin thấy bản ghi, khách không thấy sản phẩm | Danh mục và sản phẩm phải đều đang bật. Cần ít nhất một biến thể đang bật. Bỏ bộ lọc đang áp dụng nếu sản phẩm có tồn kho 0. |
| Khách thấy sản phẩm nhưng báo chưa có ảnh | Mở sản phẩm trong Admin và tải ảnh qua nút JPG/PNG. Dữ liệu demo ban đầu có thể chưa có ảnh. |
| Ảnh từng hiện nhưng hiện báo không tải được | Đối chiếu đường dẫn file ảnh trong JSON catalog. MySQL lưu thông tin liên kết, ảnh nằm trong thư mục `PRODUCT_IMAGE_DIR` của API. Trên một máy chạy local, giá trị mặc định là `storage/local/product-images` tính từ gốc repo. |
| Có ảnh nhưng chọn màu vẫn thấy ảnh bìa | Kiểm tra nhãn màu ở cuối mô tả từng ảnh và tên màu SKU. Khi thiếu ảnh khớp màu, chi tiết dùng ảnh đầu tiên trong gallery. |
| Khách xem được nhưng không thêm được vào giỏ | Kiểm tra SKU đúng tổ hợp màu/size và số lượng tồn. |
| Hồ sơ báo lỗi khi mở yêu thích | Chạy migration rồi build hoặc khởi động lại API với Prisma Client đã generate. |

Thử API công khai với SKU thật của bạn.

```bash
curl -fsS 'http://localhost:3000/api/v1/products?q=SKU-CUA-BAN'
```

Khi sản phẩm đang công khai, `items` có bản ghi đó, `images` có URL và `variants` có SKU. Với URL ảnh trả về, gửi GET tới host của API và kiểm tra HTTP 200 cùng MIME `image/jpeg` hoặc `image/png`. Nếu cần di chuyển bản cài, sao lưu cả MySQL và thư mục ảnh để phục hồi được catalog đã nhập.

## Kết quả rà soát

| Nhóm | Phạm vi hiện có |
| --- | --- |
| Khám phá và xem hàng | Danh mục, tìm theo tên/mô tả/SKU, bộ lọc cơ bản, giá/tồn, sắp xếp, gallery theo màu, phóng to, thông tin vải và số đo do Admin nhập, sản phẩm cùng danh mục. |
| Tài khoản và mua hàng | Đăng ký, đăng nhập, địa chỉ, yêu thích, giỏ, kiểm tra tồn, checkout COD mô phỏng, trạng thái đơn/hủy đơn, đánh giá sau mua. |
| Quản trị | Danh mục, sản phẩm, biến thể, ảnh, tồn kho, đơn hàng, đánh giá, tài khoản và nhật ký thao tác chính. |
| Còn thiếu để vận hành cửa hàng đầy đủ | VNPay/MoMo, cổng vận chuyển và báo giá thực, mã giảm giá và giá khuyến mãi, đổi trả/hoàn tiền, email xác minh và đặt lại mật khẩu, thông báo tồn hàng/giảm giá, báo cáo doanh thu. |
| AI thử đồ | Worker cấu hình riêng. Cần GPU NVIDIA và trọng số FASHN để nghiệm thu sinh ảnh thật. |

## API danh sách yêu thích

Customer đăng nhập đọc `GET /api/v1/wishlist` để nhận danh sách phân trang, hoặc `GET /api/v1/wishlist/{productId}` để biết sản phẩm đã lưu. `PUT` cùng URL trả `200` sau khi lưu. `DELETE` trả `204` sau khi bỏ lưu. Thao tác ghi dùng cookie phiên và `X-CSRF-Token` trên Web hoặc bearer token trong app. Sản phẩm ẩn được loại khỏi danh sách công khai của khách.

## Kiểm thử ngày 2026-12-10

- 18/18 ca NestJS và 98/98 ca trong 13 bộ tích hợp MySQL đạt. Chạy đủ 10 migration trên các schema thử nghiệm với MySQL 8.4.11.
- Bản dựng Expo Web và TypeScript đạt. Chrome kiểm tra sản phẩm nháp không công khai, tải hai ảnh JPEG, xuất bản, hiển thị chất liệu/bảo quản/số đo, chọn màu, mở ảnh đúng màu ở chế độ phóng to, lưu và bỏ yêu thích bằng tài khoản Customer.
- Ca API kiểm tra file ảnh sau khi khởi động lại API, quyền xem ảnh nháp, SKU công khai, quy tắc CSRF và cách ly danh sách giữa hai tài khoản.
- Kiểm thử dùng cơ sở dữ liệu và thư mục ảnh tạm. Các migration mới được áp dụng vào database cửa hàng khi chạy lệnh khởi động ở trên.
