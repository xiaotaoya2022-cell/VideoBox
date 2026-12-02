/**
 * 设置（第二轮重设计，DECISIONS D31/D32/D35/D36）：
 * - 分域 Tabs：下载 / 代理 / 命名 / 服务 / AI / 外观 / 诊断，降低单页密度；
 * - 命名闭环（D31）：模板 + 变量 chips + 实时预览（走主进程 renderRelativePath 同一实现）+ 恢复默认；
 * - 诊断面板（D35）：运行环境自检（venv / ffmpeg / aria2 / 解析服务 / 桥 / 代理）；
 * - API Key 一律密码框掩码（D36）。
 */
import { useEffect, useRef, useState } from 'react';
import {
  App as AntApp,
  Button,
  Checkbox,
  Form,
  Input,
  InputNumber,
  Popconfirm,
  Radio,
  Select,
  Space,
  Tabs,
  Tag,
  Typography
} from 'antd';
import { FolderOpenOutlined, RedoOutlined, UndoOutlined } from '@ant-design/icons';
import { DEFAULT_NAMING_TEMPLATE, type AppSettings } from '../../shared/types';
import PageContainer from '../components/PageContainer';
import { useTheme } from '../theme';

const NAMING_VARS = ['platform', 'user_name', 'content', 'aweme_id', 'quality', 'ext'] as const;

const PREVIEW_VARS = {
  platform: '抖音',
  user_name: '示例作者',
  content: '示例视频标题',
  aweme_id: '7d3f9a',
  quality: '1080p',
  extension: 'mp4'
};

type AppDiagnostics = Awaited<ReturnType<typeof window.videobox.diagnostics>>;

/** 诊断面板（D35）：独立小部件，进入诊断域才加载 */
function DiagnosticsPanel() {
  const [items, setItems] = useState<AppDiagnostics['items']>([]);
  const [checkedAt, setCheckedAt] = useState(0);
  const [loading, setLoading] = useState(true);

  async function run() {
    setLoading(true);
    try {
      const r = await window.videobox.diagnostics();
      setItems(r.items);
      setCheckedAt(r.checkedAt);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void run();
  }, []);

  return (
    <div data-testid="diag-panel">
      <Space style={{ width: '100%', justifyContent: 'space-between', marginBottom: 12 }}>
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          {checkedAt ? `检测于 ${new Date(checkedAt).toLocaleTimeString()}` : '检测中…'}
        </Typography.Text>
        <Button
          size="small"
          icon={<RedoOutlined />}
          loading={loading}
          onClick={() => void run()}
          data-testid="diag-refresh"
        >
          重新检测
        </Button>
      </Space>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {items.map((it) => (
          <div
            key={it.key}
            style={{ padding: '10px 14px', borderRadius: 8, background: 'var(--vb-panel-2)' }}
          >
            <Space size={8}>
              <span className={`vb-dot ${it.ok ? 'ok' : 'err'}`} />
              <b>{it.label}</b>
              <Tag color={it.ok ? 'success' : 'error'}>{it.ok ? '正常' : '异常'}</Tag>
            </Space>
            <div className="vb-text-2" style={{ fontSize: 12, marginTop: 4 }}>
              {it.detail}
            </div>
            {!it.ok && it.hint && (
              <div className="vb-text-3" style={{ fontSize: 12, marginTop: 2 }}>
                建议：{it.hint}
              </div>
            )}
          </div>
        ))}
        {items.length === 0 && !loading && (
          <Typography.Text type="secondary">暂无检测结果</Typography.Text>
        )}
      </div>
    </div>
  );
}

