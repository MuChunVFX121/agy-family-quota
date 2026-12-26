import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { homedir } from 'node:os';
import { decodeWeeklyToken, encodeWeeklyToken } from './token-codec.mjs';
import { createFamilyStore } from './store.mjs';
import { getPluginDataDir } from './paths.mjs';
import { collectLocalOverview } from './web-ui.mjs';
import { isCustomCycleStart, resolveWeekKey } from './calculator.mjs';
import { REFILL_CLUSTER_TOLERANCE_MS, WEEKLY_MS, isQuotaRefillJump } from './powertools-reader.mjs';
import { normalizeLanguage } from './i18n.mjs';

export const DEFAULT_RELAY_URL = 'https://ntfy.sh';
export const DEFAULT_REPO_URL = 'https://github.com/MuChunVFX121/agy-family-quota';
const BIND_PREFIX = 'FGR1:';
const ENC_PREFIX = 'E1:';
const CYCLE_TOLERANCE_MS = 12 * 3600 * 1000;
const CLOCK_SKEW_MS = 5 * 60 * 1000;
const MIN_VALID_REPORT_TS_MS = Date.UTC(2024, 0, 1);
const MAX_FUTURE_REPORT_SKEW_MS = 24 * 60 * 60 * 1000;

/**
 * 校验成员报告时间戳是否合理（过滤旧版协议错位导致的 NaN 或公元后数亿年未来时间脏缓存）
 */
export function isValidReportTimestamp(ts, now = Date.now()) {
  const n = Number(ts);
  if (!Number.isFinite(n) || n < MIN_VALID_REPORT_TS_MS) return false;
  if (Number.isFinite(now) && n > now + MAX_FUTURE_REPORT_SKEW_MS) return false;
  return !Number.isNaN(new Date(n).getTime());
}

function checksum2Bytes(buf) {
  return createHash('sha256').update(buf).digest().subarray(0, 2);
}

function deriveAesKey(keyHex) {
  return createHash('sha256').update(Buffer.from(keyHex, 'hex')).digest();
}

/**
 * 创建新家庭房间并生成零账号绑定码（FGR1:...）
 */
export function createFamilyRoom({ relayUrl = '' } = {}) {
  const roomRaw = randomBytes(16);
  const keyRaw = randomBytes(16);
  const cleanRelay = String(relayUrl || '').trim().replace(/\/+$/, '');
  const hasCustomRelay = Boolean(cleanRelay && cleanRelay !== DEFAULT_RELAY_URL);

  const parts = [Buffer.from([1, hasCustomRelay ? 1 : 0]), roomRaw, keyRaw];
  if (hasCustomRelay) {
    const urlBuf = Buffer.from(cleanRelay, 'utf8');
    const lenBuf = Buffer.alloc(2);
    lenBuf.writeUInt16BE(urlBuf.length, 0);
    parts.push(lenBuf, urlBuf);
  }
  const body = Buffer.concat(parts);
  const sig = checksum2Bytes(body);
  const bindCode = BIND_PREFIX + Buffer.concat([body, sig]).toString('base64url');

  return {
    bindCode,
    roomId: roomRaw.toString('hex'),
    keyHex: keyRaw.toString('hex'),
    relayUrl: cleanRelay || DEFAULT_RELAY_URL
  };
}

/**
 * 解析并校验 FGR1:... 家庭绑定码
 */
export function decodeBindCode(code) {
  const raw = String(code || '').trim();
  if (!raw.startsWith(BIND_PREFIX)) {
    throw new Error('绑定码格式错误：必须以 FGR1: 开头');
  }
  const b64 = raw.slice(BIND_PREFIX.length);
  let fullBuf;
  try {
    fullBuf = Buffer.from(b64, 'base64url');
  } catch {
    throw new Error('绑定码 Base64 解码失败');
  }
  if (fullBuf.length < 36) {
    throw new Error('绑定码长度异常，可能复制不完整');
  }
  const body = fullBuf.subarray(0, fullBuf.length - 2);
  const actualSig = fullBuf.subarray(fullBuf.length - 2);
  if (!actualSig.equals(checksum2Bytes(body))) {
    throw new Error('绑定码校验失败，请确认完整复制');
  }
  const ver = body[0];
  if (ver !== 1) throw new Error(`不支持的绑定码版本: ${ver}`);
  const flags = body[1];
  const roomId = body.subarray(2, 18).toString('hex');
  const keyHex = body.subarray(18, 34).toString('hex');
  let relayUrl = DEFAULT_RELAY_URL;
  if ((flags & 1) !== 0) {
    if (body.length < 36) throw new Error('绑定码中继地址损坏');
    const urlLen = body.readUInt16BE(34);
    if (body.length < 36 + urlLen) throw new Error('绑定码中继地址截断');
    relayUrl = body.subarray(36, 36 + urlLen).toString('utf8').replace(/\/+$/, '') || DEFAULT_RELAY_URL;
  }
  return { bindCode: raw, roomId, keyHex, relayUrl };
}

