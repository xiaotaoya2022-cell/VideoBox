/**
 * 网络测速与出口 IP 诊断服务。
 */
import { net, session } from 'electron';
import { getSettings } from './settings';
import { normalizeProxyUrl } from './proxy';
import type { NetworkProbeProgress, NetworkTestResult } from '../../shared/types';

type IpInfo = NonNullable<NetworkTestResult['ipInfo']>;

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const TEST_SITES: Array<{ key: string; name: string; group: 'international' | 'domestic'; url: string }> = [
  { key: 'youtube', name: 'YouTube', group: 'international', url: 'https://www.youtube.com/generate_204' },
  { key: 'twitter', name: 'X / Twitter', group: 'international', url: 'https://x.com/' },
  { key: 'instagram', name: 'Instagram', group: 'international', url: 'https://www.instagram.com/' },
  { key: 'douyin', name: '抖音', group: 'domestic', url: 'https://www.douyin.com/' },
  { key: 'xhs', name: '小红书', group: 'domestic', url: 'https://www.xiaohongshu.com/' },
  { key: 'bilibili', name: '哔哩哔哩', group: 'domestic', url: 'https://www.bilibili.com/' }
];

async function fetchWithTimeout(url: string, timeoutMs = 6000, headers?: Record<string, string>): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const init: RequestInit = {
    method: 'GET',
    redirect: 'follow',
    headers: {
      'User-Agent': UA,
      ...(headers ?? {})
    },
    signal: ctrl.signal
  };
  try {
    // 先走 Electron Chromium 网络栈（自动遵循系统代理），失败再回退 Node fetch
    try {
      return await net.fetch(url, init);
    } catch {
      return await fetch(url, init);
    }
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJson(url: string, timeoutMs = 4500, headers?: Record<string, string>): Promise<Record<string, unknown> | null> {
  try {
    const res = await fetchWithTimeout(url, timeoutMs, { Accept: 'application/json', ...(headers ?? {}) });
    if (!res.ok) return null;
    const text = await res.text();
    const parsed = JSON.parse(text) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '';
}

function normalizeAsn(v: unknown): string {
  const raw = str(v);
  if (!raw) return '';
  const m = raw.match(/AS\s*\d+/i);
  if (m) return m[0].replace(/\s+/g, '').toUpperCase();
  return /^\d+$/.test(raw) ? `AS${raw}` : raw;
}

function makeLoc(lat: unknown, lon: unknown): string {
  if (typeof lat === 'number' && typeof lon === 'number') return `${lat.toFixed(2)}, ${lon.toFixed(2)}`;
  return '';
}

/** 各公网 IP / 归属地接口，统一归一化为 IpInfo；第一个成功返回的接口生效 */
const FULL_IP_PROBES: Array<(timeoutMs: number) => Promise<IpInfo | null>> = [
  // 1. ipwho.is：字段最全，通常无频控
  async (timeoutMs) => {
    const j = await fetchJson('https://ipwho.is/', timeoutMs);
    if (!j || j.success === false || !str(j.ip)) return null;
    const conn = (j.connection && typeof j.connection === 'object' ? j.connection : {}) as Record<string, unknown>;
    const tz = (j.timezone && typeof j.timezone === 'object' ? j.timezone : {}) as Record<string, unknown>;
    return {
      ip: str(j.ip),
      country: str(j.country) || str(j.country_code),
      city: str(j.city),
      region: str(j.region),
      asn: normalizeAsn(conn.asn),
      isp: str(conn.isp),
      org: str(conn.org),
      timezone: str(tz.id),
      loc: makeLoc(j.latitude, j.longitude)
    };
  },
  // 2. ip-api.com：中文归属地友好，无需 HTTPS
  async (timeoutMs) => {
    const j = await fetchJson(
      'http://ip-api.com/json/?fields=status,country,countryCode,regionName,city,isp,org,as,query,timezone,lat,lon&lang=zh-CN',
      timeoutMs
    );
    if (!j || j.status !== 'success' || !str(j.query)) return null;
    return {
      ip: str(j.query),
      country: str(j.country),
      city: str(j.city),
      region: str(j.regionName),
      asn: normalizeAsn(j.as),
      isp: str(j.isp),
      org: str(j.org),
      timezone: str(j.timezone),
      loc: makeLoc(j.lat, j.lon)
    };
  },
  // 3. ip.sb
  async (timeoutMs) => {
    const j = await fetchJson('https://api.ip.sb/geoip', timeoutMs);
    if (!j || !str(j.ip)) return null;
    return {
      ip: str(j.ip),
      country: str(j.country) || str(j.country_code),
      city: str(j.city),
      region: str(j.region),
      asn: normalizeAsn(j.asn),
      isp: str(j.isp),
      org: str(j.organization),
      timezone: str(j.timezone),
      loc: makeLoc(j.latitude, j.longitude)
    };
  },
  // 4. ipip.net（国内直连友好）
  async (timeoutMs) => {
    const j = await fetchJson('https://myip.ipip.net/json', timeoutMs);
    const data = j && j.ret === 'ok' && j.data && typeof j.data === 'object' ? (j.data as Record<string, unknown>) : null;
    if (!data || !str(data.ip)) return null;
    const loc = Array.isArray(data.location) ? data.location.map((x) => str(x)) : [];
    return {
      ip: str(data.ip),
      country: loc[0] ?? '',
      region: loc[1] ?? '',
      city: loc[2] ?? '',
      asn: '',
      isp: loc[4] || loc[3] || '',
      org: loc[4] || loc[3] || '',
      timezone: '',
      loc: ''
    };
  },
  // 5. ipinfo.io（可能有匿名速率限制）
  async (timeoutMs) => {
    const j = await fetchJson('https://ipinfo.io/json', timeoutMs);
    if (!j || !str(j.ip)) return null;
    const orgRaw = str(j.org);
    const asnMatch = orgRaw.match(/^(AS\d+)\s*(.*)$/i);
    return {
      ip: str(j.ip),
      country: str(j.country),
      city: str(j.city),
      region: str(j.region),
      asn: asnMatch ? normalizeAsn(asnMatch[1]) : '',
      isp: asnMatch ? asnMatch[2] : orgRaw,
      org: orgRaw,
      timezone: str(j.timezone),
      loc: str(j.loc)
    };
  }
];

const IP_ONLY_PROBES: Array<(timeoutMs: number) => Promise<IpInfo | null>> = [
  async (timeoutMs) => {
    const j = await fetchJson('https://api.ipify.org?format=json', timeoutMs);
    return j && str(j.ip) ? { ip: str(j.ip), country: '', city: '', region: '', asn: '', isp: '', org: '', timezone: '', loc: '' } : null;
  },
  async (timeoutMs) => {
    const res = await fetchWithTimeout('https://api64.ipify.org?format=json', timeoutMs, { Accept: 'application/json' });
    if (!res.ok) return null;
    const j = (await res.json()) as Record<string, unknown>;
    return str(j.ip) ? { ip: str(j.ip), country: '', city: '', region: '', asn: '', isp: '', org: '', timezone: '', loc: '' } : null;
  }
];

async function firstValidIp(probes: Array<(timeoutMs: number) => Promise<IpInfo | null>>, timeoutMs: number): Promise<IpInfo | null> {
  return new Promise((resolve) => {
    let pending = probes.length;
    let settled = false;
    if (pending === 0) {
      resolve(null);
      return;
    }
    for (const probe of probes) {
      void probe(timeoutMs)
        .then((info) => {
          if (!settled && info?.ip) {
            settled = true;
            resolve(info);
          }
        })
        .catch(() => undefined)
        .finally(() => {
          pending -= 1;
          if (!settled && pending === 0) resolve(null);
        });
    }
  });
}

/**
 * 优先返回带 ASN 的完整出口信息：
 * 若国内接口先返回了无 ASN 的结果，先保留为兜底，再短暂等待带 ASN 的接口；
 * 超时仍没有更完整结果时使用兜底，保证离线/受限网络下也能显示 IP 与归属地。
 */
async function bestFullIp(
  probes: Array<(timeoutMs: number) => Promise<IpInfo | null>>,
  timeoutMs: number,
  asnGraceMs: number
): Promise<IpInfo | null> {
  return new Promise((resolve) => {
    let pending = probes.length;
    let fallback: IpInfo | null = null;
    let settled = false;
    let graceTimer: ReturnType<typeof setTimeout> | null = null;
    const finish = (info: IpInfo | null): void => {
      if (settled) return;
      settled = true;
      if (graceTimer) clearTimeout(graceTimer);
      resolve(info);
    };
    if (pending === 0) {
      resolve(null);
      return;
    }
    for (const probe of probes) {
      void probe(timeoutMs)
        .then((info) => {
          if (!info?.ip || settled) return;
          if (info.asn) {
            finish(info);
            return;
          }
          if (!fallback) {
            fallback = info;
            graceTimer = setTimeout(() => finish(fallback), asnGraceMs);
          }
        })
        .catch(() => undefined)
        .finally(() => {
          pending -= 1;
          if (!settled && pending === 0) finish(fallback);
        });
    }
  });
}

async function probeIpInfo(): Promise<NetworkTestResult['ipInfo']> {
  const full = await bestFullIp(FULL_IP_PROBES, 4500, 1800);
  if (full) return full;
  return firstValidIp(IP_ONLY_PROBES, 4000);
}

async function resolveAria2ProxyLabel(): Promise<string> {
  const s = getSettings();
  if (s.proxyMode === 'none') return '直连（不使用代理）';
  if (s.proxyMode === 'http' || s.proxyMode === 'socks5' || s.proxyMode === 'manual') {
    return normalizeProxyUrl(s.proxyMode, s.proxyUrl) ?? '未填代理地址';
  }
  try {
    const resolved = await session.defaultSession.resolveProxy('https://www.youtube.com');
    const m = resolved.match(/PROXY\s+([^;]+)/i);
    if (m) return `http://${m[1].trim()}`;
    const sm = resolved.match(/SOCKS5?\s+([^;]+)/i);
    if (sm) return `socks5://${sm[1].trim()}`;
  } catch {
    // ignore
  }
  return 'DIRECT（系统直连）';
}

export async function runNetworkTest(
  onProgress?: (progress: NetworkProbeProgress) => void
): Promise<NetworkTestResult> {
  const emit = (p: NetworkProbeProgress): void => {
    try {
      onProgress?.(p);
    } catch {
      /* 进度回调异常不影响测试本身 */
    }
  };
  const [ipInfo, aria2Proxy, sites] = await Promise.all([
    probeIpInfo().then((info) => {
      if (info) emit({ kind: 'ip', ipInfo: info });
      return info;
    }),
    resolveAria2ProxyLabel(),
    Promise.all(
      TEST_SITES.map(async (site) => {
        const t0 = Date.now();
        let outcome: NetworkTestResult['sites'][number];
        try {
          const res = await fetchWithTimeout(site.url, 6000);
          outcome = {
            key: site.key,
            name: site.name,
            group: site.group,
            ok: res.status >= 200 && res.status < 500,
            status: res.status,
            latencyMs: Date.now() - t0
          };
        } catch (e) {
          outcome = {
            key: site.key,
            name: site.name,
            group: site.group,
            ok: false,
            status: 0,
            latencyMs: Date.now() - t0,
            error: e instanceof Error ? e.message : String(e)
          };
        }
        emit({ kind: 'site', site: outcome });
        return outcome;
      })
    )
  ]);

  const result: NetworkTestResult = {
    ipInfo,
    sites,
    aria2Proxy,
    checkedAt: Date.now()
  };
  emit({ kind: 'done', result });
  return result;
}
