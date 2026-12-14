"""Nối hàm suy luận Leffa upstream với gateway Try-On."""

import ast
import io
import subprocess
import tempfile
import time
from dataclasses import dataclass
from math import sqrt
from pathlib import Path

from namzio_colab_worker import MAX_BYTES
from namzio_leffa_worker import CACHE_ROOT, CODE_REVISION, LeffaRenderer, main

MODEL_SIZE = (768, 1024)
MAX_IMAGE_PIXELS = 16_000_000


@dataclass(frozen=True)
class SourceGeometry:
    original: tuple[int, int]
    resized: tuple[int, int]
    scale: float
    padding: tuple[int, int, int, int]


def prepare_person(person):
    """Chuẩn hóa EXIF khi cần và ghi lại thông số resize_and_center của Leffa."""
    from PIL import Image, ImageOps

    stream = io.BytesIO(person)
    with Image.open(stream, formats=("JPEG", "PNG")) as photo:
        if photo.width * photo.height > MAX_IMAGE_PIXELS:
            raise ValueError("Input exceeds pixel limit")
        original = photo.size
        if photo.getexif().get(274, 1) in range(2, 9):
            oriented = ImageOps.exif_transpose(photo)
            original = oriented.size
            stream = io.BytesIO()
            oriented.save(stream, format="PNG", compress_level=1)
    stream.seek(0)
    width, height = MODEL_SIZE
    scale = min(width / original[0], height / original[1])
    resized = (int(original[0] * scale), int(original[1] * scale))
    if min(resized) < 1:
        raise ValueError("Invalid image aspect ratio")
    left, top = (width - resized[0]) // 2, (height - resized[1]) // 2
    padding = (left, top, width - resized[0] - left, height - resized[1] - top)
    return stream, SourceGeometry(original, resized, scale, padding)


def encode_unpadded(image, geometry, source=None, edit_mask=None):
    """Cắt đúng vùng nội dung, resize Lanczos và giữ PNG trong giới hạn gateway."""
    from PIL import Image

    if image.size != MODEL_SIZE:
        raise ValueError("Unexpected Leffa output size")
    left, top, right, bottom = geometry.padding
    bounds = (left, top, image.width - right, image.height - bottom)
    content = image.crop(bounds)
    matte = edit_mask.crop(bounds) if edit_mask is not None else None
    target = geometry.original
    output = io.BytesIO()
    while True:
        restored = content if content.size == target else content.resize(target, Image.Resampling.LANCZOS)
        if matte is not None:
            base = source if source.size == target else source.resize(target, Image.Resampling.LANCZOS)
            restored = Image.composite(restored, base, matte.resize(target, Image.Resampling.NEAREST))
        restored.save(output, format="PNG", compress_level=3)
        size = output.tell()
        if size <= MAX_BYTES:
            return output.getvalue(), target
        # Chỉ giảm đồng đều kích thước nếu PNG ở độ phân giải gốc vượt 5 MiB.
        ratio = sqrt(MAX_BYTES / size) * 0.95
        new_target = tuple(max(1, int(axis * ratio)) for axis in target)
        if new_target == target:
            raise ValueError("Output exceeds byte limit")
        target = new_target
        output.seek(0)
        output.truncate()


def parse_generated_clothes(image, session, torch):
    """Chạy ATR một lần trên ảnh sinh và lấy nhãn trước lúc lấp vùng nách."""
    import numpy as np
    from preprocess.humanparsing.parsing_api import SimpleFolderDataset, transform_logits
    from torchvision import transforms

    transform = transforms.Compose([transforms.ToTensor(), transforms.Normalize(
        mean=[0.406, 0.456, 0.485], std=[0.225, 0.224, 0.229])])
    sample, meta = SimpleFolderDataset(root=image, input_size=[512, 512], transform=transform)[0]
    tensor = sample.unsqueeze(0).numpy().astype(np.float32)
    raw = session.run(None, {session.get_inputs()[0].name: tensor})[1][0]
    logits = torch.nn.functional.interpolate(torch.from_numpy(raw)[None], (512, 512),
                                              mode="bilinear", align_corners=True)[0].permute(1, 2, 0)
    labels = transform_logits(logits.numpy(), meta["center"], meta["scale"],
                              int(meta["width"]), int(meta["height"]), input_size=[512, 512])
    return labels.argmax(axis=2)


