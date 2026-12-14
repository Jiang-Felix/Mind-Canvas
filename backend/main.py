"""Run from the project directory with python -m uvicorn backend.main:app."""

import json
import os
from contextlib import asynccontextmanager
from pathlib import Path

import httpx
from dotenv import dotenv_values
from fastapi import FastAPI
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, StreamingResponse
from openai import AsyncOpenAI

from .orchestrator import AgentError, Orchestrator
from .schemas import Ask, ChatRequest, Consolidate, Evaluate, Explain, Material, Plan
from .workspace import workspace_router

PROJECT_ROOT = Path(__file__).resolve().parent.parent


def create_app(
    model: str | None = None,
    client: AsyncOpenAI | None = None,
    config_error: str = "",
    data_dir: Path | None = None,
    *,
    missing_key: bool = False,
):
    service = Orchestrator(model, client, config_error, missing_key=missing_key)

    @asynccontextmanager
    async def lifespan(_app):
        try:
            yield
        finally:
            if client:
                await client.close()

    api = FastAPI(title="MindCanvas", lifespan=lifespan)
    directory = data_dir or Path(os.getenv("MINDCANVAS_DATA_DIR") or "data")
    api.include_router(workspace_router(PROJECT_ROOT / directory))

    @api.exception_handler(RequestValidationError)
    async def invalid_request(_, error):
        issue = error.errors()[0]
        # The frontend logs this detail. Paths may contain arbitrary extra
        # keys or per-concept map keys, so retain only the schema location.
        path = issue["loc"][1:]
        if issue["type"] == "extra_forbidden":
            path = path[:-1]
        for index, item in enumerate(path):
            if item in {"brain_positions", "initial_mastery"}:
                path = path[: index + 1]
                break
        field = ".".join(map(str, path))
        message = f"请检查「{field or '请求'}」的内容与格式。"
        if field == "text":
            message = "请提供 1 至 100000 字的学习材料。"
        elif not field and issue["type"] == "value_error":
            message = issue["msg"].removeprefix("Value error, ")
        return JSONResponse({"detail": message}, status_code=422)

    @api.exception_handler(AgentError)
    async def agent_failure(_, error):
        return JSONResponse({"detail": str(error)}, status_code=error.status)

    async def invoke(data, stream: bool = False):
        if stream:
            return StreamingResponse(
                stream_events(data),
                media_type="text/event-stream",
                headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
            )
        event = await anext(service.run(data))
        return event["result"]

    async def stream_events(data):
        try:
            async for event in service.run(data, stream=True):
                yield f"data: {json.dumps(event, ensure_ascii=False)}\n\n"
        except AgentError as exc:
            yield (
                "data: " + json.dumps({"error": str(exc)}, ensure_ascii=False) + "\n\n"
            )

    @api.get("/api/health")
    async def health():
        return await service.health()

    @api.post("/api/health/test")
    async def test_model():
        return await service.health(test=True)

    @api.post("/api/agents/decompose")
    async def decompose(data: Material):
        return await invoke(data)

    @api.post("/api/agents/chat")
    async def chat(data: ChatRequest, stream: bool = False):
        return await invoke(data, stream)

    @api.post("/api/agents/analogy")
    async def analogy(data: Explain, stream: bool = False):
        return await invoke(data, stream)

    @api.post("/api/agents/socratic/ask")
    async def ask(data: Ask):
        return await invoke(data)

    @api.post("/api/agents/socratic/evaluate")
    async def evaluate(data: Evaluate):
        return await invoke(data)

    @api.post("/api/agents/consolidate")
    async def consolidate(data: Consolidate):
        return await invoke(data)

    @api.post("/api/agents/plan")
    async def plan(data: Plan):
        return await invoke(data)

    return api


def configured_app():
    sources = [
        os.environ,
        dotenv_values(PROJECT_ROOT / "backend/.env", encoding="utf-8-sig"),
        dotenv_values(PROJECT_ROOT / ".env", encoding="utf-8-sig"),
    ]

    def setting(*names: str):
        for source in sources:
            for name in names:
                value = (source.get(name) or "").strip()
                if value:
                    return value
        return ""

    key = setting("OPENAI_API_KEY", "LLM_API_KEY")
    model = setting("OPENAI_MODEL", "LLM_MODEL_ID")
    base = setting("OPENAI_BASE_URL", "LLM_BASE_URL")
    directory = Path(setting("MINDCANVAS_DATA_DIR") or "data")
    if not key and not model:
        return create_app(data_dir=directory)
    if not key or not model:
        return create_app(
            model or None,
            data_dir=directory,
            missing_key=not key,
            config_error="请同时设置 OPENAI_API_KEY 和 OPENAI_MODEL，或 LLM_API_KEY 和 LLM_MODEL_ID。",
        )
    if base:
        try:
            url = httpx.URL(base)
            valid_url = url.scheme in {"http", "https"} and bool(url.host)
        except httpx.InvalidURL:
            valid_url = False
        if not valid_url:
            return create_app(
                model,
                data_dir=directory,
                config_error="请检查 OPENAI_BASE_URL 或 LLM_BASE_URL 的地址格式。",
            )
    client = AsyncOpenAI(
        api_key=key, base_url=base or None, max_retries=0, timeout=90.0
    )
    return create_app(model, client, data_dir=directory)


app = configured_app()
