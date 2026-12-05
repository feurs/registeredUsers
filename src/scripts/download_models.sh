#!/usr/bin/env bash
# Downloads every local model the backend uses into models/ (git-ignored).
# Files that are already there are skipped. Run from anywhere:
#
#   bash src/scripts/download_models.sh
#
# FACE_MODELS_DIR overrides the folder, as in src/server/app/config.py.
# Licences: see docs/face-match.md, docs/tts.md and docs/robot-screen.md.
# Keep this list in sync with config.MODEL_FILES (the backend warns at startup about missing ones).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
DIR="${FACE_MODELS_DIR:-$ROOT/models}"
mkdir -p "$DIR"

HF=https://huggingface.co
PIPER=$HF/rhasspy/piper-voices/resolve/main
MODELS=(
  # face detection + head turns (YuNet), face template (SFace): docs/face-match.md
  "face_detection_yunet_2023mar.onnx $HF/opencv/face_detection_yunet/resolve/main/face_detection_yunet_2023mar.onnx"
  "face_recognition_sface_2021dec_int8.onnx $HF/opencv/face_recognition_sface/resolve/main/face_recognition_sface_2021dec_int8.onnx"
  # robot voices (Piper): docs/tts.md
  "en_GB-alba-medium.onnx $PIPER/en/en_GB/alba/medium/en_GB-alba-medium.onnx"
  "en_GB-alba-medium.onnx.json $PIPER/en/en_GB/alba/medium/en_GB-alba-medium.onnx.json"
  "de_DE-thorsten-medium.onnx $PIPER/de/de_DE/thorsten/medium/de_DE-thorsten-medium.onnx"
  "de_DE-thorsten-medium.onnx.json $PIPER/de/de_DE/thorsten/medium/de_DE-thorsten-medium.onnx.json"
  # voice template (WeSpeaker), speech detector (Silero VAD), lip check (MediaPipe): docs/robot-screen.md
  "voxceleb_resnet34_LM.onnx $HF/Wespeaker/wespeaker-voxceleb-resnet34-LM/resolve/main/voxceleb_resnet34_LM.onnx"
  "silero_vad.onnx https://github.com/snakers4/silero-vad/raw/v5.1.2/src/silero_vad/data/silero_vad.onnx"
  "face_landmarker.task https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task"
)

for entry in "${MODELS[@]}"; do
  name="${entry%% *}"
  url="${entry#* }"
  if [[ -s "$DIR/$name" ]]; then
    echo "ok        $name"
    continue
  fi
  echo "download  $name"
  # Into a temporary file first: a broken download never looks like a model.
  curl -fL --retry 3 --progress-bar -o "$DIR/$name.part" "$url"
  mv "$DIR/$name.part" "$DIR/$name"
done
echo "All models are in $DIR"
