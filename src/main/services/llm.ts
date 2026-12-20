/**
 * 多服务商 LLM 服务：
 * - 支持 OpenAI / Google Gemini / DeepSeek / 阿里云百炼(千问) / Claude / 本地 Ollama / 自定义兼容接口
 * - 支持自定义提示词总结、多轮溯源对话、字幕批量 AI 翻译、一键连通性测试
 */
import { getSettings } from './settings';
import type { ProvidersConfig, SubtitleCue } from '../../shared/types';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export class LlmError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

interface ChatOptions {
  temperature?: number;
  maxTokens?: number;
}

interface ResolvedLlmConfig {
  provider: string;
  baseUrl: string;
  apiKey: string;
  model: string;
}

export function resolveActiveLlmConfig(): ResolvedLlmConfig | null {
  const s = getSettings();
  // E2E 或显式自定义字段优先
  if (process.env.VIDEOBOX_E2E_LLM && s.llmBaseUrl && s.llmModel) {
    return { provider: 'custom', baseUrl: s.llmBaseUrl, apiKey: s.llmApiKey || 'e2e', model: s.llmModel };
  }
  const active = s.activeLlmProvider || 'custom';
  if (active !== 'custom' && s.providers) {
    const p = s.providers[active as keyof ProvidersConfig];
    if (p && p.enabled && p.baseUrl && p.model && (active === 'ollama' || p.apiKey)) {
      return {
        provider: active,
        baseUrl: p.baseUrl,
        apiKey: p.apiKey || 'ollama',
        model: p.model
      };
    }
  }
  if (s.llmBaseUrl && s.llmModel && (s.llmApiKey || s.llmBaseUrl.includes('127.0.0.1') || s.llmBaseUrl.includes('localhost'))) {
    return {
      provider: 'custom',
      baseUrl: s.llmBaseUrl,
      apiKey: s.llmApiKey || 'local',
      model: s.llmModel
    };
  }
  // 自动找第一个已启用的 AI 服务商
  if (s.providers) {
    const order: Array<keyof ProvidersConfig> = ['deepseek', 'openai', 'gemini', 'aliyun', 'claude', 'ollama'];
    for (const k of order) {
      const p = s.providers[k];
      if (p?.enabled && p.baseUrl && p.model && (k === 'ollama' || p.apiKey)) {
        return { provider: k, baseUrl: p.baseUrl, apiKey: p.apiKey || 'ollama', model: p.model };
      }
    }
  }
  return null;
}

async function chatCompleteWithConfig(
  cfg: ResolvedLlmConfig,
  messages: ChatMessage[],
  opts: ChatOptions = {}
): Promise<string> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 120000);
  try {
    if (cfg.provider === 'claude' && cfg.baseUrl.includes('anthropic.com')) {
      const sys = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n');
      const rest = messages.filter((m) => m.role !== 'system');
      const res = await fetch(cfg.baseUrl.replace(/\/+$/, '') + '/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': cfg.apiKey,
          'anthropic-version': '2023-06-01'
        },
        body: JSON.stringify({
          model: cfg.model,
          system: sys || undefined,
          max_tokens: opts.maxTokens ?? 2048,
          temperature: opts.temperature ?? 0.3,
          messages: rest
        }),
        signal: ctrl.signal
      });
      if (!res.ok) {
        const t = await res.text();
        throw new LlmError('llm_bad_status', `Claude HTTP ${res.status}: ${t.slice(0, 300)}`);
      }
      const j = (await res.json()) as { content?: Array<{ text?: string }> };
      const text = j.content?.map((c) => c.text ?? '').join('') ?? '';
      if (!text) throw new LlmError('llm_empty', 'LLM 返回为空');
      return text;
    }

    const url = cfg.baseUrl.replace(/\/+$/, '') + '/chat/completions';
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + cfg.apiKey
      },
      body: JSON.stringify({
        model: cfg.model,
        messages,
        temperature: opts.temperature ?? 0.3,
        max_tokens: opts.maxTokens ?? 2048
      }),
      signal: ctrl.signal
    });
    if (!res.ok) {
      const t = await res.text();
      throw new LlmError('llm_bad_status', `LLM 接口 HTTP ${res.status}: ${t.slice(0, 300)}`);
    }
    const j = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = j.choices?.[0]?.message?.content;
    if (!content) throw new LlmError('llm_empty', 'LLM 返回为空');
    return content;
  } finally {
    clearTimeout(timer);
  }
}

