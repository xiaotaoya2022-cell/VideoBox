/**
 * 手动代理 CONNECT 隧道（M2-5）：http 代理 + HTTPS 目标。
 * 通过 CONNECT 建立隧道后以 TLS 包裹返回 socket，供 http(s).request 的 createConnection 使用。
 * 限制：仅支持 http:// 代理（socks 需要额外协议栈，后续版本）；每一跳仍做 SSRF 校验。
 */
import * as net from 'net';
import * as tls from 'tls';
import { URL } from 'url';

export type ConnectionFactory = (target: URL) => Promise<net.Socket>;

/** 建立到 proxyUrl 的 CONNECT 隧道并返回指向 targetHost:targetPort 的裸 socket */
export async function connectViaProxy(
  proxyUrl: string,
  targetHost: string,
  targetPort: number,
  timeoutMs = 15000
): Promise<net.Socket> {
  const proxy = new URL(proxyUrl);
  if (proxy.protocol !== 'http:') {
    throw new Error(`暂不支持的代理协议: ${proxy.protocol}（仅支持 http 代理）`);
  }
  const proxyHost = proxy.hostname.replace(/^\[/, '').replace(/\]$/, '');
  const proxyPort = Number(proxy.port || 80);
  const socket = await new Promise<net.Socket>((resolve, reject) => {
    const s = net.connect({ host: proxyHost, port: proxyPort });
    const timer = setTimeout(() => {
      s.destroy();
      reject(new Error('代理连接超时'));
    }, timeoutMs);
    s.once('connect', () => {
      clearTimeout(timer);
      resolve(s);
    });
    s.once('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
  });
  const target = net.isIPv6(targetHost) ? `[${targetHost}]:${targetPort}` : `${targetHost}:${targetPort}`;
  const req = `CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`;
  const status = await new Promise<string>((resolve, reject) => {
    let buf = '';
    const onData = (d: Buffer): void => {
      buf += d.toString('utf-8');
      const idx = buf.indexOf('\r\n\r\n');
      if (idx >= 0) {
        socket.removeListener('data', onData);
        socket.removeListener('error', onError);
        resolve(buf.slice(0, idx));
        // 头部之后若有多余字节（罕见），保留在流里由 TLS 接管
      }
    };
    const onError = (e: Error): void => {
      socket.removeListener('data', onData);
      socket.removeListener('error', onError);
      reject(e);
    };
    socket.on('data', onData);
    socket.on('error', onError);
    socket.write(req);
    const timer = setTimeout(() => {
      socket.removeListener('data', onData);
      socket.removeListener('error', onError);
      socket.destroy();
      reject(new Error('代理 CONNECT 响应超时'));
    }, timeoutMs);
    // 成功/失败都会 removeListener；timer 泄漏防护
    socket.once('close', () => clearTimeout(timer));
  });
  const code = Number(status.split(' ')[1] ?? 0);
  if (code < 200 || code >= 300) {
    socket.destroy();
    throw new Error(`代理 CONNECT 失败: HTTP ${code}`);
  }
  return socket;
}

/** 生成给 requestValidated 使用的连接工厂：https 目标经 CONNECT+TLS 包裹 */
export function createHttpsProxyConnectionFactory(proxyUrl: string): ConnectionFactory {
  return async (target: URL) => {
    const port = Number(target.port || (target.protocol === 'https:' ? 443 : 80));
    const host = target.hostname.replace(/^\[/, '').replace(/\]$/, '');
    if (target.protocol !== 'https:') {
      // http 目标：暂不代理（直连），见 DECISIONS
      return net.connect({ host, port });
    }
    const raw = await connectViaProxy(proxyUrl, host, port);
    return tls.connect({
      socket: raw,
      servername: host,
      rejectUnauthorized: true
    });
  };
}