def garment_edit_mask(source_labels, rendered_labels, pose):
    """Giữ vùng áo nối với thân và bảo vệ pixel ngoài vùng thay trang phục."""
    import cv2
    import numpy as np
    from PIL import Image

    source = np.asarray(source_labels)
    rendered = np.asarray(rendered_labels)
    old = np.isin(source, (4, 7))
    new = np.isin(rendered, (4, 7))
    old_area = np.count_nonzero(old)
    if old_area < 64 or np.count_nonzero(old & new) < old_area * 0.35:
        return None
    _, components = cv2.connectedComponents(new.astype(np.uint8))
    ids = components[old & new]
    new = components == np.bincount(ids).argmax()
    points = np.asarray(pose["pose_keypoints_2d"], dtype=np.float32).reshape(-1, 2)
    protected = np.isin(source, (1, 2, 3, 11))
    shoulders = points[[2, 5]]
    shoulder_width = np.linalg.norm(shoulders[0] - shoulders[1])
    if np.isfinite(shoulders).all() and (shoulders > 1).all() and shoulder_width >= 12:
        rows, cols = np.ogrid[:source.shape[0], :source.shape[1]]
        arm_corridors = np.zeros_like(source, dtype=np.uint8)
        for arm_label, indices in ((15, (2, 3, 4)), (14, (5, 6, 7))):
            arm = points[list(indices)]
            if not (np.isfinite(arm).all() and (arm > 1).all()):
                continue
            # Dừng ống tay ở cổ tay và để lại khoảng nền chắc chắn phía dưới nách.
            cv2.polylines(arm_corridors, [np.rint(arm).astype(np.int32)], False, 1,
                          max(5, round(shoulder_width * 0.45)))
            direction = arm[2] - arm[1]
            beyond_wrist = (cols - arm[2, 0]) * direction[0] + (rows - arm[2, 1]) * direction[1] >= 0
            protected |= (source == arm_label) & beyond_wrist
        torso_center = shoulders[:, 0].mean()
        half_width = shoulder_width * 0.72
        hips = points[[8, 11]]
        if np.isfinite(hips).all() and (hips > 1).all():
            depth = hips[:, 1].mean() - shoulders[:, 1].mean()
            if depth >= 12:
                weight = np.clip((rows - shoulders[:, 1].mean()) / depth, 0, 1)
                torso_center = torso_center + weight * (hips[:, 0].mean() - torso_center)
                half_width = half_width * (1 - weight) + weight * (abs(hips[0, 0] - hips[1, 0]) / 2
                                                                 + shoulder_width * 0.22)
        torso = abs(cols - torso_center) <= half_width
        new &= (source != 0) | torso | arm_corridors.astype(bool)
    # Dùng phần da/nền mới ở nơi vải cũ được thay bằng áo ngắn hoặc hẹp hơn.
    revealed = old & np.isin(rendered, (0, 14, 15, 18))
    allowed = (new | revealed) & ~protected
    if np.count_nonzero(allowed) < old_area * 0.45:
        return None
    mask = Image.fromarray(allowed.astype(np.uint8) * 255).resize(MODEL_SIZE, Image.Resampling.NEAREST)
    distance = cv2.distanceTransform(np.asarray(mask), cv2.DIST_L2, 3)
    # Chỉ chuyển tiếp bên trong vùng áo. Ngoài mask dùng đúng pixel của ảnh nguồn.
    return Image.fromarray(np.rint(np.clip(distance / 2, 0, 1) * 255).astype(np.uint8))


def upstream_checkout():
    """Tải đúng commit từ GitHub và dùng lại checkout khi khởi động lại."""
    root = CACHE_ROOT / f"upstream-{CODE_REVISION[:8]}"
    if not root.exists():
        with tempfile.TemporaryDirectory(dir=CACHE_ROOT) as temporary:
            checkout = Path(temporary) / "Leffa"
            subprocess.run(["git", "clone", "--no-checkout", "--filter=blob:none",
                            "https://github.com/franciszzj/Leffa.git", str(checkout)], check=True)
            subprocess.run(["git", "-C", str(checkout), "checkout", "--detach", CODE_REVISION], check=True)
            checkout.rename(root)
    revision = subprocess.check_output(["git", "-C", str(root), "rev-parse", "HEAD"], text=True).strip()
    if revision != CODE_REVISION:
        raise RuntimeError("LEFFA_UPSTREAM_SOURCE_MISMATCH")
    print(f"LEFFA_UPSTREAM_SOURCE | {revision}", flush=True)
    return root


