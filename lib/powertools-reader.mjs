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
 * 读取当前本机活跃账号的匿名哈希标识（只读读取 agy-powertools 记录，无邮箱明文流出）
 */
export function readActiveAccountId(powertoolsDataDir) {
  if (!powertoolsDataDir) return '';
  const rawTimeline = readJsonSafe(join(powertoolsDataDir, 'account-timeline.json'));
  if (Array.isArray(rawTimeline) && rawTimeline.length > 0) {
    const valid = rawTimeline
      .filter(item => item && typeof item.email === 'string' && item.email.trim())
      .sort((a, b) => (Number(a.sinceMs) || 0) - (Number(b.sinceMs) || 0));
    if (valid.length > 0) {
      return hashAccountEmail(valid[valid.length - 1].email);
    }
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
 * 拆解样本 ID（格式可能为 `<email>::<bucketId>` 或 `<bucketId>`）
 */
function parseSampleId(id = '') {
  const str = String(id || '');
  const sepIdx = str.indexOf('::');
  if (sepIdx >= 0) {
    return {
      accountKey: str.slice(0, sepIdx).trim().toLowerCase(),
      bucketId: str.slice(sepIdx + 2).trim()
    };
  }
  return {
    accountKey: '',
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
      c.isActiveWindow ? 1 : 0,
      c.matchesAccount ? 1 : 0,
      c.hasAccountScope ? 1 : 0,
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
export function readPowertoolsWeeklyPools(powertoolsDataDir, now = Date.now()) {
  const samplesPath = join(powertoolsDataDir, 'quota-samples.json');
  const timelinePath = join(powertoolsDataDir, 'account-timeline.json');

  const rawSamples = readJsonSafe(samplesPath);
  const rawTimeline = readJsonSafe(timelinePath);

  if (!Array.isArray(rawSamples) || rawSamples.length === 0) {
    return {
      available: false,
      pools: [],
      fiveHourPools: [],
      source: 'none'
    };
  }

  let activeAccountKey = '';
  if (Array.isArray(rawTimeline) && rawTimeline.length > 0) {
    const valid = rawTimeline
      .filter(item => item && typeof item.email === 'string' && item.email.trim())
      .sort((a, b) => (Number(a.sinceMs) || 0) - (Number(b.sinceMs) || 0));
    if (valid.length > 0) {
      activeAccountKey = valid[valid.length - 1].email.trim().toLowerCase();
    }
  }

  const weeklyCandidates = [];
  const fiveHourCandidates = [];

  for (const entry of rawSamples) {
    if (!entry || typeof entry.id !== 'string' || !Number.isFinite(entry.resetTimeMs)) continue;
    const { accountKey, bucketId } = parseSampleId(entry.id);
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
    const matchesAccount = activeAccountKey && accountKey === activeAccountKey;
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
      hasAccountScope: Boolean(accountKey),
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
    accountId: hashAccountEmail(activeAccountKey) || readActiveAccountId(powertoolsDataDir),
    pools,
    fiveHourPools,
    source: 'agy-powertools'
  };
}

/**
 * 合并本插件原生采样与 agy-powertools 采样（同一模型池择优取最新活跃记录）
 */
export function readMergedQuotaPools({ pluginDataDir, powertoolsDataDir, now = Date.now() } = {}) {
  const native = pluginDataDir ? readPowertoolsWeeklyPools(pluginDataDir, now) : { available: false, pools: [], fiveHourPools: [], source: 'none' };
  const pt = powertoolsDataDir ? readPowertoolsWeeklyPools(powertoolsDataDir, now) : { available: false, pools: [], fiveHourPools: [], source: 'none' };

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
    accountId: pt.accountId || readActiveAccountId(powertoolsDataDir) || '',
    pools,
    fiveHourPools,
    source
  };
}
