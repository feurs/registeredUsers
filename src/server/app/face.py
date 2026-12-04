"""Face detection (YuNet) and face features (SFace), fully local.

Images are processed in memory and never stored. Matching is cosine similarity of
two features: same person when >= 0.363, OpenCV's recommended threshold for SFace.
"""

import base64
import os
import time
from pathlib import Path
from threading import Lock

os.environ.setdefault("OPENCV_LOG_LEVEL", "ERROR")  # OpenCV 5 warns about DNN targets on load; harmless
import cv2  # noqa: E402
import numpy as np  # noqa: E402


def decode_data_url(data_url: str) -> np.ndarray:
    if not data_url.startswith("data:image/") or "," not in data_url:
        raise ValueError("Expected an image data URL")
    raw = base64.b64decode(data_url.split(",", 1)[1])
    img = cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_COLOR)
    if img is None:
        raise ValueError("Could not decode image")
    return img


class FaceEngine:
    def __init__(self, detector: Path, recognizer: Path):
        for path in (detector, recognizer):
            if not path.exists():
                raise RuntimeError(f"Face model not found: {path}. See docs/face-match.md for the download.")
        self.detector_name = detector.name
        self.recognizer_name = recognizer.name
        self._detector = cv2.FaceDetectorYN.create(str(detector), "", (320, 320), 0.8, 0.3, 5000)
        self._recognizer = cv2.FaceRecognizerSF.create(str(recognizer), "")
        self._lock = Lock()  # OpenCV DNN nets are not safe to share across threads

    def info(self) -> dict:
        return {"detector": self.detector_name, "recognizer": self.recognizer_name, "opencv": cv2.__version__}

    def embed(self, img: np.ndarray) -> dict:
        started = time.perf_counter()
        h, w = img.shape[:2]
        with self._lock:
            self._detector.setInputSize((w, h))
            _, faces = self._detector.detect(img)
            if faces is None or len(faces) == 0:
                return {"face": False, "faces": 0, "ms": _ms(started)}
            # Largest face = the person standing in front of the robot.
            face = max(faces, key=lambda f: f[2] * f[3])
            aligned = self._recognizer.alignCrop(img, face)
            feature = self._recognizer.feature(aligned).flatten()
        return {
            "face": True,
            "faces": int(len(faces)),
            "score": round(float(face[14]), 3),
            "box": [round(float(v)) for v in face[:4]],
            "feature": [round(float(v), 6) for v in feature],
            "ms": _ms(started),
        }


def _ms(started: float) -> int:
    return round((time.perf_counter() - started) * 1000)
