"""Playwright-only ASGI entry point. Each browser test gets a fresh file-backed FastAPI app."""

import os
from pathlib import Path
from tempfile import TemporaryDirectory, gettempdir
from unittest.mock import patch
from uuid import uuid4

from fastapi import FastAPI, Request
from starlette.responses import PlainTextResponse

# Set isolation before importing the module-level backend app, even with a configured backend/.env.
os.environ["MINDCANVAS_DATA_DIR"] = str(
    Path(gettempdir()) / f"mindcanvas-e2e-{uuid4().hex}"
)
for name in (
    "OPENAI_API_KEY",
    "OPENAI_MODEL",
    "OPENAI_BASE_URL",
    "LLM_API_KEY",
    "LLM_MODEL_ID",
    "LLM_BASE_URL",
):
    os.environ.pop(name, None)
with patch("dotenv.dotenv_values", return_value={}):
    from backend.main import create_app

app = FastAPI()
sessions: dict[str, tuple[FastAPI, TemporaryDirectory]] = {}


@app.get("/api/__e2e__/ready")
async def ready():
    return {"ready": True}


@app.post("/api/__e2e__/session")
async def start_session():
    token = uuid4().hex
    folder = TemporaryDirectory(prefix="mindcanvas-e2e-")
    sessions[token] = (create_app(data_dir=Path(folder.name)), folder)
    return {"token": token}


@app.delete("/api/__e2e__/session/{token}")
async def finish_session(token: str):
    _, folder = sessions.pop(token)
    folder.cleanup()
    return {"closed": True}


async def dispatch(scope, receive, send):
    token = Request(scope).headers.get("x-mindcanvas-test", "")
    session = sessions.get(token)
    if session is None:
        await PlainTextResponse("Missing test session", 403)(scope, receive, send)
        return
    await session[0](scope, receive, send)


app.mount("/", dispatch)
