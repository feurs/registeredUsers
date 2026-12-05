"""Face detection (YuNet) and face templates (SFace), fully local.

Images are processed in memory and never stored. Two templates match when their
cosine similarity is >= 0.363, OpenCV's recommended threshold for SFace.
"""

from __future__ import annotations

import base64
import os
import time
from dataclasses import dataclass
from pathlib import Path
from threading import Lock

os.environ.setdefault("OPENCV_LOG_LEVEL", "ERROR")  # OpenCV 5 warns about DNN targets on load; harmless
import cv2  # noqa: E402
import numpy as np  # noqa: E402

SFACE_THRESHOLD = 0.363


def decode_data_url(data_url: str) -> np.ndarray:
    if not data_url.startswith("data:image/") or "," not in data_url:
        raise ValueError("Expected an image data URL")
    raw = base64.b64decode(data_url.split(",", 1)[1])
    img = cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_COLOR)
    if img is None:
        raise ValueError("Could not decode image")
    return img


def cosine(a: np.ndarray, b: np.ndarray) -> float:
    return float(np.dot(a, b) / (np.linalg.norm(a) * np.linalg.norm(b)))


@dataclass
class FaceScan:
    faces: int
    ms: int
    score: float = 0.0  # detection confidence of the largest face
    box: list[int] | None = None
    feature: np.ndarray | None = None  # 128-number SFace template of the largest face
    landmarks: np.ndarray | None = None  # 5 x (x, y): right eye, left eye, nose tip, right and left mouth corner

    @property
    def yaw(self) -> float | None:
        """Head turn: the nose's offset along the eye line, in inter-eye distances, measured
        from the middle of the eyes. Positive = the person turned to their left. In-plane
        rotation and scale cancel out."""
        if self.landmarks is None:
            return None
        right_eye, left_eye, nose = self.landmarks[0], self.landmarks[1], self.landmarks[2]
        eye_line = left_eye - right_eye
        return round(float(np.dot(nose - (left_eye + right_eye) / 2, eye_line) / np.dot(eye_line, eye_line)), 3)

    @property
    def found(self) -> bool:
        return self.feature is not None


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

    def presence(self, img: np.ndarray) -> Presence:
        """YuNet only, for the robot's idle screen: ~10 ms per frame, nothing kept."""
        started = time.perf_counter()
        h, w = img.shape[:2]
        with self._lock:
            self._detector.setInputSize((w, h))
            _, faces = self._detector.detect(img)
        if faces is None or len(faces) == 0:
            return Presence(faces=0, ms=_ms(started))
        x, _, fw, _ = max(faces, key=lambda f: f[2] * f[3])[:4]
        return Presence(faces=int(len(faces)), ms=_ms(started), size=round(float(fw / w), 3), x=round(float((x + fw / 2) / w), 3))

    def scan(self, img: np.ndarray) -> FaceScan:
        started = time.perf_counter()
        h, w = img.shape[:2]
        with self._lock:
            self._detector.setInputSize((w, h))
            _, faces = self._detector.detect(img)
            if faces is None or len(faces) == 0:
                return FaceScan(faces=0, ms=_ms(started))
            # Largest face = the person standing in front of the robot.
            face = max(faces, key=lambda f: f[2] * f[3])
            aligned = self._recognizer.alignCrop(img, face)
            feature = self._recognizer.feature(aligned).flatten().astype(np.float32)
        return FaceScan(
            faces=int(len(faces)),
            ms=_ms(started),
            score=round(float(face[14]), 3),
            box=[round(float(v)) for v in face[:4]],
            feature=feature,
            landmarks=face[4:14].reshape(5, 2).astype(np.float32),
        )


@dataclass
class Presence:
    """Is someone standing close to the robot? Detection only: no face template is made."""

    faces: int
    ms: int
    size: float = 0.0  # width of the largest face as a share of the frame width (bigger = closer)
    x: float = 0.5  # horizontal centre of that face, 0 = left edge of the image, 1 = right edge


def _ms(started: float) -> int:
    return round((time.perf_counter() - started) * 1000)
