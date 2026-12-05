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

# Guest storage (app/database). With a URL, guests, room cards and face templates survive
# server restarts; without one they live in server memory only.
MONGODB_URL = os.environ.get("MONGODB_CONNECTION_URL", "")
MONGODB_DATABASE = os.environ.get("MONGODB_DATABASE", "apertus_identity")

# Live face check: the guest looks straight, turns their head left and right in a random
# order, then looks straight again, all within VERIFY_TIMEOUT seconds. Accepted when the
# challenge is done and VERIFY_MIN_RATIO of at least VERIFY_MIN_FRAMES straight-ahead
# frames matched the saved template. 20 s: the robot speaks each turn instruction and plays a
# 2 s turning sound, so 12 s ran out for real guests.
VERIFY_TIMEOUT = float(os.environ.get("VERIFY_TIMEOUT", 20))
VERIFY_MIN_RATIO = float(os.environ.get("VERIFY_MIN_RATIO", 0.9))
VERIFY_MIN_FRAMES = int(os.environ.get("VERIFY_MIN_FRAMES", 6))
# Head turn, as the nose's offset from the middle of the eyes in inter-eye distances.
# About 0 when looking straight; a flat photo stays near its own value however it is tilted.
# The first straight step accepts up to YAW_FIRST (camera may be off-centre) and sets the
# guest's baseline; turns and the final straight step are measured from that baseline.
YAW_FIRST = float(os.environ.get("YAW_FIRST", 0.2))
YAW_TURNED = float(os.environ.get("YAW_TURNED", 0.25))
YAW_STRAIGHT = float(os.environ.get("YAW_STRAIGHT", 0.12))

# Text to speech (Piper). Voice files (.onnx + .onnx.json) live in MODELS_DIR.
TTS_VOICES = {
    "en": MODELS_DIR / os.environ.get("TTS_VOICE_EN", "en_GB-alba-medium.onnx"),
    "de": MODELS_DIR / os.environ.get("TTS_VOICE_DE", "de_DE-thorsten-medium.onnx"),
}
TTS_MAX_CHARS = 400

# Robot screen: the robot wakes up when a face at least this wide (share of the frame width)
# is in view. About 0.10 is 1.2-1.5 m from a laptop webcam; raise it if passers-by wake it.
PRESENCE_MIN_FACE = float(os.environ.get("PRESENCE_MIN_FACE", 0.10))
# Models per agent (all switchable in .env.local). At night on 5 Dec the shared gateway answered
# 70B in ~0.5 s and 8B in 2-5 s.
# Router, guard, checker, interviewer:
ROBOT_MODEL = os.environ.get("ROBOT_MODEL", "apertus-v1-5-70b")
# The stay agent (answers a verified guest's questions):
STAY_MODEL = os.environ.get("STAY_MODEL", "apertus-v1-5-70b")
# Seconds to wait for Apertus before giving up (the robot then says it cannot answer).
APERTUS_TIMEOUT = float(os.environ.get("APERTUS_TIMEOUT", 20))
# Speech-to-text waits less: the guest is standing there. A 70B timeout falls back to 8B once.
LISTENER_TIMEOUT = float(os.environ.get("LISTENER_TIMEOUT", 6))
# The guard agent can run on a different model (e.g. 70B) if 8B misses too many attacks.
GUARD_MODEL = os.environ.get("GUARD_MODEL", ROBOT_MODEL)
# Speech to text (Apertus v1.5 audio input). 70B gives fewer wrong-language transcripts than 8B.
# Delay test (2026-12-05 05:24 CET, commands_eval.py, 88 clips, 176 listener calls, one at a time):
#   8B  median 164 ms, p90 237 ms
#   70B median 265 ms, p90 586 ms
# Word accuracy EN/DE, same morning (4 runs of 70B, 1 of 8B with its own prompt): 70B 89-94% / 87-93%,
# 8B 83% / 71%. Measured at night, not at demo time: re-run before the demo.
# Keep 70B only while its median delay is <= 2 s; otherwise go back to apertus-v1-5-8b.
LISTENER_MODEL = os.environ.get("LISTENER_MODEL", "apertus-v1-5-70b")
# Speech detector before speech-to-text (Silero VAD v5, MIT, ONNX, in MODELS_DIR; vad.py).
# A clip with less speech than this is dropped as noise without an Apertus call. Answers can be
# one short word; commands too ("Ja" to "Shall I call the staff?"). Measured with Piper clips:
# "check in" sentence 1600 ms, "yes" 480, "ja" 288-320, "zwei eins vier" 672;
# silence, white noise, knocks, a chord 0, a hum 96.
VAD_MODEL = MODELS_DIR / os.environ.get("VAD_MODEL", "silero_vad.onnx")
VAD_MIN_SPEECH_MS = int(os.environ.get("VAD_MIN_SPEECH_MS", 250))
VAD_MIN_SPEECH_SHORT_MS = int(os.environ.get("VAD_MIN_SPEECH_SHORT_MS", 160))
# Lip check on the robot screen (MediaPipe Face Landmarker, Apache 2.0). Runs in the browser; the
# backend only serves the model file from MODELS_DIR (GET /api/models/face_landmarker.task).
LIP_MODEL = MODELS_DIR / os.environ.get("LIP_MODEL", "face_landmarker.task")
# Voice template: WeSpeaker ResNet34 (VoxCeleb2, CC BY 4.0), ONNX, in MODELS_DIR.
VOICE_MODEL = MODELS_DIR / os.environ.get("VOICE_MODEL", "voxceleb_resnet34_LM.onnx")

