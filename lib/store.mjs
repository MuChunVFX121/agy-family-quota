import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { hostname, userInfo } from 'node:os';
import { join } from 'node:path';
import { getPluginDataDir } from './paths.mjs';
import { normalizeMetric } from './calculator.mjs';
import { classifyPool } from './conversations.mjs';
import { normalizeLanguage } from './i18n.mjs';
import {
  CUSTOM_START_MIN_OFFSET_MS,
  FIVE_HOURS_MS,
  REFILL_CLUSTER_TOLERANCE_MS,
  WEEKLY_MS,
  filterRequestsByAccount,
  hashAccountEmail,
  inferRefillStartMs,
  isQuotaRefillJump,
  sanitizeCycleResetRecords
} from './powertools-reader.mjs';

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

function normalizeRemovedMembers(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw)) {
    const id = String(k || '').trim();
    const ts = Number(v);
    if (id && Number.isFinite(ts) && ts > 0) {
      out[id] = ts;
    }
  }
  return out;
}

function normalizeMemberAliases(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw)) {
    const src = String(k || '').trim();
    const dst = String(v || '').trim();
    if (src && dst && src !== dst) {
      out[src] = dst;
    }
  }
  return out;
}

function normalizeAccountId(raw) {
  const s = String(raw || '').trim().toLowerCase();
  return /^[0-9a-f]{8,16}$/.test(s) ? s : '';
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
    familyAccountId: normalizeAccountId(s.familyAccountId),
    intervalMin,
    lastPushedFingerprint: typeof s.lastPushedFingerprint === 'string' ? s.lastPushedFingerprint : '',
    lastPushAtMs: Number.isFinite(Number(s.lastPushAtMs)) ? Number(s.lastPushAtMs) : 0,
    lastPullAtMs: Number.isFinite(Number(s.lastPullAtMs)) ? Number(s.lastPullAtMs) : 0,
    removedMembers: normalizeRemovedMembers(s.removedMembers),
    memberAliases: normalizeMemberAliases(s.memberAliases)
  };
}

/**
 * 创建本地配置与周报历史存档管理器
 */
