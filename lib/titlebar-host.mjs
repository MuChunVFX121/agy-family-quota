import { existsSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getAppDataDir, getDevToolsPortFile, getPluginDataDir, getPowertoolsDataDir } from './paths.mjs';
import { readAccountTimeline, readActiveAccountId } from './powertools-reader.mjs';
import { scanAllConversationRequests } from './conversations.mjs';
import { collectLocalOverview } from './web-ui.mjs';
import { createFamilyStore } from './store.mjs';
import {
  aggregateMonthlyArchives,
  formatGroupSummaryText,
  formatMonthlySummaryText,
  isCustomCycleStart,
  mergeFamilyReports
} from './calculator.mjs';
import { normalizeLanguage } from './i18n.mjs';
import {
  buildInvitePrompt,
  buildSyncedReports,
  createFamilyRoom,
  decodeBindCode,
  maskBindCode,
  persistCycleArchives,
  resolveCanonicalWeekKey,
  syncFamilyRoom
} from './family-sync.mjs';
import {
  checkForUpdate,
  getInstalledVersion,
  performSelfUpdate
} from './updater.mjs';

const clientScriptPath = join(dirname(fileURLToPath(import.meta.url)), 'titlebar-client.js');

const HUB_TITLE_RE = /(?:(?:^| - |\(\d+\) )Antigravity(?:\s*(?:\([^)]+\)|\[[^\]]+\]))?|(?:\s|^)(?:\((?:SSH|WSL):\s*[^)]+\)|\[(?:SSH|WSL):\s*[^\]]+\]))$/;
const HUB_PATH_RE = /^\/(?:c\/[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}|powertools|customizations|automations)(?:\/|$)/;

function isTargetPage(target) {
  if (!target || target.type !== 'page' || !target.webSocketDebuggerUrl) return false;
  try {
    const url = new URL(target.url);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return false;
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) return false;
    return HUB_TITLE_RE.test(target.title || '') || HUB_PATH_RE.test(url.pathname);
  } catch {
    return false;
  }
}

/**
 * 构建带版本号与文件构建戳的注入脚本源码（支持同版本号覆盖更新时触发前端热替换）
 */
export function buildTitlebarClientSource(version = '0.1.0') {
  const clientCode = readFileSync(clientScriptPath, 'utf8');
  let mtimeMs = 0;
  try {
    mtimeMs = Math.round(statSync(clientScriptPath).mtimeMs);
  } catch {}
  const buildStamp = `${version}:${mtimeMs}`;
  return `globalThis.__AGY_FAMILY_QUOTA_VERSION=${JSON.stringify(version)};\nglobalThis.__AGY_FAMILY_QUOTA_BUILD_STAMP=${JSON.stringify(buildStamp)};\n${clientCode}`;
}

function extractTrustedCycleStarts(report) {
  const out = {};
  for (const [k, p] of Object.entries(report?.pools || {})) {
    if (p && isCustomCycleStart(p.start, p.reset)) {
      out[k] = { resetTimeMs: p.reset, cycleStartMs: p.start };
    }
  }
  return out;
}

/**
 * 组装实时历史统计（自动纳入并落盘当前实时本周快照，确保当月/周报/累计始终可看）
 */
