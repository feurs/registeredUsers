# Text to speech (Piper)

The robot's voice, generated on this machine with [Piper](https://github.com/OHF-Voice/piper1-gpl).
No audio or text leaves the machine. Apertus can write what the robot says, in the guest's
language; Piper turns it into speech.

## What exists

| Path | What it is |
|---|---|
| `src/server/app/tts.py` | Loads the voices on first use, synthesises WAV, caches the last 64 phrases. Endpoints below. |
| `src/server/app/tts_page.html` | Minimal test page at http://127.0.0.1:5181/tts. |
| `models/*.onnx`, `*.onnx.json` | Voice files. Not committed. |

Not wired into the panel yet.

## Run

```bash
# Voices (once, ~63 MB each)
cd models
curl -LO https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_GB/alba/medium/en_GB-alba-medium.onnx
curl -LO https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_GB/alba/medium/en_GB-alba-medium.onnx.json
curl -LO https://huggingface.co/rhasspy/piper-voices/resolve/main/de/de_DE/thorsten/medium/de_DE-thorsten-medium.onnx
curl -LO https://huggingface.co/rhasspy/piper-voices/resolve/main/de/de_DE/thorsten/medium/de_DE-thorsten-medium.onnx.json
cd ..

# Backend (piper-tts is in pyproject.toml)
cd src/server && uv sync && uv run uvicorn app.main:app --port 5181 --reload
```

Open http://127.0.0.1:5181/tts, type or pick a phrase, choose the language and speed, and press **Speak**.

## API

| Call | Result |
|---|---|
| `GET /api/tts/voices` | `[{lang, voice, available, sample_rate}]` |
| `POST /api/tts` `{"text": "...", "lang": "en" \| "de", "speed": 0.5–2}` | `audio/wav`. Headers `X-TTS-Ms` (synthesis time) and `X-TTS-Cached`. |
| `GET /api/tts?text=...&lang=de&speed=1` | Same, usable directly as `<audio src>`. |

Text up to 400 characters. Other voices: set `TTS_VOICE_EN` / `TTS_VOICE_DE` to another file name in `models/`.

## Voices

| Lang | Voice | Dataset license | Notes |
|---|---|---|---|
| en | `en_GB-alba-medium` | CC BY 4.0 (University of Edinburgh) | British English, female |
| de | `de_DE-thorsten-medium` | CC0 | Standard German, male |

Chosen for clear licenses: several popular English Piper voices (`lessac`, `hfc_female`) are
trained on non-commercial data, and `amy` has no clear license. There is no Swiss German voice.

The Piper engine (`piper-tts` 1.9, from piper1-gpl) is GPL-3.0; the older MIT-licensed Piper is archived.

## Limitations

- Quality is good but recognisably synthetic; not ElevenLabs level.
- Standard German only; no Swiss German, French or Italian voice installed yet (Piper has FR and IT voices).
- Numbers and abbreviations are read by espeak rules; check room numbers and times in both languages.
