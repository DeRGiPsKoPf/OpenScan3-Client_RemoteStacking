"""Glue between the Pyodide worker (worker.ts) and the os3stack modules.

The modules in ./os3stack are a verbatim copy of the Python reference
(os3-focus-stacking/python, synced by its tools/sync_client_python.py), so
the browser computes with exactly the reference's code. This file is the
only browser-specific Python: it turns the worker's pixels into what
os3stack expects and the results into plain values for JavaScript.

Pixels come from the browser's own JPEG decoder (bit-identical to OpenCV's
libjpeg-turbo, measured 2026-10-19) through `os3bridge.pixels(key)`, a
synchronous JavaScript function: os3stack loads each image exactly once per
call, when it needs it, so the worker never has to hand over a whole batch
of decoded photos at once.
"""

import json
from pathlib import Path

import numpy as np

import os3bridge
from os3stack.batches import Batch, StackImage
from os3stack.calibrate import CalibrationFailure, calibrate_batch, combine_batch_calibrations
from os3stack.stack import merge_batch
from os3stack.tiling import UNTILED, grid_plan

_calibrated: list[tuple[list[np.ndarray], list[CalibrationFailure]]] = []


def _load(key: str) -> np.ndarray:
    """RGBA from the browser -> BGR uint8, the layout cv2.imread returns."""
    px = os3bridge.pixels(key)
    rgba = np.frombuffer(px.data.to_bytes(), dtype=np.uint8).reshape(px.height, px.width, 4)
    return np.ascontiguousarray(rgba[:, :, 2::-1])


def _batch(position: int, keys) -> Batch:
    return Batch(
        project_name="",
        scan_index=0,
        position=position,
        images=tuple(StackImage(focus_step=i, path=Path(key)) for i, key in enumerate(keys)),
    )


def calibrate_start() -> None:
    _calibrated.clear()


def calibrate_add(position: int, keys) -> None:
    """Calibrates one batch; the worker decodes only that batch's photos."""
    _calibrated.append(calibrate_batch(_batch(position, keys.to_py()), load=_load))


def calibrate_finish(width: int, height: int) -> str:
    """Averages the batches added since calibrate_start(); returns CalibrateResult as JSON."""
    result = combine_batch_calibrations(_calibrated, width, height)
    _calibrated.clear()
    return json.dumps({
        "transforms": [m.tolist() for m in result.transforms],
        "referenceStep": result.reference_step,
        "stackSize": result.stack_size,
        "imageWidth": result.image_width,
        "imageHeight": result.image_height,
        "perBatchTransforms": [[m.tolist() for m in batch] for batch in result.per_batch_transforms],
        "failures": [
            {"position": f.position, "focusStep": f.focus_step, "message": f.message}
            for f in result.failures
        ],
    })


def merge(position: int, keys, job_json: str):
    """Merges one batch; returns [width, height, RGBA bytes] for the browser's JPEG encoder."""
    job = json.loads(job_json)
    plan = job["tilePlan"]
    tile_plan = (
        grid_plan(plan["tileWidth"], plan["tileHeight"], plan["overlap"]) if plan["kind"] == "grid" else UNTILED
    )
    transforms = [np.array(m, dtype=np.float32) for m in job["transforms"]]
    bgr = merge_batch(_batch(position, keys.to_py()), transforms, tile_plan=tile_plan, load=_load)
    h, w = bgr.shape[:2]
    rgba = np.empty((h, w, 4), dtype=np.uint8)
    rgba[:, :, :3] = bgr[:, :, 2::-1]
    rgba[:, :, 3] = 255
    return [w, h, rgba.tobytes()]
