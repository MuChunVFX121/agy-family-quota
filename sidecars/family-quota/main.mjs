import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startFamilyQuotaWebUi } from '../../lib/web-ui.mjs';
import { startTitlebarIntegration } from '../../lib/titlebar-host.mjs';
import { createSyncScheduler } from '../../lib/family-sync.mjs';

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

  const closeWebUi = await startFamilyQuotaWebUi({ port });
  const stopTitlebar = noTitlebar
    ? async () => {}
    : startTitlebarIntegration({ version: pkg.version });
  const syncScheduler = noTitlebar ? null : createSyncScheduler();
  syncScheduler?.start();

  for (const sig of ['SIGINT', 'SIGTERM']) {
    process.on(sig, async () => {
      syncScheduler?.stop();
      await stopTitlebar();
      await closeWebUi();
      process.exit(0);
    });
  }
}
