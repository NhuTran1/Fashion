"""FastAPI worker cho FASHN VTON và luồng tách trang phục quản trị."""

from __future__ import annotations

import base64
import hmac
import io
import json
import os
import sys
import urllib.error
import urllib.request
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated, Literal, Optional
from uuid import uuid4

from PIL import Image, ImageOps

from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, UploadFile
from starlette.concurrency import run_in_threadpool

from . import fashn_provider

GarmentType = Literal["upper_body", "lower_body", "full_body"]
AspectRatio = Literal["3:4", "9:16"]
ExtractTargetMode = Literal["upper", "full", "accessories"]


def _load_root_env() -> None:
    """Nạp biến từ .env gốc (khi chạy thực tế, bỏ qua lúc pytest) nếu chưa đặt trong shell."""
    if os.getenv("PYTEST_CURRENT_TEST") or os.getenv("PYTEST_VERSION") or "pytest" in sys.modules:
        return
    env_file = Path(__file__).resolve().parents[3] / ".env"
    if not env_file.is_file():
        return
    for raw_line in env_file.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, val = line.split("=", 1)
        key = key.strip()
        val = val.strip().strip('"').strip("'")
        if key:
            os.environ.setdefault(key, val)


_load_root_env()

COLAB_VTON_URL = os.getenv("COLAB_VTON_URL", "").strip()
COLAB_TIMEOUT_SECONDS = float(os.getenv("COLAB_TIMEOUT_SECONDS", "240"))
@asynccontextmanager
async def lifespan(_app: FastAPI):
    """Khởi tạo mô hình trước khi worker nhận request."""
    await run_in_threadpool(fashn_provider.initialize)
    yield


def require_worker_token(x_ai_token: str = Header(default="")) -> None:
    """Giới hạn endpoint xử lý ảnh cho backend khi có token nội bộ."""
    expected = os.getenv("AI_SERVICE_TOKEN", "")
    if expected and not hmac.compare_digest(x_ai_token.encode(), expected.encode()):
        raise HTTPException(401, "Thiếu xác thực worker.")


app = FastAPI(title="SOI Atelier AI Service", version="0.3.0", lifespan=lifespan)


def _encode_multipart(
    fields: dict[str, str],
    files: list[tuple[str, str, bytes, str]],
) -> tuple[bytes, str]:
    """Encode multipart/form-data payload using stdlib without extra dependencies."""
    boundary = f"----SoiStudioBoundary{uuid4().hex}"
    chunks: list[bytes] = []
    for name, value in fields.items():
        chunks.append(
            (
                f"--{boundary}\r\n"
                f'Content-Disposition: form-data; name="{name}"\r\n\r\n'
                f"{value}\r\n"
            ).encode("utf-8")
        )
    for field_name, filename, content, content_type in files:
        chunks.append(
            (
                f"--{boundary}\r\n"
                f'Content-Disposition: form-data; name="{field_name}"; filename="{filename}"\r\n'
                f"Content-Type: {content_type}\r\n\r\n"
            ).encode("utf-8")
        )
        chunks.append(content)
        chunks.append(b"\r\n")
    chunks.append(f"--{boundary}--\r\n".encode("utf-8"))
    return b"".join(chunks), f"multipart/form-data; boundary={boundary}"


def _forward_json_to_colab(
    endpoint: str,
    fields: dict[str, str],
    files: list[tuple[str, str, bytes, str]],
    colab_base_url: str = COLAB_VTON_URL,
) -> dict:
    """Send multipart payload to Colab GPU FastAPI endpoint and parse JSON output."""
    payload, content_type = _encode_multipart(fields=fields, files=files)
    url = f"{colab_base_url.rstrip('/')}/{endpoint.lstrip('/')}"
    req = urllib.request.Request(
        url=url,
        data=payload,
        method="POST",
        headers={"Content-Type": content_type},
    )
    with urllib.request.urlopen(req, timeout=COLAB_TIMEOUT_SECONDS) as resp:
        raw = resp.read()
        resp_type = resp.headers.get("Content-Type", "")
        if "application/json" in resp_type:
            return json.loads(raw.decode("utf-8"))
        # Fallback if external server returned single PNG bytes
        return {"images_base64": [base64.b64encode(raw).decode("ascii")], "mime_type": "image/png"}


def _mock_tryon_variants(person_bytes: bytes, aspect_ratio: AspectRatio) -> dict:
    """Create 2 properly framed aspect-ratio PNG test frames solely for automated CI tests."""
    target_size = (576, 1024) if aspect_ratio == "9:16" else (768, 1024)
    with Image.open(io.BytesIO(person_bytes)) as src:
        fitted = ImageOps.fit(src.convert("RGB"), target_size, method=Image.Resampling.LANCZOS)
    variants = []
    for tint in ((0, 0, 0), (10, 12, 14)):
        frame = fitted.copy()
        if tint != (0, 0, 0):
            overlay = Image.new("RGB", target_size, tint)
            frame = Image.blend(frame, overlay, alpha=0.05)
        buf = io.BytesIO()
        frame.save(buf, format="PNG")
        variants.append(base64.b64encode(buf.getvalue()).decode("ascii"))
    return {"images_base64": variants, "mime_type": "image/png"}


async def _catvton_photo(file: UploadFile) -> bytes:
    """Kiểm tra định dạng rồi giữ nguyên dữ liệu ảnh nguồn."""
    await fashn_provider.read_image(file)
    await file.seek(0)
    return await file.read(fashn_provider.MAX_BYTES + 1)


