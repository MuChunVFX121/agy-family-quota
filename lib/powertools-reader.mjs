import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { classifyPool } from './conversations.mjs';

export const WEEKLY_MS = 7 * 24 * 60 * 60 * 1000;
export const FIVE_HOURS_MS = 5 * 60 * 60 * 1000;
export const CUSTOM_START_MIN_OFFSET_MS = 10 * 60 * 1000;
export const REFILL_CLUSTER_TOLERANCE_MS = 2 * 3600 * 1000;
const RESET_MATCH_TOLERANCE_MS = 120_000;

/**
 * 判断同一 resetTimeMs 下的剩余比例是否发生「无改时回满重置」跳升（带防抖）
 */
export function isQuotaRefillJump(prevFraction, nextFraction) {
  if (typeof prevFraction !== 'number' || typeof nextFraction !== 'number') return false;
  if (!Number.isFinite(prevFraction) || !Number.isFinite(nextFraction)) return false;
  const delta = nextFraction - prevFraction;
  return (delta >= 0.15) || (delta >= 0.08 && nextFraction >= 0.95);
}

/**
 * 在 [上次低点时间, 重置观测时间] 之间按请求空闲间隙反推新一波重置起点
 */
export function inferRefillStartMs({
  lastLowAtMs,
  observedAtMs,
  refillFraction,
  requests = [],
  poolKey = 'gemini',
  availablePoolKeys = ['gemini', '3p', 'argon']
} = {}) {
  const obs = Number(observedAtMs);
  if (!Number.isFinite(obs) || obs <= 0) return null;
  if (typeof refillFraction === 'number' && Number.isFinite(refillFraction) && refillFraction >= 0.999) {
    return obs;
  }
  const low = Number(lastLowAtMs);
  if (!Number.isFinite(low) || low <= 0 || low >= obs) {
    return obs;
  }
  const inGap = [];
  for (const req of Array.isArray(requests) ? requests : []) {
    const ts = Number.isFinite(req?.billedAtMs) ? req.billedAtMs : req?.timestampMs;
    if (!Number.isFinite(ts) || ts <= low || ts > obs) continue;
    if (classifyPool(req.model, availablePoolKeys) !== poolKey) continue;
    inGap.push(ts);
  }
  if (inGap.length === 0) return obs;
  inGap.sort((a, b) => a - b);

  let maxGap = inGap[0] - low;
  let afterGapTs = inGap[0];
  for (let i = 1; i < inGap.length; i++) {
    const gap = inGap[i] - inGap[i - 1];
    if (gap > maxGap) {
      maxGap = gap;
      afterGapTs = inGap[i];
    }
  }
  if (maxGap >= 30 * 60 * 1000) {
    return Math.max(low + 1, afterGapTs - 1000);
  }
  if (inGap[0] - low >= 5 * 60 * 1000) {
    return Math.max(low + 1, inGap[0] - 1000);
  }
  return obs;
}

/**
 * 自动清洗同周期伪多波次重置记录（剔除无回满数值证据的伪 sync 记录与 v0.7.5 同基线僵尸误判记录）
 */
