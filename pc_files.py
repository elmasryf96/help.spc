"""📁 مرفقات البورتال على جهاز المكتب (1 يناير 2027)

الملف بيعدّي من هنا وبس، مابيتخزنش على السيرفر:
  Apps Script (بعد ما يتأكد من صلاحية الموظف) -> السيرفر -> البرنامج اللي على جهاز المكتب، والعكس.
الجهاز هو اللي بيتصل بالسيرفر ويستنى شغل، فمفيش أي باب مفتوح من الإنترنت للجهاز.
البرنامج نفسه في tools/pc-files.
"""
import asyncio
import hashlib
import hmac
import os
import re
import secrets
import time
from collections import deque
from datetime import datetime, timedelta

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse, Response

# بصمة مفتاح الجهاز (SHA-256). المفتاح نفسه على الجهاز بس، والبصمة ماينفعش يترجع منها المفتاح، فوجودها هنا آمن.
# لو الجهاز اتغير: شغّل install.ps1 على الجديد وحط البصمة اللي بيطبعها هنا. فاضية = الميزة مقفولة.
PC_KEY_SHA256 = os.environ.get("PC_FILES_KEY_SHA256", "c1699bd443e95946d3619af70dcdb792ebd8af027e0fa506fe5f1e10435a6e05")

MAX_FILE_BYTES = 10 * 1024 * 1024
POLL_SECONDS = 25        # الجهاز بيستنى قد كده في كل سؤال
ONLINE_SECONDS = 45      # آخر مرة سمعنا من الجهاز
JOB_TIMEOUT_SECONDS = 45  # أقل من حد الـ Apps Script (60 ثانية)
MAX_WAITING_JOBS = 12    # حماية للذاكرة
OFFLINE = "The office computer that keeps the files is off or offline. Please try the file again later"

ID_RE = re.compile(r"pc-(complaints|leave|notes)-\d{6}-[0-9a-f]{24}")
KINDS = ("complaints", "leave", "notes")

router = APIRouter()
_jobs: dict = {}
_queue: deque = deque()
_wake = asyncio.Event()
_state = {"seen_at": None, "polling": 0}


class _Job:
    def __init__(self, op, file_id, name="", body=b""):
        self.key, self.op, self.file_id, self.name, self.body = secrets.token_hex(12), op, file_id, name, body
        self.done = asyncio.get_running_loop().create_future()


def last_seen_ago():
    return None if _state["seen_at"] is None else int(time.time() - _state["seen_at"])


def status() -> dict:
    ago = last_seen_ago()
    return {"installed": bool(PC_KEY_SHA256), "online": _online(), "last_seen_ago": ago}


def _online() -> bool:
    ago = last_seen_ago()
    return _state["polling"] > 0 or (ago is not None and ago < ONLINE_SECONDS)


def _need_apps_script(request: Request):
    secret = os.environ.get("SYNC_SECRET", "")
    given = request.headers.get("X-Sync-Secret", "")
    if not secret or not hmac.compare_digest(secret.encode(), given.encode()):
        raise HTTPException(status_code=403, detail="Not allowed")


def _need_pc(request: Request):
    given = hashlib.sha256(request.headers.get("X-Pc-Key", "").encode()).hexdigest()
    if not PC_KEY_SHA256 or not hmac.compare_digest(PC_KEY_SHA256, given):
        raise HTTPException(status_code=403, detail="Not allowed")
    _state["seen_at"] = time.time()


async def _read_body(request: Request) -> bytes:
    body = bytearray()
    async for chunk in request.stream():
        body += chunk
        if len(body) > MAX_FILE_BYTES:
            raise HTTPException(status_code=413, detail="The file is bigger than 10 MB")
    return bytes(body)


async def _ask_pc(job: _Job):
    if not _online():
        raise HTTPException(status_code=503, detail=OFFLINE)
    if len(_jobs) >= MAX_WAITING_JOBS:
        raise HTTPException(status_code=503, detail="Many files are being sent right now. Please try again in a minute")
    _jobs[job.key] = job
    _queue.append(job.key)
    _wake.set()
    try:
        return await asyncio.wait_for(job.done, JOB_TIMEOUT_SECONDS)
    except asyncio.TimeoutError:
        raise HTTPException(status_code=503, detail=OFFLINE)
    finally:
        _jobs.pop(job.key, None)


