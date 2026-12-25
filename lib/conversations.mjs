import { createRequire } from 'node:module';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fields, first, nested, string, milliseconds } from './protobuf.mjs';

let DatabaseSync;
try {
  ({ DatabaseSync } = process.getBuiltinModule?.('node:sqlite')
    || (typeof import.meta?.url === 'string' && import.meta.url.startsWith('file:')
      ? createRequire(import.meta.url)('node:sqlite')
      : {}));
} catch {
  DatabaseSync = null;
}

const dbCache = new Map();
const eventsCache = new Map();
const DB_CACHE_MAX = 256;
const EVENTS_CACHE_MAX = 4096;

function getDbFileStamp(dbPath) {
  let latestMtime = 0;
  const parts = [];
  for (const p of [dbPath, `${dbPath}-wal`]) {
    try {
      const s = statSync(p);
      parts.push(`${s.mtimeMs}:${s.size}`);
      if (s.mtimeMs > latestMtime) latestMtime = s.mtimeMs;
    } catch {
      parts.push('');
    }
  }
  return { stamp: parts.join('|'), latestMtime };
}

/**
 * 解码单个 gen_metadata 行中的模型调用与 Token 消耗
 */
export function decodeGeneration(bytes) {
  const generation = fields(bytes);
  const chat = nested(generation, 1);
  const usage = nested(chat, 4);

  const stepIndices = (generation.get(2) || []).flatMap(value => {
    if (typeof value === 'number') return [value];
    const indices = [];
    let index = 0;
    let shift = 0;
    for (const byte of value) {
      index |= (byte & 127) << shift;
      if (byte & 128) {
        shift += 7;
      } else {
        indices.push(index);
        index = 0;
        shift = 0;
      }
    }
    return indices;
  });

  let requestId = '';
  for (const entryBytes of chat.get(20) || []) {
    try {
      const entry = fields(entryBytes);
      if (string(entry, 1) === 'request_id') {
        requestId = string(entry, 2);
        break;
      }
    } catch {
      // 忽略异常扩展条目
    }
  }

  return {
    executionId: string(generation, 4),
    error: string(generation, 5),
    stepIndices,
    modelName: string(chat, 21) || string(chat, 19),
    inputTokens: first(usage, 2, 0) || 0,
    cacheReadTokens: first(usage, 5, 0) || 0,
    outputTokens: first(usage, 3, 0) || 0,
    thinkingTokens: first(usage, 9, 0) || 0,
    responseTokens: first(usage, 10, 0) || 0,
    requestId,
    ttftMs: milliseconds(first(chat, 11)),
    streamingMs: milliseconds(first(chat, 12))
  };
}

/**
 * 只读读取单个会话 SQLite 数据库
 */
export function readConversationDb(appDataDir, conversationId) {
  const dbPath = join(appDataDir, 'conversations', `${conversationId}.db`);
  if (!DatabaseSync || !existsSync(dbPath)) return null;

  const { stamp } = getDbFileStamp(dbPath);

  const cached = dbCache.get(dbPath);
  if (cached?.stamp === stamp) return cached.value;

  let db;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    db.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=1000;');

    const generations = [];
    for (const row of db.prepare('SELECT idx, data FROM gen_metadata ORDER BY idx').all()) {
      try {
        generations.push({ index: row.idx, ...decodeGeneration(row.data) });
      } catch {
        // 跳过未写完或损坏的记录
      }
    }

    const times = new Map();
    for (const row of db.prepare('SELECT idx, metadata FROM steps ORDER BY idx').all()) {
      try {
        const f = fields(row.metadata);
        times.set(row.idx, {
          createdMs: milliseconds(first(f, 1))
        });
      } catch {
        // 跳过不完整的 step 元数据
      }
    }

    const value = { generations, times };
    dbCache.set(dbPath, { stamp, value });
    if (dbCache.size > DB_CACHE_MAX) {
      dbCache.delete(dbCache.keys().next().value);
    }
    return value;
  } catch {
    return null;
  } finally {
    try {
      db?.close();
    } catch {
      // 忽略关闭异常
    }
  }
}

