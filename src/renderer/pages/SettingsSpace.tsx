/**
 * 设置中心（Spatial Glass · 7 分域全量对标与超越）：
 * 1. 下载与命名：下载目录、并发数、8 变量彩色命名模板与实时彩色路径预览、恢复默认
 * 2. 网络与测速：4 种代理类型卡片 + 分流开关 + 出口 IP 详情（脱敏切换）+ 6 站点延迟测速仪 + Aria2 实际代理
 * 3. 服务商配置：云服务（阿里云/火山引擎）+ AI 服务（OpenAI/Gemini/DeepSeek/Claude/Ollama）+ 转录服务 + 本地加密存储 + 一键测试
 * 4. 总结提示词：7 套系统预设 + 自定义提示词增删改与默认设置
 * 5. Cookie 与扩展：内置浏览器同步、Netscape 导入导出清空、8722 本地桥配对信息
 * 6. 菜单与外观：自定义底部悬浮 Dock 显隐与排序（持久化 SQLite）+ 暗/亮主题 + 中/英语言
 * 7. 关于与诊断：版本信息 + 依赖全检 + 一键导出本地脱敏诊断日志
 */
import { useEffect, useState } from 'react';
import {
  Alert,
  App as AntApp,
  Button,
  Empty,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Switch,
  Tag
} from 'antd';
import {
  ArrowDownOutlined,
  ArrowUpOutlined,
  CheckCircleOutlined,
  CloseCircleOutlined,
  DeleteOutlined,
  DownloadOutlined,
  EyeInvisibleOutlined,
  EyeOutlined,
  FolderOpenOutlined,
  GlobalOutlined,
  PlusOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
  SaveOutlined,
  SyncOutlined,
  ThunderboltOutlined
} from '@ant-design/icons';
import {
  DEFAULT_NAMING_TEMPLATE,
  type AppSettings,
  type DockNavItemConfig,
  type NetworkTestResult,
  type PromptTemplateRow,
  type ProviderCredential,
  type ProvidersConfig,
  type ProxyMode
} from '../../shared/types';
import { DEFAULT_DOCK_CONFIG, useAppStore } from '../theme';
import { SPACE_META } from '../components/SpatialChrome';
import logoUrl from '../assets/logo.png';

type SetTab = 'download' | 'network' | 'providers' | 'prompts' | 'cookies' | 'menu' | 'about';

const NAMING_CHIPS: Array<{ token: string; label: string }> = [
  { token: '{platform}', label: '平台' },
  { token: '{user_name}', label: '作者昵称' },
  { token: '{link_id}', label: '视频 ID' },
  { token: '{date_published}', label: '发布日期' },
  { token: '{content}', label: '视频描述' },
  { token: '{current_time}', label: '当前时间' },
  { token: '{index}', label: '批量序号' },
  { token: '{quality}', label: '清晰度' }
];

const PROVIDER_LIST: Array<{
  key: keyof ProvidersConfig;
  group: 'cloud' | 'ai';
  name: string;
  desc: string;
  defaultBase: string;
  defaultModel: string;
}> = [
  { key: 'aliyun', group: 'cloud', name: '阿里云（百炼 / 图片翻译 / 万相）', desc: '千问大模型 + 图片翻译 / 擦除 / 超清 / 转动漫', defaultBase: 'https://dashscope.aliyuncs.com/compatible-mode/v1', defaultModel: 'qwen-plus' },
  { key: 'volcengine', group: 'cloud', name: '火山引擎', desc: 'AI 视频去文字 / 视频擦除 / 图像超清 / 豆包方舟', defaultBase: 'https://ark.cn-beijing.volces.com/api/v3', defaultModel: '' },
  { key: 'openai', group: 'ai', name: 'OpenAI (ChatGPT)', desc: 'GPT-4o / GPT-4o-mini / Whisper API', defaultBase: 'https://api.openai.com/v1', defaultModel: 'gpt-4o-mini' },
  { key: 'gemini', group: 'ai', name: 'Google Gemini', desc: 'Gemini 2.5 Flash / Pro（OpenAI 兼容端点）', defaultBase: 'https://generativelanguage.googleapis.com/v1beta/openai', defaultModel: 'gemini-2.5-flash' },
  { key: 'deepseek', group: 'ai', name: 'DeepSeek', desc: 'DeepSeek-V3 / Reasoner 高性价比总结问答', defaultBase: 'https://api.deepseek.com/v1', defaultModel: 'deepseek-chat' },
  { key: 'claude', group: 'ai', name: 'Anthropic Claude', desc: 'Claude 3.5 / 3.7 Sonnet 长文深度分析', defaultBase: 'https://api.anthropic.com/v1', defaultModel: 'claude-3-5-sonnet-latest' },
  { key: 'ollama', group: 'ai', name: '本地 Ollama', desc: '100% 离线本地大模型（无需 API Key）', defaultBase: 'http://127.0.0.1:11434/v1', defaultModel: 'qwen2.5:7b' }
];

