/**
 * SSRF 防护：《实施规范》§6 强制验收条件。
 * 所有"程序发起"的 URL 请求仅允许 http/https；请求前校验 host，
 * 拒绝 localhost、环回、私有网段、链路本地与保留地址。
 * 下载重定向每一跳都必须重做本校验。
 *
 * 注意：本模块保持纯净（仅 node 内置模块），供主进程与单元测试共用。
 */
import * as dns from 'dns';
import * as net from 'net';

export interface UrlCheck {
  ok: boolean;
  reason?: string;
  hostname?: string;
}

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'broadcasthost'
]);

const BLOCKED_HOSTNAME_SUFFIXES = ['.localhost', '.local', '.internal', '.lan', '.home.arpa'];

/** IPv4 各保留网段（CIDR 起止） */
const BLOCKED_IPV4_RANGES: Array<[string, string, string]> = [
  ['0.0.0.0/8', '0.0.0.0', '0.255.255.255'], // "this network"
  ['10.0.0.0/8', '10.0.0.0', '10.255.255.255'], // 私有
  ['100.64.0.0/10', '100.64.0.0', '100.127.255.255'], // CGNAT 保留
  ['127.0.0.0/8', '127.0.0.0', '127.255.255.255'], // 环回
  ['169.254.0.0/16', '169.254.0.0', '169.254.255.255'], // 链路本地
  ['172.16.0.0/12', '172.16.0.0', '172.31.255.255'], // 私有
  ['192.0.0.0/24', '192.0.0.0', '192.0.0.255'], // IETF 协议分配
  ['192.0.2.0/24', '192.0.2.0', '192.0.2.255'], // TEST-NET-1
  ['192.88.99.0/24', '192.88.99.0', '192.88.99.255'], // 6to4 中继（已废弃）
  ['192.168.0.0/16', '192.168.0.0', '192.168.255.255'], // 私有
  // 注：198.18.0.0/15（RFC 2544 基准段）故意不在拦截列表：
  // 代理工具 TUN 模式普遍以该段作 Fake-IP DNS，拦截会导致此类环境无法解析任何域名；
  // 该段无可路由的内网服务，放行不构成 SSRF 到内网的暴露面（见 docs/DECISIONS.md）。
  ['198.51.100.0/24', '198.51.100.0', '198.51.100.255'], // TEST-NET-2
  ['203.0.113.0/24', '203.0.113.0', '203.0.113.255'], // TEST-NET-3
  ['224.0.0.0/4', '224.0.0.0', '239.255.255.255'], // 组播
  ['240.0.0.0/4', '240.0.0.0', '255.255.255.254'], // 保留
  ['255.255.255.255/32', '255.255.255.255', '255.255.255.255'] // 广播
];

