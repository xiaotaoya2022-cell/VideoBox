/**
 * 网络测速与出口 IP 诊断服务（复刻并超越 DataTool 网络设置页测速仪）。
 */
import { session } from 'electron';
import { getSettings } from './settings';
import { normalizeProxyUrl } from './proxy';
import type { NetworkTestResult } from '../../shared/types';

const TEST_SITES: Array<{ key: string; name: string; group: 'international' | 'domestic'; url: string }> = [
  { key: 'youtube', name: 'YouTube', group: 'international', url: 'https://www.youtube.com/generate_204' },
  { key: 'twitter', name: 'X / Twitter', group: 'international', url: 'https://x.com/' },
  { key: 'instagram', name: 'Instagram', group: 'international', url: 'https://www.instagram.com/' },
  { key: 'douyin', name: '抖音', group: 'domestic', url: 'https://www.douyin.com/' },
  { key: 'xhs', name: '小红书', group: 'domestic', url: 'https://www.xiaohongshu.com/' },
  { key: 'bilibili', name: '哔哩哔哩', group: 'domestic', url: 'https://www.bilibili.com/' }
];

async function fetchWithTimeout(url: string, timeoutMs = 6000): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Range: 'bytes=0-0'
      },
      signal: ctrl.signal
    });
  } finally {
    clearTimeout(timer);
  }
}

async function probeIpInfo(): Promise<NetworkTestResult['ipInfo']> {
  // 主：ipinfo.io；备：ipwho.is
  try {
    const res = await fetchWithTimeout('https://ipinfo.io/json', 5000);
    if (res.ok) {
      const j = (await res.json()) as Record<string, string>;
      const orgRaw = j.org || '';
      const asnMatch = orgRaw.match(/^(AS\d+)\s*(.*)$/);
      return {
        ip: j.ip || '',
        country: j.country || '',
        city: j.city || '',
        region: j.region || '',
        asn: asnMatch ? asnMatch[1] : '',
        isp: asnMatch ? asnMatch[2] : orgRaw,
        org: orgRaw,
        timezone: j.timezone || '',
        loc: j.loc || ''
      };
    }
  } catch {
    // fallback
  }
  try {
    const res = await fetchWithTimeout('https://ipwho.is/', 5000);
    if (res.ok) {
      const j = (await res.json()) as {
        ip?: string;
        country_code?: string;
        city?: string;
        region?: string;
        connection?: { asn?: number; isp?: string; org?: string };
        timezone?: { id?: string };
        latitude?: number;
        longitude?: number;
      };
      return {
        ip: j.ip || '',
        country: j.country_code || '',
        city: j.city || '',
        region: j.region || '',
        asn: j.connection?.asn ? `AS${j.connection.asn}` : '',
        isp: j.connection?.isp || '',
        org: j.connection?.org || j.connection?.isp || '',
        timezone: j.timezone?.id || '',
        loc:
          j.latitude !== undefined && j.longitude !== undefined
            ? `${j.latitude.toFixed(2)}, ${j.longitude.toFixed(2)}`
            : ''
      };
    }
  } catch {
    // ignore
  }
  return null;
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

export async function runNetworkTest(): Promise<NetworkTestResult> {
  const [ipInfo, aria2Proxy, sites] = await Promise.all([
    probeIpInfo(),
    resolveAria2ProxyLabel(),
    Promise.all(
      TEST_SITES.map(async (site) => {
        const t0 = Date.now();
        try {
          const res = await fetchWithTimeout(site.url, 6000);
          return {
            key: site.key,
            name: site.name,
            group: site.group,
            ok: res.status >= 200 && res.status < 500,
            status: res.status,
            latencyMs: Date.now() - t0
          };
        } catch (e) {
          return {
            key: site.key,
            name: site.name,
            group: site.group,
            ok: false,
            status: 0,
            latencyMs: Date.now() - t0,
            error: e instanceof Error ? e.message : String(e)
          };
        }
      })
    )
  ]);

  return {
    ipInfo,
    sites,
    aria2Proxy,
    checkedAt: Date.now()
  };
}
