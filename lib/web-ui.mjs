import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { getAppDataDir, getPowertoolsDataDir, getPluginDataDir } from './paths.mjs';
import { scanAllConversationRequests } from './conversations.mjs';
import { readAccountTimeline, readActiveAccountId, readMergedQuotaPools } from './powertools-reader.mjs';
import {
  METRICS,
  buildPersonalWeeklyReport
} from './calculator.mjs';
import { createFamilyStore } from './store.mjs';
import { normalizeLanguage } from './i18n.mjs';
import { createHostActionHandler } from './titlebar-host.mjs';
import { maskBindCode, syncSharedCycleResetsFromReports } from './family-sync.mjs';
import { getInstalledVersion } from './updater.mjs';

function findPreloadJs(env = process.env, home = homedir()) {
  const candidates = [
    env.ANTIGRAVITY_APP_DATA_DIR && join(env.ANTIGRAVITY_APP_DATA_DIR, 'lib', 'node_modules', 'sidecar_sdk', 'preload.js'),
    join(home, '.gemini', 'antigravity', 'lib', 'node_modules', 'sidecar_sdk', 'preload.js')
  ].filter(Boolean);
  for (const p of candidates) {
    if (existsSync(p)) {
      try {
        return readFileSync(p, 'utf8');
      } catch {
        // 忽略读取失败
      }
    }
  }
  return '';
}