function ipv4ToLong(ip: string): number {
  const parts = ip.split('.').map((p) => parseInt(p, 10));
  if (parts.length !== 4 || parts.some((p) => Number.isNaN(p) || p < 0 || p > 255)) {
    return NaN;
  }
  return ((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3];
}

export function isBlockedIpv4(ip: string): boolean {
  const v = ipv4ToLong(ip);
  if (Number.isNaN(v)) return true;
  return BLOCKED_IPV4_RANGES.some(([, lo, hi]) => {
    const loV = ipv4ToLong(lo);
    const hiV = ipv4ToLong(hi);
    return v >= loV && v <= hiV;
  });
}

/** 把 IPv6 展开为 8 组 4 位十六进制（不含冒号分隔符时返回 32 位 hex 串） */
function expandIpv6(ip: string): string | null {
  let s = ip.toLowerCase();
  // IPv4-mapped 尾部：::ffff:1.2.3.4 → 0:0:0:0:0:ffff:AABB:CCDD
  const v4map = s.match(/^(.*)::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (v4map) {
    const octs = v4map[2].split('.').map((o) => parseInt(o, 10));
    if (octs.some((o) => Number.isNaN(o))) return null;
    const hex = octs.map((o) => o.toString(16).padStart(2, '0')).join('');
    s = `${v4map[1] || '0:0:0:0:0:ffff'}:${hex.slice(0, 4)}:${hex.slice(4)}`;
  }
  if (!s.includes('::')) {
    const groups = s.split(':');
    if (groups.length !== 8) return null;
    return groups.map((g) => g.padStart(4, '0')).join('');
  }
  if (s.split('::').length > 2) return null;
  const [head, tail = ''] = s.split('::');
  const headGroups = head ? head.split(':') : [];
  const tailGroups = tail ? tail.split(':') : [];
  const fill = 8 - headGroups.length - tailGroups.length;
  if (fill < 0) return null;
  const all = [...headGroups, ...Array(fill).fill('0'), ...tailGroups];
  if (all.length !== 8) return null;
  return all.map((g) => g.padStart(4, '0')).join('');
}

function ipv6HexAt(hex32: string, group: number): number {
  return parseInt(hex32.slice(group * 4, group * 4 + 4), 16);
}

export function isBlockedIpv6(ip: string): boolean {
  const h = expandIpv6(ip);
  if (!h) return true;
  const isAllZero = /^0+$/.test(h);
  // :: 未指定地址、::1 环回（展开后 31 个 0 + 1）
  if (isAllZero || h === '0'.repeat(31) + '1') return true;
  // ::ffff:0:0/96 IPv4-mapped → 按 IPv4 判定
  if (h.slice(0, 20) === '0'.repeat(20) && h.slice(20, 24) === 'ffff') {
    return isBlockedIpv4(`${ipv6HexAt(h, 6) >> 8}.${ipv6HexAt(h, 6) & 0xff}.${ipv6HexAt(h, 7) >> 8}.${ipv6HexAt(h, 7) & 0xff}`);
  }
  // fc00::/7 Unique Local
  const g0 = ipv6HexAt(h, 0);
  if ((g0 & 0xfe00) === 0xfc00) return true;
  // fe80::/10 链路本地
  if ((g0 & 0xffc0) === 0xfe80) return true;
  // ff00::/8 组播
  if ((g0 & 0xff00) === 0xff00) return true;
  // 2001:db8::/32 文档保留
  if (g0 === 0x2001 && ipv6HexAt(h, 1) === 0x0db8) return true;
  // 64:ff9b::/96 NAT64（RFC 6052，保留段）
  if (g0 === 0x0064 && ipv6HexAt(h, 1) === 0xff9b) return true;
  // 100::/64 丢弃专用（RFC 6666）
  if (g0 === 0x0100 && ipv6HexAt(h, 1) === 0) return true;
  // 2002::/16 6to4 中的 v4 部分（2002:V4::/48）按 IPv4 判定
  if (g0 === 0x2002) {
    return isBlockedIpv4(`${ipv6HexAt(h, 1) >> 8}.${ipv6HexAt(h, 1) & 0xff}.${ipv6HexAt(h, 2) >> 8}.${ipv6HexAt(h, 2) & 0xff}`);
  }
  return false;
}

export function isBlockedIp(ip: string): boolean {
  // 测试唯一钩子（DECISIONS#36）：VIDEOBOX_E2E_ALLOW_LOOPBACK=1 时仅放行环回地址，
  // 供本地 fixture 自动化走查；默认关闭，其余保留段（私有/链路本地/CGNAT…）不受影响。
  if (process.env.VIDEOBOX_E2E_ALLOW_LOOPBACK === '1' && isLoopbackIp(ip)) return false;
  if (net.isIPv4(ip)) return isBlockedIpv4(ip);
  if (net.isIPv6(ip)) return isBlockedIpv6(ip);
  return true; // 无法识别的一律拒绝
}

function isLoopbackIp(ip: string): boolean {
  if (ip === '127.0.0.1' || ip === '::1') return true;
  if (net.isIPv4(ip)) return ip.startsWith('127.');
  return false;
}

/**
 * 通用 URL 校验器：仅允许 http/https；host 为保留主机名/IP 直接拒绝；
 * 域名则解析出全部地址逐一校验（任一地址落在保留段即拒绝）。
 */
export async function validatePublicHttpUrl(raw: string): Promise<UrlCheck> {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return { ok: false, reason: 'invalid_url' };
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    return { ok: false, reason: 'scheme_not_allowed' };
  }
  const host = u.hostname.toLowerCase().replace(/^\[/, '').replace(/\]$/, '');
  if (!host) return { ok: false, reason: 'empty_host' };
  if (BLOCKED_HOSTNAMES.has(host)) return { ok: false, reason: 'blocked_hostname' };
  if (BLOCKED_HOSTNAME_SUFFIXES.some((sfx) => host.endsWith(sfx))) {
    return { ok: false, reason: 'blocked_hostname' };
  }
  if (net.isIPv4(host) || net.isIPv6(host)) {
    if (isBlockedIp(host)) return { ok: false, reason: 'blocked_ip' };
    return { ok: true, hostname: host };
  }
  try {
    const addrs = await dns.promises.lookup(host, { all: true, verbatim: true });
    if (!addrs.length) return { ok: false, reason: 'dns_no_answer' };
    for (const a of addrs) {
      if (isBlockedIp(a.address)) return { ok: false, reason: 'resolved_to_blocked_ip' };
    }
    return { ok: true, hostname: host };
  } catch {
    return { ok: false, reason: 'dns_error' };
  }
}