export function buildHistoryPayload({ store, env, home, dataDir, payload = {} }) {
  const config = store.getConfig();
  const lang = normalizeLanguage(payload?.language || config.language);
  const overview = collectLocalOverview({
    env,
    home,
    pluginDataDir: dataDir,
    ...(config.sync?.enabled && config.sync?.familyAccountId ? { targetAccountId: config.sync.familyAccountId } : {})
  });
  const liveReports = config.sync?.enabled
    ? buildSyncedReports(store, overview.report)
    : [overview.report];

  const canonicalWeekKey = resolveCanonicalWeekKey(
    liveReports,
    overview.report.weekKey,
    store.readCycleResets()
  );
  try {
    if (liveReports.length > 0) {
      persistCycleArchives(store, liveReports, overview.report);
    }
  } catch {
    // 快照写入失败不影响实时返回
  }

  const rawArchives = store.listArchives();
  const currentWeekKey = canonicalWeekKey || overview.report.weekKey;
  const archives = rawArchives.map(a => ({
    ...a,
    isLive: a.weekKey === currentWeekKey
  }));
  if (archives.length === 0 && liveReports.length > 0) {
    archives.push({
      id: currentWeekKey,
      weekKey: currentWeekKey,
      month: currentWeekKey.slice(0, 7),
      poolKey: 'gemini',
      overrideRemainingFraction: null,
      savedAtMs: Date.now(),
      reports: liveReports,
      isLive: true
    });
  }

  const months = [...new Set(archives.map(a => a.month || a.weekKey.slice(0, 7)))].sort().reverse();
  const month = payload?.month && months.includes(payload.month) ? payload.month : (months[0] || '');
  const summaryPoolKey = payload?.poolKey || 'combined';
  const weekPoolKey = payload?.weekPoolKey || (payload?.poolKey && payload.poolKey !== 'combined' ? payload.poolKey : 'gemini');

  const memberAliases = config.sync?.memberAliases || {};

  const monthly = aggregateMonthlyArchives(archives, {
    month,
    poolKey: summaryPoolKey,
    metric: config.defaultMetric,
    language: lang,
    memberAliases
  });
  const total = aggregateMonthlyArchives(archives, {
    month: '',
    poolKey: summaryPoolKey,
    metric: config.defaultMetric,
    language: lang,
    memberAliases
  });

  const selectedArchive = archives.find(a => a.id === payload?.weekId)
    || archives.find(a => a.isLive)
    || archives[0]
    || null;
  let weekly = null;
  if (selectedArchive) {
    const merged = mergeFamilyReports({
      reports: selectedArchive.reports,
      metric: config.defaultMetric,
      poolKey: weekPoolKey,
      overrideRemainingFraction: selectedArchive.overrideRemainingFraction,
      language: lang,
      memberAliases
    });
    weekly = {
      id: selectedArchive.id,
      weekKey: selectedArchive.weekKey,
      isLive: Boolean(selectedArchive.isLive),
      savedAtMs: selectedArchive.savedAtMs,
      memberCount: merged.memberCount || selectedArchive.reports?.length || 0,
      merged,
      summaryText: formatGroupSummaryText(merged, lang)
    };
  }

  return {
    archives,
    months,
    weekly,
    monthly: {
      ...monthly,
      summaryText: formatMonthlySummaryText(monthly, lang)
    },
    total: {
      ...total,
      summaryText: formatMonthlySummaryText(total, lang)
    }
  };
}

/**
 * 创建宿主请求处理器（同时供 CDP 绑定与单元测试调用）
 */
