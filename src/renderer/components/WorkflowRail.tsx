/**
 * 常驻工作流侧栏：三阶段（采集 / 处理 / 产出）导航 + 最近任务/素材。
 * 第一性原理：用户来此是为了把链接变成可用素材，侧栏应始终回答「现在在哪一步、手头有什么」。
 */
import { useEffect, useMemo, useState } from 'react';
import { App as AntApp, Tooltip } from 'antd';
import {
  CheckCircleOutlined,
  ClockCircleOutlined,
  DownOutlined,
  FileImageOutlined,
  FileTextOutlined,
  PlayCircleOutlined,
  RightOutlined,
  SettingOutlined
} from '@ant-design/icons';
import { useAppStore, type SpaceId } from '../theme';
import { SPACE_META } from './SpatialChrome';
import { WORKFLOW_PHASES, phaseOfSpace, type WorkflowPhaseId } from '../workflow';
import type { AssetRow } from '../../shared/types';

export default function WorkflowRail() {
  const { space, navigate, t, lang, downloads, mediaJobs, dispatchHandoff } = useAppStore();
  const { message } = AntApp.useApp();
  const [assets, setAssets] = useState<AssetRow[]>([]);
  const [collapsed, setCollapsed] = useState(false);
  const activePhase = phaseOfSpace(space);

  const runningJobs = useMemo(
    () =>
      downloads
        .filter((d) => d.status === 'downloading' || d.status === 'pending')
        .slice(0, 3),
    [downloads]
  );
  const runningMedia = useMemo(() => mediaJobs.filter((j) => j.status === 'running').slice(0, 2), [mediaJobs]);

  useEffect(() => {
    let alive = true;
    const load = (): void => {
      window.videobox
        .assetList()
        .then((res) => {
          if (alive) setAssets(res.items.slice(0, 4));
        })
        .catch(() => undefined);
    };
    load();
    const timer = window.setInterval(load, 8000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [downloads.length, space]);

  const goPhase = (id: WorkflowPhaseId): void => {
    const p = WORKFLOW_PHASES.find((x) => x.id === id);
    if (!p) return;
    if (space !== p.spaces[0]) navigate(p.spaces[0] as SpaceId);
  };

  const openAsset = (asset: AssetRow): void => {
    if (!asset.exists) {
      message.warning(t('该素材文件已不存在', 'Asset file is missing'));
      return;
    }
    if (asset.mediaKind === 'video' || asset.mediaKind === 'audio') {
      dispatchHandoff({ target: 'avtools', subTab: 'workbench', filePath: asset.localPath, title: asset.title });
      return;
    }
    if (asset.mediaKind === 'text') {
      dispatchHandoff({ target: 'copywriting', subTab: 'asr', title: asset.title, filePath: asset.localPath });
      return;
    }
    navigate('assets');
  };

  if (collapsed) {
    return (
      <aside className="sg-workflow-rail collapsed" aria-label={t('工作流侧栏', 'Workflow rail')}>
        <button
          type="button"
          className="sg-rail-collapse"
          title={t('展开工作流侧栏', 'Expand workflow rail')}
          onClick={() => setCollapsed(false)}
        >
          <RightOutlined />
        </button>
        <div className="sg-rail-phases mini">
          {WORKFLOW_PHASES.map((p) => (
            <Tooltip key={p.id} title={`${t(p.zh, p.en)} · ${t(p.captionZh, p.captionEn)}`} placement="right">
              <button
                type="button"
                className={`sg-rail-phase-dot ${activePhase === p.id ? 'active' : ''}`}
                style={{ ['--phase-accent' as string]: p.accent }}
                onClick={() => goPhase(p.id)}
                aria-label={t(p.zh, p.en)}
              >
                {p.id === 'collect' ? '采' : p.id === 'process' ? '处' : '产'}
              </button>
            </Tooltip>
          ))}
        </div>
        <button type="button" className="sg-rail-collapse" title={t('设置', 'Settings')} onClick={() => navigate('settings')}>
          <SettingOutlined />
        </button>
      </aside>
    );
  }

  return (
    <aside className="sg-workflow-rail" aria-label={t('工作流侧栏', 'Workflow rail')}>
      <div className="sg-rail-head">
        <span className="sg-rail-head-title">{t('工作流', 'Flow')}</span>
        <button
          type="button"
          className="sg-rail-collapse"
          title={t('收起工作流侧栏', 'Collapse workflow rail')}
          onClick={() => setCollapsed(true)}
        >
          <DownOutlined style={{ transform: 'rotate(90deg)' }} />
        </button>
      </div>

      <div className="sg-rail-phases">
        {WORKFLOW_PHASES.map((p, idx) => {
          const active = activePhase === p.id;
          const isCurrentSpaceInPhase = p.spaces.includes(space);
          return (
            <div key={p.id} className="sg-rail-phase-block">
              <button
                type="button"
                className={`sg-rail-phase ${active ? 'active' : ''}`}
                style={{ ['--phase-accent' as string]: p.accent }}
                onClick={() => goPhase(p.id)}
              >
                <span className="sg-rail-phase-index">{String(idx + 1).padStart(2, '0')}</span>
                <span className="sg-rail-phase-text">
                  <strong>{t(p.zh, p.en)}</strong>
                  <small>{t(p.captionZh, p.captionEn)}</small>
                </span>
              </button>
              {active && (
                <div className="sg-rail-subspaces">
                  {p.spaces.map((sid) => {
                    const meta = SPACE_META[sid];
                    if (!meta) return null;
                    return (
                      <button
                        key={sid}
                        type="button"
                        className={`sg-rail-subspace ${space === sid ? 'active' : ''}`}
                        onClick={() => navigate(sid)}
                      >
                        <span className="sg-rail-subspace-icon">{meta.icon}</span>
                        <span>{t(meta.zh, meta.en)}</span>
                        {sid === 'downloader' && runningJobs.length > 0 && (
                          <span className="sg-rail-count">{runningJobs.length}</span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
              {!isCurrentSpaceInPhase && !active ? null : null}
            </div>
          );
        })}
      </div>

      <div className="sg-rail-section">
        <div className="sg-rail-section-title">
          <PlayCircleOutlined /> {t('最近进行', 'Active')}
        </div>
        {runningJobs.length === 0 && runningMedia.length === 0 ? (
          <div className="sg-rail-empty">{t('暂无进行中的任务', 'Nothing running')}</div>
        ) : (
          <>
            {runningJobs.map((d) => (
              <button
                key={d.id}
                type="button"
                className="sg-rail-item"
                onClick={() => navigate('downloader', 'list')}
                title={d.title || d.sourceUrl || ''}
              >
                <span className="sg-rail-item-icon">
                  <ClockCircleOutlined />
                </span>
                <span className="sg-rail-item-text">
                  <span className="sg-rail-item-title">{d.title || t('下载任务', 'Download')}</span>
                  <span className="sg-rail-progress">
                    <span style={{ width: `${Math.max(2, Math.min(100, d.progress || 0))}%` }} />
                  </span>
                </span>
                <span className="sg-rail-item-meta">{Math.round(d.progress || 0)}%</span>
              </button>
            ))}
            {runningMedia.map((j) => (
              <button key={j.id} type="button" className="sg-rail-item" onClick={() => navigate('avtools', 'workbench')}>
                <span className="sg-rail-item-icon">
                  <PlayCircleOutlined />
                </span>
                <span className="sg-rail-item-text">
                  <span className="sg-rail-item-title">{j.op}</span>
                  <span className="sg-rail-progress">
                    <span style={{ width: `${Math.max(2, Math.min(100, j.progress || 0))}%` }} />
                  </span>
                </span>
              </button>
            ))}
          </>
        )}
      </div>

      <div className="sg-rail-section grow">
        <div className="sg-rail-section-title">
          <CheckCircleOutlined /> {t('最近素材', 'Recent assets')}
          <button type="button" className="sg-rail-more" onClick={() => navigate('assets')}>
            {t('全部', 'All')}
          </button>
        </div>
        {assets.length === 0 ? (
          <div className="sg-rail-empty">{t('完成的下载会自动沉淀到这里', 'Finished downloads land here')}</div>
        ) : (
          assets.map((a) => (
            <button key={a.id} type="button" className="sg-rail-asset" onClick={() => openAsset(a)} title={a.title}>
              <span className="sg-rail-asset-thumb">
                {a.coverUrl && (a.mediaKind === 'video' || a.mediaKind === 'image') ? (
                  <img src={a.coverUrl} alt="" loading="lazy" />
                ) : a.mediaKind === 'text' ? (
                  <FileTextOutlined />
                ) : (
                  <FileImageOutlined />
                )}
              </span>
              <span className="sg-rail-asset-title">{a.title || t('未命名素材', 'Untitled')}</span>
            </button>
          ))
        )}
      </div>

      <button
        type="button"
        className={`sg-rail-settings ${space === 'settings' ? 'active' : ''}`}
        onClick={() => navigate('settings')}
      >
        <SettingOutlined />
        <span>{t('设置', 'Settings')}</span>
        <span className="sg-rail-lang">{lang === 'zh-CN' ? '中' : 'EN'}</span>
      </button>
    </aside>
  );
}