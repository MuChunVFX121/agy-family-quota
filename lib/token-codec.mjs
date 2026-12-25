import { createHash } from 'node:crypto';
import { resolveWeekKey } from './calculator.mjs';
import { WEEKLY_MS } from './powertools-reader.mjs';

const V2_PREFIX = 'FQ2:';
const EPOCH_SEC = Math.floor(Date.UTC(2025, 0, 1) / 1000);
const EPOCH_MIN = Math.floor(EPOCH_SEC / 60);

const POOL_CODE_TO_KEY = ['gemini', '3p', 'argon'];
const POOL_KEY_TO_CODE = { gemini: 0, '3p': 1, argon: 2 };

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
  throw new Error('载荷数据损坏：varint 解析失败');
}

/**
 * 将个人周报编码为紧凑二进制载荷 `FQ2:<base64url>`（供端到端加密同步使用）
 * 严格剔除邮箱、路径、会话内容，仅保留统计数值。
 */
export function encodeWeeklyToken(report) {
  if (!report || !report.pools) {
    throw new Error('无效的周报数据');
  }

  const bytes = [];
  bytes.push(2);

  const memberIdStr = String(report.memberId || 'local').slice(0, 24);
  const accountIdStr = String(report.accountId || '').trim().toLowerCase();
  const hasAccountHex4 = /^[0-9a-f]{8}$/.test(accountIdStr);
  const isHex4 = /^[0-9a-f]{8}$/i.test(memberIdStr);
  bytes.push((isHex4 ? 1 : 0) | (hasAccountHex4 ? 2 : 0));
  if (isHex4) {
    bytes.push(...Buffer.from(memberIdStr, 'hex'));
  } else {
    const idBuf = Buffer.from(memberIdStr, 'utf8');
    bytes.push(Math.min(255, idBuf.length));
    bytes.push(...idBuf.subarray(0, 255));
  }
  if (hasAccountHex4) {
    bytes.push(...Buffer.from(accountIdStr, 'hex'));
  }

  const genSec = Math.round((Number(report.generatedAtMs) || Date.now()) / 1000);
  writeUvarint(bytes, Math.max(0, genSec - EPOCH_SEC));

  const nameBuf = Buffer.from(String(report.memberName || '成员').trim().slice(0, 24) || '成员', 'utf8');
  bytes.push(Math.min(255, nameBuf.length));
  bytes.push(...nameBuf.subarray(0, 255));

  const activeEntries = Object.entries(report.pools || {}).filter(([, p]) => {
    if (!p || typeof p !== 'object') return false;
    const hasUsage = (Number(p.req) || 0) > 0 || (Number(p.in) || 0) > 0 || (Number(p.out) || 0) > 0;
    const hasRem = p.rem != null && Number.isFinite(p.rem);
    return hasUsage || hasRem;
  }).slice(0, 255);

  bytes.push(activeEntries.length);
  const customStarts = [];
  for (let i = 0; i < activeEntries.length; i++) {
    const [key, p] = activeEntries[i];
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
    bytes.push((hasReset ? 1 : 0) | (hasRem ? 2 : 0) | (hasUsage ? 4 : 0));

    if (hasReset) {
      const resetMin = Math.round(p.reset / 60000);
      writeUvarint(bytes, Math.max(0, resetMin - EPOCH_MIN));
      if (
        Number.isFinite(p.start)
        && p.start > p.reset - WEEKLY_MS + 5 * 60 * 1000
        && p.start < p.reset
      ) {
        customStarts.push({ poolIndex: i, startMin: Math.round(p.start / 60000) });
      }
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

  // 向后兼容尾缀扩展（0xE1）：携带同周期重置后的自定义 start；旧版解码器读完 poolCount 即返回，零错位零报错
  if (customStarts.length > 0) {
    bytes.push(0xE1);
    bytes.push(customStarts.length);
    for (const cs of customStarts) {
      bytes.push(cs.poolIndex);
      writeUvarint(bytes, Math.max(0, cs.startMin - EPOCH_MIN));
    }
  }

  const bodyBuf = Buffer.from(bytes);
  const sig = checksum2Bytes(bodyBuf);
  return V2_PREFIX + Buffer.concat([bodyBuf, sig]).toString('base64url');
}

/**
 * 解码并校验紧凑二进制载荷 `FQ2:`
 */
export function decodeWeeklyToken(tokenStr) {
  const raw = String(tokenStr || '').trim();
  if (!raw.startsWith(V2_PREFIX)) {
    throw new Error('载荷格式错误：必须以 FQ2: 开头');
  }

  const b64 = raw.slice(V2_PREFIX.length);
  let fullBuf;
  try {
    fullBuf = Buffer.from(b64, 'base64url');
  } catch {
    throw new Error('载荷 Base64 解码失败');
  }
  if (fullBuf.length < 10) {
    throw new Error('载荷长度异常');
  }

  const bodyBuf = fullBuf.subarray(0, fullBuf.length - 2);
  const actualSig = fullBuf.subarray(fullBuf.length - 2);
  if (!actualSig.equals(checksum2Bytes(bodyBuf))) {
    throw new Error('载荷校验码不匹配');
  }

  const state = { offset: 0 };
  const version = bodyBuf[state.offset++];
  if (version !== 2) {
    throw new Error(`不支持的载荷版本: ${version}`);
  }

  const idFlags = bodyBuf[state.offset++];
  let memberId;
  if ((idFlags & 1) === 1) {
    if (state.offset + 4 > bodyBuf.length) throw new Error('成员 ID 截断');
    memberId = bodyBuf.subarray(state.offset, state.offset + 4).toString('hex');
    state.offset += 4;
  } else {
    const idLen = bodyBuf[state.offset++];
    if (state.offset + idLen > bodyBuf.length) throw new Error('成员 ID 截断');
    memberId = bodyBuf.subarray(state.offset, state.offset + idLen).toString('utf8');
    state.offset += idLen;
  }
  let accountId = '';
  if ((idFlags & 2) !== 0) {
    if (state.offset + 4 > bodyBuf.length) throw new Error('账号 ID 截断');
    accountId = bodyBuf.subarray(state.offset, state.offset + 4).toString('hex');
    state.offset += 4;
  }

  const genDeltaSec = readUvarint(bodyBuf, state);
  const generatedAtMs = (EPOCH_SEC + genDeltaSec) * 1000;

  const nameLen = bodyBuf[state.offset++];
  if (state.offset + nameLen > bodyBuf.length) throw new Error('昵称截断');
  const memberName = bodyBuf.subarray(state.offset, state.offset + nameLen).toString('utf8') || '成员';
  state.offset += nameLen;

  const poolCount = bodyBuf[state.offset++];
  const pools = {};
  const poolKeysOrdered = [];
  let anchorReset = null;

  for (let i = 0; i < poolCount; i++) {
    if (state.offset >= bodyBuf.length) throw new Error('周池列表截断');
    const code = bodyBuf[state.offset++];
    let key;
    if (code < POOL_CODE_TO_KEY.length) {
      key = POOL_CODE_TO_KEY[code];
    } else if (code === 255) {
      const kLen = bodyBuf[state.offset++];
      if (state.offset + kLen > bodyBuf.length) throw new Error('周池名截断');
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
    poolKeysOrdered.push(key);
  }

  // 解析可选尾缀扩展（0xE1）：还原同周期重置后的自定义 start
  if (state.offset < bodyBuf.length && bodyBuf[state.offset] === 0xE1) {
    state.offset++;
    if (state.offset < bodyBuf.length) {
      const extCount = bodyBuf[state.offset++];
      for (let i = 0; i < extCount && state.offset < bodyBuf.length; i++) {
        const poolIdx = bodyBuf[state.offset++];
        const startDeltaMin = readUvarint(bodyBuf, state);
        const targetKey = poolKeysOrdered[poolIdx];
        const targetPool = targetKey ? pools[targetKey] : null;
        const customStart = (EPOCH_MIN + startDeltaMin) * 60000;
        if (
          targetPool
          && Number.isFinite(targetPool.reset)
          && customStart > targetPool.reset - WEEKLY_MS
          && customStart < targetPool.reset
        ) {
          targetPool.start = customStart;
        }
      }
    }
  }

  return {
    v: 2,
    memberId,
    ...(accountId ? { accountId } : {}),
    memberName,
    generatedAtMs,
    weekKey: resolveWeekKey(anchorReset, generatedAtMs),
    pools
  };
}
