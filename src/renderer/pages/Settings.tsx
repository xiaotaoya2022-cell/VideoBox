import { useEffect, useState } from 'react';
import { App as AntApp, Button, Card, Checkbox, Form, Input, InputNumber, Popconfirm, Radio, Select, Space, Typography } from 'antd';
import { FolderOpenOutlined } from '@ant-design/icons';
import type { AppSettings } from '../../shared/types';

export default function SettingsPage() {
  const { message } = AntApp.useApp();
  const [form] = Form.useForm<AppSettings>();
  const [saving, setSaving] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [cookieCount, setCookieCount] = useState(0);

  useEffect(() => {
    void window.videobox.getSettings().then((s) => {
      form.setFieldsValue(s);
      setCookieCount(Object.keys(s.cookies ?? {}).length);
      setLoaded(true);
    });
  }, [form]);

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

  return (
    <div style={{ maxWidth: 760, margin: '0 auto' }}>
      <Card title="设置" size="small">
        {loaded && (
          <Form form={form} layout="vertical" initialValues={{ maxDownloadQueue: 3 }}>
            <Form.Item label="下载目录" name="downloadDir" rules={[{ required: true }]}>
              <Space.Compact style={{ width: '100%' }}>
                <Input />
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
              label="命名模板"
              name="namingTemplate"
              tooltip="可用变量：{platform} {user_name} {content} {aweme_id} {quality} {ext}；非法字符自动清洗"
            >
              <Input placeholder="{platform}/{user_name}-{content}.{ext}" />
            </Form.Item>
            <Form.Item label="代理模式" name="proxyMode">
              <Radio.Group>
                <Radio value="system">跟随系统</Radio>
                <Radio value="manual">手动代理</Radio>
              </Radio.Group>
            </Form.Item>
            <Form.Item noStyle shouldUpdate={(prev, cur) => prev.proxyMode !== cur.proxyMode}>
              {() =>
                form.getFieldValue('proxyMode') === 'manual' && (
                  <>
                    <Form.Item label="代理地址" name="proxyUrl" tooltip="如 http://127.0.0.1:7890（仅支持 http 代理）">
                      <Input placeholder="http://127.0.0.1:7890" />
                    </Form.Item>
                    <Form.Item label="分流应用范围" tooltip="国内/国际分组各自启用代理">
                      <Space size={16}>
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
            <Form.Item label="抖音解析服务地址" name="parseServiceUrl" tooltip="本地 FastAPI 服务，默认 http://127.0.0.1:8721；不可用时自动降级 yt-dlp">
              <Input />
            </Form.Item>
            <Form.Item label="解析服务 Token" name="parseServiceToken">
              <Input.Password placeholder="本地服务鉴权 token" />
            </Form.Item>
            <Form.Item label="Cookie 管理" tooltip="导入 Netscape cookies.txt（浏览器导出）；按域名匹配后自动用于解析与下载">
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
                <Typography.Text type="secondary">已存域名数：{cookieCount}</Typography.Text>
              </Space>
            </Form.Item>
            <Form.Item label="浏览器扩展（本地桥）" tooltip="扩展加载方法见仓库 extension/README.md">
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
            <Card type="inner" title="转写与 AI（用户自配 Key，费用由你的云账户承担）" size="small">
              <Space size={24} wrap>
                <Form.Item label="whisper 模型" name="whisperModel" tooltip="base 较快 / small 更准；首次使用自动下载">
                  <Select
                    style={{ width: 110 }}
                    options={[
                      { value: 'base', label: 'base' },
                      { value: 'small', label: 'small' },
                      { value: 'medium', label: 'medium' }
                    ]}
                  />
                </Form.Item>
              </Space>
              <Form.Item label="云转写接口地址" name="asrCloudBaseUrl" tooltip="OpenAI 兼容 /v1 地址，如 https://api.siliconflow.cn/v1">
                <Input placeholder="https://…/v1" />
              </Form.Item>
              <Space size={24} wrap>
                <Form.Item label="云转写 Key" name="asrCloudApiKey">
                  <Input.Password placeholder="sk-…" />
                </Form.Item>
                <Form.Item label="转写模型" name="asrCloudModel">
                  <Input placeholder="SenseVoiceSmall / whisper-large-v3" style={{ width: 220 }} />
                </Form.Item>
              </Space>
              <Form.Item label="LLM 接口地址" name="llmBaseUrl" tooltip="OpenAI 兼容地址（总结/问答/翻译）">
                <Input placeholder="https://…/v1" />
              </Form.Item>
              <Space size={24} wrap>
                <Form.Item label="LLM Key" name="llmApiKey">
                  <Input.Password placeholder="sk-…" />
                </Form.Item>
                <Form.Item label="LLM 模型" name="llmModel">
                  <Input placeholder="qwen-plus / gpt-4o-mini 等" style={{ width: 220 }} />
                </Form.Item>
              </Space>
            </Card>
            <Space>
              <Button type="primary" loading={saving} onClick={() => void onSave()}>
                保存设置
              </Button>
            </Space>
          </Form>
        )}
        <Typography.Paragraph type="secondary" style={{ marginTop: 16, marginBottom: 0, fontSize: 12 }}>
          提示：yt-dlp 运行环境由 scripts/setup-ytdlp.sh 安装到项目 .venv-ytdlp；AI/云功能（后续版本）一律使用你自己配置的 API Key。
        </Typography.Paragraph>
      </Card>
    </div>
  );
}
