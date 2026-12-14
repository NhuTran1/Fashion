"""NAMZIO development worker for FASHN VTON v1.5 on a single Tesla T4."""

import hashlib
import io
import os
import subprocess
import sys
import tarfile
import tempfile
import threading
import time
import uuid
from pathlib import Path, PurePosixPath
from urllib.parse import urlsplit

from PIL import Image
import requests

MAX_BYTES = 5 * 1024 * 1024
PARSER = "models--fashn-ai--fashn-human-parser"
# Giữ model trong RAM khi cập nhật mã worker trong cùng runtime Colab.
PIPELINE = globals().get("PIPELINE")
PIPELINE_ID = globals().get("PIPELINE_ID")


class JobLeaseLost(Exception):
    """Gateway không còn công nhận lease của job đang xử lý."""


def restore(archive, prefix, target, selected):
    """Khôi phục phần cần dùng, cô lập giải nén và tránh ghi đè bản đang dùng."""
    if target.is_symlink() or not archive.is_file():
        raise RuntimeError(f"BACKUP_REQUIRED: {archive}, đích {target}")
    target.parent.mkdir(parents=True, exist_ok=True)
    parts = PurePosixPath(prefix).parts
    with tempfile.TemporaryDirectory(dir=target.parent) as scratch, tarfile.open(archive) as bundle:
        def members():
            for member in bundle:
                path = PurePosixPath(member.name).parts
                if path[:len(parts)] == parts and (len(path) == len(parts) or path[len(parts)] in selected):
                    yield member
        bundle.extractall(scratch, members=members(), filter="data")
        source = Path(scratch) / prefix
        if not source.is_dir():
            raise RuntimeError(f"BACKUP_REQUIRED: archive thiếu {prefix}")
        if (target / ".git").exists() and (source / ".git").exists():
            def revision(path):
                return subprocess.check_output(["git", "-C", str(path), "rev-parse", "HEAD"], text=True).strip()
            if revision(target) != revision(source):
                raise RuntimeError("SOURCE_MISMATCH: backup và workspace khác commit")

        def merge_missing(origin, destination):
            if not destination.exists() and not destination.is_symlink():
                origin.rename(destination)
            elif origin.is_dir() and destination.is_dir() and not origin.is_symlink() and not destination.is_symlink():
                for item in origin.iterdir():
                    merge_missing(item, destination / item.name)

        merge_missing(source, target)


def load_pipeline(backup_root):
    """Kiểm tra T4, checkpoint, cache Human Parser và tái sử dụng pipeline trong RAM."""
    global PIPELINE, PIPELINE_ID
    import torch
    if not torch.cuda.is_available() or "Tesla T4" not in torch.cuda.get_device_name(0):
        raise RuntimeError("BLOCKED_GPU: chọn Tesla T4 trong Colab")
    if PIPELINE is not None:
        return PIPELINE, torch
    repo = Path(os.environ.get("FASHN_SOURCE", "/content/fashn-vton-1.5"))
    weights = repo / "weights"
    required = [weights / name for name in ("model.safetensors", "dwpose/yolox_l.onnx", "dwpose/dw-ll_ucoco_384.onnx")]
    if any(not path.is_file() for path in [*required, repo / "src/fashn_vton/pipeline.py"]):
        restore(backup_root / "workspace_vton.tar", "fashn-vton-1.5", repo,
                {".git", "src", "weights", "pyproject.toml", "README.md", "LICENSE"})
    for path in required:
        if not path.is_file() or path.stat().st_size == 0:
            raise RuntimeError(f"WEIGHTS_REQUIRED: {path}")
    commit = subprocess.check_output(["git", "-C", str(repo), "rev-parse", "HEAD"], text=True).strip()
    expected = os.environ.get("FASHN_COMMIT")
    if expected and expected != commit:
        raise RuntimeError(f"SOURCE_MISMATCH: Git {commit}, cần {expected}")
    print(f"T4_READY | torch {torch.__version__} CUDA {torch.version.cuda} | FASHN Git {commit}", flush=True)

    from huggingface_hub import constants, hf_hub_download
    parser = Path(constants.HF_HUB_CACHE) / PARSER
    def verify_parser():
        for name in ("config.json", "model.safetensors"):
            hf_hub_download("fashn-ai/fashn-human-parser", name, local_files_only=True)
    try:
        verify_parser()
    except OSError:
        restore(backup_root / "hf_cache.tar", f".cache/huggingface/hub/{PARSER}", parser,
                {"blobs", "refs", "snapshots"})
        verify_parser()
    src = str(repo / "src")
    if src not in sys.path:
        sys.path.insert(0, src)
    try:
        from fashn_vton import TryOnPipeline
    except ModuleNotFoundError:
        from importlib.metadata import PackageNotFoundError, version
        from importlib import invalidate_caches
        with tempfile.TemporaryDirectory() as scratch:
            constraints = Path(scratch) / "cuda-constraints.txt"
            pins = []
            for package in ("torch", "torchvision", "torchaudio"):
                try:
                    pins.append(f"{package}=={version(package)}")
                except PackageNotFoundError:
                    pass
            constraints.write_text("\n".join(pins) + "\n")
            subprocess.run([sys.executable, "-m", "pip", "install", "-c", str(constraints), str(repo)], check=True)
        invalidate_caches()
        from fashn_vton import TryOnPipeline
    if Path(sys.modules[TryOnPipeline.__module__].__file__).resolve() != (repo / "src/fashn_vton/pipeline.py").resolve():
        raise RuntimeError("SOURCE_MISMATCH: Python đã import FASHN từ đường dẫn khác")
    offline = constants.HF_HUB_OFFLINE
    constants.HF_HUB_OFFLINE = True
    try:
        PIPELINE = TryOnPipeline(weights_dir=str(weights), device="cuda")
    finally:
        constants.HF_HUB_OFFLINE = offline
    PIPELINE_ID = str(uuid.uuid4())
    print(f"WEIGHTS_READY | pipeline {PIPELINE_ID}", flush=True)
    return PIPELINE, torch


