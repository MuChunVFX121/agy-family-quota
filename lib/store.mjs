import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { hostname, userInfo } from 'node:os';
import { join } from 'node:path';
import { getPluginDataDir } from './paths.mjs';
import { normalizeMetric } from './calculator.mjs';
import { normalizeLanguage } from './i18n.mjs';

function defaultMemberName() {
  try {
    const name = userInfo()?.username;
    if (name && name.trim()) return name.trim().slice(0, 24);
  } catch {}
  return hostname()?.slice(0, 24) || '家庭成员';
}

function readJson(filePath, fallback) {
  if (!existsSync(filePath)) return fallback;
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(filePath, data) {
  mkdirSync(join(filePath, '..'), { recursive: true });
  writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
}

function normalizeSyncConfig(rawSync) {
  const s = rawSync && typeof rawSync === 'object' ? rawSync : {};
  const intervalRaw = Number(s.intervalMin);
  const intervalMin = Number.isFinite(intervalRaw)
    ? Math.max(1, Math.min(1440, Math.round(intervalRaw)))
    : 15;
  const bindCode = typeof s.bindCode === 'string' ? s.bindCode.trim() : '';
  return {
    enabled: Boolean(s.enabled && bindCode),
    bindCode,
    intervalMin,
    lastPushedFingerprint: typeof s.lastPushedFingerprint === 'string' ? s.lastPushedFingerprint : '',
    lastPushAtMs: Number.isFinite(Number(s.lastPushAtMs)) ? Number(s.lastPushAtMs) : 0,
    lastPullAtMs: Number.isFinite(Number(s.lastPullAtMs)) ? Number(s.lastPullAtMs) : 0
  };
}

/**
 * 创建本地配置与周报历史存档管理器
 */
export function createFamilyStore(dataDir = getPluginDataDir()) {
  const configPath = join(dataDir, 'config.json');
  const archivesDir = join(dataDir, 'archives');
  const syncCachePath = join(dataDir, 'sync-cache.json');

  function getConfig() {
    const raw = readJson(configPath, null);
    if (raw && typeof raw === 'object' && typeof raw.memberId === 'string' && raw.memberId.trim()) {
      return {
        memberId: raw.memberId.trim(),
        memberName: typeof raw.memberName === 'string' && raw.memberName.trim() ? raw.memberName.trim() : defaultMemberName(),
        defaultMetric: normalizeMetric(raw.defaultMetric),
        defaultPool: typeof raw.defaultPool === 'string' && raw.defaultPool ? raw.defaultPool : 'gemini',
        language: normalizeLanguage(raw.language),
        sync: normalizeSyncConfig(raw.sync)
      };
    }

    const fresh = {
      memberId: randomBytes(4).toString('hex'),
      memberName: defaultMemberName(),
      defaultMetric: 'effective',
      defaultPool: 'gemini',
      language: 'zh-CN',
      sync: normalizeSyncConfig({})
    };
    mkdirSync(dataDir, { recursive: true });
    writeJson(configPath, fresh);
    return fresh;
  }

  function updateConfig(patch = {}) {
    const current = getConfig();
    const nextSync = patch.sync && typeof patch.sync === 'object'
      ? normalizeSyncConfig({ ...current.sync, ...patch.sync })
      : current.sync;
    const next = {
      ...current,
      ...(typeof patch.memberName === 'string' && patch.memberName.trim()
        ? { memberName: patch.memberName.trim().slice(0, 24) }
        : {}),
      ...(patch.defaultMetric ? { defaultMetric: normalizeMetric(patch.defaultMetric) } : {}),
      ...(typeof patch.defaultPool === 'string' && patch.defaultPool.trim()
        ? { defaultPool: patch.defaultPool.trim() }
        : {}),
      ...(patch.language ? { language: normalizeLanguage(patch.language) } : {}),
      sync: nextSync
    };
    writeJson(configPath, next);
    return next;
  }

  function readSyncCache() {
    const raw = readJson(syncCachePath, null);
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.reports)) {
      return { updatedAtMs: 0, reports: [] };
    }
    return {
      updatedAtMs: Number(raw.updatedAtMs) || 0,
      reports: raw.reports
    };
  }

  function writeSyncCache(cache) {
    const safe = {
      updatedAtMs: Number(cache?.updatedAtMs) || Date.now(),
      reports: Array.isArray(cache?.reports) ? cache.reports : []
    };
    writeJson(syncCachePath, safe);
    return safe;
  }

  function clearSyncCache() {
    if (existsSync(syncCachePath)) {
      try { unlinkSync(syncCachePath); } catch {}
    }
  }

  function listArchives() {
    if (!existsSync(archivesDir)) return [];
    let files = [];
    try {
      files = readdirSync(archivesDir).filter(name => name.endsWith('.json'));
    } catch {
      return [];
    }

    const list = [];
    for (const file of files) {
      const arc = readJson(join(archivesDir, file), null);
      if (arc && typeof arc === 'object' && arc.id) {
        list.push(arc);
      }
    }
    return list.sort((a, b) => (b.savedAtMs || 0) - (a.savedAtMs || 0));
  }

  function saveArchive({ weekKey, month, poolKey = 'gemini', overrideRemainingFraction = null, reports = [] }) {
    if (!Array.isArray(reports) || reports.length === 0) {
      throw new Error('没有可归档的成员数据');
    }
    const cleanWeek = String(weekKey || '').replace(/[^0-9A-Za-z_-]/g, '') || new Date().toISOString().slice(0, 10);
    const id = `${cleanWeek}`;
    const record = {
      id,
      weekKey: cleanWeek,
      month: String(month || cleanWeek.slice(0, 7)),
      poolKey,
      overrideRemainingFraction: overrideRemainingFraction != null ? Number(overrideRemainingFraction) : null,
      savedAtMs: Date.now(),
      reports
    };
    mkdirSync(archivesDir, { recursive: true });
    writeJson(join(archivesDir, `${id}.json`), record);
    return record;
  }

  function upsertWeeklySnapshot({ weekKey, reports = [], overrideRemainingFraction = null } = {}) {
    const cleanWeek = String(weekKey || '').replace(/[^0-9A-Za-z_-]/g, '');
    if (!cleanWeek || !Array.isArray(reports) || reports.length === 0) return null;
    const targetPath = join(archivesDir, `${cleanWeek}.json`);
    const existing = readJson(targetPath, null);
    const byMember = new Map();

    for (const r of existing?.reports || []) {
      if (r && r.memberId && r.pools) byMember.set(r.memberId, r);
    }
    for (const r of reports) {
      if (!r || !r.memberId || !r.pools) continue;
      const prev = byMember.get(r.memberId);
      if (!prev || (Number(r.generatedAtMs) || 0) >= (Number(prev.generatedAtMs) || 0)) {
        byMember.set(r.memberId, r);
      }
    }
    const mergedReports = [...byMember.values()];
    if (mergedReports.length === 0) return null;

    const resolvedOverride = overrideRemainingFraction != null
      ? Number(overrideRemainingFraction)
      : (existing?.overrideRemainingFraction ?? null);

    const record = {
      id: cleanWeek,
      weekKey: cleanWeek,
      month: cleanWeek.slice(0, 7),
      poolKey: existing?.poolKey || 'gemini',
      overrideRemainingFraction: resolvedOverride,
      savedAtMs: Date.now(),
      reports: mergedReports
    };
    mkdirSync(archivesDir, { recursive: true });
    writeJson(targetPath, record);
    return record;
  }

  function deleteArchive(id) {
    const cleanId = String(id || '').replace(/[^0-9A-Za-z_-]/g, '');
    if (!cleanId) return false;
    const target = join(archivesDir, `${cleanId}.json`);
    if (!existsSync(target)) return false;
    unlinkSync(target);
    return true;
  }

  return {
    dataDir,
    getConfig,
    updateConfig,
    readSyncCache,
    writeSyncCache,
    clearSyncCache,
    listArchives,
    saveArchive,
    upsertWeeklySnapshot,
    deleteArchive
  };
}
