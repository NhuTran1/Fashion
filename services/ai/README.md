# SOI Atelier AI Studio (`services/ai`)

Worker FastAPI tách biệt cho **Phòng Thử Đồ AI (Virtual Try-On)** và **Tách Trang Phục Ghost Mannequin**, kết nối tới **Google Colab T4 GPU miễn phí** qua [`colab_vton_server.ipynb`](./colab_vton_server.ipynb).

- Không truy cập trực tiếp MySQL (độc lập hoàn toàn theo `AC-14`).
- Mặc định `TRYON_ENABLED=false` ở backend NestJS; chỉ gọi vào worker khi được bật.

## Chạy local + kết nối Colab GPU
```bash
cd services/ai
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
export COLAB_VTON_URL="https://your-colab-tunnel.trycloudflare.com"
uvicorn app.main:app --host 127.0.0.1 --port 8000
```
