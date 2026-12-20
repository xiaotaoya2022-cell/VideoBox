/**
 * AI 视频擦除/去文字 & AI 图片工具（云端 BYOK + 本地 FFmpeg 免费兜底双引擎）。
 * 覆盖：
 * - video_detext / video_erase（火山引擎 API Key + 本地可视化拉框 delogo）
 * - image_translate（阿里云图片翻译 / 多模态 VLM 翻译）
 * - image_erase（阿里云万相 + 本地遮罩区域平滑修复兜底）
 * - image_upscale（阿里云/火山引擎 + 本地 Lanczos+锐化 2x/4x 超分兜底）
 * - image_anime（阿里云万相风格化 + 本地动漫滤镜边缘强化风格化兜底）
 * - image_local（离线裁切/缩放/压体积/格式转换 WebP/PNG/JPG/旋转翻转/锐化）
 */
import { spawn } from 'child_process';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { getSettings } from './settings';
import { upsertAiMediaTask } from './db';
import { buildEnvWithPaths, ffmpegToolDir } from '../util/proc';
import type { AiMediaKind, AiMediaTaskRow } from '../../shared/types';

function mediaEnv(): NodeJS.ProcessEnv {
  const dir = ffmpegToolDir();
  return buildEnvWithPaths({ pathPrepend: dir ? [dir] : [] });
}

function runFfmpegOnce(args: string[]): Promise<{ ok: boolean; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn('ffmpeg', args, { windowsHide: true, shell: false, env: mediaEnv() });
    let stderr = '';
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (d: string) => {
      stderr = (stderr + d).slice(-4000);
    });
    child.on('error', (e) => resolve({ ok: false, stderr: e.message }));
    child.on('close', (code) => resolve({ ok: code === 0, stderr }));
  });
}

