"""Minimal client for the Apertus gateway (OpenAI-compatible chat completions)."""

import json
import time
import urllib.error
import urllib.request

from . import config


class ApertusError(Exception):
    def __init__(self, message: str, status: int = 502):
        super().__init__(message)
        self.status = status  # 504: the gateway did not answer in time

    @property
    def timed_out(self) -> bool:
        return self.status == 504


def configured() -> bool:
    return bool(config.LLM_BASE_URL and config.LLM_API_KEY)


def chat(model: str, content: list | str, max_tokens: int = 200) -> dict:
    return complete(model, [{"role": "user", "content": content}], max_tokens)


def complete(
    model: str, messages: list[dict], max_tokens: int = 200, temperature: float = 0, timeout: float | None = None
) -> dict:
    """One chat completion over a full message list (system / user / assistant)."""
    if not configured():
        raise ApertusError("Apertus is not configured: set LLM_BASE_URL and LLM_API_KEY in .env.local", 503)
    body = json.dumps({
        "model": model if model in config.APERTUS_MODELS else config.APERTUS_MODELS[0],
        "temperature": temperature,
        "max_tokens": max_tokens,
        "messages": messages,
    }).encode()
    req = urllib.request.Request(
        f"{config.LLM_BASE_URL}/chat/completions",
        data=body,
        headers={"Authorization": f"Bearer {config.LLM_API_KEY}", "Content-Type": "application/json"},
    )
    started = time.perf_counter()
    try:
        with urllib.request.urlopen(req, timeout=timeout or config.APERTUS_TIMEOUT) as res:
            data = json.load(res)
    except urllib.error.HTTPError as e:
        raise ApertusError(f"Gateway {e.code}: {e.read().decode(errors='replace')[:300]}", 504 if e.code == 504 else 502) from e
    except urllib.error.URLError as e:
        timed_out = isinstance(e.reason, TimeoutError)
        raise ApertusError(f"Gateway unreachable: {e.reason}", 504 if timed_out else 502) from e
    except TimeoutError as e:  # read timeout
        raise ApertusError("Gateway timeout", 504) from e
    except (OSError, ValueError) as e:  # dropped connection, bad JSON
        raise ApertusError(f"Gateway error: {type(e).__name__}") from e
    return {
        "text": data["choices"][0]["message"].get("content") or "",
        "model": data.get("model", model),
        "ms": round((time.perf_counter() - started) * 1000),
    }


def describe(image: str, prompt: str | None, model: str) -> dict:
    text = (prompt or "").strip() or "Describe what you see in one or two sentences."
    return chat(model, [{"type": "text", "text": text}, {"type": "image_url", "image_url": {"url": image}}])
