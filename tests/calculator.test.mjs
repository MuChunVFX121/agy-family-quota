import test from 'node:test';
import assert from 'node:assert/strict';
import { utimesSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { fields, string } from '../lib/protobuf.mjs';
import { scanAllConversationRequests, classifyPool } from '../lib/conversations.mjs';
import {
  hashAccountEmail,
  readPowertoolsWeeklyPools,
  readMergedQuotaPools,
  isQuotaRefillJump,
  inferRefillStartMs,
  sanitizeCycleResetRecords,
  WEEKLY_MS
} from '../lib/powertools-reader.mjs';
import {
  buildPersonalWeeklyReport,
  mergeFamilyReports,
  aggregateMonthlyArchives,
  computeMetricTokens,
  formatGroupSummaryText,
  formatMonthlySummaryText,
  resolveWeekKey
} from '../lib/calculator.mjs';
import { encodeWeeklyToken, decodeWeeklyToken } from '../lib/token-codec.mjs';
import { getDevToolsPortFile } from '../lib/paths.mjs';
import { createHostActionHandler, buildTitlebarClientSource } from '../lib/titlebar-host.mjs';
import {
  buildInvitePrompt,
  createFamilyRoom,
  decodeBindCode,
  encryptTokenPayload,
  decryptTokenPayload,
  resolveCanonicalWeekKey,
  buildSyncedReports,
  syncFamilyRoom,
  syncSharedCycleResetsFromReports,
  persistCycleArchives,
  createSyncScheduler,
  isValidReportTimestamp,
  computeUsageFingerprint
} from '../lib/family-sync.mjs';
import { createFamilyStore } from '../lib/store.mjs';
import {
  compareVersions,
  parseGitHubRepo,
  checkForUpdate,
  performSelfUpdate
} from '../lib/updater.mjs';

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
    assert.equal(res.fiveHourPools.length, 1);
    const gemini = res.pools.find(p => p.key === 'gemini');
    assert.ok(gemini);
    assert.equal(gemini.remainingFraction, 0.72);
    assert.equal(gemini.cycleStartMs, resetTime - WEEKLY_MS);

    const g5h = res.fiveHourPools.find(p => p.key === 'gemini');
    assert.ok(g5h);
    assert.equal(g5h.remainingFraction, 0.5);
    assert.equal(g5h.state, 'active');

    const reportWith5h = buildPersonalWeeklyReport({
      memberId: 'mem-5h',
      memberName: 'Tester',
      now,
      powertools: res,
      requests: [
        { id: 'r1', billedAtMs: now - 1000, model: 'Gemini 4 Neon', inputTokens: 1200, cacheReadTokens: 0, outputTokens: 300 },
        { id: 'r2', billedAtMs: now - 10 * 3600_000, model: 'Gemini 4 Neon', inputTokens: 5000, cacheReadTokens: 0, outputTokens: 1000 }
      ]
    });
    const gDetailed = reportWith5h.detailedPools.find(p => p.key === 'gemini');
    assert.ok(Math.abs(gDetailed.fiveHour.remainingPct - 50) < 1e-9);
    assert.ok(Math.abs(gDetailed.fiveHour.groupUsedPct - 50) < 1e-9);
    assert.equal(gDetailed.fiveHour.usage.req, 1);
    assert.equal(gDetailed.fiveHour.usage.totalTokens, 1500);
    assert.equal(gDetailed.usage.req, 2);
  } finally {
    rmSync(ptDir, { recursive: true, force: true });
  }
});

