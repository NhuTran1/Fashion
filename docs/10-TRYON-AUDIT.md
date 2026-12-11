# Kiểm tra hệ thống và notebook thử đồ

## Kiến trúc hiện có

- `apps/mobile` dùng Expo React Native và TypeScript. Web, Android và iOS gọi cùng một client API. Admin có giao diện riêng trong app. Fixture giao diện chỉ bật bằng biến Expo tường minh.
- `apps/api` dùng NestJS, REST, Prisma 7 và MySQL InnoDB. Schema có User, Session, Address, Category, Product, ProductVariant, ProductImage, Cart, CartItem, Order, OrderItem, Review, PaymentRecord, AdminAuditLog và InventoryMovement.
- `services/ai` chạy FastAPI độc lập. NestJS sở hữu phiên, chọn ảnh sản phẩm, xếp job và quản lý ảnh. Worker thực hiện inference. Checkout và tồn kho dùng transaction của MySQL.

## Lỗi và thay đổi

| Phát hiện | Xử lý |
| --- | --- |
| Gateway có cấu hình trả ảnh gốc đã xử lý như kết quả AI | Bỏ chế độ đó khỏi worker thật. Worker chưa nạp model trả 503. |
| Không tìm thấy biến thể hoặc ảnh sản phẩm vẫn tạo job với tên mặc định | Chỉ nhận SKU đang bán. Kiểm tra màu và file trên kho ảnh trước khi xếp job. |
| Thanh tìm kiếm ghi hỗ trợ SKU nhưng API chỉ tìm tên hoặc slug và chưa lọc giá/tồn | Thêm tìm theo mô tả/SKU hoạt động, lọc giá và còn hàng theo cùng biến thể trong cả API và giao diện. |
| Catalog mới nhất bị ghi là bán chạy và mã mẫu hiện ở checkout thật | Gọi đúng là sản phẩm mới. Chỉ hiện voucher mẫu khi bật fixture giao diện. |
| API nhận nhiều job đồng thời và không kiểm tra dữ liệu ảnh trả về | Giới hạn 4 job chờ hoặc đang chạy, 1 job hoạt động mỗi tài khoản và 8 lượt mỗi giờ. Chạy tuần tự, có timeout và xác minh JPEG/PNG đầu ra. |
| Ảnh chỉ được dọn khi có request và chưa có thao tác xóa | Thêm dọn định kỳ theo TTL, lọc tên file tạm còn sót và API xóa kiểm tra quyền. |
| Studio tải lại ảnh mỗi lượt, chọn sai sản phẩm nếu ID nằm ngoài trang đầu và quảng bá tùy chọn model không hỗ trợ | Dùng lại khóa ảnh trong phiên, tải sản phẩm theo ID khi cần, cập nhật giao diện theo năng lực FASHN và thêm thanh so sánh, tải JPG trên Web, xóa ảnh hoặc kết quả. |

## Notebook do nhóm cung cấp

