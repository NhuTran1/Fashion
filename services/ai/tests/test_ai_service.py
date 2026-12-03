"""Tests for SOI Atelier AI Try-On & Ghost Mannequin FastAPI gateway."""

import asyncio
import base64
import io
import os

import pytest
from fastapi import HTTPException, UploadFile
from PIL import Image

from app.main import extract_garment, health, infer_tryon


def _sample_jpeg(color: tuple[int, int, int] = (200, 190, 180)) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (240, 320), color=color).save(buf, format="JPEG")
    return buf.getvalue()


def test_health_and_unconfigured_colab_return_honest_503(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("COLAB_VTON_URL", raising=False)
    monkeypatch.delenv("ALLOW_LOCAL_MOCK_AI", raising=False)

    assert health() == {
        "status": "ok",
        "mode": "colab-required",
        "colab_connected": False,
    }

    with pytest.raises(HTTPException) as exc:
        asyncio.run(
            infer_tryon(
                person_image=UploadFile(filename="p.jpg", file=io.BytesIO(_sample_jpeg())),
                garment_type="full_body",
                aspect_ratio="9:16",
            )
        )
    assert exc.value.status_code == 503

    with pytest.raises(HTTPException) as exc_ext:
        asyncio.run(
            extract_garment(
                image=UploadFile(filename="g.jpg", file=io.BytesIO(_sample_jpeg())),
                target_mode="full",
            )
        )
    assert exc_ext.value.status_code == 503


def test_local_test_mode_produces_two_variants_916_and_white_ghost_extract(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("ALLOW_LOCAL_MOCK_AI", "true")
    monkeypatch.delenv("COLAB_VTON_URL", raising=False)

    res = asyncio.run(
        infer_tryon(
            person_image=UploadFile(filename="p.jpg", file=io.BytesIO(_sample_jpeg())),
            background_image=UploadFile(filename="bg.jpg", file=io.BytesIO(_sample_jpeg((180, 200, 190)))),
            garment_type="full_body",
            aspect_ratio="9:16",
            prompt="studio",
        )
    )
    assert len(res["images_base64"]) == 2
    img0 = Image.open(io.BytesIO(base64.b64decode(res["images_base64"][0])))
    assert img0.size == (576, 1024)

    ext = asyncio.run(
        extract_garment(
            image=UploadFile(filename="src.jpg", file=io.BytesIO(_sample_jpeg((50, 90, 70)))),
            target_mode="full",
            prompt="ghost mannequin",
        )
    )
    assert ext["mime_type"] == "image/png"
    ext_img = Image.open(io.BytesIO(base64.b64decode(ext["image_base64"])))
    assert ext_img.size == (900, 1200)


def test_colab_split_single_seed_merges_two_variants_under_cloudflare_limit(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("COLAB_VTON_URL", "https://sample.trycloudflare.com")
    calls: list[dict[str, str]] = []

    def fake_forward(endpoint: str, fields: dict[str, str], files: list, colab_base_url: str) -> dict:
        calls.append(dict(fields))
        return {"images_base64": [f"img-{fields.get('seed')}"], "mime_type": "image/png"}

    monkeypatch.setattr("app.main._forward_json_to_colab", fake_forward)

    res = asyncio.run(
        infer_tryon(
            person_image=UploadFile(filename="p.jpg", file=io.BytesIO(_sample_jpeg())),
            garment_type="full_body",
            aspect_ratio="9:16",
        )
    )
    assert [c.get("seed") for c in calls] == ["42", "108"]
    assert res["images_base64"] == ["img-42", "img-108"]
