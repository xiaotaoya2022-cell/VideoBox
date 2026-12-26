/**
 * 素材资产库（产出阶段）：所有下载完成的产物自动沉淀为可检索、可标注、可交接的素材。
 * 第一性原理：下载不是终点，「找到并能立刻用于下一步」才是。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { App as AntApp, Button, Checkbox, Input, Modal, Popconfirm, Select, Tag, Tooltip } from 'antd';
import {
  DeleteOutlined,
  EditOutlined,
  ExportOutlined,
  FileImageOutlined,
  FileTextOutlined,
  FolderOpenOutlined,
  PlayCircleOutlined,
  ReloadOutlined,
  SearchOutlined,
  SoundOutlined,
  TagsOutlined,
  VideoCameraOutlined
} from '@ant-design/icons';
import { useAppStore, vbMediaUrl } from '../theme';
import { EmptyState, ErrorState, LoadingState } from '../components/StateViews';
import type { AssetListResult, AssetRow } from '../../shared/types';
import { fmtBytes } from '../components/format';

type KindFilter = 'all' | 'video' | 'image' | 'audio' | 'text';

function kindIcon(kind: AssetRow['mediaKind']): JSX.Element {
  if (kind === 'video') return <VideoCameraOutlined />;
  if (kind === 'audio') return <SoundOutlined />;
  if (kind === 'image') return <FileImageOutlined />;
  return <FileTextOutlined />;
}

function kindLabel(kind: AssetRow['mediaKind']): string {
  if (kind === 'video') return '视频';
  if (kind === 'audio') return '音频';
  if (kind === 'image') return '图片';
  if (kind === 'text' || kind === 'subtitle') return '文本';
  return '其他';
}

function platformLabel(p: string | null): string {
  if (!p) return '未知来源';
  const map: Record<string, string> = {
    douyin: '抖音',
    bilibili: 'B站',
    youtube: 'YouTube',
    xiaohongshu: '小红书',
    tiktok: 'TikTok',
    instagram: 'Instagram',
    x: 'X',
    kuaishou: '快手',
    direct: '直链',
    unknown: '未知来源'
  };
  return map[p.toLowerCase()] ?? p;
}

export default function AssetsSpace() {
  const { message } = AntApp.useApp();
  const { dispatchHandoff, downloads, handoff: crossHandoff, clearHandoff } = useAppStore();
  const [data, setData] = useState<AssetListResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<KindFilter>('all');
  const [platform, setPlatform] = useState<string>('all');
  const [tag, setTag] = useState<string>('all');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<AssetRow | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editNote, setEditNote] = useState('');
  const [editTags, setEditTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState('');
  const [preview, setPreview] = useState<AssetRow | null>(null);
  const [previewText, setPreviewText] = useState('');
  const [previewError, setPreviewError] = useState('');
  const [busy, setBusy] = useState(false);
  // 本地视频截帧缩略图：远端封面缺失/失效时兜底
  const [localThumbs, setLocalThumbs] = useState<Record<string, string>>({});
  const [failedCovers, setFailedCovers] = useState<Set<string>>(() => new Set());
  const thumbRequested = useRef<Set<string>>(new Set());

  const requestLocalThumb = useCallback((a: AssetRow): void => {
    if (a.mediaKind !== 'video' || a.exists === false) return;
    if (thumbRequested.current.has(a.id)) return;
    thumbRequested.current.add(a.id);
    window.videobox
      .assetEnsureThumb({ localPath: a.localPath, atSec: a.durationSec ?? undefined })
      .then((res) => {
        if (res.ok && res.path) {
          setLocalThumbs((prev) => ({ ...prev, [a.id]: vbMediaUrl(res.path!) }));
        }
      })
      .catch(() => undefined);
  }, []);

  const load = useCallback(async (showLoading = true): Promise<void> => {
    if (showLoading) setLoading(true);
    setError('');
    try {
      const res = await window.videobox.assetList();
      setData(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(true);
  }, [load]);

  // 从工作流侧栏 / 其他页面带 filePath 跳转过来时自动打开对应素材预览
  useEffect(() => {
    if (!data || !crossHandoff || crossHandoff.target !== 'assets' || !crossHandoff.filePath) return;
    const hit = data.items.find((a) => a.localPath === crossHandoff.filePath);
    if (hit) {
      setPreview(hit);
      clearHandoff();
    }
  }, [data, crossHandoff, clearHandoff]);

  // 下载完成后素材库实时刷新
  const doneCount = useMemo(() => downloads.filter((d) => d.status === 'done').length, [downloads]);
  useEffect(() => {
    void load(false);
  }, [doneCount, load]);

  // 没有远端封面的视频自动用本地文件截帧生成缩略图（结果按文件路径缓存，只生成一次）
  useEffect(() => {
    if (!data) return;
    for (const a of data.items) {
      if (a.mediaKind === 'video' && a.exists !== false && !a.coverUrl) {
        requestLocalThumb(a);
      }
    }
  }, [data, requestLocalThumb]);

  useEffect(() => {
    if (!preview) return undefined;
    setPreviewText('');
    setPreviewError('');
    if (preview.mediaKind === 'text' || preview.mediaKind === 'subtitle') {
      let alive = true;
      window.videobox
        .readTextFile(preview.localPath)
        .then((r) => {
          if (!alive) return;
          if (r.error) setPreviewError(r.error);
          else setPreviewText(r.content ?? '');
        })
        .catch((e: unknown) => {
          if (alive) setPreviewError(e instanceof Error ? e.message : String(e));
        });
      return () => {
        alive = false;
      };
    }
    return undefined;
  }, [preview]);

  const filtered = useMemo(() => {
    if (!data) return [];
    const q = query.trim().toLowerCase();
    return data.items.filter((a) => {
      if (kind !== 'all' && a.mediaKind !== kind && !(kind === 'text' && a.mediaKind === 'subtitle')) return false;
      if (platform !== 'all' && (a.platform || 'unknown') !== platform) return false;
      if (tag !== 'all' && !a.tags.includes(tag)) return false;
      if (!q) return true;
      return (
        a.title.toLowerCase().includes(q) ||
        a.uploader?.toLowerCase().includes(q) ||
        a.tags.some((x) => x.toLowerCase().includes(q)) ||
        a.note.toLowerCase().includes(q) ||
        a.localPath.toLowerCase().includes(q)
      );
    });
  }, [data, query, kind, platform, tag]);

  const toggleSelected = (id: string): void => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const allVisibleSelected = filtered.length > 0 && filtered.every((a) => selected.has(a.id));

  const doExport = async (ids?: string[]): Promise<void> => {
    setBusy(true);
    try {
      const res = await window.videobox.assetExport(ids ? { ids } : {});
      if (res.ok && res.path) {
        message.success(`已导出 ${res.count ?? ids?.length ?? data?.stats.total ?? 0} 条素材索引`);
        void window.videobox.showInFolder(res.path);
      } else {
        message.error(res.error || '导出失败');
      }
    } catch (e) {
      message.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const doDelete = async (a: AssetRow): Promise<void> => {
    try {
      const res = await window.videobox.assetDelete({ id: a.id });
      if (res.ok) {
        message.success('已从素材库移除记录（磁盘文件保留）');
        setSelected((prev) => {
          const next = new Set(prev);
          next.delete(a.id);
          return next;
        });
        void load(false);
      }
    } catch (e) {
      message.error(e instanceof Error ? e.message : String(e));
    }
  };

  const openEdit = (a: AssetRow): void => {
    setEditing(a);
    setEditTitle(a.title);
    setEditNote(a.note);
    setEditTags([...a.tags]);
    setTagInput('');
  };

  const saveEdit = async (): Promise<void> => {
    if (!editing) return;
    try {
      await window.videobox.assetUpdate({
        id: editing.id,
        title: editTitle.trim() || editing.title,
        note: editNote.slice(0, 2000),
        tags: editTags
      });
      message.success('素材信息已更新');
      setEditing(null);
      void load(false);
    } catch (e) {
      message.error(e instanceof Error ? e.message : String(e));
    }
  };

  const handoff = (a: AssetRow, target: 'copywriting' | 'subtitle' | 'summary' | 'avtools' | 'imagetools'): void => {
    if (target === 'summary') {
      dispatchHandoff({ target: 'summary', subTab: 'create', filePath: a.localPath, title: a.title });
      return;
    }
    if (target === 'copywriting') {
      dispatchHandoff({ target: 'copywriting', subTab: 'asr', filePath: a.localPath, title: a.title });
      return;
    }
    if (target === 'subtitle') {
      dispatchHandoff({ target: 'subtitle', subTab: '', filePath: a.localPath, title: a.title });
      return;
    }
    if (target === 'imagetools') {
      dispatchHandoff({ target: 'imagetools', subTab: 'translate', filePath: a.localPath, title: a.title });
      return;
    }
    dispatchHandoff({ target: 'avtools', subTab: 'workbench', filePath: a.localPath, title: a.title });
  };

  const stats = data?.stats;

  return (
    <div className="sg-space assets-space">
      <div className="sg-space-head assets-head">
        <div>
          <div className="sg-space-kicker">产出 · ASSET LIBRARY</div>
          <h2 className="sg-space-title">素材资产库</h2>
          <p className="sg-space-sub">
            下载完成的作品自动沉淀为素材卡片，支持检索、打标签、预览，并一键送入字幕、文案、总结或音视频工作台。
          </p>
        </div>
        <div className="assets-head-actions">
          <Button icon={<ReloadOutlined />} onClick={() => void load(true)} loading={loading}>
            刷新
          </Button>
          <Button icon={<ExportOutlined />} loading={busy} onClick={() => void doExport(selected.size ? [...selected] : undefined)}>
            {selected.size ? `导出所选（${selected.size}）` : '导出全部索引'}
          </Button>
        </div>
      </div>

      {stats && (
        <div className="assets-stats">
          <div className="assets-stat total">
            <span className="assets-stat-value vb-num">{stats.total}</span>
            <span className="assets-stat-label">素材总数</span>
          </div>
          <div className="assets-stat">
            <VideoCameraOutlined />
            <span className="assets-stat-value vb-num">{stats.video}</span>
            <span className="assets-stat-label">视频</span>
          </div>
          <div className="assets-stat">
            <FileImageOutlined />
            <span className="assets-stat-value vb-num">{stats.image}</span>
            <span className="assets-stat-label">图片</span>
          </div>
          <div className="assets-stat">
            <SoundOutlined />
            <span className="assets-stat-value vb-num">{stats.audio}</span>
            <span className="assets-stat-label">音频</span>
          </div>
          <div className="assets-stat">
            <FileTextOutlined />
            <span className="assets-stat-value vb-num">{stats.text}</span>
            <span className="assets-stat-label">文本</span>
          </div>
          <div className="assets-stat bytes">
            <span className="assets-stat-value vb-num">{stats.totalBytes > 0 ? fmtBytes(stats.totalBytes) : '0 B'}</span>
            <span className="assets-stat-label">占用空间</span>
          </div>
        </div>
      )}

      <div className="assets-toolbar">
        <Input
          allowClear
          prefix={<SearchOutlined />}
          placeholder="搜索标题、作者、标签、备注或路径…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="assets-search"
        />
        <div className="assets-filters">
          {(
            [
              ['all', '全部'],
              ['video', '视频'],
              ['image', '图片'],
              ['audio', '音频'],
              ['text', '文本']
            ] as Array<[KindFilter, string]>
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              className={`assets-filter-pill ${kind === k ? 'active' : ''}`}
              onClick={() => setKind(k)}
            >
              {label}
            </button>
          ))}
        </div>
        <Select
          value={platform}
          onChange={setPlatform}
          style={{ width: 140 }}
          options={[
            { value: 'all', label: '全部平台' },
            ...(stats?.platforms ?? []).map((p) => ({
              value: p.platform || 'unknown',
              label: `${platformLabel(p.platform)}（${p.count}）`
            }))
          ]}
        />
        <Select
          value={tag}
          onChange={setTag}
          style={{ width: 140 }}
          options={[
            { value: 'all', label: '全部标签' },
            ...(stats?.tags ?? []).map((t) => ({ value: t.tag, label: `# ${t.tag}（${t.count}）` }))
          ]}
        />
        {filtered.length > 0 && (
          <Checkbox
            checked={allVisibleSelected}
            indeterminate={!allVisibleSelected && filtered.some((a) => selected.has(a.id))}
            onChange={(e) => {
              if (e.target.checked) setSelected(new Set(filtered.map((a) => a.id)));
              else setSelected(new Set());
            }}
          >
            全选当前
          </Checkbox>
        )}
      </div>

      {loading && !data ? (
        <LoadingState label="正在读取素材库…" rows={5} />
      ) : error ? (
        <ErrorState title="素材库读取失败" description={error} onRetry={() => void load(true)} />
      ) : !data || data.items.length === 0 ? (
        <EmptyState
          icon={<FolderOpenOutlined />}
          title="素材库还是空的"
          description="去「下载」解析并下载一个视频、图文或文章；完成后会自动出现在这里，并带上封面、来源与清晰度信息。"
          action={
            <Button type="primary" onClick={() => dispatchHandoff({ target: 'downloader', subTab: 'parse' })}>
              去采集素材
            </Button>
          }
        />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<SearchOutlined />}
          title="没有符合条件的素材"
          description="试着清空搜索词或切换类型 / 平台 / 标签筛选。"
          action={
            <Button
              onClick={() => {
                setQuery('');
                setKind('all');
                setPlatform('all');
                setTag('all');
              }}
            >
              重置筛选
            </Button>
          }
        />
      ) : (
        <div className="assets-grid">
          {filtered.map((a) => {
            const isSel = selected.has(a.id);
            const missing = a.exists === false;
            const localThumb = localThumbs[a.id];
            const remoteCover =
              (a.mediaKind === 'video' || a.mediaKind === 'image') && a.coverUrl && !failedCovers.has(a.id)
                ? a.coverUrl
                : a.mediaKind === 'image' && !missing
                  ? vbMediaUrl(a.localPath)
                  : '';
            const coverSrc = localThumb || remoteCover;
            return (
              <article key={a.id} className={`asset-card ${isSel ? 'selected' : ''} ${missing ? 'missing' : ''}`} data-vb-list-row="true">
                <div
                  className="asset-card-cover"
                  onClick={() => !missing && setPreview(a)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if ((e.key === 'Enter' || e.key === ' ') && !missing) {
                      e.preventDefault();
                      setPreview(a);
                    }
                  }}
                  aria-label={`预览 ${a.title}`}
                >
                  <div className={`asset-card-placeholder kind-${a.mediaKind}`}>{kindIcon(a.mediaKind)}</div>
                  {coverSrc ? (
                    <img
                      className="asset-card-cover-img"
                      src={coverSrc}
                      alt=""
                      loading="lazy"
                      referrerPolicy="no-referrer"
                      onError={() => {
                        // 远端封面失效/防盗链被拦截时，切换为本地视频截帧缩略图；图片则回退到类型占位图标
                        setFailedCovers((prev) => {
                          if (prev.has(a.id)) return prev;
                          const next = new Set(prev);
                          next.add(a.id);
                          return next;
                        });
                        requestLocalThumb(a);
                      }}
                    />
                  ) : null}
                  <span className="asset-card-kind">{kindIcon(a.mediaKind)} {kindLabel(a.mediaKind)}</span>
                  {a.durationSec ? <span className="asset-card-duration vb-num">{Math.floor(a.durationSec / 60)}:{String(Math.floor(a.durationSec % 60)).padStart(2, '0')}</span> : null}
                  {missing && <span className="asset-card-missing">文件已不存在</span>}
                  <span className="asset-card-play"><PlayCircleOutlined /></span>
                  <span className="asset-card-check" onClick={(e) => e.stopPropagation()}>
                    <Checkbox checked={isSel} onChange={() => toggleSelected(a.id)} aria-label="选择素材" />
                  </span>
                </div>
                <div className="asset-card-body">
                  <div className="asset-card-title" title={a.title}>{a.title || '未命名素材'}</div>
                  <div className="asset-card-meta">
                    <span className="asset-card-platform">{platformLabel(a.platform)}</span>
                    {a.quality && <span>{a.quality}</span>}
                    {a.width && a.height ? <span className="vb-num">{a.width}×{a.height}</span> : null}
                    <span className="vb-num">{fmtBytes(a.sizeBytes)}</span>
                  </div>
                  {a.tags.length > 0 && (
                    <div className="asset-card-tags">
                      {a.tags.slice(0, 4).map((tg) => (
                        <Tag key={tg} bordered={false} className="asset-tag" onClick={() => setTag(tg)}># {tg}</Tag>
                      ))}
                    </div>
                  )}
                  {a.note && <div className="asset-card-note">{a.note}</div>}
                  <div className="asset-card-actions">
                    <Tooltip title="预览"><Button size="small" type="text" icon={<PlayCircleOutlined />} disabled={missing} onClick={() => setPreview(a)} /></Tooltip>
                    <Tooltip title="打开文件"><Button size="small" type="text" icon={<FolderOpenOutlined />} disabled={missing} onClick={() => void window.videobox.openPath(a.localPath)} /></Tooltip>
                    <Tooltip title="编辑标题、标签、备注"><Button size="small" type="text" icon={<EditOutlined />} onClick={() => openEdit(a)} /></Tooltip>
                    <div className="asset-card-actions-spacer" />
                    <Popconfirm title="移除这条素材记录？" description="只删除素材库记录，不会删除磁盘文件。" onConfirm={() => void doDelete(a)} okText="移除" cancelText="取消">
                      <Tooltip title="移除记录"><Button size="small" type="text" danger icon={<DeleteOutlined />} /></Tooltip>
                    </Popconfirm>
                  </div>
                  <div className="asset-card-handoffs">
                    {a.mediaKind === 'video' || a.mediaKind === 'audio' ? (
                      <>
                        <button type="button" onClick={() => handoff(a, 'copywriting')}>提取文案</button>
                        <button type="button" onClick={() => handoff(a, 'subtitle')}>送字幕</button>
                        <button type="button" onClick={() => handoff(a, 'summary')}>AI 总结</button>
                        <button type="button" onClick={() => handoff(a, 'avtools')}>音视频处理</button>
                      </>
                    ) : a.mediaKind === 'image' ? (
                      <>
                        <button type="button" onClick={() => handoff(a, 'imagetools')}>图片工具</button>
                        <button type="button" onClick={() => handoff(a, 'summary')}>AI 总结</button>
                      </>
                    ) : a.mediaKind === 'other' ? (
                      <>
                        <button type="button" disabled={missing} onClick={() => void window.videobox.openPath(a.localPath)}>用默认程序打开</button>
                        <button type="button" disabled={missing} onClick={() => void window.videobox.showInFolder(a.localPath)}>打开所在文件夹</button>
                      </>
                    ) : (
                      <button type="button" onClick={() => setPreview(a)}>阅读全文</button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* 编辑元数据 */}
      <Modal
        open={!!editing}
        onCancel={() => setEditing(null)}
        onOk={() => void saveEdit()}
        okText="保存"
        cancelText="取消"
        title="编辑素材信息"
        width={520}
      >
        <div className="asset-edit">
          <label>
            <span>标题</span>
            <Input value={editTitle} onChange={(e) => setEditTitle(e.target.value)} maxLength={240} />
          </label>
          <label>
            <span>标签</span>
            <div className="asset-edit-tags">
              {editTags.map((tg) => (
                <Tag key={tg} closable onClose={() => setEditTags((prev) => prev.filter((x) => x !== tg))}># {tg}</Tag>
              ))}
            </div>
            <Input
              value={tagInput}
              onChange={(e) => setTagInput(e.target.value)}
              placeholder="输入标签后按回车添加，例如：口播、素材、待剪辑"
              prefix={<TagsOutlined />}
              onPressEnter={() => {
                const v = tagInput.trim().replace(/^#\s*/, '').slice(0, 32);
                if (v && !editTags.includes(v)) setEditTags((prev) => [...prev, v]);
                setTagInput('');
              }}
            />
          </label>
          <label>
            <span>备注</span>
            <Input.TextArea rows={3} value={editNote} onChange={(e) => setEditNote(e.target.value)} maxLength={2000} showCount placeholder="用途、授权、剪辑思路…" />
          </label>
        </div>
      </Modal>

      {/* 预览 */}
      <Modal
        open={!!preview}
        onCancel={() => setPreview(null)}
        footer={null}
        title={preview?.title}
        width={860}
        className="asset-preview-modal"
      >
        {preview && (
          <div className="asset-preview">
            {preview.mediaKind === 'video' && (
              <video key={preview.localPath} controls autoPlay playsInline src={vbMediaUrl(preview.localPath)} className="asset-preview-media" />
            )}
            {preview.mediaKind === 'audio' && (
              <audio key={preview.localPath} controls src={vbMediaUrl(preview.localPath)} style={{ width: '100%' }} />
            )}
            {preview.mediaKind === 'image' && (
              <img src={vbMediaUrl(preview.localPath)} alt={preview.title} className="asset-preview-media contain" />
            )}
            {(preview.mediaKind === 'text' || preview.mediaKind === 'subtitle') && (
              <pre className="asset-preview-text">{previewError || previewText || '读取中…'}</pre>
            )}
            {preview.mediaKind === 'other' && (
              <EmptyState title="该类型暂不支持内嵌预览" description="可使用下方按钮用系统默认程序打开。" />
            )}
            <div className="asset-preview-foot">
              <div className="asset-preview-path" title={preview.localPath}>{preview.localPath}</div>
              <div className="asset-preview-actions">
                <Button icon={<FolderOpenOutlined />} onClick={() => void window.videobox.showInFolder(preview.localPath)}>在文件夹中显示</Button>
                <Button type="primary" icon={<FolderOpenOutlined />} onClick={() => void window.videobox.openPath(preview.localPath)}>用默认程序打开</Button>
              </div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}