export function createHostActionHandler({
  env = process.env,
  home = homedir(),
  pluginDataDir,
  fetchImpl = fetch,
  onSelfUpdated = null
} = {}) {
  const dataDir = pluginDataDir || getPluginDataDir(env, home);
  const store = createFamilyStore(dataDir);
  const UPDATE_CHECK_TTL_MS = 24 * 60 * 60 * 1000;
  let lastUpdateCheck = null;

  function buildSyncPayload(options = {}) {
    const cfg = store.getConfig();
    const lang = normalizeLanguage(options.language || cfg.language);
    const sync = cfg.sync || {};
    const overview = options.overview || collectLocalOverview({
      env,
      home,
      pluginDataDir: dataDir,
      ...(sync.enabled && sync.familyAccountId ? { targetAccountId: sync.familyAccountId } : {})
    });
    const reports = sync.enabled ? buildSyncedReports(store, overview.report) : [];
    const merged = reports.length > 0
      ? mergeFamilyReports({
          reports,
          metric: options.metric || cfg.defaultMetric,
          poolKey: options.poolKey || cfg.defaultPool,
          overrideRemainingFraction: options.overrideRemainingFraction ?? null,
          language: lang,
          memberAliases: sync.memberAliases || {},
          trustedCycleStarts: extractTrustedCycleStarts(overview.report)
        })
      : null;
    return {
      enabled: Boolean(sync.enabled && sync.bindCode),
      selfMemberId: cfg.memberId,
      selfAccountId: cfg.accountId || '',
      familyAccountId: sync.familyAccountId || '',
      activeAccountId: overview.activeAccountId || '',
      accountMismatch: Boolean(overview.accountMismatch),
      memberAliases: sync.memberAliases || {},
      bindCodeMasked: maskBindCode(sync.bindCode),
      intervalMin: sync.intervalMin || 15,
      lastPushAtMs: sync.lastPushAtMs || 0,
      lastPullAtMs: sync.lastPullAtMs || 0,
      reports,
      merged,
      summaryText: merged ? formatGroupSummaryText(merged, lang) : ''
    };
  }

  return async function handleAction(method, payload = {}) {
    if (method === 'overview') {
      return collectLocalOverview({ env, home, pluginDataDir: dataDir });
    }
    if (method === 'quota.observe') {
      const appDataDir = getAppDataDir(env, home);
      const powertoolsDir = getPowertoolsDataDir(env, home);
      const scan = scanAllConversationRequests(appDataDir, { minMtimeMs: Date.now() - 10 * 24 * 60 * 60 * 1000 });
      const res = store.observeQuotaGroups(payload?.groups || [], scan.requests, Date.now(), {
        activeAccountId: readActiveAccountId(powertoolsDir),
        accountTimeline: readAccountTimeline(powertoolsDir)
      });
      return { ok: true, ...res };
    }
    if (method === 'settings.update') {
      const config = store.updateConfig(payload || {});
      return {
        ok: true,
        config: {
          ...config,
          sync: {
            enabled: Boolean(config.sync?.enabled),
            bindCodeMasked: maskBindCode(config.sync?.bindCode),
            intervalMin: config.sync?.intervalMin || 15,
            lastPushAtMs: config.sync?.lastPushAtMs || 0,
            lastPullAtMs: config.sync?.lastPullAtMs || 0
          }
        }
      };
    }
    if (method === 'sync.status') {
      return buildSyncPayload(payload || {});
    }
    if (method === 'sync.create') {
      const room = createFamilyRoom({ relayUrl: payload?.relayUrl || '' });
      const intervalMin = payload?.intervalMin != null ? Number(payload.intervalMin) : undefined;
      const powertoolsDir = getPowertoolsDataDir(env, home);
      const familyAccountId = readActiveAccountId(powertoolsDir) || store.getConfig().accountId || '';
      store.clearSyncCache();
      store.updateConfig({
        sync: {
          enabled: true,
          bindCode: room.bindCode,
          familyAccountId,
          ...(Number.isFinite(intervalMin) ? { intervalMin } : {}),
          lastPushedFingerprint: '',
          lastPushAtMs: 0,
          lastPullAtMs: 0,
          removedMembers: {},
          memberAliases: {}
        }
      });
      const overview = collectLocalOverview({
        env,
        home,
        pluginDataDir: dataDir,
        ...(familyAccountId ? { targetAccountId: familyAccountId } : {})
      });
      store.writeSyncCache({ updatedAtMs: Date.now(), reports: [overview.report] });
      // 新建房间无需阻塞等待网络：立即返回绑定码，首次加密上传在后台异步完成
      void syncFamilyRoom({
        bindCode: room.bindCode,
        overview,
        store,
        fetchImpl,
        forcePush: true,
        pushOnly: true
      }).catch(() => {});
      return {
        ...buildSyncPayload({ ...(payload || {}), overview }),
        bindCode: room.bindCode
      };
    }
    if (method === 'sync.join') {
      const decoded = decodeBindCode(payload?.bindCode || '');
      const intervalMin = payload?.intervalMin != null ? Number(payload.intervalMin) : undefined;
      const powertoolsDir = getPowertoolsDataDir(env, home);
      const familyAccountId = readActiveAccountId(powertoolsDir) || store.getConfig().accountId || '';
      store.clearSyncCache();
      store.updateConfig({
        sync: {
          enabled: true,
          bindCode: decoded.bindCode,
          familyAccountId,
          ...(Number.isFinite(intervalMin) ? { intervalMin } : {}),
          lastPushedFingerprint: '',
          lastPushAtMs: 0,
          lastPullAtMs: 0,
          removedMembers: {},
          memberAliases: {}
        }
      });
      const overview = collectLocalOverview({
        env,
        home,
        pluginDataDir: dataDir,
        ...(familyAccountId ? { targetAccountId: familyAccountId } : {})
      });
      await syncFamilyRoom({
        bindCode: decoded.bindCode,
        overview,
        store,
        fetchImpl,
        forcePush: true
      });
      return buildSyncPayload({ ...(payload || {}), overview });
    }
    if (method === 'sync.update') {
      const intervalMin = Number(payload?.intervalMin);
      if (!Number.isFinite(intervalMin) || intervalMin < 1 || intervalMin > 1440) {
        throw new Error('同步间隔必须在 1~1440 分钟之间');
      }
      store.updateConfig({ sync: { intervalMin } });
      return buildSyncPayload(payload || {});
    }
    if (method === 'sync.now') {
      const cfg = store.getConfig();
      if (!cfg.sync?.enabled || !cfg.sync?.bindCode) {
        throw new Error('尚未绑定家庭组');
      }
      const overview = collectLocalOverview({
        env,
        home,
        pluginDataDir: dataDir,
        ...(cfg.sync?.familyAccountId ? { targetAccountId: cfg.sync.familyAccountId } : {})
      });
      const res = await syncFamilyRoom({
        bindCode: cfg.sync.bindCode,
        overview,
        store,
        fetchImpl,
        forcePush: payload?.forcePush !== false
      });
      return {
        ...buildSyncPayload({ ...(payload || {}), overview }),
        pushed: res.pushed,
        pulledCount: res.pulledCount
      };
    }
    if (method === 'sync.leave') {
      store.clearSyncCache();
      store.updateConfig({
        sync: {
          enabled: false,
          bindCode: '',
          familyAccountId: '',
          lastPushedFingerprint: '',
          lastPushAtMs: 0,
          lastPullAtMs: 0,
          removedMembers: {},
          memberAliases: {}
        }
      });
      return buildSyncPayload(payload || {});
    }
    if (method === 'sync.removeMember') {
      const cfg = store.getConfig();
      const lang = normalizeLanguage(payload?.language || cfg.language);
      const rawIds = Array.isArray(payload?.memberIds) && payload.memberIds.length > 0
        ? payload.memberIds
        : [payload?.memberId];
      const targetIds = [...new Set(rawIds.map(id => String(id || '').trim()).filter(Boolean))];
      if (targetIds.length === 0) {
        throw new Error(lang === 'en' ? 'Member ID is required' : '请指定要移除的成员 ID');
      }
      if (targetIds.includes(cfg.memberId)) {
        throw new Error(
          lang === 'en'
            ? 'Cannot remove current device; click Leave instead'
            : '不能移除当前设备，如需退出请点击退出'
        );
      }
      const nextRemoved = { ...(cfg.sync?.removedMembers || {}) };
      const nextAliases = { ...(cfg.sync?.memberAliases || {}) };
      const nowMs = Date.now();
      for (const id of targetIds) {
        store.removeMemberFromSyncCache(id);
        nextRemoved[id] = nowMs;
        delete nextAliases[id];
      }
      for (const [src, dst] of Object.entries(nextAliases)) {
        if (targetIds.includes(dst)) delete nextAliases[src];
      }
      store.updateConfig({
        sync: {
          removedMembers: nextRemoved,
          memberAliases: nextAliases
        }
      });
      return buildSyncPayload(payload || {});
    }
    if (method === 'sync.mergeMember') {
      const cfg = store.getConfig();
      const lang = normalizeLanguage(payload?.language || cfg.language);
      const sourceMemberId = String(payload?.sourceMemberId || '').trim();
      const targetMemberId = String(payload?.targetMemberId || '').trim();
      if (!sourceMemberId || !targetMemberId || sourceMemberId === targetMemberId) {
        throw new Error(lang === 'en' ? 'Invalid member IDs to merge' : '请选择两个不同的成员 ID 进行合并');
      }
      const nextAliases = { ...(cfg.sync?.memberAliases || {}) };
      let cur = targetMemberId;
      const seen = new Set([sourceMemberId]);
      while (nextAliases[cur]) {
        if (seen.has(nextAliases[cur])) {
          throw new Error(lang === 'en' ? 'Circular member merge detected' : '检测到循环合并，请先拆分后重试');
        }
        seen.add(nextAliases[cur]);
        cur = nextAliases[cur];
      }
      nextAliases[sourceMemberId] = cur;
      store.updateConfig({ sync: { memberAliases: nextAliases } });
      return buildSyncPayload(payload || {});
    }
    if (method === 'sync.unmergeMember') {
      const cfg = store.getConfig();
      const memberId = String(payload?.memberId || '').trim();
      if (!memberId) {
        throw new Error(normalizeLanguage(payload?.language || cfg.language) === 'en' ? 'Member ID is required' : '请指定要拆分的成员 ID');
      }
      const nextAliases = { ...(cfg.sync?.memberAliases || {}) };
      delete nextAliases[memberId];
      for (const [src, dst] of Object.entries(nextAliases)) {
        if (dst === memberId) delete nextAliases[src];
      }
      store.updateConfig({ sync: { memberAliases: nextAliases } });
      return buildSyncPayload(payload || {});
    }
    if (method === 'sync.getBindCode') {
      const cfg = store.getConfig();
      const bindCode = cfg.sync?.bindCode || '';
      const lang = normalizeLanguage(payload?.language || cfg.language);
      return {
        bindCode,
        invitePrompt: bindCode
          ? buildInvitePrompt({ bindCode, intervalMin: cfg.sync?.intervalMin || 15, language: lang })
          : ''
      };
    }
    if (method === 'sync.getInvitePrompt') {
      const cfg = store.getConfig();
      const bindCode = cfg.sync?.bindCode || '';
      const lang = normalizeLanguage(payload?.language || cfg.language);
      if (!bindCode) {
        throw new Error(lang === 'en' ? 'Not bound to a family group yet' : '尚未绑定家庭组');
      }
      return {
        bindCode,
        invitePrompt: buildInvitePrompt({
          bindCode,
          intervalMin: cfg.sync?.intervalMin || 15,
          language: lang
        })
      };
    }
    if (method === 'archives.list') {
      return buildHistoryPayload({ store, env, home, dataDir, payload });
    }
    if (method === 'archives.save') {
      const record = store.saveArchive(payload || {});
      return { ok: true, record };
    }
    if (method === 'archives.delete') {
      const ok = store.deleteArchive(payload?.id);
      return { ok };
    }
    if (method === 'update.check') {
      if (!payload?.force && lastUpdateCheck && (Date.now() - lastUpdateCheck.checkedAtMs) < UPDATE_CHECK_TTL_MS) {
        return lastUpdateCheck;
      }
      const res = await checkForUpdate({ fetchImpl });
      lastUpdateCheck = res;
      return res;
    }
    if (method === 'update.apply') {
      const res = await performSelfUpdate({ fetchImpl });
      lastUpdateCheck = {
        currentVersion: res.toVersion,
        latestVersion: res.toVersion,
        hasUpdate: false,
        repoUrl: lastUpdateCheck?.repoUrl || '',
        checkedAtMs: Date.now()
      };
      if (typeof onSelfUpdated === 'function') {
        const reloadTimer = setTimeout(() => {
          try { onSelfUpdated(); } catch {}
        }, 300);
        reloadTimer.unref?.();
        return { ...res, hotReloading: true };
      }
      return res;
    }
    throw new Error(`未知操作: ${method}`);
  };
}