function readJsonBody(req, maxBytes = 256 * 1024) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', chunk => {
      raw += chunk;
      if (raw.length > maxBytes) {
        reject(new Error('请求体过大'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw.trim()) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('JSON 格式无效'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

function renderHtml() {
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>家庭周额度统计 / Family Quota</title>
  <style>
    :root {
      color-scheme: light dark;
      --bg: #0f1115;
      --card: #171a21;
      --card-2: #1f242e;
      --card-3: #262c38;
      --border: #2a303c;
      --text: #eef1f6;
      --muted: #98a2b3;
      --accent: #38bdf8;
      --accent-soft: rgba(56, 189, 248, 0.14);
      --danger: #f87171;
      --ok: #34d399;
      --bar-empty: #2a303c;
    }
    @media (prefers-color-scheme: light) {
      :root {
        --bg: #f6f8fb;
        --card: #ffffff;
        --card-2: #f8fafc;
        --card-3: #f1f5f9;
        --border: #e2e8f0;
        --text: #0f172a;
        --muted: #64748b;
        --accent: #0284c7;
        --accent-soft: rgba(2, 132, 199, 0.1);
        --danger: #dc2626;
        --ok: #10b981;
        --bar-empty: #e2e8f0;
      }
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 10px 12px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
      background: var(--bg);
      color: var(--text);
      font-size: 12px;
      line-height: 1.4;
    }
    .wrap { max-width: 580px; margin: 0 auto; display: flex; flex-direction: column; gap: 8px; }
    .between { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
    .row { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; }
    .title { font-weight: 600; font-size: 13.5px; }
    .pill { font-size: 10.5px; padding: 1px 6px; border-radius: 999px; background: var(--accent-soft); color: var(--accent); font-weight: 500; font-variant-numeric: tabular-nums; }
    .muted { color: var(--muted); font-size: 11px; }
    input, select, button {
      font: inherit; color: var(--text); background: var(--card-2);
      border: 1px solid var(--border); border-radius: 6px; height: 24px; padding: 0 7px;
    }
    input:focus, select:focus { outline: 1px solid var(--accent); border-color: var(--accent); }
    button { cursor: pointer; font-weight: 500; display: inline-flex; align-items: center; justify-content: center; white-space: nowrap; }
    button:hover:not(:disabled) { border-color: var(--accent); }
    button:disabled { opacity: 0.6; cursor: not-allowed; }
    button.primary { background: var(--accent); color: #fff; border-color: transparent; }
    button.soft { background: var(--accent-soft); color: var(--accent); border-color: transparent; }
    button.ghost { background: transparent; border-color: transparent; color: var(--muted); padding: 0 5px; }
    button.ghost:hover:not(:disabled) { color: var(--text); background: var(--card-3); }
    button.danger { color: var(--danger); }
    .seg-tabs {
      display: grid; grid-template-columns: repeat(3, 1fr); gap: 3px;
      background: var(--card-3); padding: 2px; border-radius: 7px;
    }
    .tab {
      text-align: center; height: 24px; line-height: 24px; border-radius: 5px;
      color: var(--muted); cursor: pointer; font-size: 11.5px; font-weight: 500;
    }
    .tab.active { background: var(--card); color: var(--text); font-weight: 600; box-shadow: 0 1px 2px rgba(0,0,0,0.08); }
    .card {
      background: var(--card); border: 1px solid var(--border); border-radius: 10px;
      padding: 10px 12px; display: flex; flex-direction: column; gap: 8px;
    }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 7px; }
    .card-box {
      background: var(--card-2); border: 1px solid var(--border); border-radius: 8px;
      padding: 8px; display: flex; flex-direction: column; gap: 5px;
    }
    .big { font-size: 16px; font-weight: 700; font-variant-numeric: tabular-nums; line-height: 1.2; }
    .progress { height: 6px; border-radius: 999px; background: var(--bar-empty); overflow: hidden; display: flex; width: 100%; }
    .progress.sm { height: 4px; }
    .seg { height: 100%; transition: width .2s ease; }
    .sub-block { padding-top: 5px; border-top: 1px dashed var(--border); display: flex; flex-direction: column; gap: 3px; }
    .tag-mini { font-size: 10px; font-weight: 600; padding: 0 4px; border-radius: 4px; background: var(--card-3); color: var(--muted); }
    .dot-ok { display: inline-block; width: 7px; height: 7px; border-radius: 50%; background: var(--ok); margin-right: 4px; }
    table { width: 100%; border-collapse: collapse; font-size: 11.5px; }
    th, td { text-align: left; padding: 5px 4px; border-bottom: 1px solid var(--border); }
    th { color: var(--muted); font-weight: 500; font-size: 11px; }
    td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; }
    .dot { display: inline-block; width: 7px; height: 7px; border-radius: 50%; margin-right: 5px; vertical-align: middle; }
    tr.stale-row td { opacity: 0.62; }
    .member-rm-btn {
      height: 18px; min-width: 18px; padding: 0 4px; margin-left: 5px;
      border: none; background: transparent; color: var(--muted);
      font-size: 11px; line-height: 1; border-radius: 4px; vertical-align: middle;
    }
    .member-rm-btn:hover:not(:disabled) { color: var(--danger); background: var(--card-3); border-color: transparent; }
    .member-rm-btn.confirm { color: #fff; background: var(--danger); padding: 0 6px; font-size: 10px; font-weight: 600; }
    .member-merge-btn {
      height: 17px; padding: 0 5px; margin-left: 5px; font-size: 10px;
      border-radius: 4px; background: var(--accent-soft); color: var(--accent); border: none;
      vertical-align: middle;
    }
    .member-merge-btn:hover:not(:disabled) { opacity: 0.85; border-color: transparent; }
    .dev-badge { margin-left: 4px; vertical-align: middle; }
    .dev-badge.clickable { cursor: pointer; }
    .dev-badge.clickable:hover { color: var(--accent); }
    .toast {
      position: fixed; right: 14px; bottom: 14px; padding: 6px 10px; border-radius: 6px;
      background: var(--text); color: var(--bg); font-size: 11.5px; font-weight: 500;
      opacity: 0; pointer-events: none; transition: opacity .15s; box-shadow: 0 4px 12px rgba(0,0,0,0.2);
    }
    .toast.show { opacity: 1; }
    .hidden { display: none !important; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="card">
      <div class="between">
        <div class="row">
          <span class="title" id="brandTitle">家庭周额度</span>
          <span class="pill" id="weekBadge">…</span>
        </div>
        <div class="row">
          <button id="updateBtn" class="ghost" style="font-size:11px">v0.7.7</button>
          <button id="langBtn" class="ghost">EN</button>
          <button id="refreshBtn" class="ghost">↻</button>
        </div>
      </div>

      <div class="seg-tabs">
        <div class="tab active" data-tab="mine" id="tabBtnMine">我的本周</div>
        <div class="tab" data-tab="merge" id="tabBtnMerge">家庭共享</div>
        <div class="tab" data-tab="monthly" id="tabBtnMonthly">历史统计</div>
      </div>

      <div class="between">
        <input id="nameInput" type="text" placeholder="昵称" style="width:120px" />
        <select id="metricSelect">
          <option value="effective" id="optEff">有效 Token</option>
          <option value="total" id="optTotal">总 Token</option>
          <option value="nonCache" id="optNonCache">非缓存</option>
        </select>
      </div>

      <div id="tab-mine" style="display:flex;flex-direction:column;gap:6px">
        <span class="muted" id="sourceHint">…</span>
        <div class="grid" id="minePools"></div>
      </div>

      <div id="tab-merge" class="hidden" style="display:flex;flex-direction:column;gap:7px">
        <div class="card-box">
          <div id="syncUnboundArea" style="display:flex;flex-direction:column;gap:6px">
            <span class="muted" id="syncBoxDesc"></span>
            <div class="row">
              <button id="syncCreateBtn" class="primary">创建家庭</button>
              <input id="syncJoinInput" type="text" style="flex:1;min-width:120px" />
              <button id="syncJoinBtn">加入</button>
              <span class="muted" id="syncEvery1">每</span>
              <input id="syncIntervalInput1" type="number" min="1" max="1440" value="15" style="width:46px;text-align:center" />
              <span class="muted" id="syncMin1">分</span>
            </div>
          </div>
          <div id="syncBoundArea" class="hidden" style="display:flex;flex-direction:column;gap:6px">
            <div class="between">
              <span id="syncStatusText" style="font-weight:500"></span>
              <div class="row" style="gap:3px">
                <span class="muted" id="syncEvery2">每</span>
                <input id="syncIntervalInput2" type="number" min="1" max="1440" value="15" style="width:46px;text-align:center" />
                <span class="muted" id="syncMin2">分</span>
              </div>
            </div>
            <div class="between">
              <div class="row">
                <button id="syncNowBtn" class="primary">同步</button>
                <button id="syncCopyInviteBtn" class="soft">复制邀请指令给朋友</button>
                <button id="syncCopyBindBtn">家庭码</button>
              </div>
              <button id="syncLeaveBtn" class="ghost danger">退出</button>
            </div>
          </div>
        </div>

        <div class="between">
          <div class="row">
            <select id="mergePoolSelect">
              <option value="gemini">Gemini</option>
              <option value="3p">Claude / GPT</option>
            </select>
            <input id="overrideRemInput" type="number" min="0" max="100" step="0.1" style="width:94px" />
          </div>
          <span id="mergeHeadCompact" class="muted" style="font-weight:600;color:var(--text)"></span>
        </div>

        <div id="mergeResultArea" class="hidden" style="display:flex;flex-direction:column;gap:6px">
          <div class="progress" id="mergeStackedBar"></div>
          <table>
            <thead>
              <tr>
                <th id="thMember">成员</th>
                <th class="num" id="thWeeklyPct">周额度</th>
                <th class="num" id="thGroupPct">组内</th>
                <th class="num" id="thUsage">消耗</th>
                <th class="num" id="thUpdated">更新</th>
              </tr>
            </thead>
            <tbody id="mergeTbody"></tbody>
          </table>
          <div class="row">
            <button id="copySummaryBtn" class="primary">复制群播报</button>
            <button id="saveArchiveBtn">归档本周</button>
          </div>
        </div>
      </div>

      <div id="tab-monthly" class="hidden" style="display:flex;flex-direction:column;gap:7px">
        <div class="between">
          <div class="seg-tabs" style="width:176px">
            <div class="tab active" data-hview="monthly" id="hSubMonthly">当月</div>
            <div class="tab" data-hview="weekly" id="hSubWeekly">周报</div>
            <div class="tab" data-hview="total" id="hSubTotal">累计</div>
          </div>
          <div class="row">
            <button id="copyHistoryBtn">复制月报</button>
            <button id="deleteWeekBtn" class="ghost danger hidden">删</button>
          </div>
        </div>
        <div class="between">
          <div class="row">
            <select id="monthSelect"></select>
            <select id="weekSelect" class="hidden"></select>
            <select id="summaryPoolSelect">
              <option value="combined">双池综合</option>
              <option value="gemini">Gemini</option>
              <option value="3p">Claude / GPT</option>
            </select>
            <select id="weekPoolSelect" class="hidden">
              <option value="gemini">Gemini</option>
              <option value="3p">Claude / GPT</option>
            </select>
          </div>
          <span class="muted" id="historyLiveBadge"></span>
        </div>
        <div class="muted" id="historySummaryBox"></div>
        <div class="progress hidden" id="historyStackedBar"></div>
        <table>
          <thead>
            <tr>
              <th id="thHCol1">成员</th>
              <th class="num" id="thHCol2">结算占比</th>
              <th class="num" id="thHCol3">周均占比</th>
              <th class="num" id="thHCol4">累计消耗</th>
            </tr>
          </thead>
          <tbody id="historyTbody"></tbody>
        </table>
      </div>
    </div>
  </div>
  <div id="toast" class="toast"></div>

  <script src="/preload.js"></script>
  <script>
    (() => {
      const COLORS = ['#38bdf8', '#34d399', '#fbbf24', '#f472b6', '#a78bfa', '#fb7185', '#2dd4bf', '#f97316'];
      const POOL_NAMES = {
        'zh-CN': { combined: '双池综合', gemini: 'Gemini', '3p': 'Claude / GPT', argon: 'Argon', other: '其他', all: '全部周池' },
        en: { combined: 'Combined', gemini: 'Gemini', '3p': 'Claude / GPT', argon: 'Argon', other: 'Other', all: 'All Pools' }
      };
      const COPY = {
        'zh-CN': {
          brand: '家庭周额度', namePh: '昵称', optEff: '有效 Token', optTotal: '总 Token', optNonCache: '非缓存',
          langBtn: 'EN', refreshTitle: '刷新', tabMine: '我的本周', tabMerge: '家庭共享', tabMonthly: '历史统计',
          subMonthly: '当月', subWeekly: '周报', subTotal: '累计',
          updateBtnTitle: '检查更新', checkingUpdate: '检查中…', updatingBtn: '更新中…',
          updateAvailBtn: v => '更新 v' + v, upToDateMsg: v => '已是最新版本 (v' + v + ')',
          updateAvailMsg: v => '发现新版本 v' + v + '，再次点击即可原地更新',
          updatedMsg: v => '已更新至 v' + v + '，正在自动热重载…', updatedBtn: '已更新',
          syncBoxDesc: '零账号端到端加密互看，仅在使用产生新消耗时按设定间隔同步（闲置零请求）。',
          syncCreateBtn: '创建家庭', syncCreatingBtn: '创建中…', syncJoinPh: '粘贴 FGR1:... 家庭码',
          syncJoinBtn: '加入', syncJoiningBtn: '加入中…', syncEvery: '每', syncMinUnit: '分',
          syncNowBtn: '同步', syncingBtn: '同步中…', syncCopyInviteBtn: '复制邀请指令给朋友',
          syncCopyBindBtn: '家庭码', syncLeaveBtn: '退出',
          syncBoundFmt: (cnt, timeStr) => '已绑定 · ' + cnt + '人 · ' + timeStr,
          syncAccountMismatch: '当前账号非家庭组号，已暂停计入与推送',
          syncBoundTip: masked => '家庭码 ' + masked + '（本地 AES-256-GCM 端到端加密）',
          syncCreatedMsg: '已创建家庭并复制家庭码',
          syncInviteCopiedMsg: '已复制邀请指令！朋友发给 Antigravity 即可自动安装加入',
          syncJoinedMsg: '已加入家庭并完成首次同步',
          syncDoneMsg: (pushed, pulled) => '同步完成（' + (pushed ? '已上传' : '无新变化') + '，拉取 ' + pulled + ' 条）',
          syncLeftMsg: '已退出家庭组', syncIntervalSaved: '同步间隔已保存', syncNeedBindCode: '请先粘贴 FGR1:... 家庭码',
          pendingSync: '待同步', staleTipFmt: timeStr => '上次同步 ' + timeStr + '（旧周期，待对方新周期同步）',
          removeMemberTitle: '从家庭列表手动移除', removeConfirmText: '确认?',
          memberRemovedMsg: name => '已从家庭列表移除 ' + name,
          mergeBtnText: '合并',
          mergeBtnTitle: '将同昵称多台设备合并为同一成员（消耗累加）',
          memberMergedMsg: name => '已将同名设备合并为 ' + name,
          deviceBadgeTitle: (cnt, hasAlias) => hasAlias ? '已合并 ' + cnt + ' 台设备（点击拆分）' : '同一账号 ' + cnt + ' 台设备已自动累加',
          memberUnmergedMsg: name => '已拆分 ' + name + ' 的手动合并设备',
          neverSynced: '未同步', overridePh: '校准剩余%',
          thMember: '成员', thWeeklyPct: '周额度', thGroupPct: '组内', thUsage: '消耗', thUpdated: '更新',
          copySummary: '复制群播报', saveArchive: '归档本周', copyWeekly: '复制周报',
          copyMonthly: '复制月报', copyTotal: '复制总报',
          noWeek: '暂无周报', noMonth: '暂无月份', liveTag: '实时', liveIncl: '（含本周实时）',
          noArchive: '暂无历史统计数据，使用或同步一次即可实时生成。',
          thSettlementPct: '结算占比', thAvgWeeklyPct: '周均占比', thCumUsage: '累计消耗',
          monthSummaryFmt: (m, w, liveStr, p, val) => m + ' · ' + w + '周' + liveStr + ' · ' + p + ' · 共 ' + val,
          totalSummaryFmt: (w, liveStr, p, val) => '累计 ' + w + '周' + liveStr + ' · ' + p + ' · 共 ' + val,
          deleteBtn: '删', unknownCycle: '未知', expiredCycle: '已重置',
          refilledSinceFmt: dt => '已重置 · ' + dt + '起',
          countdownDh: (d, h) => d + '天' + h + '时',
          countdownHm: (h, m) => h > 0 ? h + '时' + m + '分' : m + '分',
          sourceFmt: (c, r, pt) => '会话 ' + c + ' · 请求 ' + r + ' · ' + (pt ? '已连周/5h采样' : '近7天/5h统计'),
          tagWeekly: '7d', tag5h: '5h', usedLeftFmt: (u, l) => '用 ' + u + ' · 剩 ' + l,
          unsampled: '未采样', selfEstPrefix: '≈ 本机 ', localShort: '本机 ',
          headSummaryFmt: (u, l) => '已用 ' + u + ' · 剩 ' + l, headNoRemFmt: '未采样剩余%',
          weeklySummaryFmt: (w, cnt, u, l) => u != null ? (w + ' · ' + cnt + '人 · 已用 ' + u + ' · 剩 ' + l) : (w + ' · ' + cnt + '人'),
          copied: '已复制', copyFail: '复制失败', nameEmpty: '昵称不能为空', nameSaved: '昵称已保存',
          refreshed: '已刷新', deleted: '已删除', needMerge: '请先加入家庭并同步', archived: '已归档本周'
        },
        en: {
          brand: 'Family Quota', namePh: 'Nickname', optEff: 'Effective', optTotal: 'Total', optNonCache: 'Non-Cache',
          langBtn: '中', refreshTitle: 'Refresh', tabMine: 'My Week', tabMerge: 'Family Sync', tabMonthly: 'History',
          subMonthly: 'Monthly', subWeekly: 'Weekly', subTotal: 'All-Time',
          updateBtnTitle: 'Check for updates', checkingUpdate: 'Checking…', updatingBtn: 'Updating…',
          updateAvailBtn: v => 'Update v' + v, upToDateMsg: v => 'Up to date (v' + v + ')',
          updateAvailMsg: v => 'New version v' + v + ' available. Click again to update',
          updatedMsg: v => 'Updated to v' + v + ', hot-reloading…', updatedBtn: 'Updated',
          syncBoxDesc: 'Account-free E2E encrypted sync. Uploads only during active usage at your interval (0 idle traffic).',
          syncCreateBtn: 'Create Family', syncCreatingBtn: 'Creating…', syncJoinPh: 'Paste FGR1:... code',
          syncJoinBtn: 'Join', syncJoiningBtn: 'Joining…', syncEvery: 'Every', syncMinUnit: 'm',
          syncNowBtn: 'Sync', syncingBtn: 'Syncing…', syncCopyInviteBtn: 'Copy AI Invite',
          syncCopyBindBtn: 'Code', syncLeaveBtn: 'Leave',
          syncBoundFmt: (cnt, timeStr) => 'Bound · ' + cnt + ' members · ' + timeStr,
          syncAccountMismatch: 'Switched account · family push paused',
          syncBoundTip: masked => 'Code ' + masked + ' (Local AES-256-GCM E2E encrypted)',
          syncCreatedMsg: 'Family created & code copied',
          syncInviteCopiedMsg: 'AI invite copied! Friends can paste it into Antigravity',
          syncJoinedMsg: 'Joined & synced!',
          syncDoneMsg: (pushed, pulled) => 'Synced (' + (pushed ? 'uploaded' : 'no delta') + ', pulled ' + pulled + ')',
          syncLeftMsg: 'Left family', syncIntervalSaved: 'Interval saved', syncNeedBindCode: 'Paste FGR1:... code first',
          pendingSync: 'Pending', staleTipFmt: timeStr => 'Last synced ' + timeStr + ' (previous cycle, waiting for new sync)',
          removeMemberTitle: 'Remove member from family list', removeConfirmText: 'Confirm?',
          memberRemovedMsg: name => 'Removed ' + name + ' from family list',
          mergeBtnText: 'Merge',
          mergeBtnTitle: 'Merge duplicate devices with same nickname (sums usage)',
          memberMergedMsg: name => 'Merged devices into ' + name,
          deviceBadgeTitle: (cnt, hasAlias) => hasAlias ? 'Merged ' + cnt + ' devices (click to split)' : cnt + ' devices auto-combined by account',
          memberUnmergedMsg: name => 'Split merged devices for ' + name,
          neverSynced: 'Never', overridePh: 'Left % (opt)',
          thMember: 'Member', thWeeklyPct: 'Weekly', thGroupPct: 'Group', thUsage: 'Usage', thUpdated: 'Updated',
          copySummary: 'Copy Summary', saveArchive: 'Archive Week', copyWeekly: 'Copy Weekly',
          copyMonthly: 'Copy Monthly', copyTotal: 'Copy All-Time',
          noWeek: 'No weeks', noMonth: 'No months', liveTag: 'Live', liveIncl: ' (incl. live)',
          noArchive: 'No history records yet. Stats appear automatically after usage or sync.',
          thSettlementPct: 'Share', thAvgWeeklyPct: 'Avg 7d', thCumUsage: 'Total',
          monthSummaryFmt: (m, w, liveStr, p, val) => m + ' · ' + w + ' wks' + liveStr + ' · ' + p + ' · Total ' + val,
          totalSummaryFmt: (w, liveStr, p, val) => 'All-Time · ' + w + ' wks' + liveStr + ' · ' + p + ' · Total ' + val,
          deleteBtn: 'Del', unknownCycle: '—', expiredCycle: 'Reset',
          refilledSinceFmt: dt => 'Refilled · since ' + dt,
          countdownDh: (d, h) => d + 'd' + h + 'h',
          countdownHm: (h, m) => h > 0 ? h + 'h' + m + 'm' : m + 'm',
          sourceFmt: (c, r, pt) => c + ' chats · ' + r + ' reqs · ' + (pt ? '7d/5h synced' : 'local 7d/5h'),
          tagWeekly: '7d', tag5h: '5h', usedLeftFmt: (u, l) => 'Used ' + u + ' · Left ' + l,
          unsampled: 'Unsampled', selfEstPrefix: '≈ Me ', localShort: 'Me ',
          headSummaryFmt: (u, l) => 'Used ' + u + ' · Left ' + l, headNoRemFmt: 'Unsampled left %',
          weeklySummaryFmt: (w, cnt, u, l) => u != null ? (w + ' · ' + cnt + ' members · Used ' + u + ' · Left ' + l) : (w + ' · ' + cnt + ' members'),
          copied: 'Copied', copyFail: 'Copy failed', nameEmpty: 'Empty nickname', nameSaved: 'Nickname saved',
          refreshed: 'Refreshed', deleted: 'Deleted', needMerge: 'Join family & sync first', archived: 'Week archived'
        }
      };

      const urlToken = new URLSearchParams(location.search).get('token') || '';
      const api = async (path, options = {}) => {
        const headers = Object.assign({ 'Content-Type': 'application/json' }, options.headers || {});
        if (urlToken) headers['x-sidecar-token'] = urlToken;
        const res = await fetch(path, Object.assign({}, options, { headers }));
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || ('Request failed ' + res.status));
        return data;
      };

      let state = { overview: null, syncData: null, archives: [], historyData: null, historyView: 'monthly', updateInfo: null, updating: false, lang: 'zh-CN' };
      const t = () => COPY[state.lang] || COPY['zh-CN'];
      const poolName = k => (POOL_NAMES[state.lang] || POOL_NAMES['zh-CN'])[k] || k;
      const fmtTimeShort = ms => {
        const n = Number(ms);
        if (!Number.isFinite(n) || n <= 0) return t().neverSynced;
        const d = new Date(n);
        if (Number.isNaN(d.getTime())) return t().neverSynced;
        return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
      };
      const fmtDateTimeShort = ms => {
        const n = Number(ms);
        if (!Number.isFinite(n) || n <= 0) return t().neverSynced;
        const d = new Date(n);
        if (Number.isNaN(d.getTime())) return t().neverSynced;
        return String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
      };
      const formatWeekLabel = (wk, short = false) => {
        const s = String(wk || '');
        const m = s.match(/^(\d{4})-(\d{2}-\d{2})_r(\d+)$/);
        if (m) return short ? (m[2] + ' #' + m[3]) : (m[1] + '-' + m[2] + ' #' + m[3]);
        return short ? s.slice(5) : s;
      };
      const escapeHtml = str => String(str == null ? '' : str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');

      const applyStaticCopy = () => {
        const c = t();
        document.getElementById('brandTitle').textContent = c.brand;
        document.getElementById('nameInput').placeholder = c.namePh;
        document.getElementById('optEff').textContent = c.optEff;
        document.getElementById('optTotal').textContent = c.optTotal;
        document.getElementById('optNonCache').textContent = c.optNonCache;
        document.getElementById('langBtn').textContent = c.langBtn;
        document.getElementById('refreshBtn').title = c.refreshTitle;
        document.getElementById('tabBtnMine').textContent = c.tabMine;
        document.getElementById('tabBtnMerge').textContent = c.tabMerge;
        document.getElementById('tabBtnMonthly').textContent = c.tabMonthly;
        document.getElementById('syncBoxDesc').textContent = c.syncBoxDesc;
        if (!document.getElementById('syncCreateBtn').disabled) document.getElementById('syncCreateBtn').textContent = c.syncCreateBtn;
        document.getElementById('syncJoinInput').placeholder = c.syncJoinPh;
        if (!document.getElementById('syncJoinBtn').disabled) document.getElementById('syncJoinBtn').textContent = c.syncJoinBtn;
        document.getElementById('syncEvery1').textContent = c.syncEvery;
        document.getElementById('syncEvery2').textContent = c.syncEvery;
        document.getElementById('syncMin1').textContent = c.syncMinUnit;
        document.getElementById('syncMin2').textContent = c.syncMinUnit;
        if (!document.getElementById('syncNowBtn').disabled) document.getElementById('syncNowBtn').textContent = c.syncNowBtn;
        document.getElementById('syncCopyInviteBtn').textContent = c.syncCopyInviteBtn;
        document.getElementById('syncCopyBindBtn').textContent = c.syncCopyBindBtn;
        document.getElementById('syncLeaveBtn').textContent = c.syncLeaveBtn;
        document.getElementById('overrideRemInput').placeholder = c.overridePh;
        document.getElementById('thMember').textContent = c.thMember;
        document.getElementById('thWeeklyPct').textContent = c.thWeeklyPct;
        document.getElementById('thGroupPct').textContent = c.thGroupPct;
        document.getElementById('thUsage').textContent = c.thUsage;
        document.getElementById('thUpdated').textContent = c.thUpdated;
        document.getElementById('copySummaryBtn').textContent = c.copySummary;
        document.getElementById('saveArchiveBtn').textContent = c.saveArchive;
        document.getElementById('hSubMonthly').textContent = c.subMonthly;
        document.getElementById('hSubWeekly').textContent = c.subWeekly;
        document.getElementById('hSubTotal').textContent = c.subTotal;
        document.getElementById('deleteWeekBtn').textContent = c.deleteBtn;
        document.getElementById('thHCol1').textContent = c.thMember;
        for (const opt of document.getElementById('mergePoolSelect').options) opt.textContent = poolName(opt.value);
        for (const opt of document.getElementById('summaryPoolSelect').options) opt.textContent = poolName(opt.value);
        for (const opt of document.getElementById('weekPoolSelect').options) opt.textContent = poolName(opt.value);
        renderHistoryViewChrome();
        renderUpdateBtn();
      };

      const renderHistoryViewChrome = () => {
        const c = t();
        const v = state.historyView;
        document.querySelectorAll('[data-hview]').forEach(el => {
          el.classList.toggle('active', el.dataset.hview === v);
        });
        document.getElementById('monthSelect').classList.toggle('hidden', v !== 'monthly');
        document.getElementById('weekSelect').classList.toggle('hidden', v !== 'weekly');
        document.getElementById('summaryPoolSelect').classList.toggle('hidden', v === 'weekly');
        document.getElementById('weekPoolSelect').classList.toggle('hidden', v !== 'weekly');
        document.getElementById('copyHistoryBtn').textContent = v === 'weekly' ? c.copyWeekly : (v === 'total' ? c.copyTotal : c.copyMonthly);
        if (v === 'weekly') {
          document.getElementById('thHCol2').textContent = c.thWeeklyPct;
          document.getElementById('thHCol3').textContent = c.thGroupPct;
          document.getElementById('thHCol4').textContent = c.thUsage;
        } else {
          document.getElementById('thHCol2').textContent = c.thSettlementPct;
          document.getElementById('thHCol3').textContent = c.thAvgWeeklyPct;
          document.getElementById('thHCol4').textContent = c.thCumUsage;
        }
      };

      const renderUpdateBtn = () => {
        const c = t();
        const btn = document.getElementById('updateBtn');
        if (!btn || state.updating) return;
        const info = state.updateInfo;
        const curVer = info?.currentVersion || state.overview?.version || '0.7.7';
        if (info?.hasUpdate && info.latestVersion) {
          btn.className = 'soft';
          btn.textContent = c.updateAvailBtn(info.latestVersion);
          btn.title = c.updateAvailMsg(info.latestVersion);
        } else if (info?.justUpdatedTo) {
          btn.className = 'ghost';
          btn.textContent = c.updatedBtn;
          btn.title = c.updatedMsg(info.justUpdatedTo);
        } else {
          btn.className = 'ghost';
          btn.textContent = 'v' + curVer;
          btn.title = c.updateBtnTitle;
        }
      };

      const toast = msg => {
        const el = document.getElementById('toast');
        el.textContent = msg;
        el.classList.add('show');
        setTimeout(() => el.classList.remove('show'), 2000);
      };

      const fmtTok = n => {
        const v = Number(n) || 0;
        if (v >= 1e9) return (v / 1e9).toFixed(2) + 'B';
        if (v >= 1e6) return (v / 1e6).toFixed(2) + 'M';
        if (v >= 1e3) return (v / 1e3).toFixed(1) + 'K';
        return String(Math.round(v));
      };
      const fmtPct = (v, d = 2) => (v == null || !Number.isFinite(v)) ? '--' : v.toFixed(d) + '%';
      const fmtCountdownWeekly = resetMs => {
        const c = t();
        if (!Number.isFinite(resetMs)) return c.unknownCycle;
        const diff = resetMs - Date.now();
        if (diff <= 0) return c.expiredCycle;
        return c.countdownDh(Math.floor(diff / 86400000), Math.floor((diff % 86400000) / 3600000));
      };
      const fmtCountdown5h = (resetMs, st) => {
        const c = t();
        if (st === 'expired') return c.expiredCycle;
        if (!Number.isFinite(resetMs)) return c.unknownCycle;
        const diff = resetMs - Date.now();
        if (diff <= 0) return c.expiredCycle;
        return c.countdownHm(Math.floor(diff / 3600000), Math.floor((diff % 3600000) / 60000));
      };
      const toneBarColor = u => u == null ? 'var(--accent)' : (u >= 85 ? '#ef4444' : u >= 60 ? '#f59e0b' : '#10b981');

      const copyText = async (text, okMsg) => {
        const c = t();
        try {
          await navigator.clipboard.writeText(text);
          toast(okMsg || c.copied);
        } catch {
          toast(c.copyFail);
        }
      };

      const renderOverview = () => {
        const c = t();
        applyStaticCopy();
        const ov = state.overview;
        if (!ov) return;
        const syncWeek = state.syncData?.enabled ? state.syncData?.merged?.weekKey : '';
        const displayWeekKey = syncWeek && (!ov.report.weekKey || syncWeek > ov.report.weekKey)
          ? syncWeek
          : ov.report.weekKey;
        document.getElementById('weekBadge').textContent = formatWeekLabel(displayWeekKey, true);
        if (document.activeElement !== document.getElementById('nameInput')) {
          document.getElementById('nameInput').value = ov.config.memberName || '';
        }
        document.getElementById('metricSelect').value = ov.config.defaultMetric || 'effective';
        document.getElementById('sourceHint').textContent = c.sourceFmt(ov.stats.conversationCount, ov.stats.requestCount, ov.report.powertoolsAvailable);

        const container = document.getElementById('minePools');
        container.innerHTML = '';
        for (const p of ov.report.detailedPools) {
          const usedPct = p.groupUsedPct;
          const selfEst = p.selfEstimate?.estimatedSelfWeeklyPct;
          const fh = p.fiveHour || {};
          const fhUsed = fh.groupUsedPct;
          const box = document.createElement('div');
          box.className = 'card-box';
          box.innerHTML = [
            '<div class="between"><strong>' + poolName(p.key) + '</strong><span class="big">' + fmtTok(p.usage.selectedTokens) + '</span></div>',
            '<div class="between"><span class="row" style="gap:4px"><span class="tag-mini">' + c.tagWeekly + '</span><span class="muted">' + fmtCountdownWeekly(p.resetTimeMs) + '</span>' + (p.refilledAtMs ? '<span class="tag-mini" style="color:var(--ok)">' + escapeHtml(c.refilledSinceFmt(fmtDateTimeShort(p.refilledAtMs))) + '</span>' : '') + '</span><span class="muted">' + (usedPct != null ? c.usedLeftFmt(fmtPct(usedPct, 1), fmtPct(p.remainingPct, 1)) : c.unsampled) + '</span></div>',
            '<div class="progress"><div class="seg" style="width:' + (usedPct != null ? Math.min(100, usedPct) : 0) + '%;background:var(--accent)"></div></div>',
            selfEst != null ? '<div class="between"><span class="muted">' + c.selfEstPrefix + fmtPct(selfEst) + '</span><span class="muted">' + p.usage.req + ' reqs</span></div>' : '',
            '<div class="sub-block">',
            '<div class="between"><span class="row" style="gap:4px"><span class="tag-mini">' + c.tag5h + '</span><span class="muted">' + fmtCountdown5h(fh.resetTimeMs, fh.state) + '</span></span><span class="muted">' + (fhUsed != null ? c.usedLeftFmt(fmtPct(fhUsed, 1), fmtPct(fh.remainingPct, 1)) : c.unsampled) + '</span></div>',
            '<div class="progress sm"><div class="seg" style="width:' + (fhUsed != null ? Math.min(100, fhUsed) : 0) + '%;background:' + toneBarColor(fhUsed) + '"></div></div>',
            '<div class="between"><span class="muted">' + c.localShort + fmtTok(fh.usage?.selectedTokens || 0) + '</span><span class="muted">' + (fh.usage?.req || 0) + ' reqs</span></div>',
            '</div>'
          ].join('');
          container.appendChild(box);
        }
      };

      const renderMerge = res => {
        const c = t();
        if (!res?.merged) {
          document.getElementById('mergeResultArea').classList.add('hidden');
          document.getElementById('mergeHeadCompact').textContent = '';
          return;
        }
        document.getElementById('mergeResultArea').classList.remove('hidden');
        const m = res.merged;
        const refillSuffix = m.refilledAtMs ? (' · ' + c.refilledSinceFmt(fmtDateTimeShort(m.refilledAtMs))) : '';
        document.getElementById('mergeHeadCompact').textContent = (m.groupUsedPct != null
          ? c.headSummaryFmt(fmtPct(m.groupUsedPct), fmtPct(m.remainingPct))
          : c.headNoRemFmt) + refillSuffix;

        const bar = document.getElementById('mergeStackedBar');
        bar.innerHTML = '';
        m.members.forEach((mem, idx) => {
          const width = mem.shareOfWeeklyQuotaPct != null ? mem.shareOfWeeklyQuotaPct : mem.shareOfGroupPct;
          const seg = document.createElement('div');
          seg.className = 'seg';
          seg.style.width = Math.max(0, width) + '%';
          seg.style.background = COLORS[idx % COLORS.length];
          seg.title = mem.memberName + ': ' + fmtPct(width);
          bar.appendChild(seg);
        });

        const tbody = document.getElementById('mergeTbody');
        tbody.innerHTML = '';
        const selfId = res.selfMemberId || state.overview?.config?.memberId || '';
        const primaryByName = new Map();
        m.members.forEach(mem => {
          const k = String(mem.memberName || '').trim().toLowerCase();
          if (k && !primaryByName.has(k)) primaryByName.set(k, mem.memberId);
        });
        m.members.forEach((mem, idx) => {
          const tr = document.createElement('tr');
          if (mem.staleInPool) tr.className = 'stale-row';
          const timeLabel = mem.staleInPool ? c.pendingSync : fmtTimeShort(mem.generatedAtMs);
          const timeTitle = mem.staleInPool
            ? c.staleTipFmt(fmtDateTimeShort(mem.generatedAtMs))
            : fmtDateTimeShort(mem.generatedAtMs);
          const idsList = Array.isArray(mem.memberIds) && mem.memberIds.length ? mem.memberIds : [mem.memberId];
          const containsSelf = Boolean(selfId && idsList.includes(selfId));
          const nameKey = String(mem.memberName || '').trim().toLowerCase();
          const dupTargetId = nameKey ? primaryByName.get(nameKey) : '';
          const canMerge = Boolean(dupTargetId && dupTargetId !== mem.memberId);
          const hasAlias = Boolean(mem.aliasedIds?.length);
          const devBadgeHtml = mem.deviceCount > 1
            ? '<span class="tag-mini dev-badge' + (hasAlias ? ' clickable' : '') + '"' + (hasAlias ? ' data-unmerge-id="' + escapeHtml(mem.memberId) + '" data-unmerge-name="' + escapeHtml(mem.memberName) + '"' : '') + ' title="' + escapeHtml(c.deviceBadgeTitle(mem.deviceCount, hasAlias)) + '">×' + mem.deviceCount + '</span>'
            : '';
          const mergeBtnHtml = canMerge
            ? '<button type="button" class="member-merge-btn" data-src-id="' + escapeHtml(mem.memberId) + '" data-dst-id="' + escapeHtml(dupTargetId) + '" data-merge-name="' + escapeHtml(mem.memberName) + '" title="' + escapeHtml(c.mergeBtnTitle) + '">' + escapeHtml(c.mergeBtnText) + '</button>'
            : '';
          const rmBtnHtml = selfId && !containsSelf
            ? '<button type="button" class="member-rm-btn" data-rm-id="' + escapeHtml(mem.memberId) + '" data-rm-ids="' + escapeHtml(idsList.join(',')) + '" data-rm-name="' + escapeHtml(mem.memberName) + '" title="' + escapeHtml(c.removeMemberTitle) + '">×</button>'
            : '';
          tr.innerHTML = [
            '<td><span class="dot" style="background:' + COLORS[idx % COLORS.length] + '"></span>' + escapeHtml(mem.memberName) + devBadgeHtml + mergeBtnHtml + '</td>',
            '<td class="num"><strong>' + fmtPct(mem.shareOfWeeklyQuotaPct) + '</strong></td>',
            '<td class="num">' + fmtPct(mem.shareOfGroupPct, 1) + '</td>',
            '<td class="num">' + fmtTok(mem.value) + '</td>',
            '<td class="num muted" title="' + escapeHtml(timeTitle) + '">' + escapeHtml(timeLabel) + rmBtnHtml + '</td>'
          ].join('');
          tbody.appendChild(tr);
        });
      };

      const renderSync = syncRes => {
        const c = t();
        state.syncData = syncRes;
        const enabled = Boolean(syncRes?.enabled);
        document.getElementById('syncUnboundArea').classList.toggle('hidden', enabled);
        document.getElementById('syncBoundArea').classList.toggle('hidden', !enabled);
        if (enabled) {
          const lastMs = Math.max(syncRes.lastPullAtMs || 0, syncRes.lastPushAtMs || 0);
          const statusEl = document.getElementById('syncStatusText');
          const memberCount = syncRes.merged?.memberCount || syncRes.reports?.length || 1;
          const mismatchHtml = syncRes.accountMismatch
            ? ' · <span style="color:var(--danger)">' + c.syncAccountMismatch + '</span>'
            : '';
          const dotStyle = syncRes.accountMismatch ? ' style="background:var(--danger)"' : '';
          statusEl.innerHTML = '<span class="dot-ok"' + dotStyle + '></span>' + c.syncBoundFmt(memberCount, fmtTimeShort(lastMs)) + mismatchHtml;
          statusEl.title = c.syncBoundTip(syncRes.bindCodeMasked || '');
          if (document.activeElement !== document.getElementById('syncIntervalInput2')) {
            document.getElementById('syncIntervalInput2').value = syncRes.intervalMin || 15;
          }
          const syncWeek = syncRes.merged?.weekKey;
          const selfWeek = state.overview?.report?.weekKey;
          if (syncWeek && (!selfWeek || syncWeek > selfWeek)) {
            document.getElementById('weekBadge').textContent = formatWeekLabel(syncWeek, true);
          }
          renderMerge(syncRes);
        } else {
          renderMerge(null);
        }
      };

      const renderHistory = data => {
        const c = t();
        state.archives = data.archives || [];
        state.historyData = data;
        renderHistoryViewChrome();

        const months = data.months || [...new Set(state.archives.map(a => a.month || a.weekKey.slice(0, 7)))].sort().reverse();
        const mSelect = document.getElementById('monthSelect');
        const prevM = mSelect.value;
        mSelect.innerHTML = months.length
          ? months.map(m => '<option value="' + m + '">' + m + '</option>').join('')
          : '<option value="">' + c.noMonth + '</option>';
        if (prevM && months.includes(prevM)) mSelect.value = prevM;
        else if (data.monthly?.month && months.includes(data.monthly.month)) mSelect.value = data.monthly.month;

        const wSelect = document.getElementById('weekSelect');
        const prevW = wSelect.value;
        wSelect.innerHTML = state.archives.length
          ? state.archives.map(a => '<option value="' + a.id + '">' + formatWeekLabel(a.weekKey) + (a.isLive ? ' · ' + c.liveTag : '') + '</option>').join('')
          : '<option value="">' + c.noWeek + '</option>';
        if (prevW && state.archives.some(a => a.id === prevW)) wSelect.value = prevW;
        else if (data.weekly?.id) wSelect.value = data.weekly.id;

        const v = state.historyView;
        const bar = document.getElementById('historyStackedBar');
        const tbody = document.getElementById('historyTbody');
        const sumBox = document.getElementById('historySummaryBox');
        const badgeBox = document.getElementById('historyLiveBadge');

        if (v === 'weekly') {
          const wk = data.weekly;
          const m = wk?.merged;
          document.getElementById('deleteWeekBtn').classList.toggle('hidden', !wk || Boolean(wk.isLive));
          badgeBox.textContent = wk?.isLive ? c.liveTag : '';
          if (!wk || !m) {
            sumBox.textContent = c.noArchive;
            bar.classList.add('hidden');
            tbody.innerHTML = '';
            return;
          }
          sumBox.textContent = m.groupUsedPct != null
            ? (formatWeekLabel(wk.weekKey) + ' · ' + wk.memberCount + '人 · ' + c.headSummaryFmt(fmtPct(m.groupUsedPct), fmtPct(m.remainingPct)))
            : (formatWeekLabel(wk.weekKey) + ' · ' + wk.memberCount + '人 · ' + fmtTok(m.grandValue));

          bar.classList.remove('hidden');
          bar.innerHTML = '';
          (m.members || []).forEach((mem, idx) => {
            const w = mem.shareOfWeeklyQuotaPct != null ? mem.shareOfWeeklyQuotaPct : mem.shareOfGroupPct;
            const seg = document.createElement('div');
            seg.className = 'seg';
            seg.style.width = Math.max(0, w) + '%';
            seg.style.background = COLORS[idx % COLORS.length];
            seg.title = mem.memberName + ': ' + fmtPct(w);
            bar.appendChild(seg);
          });

          tbody.innerHTML = '';
          (m.members || []).forEach((mem, idx) => {
            const tr = document.createElement('tr');
            tr.innerHTML = [
              '<td><span class="dot" style="background:' + COLORS[idx % COLORS.length] + '"></span>' + mem.memberName + '</td>',
              '<td class="num"><strong>' + fmtPct(mem.shareOfWeeklyQuotaPct) + '</strong></td>',
              '<td class="num">' + fmtPct(mem.shareOfGroupPct, 1) + '</td>',
              '<td class="num">' + fmtTok(mem.value) + '</td>'
            ].join('');
            tbody.appendChild(tr);
          });
          return;
        }

        document.getElementById('deleteWeekBtn').classList.add('hidden');
        const agg = v === 'total' ? data.total : data.monthly;
        badgeBox.textContent = agg?.includesLiveWeek ? c.liveTag : '';
        if (!agg || agg.weekCount === 0) {
          sumBox.textContent = c.noArchive;
          bar.classList.add('hidden');
          tbody.innerHTML = '';
          return;
        }

        const liveStr = agg.includesLiveWeek ? c.liveIncl : '';
        sumBox.textContent = v === 'total'
          ? c.totalSummaryFmt(agg.weekCount, liveStr, poolName(agg.poolKey), fmtTok(agg.grandValue))
          : c.monthSummaryFmt(agg.month, agg.weekCount, liveStr, poolName(agg.poolKey), fmtTok(agg.grandValue));

        bar.classList.remove('hidden');
        bar.innerHTML = '';
        (agg.members || []).forEach((mem, idx) => {
          const w = mem.shareOfMonthGroupPct || 0;
          const seg = document.createElement('div');
          seg.className = 'seg';
          seg.style.width = Math.max(0, w) + '%';
          seg.style.background = COLORS[idx % COLORS.length];
          seg.title = mem.memberName + ': ' + fmtPct(w);
          bar.appendChild(seg);
        });

        tbody.innerHTML = '';
        (agg.members || []).forEach((mem, idx) => {
          const tr = document.createElement('tr');
          tr.innerHTML = [
            '<td><span class="dot" style="background:' + COLORS[idx % COLORS.length] + '"></span>' + mem.memberName + '</td>',
            '<td class="num"><strong>' + fmtPct(mem.shareOfMonthGroupPct) + '</strong></td>',
            '<td class="num">' + fmtPct(mem.avgWeeklyQuotaPct) + '</td>',
            '<td class="num">' + fmtTok(mem.totalValue) + '</td>'
          ].join('');
          tbody.appendChild(tr);
        });
      };

      const loadOverview = async () => {
        const ov = await api('/api/overview');
        state.overview = ov;
        if (ov?.config?.language) state.lang = ov.config.language;
        renderOverview();
      };

      const loadSyncStatus = async () => {
        const poolKey = document.getElementById('mergePoolSelect').value || 'gemini';
        const metric = document.getElementById('metricSelect').value || 'effective';
        const remRaw = document.getElementById('overrideRemInput').value.trim();
        const override = remRaw === '' ? '' : '&override=' + encodeURIComponent(Math.max(0, Math.min(1, Number(remRaw) / 100)));
        const res = await api('/api/sync/status?poolKey=' + encodeURIComponent(poolKey) + '&metric=' + encodeURIComponent(metric) + '&language=' + encodeURIComponent(state.lang) + override);
        renderSync(res);
      };

      const loadArchives = async () => {
        const month = document.getElementById('monthSelect').value || '';
        const weekId = document.getElementById('weekSelect').value || '';
        const poolKey = document.getElementById('summaryPoolSelect').value || 'combined';
        const weekPoolKey = document.getElementById('weekPoolSelect').value || 'gemini';
        const data = await api('/api/archives?month=' + encodeURIComponent(month) + '&weekId=' + encodeURIComponent(weekId) + '&poolKey=' + encodeURIComponent(poolKey) + '&weekPoolKey=' + encodeURIComponent(weekPoolKey) + '&language=' + encodeURIComponent(state.lang));
        renderHistory(data);
      };

      document.querySelectorAll('[data-tab]').forEach(tab => {
        tab.onclick = () => {
          document.querySelectorAll('[data-tab]').forEach(tEl => tEl.classList.remove('active'));
          tab.classList.add('active');
          const key = tab.dataset.tab;
          ['mine', 'merge', 'monthly'].forEach(k => {
            document.getElementById('tab-' + k).classList.toggle('hidden', k !== key);
          });
          if (key === 'merge') void loadSyncStatus();
          if (key === 'monthly') void loadArchives();
        };
      });

      document.getElementById('langBtn').onclick = async () => {
        const nextLang = state.lang === 'en' ? 'zh-CN' : 'en';
        state.lang = nextLang;
        applyStaticCopy();
        renderOverview();
        await api('/api/settings', { method: 'POST', body: JSON.stringify({ language: nextLang }) }).catch(() => {});
        if (!document.getElementById('tab-merge').classList.contains('hidden')) void loadSyncStatus();
        if (!document.getElementById('tab-monthly').classList.contains('hidden')) void loadArchives();
      };

      const saveNickname = async () => {
        const c = t();
        const val = document.getElementById('nameInput').value.trim();
        if (!val) {
          if (state.overview?.config?.memberName) document.getElementById('nameInput').value = state.overview.config.memberName;
          return toast(c.nameEmpty);
        }
        if (val === state.overview?.config?.memberName) return;
        await api('/api/settings', { method: 'POST', body: JSON.stringify({ memberName: val }) });
        await loadOverview();
        toast(c.nameSaved);
      };
      document.getElementById('nameInput').onblur = () => void saveNickname();
      document.getElementById('nameInput').onkeydown = e => {
        if (e.key === 'Enter') { e.preventDefault(); document.getElementById('nameInput').blur(); }
      };

      document.getElementById('metricSelect').onchange = async e => {
        await api('/api/settings', { method: 'POST', body: JSON.stringify({ defaultMetric: e.target.value }) });
        await loadOverview();
        if (state.syncData?.enabled) void loadSyncStatus();
        if (!document.getElementById('tab-monthly').classList.contains('hidden')) await loadArchives();
      };

      document.getElementById('refreshBtn').onclick = async () => {
        await loadOverview();
        if (!document.getElementById('tab-merge').classList.contains('hidden')) await loadSyncStatus();
        if (!document.getElementById('tab-monthly').classList.contains('hidden')) await loadArchives();
        toast(t().refreshed);
      };

      document.getElementById('updateBtn').onclick = async () => {
        const c = t();
        const btn = document.getElementById('updateBtn');
        if (state.updating) return;
        state.updating = true;
        btn.disabled = true;
        const hasPendingUpdate = Boolean(state.updateInfo?.hasUpdate);
        btn.textContent = hasPendingUpdate ? c.updatingBtn : c.checkingUpdate;
        try {
          if (hasPendingUpdate) {
            const res = await api('/api/update/apply', { method: 'POST', body: '{}' });
            state.updateInfo = {
              ...(state.updateInfo || {}),
              hasUpdate: false,
              currentVersion: res.toVersion,
              latestVersion: res.toVersion,
              justUpdatedTo: res.toVersion
            };
            toast(c.updatedMsg(res.toVersion));
          } else {
            const res = await api('/api/update/check?force=1');
            state.updateInfo = res;
            toast(res.hasUpdate ? c.updateAvailMsg(res.latestVersion) : c.upToDateMsg(res.currentVersion));
          }
        } catch (err) {
          toast(err.message);
        } finally {
          state.updating = false;
          btn.disabled = false;
          renderUpdateBtn();
        }
      };

      document.getElementById('syncCreateBtn').onclick = async () => {
        const c = t();
        const btn = document.getElementById('syncCreateBtn');
        btn.disabled = true;
        btn.textContent = c.syncCreatingBtn;
        const intervalMin = Number(document.getElementById('syncIntervalInput1').value) || 15;
        try {
          const res = await api('/api/sync/create', {
            method: 'POST',
            body: JSON.stringify({
              intervalMin,
              poolKey: document.getElementById('mergePoolSelect').value,
              metric: document.getElementById('metricSelect').value,
              language: state.lang
            })
          });
          renderSync(res);
          if (res.bindCode) await copyText(res.bindCode, c.syncCreatedMsg);
        } catch (err) {
          toast(err.message);
        } finally {
          btn.disabled = false;
          btn.textContent = t().syncCreateBtn;
        }
      };

      document.getElementById('syncJoinBtn').onclick = async () => {
        const c = t();
        const bindCode = document.getElementById('syncJoinInput').value.trim();
        if (!bindCode) return toast(c.syncNeedBindCode);
        const btn = document.getElementById('syncJoinBtn');
        btn.disabled = true;
        btn.textContent = c.syncJoiningBtn;
        const intervalMin = Number(document.getElementById('syncIntervalInput1').value) || 15;
        try {
          const res = await api('/api/sync/join', {
            method: 'POST',
            body: JSON.stringify({
              bindCode,
              intervalMin,
              poolKey: document.getElementById('mergePoolSelect').value,
              metric: document.getElementById('metricSelect').value,
              language: state.lang
            })
          });
          document.getElementById('syncJoinInput').value = '';
          renderSync(res);
          toast(c.syncJoinedMsg);
        } catch (err) {
          toast(err.message);
        } finally {
          btn.disabled = false;
          btn.textContent = t().syncJoinBtn;
        }
      };

      document.getElementById('syncIntervalInput2').onchange = async () => {
        const intervalMin = Number(document.getElementById('syncIntervalInput2').value) || 15;
        if (intervalMin === state.syncData?.intervalMin) return;
        try {
          const res = await api('/api/sync/update', {
            method: 'POST',
            body: JSON.stringify({
              intervalMin,
              poolKey: document.getElementById('mergePoolSelect').value,
              metric: document.getElementById('metricSelect').value,
              language: state.lang
            })
          });
          renderSync(res);
          toast(t().syncIntervalSaved);
        } catch (err) {
          toast(err.message);
        }
      };

      document.getElementById('syncNowBtn').onclick = async () => {
        const c = t();
        const btn = document.getElementById('syncNowBtn');
        btn.disabled = true;
        btn.textContent = c.syncingBtn;
        const remRaw = document.getElementById('overrideRemInput').value.trim();
        const overrideRemainingFraction = remRaw === '' ? null : Math.max(0, Math.min(1, Number(remRaw) / 100));
        try {
          const res = await api('/api/sync/now', {
            method: 'POST',
            body: JSON.stringify({
              forcePush: true,
              poolKey: document.getElementById('mergePoolSelect').value,
              metric: document.getElementById('metricSelect').value,
              overrideRemainingFraction,
              language: state.lang
            })
          });
          renderSync(res);
          toast(t().syncDoneMsg(res.pushed, res.pulledCount));
        } catch (err) {
          toast(err.message);
        } finally {
          btn.disabled = false;
          btn.textContent = t().syncNowBtn;
        }
      };

      document.getElementById('syncCopyInviteBtn').onclick = async () => {
        try {
          const res = await api('/api/sync/invite-prompt?language=' + encodeURIComponent(state.lang));
          if (res?.invitePrompt) await copyText(res.invitePrompt, t().syncInviteCopiedMsg);
        } catch (err) {
          toast(err.message);
        }
      };

      document.getElementById('syncCopyBindBtn').onclick = async () => {
        const res = await api('/api/sync/bind-code?language=' + encodeURIComponent(state.lang));
        if (res?.bindCode) void copyText(res.bindCode);
      };

      document.getElementById('syncLeaveBtn').onclick = async () => {
        const res = await api('/api/sync/leave', { method: 'POST', body: JSON.stringify({ language: state.lang }) });
        renderSync(res);
        toast(t().syncLeftMsg);
      };

      document.getElementById('mergeTbody').addEventListener('click', async e => {
        const mergeBtn = e.target.closest('.member-merge-btn');
        if (mergeBtn) {
          const remRaw = document.getElementById('overrideRemInput').value.trim();
          const overrideRemainingFraction = remRaw === '' ? null : Math.max(0, Math.min(1, Number(remRaw) / 100));
          mergeBtn.disabled = true;
          try {
            const res = await api('/api/sync/merge-member', {
              method: 'POST',
              body: JSON.stringify({
                sourceMemberId: mergeBtn.dataset.srcId,
                targetMemberId: mergeBtn.dataset.dstId,
                poolKey: document.getElementById('mergePoolSelect').value,
                metric: document.getElementById('metricSelect').value,
                overrideRemainingFraction,
                language: state.lang
              })
            });
            renderSync(res);
            toast(t().memberMergedMsg(mergeBtn.dataset.mergeName || ''));
          } catch (err) {
            mergeBtn.disabled = false;
            toast(err.message);
          }
          return;
        }

        const unmergeEl = e.target.closest('[data-unmerge-id]');
        if (unmergeEl) {
          const remRaw = document.getElementById('overrideRemInput').value.trim();
          const overrideRemainingFraction = remRaw === '' ? null : Math.max(0, Math.min(1, Number(remRaw) / 100));
          try {
            const res = await api('/api/sync/unmerge-member', {
              method: 'POST',
              body: JSON.stringify({
                memberId: unmergeEl.dataset.unmergeId,
                poolKey: document.getElementById('mergePoolSelect').value,
                metric: document.getElementById('metricSelect').value,
                overrideRemainingFraction,
                language: state.lang
              })
            });
            renderSync(res);
            toast(t().memberUnmergedMsg(unmergeEl.dataset.unmergeName || ''));
          } catch (err) {
            toast(err.message);
          }
          return;
        }

        const btn = e.target.closest('.member-rm-btn');
        if (!btn) return;
        const c = t();
        if (!btn.classList.contains('confirm')) {
          btn.classList.add('confirm');
          btn.textContent = c.removeConfirmText;
          setTimeout(() => {
            if (btn.isConnected && btn.classList.contains('confirm')) {
              btn.classList.remove('confirm');
              btn.textContent = '×';
            }
          }, 3000);
          return;
        }
        const memberId = btn.dataset.rmId;
        const memberIds = (btn.dataset.rmIds || '').split(',').map(s => s.trim()).filter(Boolean);
        const memberName = btn.dataset.rmName || memberId;
        const remRaw = document.getElementById('overrideRemInput').value.trim();
        const overrideRemainingFraction = remRaw === '' ? null : Math.max(0, Math.min(1, Number(remRaw) / 100));
        btn.disabled = true;
        try {
          const res = await api('/api/sync/remove-member', {
            method: 'POST',
            body: JSON.stringify({
              memberId,
              memberIds,
              poolKey: document.getElementById('mergePoolSelect').value,
              metric: document.getElementById('metricSelect').value,
              overrideRemainingFraction,
              language: state.lang
            })
          });
          renderSync(res);
          toast(t().memberRemovedMsg(memberName));
        } catch (err) {
          btn.disabled = false;
          toast(err.message);
        }
      });

      document.getElementById('mergePoolSelect').onchange = () => {
        if (state.syncData?.enabled) void loadSyncStatus();
      };

      document.getElementById('overrideRemInput').onchange = () => {
        if (state.syncData?.enabled) void loadSyncStatus();
      };

      document.getElementById('copySummaryBtn').onclick = () => {
        if (state.syncData?.summaryText) void copyText(state.syncData.summaryText);
      };

      document.getElementById('saveArchiveBtn').onclick = async () => {
        const c = t();
        if (!state.syncData?.reports?.length) return toast(c.needMerge);
        await api('/api/archives', {
          method: 'POST',
          body: JSON.stringify({
            weekKey: state.syncData.merged.weekKey,
            poolKey: state.syncData.merged.poolKey,
            overrideRemainingFraction: state.syncData.merged.remainingSource === 'manual'
              ? state.syncData.merged.remainingFraction
              : null,
            reports: state.syncData.reports
          })
        });
        toast(c.archived);
      };

      document.querySelectorAll('[data-hview]').forEach(btn => {
        btn.onclick = () => {
          state.historyView = btn.dataset.hview || 'monthly';
          if (state.historyData) renderHistory(state.historyData);
          else void loadArchives();
        };
      });

      document.getElementById('monthSelect').onchange = () => void loadArchives();
      document.getElementById('weekSelect').onchange = () => void loadArchives();
      document.getElementById('summaryPoolSelect').onchange = () => void loadArchives();
      document.getElementById('weekPoolSelect').onchange = () => void loadArchives();
      document.getElementById('copyHistoryBtn').onclick = () => {
        const d = state.historyData;
        const text = state.historyView === 'weekly'
          ? d?.weekly?.summaryText
          : (state.historyView === 'total' ? d?.total?.summaryText : d?.monthly?.summaryText);
        if (text) void copyText(text);
      };
      document.getElementById('deleteWeekBtn').onclick = async () => {
        const id = document.getElementById('weekSelect').value;
        if (!id) return;
        await api('/api/archives/' + encodeURIComponent(id), { method: 'DELETE' });
        document.getElementById('weekSelect').value = '';
        await loadArchives();
        toast(t().deleted);
      };

      applyStaticCopy();
      void loadOverview().then(() => Promise.all([loadSyncStatus(), loadArchives()]));
      void api('/api/update/check').then(res => { state.updateInfo = res; renderUpdateBtn(); }).catch(() => {});
    })();
  </script>
</body>
</html>`;
}

const RECENT_SCAN_WINDOW_MS = 10 * 24 * 60 * 60 * 1000;

/**
 * 组装本机当前周的个人统计数据（供家庭同步与面板展示）
 */
export function collectLocalOverview(options = {}) {
  const now = Number.isFinite(options.now) ? options.now : Date.now();
  const env = options.env || process.env;
  const home = options.home || homedir();
  const appDataDir = options.appDataDir || getAppDataDir(env, home);
  const powertoolsDir = options.powertoolsDataDir || getPowertoolsDataDir(env, home);
  const pluginDataDir = options.pluginDataDir || getPluginDataDir(env, home);

  const store = createFamilyStore(pluginDataDir);
  const config = store.getConfig();
  const scan = scanAllConversationRequests(appDataDir, { minMtimeMs: now - RECENT_SCAN_WINDOW_MS });
  const accountTimeline = readAccountTimeline(powertoolsDir);
  const activeAccountId = readActiveAccountId(powertoolsDir);
  const targetAccountId = String(options.targetAccountId || activeAccountId || config.accountId || '').trim().toLowerCase();
  const familyAccountId = config.sync?.familyAccountId || '';
  const accountMismatch = Boolean(config.sync?.enabled && familyAccountId && activeAccountId && familyAccountId !== activeAccountId);
  let powertools = readMergedQuotaPools({
    pluginDataDir,
    powertoolsDataDir: powertoolsDir,
    targetAccountId,
    now,
    requests: scan.requests,
    accountTimeline
  });
  for (const p of powertools.pools || []) {
    if (p.detectedRefill) {
      try {
        store.recordCycleReset(p.detectedRefill, now);
      } catch {}
    } else if (p.snapshotLowUpdate) {
      try {
        store.updateCycleResetLow(p.snapshotLowUpdate);
      } catch {}
    }
  }
  if (config.sync?.enabled && !accountMismatch) {
    try {
      const cached = store.readSyncCache();
      const changed = syncSharedCycleResetsFromReports(
        store,
        cached.reports || [],
        targetAccountId,
        now,
        { localPools: powertools.pools || [] }
      );
      if (changed) {
        powertools = readMergedQuotaPools({
          pluginDataDir,
          powertoolsDataDir: powertoolsDir,
          targetAccountId,
          now,
          requests: scan.requests,
          accountTimeline
        });
      }
    } catch {}
  }
  if (!options.targetAccountId && activeAccountId && activeAccountId !== config.accountId) {
    try {
      store.updateConfig({ accountId: activeAccountId });
    } catch {}
  }
  const report = buildPersonalWeeklyReport({
    requests: scan.requests,
    powertools,
    now,
    memberName: config.memberName,
    memberId: config.memberId,
    accountId: targetAccountId,
    accountTimeline,
    metric: config.defaultMetric
  });
  const safeConfig = {
    ...config,
    sync: {
      enabled: Boolean(config.sync?.enabled),
      bindCodeMasked: maskBindCode(config.sync?.bindCode),
      intervalMin: config.sync?.intervalMin || 15,
      lastPushAtMs: config.sync?.lastPushAtMs || 0,
      lastPullAtMs: config.sync?.lastPullAtMs || 0
    }
  };

  return {
    version: getInstalledVersion(),
    config: safeConfig,
    report,
    activeAccountId,
    targetAccountId,
    familyAccountId,
    accountMismatch,
    metrics: METRICS,
    stats: {
      conversationCount: scan.conversationCount,
      requestCount: scan.requests.length,
      sqliteAvailable: scan.sqliteAvailable
    }
  };
}

/**
 * 启动 Sidecar Web UI 服务
 */
export function startFamilyQuotaWebUi({
  port = Number(process.env.ANTIGRAVITY_SIDECAR_WEB_PORT || 0),
  token = process.env.ANTIGRAVITY_SIDECAR_UI_TOKEN || '',
  env = process.env,
  home = homedir(),
  onSelfUpdated = null
} = {}) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return Promise.resolve(async () => {});
  }

  const preloadJs = findPreloadJs(env, home);
  const pluginDataDir = getPluginDataDir(env, home);
  const store = createFamilyStore(pluginDataDir);
  const handleSyncAction = createHostActionHandler({ env, home, pluginDataDir, onSelfUpdated });

  const authorized = (req, url) => {
    if (url.pathname === '/preload.js' || url.pathname === '/') return true;
    if (!token) return true;
    return (req.headers['x-sidecar-token'] || url.searchParams.get('token')) === token;
  };

  const server = createServer(async (req, res) => {
    const url = new URL(req.url || '/', `http://127.0.0.1:${port}`);
    if (!authorized(req, url)) {
      return sendJson(res, 401, { error: 'unauthorized' });
    }

    if (req.method === 'GET' && url.pathname === '/preload.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      res.end(preloadJs);
      return;
    }

    if (req.method === 'GET' && url.pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(renderHtml());
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/overview') {
      try {
        const overview = collectLocalOverview({ env, home });
        return sendJson(res, 200, overview);
      } catch (err) {
        return sendJson(res, 500, { error: err.message });
      }
    }

    if (req.method === 'POST' && url.pathname === '/api/settings') {
      try {
        const body = await readJsonBody(req);
        const config = store.updateConfig(body);
        return sendJson(res, 200, { ok: true, config });
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    }

    if (req.method === 'GET' && url.pathname === '/api/archives') {
      try {
        const result = await handleSyncAction('archives.list', {
          month: url.searchParams.get('month') || '',
          weekId: url.searchParams.get('weekId') || '',
          poolKey: url.searchParams.get('poolKey') || 'combined',
          weekPoolKey: url.searchParams.get('weekPoolKey') || 'gemini',
          language: url.searchParams.get('language') || undefined
        });
        return sendJson(res, 200, result);
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    }

    if (req.method === 'POST' && url.pathname === '/api/archives') {
      try {
        const body = await readJsonBody(req);
        const record = store.saveArchive(body);
        return sendJson(res, 200, { ok: true, record });
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    }

    if (req.method === 'DELETE' && url.pathname.startsWith('/api/archives/')) {
      const id = decodeURIComponent(url.pathname.slice('/api/archives/'.length));
      const deleted = store.deleteArchive(id);
      return sendJson(res, deleted ? 200 : 404, { ok: deleted });
    }

    if (req.method === 'GET' && url.pathname === '/api/sync/status') {
      try {
        const overrideRaw = url.searchParams.get('override');
        const result = await handleSyncAction('sync.status', {
          poolKey: url.searchParams.get('poolKey') || undefined,
          metric: url.searchParams.get('metric') || undefined,
          overrideRemainingFraction: overrideRaw != null && overrideRaw !== '' ? Number(overrideRaw) : null,
          language: url.searchParams.get('language') || undefined
        });
        return sendJson(res, 200, result);
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    }

    if (req.method === 'GET' && url.pathname === '/api/sync/bind-code') {
      const result = await handleSyncAction('sync.getBindCode', {
        language: url.searchParams.get('language') || undefined
      });
      return sendJson(res, 200, result);
    }

    if (req.method === 'GET' && url.pathname === '/api/sync/invite-prompt') {
      try {
        const result = await handleSyncAction('sync.getInvitePrompt', {
          language: url.searchParams.get('language') || undefined
        });
        return sendJson(res, 200, result);
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    }

    if (req.method === 'POST' && url.pathname.startsWith('/api/sync/')) {
      try {
        const sub = url.pathname.slice('/api/sync/'.length);
        const body = await readJsonBody(req);
        const map = {
          create: 'sync.create',
          join: 'sync.join',
          update: 'sync.update',
          now: 'sync.now',
          leave: 'sync.leave',
          'remove-member': 'sync.removeMember',
          'merge-member': 'sync.mergeMember',
          'unmerge-member': 'sync.unmergeMember'
        };
        const action = map[sub];
        if (!action) {
          return sendJson(res, 404, { error: 'Not found' });
        }
        const result = await handleSyncAction(action, body);
        return sendJson(res, 200, result);
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    }

    if (req.method === 'GET' && url.pathname === '/api/update/check') {
      try {
        const force = url.searchParams.get('force') === '1';
        const result = await handleSyncAction('update.check', { force });
        return sendJson(res, 200, result);
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    }

    if (req.method === 'POST' && url.pathname === '/api/update/apply') {
      try {
        const result = await handleSyncAction('update.apply', {});
        return sendJson(res, 200, result);
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      resolve(() => new Promise(done => server.close(() => done())));
    });
  });
}
