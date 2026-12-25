#!/usr/bin/env node
/** 生成 release/SHA256SUMS.txt（可复现发布校验文件） */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const releaseDir = path.join(root, 'release');
const pkg = require(path.join(root, 'package.json'));
const files = fs
  .readdirSync(releaseDir)
  .filter((f) => /\.(exe|msi|zip|7z)$/i.test(f))
  .filter((f) => !f.startsWith('win-unpacked'))
  .filter((f) => f.includes(pkg.version))
  .sort();

const lines = [];
for (const f of files) {
  const full = path.join(releaseDir, f);
  const st = fs.statSync(full);
  if (!st.isFile()) continue;
  const hash = crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex');
  lines.push(`${hash}  ${f}`);
  console.log(`[sha256] ${f} ${st.size} bytes ${hash}`);
}
const out = path.join(releaseDir, 'SHA256SUMS.txt');
fs.writeFileSync(out, `# VideoBox v${pkg.version} release checksums\n${lines.join('\n')}\n`, 'utf8');
console.log(`[sha256] written ${out}`);