export function createFamilyStore(dataDir = getPluginDataDir()) {
  const configPath = join(dataDir, 'config.json');
  const archivesDir = join(dataDir, 'archives');
  const syncCachePath = join(dataDir, 'sync-cache.json');
  const quotaSamplesPath = join(dataDir, 'quota-samples.json');
  const cycleResetsPath = join(dataDir, 'cycle-resets.json');

  function readCycleResets() {
    const raw = readJson(cycleResetsPath, []);
    if (!Array.isArray(raw)) return [];
    const cleaned = sanitizeCycleResetRecords(raw);
    if (cleaned.length < raw.length) {
      try {
        writeJson(cycleResetsPath, cleaned);
      } catch {}
    }
    return cleaned;
  }

  function recordCycleReset(entry = {}, now = Date.now()) {
    const poolKey = String(entry.poolKey || '').trim().toLowerCase();
    const resetTimeMs = Number(entry.resetTimeMs);
    const refillStartMs = Number(entry.refillStartMs);
    if (!poolKey || !Number.isFinite(resetTimeMs) || !Number.isFinite(refillStartMs)) {
      return { changed: false, records: readCycleResets() };
    }
    const defaultStart = resetTimeMs - WEEKLY_MS;
    if (refillStartMs <= defaultStart + CUSTOM_START_MIN_OFFSET_MS || refillStartMs >= resetTimeMs) {
      return { changed: false, records: readCycleResets() };
    }

    const accountId = normalizeAccountId(entry.accountId);
    const detectedAtMs = Number.isFinite(Number(entry.detectedAtMs)) ? Number(entry.detectedAtMs) : now;
    const baselineAtMs = Number.isFinite(Number(entry.baselineAtMs)) ? Number(entry.baselineAtMs) : null;
    const prevFraction = typeof entry.prevFraction === 'number' && Number.isFinite(entry.prevFraction)
      ? Math.max(0, Math.min(1, entry.prevFraction))
      : null;
    const refillFraction = typeof entry.refillFraction === 'number' && Number.isFinite(entry.refillFraction)
      ? Math.max(0, Math.min(1, entry.refillFraction))
      : null;
    const source = String(entry.source || 'detected');

    const records = readCycleResets().filter(r => r.resetTimeMs > now - WEEKLY_MS);
    const samePoolReset = records.filter(r =>
      r.poolKey === poolKey
      && Math.abs(r.resetTimeMs - resetTimeMs) < 120_000
      && ((r.accountId || '') === accountId || (!r.accountId && accountId) || (r.accountId && !accountId))
    );

    // 防呆去重：旧波次低点（baselineAtMs）与已有记录相同，或早于已有重置起点，绝不重复新增假波次
    if (baselineAtMs != null && samePoolReset.length > 0) {
      const staleBaseline = samePoolReset.some(r =>
        (Number.isFinite(r.baselineAtMs) && Math.abs(r.baselineAtMs - baselineAtMs) < 60_000)
        || baselineAtMs <= r.refillStartMs + 60_000
      );
      if (staleBaseline) {
        return { changed: false, records };
      }
    }

    const hit = samePoolReset.find(r =>
      Math.abs(r.refillStartMs - refillStartMs) <= REFILL_CLUSTER_TOLERANCE_MS
      || (
        source !== 'native_jump'
        && detectedAtMs <= (Number(r.detectedAtMs) || 0) + REFILL_CLUSTER_TOLERANCE_MS
        && refillStartMs <= r.refillStartMs + REFILL_CLUSTER_TOLERANCE_MS
      )
    );

    let changed = false;
    if (hit) {
      const nextStart = Math.min(hit.refillStartMs, refillStartMs);
      const nextAcct = hit.accountId || accountId;
      if (
        nextStart < hit.refillStartMs
        || nextAcct !== (hit.accountId || '')
        || (baselineAtMs != null && hit.baselineAtMs == null)
        || (prevFraction != null && hit.prevFraction == null)
        || (refillFraction != null && hit.refillFraction == null)
      ) {
        hit.refillStartMs = nextStart;
        hit.accountId = nextAcct;
        hit.detectedAtMs = Math.max(Number(hit.detectedAtMs) || 0, detectedAtMs);
        if (baselineAtMs != null && hit.baselineAtMs == null) hit.baselineAtMs = baselineAtMs;
        if (prevFraction != null && hit.prevFraction == null) hit.prevFraction = prevFraction;
        if (refillFraction != null && hit.refillFraction == null) hit.refillFraction = refillFraction;
        if (refillFraction != null && hit.latestLowFraction == null) {
          hit.latestLowFraction = refillFraction;
          hit.latestLowAtMs = detectedAtMs;
        }
        changed = true;
      }
    } else {
      records.push({
        accountId,
        poolKey,
        resetTimeMs,
        refillStartMs,
        detectedAtMs,
        baselineAtMs,
        prevFraction,
        refillFraction,
        latestLowFraction: refillFraction,
        latestLowAtMs: refillFraction != null ? detectedAtMs : null,
        source
      });
      changed = true;
    }

    if (changed) {
      records.sort((a, b) => a.refillStartMs - b.refillStartMs);
      writeJson(cycleResetsPath, records.slice(-64));
    }
    return { changed, records };
  }

  function updateCycleResetLow({ accountId = '', poolKey = '', resetTimeMs, fraction, atMs } = {}) {
    const cleanPool = String(poolKey || '').trim().toLowerCase();
    const rst = Number(resetTimeMs);
    const frac = Number(fraction);
    const ts = Number(atMs);
    if (!cleanPool || !Number.isFinite(rst) || !Number.isFinite(frac) || !Number.isFinite(ts)) {
      return false;
    }
    const cleanAcct = normalizeAccountId(accountId);
    const records = readCycleResets();
    const matches = records
      .filter(r =>
        r.poolKey === cleanPool
        && Math.abs(r.resetTimeMs - rst) < 120_000
        && (!cleanAcct || !r.accountId || r.accountId === cleanAcct)
      )
      .sort((a, b) => a.refillStartMs - b.refillStartMs);
    if (matches.length === 0) return false;
    const latest = matches[matches.length - 1];
    if (ts < latest.refillStartMs) return false;
    const clamped = Math.max(0, Math.min(1, frac));
    if (
      typeof latest.latestLowFraction === 'number'
      && Number.isFinite(latest.latestLowFraction)
      && clamped >= latest.latestLowFraction - 0.002
    ) {
      return false;
    }
    latest.latestLowFraction = clamped;
    latest.latestLowAtMs = ts;
    writeJson(cycleResetsPath, records);
    return true;
  }

  function getConfig() {
    const raw = readJson(configPath, null);
    if (raw && typeof raw === 'object' && typeof raw.memberId === 'string' && raw.memberId.trim()) {
      return {
        memberId: raw.memberId.trim(),
        memberName: typeof raw.memberName === 'string' && raw.memberName.trim() ? raw.memberName.trim() : defaultMemberName(),
        accountId: normalizeAccountId(raw.accountId),
        defaultMetric: normalizeMetric(raw.defaultMetric),
        defaultPool: typeof raw.defaultPool === 'string' && raw.defaultPool ? raw.defaultPool : 'gemini',
        language: normalizeLanguage(raw.language),
        sync: normalizeSyncConfig(raw.sync)
      };
    }

    const fresh = {
      memberId: randomBytes(4).toString('hex'),
      memberName: defaultMemberName(),
      accountId: '',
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
      ? normalizeSyncConfig({
          ...current.sync,
          ...patch.sync,
          removedMembers: patch.sync.removedMembers !== undefined
            ? patch.sync.removedMembers
            : current.sync.removedMembers,
          memberAliases: patch.sync.memberAliases !== undefined
            ? patch.sync.memberAliases
            : current.sync.memberAliases
        })
      : current.sync;
    const next = {
      ...current,
      ...(typeof patch.memberName === 'string' && patch.memberName.trim()
        ? { memberName: patch.memberName.trim().slice(0, 24) }
        : {}),
      ...(patch.accountId !== undefined ? { accountId: normalizeAccountId(patch.accountId) } : {}),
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

  function removeMemberFromSyncCache(memberId) {
    const targetId = String(memberId || '').trim();
    if (!targetId) return false;
    const cached = readSyncCache();
    const filtered = cached.reports.filter(r => r && r.memberId !== targetId);
    if (filtered.length === cached.reports.length) return false;
    writeSyncCache({ updatedAtMs: Date.now(), reports: filtered });
    return true;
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

  function isReasonableTs(ts, maxAllowedMs) {
    const n = Number(ts);
    return Number.isFinite(n)
      && n > 0
      && n <= maxAllowedMs
      && !Number.isNaN(new Date(n).getTime());
  }

  function upsertWeeklySnapshot({ weekKey, reports = [], overrideRemainingFraction = null, now = null } = {}) {
    const cleanWeek = String(weekKey || '').replace(/[^0-9A-Za-z_-]/g, '');
    if (!cleanWeek || !Array.isArray(reports) || reports.length === 0) return null;
    const targetPath = join(archivesDir, `${cleanWeek}.json`);
    const existing = readJson(targetPath, null);
    const byMember = new Map();
    const maxAllowedMs = Number.isFinite(Number(now))
      ? Number(now) + 24 * 60 * 60 * 1000
      : Date.now() + 365 * 24 * 60 * 60 * 1000;

    for (const r of existing?.reports || []) {
      if (!r || !r.memberId || !r.pools) continue;
      if (!isReasonableTs(r.generatedAtMs, maxAllowedMs)) continue;
      byMember.set(r.memberId, r);
    }
    for (const r of reports) {
      if (!r || !r.memberId || !r.pools) continue;
      if (!isReasonableTs(r.generatedAtMs, maxAllowedMs)) continue;
      const prev = byMember.get(r.memberId);
      if (!prev) {
        byMember.set(r.memberId, r);
      } else if ((Number(r.generatedAtMs) || 0) >= (Number(prev.generatedAtMs) || 0)) {
        byMember.set(r.memberId, {
          ...prev,
          ...r,
          pools: { ...(prev.pools || {}), ...(r.pools || {}) }
        });
      } else {
        byMember.set(r.memberId, {
          ...prev,
          pools: { ...(r.pools || {}), ...(prev.pools || {}) }
        });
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

  /**
   * 持久化本机从 Antigravity 原生界面服务读取到的 7d/5h 剩余额度（按匿名账号哈希隔离，不含任何邮箱字段）
   */
  function observeQuotaGroups(
    groups = [],
    requests = [],
    now = Date.now(),
    { activeAccountId = '', accountTimeline = [] } = {}
  ) {
    if (!Array.isArray(groups) || groups.length === 0) {
      return { observedCount: 0, samples: 0 };
    }
    const rawHistory = readJson(quotaSamplesPath, []);
    let history = Array.isArray(rawHistory)
      ? rawHistory.filter(s => s && typeof s.id === 'string' && Number.isFinite(s.resetTimeMs))
      : [];

    const fallbackAcctId = normalizeAccountId(activeAccountId);
    let observedCount = 0;
    let detectedAccountId = '';
    for (const group of groups.slice(0, 16)) {
      const displayName = String(group?.displayName || '');
      for (const bucket of group?.buckets || []) {
        const rawFrac = bucket?.remainingFraction;
        if (typeof rawFrac !== 'number' || !Number.isFinite(rawFrac)) continue;
        const fraction = Math.max(0, Math.min(1, rawFrac));
        const rawBucketId = String(bucket?.bucketId || '').trim();
        const sepIdx = rawBucketId.indexOf('::');
        const bucketAcctId = sepIdx > 0 ? hashAccountEmail(rawBucketId.slice(0, sepIdx)) : '';
        if (bucketAcctId && !detectedAccountId) {
          detectedAccountId = bucketAcctId;
        }
        const effectiveAcctId = bucketAcctId || fallbackAcctId;
        const rawWithoutScope = sepIdx >= 0
          ? rawBucketId.slice(sepIdx + 2).trim()
          : rawBucketId;
        const isWeekly = bucket?.window === 'weekly' || /weekly/i.test(rawWithoutScope);
        const windowMs = isWeekly ? WEEKLY_MS : FIVE_HOURS_MS;

        let normalizedId = rawWithoutScope.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '');
        if (!normalizedId || (!/weekly/i.test(normalizedId) && !/5h/i.test(normalizedId))) {
          const hint = `${rawWithoutScope} ${displayName}`;
          const poolPrefix = /argon/i.test(hint)
            ? 'argon'
            : (/3p|claude|gpt|anthropic|openai/i.test(hint) ? '3p' : (/gemini/i.test(hint) ? 'gemini' : 'weekly'));
          normalizedId = `${poolPrefix}-${isWeekly ? 'weekly' : '5h'}`;
        }
        const storageId = effectiveAcctId ? `${effectiveAcctId}::${normalizedId}` : normalizedId;

        const resetTimeMs = Number.isFinite(bucket?.resetTimeMs) && bucket.resetTimeMs > 0
          ? Number(bucket.resetTimeMs)
          : (now + windowMs);
        const targetPool = /argon/i.test(normalizedId)
          ? 'argon'
          : (/3p|claude|gpt/i.test(normalizedId) ? '3p' : 'gemini');

        const scopedRequests = effectiveAcctId && Array.isArray(accountTimeline) && accountTimeline.length > 0
          ? filterRequestsByAccount(requests, accountTimeline, effectiveAcctId)
          : requests;

        const idx = history.findIndex(s =>
          s.id === storageId && (s.resetTimeMs === resetTimeMs || Math.abs(s.resetTimeMs - resetTimeMs) < 120_000)
        );
        const existing = idx >= 0 ? history[idx] : null;
        const prevCps = Array.isArray(existing?.checkpoints)
          ? existing.checkpoints.filter(cp => cp && Number.isFinite(cp.atMs) && Number.isFinite(cp.fraction))
          : [];
        const lastCp = prevCps[prevCps.length - 1];

        let cycleStartMs = resetTimeMs - windowMs;
        let isRefillJump = false;
        if (isWeekly) {
          const matchingResets = readCycleResets()
            .filter(r =>
              r.poolKey === targetPool
              && Math.abs(r.resetTimeMs - resetTimeMs) < 120_000
              && (!effectiveAcctId || !r.accountId || r.accountId === effectiveAcctId)
            )
            .sort((a, b) => a.refillStartMs - b.refillStartMs);
          const latestReset = matchingResets.length > 0 ? matchingResets[matchingResets.length - 1] : null;
          let baseFrac = null;
          let baseAtMs = null;
          if (latestReset) {
            if (lastCp && lastCp.atMs > latestReset.refillStartMs + 60_000) {
              baseFrac = lastCp.fraction;
              baseAtMs = lastCp.atMs;
            } else if (
              typeof latestReset.latestLowFraction === 'number'
              && Number.isFinite(latestReset.latestLowFraction)
              && Number.isFinite(latestReset.latestLowAtMs)
              && now > latestReset.latestLowAtMs
            ) {
              baseFrac = latestReset.latestLowFraction;
              baseAtMs = latestReset.latestLowAtMs;
            }
          } else if (lastCp && now > lastCp.atMs) {
            baseFrac = lastCp.fraction;
            baseAtMs = lastCp.atMs;
          }

          if (baseFrac != null && isQuotaRefillJump(baseFrac, fraction)) {
            const refillStartMs = inferRefillStartMs({
              lastLowAtMs: baseAtMs,
              observedAtMs: now,
              refillFraction: fraction,
              requests: scopedRequests,
              poolKey: targetPool
            }) || now;
            recordCycleReset({
              accountId: effectiveAcctId,
              poolKey: targetPool,
              resetTimeMs,
              refillStartMs,
              detectedAtMs: now,
              baselineAtMs: baseAtMs,
              prevFraction: baseFrac,
              refillFraction: fraction,
              source: 'native_jump'
            }, now);
            cycleStartMs = refillStartMs;
            isRefillJump = true;
          } else if (latestReset) {
            cycleStartMs = latestReset.refillStartMs;
            updateCycleResetLow({
              accountId: effectiveAcctId,
              poolKey: targetPool,
              resetTimeMs,
              fraction,
              atMs: now
            });
          }
        }

        let observedTokens = 0;
        let observedRequests = 0;
        for (const req of scopedRequests) {
          const billedAt = Number.isFinite(req?.billedAtMs) ? req.billedAtMs : req?.timestampMs;
          if (!Number.isFinite(billedAt) || billedAt < cycleStartMs || billedAt > now) continue;
          if (classifyPool(req.model, ['gemini', '3p', 'argon']) !== targetPool) continue;
          observedTokens += (Number(req.inputTokens) || 0)
            + (Number(req.cacheReadTokens) || 0)
            + (Number(req.outputTokens) || 0);
          observedRequests += 1;
        }

        const nextCps = isRefillJump ? [] : prevCps.slice();
        const cp = { atMs: now, fraction, observedTokens, observedRequests };

        if (
          isRefillJump
          || !lastCp
          || Math.abs(lastCp.fraction - fraction) >= 0.002
          || observedRequests > (lastCp.observedRequests || 0)
        ) {
          nextCps.push(cp);
        }

        const record = {
          id: storageId,
          resetTimeMs,
          active: true,
          lastAt: now,
          checkpoints: nextCps.slice(-16)
        };
        if (idx >= 0) history[idx] = record;
        else history.push(record);
        observedCount += 1;
      }
    }

    history = history.filter(s => s.resetTimeMs > now - WEEKLY_MS).slice(-64);
    writeJson(quotaSamplesPath, history);
    const resolvedDetected = detectedAccountId || fallbackAcctId;
    if (resolvedDetected && getConfig().accountId !== resolvedDetected) {
      updateConfig({ accountId: resolvedDetected });
    }
    return { observedCount, samples: history.length, accountId: resolvedDetected };
  }

  return {
    dataDir,
    getConfig,
    updateConfig,
    readSyncCache,
    writeSyncCache,
    clearSyncCache,
    removeMemberFromSyncCache,
    listArchives,
    saveArchive,
    upsertWeeklySnapshot,
    deleteArchive,
    readCycleResets,
    recordCycleReset,
    updateCycleResetLow,
    observeQuotaGroups
  };
}
