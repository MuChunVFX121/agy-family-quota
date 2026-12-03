import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { fields, string } from '../lib/protobuf.mjs';
import { scanAllConversationRequests, classifyPool } from '../lib/conversations.mjs';
import { readPowertoolsWeeklyPools, WEEKLY_MS } from '../lib/powertools-reader.mjs';
import {
  buildPersonalWeeklyReport,
  mergeFamilyReports,
  aggregateMonthlyArchives,
  computeMetricTokens,
  formatGroupSummaryText,
  formatMonthlySummaryText
} from '../lib/calculator.mjs';
import { encodeWeeklyToken, decodeWeeklyToken, extractTokensFromText } from '../lib/token-codec.mjs';
import { getDevToolsPortFile } from '../lib/paths.mjs';
import { createHostActionHandler } from '../lib/titlebar-host.mjs';

function encodeVarint(num) {
  let n = BigInt(num);
  const out = [];
  while (n >= 0x80n) {
    out.push(Number((n & 0x7fn) | 0x80n));
    n >>= 7n;
  }
  out.push(Number(n));
  return Buffer.from(out);
}

function pbField(fieldNum, wireType, payloadBuf) {
  return Buffer.concat([encodeVarint((fieldNum << 3) | wireType), payloadBuf]);
}

function pbVarint(fieldNum, value) {
  return pbField(fieldNum, 0, encodeVarint(value));
}

function pbBytes(fieldNum, buf) {
  return pbField(fieldNum, 2, Buffer.concat([encodeVarint(buf.length), buf]));
}

function pbString(fieldNum, str) {
  return pbBytes(fieldNum, Buffer.from(str, 'utf8'));
}

function pbTimestamp(fieldNum, ms) {
  const sec = Math.floor(ms / 1000);
  const nanos = (ms % 1000) * 1_000_000;
  return pbBytes(fieldNum, Buffer.concat([pbVarint(1, sec), pbVarint(2, nanos)]));
}