/**
 * 从已解析的会话数据库提取标准化请求事件
 */
export function extractRequestEvents(database, conversationId) {
  if (!database?.generations?.length) return [];
  return database.generations
    .filter(g => g.modelName || g.error || g.outputTokens > 0 || g.inputTokens > 0 || g.cacheReadTokens > 0)
    .map(g => {
      const createdTimes = g.stepIndices
        .map(idx => database.times.get(idx)?.createdMs)
        .filter(Number.isFinite);
      const timestampMs = createdTimes.length ? Math.min(...createdTimes) : null;
      const durationMs = g.ttftMs != null && g.streamingMs != null && g.ttftMs + g.streamingMs > 0
        ? g.ttftMs + g.streamingMs
        : 0;
      const billedAtMs = Number.isFinite(timestampMs) ? timestampMs + durationMs : null;

      return {
        id: g.requestId || `${conversationId}:${g.executionId}:${g.index}:${timestampMs}:${g.modelName}`,
        conversationId,
        timestampMs,
        billedAtMs,
        model: g.modelName || '',
        inputTokens: g.inputTokens || 0,
        cacheReadTokens: g.cacheReadTokens || 0,
        outputTokens: g.outputTokens || 0,
        thinkingTokens: g.thinkingTokens || 0,
        responseTokens: g.responseTokens || 0,
        error: g.error || ''
      };
    });
}

/**
 * 扫描本地所有会话数据库，返回按请求 ID 去重后的事件列表
 * 支持可选 minMtimeMs 仅解析近期活跃会话，并基于 eventsCache 缓存精简事件数组避免重复打开 SQLite
 */
export function scanAllConversationRequests(appDataDir, options = {}) {
  const convDir = join(appDataDir, 'conversations');
  if (!existsSync(convDir)) {
    return { requests: [], conversationCount: 0, sqliteAvailable: Boolean(DatabaseSync) };
  }

  let files = [];
  try {
    files = readdirSync(convDir).filter(name => /^[\w-]+\.db$/.test(name));
  } catch {
    return { requests: [], conversationCount: 0, sqliteAvailable: Boolean(DatabaseSync) };
  }

  const minMtimeMs = Number.isFinite(options?.minMtimeMs) ? Number(options.minMtimeMs) : null;
  const unique = new Map();
  for (const file of files) {
    const id = file.slice(0, -3);
    const dbPath = join(convDir, file);
    const { stamp, latestMtime } = getDbFileStamp(dbPath);
    if (minMtimeMs != null && latestMtime > 0 && latestMtime < minMtimeMs) {
      continue;
    }

    let events;
    const cached = eventsCache.get(dbPath);
    if (cached?.stamp === stamp) {
      events = cached.events;
    } else {
      const db = readConversationDb(appDataDir, id);
      if (!db) continue;
      events = extractRequestEvents(db, id);
      eventsCache.set(dbPath, { stamp, events });
      if (eventsCache.size > EVENTS_CACHE_MAX) {
        eventsCache.delete(eventsCache.keys().next().value);
      }
    }

    for (const event of events) {
      if (!unique.has(event.id)) {
        unique.set(event.id, event);
      }
    }
  }

  const requests = [...unique.values()].sort((a, b) => (b.billedAtMs || 0) - (a.billedAtMs || 0));
  return {
    requests,
    conversationCount: files.length,
    sqliteAvailable: Boolean(DatabaseSync)
  };
}

/**
 * 将模型显示名称归类到对应的周额度池 key
 */
export function classifyPool(modelLabel = '', availablePoolKeys = []) {
  const raw = String(modelLabel || '');
  if (/claude|gpt/i.test(raw)) return '3p';
  const hasArgon = availablePoolKeys.includes('argon');
  if (hasArgon && /argon/i.test(raw)) return 'argon';
  if (/gemini|orchestrator/i.test(raw)) return 'gemini';
  return 'other';
}
