"""Kiểm tra hợp đồng worker và các nhánh lỗi mà không cần GPU."""

import asyncio
import base64
import io
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi import HTTPException, UploadFile
from PIL import Image

from app import fashn_provider
from app.main import extract_garment, health, infer_tryon, require_worker_token


def sample(color=(200, 190, 180), size=(240, 320)):
    buffer = io.BytesIO()
    Image.new("RGB", size, color).save(buffer, format="JPEG")
    buffer.seek(0)
    return UploadFile(filename="sample.jpg", file=buffer)


def test_unconfigured_worker_never_returns_an_image(monkeypatch):
    monkeypatch.setenv("ALLOW_LOCAL_MOCK_AI", "true")
    monkeypatch.delenv("COLAB_VTON_URL", raising=False)
    assert health() == {"status": "ok", "mode": "unconfigured", "tryon_ready": False,
                        "extraction_configured": False}
    with pytest.raises(HTTPException) as error:
        asyncio.run(infer_tryon(person_image=sample(), garment_image=sample(), prompt=""))
    assert error.value.status_code == 503
    with pytest.raises(HTTPException) as error:
        asyncio.run(extract_garment(image=sample(), target_mode="full", prompt=""))
    assert error.value.status_code == 503


def test_crop_category_and_image_pair_reach_fashn_pipeline(monkeypatch):
    calls = []

    def test_pipeline(**kwargs):
        calls.append(kwargs)
        return SimpleNamespace(images=[Image.new("RGB", (576, 864), "green")])

    monkeypatch.setattr(fashn_provider, "_pipeline", test_pipeline)
    assert health()["tryon_ready"]
    result = asyncio.run(infer_tryon(
        person_image=sample(), garment_image=sample((20, 40, 50)),
        garment_type="full_body", aspect_ratio="9:16", prompt="",
    ))
    assert len(calls) == 1
    assert calls[0]["category"] == "one-pieces"
    assert calls[0]["garment_photo_type"] == "flat-lay"
    assert calls[0]["person_image"].getpixel((0, 0)) != calls[0]["garment_image"].getpixel((0, 0))
    assert result["mime_type"] == "image/jpeg"
    with Image.open(io.BytesIO(base64.b64decode(result["images_base64"][0]))) as image:
        assert image.size == (486, 864)


def test_invalid_images_and_unsupported_options(monkeypatch):
    monkeypatch.setattr(fashn_provider, "_pipeline", object())
    for invalid in (UploadFile(file=io.BytesIO(b"invalid")), sample(size=(127, 240))):
        with pytest.raises(HTTPException) as error:
            asyncio.run(infer_tryon(person_image=invalid, garment_image=sample(), prompt=""))
        assert error.value.status_code == 422
    with pytest.raises(HTTPException) as error:
        asyncio.run(infer_tryon(person_image=sample(), garment_image=sample(),
                                background_image=sample(), prompt=""))
    assert error.value.status_code == 422


def test_weights_validation_and_worker_auth(tmp_path: Path, monkeypatch):
    with pytest.raises(RuntimeError, match="model.safetensors"):
        fashn_provider.load_pipeline(tmp_path)
    monkeypatch.setenv("AI_SERVICE_TOKEN", "test-worker-secret")
    with pytest.raises(HTTPException) as error:
        require_worker_token("wrong")
    assert error.value.status_code == 401
    require_worker_token("test-worker-secret")


def test_gpu_slot_is_released_when_model_fails(monkeypatch):
    def broken_pipeline(**_):
        raise RuntimeError("inference failed")

    monkeypatch.setattr(fashn_provider, "_pipeline", broken_pipeline)
    for _ in range(2):
        with pytest.raises(HTTPException) as error:
            asyncio.run(infer_tryon(person_image=sample(), garment_image=sample(),
                                    garment_type="upper_body", aspect_ratio="3:4", prompt=""))
        assert error.value.status_code == 502
