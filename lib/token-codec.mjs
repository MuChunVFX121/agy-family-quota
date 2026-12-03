import { createHash } from 'node:crypto';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { resolveWeekKey } from './calculator.mjs';
import { WEEKLY_MS } from './powertools-reader.mjs';

const V1_PREFIX = 'AGYFQ1:';
const V2_PREFIX = 'FQ2:';
const TOKEN_REGEX = /FQ2:[A-Za-z0-9_-]{12,}|AGYFQ1:[A-Za-z0-9_-]+\.[0-9a-f]{6}/g;

const EPOCH_SEC = Math.floor(Date.UTC(2025, 0, 1) / 1000);
const EPOCH_MIN = Math.floor(EPOCH_SEC / 60);

const POOL_CODE_TO_KEY = ['gemini', '3p', 'argon'];
const POOL_KEY_TO_CODE = { gemini: 0, '3p': 1, argon: 2 };

function checksumHex(encodedPayload) {
  return createHash('sha256').update(encodedPayload).digest('hex').slice(0, 6);
}

function checksum2Bytes(buf) {
  return createHash('sha256').update(buf).digest().subarray(0, 2);
}

function writeUvarint(out, value) {
  let n = BigInt(Math.max(0, Math.round(Number(value) || 0)));
  while (n >= 0x80n) {
    out.push(Number((n & 0x7fn) | 0x80n));
    n >>= 7n;
  }
  out.push(Number(n));
}

function readUvarint(buf, state) {
  let value = 0n;
  let shift = 0n;
  while (state.offset < buf.length && shift < 70n) {
    const byte = buf[state.offset++];
    value |= BigInt(byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) return Number(value);
    shift += 7n;
  }
  throw new Error('口令数据损坏：varint 解析失败');
}

function encodeV2(report) {
  const bytes = [];
  bytes.push(2); // 版本号 2

  const memberIdStr = String(report.memberId || 'local').slice(0, 24);
  const isHex4 = /^[0-9a-f]{8}$/i.test(memberIdStr);
  const idFlags = isHex4 ? 1 : 0;
  bytes.push(idFlags);
  if (isHex4) {
    const rawId = Buffer.from(memberIdStr, 'hex');
    bytes.push(...rawId);
  } else {
    const idBuf = Buffer.from(memberIdStr, 'utf8');
    bytes.push(Math.min(255, idBuf.length));
    bytes.push(...idBuf.subarray(0, 255));
  }

  const genSec = Math.round((Number(report.generatedAtMs) || Date.now()) / 1000);
  writeUvarint(bytes, Math.max(0, genSec - EPOCH_SEC));

  const nameBuf = Buffer.from(String(report.memberName || '成员').trim().slice(0, 24) || '成员', 'utf8');
  bytes.push(Math.min(255, nameBuf.length));
  bytes.push(...nameBuf.subarray(0, 255));

  // 只编码有数据或有剩余比例的非空周池，大幅缩短体积
  const activeEntries = Object.entries(report.pools || {}).filter(([, p]) => {
    if (!p || typeof p !== 'object') return false;
    const hasUsage = (Number(p.req) || 0) > 0 || (Number(p.in) || 0) > 0 || (Number(p.out) || 0) > 0;
    const hasRem = p.rem != null && Number.isFinite(p.rem);
    return hasUsage || hasRem;
  });

  bytes.push(Math.min(255, activeEntries.length));
  for (const [key, p] of activeEntries.slice(0, 255)) {
    const code = POOL_KEY_TO_CODE[key];
    if (code != null) {
      bytes.push(code);
    } else {
      bytes.push(255);
      const kBuf = Buffer.from(key, 'utf8');
      bytes.push(Math.min(255, kBuf.length));
      bytes.push(...kBuf.subarray(0, 255));
    }

    const hasReset = Number.isFinite(p.reset);
    const hasRem = p.rem != null && Number.isFinite(p.rem);
    const hasUsage = (Number(p.req) || 0) > 0 || (Number(p.in) || 0) > 0 || (Number(p.out) || 0) > 0 || (Number(p.cr) || 0) > 0;
    const pFlags = (hasReset ? 1 : 0) | (hasRem ? 2 : 0) | (hasUsage ? 4 : 0);
    bytes.push(pFlags);

    if (hasReset) {
      const resetMin = Math.round(p.reset / 60000);
      writeUvarint(bytes, Math.max(0, resetMin - EPOCH_MIN));
    }
    if (hasRem) {
      const remBps = Math.max(0, Math.min(10000, Math.round(p.rem * 10000)));
      writeUvarint(bytes, remBps);
    }
    if (hasUsage) {
      writeUvarint(bytes, p.in || 0);
      writeUvarint(bytes, p.cr || 0);
      writeUvarint(bytes, p.out || 0);
      writeUvarint(bytes, p.req || 0);
    }
  }

  const bodyBuf = Buffer.from(bytes);
  const sig = checksum2Bytes(bodyBuf);
  return V2_PREFIX + Buffer.concat([bodyBuf, sig]).toString('base64url');
}

