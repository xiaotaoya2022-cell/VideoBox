/**
 * 图片工具空间（Spatial Glass）：
 * 1. 图片翻译（本地上传 / URL + 阿里云/多模态 VLM + 语言互换 + 通用/电商领域 + 历史搜索）
 * 2. AI 图片擦除（真实交互式 Canvas 画笔涂抹遮罩 + 云端/本地双引擎 + Before/After 滑杆对比）
 * 3. AI 图片超清修复（2x / 4x + 云端/本地双引擎 + 左右对照滑杆）
 * 4. AI 图片转动漫（支持上传参考图画风 + Before/After 对照滑杆）
 * 5. 本地图片批处理工具箱（离线高速：裁切/缩放/质量压缩/WebP·PNG·JPG 转换/旋转翻转/锐化）
 */
import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  App as AntApp,
  Button,
  Empty,
  Input,
  InputNumber,
  Select,
  Slider,
  Space,
  Switch
} from 'antd';
import {
  ClearOutlined,
  DeleteOutlined,
  FolderOpenOutlined,
  PictureOutlined,
  ReloadOutlined,
  SettingOutlined,
  SwapOutlined,
  UploadOutlined
} from '@ant-design/icons';
import type { AiMediaKind, AiMediaTaskRow } from '../../shared/types';
import { useAppStore, vbMediaUrl } from '../theme';
import StatusTag from '../components/StatusTag';

type ImgTab = 'translate' | 'erase' | 'upscale' | 'anime' | 'local';

function BeforeAfterSlider({ beforeSrc, afterSrc }: { beforeSrc: string; afterSrc: string }) {
  const [pos, setPos] = useState(50);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div
        style={{
          position: 'relative',
          width: '100%',
          height: 280,
          borderRadius: 14,
          overflow: 'hidden',
          background: '#05070c',
          border: '1px solid var(--sg-border)'
        }}
      >
        <img
          src={afterSrc}
          alt="After"
          style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain' }}
        />
        <div
          style={{
            position: 'absolute',
            inset: 0,
            clipPath: `inset(0 ${100 - pos}% 0 0)`
          }}
        >
          <img
            src={beforeSrc}
            alt="Before"
            style={{ width: '100%', height: '100%', objectFit: 'contain' }}
          />
        </div>
        <div
          style={{
            position: 'absolute',
            top: 0,
            bottom: 0,
            left: `${pos}%`,
            width: 2,
            background: 'var(--sg-accent)',
            boxShadow: 'none'
          }}
        />
        <span className="sg-badge-accent" style={{ position: 'absolute', top: 10, left: 10 }}>原图 Before</span>
        <span className="sg-badge-ai" style={{ position: 'absolute', top: 10, right: 10 }}>处理后 After</span>
      </div>
      <Slider min={5} max={95} value={pos} onChange={setPos} />
    </div>
  );
}

