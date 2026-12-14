"""Worker NAMZIO dev chạy Leffa VITON-HD trên Colab T4."""

import argparse
import hashlib
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time
from pathlib import Path


CODE_REVISION = "05a259104b6927607776c7edb3e86b75406f20aa"
WEIGHTS_REVISION = "61d3390f444506f052feedb0b243cd5369c29c89"
CACHE_ROOT = Path("/content/namzio-leffa-worker")
BENCHMARK_ROOT = Path("/content/namzio-leffa-bench")
REQUIREMENTS = (
    "diffusers==0.32.2", "peft==0.14.0", "transformers==4.48.3",
    "huggingface_hub>=0.27,<1", "onnxruntime", "fvcore", "iopath", "omegaconf",
    "pycocotools", "einops", "accelerate", "scikit-image", "av", "yacs",
)
WEIGHT_PATTERNS = (
    "virtual_tryon.pth", "stable-diffusion-inpainting/*/config.json",
    "stable-diffusion-inpainting/scheduler/scheduler_config.json",
    "densepose/*.yaml", "densepose/model_final_162be9.pkl",
    "humanparsing/*.onnx", "openpose/body_pose_model.pth",
)
BUNDLE = "viton-hd-" + CODE_REVISION[:8] + "-" + WEIGHTS_REVISION[:8]


def sha256_file(path):
    """Tính checksum theo luồng, kể cả đối với checkpoint lớn."""
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def write_manifest(path, data):
    """Công bố manifest sau khi toàn bộ dữ liệu đã được ghi."""
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False) as pending:
        json.dump(data, pending, indent=2)
    Path(pending.name).replace(path)


def prepare_environment():
    """Tạo venv dùng PyTorch Colab và cài dependency Leffa riêng."""
    benchmark_python = BENCHMARK_ROOT / "venv-c33/bin/python"
    if benchmark_python.is_file() and (BENCHMARK_ROOT / "deps-c33.ready").is_file():
        return benchmark_python
    venv = CACHE_ROOT / "venv"
    python = venv / "bin/python"
    if not python.is_file():
        subprocess.run([sys.executable, "-m", "venv", "--system-site-packages", "--without-pip", str(venv)], check=True)
    version = {"requirements": list(REQUIREMENTS), "python": sys.version.split()[0]}
    marker = CACHE_ROOT / "dependencies.json"
    if not marker.is_file() or json.loads(marker.read_text()) != version:
        subprocess.run([str(python), "-m", "pip", "install", *REQUIREMENTS], check=True)
        write_manifest(marker, version)
    return python


def create_backup(folder):
    """Sao lưu commit và checkpoint đã khóa phiên bản, rồi ghi checksum."""
    from huggingface_hub import snapshot_download

    with tempfile.TemporaryDirectory(prefix="backup-", dir=CACHE_ROOT) as scratch:
        temp = Path(scratch)
        repo = BENCHMARK_ROOT / "source"
        if not (repo / ".git").is_dir():
            repo = temp / "source"
            subprocess.run(["git", "clone", "--depth", "1", "https://github.com/franciszzj/Leffa.git", str(repo)], check=True)
        revision = subprocess.check_output(["git", "-C", str(repo), "rev-parse", "HEAD"], text=True).strip()
        if revision != CODE_REVISION:
            if repo != temp / "source":
                repo = temp / "source"
                subprocess.run(["git", "init", str(repo)], check=True)
                subprocess.run(["git", "-C", str(repo), "remote", "add", "origin",
                                "https://github.com/franciszzj/Leffa.git"], check=True)
            subprocess.run(["git", "-C", str(repo), "fetch", "--depth", "1", "origin", CODE_REVISION], check=True)
        bundle = temp / "bundle.tar"
        subprocess.run(["git", "-C", str(repo), "archive", "--prefix=source/", "--format=tar",
                        "-o", str(bundle), CODE_REVISION], check=True)
        weights = Path(snapshot_download("franciszzj/Leffa", revision=WEIGHTS_REVISION,
                                         allow_patterns=WEIGHT_PATTERNS))
        if not (weights / "virtual_tryon.pth").is_file():
            raise FileNotFoundError("LEFFA_CHECKPOINT_REQUIRED")
        with tarfile.open(bundle, "a", dereference=True) as archive:
            for pattern in WEIGHT_PATTERNS:
                selected = sorted(weights.glob(pattern))
                if not selected:
                    raise FileNotFoundError(f"LEFFA_CHECKPOINT_REQUIRED | {pattern}")
                for path in selected:
                    archive.add(path, arcname=Path("weights") / path.relative_to(weights), recursive=False)
        print(f"LEFFA_BACKUP_COPY | {bundle.stat().st_size / 2**30:.2f} GiB", flush=True)
        digest = sha256_file(bundle)
        archive_name = f"bundle-{digest}.tar"
        metadata = {"code": CODE_REVISION, "weights": WEIGHTS_REVISION,
                    "size": bundle.stat().st_size, "sha256": digest, "archive": archive_name}
        with tempfile.NamedTemporaryFile(dir=folder, prefix="bundle-", suffix=".pending", delete=False) as target:
            pending = Path(target.name)
        try:
            shutil.copyfile(bundle, pending)
            pending.replace(folder / archive_name)
        finally:
            pending.unlink(missing_ok=True)
        write_manifest(folder / "manifest.json", metadata)


