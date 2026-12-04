"""Settings from the environment, with `.env.local` / `.env` in the repo root as fallback."""

import os
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]


def _load_env_files() -> None:
    for name in (".env.local", ".env"):
        path = ROOT / name
        if not path.exists():
            continue
        for line in path.read_text().splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            os.environ.setdefault(key.strip(), value.strip().strip("'\""))


_load_env_files()

# Apertus gateway (OpenAI-compatible). LLM_* is the name the submission template expects.
LLM_BASE_URL = (os.environ.get("LLM_BASE_URL") or os.environ.get("APERTUS_ENDPOINT") or "").rstrip("/")
LLM_API_KEY = os.environ.get("LLM_API_KEY") or os.environ.get("APERTUS_API_KEY") or ""
APERTUS_MODELS = ("apertus-v1-5-8b", "apertus-v1-5-70b")

# Local face models (OpenCV Zoo).
MODELS_DIR = Path(os.environ.get("FACE_MODELS_DIR", ROOT / "models"))
YUNET_MODEL = MODELS_DIR / os.environ.get("YUNET_MODEL", "face_detection_yunet_2023mar.onnx")
SFACE_MODEL = MODELS_DIR / os.environ.get("SFACE_MODEL", "face_recognition_sface_2021dec_int8.onnx")

MAX_IMAGE_BYTES = 5 * 1024 * 1024

# Live verification: compare frames for VERIFY_SECONDS; accept when at least
# VERIFY_MIN_FRAMES arrived and VERIFY_MIN_RATIO of them matched the room's template.
VERIFY_SECONDS = float(os.environ.get("VERIFY_SECONDS", 5))
VERIFY_MIN_RATIO = float(os.environ.get("VERIFY_MIN_RATIO", 0.9))
VERIFY_MIN_FRAMES = int(os.environ.get("VERIFY_MIN_FRAMES", 10))
