#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
本地转写 worker（faster-whisper，MIT/Apache 依赖）。
  python whisper_worker.py transcribe <audio> --model base [--lang zh] [--out FILE]
stdout 逐行 JSON 事件：
  {"event":"progress","percent":x}
  {"event":"done","segments":[{"start":s,"end":e,"text":"..."}],"text":"全文"}
  {"event":"error","code":"...","message":"..."}
"""
import sys
import json
import os
import argparse


def emit(obj):
    sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def main():
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")

    p = argparse.ArgumentParser()
    sub = p.add_subparsers(dest="command", required=True)
    pt = sub.add_parser("transcribe")
    pt.add_argument("audio")
    pt.add_argument("--model", default="base")
    pt.add_argument("--lang", default=None)
    args = p.parse_args()

    try:
        from faster_whisper import WhisperModel
    except ImportError:
        emit({"event": "error", "code": "whisper_missing", "message": "faster-whisper 未安装（scripts/setup-whisper.sh）"})
        return 2
    if not os.path.exists(args.audio):
        emit({"event": "error", "code": "file_missing", "message": "音频文件不存在: " + args.audio})
        return 1
    # 路径边界：只接受系统临时目录内的输入（由主进程 ffmpeg 提取后传入）
    import tempfile

    _temp_root = os.path.abspath(tempfile.gettempdir())
    if not os.path.abspath(args.audio).startswith(_temp_root):
        emit({"event": "error", "code": "path_out_of_temp", "message": "输入路径越界（仅允许临时目录）"})
        return 1

    try:
        model = WhisperModel(args.model, device="cpu", compute_type="int8")
        segments_iter, info = model.transcribe(args.audio, language=args.lang, vad_filter=True)
        segments = []
        total = info.duration or 0
        last_pct = -1
        for seg in segments_iter:
            segments.append({"start": round(seg.start, 2), "end": round(seg.end, 2), "text": seg.text.strip()})
            if total > 0:
                pct = int(seg.end * 100 / total)
                if pct != last_pct:
                    last_pct = pct
                    emit({"event": "progress", "percent": pct})
        full_text = "".join(s["text"] for s in segments)
        emit({"event": "done", "segments": segments, "text": full_text, "language": info.language})
        return 0
    except Exception as e:  # noqa: BLE001
        emit({"event": "error", "code": "transcribe_failed", "message": "%s: %s" % (type(e).__name__, str(e)[:400])})
        return 1


if __name__ == "__main__":
    sys.exit(main())