/**
 * 生成包含 GitHub 仓库地址与当前家庭绑定码的一条龙 AI 邀请指令（朋友直接发给 Antigravity 即可全自动安装并加入）
 */
export function buildInvitePrompt({
  bindCode,
  intervalMin = 15,
  language = 'zh-CN',
  repoUrl = DEFAULT_REPO_URL
} = {}) {
  const decoded = decodeBindCode(bindCode);
  const lang = normalizeLanguage(language);
  const safeInterval = Math.max(1, Math.min(1440, Math.round(Number(intervalMin) || 15)));
  const cleanRepo = String(repoUrl || DEFAULT_REPO_URL).trim().replace(/\/+$/, '');

  if (lang === 'en') {
    return [
      'Please install and set up the Antigravity Family Weekly Quota plugin for me automatically:',
      `1. Clone ${cleanRepo} into a temporary directory (do not touch my current workspace; if git is unavailable, download and extract the main branch ZIP).`,
      '2. Run the install script inside the repo for my OS (Windows: install.ps1, macOS/Linux: install.sh) to install into ~/.gemini/config/plugins/agy-family-quota.',
      '3. Run the installed CLI to join our family group and perform the initial sync:',
      `   node "<install-dir>/scripts/cli.mjs" sync-join "${decoded.bindCode}" --interval ${safeInterval}`,
      '4. Run `node "<install-dir>/scripts/cli.mjs" sync-status` to verify it works, clean up the temp folder, and remind me to restart Antigravity (and optionally update my nickname in the panel).'
    ].join('\n');
  }

  return [
    '请帮我全自动安装并加入 Antigravity 家庭周额度统计插件：',
    `1. 将仓库 ${cleanRepo} 克隆到系统临时目录（不要改动我当前的工作区；若本机没有 git，直接下载 main 分支 ZIP 并解压）。`,
    '2. 根据当前操作系统运行仓库内的安装脚本（Windows 运行 install.ps1，macOS/Linux 运行 install.sh），将插件安装到 ~/.gemini/config/plugins/agy-family-quota。',
    '3. 安装完成后，用已安装目录里的 scripts/cli.mjs 帮我自动加入家庭组并完成首次同步：',
    `   node "<安装目录>/scripts/cli.mjs" sync-join "${decoded.bindCode}" --interval ${safeInterval}`,
    '4. 运行 `node "<安装目录>/scripts/cli.mjs" sync-status` 验证读取本地会话正常，清理临时下载目录，并提醒我重启一次 Antigravity（之后可在面板顶部按需修改自己的昵称）。'
  ].join('\n');
}

/**
 * 脱敏展示绑定码（不暴露完整密钥）
 */
export function maskBindCode(code) {
  const s = String(code || '').trim();
  if (!s) return '';
  if (s.length <= 16) return `${s.slice(0, 8)}...`;
  return `${s.slice(0, 11)}...${s.slice(-6)}`;
}

/**
 * 本地 AES-256-GCM 端到端加密周报口令
 */