test('内部紧凑载荷 FQ2 编解码、大数无溢出、防篡改与隐私隔离', () => {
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
  assert.ok(token.length < 90, `期望紧凑载荷 < 90 字符，实际 ${token.length}`);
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
    const mockFetch = async (_url, init = {}) => {
      if (init.method === 'POST') return new Response('{}', { status: 200 });
      return new Response('', { status: 200 });
    };
    const handle = createHostActionHandler({ env, home: tempHome, pluginDataDir, fetchImpl: mockFetch });

    const updated = await handle('settings.update', { memberName: '姐姐', defaultMetric: 'total', language: 'en' });
    assert.equal(updated.config.memberName, '姐姐');
    assert.equal(updated.config.defaultMetric, 'total');
    assert.equal(updated.config.language, 'en');

    const ov = await handle('overview', {});
    assert.equal(ov.config.memberName, '姐姐');
    assert.equal(ov.token, undefined);

    const tStart = Date.now();
    const created = await handle('sync.create', { intervalMin: 10, poolKey: 'gemini', overrideRemainingFraction: 0.7, language: 'en' });
    assert.ok(Date.now() - tStart < 500, '创建家庭应秒级返回');
    assert.ok(created.bindCode.startsWith('FGR1:'));
    assert.equal(created.merged.memberCount, 1);
    assert.ok(Math.abs(created.merged.groupUsedPct - 30) < 1e-9);
    assert.match(created.summaryText, /Family Weekly Quota/);
    assert.match(formatGroupSummaryText(created.merged, 'zh-CN'), /家庭周额度统计/);

    const inviteZh = await handle('sync.getInvitePrompt', { language: 'zh-CN' });
    assert.match(inviteZh.invitePrompt, /github\.com\/MuChunVFX121\/agy-family-quota/);
    assert.ok(inviteZh.invitePrompt.includes(created.bindCode));
    assert.ok(inviteZh.invitePrompt.includes('--interval 10'));

    const inviteEn = buildInvitePrompt({ bindCode: created.bindCode, intervalMin: 10, language: 'en' });
    assert.match(inviteEn, /Please install and set up/);
    assert.ok(inviteEn.includes(created.bindCode));
    assert.throws(() => buildInvitePrompt({ bindCode: 'BAD' }), /绑定码/);

    const saved = await handle('archives.save', {
      weekKey: created.merged.weekKey,
      poolKey: 'gemini',
      overrideRemainingFraction: 0.7,
      reports: created.reports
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


test('零账号 FGR1 绑定码、AES-256-GCM 端到端加密、多成员同步与闲置零请求调度', async () => {
  const room = createFamilyRoom();
  assert.ok(room.bindCode.startsWith('FGR1:'));
  const decodedRoom = decodeBindCode(room.bindCode);
  assert.equal(decodedRoom.roomId, room.roomId);
  assert.equal(decodedRoom.keyHex, room.keyHex);

  const customRoom = createFamilyRoom({ relayUrl: 'https://relay.example.com/' });
  assert.equal(decodeBindCode(customRoom.bindCode).relayUrl, 'https://relay.example.com');

  const tamperedCode = room.bindCode.slice(0, -1) + (room.bindCode.endsWith('A') ? 'B' : 'A');
  assert.throws(() => decodeBindCode(tamperedCode), /校验失败/);

  const now = 1796290000000;
  const reset = now + 2 * 86400_000;
  const repA = buildPersonalWeeklyReport({
    memberId: 'aaaa1111',
    memberName: '爸爸',
    now,
    powertools: {
      available: true,
      pools: [{ key: 'gemini', resetTimeMs: reset, cycleStartMs: reset - WEEKLY_MS, remainingFraction: 0.7, lastAt: now, checkpoints: [] }]
    },
    requests: [{ id: '1', billedAtMs: now - 1000, model: 'Gemini 4 Neon', inputTokens: 3000, cacheReadTokens: 0, outputTokens: 1000 }]
  });
  const tokenA = encodeWeeklyToken(repA);
  const cipher = encryptTokenPayload(tokenA, room.keyHex);
  assert.ok(cipher.startsWith('E1:'));
  assert.equal(cipher.includes('FQ2:'), false);
  assert.equal(cipher.includes('爸爸'), false);

  const decryptedA = decryptTokenPayload(cipher, room.keyHex);
  assert.equal(decryptedA.memberId, 'aaaa1111');
  assert.equal(decryptedA.memberName, '爸爸');

  const wrongRoom = createFamilyRoom();
  assert.throws(() => decryptTokenPayload(cipher, wrongRoom.keyHex));

  // Mock 中继验证双成员同步与闲置零请求
  const mockMessages = [];
  let networkCalls = 0;
  const mockFetch = async (url, init = {}) => {
    networkCalls++;
    if (init.method === 'POST') {
      mockMessages.push({ event: 'message', message: String(init.body || '') });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    const ndjson = mockMessages.map(m => JSON.stringify(m)).join('\n');
    return new Response(ndjson, { status: 200 });
  };

  const tempDirA = mkdtempSync(join(tmpdir(), 'agy-fq-sync-a-'));
  const tempDirB = mkdtempSync(join(tmpdir(), 'agy-fq-sync-b-'));
  try {
    const storeA = createFamilyStore(tempDirA);
    const storeB = createFamilyStore(tempDirB);
    storeA.updateConfig({ memberName: '爸爸', sync: { enabled: true, bindCode: room.bindCode, intervalMin: 10 } });
    storeB.updateConfig({ memberName: '妈妈', sync: { enabled: true, bindCode: room.bindCode, intervalMin: 10 } });

    const repB = buildPersonalWeeklyReport({
      memberId: 'bbbb2222',
      memberName: '妈妈',
      now,
      powertools: {
        available: true,
        pools: [{ key: 'gemini', resetTimeMs: reset, cycleStartMs: reset - WEEKLY_MS, remainingFraction: 0.6, lastAt: now + 500, checkpoints: [] }]
      },
      requests: [{ id: '2', billedAtMs: now - 500, model: 'Gemini 4 Carbon', inputTokens: 4000, cacheReadTokens: 0, outputTokens: 2000 }]
    });

    await syncFamilyRoom({
      bindCode: room.bindCode,
      overview: { report: repA, token: tokenA },
      store: storeA,
      fetchImpl: mockFetch,
      forcePush: true,
      now
    });

    const syncResB = await syncFamilyRoom({
      bindCode: room.bindCode,
      overview: { report: repB, token: encodeWeeklyToken(repB) },
      store: storeB,
      fetchImpl: mockFetch,
      forcePush: true,
      now: now + 1000
    });

    assert.equal(syncResB.reports.length, 2);
    const merged = mergeFamilyReports({ reports: syncResB.reports, poolKey: 'gemini', metric: 'effective' });
    assert.ok(Math.abs(merged.groupUsedPct - 40) < 1e-9);
    const sumPct = merged.members.reduce((s, m) => s + m.shareOfWeeklyQuotaPct, 0) + merged.remainingPct;
    assert.ok(Math.abs(sumPct - 100) < 1e-9);

    // 验证调度器：未到间隔跳过 -> 到间隔但闲置无新消耗严格 0 次请求 -> 有新消耗才发请求
    let dynamicReqCount = 4000;
    const scheduler = createSyncScheduler({
      pluginDataDir: tempDirB,
      fetchImpl: mockFetch,
      collectOverview: () => {
        const rep = {
          ...repB,
          pools: {
            ...repB.pools,
            gemini: { ...repB.pools.gemini, in: dynamicReqCount }
          }
        };
        return { report: rep, token: encodeWeeklyToken(rep) };
      }
    });

    const callsBefore = networkCalls;
    const rTooSoon = await scheduler.tick(now + 2 * 60_000);
    assert.equal(rTooSoon.skipped, 'interval');
    assert.equal(networkCalls, callsBefore);

    const rIdle = await scheduler.tick(now + 12 * 60_000);
    assert.equal(rIdle.skipped, 'idle');
    assert.equal(networkCalls, callsBefore);

    // 产生新消耗后，到间隔触发一次同步
    dynamicReqCount = 9000;
    const rActive = await scheduler.tick(now + 13 * 60_000);
    assert.equal(rActive.synced, true);
    assert.ok(networkCalls > callsBefore);

    // 同步完再次闲置检查，保持 0 次新请求
    const callsAfterActive = networkCalls;
    const rIdleAgain = await scheduler.tick(now + 25 * 60_000);
    assert.equal(rIdleAgain.skipped, 'idle');
    assert.equal(networkCalls, callsAfterActive);
  } finally {
    rmSync(tempDirA, { recursive: true, force: true });
    rmSync(tempDirB, { recursive: true, force: true });
  }
});

test('版本比较、GitHub 更新检查与隔离沙盒原地更新', async () => {
  assert.equal(compareVersions('0.5.2', '0.5.1'), 1);
  assert.equal(compareVersions('0.10.0', '0.2.0'), 1);
  assert.equal(compareVersions('v1.0.0', '1.0.0'), 0);
  assert.equal(compareVersions('0.5.0', '0.5.1'), -1);

  const parsed = parseGitHubRepo('https://github.com/MuChunVFX121/agy-family-quota.git');
  assert.equal(parsed.owner, 'MuChunVFX121');
  assert.equal(parsed.repo, 'agy-family-quota');
  assert.equal(parsed.repoUrl, 'https://github.com/MuChunVFX121/agy-family-quota');

  // raw GitHub 命中更新
  const chk1 = await checkForUpdate({
    repoUrl: 'https://github.com/MuChunVFX121/agy-family-quota',
    currentVersion: '0.5.1',
    fetchImpl: async url => {
      assert.ok(url.includes('raw.githubusercontent.com/MuChunVFX121/agy-family-quota/main/package.json'));
      return { ok: true, status: 200, json: async () => ({ version: '0.6.0' }) };
    }
  });
  assert.equal(chk1.hasUpdate, true);
  assert.equal(chk1.latestVersion, '0.6.0');

  // raw 返回 404 时回退 GitHub Contents API
  const chk2 = await checkForUpdate({
    repoUrl: 'https://github.com/MuChunVFX121/agy-family-quota',
    currentVersion: '0.6.0',
    fetchImpl: async url => {
      if (url.includes('raw.githubusercontent.com')) {
        return { ok: false, status: 404 };
      }
      assert.ok(url.includes('api.github.com/repos/MuChunVFX121/agy-family-quota/contents/package.json'));
      return {
        ok: true,
        status: 200,
        json: async () => ({
          content: Buffer.from(JSON.stringify({ version: '0.6.0' }), 'utf8').toString('base64')
        })
      };
    }
  });
  assert.equal(chk2.hasUpdate, false);

  // 隔离沙盒原地覆盖更新，不影响临近 plugin_data 目录
  const root = mkdtempSync(join(tmpdir(), 'agy-fq-upd-test-'));
  try {
    const srcDir = join(root, 'source');
    const targetDir = join(root, 'plugins', 'agy-family-quota');
    const dataDir = join(root, 'plugin_data', 'agy-family-quota');
    mkdirSync(join(srcDir, 'lib'), { recursive: true });
    mkdirSync(join(targetDir, 'lib'), { recursive: true });
    mkdirSync(dataDir, { recursive: true });

    writeFileSync(join(targetDir, 'package.json'), JSON.stringify({ name: 'agy-family-quota', version: '0.5.1' }));
    writeFileSync(join(targetDir, 'plugin.json'), JSON.stringify({ name: 'agy-family-quota', version: '0.5.1' }));
    writeFileSync(join(targetDir, 'lib', 'titlebar-client.js'), 'old');
    writeFileSync(join(dataDir, 'config.json'), JSON.stringify({ memberName: '保持不变' }));

    writeFileSync(join(srcDir, 'package.json'), JSON.stringify({ name: 'agy-family-quota', version: '0.5.2' }));
    writeFileSync(join(srcDir, 'plugin.json'), JSON.stringify({ name: 'agy-family-quota', version: '0.5.2' }));
    writeFileSync(join(srcDir, 'lib', 'titlebar-client.js'), 'new-v0.5.2');

    const updRes = await performSelfUpdate({ targetDir, sourceDirOverride: srcDir });
    assert.equal(updRes.updated, true);
    assert.equal(updRes.fromVersion, '0.5.1');
    assert.equal(updRes.toVersion, '0.5.2');
    assert.equal(updRes.restartRequired, true);

    const cfg = JSON.parse(readFileSync(join(dataDir, 'config.json'), 'utf8'));
    assert.equal(cfg.memberName, '保持不变');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('双池综合当月结算占比、同步自动快照去重与零归档实时历史统计', async () => {
  // 1) 成员 A 只用 3p，成员 B 只用 gemini，各消耗各自池子 20% 的周额度 -> 双池综合应各占 50%
  const archives = [
    {
      id: '2026-12-03',
      weekKey: '2026-12-03',
      month: '2026-12',
      isLive: true,
      reports: [
        {
          v: 1,
          memberId: 'mA',
          memberName: 'Alice',
          generatedAtMs: 1000,
          weekKey: '2026-12-03',
          pools: {
            gemini: { in: 0, cr: 0, out: 0, req: 0, rem: 0.8 },
            '3p': { in: 500_000, cr: 0, out: 0, req: 10, rem: 0.8 }
          }
        },
        {
          v: 1,
          memberId: 'mB',
          memberName: 'Bob',
          generatedAtMs: 1000,
          weekKey: '2026-12-03',
          pools: {
            gemini: { in: 5_000_000, cr: 0, out: 0, req: 20, rem: 0.8 },
            '3p': { in: 0, cr: 0, out: 0, req: 0, rem: 0.8 }
          }
        }
      ]
    },
    {
      id: '2026-11-26',
      weekKey: '2026-11-26',
      month: '2026-11',
      reports: [
        {
          v: 1,
          memberId: 'mA',
          memberName: 'Alice',
          generatedAtMs: 500,
          weekKey: '2026-11-26',
          pools: {
            gemini: { in: 300_000, cr: 0, out: 0, req: 5, rem: 0.7 },
            '3p': { in: 0, cr: 0, out: 0, req: 0, rem: 1.0 }
          }
        }
      ]
    }
  ];

  const decCombined = aggregateMonthlyArchives(archives, {
    month: '2026-12',
    poolKey: 'combined',
    metric: 'effective',
    language: 'zh-CN'
  });
  assert.equal(decCombined.weekCount, 1);
  assert.equal(decCombined.includesLiveWeek, true);
  assert.equal(decCombined.members.length, 2);
  const sumShare = decCombined.members.reduce((s, m) => s + m.shareOfMonthGroupPct, 0);
  assert.ok(Math.abs(sumShare - 100) < 0.01);
  // Bob 消耗了 5M，Alice 只消耗了 500K，但在双池综合周额度权重下应公平各占 50%
  assert.ok(Math.abs(decCombined.members[0].shareOfMonthGroupPct - 50) < 0.01);
  assert.ok(Math.abs(decCombined.members[1].shareOfMonthGroupPct - 50) < 0.01);

  const allTime = aggregateMonthlyArchives(archives, {
    month: '',
    poolKey: 'combined',
    metric: 'effective',
    language: 'zh-CN'
  });
  assert.equal(allTime.weekCount, 2);
  assert.equal(allTime.isAllTime, true);
  assert.ok(formatMonthlySummaryText(allTime, 'zh-CN').includes('全周期累计汇总'));

  // 2) store.upsertWeeklySnapshot 保留离线成员 + 宿主 archives.list 在零手动归档下也有实时统计
  const tmp = mkdtempSync(join(tmpdir(), 'agy-fq-hist-'));
  try {
    const appDataDir = join(tmp, 'app');
    const pluginDataDir = join(tmp, 'data');
    mkdirSync(appDataDir, { recursive: true });
    mkdirSync(pluginDataDir, { recursive: true });

    const store = createFamilyStore(pluginDataDir);
    store.upsertWeeklySnapshot({
      weekKey: '2026-12-03',
      reports: [
        { v: 1, memberId: 'offline-peer', memberName: 'Peer', generatedAtMs: 1000, weekKey: '2026-12-03', pools: { gemini: { in: 1000, cr: 0, out: 0, req: 1, rem: 0.9 } } }
      ]
    });
    store.upsertWeeklySnapshot({
      weekKey: '2026-12-03',
      reports: [
        { v: 1, memberId: 'local-me', memberName: 'Me', generatedAtMs: 2000, weekKey: '2026-12-03', pools: { gemini: { in: 2000, cr: 0, out: 0, req: 2, rem: 0.9 } } }
      ]
    });
    const saved = store.listArchives().find(a => a.id === '2026-12-03');
    assert.equal(saved.reports.length, 2);

    // 新沙盒零手动归档，直接调用 archives.list 应返回实时 weekly/monthly/total
    const cleanDataDir = join(tmp, 'clean-data');
    mkdirSync(cleanDataDir, { recursive: true });
    const handler = createHostActionHandler({
      env: { ...process.env, ANTIGRAVITY_APP_DATA_DIR: appDataDir, AGY_FAMILY_QUOTA_DATA_DIR: cleanDataDir },
      home: tmp
    });
    const hist = await handler('archives.list', { poolKey: 'combined', language: 'zh-CN' });
    assert.ok(hist.weekly);
    assert.equal(hist.weekly.isLive, true);
    assert.equal(hist.monthly.weekCount, 1);
    assert.equal(hist.monthly.includesLiveWeek, true);
    assert.equal(hist.total.weekCount, 1);
    assert.equal(hist.total.isAllTime, true);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('空白纯净 Antigravity 原生 7d/5h 自采样、稳定周标识与混合家庭周对齐', async () => {
  // 1) 无 resetTime 时周一和周五在同一 ISO 周，得到同一 weekKey（周日）
  const mon = Date.UTC(2026, 11, 7, 10, 0, 0); // 2026-12-07 Monday
  const fri = Date.UTC(2026, 11, 11, 22, 0, 0); // 2026-12-11 Friday
  assert.equal(resolveWeekKey(null, mon), '2026-12-13');
  assert.equal(resolveWeekKey(null, fri), '2026-12-13');

  // 2) 统一家庭标准周标识：哪怕有空白未采样成员，仍统一归入有 resetTime 的正式周
  const officialReset = Date.UTC(2026, 11, 10, 8, 0, 0);
  const canonicalWk = resolveCanonicalWeekKey([
    { weekKey: '2026-12-13', pools: { gemini: { reset: null } } },
    { weekKey: '2026-12-10', pools: { gemini: { reset: officialReset } } }
  ], '2026-12-13');
  assert.equal(canonicalWk, '2026-12-10');

  // 3) 完全没有 agy-powertools 目录的空白沙盒下，调用 quota.observe 后 overview 应完整返回 7d + 5h
  const tmp = mkdtempSync(join(tmpdir(), 'agy-fq-native-'));
  try {
    const appDataDir = join(tmp, 'app');
    const pluginDataDir = join(tmp, 'plugin-data');
    mkdirSync(appDataDir, { recursive: true });
    mkdirSync(pluginDataDir, { recursive: true });

    const handler = createHostActionHandler({
      env: { ...process.env, ANTIGRAVITY_APP_DATA_DIR: appDataDir, AGY_FAMILY_QUOTA_DATA_DIR: pluginDataDir },
      home: tmp
    });

    const reset7d = Date.now() + 5 * 86400_000;
    const reset5h = Date.now() + 3 * 3600_000;
    const obsRes = await handler('quota.observe', {
      groups: [
        {
          displayName: 'Gemini Pro',
          buckets: [
            { bucketId: 'secret@gmail.com::gemini-weekly', window: 'weekly', remainingFraction: 0.78, resetTimeMs: reset7d },
            { bucketId: 'gemini-5h', window: '5h', remainingFraction: 0.65, resetTimeMs: reset5h }
          ]
        },
        {
          displayName: 'Claude / GPT',
          buckets: [
            { bucketId: '3p-weekly', window: 'weekly', remainingFraction: 0.90, resetTimeMs: reset7d }
          ]
        }
      ]
    });
    assert.equal(obsRes.ok, true);
    assert.equal(obsRes.observedCount, 3);

    // 确认落盘文件中绝不包含邮箱前缀
    const savedRaw = readFileSync(join(pluginDataDir, 'quota-samples.json'), 'utf8');
    assert.ok(!savedRaw.includes('secret@gmail.com'));

    const merged = readMergedQuotaPools({ pluginDataDir, powertoolsDataDir: join(tmp, 'nonexistent-pt') });
    assert.equal(merged.available, true);
    assert.equal(merged.source, 'native');
    assert.equal(merged.pools.length, 2);
    assert.equal(merged.fiveHourPools.length, 1);

    const ov = await handler('overview', {});
    assert.equal(ov.report.powertoolsAvailable, true);
    const geminiPool = ov.report.detailedPools.find(p => p.key === 'gemini');
    assert.ok(Math.abs(geminiPool.remainingPct - 78) < 0.01);
    assert.ok(Math.abs(geminiPool.fiveHour.remainingPct - 65) < 0.01);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('跨周重置时保留家庭成员名单，同时按池隔离上周数据防止串周与重复累计', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'agy-fq-crosswk-'));
  try {
    const store = createFamilyStore(tmp);
    const room = createFamilyRoom();
    const week1Reset = Date.UTC(2026, 11, 10, 8, 0, 0); // 2026-12-10
    const week2Reset = Date.UTC(2026, 11, 17, 8, 0, 0); // 2026-12-17
    const dec9 = Date.UTC(2026, 11, 9, 18, 0, 0);
    const dec11 = Date.UTC(2026, 11, 11, 10, 0, 0);

    const peerWeek1 = {
      v: 1,
      memberId: 'peer-b',
      memberName: 'Bob',
      generatedAtMs: dec9,
      weekKey: '2026-12-10',
      pools: { gemini: { reset: week1Reset, start: week1Reset - WEEKLY_MS, rem: 0.2, in: 80_000_000, cr: 0, out: 0, req: 100 } }
    };
    // 种子缓存里存在上周（2026-12-10）成员 B 的 80M 数据
    store.writeSyncCache({ updatedAtMs: dec9, reports: [peerWeek1] });

    const selfWeek2 = {
      v: 1,
      memberId: 'self-a',
      memberName: 'Alice',
      generatedAtMs: dec11,
      weekKey: '2026-12-17',
      pools: { gemini: { reset: week2Reset, start: week2Reset - WEEKLY_MS, rem: 0.95, in: 2_000_000, cr: 0, out: 0, req: 5 } }
    };

    // buildSyncedReports 保留全部家庭成员（Bob 不会自动消失）
    const liveReports = buildSyncedReports(store, selfWeek2);
    assert.equal(liveReports.length, 2);

    // syncFamilyRoom 触发后：Bob 仍在实时家庭名单中，但在新周归档与实时合并统计中被按池置零防串周
    const mockFetch = async (_url, init = {}) => {
      if ((init.method || 'GET') === 'POST') return { ok: true, status: 200, text: async () => '' };
      return { ok: true, status: 200, text: async () => '' };
    };
    const syncRes = await syncFamilyRoom({
      bindCode: room.bindCode,
      overview: { report: selfWeek2 },
      store,
      fetchImpl: mockFetch,
      forcePush: true,
      now: dec11
    });
    assert.equal(syncRes.reports.length, 2);

    const mergedWeek2 = mergeFamilyReports({ reports: syncRes.reports, poolKey: 'gemini', metric: 'effective' });
    assert.equal(mergedWeek2.memberCount, 2);
    const mergedAlice = mergedWeek2.members.find(m => m.memberId === 'self-a');
    const mergedBob = mergedWeek2.members.find(m => m.memberId === 'peer-b');
    assert.equal(mergedAlice.staleInPool, false);
    assert.equal(mergedAlice.value, 2_000_000);
    assert.ok(Math.abs(mergedAlice.shareOfWeeklyQuotaPct - 5) < 1e-9);
    assert.equal(mergedBob.staleInPool, true);
    assert.equal(mergedBob.value, 0);
    assert.equal(mergedBob.shareOfWeeklyQuotaPct, 0);
    assert.match(formatGroupSummaryText(mergedWeek2, 'zh-CN'), /待新周期同步/);

    const archives = store.listArchives();
    const wk1 = archives.find(a => a.id === '2026-12-10');
    const wk2 = archives.find(a => a.id === '2026-12-17');
    assert.ok(wk1);
    assert.ok(wk2);
    assert.equal(wk1.reports.length, 1);
    assert.equal(wk1.reports[0].memberId, 'peer-b');
    assert.equal(wk2.reports.length, 1);
    assert.equal(wk2.reports[0].memberId, 'self-a');

    // 12月当月汇总中 Bob 累计严格等于 80M（不会重复计入两周成为 160M）
    const decMonthly = aggregateMonthlyArchives(archives, { month: '2026-12', poolKey: 'gemini', metric: 'effective' });
    const bobRow = decMonthly.members.find(m => m.memberId === 'peer-b');
    assert.equal(bobRow.totalValue, 80_000_000);
    assert.equal(bobRow.weeksParticipated, 1);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('单池提前重置与无 reset 成员：未重置池保留统计、不丢人、不重复建档', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'agy-fq-singlepool-'));
  try {
    const store = createFamilyStore(tmp);
    const room = createFamilyRoom();
    const resetDec10Gemini = Date.UTC(2026, 11, 10, 8, 49, 20);
    const resetDec10_3p = Date.UTC(2026, 11, 10, 10, 47, 45);
    const resetDec13Gemini = Date.UTC(2026, 11, 13, 1, 38, 38);
    const dec4 = Date.UTC(2026, 11, 4, 15, 0, 0);
    const dec5Night = Date.UTC(2026, 11, 5, 13, 24, 19); // 12-05 21:24 UTC+8
    const dec6Morning = Date.UTC(2026, 11, 6, 2, 2, 0); // 12-06 10:02 UTC+8

    const memberB = {
      v: 2,
      memberId: 'peer-b',
      memberName: '打小皮',
      generatedAtMs: dec4,
      weekKey: '2026-12-10',
      pools: {
        gemini: { reset: resetDec10Gemini, start: resetDec10Gemini - WEEKLY_MS, rem: 0.9, in: 3_000_000, cr: 0, out: 0, req: 10 },
        '3p': { reset: resetDec10_3p, start: resetDec10_3p - WEEKLY_MS, rem: 0.4, in: 1_000_000, cr: 0, out: 0, req: 5 }
      }
    };
    const memberC = {
      v: 2,
      memberId: 'peer-c',
      memberName: 'pro',
      generatedAtMs: dec5Night,
      weekKey: '2026-12-06',
      pools: {
        gemini: { reset: null, start: null, rem: null, in: 2_000_000, cr: 0, out: 0, req: 20 },
        '3p': { reset: null, start: null, rem: null, in: 4_500_000, cr: 0, out: 0, req: 30 }
      }
    };
    store.writeSyncCache({ updatedAtMs: dec5Night, reports: [memberB, memberC] });

    const selfReport = {
      v: 1,
      memberId: 'self-a',
      memberName: '沐春',
      generatedAtMs: dec6Morning,
      weekKey: '2026-12-13',
      pools: {
        gemini: { reset: resetDec13Gemini, start: resetDec13Gemini - WEEKLY_MS, rem: 0.98, in: 2_700_000, cr: 0, out: 0, req: 40 },
        '3p': { reset: resetDec10_3p, start: resetDec10_3p - WEEKLY_MS, rem: 0, in: 1_000_000, cr: 0, out: 0, req: 9 }
      }
    };

    const mockFetch = async (_url, init = {}) => {
      if ((init.method || 'GET') === 'POST') return { ok: true, status: 200, text: async () => '' };
      return { ok: true, status: 200, text: async () => '' };
    };
    const syncRes = await syncFamilyRoom({
      bindCode: room.bindCode,
      overview: { report: selfReport },
      store,
      fetchImpl: mockFetch,
      forcePush: true,
      now: dec6Morning
    });

    assert.equal(syncRes.reports.length, 3);

    // gemini 池：3人都在，但仅本机处于 12-13 新周期，B/C 置零标待同步
    const gemMerged = mergeFamilyReports({ reports: syncRes.reports, poolKey: 'gemini', metric: 'total' });
    assert.equal(gemMerged.memberCount, 3);
    assert.equal(gemMerged.members.find(m => m.memberId === 'self-a').value, 2_700_000);
    assert.equal(gemMerged.members.find(m => m.memberId === 'peer-b').staleInPool, true);
    assert.equal(gemMerged.members.find(m => m.memberId === 'peer-b').value, 0);
    assert.equal(gemMerged.members.find(m => m.memberId === 'peer-c').staleInPool, true);
    assert.equal(gemMerged.members.find(m => m.memberId === 'peer-c').value, 0);

    // 3p 池仍在 12-10，三人全部同周期，消耗完整呈现
    const tpMerged = mergeFamilyReports({ reports: syncRes.reports, poolKey: '3p', metric: 'total' });
    assert.equal(tpMerged.memberCount, 3);
    assert.equal(tpMerged.members.every(m => !m.staleInPool), true);
    assert.equal(tpMerged.members.find(m => m.memberId === 'self-a').value, 1_000_000);
    assert.equal(tpMerged.members.find(m => m.memberId === 'peer-b').value, 1_000_000);
    assert.equal(tpMerged.members.find(m => m.memberId === 'peer-c').value, 4_500_000);

    // 归档中不应拆分出重复的 2026-12-06，pro 应并入 2026-12-10
    const archives = store.listArchives();
    assert.equal(archives.some(a => a.id === '2026-12-06'), false);
    const wk10 = archives.find(a => a.id === '2026-12-10');
    const wk13 = archives.find(a => a.id === '2026-12-13');
    assert.ok(wk10);
    assert.ok(wk13);
    assert.equal(wk10.reports.length, 3);
    assert.equal(wk13.reports.length, 1);
    assert.equal(wk13.reports[0].memberId, 'self-a');

    // 12月月度汇总不重复计算 pro 和 3p 池
    const decTotal = aggregateMonthlyArchives(archives, { month: '2026-12', poolKey: 'combined', metric: 'total' });
    assert.equal(decTotal.members.find(m => m.memberId === 'peer-c').totalValue, 6_500_000);
    assert.equal(decTotal.members.find(m => m.memberId === 'self-a').totalValue, 3_700_000);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('长期未上线成员不会自动消失，且手动移除后不因中继旧消息复活', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'agy-fq-manualrm-'));
  try {
    const appDataDir = join(tmp, '.gemini', 'antigravity');
    const pluginDataDir = join(appDataDir, 'plugin_data', 'agy-family-quota');
    mkdirSync(join(appDataDir, 'conversations'), { recursive: true });
    const env = { ANTIGRAVITY_APP_DATA_DIR: appDataDir, AGY_FAMILY_QUOTA_DATA_DIR: pluginDataDir };

    const room = createFamilyRoom();
    const now = Date.UTC(2026, 11, 20, 10, 0, 0);
    const thirtyDaysAgo = now - 30 * 86400_000;
    const store = createFamilyStore(pluginDataDir);
    store.updateConfig({
      memberName: '我',
      sync: { enabled: true, bindCode: room.bindCode, intervalMin: 15 }
    });

    const oldPeer = {
      v: 1,
      memberId: 'old-peer',
      memberName: '老王',
      generatedAtMs: thirtyDaysAgo,
      weekKey: '2026-11-22',
      pools: { gemini: { reset: thirtyDaysAgo + 86400_000, rem: 0.5, in: 5_000_000, cr: 0, out: 0, req: 10 } }
    };
    const oldCipher = encryptTokenPayload(encodeWeeklyToken(oldPeer), room.keyHex);
    store.writeSyncCache({ updatedAtMs: thirtyDaysAgo, reports: [oldPeer] });

    const relayMessages = [{ event: 'message', message: oldCipher }];
    const mockFetch = async (_url, init = {}) => {
      if ((init.method || 'GET') === 'POST') return new Response('{}', { status: 200 });
      return new Response(relayMessages.map(m => JSON.stringify(m)).join('\n'), { status: 200 });
    };

    const handle = createHostActionHandler({ env, home: tmp, pluginDataDir, fetchImpl: mockFetch });

    // 30天前的成员依然保留，不会因为超期而消失
    const st1 = await handle('sync.status', {});
    assert.equal(st1.reports.length, 2);
    assert.ok(st1.reports.some(r => r.memberId === 'old-peer'));

    // 不能移除当前设备自己
    await assert.rejects(
      () => handle('sync.removeMember', { memberId: st1.selfMemberId }),
      /不能移除当前设备/
    );

    // 手动移除老王
    const rmRes = await handle('sync.removeMember', { memberId: 'old-peer' });
    assert.equal(rmRes.reports.length, 1);
    assert.equal(rmRes.reports.some(r => r.memberId === 'old-peer'), false);

    // 立即同步拉取到中继里老王的旧消息，也不应复活
    const syncAfterRm = await handle('sync.now', { forcePush: false });
    assert.equal(syncAfterRm.reports.length, 1);
    assert.equal(syncAfterRm.reports.some(r => r.memberId === 'old-peer'), false);

    // 如果老王后续以更新的时间戳重新上报，则允许重新加入
    const newerPeer = {
      ...oldPeer,
      generatedAtMs: Date.now() + 60_000
    };
    relayMessages.push({
      event: 'message',
      message: encryptTokenPayload(encodeWeeklyToken(newerPeer), room.keyHex)
    });
    const syncRejoined = await handle('sync.now', { forcePush: false });
    assert.equal(syncRejoined.reports.length, 2);
    assert.ok(syncRejoined.reports.some(r => r.memberId === 'old-peer'));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('同账号不同电脑自动累加合并、FQ2 携带匿名 accountId 与手动合并/拆分', async () => {
  const acctId = hashAccountEmail('SameUser@example.com');
  assert.match(acctId, /^[0-9a-f]{8}$/);
  assert.equal(acctId, hashAccountEmail(' sameuser@example.com '));

  const now = Date.UTC(2026, 11, 9, 10, 0, 0);
  const reset = now + 4 * 86400_000;
  const dev1 = {
    v: 1,
    memberId: 'aaaa1111',
    accountId: acctId,
    memberName: '打小皮',
    generatedAtMs: now - 3600_000,
    weekKey: '2026-12-13',
    pools: { gemini: { reset, start: reset - WEEKLY_MS, rem: 0.5, at: now - 3600_000, in: 100_000_000, cr: 0, out: 0, req: 400 } }
  };
  const dev2 = {
    v: 1,
    memberId: 'bbbb2222',
    accountId: acctId,
    memberName: '打小皮',
    generatedAtMs: now,
    weekKey: '2026-12-13',
    pools: { gemini: { reset, start: reset - WEEKLY_MS, rem: 0.45, at: now, in: 20_000_000, cr: 0, out: 0, req: 50 } }
  };

  // FQ2 编解码应保留 accountId 且绝不出现邮箱明文
  const fq2 = encodeWeeklyToken(dev1);
  assert.equal(fq2.includes('example.com'), false);
  const decoded = decodeWeeklyToken(fq2);
  assert.equal(decoded.memberId, 'aaaa1111');
  assert.equal(decoded.accountId, acctId);

  // 同 accountId 的两台设备在 mergeFamilyReports 中自动归并为 1 人且消耗累加
  const autoMerged = mergeFamilyReports({ reports: [dev1, dev2], poolKey: 'gemini', metric: 'total' });
  assert.equal(autoMerged.memberCount, 1);
  assert.equal(autoMerged.members[0].deviceCount, 2);
  assert.equal(autoMerged.members[0].value, 120_000_000);
  assert.equal(autoMerged.members[0].usage.req, 450);
  assert.equal(autoMerged.members[0].staleInPool, false);
  assert.match(formatGroupSummaryText(autoMerged, 'zh-CN'), /2台设备/);

  // 老版本未携带 accountId 时，通过 sync.mergeMember / sync.unmergeMember 手动合并与拆分
  const tmp = mkdtempSync(join(tmpdir(), 'agy-fq-merge-'));
  try {
    const appDataDir = join(tmp, '.gemini', 'antigravity');
    const pluginDataDir = join(appDataDir, 'plugin_data', 'agy-family-quota');
    mkdirSync(join(appDataDir, 'conversations'), { recursive: true });
    const env = { ANTIGRAVITY_APP_DATA_DIR: appDataDir, AGY_FAMILY_QUOTA_DATA_DIR: pluginDataDir };
    const room = createFamilyRoom();
    const store = createFamilyStore(pluginDataDir);
    store.updateConfig({
      memberName: '沐春',
      sync: { enabled: true, bindCode: room.bindCode, intervalMin: 15 }
    });
    const oldDevA = { ...dev1, accountId: undefined };
    const oldDevB = { ...dev2, accountId: undefined };
    store.writeSyncCache({ updatedAtMs: now, reports: [oldDevA, oldDevB] });

    const handle = createHostActionHandler({ env, home: tmp, pluginDataDir });
    const before = await handle('sync.status', { poolKey: 'gemini', metric: 'total' });
    assert.equal(before.merged.memberCount, 3);

    const afterMerge = await handle('sync.mergeMember', {
      sourceMemberId: 'bbbb2222',
      targetMemberId: 'aaaa1111',
      poolKey: 'gemini',
      metric: 'total'
    });
    assert.equal(afterMerge.merged.memberCount, 2);
    const mergedPeer = afterMerge.merged.members.find(m => m.memberId === 'aaaa1111');
    assert.equal(mergedPeer.deviceCount, 2);
    assert.equal(mergedPeer.value, 120_000_000);

    const afterUnmerge = await handle('sync.unmergeMember', {
      memberId: 'aaaa1111',
      poolKey: 'gemini',
      metric: 'total'
    });
    assert.equal(afterUnmerge.merged.memberCount, 3);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('脏缓存时间戳自愈：剔除 NaN/超未来污染记录并允许正常同步覆盖', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'agy-fq-corrupt-ts-'));
  try {
    const store = createFamilyStore(tmp);
    const room = createFamilyRoom();
    const now = Date.UTC(2026, 11, 16, 6, 0, 0);
    const reset = Date.UTC(2026, 11, 20, 1, 38, 38);

    assert.equal(isValidReportTimestamp(1.6565588538217416e+19, now), false);
    assert.equal(isValidReportTimestamp(NaN, now), false);
    assert.equal(isValidReportTimestamp(now, now), true);

    store.updateConfig({
      memberName: '朋友',
      sync: { enabled: true, bindCode: room.bindCode, intervalMin: 15 }
    });

    // 复现 v0.7.2 解析 v0.7.3 错位产生的超大未来时间戳脏缓存
    const poisonedPeer = {
      v: 2,
      memberId: 'ffb48d3a',
      memberName: '沐春',
      generatedAtMs: 1.6565588538217416e+19,
      weekKey: '2026-12-20',
      pools: { gemini: { reset, start: reset - WEEKLY_MS, rem: 0.84, in: 50_000_000, cr: 0, out: 0, req: 100 } }
    };
    store.writeSyncCache({ updatedAtMs: now - 3600_000, reports: [poisonedPeer] });

    const selfReport = {
      v: 1,
      memberId: 'self-dev',
      memberName: '朋友',
      generatedAtMs: now,
      weekKey: '2026-12-20',
      pools: { gemini: { reset, start: reset - WEEKLY_MS, rem: 0.84, in: 1_000_000, cr: 0, out: 0, req: 10 } }
    };

    // buildSyncedReports 自动剔除脏缓存记录
    const cleaned = buildSyncedReports(store, selfReport, now);
    assert.equal(cleaned.length, 1);
    assert.equal(cleaned[0].memberId, 'self-dev');

    // store.upsertWeeklySnapshot 也不应写入脏时间戳记录
    store.upsertWeeklySnapshot({ weekKey: '2026-12-20', reports: [poisonedPeer, selfReport], now });
    const arc = store.listArchives().find(a => a.id === '2026-12-20');
    assert.ok(arc);
    assert.equal(arc.reports.length, 1);
    assert.equal(arc.reports[0].memberId, 'self-dev');

    // 中继里有正常的沐春记录 + 一条超未来时间异常消息
    const validPeer = {
      v: 1,
      memberId: 'ffb48d3a',
      accountId: '89a9f1e6',
      memberName: '沐春',
      generatedAtMs: now - 300_000,
      weekKey: '2026-12-20',
      pools: { gemini: { reset, start: reset - WEEKLY_MS, rem: 0.84, in: 60_000_000, cr: 0, out: 0, req: 120 } }
    };
    const futurePeer = {
      v: 1,
      memberId: 'bad-future',
      memberName: '异常成员',
      generatedAtMs: now + 10 * 86400_000,
      weekKey: '2026-12-20',
      pools: { gemini: { reset, start: reset - WEEKLY_MS, rem: 0.84, in: 1_000, cr: 0, out: 0, req: 1 } }
    };
    const relayLines = [
      JSON.stringify({ event: 'message', message: encryptTokenPayload(encodeWeeklyToken(validPeer), room.keyHex) }),
      JSON.stringify({ event: 'message', message: encryptTokenPayload(encodeWeeklyToken(futurePeer), room.keyHex) })
    ].join('\n');

    const mockFetch = async (_url, init = {}) => {
      if ((init.method || 'GET') === 'POST') return new Response('{}', { status: 200 });
      return new Response(relayLines, { status: 200 });
    };

    const syncRes = await syncFamilyRoom({
      bindCode: room.bindCode,
      overview: { report: selfReport },
      store,
      fetchImpl: mockFetch,
      forcePush: false,
      now
    });

    const peerAfter = syncRes.reports.find(r => r.memberId === 'ffb48d3a');
    assert.ok(peerAfter);
    assert.equal(peerAfter.generatedAtMs, now - 300_000);
    assert.equal(syncRes.reports.some(r => r.memberId === 'bad-future'), false);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('跨周闲置自动 pullOnly 刷新且之后恢复零请求；存在脏缓存时触发自愈拉取', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'agy-fq-idle-rollover-'));
  try {
    const store = createFamilyStore(tmp);
    const room = createFamilyRoom();
    const oldReset = Date.UTC(2026, 11, 13, 1, 39, 0);
    const newReset = Date.UTC(2026, 11, 20, 1, 39, 0);
    const oldSyncAt = Date.UTC(2026, 11, 12, 20, 12, 0);
    const nowAfterRollover = Date.UTC(2026, 11, 16, 6, 0, 0);

    const idleSelfOverview = {
      report: {
        v: 1,
        memberId: 'idle-self',
        memberName: 'BuLai',
        generatedAtMs: nowAfterRollover,
        weekKey: '2026-12-13',
        pools: {
          gemini: { reset: oldReset, start: oldReset - WEEKLY_MS, rem: 0.0168, in: 11_000_000, cr: 0, out: 0, req: 400 }
        }
      }
    };
    const fp = computeUsageFingerprint(idleSelfOverview);

    store.updateConfig({
      memberId: 'idle-self',
      memberName: 'BuLai',
      sync: {
        enabled: true,
        bindCode: room.bindCode,
        intervalMin: 15,
        lastPushedFingerprint: fp,
        lastPushAtMs: oldSyncAt,
        lastPullAtMs: oldSyncAt
      }
    });

    const peerNewCycle = {
      v: 1,
      memberId: 'peer-active',
      memberName: '沐春',
      generatedAtMs: nowAfterRollover - 600_000,
      weekKey: '2026-12-20',
      pools: {
        gemini: { reset: newReset, start: newReset - WEEKLY_MS, rem: 0.84, in: 50_000_000, cr: 0, out: 0, req: 1000 }
      }
    };
    const relayLines = JSON.stringify({
      event: 'message',
      message: encryptTokenPayload(encodeWeeklyToken(peerNewCycle), room.keyHex)
    });

    const methods = [];
    const mockFetch = async (_url, init = {}) => {
      const m = (init.method || 'GET').toUpperCase();
      methods.push(m);
      if (m === 'POST') return new Response('{}', { status: 200 });
      return new Response(relayLines, { status: 200 });
    };

    const scheduler = createSyncScheduler({
      pluginDataDir: tmp,
      fetchImpl: mockFetch,
      collectOverview: ({ now }) => ({
        ...idleSelfOverview,
        report: { ...idleSelfOverview.report, generatedAtMs: now }
      })
    });

    // 1) 跨周后首次 tick：尽管本机 fingerprint 未变，应发起一次仅 GET 的 pullOnly 拉取新周数据
    const r1 = await scheduler.tick(nowAfterRollover);
    assert.equal(r1.synced, true);
    assert.equal(r1.pullOnly, true);
    assert.deepEqual(methods, ['GET']);
    assert.equal(r1.reports.some(r => r.memberId === 'peer-active' && r.weekKey === '2026-12-20'), true);

    // 2) 过了间隔再次 tick（且新周期尚未过期）：无新消耗应恢复闲置零请求
    methods.length = 0;
    const r2 = await scheduler.tick(nowAfterRollover + 20 * 60_000);
    assert.equal(r2.skipped, 'idle');
    assert.deepEqual(methods, []);

    // 3) 若缓存中存在脏时间戳记录，下次到达间隔时自动触发一次 pullOnly 自愈
    const curReports = store.readSyncCache().reports;
    store.writeSyncCache({
      updatedAtMs: nowAfterRollover + 20 * 60_000,
      reports: [
        ...curReports,
        {
          v: 2,
          memberId: 'bad-cache',
          memberName: '毒缓存',
          generatedAtMs: 1.6565588538217416e+19,
          weekKey: '2026-12-20',
          pools: { gemini: { reset: newReset, rem: 0.84, in: 1, cr: 0, out: 0, req: 1 } }
        }
      ]
    });
    const r3 = await scheduler.tick(nowAfterRollover + 40 * 60_000);
    assert.equal(r3.synced, true);
    assert.equal(r3.pullOnly, true);
    assert.deepEqual(methods, ['GET']);
    assert.equal(r3.reports.some(r => r.memberId === 'bad-cache'), false);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('同周期无改时重置：防抖、快照回升检测、起点反推与持久化防失忆', () => {
  // 1) 防抖判据
  assert.equal(isQuotaRefillJump(0.445, 0.450), false);
  assert.equal(isQuotaRefillJump(0.50, 0.58), false);
  assert.equal(isQuotaRefillJump(0.3055, 0.9846), true);
  assert.equal(isQuotaRefillJump(0.88, 0.97), true); // delta=0.09 且 >=0.95

  // 2) 空闲间隙反推起点
  const lowAt = Date.parse('2026-12-25T00:18:04+08:00');
  const firstMorningReq = Date.parse('2026-12-25T08:26:10+08:00');
  const obsAt = Date.parse('2026-12-25T08:58:54+08:00');
  const inferred = inferRefillStartMs({
    lastLowAtMs: lowAt,
    observedAtMs: obsAt,
    refillFraction: 0.9846,
    poolKey: 'gemini',
    requests: [
      { billedAtMs: lowAt - 10_000, model: 'Gemini 4 Neon', inputTokens: 100 },
      { billedAtMs: firstMorningReq, model: 'Gemini 4 Neon', inputTokens: 200 },
      { billedAtMs: firstMorningReq + 60_000, model: 'Gemini 4 Neon', inputTokens: 300 }
    ]
  });
  assert.equal(inferred, firstMorningReq - 1000);

  // 3) quota-snapshots.json 更新于 quota-samples.json 时正确触发重置，并持久化防后续下降失忆
  const ptDir = mkdtempSync(join(tmpdir(), 'agy-fq-refill-pt-'));
  const fqDir = mkdtempSync(join(tmpdir(), 'agy-fq-refill-fq-'));
  try {
    const email = 'family@example.com';
    const acctId = hashAccountEmail(email);
    const resetTimeMs = Date.parse('2026-12-30T18:21:41+08:00');

    writeFileSync(join(ptDir, 'account-timeline.json'), JSON.stringify([
      { email, sinceMs: resetTimeMs - WEEKLY_MS }
    ]));
    writeFileSync(join(ptDir, 'quota-samples.json'), JSON.stringify([
      {
        id: `${email}::gemini-weekly`,
        resetTimeMs,
        active: true,
        // 故意模拟 agy-powertools lastAt 已推进但 checkpoints 未记录回升
        lastAt: obsAt + 60_000,
        checkpoints: [
          { atMs: lowAt, fraction: 0.3055, observedTokens: 660_000_000, observedRequests: 3200 }
        ]
      }
    ]));
    writeFileSync(join(ptDir, 'quota-snapshots.json'), JSON.stringify({
      [email]: {
        email,
        observedAt: obsAt,
        buckets: [
          {
            bucketId: 'gemini-weekly',
            window: 'weekly',
            remainingFraction: 0.9846,
            resetTimeMs
          }
        ]
      }
    }));

    const requests = [
      { id: 'old-1', billedAtMs: lowAt - 5000, model: 'Gemini 4 Neon', inputTokens: 10_000_000, cacheReadTokens: 0, outputTokens: 500_000 },
      { id: 'new-1', billedAtMs: firstMorningReq, model: 'Gemini 4 Neon', inputTokens: 1000, cacheReadTokens: 0, outputTokens: 200 }
    ];

    const merged = readMergedQuotaPools({
      pluginDataDir: fqDir,
      powertoolsDataDir: ptDir,
      targetAccountId: acctId,
      now: obsAt + 60_000,
      requests
    });
    const gem = merged.pools.find(p => p.key === 'gemini');
    assert.ok(gem);
    assert.equal(gem.remainingFraction, 0.9846);
    assert.ok(gem.detectedRefill);
    assert.equal(gem.refilledAtMs, firstMorningReq - 1000);
    assert.equal(gem.refillEpoch, 2);

    const store = createFamilyStore(fqDir);
    store.recordCycleReset(gem.detectedRefill, obsAt + 60_000);

    const report = buildPersonalWeeklyReport({
      memberId: 'ffb48d3a',
      memberName: '沐春',
      accountId: acctId,
      now: obsAt + 60_000,
      powertools: merged,
      requests
    });
    assert.equal(report.weekKey, '2026-12-30_r2');
    assert.equal(report.pools.gemini.req, 1);
    assert.equal(report.pools.gemini.in, 1000);
    assert.equal(report.pools.gemini.start, firstMorningReq - 1000);

    // 4) 模拟后续额度下降到 0.50，确认重启读取仍保留 cycle-resets.json 锚点不失忆
    writeFileSync(join(ptDir, 'quota-snapshots.json'), JSON.stringify({
      [email]: {
        email,
        observedAt: obsAt + 3600_000,
        buckets: [
          {
            bucketId: 'gemini-weekly',
            window: 'weekly',
            remainingFraction: 0.50,
            resetTimeMs
          }
        ]
      }
    }));
    const mergedLater = readMergedQuotaPools({
      pluginDataDir: fqDir,
      powertoolsDataDir: ptDir,
      targetAccountId: acctId,
      now: obsAt + 3600_000,
      requests
    });
    const gemLater = mergedLater.pools.find(p => p.key === 'gemini');
    assert.equal(gemLater.cycleStartMs, firstMorningReq - 1000);
    assert.equal(gemLater.refillEpoch, 2);
  } finally {
    rmSync(ptDir, { recursive: true, force: true });
    rmSync(fqDir, { recursive: true, force: true });
  }
});

test('原生 observeQuotaGroups 同周期重置检测、FQ2 尾缀扩展兼容、跨波次合并隔离与分档归档', () => {
  const fqDir = mkdtempSync(join(tmpdir(), 'agy-fq-subcycle-'));
  try {
    const store = createFamilyStore(fqDir);
    const resetMs = Date.parse('2026-12-30T18:21:00+08:00');
    const lowAt = Date.parse('2026-12-25T00:18:00+08:00');
    const refillReqAt = Date.parse('2026-12-25T08:26:00+08:00');
    const obsAt = Date.parse('2026-12-25T09:00:00+08:00');
    const acctId = hashAccountEmail('family@example.com');

    // 1) 原生 observeQuotaGroups 先记录低点，再记录跳升
    store.observeQuotaGroups(
      [{ displayName: 'Gemini', buckets: [{ bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.30, resetTimeMs: resetMs }] }],
      [{ billedAtMs: lowAt - 1000, model: 'Gemini 4 Neon', inputTokens: 5000, cacheReadTokens: 0, outputTokens: 100 }],
      lowAt,
      { activeAccountId: acctId }
    );
    store.observeQuotaGroups(
      [{ displayName: 'Gemini', buckets: [{ bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.985, resetTimeMs: resetMs }] }],
      [
        { billedAtMs: lowAt - 1000, model: 'Gemini 4 Neon', inputTokens: 5000, cacheReadTokens: 0, outputTokens: 100 },
        { billedAtMs: refillReqAt, model: 'Gemini 4 Neon', inputTokens: 800, cacheReadTokens: 0, outputTokens: 200 }
      ],
      obsAt,
      { activeAccountId: acctId }
    );
    const savedResets = store.readCycleResets();
    assert.equal(savedResets.length, 1);
    assert.equal(savedResets[0].refillStartMs, refillReqAt - 1000);

    // 2) FQ2 尾缀扩展编解码 + 模拟旧版只读到 pool 末尾也绝不出错
    const newStart = refillReqAt - 1000;
    const refilledRep = {
      v: 2,
      memberId: 'ffb48d3a',
      accountId: acctId,
      memberName: '沐春',
      generatedAtMs: obsAt,
      weekKey: '2026-12-30_r2',
      pools: {
        gemini: { reset: resetMs, start: newStart, rem: 0.9846, at: obsAt, in: 1000, cr: 0, out: 200, th: 0, req: 1 }
      }
    };
    const encoded = encodeWeeklyToken(refilledRep);
    const decoded = decodeWeeklyToken(encoded);
    assert.equal(decoded.pools.gemini.start, Math.round(newStart / 60000) * 60000);
    assert.equal(decoded.pools.gemini.in, 1000);
    assert.equal(decoded.pools.gemini.req, 1);
    // 确保包含 0xE1 扩展标志字节且校验码通过
    const rawBuf = Buffer.from(encoded.slice(4), 'base64url');
    assert.ok(rawBuf.includes(0xE1));

    // 3) 跨波次合并隔离：旧波次离线成员标为 staleInPool，不混入新波次 Token 与 remainingFraction
    const oldPeerRep = {
      v: 2,
      memberId: 'fb829557',
      memberName: 'Bulai',
      generatedAtMs: lowAt,
      weekKey: '2026-12-30',
      pools: {
        gemini: { reset: resetMs, start: resetMs - WEEKLY_MS, rem: 0.3055, at: lowAt, in: 50_000_000, cr: 0, out: 5_000_000, th: 0, req: 500 }
      }
    };
    const merged = mergeFamilyReports({
      reports: [decoded, oldPeerRep],
      poolKey: 'gemini',
      metric: 'effective'
    });
    assert.equal(merged.isMidCycleRefill, true);
    assert.ok(Math.abs(merged.groupUsedPct - 1.54) < 0.02);
    const mSelf = merged.members.find(m => m.memberId === 'ffb48d3a');
    const mOld = merged.members.find(m => m.memberId === 'fb829557');
    assert.equal(mSelf.staleInPool, false);
    assert.equal(mOld.staleInPool, true);
    assert.equal(mOld.value, 0);

    // 4) 分档归档：保留重置前 2026-12-30.json 不被覆写，新波次落盘为 2026-12-30_r2.json，且月度结算同时计入两波
    store.upsertWeeklySnapshot({ weekKey: '2026-12-30', reports: [oldPeerRep], now: obsAt });
    persistCycleArchives(store, [decoded], decoded, obsAt);

    const archives = store.listArchives();
    const arcOld = archives.find(a => a.id === '2026-12-30');
    const arcNew = archives.find(a => a.id === '2026-12-30_r2');
    assert.ok(arcOld, '旧波次归档 2026-12-30 必须保留');
    assert.ok(arcNew, '新波次归档 2026-12-30_r2 必须独立落盘');
    assert.equal(arcOld.reports[0].pools.gemini.in, 50_000_000);
    assert.equal(arcNew.reports[0].pools.gemini.in, 1000);
    assert.equal(resolveCanonicalWeekKey([decoded, oldPeerRep]), '2026-12-30_r2');

    // 后上线队友同步后自动对齐最早 refillStartMs（保留本地更早的 refillReqAt - 1000）
    const laterPeer = {
      ...decoded,
      memberId: '4db2ec70',
      memberName: '打小皮',
      pools: {
        gemini: { ...decoded.pools.gemini, start: newStart + 25 * 60_000 }
      }
    };
    syncSharedCycleResetsFromReports(store, [laterPeer], acctId, obsAt + 30 * 60_000);
    assert.equal(store.readCycleResets()[0].refillStartMs, newStart);

    // 月度结算同时累计两波
    const monthly = aggregateMonthlyArchives(archives, {
      month: '2026-12',
      poolKey: 'gemini',
      metric: 'effective'
    });
    assert.equal(monthly.weekCount, 2);
  } finally {
    rmSync(fqDir, { recursive: true, force: true });
  }
});

test('会话扫描支持 minMtimeMs 过滤、eventsCache 缓存与 buildStamp 热替换注入', () => {
  const tempRoot = mkdtempSync(join(tmpdir(), 'agy-fq-scan-opt-'));
  try {
    const convDir = join(tempRoot, 'conversations');
    mkdirSync(convDir, { recursive: true });

    const createSampleDb = (name, reqId, mtimeSec) => {
      const dbPath = join(convDir, `${name}.db`);
      const db = new DatabaseSync(dbPath);
      db.exec(`
        CREATE TABLE gen_metadata (idx INTEGER PRIMARY KEY, data BLOB);
        CREATE TABLE steps (idx INTEGER PRIMARY KEY, metadata BLOB);
      `);
      const tsMs = mtimeSec * 1000;
      db.prepare('INSERT INTO steps (idx, metadata) VALUES (?, ?)').run(0, pbTimestamp(1, tsMs));
      const usageBuf = Buffer.concat([pbVarint(2, 500), pbVarint(3, 100), pbVarint(5, 0)]);
      const reqIdEntry = Buffer.concat([pbString(1, 'request_id'), pbString(2, reqId)]);
      const chatBuf = Buffer.concat([pbString(21, 'Gemini 4 Neon'), pbBytes(4, usageBuf), pbBytes(20, reqIdEntry)]);
      const genBuf = Buffer.concat([pbBytes(1, chatBuf), pbVarint(2, 0), pbString(4, 'exec-1')]);
      db.prepare('INSERT INTO gen_metadata (idx, data) VALUES (?, ?)').run(0, genBuf);
      db.close();
      utimesSync(dbPath, mtimeSec, mtimeSec);
    };

    const nowSec = Math.floor(Date.now() / 1000);
    createSampleDb('old-conv', 'req-old', nowSec - 20 * 86400);
    createSampleDb('recent-conv', 'req-recent', nowSec - 3600);

    // 1) 带 10 天 minMtimeMs 仅解析近期会话，仍保留总会话数
    const filtered = scanAllConversationRequests(tempRoot, { minMtimeMs: (nowSec - 10 * 86400) * 1000 });
    assert.equal(filtered.conversationCount, 2);
    assert.equal(filtered.requests.length, 1);
    assert.equal(filtered.requests[0].id, 'req-recent');

    // 2) 再次扫描应命中 eventsCache 并返回一致结果
    const filteredCached = scanAllConversationRequests(tempRoot, { minMtimeMs: (nowSec - 10 * 86400) * 1000 });
    assert.equal(filteredCached.requests.length, 1);
    assert.equal(filteredCached.requests[0].id, 'req-recent');

    // 3) 不传 minMtimeMs 时仍返回全量
    const full = scanAllConversationRequests(tempRoot);
    assert.equal(full.conversationCount, 2);
    assert.equal(full.requests.length, 2);

    // 4) buildTitlebarClientSource 注入 __AGY_FAMILY_QUOTA_BUILD_STAMP
    const src = buildTitlebarClientSource('0.7.5');
    assert.ok(src.includes('globalThis.__AGY_FAMILY_QUOTA_VERSION="0.7.5";'));
    assert.ok(/globalThis\.__AGY_FAMILY_QUOTA_BUILD_STAMP="0\.7\.5:\d+";/.test(src));
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('跨天僵尸 checkpoint 回归：绝不误触发假第3波重置，真实二次回满仍正常识别', () => {
  const ptDir = mkdtempSync(join(tmpdir(), 'agy-fq-zombie-pt-'));
  const fqDir = mkdtempSync(join(tmpdir(), 'agy-fq-zombie-fq-'));
  try {
    const email = 'family@example.com';
    const acctId = hashAccountEmail(email);
    const resetTimeMs = Date.parse('2026-12-30T18:21:41+08:00');
    const zombieAt = Date.parse('2026-12-25T00:18:04+08:00');
    const morningRefillReq = Date.parse('2026-12-25T08:26:10+08:00');
    const day1Obs = Date.parse('2026-12-25T08:58:54+08:00');
    const day2Obs = Date.parse('2026-12-26T09:39:48+08:00');
    const day3RefillObs = Date.parse('2026-12-27T10:00:00+08:00');

    writeFileSync(join(ptDir, 'account-timeline.json'), JSON.stringify([
      { email, sinceMs: resetTimeMs - WEEKLY_MS }
    ]));
    // 模拟 quota-samples.json 的 checkpoint 永久冻死在 12/25 00:18 frac=0.3055
    writeFileSync(join(ptDir, 'quota-samples.json'), JSON.stringify([
      {
        id: `${email}::gemini-weekly`,
        resetTimeMs,
        active: true,
        lastAt: day2Obs,
        checkpoints: [{ atMs: zombieAt, fraction: 0.3055, observedTokens: 660_000_000, observedRequests: 3200 }]
      }
    ]));
    writeFileSync(join(ptDir, 'quota-snapshots.json'), JSON.stringify({
      [email]: {
        email,
        observedAt: day1Obs,
        buckets: [{ bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.9657, resetTimeMs }]
      }
    }));

    const store = createFamilyStore(fqDir);
    const requests = [
      { id: 'r-old', billedAtMs: zombieAt - 1000, model: 'Gemini 4 Neon', inputTokens: 100000, cacheReadTokens: 0, outputTokens: 1000 },
      { id: 'r-d1', billedAtMs: morningRefillReq, model: 'Gemini 4 Neon', inputTokens: 5000, cacheReadTokens: 0, outputTokens: 200 },
      { id: 'r-d2', billedAtMs: day2Obs - 60_000, model: 'Gemini 4 Neon', inputTokens: 8000, cacheReadTokens: 0, outputTokens: 300 },
      { id: 'r-d3', billedAtMs: day3RefillObs - 60_000, model: 'Gemini 4 Neon', inputTokens: 1000, cacheReadTokens: 0, outputTokens: 100 }
    ];

    // Day 1: 正确检测到第一次重置并写入 cycle-resets.json（refillEpoch = 2）
    const m1 = readMergedQuotaPools({ pluginDataDir: fqDir, powertoolsDataDir: ptDir, targetAccountId: acctId, now: day1Obs, requests });
    const g1 = m1.pools.find(p => p.key === 'gemini');
    assert.ok(g1.detectedRefill);
    assert.equal(g1.refillEpoch, 2);
    store.recordCycleReset(g1.detectedRefill, day1Obs);

    // Day 2: 过了 25 小时，剩余额度降到 0.7964（仍比旧僵尸点 0.3055 高 +0.49）
    writeFileSync(join(ptDir, 'quota-snapshots.json'), JSON.stringify({
      [email]: {
        email,
        observedAt: day2Obs,
        buckets: [{ bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.7964, resetTimeMs }]
      }
    }));
    const m2 = readMergedQuotaPools({ pluginDataDir: fqDir, powertoolsDataDir: ptDir, targetAccountId: acctId, now: day2Obs, requests });
    const g2 = m2.pools.find(p => p.key === 'gemini');
    assert.equal(g2.detectedRefill, undefined, '绝不能拿旧波次僵尸 checkpoint 重复触发假重置');
    assert.equal(g2.refillEpoch, 2);
    assert.equal(g2.cycleStartMs, morningRefillReq - 1000);
    assert.ok(g2.snapshotLowUpdate);
    assert.equal(store.updateCycleResetLow(g2.snapshotLowUpdate), true);
    assert.equal(store.readCycleResets()[0].latestLowFraction, 0.7964);

    // 尝试强制写入带旧 baselineAtMs 的假重置也必须被 recordCycleReset 去重拦下
    const dup = store.recordCycleReset({
      accountId: acctId,
      poolKey: 'gemini',
      resetTimeMs,
      refillStartMs: day2Obs - 1000,
      detectedAtMs: day2Obs,
      baselineAtMs: zombieAt,
      prevFraction: 0.3055,
      refillFraction: 0.7964
    }, day2Obs);
    assert.equal(dup.changed, false);
    assert.equal(store.readCycleResets().length, 1);

    // Day 3: 官方真的发生第二次回满（0.7964 -> 0.99），正确识别为第 3 波
    writeFileSync(join(ptDir, 'quota-snapshots.json'), JSON.stringify({
      [email]: {
        email,
        observedAt: day3RefillObs,
        buckets: [{ bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.99, resetTimeMs }]
      }
    }));
    const m3 = readMergedQuotaPools({ pluginDataDir: fqDir, powertoolsDataDir: ptDir, targetAccountId: acctId, now: day3RefillObs, requests });
    const g3 = m3.pools.find(p => p.key === 'gemini');
    assert.ok(g3.detectedRefill, '真正的第二次回满必须被正确识别');
    assert.equal(g3.refillEpoch, 3);
    assert.equal(g3.detectedRefill.prevFraction, 0.7964);
    store.recordCycleReset(g3.detectedRefill, day3RefillObs);
    assert.equal(store.readCycleResets().length, 2);
  } finally {
    rmSync(ptDir, { recursive: true, force: true });
    rmSync(fqDir, { recursive: true, force: true });
  }
});

test('防传染与自动自愈：自动清洗伪重置、同步拒绝假第2+波、合并与归档不被孤立伪 start 劫持', () => {
  const fqDir = mkdtempSync(join(tmpdir(), 'agy-fq-anti-infect-'));
  try {
    const resetTimeMs = Date.parse('2026-12-30T18:21:41+08:00');
    const wave2Start = Date.parse('2026-12-25T08:26:00+08:00');
    const fakeWave3Start = Date.parse('2026-12-26T09:39:00+08:00');
    const acctId = hashAccountEmail('family@example.com');

    // 1) 直接写入被污染的 cycle-resets.json（含 v0.7.5 同 prevFraction 伪记录 + 伪 sync 传染记录 + 真实二次重置）
    writeFileSync(join(fqDir, 'cycle-resets.json'), JSON.stringify([
      {
        accountId: acctId,
        poolKey: 'gemini',
        resetTimeMs,
        refillStartMs: wave2Start,
        detectedAtMs: wave2Start + 3600_000,
        prevFraction: 0.3055492,
        refillFraction: 0.9657,
        latestLowFraction: 0.7896,
        latestLowAtMs: Date.parse('2026-12-26T09:55:50+08:00'),
        source: 'snapshot'
      },
      {
        accountId: acctId,
        poolKey: 'gemini',
        resetTimeMs,
        refillStartMs: fakeWave3Start,
        detectedAtMs: Date.parse('2026-12-26T10:03:20+08:00'),
        prevFraction: null,
        refillFraction: null,
        source: 'sync'
      },
      {
        accountId: acctId,
        poolKey: 'gemini',
        resetTimeMs,
        refillStartMs: fakeWave3Start + 3600_000,
        detectedAtMs: Date.parse('2026-12-26T11:00:00+08:00'),
        baselineAtMs: null,
        prevFraction: 0.3055492,
        refillFraction: 0.7964,
        source: 'snapshot'
      }
    ]));

    // 验证 sanitizeCycleResetRecords 与 store.readCycleResets() 自动清洗并落盘
    const store = createFamilyStore(fqDir);
    const healed = store.readCycleResets();
    assert.equal(healed.length, 1);
    assert.equal(healed[0].refillStartMs, wave2Start);
    const persistedAfterHeal = JSON.parse(readFileSync(join(fqDir, 'cycle-resets.json'), 'utf8'));
    assert.equal(persistedAfterHeal.length, 1);

    // 真实有回满证据的二次重置必须保留
    const realWave3 = sanitizeCycleResetRecords([
      healed[0],
      {
        accountId: acctId,
        poolKey: 'gemini',
        resetTimeMs,
        refillStartMs: Date.parse('2026-12-27T10:00:00+08:00'),
        detectedAtMs: Date.parse('2026-12-27T10:05:00+08:00'),
        baselineAtMs: Date.parse('2026-12-26T09:55:50+08:00'),
        prevFraction: 0.55,
        refillFraction: 0.99,
        source: 'snapshot'
      }
    ]);
    assert.equal(realWave3.length, 2);

    // 2) syncSharedCycleResetsFromReports：本机实测 0.545 未回满时，拒绝采纳队友传来的假 12/26 09:39（哪怕对方带旧 rem=0.9398）
    const now = Date.parse('2026-12-26T17:00:00+08:00');
    const peerInfected = {
      v: 2,
      memberId: '4db2ec70',
      memberName: '打小皮',
      generatedAtMs: now - 60_000,
      weekKey: '2026-12-30',
      pools: {
        gemini: { reset: resetTimeMs, start: fakeWave3Start, rem: 0.9398, at: now - 60_000, in: 1000, cr: 0, out: 100, req: 10 }
      }
    };
    const changed = syncSharedCycleResetsFromReports(store, [peerInfected], acctId, now, {
      localPools: [{ key: 'gemini', remainingFraction: 0.545, lastSampleAtMs: now - 30_000 }]
    });
    assert.equal(changed, false, '本机实测未回满时必须拒绝采纳远程假第3波 start');
    assert.equal(store.readCycleResets().length, 1);

    // 3) mergeFamilyReports 传入 trustedCycleStarts：不被孤立伪 09:39 劫持为 _r3，且保留队友消耗
    const selfRep = {
      v: 2,
      memberId: 'ffb48d3a',
      accountId: acctId,
      memberName: '沐春',
      generatedAtMs: now,
      weekKey: '2026-12-30_r2',
      pools: {
        gemini: { reset: resetTimeMs, start: wave2Start, rem: 0.545, at: now, in: 5000, cr: 0, out: 500, req: 50 }
      }
    };
    const merged = mergeFamilyReports({
      reports: [selfRep, peerInfected, {
        v: 2,
        memberId: 'c121ddec',
        memberName: '副机',
        generatedAtMs: now - 10_000,
        weekKey: '2026-12-30',
        pools: { gemini: { reset: resetTimeMs, start: fakeWave3Start, rem: 0.3067, at: now - 10_000, in: 0, cr: 0, out: 0, req: 0 } }
      }],
      poolKey: 'gemini',
      metric: 'effective',
      trustedCycleStarts: { gemini: { resetTimeMs, cycleStartMs: wave2Start } }
    });
    assert.equal(merged.cycleStartMs, wave2Start);
    assert.ok(Math.abs(merged.remainingFraction - 0.545) < 1e-6, '同波次内不应被滞后高值或偏离起点伪 low 值覆盖');
    const peerRow = merged.members.find(m => m.memberId === '4db2ec70');
    assert.equal(peerRow.staleInPool, false);
    assert.equal(peerRow.value, 1100);

    // 4) persistCycleArchives & resolveCanonicalWeekKey：基于已确认锚点分档，不裂出 _r3.json
    persistCycleArchives(store, [selfRep, peerInfected], selfRep, now);
    const arcIds = store.listArchives().map(a => a.id);
    assert.ok(arcIds.includes('2026-12-30_r2'));
    assert.equal(arcIds.includes('2026-12-30_r3'), false);
    assert.equal(resolveCanonicalWeekKey([selfRep, peerInfected], selfRep.weekKey, store.readCycleResets()), '2026-12-30_r2');

    // 5) 时间因果律回归：12/26 09:39 伪 sync 记录即使带 prevFraction/refillFraction，因无 baselineAtMs 且早于前波低点 17:20，必须被清洗与拒绝
    const causalCleaned = sanitizeCycleResetRecords([
      {
        accountId: acctId,
        poolKey: 'gemini',
        resetTimeMs,
        refillStartMs: wave2Start,
        detectedAtMs: wave2Start + 3600_000,
        baselineAtMs: Date.parse('2026-12-25T00:18:04+08:00'),
        prevFraction: 0.3055492,
        refillFraction: 0.9657,
        latestLowFraction: 0.5339,
        latestLowAtMs: Date.parse('2026-12-26T17:20:32+08:00'),
        source: 'snapshot'
      },
      {
        accountId: acctId,
        poolKey: 'gemini',
        resetTimeMs,
        refillStartMs: fakeWave3Start,
        detectedAtMs: Date.parse('2026-12-26T17:21:17+08:00'),
        baselineAtMs: null,
        prevFraction: 0.5339,
        refillFraction: 0.9398,
        latestLowFraction: 0.5339,
        latestLowAtMs: Date.parse('2026-12-26T17:20:32+08:00'),
        source: 'sync'
      }
    ]);
    assert.equal(causalCleaned.length, 1);
    assert.equal(causalCleaned[0].refillStartMs, wave2Start);

    // 即使不传 localPools，因 c.minStart (09:39) <= latestLowAtMs (17:20)，syncSharedCycleResetsFromReports 仍必须拒绝
    store.recordCycleReset(causalCleaned[0], now);
    store.updateCycleResetLow({
      accountId: acctId,
      poolKey: 'gemini',
      resetTimeMs,
      fraction: 0.5339,
      atMs: Date.parse('2026-12-26T17:20:32+08:00')
    });
    const causalChanged = syncSharedCycleResetsFromReports(
      store,
      [{ ...peerInfected, generatedAtMs: Date.parse('2026-12-26T17:21:17+08:00') }],
      acctId,
      Date.parse('2026-12-26T17:22:00+08:00')
    );
    assert.equal(causalChanged, false);
    assert.equal(store.readCycleResets().length, 1);
  } finally {
    rmSync(fqDir, { recursive: true, force: true });
  }
});
