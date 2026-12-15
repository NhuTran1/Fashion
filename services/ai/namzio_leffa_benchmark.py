# C3.3 — LEFFA VITON-HD · ĐỐI CHỨNG HAI ÁO, THỜI GIAN VÀ VRAM
from pathlib import Path

C33_LEFFA_STEPS = 50
C33_LEFFA_INPUTS = {
    "so_mi_co_tru": ("/content/c33_person.jpg", "/content/c33_so_mi.jpg"),
    "ao_thun_den": ("/content/c33_person.jpg", "/content/c33_ao_den.jpg"),
}


def c33_compare_leffa():
    """Chạy thử Leffa cô lập và đặt ảnh cạnh kết quả FASHN có cùng dữ liệu gốc."""
    import json
    import os
    import subprocess
    import sys
    import tempfile
    import time

    from IPython.display import display
    from PIL import Image, ImageDraw, ImageOps

    missing = sorted({path for pair in C33_LEFFA_INPUTS.values() for path in pair
                      if not Path(path).is_file()})
    if missing:
        print("INPUT_REQUIRED | " + ", ".join(missing))
        return
    subprocess.run(["nvidia-smi", "-L"], check=True)
    work = Path("/content/namzio-leffa-bench")
    work.mkdir(exist_ok=True)
    repo, env = work / "source", work / "venv"
    python = env / "bin/python"
    started = time.perf_counter()
    if not (repo / ".git").is_dir():
        subprocess.run(["git", "clone", "--depth", "1",
                        "https://github.com/franciszzj/Leffa.git", str(repo)], check=True)
    if not python.is_file():
        subprocess.run([sys.executable, "-m", "venv", "--system-site-packages", str(env)], check=True)
    marker = work / "deps-v1.ready"
    if not marker.is_file():
        subprocess.run([str(python), "-m", "pip", "install", "diffusers==0.32.2", "peft==0.14.0",
                        "transformers==4.48.3", "huggingface_hub>=0.27,<1",
                        "onnxruntime", "fvcore", "iopath", "omegaconf", "pycocotools",
                        "einops", "accelerate", "scikit-image", "av", "yacs"], check=True)
        marker.touch()
    setup_seconds = time.perf_counter() - started

    out = Path(tempfile.mkdtemp(prefix="namzio-c33-leffa-", dir="/content"))
    print(f"OUTPUT | {out} | setup {setup_seconds:.2f}s", flush=True)
    child = dict(os.environ, PYTHONPATH=str(repo), PYTHONUNBUFFERED="1")
    subprocess.run([str(python), "-c", C33_LEFFA_RUNNER, str(out), json.dumps(C33_LEFFA_INPUTS),
                    str(C33_LEFFA_STEPS)], cwd=repo, env=child, check=True)
    leffa_path = out / "report.json"
    leffa = json.loads(leffa_path.read_text())
    leffa["environment_setup_seconds"] = round(setup_seconds, 3)
    leffa_path.write_text(json.dumps(leffa, indent=2))

    prior = sorted(Path("/content").glob("namzio-c33-ab-*/report.json"),
                   key=lambda path: path.stat().st_mtime, reverse=True)
    candidates = [(path, json.loads(path.read_text())) for path in prior]
    for name, measurement in leffa["cases"].items():
        comparison = [("Garment reference", Path(C33_LEFFA_INPUTS[name][1]))]
        for path, fashn in candidates:
            case = fashn["cases"].get(name)
            if case and case["person"]["sha256"] == measurement["person_sha256"] and (
                    case["garment"]["sha256"] == measurement["garment_sha256"]):
                print(f"FASHN | {name} | {path}")
                for run in case["runs"]:
                    steps = run["steps"]
                    seconds = run["inference_seconds"] + run["postprocess_seconds"]
                    print(f"  {steps} steps | total {seconds:.2f}s")
                    comparison.append((f"FASHN {steps} final", path.parent / name / f"{steps}_final.png"))
                break
        comparison.append((f"Leffa {C33_LEFFA_STEPS}", out / name / "leffa.png"))
        panel = Image.new("RGB", (320 * len(comparison), 400), "white")
        draw = ImageDraw.Draw(panel)
        for column, (label, path) in enumerate(comparison):
            draw.text((320 * column + 8, 8), label, fill="black")
            with Image.open(path) as photo:
                preview = ImageOps.contain(photo.convert("RGB"), (312, 368))
                panel.paste(preview, (320 * column + (320 - preview.width) // 2, 25))
        panel.save(out / name / "comparison.png")
        display(panel)
        print(f"LEFFA | {name} | {measurement['total_compute_seconds']:.2f}s | "
              f"peak PyTorch {measurement['peak_torch_allocated_gib']:.2f} GiB", flush=True)


C33_LEFFA_RUNNER = r'''
import hashlib
import json
import subprocess
import sys
import time
from pathlib import Path

import numpy as np
import torch
from huggingface_hub import snapshot_download
from PIL import Image
from leffa.inference import LeffaInference
from leffa.model import LeffaModel
from leffa.transform import LeffaTransform
from leffa_utils.densepose_predictor import DensePosePredictor
from leffa_utils.utils import get_agnostic_mask_hd, resize_and_center
from preprocess.humanparsing.run_parsing import Parsing
from preprocess.openpose.run_openpose import OpenPose

out = Path(sys.argv[1])
cases = json.loads(sys.argv[2])
steps = int(sys.argv[3])
if not torch.cuda.is_available():
    raise RuntimeError("GPU_REQUIRED")
gpu = torch.cuda.get_device_name(0)
free_bytes, total_bytes = torch.cuda.mem_get_info()
print(f"GPU | {gpu} | free {free_bytes / 2**30:.1f} of {total_bytes / 2**30:.1f} GiB")
started = time.perf_counter()
root = Path(snapshot_download(
    "franciszzj/Leffa",
    allow_patterns=["virtual_tryon.pth", "stable-diffusion-inpainting/*/config.json",
                    "stable-diffusion-inpainting/scheduler/scheduler_config.json",
                    "densepose/*.yaml", "densepose/model_final_162be9.pkl",
                    "humanparsing/*.onnx", "openpose/body_pose_model.pth"],
))
resolve_seconds = time.perf_counter() - started
started = time.perf_counter()
pose = DensePosePredictor(str(root / "densepose/densepose_rcnn_R_50_FPN_s1x.yaml"),
                          str(root / "densepose/model_final_162be9.pkl"))
parsing = Parsing(atr_path=str(root / "humanparsing/parsing_atr.onnx"),
                  lip_path=str(root / "humanparsing/parsing_lip.onnx"))
openpose = OpenPose(body_model_path=str(root / "openpose/body_pose_model.pth"))
model = LeffaModel(pretrained_model_name_or_path=str(root / "stable-diffusion-inpainting"),
                   pretrained_model=str(root / "virtual_tryon.pth"), dtype="float16")
infer = LeffaInference(model)
transform = LeffaTransform()
torch.cuda.synchronize()
report = dict(gpu=gpu, gpu_free_gib_at_start=round(free_bytes / 2**30, 2),
              torch_version=torch.__version__, checkpoint="VITON-HD",
              code_revision=subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip(),
              weights_revision=root.name, seed=42, steps=steps, guidance=2.5,
              acceleration=False, repaint=False, working_size=[768, 1024],
              weights_resolve_seconds=round(resolve_seconds, 3),
              model_load_seconds=round(time.perf_counter() - started, 3), cases={})
for name, (person_path, garment_path) in cases.items():
    folder = out / name
    folder.mkdir()
    torch.cuda.synchronize()
    torch.cuda.reset_peak_memory_stats()
    started = time.perf_counter()
    with Image.open(person_path) as person:
        width, height = person.size
        source = resize_and_center(person.convert("RGB"), 768, 1024)
    with Image.open(garment_path) as garment:
        reference = resize_and_center(garment.convert("RGB"), 768, 1024)
    small = source.resize((384, 512))
    labels, _ = parsing(small)
    mask = get_agnostic_mask_hd(labels, openpose(small), "upper_body").resize((768, 1024))
    densepose = Image.fromarray(pose.predict_seg(np.array(source))[:, :, ::-1])
    prepared = transform({"src_image": [source], "ref_image": [reference],
                          "mask": [mask], "densepose": [densepose]})
    torch.cuda.synchronize()
    pre_seconds = time.perf_counter() - started
    started = time.perf_counter()
    torch.manual_seed(42)
    with torch.inference_mode():
        result = infer(prepared, num_inference_steps=steps, guidance_scale=2.5, seed=42,
                       ref_acceleration=False, repaint=False)["generated_image"][0]
    torch.cuda.synchronize()
    infer_seconds = time.perf_counter() - started
    result.save(folder / "leffa_full.png")
    scale = min(768 / width, 1024 / height)
    content_width, content_height = int(width * scale), int(height * scale)
    left, top = (768 - content_width) // 2, (1024 - content_height) // 2
    unpadded = result.crop((left, top, left + content_width, top + content_height))
    unpadded.save(folder / "leffa.png")
    mask.save(folder / "mask.png")
    densepose.save(folder / "densepose.png")
    report["cases"][name] = dict(
        person_sha256=hashlib.sha256(Path(person_path).read_bytes()).hexdigest(),
        garment_sha256=hashlib.sha256(Path(garment_path).read_bytes()).hexdigest(),
        preprocess_seconds=round(pre_seconds, 3), inference_seconds=round(infer_seconds, 3),
        total_compute_seconds=round(pre_seconds + infer_seconds, 3),
        peak_torch_allocated_gib=round(torch.cuda.max_memory_allocated() / 2**30, 3),
        peak_torch_reserved_gib=round(torch.cuda.max_memory_reserved() / 2**30, 3),
        output_size=unpadded.size)
    (out / "report.json").write_text(json.dumps(report, indent=2))
    print(name, report["cases"][name], flush=True)
'''
c33_compare_leffa()