export function encryptTokenPayload(fq2Token, keyHex) {
  const key = deriveAesKey(keyHex);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(String(fq2Token || ''), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ENC_PREFIX + Buffer.concat([iv, tag, encrypted]).toString('base64url');
}

/**
 * 解密并还原成员周报（校验 AuthTag 防篡改）
 */
export function decryptTokenPayload(encryptedStr, keyHex) {
  const raw = String(encryptedStr || '').trim();
  if (!raw.startsWith(ENC_PREFIX)) {
    throw new Error('无效的密文格式');
  }
  const buf = Buffer.from(raw.slice(ENC_PREFIX.length), 'base64url');
  if (buf.length < 29) {
    throw new Error('密文长度不足');
  }
  const iv = buf.subarray(0, 12);
  const tag = buf.subarray(12, 28);
  const ciphertext = buf.subarray(28);
  const key = deriveAesKey(keyHex);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  return decodeWeeklyToken(plain);
}

/**
 * 基于成员昵称与各周池消耗生成确定性指纹，用于判断闲置期间是否有新消耗
 */
export function computeUsageFingerprint(overview) {
  const rep = overview?.report || {};
  const pools = rep.pools || {};
  const normalized = Object.keys(pools)
    .sort()
    .map(k => {
      const p = pools[k] || {};
      return {
        k,
        req: Number(p.req) || 0,
        in: Number(p.in) || 0,
        cr: Number(p.cr) || 0,
        out: Number(p.out) || 0,
        rem: p.rem != null && Number.isFinite(p.rem) ? Math.round(p.rem * 10000) : null,
        start: Number.isFinite(p.start) ? Math.round(p.start / 60000) : null
      };
    });
  return createHash('sha256')
    .update(JSON.stringify({ n: rep.memberName || '', pools: normalized }))
    .digest('hex')
    .slice(0, 12);
}

/**
 * 获取单份报告的周池基准重置时间
 */
export function getReportAnchorResetMs(rep) {
  let latest = null;
  for (const pk of ['gemini', '3p']) {
    const rst = rep?.pools?.[pk]?.reset;
    if (Number.isFinite(rst) && rst > 0 && (latest == null || rst > latest)) {
      latest = rst;
    }
  }
  return latest;
}

/**
 * 判断成员缓存报告是否仍属于当前周周期（防止跨周重置后旧周离线数据串入新一周）
 */
export function isReportFromCurrentCycle(rep, selfReport) {
  if (!rep) return false;
  if (selfReport?.memberId && rep.memberId === selfReport.memberId) return true;
  const TOLERANCE_MS = 12 * 3600 * 1000;
  const WEEK_MS = 7 * 24 * 3600 * 1000;
  const selfReset = getReportAnchorResetMs(selfReport);
  const repReset = getReportAnchorResetMs(rep);

  if (Number.isFinite(selfReset) && Number.isFinite(repReset)) {
    return repReset >= selfReset - TOLERANCE_MS;
  }
  if (Number.isFinite(selfReset)) {
    return !Number.isFinite(rep.generatedAtMs) || rep.generatedAtMs >= (selfReset - WEEK_MS - TOLERANCE_MS);
  }
  if (selfReport?.weekKey && rep?.weekKey && rep.weekKey < selfReport.weekKey) {
    return false;
  }
  return true;
}

function isMemberRemoved(rep, removedMembers) {
  if (!rep || !rep.memberId || !removedMembers) return false;
  const removedAt = Number(removedMembers[rep.memberId]);
  if (!Number.isFinite(removedAt) || removedAt <= 0) return false;
  return (Number(rep.generatedAtMs) || 0) <= removedAt;
}

/**
 * 从家庭成员报告中提取并对齐同周期重置锚点，写入本地 cycle-resets.json
 * 防传染保护：当本机已有同周期重置锚点且未观测到真实回满跳升时，拒绝采纳远程试图开启第 2+ 波的伪 start
 */
export function syncSharedCycleResetsFromReports(
  store,
  reports = [],
  accountId = '',
  now = Date.now(),
  { localPools = [] } = {}
) {
  if (!store || typeof store.recordCycleReset !== 'function' || !Array.isArray(reports) || reports.length === 0) {
    return false;
  }
  const byPoolReset = new Map();
  for (const rep of reports) {
    if (!rep || !rep.pools) continue;
    for (const [pk, p] of Object.entries(rep.pools)) {
      if (!p || !Number.isFinite(p.reset) || !Number.isFinite(p.start)) continue;
      if (p.reset <= now - 24 * 3600 * 1000) continue;
      if (p.start > now + CLOCK_SKEW_MS) continue;
      if (!isCustomCycleStart(p.start, p.reset)) continue;
      const bucketKey = `${pk}:${Math.round(p.reset / 60000)}`;
      let grp = [...byPoolReset.values()].find(g => g.poolKey === pk && Math.abs(g.resetTimeMs - p.reset) <= CYCLE_TOLERANCE_MS);
      if (!grp) {
        grp = { poolKey: pk, resetTimeMs: p.reset, starts: [] };
        byPoolReset.set(bucketKey, grp);
      }
      const remVal = typeof p.rem === 'number' && Number.isFinite(p.rem) ? Math.max(0, Math.min(1, p.rem)) : null;
      grp.starts.push({
        start: p.start,
        detectedAtMs: Number(rep.generatedAtMs) || now,
        rem: remVal
      });
    }
  }

  const existingAll = typeof store.readCycleResets === 'function' ? store.readCycleResets() : [];
  const cleanAcct = String(accountId || '').trim().toLowerCase();

  let anyChanged = false;
  for (const grp of byPoolReset.values()) {
    const sorted = grp.starts.sort((a, b) => a.start - b.start);
    const clusters = [];
    for (const item of sorted) {
      const last = clusters[clusters.length - 1];
      if (last && item.start - last.maxStart <= REFILL_CLUSTER_TOLERANCE_MS) {
        last.minStart = Math.min(last.minStart, item.start);
        last.maxStart = Math.max(last.maxStart, item.start);
        last.detectedAtMs = Math.max(last.detectedAtMs, item.detectedAtMs);
        if (item.rem != null) {
          last.maxRem = last.maxRem == null ? item.rem : Math.max(last.maxRem, item.rem);
        }
      } else {
        clusters.push({
          minStart: item.start,
          maxStart: item.start,
          detectedAtMs: item.detectedAtMs,
          maxRem: item.rem
        });
      }
    }

    const matchingExisting = existingAll
      .filter(r =>
        r.poolKey === grp.poolKey
        && Math.abs(r.resetTimeMs - grp.resetTimeMs) <= CYCLE_TOLERANCE_MS
        && (!cleanAcct || !r.accountId || r.accountId === cleanAcct)
      )
      .sort((a, b) => a.refillStartMs - b.refillStartMs);
    const latestExisting = matchingExisting.length > 0 ? matchingExisting[matchingExisting.length - 1] : null;
    const localPool = Array.isArray(localPools)
      ? localPools.find(p => p && (p.key === grp.poolKey || p.poolKey === grp.poolKey))
      : null;
    const localRem = typeof localPool?.remainingFraction === 'number' && Number.isFinite(localPool.remainingFraction)
      ? localPool.remainingFraction
      : (typeof localPool?.rem === 'number' && Number.isFinite(localPool.rem) ? localPool.rem : null);
    const localAt = Number.isFinite(localPool?.lastSampleAtMs)
      ? localPool.lastSampleAtMs
      : (Number.isFinite(localPool?.lastAt)
        ? localPool.lastAt
        : (Number.isFinite(localPool?.at) ? localPool.at : 0));

    for (const c of clusters) {
      const isSecondOrLaterWave = Boolean(
        latestExisting && c.minStart > latestExisting.refillStartMs + REFILL_CLUSTER_TOLERANCE_MS
      );
      if (isSecondOrLaterWave) {
        // 时间因果律硬校验：绝不允许用下午的低点去给上午的伪 start 作证
        if (Number.isFinite(latestExisting.latestLowAtMs) && c.minStart <= latestExisting.latestLowAtMs) {
          continue;
        }
        const hasLowBaseline = typeof latestExisting.latestLowFraction === 'number'
          && Number.isFinite(latestExisting.latestLowFraction);
        const remoteFresh = c.detectedAtMs > (Number(latestExisting.latestLowAtMs) || 0);
        const remoteJump = hasLowBaseline
          && c.maxRem != null
          && remoteFresh
          && isQuotaRefillJump(latestExisting.latestLowFraction, c.maxRem);
        if (!remoteJump) continue;

        // 若本机有实时额度采样，必须本机自身也观测到回满跳升，否则一票否决（防滞后 rem 传染）
        if (localRem != null) {
          if (!isQuotaRefillJump(latestExisting.latestLowFraction, localRem)) {
            continue;
          }
        }
      }

      const res = store.recordCycleReset({
        accountId,
        poolKey: grp.poolKey,
        resetTimeMs: grp.resetTimeMs,
        refillStartMs: c.minStart,
        detectedAtMs: c.detectedAtMs,
        ...(isSecondOrLaterWave
          ? {
              baselineAtMs: latestExisting.latestLowAtMs,
              prevFraction: latestExisting.latestLowFraction,
              refillFraction: c.maxRem
            }
          : {}),
        source: 'sync'
      }, now);
      if (res?.changed) anyChanged = true;
    }
  }
  return anyChanged;
}

/**
 * 解析同周期重置下的分波次归档 key（波次 1 为 YYYY-MM-DD，波次 2+ 为 YYYY-MM-DD_r2）
 */
function buildSubCycleClustersForPool(poolKey, anchorReset, startCandidates = [], persistedResets = []) {
  const persisted = (persistedResets || [])
    .filter(r =>
      r
      && r.poolKey === poolKey
      && Math.abs(r.resetTimeMs - anchorReset) <= CYCLE_TOLERANCE_MS
      && isCustomCycleStart(r.refillStartMs, anchorReset)
    )
    .map(r => r.refillStartMs);

  // 若本地已持久化该周期的重置锚点，则仅基于已确认锚点分档，防止队友残留的孤立假 start 裂出 _r3.json
  const customStarts = (persisted.length > 0
    ? [...persisted]
    : [...startCandidates.filter(s => isCustomCycleStart(s, anchorReset))])
    .sort((a, b) => a - b);

  const clusters = [];
  for (const s of customStarts) {
    const last = clusters[clusters.length - 1];
    if (last && s - last.maxStart <= REFILL_CLUSTER_TOLERANCE_MS) {
      last.minStart = Math.min(last.minStart, s);
      last.maxStart = Math.max(last.maxStart, s);
    } else {
      clusters.push({ minStart: s, maxStart: s });
    }
  }
  const baseWeekKey = resolveWeekKey(anchorReset);
  return clusters.map((c, idx) => ({
    poolKey,
    anchorReset,
    startMs: c.minStart,
    maxStartMs: c.maxStart,
    epoch: idx + 2,
    weekKey: `${baseWeekKey}_r${idx + 2}`
  }));
}

/**
 * 按模型池所属周周期（及同周期重置子波次）分别落盘归档快照，避免新波次覆盖重置前历史归档
 */
export function persistCycleArchives(store, reports = [], selfReport = null, now = Date.now()) {
  if (!store || !Array.isArray(reports) || reports.length === 0) return;

  const persistedResets = typeof store.readCycleResets === 'function' ? store.readCycleResets() : [];
  const poolCycles = new Map();
  for (const r of reports) {
    if (!r || !r.pools) continue;
    for (const [pk, p] of Object.entries(r.pools)) {
      const rst = Number(p?.reset);
      if (!Number.isFinite(rst) || rst <= 0) continue;
      if (!poolCycles.has(pk)) poolCycles.set(pk, []);
      poolCycles.get(pk).push({ reset: rst, start: Number(p?.start) });
    }
  }

  const normalizedByPool = new Map();
  const allCycles = [];
  for (const [pk, items] of poolCycles.entries()) {
    const sorted = [...items].sort((a, b) => b.reset - a.reset);
    const groups = [];
    for (const item of sorted) {
      let match = groups.find(g => Math.abs(g.anchorReset - item.reset) <= CYCLE_TOLERANCE_MS);
      if (!match) {
        match = {
          poolKey: pk,
          anchorReset: item.reset,
          baseWeekKey: resolveWeekKey(item.reset),
          weekKey: resolveWeekKey(item.reset),
          starts: [],
          subCycles: []
        };
        groups.push(match);
      }
      if (Number.isFinite(item.start)) match.starts.push(item.start);
    }
    for (const g of groups) {
      g.subCycles = buildSubCycleClustersForPool(pk, g.anchorReset, g.starts, persistedResets);
    }
    normalizedByPool.set(pk, groups);
    allCycles.push(...groups);
  }
  allCycles.sort((a, b) => a.anchorReset - b.anchorReset);

  const matchCycleByTime = (cycles, genAt) => {
    if (!Number.isFinite(genAt) || !cycles?.length) return null;
    const sortedAsc = [...cycles].sort((a, b) => a.anchorReset - b.anchorReset);
    for (const c of sortedAsc) {
      if (genAt >= c.anchorReset - WEEKLY_MS - CLOCK_SKEW_MS && genAt <= c.anchorReset + CYCLE_TOLERANCE_MS) {
        const subs = [...(c.subCycles || [])].sort((a, b) => b.startMs - a.startMs);
        const hitSub = subs.find(sc => genAt >= sc.startMs - CLOCK_SKEW_MS);
        return hitSub || c;
      }
    }
    return null;
  };

  const bucketsByWeek = new Map();
  for (const r of reports) {
    if (!r || !r.memberId || !r.pools) continue;
    const genAt = Number(r.generatedAtMs);
    const slices = new Map();

    for (const [pk, p] of Object.entries(r.pools)) {
      if (!p) continue;
      let targetWk = '';
      const rst = Number(p.reset);
      if (Number.isFinite(rst) && rst > 0) {
        const hit = (normalizedByPool.get(pk) || []).find(c => Math.abs(c.anchorReset - rst) <= CYCLE_TOLERANCE_MS);
        if (hit) {
          if (isCustomCycleStart(p.start, hit.anchorReset) && hit.subCycles?.length > 0) {
            const sub = hit.subCycles.find(sc =>
              Math.abs(p.start - sc.startMs) <= REFILL_CLUSTER_TOLERANCE_MS
              || (p.start >= sc.startMs - REFILL_CLUSTER_TOLERANCE_MS && p.start <= sc.maxStartMs + REFILL_CLUSTER_TOLERANCE_MS)
            ) || hit.subCycles[hit.subCycles.length - 1];
            targetWk = sub.weekKey;
          } else {
            targetWk = hit.baseWeekKey;
          }
        } else {
          targetWk = isCustomCycleStart(p.start, rst) ? `${resolveWeekKey(rst)}_r2` : resolveWeekKey(rst);
        }
      } else {
        const hitSamePool = matchCycleByTime(normalizedByPool.get(pk), genAt);
        const hitAny = hitSamePool || matchCycleByTime(allCycles, genAt);
        targetWk = hitAny?.weekKey || r.weekKey || selfReport?.weekKey || '';
      }
      if (!targetWk) continue;
      if (!slices.has(targetWk)) slices.set(targetWk, {});
      slices.get(targetWk)[pk] = p;
    }

    for (const [wk, poolSlice] of slices.entries()) {
      if (!bucketsByWeek.has(wk)) bucketsByWeek.set(wk, []);
      bucketsByWeek.get(wk).push({
        ...r,
        weekKey: wk,
        pools: poolSlice
      });
    }
  }

  const refNow = Math.max(Number(now) || Date.now(), Number(selfReport?.generatedAtMs) || 0);
  for (const [wk, grp] of bucketsByWeek.entries()) {
    store.upsertWeeklySnapshot({ weekKey: wk, reports: grp, now: refNow });
  }
}

/**
 * 从本地缓存读取全部家庭成员周报并合入本机最新数据（不因跨周或超时自动删除任何成员）
 */
export function buildSyncedReports(store, selfReport, now = Date.now()) {
  const refNow = Math.max(Number(now) || Date.now(), Number(selfReport?.generatedAtMs) || 0);
  const cached = store.readSyncCache();
  const removedMembers = store.getConfig()?.sync?.removedMembers || {};
  const byMember = new Map();
  for (const r of cached.reports || []) {
    if (!r || !r.memberId || !r.pools) continue;
    if (!isValidReportTimestamp(r.generatedAtMs, refNow)) continue;
    if (isMemberRemoved(r, removedMembers)) continue;
    const prev = byMember.get(r.memberId);
    if (!prev || (r.generatedAtMs || 0) >= (prev.generatedAtMs || 0)) {
      byMember.set(r.memberId, r);
    }
  }
  if (selfReport && selfReport.memberId) {
    byMember.set(selfReport.memberId, selfReport);
  }
  return [...byMember.values()];
}

/**
 * 从家庭成员报告中解析统一的标准周标识（优先采用组内任一成员携带的官方 resetTime；存在同周期重置时追加 _r{epoch}）
 */
export function resolveCanonicalWeekKey(reports = [], fallbackWeekKey = '', persistedResets = []) {
  let latestReset = null;
  let latestPoolKey = '';
  for (const r of reports || []) {
    if (!r || !r.pools) continue;
    for (const pk of ['gemini', '3p']) {
      const rst = r.pools[pk]?.reset;
      if (Number.isFinite(rst) && rst > 0 && (latestReset == null || rst > latestReset)) {
        latestReset = rst;
        latestPoolKey = pk;
      }
    }
  }
  if (Number.isFinite(latestReset)) {
    const baseKey = resolveWeekKey(latestReset);
    const customStarts = [];
    for (const r of reports || []) {
      const p = r?.pools?.[latestPoolKey];
      if (!p || !Number.isFinite(p.reset) || Math.abs(p.reset - latestReset) > CYCLE_TOLERANCE_MS) continue;
      if (isCustomCycleStart(p.start, latestReset)) {
        customStarts.push(p.start);
      }
    }
    const subs = buildSubCycleClustersForPool(latestPoolKey, latestReset, customStarts, persistedResets);
    if (subs.length > 0) {
      return subs[subs.length - 1].weekKey;
    }
    return baseKey;
  }
  return fallbackWeekKey || reports?.[0]?.weekKey || '';
}

/**
 * 执行一次双向（或仅上传/仅拉取）端到端加密家庭同步：上传与拉取并行以缩短延迟
 */
export async function syncFamilyRoom({
  bindCode,
  overview,
  store,
  fetchImpl = fetch,
  forcePush = false,
  pullOnly = false,
  pushOnly = false,
  now = Date.now()
} = {}) {
  const { roomId, keyHex, relayUrl } = decodeBindCode(bindCode);
  const topicUrl = `${relayUrl}/agyfq-${roomId}`;
  const syncCfg = store.getConfig().sync || {};
  const activeAccountId = overview?.activeAccountId || overview?.report?.accountId || '';
  let familyAccountId = syncCfg.familyAccountId || '';
  if (!familyAccountId && activeAccountId) {
    familyAccountId = activeAccountId;
  }
  const accountMismatch = Boolean(familyAccountId && activeAccountId && activeAccountId !== familyAccountId);
  const fingerprint = computeUsageFingerprint(overview);

  const shouldPush = !pullOnly && !accountMismatch && (forcePush || fingerprint !== syncCfg.lastPushedFingerprint);
  const shouldPull = !pushOnly;

  let pushed = false;
  let lastPushAtMs = syncCfg.lastPushAtMs || 0;
  let lastPushedFingerprint = syncCfg.lastPushedFingerprint || '';
  let pulledCount = 0;

  const pushTask = async () => {
    if (!shouldPush) return;
    const rawToken = overview.token || encodeWeeklyToken(overview.report);
    const encrypted = encryptTokenPayload(rawToken, keyHex);
    const res = await fetchImpl(topicUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      body: encrypted,
      signal: AbortSignal.timeout(6000)
    });
    if (!res.ok) {
      throw new Error(`同步提交失败 (${res.status})`);
    }
    pushed = true;
    lastPushAtMs = now;
    lastPushedFingerprint = fingerprint;
  };

  const pullTask = async () => {
    if (!shouldPull) return '';
    const pullRes = await fetchImpl(`${topicUrl}/json?poll=1&since=all`, {
      method: 'GET',
      signal: AbortSignal.timeout(6000)
    });
    if (!pullRes.ok) {
      throw new Error(`拉取家人数据失败 (${pullRes.status})`);
    }
    return pullRes.text();
  };

  const [, ndjson] = await Promise.all([pushTask(), pullTask()]);

  const cached = store.readSyncCache();
  const removedMembers = { ...(syncCfg.removedMembers || {}) };
  let removedChanged = false;
  const byMember = new Map();
  for (const r of cached.reports || []) {
    if (!r || !r.memberId || !r.pools) continue;
    if (!isValidReportTimestamp(r.generatedAtMs, now)) continue;
    if (isMemberRemoved(r, removedMembers)) continue;
    byMember.set(r.memberId, r);
  }

  if (ndjson) {
    for (const line of ndjson.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      let evt;
      try {
        evt = JSON.parse(trimmed);
      } catch {
        continue;
      }
      if (evt.event !== 'message' || typeof evt.message !== 'string') continue;
      try {
        const rep = decryptTokenPayload(evt.message, keyHex);
        if (!isValidReportTimestamp(rep.generatedAtMs, now)) continue;
        if (isMemberRemoved(rep, removedMembers)) continue;
        if (removedMembers[rep.memberId]) {
          delete removedMembers[rep.memberId];
          removedChanged = true;
        }
        pulledCount++;
        const prev = byMember.get(rep.memberId);
        if (!prev || (rep.generatedAtMs || 0) >= (prev.generatedAtMs || 0)) {
          byMember.set(rep.memberId, rep);
        }
      } catch {
        // 跳过无法解密的非本组消息或损坏消息
      }
    }
  }

  if (overview?.report?.memberId && (!accountMismatch || overview?.targetAccountId === familyAccountId)) {
    byMember.set(overview.report.memberId, overview.report);
  }
  const allReports = [...byMember.values()];

  try {
    const syncAcct = familyAccountId || activeAccountId || '';
    const localPools = overview?.report?.detailedPools?.length
      ? overview.report.detailedPools
      : Object.entries(overview?.report?.pools || {}).map(([key, p]) => ({
          key,
          remainingFraction: p?.rem ?? null,
          lastSampleAtMs: p?.at ?? 0,
          lastAt: p?.at ?? 0
        }));
    syncSharedCycleResetsFromReports(store, allReports, syncAcct, now, { localPools });
  } catch {
    // 共享锚点写入异常不影响同步主流程
  }

  store.writeSyncCache({ updatedAtMs: now, reports: allReports });
  try {
    persistCycleArchives(store, allReports, overview?.report, now);
  } catch {
    // 归档持久化异常不影响同步主流程
  }
  store.updateConfig({
    sync: {
      ...(familyAccountId && !syncCfg.familyAccountId ? { familyAccountId } : {}),
      lastPushedFingerprint,
      lastPushAtMs,
      lastPullAtMs: shouldPull ? now : (syncCfg.lastPullAtMs || 0),
      ...(removedChanged ? { removedMembers } : {})
    }
  });

  return {
    pushed,
    accountMismatch,
    pulledCount,
    reports: allReports,
    lastPushAtMs,
    lastPullAtMs: shouldPull ? now : (syncCfg.lastPullAtMs || 0)
  };
}

