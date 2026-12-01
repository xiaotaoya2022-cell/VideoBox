const BRIDGE_URL = 'http://127.0.0.1:8722';

document.getElementById('save').addEventListener('click', async () => {
  const token = document.getElementById('token').value.trim();
  const status = document.getElementById('status');
  if (!token) {
    status.textContent = '请先粘贴令牌';
    status.className = 'err';
    return;
  }
  await chrome.storage.local.set({ token });
  // 测试连接
  try {
    const res = await fetch(BRIDGE_URL + '/pair', {
      headers: { 'x-videobox-token': token }
    });
    const j = await res.json();
    status.textContent = j.ok ? '✓ 连接成功，令牌已保存' : '✗ 连接失败 HTTP ' + res.status;
    status.className = j.ok ? 'ok' : 'err';
  } catch (e) {
    status.textContent = '✗ 无法连接 VideoBox（确认桌面端已启动）';
    status.className = 'err';
  }
});

// 载入已存令牌
chrome.storage.local.get('token').then(({ token }) => {
  document.getElementById('token').value = String(token || '');
});
