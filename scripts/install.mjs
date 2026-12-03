#!/usr/bin/env node
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getInstallDir, getPluginDataDir } from '../lib/paths.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '..');

const INSTALL_ITEMS = [
  'plugin.json',
  'package.json',
  'README.md',
  'README_EN.md',
  'assets',
  'lib',
  'sidecars',
  'skills',
  'scripts'
];

const args = new Set(process.argv.slice(2));
const isUninstall = args.has('--uninstall');
const purgeData = args.has('--purge-data');
const targetDir = getInstallDir();
const dataDir = getPluginDataDir();

if (isUninstall) {
  if (existsSync(targetDir)) {
    rmSync(targetDir, { recursive: true, force: true });
    console.log(`✅ 已从插件目录移除：${targetDir}`);
  } else {
    console.log(`ℹ️ 插件目录不存在，无需卸载：${targetDir}`);
  }
  if (purgeData && existsSync(dataDir)) {
    rmSync(dataDir, { recursive: true, force: true });
    console.log(`🗑️ 已清除历史存档与配置：${dataDir}`);
  } else if (existsSync(dataDir)) {
    console.log(`💾 已保留周报历史数据：${dataDir}（如需一并清除请加 --purge-data）`);
  }
  process.exit(0);
}

// 覆盖同步安装（不删除顶层目录，避免运行中 sidecar 占用工作目录导致 Windows EPERM）
mkdirSync(targetDir, { recursive: true });

for (const item of INSTALL_ITEMS) {
  const src = join(repoRoot, item);
  if (!existsSync(src)) continue;
  cpSync(src, join(targetDir, item), { recursive: true, force: true });
}

console.log(`✅ agy-family-quota 已安装到：${targetDir}`);
console.log(`📁 数据与周归档目录：${dataDir}`);
console.log('👉 请在 Antigravity 插件管理页确认启用「家庭周额度（agy-family-quota）」，或重启客户端加载侧边栏面板。');
