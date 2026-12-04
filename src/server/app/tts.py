"""Local text to speech with Piper (ONNX voices in models/). Nothing leaves this machine.

    GET  /api/tts/voices                    -> [{lang, voice, available, sample_rate}]
    POST /api/tts {text, lang, speed}       -> audio/wav
    GET  /api/tts?text=...&lang=en&speed=1  -> audio/wav (handy as <audio src>)
    GET  /tts                               -> minimal test page

Voices load on first use. Recent phrases are cached, so the robot's fixed prompts play instantly.
"""

import io
import json
import time
import wave
from collections import OrderedDict
from pathlib import Path
from threading import Lock
from typing import Literal

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import HTMLResponse, Response
from pydantic import BaseModel, Field
from piper_tts import PiperVoice, SynthesisConfig

from . import config

Lang = Literal["en", "de"]
PAGE = Path(__file__).with_name("tts_page.html")
CACHE_SIZE = 64

router = APIRouter()


class Speaker:
    def __init__(self, voices: dict[str, Path]):
        self._paths = voices
        self._voices: dict[str, PiperVoice] = {}
        self._locks = {lang: Lock() for lang in voices}  # one ONNX session per voice, used by one thread at a time
        self._cache: OrderedDict[tuple, bytes] = OrderedDict()
        self._cache_lock = Lock()

    def voices(self) -> list[dict]:
        out = []
        for lang, path in self._paths.items():
            meta = path.with_name(path.name + ".json")
            available = path.exists() and meta.exists()
            rate = json.loads(meta.read_text())["audio"]["sample_rate"] if available else None
            out.append({"lang": lang, "voice": path.stem, "available": available, "sample_rate": rate})
        return out

    def _voice(self, lang: str) -> PiperVoice:
        # Caller holds self._locks[lang].
        if lang not in self._voices:
            path = self._paths[lang]
            if not path.exists() or not path.with_name(path.name + ".json").exists():
                raise HTTPException(503, f"Voice {path.name} (+ .json) not found in {path.parent}. See docs/tts.md.")
            self._voices[lang] = PiperVoice.load(path)
        return self._voices[lang]

    def speak(self, text: str, lang: str, speed: float) -> tuple[bytes, int, bool]:
        """Returns (wav bytes, ms, from cache)."""
        started = time.perf_counter()
        key = (lang, text, round(speed, 2))
        with self._cache_lock:
            if key in self._cache:
                self._cache.move_to_end(key)
                return self._cache[key], round((time.perf_counter() - started) * 1000), True

        buf = io.BytesIO()
        with self._locks[lang]:
            voice = self._voice(lang)
            with wave.open(buf, "wb") as wav:
                voice.synthesize_wav(text, wav, syn_config=SynthesisConfig(length_scale=1 / speed))
        audio = buf.getvalue()

        with self._cache_lock:
            self._cache[key] = audio
            while len(self._cache) > CACHE_SIZE:
                self._cache.popitem(last=False)
        return audio, round((time.perf_counter() - started) * 1000), False


speaker = Speaker(config.TTS_VOICES)


class SpeakIn(BaseModel):
    text: str = Field(min_length=1, max_length=config.TTS_MAX_CHARS)
    lang: Lang = "en"
    speed: float = Field(default=1.0, ge=0.5, le=2.0)


def _wav(body: SpeakIn) -> Response:
    text = " ".join(body.text.split())
    if not text:
        raise HTTPException(400, "Text is empty")
    audio, ms, cached = speaker.speak(text, body.lang, body.speed)
    return Response(audio, media_type="audio/wav", headers={"X-TTS-Ms": str(ms), "X-TTS-Cached": str(cached).lower()})


@router.get("/api/tts/voices")
def voices():
    return speaker.voices()


@router.post("/api/tts")
def speak(body: SpeakIn):
    return _wav(body)


@router.get("/api/tts")
def speak_get(
    text: str = Query(min_length=1, max_length=config.TTS_MAX_CHARS),
    lang: Lang = "en",
    speed: float = Query(default=1.0, ge=0.5, le=2.0),
):
    return _wav(SpeakIn(text=text, lang=lang, speed=speed))


@router.get("/tts", response_class=HTMLResponse)
def test_page():
    return PAGE.read_text()
