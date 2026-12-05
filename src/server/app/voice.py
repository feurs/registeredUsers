"""Voice templates: a 256-number speaker embedding (WeSpeaker ResNet34, ONNX), fully local.

The robot records the guest reading a short sentence (and, later, a spoken answer) during
check-in. Only the embedding is kept; the audio is processed in memory and dropped.

Pipeline: WAV -> 16 kHz mono -> drop silence -> 80 Kaldi-style log-mel filterbanks
(25 ms windows, 10 ms hop, mean-normalised) -> ResNet34 -> 256 numbers, L2-normalised.
Two templates of the same voice are compared with cosine similarity (later, at night).
"""

import io
import time
import wave
from dataclasses import dataclass
from pathlib import Path
from threading import Lock

import numpy as np
import onnxruntime as ort

RATE = 16000
FRAME = 400  # 25 ms
HOP = 160  # 10 ms
NFFT = 512
MELS = 80
MIN_VOICED_S = 1.5  # less than this is too little to describe a voice


class VoiceError(ValueError):
    pass


def read_wav(raw: bytes) -> np.ndarray:
    """16-bit PCM WAV (any rate, mono or stereo) -> float32 mono at 16 kHz, in [-1, 1]."""
    try:
        with wave.open(io.BytesIO(raw)) as w:
            if w.getsampwidth() != 2:
                raise VoiceError("Expected 16-bit PCM WAV")
            rate, channels = w.getframerate(), w.getnchannels()
            pcm = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32768
    except (wave.Error, EOFError) as e:
        raise VoiceError("Could not read the WAV audio") from e
    if channels > 1:
        pcm = pcm.reshape(-1, channels).mean(axis=1)
    if rate != RATE and len(pcm):
        t = np.arange(int(len(pcm) * RATE / rate)) * rate / RATE
        pcm = np.interp(t, np.arange(len(pcm)), pcm).astype(np.float32)
    return pcm


def voiced(pcm: np.ndarray) -> np.ndarray:
    """Keep only the 30 ms blocks that are clearly louder than the quietest part (simple VAD)."""
    block = 480
    n = len(pcm) // block
    if n == 0:
        return pcm[:0]
    blocks = pcm[: n * block].reshape(n, block)
    energy = 10 * np.log10(np.mean(blocks**2, axis=1) + 1e-10)
    keep = energy > max(np.percentile(energy, 10) + 12, -50)
    return blocks[keep].reshape(-1)


def _mel_banks() -> np.ndarray:
    mel = lambda f: 1127.0 * np.log(1.0 + f / 700.0)  # noqa: E731 (Kaldi's mel scale)
    low, high = mel(20.0), mel(RATE / 2)
    centers = np.linspace(low, high, MELS + 2)
    bins = mel(np.arange(NFFT // 2 + 1) * RATE / NFFT)
    banks = np.zeros((MELS, NFFT // 2 + 1), dtype=np.float32)
    for m in range(MELS):
        left, center, right = centers[m], centers[m + 1], centers[m + 2]
        up = (bins - left) / (center - left)
        down = (right - bins) / (right - center)
        banks[m] = np.maximum(0, np.minimum(up, down))
    return banks


_BANKS = _mel_banks()
_WINDOW = (0.5 - 0.5 * np.cos(2 * np.pi * np.arange(FRAME) / (FRAME - 1))) ** 0.85  # Povey window


def fbank(pcm: np.ndarray) -> np.ndarray:
    """80 log-mel filterbanks per 10 ms, like Kaldi's compute-fbank (no dither), mean-normalised."""
    x = pcm * 32768  # Kaldi works on the int16 scale
    n = 1 + (len(x) - FRAME) // HOP
    if n < 1:
        raise VoiceError("Audio too short")
    frames = np.lib.stride_tricks.sliding_window_view(x, FRAME)[::HOP][:n].astype(np.float64)
    frames = frames - frames.mean(axis=1, keepdims=True)
    frames = np.concatenate([frames[:, :1] * (1 - 0.97), frames[:, 1:] - 0.97 * frames[:, :-1]], axis=1)
    power = np.abs(np.fft.rfft(frames * _WINDOW, NFFT)) ** 2
    feats = np.log(np.maximum(power @ _BANKS.T, np.finfo(np.float32).eps)).astype(np.float32)
    return feats - feats.mean(axis=0, keepdims=True)


@dataclass
class VoicePrint:
    embedding: np.ndarray  # 256 float32, L2-normalised
    seconds: float  # voiced audio used
    ms: int


class VoiceEngine:
    def __init__(self, model: Path):
        self.model_name = model.name
        self.available = model.exists()
        self._session = (
            ort.InferenceSession(str(model), providers=["CPUExecutionProvider"]) if self.available else None
        )
        self._lock = Lock()

    def info(self) -> dict:
        return {"model": self.model_name, "available": self.available}

    def embed(self, raw_wav: bytes, min_seconds: float = MIN_VOICED_S) -> VoicePrint:
        if not self._session:
            raise VoiceError(f"Voice model {self.model_name} not found in models/. See docs/robot-screen.md.")
        started = time.perf_counter()
        speech = voiced(read_wav(raw_wav))
        seconds = len(speech) / RATE
        if seconds < min_seconds:
            raise VoiceError(f"Only {seconds:.1f} s of voice; at least {min_seconds} s needed.")
        feats = fbank(speech)[None]
        with self._lock:
            emb = self._session.run(["embs"], {"feats": feats})[0][0].astype(np.float32)
        emb /= np.linalg.norm(emb) + 1e-9
        return VoicePrint(emb, round(seconds, 2), round((time.perf_counter() - started) * 1000))


def similarity(a: np.ndarray, b: np.ndarray) -> float:
    return float(np.dot(a, b) / (np.linalg.norm(a) * np.linalg.norm(b) + 1e-9))
