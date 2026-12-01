// 临时最小 CONNECT 代理（仅用于自动化测试 CONNECT 隧道路径）。
// 用法：node scripts/proxy-for-e2e.js <port>  （Ctrl+C 停止）
const net = require('net');

const port = Number(process.argv[2] || 18080);
const server = net.createServer((client) => {
  let buf = '';
  client.on('data', (d) => {
    if (buf === null) return;
    buf += d.toString('utf-8');
    const idx = buf.indexOf('\r\n\r\n');
    if (idx < 0) return;
    const head = buf;
    buf = null;
    const m = head.match(/^CONNECT ([^\s]+) HTTP\/1\.[01]/i);
    if (!m) {
      client.end('HTTP/1.1 400 Bad Request\r\n\r\n');
      return;
    }
    const [host, portStr] = m[1].split(':');
    const targetPort = Number(portStr || 443);
    const upstream = net.connect(targetPort, host, () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      client.pipe(upstream);
      upstream.pipe(client);
    });
    upstream.on('error', () => client.destroy());
  });
  client.on('error', () => {
    /* ignore */
  });
});
server.listen(port, '127.0.0.1', () => {
  console.log('[proxy-for-e2e] listening on 127.0.0.1:' + port);
});