def restore_assets(backup_root):
    """Khôi phục archive từ Drive và chỉ dùng bản đã qua kiểm tra checksum."""
    folder = backup_root / BUNDLE
    folder.mkdir(parents=True, exist_ok=True)
    manifest = folder / "manifest.json"
    if not manifest.is_file():
        create_backup(folder)
    metadata = json.loads(manifest.read_text())
    if metadata["code"] != CODE_REVISION or metadata["weights"] != WEIGHTS_REVISION:
        raise ValueError("LEFFA_BACKUP_REVISION_MISMATCH")
    if not isinstance(metadata["sha256"], str) or not re.fullmatch(r"[0-9a-f]{64}", metadata["sha256"]):
        raise ValueError("LEFFA_BACKUP_INVALID_CHECKSUM")
    archive_name = metadata.get("archive", "bundle.tar")
    if archive_name not in ("bundle.tar", f"bundle-{metadata['sha256']}.tar"):
        raise ValueError("LEFFA_BACKUP_INVALID_ARCHIVE")
    archive = folder / archive_name
    if not archive.is_file() or archive.stat().st_size != metadata["size"]:
        raise FileNotFoundError(f"LEFFA_BACKUP_REQUIRED | {archive_name}")

    assets = CACHE_ROOT / metadata["sha256"]
    ready = assets / "weights/virtual_tryon.pth"
    if ready.is_file() and (assets / "source/leffa/model.py").is_file():
        return assets
    with tempfile.TemporaryDirectory(prefix="restore-", dir=CACHE_ROOT) as scratch:
        local = Path(scratch) / "bundle.tar"
        shutil.copyfile(archive, local)
        if sha256_file(local) != metadata["sha256"]:
            raise ValueError("LEFFA_BACKUP_CHECKSUM_MISMATCH")
        extracted = Path(scratch) / "assets"
        with tarfile.open(local, "r") as bundle:
            bundle.extractall(extracted, filter="data")
        if not (extracted / "weights/virtual_tryon.pth").is_file() or not (extracted / "source/leffa/model.py").is_file():
            raise FileNotFoundError("LEFFA_BACKUP_INCOMPLETE")
        extracted.rename(assets)
    print(f"LEFFA_RESTORED | {BUNDLE}", flush=True)
    return assets


