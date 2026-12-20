#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
yt-dlp 桥接脚本（《实施规范》§5 协议）：
  python yt_bridge.py parse <url> [--cookies FILE] [--proxy URL]
  python yt_bridge.py download <url> --format TPL --output BASE_PATH [--cookies FILE] [--proxy URL]

stdout 逐行 JSON 事件，主进程逐行解析并 IPC 广播：
  {"event":"meta","title":"...","duration":60,"variants":[...]}
  {"event":"progress","percent":42.5,"speed":1048576,"eta":12}
  {"event":"done","filepath":"D:/.../x.mp4"}
  {"event":"error","code":"extract_failed","message":"..."}
"""
import sys
import json
import os
import argparse


def emit(obj):
    line = json.dumps(obj, ensure_ascii=False, default=str)
    sys.stdout.write(line + "\n")
    sys.stdout.flush()


def fail(code, message):
    emit({"event": "error", "code": code, "message": message})


def build_ydl_opts(args):
    opts = {
        "quiet": True,
        "no_warnings": True,
        "noprogress": True,
        "socket_timeout": 10,
        "retries": 3,
        "noprogress_banner": False,
    }
    if getattr(args, "proxy", None) is not None:
        opts["proxy"] = args.proxy
    if getattr(args, "cookies", None):
        opts["cookiefile"] = args.cookies
    return opts


def quality_label(fmt):
    h = fmt.get("height")
    fps = fmt.get("fps") or 0
    if h:
        label = "%dp" % int(h)
        if fps >= 50:
            label += str(int(fps))
        if fmt.get("dynamic_range") == "HDR":
            label += " HDR"
        return label
    if fmt.get("format_note"):
        return str(fmt["format_note"])[:20]
    return fmt.get("format_id") or "unknown"


def build_variants(info):
    """从 extract_info 结果构造画质列表（按画质降序）。"""
    formats = info.get("formats") or []
    variants = []
    seen_labels = set()

    def add_variant(label, fmt, selector, progressive):
        if label in seen_labels:
            return
        seen_labels.add(label)
        variants.append(
            {
                "quality": label,
                "url": fmt.get("url") or "",
                "ext": fmt.get("ext") or "mp4",
                "sizeBytes": fmt.get("filesize") or fmt.get("filesize_approx"),
                "engine": "ytdlp",
                "needMerge": not progressive,
                "formatSelector": selector,
            }
        )

    video_formats = [f for f in formats if f.get("url") and f.get("vcodec") not in (None, "none")]
    heights = sorted({f.get("height") for f in video_formats if f.get("height")}, reverse=True)

    for h in heights:
        # 同一高度下选最高比特率的格式
        at_h = [f for f in video_formats if f.get("height") == h]
        best = max(at_h, key=lambda f: f.get("tbr") or 0)
        prog = [f for f in at_h if f.get("acodec") not in (None, "none")]
        if prog:
            best_prog = max(prog, key=lambda f: f.get("tbr") or 0)
            add_variant(
                quality_label(best_prog),
                best_prog,
                "best[height<=%d]/bv*[height<=%d]+ba/b[height<=%d]" % (h, h, h),
                progressive=True,
            )
        else:
            add_variant(
                quality_label(best),
                best,
                "bv*[height<=%d]+ba/b[height<=%d]" % (h, h),
                progressive=False,
            )

    # 音频
    audio = [f for f in formats if f.get("url") and f.get("vcodec") in (None, "none") and f.get("acodec") not in (None, "none")]
    if audio:
        best_audio = max(audio, key=lambda f: f.get("abr") or f.get("tbr") or 0)
        add_variant("audio", best_audio, "bestaudio/best", progressive=True)
    if not variants and info.get("url"):
        # 某些直链型 extractor 只给顶层 url
        variants.append(
            {
                "quality": "source",
                "url": info.get("url"),
                "ext": info.get("ext") or "mp4",
                "sizeBytes": info.get("filesize"),
                "engine": "ytdlp",
                "needMerge": False,
                "formatSelector": "best/bestvideo+bestaudio",
            }
        )
    return variants


def cmd_parse(args):
    try:
        import yt_dlp
    except ImportError:
        fail("ytdlp_missing", "yt-dlp 未安装，请运行 scripts/setup-ytdlp.sh")
        return 2
    opts = build_ydl_opts(args)
    try:
        with yt_dlp.YoutubeDL(opts) as ydl:
            info = ydl.extract_info(args.url, download=False)
            info = ydl.sanitize_info(info)
    except Exception as e:  # noqa: BLE001 - 桥接层必须如实上报
        fail("extract_failed", "%s: %s" % (type(e).__name__, str(e)[:500]))
        return 1
    raw_date = str(info.get("upload_date") or "")
    upload_date = (
        "%s-%s-%s" % (raw_date[:4], raw_date[4:6], raw_date[6:8])
        if len(raw_date) == 8 and raw_date.isdigit()
        else ""
    )
    meta = {
        "event": "meta",
        "platform": (info.get("extractor_key") or info.get("extractor") or "generic").lower().split(":")[0],
        "canonicalUrl": info.get("webpage_url") or args.url,
        "title": info.get("title") or "untitled",
        "coverUrl": info.get("thumbnail"),
        "durationSec": info.get("duration"),
        "uploader": info.get("uploader") or info.get("channel") or info.get("uploader_id"),
        "videoId": info.get("id"),
        "uploadDate": upload_date,
        "description": (info.get("description") or info.get("summary") or ""),
        "variants": build_variants(info),
    }
    emit(meta)
    return 0


def cmd_download(args):
    try:
        import yt_dlp
    except ImportError:
        fail("ytdlp_missing", "yt-dlp 未安装，请运行 scripts/setup-ytdlp.sh")
        return 2
    opts = build_ydl_opts(args)
    opts["outtmpl"] = args.output + ".%(ext)s"
    if args.format:
        opts["format"] = args.format
    opts["merge_output_format"] = "mp4"
    opts["http_chunk_size"] = 2097152
    last_emit = [0.0]

    def hook(d):
        import time

        now = time.time()
        if d.get("status") == "downloading":
            if now - last_emit[0] < 0.3:
                return
            last_emit[0] = now
            total = d.get("total_bytes") or d.get("total_bytes_estimate") or 0
            downloaded = d.get("downloaded_bytes") or 0
            percent = round(downloaded * 100.0 / total, 2) if total else 0.0
            emit(
                {
                    "event": "progress",
                    "percent": percent,
                    "speed": d.get("speed") or 0,
                    "eta": d.get("eta") or 0,
                    "downloadedBytes": downloaded,
                    "totalBytes": total,
                }
            )
        elif d.get("status") == "finished":
            emit(
                {
                    "event": "progress",
                    "percent": 100.0,
                    "speed": 0,
                    "eta": 0,
                    "downloadedBytes": d.get("total_bytes") or 0,
                    "totalBytes": d.get("total_bytes") or 0,
                    "phase": "merging",
                }
            )

    opts["progress_hooks"] = [hook]

    try:
        with yt_dlp.YoutubeDL(opts) as ydl:
            info = ydl.extract_info(args.url, download=True)
            filepath = None
            req = info.get("requested_downloads") or []
            if req:
                filepath = req[0].get("filepath")
            if not filepath:
                filepath = ydl.prepare_filename(info)
        emit({"event": "done", "filepath": filepath})
        return 0
    except Exception as e:  # noqa: BLE001
        fail("download_failed", "%s: %s" % (type(e).__name__, str(e)[:500]))
        return 1


def cmd_subtitles(args):
    try:
        import yt_dlp
    except ImportError:
        fail("ytdlp_missing", "yt-dlp 未安装，请运行 scripts/setup-ytdlp.sh")
        return 2
    opts = build_ydl_opts(args)
    opts["skip_download"] = True
    opts["writesubtitles"] = True
    if getattr(args, "auto", False):
        opts["writeautomaticsub"] = True
    opts["subtitleslangs"] = [s.strip() for s in (args.langs or "all").split(",") if s.strip()]
    opts["subtitlesformat"] = "srt/vtt/best"
    opts["outtmpl"] = args.output + ".%(ext)s"
    try:
        with yt_dlp.YoutubeDL(opts) as ydl:
            info = ydl.extract_info(args.url, download=True)
            base = ydl.prepare_filename(info)
            base_noext = base.rsplit(".", 1)[0]
            langs = sorted(set(info.get("subtitles") or {}) | set(info.get("automatic_captions") or {}))
    except Exception as e:  # noqa: BLE001
        fail("subtitle_failed", "%s: %s" % (type(e).__name__, str(e)[:500]))
        return 1
    import glob

    pattern = base_noext + ".*"
    files = [f for f in glob.glob(pattern) if f.lower().endswith((".srt", ".vtt", ".ass", ".ssa", ".ttml"))]
    emit({"event": "done", "filepath": base_noext, "files": files, "availableLangs": langs[:80]})
    return 0


def cmd_list(args):
    """平铺解析播放列表 / 用户主页 / 关键词搜索（--flat-playlist）。"""
    try:
        import yt_dlp
    except ImportError:
        fail("ytdlp_missing", "yt-dlp 未安装，请运行 scripts/setup-ytdlp.sh")
        return 2
    opts = build_ydl_opts(args)
    opts["extract_flat"] = "in_playlist"
    opts["playlistend"] = int(getattr(args, "limit", 30) or 30)
    opts["ignoreerrors"] = True
    try:
        with yt_dlp.YoutubeDL(opts) as ydl:
            info = ydl.extract_info(args.url, download=False)
            info = ydl.sanitize_info(info) if info else {}
    except Exception as e:  # noqa: BLE001
        fail("list_failed", "%s: %s" % (type(e).__name__, str(e)[:500]))
        return 1
    raw_entries = info.get("entries") or []
    entries = []
    platform = (info.get("extractor_key") or info.get("extractor") or "generic").lower().split(":")[0]
    for item in raw_entries:
        if not isinstance(item, dict):
            continue
        url = item.get("webpage_url") or item.get("url") or ""
        if not url:
            continue
        if not url.startswith("http"):
            vid = item.get("id") or ""
            if "youtube" in platform and vid:
                url = "https://www.youtube.com/watch?v=" + vid
            elif "bilibili" in platform and vid:
                url = "https://www.bilibili.com/video/" + vid
            else:
                continue
        thumbs = item.get("thumbnails") or []
        cover = item.get("thumbnail") or (thumbs[-1].get("url") if thumbs and isinstance(thumbs[-1], dict) else "")
        entries.append(
            {
                "url": url,
                "title": item.get("title") or url,
                "durationSec": item.get("duration"),
                "uploader": item.get("uploader") or item.get("channel") or info.get("uploader") or "",
                "coverUrl": cover or "",
                "platform": platform,
                "videoId": item.get("id") or "",
            }
        )
    emit(
        {
            "event": "list",
            "title": info.get("title") or args.url,
            "platform": platform,
            "entries": entries,
        }
    )
    return 0


def main():
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    # 桥接诊断日志（定位无输出退出的场景）
    try:
        import tempfile
        import faulthandler

        log_path = os.path.join(tempfile.gettempdir(), "videobox-bridge.log")
        with open(log_path, "a", encoding="utf-8") as f:
            f.write("argv=%r\n" % (sys.argv,))
        # 崩溃（含段错误）时把栈现场写入同一日志
        _fh_log = open(log_path, "a", encoding="utf-8", buffering=1)
        faulthandler.enable(file=_fh_log)
    except Exception:
        pass
    p = argparse.ArgumentParser()
    sub = p.add_subparsers(dest="command", required=True)

    pp = sub.add_parser("parse")
    pp.add_argument("url")
    pp.add_argument("--cookies")
    pp.add_argument("--proxy")
    pp.set_defaults(func=cmd_parse)

    pd = sub.add_parser("download")
    pd.add_argument("url")
    pd.add_argument("--format", default=None)
    pd.add_argument("--output", required=True)
    pd.add_argument("--cookies")
    pd.add_argument("--proxy")
    pd.set_defaults(func=cmd_download)

    ps = sub.add_parser("subtitles")
    ps.add_argument("url")
    ps.add_argument("--output", required=True)
    ps.add_argument("--langs", default="all")
    ps.add_argument("--auto", action="store_true")
    ps.add_argument("--cookies")
    ps.add_argument("--proxy")
    ps.set_defaults(func=cmd_subtitles)

    pl = sub.add_parser("list")
    pl.add_argument("url")
    pl.add_argument("--limit", type=int, default=30)
    pl.add_argument("--cookies")
    pl.add_argument("--proxy")
    pl.set_defaults(func=cmd_list)

    args = p.parse_args()
    try:
        sys.exit(args.func(args))
    except BrokenPipeError:
        sys.exit(0)


if __name__ == "__main__":
    main()