test('protobuf 与本地 SQLite 会话数据库只读解码及去重', () => {
  const tempRoot = mkdtempSync(join(tmpdir(), 'agy-fq-db-'));
  try {
    const convDir = join(tempRoot, 'conversations');
    mkdirSync(convDir, { recursive: true });

    const dbPath = join(convDir, 'conv-001.db');
    const db = new DatabaseSync(dbPath);
    db.exec(`
      CREATE TABLE gen_metadata (idx INTEGER PRIMARY KEY, data BLOB);
      CREATE TABLE steps (idx INTEGER PRIMARY KEY, metadata BLOB);
    `);

    const t1 = 1796280000000;
    const stepMeta = pbTimestamp(1, t1);
    db.prepare('INSERT INTO steps (idx, metadata) VALUES (?, ?)').run(0, stepMeta);

    const usageBuf = Buffer.concat([
      pbVarint(2, 1000), // inputTokens
      pbVarint(3, 500),  // outputTokens
      pbVarint(5, 4000), // cacheReadTokens
      pbVarint(9, 200)   // thinkingTokens
    ]);
    const reqIdEntry = Buffer.concat([pbString(1, 'request_id'), pbString(2, 'req-dup-1')]);
    const chatBuf = Buffer.concat([
      pbString(21, 'Gemini 4 Neon (High)'),
      pbBytes(4, usageBuf),
      pbBytes(20, reqIdEntry)
    ]);
    const genBuf = Buffer.concat([
      pbBytes(1, chatBuf),
      pbVarint(2, 0),
      pbString(4, 'exec-1')
    ]);

    db.prepare('INSERT INTO gen_metadata (idx, data) VALUES (?, ?)').run(0, genBuf);
    // 写入一条相同 request_id 的重复记录验证去重
    db.prepare('INSERT INTO gen_metadata (idx, data) VALUES (?, ?)').run(1, genBuf);
    db.close();

    const parsedFields = fields(reqIdEntry);
    assert.equal(string(parsedFields, 1), 'request_id');

    const scan = scanAllConversationRequests(tempRoot);
    assert.equal(scan.sqliteAvailable, true);
    assert.equal(scan.conversationCount, 1);
    assert.equal(scan.requests.length, 1);
    assert.equal(scan.requests[0].model, 'Gemini 4 Neon (High)');
    assert.equal(scan.requests[0].inputTokens, 1000);
    assert.equal(scan.requests[0].cacheReadTokens, 4000);
    assert.equal(scan.requests[0].outputTokens, 500);
    assert.equal(classifyPool(scan.requests[0].model), 'gemini');
    assert.equal(classifyPool('Claude 4.5 Sonnet'), '3p');
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('powertools-reader 正确解析周池、按活跃账号去重并处理缺失降级', () => {
  const emptyDir = mkdtempSync(join(tmpdir(), 'agy-fq-empty-'));
  try {
    const emptyRes = readPowertoolsWeeklyPools(emptyDir);
    assert.equal(emptyRes.available, false);
    assert.deepEqual(emptyRes.pools, []);
  } finally {
    rmSync(emptyDir, { recursive: true, force: true });
  }

  const ptDir = mkdtempSync(join(tmpdir(), 'agy-fq-pt-'));
  try {
    const now = 1796290000000;
    const resetTime = now + 3 * 86400_000;
    writeFileSync(join(ptDir, 'account-timeline.json'), JSON.stringify([
      { email: 'old@example.com', sinceMs: now - 500000 },
      { email: 'active@example.com', sinceMs: now - 100000 }
    ]));
    writeFileSync(join(ptDir, 'quota-samples.json'), JSON.stringify([
      {
        id: 'old@example.com::gemini-weekly',
        resetTimeMs: resetTime,
        active: true,
        lastAt: now - 2000,
        checkpoints: [{ atMs: now - 2000, fraction: 0.9, observedTokens: 1000, observedRequests: 2 }]
      },
      {
        id: 'active@example.com::gemini-weekly',
        resetTimeMs: resetTime,
        active: true,
        lastAt: now - 1000,
        checkpoints: [{ atMs: now - 1000, fraction: 0.72, observedTokens: 5000, observedRequests: 10 }]
      },
      {
        id: 'active@example.com::3p-weekly',
        resetTimeMs: resetTime,
        active: true,
        lastAt: now - 1500,
        checkpoints: [{ atMs: now - 1500, fraction: 0.85, observedTokens: 2000, observedRequests: 4 }]
      },
      {
        id: 'active@example.com::gemini-5h',
        resetTimeMs: now + 3600_000,
        active: true,
        lastAt: now - 500,
        checkpoints: [{ atMs: now - 500, fraction: 0.5 }]
      }
    ]));

    const res = readPowertoolsWeeklyPools(ptDir, now);
    assert.equal(res.available, true);
    assert.equal(res.pools.length, 2);
    const gemini = res.pools.find(p => p.key === 'gemini');
    assert.ok(gemini);
    assert.equal(gemini.remainingFraction, 0.72);
    assert.equal(gemini.cycleStartMs, resetTime - WEEKLY_MS);
  } finally {
    rmSync(ptDir, { recursive: true, force: true });
  }
});

test('超短 FQ2 口令编解码、防篡改、兼容旧版 AGYFQ1 混排提取与隐私隔离', () => {
  const now = 1796290000000;
  const reset = now + 2 * 86400_000;
  const report = buildPersonalWeeklyReport({
    memberId: 'ffb48d3a',
    memberName: '爸爸',
    now,
    powertools: {
      available: true,
      pools: [
        { key: 'gemini', label: 'Gemini 周池', resetTimeMs: reset, cycleStartMs: reset - WEEKLY_MS, remainingFraction: 0.6, lastAt: now - 500, checkpoints: [] }
      ]
    },
    requests: [
      { id: '1', billedAtMs: now - 10000, model: 'Gemini 4 Neon', inputTokens: 1000, cacheReadTokens: 5_000_000_000, outputTokens: 500, thinkingTokens: 100 }
    ]
  });

  const token = encodeWeeklyToken(report);
  assert.ok(token.startsWith('FQ2:'));
  assert.ok(token.length < 90, `期望超短口令 < 90 字符，实际 ${token.length}`);
  assert.equal(token.includes('@'), false);

  const decoded = decodeWeeklyToken(token);
  assert.equal(decoded.memberId, 'ffb48d3a');
  assert.equal(decoded.memberName, '爸爸');
  assert.equal(decoded.pools.gemini.in, 1000);
  assert.equal(decoded.pools.gemini.cr, 5_000_000_000);
  assert.equal(decoded.pools.gemini.out, 500);
  assert.ok(Math.abs(decoded.pools.gemini.rem - 0.6) < 0.0002);

  // 篡改内容必须报错
  const tampered = token.slice(0, -1) + (token.endsWith('A') ? 'B' : 'A');
  assert.throws(() => decodeWeeklyToken(tampered), /校验码/);

  // 群聊混排粘贴：同时混排旧版 AGYFQ1 与新版 FQ2（同成员取最新）
  const legacyOld = encodeWeeklyToken({ ...report, generatedAtMs: now - 5000 }, { legacyV1: true });
  assert.ok(legacyOld.startsWith('AGYFQ1:'));
  const newerV2 = encodeWeeklyToken({ ...report, generatedAtMs: now });
  const momRep = buildPersonalWeeklyReport({
    memberId: 'mem-b',
    memberName: '妈妈',
    now,
    powertools: {
      available: true,
      pools: [{ key: 'gemini', resetTimeMs: reset, cycleStartMs: reset - WEEKLY_MS, remainingFraction: 0.55, lastAt: now, checkpoints: [] }]
    },
    requests: [
      { id: '2', billedAtMs: now - 3000, model: 'Gemini 4 Carbon', inputTokens: 2000, cacheReadTokens: 0, outputTokens: 1000, thinkingTokens: 0 }
    ]
  });

  const chatLog = `
    爸爸 20:01: 这是我之前的 ${legacyOld}
    妈妈 20:05: ${encodeWeeklyToken(momRep)} 算我一份
    爸爸 20:10: 发个最新的 ${newerV2}
  `;
  const extracted = extractTokensFromText(chatLog);
  assert.equal(extracted.totalFound, 3);
  assert.equal(extracted.reports.length, 2);
  const dadExtracted = extracted.reports.find(r => r.memberId === 'ffb48d3a');
  assert.equal(dadExtracted.v, 2);
  assert.equal(dadExtracted.generatedAtMs, now);
});

test('周总额度占比闭环、3种计量口径、手动校准与月度聚合', () => {
  assert.equal(computeMetricTokens({ in: 1000, cr: 5000, out: 500 }, 'effective'), 2000);
  assert.equal(computeMetricTokens({ in: 1000, cr: 5000, out: 500 }, 'total'), 6500);
  assert.equal(computeMetricTokens({ in: 1000, cr: 5000, out: 500 }, 'nonCache'), 1500);

  const now = 1796290000000;
  const reset = now + 86400_000;
  const repA = {
    v: 1,
    memberId: 'a',
    memberName: '成员A',
    generatedAtMs: now - 1000,
    weekKey: '2026-12-04',
    pools: {
      gemini: { reset, start: reset - WEEKLY_MS, rem: 0.6, at: now - 1000, in: 3000, cr: 0, out: 1000, th: 0, req: 4 }
    }
  };
  const repB = {
    v: 1,
    memberId: 'b',
    memberName: '成员B',
    generatedAtMs: now,
    weekKey: '2026-12-04',
    pools: {
      gemini: { reset, start: reset - WEEKLY_MS, rem: 0.4, at: now, in: 4000, cr: 0, out: 2000, th: 0, req: 6 }
    }
  };

  // 最新采样是 repB 的 rem = 0.4（全组已用 60%）
  // A=4000 (40%), B=6000 (60%) -> 占周总额度分别为 24% 和 36%，加剩余 40% 正好 100%
  const merged = mergeFamilyReports({ reports: [repA, repB], poolKey: 'gemini', metric: 'effective' });
  assert.equal(merged.remainingSource, 'sampled');
  assert.ok(Math.abs(merged.groupUsedPct - 60) < 1e-9);
  const mA = merged.members.find(m => m.memberId === 'a');
  const mB = merged.members.find(m => m.memberId === 'b');
  assert.ok(Math.abs(mA.shareOfWeeklyQuotaPct - 24) < 1e-9);
  assert.ok(Math.abs(mB.shareOfWeeklyQuotaPct - 36) < 1e-9);
  assert.ok(Math.abs(mA.shareOfWeeklyQuotaPct + mB.shareOfWeeklyQuotaPct + merged.remainingPct - 100) < 1e-9);

  // 手动校准剩余比例为 0.5（全组已用 50%）
  const manualMerged = mergeFamilyReports({
    reports: [repA, repB],
    poolKey: 'gemini',
    metric: 'effective',
    overrideRemainingFraction: 0.5
  });
  assert.equal(manualMerged.remainingSource, 'manual');
  assert.ok(Math.abs(manualMerged.members.find(m => m.memberId === 'a').shareOfWeeklyQuotaPct - 20) < 1e-9);
  assert.ok(Math.abs(manualMerged.members.find(m => m.memberId === 'b').shareOfWeeklyQuotaPct - 30) < 1e-9);

  // 月度多周存档汇总
  const monthly = aggregateMonthlyArchives([
    { id: '2026-12-04', weekKey: '2026-12-04', month: '2026-12', reports: [repA, repB] },
    { id: '2026-12-11', weekKey: '2026-12-11', month: '2026-12', reports: [repA, repB] }
  ], { month: '2026-12', poolKey: 'gemini', metric: 'effective' });

  assert.equal(monthly.weekCount, 2);
  assert.equal(monthly.grandValue, 20000);
  const monA = monthly.members.find(m => m.memberId === 'a');
  assert.equal(monA.weeksParticipated, 2);
  assert.ok(Math.abs(monA.shareOfMonthGroupPct - 40) < 1e-9);
  assert.ok(Math.abs(monA.avgWeeklyQuotaPct - 24) < 1e-9);
});


test('DevToolsActivePort 路径解析与宿主动作全链路处理', async () => {
  assert.equal(
    getDevToolsPortFile({ platform: 'win32', env: { APPDATA: 'C:\\Users\\demo\\AppData\\Roaming' }, home: 'C:\\Users\\demo' }),
    'C:\\Users\\demo\\AppData\\Roaming\\Antigravity\\DevToolsActivePort'
  );
  assert.equal(
    getDevToolsPortFile({ platform: 'darwin', env: {}, home: '/Users/demo' }),
    '/Users/demo/Library/Application Support/Antigravity/DevToolsActivePort'
  );

  const tempHome = mkdtempSync(join(tmpdir(), 'agy-fq-host-'));
  try {
    const appDataDir = join(tempHome, '.gemini', 'antigravity');
    const pluginDataDir = join(appDataDir, 'plugin_data', 'agy-family-quota');
    mkdirSync(join(appDataDir, 'conversations'), { recursive: true });
    const env = { ANTIGRAVITY_APP_DATA_DIR: appDataDir, AGY_FAMILY_QUOTA_DATA_DIR: pluginDataDir };
    const handle = createHostActionHandler({ env, home: tempHome, pluginDataDir });

    const updated = await handle('settings.update', { memberName: '姐姐', defaultMetric: 'total', language: 'en' });
    assert.equal(updated.config.memberName, '姐姐');
    assert.equal(updated.config.defaultMetric, 'total');
    assert.equal(updated.config.language, 'en');

    const ov = await handle('overview', {});
    assert.equal(ov.config.memberName, '姐姐');
    assert.ok(ov.token.startsWith('FQ2:'));

    const merged = await handle('merge', { text: ov.token, includeSelf: true, poolKey: 'gemini', metric: 'total', overrideRemainingFraction: 0.7, language: 'en' });
    assert.equal(merged.merged.memberCount, 1);
    assert.ok(Math.abs(merged.merged.groupUsedPct - 30) < 1e-9);
    assert.match(merged.summaryText, /Family Weekly Quota/);
    assert.match(formatGroupSummaryText(merged.merged, 'zh-CN'), /家庭周额度统计/);

    const saved = await handle('archives.save', {
      weekKey: merged.merged.weekKey,
      poolKey: 'gemini',
      overrideRemainingFraction: 0.7,
      reports: merged.reports
    });
    assert.equal(saved.ok, true);

    const listed = await handle('archives.list', { poolKey: 'gemini', language: 'en' });
    assert.equal(listed.archives.length, 1);
    assert.match(listed.monthly.summaryText, /Family Quota Monthly Summary/);
    assert.match(formatMonthlySummaryText(listed.monthly, 'zh-CN'), /家庭额度月度汇总/);

    const deleted = await handle('archives.delete', { id: saved.record.id });
    assert.equal(deleted.ok, true);
  } finally {
    rmSync(tempHome, { recursive: true, force: true });
  }
});
