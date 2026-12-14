import io
import json
import sys
import tempfile
import unittest
from contextlib import nullcontext
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

import cv2
import numpy as np
from PIL import Image

import namzio_leffa_worker as leffa
import namzio_leffa_upstream_worker as upstream
import namzio_leffa_face_worker as face_worker


class LeffaWorkerTest(unittest.TestCase):
    def test_v6_restores_only_face_and_can_return_the_exact_v5_png(self):
        source = Image.new("RGB", (838, 472), (199, 134, 99))
        generated = Image.new("RGB", source.size, (85, 110, 170))
        labels = np.zeros((512, 384), dtype=np.uint8)
        labels[162:190, 170:205] = 11
        labels[190:200, 170:205] = 18  # Cổ áo tiếp giáp mặt.
        labels[171:181, 119:144] = 14  # Bàn tay giơ ngang mặt.
        original, png_v5 = io.BytesIO(), io.BytesIO()
        source.save(original, format="PNG")
        generated.save(png_v5, format="PNG")
        person, baseline = original.getvalue(), png_v5.getvalue()

        result, status = face_worker.restore_source_face(baseline, person, labels)
        self.assertEqual(status, "applied")
        with Image.open(io.BytesIO(result)) as restored:
            self.assertEqual(restored.size, source.size)
            self.assertEqual(restored.getpixel((410, 60)), source.getpixel((410, 60)))
            for point in ((286, 61), (410, 95), (430, 300)):
                self.assertEqual(restored.getpixel(point), generated.getpixel(point))
            changed = np.any(np.asarray(restored) != np.asarray(generated), axis=2)
            self.assertFalse(changed[:, :370].any())
            self.assertFalse(changed[93:, :].any())

        with patch.object(face_worker, "MAX_BYTES", 1):
            self.assertEqual(face_worker.restore_source_face(baseline, person, labels), (baseline, "byte_limit"))
        labels[:] = 0
        self.assertEqual(face_worker.restore_source_face(baseline, person, labels), (baseline, "no_face"))

    def test_garment_composite_keeps_wrist_face_and_underarm_background(self):
        labels = np.zeros((512, 384), dtype=np.uint8)
        labels[100:140, 170:215] = 11
        labels[160:315, 145:235] = 4
        labels[176:201, 65:145] = 15
        changed = labels.copy()
        changed[160:320, 137:242] = 4
        changed[173:204, 63:145] = 4
        changed[201:265, 98:153] = 4
        changed[290:315, 173:206] = 18
        changed[105:122, 174:202] = 4  # Nhãn áo sai đè lên mặt.
        pose = np.zeros((18, 2))
        pose[2], pose[3], pose[4], pose[5] = (150, 175), (120, 185), (80, 189), (230, 175)
        pose[8], pose[11] = (157, 310), (222, 310)
        matte = upstream.garment_edit_mask(labels, changed, {"pose_keypoints_2d": pose})
        self.assertIsNotNone(matte)
        original = Image.new("RGB", upstream.MODEL_SIZE, (37, 89, 122))
        rendered = Image.new("RGB", upstream.MODEL_SIZE, (255, 248, 244))
        geometry = upstream.SourceGeometry(upstream.MODEL_SIZE, upstream.MODEL_SIZE, 1, (0, 0, 0, 0))
        png, _ = upstream.encode_unpadded(rendered, geometry, original, matte)
        with Image.open(io.BytesIO(png)) as result:
            for point in ((360, 220), (140, 376), (200, 474), (600, 500)):
                self.assertEqual(result.getpixel(point), original.getpixel(point))
            for point in ((380, 410), (210, 374), (376, 600)):
                self.assertEqual(result.getpixel(point), rendered.getpixel(point))
        self.assertIsNone(upstream.garment_edit_mask(labels, np.zeros_like(labels),
                                                     {"pose_keypoints_2d": pose}))

    def test_loads_upstream_predict_without_starting_demo(self):
        with tempfile.TemporaryDirectory() as temporary:
            app = Path(temporary) / "app.py"
            app.write_text(
                "raise RuntimeError('demo startup')\n"
                "class LeffaPredictor:\n"
                "    def leffa_predict(self, control_type, step=50, vt_repaint=False):\n"
                "        return control_type, step, vt_repaint\n",
                encoding="utf-8",
            )
            predict = upstream.load_upstream_predict(app, {})
        self.assertEqual(predict(None, "virtual_tryon"), ("virtual_tryon", 50, False))

    def test_upstream_renderer_unpads_repeated_jobs_and_keeps_white_content(self):
        renderer = upstream.UpstreamLeffaRenderer.__new__(upstream.UpstreamLeffaRenderer)
        renderer.steps = 50
        renderer.torch = SimpleNamespace(cuda=SimpleNamespace(
            synchronize=Mock(), reset_peak_memory_stats=Mock(), max_memory_allocated=lambda: 42,
        ), inference_mode=nullcontext)

        def predict(_renderer, person, _garment, *_args, **_kwargs):
            with Image.open(person) as photo:
                raw = Image.new("RGB", upstream.MODEL_SIZE, (0, 255, 0))
                width, height = photo.size
                scale = min(768 / width, 1024 / height)
                resized = (int(width * scale), int(height * scale))
                tile = Image.new("RGB", resized, "white")
                tile.paste((140, 0, 40), (0, 0, 8, 8))
                tile.paste((0, 80, 160), (resized[0] - 8, resized[1] - 8, *resized))
                raw.paste(tile, ((768 - resized[0]) // 2, (1024 - resized[1]) // 2))
            return np.asarray(raw), None, None

        renderer.predict = Mock(side_effect=predict)
        for width, height, orientation in ((838, 472, 1), (768, 1024, 1), (1024, 1024, 1), (472, 838, 6)):
            expected = (height, width) if orientation == 6 else (width, height)
            with self.subTest(original=(width, height), orientation=orientation):
                photo = Image.new("RGB", (width, height), "white")
                exif = photo.getexif()
                exif[274] = orientation
                stream = io.BytesIO()
                photo.save(stream, format="JPEG", exif=exif)
                png, _, _ = renderer(stream.getvalue(), b"unused", "tops")
                with Image.open(io.BytesIO(png)) as result:
                    self.assertEqual((result.format, result.size), ("PNG", expected))
                    self.assertEqual(result.getpixel((0, 0)), (140, 0, 40))
                    self.assertEqual(result.getpixel((expected[0] - 1, expected[1] - 1)), (0, 80, 160))
                    self.assertEqual(result.getpixel((expected[0] // 2, 0)), (255, 255, 255))
                self.assertEqual(renderer.predict.call_args.kwargs, {"step": 50})

    def test_upstream_png_respects_byte_limit_with_proportional_fallback(self):
        raw = Image.fromarray(np.random.default_rng(42).integers(0, 256, (1024, 768, 3), dtype=np.uint8))
        geometry = upstream.SourceGeometry((768, 1024), (768, 1024), 1, (0, 0, 0, 0))
        with patch.object(upstream, "MAX_BYTES", 240_000):
            output, size = upstream.encode_unpadded(raw, geometry)
        self.assertLessEqual(len(output), 240_000)
        self.assertLess(size[0], 768)
        self.assertLess(abs(size[0] / size[1] - 768 / 1024), 0.01)

    def test_landmark_seed_tracks_fingers_and_respects_excluded_pixels(self):
        points = np.array([(20, 34), (16, 28), (12, 25), (8, 24), (6, 22),
                           (18, 23), (16, 17), (14, 11), (12, 6),
                           (23, 22), (23, 15), (23, 8), (23, 4),
                           (28, 23), (29, 18), (30, 13), (31, 9),
                           (32, 25), (35, 22), (37, 19), (39, 16)])
        allowed = np.ones((42, 44), dtype=bool)
        allowed[:10, :17] = False
        mask = leffa.landmark_hand_mask(points, allowed, (0, 0))
        self.assertTrue(mask[4, 23])
        self.assertFalse(mask[6, 12])
        self.assertFalse(mask[10, 19])

    def test_restores_thin_fingers_without_covering_sleeve_or_background(self):
        labels = np.zeros((100, 130), dtype=np.uint8)
        labels[46:54, 30:86] = 15
        labels[30:70, 10:30] = 4
        scene = np.full((200, 260, 3), (100, 120, 130), dtype=np.uint8)
        skin = (210, 145, 96)
        scene[93:107, 149:174] = skin
        scene[94:96, 170:181] = skin
        scene[101:103, 170:179] = skin
        held_object = (16, 20, 23)
        scene[96:102, 151:160] = held_object
        original = Image.fromarray(scene)
        rendered = Image.new("RGB", original.size, (20, 40, 70))
        points = np.zeros((18, 2))
        points[3], points[4] = (40, 50), (75, 50)
        pose = {"pose_keypoints_2d": points}
        result = leffa.composite_hands(original, rendered, Image.fromarray(labels), pose)

        self.assertEqual(result.getpixel((168, 99)), skin)
        self.assertEqual(result.getpixel((156, 98)), held_object)
        self.assertEqual(result.getpixel((175, 94)), skin)
        self.assertEqual(result.getpixel((175, 101)), skin)
        self.assertEqual(result.getpixel((175, 98)), rendered.getpixel((175, 98)))
        self.assertEqual(result.getpixel((147, 100)), rendered.getpixel((147, 100)))
        self.assertEqual(result.getpixel((140, 110)), rendered.getpixel((140, 110)))

        with patch("cv2.grabCut", side_effect=cv2.error("synthetic failure")):
            fallback = leffa.composite_hands(original, rendered, Image.fromarray(labels), pose)
        self.assertEqual(fallback.getpixel((168, 99)), skin)
        self.assertEqual(fallback.getpixel((175, 94)), rendered.getpixel((175, 94)))

        points[4] = (0, 0)
        np.testing.assert_array_equal(leffa.composite_hands(original, rendered, Image.fromarray(labels), pose),
                                      rendered)

    def test_detects_missing_archive(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            folder = root / leffa.BUNDLE
            folder.mkdir()
            (folder / "manifest.json").write_text(json.dumps({
                "code": leffa.CODE_REVISION, "weights": leffa.WEIGHTS_REVISION,
                "sha256": "0" * 64, "size": 12,
            }))
            with self.assertRaisesRegex(FileNotFoundError, "LEFFA_BACKUP_REQUIRED"):
                leffa.restore_assets(root)

    def test_requires_t4_before_model_load(self):
        torch = SimpleNamespace(cuda=SimpleNamespace(
            is_available=lambda: True, get_device_name=lambda _: "Tesla L4",
        ))
        accelerate = SimpleNamespace(init_empty_weights=Mock())
        with patch.dict(sys.modules, {"torch": torch, "accelerate": accelerate}):
            with self.assertRaisesRegex(RuntimeError, "LEFFA_T4_REQUIRED"):
                leffa.LeffaRenderer(Path("."), 30)
        accelerate.init_empty_weights.assert_not_called()

    def test_renders_png_using_the_configured_step_count(self):
        renderer = leffa.LeffaRenderer.__new__(leffa.LeffaRenderer)
        renderer.steps = 30
        renderer.torch = SimpleNamespace(
            cuda=SimpleNamespace(synchronize=Mock(), reset_peak_memory_stats=Mock(),
                                 max_memory_allocated=lambda: 42),
            manual_seed=Mock(), inference_mode=nullcontext,
        )
        labels = Image.new("L", (384, 512))
        renderer.parse = Mock(return_value=(labels, None))
        renderer.openpose = Mock(return_value={"pose_keypoints_2d": np.zeros((18, 2))})
        renderer.pose = SimpleNamespace(predict_seg=lambda _source: np.zeros((4, 4, 3), dtype=np.uint8))
        renderer.transform = Mock(return_value={"ready": True})
        renderer.infer = Mock(return_value={"generated_image": [Image.new("RGB", (768, 1024))]})
        utils = SimpleNamespace(
            get_agnostic_mask_hd=lambda *_: Image.new("L", (384, 512), 255),
            resize_and_center=lambda img, width, height: img.resize((width, height)),
        )
        data = io.BytesIO()
        Image.new("RGB", (80, 40)).save(data, format="JPEG")
        with patch.dict(sys.modules, {"leffa_utils.utils": utils}):
            with self.assertRaisesRegex(ValueError, "LEFFA_TOPS_ONLY"):
                renderer(data.getvalue(), data.getvalue(), "bottoms")
            hands = [[[2500, 5000]] * 21]
            with patch.object(leffa, "composite_hands", wraps=leffa.composite_hands) as composite:
                output, seconds, peak = renderer(data.getvalue(), data.getvalue(), "tops", hand_landmarks=hands)
            np.testing.assert_array_equal(composite.call_args.args[4][0, 0], (192, 512))
        self.assertEqual(renderer.infer.call_args.kwargs["num_inference_steps"], 30)
        self.assertTrue(renderer.infer.call_args.kwargs["repaint"])
        self.assertEqual(renderer.transform.call_args.args[0]["mask"][0].getextrema(), (255, 255))
        renderer.openpose.assert_called_once()
        self.assertEqual(peak, 42)
        self.assertGreaterEqual(seconds, 0)
        with Image.open(io.BytesIO(output)) as image:
            self.assertEqual((image.format, image.size), ("PNG", (768, 384)))