def landmark_hand_mask(points, allowed, origin):
    """Vẽ lòng bàn tay và từng ngón làm mẫu foreground cho GrabCut."""
    import cv2
    import numpy as np

    local = np.rint(points - origin).astype(np.int32)
    thickness = int(np.clip(np.linalg.norm(points[5] - points[17]) * 0.11, 2, 7))
    seeds = np.zeros(allowed.shape, dtype=np.uint8)
    cv2.fillConvexPoly(seeds, cv2.convexHull(local[[0, 5, 9, 13, 17]]), 1)
    for start in (1, 5, 9, 13, 17):
        cv2.polylines(seeds, [local[[0, start, start + 1, start + 2, start + 3]]], False, 1, thickness)
    return seeds.astype(bool) & allowed


def composite_hands(source, rendered, labels, pose, landmarks=()):
    """Ghép lại bàn tay từ ảnh nguồn bằng mask riêng ở độ phân giải đầu ra."""
    import cv2
    import numpy as np
    from PIL import Image

    # Nhãn ATR và chỉ số khớp theo get_agnostic_mask_hd của Leffa.
    parts = np.asarray(labels)
    points = np.asarray(pose["pose_keypoints_2d"], dtype=np.float32).reshape(-1, 2)
    garment_distance = cv2.distanceTransform((~np.isin(parts, (4, 7))).astype(np.uint8), cv2.DIST_L2, 5)
    height, width = parts.shape
    scale = np.asarray(source.size) / (width, height)
    output = rendered.copy()
    unmatched = list(landmarks)

    for arm_label, elbow_index, wrist_index in ((15, 3, 4), (14, 6, 7)):
        joints = points[[elbow_index, wrist_index]]
        if not (np.isfinite(joints).all() and (joints > 1).all()
                and (joints < (width, height)).all()):
            continue
        elbow, wrist = joints * scale
        direction = wrist - elbow
        length = np.linalg.norm(direction)
        if length < 12:
            continue
        direction /= length
        hand_points = None
        if unmatched:
            distances = [np.linalg.norm(hand[0] - wrist) for hand in unmatched]
            closest = int(np.argmin(distances))
            if distances[closest] <= max(8, length * 0.3):
                hand_points = unmatched.pop(closest)
                wrist = hand_points[0]
        # Pose chỉ giới hạn cửa sổ tìm. Biên ngón tay được tính trên ảnh màu gốc.
        reach = int(np.clip(length * 0.95, 18, 88))
        x, y = np.rint(wrist).astype(int)
        left, right = max(0, x - reach), min(source.width, x + reach + 1)
        top, bottom = max(0, y - reach), min(source.height, y + reach + 1)
        rows, cols = np.ogrid[top:bottom, left:right]
        dx, dy = cols - wrist[0], rows - wrist[1]
        along = dx * direction[0] + dy * direction[1]
        across = -dx * direction[1] + dy * direction[0]
        label_rows = (rows / scale[1]).astype(int)
        label_cols = (cols / scale[0]).astype(int)
        area = parts[label_rows, label_cols]
        separated = garment_distance[label_rows, label_cols] >= 4
        # Chặn phía cẳng tay để áo dài tay vẫn che đến cổ tay.
        hand_zone = (along >= 0) & (dx**2 + dy**2 <= (reach - 2)**2)
        allowed = hand_zone & separated & ((area == arm_label) | (area == 0))
        hand = allowed & (area == arm_label)
        if hand_points is not None:
            seeded = landmark_hand_mask(hand_points, allowed, (left, top))
            if np.count_nonzero(seeded) >= 8:
                hand = seeded
        core = cv2.erode(hand.astype(np.uint8), np.ones((3, 3), dtype=np.uint8)).astype(bool)
        if np.count_nonzero(core & (along < reach * 0.4)) < 8:
            continue
        bounds = (left, top, right, bottom)
        original = source.crop(bounds)
        alpha = hand_matte(np.asarray(original), hand, core, allowed, along)
        output.paste(original, (left, top), Image.fromarray(alpha))

    return output


