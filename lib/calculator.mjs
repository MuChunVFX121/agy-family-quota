import { classifyPool } from './conversations.mjs';
import {
  CUSTOM_START_MIN_OFFSET_MS,
  FIVE_HOURS_MS,
  REFILL_CLUSTER_TOLERANCE_MS,
  WEEKLY_MS,
  filterRequestsByAccount
} from './powertools-reader.mjs';
import { getMetricLabel, getPoolLabel, normalizeLanguage } from './i18n.mjs';

/**
 * 判断某个周池的 start 是否属于「同周期无改时重置」产生的自定义起点
 */
export function isCustomCycleStart(startMs, resetMs) {
  return Number.isFinite(startMs)
    && Number.isFinite(resetMs)
    && startMs > resetMs - WEEKLY_MS + CUSTOM_START_MIN_OFFSET_MS
    && startMs < resetMs;
}

export const METRICS = {
  effective: {
    key: 'effective',
    label: '有效 Token（推荐）',
    description: '非缓存输入 + 输出 + 10% 缓存读取，最贴近真实周额度扣减比例'
  },
  total: {
    key: 'total',
    label: '总 Token',
    description: '输入 + 缓存读取 + 输出全量相加'
  },
  nonCache: {
    key: 'nonCache',
    label: '非缓存 Token',
    description: '仅统计未命中缓存的输入 + 输出'
  }
};

export const POOL_LABELS = {
  gemini: 'Gemini 周池',
  '3p': 'Claude / GPT 周池',
  argon: 'Argon 周池',
  other: '其他模型',
  all: '全部周池汇总'
};

/**
 * 归一化口径标识，未知值回退到 effective
 */
export function normalizeMetric(metric) {
  return METRICS[metric] ? metric : 'effective';
}

/**
 * 按指定计量口径计算某个聚合桶的 Token 数值
 */
export function computeMetricTokens(usage = {}, metric = 'effective') {
  const input = Math.max(0, Number(usage.in ?? usage.inputTokens) || 0);
  const cacheRead = Math.max(0, Number(usage.cr ?? usage.cacheReadTokens) || 0);
  const output = Math.max(0, Number(usage.out ?? usage.outputTokens) || 0);
  const m = normalizeMetric(metric);
  if (m === 'total') return input + cacheRead + output;
  if (m === 'nonCache') return input + output;
  return input + output + Math.round(cacheRead * 0.1);
}

/**
 * 格式化可读的 Token 数量（例如 1.24M、356.2K）
 */
export function formatTokens(value) {
  const n = Number(value) || 0;
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(Math.round(n));
}

/**
 * 格式化百分比
 */
export function formatPct(value, digits = 2) {
  if (value == null || !Number.isFinite(value)) return '--';
  return `${value.toFixed(digits)}%`;
}

/**
 * 根据周重置时间生成稳定周标识；无 resetTime 时固定锚定到当前 ISO 周结束日（周日）
 */
