import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const WEEKLY_MS = 7 * 24 * 60 * 60 * 1000;
export const FIVE_HOURS_MS = 5 * 60 * 60 * 1000;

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
 * 只读读取 agy-powertools 生成的周额度与 5 小时额度采样信息（无数据时优雅降级）
 */
export function readPowertoolsWeeklyPools(powertoolsDataDir, now = Date.now(), { targetAccountId = '' } = {}) {
  const samplesPath = join(powertoolsDataDir, 'quota-samples.json');
  const rawSamples = readJsonSafe(samplesPath);

  if (!Array.isArray(rawSamples) || rawSamples.length === 0) {
    return {
      available: false,
      pools: [],
      fiveHourPools: [],
      source: 'none'
    };
  }

  const activeAccountId = readActiveAccountId(powertoolsDataDir);
  const resolvedTargetId = String(targetAccountId || activeAccountId || '').trim().toLowerCase();

  const weeklyCandidates = [];
  const fiveHourCandidates = [];

  for (const entry of rawSamples) {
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
 * 合并本插件原生采样与 agy-powertools 采样（同一模型池择优取最新活跃记录）
 */
export function readMergedQuotaPools({ pluginDataDir, powertoolsDataDir, targetAccountId = '', now = Date.now() } = {}) {
  const activeAccountId = powertoolsDataDir ? readActiveAccountId(powertoolsDataDir) : '';
  const resolvedTargetId = String(targetAccountId || activeAccountId || '').trim().toLowerCase();
  const native = pluginDataDir
    ? readPowertoolsWeeklyPools(pluginDataDir, now, { targetAccountId: resolvedTargetId })
    : { available: false, pools: [], fiveHourPools: [], source: 'none' };
  const pt = powertoolsDataDir
    ? readPowertoolsWeeklyPools(powertoolsDataDir, now, { targetAccountId: resolvedTargetId })
    : { available: false, pools: [], fiveHourPools: [], source: 'none' };

  const mergeList = (nativeList = [], ptList = []) => {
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
      if (curActive > prevActive || (curActive === prevActive && (item.lastAt || 0) >= (prev.lastAt || 0))) {
        byKey.set(item.key, { ...item, _origin: 'native' });
      }
    }
    return [...byKey.values()]
      .map(({ _origin, ...clean }) => clean)
      .sort((a, b) => a.key.localeCompare(b.key));
  };

  const pools = mergeList(native.pools, pt.pools);
  const fiveHourPools = mergeList(native.fiveHourPools, pt.fiveHourPools);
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
