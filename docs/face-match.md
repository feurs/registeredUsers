# Face match prototype

Two factors at the robot: the guest shows a signed room card (QR) from reception, then
turns their head on request (liveness) while their face is compared with the template
saved on their first visit.
Face models and QR reading run on this machine. Apertus takes no part in the match.

## What exists

| Path | What it is |
|---|---|
| `src/client/` | React + Vite + TypeScript panel (port 5180): `/` home, `/verify` (card, then face), `/reception` (simulated desk that issues cards), and `/lab` (raw frame-to-frame match plus Apertus descriptions). Proxies `/api/*` to the backend. |
| `src/server/app/main.py` | FastAPI backend (port 5181): reception, card scan, face enrolment, face check, and the lab endpoints. Keeps the Apertus key out of the browser. |
| `src/server/app/cards.py` | Signs and checks room cards, draws and reads QR codes (OpenCV). |
| `src/server/app/guests.py` | In-memory guests and robot sessions, including the liveness challenge and the accept / reject decision. |
| `src/server/app/face.py` | Finds the largest face with **YuNet**, aligns it, and returns a 128-number **SFace** feature vector. |
| `src/server/app/apertus.py` | Calls the Apertus gateway for an optional frame description. |
| `src/server/app/config.py` | Reads settings from the environment and `.env.local`. |
| `src/scripts/ask.mjs` | CLI to call Apertus through the gateway (text or image). |
| `models/` | Downloaded ONNX models. Not committed (`*.onnx` is git-ignored). |

## Flow

1. **Reception** (`/reception`, `POST /api/reception/guests` with a room): creates a guest with a new `user_id` and returns a room card. The QR text is readable but signed with HMAC-SHA256, so it cannot be edited or forged:
   `RV1;uid=g_3fa9c2d1;room=214;iat=1764851400;sig=…`
2. **Robot, step 1: card** (`POST /api/card/scan`, about 4 frames a second): OpenCV looks for a QR code. A card is accepted only if the signature is valid and the guest is still checked in. The room comes from the card; nobody types it.
3. **Robot, step 2, first visit: save face** (`POST /api/enroll/{session}`, one frame): exactly one face must be in view. The server stores only the 128-number SFace template next to the card. The room is unlocked.
4. **Robot, step 2, later visits: liveness + face check** (`POST /api/verify/{session}/frame`, about 5 frames a second). Everything is decided on the server:
   - **Liveness challenge:** look straight, turn the head left and right in a **random order**, look straight again, within 12 s. The head turn is measured from YuNet's 5 landmarks: the nose's offset from the middle of the eyes, in inter-eye distances. The first straight step sets the guest's own baseline (the camera may be off-centre); a turn is ±0.25 from it. Each step must hold for a few consecutive frames.
   - **Identity:** straight-ahead frames are compared 1:1 with the saved template. **Accepted** when the challenge is done and at least 90 % of at least 6 straight-ahead frames matched. Straight steps only advance on matching frames, so the same person must be there before and after the turns.
5. **Checkout** (`DELETE /api/reception/guests/{user_id}`): deletes the template and voids the card.

Why both: the card is something the guest has, the face something they are. A stolen card fails the face check; a look-alike without the card never reaches it. The card also names the room, so the face match is 1:1 instead of a search over all guests.

Everything lives in server memory. The card signing key is random per server start (`CARD_SECRET` overrides it), so a restart checks everyone out and voids all cards.

Settings: `VERIFY_TIMEOUT` (12), `VERIFY_MIN_RATIO` (0.9), `VERIFY_MIN_FRAMES` (6), `YAW_FIRST` (0.2), `YAW_TURNED` (0.25), `YAW_STRAIGHT` (0.12).

Tested:
- End to end with a fake camera video (card for 2 s, then a still face): first visit saved the face; the second visit failed liveness although 81 of 81 frames matched the face. This is what a printed photo or a phone screen looks like to the robot.
- A frontal photo tilted up to ±60° around any axis, 35–60 cm from the camera (simulated perspective): the head-turn measure stayed within ±0.18, below the 0.25 needed for a turn.
- Challenge logic with scripted poses: live person accepted in both orders, also with an off-centre camera; photo held still, wrong order, someone else at the end, one-frame flicker and no face rejected.
- Edited cards, other QR codes and checked-out cards are rejected. A different person with a valid card failed the face match (0 of 29 frames, before liveness was added).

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

Open http://localhost:5180/reception, issue a card, and show the QR code to the webcam (photo on a phone works). Then open http://localhost:5180 and tap **Verify / Help**. The raw frame-to-frame match is at http://localhost:5180/lab; untick **Send frames to Apertus** there to keep everything local.

Backend settings via environment or `.env.local`: `FACE_MODELS_DIR`, `YUNET_MODEL`, `SFACE_MODEL`, `LLM_BASE_URL`, `LLM_API_KEY`. API docs: http://127.0.0.1:5181/docs.

## Results so far

Tested on the sample photos shipped with face-api (group photos, 3 faces each):

| Pair | SFace cosine |
|---|---|
| Same face, darkened, half size, rotated 8° | 0.836 (same) |
| 15 pairs of different people | −0.004 to 0.299 (all different) |

About 25–30 ms per frame on a laptop CPU. Not yet tested on a live camera across lighting, angles, glasses or similar-looking people.

## Limitations

- Liveness is an active challenge only. It stops a still photo or screen. It does not stop a video of the guest turning their head in the right order (the random order makes it harder), two photos of the guest turned left and right swapped quickly, or a 3D mask. Stronger: a passive anti-spoofing model (for example MiniFASNet) or a depth / IR camera on the robot.
- Head turns are not yet tested on a live webcam with real people; thresholds may need tuning.
- Templates and cards live in server memory: a restart checks everyone out.
- The first scan of a card saves whoever is in front of the camera. Whoever holds a new card first owns it; in a real hotel, reception should capture the face or the first visit should happen at the desk.
- A card is a QR code, so a photo of it works as well as the card. It only proves possession together with the face check.
- Uses the largest face in the frame; a second person close to the camera can take over.
- Face features are biometric data: any real deployment needs consent, on-premise storage, and deletion at checkout.
- Apertus (v1.5 8B/70B) can describe frames, but it is not a face matcher: its "same person %" was an unmeasured estimate, so it was removed from the match.

## Models

| Model | Version | Role | License |
|---|---|---|---|
| YuNet (OpenCV Zoo) | `face_detection_yunet_2023mar` | Face detection and landmarks | Apache-2.0 |
| SFace (OpenCV Zoo) | `face_recognition_sface_2021dec_int8` | Face feature for matching | Apache-2.0 |
| Apertus v1.5 | `apertus-v1-5-8b` / `-70b` via gateway | Optional frame description | Apache-2.0 |