def preserve_top_regions(source, generated, source_labels, generated_labels, labels):
    """Khôi phục nền đồng thuận và da tay ngoài vùng áo bằng mặt nạ có biên mềm."""
    import cv2
    import numpy as np

    shape = generated.shape[:2]
    if source.shape != generated.shape or source_labels.shape != shape or generated_labels.shape != shape:
        return generated

    def agrees(first, second, threshold, minimum):
        overlap = np.count_nonzero(first & second)
        extent = np.count_nonzero(first | second)
        return overlap >= minimum and overlap >= extent * threshold

    background = labels["background"]
    head = [labels["face"], labels["hair"]]
    source_bg = source_labels == background
    generated_bg = generated_labels == background
    top_classes = [labels[name] for name in ("top", "dress")]
    # Hai ảnh phải khớp cả vị trí đầu lẫn vùng nền trước khi lấy pixel ảnh gốc.
    if (not agrees(np.isin(source_labels, head), np.isin(generated_labels, head), 0.62, 24)
            or not agrees(source_bg, generated_bg, 0.72, 64)
            or min(np.count_nonzero(np.isin(mask, top_classes)) for mask in (source_labels, generated_labels)) < 32):
        return generated

    def distance(mask):
        return cv2.distanceTransform(mask.astype(np.uint8), cv2.DIST_L2, 3)

    def feather(mask):
        return np.clip((distance(mask) - 1.0) / fade, 0.0, 1.0)

    fade = max(2.0, max(shape) / 256)
    skin = [labels["arms"], labels["hands"]]
    clothing = [labels[name] for name in ("top", "dress", "scarf", "belt", "bag", "pants", "skirt")]
    original_arm = np.isin(source_labels, skin)
    rendered_arm = np.isin(generated_labels, skin)
    near_clothing = np.isin(source_labels, clothing) | np.isin(generated_labels, clothing)
    garment_distance = distance(~near_clothing)
    outside_sleeve = garment_distance >= 3 * fade
    # Chỉ phục hồi các vùng tay nối với phần da mà cả hai ảnh cùng nhận diện.
    components_count, components = cv2.connectedComponents(original_arm.astype(np.uint8), connectivity=8)
    area = np.bincount(components.ravel(), minlength=components_count)
    agreement = np.bincount(components[original_arm & rendered_arm & outside_sleeve], minlength=components_count)
    supported = agreement >= np.maximum(12, area * 0.12)
    supported[0] = False
    arm = supported[components] & (rendered_arm | generated_bg) & outside_sleeve

    # Không ghép vào các lỗ nhỏ bị nhầm là nền bên trong thân hoặc mép áo.
    shared_bg = source_bg & generated_bg & (garment_distance >= fade)
    _, background_components = cv2.connectedComponents(shared_bg.astype(np.uint8), connectivity=8)
    border = np.unique(np.concatenate((background_components[0], background_components[-1],
                                       background_components[:, 0], background_components[:, -1])))
    exterior = np.isin(background_components, border[border != 0])

    alpha = np.maximum(feather(exterior), feather(arm))[..., None]
    return np.rint(generated * (1.0 - alpha) + source * alpha).astype(np.uint8)