/**
 * 活跃期按用户设定间隔自动同步的调度器（无新消耗时彻底跳过，零网络请求）
 */
export function createSyncScheduler({
  env = process.env,
  home = homedir(),
  pluginDataDir,
  fetchImpl = fetch,
  collectOverview = collectLocalOverview
} = {}) {
  const dataDir = pluginDataDir || getPluginDataDir(env, home);
  const store = createFamilyStore(dataDir);
  let timer = null;
  let running = false;

  async function tick(now = Date.now()) {
    if (running) return { skipped: 'busy' };
    running = true;
    try {
      const cfg = store.getConfig();
      const sync = cfg.sync || {};
      if (!sync.enabled || !sync.bindCode) {
        return { skipped: 'disabled' };
      }

      const intervalMin = Math.max(1, Math.min(1440, Number(sync.intervalMin) || 15));
      const intervalMs = intervalMin * 60 * 1000;
      const lastActivityAt = Math.max(Number(sync.lastPushAtMs) || 0, Number(sync.lastPullAtMs) || 0);
      if (lastActivityAt > 0 && now - lastActivityAt < intervalMs) {
        return { skipped: 'interval' };
      }

      const overview = collectOverview({
        env,
        home,
        pluginDataDir: dataDir,
        ...(sync.familyAccountId ? { targetAccountId: sync.familyAccountId } : {}),
        now
      });
      const cached = store.readSyncCache();
      const hasCorruptCache = (cached.reports || []).some(
        r => r && r.memberId && !isValidReportTimestamp(r.generatedAtMs, now)
      );
      let latestKnownResetMs = null;
      for (const r of [overview?.report, ...(cached.reports || [])]) {
        const rst = getReportAnchorResetMs(r);
        if (Number.isFinite(rst) && rst > 0 && (latestKnownResetMs == null || rst > latestKnownResetMs)) {
          latestKnownResetMs = rst;
        }
      }
      const needsCycleRefreshPull = Number.isFinite(latestKnownResetMs)
        && now > latestKnownResetMs + 60_000
        && (Number(sync.lastPullAtMs) || 0) < latestKnownResetMs + 60_000;
      const needsRefreshPull = hasCorruptCache || needsCycleRefreshPull;

      if (overview?.accountMismatch) {
        if (needsRefreshPull) {
          const res = await syncFamilyRoom({
            bindCode: sync.bindCode,
            overview,
            store,
            fetchImpl,
            pullOnly: true,
            now
          });
          return { synced: true, pullOnly: true, ...res };
        }
        return { skipped: 'account_mismatch' };
      }
      const fingerprint = computeUsageFingerprint(overview);
      if (fingerprint === sync.lastPushedFingerprint) {
        if (needsRefreshPull) {
          const res = await syncFamilyRoom({
            bindCode: sync.bindCode,
            overview,
            store,
            fetchImpl,
            pullOnly: true,
            now
          });
          return { synced: true, pullOnly: true, ...res };
        }
        // 用量没有任何变化（闲置状态），不发任何网络请求
        return { skipped: 'idle' };
      }

      const res = await syncFamilyRoom({
        bindCode: sync.bindCode,
        overview,
        store,
        fetchImpl,
        forcePush: true,
        now
      });
      return { synced: true, ...res };
    } catch (err) {
      return { skipped: 'error', error: err.message };
    } finally {
      running = false;
    }
  }

  function start() {
    if (timer) return;
    // 启动后延迟 8 秒做一次检查，之后每 60 秒检查是否到达用户设定间隔且产生新消耗
    const initTimer = setTimeout(() => void tick(), 8000);
    initTimer.unref?.();
    timer = setInterval(() => void tick(), 60 * 1000);
    timer.unref?.();
  }

  function stop() {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }

  return { tick, start, stop };
}