# Every local model file, and what stops working without it. main.py logs the missing ones at
# startup and /api/health lists them. src/scripts/download_models.sh downloads them all: keep in sync.
MODEL_FILES = {
    YUNET_MODEL: "face detection and head turns: every face step fails",
    SFACE_MODEL: "face template: every face step fails",
    **{p: f"robot voice ({lang}): the robot cannot speak" for lang, p in TTS_VOICES.items()},
    **{p.with_name(p.name + ".json"): f"robot voice settings ({lang}): the robot cannot speak" for lang, p in TTS_VOICES.items()},
    VOICE_MODEL: "voice template: no voice step, A and C get a booking question instead",
    VAD_MODEL: "speech detector: noise is sent to Apertus speech-to-text",
    LIP_MODEL: "lip check: off, anyone talking nearby can be heard",
}


def missing_models() -> dict[str, str]:
    """{file name: what stops working} for every model file not in MODELS_DIR."""
    return {p.name: what for p, what in MODEL_FILES.items() if not p.exists()}
# Voice check: cosine similarity of WeSpeaker embeddings that counts as the same voice.
# Piper test voices: same 0.68-0.86, other 0.05-0.12. Not yet measured on real people.
VOICE_THRESHOLD = float(os.environ.get("VOICE_THRESHOLD", 0.45))
# Robot check-in by profile (main.enroll_complete): the face, then the voice (A reads a sentence on
# screen, C repeats it after the robot) or one booking question (B; A when the voice failed).
ENROLL_PHRASE_WORDS = {"A": 6, "C": 5}  # longest check-in sentence per profile
# Such short sentences hold little voice, so check-in accepts less than verification
# (voice.MIN_VOICED_S = 1.5 s). Not yet measured how much worse the template gets.
# Type C also gets the 5-word sentence and this minimum at verification: they repeat it from memory.
ENROLL_MIN_VOICE_S = float(os.environ.get("ENROLL_MIN_VOICE_S", 1.0))
CHECKIN_QUESTIONS = int(os.environ.get("CHECKIN_QUESTIONS", 1))  # booking questions at check-in
# Voice check at verification: random digits (checkin.digit_phrase). Type C repeats them from memory.
# All but one must be heard, in order. Short, so the voice minimum is ENROLL_MIN_VOICE_S, not 1.5 s.
VERIFY_DIGITS = {"read": 6, "C": 4}
ENROLL_VOICE_TRIES = 3  # then A gets the booking question, C is sent to reception
# Check-in face: the same head-turn challenge as verification (main.enroll_frame). A failed
# challenge may be repeated this often; the last failure counts towards VERIFY_MAX_FAILS.
ENROLL_FACE_TRIES = int(os.environ.get("ENROLL_FACE_TRIES", 3))
# Type C cannot see the camera: more time to find it and to follow the spoken turns.
ENROLL_FACE_TIMEOUT_C = float(os.environ.get("ENROLL_FACE_TIMEOUT_C", 40))
# How long a verified guest may keep asking questions without a new check (seconds).
GRANT_SECONDS = int(os.environ.get("GRANT_SECONDS", 120))  # fixed, not extended by use
# Liveness: turned-head frames must still match the guest (lower bar than straight frames, since
# SFace is less sure on a turned face). Without it, a photo for the straight steps and someone
# else's head for the turns passed (found in review).
SFACE_THRESHOLD = 0.363  # same as face.SFACE_THRESHOLD (OpenCV recommendation)
# Lost card without a room number: the face is compared with every checked-in guest. The best match
# must lead the second best by this much, else the frame picks nobody (look-alikes stay unpicked).
LOST_OPEN_MARGIN = float(os.environ.get("LOST_OPEN_MARGIN", 0.05))
VERIFY_TURN_MIN_SIM = float(os.environ.get("VERIFY_TURN_MIN_SIM", 0.25))
# This many frames in a row with no face after the first step restart the challenge.
VERIFY_GAP_FRAMES = int(os.environ.get("VERIFY_GAP_FRAMES", 4))
# Base64 WAV from the robot screen: 16 kHz mono 16-bit, at most ~30 s.
MAX_AUDIO_B64 = 1_400_000

# Wi-Fi (script sections 10-13): shown on the robot's screen after a valid room card of a checked-in
# guest. Never spoken, never given to an Apertus agent. Fallback for rooms without their own Wi-Fi
# in room_info (rooms.py, data/rooms.json). Demo values; set real ones in the environment.
WIFI_SSID = os.environ.get("WIFI_SSID", "Rheinblick-Guest")
WIFI_PASSWORD = os.environ.get("WIFI_PASSWORD", "Rhein-Welle-2026")
# Failed verifications per guest before the robot stops and asks them to wait for staff (script 16.1).
# Counted across sessions; a success clears it, and it expires after VERIFY_FAILS_RESET seconds.
VERIFY_MAX_FAILS = int(os.environ.get("VERIFY_MAX_FAILS", 3))
VERIFY_FAILS_RESET = float(os.environ.get("VERIFY_FAILS_RESET", 900))