export function sanitizeCycleResetRecords(records = []) {
  if (!Array.isArray(records) || records.length === 0) return [];
  const valid = records.filter(item =>
    item
    && typeof item.poolKey === 'string'
    && Number.isFinite(item.resetTimeMs)
    && Number.isFinite(item.refillStartMs)
    && item.refillStartMs > item.resetTimeMs - WEEKLY_MS + CUSTOM_START_MIN_OFFSET_MS
    && item.refillStartMs < item.resetTimeMs
  );
  if (valid.length <= 1) return valid;

  const groups = new Map();
  for (const r of valid) {
    const key = `${String(r.accountId || '').toLowerCase()}|${r.poolKey}|${Math.round(r.resetTimeMs / 120_000)}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  }

  const cleaned = [];
  for (const list of groups.values()) {
    list.sort((a, b) => a.refillStartMs - b.refillStartMs);
    const kept = [];
    for (const r of list) {
      if (kept.length === 0) {
        kept.push(r);
        continue;
      }
      // 伪 sync 传染记录：同周期第 2+ 波无完整回满证据、无 baselineAtMs、或早于前一波低点时间（时间因果悖论），一律剔除
      const prev = kept[kept.length - 1];
      if (r.source === 'sync') {
        if (r.refillFraction == null || r.prevFraction == null || r.baselineAtMs == null) {
          continue;
        }
        if (Number.isFinite(prev?.latestLowAtMs) && r.refillStartMs <= prev.latestLowAtMs) {
          continue;
        }
      }
      // v0.7.5 僵尸 checkpoint 误判记录：无 baselineAtMs 且与前面已保留记录的 prevFraction 几乎完全一致
      const dupZombiePrev = r.baselineAtMs == null
        && typeof r.prevFraction === 'number'
        && Number.isFinite(r.prevFraction)
        && kept.some(k =>
          typeof k.prevFraction === 'number'
          && Number.isFinite(k.prevFraction)
          && Math.abs(k.prevFraction - r.prevFraction) < 0.001
        );
      if (dupZombiePrev) {
        continue;
      }
      kept.push(r);
    }
    cleaned.push(...kept);
  }
  return cleaned.sort((a, b) => a.refillStartMs - b.refillStartMs);
}

/**
 * 只读读取本插件持久化的同周期无改时重置锚点记录（自动清洗伪记录）
 */
export function readCycleResetsFile(pluginDataDir) {
  if (!pluginDataDir) return [];
  const raw = readJsonSafe(join(pluginDataDir, 'cycle-resets.json'));
  if (!Array.isArray(raw)) return [];
  return sanitizeCycleResetRecords(raw);
}

/**
 * 将账号邮箱单向哈希为 8 位十六进制匿名账号标识（不可逆，绝不保留或传输邮箱明文）
 */
export function hashAccountEmail(email = '') {
  const clean = String(email || '').trim().toLowerCase();
  if (!clean) return '';
  return createHash('sha256').update(`agyfq:${clean}`).digest('hex').slice(0, 8);
}

/**
 * 读取 agy-powertools 的账号切换时间线（按时间升序，仅保留匿名哈希标识，不向外暴露邮箱明文）
 */
export function readAccountTimeline(powertoolsDataDir) {
  if (!powertoolsDataDir) return [];
  const rawTimeline = readJsonSafe(join(powertoolsDataDir, 'account-timeline.json'));
  if (!Array.isArray(rawTimeline) || rawTimeline.length === 0) return [];
  return rawTimeline
    .filter(item => item && typeof item.email === 'string' && item.email.trim())
    .map(item => ({
      sinceMs: Number(item.sinceMs) || 0,
      accountId: hashAccountEmail(item.email)
    }))
    .filter(item => item.accountId)
    .sort((a, b) => a.sinceMs - b.sinceMs);
}

/**
 * 根据时间线解析指定时间戳对应的本机活跃账号哈希标识
 */
export function resolveAccountIdAtTime(timeline = [], timestampMs) {
  if (!Array.isArray(timeline) || timeline.length === 0 || !Number.isFinite(timestampMs)) {
    return '';
  }
  let matched = '';
  for (const item of timeline) {
    if ((Number(item?.sinceMs) || 0) <= timestampMs) {
      matched = item.accountId || '';
    } else {
      break;
    }
  }
  return matched;
}

/**
 * 按账号时间线过滤请求事件，仅保留归属于目标账号的请求（无时间线数据时保持原样兼容）
 */
export function filterRequestsByAccount(requests = [], timeline = [], targetAccountId = '') {
  const cleanTarget = String(targetAccountId || '').trim().toLowerCase();
  if (!cleanTarget || !Array.isArray(timeline) || timeline.length === 0) {
    return requests;
  }
  return requests.filter(req => {
    const ts = Number.isFinite(req?.billedAtMs) ? req.billedAtMs : req?.timestampMs;
    if (!Number.isFinite(ts)) return false;
    const owner = resolveAccountIdAtTime(timeline, ts);
    return !owner || owner === cleanTarget;
  });
}

/**
 * 读取当前本机活跃账号的匿名哈希标识（只读读取 agy-powertools 记录，无邮箱明文流出）
 */
export function readActiveAccountId(powertoolsDataDir) {
  if (!powertoolsDataDir) return '';
  const timeline = readAccountTimeline(powertoolsDataDir);
  if (timeline.length > 0) {
    return timeline[timeline.length - 1].accountId;
  }
  const rawAccounts = readJsonSafe(join(powertoolsDataDir, 'accounts.json'));
  if (rawAccounts && Array.isArray(rawAccounts.accounts)) {
    const active = rawAccounts.activeId
      ? rawAccounts.accounts.find(a => a && a.id === rawAccounts.activeId)
      : rawAccounts.accounts[0];
    if (active?.email) return hashAccountEmail(active.email);
  }
  return '';
}

function readJsonSafe(filePath) {
  if (!existsSync(filePath)) return null;
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * 将 bucketId 标准化为额度池 key 与可读标签（绝不保留邮箱等账号前缀）
 */
export function normalizeWeeklyPoolIdentity(bucketId = '') {
  const raw = String(bucketId || '').trim();
  if (/argon/i.test(raw)) return { key: 'argon', label: 'Argon 周池' };
  if (/3p|claude|gpt/i.test(raw)) return { key: '3p', label: 'Claude / GPT 周池' };
  if (/gemini/i.test(raw)) return { key: 'gemini', label: 'Gemini 周池' };
  const slug = raw.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'weekly';
  return { key: slug, label: raw || '周额度池' };
}

/**
 * 拆解样本 ID（格式可能为 `<email>::<bucketId>`、`<accountId>::<bucketId>` 或 `<bucketId>`）
 */
function parseSampleId(id = '') {
  const str = String(id || '');
  const sepIdx = str.indexOf('::');
  if (sepIdx >= 0) {
    const prefix = str.slice(0, sepIdx).trim().toLowerCase();
    const accountId = /^[0-9a-f]{8,16}$/.test(prefix) ? prefix : hashAccountEmail(prefix);
    return {
      accountKey: prefix,
      accountId,
      bucketId: str.slice(sepIdx + 2).trim()
    };
  }
  return {
    accountKey: '',
    accountId: '',
    bucketId: str.trim()
  };
}

function pickBestPoolEntries(candidates) {
  const bestByKey = new Map();
  for (const item of candidates) {
    const prev = bestByKey.get(item.key);
    if (!prev) {
      bestByKey.set(item.key, item);
      continue;
    }

    const score = c => [
      c.matchesAccount ? 1 : 0,
      c.hasAccountScope ? 1 : 0,
      c.isActiveWindow ? 1 : 0,
      c.activeFlag ? 1 : 0,
      c.lastAt || 0,
      c.resetTimeMs || 0
    ];

    const curScore = score(item);
    const prevScore = score(prev);
    let better = false;
    for (let i = 0; i < curScore.length; i++) {
      if (curScore[i] !== prevScore[i]) {
        better = curScore[i] > prevScore[i];
        break;
      }
    }
    if (better) bestByKey.set(item.key, item);
  }

  return [...bestByKey.values()]
    .map(({ activeFlag, isActiveWindow, matchesAccount, hasAccountScope, ...clean }) => clean)
    .sort((a, b) => a.key.localeCompare(b.key));
}

/**
 * 只读读取 agy-powertools 生成的最新额度快照 quota-snapshots.json（仅保留匿名账号哈希，绝不暴露邮箱）
 */
function readPowertoolsSnapshots(powertoolsDataDir, { targetAccountId = '' } = {}) {
  const snapshotsPath = join(powertoolsDataDir, 'quota-snapshots.json');
  const raw = readJsonSafe(snapshotsPath);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return [];

  const resolvedTarget = String(targetAccountId || '').trim().toLowerCase();
  const entries = [];

  for (const [mapKey, snap] of Object.entries(raw)) {
    if (!snap || typeof snap !== 'object') continue;
    const rawEmail = String(snap.email || mapKey || '').trim();
    const accountId = /^[0-9a-f]{8,16}$/i.test(rawEmail)
      ? rawEmail.toLowerCase()
      : hashAccountEmail(rawEmail);
    if (resolvedTarget && accountId && accountId !== resolvedTarget) {
      continue;
    }
    const observedAt = Number(snap.observedAt);
    if (!Number.isFinite(observedAt) || observedAt <= 0) continue;

    const buckets = [];
    if (Array.isArray(snap.buckets) && snap.buckets.length > 0) {
      for (const b of snap.buckets) {
        if (b && typeof b === 'object') buckets.push(b);
      }
    } else if (Array.isArray(snap.groups)) {
      for (const g of snap.groups) {
        for (const b of g?.buckets || []) {
          if (b && typeof b === 'object') buckets.push(b);
        }
      }
    }

    for (const b of buckets) {
      const rawFrac = b.remainingFraction;
      if (typeof rawFrac !== 'number' || !Number.isFinite(rawFrac)) continue;
      const bucketId = String(b.bucketId || '').trim();
      const isWeekly = b.window === 'weekly' || /weekly/i.test(bucketId);
      const isFiveHour = b.window === '5h' || /5h/i.test(bucketId);
      if (!isWeekly && !isFiveHour) continue;
      const resetTimeMs = Number(b.resetTimeMs ?? b.resetAt);
      if (!Number.isFinite(resetTimeMs) || resetTimeMs <= 0) continue;
      const { key, label } = normalizeWeeklyPoolIdentity(bucketId || b.groupKey || b.groupName);
      entries.push({
        accountId,
        key,
        label,
        bucketId,
        resetTimeMs,
        remainingFraction: Math.max(0, Math.min(1, rawFrac)),
        observedAt,
        isWeekly,
        isFiveHour
      });
    }
  }

  return entries;
}

/**
 * 只读读取 agy-powertools 生成的周额度与 5 小时额度采样信息（无数据时优雅降级）
 */
export function readPowertoolsWeeklyPools(
  powertoolsDataDir,
  now = Date.now(),
  { targetAccountId = '', requests = [], accountTimeline = [], persistedResets = [] } = {}
) {
  const samplesPath = join(powertoolsDataDir, 'quota-samples.json');
  const rawSamples = readJsonSafe(samplesPath);

  const activeAccountId = readActiveAccountId(powertoolsDataDir);
  const resolvedTargetId = String(targetAccountId || activeAccountId || '').trim().toLowerCase();
  const snapshots = readPowertoolsSnapshots(powertoolsDataDir, { targetAccountId: resolvedTargetId });

  if ((!Array.isArray(rawSamples) || rawSamples.length === 0) && snapshots.length === 0) {
    return {
      available: false,
      pools: [],
      fiveHourPools: [],
      source: 'none'
    };
  }

  const weeklyCandidates = [];
  const fiveHourCandidates = [];

  for (const entry of Array.isArray(rawSamples) ? rawSamples : []) {
    if (!entry || typeof entry.id !== 'string' || !Number.isFinite(entry.resetTimeMs)) continue;
    const { accountId: sampleAccountId, bucketId } = parseSampleId(entry.id);
    // 严格隔离：明确属于其他账号的样本绝不混入目标账号
    if (resolvedTargetId && sampleAccountId && sampleAccountId !== resolvedTargetId) {
      continue;
    }
    const isWeekly = /weekly/i.test(bucketId);
    const isFiveHour = /5h/i.test(bucketId);
    if (!isWeekly && !isFiveHour) continue;

    const { key, label } = normalizeWeeklyPoolIdentity(bucketId);
    const checkpoints = Array.isArray(entry.checkpoints)
      ? entry.checkpoints
          .filter(cp => cp && Number.isFinite(cp.atMs) && Number.isFinite(cp.fraction))
          .map(cp => ({
            atMs: cp.atMs,
            fraction: Math.max(0, Math.min(1, cp.fraction)),
            observedTokens: Number(cp.observedTokens) || 0,
            observedRequests: Number(cp.observedRequests) || 0
          }))
          .sort((a, b) => a.atMs - b.atMs)
      : [];

    const lastCp = checkpoints.length ? checkpoints[checkpoints.length - 1] : null;
    const isActiveWindow = entry.resetTimeMs > now;
    const rawRemaining = lastCp ? lastCp.fraction : null;
    const remainingFraction = isFiveHour && !isActiveWindow ? 1 : rawRemaining;
    const lastAt = Number.isFinite(entry.lastAt)
      ? entry.lastAt
      : (lastCp ? lastCp.atMs : null);
    const matchesAccount = Boolean(resolvedTargetId && sampleAccountId === resolvedTargetId);
    const windowMs = isFiveHour ? FIVE_HOURS_MS : WEEKLY_MS;

    const candidate = {
      key,
      label,
      bucketId,
      resetTimeMs: entry.resetTimeMs,
      cycleStartMs: entry.resetTimeMs - windowMs,
      remainingFraction,
      lastAt,
      checkpoints,
      activeFlag: entry.active !== false,
      isActiveWindow,
      matchesAccount,
      hasAccountScope: Boolean(sampleAccountId),
      state: isActiveWindow ? 'active' : 'expired'
    };

    if (isWeekly) weeklyCandidates.push(candidate);
    if (isFiveHour) fiveHourCandidates.push(candidate);
  }

  // 合并 quota-snapshots.json：补全采样滞后，并识别「额度回满但 resetTimeMs 不变」的同周期重置
  const scopedRequests = resolvedTargetId && Array.isArray(accountTimeline) && accountTimeline.length > 0
    ? filterRequestsByAccount(requests, accountTimeline, resolvedTargetId)
    : requests;

  for (const snap of snapshots) {
    const targetList = snap.isWeekly ? weeklyCandidates : fiveHourCandidates;
    const windowMs = snap.isFiveHour ? FIVE_HOURS_MS : WEEKLY_MS;
    const matched = targetList.find(c =>
      c.key === snap.key
      && Math.abs(c.resetTimeMs - snap.resetTimeMs) < RESET_MATCH_TOLERANCE_MS
      && (!resolvedTargetId || !c.hasAccountScope || c.matchesAccount)
    );

    if (matched) {
      const lastCp = matched.checkpoints.length ? matched.checkpoints[matched.checkpoints.length - 1] : null;
      const lastCpAt = lastCp ? lastCp.atMs : 0;

      // 查找该周池在 persistedResets 中最新一条已持久化重置记录，避免拿旧波次僵尸 checkpoint 重复触发假重置
      let latestPersisted = null;
      if (snap.isWeekly && Array.isArray(persistedResets) && persistedResets.length > 0) {
        const cleanAcct = String(snap.accountId || resolvedTargetId || '').trim().toLowerCase();
        const matches = persistedResets
          .filter(r =>
            r
            && r.poolKey === snap.key
            && Math.abs(r.resetTimeMs - matched.resetTimeMs) < RESET_MATCH_TOLERANCE_MS
            && (!cleanAcct || !r.accountId || r.accountId === cleanAcct)
            && Number.isFinite(r.refillStartMs)
          )
          .sort((a, b) => a.refillStartMs - b.refillStartMs);
        if (matches.length > 0) latestPersisted = matches[matches.length - 1];
      }

      if (snap.observedAt > Math.max(lastCpAt, latestPersisted ? latestPersisted.refillStartMs - 1 : 0)) {
        let baseFrac = null;
        let baseAtMs = null;

        if (snap.isWeekly) {
          if (latestPersisted) {
            if (lastCp && lastCp.atMs > latestPersisted.refillStartMs + 60_000) {
              // checkpoint 已进入新波次，可直接作为新基线
              baseFrac = lastCp.fraction;
              baseAtMs = lastCp.atMs;
            } else if (
              typeof latestPersisted.latestLowFraction === 'number'
              && Number.isFinite(latestPersisted.latestLowFraction)
              && Number.isFinite(latestPersisted.latestLowAtMs)
              && snap.observedAt > latestPersisted.latestLowAtMs
            ) {
              // checkpoint 仍停留在旧波次僵尸点，仅用新波次内已观测到的最低点判断后续是否真的再次重置
              baseFrac = latestPersisted.latestLowFraction;
              baseAtMs = latestPersisted.latestLowAtMs;
            }
          } else if (lastCp && snap.observedAt > lastCpAt) {
            baseFrac = lastCp.fraction;
            baseAtMs = lastCp.atMs;
          }
        }

        if (snap.isWeekly && baseFrac != null && isQuotaRefillJump(baseFrac, snap.remainingFraction)) {
          const refillStartMs = inferRefillStartMs({
            lastLowAtMs: baseAtMs,
            observedAtMs: snap.observedAt,
            refillFraction: snap.remainingFraction,
            requests: scopedRequests,
            poolKey: snap.key
          }) || snap.observedAt;
          matched.detectedRefill = {
            accountId: snap.accountId || resolvedTargetId,
            poolKey: snap.key,
            resetTimeMs: matched.resetTimeMs,
            refillStartMs,
            detectedAtMs: snap.observedAt,
            baselineAtMs: baseAtMs,
            prevFraction: baseFrac,
            refillFraction: snap.remainingFraction,
            source: 'snapshot'
          };
          matched.cycleStartMs = refillStartMs;
          matched.refilledAtMs = refillStartMs;
          matched.checkpoints = [{
            atMs: snap.observedAt,
            fraction: snap.remainingFraction,
            observedTokens: 0,
            observedRequests: 0
          }];
        } else if (snap.isWeekly && latestPersisted && snap.observedAt >= latestPersisted.refillStartMs) {
          if (
            typeof latestPersisted.latestLowFraction !== 'number'
            || !Number.isFinite(latestPersisted.latestLowFraction)
            || snap.remainingFraction < latestPersisted.latestLowFraction - 0.002
          ) {
            matched.snapshotLowUpdate = {
              accountId: snap.accountId || resolvedTargetId,
              poolKey: snap.key,
              resetTimeMs: matched.resetTimeMs,
              fraction: snap.remainingFraction,
              atMs: snap.observedAt
            };
          }
        }

        matched.remainingFraction = snap.remainingFraction;
        matched.lastAt = Math.max(matched.lastAt || 0, snap.observedAt);
        matched.activeFlag = true;
      }
      continue;
    }

    const isActiveWindow = snap.resetTimeMs > now;
    targetList.push({
      key: snap.key,
      label: snap.label,
      bucketId: snap.bucketId,
      resetTimeMs: snap.resetTimeMs,
      cycleStartMs: snap.resetTimeMs - windowMs,
      remainingFraction: snap.isFiveHour && !isActiveWindow ? 1 : snap.remainingFraction,
      lastAt: snap.observedAt,
      checkpoints: [{
        atMs: snap.observedAt,
        fraction: snap.remainingFraction,
        observedTokens: 0,
        observedRequests: 0
      }],
      activeFlag: true,
      isActiveWindow,
      matchesAccount: Boolean(resolvedTargetId && snap.accountId === resolvedTargetId),
      hasAccountScope: Boolean(snap.accountId),
      state: isActiveWindow ? 'active' : 'expired'
    });
  }

  const pools = pickBestPoolEntries(weeklyCandidates);
  const fiveHourPools = pickBestPoolEntries(fiveHourCandidates);

  if (pools.length === 0 && fiveHourPools.length === 0) {
    return {
      available: false,
      pools: [],
      fiveHourPools: [],
      source: 'none'
    };
  }

  return {
    available: pools.length > 0 || fiveHourPools.length > 0,
    accountId: resolvedTargetId || activeAccountId,
    pools,
    fiveHourPools,
    source: 'agy-powertools'
  };
}

/**
 * 将持久化的同周期重置记录与本次实时检测结果合并到周池元数据
 */
function applyPersistedCycleResets(pools = [], resets = [], targetAccountId = '') {
  const cleanAcct = String(targetAccountId || '').trim().toLowerCase();
  return pools.map(pool => {
    if (!Number.isFinite(pool?.resetTimeMs)) return pool;
    const defaultStart = pool.resetTimeMs - WEEKLY_MS;
    const matchedResets = resets
      .filter(r =>
        r.poolKey === pool.key
        && Math.abs(r.resetTimeMs - pool.resetTimeMs) < RESET_MATCH_TOLERANCE_MS
        && (!cleanAcct || !r.accountId || r.accountId === cleanAcct)
        && r.refillStartMs > defaultStart + CUSTOM_START_MIN_OFFSET_MS
        && r.refillStartMs < pool.resetTimeMs
      )
      .sort((a, b) => a.refillStartMs - b.refillStartMs);

    const detected = pool.detectedRefill && Number.isFinite(pool.detectedRefill.refillStartMs)
      && pool.detectedRefill.refillStartMs > defaultStart + CUSTOM_START_MIN_OFFSET_MS
      && pool.detectedRefill.refillStartMs < pool.resetTimeMs
      ? pool.detectedRefill
      : null;

    if (matchedResets.length === 0 && !detected) {
      return pool;
    }

    const clusters = [];
    for (const item of [...matchedResets, ...(detected ? [detected] : [])].sort((a, b) => a.refillStartMs - b.refillStartMs)) {
      const hit = clusters.find(c =>
        Math.abs(item.refillStartMs - c.refillStartMs) <= REFILL_CLUSTER_TOLERANCE_MS
        || (
          Number.isFinite(item.detectedAtMs)
          && Number.isFinite(c.detectedAtMs)
          && Math.abs(item.detectedAtMs - c.detectedAtMs) <= REFILL_CLUSTER_TOLERANCE_MS
        )
      );
      if (hit) {
        hit.refillStartMs = Math.min(hit.refillStartMs, item.refillStartMs);
        hit.detectedAtMs = Math.max(hit.detectedAtMs || 0, item.detectedAtMs || 0);
      } else {
        clusters.push({
          refillStartMs: item.refillStartMs,
          detectedAtMs: item.detectedAtMs || 0
        });
      }
    }

    const latestCluster = clusters[clusters.length - 1];
    const activeStart = latestCluster.refillStartMs;
    const refillEpoch = clusters.length + 1;
    const filteredCps = Array.isArray(pool.checkpoints)
      ? pool.checkpoints.filter(cp => cp && Number.isFinite(cp.atMs) && cp.atMs >= activeStart - 60_000)
      : [];

    return {
      ...pool,
      cycleStartMs: activeStart,
      refilledAtMs: activeStart,
      refillEpoch,
      checkpoints: filteredCps
    };
  });
}

/**
 * 合并本插件原生采样与 agy-powertools 采样（同一模型池择优取最新活跃记录，并应用同周期重置锚点）
 */
export function readMergedQuotaPools({
  pluginDataDir,
  powertoolsDataDir,
  targetAccountId = '',
  now = Date.now(),
  requests = [],
  accountTimeline = []
} = {}) {
  const activeAccountId = powertoolsDataDir ? readActiveAccountId(powertoolsDataDir) : '';
  const resolvedTargetId = String(targetAccountId || activeAccountId || '').trim().toLowerCase();
  const persistedResets = readCycleResetsFile(pluginDataDir);
  const native = pluginDataDir
    ? readPowertoolsWeeklyPools(pluginDataDir, now, { targetAccountId: resolvedTargetId, requests, accountTimeline, persistedResets })
    : { available: false, pools: [], fiveHourPools: [], source: 'none' };
  const pt = powertoolsDataDir
    ? readPowertoolsWeeklyPools(powertoolsDataDir, now, { targetAccountId: resolvedTargetId, requests, accountTimeline, persistedResets })
    : { available: false, pools: [], fiveHourPools: [], source: 'none' };

  const mergeList = (nativeList = [], ptList = [], isWeekly = false) => {
    const byKey = new Map();
    for (const item of ptList) {
      byKey.set(item.key, { ...item, _origin: 'pt' });
    }
    for (const item of nativeList) {
      const prev = byKey.get(item.key);
      if (!prev) {
        byKey.set(item.key, { ...item, _origin: 'native' });
        continue;
      }
      const curActive = item.resetTimeMs > now ? 1 : 0;
      const prevActive = prev.resetTimeMs > now ? 1 : 0;
      const sameReset = Math.abs(item.resetTimeMs - prev.resetTimeMs) < RESET_MATCH_TOLERANCE_MS;
      const curLastCpAt = item.checkpoints?.length ? item.checkpoints[item.checkpoints.length - 1].atMs : (item.lastAt || 0);
      const prevLastCpAt = prev.checkpoints?.length ? prev.checkpoints[prev.checkpoints.length - 1].atMs : (prev.lastAt || 0);
      const curFreshAt = Math.max(curLastCpAt || 0, item.lastAt || 0);
      const prevFreshAt = Math.max(prevLastCpAt || 0, prev.lastAt || 0);
      if (curActive > prevActive || (curActive === prevActive && curFreshAt >= prevFreshAt)) {
        const chosen = { ...item, _origin: 'native' };
        if (isWeekly && sameReset && !chosen.detectedRefill && prev.detectedRefill) {
          chosen.detectedRefill = prev.detectedRefill;
        }
        if (isWeekly && sameReset && !chosen.snapshotLowUpdate && prev.snapshotLowUpdate) {
          chosen.snapshotLowUpdate = prev.snapshotLowUpdate;
        }
        byKey.set(item.key, chosen);
      } else if (isWeekly && sameReset) {
        if (!prev.detectedRefill && item.detectedRefill) {
          prev.detectedRefill = item.detectedRefill;
        }
        if (!prev.snapshotLowUpdate && item.snapshotLowUpdate) {
          prev.snapshotLowUpdate = item.snapshotLowUpdate;
        }
      }
    }
    return [...byKey.values()]
      .map(({ _origin, ...clean }) => clean)
      .sort((a, b) => a.key.localeCompare(b.key));
  };

  const rawPools = mergeList(native.pools, pt.pools, true);
  const pools = applyPersistedCycleResets(rawPools, persistedResets, resolvedTargetId);
  const fiveHourPools = mergeList(native.fiveHourPools, pt.fiveHourPools, false);
  const available = pools.length > 0 || fiveHourPools.length > 0;
  const source = native.available ? 'native' : (pt.available ? 'agy-powertools' : 'none');

  return {
    available,
    accountId: resolvedTargetId,
    activeAccountId,
    pools,
    fiveHourPools,
    source
  };
}