export function resolveWeekKey(resetTimeMs, now = Date.now()) {
  if (Number.isFinite(resetTimeMs)) {
    const d = new Date(resetTimeMs);
    const year = d.getUTCFullYear();
    const month = String(d.getUTCMonth() + 1).padStart(2, '0');
    const day = String(d.getUTCDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
  const d = new Date(now);
  const utcDay = d.getUTCDay();
  const daysUntilSunday = utcDay === 0 ? 0 : 7 - utcDay;
  const sunday = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + daysUntilSunday));
  const year = sunday.getUTCFullYear();
  const month = String(sunday.getUTCMonth() + 1).padStart(2, '0');
  const day = String(sunday.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * 基于单机采样检查点反推本机占本周总额度的估算百分比（仅作单人参考）
 */
function estimateSelfShareFromCheckpoints(pool, localTotalTokens) {
  const cps = Array.isArray(pool?.checkpoints) ? pool.checkpoints : [];
  if (cps.length < 2 || pool?.remainingFraction == null) return null;

  let segDelta = 0;
  let segTokens = 0;
  let segReqs = 0;
  for (let i = 1; i < cps.length; i++) {
    const prev = cps[i - 1];
    const cur = cps[i];
    const dFrac = prev.fraction - cur.fraction;
    const dTok = cur.observedTokens - prev.observedTokens;
    const dReqs = cur.observedRequests - prev.observedRequests;
    if (dFrac > 0 && dReqs > 0 && dTok > 0) {
      segDelta += dFrac;
      segTokens += dTok;
      segReqs += dReqs;
    }
  }

  const groupUsedPct = (1 - pool.remainingFraction) * 100;
  // 若无明显远程断点，尝试直接用整体消耗比例反推
  const latest = cps[cps.length - 1];
  const wholeDelta = 1 - latest.fraction;
  if (segDelta >= 0.005 && segReqs >= 3 && segTokens > 0) {
    const capacityTokens = segTokens / segDelta;
    const estimatedSelfPct = capacityTokens > 0 ? (localTotalTokens / capacityTokens) * 100 : null;
    return {
      estimatedCapacityTokens: Math.round(capacityTokens),
      estimatedSelfWeeklyPct: estimatedSelfPct != null ? Math.min(groupUsedPct, estimatedSelfPct) : null,
      confidence: segDelta >= 0.03 && segReqs >= 8 ? 'medium' : 'low'
    };
  }
  if (wholeDelta >= 0.005 && latest.observedRequests >= 3 && latest.observedTokens > 0 && cps[0].fraction > 0.98) {
    const capacityTokens = latest.observedTokens / wholeDelta;
    const estimatedSelfPct = capacityTokens > 0 ? (localTotalTokens / capacityTokens) * 100 : null;
    return {
      estimatedCapacityTokens: Math.round(capacityTokens),
      estimatedSelfWeeklyPct: estimatedSelfPct != null ? Math.min(groupUsedPct, estimatedSelfPct) : null,
      confidence: wholeDelta >= 0.03 && latest.observedRequests >= 8 ? 'medium' : 'low'
    };
  }
  return null;
}

/**
 * 构建当前成员本机本周报告（绝不含任何邮箱或对话明文）
 */
export function buildPersonalWeeklyReport({
  requests = [],
  powertools = { available: false, pools: [], fiveHourPools: [] },
  now = Date.now(),
  memberName = '成员',
  memberId = 'local',
  accountId = '',
  accountTimeline = [],
  metric = 'effective'
} = {}) {
  const poolsInput = Array.isArray(powertools?.pools) ? powertools.pools : [];
  const fiveHourInput = Array.isArray(powertools?.fiveHourPools) ? powertools.fiveHourPools : [];
  const availablePoolKeys = [...new Set([...poolsInput.map(p => p.key), ...fiveHourInput.map(p => p.key)])];

  const fiveHourMetaMap = new Map();
  for (const p of fiveHourInput) {
    fiveHourMetaMap.set(p.key, {
      key: p.key,
      resetTimeMs: Number.isFinite(p.resetTimeMs) ? p.resetTimeMs : null,
      cycleStartMs: Number.isFinite(p.cycleStartMs) ? p.cycleStartMs : now - FIVE_HOURS_MS,
      remainingFraction: p.remainingFraction ?? null,
      state: p.state || 'unknown'
    });
  }

  // 确保至少包含 gemini 与 3p 两个标准周池
  const poolMetaMap = new Map();
  for (const p of poolsInput) {
    poolMetaMap.set(p.key, {
      key: p.key,
      label: p.label || POOL_LABELS[p.key] || p.key,
      resetTimeMs: Number.isFinite(p.resetTimeMs) ? p.resetTimeMs : null,
      cycleStartMs: Number.isFinite(p.cycleStartMs) ? p.cycleStartMs : now - WEEKLY_MS,
      refilledAtMs: Number.isFinite(p.refilledAtMs) ? p.refilledAtMs : null,
      refillEpoch: Number.isFinite(p.refillEpoch) && p.refillEpoch > 1 ? p.refillEpoch : 1,
      remainingFraction: p.remainingFraction ?? null,
      lastAt: p.lastAt ?? null,
      checkpoints: p.checkpoints || [],
      hasLiveQuota: p.remainingFraction != null
    });
  }

  for (const fallbackKey of ['gemini', '3p']) {
    if (!poolMetaMap.has(fallbackKey)) {
      poolMetaMap.set(fallbackKey, {
        key: fallbackKey,
        label: POOL_LABELS[fallbackKey],
        resetTimeMs: null,
        cycleStartMs: now - WEEKLY_MS,
        remainingFraction: null,
        lastAt: null,
        checkpoints: [],
        hasLiveQuota: false
      });
    }
  }

  // 初始化每个周池及对应 5h 窗口的聚合桶
  const buckets = new Map();
  const fiveHourBuckets = new Map();
  for (const [key, meta] of poolMetaMap.entries()) {
    buckets.set(key, {
      key,
      label: meta.label,
      resetTimeMs: meta.resetTimeMs,
      cycleStartMs: meta.cycleStartMs,
      rem: meta.remainingFraction,
      at: meta.lastAt,
      in: 0,
      cr: 0,
      out: 0,
      th: 0,
      req: 0
    });
    const fh = fiveHourMetaMap.get(key);
    fiveHourBuckets.set(key, {
      resetTimeMs: fh?.resetTimeMs ?? null,
      cycleStartMs: fh?.state === 'active' && Number.isFinite(fh.cycleStartMs) ? fh.cycleStartMs : now - FIVE_HOURS_MS,
      rem: fh?.remainingFraction ?? null,
      state: fh?.state || 'unstarted',
      in: 0,
      cr: 0,
      out: 0,
      th: 0,
      req: 0
    });
  }

  const cleanAccountId = String(accountId || powertools?.accountId || '').trim().toLowerCase();
  const scopedRequests = cleanAccountId && Array.isArray(accountTimeline) && accountTimeline.length > 0
    ? filterRequestsByAccount(requests, accountTimeline, cleanAccountId)
    : requests;

  for (const req of scopedRequests) {
    const billedAt = Number.isFinite(req.billedAtMs) ? req.billedAtMs : req.timestampMs;
    if (!Number.isFinite(billedAt)) continue;
    const poolKey = classifyPool(req.model, availablePoolKeys);
    if (!buckets.has(poolKey)) {
      if (poolKey === 'other') continue;
      buckets.set(poolKey, {
        key: poolKey,
        label: POOL_LABELS[poolKey] || poolKey,
        resetTimeMs: null,
        cycleStartMs: now - WEEKLY_MS,
        rem: null,
        at: null,
        in: 0,
        cr: 0,
        out: 0,
        th: 0,
        req: 0
      });
      fiveHourBuckets.set(poolKey, {
        resetTimeMs: null,
        cycleStartMs: now - FIVE_HOURS_MS,
        rem: null,
        state: 'unstarted',
        in: 0,
        cr: 0,
        out: 0,
        th: 0,
        req: 0
      });
    }

    const rIn = Math.max(0, Number(req.inputTokens) || 0);
    const rCr = Math.max(0, Number(req.cacheReadTokens) || 0);
    const rOut = Math.max(0, Number(req.outputTokens) || 0);
    const rTh = Math.max(0, Number(req.thinkingTokens) || 0);

    const bucket = buckets.get(poolKey);
    const windowEnd = Number.isFinite(bucket.resetTimeMs) ? Math.min(now, bucket.resetTimeMs) : now;
    if (billedAt >= bucket.cycleStartMs && billedAt <= windowEnd) {
      bucket.in += rIn;
      bucket.cr += rCr;
      bucket.out += rOut;
      bucket.th += rTh;
      bucket.req += 1;
    }

    const fhBucket = fiveHourBuckets.get(poolKey);
    const fhEnd = fhBucket.state === 'active' && Number.isFinite(fhBucket.resetTimeMs)
      ? Math.min(now, fhBucket.resetTimeMs)
      : now;
    if (billedAt >= fhBucket.cycleStartMs && billedAt <= fhEnd) {
      fhBucket.in += rIn;
      fhBucket.cr += rCr;
      fhBucket.out += rOut;
      fhBucket.th += rTh;
      fhBucket.req += 1;
    }
  }

  const normalizedMetric = normalizeMetric(metric);
  const pools = {};
  const detailedPools = [];

  for (const [key, bucket] of buckets.entries()) {
    const meta = poolMetaMap.get(key);
    const totalTokens = bucket.in + bucket.cr + bucket.out;
    const effectiveTokens = computeMetricTokens(bucket, 'effective');
    const nonCacheTokens = computeMetricTokens(bucket, 'nonCache');
    const selectedTokens = computeMetricTokens(bucket, normalizedMetric);
    const groupUsedPct = bucket.rem != null ? (1 - bucket.rem) * 100 : null;
    const selfEstimate = meta ? estimateSelfShareFromCheckpoints(meta, totalTokens) : null;

    const fh = fiveHourBuckets.get(key);
    const fhTotalTokens = fh.in + fh.cr + fh.out;
    const fhEffective = computeMetricTokens(fh, 'effective');
    const fhNonCache = computeMetricTokens(fh, 'nonCache');
    const fhSelected = computeMetricTokens(fh, normalizedMetric);
    const fhRemainingFraction = fh.state === 'expired' ? 1 : fh.rem;

    pools[key] = {
      reset: bucket.resetTimeMs,
      start: bucket.cycleStartMs,
      rem: bucket.rem,
      at: bucket.at,
      in: bucket.in,
      cr: bucket.cr,
      out: bucket.out,
      th: bucket.th,
      req: bucket.req
    };

    const hasMidCycleRefill = isCustomCycleStart(bucket.cycleStartMs, bucket.resetTimeMs);
    const refilledAtMs = hasMidCycleRefill ? (meta?.refilledAtMs || bucket.cycleStartMs) : null;
    const refillEpoch = hasMidCycleRefill ? Math.max(2, meta?.refillEpoch || 2) : 1;

    detailedPools.push({
      key,
      label: bucket.label,
      resetTimeMs: bucket.resetTimeMs,
      cycleStartMs: bucket.cycleStartMs,
      ...(refilledAtMs != null ? { refilledAtMs, refillEpoch } : {}),
      remainingFraction: bucket.rem,
      remainingPct: bucket.rem != null ? bucket.rem * 100 : null,
      groupUsedPct,
      lastSampleAtMs: bucket.at,
      usage: {
        in: bucket.in,
        cr: bucket.cr,
        out: bucket.out,
        th: bucket.th,
        req: bucket.req,
        totalTokens,
        effectiveTokens,
        nonCacheTokens,
        selectedTokens
      },
      selfEstimate,
      fiveHour: {
        resetTimeMs: fh.resetTimeMs,
        cycleStartMs: fh.cycleStartMs,
        state: fh.state,
        remainingFraction: fhRemainingFraction,
        remainingPct: fhRemainingFraction != null ? fhRemainingFraction * 100 : null,
        groupUsedPct: fhRemainingFraction != null ? (1 - fhRemainingFraction) * 100 : null,
        usage: {
          in: fh.in,
          cr: fh.cr,
          out: fh.out,
          th: fh.th,
          req: fh.req,
          totalTokens: fhTotalTokens,
          effectiveTokens: fhEffective,
          nonCacheTokens: fhNonCache,
          selectedTokens: fhSelected
        }
      }
    });
  }

  // 确定报告所属周标识（优先采用 gemini 周池的 resetTimeMs；同周期重置时追加 _r{epoch} 区分波次）
  const anchorPool = (pools.gemini && Number.isFinite(pools.gemini.reset))
    ? detailedPools.find(p => p.key === 'gemini')
    : detailedPools.find(p => Number.isFinite(p.resetTimeMs));
  const anchorReset = anchorPool?.resetTimeMs ?? null;
  const baseWeekKey = resolveWeekKey(anchorReset, now);
  const weekKey = anchorPool?.refillEpoch > 1 ? `${baseWeekKey}_r${anchorPool.refillEpoch}` : baseWeekKey;

  return {
    v: 1,
    memberId: String(memberId || 'local'),
    ...(cleanAccountId ? { accountId: cleanAccountId } : {}),
    memberName: String(memberName || '成员').trim() || '成员',
    generatedAtMs: now,
    weekKey,
    powertoolsAvailable: Boolean(powertools?.available),
    pools,
    detailedPools
  };
}

/**
 * 判断单个模型池数据是否仍属于目标最新周期（按池及同周期重置子波次独立隔离）
 */
export function isPoolInCurrentCycle(
  poolData,
  repGeneratedAtMs,
  targetResetMs,
  {
    targetCycleStartMs = null,
    toleranceMs = 12 * 3600 * 1000,
    startToleranceMs = REFILL_CLUSTER_TOLERANCE_MS,
    clockSkewMs = 5 * 60 * 1000
  } = {}
) {
  if (!Number.isFinite(targetResetMs)) return true;
  const poolReset = poolData?.reset;
  if (Number.isFinite(poolReset) && poolReset > 0) {
    if (poolReset < targetResetMs - toleranceMs) return false;
  } else if (Number.isFinite(repGeneratedAtMs)) {
    if (repGeneratedAtMs < targetResetMs - WEEKLY_MS - clockSkewMs) return false;
  }

  if (isCustomCycleStart(targetCycleStartMs, targetResetMs)) {
    if (Number.isFinite(poolData?.start)) {
      return poolData.start >= targetCycleStartMs - startToleranceMs;
    }
    if (Number.isFinite(repGeneratedAtMs)) {
      return repGeneratedAtMs >= targetCycleStartMs - clockSkewMs;
    }
    return false;
  }
  return true;
}

/**
 * 从同一 reset 周期的自定义 start 集合中聚簇，返回最新波次的最早起点
 */
function resolveLatestCustomStart(starts = [], targetResetMs) {
  const valid = starts
    .filter(s => isCustomCycleStart(s, targetResetMs))
    .sort((a, b) => a - b);
  if (valid.length === 0) return null;
  const clusters = [];
  for (const s of valid) {
    const last = clusters[clusters.length - 1];
    if (last && s - last.max <= REFILL_CLUSTER_TOLERANCE_MS) {
      last.min = Math.min(last.min, s);
      last.max = Math.max(last.max, s);
    } else {
      clusters.push({ min: s, max: s });
    }
  }
  return clusters[clusters.length - 1].min;
}

/**
 * 合并多名家庭成员的本周报告，并计算每个成员占「本周总额度」的百分比
 */
export function mergeFamilyReports({
  reports = [],
  metric = 'effective',
  poolKey = 'gemini',
  overrideRemainingFraction = null,
  language = 'zh-CN',
  memberAliases = {},
  trustedCycleStarts = {}
} = {}) {
  const lang = normalizeLanguage(language);
  const normalizedMetric = normalizeMetric(metric);
  // 按 memberId 去重，保留每台设备的最新一份报告
  const dedupedMap = new Map();
  for (const rep of reports) {
    if (!rep || !rep.memberId || !rep.pools) continue;
    const prev = dedupedMap.get(rep.memberId);
    if (!prev || (rep.generatedAtMs || 0) >= (prev.generatedAtMs || 0)) {
      dedupedMap.set(rep.memberId, rep);
    }
  }
  const uniqueReports = [...dedupedMap.values()];

  const resolveAliasTarget = id => {
    let cur = id;
    const seen = new Set();
    while (memberAliases && typeof memberAliases[cur] === 'string' && memberAliases[cur] && !seen.has(cur)) {
      seen.add(cur);
      cur = memberAliases[cur];
    }
    return cur;
  };

  // 将同一账号（accountId）或手动合并（memberAliases）的多台设备归为同一成员
  const memberGroupsMap = new Map();
  for (const rep of uniqueReports) {
    const resolvedId = resolveAliasTarget(rep.memberId);
    const targetRep = dedupedMap.get(resolvedId);
    const resolvedAcct = targetRep?.accountId || (resolvedId === rep.memberId ? rep.accountId : '');
    const groupKey = resolvedAcct ? `acct:${resolvedAcct}` : `mem:${resolvedId}`;
    if (!memberGroupsMap.has(groupKey)) {
      memberGroupsMap.set(groupKey, {
        primaryId: resolvedId,
        accountId: resolvedAcct || '',
        reports: []
      });
    }
    const grp = memberGroupsMap.get(groupKey);
    if (rep.memberId === resolvedId) grp.primaryId = resolvedId;
    if (!grp.accountId && rep.accountId) grp.accountId = rep.accountId;
    grp.reports.push(rep);
  }

  // 汇总所有出现过的周池 key 并统计每个池的最新重置时间与同周期重置子波次起点
  const allPoolKeysSet = new Set();
  const latestResetByPool = new Map();
  const customStartsByPool = new Map();
  for (const rep of uniqueReports) {
    for (const [k, p] of Object.entries(rep.pools || {})) {
      allPoolKeysSet.add(k);
      if (Number.isFinite(p?.reset) && p.reset > 0) {
        const prevReset = latestResetByPool.get(k);
        if (!Number.isFinite(prevReset) || p.reset > prevReset) {
          latestResetByPool.set(k, p.reset);
        }
      }
    }
  }
  for (const rep of uniqueReports) {
    for (const [k, p] of Object.entries(rep.pools || {})) {
      const targetReset = latestResetByPool.get(k);
      if (!Number.isFinite(targetReset) || !Number.isFinite(p?.reset)) continue;
      if (Math.abs(p.reset - targetReset) > 12 * 3600 * 1000) continue;
      if (isCustomCycleStart(p.start, targetReset)) {
        if (!customStartsByPool.has(k)) customStartsByPool.set(k, []);
        customStartsByPool.get(k).push(p.start);
      }
    }
  }
  const targetStartByPool = new Map();
  for (const [k, targetReset] of latestResetByPool.entries()) {
    const starts = customStartsByPool.get(k) || [];
    const trusted = trustedCycleStarts?.[k];
    if (
      trusted
      && Number.isFinite(trusted.resetTimeMs)
      && Math.abs(trusted.resetTimeMs - targetReset) <= 12 * 3600 * 1000
      && isCustomCycleStart(trusted.cycleStartMs, targetReset)
    ) {
      // 仅采纳与本机已验证锚点 2 小时内的远程 start 取较早值，防止孤立伪 start 劫持全组视图
      const nearStarts = starts.filter(s => Math.abs(s - trusted.cycleStartMs) <= REFILL_CLUSTER_TOLERANCE_MS);
      targetStartByPool.set(k, nearStarts.length > 0 ? Math.min(trusted.cycleStartMs, ...nearStarts) : trusted.cycleStartMs);
      continue;
    }
    if (starts.length > 0) {
      const resolvedStart = resolveLatestCustomStart(starts, targetReset);
      if (resolvedStart != null) targetStartByPool.set(k, resolvedStart);
    }
  }
  const availablePoolKeys = [...allPoolKeysSet];
  const targetPoolKey = poolKey === 'all'
    ? 'all'
    : (availablePoolKeys.includes(poolKey) ? poolKey : (availablePoolKeys[0] || 'gemini'));

  // 找出全组最新的剩余周额度比例（仅采纳目标池处于最新子周期内的报告）
  let latestRem = null;
  let latestRemAt = -1;
  let resetTimeMs = null;
  let cycleStartMs = null;
  let refilledAtMs = null;
  let weekKey = null;

  if (targetPoolKey !== 'all') {
    resetTimeMs = latestResetByPool.get(targetPoolKey) ?? null;
    const targetStart = targetStartByPool.get(targetPoolKey) ?? null;
    if (targetStart != null) {
      cycleStartMs = targetStart;
      refilledAtMs = targetStart;
    }
    const exactRemMatchExists = targetStart != null && uniqueReports.some(rep => {
      const p = rep.pools?.[targetPoolKey];
      return p
        && p.rem != null
        && Number.isFinite(p.rem)
        && Number.isFinite(p.start)
        && Math.abs(p.start - targetStart) <= REFILL_CLUSTER_TOLERANCE_MS
        && isPoolInCurrentCycle(p, rep.generatedAtMs, resetTimeMs, { targetCycleStartMs: targetStart });
    });
    for (const rep of uniqueReports) {
      const p = rep.pools?.[targetPoolKey];
      if (!p) continue;
      if (targetStart == null && Number.isFinite(p.reset) && p.reset === resetTimeMs) {
        cycleStartMs = Number.isFinite(p.start) ? p.start : p.reset - WEEKLY_MS;
      }
      if (!isPoolInCurrentCycle(p, rep.generatedAtMs, resetTimeMs, { targetCycleStartMs: targetStart })) continue;
      if (p.rem != null && Number.isFinite(p.rem)) {
        // 若存在 start 与目标波次精确对齐的采样，则不让其他偏离起点（如残留旧波次伪 start）的滞后 rem 干扰全组水位
        if (exactRemMatchExists && (!Number.isFinite(p.start) || Math.abs(p.start - targetStart) > REFILL_CLUSTER_TOLERANCE_MS)) {
          continue;
        }
        const clampedRem = Math.max(0, Math.min(1, p.rem));
        const sampleAt = Number.isFinite(p.at) ? p.at : (rep.generatedAtMs || 0);
        // 同一波次内额度单调递减：若对方上报了滞后的高剩余值，绝不覆盖更低（更新）的实测剩余值
        if (latestRem == null || clampedRem < latestRem - 0.002 || (Math.abs(clampedRem - latestRem) <= 0.002 && sampleAt >= latestRemAt)) {
          latestRemAt = sampleAt;
          latestRem = clampedRem;
        }
      }
      if (!weekKey && rep.weekKey) weekKey = rep.weekKey;
    }
    if (Number.isFinite(resetTimeMs)) {
      if (!Number.isFinite(cycleStartMs)) cycleStartMs = resetTimeMs - WEEKLY_MS;
      const baseWk = resolveWeekKey(resetTimeMs);
      weekKey = targetStart != null && /^[\d-]+_r\d+$/.test(String(weekKey || '')) && String(weekKey).startsWith(baseWk)
        ? weekKey
        : baseWk;
    } else if (!weekKey) {
      weekKey = uniqueReports[0]?.weekKey || null;
    }
  } else {
    // 全部周池汇总模式下仅汇总当前周期内各池 Token 分布（若用户显式输入了全局剩余比例也允许闭环计算）
    for (const rst of latestResetByPool.values()) {
      if (!Number.isFinite(resetTimeMs) || rst > resetTimeMs) {
        resetTimeMs = rst;
      }
    }
    if (Number.isFinite(resetTimeMs)) {
      cycleStartMs = resetTimeMs - WEEKLY_MS;
      weekKey = resolveWeekKey(resetTimeMs);
    }
    if (!weekKey) {
      weekKey = uniqueReports.find(r => r.weekKey)?.weekKey || null;
    }
  }

  const hasOverride = overrideRemainingFraction != null
    && Number.isFinite(Number(overrideRemainingFraction))
    && Number(overrideRemainingFraction) >= 0
    && Number(overrideRemainingFraction) <= 1;

  const effectiveRemainingFraction = hasOverride
    ? Number(overrideRemainingFraction)
    : latestRem;

  const groupUsedPct = effectiveRemainingFraction != null
    ? (1 - effectiveRemainingFraction) * 100
    : null;
  const remainingPct = effectiveRemainingFraction != null
    ? effectiveRemainingFraction * 100
    : null;

  // 提取每个成员（可包含多台合并设备，消耗累加）在目标池上的数值
  const rawMembers = [...memberGroupsMap.values()].map(grp => {
    const sortedReps = [...grp.reports].sort((a, b) => (b.generatedAtMs || 0) - (a.generatedAtMs || 0));
    const latestRep = sortedReps[0];
    const primaryRep = sortedReps.find(r => r.memberId === grp.primaryId) || latestRep;
    const displayMemberId = primaryRep.memberId;
    const displayMemberName = latestRep.memberName || primaryRep.memberName;
    const latestGeneratedAtMs = latestRep.generatedAtMs;
    const memberIds = sortedReps.map(r => r.memberId);
    const aliasedIds = memberIds.filter(id => Boolean(memberAliases && memberAliases[id]));

    let usageAgg = { in: 0, cr: 0, out: 0, th: 0, req: 0 };
    let hasActiveDevice = false;

    for (const rep of sortedReps) {
      if (targetPoolKey === 'all') {
        const entries = Object.entries(rep.pools || {});
        for (const [pk, p] of entries) {
          if (!p) continue;
          const targetReset = latestResetByPool.get(pk) ?? null;
          const targetStart = targetStartByPool.get(pk) ?? null;
          if (!isPoolInCurrentCycle(p, rep.generatedAtMs, targetReset, { targetCycleStartMs: targetStart })) continue;
          hasActiveDevice = true;
          usageAgg.in += Number(p.in) || 0;
          usageAgg.cr += Number(p.cr) || 0;
          usageAgg.out += Number(p.out) || 0;
          usageAgg.th += Number(p.th) || 0;
          usageAgg.req += Number(p.req) || 0;
        }
      } else {
        const p = rep.pools?.[targetPoolKey] || {};
        const targetStart = targetStartByPool.get(targetPoolKey) ?? null;
        if (isPoolInCurrentCycle(p, rep.generatedAtMs, resetTimeMs, { targetCycleStartMs: targetStart })) {
          hasActiveDevice = true;
          usageAgg.in += Number(p.in) || 0;
          usageAgg.cr += Number(p.cr) || 0;
          usageAgg.out += Number(p.out) || 0;
          usageAgg.th += Number(p.th) || 0;
          usageAgg.req += Number(p.req) || 0;
        }
      }
    }

    const staleInPool = targetPoolKey === 'all'
      ? (latestResetByPool.size > 0 && !hasActiveDevice)
      : !hasActiveDevice;

    const value = computeMetricTokens(usageAgg, normalizedMetric);
    return {
      memberId: displayMemberId,
      memberIds,
      aliasedIds,
      deviceCount: memberIds.length,
      ...(grp.accountId ? { accountId: grp.accountId } : {}),
      memberName: displayMemberName,
      generatedAtMs: latestGeneratedAtMs,
      staleInPool,
      usage: {
        ...usageAgg,
        totalTokens: usageAgg.in + usageAgg.cr + usageAgg.out,
        effectiveTokens: computeMetricTokens(usageAgg, 'effective'),
        nonCacheTokens: computeMetricTokens(usageAgg, 'nonCache'),
        selectedTokens: value
      },
      value
    };
  });

  const totalValue = rawMembers.reduce((sum, m) => sum + m.value, 0);

  const members = rawMembers
    .map(m => {
      const shareOfGroupPct = totalValue > 0 ? (m.value / totalValue) * 100 : 0;
      const shareOfWeeklyQuotaPct = groupUsedPct != null && totalValue > 0
        ? (m.value / totalValue) * groupUsedPct
        : null;
      return {
        ...m,
        shareOfGroupPct,
        shareOfWeeklyQuotaPct
      };
    })
    .sort((a, b) => (b.value - a.value) || (Number(Boolean(a.staleInPool)) - Number(Boolean(b.staleInPool))));

  return {
    weekKey: weekKey || resolveWeekKey(resetTimeMs),
    poolKey: targetPoolKey,
    poolLabel: getPoolLabel(targetPoolKey, lang),
    availablePoolKeys,
    metric: normalizedMetric,
    metricLabel: getMetricLabel(normalizedMetric, lang),
    language: lang,
    resetTimeMs,
    cycleStartMs,
    ...(refilledAtMs != null ? { refilledAtMs, isMidCycleRefill: true } : {}),
    remainingFraction: effectiveRemainingFraction,
    remainingSource: hasOverride ? 'manual' : (latestRem != null ? 'sampled' : 'missing'),
    groupUsedPct,
    remainingPct,
    totalValue,
    memberCount: members.length,
    members
  };
}

/**
 * 将多个周归档记录按月或全周期汇总统计（支持 combined 双池按周额度百分点公平归一）
 */
export function aggregateMonthlyArchives(archives = [], {
  month = '',
  poolKey = 'gemini',
  metric = 'effective',
  language = 'zh-CN',
  memberAliases = {}
} = {}) {
  const lang = normalizeLanguage(language);
  const normalizedMetric = normalizeMetric(metric);
  const filtered = archives.filter(a => {
    if (!a || !a.weekKey) return false;
    const archiveMonth = String(a.month || a.weekKey.slice(0, 7));
    if (month && month !== 'all' && archiveMonth !== month) return false;
    return true;
  });

  const includesLiveWeek = filtered.some(a => Boolean(a.isLive));
  const isAllTime = !month || month === 'all';
  const memberMap = new Map();
  let weekCount = 0;

  const ensureMemberAcc = m => {
    if (!memberMap.has(m.memberId)) {
      memberMap.set(m.memberId, {
        memberId: m.memberId,
        memberName: m.memberName,
        totalValue: 0,
        totalTokens: 0,
        requests: 0,
        weeksParticipated: 0,
        weeklyQuotaPctSum: 0,
        weeklyQuotaPctSamples: 0,
        quotaPointsSum: 0
      });
    }
    const acc = memberMap.get(m.memberId);
    acc.memberName = m.memberName || acc.memberName;
    return acc;
  };

  if (poolKey === 'combined') {
    for (const arc of filtered) {
      const reports = Array.isArray(arc.reports) ? arc.reports : [];
      if (reports.length === 0) continue;
      const weekMemberSeen = new Set();

      for (const pk of ['gemini', '3p']) {
        if (!reports.some(r => Boolean(r?.pools?.[pk]))) continue;
        const merged = mergeFamilyReports({
          reports,
          metric: normalizedMetric,
          poolKey: pk,
          overrideRemainingFraction: arc.overrideRemainingFraction ?? null,
          memberAliases
        });
        for (const m of merged.members) {
          const acc = ensureMemberAcc(m);
          const pts = m.shareOfWeeklyQuotaPct != null
            ? m.shareOfWeeklyQuotaPct
            : (m.value > 0 ? m.shareOfGroupPct : 0);
          acc.quotaPointsSum += pts;
          acc.totalValue += m.value;
          acc.totalTokens += m.usage.totalTokens;
          acc.requests += m.usage.req;
          weekMemberSeen.add(m.memberId);
        }
      }

      if (weekMemberSeen.size > 0) {
        weekCount += 1;
        for (const memberId of weekMemberSeen) {
          memberMap.get(memberId).weeksParticipated += 1;
        }
      }
    }

    const grandQuotaPoints = [...memberMap.values()].reduce((s, m) => s + m.quotaPointsSum, 0);
    const grandValue = [...memberMap.values()].reduce((s, m) => s + m.totalValue, 0);
    const members = [...memberMap.values()]
      .map(m => ({
        ...m,
        shareOfMonthGroupPct: grandQuotaPoints > 0
          ? (m.quotaPointsSum / grandQuotaPoints) * 100
          : (grandValue > 0 ? (m.totalValue / grandValue) * 100 : 0),
        avgWeeklyQuotaPct: weekCount > 0 && grandQuotaPoints > 0
          ? m.quotaPointsSum / weekCount
          : null
      }))
      .sort((a, b) => (b.shareOfMonthGroupPct - a.shareOfMonthGroupPct) || (b.totalValue - a.totalValue));

    return {
      month: isAllTime ? 'all' : month,
      isAllTime,
      includesLiveWeek,
      poolKey,
      poolLabel: getPoolLabel(poolKey, lang),
      metric: normalizedMetric,
      metricLabel: getMetricLabel(normalizedMetric, lang),
      language: lang,
      weekCount,
      grandValue,
      members
    };
  }

  for (const arc of filtered) {
    const reports = Array.isArray(arc.reports) ? arc.reports : [];
    if (reports.length === 0) continue;
    if (poolKey !== 'all' && !reports.some(r => Boolean(r?.pools?.[poolKey]))) continue;
    const merged = mergeFamilyReports({
      reports,
      metric: normalizedMetric,
      poolKey,
      overrideRemainingFraction: arc.overrideRemainingFraction ?? null,
      memberAliases
    });
    if (merged.members.length === 0) continue;
    weekCount += 1;

    for (const m of merged.members) {
      const acc = ensureMemberAcc(m);
      acc.totalValue += m.value;
      acc.totalTokens += m.usage.totalTokens;
      acc.requests += m.usage.req;
      acc.weeksParticipated += 1;
      if (m.shareOfWeeklyQuotaPct != null) {
        acc.weeklyQuotaPctSum += m.shareOfWeeklyQuotaPct;
        acc.weeklyQuotaPctSamples += 1;
      }
    }
  }

  const grandValue = [...memberMap.values()].reduce((s, m) => s + m.totalValue, 0);
  const members = [...memberMap.values()]
    .map(m => ({
      ...m,
      shareOfMonthGroupPct: grandValue > 0 ? (m.totalValue / grandValue) * 100 : 0,
      avgWeeklyQuotaPct: m.weeklyQuotaPctSamples > 0 ? m.weeklyQuotaPctSum / m.weeklyQuotaPctSamples : null
    }))
    .sort((a, b) => b.totalValue - a.totalValue);

  return {
    month: isAllTime ? 'all' : month,
    isAllTime,
    includesLiveWeek,
    poolKey,
    poolLabel: getPoolLabel(poolKey, lang),
    metric: normalizedMetric,
    metricLabel: getMetricLabel(normalizedMetric, lang),
    language: lang,
    weekCount,
    grandValue,
    members
  };
}

/**
 * 生成适合直接发到家庭群的周报文本
 */
export function formatGroupSummaryText(merged, language) {
  const lang = normalizeLanguage(language || merged?.language);
  if (!merged || merged.memberCount === 0) {
    return lang === 'en' ? 'No family member data to summarize.' : '暂无可汇总的家庭成员数据。';
  }
  const poolLbl = getPoolLabel(merged.poolKey, lang);
  const metricLbl = getMetricLabel(merged.metric, lang);
  const lines = [];
  if (lang === 'en') {
    lines.push(`📊 Family Weekly Quota (${merged.weekKey} | ${poolLbl})`);
    lines.push(`Metric: ${metricLbl}`);
    if (merged.groupUsedPct != null) {
      lines.push(`Group Weekly Used: ${formatPct(merged.groupUsedPct)} (Remaining ${formatPct(merged.remainingPct)})`);
    } else {
      lines.push('Remaining Weekly Quota: unavailable (enter remaining % manually in the panel)');
    }
    lines.push('---');
    for (const m of merged.members) {
      const weeklyPart = m.shareOfWeeklyQuotaPct != null
        ? `${formatPct(m.shareOfWeeklyQuotaPct)} of weekly quota | `
        : '';
      const staleSuffix = m.staleInPool ? ' (pending new cycle)' : '';
      const devSuffix = m.deviceCount > 1 ? ` (${m.deviceCount} devices)` : '';
      lines.push(
        `• ${m.memberName}${devSuffix}: ${weeklyPart}${formatPct(m.shareOfGroupPct)} of group (${formatTokens(m.value)}, ${m.usage.req} reqs)${staleSuffix}`
      );
    }
    return lines.join('\n');
  }

  lines.push(`📊 家庭周额度统计（${merged.weekKey} | ${poolLbl}）`);
  lines.push(`计量口径：${metricLbl}`);
  if (merged.groupUsedPct != null) {
    lines.push(`本周全组已用周额度：${formatPct(merged.groupUsedPct)}（剩余 ${formatPct(merged.remainingPct)}）`);
  } else {
    lines.push('本周剩余周额度：未采集（可在面板手动输入剩余百分比以换算占周总额度%）');
  }
  lines.push('---');
  for (const m of merged.members) {
    const weeklyPart = m.shareOfWeeklyQuotaPct != null
      ? `占周总额度 ${formatPct(m.shareOfWeeklyQuotaPct)} | `
      : '';
    const staleSuffix = m.staleInPool ? '（待新周期同步）' : '';
    const devSuffix = m.deviceCount > 1 ? `（${m.deviceCount}台设备）` : '';
    lines.push(
      `• ${m.memberName}${devSuffix}：${weeklyPart}占全组已用 ${formatPct(m.shareOfGroupPct)}（${formatTokens(m.value)}，${m.usage.req} 次请求）${staleSuffix}`
    );
  }
  return lines.join('\n');
}

/**
 * 生成适合发到家庭群的月度或全周期累计结算播报文本
 */
export function formatMonthlySummaryText(monthly, language) {
  const lang = normalizeLanguage(language || monthly?.language);
  if (!monthly || monthly.weekCount === 0) {
    return lang === 'en' ? 'No usage records for this period.' : '暂无该周期的使用统计记录。';
  }
  const poolLbl = getPoolLabel(monthly.poolKey, lang);
  const metricLbl = getMetricLabel(monthly.metric, lang);
  const isAll = monthly.isAllTime || monthly.month === 'all';
  const liveSuffix = monthly.includesLiveWeek
    ? (lang === 'en' ? ' (incl. live week)' : '（含本周实时）')
    : '';
  const lines = [];
  if (lang === 'en') {
    lines.push(
      isAll
        ? `📊 Family Quota All-Time Summary (${poolLbl})`
        : `📅 Family Quota Monthly Summary (${monthly.month} | ${poolLbl})`
    );
    lines.push(`Weeks: ${monthly.weekCount}${liveSuffix} | Metric: ${metricLbl}`);
    lines.push('---');
    for (const m of monthly.members) {
      const avgPart = m.avgWeeklyQuotaPct != null
        ? ` | Avg Weekly ${formatPct(m.avgWeeklyQuotaPct)}`
        : '';
      lines.push(
        `• ${m.memberName}: ${formatPct(m.shareOfMonthGroupPct)} share${avgPart} (Total ${formatTokens(m.totalValue)}, ${m.weeksParticipated} wks)`
      );
    }
    return lines.join('\n');
  }

  lines.push(
    isAll
      ? `📊 家庭额度全周期累计汇总（${poolLbl}）`
      : `📅 家庭额度月度汇总（${monthly.month} | ${poolLbl}）`
  );
  lines.push(`统计周数：${monthly.weekCount} 周${liveSuffix} | 口径：${metricLbl}`);
  lines.push('---');
  for (const m of monthly.members) {
    const avgPart = m.avgWeeklyQuotaPct != null
      ? ` | 周均占比 ${formatPct(m.avgWeeklyQuotaPct)}`
      : '';
    lines.push(
      `• ${m.memberName}：结算占比 ${formatPct(m.shareOfMonthGroupPct)}${avgPart}（累计 ${formatTokens(m.totalValue)}，参与 ${m.weeksParticipated} 周）`
    );
  }
  return lines.join('\n');
}