def load_upstream_predict(app_file, globals_for_method):
    """Nạp nguyên thân hàm leffa_predict từ app.py, bỏ phần khởi động demo Gradio."""
    tree = ast.parse(app_file.read_text(encoding="utf-8"), filename=str(app_file))
    predictor = next(node for node in tree.body if isinstance(node, ast.ClassDef) and node.name == "LeffaPredictor")
    method = next(node for node in predictor.body if isinstance(node, ast.FunctionDef) and node.name == "leffa_predict")
    namespace = dict(globals_for_method)
    exec(compile(ast.Module(body=[method], type_ignores=[]), str(app_file), "exec"), namespace)
    return namespace[method.name]


class UpstreamLeffaRenderer(LeffaRenderer):
    """Chạy VITON-HD upstream và trả ảnh cùng khung với ảnh người tải lên."""

    def __init__(self, assets, steps):
        """Nạp checkpoint VITON-HD cho worker và liên kết hàm dự đoán upstream."""
        import numpy as np
        from PIL import Image

        checkout = upstream_checkout()
        super().__init__(assets, steps, source=checkout)
        from leffa.transform import LeffaTransform
        from leffa_utils.utils import get_agnostic_mask_hd, resize_and_center

        self.parsing = self.parse
        self.densepose_predictor = self.pose
        self.vt_inference_hd = self.infer
        self.predict = load_upstream_predict(checkout / "app.py", {
            "np": np, "Image": Image, "LeffaTransform": LeffaTransform,
            "get_agnostic_mask_hd": self.capture_input_geometry(get_agnostic_mask_hd), "resize_and_center": resize_and_center,
        })

    def capture_input_geometry(self, build_mask):
        """Dùng lại nhãn và pose mà upstream đã tính cho ảnh nguồn."""
        def build(labels, pose, category):
            self.input_geometry = labels, pose
            return build_mask(labels, pose, category)
        return build

    def __call__(self, person, garment, category):
        """Chạy suy luận upstream rồi loại bỏ phần đệm trước khi trả PNG."""
        from PIL import Image

        if category != "tops":
            raise ValueError("LEFFA_TOPS_ONLY")
        self.torch.cuda.synchronize()
        self.torch.cuda.reset_peak_memory_stats()
        started = time.perf_counter()
        person_stream, geometry = prepare_person(person)
        self.input_geometry = None
        with self.torch.inference_mode():
            pixels, _, _ = self.predict(self, person_stream, io.BytesIO(garment), "virtual_tryon", step=self.steps)
        self.torch.cuda.synchronize()
        post_started = time.perf_counter()
        generated = Image.fromarray(pixels)
        source = edit_mask = None
        mask_started = time.perf_counter()
        if self.input_geometry is not None:
            labels, pose = self.input_geometry
            try:
                rendered_labels = parse_generated_clothes(generated.resize(labels.size), self.parsing.session, self.torch)
                edit_mask = garment_edit_mask(labels, rendered_labels, pose)
                if edit_mask is not None:
                    person_stream.seek(0)
                    with Image.open(person_stream) as photo:
                        source = photo.convert("RGB")
            except Exception as error:
                edit_mask = None
                print(f"LEFFA_COMPOSITE_FALLBACK | {type(error).__name__}", flush=True)
        mask_finished = time.perf_counter()
        output, output_size = encode_unpadded(generated, geometry, source, edit_mask)
        finished = time.perf_counter()
        print(f"LEFFA_OUTPUT | source={geometry.original} | resized={geometry.resized} | "
              f"input={MODEL_SIZE} | padding={geometry.padding} | png={output_size} | "
              f"composite={'on' if edit_mask is not None else 'fallback'} | "
              f"mask={(mask_finished - mask_started) * 1000:.1f}ms | "
              f"postprocess={(finished - post_started) * 1000:.1f}ms", flush=True)
        return output, finished - started, self.torch.cuda.max_memory_allocated()


if __name__ == "__main__":
    main(renderer_class=UpstreamLeffaRenderer, accepts_hand_landmarks=False, entrypoint=__file__)
