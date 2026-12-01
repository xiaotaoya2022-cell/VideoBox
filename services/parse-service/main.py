#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
VideoBox 本地解析服务（薄包装，MIT）。
引擎：douyin-tiktok-scraper（Apache-2.0，(c) Evil0ctal）——详见项目 THIRD-PARTY-NOTICES.md。
契约（客户端 src/main/engines/douyinApi/client.ts）：
  GET /api/hybrid/video_data?url=<分享链接>
  → {"code":200,"data":{type,platform,aweme_id,desc,author,cover_data,video_data|image_data,music,...}}
  失败 → HTTP 200 + {"code":-1,"message":"..."}（或 HTTP 4xx/5xx）
鉴权：若设置环境变量 VIDEOBOX_PARSE_TOKEN，则要求 Authorization: Bearer <token>。
运行：scripts/setup-parse-service.sh（127.0.0.1:8721）。
"""
import argparse
import asyncio
import os
import sys

try:
    from fastapi import FastAPI, HTTPException, Request
    import uvicorn
except ImportError:
    print("缺少 fastapi/uvicorn，请先运行 scripts/setup-parse-service.sh", file=sys.stderr)
    sys.exit(2)

try:
    if os.name == "nt":
        asyncio.set_event_loop_policy(asyncio.WindowsSelectorEventLoopPolicy())
    from douyin_tiktok_scraper.scraper import Scraper

    SCRAPER = Scraper()
    # 可选：注入用户自己的抖音 Cookie（环境变量），抖音 Web API 需新鲜 Cookie 才返回数据；
    # 未提供时解析失败将如实报错（不做任何指纹伪装/风控对抗）。
    DOUYIN_COOKIE = os.environ.get("VIDEOBOX_DOUYIN_COOKIE", "").strip()
    if DOUYIN_COOKIE:
        SCRAPER.douyin_api_headers["Cookie"] = DOUYIN_COOKIE
except Exception as e:  # noqa: BLE001
    print(f"douyin-tiktok-scraper 初始化失败: {e}", file=sys.stderr)
    sys.exit(2)

app = FastAPI(title="VideoBox Parse Service", version="1.0")
TOKEN = os.environ.get("VIDEOBOX_PARSE_TOKEN", "").strip()


def check_auth(request: Request) -> None:
    if not TOKEN:
        return
    auth = request.headers.get("authorization", "")
    if auth != f"Bearer {TOKEN}":
        raise HTTPException(status_code=401, detail="invalid token")


@app.get("/health")
async def health():
    return {"status": "ok", "service": "videobox-parse", "auth": bool(TOKEN)}


async def _bili_meta(video_url: str) -> dict:
    """从 B 站开放接口补齐标题/UP主/封面（best effort）。"""
    import re

    import aiohttp

    m = re.search(r"(BV[0-9A-Za-z]{10}|av(\d+))", video_url)
    if not m:
        return {}
    bvid = m.group(1) if m.group(1).startswith("BV") else None
    aid = m.group(2) if not bvid else None
    api = (
        f"https://api.bilibili.com/x/web-interface/view?bvid={bvid}"
        if bvid
        else f"https://api.bilibili.com/x/web-interface/view?aid={aid}"
    )
    try:
        headers = {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
            "Referer": "https://www.bilibili.com/",
        }
        async with aiohttp.ClientSession() as sess:
            async with sess.get(api, headers=headers, timeout=aiohttp.ClientTimeout(total=8)) as resp:
                j = await resp.json(content_type=None)
        d = (j or {}).get("data") or {}
        return {
            "desc": d.get("title") or d.get("desc") or "",
            "aweme_id": bvid or ("av" + str(aid) if aid else ""),
            "author": {"nickname": ((d.get("owner") or {}).get("name") or "")},
            "cover_data": {"cover": {"url_list": [d.get("pic") or ""]}},
            "create_time": d.get("pubdate") or 0,
        }
    except Exception:  # noqa: BLE001
        return {}


def _normalize(data: dict) -> dict:
    """把引擎返回统一为客户端契约（douyin/tiktok 原生即富结构；bilibili 归一化）。"""
    if data.get("platform") == "bilibili":
        out = {
            "status": "success",
            "type": "video",
            "platform": "bilibili",
            "video_data": {
                "nwm_video_url": data.get("video_url") or "",
                "nwm_video_url_HQ": data.get("video_url") or "",
            },
        }
        return out
    return data


@app.get("/api/hybrid/video_data")
async def video_data(request: Request, url: str):
    check_auth(request)
    if not url or not str(url).strip():
        raise HTTPException(status_code=400, detail="url required")
    try:
        data = await SCRAPER.hybrid_parsing(str(url).strip())
    except Exception as e:  # noqa: BLE001 - 解析失败如实返回
        return {"code": -1, "message": f"{type(e).__name__}: {e}", "data": None}
    if not data or data.get("status") != "success":
        return {"code": -1, "message": "解析失败或结果为空", "data": None}
    if data.get("platform") == "bilibili":
        meta = await _bili_meta(str(url))
        data = {**_normalize(data), **meta}
    return {"code": 200, "data": data}


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--host", default="127.0.0.1")
    p.add_argument("--port", type=int, default=8721)
    args = p.parse_args()
    uvicorn.run(app, host=args.host, port=args.port, log_level="warning")


if __name__ == "__main__":
    main()
