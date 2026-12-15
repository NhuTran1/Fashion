import io
import json
import sys
import unittest
import uuid
from contextlib import nullcontext, redirect_stdout
from types import SimpleNamespace
from unittest.mock import Mock, patch

import namzio_colab_worker as worker


class Response:
    def __init__(self, status_code, content=b""):
        self.status_code = status_code
        self.content = content

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False

    def iter_content(self, _size):
        yield self.content


class WorkerReconnectTest(unittest.TestCase):
    def test_reconnect_after_gateway_restart_and_discard_stale_leases(self):
        stale_id, fresh_id = str(uuid.uuid4()), str(uuid.uuid4())

        def claim(job_id):
            return Response(200, json.dumps({
                "jobId": job_id, "lease": str(uuid.uuid4()), "category": "tops", "photoType": "flat-lay",
            }).encode())

        calls = iter([
            ("/heartbeat", Response(204)),
            ("/claim", claim(stale_id)),
            (f"/jobs/{stale_id}/person", Response(409)),
            ("/claim", Response(409)),
            ("/heartbeat", Response(204)),
            ("/claim", claim(fresh_id)),
            (f"/jobs/{fresh_id}/person", Response(200, b"person")),
            (f"/jobs/{fresh_id}/garment", Response(200, b"garment")),
            (f"/jobs/{fresh_id}/complete", Response(409)),
            ("/claim", KeyboardInterrupt()),
        ])
        worker_ids = set()

        def request(_method, url, *, headers, **_kwargs):
            path, response = next(calls)
            self.assertEqual(url, "https://gateway.example.test/worker/v1" + path)
            worker_ids.add(headers["X-Worker-Id"])
            if isinstance(response, BaseException):
                raise response
            return response

        stdout = io.StringIO()
        with (
            patch.object(worker.requests, "request", side_effect=request),
            patch.object(worker, "load_pipeline", return_value=("cached_pipeline", "torch")) as load,
            patch.object(worker, "inference", return_value=(b"image", 60.0, 100)) as infer,
            patch.object(worker, "PIPELINE_ID", "pipeline-id"),
            redirect_stdout(stdout),
        ):
            with self.assertRaises(KeyboardInterrupt):
                worker.run("https://gateway.example.test", "x" * 43, ".")

        self.assertEqual(len(worker_ids), 1)
        load.assert_called_once()
        infer.assert_called_once_with("cached_pipeline", "torch", b"person", b"garment", "tops")
        self.assertIn("WORKER_RECONNECTING", stdout.getvalue())
        self.assertIn(f"LEASE_EXPIRED | {stale_id}", stdout.getvalue())
        self.assertIn(f"LEASE_EXPIRED | {fresh_id}", stdout.getvalue())
        self.assertNotIn("WORKER_OFFLINE", stdout.getvalue())


