# Face match prototype

The robot panel checks a guest in by storing a face template for their room, then
verifies them later by comparing 5 seconds of live camera frames with that template.
Face models run on this machine. Apertus takes no part in the face match.

## What exists

| Path | What it is |
|---|---|
| `src/client/` | React + Vite + TypeScript panel (port 5180): `/` home, `/check-in`, `/verify`, and `/lab` (raw frame-to-frame match plus Apertus descriptions). Proxies `/api/*` to the backend. |
| `src/server/app/main.py` | FastAPI backend (port 5181). Check-in, verify sessions, guest list, and the lab endpoints. Keeps the Apertus key out of the browser. |
| `src/server/app/guests.py` | In-memory guest templates and verify sessions, including the 5 s / 90 % decision. |
| `src/server/app/face.py` | Finds the largest face with **YuNet**, aligns it, and returns a 128-number **SFace** feature vector. |
| `src/server/app/apertus.py` | Calls the Apertus gateway for an optional frame description. |
| `src/server/app/config.py` | Reads settings from the environment and `.env.local`. |
| `src/scripts/ask.mjs` | CLI to call Apertus through the gateway (text or image). |
| `models/` | Downloaded ONNX models. Not committed (`*.onnx` is git-ignored). |

## Check-in and verify

1. **Check in** (`POST /api/check-in`, room + one frame): the frame must show exactly one face. The server keeps only the room number and the 128-number SFace template, in memory. No photo is stored; checkout (`DELETE /api/guests/{room}`) or a server restart deletes it.
2. **Verify** (`POST /api/verify` with the room, then `POST /api/verify/{session}/frame` about 5 times a second): each frame is compared 1:1 with that room's template. After 5 s the server decides: **accepted** when at least 10 frames arrived and at least 90 % matched. Frames with no face count as misses. The decision is made on the server, not in the browser.

Settings: `VERIFY_SECONDS` (5), `VERIFY_MIN_RATIO` (0.9), `VERIFY_MIN_FRAMES` (10).

Tested with face crops from the sample photos: same face with random brightness changes, 28 of 28 frames matched (accepted). Different person, 0 of 28 (rejected). Same face with 30 % of frames blank, 22 of 29 (rejected).

## How the match works (lab page)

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

Open http://localhost:5180, tap **Check in**, enter a room and check in, then tap **Verify now**. The raw frame-to-frame match is at http://localhost:5180/lab; untick **Send frames to Apertus** there to keep everything local.

Backend settings via environment or `.env.local`: `FACE_MODELS_DIR`, `YUNET_MODEL`, `SFACE_MODEL`, `LLM_BASE_URL`, `LLM_API_KEY`. API docs: http://127.0.0.1:5181/docs.

### Two laptops over Tailscale

The camera (iPhone via Continuity Camera) is on one Mac, the backend on another (the MacBook Air). Both machines join the same tailnet.

```bash
# Backend machine (MacBook Air): models/ and .env.local with LLM_* as above, then
sh src/scripts/serve-tailscale.sh          # prints http://100.x.y.z:5181

# Camera machine: in the repo-root .env.local
#   API_TARGET=http://100.x.y.z:5181
cd src/client && npm run dev               # logs "[vite] /api -> http://100.x.y.z:5181"
```

The browser still opens http://localhost:5180 on the camera machine, so camera access needs no HTTPS. The backend listens on the Tailscale address only, not on the venue Wi-Fi. Frames travel between the two laptops inside Tailscale's WireGuard tunnel; this split is for development only, a deployment runs both parts on one on-premises machine.

### Panel on the iPhone itself (front camera)

Continuity Camera only gives the Mac the iPhone's rear camera. To use the front camera, the iPhone becomes the robot screen: it joins the tailnet and opens the panel over HTTPS (needed for camera access in Safari).

```bash
# Camera Mac, with the client running (npm run dev). Once per tailnet: enable Serve when asked.
tailscale serve --bg --https=443 http://127.0.0.1:5180
# iPhone (Tailscale app, same account): open https://<mac-name>.<tailnet>.ts.net
```

On a phone the client asks for the front ("user") camera; on a laptop it prefers a connected iPhone (Continuity Camera). `tailscale serve reset` stops publishing.

## Results so far

Tested on the sample photos shipped with face-api (group photos, 3 faces each):

| Pair | SFace cosine |
|---|---|
| Same face, darkened, half size, rotated 8° | 0.836 (same) |
| 15 pairs of different people | −0.004 to 0.299 (all different) |

About 25–30 ms per frame on a laptop CPU. Not yet tested on a live camera across lighting, angles, glasses or similar-looking people.

## Limitations

- No liveness check: a photo or phone screen held still in front of the camera passes all 5 seconds. Consistency over time is not proof of a live person.
- Templates live in server memory: a restart checks everyone out.
- Uses the largest face in the frame; a second person close to the camera can take over.
- Face features are biometric data: any real deployment needs consent, on-premise storage, and deletion at checkout.
- Apertus (v1.5 8B/70B) can describe frames, but it is not a face matcher: its "same person %" was an unmeasured estimate, so it was removed from the match.

## Models

| Model | Version | Role | License |
|---|---|---|---|
| YuNet (OpenCV Zoo) | `face_detection_yunet_2023mar` | Face detection and landmarks | Apache-2.0 |
| SFace (OpenCV Zoo) | `face_recognition_sface_2021dec_int8` | Face feature for matching | Apache-2.0 |
| Apertus v1.5 | `apertus-v1-5-8b` / `-70b` via gateway | Optional frame description | Apache-2.0 |
