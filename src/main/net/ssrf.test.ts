import { describe, expect, it } from 'vitest';
import { isBlockedIp, isBlockedIpv4, isBlockedIpv6, validatePublicHttpUrl } from './ssrf';

describe('isBlockedIpv4', () => {
  it.each([
    ['127.0.0.1', true],
    ['127.255.255.255', true],
    ['10.0.0.1', true],
    ['10.255.0.0', true],
    ['172.16.0.1', true],
    ['172.31.255.255', true],
    ['192.168.1.100', true],
    ['169.254.169.254', true],
    ['0.0.0.0', true],
    ['0.1.2.3', true],
    ['100.64.0.1', true],
    ['100.127.255.255', true],
    ['192.0.2.1', true],
    ['198.51.100.7', true],
    ['203.0.113.9', true],
    ['224.0.0.1', true],
    ['239.255.255.255', true],
    ['240.0.0.1', true],
    ['255.255.255.255', true],
    ['8.8.8.8', false],
    ['1.1.1.1', false],
    ['172.32.0.1', false], // 172.16/12 之外是公网
    ['100.128.0.1', false], // CGNAT 之外
    ['11.0.0.1', false],
    ['192.169.0.1', false],
    ['198.18.1.50', false] // 198.18/15 放行：TUN Fake-IP 环境依赖（见 docs/DECISIONS.md）
  ])('%s → blocked=%s', (ip, expected) => {
    expect(isBlockedIpv4(ip)).toBe(expected);
  });
});

describe('isBlockedIpv6', () => {
  it.each([
    ['::1', true],
    ['::', true],
    ['fe80::1', true],
    ['fc00::1', true],
    ['fd12:3456:789a::1', true],
    ['ff02::1', true],
    ['2001:db8::1', true],
    ['::ffff:127.0.0.1', true],
    ['::ffff:10.0.0.1', true],
    ['::ffff:192.168.1.1', true],
    ['::ffff:8.8.8.8', false],
    ['2606:4700:4700::1111', false],
    ['2001:4860:4860::8888', false]
  ])('%s → blocked=%s', (ip, expected) => {
    expect(isBlockedIpv6(ip)).toBe(expected);
  });
});

describe('isBlockedIp', () => {
  it('拒绝无法识别的字符串', () => {
    expect(isBlockedIp('not-an-ip')).toBe(true);
  });

  // E2E 唯一钩子契约（DECISIONS D38/D39）：默认拦截一切环回；
  // VIDEOBOX_E2E_ALLOW_LOOPBACK=1 仅放行环回 IP 字面量，hostname 'localhost' 依旧被拦。
  it('默认拦截环回（钩子未开启）', () => {
    const prev = process.env.VIDEOBOX_E2E_ALLOW_LOOPBACK;
    delete process.env.VIDEOBOX_E2E_ALLOW_LOOPBACK;
    try {
      expect(isBlockedIp('127.0.0.1')).toBe(true);
      expect(isBlockedIp('::1')).toBe(true);
    } finally {
      if (prev !== undefined) process.env.VIDEOBOX_E2E_ALLOW_LOOPBACK = prev;
    }
  });

  it('钩子开启仅放行环回 IP，其余保留地址仍拦截', () => {
    process.env.VIDEOBOX_E2E_ALLOW_LOOPBACK = '1';
    try {
      expect(isBlockedIp('127.0.0.1')).toBe(false);
      expect(isBlockedIp('10.1.2.3')).toBe(true);
      expect(isBlockedIp('169.254.169.254')).toBe(true);
    } finally {
      delete process.env.VIDEOBOX_E2E_ALLOW_LOOPBACK;
    }
  });
});

describe('validatePublicHttpUrl', () => {
  it('拒绝非 http/https scheme', async () => {
    expect((await validatePublicHttpUrl('ftp://example.com/a')).ok).toBe(false);
    expect((await validatePublicHttpUrl('file:///C:/Windows')).ok).toBe(false);
    expect((await validatePublicHttpUrl('javascript:alert(1)')).ok).toBe(false);
    expect((await validatePublicHttpUrl('data:text/plain,x')).ok).toBe(false);
  });

  it('拒绝 localhost 与内网主机名', async () => {
    expect((await validatePublicHttpUrl('http://localhost/a')).ok).toBe(false);
    expect((await validatePublicHttpUrl('http://LOCALHOST:8080/a')).ok).toBe(false);
    expect((await validatePublicHttpUrl('http://sub.localhost/a')).ok).toBe(false);
    expect((await validatePublicHttpUrl('http://box.internal/a')).ok).toBe(false);
    expect((await validatePublicHttpUrl('http://printer.local/a')).ok).toBe(false);
  });

  it('拒绝 IP 字面量形式的保留地址', async () => {
    expect((await validatePublicHttpUrl('http://127.0.0.1:8721/x')).ok).toBe(false);
    expect((await validatePublicHttpUrl('http://10.1.2.3/x')).ok).toBe(false);
    expect((await validatePublicHttpUrl('http://192.168.0.15/x')).ok).toBe(false);
    expect((await validatePublicHttpUrl('http://172.20.1.1/x')).ok).toBe(false);
    expect((await validatePublicHttpUrl('http://169.254.169.254/latest/meta-data')).ok).toBe(false);
    expect((await validatePublicHttpUrl('http://[::1]/x')).ok).toBe(false);
    expect((await validatePublicHttpUrl('http://0.0.0.0/x')).ok).toBe(false);
    expect((await validatePublicHttpUrl('http://[::ffff:127.0.0.1]/x')).ok).toBe(false);
  });

  it('拒绝非法 URL', async () => {
    expect((await validatePublicHttpUrl('not a url')).ok).toBe(false);
    expect((await validatePublicHttpUrl('')).ok).toBe(false);
  });

  it('公网 https 域名通过（需 DNS 可用）', async () => {
    const r = await validatePublicHttpUrl('https://www.youtube.com/watch?v=test');
    expect(r.ok).toBe(true);
  });

  it('公网 IP 直连通过', async () => {
    const r = await validatePublicHttpUrl('https://8.8.8.8/dns-query');
    expect(r.ok).toBe(true);
  });
});