def restore_top_details(parser, original, generated):
    """Dùng Human Parser đang nạp để đối chiếu ảnh cùng hệ tọa độ."""
    width, height = generated.size
    # Cho phép sai số làm tròn khi resize. Bỏ qua nếu khung bị crop hoặc đổi tỷ lệ.
    if abs(original.width * height - width * original.height) > 2 * max(original.size + generated.size):
        return generated
    import numpy as np
    from fashn_human_parser.labels import LABELS_TO_IDS
    source = np.asarray(original.resize(generated.size, Image.Resampling.LANCZOS))
    rendered = np.asarray(generated)
    source_labels, generated_labels = parser.predict([source, rendered])
    return Image.fromarray(preserve_top_regions(source, rendered, source_labels, generated_labels, LABELS_TO_IDS))


def inference(pipeline, torch, person, garment, category):
    """Tạo PNG bằng cấu hình FASHN hiện có và bảo toàn vùng an toàn của ảnh áo."""
    if category not in ("tops", "bottoms"):
        raise ValueError("Unsupported garment category")
    prepared = []
    original = None
    for index, raw in enumerate((person, garment)):
        with Image.open(io.BytesIO(raw), formats=["JPEG", "PNG"]) as image:
            if image.width * image.height > 16_000_000:
                raise ValueError("Input exceeds pixel limit")
            image = image.convert("RGB")
            if index == 0 and category == "tops":
                original = image.copy()
            image.thumbnail((768, 768), Image.Resampling.LANCZOS)
            prepared.append(image)
    torch.cuda.synchronize()
    torch.cuda.reset_peak_memory_stats()
    started = time.perf_counter()
    with torch.inference_mode(), torch.autocast("cuda", dtype=torch.float16):
        result = pipeline(person_image=prepared[0], garment_image=prepared[1], category=category,
                          garment_photo_type="flat-lay", num_samples=1, num_timesteps=22,
                          guidance_scale=1.5, skip_cfg_last_n_steps=1, segmentation_free=True, seed=42)
    rendered = result.images[0].convert("RGB")
    if original is not None:
        try:
            with torch.inference_mode(), torch.autocast("cuda", dtype=torch.float16):
                rendered = restore_top_details(pipeline.hp_model, original, rendered)
        except Exception as failure:
            print(f"RESTORE_FALLBACK | {type(failure).__name__}", flush=True)
    torch.cuda.synchronize()
    seconds = time.perf_counter() - started
    allocated = torch.cuda.max_memory_allocated()
    output = io.BytesIO()
    rendered.save(output, format="PNG", optimize=True)
    if output.tell() > MAX_BYTES:
        raise ValueError("Output exceeds byte limit")
    return output.getvalue(), seconds, allocated