def hand_matte(rgb, hand, core, allowed, along):
    """Tinh chỉnh biên vùng tay theo màu gốc và dùng lõi tay khi vùng mở rộng thiếu tin cậy."""
    import cv2
    import numpy as np

    radius = 5
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * radius + 1, 2 * radius + 1))
    near_hand = cv2.dilate(hand.astype(np.uint8), kernel).astype(bool)
    possible = allowed & near_hand
    refined = core
    if np.count_nonzero(~possible) >= 8:
        seeds = np.full(hand.shape, cv2.GC_BGD, dtype=np.uint8)
        seeds[possible] = cv2.GC_PR_BGD
        seeds[hand] = cv2.GC_PR_FGD
        seeds[core] = cv2.GC_FGD
        models = [np.zeros((1, 65), np.float64) for _ in range(2)]
        try:
            cv2.grabCut(np.ascontiguousarray(rgb), seeds, None, *models, 1, cv2.GC_INIT_WITH_MASK)
        except cv2.error:
            pass
        else:
            foreground = (seeds == cv2.GC_FGD) | (seeds == cv2.GC_PR_FGD)
            _, components = cv2.connectedComponents(foreground.astype(np.uint8))
            joined = np.isin(components, np.unique(components[core])) & foreground
            if np.count_nonzero(joined) <= np.count_nonzero(hand) * 1.5:
                refined = joined

    # Giữ nguyên pixel ngón tay. Chỉ làm mềm tối đa hai pixel sát đường ráp cổ tay.
    return (refined * np.clip(along / 2, 0, 1) * 255).astype(np.uint8)


class LeffaRenderer:
    """Nạp Leffa một lần rồi xử lý tuần tự ảnh cho từng lease."""

    def __init__(self, assets, steps, *, source=None):
        """Nạp pose, mask và checkpoint với cùng cấu hình benchmark T4."""
        import torch
        from accelerate import init_empty_weights
        from zipfile import is_zipfile

        if not torch.cuda.is_available() or "T4" not in torch.cuda.get_device_name(0):
            raise RuntimeError("LEFFA_T4_REQUIRED")

        source = source or assets / "source"
        os.chdir(source)
        sys.path.insert(0, str(source))
        from leffa.inference import LeffaInference
        from leffa.model import LeffaModel
        from leffa.transform import LeffaTransform
        from leffa_utils.densepose_predictor import DensePosePredictor
        from preprocess.humanparsing.run_parsing import Parsing
        from preprocess.openpose.run_openpose import OpenPose

        root = assets / "weights"
        started = time.perf_counter()
        self.pose = DensePosePredictor(str(root / "densepose/densepose_rcnn_R_50_FPN_s1x.yaml"),
                                       str(root / "densepose/model_final_162be9.pkl"))
        self.parse = Parsing(atr_path=str(root / "humanparsing/parsing_atr.onnx"),
                             lip_path=str(root / "humanparsing/parsing_lip.onnx"))
        self.openpose = OpenPose(body_model_path=str(root / "openpose/body_pose_model.pth"))
        with init_empty_weights(include_buffers=False):
            model = LeffaModel(pretrained_model_name_or_path=str(root / "stable-diffusion-inpainting"),
                               dtype="float32")
        checkpoint = root / "virtual_tryon.pth"
        weights = torch.load(checkpoint, map_location="cpu", weights_only=True, mmap=is_zipfile(checkpoint))
        model.load_state_dict(weights, strict=True, assign=True)
        del weights
        model.to(device="cuda", dtype=torch.float16)
        self.infer = LeffaInference(model)
        self.transform = LeffaTransform()
        self.torch = torch
        self.steps = steps
        torch.cuda.synchronize()
        print(f"LEFFA_WEIGHTS_READY | steps={steps} | load={time.perf_counter() - started:.2f}s", flush=True)

    def __call__(self, person, garment, category, *, hand_landmarks=None):
        """Trả PNG thử áo và số đo, giữ đầu vào trong RAM."""
        from namzio_colab_worker import MAX_BYTES
        from leffa_utils.utils import get_agnostic_mask_hd, resize_and_center
        from PIL import Image, ImageOps
        import numpy as np

        if category != "tops":
            raise ValueError("LEFFA_TOPS_ONLY")
        torch = self.torch
        torch.cuda.synchronize()
        torch.cuda.reset_peak_memory_stats()
        started = time.perf_counter()
        with Image.open(io.BytesIO(person), formats=["JPEG", "PNG"]) as photo:
            if photo.width * photo.height > 16_000_000:
                raise ValueError("Input exceeds pixel limit")
            source = ImageOps.exif_transpose(photo).convert("RGB")
        with Image.open(io.BytesIO(garment), formats=["JPEG", "PNG"]) as photo:
            if photo.width * photo.height > 16_000_000:
                raise ValueError("Input exceeds pixel limit")
            reference = ImageOps.exif_transpose(photo).convert("RGB")

        width, height = source.size
        scale = min(768 / width, 1024 / height)
        content_width, content_height = int(width * scale), int(height * scale)
        if min(content_width, content_height) < 1:
            raise ValueError("Invalid image aspect ratio")
        source = resize_and_center(source, 768, 1024)
        reference = resize_and_center(reference, 768, 1024)
        small = source.resize((384, 512))
        labels, _ = self.parse(small)
        pose = self.openpose(small)
        mask = get_agnostic_mask_hd(labels, pose, "upper_body").resize((768, 1024))
        densepose = Image.fromarray(self.pose.predict_seg(np.array(source))[:, :, ::-1])
        prepared = self.transform({"src_image": [source], "ref_image": [reference],
                                   "mask": [mask], "densepose": [densepose]})
        torch.manual_seed(42)
        with torch.inference_mode():
            result = self.infer(prepared, num_inference_steps=self.steps, guidance_scale=2.5, seed=42,
                                ref_acceleration=False, repaint=True)["generated_image"][0]
        left, top = (768 - content_width) // 2, (1024 - content_height) // 2
        landmarks = []
        if hand_landmarks:
            # Điểm Web theo ảnh gốc, cần bù đúng vùng padding của Leffa.
            landmarks = (np.asarray(hand_landmarks, dtype=np.float32) / 10000
                         * (content_width, content_height) + (left, top))
        result = composite_hands(source, result, labels, pose, landmarks)
        result = result.crop((left, top, left + content_width, top + content_height))
        torch.cuda.synchronize()
        seconds = time.perf_counter() - started
        peak = torch.cuda.max_memory_allocated()
        output = io.BytesIO()
        result.save(output, format="PNG", optimize=True)
        if output.tell() > MAX_BYTES:
            raise ValueError("Output exceeds byte limit")
        return output.getvalue(), seconds, peak