export default function SettingsSpace() {
  const { message } = AntApp.useApp();
  const { t, subTab, mode, setMode, lang, setLang, settings, refreshSettings, diag, refreshDiag } = useAppStore();

  const [tab, setTab] = useState<SetTab>((subTab as SetTab) || 'download');
  const [draft, setDraft] = useState<AppSettings | null>(null);
  const [saving, setSaving] = useState(false);

  // Naming preview
  const [namingPreview, setNamingPreview] = useState('');

  // Network test
  const [netResult, setNetResult] = useState<NetworkTestResult | null>(null);
  const [netTesting, setNetTesting] = useState(false);
  const [maskIp, setMaskIp] = useState(true);

  // Provider selection
  const [selProv, setSelProv] = useState<keyof ProvidersConfig | 'asr'>('aliyun');
  const [aliyunSub, setAliyunSub] = useState<'llm' | 'img'>('llm');
  const [testingProv, setTestingProv] = useState(false);

  // Prompts
  const [prompts, setPrompts] = useState<PromptTemplateRow[]>([]);
  const [promptScope, setPromptScope] = useState<'system' | 'custom'>('system');
  const [promptModal, setPromptModal] = useState<Partial<PromptTemplateRow> | null>(null);

  // Bridge info
  const [bridgeInfo, setBridgeInfo] = useState<{ token: string; port: number; url: string } | null>(null);

  useEffect(() => {
    if (subTab && ['download', 'network', 'providers', 'prompts', 'cookies', 'menu', 'about'].includes(subTab)) {
      setTab(subTab as SetTab);
    }
  }, [subTab]);

  useEffect(() => {
    if (settings) setDraft(structuredClone(settings));
  }, [settings]);

  useEffect(() => {
    void window.videobox.listPrompts().then(setPrompts).catch(() => undefined);
    void window.videobox.bridgeInfo().then(setBridgeInfo).catch(() => undefined);
  }, []);

  useEffect(() => {
    const tpl = draft?.namingTemplate;
    if (!tpl) return;
    void window.videobox
      .namingPreview(tpl, {
        platform: 'youtube',
        user_name: 'creator',
        content: 'sample-video',
        link_id: 'aqzKEbpKQ',
        aweme_id: 'aqzKEbpKQ',
        date_published: '2026-12-20',
        current_time: '2026-12-20_14-30-00',
        index: '01',
        quality: '1080p',
        extension: 'mp4'
      })
      .then((r) => setNamingPreview(r.path))
      .catch(() => setNamingPreview(''));
  }, [draft?.namingTemplate]);

  const saveDraft = async (override?: Partial<AppSettings>) => {
    if (!draft) return;
    setSaving(true);
    try {
      const next = { ...draft, ...override };
      await window.videobox.setSettings(next);
      await refreshSettings();
      message.success(t('设置已保存', 'Settings saved'));
    } catch (e) {
      message.error(e instanceof Error ? e.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const runNetProbe = async () => {
    setNetTesting(true);
    try {
      const r = await window.videobox.networkTest();
      setNetResult(r);
    } catch (e) {
      message.error(e instanceof Error ? e.message : '测速失败');
    } finally {
      setNetTesting(false);
    }
  };

  const updateProviderField = (key: keyof ProvidersConfig, patch: Partial<ProviderCredential>) => {
    if (!draft?.providers) return;
    setDraft({
      ...draft,
      providers: {
        ...draft.providers,
        [key]: { ...draft.providers[key], ...patch }
      }
    });
  };

  const formatMaskedIp = (ip: string) => {
    if (!maskIp || !ip) return ip || '-';
    const parts = ip.split('.');
    if (parts.length === 4) return `${parts[0]}.****.${parts[3]}`;
    return ip.slice(0, 6) + '****';
  };

  const moveDockItem = (idx: number, dir: -1 | 1) => {
    if (!draft) return;
    const list = [...(draft.dockConfig ?? DEFAULT_DOCK_CONFIG)].sort((a, b) => a.order - b.order);
    const target = idx + dir;
    if (target < 0 || target >= list.length) return;
    const tmp = list[idx];
    list[idx] = list[target];
    list[target] = tmp;
    const reordered: DockNavItemConfig[] = list.map((item, i) => ({ ...item, order: i }));
    setDraft({ ...draft, dockConfig: reordered });
  };

  if (!draft) return null;

  const previewSegments = namingPreview.split(/[\\/]/);
  const previewDir = previewSegments.length > 1 ? previewSegments.slice(0, -1).join('/') : '';
  const previewFile = previewSegments[previewSegments.length - 1] || '';
  const previewDot = previewFile.lastIndexOf('.');
  const previewStem = previewDot > 0 ? previewFile.slice(0, previewDot) : previewFile;
  const previewExt = previewDot > 0 ? previewFile.slice(previewDot) : '';

  return (
    <div className="sg-container">
      <div className="sg-space-head">
        <div>
          <h1 className="sg-title">{t('设置中心', 'Settings')}</h1>
          <p className="sg-subtitle">
            {t('下载命名、网络代理测速、多服务商加密配置、提示词模板、Cookie 与 Dock 定制', 'Download, proxy speed test, encrypted BYOK providers, prompts & Dock customization')}
          </p>
        </div>

        <div className="sg-subtabs">
          {(
            [
              ['download', '下载设置'],
              ['network', '网络设置'],
              ['providers', '服务商配置'],
              ['prompts', '总结提示词'],
              ['cookies', 'Cookie / 扩展'],
              ['menu', '菜单与外观'],
              ['about', '关于与诊断']
            ] as Array<[SetTab, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              data-testid={`settings-tab-${id}`}
              className={`sg-subtab ${tab === id ? 'active' : ''}`}
              onClick={() => setTab(id)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* ================= TAB 1: 下载与命名 ================= */}
      {tab === 'download' && (
        <div style={{ maxWidth: 880, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="sg-glass" style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <div style={{ fontWeight: 650, fontSize: 15 }}>下载位置</div>
                <div style={{ fontSize: 12, color: 'var(--sg-text-2)' }}>选择文件下载后的默认存储根目录</div>
              </div>
              <Space>
                <Button
                  onClick={async () => {
                    const dir = await window.videobox.chooseDirectory();
                    if (dir) setDraft({ ...draft, downloadDir: dir });
                  }}
                >
                  选择目录
                </Button>
                <Button icon={<FolderOpenOutlined />} onClick={() => void window.videobox.openPath(draft.downloadDir)}>
                  打开文件夹
                </Button>
              </Space>
            </div>
            <Input value={draft.downloadDir} onChange={(e) => setDraft({ ...draft, downloadDir: e.target.value })} />
            <Space wrap size={24} style={{ marginTop: 4 }}>
              <span style={{ fontSize: 13 }}>
                最大同时下载数：<InputNumber min={1} max={10} value={draft.maxDownloadQueue} onChange={(v) => setDraft({ ...draft, maxDownloadQueue: v ?? 3 })} style={{ width: 70 }} />
              </span>
              <span style={{ fontSize: 13 }}>
                分片并发数：<InputNumber min={1} max={16} value={draft.chunkConcurrency} onChange={(v) => setDraft({ ...draft, chunkConcurrency: v ?? 4 })} style={{ width: 70 }} />
              </span>
            </Space>
          </div>

          <div className="sg-glass" style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <div style={{ fontWeight: 650, fontSize: 15 }}>文件命名规则</div>
                <div style={{ fontSize: 12, color: 'var(--sg-text-2)' }}>通过 8 个变量组合自定义下载文件的目录结构与文件名（「/」为文件夹分隔符）</div>
              </div>
              <Button onClick={() => setDraft({ ...draft, namingTemplate: DEFAULT_NAMING_TEMPLATE })}>恢复默认</Button>
            </div>

            <Input
              data-testid="naming-template-input"
              value={draft.namingTemplate}
              onChange={(e) => setDraft({ ...draft, namingTemplate: e.target.value })}
            />

            <div>
              <div style={{ fontSize: 12, color: 'var(--sg-text-3)', marginBottom: 8 }}>快捷插入变量（点击追加）</div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 8 }}>
                {NAMING_CHIPS.map((c) => (
                  <div
                    key={c.token}
                    className="sg-glass-subtle"
                    onClick={() => setDraft({ ...draft, namingTemplate: `${draft.namingTemplate}${c.token}` })}
                    style={{ padding: '6px 11px', cursor: 'pointer', textAlign: 'center' }}
                  >
                    <div className="vb-mono" style={{ fontSize: 12, color: 'var(--sg-accent)', fontWeight: 600 }}>{c.token}</div>
                    <div style={{ fontSize: 11, color: 'var(--sg-text-3)' }}>{c.label}</div>
                  </div>
                ))}
              </div>
            </div>

            {/* Colored Segmented Real-time Path Preview */}
            <div className="sg-well" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ fontSize: 12, color: 'var(--sg-text-3)' }}>实时预览</div>
              <div className="vb-mono" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 4, fontSize: 13 }}>
                {previewDir && (
                  <>
                    <span style={{ padding: '2px 8px', borderRadius: 6, background: 'rgba(52,211,153,0.16)', color: 'var(--sg-ok)' }}>
                      {previewDir}
                    </span>
                    <span style={{ color: 'var(--sg-text-3)' }}>/</span>
                  </>
                )}
                <span style={{ padding: '2px 8px', borderRadius: 6, background: 'rgba(251,191,36,0.16)', color: 'var(--sg-warn)' }}>
                  {previewStem}
                </span>
                <span style={{ color: 'var(--sg-accent)', fontWeight: 700 }}>{previewExt}</span>
              </div>
              <div className="vb-mono" style={{ fontSize: 11.5, color: 'var(--sg-text-3)' }}>
                下载位置/{namingPreview.replace(/\\/g, '/')}
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button className="sg-primary-btn" disabled={saving} onClick={() => void saveDraft()}>
                <SaveOutlined /> 保存设置
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================= TAB 2: 网络设置与实时测速仪 ================= */}
      {tab === 'network' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(12, minmax(0, 1fr))', gap: 16 }}>
          {/* Left: 4 Proxy Mode Cards */}
          <div className="sg-glass" style={{ gridColumn: 'span 6', padding: 20, display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <div style={{ fontWeight: 650, fontSize: 15 }}>代理类型</div>
                <div style={{ fontSize: 12, color: 'var(--sg-text-2)' }}>选择客户端解析与下载时的网络访问方式</div>
              </div>
              <button className="sg-primary-btn" disabled={saving} onClick={() => void saveDraft()}>
                保存
              </button>
            </div>

            <Alert
              type="info"
              showIcon
              message="国内外网络分流：解析国内平台（B站、抖音等）时建议保持代理工具为规则/PAC 模式，或直接关闭下方「国内平台走手动代理」开关。"
            />

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              {(
                [
                  ['none', '不使用代理', '所有请求直接访问网络'],
                  ['system', '跟随系统设置', '沿用当前操作系统代理'],
                  ['http', 'HTTP / HTTPS 代理', '手动指定 HTTP(S) 代理地址'],
                  ['socks5', 'SOCKS5 代理', '手动指定 SOCKS5 代理地址']
                ] as Array<[ProxyMode, string, string]>
              ).map(([m, title, desc]) => {
                const active = draft.proxyMode === m || (m === 'http' && draft.proxyMode === 'manual');
                return (
                  <div
                    key={m}
                    onClick={() => setDraft({ ...draft, proxyMode: m })}
                    className="sg-glass-subtle"
                    style={{
                      padding: 14,
                      cursor: 'pointer',
                      borderColor: active ? 'var(--sg-accent)' : undefined,
                      background: active ? 'var(--sg-accent-soft)' : undefined
                    }}
                  >
                    <div style={{ fontWeight: 650, fontSize: 13.5 }}>{title}</div>
                    <div style={{ fontSize: 12, color: 'var(--sg-text-2)', marginTop: 4 }}>{desc}</div>
                  </div>
                );
              })}
            </div>

            {(draft.proxyMode === 'http' || draft.proxyMode === 'socks5' || draft.proxyMode === 'manual') && (
              <div className="sg-well" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div>
                  <div style={{ fontSize: 12, color: 'var(--sg-text-2)', marginBottom: 4 }}>
                    代理地址（如 {draft.proxyMode === 'socks5' ? 'socks5://127.0.0.1:7890' : 'http://127.0.0.1:7890'}）
                  </div>
                  <Input
                    value={draft.proxyUrl}
                    onChange={(e) => setDraft({ ...draft, proxyUrl: e.target.value })}
                    placeholder="http://127.0.0.1:7890"
                  />
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5 }}>
                  <span>海外站点走代理（YouTube / X / TikTok）</span>
                  <Switch checked={draft.proxyInternational} onChange={(v) => setDraft({ ...draft, proxyInternational: v })} />
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5 }}>
                  <span>国内站点走代理（抖音 / B站 / 小红书）</span>
                  <Switch checked={draft.proxyDomestic} onChange={(v) => setDraft({ ...draft, proxyDomestic: v })} />
                </div>
              </div>
            )}
          </div>

          {/* Right: Live Exit IP + 6-Site Latency Benchmark */}
          <div className="sg-glass" style={{ gridColumn: 'span 6', padding: 20, display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <div style={{ fontWeight: 650, fontSize: 15 }}>网络测试看板</div>
                <div style={{ fontSize: 12, color: 'var(--sg-text-2)' }}>实时检测出口 IP 与海外/国内 6 大站点延迟</div>
              </div>
              <button className="sg-primary-btn" disabled={netTesting} onClick={() => void runNetProbe()}>
                <ThunderboltOutlined /> {netTesting ? '测速中…' : '开始 / 重新测试'}
              </button>
            </div>

            {netResult?.ipInfo ? (
              <div className="sg-well" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10, fontSize: 12.5 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Space>
                    <Tag color="cyan" className="vb-mono">{netResult.ipInfo.country || '--'}</Tag>
                    <span style={{ fontWeight: 650 }}>
                      {netResult.ipInfo.city} {netResult.ipInfo.region}
                    </span>
                  </Space>
                  <Button
                    size="small"
                    type="text"
                    icon={maskIp ? <EyeOutlined /> : <EyeInvisibleOutlined />}
                    onClick={() => setMaskIp((m) => !m)}
                  >
                    {maskIp ? '显示完整 IP' : '隐藏 IP'}
                  </Button>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  <div><span style={{ color: 'var(--sg-text-3)' }}>IP：</span><span className="vb-mono">{formatMaskedIp(netResult.ipInfo.ip)}</span></div>
                  <div><span style={{ color: 'var(--sg-text-3)' }}>自治域：</span><span className="vb-mono">{netResult.ipInfo.asn || '-'}</span></div>
                  <div><span style={{ color: 'var(--sg-text-3)' }}>服务商：</span><span>{netResult.ipInfo.isp || '-'}</span></div>
                  <div><span style={{ color: 'var(--sg-text-3)' }}>时区：</span><span className="vb-mono">{netResult.ipInfo.timezone || '-'}</span></div>
                  <div><span style={{ color: 'var(--sg-text-3)' }}>经纬度：</span><span className="vb-mono">{netResult.ipInfo.loc || '-'}</span></div>
                </div>
              </div>
            ) : (
              <div className="sg-well" style={{ padding: 18, textAlign: 'center', fontSize: 12.5, color: 'var(--sg-text-3)' }}>
                点击右上角「开始测试」获取当前出口 IP、地理位置与 6 大平台连通状态
              </div>
            )}

            {netResult && (
              <>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  {netResult.sites.map((site) => (
                    <div
                      key={site.key}
                      className="sg-glass-subtle"
                      style={{
                        padding: '10px 12px',
                        borderColor: site.ok ? 'rgba(52,211,153,0.35)' : 'rgba(251,113,133,0.38)'
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span style={{ fontWeight: 600, fontSize: 13 }}>{site.name}</span>
                        <span style={{ fontSize: 11.5, color: site.ok ? 'var(--sg-ok)' : 'var(--sg-err)', fontWeight: 600 }}>
                          {site.ok ? '可连接' : '不可达'}
                        </span>
                      </div>
                      <div className="vb-mono" style={{ fontSize: 11.5, color: 'var(--sg-text-3)', marginTop: 4 }}>
                        HTTP {site.status || '-'} · 延迟 {site.latencyMs}ms
                      </div>
                    </div>
                  ))}
                </div>
                <div className="sg-well vb-mono" style={{ padding: '8px 12px', fontSize: 12, color: 'var(--sg-text-2)' }}>
                  Aria2 实际生效代理：{netResult.aria2Proxy}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* ================= TAB 3: 服务商配置（BYOK 本地加密） ================= */}
      {tab === 'providers' && (
        <div className="sg-glass" style={{ padding: 20, display: 'grid', gridTemplateColumns: '240px 1fr', gap: 20 }}>
          {/* Left Provider Rail */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, borderRight: '1px solid var(--sg-border-soft)', paddingRight: 14 }}>
            <div style={{ fontSize: 11.5, color: 'var(--sg-text-3)', padding: '4px 8px' }}>云服务</div>
            {PROVIDER_LIST.filter((p) => p.group === 'cloud').map((p) => (
              <div
                key={p.key}
                onClick={() => setSelProv(p.key)}
                className="sg-glass-subtle"
                style={{
                  padding: '9px 12px',
                  cursor: 'pointer',
                  fontSize: 13,
                  borderColor: selProv === p.key ? 'var(--sg-accent)' : undefined,
                  background: selProv === p.key ? 'var(--sg-accent-soft)' : undefined,
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center'
                }}
              >
                <span>{p.name.split('（')[0]}</span>
                {draft.providers?.[p.key]?.enabled && <span className="sg-dot ok" />}
              </div>
            ))}
            <div style={{ fontSize: 11.5, color: 'var(--sg-text-3)', padding: '10px 8px 4px' }}>AI 大模型服务</div>
            {PROVIDER_LIST.filter((p) => p.group === 'ai').map((p) => (
              <div
                key={p.key}
                onClick={() => setSelProv(p.key)}
                className="sg-glass-subtle"
                style={{
                  padding: '9px 12px',
                  cursor: 'pointer',
                  fontSize: 13,
                  borderColor: selProv === p.key ? 'var(--sg-accent)' : undefined,
                  background: selProv === p.key ? 'var(--sg-accent-soft)' : undefined,
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center'
                }}
              >
                <span>{p.name}</span>
                {draft.providers?.[p.key]?.enabled && <span className="sg-dot ok" />}
              </div>
            ))}
            <div style={{ fontSize: 11.5, color: 'var(--sg-text-3)', padding: '10px 8px 4px' }}>语音转录引擎</div>
            <div
              onClick={() => setSelProv('asr')}
              className="sg-glass-subtle"
              style={{
                padding: '9px 12px',
                cursor: 'pointer',
                fontSize: 13,
                borderColor: selProv === 'asr' ? 'var(--sg-accent)' : undefined,
                background: selProv === 'asr' ? 'var(--sg-accent-soft)' : undefined
              }}
            >
              本地 Whisper & 云端 ASR
            </div>
          </div>

          {/* Right Provider Form */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <Alert
              type="info"
              icon={<SafetyCertificateOutlined />}
              showIcon
              message="安全承诺：所有 API Key 与云凭证均通过操作系统级加密（Electron safeStorage）存储在您的本机 SQLite 中，绝不收集或上传至任何第三方服务器。"
            />

            {selProv === 'asr' ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ fontWeight: 650, fontSize: 15 }}>语音转录服务（本地免费 + 云端兼容）</div>
                <div>
                  <div style={{ fontSize: 12, color: 'var(--sg-text-2)', marginBottom: 4 }}>本地 faster-whisper 模型规模</div>
                  <Select
                    style={{ width: 260 }}
                    value={draft.whisperModel}
                    onChange={(v) => setDraft({ ...draft, whisperModel: v })}
                    options={[
                      { value: 'tiny', label: 'tiny（极速轻量）' },
                      { value: 'base', label: 'base（推荐均衡）' },
                      { value: 'small', label: 'small（中文精度高）' },
                      { value: 'medium', label: 'medium（专业级，建议 GPU）' },
                      { value: 'large-v3', label: 'large-v3（旗舰精度）' }
                    ]}
                  />
                </div>
                <div style={{ fontWeight: 600, fontSize: 13.5, marginTop: 6 }}>云端 OpenAI 兼容转写 API（可选）</div>
                <Input
                  placeholder="接口地址，如 https://api.openai.com/v1"
                  value={draft.asrCloudBaseUrl}
                  onChange={(e) => setDraft({ ...draft, asrCloudBaseUrl: e.target.value })}
                />
                <Input.Password
                  placeholder="API Key"
                  value={draft.asrCloudApiKey}
                  onChange={(e) => setDraft({ ...draft, asrCloudApiKey: e.target.value })}
                />
                <Input
                  placeholder="模型名，如 whisper-1 / whisper-large-v3"
                  value={draft.asrCloudModel}
                  onChange={(e) => setDraft({ ...draft, asrCloudModel: e.target.value })}
                />
                <div style={{ fontWeight: 600, fontSize: 13.5, marginTop: 6 }}>自定义 OpenAI 兼容 LLM（全局回退 / 自定义中转）</div>
                <Input
                  data-testid="custom-llm-baseurl"
                  placeholder="Base URL（如 https://api.deepseek.com/v1）"
                  value={draft.llmBaseUrl}
                  onChange={(e) => setDraft({ ...draft, llmBaseUrl: e.target.value })}
                />
                <Input.Password
                  data-testid="custom-llm-apikey"
                  placeholder="API Key"
                  value={draft.llmApiKey}
                  onChange={(e) => setDraft({ ...draft, llmApiKey: e.target.value })}
                />
                <Input
                  data-testid="custom-llm-model"
                  placeholder="Model（如 deepseek-chat / gpt-4o-mini）"
                  value={draft.llmModel}
                  onChange={(e) => setDraft({ ...draft, llmModel: e.target.value })}
                />
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <button className="sg-primary-btn" disabled={saving} onClick={() => void saveDraft()}>
                    <SaveOutlined /> 保存转录与模型配置
                  </button>
                </div>
              </div>
            ) : (
              (() => {
                const meta = PROVIDER_LIST.find((p) => p.key === selProv)!;
                const cred = draft.providers?.[selProv] ?? { enabled: false, baseUrl: meta.defaultBase, model: meta.defaultModel };
                return (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <div>
                        <div style={{ fontWeight: 650, fontSize: 15 }}>{meta.name}</div>
                        <div style={{ fontSize: 12, color: 'var(--sg-text-2)' }}>{meta.desc}</div>
                      </div>
                      <Space>
                        <span style={{ fontSize: 12.5 }}>{cred.enabled ? '已启用' : '已关闭'}</span>
                        <Switch checked={cred.enabled} onChange={(v) => updateProviderField(selProv, { enabled: v })} />
                      </Space>
                    </div>

                    {selProv === 'aliyun' && (
                      <div className="sg-subtabs" style={{ alignSelf: 'flex-start' }}>
                        <button className={`sg-subtab ${aliyunSub === 'llm' ? 'active' : ''}`} onClick={() => setAliyunSub('llm')}>
                          大模型（千问）
                        </button>
                        <button className={`sg-subtab ${aliyunSub === 'img' ? 'active' : ''}`} onClick={() => setAliyunSub('img')}>
                          图片翻译 / 万相凭证
                        </button>
                      </div>
                    )}

                    {selProv === 'aliyun' && aliyunSub === 'img' ? (
                      <>
                        <Input
                          placeholder="阿里云 AccessKey ID"
                          value={cred.accessKeyId ?? ''}
                          onChange={(e) => updateProviderField('aliyun', { accessKeyId: e.target.value })}
                        />
                        <Input.Password
                          placeholder="阿里云 AccessKey Secret"
                          value={cred.accessKeySecret ?? ''}
                          onChange={(e) => updateProviderField('aliyun', { accessKeySecret: e.target.value })}
                        />
                        <Input
                          placeholder="Region（默认 cn-beijing）"
                          value={cred.region ?? 'cn-beijing'}
                          onChange={(e) => updateProviderField('aliyun', { region: e.target.value })}
                        />
                      </>
                    ) : (
                      <>
                        <div>
                          <div style={{ fontSize: 12, color: 'var(--sg-text-2)', marginBottom: 4 }}>API Base URL</div>
                          <Input
                            value={cred.baseUrl ?? meta.defaultBase}
                            onChange={(e) => updateProviderField(selProv, { baseUrl: e.target.value })}
                          />
                        </div>
                        {selProv !== 'ollama' && (
                          <div>
                            <div style={{ fontSize: 12, color: 'var(--sg-text-2)', marginBottom: 4 }}>API Key</div>
                            <Input.Password
                              value={cred.apiKey ?? ''}
                              placeholder="sk-..."
                              onChange={(e) => updateProviderField(selProv, { apiKey: e.target.value })}
                            />
                          </div>
                        )}
                        <div>
                          <div style={{ fontSize: 12, color: 'var(--sg-text-2)', marginBottom: 4 }}>默认模型名</div>
                          <Input
                            value={cred.model ?? meta.defaultModel}
                            onChange={(e) => updateProviderField(selProv, { model: e.target.value })}
                          />
                        </div>
                      </>
                    )}

                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 6 }}>
                      <Space>
                        <Button
                          loading={testingProv}
                          onClick={async () => {
                            setTestingProv(true);
                            try {
                              const r = await window.videobox.testProvider({
                                providerKey: selProv,
                                baseUrl: cred.baseUrl || meta.defaultBase,
                                apiKey: cred.apiKey,
                                model: cred.model || meta.defaultModel
                              });
                              if (r.ok) message.success(`${r.message}（${r.latencyMs}ms）`);
                              else message.error(r.message);
                            } finally {
                              setTestingProv(false);
                            }
                          }}
                        >
                          测试连通性
                        </Button>
                        {selProv !== 'volcengine' && (
                          <Button
                            type={draft.activeLlmProvider === selProv ? 'primary' : 'default'}
                            onClick={() => void saveDraft({ activeLlmProvider: selProv })}
                          >
                            {draft.activeLlmProvider === selProv ? '✓ 当前默认总结模型' : '设为默认总结模型'}
                          </Button>
                        )}
                      </Space>
                      <button className="sg-primary-btn" disabled={saving} onClick={() => void saveDraft()}>
                        <SaveOutlined /> 保存配置
                      </button>
                    </div>
                  </div>
                );
              })()
            )}
          </div>
        </div>
      )}

      {/* ================= TAB 4: 总结提示词 ================= */}
      {tab === 'prompts' && (
        <div className="sg-glass" style={{ maxWidth: 860, margin: '0 auto', padding: 20, display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
            <div className="sg-subtabs">
              <button className={`sg-subtab ${promptScope === 'system' ? 'active' : ''}`} onClick={() => setPromptScope('system')}>
                系统提示词 ({prompts.filter((p) => p.isSystem).length})
              </button>
              <button className={`sg-subtab ${promptScope === 'custom' ? 'active' : ''}`} onClick={() => setPromptScope('custom')}>
                自定义提示词 ({prompts.filter((p) => !p.isSystem).length})
              </button>
            </div>
            <button
              className="sg-primary-btn"
              onClick={() => setPromptModal({ name: '', description: '', content: '', isDefault: false })}
            >
              <PlusOutlined /> 新建自定义提示词
            </button>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {prompts
              .filter((p) => (promptScope === 'system' ? p.isSystem : !p.isSystem))
              .map((p) => (
                <div key={p.id} className="sg-glass-subtle" style={{ padding: 14, display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
                  <div style={{ flex: 1 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span style={{ fontWeight: 650, fontSize: 14 }}>{p.name}</span>
                      {p.isDefault && <Tag color="cyan">默认</Tag>}
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--sg-text-2)', marginTop: 4 }}>{p.description}</div>
                    <div className="vb-mono" style={{ fontSize: 11.5, color: 'var(--sg-text-3)', marginTop: 6, whiteSpace: 'pre-wrap' }}>
                      {p.content.slice(0, 140)}{p.content.length > 140 ? '…' : ''}
                    </div>
                  </div>
                  <Space>
                    <Button size="small" onClick={() => setPromptModal(p)}>
                      {p.isSystem ? '查看 / 复制' : '编辑'}
                    </Button>
                    {!p.isSystem && (
                      <Button
                        size="small"
                        danger
                        icon={<DeleteOutlined />}
                        onClick={async () => {
                          await window.videobox.deletePrompt(p.id);
                          setPrompts(await window.videobox.listPrompts());
                        }}
                      />
                    )}
                  </Space>
                </div>
              ))}
          </div>
        </div>
      )}

      {/* ================= TAB 5: Cookie 与浏览器扩展 ================= */}
      {tab === 'cookies' && (
        <div className="sg-glass" style={{ maxWidth: 860, margin: '0 auto', padding: 20, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
            <div>
              <div style={{ fontWeight: 650, fontSize: 15 }}>站点 Cookie 与浏览器嗅探桥</div>
              <div style={{ fontSize: 12.5, color: 'var(--sg-text-2)' }}>用于解锁 B站 4K / 抖音主页 / 小红书登录态解析</div>
            </div>
            <Space wrap>
              <Button
                type="primary"
                icon={<SyncOutlined />}
                onClick={async () => {
                  const r = await window.videobox.syncBrowserCookies();
                  await refreshSettings();
                  message.success(`已从内置浏览器同步 ${r.syncedDomains} 个域名 Cookie`);
                }}
              >
                从内置浏览器同步
              </Button>
              <Button
                onClick={async () => {
                  const r = await window.videobox.importCookies();
                  await refreshSettings();
                  if (r.imported > 0) message.success(`已导入 ${r.imported} 个域名 Cookie`);
                }}
              >
                导入 cookies.txt
              </Button>
              <Button onClick={() => void window.videobox.exportCookies()}>导出</Button>
              <Button
                danger
                onClick={async () => {
                  await window.videobox.clearCookies();
                  await refreshSettings();
                  message.success('已清空全部 Cookie');
                }}
              >
                清空
              </Button>
            </Space>
          </div>

          <div className="sg-well" style={{ padding: 14, fontSize: 12.5 }}>
            <div style={{ fontWeight: 600, marginBottom: 6 }}>Chrome MV3 扩展本地桥接（127.0.0.1:8722）</div>
            <div className="vb-mono" style={{ color: 'var(--sg-text-2)' }}>
              地址：{bridgeInfo?.url ?? 'http://127.0.0.1:8722'} · 配对 Token：{bridgeInfo?.token ?? '启动中'}
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ fontSize: 12.5, fontWeight: 600 }}>已存储域名 ({Object.keys(draft.cookies || {}).length})</div>
            {Object.keys(draft.cookies || {}).length === 0 ? (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无 Cookie，点击上方「从内置浏览器同步」或导入 Netscape cookies.txt" />
            ) : (
              Object.entries(draft.cookies).map(([dom, val]) => (
                <div key={dom} className="sg-glass-subtle" style={{ padding: '8px 12px', display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                  <span className="vb-mono" style={{ color: 'var(--sg-accent)' }}>{dom}</span>
                  <span className="vb-mono" style={{ color: 'var(--sg-text-3)' }}>{val.length} 字符</span>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* ================= TAB 6: 菜单与外观设置 ================= */}
      {tab === 'menu' && (
        <div className="sg-glass" style={{ maxWidth: 820, margin: '0 auto', padding: 20, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
            <div>
              <div style={{ fontWeight: 650, fontSize: 15 }}>底部悬浮 Dock 菜单自定义</div>
              <div style={{ fontSize: 12, color: 'var(--sg-text-2)' }}>自定义底部悬浮 Dock 中显示的空间与顺序，持久化至本地 SQLite</div>
            </div>
            <Space>
              <Button
                onClick={() =>
                  setDraft({
                    ...draft,
                    dockConfig: (draft.dockConfig ?? DEFAULT_DOCK_CONFIG).map((x) => ({ ...x, visible: true }))
                  })
                }
              >
                全部显示
              </Button>
              <Button onClick={() => setDraft({ ...draft, dockConfig: DEFAULT_DOCK_CONFIG })}>恢复默认</Button>
            </Space>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {[...(draft.dockConfig ?? DEFAULT_DOCK_CONFIG)]
              .sort((a, b) => a.order - b.order)
              .map((item, idx, arr) => {
                const meta = SPACE_META[item.id as keyof typeof SPACE_META];
                if (!meta) return null;
                const locked = item.id === 'settings';
                return (
                  <div
                    key={item.id}
                    className="sg-glass-subtle"
                    style={{ padding: '10px 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
                  >
                    <Space>
                      <Button size="small" type="text" disabled={idx === 0} icon={<ArrowUpOutlined />} onClick={() => moveDockItem(idx, -1)} />
                      <Button size="small" type="text" disabled={idx === arr.length - 1} icon={<ArrowDownOutlined />} onClick={() => moveDockItem(idx, 1)} />
                      <span className="sg-dock-dot" style={{ background: meta.dot }} />
                      <span style={{ fontWeight: 600 }}>{meta.zh}</span>
                      {locked && <span style={{ fontSize: 11.5, color: 'var(--sg-text-3)' }}>始终显示</span>}
                    </Space>
                    <Switch
                      disabled={locked}
                      checked={locked ? true : item.visible}
                      onChange={(v) =>
                        setDraft({
                          ...draft,
                          dockConfig: arr.map((x) => (x.id === item.id ? { ...x, visible: v } : x))
                        })
                      }
                    />
                  </div>
                );
              })}
          </div>

          <div className="sg-well" style={{ padding: 14, display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 14 }}>
            <Space>
              <span>视觉主题：</span>
              <div className="sg-subtabs">
                <button className={`sg-subtab ${mode === 'dark' ? 'active' : ''}`} onClick={() => setMode('dark')}>
                  深空极光 Dark
                </button>
                <button className={`sg-subtab ${mode === 'light' ? 'active' : ''}`} onClick={() => setMode('light')}>
                  冰雾玻璃 Light
                </button>
              </div>
            </Space>
            <Space>
              <GlobalOutlined />
              <span>界面语言：</span>
              <Select
                size="small"
                value={lang}
                onChange={setLang}
                style={{ width: 120 }}
                options={[
                  { value: 'zh-CN', label: '简体中文' },
                  { value: 'en-US', label: 'English' }
                ]}
              />
            </Space>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button className="sg-primary-btn" disabled={saving} onClick={() => void saveDraft()}>
              <SaveOutlined /> 保存菜单与外观
            </button>
          </div>
        </div>
      )}

      {/* ================= TAB 7: 关于与系统诊断 ================= */}
      {tab === 'about' && (
        <div style={{ maxWidth: 860, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="sg-glass" style={{ padding: 20, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
              <img
                src={logoUrl}
                alt="VideoBox"
                style={{ width: 48, height: 48, borderRadius: 12, display: 'block', objectFit: 'contain', flex: 'none', boxShadow: '0 2px 8px rgba(0,0,0,0.18)' }}
              />
              <div>
                <div style={{ fontSize: 12, color: 'var(--sg-text-3)' }}>当前版本</div>
                <div className="vb-mono" style={{ fontSize: 24, fontWeight: 700, marginTop: 2 }}>VideoBox V2.0.0</div>
                <div style={{ fontSize: 12.5, color: 'var(--sg-text-2)', marginTop: 4 }}>
                  开源无广告 · 本地优先 · 桌面多媒体与 AI 创作空间
                </div>
              </div>
            </div>
            <Space>
              <Button icon={<ReloadOutlined />} onClick={refreshDiag}>重新诊断</Button>
              <Button
                icon={<DownloadOutlined />}
                onClick={async () => {
                  const r = await window.videobox.exportLogs();
                  if (r.ok) message.success(`脱敏诊断日志已导出：${r.path}`);
                }}
              >
                导出本地诊断日志
              </Button>
            </Space>
          </div>

          <div className="sg-glass" style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ fontWeight: 650, fontSize: 15 }}>运行环境与引擎健康自检</div>
            {(diag?.items ?? []).map((it) => (
              <div key={it.key} className="sg-glass-subtle" style={{ padding: '10px 14px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                <div>
                  <div style={{ fontWeight: 600, fontSize: 13.5, display: 'flex', alignItems: 'center', gap: 8 }}>
                    {it.ok ? (
                      <CheckCircleOutlined style={{ color: 'var(--sg-ok)' }} />
                    ) : (
                      <CloseCircleOutlined style={{ color: 'var(--sg-warn)' }} />
                    )}
                    <span>{it.label}</span>
                  </div>
                  <div className="vb-mono" style={{ fontSize: 11.5, color: 'var(--sg-text-3)', marginTop: 2 }}>{it.detail}</div>
                  {it.hint && <div style={{ fontSize: 12, color: 'var(--sg-warn)', marginTop: 2 }}>{it.hint}</div>}
                </div>
                <Tag color={it.ok ? 'success' : 'warning'}>{it.ok ? '正常' : '未就位'}</Tag>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Prompt Edit / Clone Modal */}
      <Modal
        open={!!promptModal}
        onCancel={() => setPromptModal(null)}
        title={promptModal?.isSystem ? '查看系统提示词（保存将另存为自定义模板）' : promptModal?.id ? '编辑自定义提示词' : '新建自定义提示词'}
        onOk={async () => {
          if (!promptModal?.name?.trim() || !promptModal?.content?.trim()) {
            message.warning('请填写模板名称与提示词内容');
            return;
          }
          await window.videobox.savePrompt({
            id: promptModal.isSystem ? undefined : promptModal.id,
            name: promptModal.isSystem ? `${promptModal.name}（副本）` : promptModal.name,
            description: promptModal.description || '',
            content: promptModal.content,
            isSystem: false,
            isDefault: Boolean(promptModal.isDefault)
          });
          setPrompts(await window.videobox.listPrompts());
          setPromptModal(null);
          message.success('提示词模板已保存');
        }}
      >
        {promptModal && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Input
              placeholder="模板名称"
              value={promptModal.name ?? ''}
              onChange={(e) => setPromptModal({ ...promptModal, name: e.target.value })}
            />
            <Input
              placeholder="简短说明（用途）"
              value={promptModal.description ?? ''}
              onChange={(e) => setPromptModal({ ...promptModal, description: e.target.value })}
            />
            <Input.TextArea
              rows={7}
              placeholder="请输入发给大模型的系统提示词（System Prompt）"
              value={promptModal.content ?? ''}
              onChange={(e) => setPromptModal({ ...promptModal, content: e.target.value })}
            />
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>设为默认总结提示词</span>
              <Switch
                checked={Boolean(promptModal.isDefault)}
                onChange={(v) => setPromptModal({ ...promptModal, isDefault: v })}
              />
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
