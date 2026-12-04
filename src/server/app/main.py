"""Backend API for the robot verifier panel.

    cd src/server
    uv sync
    uv run uvicorn app.main:app --port 5181 --reload

The React client (src/client) proxies /api/* here in development.
"""

import re

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field, field_validator

from . import apertus, config
from .face import FaceEngine, decode_data_url

# Base64 inflates by 4/3; the data URL prefix is small.
MAX_DATA_URL = config.MAX_IMAGE_BYTES * 4 // 3 + 100
IMAGE_URL = re.compile(r"^data:image/(jpeg|png|webp);base64,")

app = FastAPI(title="Apertus Identity Check API")
face = FaceEngine(config.YUNET_MODEL, config.SFACE_MODEL)


class ImageIn(BaseModel):
    image: str = Field(max_length=MAX_DATA_URL)

    @field_validator("image")
    @classmethod
    def is_image(cls, v: str) -> str:
        if not IMAGE_URL.match(v):
            raise ValueError("Expected a base64 JPEG, PNG or WebP data URL")
        return v


class DescribeIn(ImageIn):
    prompt: str | None = Field(default=None, max_length=2000)
    model: str = config.APERTUS_MODELS[0]


@app.get("/api/health")
def health():
    return {"ok": True, "face": face.info(), "apertus": apertus.configured(), "models": config.APERTUS_MODELS}


# Plain `def` endpoints run in FastAPI's thread pool, so OpenCV and the gateway call don't block the server.
@app.post("/api/face/embed")
def embed(body: ImageIn):
    try:
        return face.embed(decode_data_url(body.image))
    except ValueError as e:
        raise HTTPException(400, str(e)) from e


@app.post("/api/describe")
def describe(body: DescribeIn):
    try:
        return apertus.describe(body.image, body.prompt, body.model)
    except apertus.ApertusError as e:
        raise HTTPException(e.status, str(e)) from e
