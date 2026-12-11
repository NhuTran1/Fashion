# Catalog thời trang demo

Bộ này gồm 20 mẫu thuộc năm nhóm. Mỗi sản phẩm có ba ảnh chính diện, góc bên và mặt sau, tám ảnh xoay 360° cách nhau 45°, cùng ba size có tồn kho giả. Ảnh là kết xuất từ mô hình GLB của [Mint](https://mint.gg/free-3d-models/collection/blank-apparel-and-clothing/realistic) theo giấy phép [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). Tên thư mục ảnh là slug của mẫu tại Mint.

Chạy API, áp dụng migration và tạo tài khoản Admin demo trước. Chạy lệnh dưới từ gốc repo.

```sh
node --env-file=.env samples/catalog-demo/import.mjs
```

Script gọi API Admin trên localhost và chỉ dành cho cấu hình database dev. Các sản phẩm mẫu có slug bắt đầu bằng `demo-fashion-`. Sản phẩm được lưu nháp đến khi có đủ ảnh và biến thể. Nếu chạy lại sau lỗi, script tiếp tục mẫu còn nháp. Mẫu đã xuất bản chỉ được bổ sung ảnh thiếu cho đúng màu. Các ảnh, giá và tồn kho đã có vẫn được giữ.

## Ảnh xoay của mẫu và ảnh của người bán

Các ảnh trong `spin/` được kết xuất bằng [Google model-viewer](https://modelviewer.dev/) từ đúng tệp GLB của từng mẫu Mint. Các góc dùng cùng một mô hình và ánh sáng.

Với hàng thật, người bán có thể dùng mô hình GLB đúng SKU do nhà cung cấp cấp, hoặc quay một vòng đều rồi tách ảnh trong Admin. Dịch vụ như [Meshy Multi-view](https://docs.meshy.ai/en/webapp/image-to-3d#add-views-with-multi-view) có thể dựng mô hình từ ảnh chính diện và tối đa ba góc bổ sung. Hãy kiểm tra mẫu dựng trước khi đăng vì chi tiết ở góc thiếu có thể bị suy đoán. CKDNT hiện nhận bộ ảnh hoặc video và chưa có chức năng tạo GLB từ ảnh trong Admin.
