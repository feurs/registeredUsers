#!/usr/bin/env python3
"""Local face service: OpenCV YuNet (detection) + SFace (recognition).

Runs fully on this machine; images are processed in memory and never stored.

    .venv/bin/pip install -r src/face-service/requirements.txt
    .venv/bin/python src/face-service/face_service.py        # http://127.0.0.1:5181

POST /embed   {"image": "data:image/jpeg;base64,..."}
    -> {"face": bool, "faces": n, "score": float, "box": [x,y,w,h], "feature": [128 floats], "ms": int}
GET  /health  -> {"ok": true, "detector": ..., "recognizer": ...}

Matching (done by the caller): cosine similarity of two features,
same person when >= 0.363 (OpenCV's recommended threshold for SFace).
"""

import base64
import json
import os
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Lock

os.environ.setdefault("OPENCV_LOG_LEVEL", "ERROR")  # OpenCV 5 warns about DNN targets on load; harmless
import cv2  # noqa: E402
import numpy as np

ROOT = Path(__file__).resolve().parents[2]
MODELS = Path(os.environ.get("FACE_MODELS_DIR", ROOT / "models"))
DETECTOR = MODELS / os.environ.get("YUNET_MODEL", "face_detection_yunet_2023mar.onnx")
RECOGNIZER = MODELS / os.environ.get("SFACE_MODEL", "face_recognition_sface_2021dec_int8.onnx")
PORT = int(os.environ.get("FACE_SERVICE_PORT", 5181))
MAX_BODY = 5 * 1024 * 1024

for path in (DETECTOR, RECOGNIZER):
    if not path.exists():
        raise SystemExit(f"Model not found: {path}")

detector = cv2.FaceDetectorYN.create(str(DETECTOR), "", (320, 320), 0.8, 0.3, 5000)
recognizer = cv2.FaceRecognizerSF.create(str(RECOGNIZER), "")
lock = Lock()  # OpenCV DNN nets are not safe to share across threads


def decode(data_url: str) -> np.ndarray:
    if not data_url.startswith("data:image/"):
        raise ValueError("Expected an image data URL")
    raw = base64.b64decode(data_url.split(",", 1)[1])
    img = cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_COLOR)
    if img is None:
        raise ValueError("Could not decode image")
    return img


def embed(img: np.ndarray) -> dict:
    started = time.perf_counter()
    h, w = img.shape[:2]
    with lock:
        detector.setInputSize((w, h))
        _, faces = detector.detect(img)
        if faces is None or len(faces) == 0:
            return {"face": False, "faces": 0, "ms": round((time.perf_counter() - started) * 1000)}
        # Largest face = the person standing at the kiosk.
        face = max(faces, key=lambda f: f[2] * f[3])
        aligned = recognizer.alignCrop(img, face)
        feature = recognizer.feature(aligned).flatten()
    return {
        "face": True,
        "faces": int(len(faces)),
        "score": round(float(face[14]), 3),
        "box": [round(float(v)) for v in face[:4]],
        "feature": [round(float(v), 6) for v in feature],
        "ms": round((time.perf_counter() - started) * 1000),
    }


class Handler(BaseHTTPRequestHandler):
    def send(self, status: int, data: dict) -> None:
        body = json.dumps(data).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/health":
            return self.send(200, {"ok": True, "detector": DETECTOR.name, "recognizer": RECOGNIZER.name, "opencv": cv2.__version__})
        self.send(404, {"error": "Not found"})

    def do_POST(self):
        if self.path != "/embed":
            return self.send(404, {"error": "Not found"})
        length = int(self.headers.get("Content-Length", 0))
        if length > MAX_BODY:
            return self.send(413, {"error": "Image too large"})
        try:
            payload = json.loads(self.rfile.read(length))
            self.send(200, embed(decode(payload.get("image", ""))))
        except ValueError as e:
            self.send(400, {"error": str(e)})

    def log_message(self, *args):  # keep the console quiet; nothing about images is logged
        pass


if __name__ == "__main__":
    print(f"Face service on http://127.0.0.1:{PORT} ({DETECTOR.name}, {RECOGNIZER.name}, OpenCV {cv2.__version__})")
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
