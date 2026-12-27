/**
 * VideoBox 反馈代理（Cloudflare Worker）
 *
 * 终端用户零登录、零 Token：VideoBox 把标题/正文 POST 到这里，
 * Worker 用服务端保存的 GitHub Token 调 GitHub REST API 创建 Issue。
 *
 * 部署：
 *   npm i -g wrangler && wrangler login
 *   wrangler secret put GITHUB_TOKEN      # 建议 fine-grained PAT，仅授权本仓库 Issues: Read and write
 *   wrangler secret put FEEDBACK_SECRET   # 可选：若设置，客户端请求头 X-VideoBox-Secret 需匹配
 *   wrangler deploy
 * 然后把 Worker URL 设为构建期环境变量 VIDEOBOX_FEEDBACK_ENDPOINT 重新打包客户端。
 */
const REPO = 'xiaotaoya2022-cell/VideoBox';

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders() });
    }
    if (request.method !== 'POST') {
      return json({ ok: false, error: 'Method Not Allowed' }, 405);
    }
    if (env.FEEDBACK_SECRET && request.headers.get('X-VideoBox-Secret') !== env.FEEDBACK_SECRET) {
      return json({ ok: false, error: 'Unauthorized' }, 401);
    }
    if (!env.GITHUB_TOKEN) {
      return json({ ok: false, error: 'Feedback relay is not configured' }, 500);
    }
    let payload;
    try {
      payload = await request.json();
    } catch {
      return json({ ok: false, error: 'Invalid JSON' }, 400);
    }
    const title = String(payload?.title || '').trim().slice(0, 180);
    const body = String(payload?.body || '').trim().slice(0, 60000);
    if (!title) return json({ ok: false, error: '标题不能为空' }, 400);
    if (!body) return json({ ok: false, error: '正文不能为空' }, 400);

    const meta = [
      '',
      '---',
      `提交来源：VideoBox ${String(payload?.appVersion || 'unknown').slice(0, 40)}（${String(payload?.platform || 'unknown').slice(0, 20)}）`
    ].join('\n');
    const res = await fetch(`https://api.github.com/repos/${REPO}/issues`, {
      method: 'POST',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${env.GITHUB_TOKEN}`,
        'X-GitHub-Api-Version': '2022-11-28',
        'Content-Type': 'application/json',
        'User-Agent': 'VideoBox-Feedback-Relay'
      },
      body: JSON.stringify({ title, body: body + meta, labels: ['bug', 'user-feedback'] })
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.html_url) {
      return json({ ok: true, url: data.html_url, number: data.number }, 200);
    }
    const message = data?.message || `GitHub API HTTP ${res.status}`;
    // 不把 GitHub 原始错误细节暴露给终端用户以外的信息；只返回状态。
    return json({ ok: false, error: `GitHub 创建 Issue 失败：${String(message).slice(0, 200)}` }, 502);
  }
};

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-VideoBox-Secret'
  };
}

function json(obj, status) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...corsHeaders() }
  });
}