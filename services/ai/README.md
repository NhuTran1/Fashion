# Worker thử đồ SOI Atelier

FastAPI chạy FASHN VTON v1.5 trên máy GPU riêng. NestJS gửi ảnh người dùng đã đồng ý xử lý cùng ảnh của biến thể đang bán. Worker trả một ảnh JPEG minh họa và không lưu lịch sử hay truy cập MySQL.

## Cài và chạy trên máy GPU

Dùng Linux, Python 3.10 trở lên và bản PyTorch CUDA phù hợp với driver NVIDIA. Model card công bố khoảng 8 GB VRAM cho inference. Hãy dành 16 GB VRAM trở lên để có dư địa cho pipeline và bắt đầu đo tải với một worker cho mỗi GPU. [Model card FASHN](https://huggingface.co/fashn-ai/fashn-vton-1.5)

Chạy từ thư mục gốc của ứng dụng. Chọn vị trí trên máy GPU cho hai thư mục mã nguồn và trọng số.

```bash
python3 -m venv services/ai/.venv
source services/ai/.venv/bin/activate
python -m pip install -r services/ai/requirements.txt
git clone https://github.com/fashn-AI/fashn-vton-1.5.git /opt/fashn-vton
python -m pip install /opt/fashn-vton
python /opt/fashn-vton/scripts/download_weights.py --weights-dir /opt/fashn-weights
python -c 'import torch; assert torch.cuda.is_available(); print(torch.cuda.get_device_name())'
export FASHN_WEIGHTS_DIR=/opt/fashn-weights
export AI_SERVICE_TOKEN='<cùng giá trị bí mật đã cấu hình cho NestJS>'
cd services/ai
uvicorn app.main:app --host 127.0.0.1 --port 8000 --workers 1 --no-access-log
```

Worker kiểm tra `model.safetensors`, `dwpose/yolox_l.onnx` và `dwpose/dw-ll_ucoco_384.onnx` trước khi nạp model. FASHN Human Parser có trọng số tải vào cache ở lần nạp đầu. Chuẩn bị cache trên máy GPU trước khi chặn truy cập mạng ra ngoài. Trong môi trường triển khai, cố định revision của mã nguồn, trọng số và dependencies đã dùng trong lần kiểm định trên GPU. [Kho mã nguồn FASHN](https://github.com/fashn-AI/fashn-vton-1.5)

Bật `TRYON_ENABLED=true` bên NestJS sau khi `GET /health` của worker trả `tryon_ready: true`. Với worker trên máy khác, dùng địa chỉ private qua reverse proxy TLS, giới hạn kết nối đến NestJS và cấu hình cùng `AI_SERVICE_TOKEN`. Giới hạn kích thước request worker khoảng 11 MiB cho hai file đầu vào và đặt timeout proxy cao hơn thời gian inference đã đo. Luồng tách trang phục quản trị cũ dùng `COLAB_VTON_URL` riêng cho thử nghiệm.

## Xác minh trên GPU

Dùng ảnh người được phép xử lý và ảnh sản phẩm flat-lay. Lệnh gửi thử trực tiếp chỉ dùng trên mạng nội bộ.

```bash
curl -fsS http://127.0.0.1:8000/health
curl -fsS http://127.0.0.1:8000/tryon/infer \
  -H "X-AI-Token: $AI_SERVICE_TOKEN" \
  -F 'person_image=@person.jpg' -F 'garment_image=@garment.jpg' \
  -F 'garment_type=upper_body' -F 'aspect_ratio=3:4' |
  python -c 'import base64,json,sys; sys.stdout.buffer.write(base64.b64decode(json.load(sys.stdin)["images_base64"][0]))' > result.jpg
```

Lặp lại với ảnh toàn thân, `lower_body` và `full_body`. Kiểm tra bằng mắt khuôn mặt, tư thế, logo, họa tiết và màu trên nhiều cặp ảnh. File hỏng hoặc cạnh ngắn dưới 128 px trả 422. Dữ liệu trên 5 MiB hoặc 16 megapixel trả 413. Worker chưa nạp model trả 503 và đang bận trả 429. Kiểm thử tự động ở `tests/` chạy với pipeline thay thế trong tiến trình kiểm thử.

```bash
cd services/ai
python -m pytest -q
```

## Chi phí tham khảo

Trọng số FASHN có giấy phép Apache-2.0. Với GPU sẵn có, chi phí vận hành gồm điện, lưu trữ và hạ tầng. Giá NVIDIA T4 16 GB đính kèm VM trên bảng giá Google Cloud là khoảng 0,35 USD/giờ trước VM, lưu trữ và mạng, tương đương 35 USD phần GPU nếu chạy 100 giờ. T4 có thể chạy chậm hơn GPU Ampere trở lên. Hãy đo thời gian và VRAM trên cấu hình dự kiến trước khi ước tính chi phí mỗi lượt. [Model card](https://huggingface.co/fashn-ai/fashn-vton-1.5) · [Bảng giá GPU](https://cloud.google.com/products/compute/gpus-pricing?hl=en)
