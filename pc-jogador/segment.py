"""Offline person matte. Both local sessions use bounded CPU, no model downloads."""
from pathlib import Path
import os
import sys

os.environ.update(OMP_NUM_THREADS="3", OPENBLAS_NUM_THREADS="1")
import numpy as np
from PIL import Image, ImageFilter
import onnxruntime as ort


def predict(path, image, kind):
    options = ort.SessionOptions()
    options.intra_op_num_threads = 3
    options.inter_op_num_threads = 1
    options.add_session_config_entry("session.intra_op.allow_spinning", "0")
    model = ort.InferenceSession(str(path), sess_options=options, providers=["CPUExecutionProvider"])
    arg = model.get_inputs()[0]
    _, _, height, width = arg.shape
    data = np.asarray(image.resize((width, height), Image.Resampling.LANCZOS), dtype=np.float32) / 255.
    if kind == "person":
        data = (data - np.float32([.485, .456, .406])) / np.float32([.229, .224, .225])
    else:
        data = data - .5
    tensor = np.ascontiguousarray(data.transpose(2, 0, 1)[None])
    result = model.run([model.get_outputs()[0].name], {arg.name: tensor})[0][0, 0]
    result = np.nan_to_num(result)
    return Image.fromarray(np.uint8(np.clip(result, 0., 1.) * 255)).resize((720, 1280), Image.Resampling.BILINEAR)


def segment(src, target, model_dir):
    photo = Image.open(src).convert("RGB")
    person = predict(Path(model_dir) / "person.onnx", photo, "person")
    detail = predict(Path.home() / ".u2net" / "isnet-general-use.onnx", photo, "detail")
    coarse = np.asarray(person.filter(ImageFilter.GaussianBlur(3)), dtype=np.float32) / 255.
    fine = np.asarray(detail, dtype=np.float32) / 255.
    support = np.clip((coarse - .045) * 5.6, 0., 1.)
    matte = np.maximum(fine * support, np.clip((coarse - .85) * 7.5, 0., 1.) * .95)
    if (matte > .5).sum() < 6400:
        matte = np.clip((coarse - .26) * 3.8, 0., 1.)
    if not 6400 < (matte > .5).sum() < 810000:
        raise ValueError("no_subject")
    Image.fromarray(np.uint8(255 * np.clip((matte - .055) * 1.18, 0., 1.))).filter(
        ImageFilter.GaussianBlur(.72)).save(target)


if __name__ == "__main__":
    segment(*sys.argv[1:])