export default function ImageToolsSpace() {
  const { message } = AntApp.useApp();
  const { t, subTab, navigate, handoff, clearHandoff, settings } = useAppStore();
  const [tab, setTab] = useState<ImgTab>((subTab as ImgTab) || 'translate');

  const [sourcePath, setSourcePath] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [refStylePath, setRefStylePath] = useState('');
  const [resultPath, setResultPath] = useState('');
  const [translatedText, setTranslatedText] = useState('');
  const [running, setRunning] = useState(false);
  const [history, setHistory] = useState<AiMediaTaskRow[]>([]);
  const [searchQ, setSearchQ] = useState('');

  // Translate params
  const [srcLang, setSrcLang] = useState('zh');
  const [dstLang, setDstLang] = useState('en');
  const [domain, setDomain] = useState<'general' | 'ecommerce'>('general');
  const [transChannel, setTransChannel] = useState<'vlm' | 'aliyun'>('vlm');

  // Erase brush canvas
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [brushSize, setBrushSize] = useState(22);
  const [isDrawing, setIsDrawing] = useState(false);
  const [engineMode, setEngineMode] = useState<'local' | 'cloud'>('local');

  // Upscale params
  const [upscaleFactor, setUpscaleFactor] = useState<number>(2);

  // Local batch params
  const [localFiles, setLocalFiles] = useState<string[]>([]);
  const [localFmt, setLocalFmt] = useState('webp');
  const [localQuality, setLocalQuality] = useState(86);
  const [localWidth, setLocalWidth] = useState<number | null>(null);
  const [localRotate, setLocalRotate] = useState('0');
  const [localSharpen, setLocalSharpen] = useState(false);

  const kindOf = (tb: ImgTab): AiMediaKind =>
    tb === 'translate'
      ? 'image_translate'
      : tb === 'erase'
        ? 'image_erase'
        : tb === 'upscale'
          ? 'image_upscale'
          : tb === 'anime'
            ? 'image_anime'
            : 'image_local';

  const loadHistory = async (tb: ImgTab) => {
    try {
      setHistory(await window.videobox.listAiMediaTasks(kindOf(tb)));
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    if (subTab && ['translate', 'erase', 'upscale', 'anime', 'local'].includes(subTab)) {
      setTab(subTab as ImgTab);
    }
  }, [subTab]);

  useEffect(() => {
    void loadHistory(tab);
    setResultPath('');
    setTranslatedText('');
  }, [tab]);

  useEffect(() => {
    if (!handoff || handoff.target !== 'imagetools') return;
    if (handoff.subTab && ['translate', 'erase', 'upscale', 'anime', 'local'].includes(handoff.subTab)) {
      setTab(handoff.subTab as ImgTab);
    }
    if (handoff.filePath) {
      setSourcePath(handoff.filePath);
      setLocalFiles([handoff.filePath]);
    }
    clearHandoff();
  }, [handoff]);

  // Draw base image onto interactive brush canvas when in Erase tab
  useEffect(() => {
    if (tab !== 'erase' || !sourcePath || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const img = new Image();
    img.onload = () => {
      canvas.width = Math.min(820, img.naturalWidth || 640);
      canvas.height = Math.round((canvas.width / (img.naturalWidth || 640)) * (img.naturalHeight || 360));
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    };
    img.src = vbMediaUrl(sourcePath);
  }, [tab, sourcePath]);

  const drawBrushAt = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const rect = canvas.getBoundingClientRect();
    const x = ((clientX - rect.left) / rect.width) * canvas.width;
    const y = ((clientY - rect.top) / rect.height) * canvas.height;
    // 本地实时软模糊修复笔刷（涂抹区域平滑融合）
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, brushSize / 2, 0, Math.PI * 2);
    ctx.clip();
    ctx.filter = 'blur(8px)';
    ctx.drawImage(canvas, 0, 0);
    ctx.restore();
  };

  const pickImage = async (forRef = false) => {
    const f = await window.videobox.chooseFiles({
      title: '选择图片文件',
      extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif'],
      multi: false
    });
    if (f[0]) {
      if (forRef) setRefStylePath(f[0]);
      else {
        setSourcePath(f[0]);
        setResultPath('');
      }
    }
  };

  const runCurrentTool = async () => {
    const src = sourcePath || imageUrl.trim();
    if (tab === 'local') {
      const files = localFiles.length > 0 ? localFiles : src ? [src] : [];
      if (files.length === 0) {
        message.warning('请选择至少一张图片');
        return;
      }
      setRunning(true);
      try {
        let lastOut = '';
        for (const f of files) {
          const r = await window.videobox.runAiMediaTask({
            kind: 'image_local',
            sourcePath: f,
            params: {
              format: localFmt,
              quality: localQuality,
              width: localWidth ?? 0,
              rotate: localRotate,
              sharpen: localSharpen
            }
          });
          if (r.status === 'done' && r.outputPath) lastOut = r.outputPath;
          else if (r.error) message.error(r.error);
        }
        if (lastOut) {
          setResultPath(lastOut);
          message.success(`已完成 ${files.length} 张本地图片批处理`);
        }
        await loadHistory('local');
      } finally {
        setRunning(false);
      }
      return;
    }

    if (!src) {
      message.warning('请先上传本地图片或输入图片 URL');
      return;
    }

    setRunning(true);
    try {
      const extra: Record<string, unknown> = { engine: engineMode };
      if (tab === 'translate') {
        extra.engine = transChannel;
        extra.sourceLang = srcLang;
        extra.targetLang = dstLang;
        extra.domain = domain;
      } else if (tab === 'upscale') {
        extra.scale = upscaleFactor;
      } else if (tab === 'anime' && refStylePath) {
        extra.refStylePath = refStylePath;
      } else if (tab === 'erase' && engineMode === 'local' && canvasRef.current) {
        extra.renderedDataUrl = canvasRef.current.toDataURL('image/png');
      }

      const res = await window.videobox.runAiMediaTask({
        kind: kindOf(tab),
        sourcePath: src,
        params: extra
      });
      await loadHistory(tab);
      if (res.status === 'done') {
        if (res.outputPath) setResultPath(res.outputPath);
        if (typeof res.params?.translatedText === 'string') setTranslatedText(res.params.translatedText);
        message.success('图片处理完成');
      } else {
        message.error(res.error || '处理失败');
      }
    } finally {
      setRunning(false);
    }
  };

  const cloudConfigured = Boolean(
    (settings?.providers?.aliyun?.enabled && settings.providers.aliyun.apiKey) ||
      (settings?.providers?.volcengine?.enabled && settings.providers.volcengine.apiKey)
  );

  const filteredHistory = history.filter((h) =>
    !searchQ.trim() ? true : h.title.toLowerCase().includes(searchQ.toLowerCase()) || h.id.includes(searchQ)
  );

  return (
    <div className="sg-container">
      <div className="sg-space-head">
        <div>
          <h1 className="sg-title">{t('图片工具', 'Image & AI Visual Studio')}</h1>
          <p className="sg-subtitle">
            {t('图片翻译、画笔擦除、AI 超清修复、转动漫及离线高速批量处理', 'Translate, brush erase, upscale, anime stylize & offline batch')}
          </p>
        </div>
        <div className="sg-subtabs">
          {(
            [
              ['translate', '图片翻译'],
              ['erase', 'AI 图片擦除'],
              ['upscale', 'AI 图片超清修复'],
              ['anime', 'AI 图片转动漫'],
              ['local', '本地批处理']
            ] as Array<[ImgTab, string]>
          ).map(([id, label]) => (
            <button key={id} className={`sg-subtab ${tab === id ? 'active' : ''}`} onClick={() => setTab(id)}>
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Main Workspace */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(12, minmax(0, 1fr))', gap: 16, marginBottom: 16, flex: '1 1 0', minHeight: 0 }}>
        {/* Left Interactive Canvas / Upload Stage */}
        <div className="sg-glass" style={{ gridColumn: 'span 7', padding: 18, display: 'flex', flexDirection: 'column', gap: 14, minHeight: 0, overflowY: 'auto' }}>
          {engineMode === 'cloud' && !cloudConfigured && tab !== 'local' && tab !== 'translate' && (
            <Alert
              type="warning"
              showIcon
              message="未检测到阿里云万相或火山引擎凭证，请前往设置配置，或切至「本地免费引擎」立即体验"
              action={
                <Button size="small" icon={<SettingOutlined />} onClick={() => navigate('settings', 'providers')}>
                  前往设置
                </Button>
              }
            />
          )}

          {tab === 'local' ? (
            <div className="sg-well" style={{ padding: 24, borderRadius: 12, textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
              <Button
                type="primary"
                icon={<UploadOutlined />}
                onClick={async () => {
                  const files = await window.videobox.chooseFiles({
                    title: '选择图片（支持多选批处理）',
                    extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp'],
                    multi: true
                  });
                  if (files.length) {
                    setLocalFiles(files);
                    setSourcePath(files[0]);
                  }
                }}
              >
                选择多张本地图片 ({localFiles.length})
              </Button>
              {localFiles.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'center' }}>
                  {localFiles.slice(0, 6).map((f) => (
                    <img key={f} src={vbMediaUrl(f)} alt="" style={{ width: 84, height: 60, objectFit: 'cover', borderRadius: 8 }} />
                  ))}
                </div>
              )}
            </div>
          ) : (
            <>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <Button type="primary" icon={<UploadOutlined />} onClick={() => void pickImage(false)} style={{ height: 40, borderRadius: 10 }}>
                  {t('本地上传', 'Upload')}
                </Button>
                <Input
                  allowClear
                  className="sg-well-input"
                  placeholder="或输入图片 URL（https://example.com/image.jpg）"
                  value={imageUrl}
                  onChange={(e) => setImageUrl(e.target.value)}
                  style={{ flex: 1, minWidth: 220, height: 40, background: 'var(--sg-well)' }}
                />
              </div>

              {tab === 'erase' && sourcePath && !resultPath ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12 }}>
                    <span className="sg-badge-accent">直接用鼠标在图片上涂抹需要擦除的水印/杂物</span>
                    <Space>
                      <span>笔刷 {brushSize}px</span>
                      <Slider min={8} max={64} value={brushSize} onChange={setBrushSize} style={{ width: 90, margin: 0 }} />
                      <Button size="small" icon={<ClearOutlined />} onClick={() => setSourcePath((s) => `${s}`)}>
                        重置
                      </Button>
                    </Space>
                  </div>
                  <canvas
                    ref={canvasRef}
                    onMouseDown={(e) => {
                      setIsDrawing(true);
                      drawBrushAt(e.clientX, e.clientY);
                    }}
                    onMouseMove={(e) => {
                      if (isDrawing) drawBrushAt(e.clientX, e.clientY);
                    }}
                    onMouseUp={() => setIsDrawing(false)}
                    onMouseLeave={() => setIsDrawing(false)}
                    style={{ width: '100%', maxHeight: 320, objectFit: 'contain', borderRadius: 12, cursor: 'crosshair', border: '1px solid var(--sg-border)' }}
                  />
                </div>
              ) : resultPath && sourcePath && !resultPath.endsWith('.txt') ? (
                <BeforeAfterSlider beforeSrc={vbMediaUrl(sourcePath)} afterSrc={vbMediaUrl(resultPath)} />
              ) : sourcePath ? (
                <div style={{ textAlign: 'center' }}>
                  <img src={vbMediaUrl(sourcePath)} alt="" style={{ maxHeight: 300, maxWidth: '100%', borderRadius: 12, objectFit: 'contain' }} />
                </div>
              ) : (
                <div className="sg-well" style={{ padding: 48, borderRadius: 12, textAlign: 'center', color: 'var(--sg-text-3)' }}>
                  <PictureOutlined style={{ fontSize: 32, marginBottom: 8, color: 'var(--sg-text-4)' }} />
                  <div>{t('支持 PNG / JPEG / BMP / WEBP，点击上方上传图片即可实时预览与对比', 'Supports PNG / JPEG / BMP / WEBP — upload to preview & compare')}</div>
                </div>
              )}

              {translatedText && (
                <div className="sg-well" style={{ padding: 14, whiteSpace: 'pre-wrap', fontSize: 13, lineHeight: 1.65 }}>
                  <div style={{ fontWeight: 600, marginBottom: 6, color: 'var(--sg-accent)' }}>图片文字识别与翻译结果：</div>
                  {translatedText}
                </div>
              )}
            </>
          )}
        </div>

        {/* Right Controls Panel */}
        <div className="sg-glass" style={{ gridColumn: 'span 5', padding: 18, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 14, minHeight: 0, overflowY: 'auto' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14, fontSize: 13 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 4 }}>
              <span className="sg-icon-box">
                <SettingOutlined />
              </span>
              <div className="sg-tool-title">{t('处理配置', 'Processing Settings')}</div>
            </div>

            {tab === 'translate' && (
              <>
                <div>
                  <div style={{ fontSize: 12, color: 'var(--sg-text-2)', marginBottom: 6 }}>翻译通道</div>
                  <Select
                    style={{ width: '100%' }}
                    value={transChannel}
                    onChange={setTransChannel}
                    options={[
                      { value: 'vlm', label: '已配置多模态视觉大模型（Gemini / GPT-4o / 千问 VL）' },
                      { value: 'aliyun', label: '我的阿里云图片翻译密钥（BYOK）' }
                    ]}
                  />
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Select
                    style={{ flex: 1 }}
                    value={srcLang}
                    onChange={setSrcLang}
                    options={[
                      { value: 'zh', label: '中文' },
                      { value: 'en', label: 'English' },
                      { value: 'ja', label: '日本語' },
                      { value: 'ko', label: '한국어' }
                    ]}
                  />
                  <Button
                    icon={<SwapOutlined />}
                    onClick={() => {
                      const a = srcLang;
                      setSrcLang(dstLang);
                      setDstLang(a);
                    }}
                  />
                  <Select
                    style={{ flex: 1 }}
                    value={dstLang}
                    onChange={setDstLang}
                    options={[
                      { value: 'en', label: 'English' },
                      { value: 'zh', label: '中文' },
                      { value: 'ja', label: '日本語' },
                      { value: 'ko', label: '한국어' }
                    ]}
                  />
                </div>
                <div>
                  <div style={{ fontSize: 12, color: 'var(--sg-text-2)', marginBottom: 6 }}>翻译领域</div>
                  <div className="sg-subtabs">
                    <button className={`sg-subtab ${domain === 'general' ? 'active' : ''}`} onClick={() => setDomain('general')}>
                      通用翻译
                    </button>
                    <button className={`sg-subtab ${domain === 'ecommerce' ? 'active' : ''}`} onClick={() => setDomain('ecommerce')}>
                      电商翻译
                    </button>
                  </div>
                </div>
              </>
            )}

            {(tab === 'erase' || tab === 'upscale' || tab === 'anime') && (
              <div>
                <div style={{ fontSize: 12, color: 'var(--sg-text-2)', marginBottom: 6 }}>计算引擎</div>
                <Select
                  style={{ width: '100%' }}
                  value={engineMode}
                  onChange={setEngineMode}
                  options={[
                    { value: 'local', label: '本地即时免费引擎（离线可用）' },
                    { value: 'cloud', label: '云端大模型引擎（阿里云万相 / 火山引擎）' }
                  ]}
                />
              </div>
            )}

            {tab === 'upscale' && (
              <div>
                <div style={{ fontSize: 12, color: 'var(--sg-text-2)', marginBottom: 6 }}>超清倍率</div>
                <Select
                  style={{ width: '100%' }}
                  value={upscaleFactor}
                  onChange={setUpscaleFactor}
                  options={[
                    { value: 2, label: '2× 超清增强' },
                    { value: 4, label: '4× 极致超清' }
                  ]}
                />
              </div>
            )}

            {tab === 'anime' && (
              <div className="sg-well" style={{ padding: 12, borderRadius: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ fontSize: 12, color: 'var(--sg-text-2)' }}>可选：上传参考图指定目标画风</div>
                <Button size="small" onClick={() => void pickImage(true)}>
                  {refStylePath ? `已选：${refStylePath.split(/[\\/]/).pop()}` : '选择画风参考图'}
                </Button>
              </div>
            )}

            {tab === 'local' && (
              <>
                <div>
                  <div style={{ fontSize: 12, color: 'var(--sg-text-2)', marginBottom: 4 }}>输出格式</div>
                  <Select
                    style={{ width: '100%' }}
                    value={localFmt}
                    onChange={setLocalFmt}
                    options={[
                      { value: 'webp', label: 'WebP（高压缩推荐）' },
                      { value: 'png', label: 'PNG（无损透明）' },
                      { value: 'jpg', label: 'JPG（通用照片）' }
                    ]}
                  />
                </div>
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                    <span>压缩质量</span>
                    <span className="vb-mono">{localQuality}%</span>
                  </div>
                  <Slider min={20} max={100} value={localQuality} onChange={setLocalQuality} />
                </div>
                <Space wrap>
                  <span>缩放宽(px)：<InputNumber min={0} placeholder="原宽" value={localWidth} onChange={setLocalWidth} style={{ width: 95 }} /></span>
                  <span>
                    旋转：
                    <Select
                      size="small"
                      value={localRotate}
                      onChange={setLocalRotate}
                      style={{ width: 92 }}
                      options={[
                        { value: '0', label: '不旋转' },
                        { value: '90', label: '90°' },
                        { value: '180', label: '180°' },
                        { value: '270', label: '270°' }
                      ]}
                    />
                  </span>
                </Space>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span>开启锐化增强</span>
                  <Switch checked={localSharpen} onChange={setLocalSharpen} />
                </div>
              </>
            )}
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {resultPath && (
              <Button icon={<FolderOpenOutlined />} onClick={() => void window.videobox.showInFolder(resultPath)}>
                打开输出目录
              </Button>
            )}
            <button className="sg-primary-btn" disabled={running} onClick={() => void runCurrentTool()} style={{ width: '100%', padding: '10px 16px' }}>
              {running ? '处理中…' : tab === 'translate' ? '开始翻译' : '立即执行'}
            </button>
          </div>
        </div>
      </div>

      {/* Task History */}
      <div className="sg-glass sg-list-card" style={{ padding: 16, flex: '0 0 clamp(170px, 30%, 320px)', marginBottom: 96 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', gap: 8 }}>
          <span style={{ fontWeight: 650 }}>任务历史 ({filteredHistory.length})</span>
          <Space>
            <Input allowClear size="small" placeholder="搜索文件名 / ID" value={searchQ} onChange={(e) => setSearchQ(e.target.value)} style={{ width: 200 }} />
            <Button size="small" icon={<ReloadOutlined />} onClick={() => void loadHistory(tab)}>刷新</Button>
          </Space>
        </div>
        <div className="sg-list-scroll">
        {filteredHistory.length === 0 ? (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无处理历史" />
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {filteredHistory.map((row) => (
              <div key={row.id} className="sg-well" data-vb-list-row="true" style={{ padding: '10px 12px', borderRadius: 10, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                  {row.outputPath && !row.outputPath.endsWith('.txt') && (
                    <img src={vbMediaUrl(row.outputPath)} alt="" style={{ width: 46, height: 34, objectFit: 'cover', borderRadius: 6 }} />
                  )}
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 500, fontSize: 13 }}>{row.title}</div>
                    <div className="vb-mono" style={{ fontSize: 11, color: 'var(--sg-text-3)' }}>
                      {new Date(row.createdAt).toLocaleString()} · {row.outputPath || row.error}
                    </div>
                  </div>
                </div>
                <Space>
                  <StatusTag status={row.status} />
                  {row.outputPath && (
                    <Button size="small" icon={<FolderOpenOutlined />} onClick={() => void window.videobox.showInFolder(row.outputPath!)} />
                  )}
                  <Button
                    size="small"
                    danger
                    icon={<DeleteOutlined />}
                    onClick={async () => {
                      await window.videobox.deleteAiMediaTask(row.id);
                      await loadHistory(tab);
                    }}
                  />
                </Space>
              </div>
            ))}
          </div>
        )}
        </div>
      </div>
    </div>
  );
}
