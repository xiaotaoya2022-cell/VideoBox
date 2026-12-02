// 临时最小 OpenAI 兼容 mock（仅用于 LLM 链路自动化测试）。
// 用法：node scripts/llm-mock-for-e2e.js <port>
const http = require('http');

const port = Number(process.argv[2] || 18099);
const server = http.createServer((req, res) => {
  console.log('[llm-mock] req', req.method, req.url);
  if (req.method === 'POST' && (req.url || '').endsWith('/chat/completions')) {
    let body = '';
    req.on('data', (d) => {
      body += d;
      if (body.length > 1024 * 1024) req.destroy();
    });
    req.on('end', () => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          id: 'mock-1',
          object: 'chat.completion',
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content: 'MOCK_SUMMARY：收到请求，模型回显正常。' },
              finish_reason: 'stop'
            }
          ]
        })
      );
    });
    return;
  }
  res.writeHead(404);
  res.end('{}');
});
server.listen(port, '127.0.0.1', () => {
  console.log('[llm-mock] listening 127.0.0.1:' + port);
});
