# Face match prototype

The **Verify** page of the robot panel checks whether two camera frames show the same person, using
dedicated face models that run on this machine. Apertus is optional and only
describes the frame; it takes no part in the face match.

## What exists

| Path | What it is |
|---|---|
| `src/client/` | React + Vite + TypeScript panel (port 5180). Home screen with **Check in** and **Verify / Help**; `/verify` holds the camera and face match. Proxies `/api/*` to the backend. |
| `src/server/app/main.py` | FastAPI backend (port 5181): `GET /api/health`, `POST /api/face/embed`, `POST /api/describe`. Keeps the Apertus key out of the browser. |
| `src/server/app/face.py` | Finds the largest face with **YuNet**, aligns it, and returns a 128-number **SFace** feature vector. |
| `src/server/app/apertus.py` | Calls the Apertus gateway for an optional frame description. |
| `src/server/app/config.py` | Reads settings from the environment and `.env.local`. |
| `src/scripts/ask.mjs` | CLI to call Apertus through the gateway (text or image). |
| `models/` | Downloaded ONNX models. Not committed (`*.onnx` is git-ignored). |

## How the match works

1. The page grabs a frame, scales it to 512 px wide, and sends it to `/api/face/embed`.
2. The backend detects faces, aligns the largest one, and returns its SFace feature.
3. The page compares it with the previous frame's feature by cosine similarity: **same person when ≥ 0.363**, OpenCV's recommended threshold for SFace.

Frames for face matching never leave the machine and are not stored. They go to the Apertus gateway only when "Send frames to Apertus" is on.

## Run

Requirements: Node 20.19+, [uv](https://docs.astral.sh/uv/) (it installs Python 3.14 itself), a webcam.

```bash
# 1. Models (once, ~10 MB)
mkdir -p models && cd models
curl -LO https://huggingface.co/opencv/face_detection_yunet/resolve/main/face_detection_yunet_2023mar.onnx
curl -LO https://huggingface.co/opencv/face_recognition_sface/resolve/main/face_recognition_sface_2021dec_int8.onnx
cd ..

# 2. Dependencies (once)
(cd src/server && uv sync)
(cd src/client && npm install)

# 3. Apertus access (optional, only for frame descriptions): .env.local in the repo root
#    LLM_BASE_URL=...   LLM_API_KEY=...   (APERTUS_ENDPOINT / APERTUS_API_KEY also work)

# 4. Start both (two terminals)
cd src/server && uv run uvicorn app.main:app --port 5181 --reload
cd src/client && npm run dev
```

Open http://localhost:5180, tap **Verify / Help**, click **Start camera**, then **Capture frame** (or **Start live**). Untick **Send frames to Apertus** to keep everything local.

Backend settings via environment or `.env.local`: `FACE_MODELS_DIR`, `YUNET_MODEL`, `SFACE_MODEL`, `LLM_BASE_URL`, `LLM_API_KEY`. API docs: http://127.0.0.1:5181/docs.

## Results so far

Tested on the sample photos shipped with face-api (group photos, 3 faces each):

| Pair | SFace cosine |
|---|---|
| Same face, darkened, half size, rotated 8° | 0.836 (same) |
| 15 pairs of different people | −0.004 to 0.299 (all different) |

About 25–30 ms per frame on a laptop CPU. Not yet tested on a live camera across lighting, angles, glasses or similar-looking people.

## Limitations

- No liveness check: a photo held up to the camera can pass.
- Compares with the previous frame only; there is no enrolment or stored reference yet.
- Uses the largest face in the frame; a second person close to the camera can take over.
- Face features are biometric data: any real deployment needs consent, on-premise storage, and deletion at checkout.
- Apertus (v1.5 8B/70B) can describe frames, but it is not a face matcher: its "same person %" was an unmeasured estimate, so it was removed from the match.

## Models

| Model | Version | Role | License |
|---|---|---|---|
| YuNet (OpenCV Zoo) | `face_detection_yunet_2023mar` | Face detection and landmarks | Apache-2.0 |
| SFace (OpenCV Zoo) | `face_recognition_sface_2021dec_int8` | Face feature for matching | Apache-2.0 |
| Apertus v1.5 | `apertus-v1-5-8b` / `-70b` via gateway | Optional frame description | Apache-2.0 |
