#!/usr/bin/env node
/**
 * 构建前拉取内置去广告过滤列表（与 browserAdblock.ts 的在线更新源保持同源），
 * 供 CI 或无本地列表缓存的干净克隆还原 adblock-lists/。
 */
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const outDir = path.join(root, 'adblock-lists');
const RAW = 'https://raw.githubusercontent.com/ghostery/adblocker/master/packages/adblocker/assets';
const RAW_EL = 'https://raw.githubusercontent.com/easylist/easylistchina/master';
const RAW_AG = 'https://raw.githubusercontent.com/AdguardTeam/AdguardFilters/master/ChineseFilter/sections';
const AG_PARTS = [
  'adservers.txt',
  'adservers_firstparty.txt',
  'general_url.txt',
  'general_elemhide.txt',
  'specific.txt',
  'antiadblock.txt',
  'general_extensions.txt'
];
const SOURCES = [
  { name: 'easylist.txt', urls: [`${RAW}/easylist/easylist.txt`] },
  { name: 'easyprivacy.txt', urls: [`${RAW}/easylist/easyprivacy.txt`] },
  { name: 'easylist-cookie.txt', urls: [`${RAW}/easylist/easylist-cookie.txt`] },
  { name: 'ublock-filters.txt', urls: [`${RAW}/ublock-origin/filters.txt`] },
  { name: 'ublock-privacy.txt', urls: [`${RAW}/ublock-origin/privacy.txt`] },
  { name: 'ublock-badware.txt', urls: [`${RAW}/ublock-origin/badware.txt`] },
  { name: 'ublock-quick-fixes.txt', urls: [`${RAW}/ublock-origin/quick-fixes.txt`] },
  { name: 'ublock-resource-abuse.txt', urls: [`${RAW}/ublock-origin/resource-abuse.txt`] },
  { name: 'ublock-unbreak.txt', urls: [`${RAW}/ublock-origin/unbreak.txt`] },
  { name: 'ublock-filters-2020.txt', urls: [`${RAW}/ublock-origin/filters-2020.txt`] },
  { name: 'ublock-filters-2021.txt', urls: [`${RAW}/ublock-origin/filters-2021.txt`] },
  { name: 'ublock-filters-2022.txt', urls: [`${RAW}/ublock-origin/filters-2022.txt`] },
  { name: 'ublock-filters-2023.txt', urls: [`${RAW}/ublock-origin/filters-2023.txt`] },
  { name: 'ublock-filters-2024.txt', urls: [`${RAW}/ublock-origin/filters-2024.txt`] },
  { name: 'serverlist.txt', urls: [`${RAW}/peter-lowe/serverlist.txt`] },
  { name: 'ublock-annoyances-others.txt', urls: [`${RAW}/ublock-origin/annoyances-others.txt`] },
  { name: 'ublock-annoyances-cookies.txt', urls: [`${RAW}/ublock-origin/annoyances-cookies.txt`] },
  { name: 'resources.json', urls: [`${RAW}/ublock-origin/resources.json`] },
  { name: 'easylistchina.txt', urls: [`${RAW_EL}/easylistchina.txt`] },
  { name: 'adguard-china.txt', urls: AG_PARTS.map((p) => `${RAW_AG}/${p}`) }
];

function mirrorOf(url) {
  const m = /^https:\/\/raw\.githubusercontent\.com\/([^/]+)\/([^/]+)\/([^/]+)\/(.+)$/.exec(url);
  if (!m) return null;
  return `https://cdn.jsdelivr.net/gh/${m[1]}/${m[2]}@${m[3]}/${m[4]}`;
}

async function fetchText(url) {
  const res = await fetch(url, { headers: { 'User-Agent': 'VideoBox-Build/2.1' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

async function fetchOne(url) {
  try {
    return await fetchText(url);
  } catch (e) {
    const m = mirrorOf(url);
    if (m) return await fetchText(m);
    throw e;
  }
}

async function main() {
  fs.mkdirSync(outDir, { recursive: true });
  let failed = 0;
  for (const { name, urls } of SOURCES) {
    const dest = path.join(outDir, name);
    if (process.env.FORCE !== '1' && fs.existsSync(dest) && fs.statSync(dest).size > 256) {
      console.log(`[adblock] skip ${name} (exists, ${fs.statSync(dest).size} bytes)`);
      continue;
    }
    try {
      let text = '';
      for (const u of urls) {
        text += (await fetchOne(u)) + '\n';
      }
      fs.writeFileSync(dest, text, 'utf8');
      console.log(`[adblock] fetched ${name} (${Buffer.byteLength(text)} bytes)`);
    } catch (e) {
      failed += 1;
      console.error(`[adblock] FAILED ${name}: ${e instanceof Error ? e.message : e}`);
    }
  }
  if (failed > 0) {
    console.error(`[adblock] ${failed} 个列表拉取失败`);
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});