function connectCdp(wsUrl) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(wsUrl);
    const pending = new Map();
    const listeners = new Set();
    let seq = 0;
    const timeout = setTimeout(() => {
      try { socket.close(); } catch {}
      reject(new Error('CDP 连接超时'));
    }, 4000);

    const rejectAll = () => {
      for (const p of pending.values()) {
        clearTimeout(p.timer);
        p.reject(new Error('CDP 已断开'));
      }
      pending.clear();
    };

    socket.addEventListener('error', () => {
      clearTimeout(timeout);
      reject(new Error('CDP 连接失败'));
    });
    socket.addEventListener('close', rejectAll);
    socket.addEventListener('message', event => {
      let msg;
      try { msg = JSON.parse(event.data); } catch { return; }
      const p = pending.get(msg.id);
      if (p) {
        clearTimeout(p.timer);
        pending.delete(msg.id);
        if (msg.error) p.reject(new Error(msg.error.message));
        else p.resolve(msg.result);
      } else {
        for (const fn of listeners) fn(msg);
      }
    });
    socket.addEventListener('open', () => {
      clearTimeout(timeout);
      resolve({
        socket,
        onEvent: fn => listeners.add(fn),
        send(method, params = {}) {
          if (socket.readyState !== WebSocket.OPEN) {
            return Promise.reject(new Error('CDP 未连接'));
          }
          return new Promise((res, rej) => {
            const id = ++seq;
            const timer = setTimeout(() => {
              pending.delete(id);
              rej(new Error(`${method} 超时`));
            }, 8000);
            pending.set(id, { resolve: res, reject: rej, timer });
            socket.send(JSON.stringify({ id, method, params }));
          });
        }
      });
    });
  });
}