`tryon_v1_(1).ipynb` có 87 cell, trong đó 77 cell code. Notebook tải mô hình có sẵn và chạy inference. Không tìm thấy vòng huấn luyện, dữ liệu huấn luyện hoặc checkpoint do nhóm tạo. FASHN công bố MMDiT khoảng 972 triệu tham số, diffusion trực tiếp trong pixel space, suy luận maskless mặc định, DWPose và Human Parser. Hai giai đoạn huấn luyện trong model card dùng 18 triệu cặp có mask rồi trộn với 4 triệu bộ ba tổng hợp. [Model card](https://huggingface.co/fashn-ai/fashn-vton-1.5)

Các cell chạy trên `/content/fashn-vton-1.5`, tải mã từ GitHub, trọng số từ Hugging Face và nạp ảnh PNG/JPEG bằng PIL. Bản lưu trữ tham chiếu `/content/drive/MyDrive/Fashn_VTON_Backup` và `NAMZIO_VTON_OPTIMIZATION`. Repo không chứa các archive này hoặc 3 tệp trọng số FASHN/DWPose. Các cell đầu sao lưu trước khi clone trên runtime mới, một cell lỗi thiếu thư mục; một cell MediaPipe lỗi import. Dữ liệu mẫu trong repo gồm ảnh quần áo, chưa có bộ ảnh người và nhãn đánh giá độc lập.

Output đã lưu của notebook ghi 433,27 giây và 10,90 GB VRAM cho một lần baseline trên Tesla T4. Một lần tối ưu 22 bước ghi 54,24 giây và 3,00 GB theo phép đo của notebook. Các lần đo đổi số bước, precision hoặc tiền xử lý và chưa được chạy lại. mIoU dùng nhãn tự sinh từ parser, OCR/CER dùng chuỗi mô phỏng và một số điểm hậu kỳ gán trực tiếp. Vì vậy chưa dùng các chỉ số đó để nghiệm thu chất lượng. Worker chọn pipeline upstream 30 bước với preprocessing gốc. [Pipeline FASHN](https://github.com/fashn-AI/fashn-vton-1.5/blob/main/src/fashn_vton/pipeline.py)

## Phạm vi triển khai và việc còn mở

| Nhóm | Tình trạng |
| --- | --- |
| Thử đồ | Đã nối worker FASHN, upload/camera, hàng đợi, quyền truy cập, xem và xóa ảnh/job, so sánh, tải Web và thêm giỏ. Chưa chạy inference thật trên thiết bị hiện tại vì thiếu CUDA và trọng số. Chưa xác minh mức giữ nét mặt, tư thế, logo và họa tiết với ảnh thật. |
| Lưu trữ và vận hành AI | Ảnh/job theo TTL trong một tiến trình. Chưa có lịch sử đồng bộ lâu dài, queue bền vững, bảng AIUsageLogs, chi phí, tỷ lệ chuyển đổi, lựa chọn model bằng Admin hoặc kho ảnh theo biến thể có schema riêng. |
| Mua hàng hiện có | API có đăng ký, đăng nhập, phiên, địa chỉ, catalog, ảnh, SKU, tồn kho, giỏ, COD, hủy đơn và đánh giá. COD hiện mô phỏng. Tích hợp VNPay/MoMo, giao nhận thực, báo giá vận chuyển và webhook còn mở. |
| Khách hàng và quản trị mở rộng | Còn xác minh email, đặt lại mật khẩu, Google, wishlist, voucher có nghiệp vụ, trả hàng/hoàn tiền, thông báo, CMS, báo cáo và Staff. Cần triển khai dữ liệu và kiểm thử riêng. |
| AI mở rộng | Đã phác thảo thiết kế bên dưới. Chưa triển khai vào cửa hàng. |
| Nền tảng | Expo Web build được. Cần kiểm định native trên iOS và Android, gồm quyền camera, tải/chia sẻ ảnh và E2E mua hàng. PWA và build phân phối chưa triển khai. |


## Kiểm thử đã chạy ngày 2026-12-09

| Kiểm tra | Kết quả |
| --- | --- |
| `npm test -w @fashioncommerce/api` | PASS 18/18. HTTP health thật, phân quyền, upload phải có consent, ghép đúng ảnh sản phẩm, hạn mức lượt đang chạy, lỗi worker, dữ liệu ảnh lỗi và quyền xóa. Bài thử AI dùng worker thay thế trong test. |
| 13 suite `apps/api/test/*.integration.cjs` | PASS 96/96 với MySQL Docker tách riêng. Gồm auth, catalog, Admin, ảnh, tồn kho, giỏ, snapshot, checkout COD, checkout đồng thời, idempotency, vòng đời đơn và review. |
| `db:migrate` và seed | 8 migration hiện có chạy trên các schema thử nghiệm. Seed chạy hai lần trên cùng schema thử, dùng mật khẩu demo riêng. |
| `python -m pytest -q` tại `services/ai` | PASS 5/5. Gồm ảnh vào, cấu hình thiếu trọng số, token, ánh xạ loại áo và lỗi mô hình. |
| Expo | PASS TypeScript và bundle Web/Android/iOS. Chromium headless 1366×900 và 390×844 mở catalog và Studio nối NestJS, MySQL, FastAPI thật. Tìm SKU và bộ lọc phản hồi đúng. Worker thiếu trọng số báo chưa sẵn sàng. |
| Sinh ảnh thực và thiết bị native | NOT RUN. Cần Linux/CUDA, trọng số model kèm ảnh nghiệm thu được phép sử dụng, và thiết bị hoặc simulator iOS/Android. |

## Thiết kế các chức năng AI mở rộng

| Chức năng | Dữ liệu và hành vi | Điều kiện nghiệm thu |
| --- | --- | --- |
| Stylist | Nhập dịp, phong cách, ngân sách. Truy xuất SKU công khai còn hàng, lọc tổng theo ngân sách rồi sinh lời giải thích cho các SKU đã chọn. Khi thêm cả bộ, dùng giá và tồn kho hiện tại từ API giỏ. | Một yêu cầu không có phương án phù hợp trả gợi ý điều chỉnh điều kiện. Tên, giá và tồn có thể đối chiếu với catalog. |
| Gợi ý sản phẩm | Xếp hạng từ lịch sử xem, đơn đã giao và wishlist của đúng tài khoản. Chỉ dùng lịch sử thử đồ khi có đồng ý. Khách mới thấy sản phẩm mới và bán chạy theo dữ liệu thực. | Khách từ chối cá nhân hóa có cùng trải nghiệm mặc định. Không gợi ý SKU bị ẩn. |
| Gợi ý size | Lưu khoảng số đo và độ nới theo form cho từng sản phẩm. So sánh số đo nhập với bảng size, trả cỡ, lý do và mức chắc chắn. | Trường hợp thiếu số đo hoặc nằm giữa hai cỡ hiển thị lý do và lựa chọn. Ảnh thử đồ không được dùng để ước lượng số đo. |
| Tìm bằng ảnh | Tạo embedding ảnh catalog qua job khi admin thay ảnh. Nhận ảnh người dùng theo giới hạn ảnh, truy vấn top-K và sắp xếp lại theo màu, họa tiết, nhóm sản phẩm. | Tập kiểm tra truy vấn có kết quả gần đúng được đánh giá độc lập. Kết quả chỉ trỏ tới sản phẩm đang hiển thị. |
| Chatbot | Truy xuất chính sách đã xuất bản và catalog trước khi trả lời. Khi tra đơn, dùng API xác thực để đọc đúng chủ sở hữu. | Câu trả lời có nguồn dữ liệu. Từ chối tra cứu chéo và báo thiếu dữ liệu khi catalog/chính sách chưa có thông tin. |
