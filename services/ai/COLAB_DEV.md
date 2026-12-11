# NAMZIO FASHN development worker

## Thiết lập một lần

1. Chuẩn bị dependencies của repo, MySQL dev, `DATABASE_URL` và tài khoản Customer có sẵn. Cài ngrok v3 trên Windows và lấy dev domain HTTPS cùng authtoken trên dashboard. Dùng `.env.example` để tạo `.env` local.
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

## Giao thức gateway dev

- `GET /worker/v1/health`, `POST /worker/v1/heartbeat` và `POST /worker/v1/claim` dùng Bearer token. Heartbeat và claim dùng thêm `X-Worker-Id` UUID.
- `GET /worker/v1/jobs/{id}/person|garment` và `POST /worker/v1/jobs/{id}/complete|fail` yêu cầu `X-Job-Lease`. Kết quả là PNG, kèm thời gian suy luận, peak allocated VRAM và pipeline ID qua header.
- Một worker heartbeat khoảng 5 giây một lần, độc lập với GPU. Gateway hết hạn heartbeat sau 35 giây. Job có deadline theo `TRYON_AI_TIMEOUT_MS` (mặc định 240 giây, gồm thời gian xếp hàng) và ảnh tạm theo `TRYON_IMAGE_TTL_MINUTES`.
- Job sống trong bộ nhớ của API. Nếu API hoặc runtime Colab khởi động lại, chạy lại cell và tạo job mới. Nếu Colab báo thiếu checkpoint/cache, kiểm tra archive của bản FASHN đã nghiệm thu và đường dẫn `BACKUP_ROOT`.
