"""FastAPI AI Gateway for Virtual Try-On (2 variants, 3:4 / 9:16) and Admin Ghost Mannequin Extraction."""

from __future__ import annotations

import base64
import io
import json
import os
import urllib.error
import urllib.request
from pathlib import Path
from typing import Literal, Optional
from uuid import uuid4

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from PIL import Image, ImageOps

GarmentType = Literal["upper_body", "lower_body", "full_body"]
AspectRatio = Literal["3:4", "9:16"]
ExtractTargetMode = Literal["upper", "full", "accessories"]


def _load_root_env() -> None:
    """Nạp biến từ .env gốc (khi chạy thực tế, bỏ qua lúc pytest) nếu chưa đặt trong shell."""
    if os.getenv("PYTEST_CURRENT_TEST") or os.getenv("PYTEST_VERSION"):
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
ALLOW_LOCAL_MOCK_AI = os.getenv("ALLOW_LOCAL_MOCK_AI", "").strip().lower() == "true"

app = FastAPI(
    title="SOI Atelier AI Try-On & Studio Service",
    version="0.2.0",
    description="Isolated AI gateway forwarding Virtual Try-On & Ghost Mannequin tasks to Google Colab GPU.",
)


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


def _mock_extract_garment(image_bytes: bytes) -> dict:
    """Normalize uploaded image onto white studio canvas solely for automated CI tests."""
    with Image.open(io.BytesIO(image_bytes)) as src:
        rgb = src.convert("RGB")
        rgb.thumbnail((840, 1120), Image.Resampling.LANCZOS)
        canvas = Image.new("RGB", (900, 1200), (255, 255, 255))
        canvas.paste(rgb, ((900 - rgb.width) // 2, (1200 - rgb.height) // 2))
        buf = io.BytesIO()
        canvas.save(buf, format="PNG")
        return {
            "image_base64": base64.b64encode(buf.getvalue()).decode("ascii"),
            "mime_type": "image/png",
        }


@app.get("/health")
def health() -> dict[str, object]:
    """Return service health and whether real Google Colab GPU backend is connected."""
    colab_url = os.getenv("COLAB_VTON_URL", COLAB_VTON_URL).strip()
    mock_allowed = os.getenv("ALLOW_LOCAL_MOCK_AI", str(ALLOW_LOCAL_MOCK_AI)).strip().lower() == "true"
    mode = "colab-gpu" if colab_url else ("mock-test" if mock_allowed else "colab-required")
    return {
        "status": "ok",
        "mode": mode,
        "colab_connected": bool(colab_url),
    }


@app.post("/tryon/infer")
async def infer_tryon(
    person_image: UploadFile = File(...),
    background_image: Optional[UploadFile] = File(default=None),
    garment_image: Optional[UploadFile] = File(default=None),
    garment_type: GarmentType = Form(default="upper_body"),
    garment_name: str = Form(default=""),
    garment_color: str = Form(default=""),
    aspect_ratio: AspectRatio = Form(default="3:4"),
    prompt: str = Form(default=""),
) -> dict[str, object]:
    """Run Virtual Try-On on Google Colab GPU returning 2 studio-grade variants."""
    person_bytes = await person_image.read()
    if not person_bytes:
        raise HTTPException(status_code=400, detail="person_image is empty.")
    bg_bytes = await background_image.read() if hasattr(background_image, "read") else None
    garment_bytes = await garment_image.read() if hasattr(garment_image, "read") else None

    colab_url = os.getenv("COLAB_VTON_URL", COLAB_VTON_URL).strip()
    mock_allowed = os.getenv("ALLOW_LOCAL_MOCK_AI", str(ALLOW_LOCAL_MOCK_AI)).strip().lower() == "true"

    if colab_url:
        files: list[tuple[str, str, bytes, str]] = [
            ("person_image", person_image.filename or "person.jpg", person_bytes, person_image.content_type or "image/jpeg")
        ]
        if bg_bytes:
            files.append(("background_image", "background.jpg", bg_bytes, "image/jpeg"))
        if garment_bytes:
            files.append(("garment_image", "garment.jpg", garment_bytes, "image/jpeg"))
        try:
            base_fields = {
                "garment_type": garment_type,
                "garment_name": garment_name,
                "garment_color": garment_color,
                "aspect_ratio": aspect_ratio,
                "prompt": prompt,
                "steps": "20",
            }
            first_res = _forward_json_to_colab(
                endpoint="/infer",
                fields={**base_fields, "seed": "42"},
                files=files,
                colab_base_url=colab_url,
            )
            variants = list(first_res.get("images_base64") or [])
            if len(variants) >= 2:
                return first_res

            second_res = _forward_json_to_colab(
                endpoint="/infer",
                fields={**base_fields, "seed": "108"},
                files=files,
                colab_base_url=colab_url,
            )
            variants.extend(second_res.get("images_base64") or [])
            return {
                "images_base64": variants[:2],
                "mime_type": first_res.get("mime_type", "image/png"),
            }
        except Exception as exc:
            raise HTTPException(status_code=502, detail=f"Colab GPU không phản hồi: {exc}") from exc

    if mock_allowed:
        return _mock_tryon_variants(person_bytes, aspect_ratio)

    raise HTTPException(
        status_code=503,
        detail="Chưa cấu hình COLAB_VTON_URL. Hãy chạy notebook services/ai/colab_vton_server.ipynb trên Google Colab T4 GPU.",
    )


@app.post("/garment/extract")
async def extract_garment(
    image: UploadFile = File(...),
    target_mode: ExtractTargetMode = Form(default="full"),
    prompt: str = Form(default=""),
) -> dict[str, object]:
    """Extract Ghost Mannequin garment on clean #FFFFFF backdrop via Google Colab GPU."""
    src_bytes = await image.read()
    if not src_bytes:
        raise HTTPException(status_code=400, detail="image is empty.")

    colab_url = os.getenv("COLAB_VTON_URL", COLAB_VTON_URL).strip()
    mock_allowed = os.getenv("ALLOW_LOCAL_MOCK_AI", str(ALLOW_LOCAL_MOCK_AI)).strip().lower() == "true"

    if colab_url:
        try:
            return _forward_json_to_colab(
                endpoint="/extract-garment",
                fields={"target_mode": target_mode, "prompt": prompt},
                files=[("image", image.filename or "source.jpg", src_bytes, image.content_type or "image/jpeg")],
                colab_base_url=colab_url,
            )
        except Exception as exc:
            raise HTTPException(status_code=502, detail=f"Colab Ghost Mannequin lỗi: {exc}") from exc

    if mock_allowed:
        return _mock_extract_garment(src_bytes)

    raise HTTPException(
        status_code=503,
        detail="Chưa cấu hình COLAB_VTON_URL. Cần nối Google Colab T4 GPU để tách trang phục Ghost Mannequin.",
    )
