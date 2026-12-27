# VideoBox 反馈代理（零登录提交）

VideoBox 的「问题反馈 → 直接提交到 GitHub」默认按以下顺序获取提交身份，全程不需要终端用户手工创建 Token：

1. `VIDEOBOX_FEEDBACK_ENDPOINT`：可选的反馈代理地址（推荐用于正式发行）。客户端直接 POST 标题/正文，Worker 使用服务端保存的 GitHub 凭据创建 Issue；终端用户所见即「点击即提交」。
2. 本机设置中显式保存的 GitHub Token（高级选项，默认折叠）。
3. 环境变量 `GITHUB_TOKEN` / `GH_TOKEN`。
4. 本机 GitHub CLI 登录态：自动执行 `gh auth token` 复用现有登录（开发者本机零配置）。
5. 以上都没有时，仍可「打开 GitHub 预填页」，在浏览器中登录 GitHub 一键 Create。

## 部署 Worker（Cloudflare，免费额度足够）

```powershell
cd feedback-worker
npm i -g wrangler
wrangler login
# 在 GitHub 生成仅授权本仓库 Issues: Read and write 的 fine-grained PAT
wrangler secret put GITHUB_TOKEN
# 可选：防止代理被滥用
wrangler secret put FEEDBACK_SECRET
wrangler deploy
```

部署完成后，将 Worker URL 作为客户端构建环境变量，重新打包：

```powershell
$env:VIDEOBOX_FEEDBACK_ENDPOINT = "https://videobox-feedback.<your-subdomain>.workers.dev"
npm run dist
```

> 客户端不需要也不应该内置任何 GitHub Token。正式发行版部署 Worker 后，用户点击「直接提交到 GitHub」即完成 Issue 创建，无需登录或填写 Token。