/**
 * 启动顶栏 CDP 注入守护：自动发现 Antigravity 窗口并在顶栏最左侧注入家庭周额度徽章
 */
export function startTitlebarIntegration({
  env = process.env,
  home = homedir(),
  platform = process.platform,
  portFile = '',
  version = '0.1.0',
  onLog = () => {},
  onSelfUpdated = null
} = {}) {
  const activePortFile = getDevToolsPortFile({ portFile, env, home, platform });
  const handleAction = createHostActionHandler({ env, home, onSelfUpdated });
  const clients = new Map();
  let stopped = false;
  let scanning = false;

  async function attach(target) {
    const client = await connectCdp(target.webSocketDebuggerUrl);
    clients.set(target.id, client);
    client.socket.addEventListener('close', () => {
      if (clients.get(target.id) === client) clients.delete(target.id);
    });

    await client.send('Runtime.enable');
    await client.send('Page.enable');
    await client.send('Runtime.addBinding', { name: '__agyFamilyQuotaHost' });

    client.onEvent(async msg => {
      if (msg.method !== 'Runtime.bindingCalled' || msg.params?.name !== '__agyFamilyQuotaHost') return;
      let req;
      try {
        req = JSON.parse(msg.params.payload || '{}');
      } catch {
        return;
      }
      let reply;
      try {
        const data = await handleAction(req.method, req.payload);
        reply = { ok: true, data };
      } catch (err) {
        reply = { ok: false, error: err.message || '执行失败' };
      }
      const ctxOption = msg.params.executionContextId ? { contextId: msg.params.executionContextId } : {};
      await client.send('Runtime.evaluate', {
        ...ctxOption,
        expression: `globalThis.__agyFamilyQuotaReceive?.(${JSON.stringify(req.id)}, ${JSON.stringify(reply)})`
      }).catch(() => {});
    });

    const source = buildTitlebarClientSource(version);
    const installed = await client.send('Page.addScriptToEvaluateOnNewDocument', { source }).catch(() => null);
    client.scriptId = installed?.identifier || '';
    await client.send('Runtime.evaluate', { expression: source });
    onLog(`[titlebar] 已挂载到窗口: ${target.title || target.url}`);
  }

  async function poll() {
    if (stopped || scanning) return;
    scanning = true;
    try {
      if (!existsSync(activePortFile)) return;
      const [rawPort] = readFileSync(activePortFile, 'utf8').trim().split(/\r?\n/);
      const port = Number(rawPort);
      if (!Number.isInteger(port) || port <= 0) return;

      const list = await fetch(`http://127.0.0.1:${port}/json/list`, {
        signal: AbortSignal.timeout(2500)
      }).then(r => r.json());

      const targets = Array.isArray(list) ? list.filter(isTargetPage) : [];
      const activeIds = new Set(targets.map(t => t.id));

      for (const [id, client] of clients.entries()) {
        if (!activeIds.has(id)) {
          try { client.socket.close(); } catch {}
          clients.delete(id);
        }
      }

      for (const target of targets) {
        if (stopped || clients.has(target.id)) continue;
        try {
          await attach(target);
        } catch {
          // 忽略单个目标暂不可用的异常，等待下一轮重试
        }
      }
    } catch {
      // 端口未就绪或客户端正在重启时静默忽略
    } finally {
      scanning = false;
    }
  }

  void poll();
  const timer = setInterval(() => void poll(), 5000);

  return async function stop() {
    stopped = true;
    clearInterval(timer);
    for (const client of clients.values()) {
      try {
        if (client.scriptId) {
          await client.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: client.scriptId }).catch(() => {});
        }
        await client.send('Runtime.evaluate', { expression: 'globalThis.__agyFamilyQuota?.dispose?.()' }).catch(() => {});
        client.socket.close();
      } catch {}
    }
    clients.clear();
  };
}