def _catvton_enabled() -> bool:
    return os.getenv("TRYON_PROVIDER", "").strip() == "catvton"


def _catvton_mock_enabled() -> bool:
    return os.getenv("NODE_ENV", "development") != "production" and os.getenv("ALLOW_LOCAL_MOCK_AI", "").lower() == "true"


@app.get("/health")
def health() -> dict[str, object]:
    """Báo trạng thái mô hình thử đồ và cấu hình tách trang phục."""
    mode = "catvton" if _catvton_enabled() else "fashn-gpu"
    ready = (bool(os.getenv("COLAB_VTON_URL", COLAB_VTON_URL).strip()) or _catvton_mock_enabled()
             if _catvton_enabled() else fashn_provider.ready())
    return {
        "status": "ok",
        "mode": mode if ready else "unconfigured",
        "tryon_ready": ready,
        "extraction_configured": bool(os.getenv("COLAB_VTON_URL", COLAB_VTON_URL).strip()),
    }


@app.post("/tryon/infer", dependencies=[Depends(require_worker_token)])
async def infer_tryon(
    person_image: Annotated[UploadFile, File()],
    garment_image: Annotated[UploadFile, File()],
    garment_type: Annotated[GarmentType, Form()] = "upper_body",
    aspect_ratio: Annotated[AspectRatio, Form()] = "3:4",
    background_image: Annotated[Optional[UploadFile], File()] = None,
    prompt: Annotated[str, Form()] = "",
    garment_name: Annotated[str, Form()] = "",
    garment_color: Annotated[str, Form()] = "",
) -> dict[str, object]:
    """Thử đúng ảnh sản phẩm bằng mô hình được cấu hình."""
    if _catvton_enabled():
        person = await _catvton_photo(person_image)
        garment = await _catvton_photo(garment_image)
        if not (colab_url := os.getenv("COLAB_VTON_URL", COLAB_VTON_URL).strip()):
            if _catvton_mock_enabled():
                return await run_in_threadpool(_mock_tryon_variants, person, aspect_ratio)
            raise HTTPException(503, "Cần cấu hình COLAB_VTON_URL cho CatVTON.")
        files = [
            ("person_image", "person.jpg", person, person_image.content_type or "image/jpeg"),
            ("garment_image", "garment.jpg", garment, garment_image.content_type or "image/jpeg"),
        ]
        if background_image is not None:
            background = await _catvton_photo(background_image)
            files.append(("background_image", "background.jpg", background, background_image.content_type or "image/jpeg"))
        fields = {"garment_type": garment_type, "aspect_ratio": aspect_ratio, "prompt": prompt,
                  "garment_name": garment_name, "garment_color": garment_color, "steps": "20"}
        try:
            first = await run_in_threadpool(_forward_json_to_colab, "/infer", {**fields, "seed": "42"}, files, colab_url)
            images = list(first.get("images_base64") or [])
            if len(images) < 2:
                second = await run_in_threadpool(_forward_json_to_colab, "/infer", {**fields, "seed": "108"}, files, colab_url)
                if second.get("mime_type") == first.get("mime_type"):
                    images.extend(second.get("images_base64") or [])
            return {"images_base64": images[:2], "mime_type": first.get("mime_type", "image/png")}
        except Exception as exc:
            raise HTTPException(502, "Worker CatVTON không phản hồi.") from exc
    if background_image is not None or prompt.strip():
        raise HTTPException(422, "FASHN không hỗ trợ ảnh nền tham chiếu hoặc prompt.")
    if not fashn_provider.ready():
        raise HTTPException(503, "Worker FASHN chưa nạp trọng số.")
    person = await fashn_provider.read_image(person_image)
    garment = await fashn_provider.read_image(garment_image)
    try:
        return await run_in_threadpool(fashn_provider.render, person, garment, garment_type, aspect_ratio)
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(502, "Mô hình gặp lỗi khi tạo ảnh thử đồ.") from exc


@app.post("/garment/extract", dependencies=[Depends(require_worker_token)])
async def extract_garment(
    image: UploadFile = File(...),
    target_mode: ExtractTargetMode = Form(default="full"),
    prompt: Annotated[str, Form()] = "",
) -> dict[str, object]:
    """Extract Ghost Mannequin garment on clean #FFFFFF backdrop via Google Colab GPU."""
    src_bytes = await image.read(fashn_provider.MAX_BYTES + 1)
    if len(src_bytes) > fashn_provider.MAX_BYTES:
        raise HTTPException(413, "Ảnh vượt quá 5 MB.")
    if not src_bytes:
        raise HTTPException(status_code=400, detail="image is empty.")

    colab_url = os.getenv("COLAB_VTON_URL", COLAB_VTON_URL).strip()

    if colab_url:
        try:
            return await run_in_threadpool(
                _forward_json_to_colab,
                "/extract-garment",
                {"target_mode": target_mode, "prompt": prompt},
                [("image", "source.jpg", src_bytes, image.content_type or "image/jpeg")],
                colab_url,
            )
        except Exception as exc:
            raise HTTPException(status_code=502, detail="Worker tách trang phục không phản hồi.") from exc

    raise HTTPException(
        status_code=503,
        detail="Chưa cấu hình COLAB_VTON_URL. Cần nối Google Colab T4 GPU để tách trang phục Ghost Mannequin.",
    )\n