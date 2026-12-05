"""Speech detector: is there a human voice in this clip at all? (Silero VAD v5, ONNX, MIT licence.)

The robot screen sends a clip whenever the room gets loud. A cough, a door, music or people
chatting nearby are loud too. This check runs locally in a few milliseconds, before any Apertus
call: a clip with too little speech never reaches speech-to-text, so noise costs no gateway call
and cannot turn into a made-up transcript.

The model looks at 32 ms windows (512 samples at 16 kHz) and gives each a speech probability.
We count the windows above THRESHOLD. Without the model file the check is skipped (every clip
passes), as before.
"""

import time
from pathlib import Path
from threading import Lock

import numpy as np
import onnxruntime as ort

from .voice import RATE, VoiceError, read_wav

WINDOW = 512  # samples per step at 16 kHz (32 ms)
CONTEXT = 64  # the model expects the last 64 samples of the previous window in front of each one
THRESHOLD = 0.5  # speech probability per window (Silero's own default)
WINDOW_MS = WINDOW * 1000 // RATE


class SpeechDetector:
    def __init__(self, model: Path):
        self.model = model
        self.available = model.exists()
        self._session = ort.InferenceSession(str(model), providers=["CPUExecutionProvider"]) if self.available else None
        self._lock = Lock()  # the model keeps state between windows: one clip at a time

    def info(self) -> dict:
        return {"model": self.model.name, "available": self.available}

    def speech_ms(self, raw_wav: bytes) -> tuple[int, int]:
        """(milliseconds of speech, ms it took). Raises VoiceError for a broken WAV."""
        started = time.perf_counter()
        pcm = read_wav(raw_wav)
        n = len(pcm) // WINDOW
        if not self._session or n == 0:
            return 0, round((time.perf_counter() - started) * 1000)
        windows = pcm[: n * WINDOW].reshape(n, WINDOW)
        state = np.zeros((2, 1, 128), dtype=np.float32)
        context = np.zeros((1, CONTEXT), dtype=np.float32)
        sr = np.array(RATE, dtype=np.int64)
        speech = 0
        with self._lock:
            for w in windows:
                x = np.concatenate([context, w[None, :]], axis=1)
                prob, state = self._session.run(None, {"input": x, "state": state, "sr": sr})
                context = x[:, -CONTEXT:]
                speech += float(prob[0, 0]) >= THRESHOLD
        return speech * WINDOW_MS, round((time.perf_counter() - started) * 1000)


__all__ = ["SpeechDetector", "VoiceError"]
