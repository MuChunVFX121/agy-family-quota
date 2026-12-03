import { createHash } from 'node:crypto';
import { deflateRawSync, inflateRawSync } from 'node:zlib';

const TOKEN_PREFIX = 'AGYFQ1:';
const TOKEN_REGEX = /AGYFQ1:[A-Za-z0-9_-]+\.[0-9a-f]{6}/g;

function checksumHex(encodedPayload) {
  return createHash('sha256').update(encodedPayload).digest('hex').slice(0, 6);
}

/**
 * 将个人周报精简并编码为高密度离线口令 `AGYFQ1:<base64url>.<sig>`
 * 严格剔除邮箱、路径、会话内容，只保留统计数值。
 */
export function encodeWeeklyToken(report) {
  if (!report || !report.pools) {
    throw new Error('无效的周报数据，无法生成口令');
  }

  const compactPools = {};
  for (const [key, pool] of Object.entries(report.pools)) {
    if (!pool) continue;
    compactPools[key] = {
      r: Number.isFinite(pool.reset) ? Math.round(pool.reset) : null,
      s: Number.isFinite(pool.start) ? Math.round(pool.start) : null,
      f: pool.rem != null && Number.isFinite(pool.rem) ? Number(pool.rem.toFixed(6)) : null,
      a: Number.isFinite(pool.at) ? Math.round(pool.at) : null,
      i: Math.max(0, Math.round(Number(pool.in) || 0)),
      c: Math.max(0, Math.round(Number(pool.cr) || 0)),
      o: Math.max(0, Math.round(Number(pool.out) || 0)),
      t: Math.max(0, Math.round(Number(pool.th) || 0)),
      q: Math.max(0, Math.round(Number(pool.req) || 0))
    };
  }

  const payload = {
    v: 1,
    id: String(report.memberId || 'local').slice(0, 24),
    n: String(report.memberName || '成员').trim().slice(0, 24) || '成员',
    g: Math.round(Number(report.generatedAtMs) || Date.now()),
    w: String(report.weekKey || ''),
    p: compactPools
  };

  const compressed = deflateRawSync(Buffer.from(JSON.stringify(payload), 'utf8'));
  const body = compressed.toString('base64url');
  const sig = checksumHex(body);
  return `${TOKEN_PREFIX}${body}.${sig}`;
}

/**
 * 解码并校验单条 `AGYFQ1:...` 口令
 */
export function decodeWeeklyToken(tokenStr) {
  const raw = String(tokenStr || '').trim();
  if (!raw.startsWith(TOKEN_PREFIX)) {
    throw new Error('口令格式错误：必须以 AGYFQ1: 开头');
  }

  const rest = raw.slice(TOKEN_PREFIX.length);
  const dotIdx = rest.lastIndexOf('.');
  if (dotIdx <= 0 || dotIdx === rest.length - 1) {
    throw new Error('口令格式损坏：缺少校验码');
  }

  const body = rest.slice(0, dotIdx);
  const sig = rest.slice(dotIdx + 1).toLowerCase();
  if (checksumHex(body) !== sig) {
    throw new Error('口令校验码不匹配，可能复制不完整或被修改');
  }

  let payload;
  try {
    const jsonBuf = inflateRawSync(Buffer.from(body, 'base64url'));
    payload = JSON.parse(jsonBuf.toString('utf8'));
  } catch {
    throw new Error('口令解压或 JSON 解析失败');
  }

  if (!payload || payload.v !== 1 || typeof payload.id !== 'string' || !payload.p || typeof payload.p !== 'object') {
    throw new Error('不支持的口令数据结构');
  }

  const pools = {};
  for (const [key, p] of Object.entries(payload.p)) {
    if (!p || typeof p !== 'object') continue;
    pools[key] = {
      reset: Number.isFinite(p.r) ? p.r : null,
      start: Number.isFinite(p.s) ? p.s : null,
      rem: typeof p.f === 'number' && Number.isFinite(p.f) ? Math.max(0, Math.min(1, p.f)) : null,
      at: Number.isFinite(p.a) ? p.a : null,
      in: Math.max(0, Number(p.i) || 0),
      cr: Math.max(0, Number(p.c) || 0),
      out: Math.max(0, Number(p.o) || 0),
      th: Math.max(0, Number(p.t) || 0),
      req: Math.max(0, Number(p.q) || 0)
    };
  }

  return {
    v: 1,
    memberId: String(payload.id),
    memberName: String(payload.n || '成员').trim() || '成员',
    generatedAtMs: Number.isFinite(payload.g) ? payload.g : Date.now(),
    weekKey: String(payload.w || ''),
    pools
  };
}

/**
 * 从混杂群聊文本中自动提取全部 `AGYFQ1:...` 口令并解码去重
 */
export function extractTokensFromText(rawText = '') {
  const text = String(rawText || '');
  const matches = text.match(TOKEN_REGEX) || [];
  const byMember = new Map();
  const errors = [];

  for (const token of matches) {
    try {
      const report = decodeWeeklyToken(token);
      const prev = byMember.get(report.memberId);
      if (!prev || (report.generatedAtMs || 0) >= (prev.generatedAtMs || 0)) {
        byMember.set(report.memberId, report);
      }
    } catch (err) {
      errors.push({
        token: token.slice(0, 24) + '...',
        message: err.message
      });
    }
  }

  return {
    totalFound: matches.length,
    reports: [...byMember.values()],
    errors
  };
}