function decodeV2(tokenStr) {
  const b64 = tokenStr.slice(V2_PREFIX.length);
  let fullBuf;
  try {
    fullBuf = Buffer.from(b64, 'base64url');
  } catch {
    throw new Error('口令 Base64 解码失败');
  }
  if (fullBuf.length < 10) {
    throw new Error('口令长度异常，可能复制不完整');
  }

  const bodyBuf = fullBuf.subarray(0, fullBuf.length - 2);
  const actualSig = fullBuf.subarray(fullBuf.length - 2);
  const expectedSig = checksum2Bytes(bodyBuf);
  if (!actualSig.equals(expectedSig)) {
    throw new Error('口令校验码不匹配，可能复制不完整或被修改');
  }

  const state = { offset: 0 };
  const version = bodyBuf[state.offset++];
  if (version !== 2) {
    throw new Error(`不支持的口令版本: ${version}`);
  }

  const idFlags = bodyBuf[state.offset++];
  let memberId;
  if ((idFlags & 1) === 1) {
    if (state.offset + 4 > bodyBuf.length) throw new Error('口令成员 ID 截断');
    memberId = bodyBuf.subarray(state.offset, state.offset + 4).toString('hex');
    state.offset += 4;
  } else {
    const idLen = bodyBuf[state.offset++];
    if (state.offset + idLen > bodyBuf.length) throw new Error('口令成员 ID 截断');
    memberId = bodyBuf.subarray(state.offset, state.offset + idLen).toString('utf8');
    state.offset += idLen;
  }

  const genDeltaSec = readUvarint(bodyBuf, state);
  const generatedAtMs = (EPOCH_SEC + genDeltaSec) * 1000;

  const nameLen = bodyBuf[state.offset++];
  if (state.offset + nameLen > bodyBuf.length) throw new Error('口令昵称截断');
  const memberName = bodyBuf.subarray(state.offset, state.offset + nameLen).toString('utf8') || '成员';
  state.offset += nameLen;

  const poolCount = bodyBuf[state.offset++];
  const pools = {};
  let anchorReset = null;

  for (let i = 0; i < poolCount; i++) {
    if (state.offset >= bodyBuf.length) throw new Error('口令周池列表截断');
    const code = bodyBuf[state.offset++];
    let key;
    if (code < POOL_CODE_TO_KEY.length) {
      key = POOL_CODE_TO_KEY[code];
    } else if (code === 255) {
      const kLen = bodyBuf[state.offset++];
      if (state.offset + kLen > bodyBuf.length) throw new Error('口令周池名截断');
      key = bodyBuf.subarray(state.offset, state.offset + kLen).toString('utf8');
      state.offset += kLen;
    } else {
      throw new Error(`未知周池编号: ${code}`);
    }

    const pFlags = bodyBuf[state.offset++];
    let reset = null;
    let start = null;
    if ((pFlags & 1) !== 0) {
      const resetDeltaMin = readUvarint(bodyBuf, state);
      reset = (EPOCH_MIN + resetDeltaMin) * 60000;
      start = reset - WEEKLY_MS;
      if (anchorReset == null || key === 'gemini') anchorReset = reset;
    }
    let rem = null;
    if ((pFlags & 2) !== 0) {
      const remBps = readUvarint(bodyBuf, state);
      rem = Math.max(0, Math.min(1, remBps / 10000));
    }
    let input = 0;
    let cr = 0;
    let out = 0;
    let req = 0;
    if ((pFlags & 4) !== 0) {
      input = readUvarint(bodyBuf, state);
      cr = readUvarint(bodyBuf, state);
      out = readUvarint(bodyBuf, state);
      req = readUvarint(bodyBuf, state);
    }

    pools[key] = {
      reset,
      start,
      rem,
      at: rem != null ? generatedAtMs : null,
      in: input,
      cr,
      out,
      th: 0,
      req
    };
  }

  return {
    v: 2,
    memberId,
    memberName,
    generatedAtMs,
    weekKey: resolveWeekKey(anchorReset, generatedAtMs),
    pools
  };
}

function decodeV1(raw) {
  const rest = raw.slice(V1_PREFIX.length);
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
 * 将个人周报编码为超短紧凑二进制口令 `FQ2:<base64url>`（约 50~70 字符）
 * 严格剔除邮箱、路径、会话内容，仅保留统计数值。
 */
export function encodeWeeklyToken(report, options = {}) {
  if (!report || !report.pools) {
    throw new Error('无效的周报数据，无法生成口令');
  }
  if (options.legacyV1) {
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
    return `${V1_PREFIX}${body}.${checksumHex(body)}`;
  }
  return encodeV2(report);
}

/**
 * 解码并校验口令（同时支持新版超短 `FQ2:` 与旧版 `AGYFQ1:`）
 */
export function decodeWeeklyToken(tokenStr) {
  const raw = String(tokenStr || '').trim();
  if (raw.startsWith(V2_PREFIX)) return decodeV2(raw);
  if (raw.startsWith(V1_PREFIX)) return decodeV1(raw);
  throw new Error('口令格式错误：必须以 FQ2: 或 AGYFQ1: 开头');
}

/**
 * 从混杂群聊文本中自动提取全部 `FQ2:...` / `AGYFQ1:...` 口令并解码去重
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