def main(*, renderer_class=LeffaRenderer, accepts_hand_landmarks=True, entrypoint=__file__):
    """Chuẩn bị backup, chạy preflight hoặc khởi động worker với renderer Leffa."""
    parser = argparse.ArgumentParser()
    parser.add_argument("backup_root", type=Path)
    parser.add_argument("--steps", type=int, required=True)
    parser.add_argument("--prepare-only", action="store_true")
    parser.add_argument("--isolated-python", action="store_true")
    args = parser.parse_args()
    if args.steps < 1:
        parser.error("--steps must be positive")
    CACHE_ROOT.mkdir(exist_ok=True)
    if not args.isolated_python:
        with (CACHE_ROOT / "worker.lock").open("a") as lock:
            import fcntl
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            python = prepare_environment()
            subprocess.run([str(python), "-u", entrypoint, *sys.argv[1:], "--isolated-python"], check=True)
        return
    assets = restore_assets(args.backup_root)
    if args.prepare_only:
        print(f"LEFFA_BACKUP_VERIFIED | {BUNDLE}", flush=True)
        return
    from namzio_colab_worker import run

    gateway = os.environ["NAMZIO_GATEWAY_URL"]
    token = os.environ["TRYON_WORKER_TOKEN"]
    run(gateway, token, args.backup_root, renderer=renderer_class(assets, args.steps),
        accepts_hand_landmarks=accepts_hand_landmarks)


if __name__ == "__main__":
    main()