def run(gateway, token, backup_root, *, renderer=None, accepts_hand_landmarks=False):
    """Gửi heartbeat độc lập với GPU, xử lý tuần tự và báo khi mất kết nối."""
    url = urlsplit(gateway)
    if url.scheme != "https" or not url.hostname or url.username or url.password or url.query or url.fragment or url.path not in ("", "/"):
        raise ValueError("NAMZIO_GATEWAY_URL phải là origin HTTPS")
    if not token or len(token) < 43:
        raise ValueError("Cần TRYON_WORKER_TOKEN")
    pipeline_id = str(uuid.uuid4())
    if renderer is None:
        pipeline, torch = load_pipeline(Path(backup_root))
        pipeline_id = PIPELINE_ID

        def renderer(person, garment, category):
            """Chạy pipeline FASHN mặc định cho job được giao."""
            return inference(pipeline, torch, person, garment, category)
    worker = str(uuid.uuid4())
    headers = {"Authorization": f"Bearer {token}", "X-Worker-Id": worker, "ngrok-skip-browser-warning": "1"}
    stop = threading.Event()

    def request(method, path, accepted=(200, 204), **kwargs):
        supplied = kwargs.pop("headers", {})
        for delay in (0, 1, 2, 4, 8, 16, 20):
            if stop.wait(delay):
                raise ConnectionError("Worker stopped")
            try:
                with requests.request(method, gateway.rstrip("/") + "/worker/v1" + path,
                                      headers={**headers, **supplied}, timeout=(4, 8),
                                      allow_redirects=False, stream=True, **kwargs) as response:
                    if response.status_code in accepted:
                        body = bytearray()
                        for chunk in response.iter_content(65536):
                            body.extend(chunk)
                            if len(body) > MAX_BYTES:
                                raise ValueError("Response exceeds byte limit")
                        return response.status_code, bytes(body)
                    worker_finishing = path == "/heartbeat" and response.status_code == 409
                    if response.status_code < 500 and response.status_code not in (408, 429) and not worker_finishing:
                        raise ValueError(f"Gateway HTTP {response.status_code}")
            except requests.RequestException:
                continue
        raise ConnectionError("Gateway unavailable after bounded retries")

    request("POST", "/heartbeat")

    def read_input(base, name, lease):
        """Bỏ job nếu gateway đã khởi động lại hoặc hết hạn lease."""
        status, body = request("GET", f"{base}/{name}", accepted=(200, 404, 409, 410), headers=lease)
        if status != 200:
            raise JobLeaseLost()
        return body

    def pulse():
        try:
            while not stop.wait(5):
                request("POST", "/heartbeat")
        except (ConnectionError, ValueError) as failure:
            if not stop.is_set():
                print(f"WORKER_OFFLINE | {failure}", flush=True)
                stop.set()

    thread = threading.Thread(target=pulse, daemon=True)
    thread.start()
    print(f"WORKER_READY | pipeline {pipeline_id}", flush=True)
    try:
        import json
        while not stop.is_set():
            status, raw = request("POST", "/claim", accepted=(200, 204, 409))
            if status == 409:
                print("WORKER_RECONNECTING | gateway mất phiên worker", flush=True)
                request("POST", "/heartbeat")
                status, raw = request("POST", "/claim")
                print(f"WORKER_READY | pipeline {pipeline_id}", flush=True)
            if status == 204:
                stop.wait(2)
                continue
            job = json.loads(raw)
            job_id = str(uuid.UUID(job["jobId"]))
            lease = {"X-Job-Lease": str(uuid.UUID(job["lease"]))}
            base = f"/jobs/{job_id}"
            try:
                if job["photoType"] != "flat-lay":
                    raise ValueError("Unsupported garment photo type")
                person = read_input(base, "person", lease)
                garment = read_input(base, "garment", lease)
                options = {"hand_landmarks": job.get("handLandmarks")} if accepts_hand_landmarks else {}
                image, seconds, allocated = renderer(person, garment, job["category"], **options)
            except JobLeaseLost:
                print(f"LEASE_EXPIRED | {job_id}", flush=True)
                continue
            except (ValueError, RuntimeError, OSError) as failure:
                reason = "LEFFA_EDIT_MASK_UNCERTAIN" if str(failure) == "LEFFA_EDIT_MASK_UNCERTAIN" else type(failure).__name__
                print(f"FAILED | {job_id} | {reason}", flush=True)
                request("POST", base + "/fail", accepted=(204, 404, 409, 410), headers=lease)
                continue
            status, _ = request("POST", base + "/complete", accepted=(204, 404, 409, 410), data=image,
                                headers={**lease, "Content-Type": "image/png", "X-Pipeline-Id": pipeline_id,
                                         "X-Inference-Seconds": f"{seconds:.3f}", "X-Peak-Allocated-Bytes": str(allocated)})
            print(f"{('COMPLETED' if status == 204 else 'LEASE_EXPIRED')} | {job_id} | {job['category']} | {pipeline_id} | "
                  f"{seconds:.2f}s | peak {allocated} bytes | {hashlib.sha256(image).hexdigest()}", flush=True)
    finally:
        stop.set()
        thread.join(timeout=10)
