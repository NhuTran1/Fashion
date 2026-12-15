"""Bản v6 giữ pixel mặt gốc trên kết quả PNG của v5."""

import io
import time

from namzio_colab_worker import MAX_BYTES
from namzio_leffa_upstream_worker import MODEL_SIZE, UpstreamLeffaRenderer, main, prepare_person


def restore_source_face(png, person, labels):
    """Ghép lõi mặt ở đúng tọa độ và chỉ làm mềm biên phía trong mask mặt."""
    import cv2
    import numpy as np
    from PIL import Image

    face = (np.asarray(labels) == 11).astype(np.uint8)
    count, components, stats, _ = cv2.connectedComponentsWithStats(face)
    if count < 2:
        return png, "no_face"
    areas = stats[1:, cv2.CC_STAT_AREA]
    largest = int(areas.argmax())
    if areas[largest] < 24 or np.count_nonzero(areas >= areas[largest] * 0.40) > 1:
        return png, "uncertain_face"

    source_stream, geometry = prepare_person(person)
    left, top, right, bottom = geometry.padding
    bounds = (left, top, MODEL_SIZE[0] - right, MODEL_SIZE[1] - bottom)
    mask = Image.fromarray((components == largest + 1).astype(np.uint8) * 255)
    mask = mask.resize(MODEL_SIZE, Image.Resampling.NEAREST).crop(bounds)
    with Image.open(io.BytesIO(png)) as generated:
        result = generated.convert("RGB")
    mask = mask.resize(result.size, Image.Resampling.NEAREST)
    box = mask.getbbox()
    if box is None:
        return png, "no_face_in_frame"
    # Khoanh vùng nhỏ để alpha không lan sang cổ áo, ngón tay hoặc nền.
    tile = np.asarray(mask.crop(box))
    distance = cv2.distanceTransform(np.pad(tile, 1), cv2.DIST_L2, 3)[1:-1, 1:-1]
    alpha = Image.fromarray(np.rint(np.clip(distance / 2, 0, 1) * 255).astype(np.uint8))
    if alpha.getextrema()[1] != 255:
        return png, "no_face_core"
    with Image.open(source_stream) as photo:
        source = photo.convert("RGB")
    if source.size != result.size:
        source = source.resize(result.size, Image.Resampling.LANCZOS)
    result.paste(source.crop(box), box[:2], alpha)
    output = io.BytesIO()
    result.save(output, format="PNG", compress_level=3)
    if output.tell() > MAX_BYTES:
        return png, "byte_limit"
    return output.getvalue(), "applied"


class FaceLeffaRenderer(UpstreamLeffaRenderer):
    """Giữ luồng sinh v5 và thêm một bước phục hồi mặt sau cùng."""

    def __init__(self, assets, steps):
        """Giữ nhãn phân vùng ảnh nguồn đã được Leffa tính trước suy luận."""
        super().__init__(assets, steps)
        parser = self.parsing

        def capture(image):
            labels, face_mask = parser(image)
            self.source_labels = labels
            return labels, face_mask

        capture.session = parser.session
        self.parsing = capture

    def __call__(self, person, garment, category):
        """Phục hồi vùng mặt trên PNG v5 và trả nguyên v5 nếu bước ghép lỗi."""
        self.source_labels = None
        png, seconds, peak = super().__call__(person, garment, category)
        started = time.perf_counter()
        status = "no_source_labels"
        if self.source_labels is not None:
            try:
                png, status = restore_source_face(png, person, self.source_labels)
            except Exception as error:
                status = f"fallback_{type(error).__name__}"
        elapsed = time.perf_counter() - started
        print(f"LEFFA_FACE_V6 | {status} | {elapsed * 1000:.1f}ms", flush=True)
        return png, seconds + elapsed, peak


if __name__ == "__main__":
    main(renderer_class=FaceLeffaRenderer, accepts_hand_landmarks=False, entrypoint=__file__)
