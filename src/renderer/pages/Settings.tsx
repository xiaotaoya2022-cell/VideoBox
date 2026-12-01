import { useEffect, useState } from 'react';
import { App as AntApp, Button, Card, Form, Input, InputNumber, Radio, Space, Typography } from 'antd';
import { FolderOpenOutlined } from '@ant-design/icons';
import type { AppSettings } from '../../shared/types';

export default function SettingsPage() {
  const { message } = AntApp.useApp();
  const [form] = Form.useForm<AppSettings>();
  const [saving, setSaving] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    void window.videobox.getSettings().then((s) => {
      form.setFieldsValue(s);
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
                  <Form.Item label="代理地址" name="proxyUrl" tooltip="如 http://127.0.0.1:7890">
                    <Input placeholder="http://127.0.0.1:7890" />
                  </Form.Item>
                )
              }
            </Form.Item>
            <Form.Item label="抖音解析服务地址" name="parseServiceUrl" tooltip="本地 FastAPI 服务，默认 http://127.0.0.1:8721；不可用时自动降级 yt-dlp">
              <Input />
            </Form.Item>
            <Form.Item label="解析服务 Token" name="parseServiceToken">
              <Input.Password placeholder="本地服务鉴权 token" />
            </Form.Item>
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
