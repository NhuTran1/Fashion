# NAMZIO FASHN development worker

## Thiết lập một lần

1. Chuẩn bị dependencies của repo, khởi động [MySQL riêng của NAMZIO trên Windows](../../README.md#mysql-cho-namzio-integration-review-trên-windows) và dùng tài khoản Customer có sẵn. Cài ngrok v3 trên Windows và lấy dev domain HTTPS cùng authtoken trên dashboard. Dùng `.env.example` để tạo `.env` local nếu chưa có.
2. Đặt `NGROK_AUTHTOKEN`, `NAMZIO_GATEWAY_URL`, `TRYON_WORKER_TOKEN` và `TRYON_FASHN_ASSETS` trong `.env` local hoặc môi trường Windows. Dùng một token riêng được sinh từ ít nhất 32 byte ngẫu nhiên, mã hóa base64url. `TRYON_GATEWAY_PORT` mặc định là `3105`. Chỉ cổng này được tunnel. Tắt lưu payload trong Traffic Inspector trên dashboard nếu tài khoản đang bật tính năng đó.
3. Tạo file JSON local cho `TRYON_FASHN_ASSETS`. Có thể đặt file ngoài repo. Xem kỹ ảnh thật của sản phẩm và màu biến thể trước khi khai báo. Lấy `productId`, `variantId` và `imageId` từ dữ liệu catalog đang dùng. `categorySlug` là slug danh mục catalog của sản phẩm. Ví dụ minh họa, thay toàn bộ ID và slug bằng giá trị thật:

   ```json
   [
     {"productId":"101","variantId":"1001","imageId":"501","categorySlug":"ao-thun","category":"tops"},
     {"productId":"102","variantId":"1002","imageId":"502","categorySlug":"quan","category":"bottoms"}
   ]
   ```

4. Chép `namzio_colab_worker.py` vào `BACKUP_ROOT` riêng tư trên Drive, cạnh `workspace_vton.tar` và `hf_cache.tar` của FASHN. Mở bản `namzio_colab_worker.ipynb` từ repo trong Colab và lưu bản sao riêng. Đặt Colab Secrets `NAMZIO_GATEWAY_URL` và `TRYON_WORKER_TOKEN` trùng với Windows, rồi bật Notebook access. `BACKUP_ROOT` mặc định là `/content/drive/MyDrive/Fashn_VTON_Backup` và có thể đổi bằng secret hoặc biến môi trường. Có thể đặt `FASHN_COMMIT` trong môi trường Colab để khóa đúng revision đã nghiệm thu.

## Chạy mỗi phiên

```powershell
powershell -File .\scripts\start-tryon-dev.ps1
```

Chọn Tesla T4 và chạy cell **START_NAMZIO_WORKER**. Sau `WORKER_READY`, mở `http://localhost:8081`, đăng nhập và đi tới **Thử đồ AI → Thử áo qua camera**. Chụp hoặc chọn ảnh người, chọn biến thể áo, đồng ý xử lý tạm thời qua Colab và gửi. Sau khi ảnh xuất hiện, lặp lại với biến thể quần. So job ID, category, SHA-256 ảnh output và `pipelineId` trong log dev. Hai job phải có cùng `pipelineId`. Pipeline chỉ sinh một ảnh cho mỗi job.

`Ctrl+C` trên Colab dừng worker. UI báo offline khi mất heartbeat và job chưa hoàn tất sẽ lỗi hoặc hết timeout. `Ctrl+C` trên Windows dừng phiên dev. Để quay lại CatVTON, khởi động API và Web theo quy trình local thông thường với `TRYON_PROVIDER` để trống.

## Chạy Leffa VITON-HD cho áo

1. Xác nhận MySQL NAMZIO tại `127.0.0.1:3307` trả kết quả `SELECT 1`. Dừng phiên dev cũ nếu đang chạy, rồi mở phiên Leffa từ thư mục gốc bằng `powershell -File .\scripts\start-tryon-dev.ps1 -Leffa`. Tùy chọn này lấy các biến thể `tops` đã xác nhận từ tệp ảnh flat-lay cho phiên dev. Launcher tự mở ngrok bằng domain trong `.env`.
2. Chọn T4 và chạy **START_NAMZIO_WORKER_LEFFA**. Đặt số bước tại `LEFFA_STEPS` (mặc định 30). Lần đầu cấp quyền mount Drive và bật **Notebook access** cho Colab Secrets `NAMZIO_GATEWAY_URL` và `TRYON_WORKER_TOKEN`.
3. Colab sao lưu mã worker, source Leffa và checkpoint theo revision vào `MyDrive/Leffa_VTON_Backup`. Mỗi runtime mới khôi phục archive qua checksum. Chạy lại cell với `LEFFA_ACTION = "status"` để xem log. Khi thấy `WORKER_READY`, gửi một job áo qua Web. Kết quả trả về Web và ảnh được xử lý tạm trong runtime.
4. Dùng `LEFFA_ACTION = "stop"` để dừng worker. Muốn đổi số bước, đặt lại `LEFFA_ACTION = "start"`, chỉnh `LEFFA_STEPS`, rồi chạy cell.

Giữ cửa sổ PowerShell chạy launcher trong suốt phiên. Chờ dòng `NAMZIO Web http://localhost:8081` và kiểm tra API từ cửa sổ PowerShell thứ hai bằng `curl.exe -i "http://127.0.0.1:3000/api/v1/products"`. HTTP 200 với JSON có `items` và `total` xác nhận API đọc được catalog. Nếu thấy `curl (7)`, xem cửa sổ launcher để biết NestJS còn biên dịch hay tiến trình đã dừng. Nếu `curl` trả HTTP 500 thì API đã nhận request. Kiểm tra lại kết nối MySQL và log NestJS.

## Notebook Leffa v6 cho ảnh camera

Dùng [leffa_camera_fit.ipynb](leffa_camera_fit.ipynb) trong Colab. Notebook này lấy cell khởi chạy từ bản v5 và nhúng mã worker v6. Worker ghép kết quả vào vùng áo, giữ pixel gốc của mặt, quần và bàn tay đã nhận diện. Khi không xác định được vùng áo đủ tin cậy, job báo lỗi và log ghi mã `LEFFA_EDIT_MASK_UNCERTAIN`.

Trên macOS, dùng MySQL dev và khai báo các biến sau trong `.env` local của checkout. `TRYON_FASHN_ASSETS` là đường dẫn tuyệt đối đến tệp ánh xạ ảnh flat-lay đã duyệt ở trên. Dùng cổng trống và đổi origin Web tương ứng nếu đang chạy bản cửa hàng ở 3000/8081.

```dotenv
APP_HOST=127.0.0.1
APP_PORT=3014
AUTH_WEB_ORIGIN=http://localhost:8084
AUTH_DEV_HTTP_CORS=true
TRYON_ENABLED=true
TRYON_PROVIDER=fashn-colab-dev
TRYON_FASHN_TOPS_ONLY=true
TRYON_GATEWAY_PORT=3114
```

Thêm `DATABASE_URL`, `TRYON_WORKER_TOKEN` và `TRYON_FASHN_ASSETS` bằng giá trị dev của bạn. Sau khi cài dependencies và tạo Prisma client cho checkout, mở API và Expo ở hai terminal:

```sh
npm run start:dev -w @fashioncommerce/api
EXPO_PUBLIC_USE_MOCK=false EXPO_PUBLIC_API_BASE_URL=http://localhost:3014/api/v1 npm run web -w @fashioncommerce/mobile -- --localhost --port 8084
```

Mở tunnel dev đến cổng worker `3114` bằng domain ngrok của bạn. Colab Secrets cần `NAMZIO_GATEWAY_URL` của tunnel và cùng `TRYON_WORKER_TOKEN`. Sau `WORKER_READY`, thử một áo thun và một sơ mi dài tay trên cùng ảnh. Đối chiếu mặt, màu quần, bàn tay và đường kết thúc ống tay trong hai kết quả.

## Giao thức gateway dev

- `GET /worker/v1/health`, `POST /worker/v1/heartbeat` và `POST /worker/v1/claim` dùng Bearer token. Heartbeat và claim dùng thêm `X-Worker-Id` UUID.
- `GET /worker/v1/jobs/{id}/person|garment` và `POST /worker/v1/jobs/{id}/complete|fail` yêu cầu `X-Job-Lease`. Kết quả là PNG, kèm thời gian suy luận, peak allocated VRAM và pipeline ID qua header.
- Một worker heartbeat khoảng 5 giây một lần, độc lập với GPU. Gateway hết hạn heartbeat sau 35 giây. Job có deadline theo `TRYON_AI_TIMEOUT_MS` (mặc định 240 giây, gồm thời gian xếp hàng) và ảnh tạm theo `TRYON_IMAGE_TTL_MINUTES`.
- Job sống trong bộ nhớ của API. Nếu API hoặc runtime Colab khởi động lại, chạy lại cell và tạo job mới. Nếu Colab báo thiếu checkpoint/cache, kiểm tra archive của bản FASHN đã nghiệm thu và đường dẫn `BACKUP_ROOT`.
