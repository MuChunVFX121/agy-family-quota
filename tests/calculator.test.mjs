import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { fields, string } from '../lib/protobuf.mjs';
import { scanAllConversationRequests, classifyPool } from '../lib/conversations.mjs';
import { readPowertoolsWeeklyPools, readMergedQuotaPools, WEEKLY_MS } from '../lib/powertools-reader.mjs';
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
import { createHostActionHandler } from '../lib/titlebar-host.mjs';
import {
  buildInvitePrompt,
  createFamilyRoom,
  decodeBindCode,
  encryptTokenPayload,
  decryptTokenPayload,
  resolveCanonicalWeekKey,
  buildSyncedReports,
  syncFamilyRoom,
  createSyncScheduler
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

test('跨周重置时自动隔离上周离线成员缓存，防止串周与重复累计', async () => {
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

    // buildSyncedReports 不应把上周 Bob 混入新一周
    const liveOnly = buildSyncedReports(store, selfWeek2, dec11);
    assert.equal(liveOnly.length, 1);
    assert.equal(liveOnly[0].memberId, 'self-a');

    // syncFamilyRoom 触发后：Bob 应被保留在旧周归档 2026-12-10，新周 2026-12-17 中只有 Alice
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
    assert.equal(syncRes.reports.length, 1);
    assert.equal(syncRes.reports[0].memberId, 'self-a');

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