async function chatComplete(messages: ChatMessage[], opts: ChatOptions = {}): Promise<string> {
  const cfg = resolveActiveLlmConfig();
  if (!cfg) {
    throw new LlmError('llm_not_configured', '请先在设置 → 服务商配置中启用并填写至少一个 AI 大模型');
  }
  return chatCompleteWithConfig(cfg, messages, opts);
}

const DEFAULT_SUMMARIZE_PROMPT = `你是一名专业的视频内容分析师。基于给出的视频字幕/转写文本，输出一份中文 Markdown 总结，包含：
## 内容概要（3-5 句）
## 关键要点（列表，最多 8 条）
## 章节时间线（若文本含时间信息则按时间列出；否则省略本节）`;

export async function summarizeTranscript(text: string, customSystemPrompt?: string): Promise<string> {
  const clipped = text.slice(0, 28000);
  return chatComplete([
    { role: 'system', content: customSystemPrompt?.trim() || DEFAULT_SUMMARIZE_PROMPT },
    { role: 'user', content: clipped }
  ]);
}

export async function translateToChinese(text: string): Promise<string> {
  const clipped = text.slice(0, 24000);
  return chatComplete([
    { role: 'system', content: '你是专业翻译。将用户给出的内容翻译为简体中文，保持原意与分段，不要添加解释。' },
    { role: 'user', content: clipped }
  ]);
}

export async function translateSubtitleCues(cues: SubtitleCue[], targetLang = '简体中文'): Promise<SubtitleCue[]> {
  if (cues.length === 0) return [];
  const batchSize = 25;
  const out = cues.map((c) => ({ ...c }));
  for (let i = 0; i < out.length; i += batchSize) {
    const slice = out.slice(i, i + batchSize);
    const payload = slice.map((c, idx) => `${idx + 1}. ${c.text.replace(/\n/g, ' ')}`).join('\n');
    const reply = await chatComplete(
      [
        {
          role: 'system',
          content: `你是专业影视字幕翻译。请将下面编号逐行翻译为${targetLang}，严格保留相同的编号和行数（格式：1. 译文），不要合并或漏行，不要附加说明。`
        },
        { role: 'user', content: payload }
      ],
      { temperature: 0.2 }
    );
    const lines = reply.split(/\r?\n/).filter((l) => l.trim());
    for (const line of lines) {
      const m = line.match(/^\s*(\d+)[.、:：)\]]\s*(.+)$/);
      if (m) {
        const idx = Number(m[1]) - 1;
        if (idx >= 0 && idx < slice.length) {
          out[i + idx].translation = m[2].trim();
        }
      }
    }
  }
  return out;
}

export async function chatAbout(history: ChatMessage[]): Promise<string> {
  return chatComplete(history.slice(-14), { temperature: 0.4 });
}

/** 一键测试服务商连通性 */
export async function testProviderConfig(
  providerKey: string,
  override?: { baseUrl?: string; apiKey?: string; model?: string }
): Promise<{ ok: boolean; latencyMs: number; message: string }> {
  const t0 = Date.now();
  const s = getSettings();
  const prov = s.providers?.[providerKey as keyof ProvidersConfig];
  const baseUrl = override?.baseUrl || prov?.baseUrl || s.llmBaseUrl;
  const apiKey = override?.apiKey || prov?.apiKey || s.llmApiKey;
  const model = override?.model || prov?.model || s.llmModel;
  if (!baseUrl || !model) {
    return { ok: false, latencyMs: 0, message: '请先填写接口地址与模型名' };
  }
  if (providerKey !== 'ollama' && !apiKey) {
    return { ok: false, latencyMs: 0, message: '请先填写 API Key' };
  }
  try {
    const reply = await chatCompleteWithConfig(
      { provider: providerKey, baseUrl, apiKey: apiKey || 'ollama', model },
      [{ role: 'user', content: '请只回复 OK' }],
      { maxTokens: 16, temperature: 0 }
    );
    return {
      ok: true,
      latencyMs: Date.now() - t0,
      message: `连接成功（回复：${reply.slice(0, 30)}）`
    };
  } catch (e) {
    return {
      ok: false,
      latencyMs: Date.now() - t0,
      message: e instanceof Error ? e.message : String(e)
    };
  }
}