export default function SettingsPage() {
  const { message } = AntApp.useApp();
  const { mode, setMode } = useTheme();
  const [form] = Form.useForm<AppSettings>();
  const [saving, setSaving] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [cookieCount, setCookieCount] = useState(0);
  const [preview, setPreview] = useState('');
  const [activeTab, setActiveTab] = useState('download');
  const previewTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    void window.videobox.getSettings().then((s) => {
      form.setFieldsValue(s);
      setCookieCount(Object.keys(s.cookies ?? {}).length);
      setLoaded(true);
    });
  }, [form]);

  // 命名预览：模板变化 300ms 防抖后走 IPC（与真实落盘同一实现）
  useEffect(() => {
    if (!loaded) return;
    if (previewTimer.current) clearTimeout(previewTimer.current);
    previewTimer.current = setTimeout(() => {
      const tpl = form.getFieldValue('namingTemplate') as string | undefined;
      if (tpl === undefined) return;
      void window.videobox
        .namingPreview(tpl || '', { ...PREVIEW_VARS })
        .then((r) => setPreview(r.path))
        .catch(() => setPreview('（模板无效，保存后将回退默认命名）'));
    }, 300);
    return () => {
      if (previewTimer.current) clearTimeout(previewTimer.current);
    };
  }, [loaded, form, activeTab]);

  async function onSave() {
    const values = form.getFieldsValue();
    setSaving(true);
    try {
      const next = await window.videobox.setSettings(values);
      form.setFieldsValue(next);
      message.success('设置已保存');
    } finally {
      setSaving(false);
    }
  }

  function insertVar(name: string) {
    const cur = (form.getFieldValue('namingTemplate') as string | undefined) ?? '';
    form.setFieldValue('namingTemplate', cur + `{${name}}`);
  }

  return (
    <PageContainer title="设置" subtitle="分域管理下载、代理、命名、服务与 AI 配置">
      {loaded && (
        <Form form={form} layout="vertical" initialValues={{ maxDownloadQueue: 3 }}>
          <Tabs
            activeKey={activeTab}
            onChange={setActiveTab}
            data-testid="settings-tabs"
            items={[
              {
                key: 'download',
                label: '下载',
                children: (
                  <>
                    <Form.Item label="下载目录" name="downloadDir" rules={[{ required: true }]}>
                      <Space.Compact style={{ width: '100%' }}>
                        <Input data-testid="download-dir-input" />
                        <Button
                          icon={<FolderOpenOutlined />}
                          onClick={async () => {
                            const dir = await window.videobox.chooseDirectory();
                            if (dir) form.setFieldValue('downloadDir', dir);
                          }}
                        >
                          选择
                        </Button>
                      </Space.Compact>
                    </Form.Item>
                    <Space size={24} wrap>
                      <Form.Item
                        label="最大下载并发"
                        name="maxDownloadQueue"
                        tooltip="同时进行的下载数（1-10）"
                      >
                        <InputNumber min={1} max={10} />
                      </Form.Item>
                      <Form.Item
                        label="分片并发"
                        name="chunkConcurrency"
                        tooltip="单任务分片并发数（1-16）"
                      >
                        <InputNumber min={1} max={16} />
                      </Form.Item>
                    </Space>
                    <Form.Item
                      label="Cookie 管理"
                      tooltip="导入 Netscape cookies.txt（浏览器导出）；按域名匹配后自动用于解析与下载"
                    >
                      <Space size={8} wrap>
                        <Button
                          onClick={async () => {
                            const r = await window.videobox.importCookies();
                            if (r.imported > 0) {
                              message.success(`已导入 ${r.imported} 个域的 Cookie`);
                              setCookieCount(Object.keys(r.cookies ?? {}).length);
                            }
                          }}
                        >
                          导入 cookies.txt
                        </Button>
                        <Button onClick={() => void window.videobox.exportCookies()}>导出</Button>
                        <Popconfirm
                          title="清空全部已存 Cookie？"
                          onConfirm={async () => {
                            await window.videobox.clearCookies();
                            setCookieCount(0);
                            message.success('已清空');
                          }}
                        >
                          <Button danger>清空</Button>
                        </Popconfirm>
                        <Typography.Text type="secondary">
                          已存域名数：{cookieCount}
                        </Typography.Text>
                      </Space>
                    </Form.Item>
                  </>
                )
              },
              {
                key: 'proxy',
                label: '代理',
                children: (
                  <>
                    <Form.Item label="代理模式" name="proxyMode">
                      <Radio.Group data-testid="proxy-mode">
                        <Radio value="system">跟随系统</Radio>
                        <Radio value="manual">手动代理</Radio>
                      </Radio.Group>
                    </Form.Item>
                    <Form.Item noStyle shouldUpdate={(prev, cur) => prev.proxyMode !== cur.proxyMode}>
                      {() =>
                        form.getFieldValue('proxyMode') === 'manual' && (
                          <>
                            <Form.Item
                              label="代理地址"
                              name="proxyUrl"
                              tooltip="如 http://127.0.0.1:7890（仅支持 http 代理）"
                            >
                              <Input placeholder="http://127.0.0.1:7890" />
                            </Form.Item>
                            <Form.Item label="分流应用范围" tooltip="国内/国际分组各自启用代理">
                              <Space size={16} wrap>
                                <Form.Item name="proxyDomestic" valuePropName="checked" noStyle>
                                  <Checkbox>国内平台（抖音/B站/快手/小红书）</Checkbox>
                                </Form.Item>
                                <Form.Item name="proxyInternational" valuePropName="checked" noStyle>
                                  <Checkbox>国际平台（YouTube/X/IG/TikTok 等）</Checkbox>
                                </Form.Item>
                              </Space>
                            </Form.Item>
                          </>
                        )
                      }
                    </Form.Item>
                  </>
                )
              },
              {
                key: 'naming',
                label: '命名',
                children: (
                  <>
                    <Form.Item
                      label="命名模板"
                      name="namingTemplate"
                      tooltip="点击下方变量插入模板；非法字符自动清洗"
                    >
                      <Input data-testid="naming-template" placeholder={DEFAULT_NAMING_TEMPLATE} />
                    </Form.Item>
                    <Space size={6} wrap style={{ marginBottom: 12 }} data-testid="naming-chips">
                      {NAMING_VARS.map((v) => (
                        <Tag.CheckableTag key={v} checked={false} onClick={() => insertVar(v)}>
                          <span className="vb-mono">{`{${v}}`}</span>
                        </Tag.CheckableTag>
                      ))}
                      <Button
                        size="small"
                        type="text"
                        icon={<UndoOutlined />}
                        data-testid="naming-reset"
                        onClick={() => {
                          form.setFieldValue('namingTemplate', DEFAULT_NAMING_TEMPLATE);
                          message.info('已恢复默认模板（记得保存）');
                        }}
                      >
                        恢复默认
                      </Button>
                    </Space>
                    <div
                      style={{
                        padding: '10px 14px',
                        borderRadius: 8,
                        background: 'var(--vb-panel-2)'
                      }}
                      data-testid="naming-preview"
                    >
                      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                        实时预览（示例：抖音 · 示例作者 · 1080p · mp4）
                      </Typography.Text>
                      <div className="vb-mono" style={{ marginTop: 4, wordBreak: 'break-all' }}>
                        {preview || '…'}
                      </div>
                    </div>
                  </>
                )
              },
              {
                key: 'service',
                label: '服务',
                children: (
                  <>
                    <Form.Item
                      label="抖音解析服务地址"
                      name="parseServiceUrl"
                      tooltip="本地 FastAPI 服务，默认 http://127.0.0.1:8721；不可用时自动降级 yt-dlp"
                    >
                      <Input />
                    </Form.Item>
                    <Form.Item label="解析服务 Token" name="parseServiceToken">
                      <Input.Password placeholder="本地服务鉴权 token" />
                    </Form.Item>
                    <Form.Item
                      label="浏览器扩展（本地桥）"
                      tooltip="扩展加载方法见仓库 extension/README.md"
                    >
                      <Space size={8} wrap>
                        <Button
                          onClick={async () => {
                            const info = await window.videobox.bridgeInfo();
                            try {
                              await navigator.clipboard.writeText(info.token);
                              message.success('桥接令牌已复制');
                            } catch {
                              message.info('令牌：' + info.token);
                            }
                          }}
                        >
                          复制桥接令牌
                        </Button>
                        <Typography.Text type="secondary" code>
                          http://127.0.0.1:8722
                        </Typography.Text>
                      </Space>
                    </Form.Item>
                  </>
                )
              },
              {
                key: 'ai',
                label: 'AI',
                children: (
                  <>
                    <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>
                      转写与 AI 使用你自配的 Key，费用由你的云账户承担；Key 仅保存在本地配置文件，界面以密码框掩码显示。
                    </Typography.Paragraph>
                    <Form.Item
                      label="whisper 模型"
                      name="whisperModel"
                      tooltip="base 较快 / small 更准；首次使用自动下载"
                    >
                      <Select
                        style={{ width: 110 }}
                        options={[
                          { value: 'base', label: 'base' },
                          { value: 'small', label: 'small' },
                          { value: 'medium', label: 'medium' }
                        ]}
                      />
                    </Form.Item>
                    <Form.Item
                      label="云转写接口地址"
                      name="asrCloudBaseUrl"
                      tooltip="OpenAI 兼容 /v1 地址，如 https://api.siliconflow.cn/v1"
                    >
                      <Input placeholder="https://…/v1" />
                    </Form.Item>
                    <Space size={24} wrap>
                      <Form.Item label="云转写 Key" name="asrCloudApiKey">
                        <Input.Password placeholder="sk-…" autoComplete="new-password" />
                      </Form.Item>
                      <Form.Item label="转写模型" name="asrCloudModel">
                        <Input
                          placeholder="SenseVoiceSmall / whisper-large-v3"
                          style={{ width: 220 }}
                        />
                      </Form.Item>
                    </Space>
                    <Form.Item
                      label="LLM 接口地址"
                      name="llmBaseUrl"
                      tooltip="OpenAI 兼容地址（总结/问答/翻译）"
                    >
                      <Input placeholder="https://…/v1" data-testid="llm-base-input" />
                    </Form.Item>
                    <Space size={24} wrap>
                      <Form.Item label="LLM Key" name="llmApiKey">
                        <Input.Password placeholder="sk-…" autoComplete="new-password" data-testid="llm-key-input" />
                      </Form.Item>
                      <Form.Item label="LLM 模型" name="llmModel">
                        <Input
                          placeholder="qwen-plus / gpt-4o-mini 等"
                          style={{ width: 220 }}
                          data-testid="llm-model-input"
                        />
                      </Form.Item>
                    </Space>
                  </>
                )
              },
              {
                key: 'appearance',
                label: '外观',
                children: (
                  <Form.Item label="界面主题" name="uiTheme" tooltip="深色为默认；切换立即生效并保存">
                    <Radio.Group
                      data-testid="theme-mode-radio"
                      value={mode}
                      onChange={(e) => setMode(e.target.value as 'dark' | 'light')}
                    >
                      <Radio value="dark">深色</Radio>
                      <Radio value="light">浅色</Radio>
                    </Radio.Group>
                  </Form.Item>
                )
              },
              {
                key: 'diag',
                label: '诊断',
                children: <DiagnosticsPanel />
              }
            ]}
          />
          <Space style={{ marginTop: 8 }}>
            <Button
              type="primary"
              loading={saving}
              onClick={() => void onSave()}
              data-testid="settings-save"
            >
              保存设置
            </Button>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              yt-dlp 运行环境由 scripts/setup-ytdlp.sh 安装到项目 .venv-ytdlp
            </Typography.Text>
          </Space>
        </Form>
      )}
    </PageContainer>
  );
}