def _check_id(file_id: str):
    if not ID_RE.fullmatch(file_id):
        raise HTTPException(status_code=404, detail="File not found")


# ---------- الـ Apps Script ----------

@router.post("/pc-files/save/{kind}")
async def save_file(kind: str, request: Request):
    _need_apps_script(request)
    if kind not in KINDS:
        raise HTTPException(status_code=404, detail="Unknown folder")
    if not _online():  # قبل ما نستلم الملف كله
        raise HTTPException(status_code=503, detail=OFFLINE)
    body = await _read_body(request)
    if not body:
        raise HTTPException(status_code=400, detail="The file is empty")
    month = (datetime.utcnow() + timedelta(hours=4)).strftime("%Y%m")
    file_id = f"pc-{kind}-{month}-{secrets.token_hex(12)}"
    _, sha = await _ask_pc(_Job("save", file_id, request.headers.get("X-File-Name", "")[:900], body))
    # الجهاز بيقرا الملف تاني من على الهارد ويبعت بصمته: لو مختلفة يبقى ماتحفظش سليم
    if sha != hashlib.sha256(body).hexdigest():
        raise HTTPException(status_code=502, detail="The file was not saved correctly. Please try again")
    return {"fileId": file_id, "sha256": sha}


@router.get("/pc-files/open/{file_id}")
async def open_file(file_id: str, request: Request):
    _need_apps_script(request)
    _check_id(file_id)
    body, sha = await _ask_pc(_Job("open", file_id))
    if sha != hashlib.sha256(body).hexdigest():
        raise HTTPException(status_code=502, detail="The file did not arrive correctly. Please try again")
    return Response(body, media_type="application/octet-stream", headers={"Cache-Control": "no-store"})


@router.post("/pc-files/remove/{file_id}")
async def remove_file(file_id: str, request: Request):
    """الجهاز بينقله لفولدر Deleted، مابيمسحوش."""
    _need_apps_script(request)
    _check_id(file_id)
    await _ask_pc(_Job("remove", file_id))
    return {"ok": True}


# ---------- جهاز المكتب ----------

@router.get("/pc-files/pc/next")
async def pc_next(request: Request):
    _need_pc(request)
    _state["polling"] += 1
    try:
        end = time.monotonic() + POLL_SECONDS
        while True:
            while _queue:
                job = _jobs.get(_queue.popleft())
                if job:  # اللي وقته خلص اتشال من _jobs
                    return JSONResponse({"job": job.key, "op": job.op, "id": job.file_id, "name": job.name})
            _wake.clear()
            left = end - time.monotonic()
            if left <= 0 or await request.is_disconnected():
                return Response(status_code=204)
            try:
                await asyncio.wait_for(_wake.wait(), min(left, 5))
            except asyncio.TimeoutError:
                pass
    finally:
        _state["polling"] -= 1
        _state["seen_at"] = time.time()


def _pc_job(key: str) -> _Job:
    job = _jobs.get(key)
    if not job or job.done.done():
        raise HTTPException(status_code=410, detail="Too late")  # الجهاز بيشيل الملف لو كان حفظه
    return job


@router.get("/pc-files/pc/job/{key}")
async def pc_take(key: str, request: Request):
    _need_pc(request)
    return Response(_pc_job(key).body, media_type="application/octet-stream")


@router.post("/pc-files/pc/job/{key}")
async def pc_done(key: str, request: Request):
    _need_pc(request)
    _pc_job(key)
    result = request.headers.get("X-Result", "")
    body = await _read_body(request)
    job = _pc_job(key)
    if result == "ok":
        job.done.set_result((body, request.headers.get("X-Sha256", "").lower()))
    elif result == "missing":
        job.done.set_exception(HTTPException(status_code=404, detail="This file is not on the office computer"))
    else:
        job.done.set_exception(HTTPException(status_code=502, detail="The office computer could not handle the file. Please try again"))
    return {"ok": True}
