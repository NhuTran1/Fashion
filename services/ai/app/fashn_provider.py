"""Inference FASHN VTON v1.5 trên một GPU riêng cho mỗi worker."""

import base64
import io
import os
from pathlib import Path
from threading import Lock

from fastapi import HTTPException, UploadFile
from PIL import Image, ImageOps, UnidentifiedImageError

MAX_BYTES = 5 * 1024 * 1024
MAX_PIXELS = 16_000_000
CATEGORIES = {"upper_body": "tops", "lower_body": "bottoms", "full_body": "one-pieces"}
FRAMES = {"3:4": (648, 864), "9:16": (486, 864)}
_lock = Lock()
_pipeline = None


def load_pipeline(weights: Path):
    """Kiểm tra tài nguyên trước khi nạp trọng số và bộ nhận diện tư thế."""
    for name in ("model.safetensors", "dwpose/yolox_l.onnx", "dwpose/dw-ll_ucoco_384.onnx"):
        if not (weights / name).is_file():
            raise RuntimeError(f"Thiếu trọng số FASHN: {name}")
    import torch
    from fashn_vton import TryOnPipeline

    if not torch.cuda.is_available():
        raise RuntimeError("FASHN worker cần GPU NVIDIA với CUDA.")
    return TryOnPipeline(weights_dir=str(weights), device="cuda")


def initialize() -> None:
    """Nạp pipeline một lần khi FastAPI khởi động."""
    global _pipeline
    weights = os.getenv("FASHN_WEIGHTS_DIR", "").strip()
    _pipeline = load_pipeline(Path(weights)) if weights else None


def ready() -> bool:
    return _pipeline is not None


async def read_image(file: UploadFile) -> Image.Image:
    """Đọc JPEG/PNG giới hạn dung lượng và chuẩn hóa hướng EXIF."""
    raw = await file.read(MAX_BYTES + 1)
    if len(raw) > MAX_BYTES:
        raise HTTPException(413, "Ảnh vượt quá 5 MB.")
    try:
        with Image.open(io.BytesIO(raw), formats=("JPEG", "PNG")) as source:
            if source.width * source.height > MAX_PIXELS:
                raise HTTPException(413, "Ảnh vượt quá 16 megapixel.")
            if min(source.size) < 128:
                raise HTTPException(422, "Cạnh ngắn của ảnh cần ít nhất 128 px.")
            return ImageOps.exif_transpose(source).convert("RGB")
    except Image.DecompressionBombError as exc:
        raise HTTPException(413, "Ảnh vượt quá 16 megapixel.") from exc
    except (UnidentifiedImageError, OSError, ValueError) as exc:
        raise HTTPException(422, "Ảnh phải là JPEG hoặc PNG hợp lệ.") from exc


def render(person: Image.Image, garment: Image.Image, kind: str, ratio: str) -> dict:
    """Chạy inference thật và đóng khung đầu ra theo tỷ lệ đã chọn."""
    if not ready():
        raise HTTPException(503, "Worker FASHN chưa nạp trọng số.")
    if not _lock.acquire(blocking=False):
        raise HTTPException(429, "GPU đang xử lý một yêu cầu khác.")
    try:
        outputs = _pipeline(
            person_image=person,
            garment_image=garment,
            category=CATEGORIES[kind],
            garment_photo_type="flat-lay",
            num_samples=1,
            num_timesteps=30,
            segmentation_free=True,
            seed=int.from_bytes(os.urandom(4), "big"),
        ).images
        if not outputs:
            raise RuntimeError("FASHN không trả về ảnh.")
        frame = ImageOps.pad(outputs[0].convert("RGB"), FRAMES[ratio], color="#f5f2ee")
        buffer = io.BytesIO()
        frame.save(buffer, format="JPEG", quality=92)
        return {
            "images_base64": [base64.b64encode(buffer.getvalue()).decode("ascii")],
            "mime_type": "image/jpeg",
        }
    finally:
        _lock.release()
