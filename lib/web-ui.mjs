import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { getAppDataDir, getPowertoolsDataDir, getPluginDataDir } from './paths.mjs';
import { scanAllConversationRequests } from './conversations.mjs';
import { readPowertoolsWeeklyPools } from './powertools-reader.mjs';
import {
  METRICS,
  buildPersonalWeeklyReport,
  mergeFamilyReports,
  aggregateMonthlyArchives,
  formatGroupSummaryText,
  formatMonthlySummaryText
} from './calculator.mjs';
import { encodeWeeklyToken, extractTokensFromText } from './token-codec.mjs';
import { createFamilyStore } from './store.mjs';
import { normalizeLanguage } from './i18n.mjs';
import { createHostActionHandler } from './titlebar-host.mjs';
import { maskBindCode } from './family-sync.mjs';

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
      --border: #2a303c;
      --text: #eef1f6;
      --muted: #98a2b3;
      --accent: #38bdf8;
      --accent-soft: rgba(56, 189, 248, 0.14);
      --danger: #f87171;
      --bar-empty: #2a303c;
    }
    @media (prefers-color-scheme: light) {
      :root {
        --bg: #f6f8fb;
        --card: #ffffff;
        --card-2: #f1f5f9;
        --border: #e2e8f0;
        --text: #0f172a;
        --muted: #64748b;
        --accent: #0284c7;
        --accent-soft: rgba(2, 132, 199, 0.1);
        --danger: #dc2626;
        --bar-empty: #e2e8f0;
      }
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 14px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
      background: var(--bg);
      color: var(--text);
      font-size: 13px;
      line-height: 1.5;
    }
    .wrap { max-width: 760px; margin: 0 auto; display: flex; flex-direction: column; gap: 12px; }
    .topbar {
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
      gap: 8px; padding: 10px 12px; background: var(--card); border: 1px solid var(--border); border-radius: 10px;
    }
    .brand { display: flex; align-items: center; gap: 8px; font-weight: 600; font-size: 14px; }
    .badge { font-size: 11px; padding: 2px 7px; border-radius: 999px; background: var(--accent-soft); color: var(--accent); font-weight: 500; }
    .controls { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
    input, select, textarea, button {
      font: inherit; color: var(--text); background: var(--card-2);
      border: 1px solid var(--border); border-radius: 7px; padding: 5px 9px;
    }
    input:focus, select:focus, textarea:focus { outline: 1px solid var(--accent); border-color: var(--accent); }
    button { cursor: pointer; transition: opacity .15s, border-color .15s; font-weight: 500; }
    button:hover { border-color: var(--accent); }
    button.primary { background: var(--accent); color: #fff; border-color: transparent; }
    button.ghost { background: transparent; }
    button.danger { color: var(--danger); }
    .tabs { display: flex; gap: 6px; }
    .tab {
      flex: 1; text-align: center; padding: 7px 10px; border-radius: 8px;
      background: var(--card); border: 1px solid var(--border); color: var(--muted); cursor: pointer;
    }
    .tab.active { background: var(--accent-soft); color: var(--accent); border-color: var(--accent); font-weight: 600; }
    .card {
      background: var(--card); border: 1px solid var(--border); border-radius: 10px;
      padding: 12px; display: flex; flex-direction: column; gap: 10px;
    }
    .card-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; }
    .card-title { font-weight: 600; font-size: 13.5px; }
    .muted { color: var(--muted); font-size: 12px; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 10px; }
    .pool-box {
      background: var(--card-2); border: 1px solid var(--border); border-radius: 8px;
      padding: 10px; display: flex; flex-direction: column; gap: 6px;
    }
    .kv { display: flex; justify-content: space-between; font-size: 12px; }
    .big-num { font-size: 20px; font-weight: 700; letter-spacing: -0.3px; }
    .progress { height: 10px; border-radius: 999px; background: var(--bar-empty); overflow: hidden; display: flex; width: 100%; }
    .seg { height: 100%; transition: width .25s ease; }
    .token-box {
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 11px; word-break: break-all; background: var(--card-2);
      border: 1px dashed var(--border); border-radius: 7px; padding: 8px; max-height: 76px; overflow: auto;
    }
    .row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; }
    th, td { text-align: left; padding: 7px 6px; border-bottom: 1px solid var(--border); }
    th { color: var(--muted); font-weight: 500; }
    .dot { display: inline-block; width: 9px; height: 9px; border-radius: 50%; margin-right: 6px; vertical-align: middle; }
    .toast {
      position: fixed; right: 16px; bottom: 16px; padding: 8px 12px; border-radius: 8px;
      background: var(--text); color: var(--bg); font-size: 12px; font-weight: 500;
      opacity: 0; pointer-events: none; transition: opacity .2s;
    }
    .toast.show { opacity: 1; }
    .hidden { display: none !important; }
    textarea { width: 100%; min-height: 88px; resize: vertical; }
    .notice { padding: 8px 10px; border-radius: 8px; background: var(--accent-soft); color: var(--text); font-size: 12px; }
    .sync-box { background: var(--card-2); border: 1px solid var(--border); border-radius: 8px; padding: 10px; display: flex; flex-direction: column; gap: 8px; }
    details { border: 1px solid var(--border); border-radius: 8px; padding: 8px 10px; }
    summary { cursor: pointer; font-weight: 500; color: var(--muted); font-size: 12.5px; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="topbar">
      <div class="brand">
        <span id="brandTitle">家庭周额度</span>
        <span class="badge" id="weekBadge">加载中</span>
      </div>
      <div class="controls">
        <input id="nameInput" type="text" placeholder="我的昵称" style="width:110px" />
        <button id="saveNameBtn">保存昵称</button>
        <select id="metricSelect">
          <option value="effective" id="optEff">有效 Token（推荐）</option>
          <option value="total" id="optTotal">总 Token</option>
          <option value="nonCache" id="optNonCache">非缓存 Token</option>
        </select>
        <button id="langBtn" class="ghost">EN</button>
        <button id="refreshBtn" class="ghost">刷新</button>
      </div>
    </div>

    <div class="tabs">
      <div class="tab active" data-tab="mine" id="tabBtnMine">我的本周</div>
      <div class="tab" data-tab="merge" id="tabBtnMerge">家庭合并</div>
      <div class="tab" data-tab="monthly" id="tabBtnMonthly">历史月报</div>
    </div>

    <section id="tab-mine" class="card">
      <div class="card-head">
        <div>
          <div class="card-title" id="mineTitle">本机本周消耗概览</div>
          <div class="muted" id="sourceHint">正在读取本地会话与周额度采样…</div>
        </div>
        <div class="row">
          <button id="copyTokenBtn" class="primary">复制本周口令发群</button>
          <button id="copyJsonBtn">复制 JSON</button>
        </div>
      </div>
      <div class="grid" id="minePools"></div>
      <div>
        <div class="kv"><span class="muted" id="tokenLabel"></span><span class="muted" id="tokenLen"></span></div>
        <div class="token-box" id="myTokenBox">...</div>
      </div>
    </section>

    <section id="tab-merge" class="card hidden">
      <div class="sync-box">
        <div id="syncUnboundArea" style="display:flex;flex-direction:column;gap:8px">
          <div class="card-title" id="syncTitle">零账号家庭共享同步</div>
          <span class="muted" id="syncBoxDesc"></span>
          <div class="row">
            <button id="syncCreateBtn" class="primary">创建家庭并生成绑定码</button>
            <input id="syncJoinInput" type="text" style="flex:1;min-width:180px" />
            <button id="syncJoinBtn">加入家庭</button>
          </div>
          <div class="row">
            <span class="muted" id="syncIntervalLabel1">活跃同步间隔(分)</span>
            <input id="syncIntervalInput1" type="number" min="1" max="1440" value="15" style="width:74px" />
          </div>
        </div>
        <div id="syncBoundArea" class="hidden" style="display:flex;flex-direction:column;gap:8px">
          <div class="card-head">
            <span id="syncStatusText" style="font-weight:500"></span>
            <div class="row">
              <span class="muted" id="syncIntervalLabel2">活跃同步间隔(分)</span>
              <input id="syncIntervalInput2" type="number" min="1" max="1440" value="15" style="width:70px" />
              <button id="syncSaveIntervalBtn">保存间隔</button>
            </div>
          </div>
          <div class="card-head">
            <div class="row">
              <button id="syncNowBtn" class="primary">立即同步</button>
              <button id="syncCopyBindBtn">复制家庭绑定码</button>
              <button id="syncLeaveBtn" class="danger ghost">退出家庭</button>
            </div>
            <span class="muted" id="syncPrivacyNote"></span>
          </div>
        </div>
      </div>

      <div class="row">
        <select id="mergePoolSelect">
          <option value="gemini">Gemini</option>
          <option value="3p">Claude / GPT</option>
          <option value="argon">Argon</option>
          <option value="all">All</option>
        </select>
        <input id="overrideRemInput" type="number" min="0" max="100" step="0.1" style="width:140px" />
      </div>

      <div id="mergeResultArea" class="hidden" style="display:flex;flex-direction:column;gap:10px">
        <div class="notice" id="mergeHeadline"></div>
        <div class="progress" id="mergeStackedBar"></div>
        <div style="overflow-x:auto">
          <table>
            <thead>
              <tr>
                <th id="thMember">成员</th>
                <th id="thWeeklyPct">占本周总额度 %</th>
                <th id="thGroupPct">占全组已用 %</th>
                <th id="thUsage">消耗量</th>
                <th id="thUpdated">更新</th>
              </tr>
            </thead>
            <tbody id="mergeTbody"></tbody>
          </table>
        </div>
        <div class="row">
          <button id="copySummaryBtn" class="primary">复制群聊播报</button>
          <button id="saveArchiveBtn">归档本周记录</button>
        </div>
      </div>

      <details>
        <summary id="offlineSummaryTitle">离线口令手动合并（无需联网 / 兼容 FQ2 与 AGYFQ1）</summary>
        <div style="display:flex;flex-direction:column;gap:8px;margin-top:8px">
          <div class="muted" id="mergeTip"></div>
          <textarea id="pasteInput"></textarea>
          <div class="row">
            <label class="row" style="gap:4px"><input type="checkbox" id="includeSelfChk" checked /><span id="includeSelfLabel">自动包含我本周最新数据</span></label>
            <button id="runMergeBtn" class="primary">计算本周占比</button>
          </div>
        </div>
      </details>
    </section>

    <section id="tab-monthly" class="card hidden">
      <div class="card-head">
        <div>
          <div class="card-title" id="monthlyTitle">已归档周报与月度汇总</div>
          <div class="muted" id="monthlyTip"></div>
        </div>
        <div class="row">
          <select id="monthSelect"></select>
          <select id="monthPoolSelect">
            <option value="gemini">Gemini</option>
            <option value="3p">Claude / GPT</option>
            <option value="all">All</option>
          </select>
          <button id="copyMonthlyBtn">复制月报</button>
        </div>
      </div>
      <div id="monthlySummaryBox" class="notice"></div>
      <div style="overflow-x:auto">
        <table>
          <thead>
            <tr>
              <th id="thMName">成员</th>
              <th id="thMonthPct">占当月总消耗 %</th>
              <th id="thAvgWeeklyPct">周均占周额度 %</th>
              <th id="thCumUsage">累计消耗量</th>
              <th id="thWeeks">参与周数</th>
            </tr>
          </thead>
          <tbody id="monthlyTbody"></tbody>
        </table>
      </div>
      <div class="card-title" id="archiveTitle" style="margin-top:4px">本周存档列表</div>
      <div id="archiveList"></div>
    </section>
  </div>
  <div id="toast" class="toast"></div>

  <script src="/preload.js"></script>
  <script>
    (() => {
      const COLORS = ['#38bdf8', '#34d399', '#fbbf24', '#f472b6', '#a78bfa', '#fb7185', '#2dd4bf', '#f97316'];
      const POOL_NAMES = {
        'zh-CN': { gemini: 'Gemini 周池', '3p': 'Claude / GPT 周池', argon: 'Argon 周池', other: '其他模型', all: '全部周池汇总' },
        en: { gemini: 'Gemini Weekly', '3p': 'Claude / GPT Weekly', argon: 'Argon Weekly', other: 'Other Models', all: 'All Weekly Pools' }
      };
      const COPY = {
        'zh-CN': {
          brand: '家庭周额度', weekPrefix: '周期 ', namePh: '我的昵称', saveName: '保存昵称',
          optEff: '有效 Token（推荐）', optTotal: '总 Token', optNonCache: '非缓存 Token',
          langBtn: 'EN', refresh: '刷新', tabMine: '我的本周', tabMerge: '家庭共享', tabMonthly: '历史月报',
          mineTitle: '本机本周消耗概览', copyToken: '复制本周口令发群', copyJson: '复制 JSON',
          tokenLabel: '我的本周统计口令（仅含汇总数字，不含邮箱或对话内容）', chars: ' 字符',
          syncTitle: '零账号家庭共享同步',
          syncBoxDesc: '零账号端到端加密互看：一方点「创建家庭」生成绑定码，家人粘贴即可实时互看；仅在使用产生新消耗时按设定间隔同步，不用时不发请求。',
          syncCreateBtn: '创建家庭并生成绑定码', syncJoinPh: '粘贴家人发来的 FGR1:... 绑定码', syncJoinBtn: '加入家庭',
          syncIntervalLabel: '活跃同步间隔(分)', syncSaveInterval: '保存间隔', syncNowBtn: '立即同步',
          syncCopyBindBtn: '复制家庭绑定码', syncLeaveBtn: '退出家庭',
          syncBoundFmt: (cnt, masked, timeStr) => '已绑定家庭（' + masked + ' · ' + cnt + ' 位成员 · 上次同步 ' + timeStr + '）',
          syncPrivacyNote: '提示：仅将绑定码分享给信任家人，上传内容已在本地端到端加密。',
          syncCreatedMsg: '已创建家庭并自动复制绑定码，快发给家人吧',
          syncJoinedMsg: '已加入家庭并完成首次同步',
          syncDoneMsg: (pushed, pulled) => '同步完成（' + (pushed ? '已上传本机最新消耗' : '无新变化') + '，拉取 ' + pulled + ' 条记录）',
          syncLeftMsg: '已退出当前家庭组', syncIntervalSaved: '已更新活跃同步间隔', syncNeedBindCode: '请先粘贴 FGR1:... 家庭绑定码',
          neverSynced: '尚未同步', offlineSummaryTitle: '离线口令手动合并（无需联网 / 兼容 FQ2 与 AGYFQ1）',
          mergeTip: '直接把家庭微信群里包含多条 FQ2:... 口令的聊天记录整段粘贴进来即可',
          pastePh: '粘贴家庭成员发的 FQ2:...（或 AGYFQ1:...）口令，支持整段群聊记录混排',
          includeSelf: '自动包含我本周最新数据', overridePh: '校准剩余% (可选)', runMerge: '计算本周占比',
          thMember: '成员', thWeeklyPct: '占本周总额度 %', thGroupPct: '占全组已用 %', thUsage: '消耗量', thUpdated: '更新',
          copySummary: '复制群聊播报', saveArchive: '归档本周记录',
          monthlyTitle: '已归档周报与月度汇总', monthlyTip: '按自然月累计各成员的周报记录，方便月底统一核对',
          copyMonthly: '复制月报', noMonth: '暂无月份', noArchive: '暂无该月份的归档周报，可在“家庭合并”页计算后点击“归档本周记录”。',
          thMonthPct: '占当月总消耗 %', thAvgWeeklyPct: '周均占周额度 %', thCumUsage: '累计消耗量', thWeeks: '参与周数',
          archiveTitle: '本周存档列表', deleteBtn: '删除', unknownCycle: '未知周期', expiredCycle: '本周期已到期',
          countdown: (d, h) => d + '天 ' + h + '小时后重置',
          sourceFmt: (c, r, pt) => '已扫描本地会话 ' + c + ' 个 · 去重请求 ' + r + ' 条 · ' + (pt ? '已同步 agy-powertools 周额度采样' : '未检测到 powertools 采样（按近7天汇总）'),
          groupUsedRem: '全组本周已用 / 剩余', unsampled: '未采样', selfEst: '单机反推本机占比参考', reqCache: '请求数 / 缓存命中', reqUnit: ' 次', inOutThink: '输入 / 输出 / 思考',
          mergeHeadOk: (cnt, pool, used, rem) => '已汇总 ' + cnt + ' 位成员（' + pool + '）：全组本周已用 ' + used + '，剩余 ' + rem + '。',
          mergeHeadNoRem: (cnt, pool) => '已汇总 ' + cnt + ' 位成员（' + pool + '）：当前缺少剩余周额度%，可在上方手动填写剩余%换算。',
          monthSummaryFmt: (m, w, p, met, val) => m + '（共 ' + w + ' 周 · ' + p + ' · ' + met + '），累计统计消耗 ' + val,
          arcRowFmt: (w, cnt) => '周期 ' + w + '（' + cnt + ' 位成员）', weekUnit: ' 周',
          copied: '已复制到剪贴板', copyFail: '复制失败，请手动选中复制', nameEmpty: '昵称不能为空', nameSaved: '昵称已更新',
          refreshed: '已刷新本地统计', deleted: '已删除归档', needMerge: '请先执行合并', archived: '本周合并记录已归档',
          mergeSkip: n => '合并完成（有 ' + n + ' 条异常口令被跳过）'
        },
        en: {
          brand: 'Family Weekly Quota', weekPrefix: 'Cycle ', namePh: 'Nickname', saveName: 'Save',
          optEff: 'Effective Tokens (Rec.)', optTotal: 'Total Tokens', optNonCache: 'Non-Cache Tokens',
          langBtn: '中文', refresh: 'Refresh', tabMine: 'My Week', tabMerge: 'Family Sync', tabMonthly: 'Monthly',
          mineTitle: 'Local Weekly Usage', copyToken: 'Copy Weekly Token', copyJson: 'Copy JSON',
          tokenLabel: 'My weekly token (aggregated numbers only, no emails or chats)', chars: ' chars',
          syncTitle: 'Account-Free Family Sync',
          syncBoxDesc: 'Account-free E2E encrypted sync: one member creates a bind code, others paste it to view live shares. Only syncs during active usage at your chosen interval.',
          syncCreateBtn: 'Create Family & Bind Code', syncJoinPh: 'Paste FGR1:... bind code from family', syncJoinBtn: 'Join Family',
          syncIntervalLabel: 'Active Interval(m)', syncSaveInterval: 'Save', syncNowBtn: 'Sync Now',
          syncCopyBindBtn: 'Copy Bind Code', syncLeaveBtn: 'Leave',
          syncBoundFmt: (cnt, masked, timeStr) => 'Bound (' + masked + ' · ' + cnt + ' members · Last ' + timeStr + ')',
          syncPrivacyNote: 'Tip: Share bind code only with trusted family. Payloads are E2E encrypted locally.',
          syncCreatedMsg: 'Family created & bind code copied!',
          syncJoinedMsg: 'Joined family and synced!',
          syncDoneMsg: (pushed, pulled) => 'Synced (' + (pushed ? 'uploaded local' : 'no local delta') + ', pulled ' + pulled + ')',
          syncLeftMsg: 'Left family group', syncIntervalSaved: 'Sync interval updated', syncNeedBindCode: 'Please paste a FGR1:... bind code first',
          neverSynced: 'Never', offlineSummaryTitle: 'Manual Offline Token Merge (FQ2 / AGYFQ1)',
          mergeTip: 'Paste group chat messages containing FQ2:... tokens below',
          pastePh: 'Paste FQ2:... (or AGYFQ1:...) tokens from your family group chat',
          includeSelf: 'Include my local weekly usage', overridePh: 'Left % (optional)', runMerge: 'Calculate Share',
          thMember: 'Member', thWeeklyPct: 'Weekly Quota %', thGroupPct: 'Group Share %', thUsage: 'Usage', thUpdated: 'Updated',
          copySummary: 'Copy Chat Summary', saveArchive: 'Archive Week',
          monthlyTitle: 'Archived Weeks & Monthly Summary', monthlyTip: 'Cumulative monthly shares across archived weekly reports',
          copyMonthly: 'Copy Monthly', noMonth: 'No months', noArchive: 'No archived weeks for this month. Merge a week and click "Archive Week".',
          thMonthPct: 'Month Share %', thAvgWeeklyPct: 'Avg Weekly %', thCumUsage: 'Total Usage', thWeeks: 'Weeks',
          archiveTitle: 'Archived Weeks', deleteBtn: 'Delete', unknownCycle: 'Unknown cycle', expiredCycle: 'Cycle expired',
          countdown: (d, h) => d + 'd ' + h + 'h left',
          sourceFmt: (c, r, pt) => 'Scanned ' + c + ' chats · ' + r + ' reqs · ' + (pt ? 'powertools weekly synced' : 'no powertools samples (7d fallback)'),
          groupUsedRem: 'Group Used / Left', unsampled: 'Unsampled', selfEst: 'Est. Self Weekly Share', reqCache: 'Reqs / Cache Read', reqUnit: '', inOutThink: 'In / Out / Think',
          mergeHeadOk: (cnt, pool, used, rem) => 'Merged ' + cnt + ' members (' + pool + '): Group used ' + used + ', left ' + rem + '.',
          mergeHeadNoRem: (cnt, pool) => 'Merged ' + cnt + ' members (' + pool + '): Missing remaining %, enter Left % above to compute quota share.',
          monthSummaryFmt: (m, w, p, met, val) => m + ' (' + w + ' wks · ' + p + ' · ' + met + '), Total ' + val,
          arcRowFmt: (w, cnt) => 'Cycle ' + w + ' (' + cnt + ' members)', weekUnit: ' wks',
          copied: 'Copied to clipboard', copyFail: 'Copy failed, please copy manually', nameEmpty: 'Nickname cannot be empty', nameSaved: 'Nickname updated',
          refreshed: 'Refreshed', deleted: 'Archive deleted', needMerge: 'Run merge first', archived: 'Week archived',
          mergeSkip: n => 'Merged (' + n + ' invalid tokens skipped)'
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

      let state = { overview: null, syncData: null, lastMerge: null, archives: [], monthly: null, lang: 'zh-CN' };
      const t = () => COPY[state.lang] || COPY['zh-CN'];
      const poolName = k => (POOL_NAMES[state.lang] || POOL_NAMES['zh-CN'])[k] || k;
      const fmtTimeShort = ms => {
        if (!ms) return t().neverSynced;
        const d = new Date(ms);
        return String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
      };

      const applyStaticCopy = () => {
        const c = t();
        document.getElementById('brandTitle').textContent = c.brand;
        document.getElementById('nameInput').placeholder = c.namePh;
        document.getElementById('saveNameBtn').textContent = c.saveName;
        document.getElementById('optEff').textContent = c.optEff;
        document.getElementById('optTotal').textContent = c.optTotal;
        document.getElementById('optNonCache').textContent = c.optNonCache;
        document.getElementById('langBtn').textContent = c.langBtn;
        document.getElementById('refreshBtn').textContent = c.refresh;
        document.getElementById('tabBtnMine').textContent = c.tabMine;
        document.getElementById('tabBtnMerge').textContent = c.tabMerge;
        document.getElementById('tabBtnMonthly').textContent = c.tabMonthly;
        document.getElementById('mineTitle').textContent = c.mineTitle;
        document.getElementById('copyTokenBtn').textContent = c.copyToken;
        document.getElementById('copyJsonBtn').textContent = c.copyJson;
        document.getElementById('tokenLabel').textContent = c.tokenLabel;
        document.getElementById('syncTitle').textContent = c.syncTitle;
        document.getElementById('syncBoxDesc').textContent = c.syncBoxDesc;
        document.getElementById('syncCreateBtn').textContent = c.syncCreateBtn;
        document.getElementById('syncJoinInput').placeholder = c.syncJoinPh;
        document.getElementById('syncJoinBtn').textContent = c.syncJoinBtn;
        document.getElementById('syncIntervalLabel1').textContent = c.syncIntervalLabel;
        document.getElementById('syncIntervalLabel2').textContent = c.syncIntervalLabel;
        document.getElementById('syncSaveIntervalBtn').textContent = c.syncSaveInterval;
        document.getElementById('syncNowBtn').textContent = c.syncNowBtn;
        document.getElementById('syncCopyBindBtn').textContent = c.syncCopyBindBtn;
        document.getElementById('syncLeaveBtn').textContent = c.syncLeaveBtn;
        document.getElementById('syncPrivacyNote').textContent = c.syncPrivacyNote;
        document.getElementById('offlineSummaryTitle').textContent = c.offlineSummaryTitle;
        document.getElementById('mergeTip').textContent = c.mergeTip;
        document.getElementById('pasteInput').placeholder = c.pastePh;
        document.getElementById('includeSelfLabel').textContent = c.includeSelf;
        document.getElementById('overrideRemInput').placeholder = c.overridePh;
        document.getElementById('runMergeBtn').textContent = c.runMerge;
        document.getElementById('thMember').textContent = c.thMember;
        document.getElementById('thWeeklyPct').textContent = c.thWeeklyPct;
        document.getElementById('thGroupPct').textContent = c.thGroupPct;
        document.getElementById('thUsage').textContent = c.thUsage;
        document.getElementById('thUpdated').textContent = c.thUpdated;
        document.getElementById('copySummaryBtn').textContent = c.copySummary;
        document.getElementById('saveArchiveBtn').textContent = c.saveArchive;
        document.getElementById('monthlyTitle').textContent = c.monthlyTitle;
        document.getElementById('monthlyTip').textContent = c.monthlyTip;
        document.getElementById('copyMonthlyBtn').textContent = c.copyMonthly;
        document.getElementById('thMName').textContent = c.thMember;
        document.getElementById('thMonthPct').textContent = c.thMonthPct;
        document.getElementById('thAvgWeeklyPct').textContent = c.thAvgWeeklyPct;
        document.getElementById('thCumUsage').textContent = c.thCumUsage;
        document.getElementById('thWeeks').textContent = c.thWeeks;
        document.getElementById('archiveTitle').textContent = c.archiveTitle;
        for (const opt of document.getElementById('mergePoolSelect').options) opt.textContent = poolName(opt.value);
        for (const opt of document.getElementById('monthPoolSelect').options) opt.textContent = poolName(opt.value);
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
      const fmtPct = v => (v == null || !Number.isFinite(v)) ? '--' : v.toFixed(2) + '%';
      const fmtCountdown = resetMs => {
        const c = t();
        if (!Number.isFinite(resetMs)) return c.unknownCycle;
        const diff = resetMs - Date.now();
        if (diff <= 0) return c.expiredCycle;
        const d = Math.floor(diff / 86400000);
        const h = Math.floor((diff % 86400000) / 3600000);
        return c.countdown(d, h);
      };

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
        document.getElementById('weekBadge').textContent = c.weekPrefix + ov.report.weekKey;
        document.getElementById('nameInput').value = ov.config.memberName || '';
        document.getElementById('metricSelect').value = ov.config.defaultMetric || 'effective';
        document.getElementById('sourceHint').textContent = c.sourceFmt(ov.stats.conversationCount, ov.stats.requestCount, ov.report.powertoolsAvailable);

        const container = document.getElementById('minePools');
        container.innerHTML = '';
        for (const p of ov.report.detailedPools) {
          const usedPct = p.groupUsedPct;
          const remPct = p.remainingPct;
          const selfEst = p.selfEstimate?.estimatedSelfWeeklyPct;
          const box = document.createElement('div');
          box.className = 'pool-box';
          box.innerHTML = [
            '<div class="kv"><strong>' + poolName(p.key) + '</strong><span class="muted">' + fmtCountdown(p.resetTimeMs) + '</span></div>',
            '<div class="big-num">' + fmtTok(p.usage.selectedTokens) + '</div>',
            '<div class="progress"><div class="seg" style="width:' + (usedPct != null ? Math.min(100, usedPct) : 0) + '%;background:var(--accent)"></div></div>',
            '<div class="kv"><span class="muted">' + c.groupUsedRem + '</span><span>' + (usedPct != null ? fmtPct(usedPct) + ' / ' + fmtPct(remPct) : c.unsampled) + '</span></div>',
            '<div class="kv"><span class="muted">' + c.reqCache + '</span><span>' + p.usage.req + c.reqUnit + ' / ' + fmtTok(p.usage.cr) + '</span></div>',
            selfEst != null
              ? '<div class="kv"><span class="muted">' + c.selfEst + '</span><span>' + fmtPct(selfEst) + '</span></div>'
              : '<div class="kv"><span class="muted">' + c.inOutThink + '</span><span>' + fmtTok(p.usage.in) + ' / ' + fmtTok(p.usage.out) + ' / ' + fmtTok(p.usage.th) + '</span></div>'
          ].join('');
          container.appendChild(box);
        }

        document.getElementById('myTokenBox').textContent = ov.token;
        document.getElementById('tokenLen').textContent = ov.token.length + c.chars;
      };

      const renderMerge = res => {
        const c = t();
        state.lastMerge = res;
        if (!res?.merged) {
          document.getElementById('mergeResultArea').classList.add('hidden');
          return;
        }
        document.getElementById('mergeResultArea').classList.remove('hidden');
        const m = res.merged;
        document.getElementById('mergeHeadline').textContent = m.groupUsedPct != null
          ? c.mergeHeadOk(m.memberCount, poolName(m.poolKey), fmtPct(m.groupUsedPct), fmtPct(m.remainingPct))
          : c.mergeHeadNoRem(m.memberCount, poolName(m.poolKey));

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
        m.members.forEach((mem, idx) => {
          const tr = document.createElement('tr');
          tr.innerHTML = [
            '<td><span class="dot" style="background:' + COLORS[idx % COLORS.length] + '"></span>' + mem.memberName + '</td>',
            '<td><strong>' + fmtPct(mem.shareOfWeeklyQuotaPct) + '</strong></td>',
            '<td>' + fmtPct(mem.shareOfGroupPct) + '</td>',
            '<td>' + fmtTok(mem.value) + '</td>',
            '<td class="muted">' + fmtTimeShort(mem.generatedAtMs) + '</td>'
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
          document.getElementById('syncStatusText').textContent = c.syncBoundFmt(
            syncRes.reports?.length || 1,
            syncRes.bindCodeMasked || '',
            fmtTimeShort(lastMs)
          );
          document.getElementById('syncIntervalInput2').value = syncRes.intervalMin || 15;
          if (syncRes.merged) renderMerge(syncRes);
        }
      };

      const renderMonthly = (archives, monthly) => {
        const c = t();
        state.archives = archives;
        state.monthly = monthly;

        const months = [...new Set(archives.map(a => a.month || a.weekKey.slice(0, 7)))].sort().reverse();
        const mSelect = document.getElementById('monthSelect');
        const prevVal = mSelect.value;
        mSelect.innerHTML = months.length
          ? months.map(m => '<option value="' + m + '">' + m + '</option>').join('')
          : '<option value="">' + c.noMonth + '</option>';
        if (prevVal && months.includes(prevVal)) mSelect.value = prevVal;

        const sumBox = document.getElementById('monthlySummaryBox');
        if (!monthly || monthly.weekCount === 0) {
          sumBox.textContent = c.noArchive;
        } else {
          sumBox.textContent = c.monthSummaryFmt(monthly.month, monthly.weekCount, poolName(monthly.poolKey), monthly.metricLabel, fmtTok(monthly.grandValue));
        }

        const tbody = document.getElementById('monthlyTbody');
        tbody.innerHTML = '';
        for (const mem of (monthly?.members || [])) {
          const tr = document.createElement('tr');
          tr.innerHTML = [
            '<td>' + mem.memberName + '</td>',
            '<td><strong>' + fmtPct(mem.shareOfMonthGroupPct) + '</strong></td>',
            '<td>' + fmtPct(mem.avgWeeklyQuotaPct) + '</td>',
            '<td>' + fmtTok(mem.totalValue) + '</td>',
            '<td>' + mem.weeksParticipated + c.weekUnit + '</td>'
          ].join('');
          tbody.appendChild(tr);
        }

        const listEl = document.getElementById('archiveList');
        listEl.innerHTML = '';
        for (const arc of archives) {
          const row = document.createElement('div');
          row.className = 'kv';
          row.style.padding = '6px 0';
          row.style.borderBottom = '1px solid var(--border)';
          row.innerHTML = '<span>' + c.arcRowFmt(arc.weekKey, arc.reports?.length || 0) + '</span>';
          const delBtn = document.createElement('button');
          delBtn.className = 'danger ghost';
          delBtn.textContent = c.deleteBtn;
          delBtn.onclick = async () => {
            await api('/api/archives/' + encodeURIComponent(arc.id), { method: 'DELETE' });
            await loadArchives();
            toast(c.deleted);
          };
          row.appendChild(delBtn);
          listEl.appendChild(row);
        }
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
        const res = await api('/api/sync/status?poolKey=' + encodeURIComponent(poolKey) + '&metric=' + encodeURIComponent(metric) + '&language=' + encodeURIComponent(state.lang));
        renderSync(res);
      };

      const loadArchives = async () => {
        const month = document.getElementById('monthSelect').value || '';
        const poolKey = document.getElementById('monthPoolSelect').value || 'gemini';
        const data = await api('/api/archives?month=' + encodeURIComponent(month) + '&poolKey=' + encodeURIComponent(poolKey) + '&language=' + encodeURIComponent(state.lang));
        renderMonthly(data.archives, data.monthly);
      };

      document.querySelectorAll('.tab').forEach(tab => {
        tab.onclick = () => {
          document.querySelectorAll('.tab').forEach(tEl => tEl.classList.remove('active'));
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
        if (!document.getElementById('tab-merge').classList.contains('hidden')) {
          if (document.getElementById('pasteInput').value.trim()) document.getElementById('runMergeBtn').click();
          else void loadSyncStatus();
        }
        if (!document.getElementById('tab-monthly').classList.contains('hidden')) void loadArchives();
      };

      document.getElementById('saveNameBtn').onclick = async () => {
        const c = t();
        const memberName = document.getElementById('nameInput').value.trim();
        if (!memberName) return toast(c.nameEmpty);
        await api('/api/settings', { method: 'POST', body: JSON.stringify({ memberName }) });
        await loadOverview();
        toast(c.nameSaved);
      };

      document.getElementById('metricSelect').onchange = async e => {
        await api('/api/settings', { method: 'POST', body: JSON.stringify({ defaultMetric: e.target.value }) });
        await loadOverview();
        if (state.syncData?.enabled) void loadSyncStatus();
        else if (state.lastMerge) document.getElementById('runMergeBtn').click();
        if (!document.getElementById('tab-monthly').classList.contains('hidden')) await loadArchives();
      };

      document.getElementById('refreshBtn').onclick = async () => {
        await loadOverview();
        if (!document.getElementById('tab-merge').classList.contains('hidden')) await loadSyncStatus();
        toast(t().refreshed);
      };

      document.getElementById('copyTokenBtn').onclick = () => {
        if (state.overview?.token) void copyText(state.overview.token);
      };

      document.getElementById('copyJsonBtn').onclick = () => {
        if (state.overview?.report) void copyText(JSON.stringify(state.overview.report, null, 2));
      };

      document.getElementById('syncCreateBtn').onclick = async () => {
        const c = t();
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
        }
      };

      document.getElementById('syncJoinBtn').onclick = async () => {
        const c = t();
        const bindCode = document.getElementById('syncJoinInput').value.trim();
        if (!bindCode) return toast(c.syncNeedBindCode);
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
        }
      };

      document.getElementById('syncSaveIntervalBtn').onclick = async () => {
        const intervalMin = Number(document.getElementById('syncIntervalInput2').value) || 15;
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
        }
      };

      document.getElementById('syncCopyBindBtn').onclick = async () => {
        const res = await api('/api/sync/bind-code');
        if (res?.bindCode) void copyText(res.bindCode);
      };

      document.getElementById('syncLeaveBtn').onclick = async () => {
        const res = await api('/api/sync/leave', { method: 'POST', body: JSON.stringify({ language: state.lang }) });
        renderSync(res);
        renderMerge(null);
        toast(t().syncLeftMsg);
      };

      document.getElementById('mergePoolSelect').onchange = () => {
        if (state.syncData?.enabled) void loadSyncStatus();
        else if (state.lastMerge && document.getElementById('pasteInput').value.trim()) document.getElementById('runMergeBtn').click();
      };

      document.getElementById('overrideRemInput').onchange = () => {
        if (state.syncData?.enabled) void loadSyncStatus();
      };

      document.getElementById('runMergeBtn').onclick = async () => {
        const text = document.getElementById('pasteInput').value;
        const includeSelf = document.getElementById('includeSelfChk').checked;
        const poolKey = document.getElementById('mergePoolSelect').value;
        const metric = document.getElementById('metricSelect').value;
        const remRaw = document.getElementById('overrideRemInput').value.trim();
        const overrideRemainingFraction = remRaw === '' ? null : Math.max(0, Math.min(1, Number(remRaw) / 100));
        try {
          const res = await api('/api/merge', {
            method: 'POST',
            body: JSON.stringify({ text, includeSelf, poolKey, metric, overrideRemainingFraction, language: state.lang })
          });
          renderMerge(res);
          if (res.errors?.length) toast(t().mergeSkip(res.errors.length));
        } catch (err) {
          toast(err.message);
        }
      };

      document.getElementById('copySummaryBtn').onclick = () => {
        if (state.lastMerge?.summaryText) void copyText(state.lastMerge.summaryText);
      };

      document.getElementById('saveArchiveBtn').onclick = async () => {
        const c = t();
        if (!state.lastMerge?.reports?.length) return toast(c.needMerge);
        await api('/api/archives', {
          method: 'POST',
          body: JSON.stringify({
            weekKey: state.lastMerge.merged.weekKey,
            poolKey: state.lastMerge.merged.poolKey,
            overrideRemainingFraction: state.lastMerge.merged.remainingSource === 'manual'
              ? state.lastMerge.merged.remainingFraction
              : null,
            reports: state.lastMerge.reports
          })
        });
        toast(c.archived);
      };

      document.getElementById('monthSelect').onchange = () => void loadArchives();
      document.getElementById('monthPoolSelect').onchange = () => void loadArchives();
      document.getElementById('copyMonthlyBtn').onclick = () => {
        if (state.monthly?.summaryText) void copyText(state.monthly.summaryText);
      };

      applyStaticCopy();
      void loadOverview().then(() => Promise.all([loadSyncStatus(), loadArchives()]));
    })();
  </script>
</body>
</html>`;
}

/**
 * 组装本机当前周的个人统计数据与口令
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
  const scan = scanAllConversationRequests(appDataDir);
  const powertools = readPowertoolsWeeklyPools(powertoolsDir, now);
  const report = buildPersonalWeeklyReport({
    requests: scan.requests,
    powertools,
    now,
    memberName: config.memberName,
    memberId: config.memberId,
    metric: config.defaultMetric
  });
  const token = encodeWeeklyToken(report);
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
    config: safeConfig,
    report,
    token,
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
  home = homedir()
} = {}) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return Promise.resolve(async () => {});
  }

  const preloadJs = findPreloadJs(env, home);
  const pluginDataDir = getPluginDataDir(env, home);
  const store = createFamilyStore(pluginDataDir);
  const handleSyncAction = createHostActionHandler({ env, home, pluginDataDir });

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

    if (req.method === 'POST' && url.pathname === '/api/merge') {
      try {
        const body = await readJsonBody(req);
        const extracted = extractTokensFromText(body.text || '');
        const reports = [...extracted.reports];

        if (body.includeSelf !== false) {
          const self = collectLocalOverview({ env, home });
          const idx = reports.findIndex(r => r.memberId === self.report.memberId);
          if (idx >= 0) reports[idx] = self.report;
          else reports.push(self.report);
        }

        if (reports.length === 0) {
          return sendJson(res, 400, { error: '未提取到任何有效口令，请粘贴成员的 AGYFQ1:... 口令或勾选包含本机数据' });
        }

        const config = store.getConfig();
        const lang = normalizeLanguage(body.language || config.language);
        const merged = mergeFamilyReports({
          reports,
          metric: body.metric || config.defaultMetric,
          poolKey: body.poolKey || config.defaultPool,
          overrideRemainingFraction: body.overrideRemainingFraction ?? null,
          language: lang
        });
        return sendJson(res, 200, {
          merged,
          reports,
          errors: extracted.errors,
          summaryText: formatGroupSummaryText(merged, lang)
        });
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    }

    if (req.method === 'GET' && url.pathname === '/api/archives') {
      const archives = store.listArchives();
      const config = store.getConfig();
      const lang = normalizeLanguage(url.searchParams.get('language') || config.language);
      const months = [...new Set(archives.map(a => a.month || a.weekKey.slice(0, 7)))].sort().reverse();
      const month = url.searchParams.get('month') || months[0] || '';
      const poolKey = url.searchParams.get('poolKey') || config.defaultPool;
      const monthly = aggregateMonthlyArchives(archives, {
        month,
        poolKey,
        metric: config.defaultMetric,
        language: lang
      });
      return sendJson(res, 200, {
        archives,
        monthly: {
          ...monthly,
          summaryText: formatMonthlySummaryText(monthly, lang)
        }
      });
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
        const result = await handleSyncAction('sync.status', {
          poolKey: url.searchParams.get('poolKey') || undefined,
          metric: url.searchParams.get('metric') || undefined,
          language: url.searchParams.get('language') || undefined
        });
        return sendJson(res, 200, result);
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    }

    if (req.method === 'GET' && url.pathname === '/api/sync/bind-code') {
      const result = await handleSyncAction('sync.getBindCode', {});
      return sendJson(res, 200, result);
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
          leave: 'sync.leave'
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