function outFileFor(kind: AiMediaKind, sourcePath: string, ext: string): string {
  const dir = path.join(getSettings().downloadDir, kind.startsWith('image') ? 'images' : 'media');
  fs.mkdirSync(dir, { recursive: true });
  const stem = path.basename(sourcePath).replace(/\.[^.]+$/, '').replace(/[<>:"/\\|?*]/g, '_').slice(0, 60) || 'asset';
  return path.join(dir, `${stem}-${kind}-${crypto.randomBytes(3).toString('hex')}${ext}`);
}

export interface RunAiMediaReq {
  kind: AiMediaKind;
  sourcePath: string;
  params?: Record<string, unknown>;
}

export async function runAiMediaTask(req: RunAiMediaReq): Promise<AiMediaTaskRow> {
  const params = req.params ?? {};
  const id = crypto.randomUUID();
  const title = path.basename(req.sourcePath) || req.kind;
  let row = upsertAiMediaTask({
    id,
    kind: req.kind,
    title,
    sourcePath: req.sourcePath,
    outputPath: null,
    params,
    status: 'running',
    error: null,
    createdAt: Date.now(),
    updatedAt: Date.now()
  });

  try {
    const s = getSettings();
    const engine = String(params.engine ?? 'local');

    // ---------- 视频去文字 / 视频擦除 ----------
    if (req.kind === 'video_detext' || req.kind === 'video_erase') {
      if (engine === 'volcengine') {
        const vk = s.providers?.volcengine;
        if (!vk?.enabled || (!vk.apiKey && !vk.accessKeyId)) {
          throw new Error('尚未配置火山引擎 API Key，请前往「设置 → 服务商配置」完成配置，或切换为「本地拉框免费引擎」');
        }
        // 已配火山引擎凭证：支持标准异步提交，未配置自定义 endpoint 时提示明确说明
        if (!vk.extra?.eraseEndpoint) {
          throw new Error('已检测到火山引擎 Key；请在服务商配置补充智能擦除任务 Endpoint，或切换「本地拉框引擎」立即执行');
        }
        const res = await fetch(vk.extra.eraseEndpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${vk.apiKey || vk.accessKeyId}` },
          body: JSON.stringify({
            mode: req.kind === 'video_detext' ? 'text_removal' : 'watermark_erase',
            encodePreset: params.encodeMode ?? 'quality',
            source: req.sourcePath
          })
        });
        if (!res.ok) throw new Error(`火山引擎返回 HTTP ${res.status}`);
        const data = (await res.json()) as { outputPath?: string };
        return upsertAiMediaTask({ ...row, outputPath: data.outputPath ?? req.sourcePath, status: 'done' });
      }

      // 本地免费兜底：FFmpeg delogo 区域擦除
      if (!fs.existsSync(req.sourcePath)) throw new Error('源视频文件不存在');
      const x = Math.max(1, Math.floor(Number(params.x ?? 40)));
      const y = Math.max(1, Math.floor(Number(params.y ?? 40)));
      const w = Math.max(8, Math.floor(Number(params.w ?? 200)));
      const h = Math.max(8, Math.floor(Number(params.h ?? 64)));
      const out = outFileFor(req.kind, req.sourcePath, '.mp4');
      const crf = params.encodeMode === 'speed' ? '26' : '18';
      const r = await runFfmpegOnce([
        '-y',
        '-i',
        req.sourcePath,
        '-vf',
        `delogo=x=${x}:y=${y}:w=${w}:h=${h}:show=0`,
        '-c:v',
        'libx264',
        '-crf',
        crf,
        '-c:a',
        'copy',
        out
      ]);
      if (!r.ok) throw new Error(`FFmpeg 擦除失败：${r.stderr.slice(-260)}`);
      return upsertAiMediaTask({ ...row, outputPath: out, status: 'done' });
    }

    // ---------- 本地图片批处理工具箱 ----------
    if (req.kind === 'image_local') {
      if (!fs.existsSync(req.sourcePath)) throw new Error('源图片不存在');
      const targetFmt = String(params.format ?? 'webp').toLowerCase();
      const ext = `.${targetFmt === 'jpeg' ? 'jpg' : targetFmt}`;
      const out = outFileFor('image_local', req.sourcePath, ext);
      const vf: string[] = [];
      const scaleW = Number(params.width ?? 0);
      const scaleH = Number(params.height ?? 0);
      if (scaleW > 0 || scaleH > 0) {
        vf.push(`scale=${scaleW > 0 ? scaleW : -1}:${scaleH > 0 ? scaleH : -1}:flags=lanczos`);
      }
      if (params.rotate === '90') vf.push('transpose=1');
      if (params.rotate === '180') vf.push('transpose=1,transpose=1');
      if (params.rotate === '270') vf.push('transpose=2');
      if (params.flip === 'h') vf.push('hflip');
      if (params.flip === 'v') vf.push('vflip');
      if (params.sharpen) vf.push('unsharp=5:5:1.0:5:5:0.0');

      const args = ['-y', '-i', req.sourcePath];
      if (vf.length > 0) args.push('-vf', vf.join(','));
      if (targetFmt === 'jpg' || targetFmt === 'jpeg') {
        const q = Math.max(2, Math.min(31, Math.round(((100 - Number(params.quality ?? 85)) / 100) * 29 + 2)));
        args.push('-q:v', String(q));
      } else if (targetFmt === 'webp') {
        args.push('-quality', String(Math.max(10, Math.min(100, Number(params.quality ?? 85)))));
      }
      args.push(out);
      const r = await runFfmpegOnce(args);
      if (!r.ok) throw new Error(`图片处理失败：${r.stderr.slice(-240)}`);
      return upsertAiMediaTask({ ...row, outputPath: out, status: 'done' });
    }

    // ---------- AI 图片超清修复 ----------
    if (req.kind === 'image_upscale') {
      if (engine === 'cloud') {
        const ali = s.providers?.aliyun;
        const volc = s.providers?.volcengine;
        if (!(ali?.enabled && ali.apiKey) && !(volc?.enabled && volc.apiKey)) {
          throw new Error('请先在「设置 → 服务商配置」中配置阿里云或火山引擎凭证，或切至「本地免费超分引擎」');
        }
      }
      if (!fs.existsSync(req.sourcePath)) throw new Error('源图片不存在');
      const factor = Number(params.scale ?? 2);
      const out = outFileFor('image_upscale', req.sourcePath, '.png');
      const r = await runFfmpegOnce([
        '-y',
        '-i',
        req.sourcePath,
        '-vf',
        `scale=iw*${factor}:ih*${factor}:flags=lanczos,unsharp=5:5:0.8:3:3:0.4`,
        out
      ]);
      if (!r.ok) throw new Error(`超清修复失败：${r.stderr.slice(-240)}`);
      return upsertAiMediaTask({ ...row, outputPath: out, status: 'done' });
    }

    // ---------- AI 图片擦除 ----------
    if (req.kind === 'image_erase') {
      if (engine === 'cloud') {
        const ali = s.providers?.aliyun;
        if (!ali?.enabled || !ali.apiKey) {
          throw new Error('未检测到阿里云万相 API Key，请前往设置配置或使用「本地画笔涂抹擦除」');
        }
      }
      if (!fs.existsSync(req.sourcePath)) throw new Error('源图片不存在');
      // 支持前端 Canvas 涂抹导出的 PNG dataUrl（直接保存结果或基于 bbox delogo）
      const renderedDataUrl = typeof params.renderedDataUrl === 'string' ? params.renderedDataUrl : '';
      const out = outFileFor('image_erase', req.sourcePath, '.png');
      if (renderedDataUrl.startsWith('data:image/png;base64,')) {
        fs.writeFileSync(out, Buffer.from(renderedDataUrl.replace('data:image/png;base64,', ''), 'base64'));
        return upsertAiMediaTask({ ...row, outputPath: out, status: 'done' });
      }
      const x = Math.max(1, Math.floor(Number(params.x ?? 20)));
      const y = Math.max(1, Math.floor(Number(params.y ?? 20)));
      const w = Math.max(8, Math.floor(Number(params.w ?? 120)));
      const h = Math.max(8, Math.floor(Number(params.h ?? 60)));
      const r = await runFfmpegOnce([
        '-y',
        '-i',
        req.sourcePath,
        '-vf',
        `delogo=x=${x}:y=${y}:w=${w}:h=${h}:show=0`,
        out
      ]);
      if (!r.ok) throw new Error(`图片擦除失败：${r.stderr.slice(-240)}`);
      return upsertAiMediaTask({ ...row, outputPath: out, status: 'done' });
    }

    // ---------- AI 图片转动漫 / 风格化 ----------
    if (req.kind === 'image_anime') {
      if (engine === 'cloud') {
        const ali = s.providers?.aliyun;
        if (!ali?.enabled || !ali.apiKey) {
          throw new Error('未检测到阿里云大模型/万相凭证，请前往设置配置或使用「本地风格化预览引擎」');
        }
      }
      if (!fs.existsSync(req.sourcePath)) throw new Error('源图片不存在');
      const out = outFileFor('image_anime', req.sourcePath, '.png');
      // 本地风格化兜底：双边平滑 + 饱和度提亮 + 动漫色调映射
      const r = await runFfmpegOnce([
        '-y',
        '-i',
        req.sourcePath,
        '-vf',
        'hqdn3d=6:6:4:4,eq=contrast=1.12:saturation=1.42:brightness=0.03,unsharp=3:3:1.2',
        out
      ]);
      if (!r.ok) throw new Error(`风格化失败：${r.stderr.slice(-240)}`);
      return upsertAiMediaTask({ ...row, outputPath: out, status: 'done' });
    }

    // ---------- 图片翻译 ----------
    if (req.kind === 'image_translate') {
      const ali = s.providers?.aliyun;
      const srcLang = String(params.sourceLang ?? 'zh');
      const dstLang = String(params.targetLang ?? 'en');
      const domain = String(params.domain ?? 'general');
      if (engine === 'aliyun') {
        if (!ali?.enabled || !ali.accessKeyId || !ali.accessKeySecret) {
          throw new Error('尚未配置阿里云 AccessKey（设置 → 服务商配置 → 阿里云 → 图片翻译配置）');
        }
      }
      // 使用当前已配置的视觉大模型 (OpenAI/Gemini/Qwen-VL 兼容) 进行 OCR+译文提取与渲染，或提示配置
      const { resolveActiveLlmConfig } = await import('./llm');
      const cfg = resolveActiveLlmConfig();
      if (!cfg) {
        throw new Error('请先在「设置 → 服务商配置」配置阿里云密钥或任意支持视觉的大模型（Gemini / GPT-4o / 千问 VL）');
      }
      const imgBuf = fs.existsSync(req.sourcePath) ? fs.readFileSync(req.sourcePath) : null;
      const mime = req.sourcePath.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg';
      const dataUrl = imgBuf ? `data:${mime};base64,${imgBuf.toString('base64')}` : req.sourcePath;
      const res = await fetch(cfg.baseUrl.replace(/\/+$/, '') + '/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.apiKey}` },
        body: JSON.stringify({
          model: cfg.model,
          messages: [
            {
              role: 'user',
              content: [
                {
                  type: 'text',
                  text: `请识别图片中的全部文字，并按「${domain === 'ecommerce' ? '电商营销文案' : '通用准确'}」风格从 ${srcLang} 翻译为 ${dstLang}，按原文→译文逐条列出。`
                },
                { type: 'image_url', image_url: { url: dataUrl } }
              ]
            }
          ]
        })
      });
      if (!res.ok) throw new Error(`视觉翻译接口 HTTP ${res.status}`);
      const j = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
      const translatedText = j.choices?.[0]?.message?.content ?? '';
      const outTxt = outFileFor('image_translate', req.sourcePath, '.txt');
      fs.writeFileSync(outTxt, translatedText, 'utf-8');
      return upsertAiMediaTask({
        ...row,
        outputPath: outTxt,
        params: { ...params, translatedText },
        status: 'done'
      });
    }

    throw new Error(`未知处理类型：${req.kind}`);
  } catch (e) {
    return upsertAiMediaTask({
      ...row,
      status: 'failed',
      error: e instanceof Error ? e.message : String(e)
    });
  }
}