class TopRegionTest(unittest.TestCase):
    @staticmethod
    def scene():
        import numpy as np

        labels = {name: index for index, name in enumerate((
            "background", "face", "hair", "arms", "hands", "top", "dress", "scarf", "belt", "bag", "pants", "skirt",
        ))}
        person = np.full((120, 180), labels["background"], dtype=np.uint8)
        person[12:37, 103:126] = labels["face"]
        person[36:105, 92:145] = labels["top"]
        person[48:68, 15:92] = labels["arms"]
        person[51:65, 7:16] = labels["hands"]
        predicted = person.copy()
        predicted[48:68, 75:92] = labels["top"]
        predicted[48:68, :21] = labels["background"]
        # Một lỗ do parser trong áo không được xem là nền cần khôi phục.
        person[77:87, 111:121] = predicted[77:87, 111:121] = labels["background"]
        source = np.full((120, 180, 3), [200, 130, 100], dtype=np.uint8)
        source[person == labels["top"]] = [240, 240, 240]
        source[77:87, 111:121] = [240, 240, 240]
        source[73:111, 12:76] = [32, 45, 55]
        generated = np.full_like(source, [62, 75, 89])
        generated[predicted == labels["top"]] = [18, 18, 18]
        return source, generated, person, predicted, labels

    def test_background_and_hand_are_preserved_with_a_soft_sleeve_boundary(self):
        import numpy as np

        source, generated, person, predicted, labels = self.scene()
        output = worker.preserve_top_regions(source, generated, person, predicted, labels)
        np.testing.assert_array_equal(output[88, 50], source[88, 50])  # Lưng ghế.
        np.testing.assert_array_equal(output[57, 13], source[57, 13])  # Bàn tay bị thiếu.
        np.testing.assert_array_equal(output[54, 78], generated[54, 78])  # Tay áo mới.
        np.testing.assert_array_equal(output[55, 73], generated[55, 73])  # Mép tay áo.
        np.testing.assert_array_equal(output[82, 116], generated[82, 116])  # Lỗ giả trong áo.
        np.testing.assert_array_equal(output[0, 90], source[0, 90])  # Nền sát mép ảnh.
        delta = output[57, 63].astype(int) - generated[57, 63].astype(int)
        self.assertTrue(np.all(delta > 0))
        self.assertTrue(np.all(output[57, 68] < source[57, 68]))

    def test_low_agreement_returns_the_raw_frame(self):
        source, generated, person, predicted, labels = self.scene()
        predicted[12:35, 103:126] = labels["background"]
        predicted[12:35, 56:79] = labels["face"]
        self.assertIs(worker.preserve_top_regions(source, generated, person, predicted, labels), generated)
        self.assertIs(worker.preserve_top_regions(source, generated, person[:, :-1], predicted, labels), generated)

    def test_wrong_aspect_ratio_does_not_call_parser(self):
        from PIL import Image

        parser = Mock()
        original, result = Image.new("RGB", (1280, 720)), Image.new("RGB", (576, 432))
        self.assertIs(worker.restore_top_details(parser, original, result), result)
        parser.predict.assert_not_called()

    def test_matching_frame_is_resized_once_to_output_coordinates(self):
        import numpy as np
        from PIL import Image

        source, generated, person, predicted, labels = self.scene()
        result = Image.fromarray(generated)
        original = Image.fromarray(source).resize((360, 240), Image.Resampling.NEAREST)
        parser = Mock(return_value=(person, predicted))
        model_parser = SimpleNamespace(predict=parser)
        modules = {"fashn_human_parser.labels": SimpleNamespace(LABELS_TO_IDS=labels)}
        with patch.dict(sys.modules, modules):
            restored = worker.restore_top_details(model_parser, original, result)
        frames = parser.call_args.args[0]
        self.assertEqual([frame.shape for frame in frames], [(120, 180, 3), (120, 180, 3)])
        np.testing.assert_array_equal(frames[1], generated)
        self.assertEqual(restored.getpixel((50, 88)), original.getpixel((100, 176)))

    def test_parser_error_returns_original_fashn_bytes_after_decode(self):
        from PIL import Image

        fake_torch = SimpleNamespace(
            inference_mode=nullcontext, autocast=lambda *_args, **_kwargs: nullcontext(), float16=object(),
            cuda=SimpleNamespace(synchronize=lambda: None, reset_peak_memory_stats=lambda: None,
                                 max_memory_allocated=lambda: 0),
        )
        source = io.BytesIO()
        Image.new("RGB", (120, 80), (240, 240, 240)).save(source, format="PNG")
        generated = Image.new("RGB", (90, 60), (10, 12, 14))
        pipe = Mock(return_value=SimpleNamespace(images=[generated]))
        with patch.object(worker, "restore_top_details", side_effect=TypeError("parser failure")):
            png, _, _ = worker.inference(pipe, fake_torch, source.getvalue(), source.getvalue(), "tops")
        with Image.open(io.BytesIO(png)) as result:
            self.assertEqual(result.tobytes(), generated.tobytes())
        self.assertEqual(pipe.call_args.kwargs["seed"], 42)
        self.assertTrue(pipe.call_args.kwargs["segmentation_free"])


if __name__ == "__main__":
    unittest.main()
