import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startFamilyQuotaWebUi } from '../../lib/web-ui.mjs';
import { startTitlebarIntegration } from '../../lib/titlebar-host.mjs';
import { createSyncScheduler } from '../../lib/family-sync.mjs';

const pluginRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

function listWatchFiles() {
  const files = [join(pluginRoot, 'package.json')];
  try {
    const libDir = join(pluginRoot, 'lib');
    for (const name of readdirSync(libDir)) {
      if (/\.(mjs|js)$/.test(name)) {
        files.push(join(libDir, name));
      }
    }
  } catch {}
  return files;
}

const WATCH_FILES = listWatchFiles();

function snapshotMtimes() {
  return WATCH_FILES.map(p => {
    try {
      return statSync(p).mtimeMs;
    } catch {
      return 0;
    }
  });
}

function parseCliPort(argv) {
  const idx = argv.indexOf('--port');
  if (idx >= 0 && argv[idx + 1]) {
    const port = Number(argv[idx + 1]);
    if (Number.isInteger(port) && port > 0 && port <= 65535) return port;
  }
  return Number(process.env.ANTIGRAVITY_SIDECAR_WEB_PORT || 0);
}

const isMain = process.argv[1] && resolve(fileURLToPath(import.meta.url)).toLowerCase() === resolve(process.argv[1]).toLowerCase();

if (isMain) {
  const argv = process.argv.slice(2);
  const port = parseCliPort(argv);
  const noTitlebar = argv.includes('--no-titlebar');
  const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));

  let reloading = false;
  let watchTimer = null;
  let closeWebUi = async () => {};
  let stopTitlebar = async () => {};
  let syncScheduler = null;

  async function gracefulExitForReload() {
    if (reloading) return;
    reloading = true;
    if (watchTimer) {
      clearInterval(watchTimer);
      watchTimer = null;
    }
    syncScheduler?.stop();
    await Promise.resolve(stopTitlebar()).catch(() => {});
    await Promise.resolve(closeWebUi()).catch(() => {});
    process.exit(0);
  }

  closeWebUi = await startFamilyQuotaWebUi({ port, onSelfUpdated: gracefulExitForReload });
  stopTitlebar = noTitlebar
    ? async () => {}
    : startTitlebarIntegration({ version: pkg.version, onSelfUpdated: gracefulExitForReload });
  syncScheduler = noTitlebar ? null : createSyncScheduler();
  syncScheduler?.start();

  // 监听关键文件覆盖更新，自动优雅退出交由 restart_policy: "always" 免重启 Antigravity 拉起新版
  const initialMtimes = snapshotMtimes();
  watchTimer = setInterval(() => {
    const cur = snapshotMtimes();
    if (cur.some((m, i) => m > 0 && initialMtimes[i] > 0 && m !== initialMtimes[i])) {
      void gracefulExitForReload();
    }
  }, 5000);
  watchTimer.unref?.();

  for (const sig of ['SIGINT', 'SIGTERM']) {
    process.on(sig, async () => {
      await gracefulExitForReload();
    });
  }
}
