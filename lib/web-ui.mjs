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
  <title>家庭周额度统计</title>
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
      --ok: #34d399;
      --warn: #fbbf24;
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
        --ok: #059669;
        --warn: #d97706;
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
    .badge {
      font-size: 11px; padding: 2px 7px; border-radius: 999px;
      background: var(--accent-soft); color: var(--accent); font-weight: 500;
    }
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
    .progress {
      height: 10px; border-radius: 999px; background: var(--bar-empty);
      overflow: hidden; display: flex; width: 100%;
    }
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
    .notice {
      padding: 8px 10px; border-radius: 8px; background: var(--accent-soft);
      color: var(--text); font-size: 12px;
    }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="topbar">
      <div class="brand">
        <span>家庭周额度</span>
        <span class="badge" id="weekBadge">加载中</span>
      </div>
      <div class="controls">
        <input id="nameInput" type="text" placeholder="我的昵称" style="width:110px" />
        <button id="saveNameBtn">保存昵称</button>
        <select id="metricSelect" title="统计口径">
          <option value="effective">有效 Token（推荐）</option>
          <option value="total">总 Token</option>
          <option value="nonCache">非缓存 Token</option>
        </select>
        <button id="refreshBtn" class="ghost">刷新</button>
      </div>
    </div>

    <div class="tabs">
      <div class="tab active" data-tab="mine">我的本周</div>
      <div class="tab" data-tab="merge">家庭合并</div>
      <div class="tab" data-tab="monthly">历史月报</div>
    </div>

    <!-- Tab 1: 我的本周 -->
    <section id="tab-mine" class="card">
      <div class="card-head">
        <div>
          <div class="card-title">本机本周消耗概览</div>
          <div class="muted" id="sourceHint">正在读取本地会话与周额度采样…</div>
        </div>
        <div class="row">
          <button id="copyTokenBtn" class="primary">复制本周口令发群</button>
          <button id="copyJsonBtn">复制 JSON</button>
        </div>
      </div>
      <div class="grid" id="minePools"></div>
      <div>
        <div class="kv"><span class="muted">我的本周统计口令（仅含汇总数字，不含邮箱或对话内容）</span><span class="muted" id="tokenLen"></span></div>
        <div class="token-box" id="myTokenBox">生成中…</div>
      </div>
    </section>

    <!-- Tab 2: 家庭合并 -->
    <section id="tab-merge" class="card hidden">
      <div class="card-head">
        <div>
          <div class="card-title">群聊口令一键合并</div>
          <div class="muted">直接把家庭微信群里包含多条 <code>AGYFQ1:...</code> 口令的聊天记录整段粘贴进来即可</div>
        </div>
      </div>
      <textarea id="pasteInput" placeholder="粘贴家庭成员发的 AGYFQ1:... 口令（支持整段群聊记录混排）"></textarea>
      <div class="row">
        <label class="row" style="gap:4px"><input type="checkbox" id="includeSelfChk" checked />自动包含我本周最新数据</label>
        <select id="mergePoolSelect">
          <option value="gemini">Gemini 周池</option>
          <option value="3p">Claude / GPT 周池</option>
          <option value="argon">Argon 周池</option>
          <option value="all">全部周池汇总</option>
        </select>
        <input id="overrideRemInput" type="number" min="0" max="100" step="0.1" placeholder="校准剩余% (可选)" style="width:140px" />
        <button id="runMergeBtn" class="primary">计算本周占比</button>
      </div>
      <div id="mergeResultArea" class="hidden" style="display:flex;flex-direction:column;gap:10px">
        <div class="notice" id="mergeHeadline"></div>
        <div class="progress" id="mergeStackedBar"></div>
        <div style="overflow-x:auto">
          <table>
            <thead>
              <tr>
                <th>成员</th>
                <th>占本周总额度 %</th>
                <th>占全组已用 %</th>
                <th>消耗量</th>
                <th>请求数</th>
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
    </section>

    <!-- Tab 3: 历史月报 -->
    <section id="tab-monthly" class="card hidden">
      <div class="card-head">
        <div>
          <div class="card-title">已归档周报与月度汇总</div>
          <div class="muted">按自然月累计各成员的周报记录，方便月底统一核对</div>
        </div>
        <div class="row">
          <select id="monthSelect"></select>
          <select id="monthPoolSelect">
            <option value="gemini">Gemini 周池</option>
            <option value="3p">Claude / GPT 周池</option>
            <option value="all">全部周池汇总</option>
          </select>
          <button id="copyMonthlyBtn">复制月报</button>
        </div>
      </div>
      <div id="monthlySummaryBox" class="notice">暂无归档记录</div>
      <div style="overflow-x:auto">
        <table>
          <thead>
            <tr>
              <th>成员</th>
              <th>占当月总消耗 %</th>
              <th>周均占周额度 %</th>
              <th>累计消耗量</th>
              <th>参与周数</th>
            </tr>
          </thead>
          <tbody id="monthlyTbody"></tbody>
        </table>
      </div>
      <div class="card-title" style="margin-top:4px">本周存档列表</div>
      <div id="archiveList"></div>
    </section>
  </div>
  <div id="toast" class="toast"></div>

  <script src="/preload.js"></script>
  <script>
    (() => {
      const COLORS = ['#38bdf8', '#34d399', '#fbbf24', '#f472b6', '#a78bfa', '#fb7185', '#2dd4bf', '#f97316'];
      const urlToken = new URLSearchParams(location.search).get('token') || '';
      const api = async (path, options = {}) => {
        const headers = Object.assign({ 'Content-Type': 'application/json' }, options.headers || {});
        if (urlToken) headers['x-sidecar-token'] = urlToken;
        const res = await fetch(path, Object.assign({}, options, { headers }));
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || ('请求失败 ' + res.status));
        return data;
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
        if (!Number.isFinite(resetMs)) return '未知周期';
        const diff = resetMs - Date.now();
        if (diff <= 0) return '本周期已到期';
        const d = Math.floor(diff / 86400000);
        const h = Math.floor((diff % 86400000) / 3600000);
        return d + '天 ' + h + '小时后重置';
      };

      let state = { overview: null, lastMerge: null, archives: [], monthly: null };

      const copyText = async text => {
        try {
          await navigator.clipboard.writeText(text);
          toast('已复制到剪贴板');
        } catch {
          toast('复制失败，请手动选中复制');
        }
      };

      const renderOverview = () => {
        const ov = state.overview;
        if (!ov) return;
        document.getElementById('weekBadge').textContent = '周期 ' + ov.report.weekKey;
        document.getElementById('nameInput').value = ov.config.memberName || '';
        document.getElementById('metricSelect').value = ov.config.defaultMetric || 'effective';

        const hintParts = [
          '已扫描本地会话 ' + ov.stats.conversationCount + ' 个',
          '去重请求 ' + ov.stats.requestCount + ' 条',
          ov.report.powertoolsAvailable ? '已同步 agy-powertools 周额度采样' : '未检测到 powertools 采样（按近7天汇总，可在合并页手动填剩余%）'
        ];
        document.getElementById('sourceHint').textContent = hintParts.join(' · ');

        const container = document.getElementById('minePools');
        container.innerHTML = '';
        for (const p of ov.report.detailedPools) {
          const usedPct = p.groupUsedPct;
          const remPct = p.remainingPct;
          const selfEst = p.selfEstimate?.estimatedSelfWeeklyPct;
          const box = document.createElement('div');
          box.className = 'pool-box';
          box.innerHTML = [
            '<div class="kv"><strong>' + p.label + '</strong><span class="muted">' + fmtCountdown(p.resetTimeMs) + '</span></div>',
            '<div class="big-num">' + fmtTok(p.usage.selectedTokens) + '</div>',
            '<div class="progress"><div class="seg" style="width:' + (usedPct != null ? Math.min(100, usedPct) : 0) + '%;background:var(--accent)"></div></div>',
            '<div class="kv"><span class="muted">全组本周已用 / 剩余</span><span>' + (usedPct != null ? fmtPct(usedPct) + ' / ' + fmtPct(remPct) : '未采样') + '</span></div>',
            '<div class="kv"><span class="muted">请求数 / 缓存命中</span><span>' + p.usage.req + ' 次 / ' + fmtTok(p.usage.cr) + '</span></div>',
            selfEst != null
              ? '<div class="kv"><span class="muted">单机反推本机占比参考</span><span>' + fmtPct(selfEst) + '</span></div>'
              : '<div class="kv"><span class="muted">输入 / 输出 / 思考</span><span>' + fmtTok(p.usage.in) + ' / ' + fmtTok(p.usage.out) + ' / ' + fmtTok(p.usage.th) + '</span></div>'
          ].join('');
          container.appendChild(box);
        }

        document.getElementById('myTokenBox').textContent = ov.token;
        document.getElementById('tokenLen').textContent = ov.token.length + ' 字符';
      };

      const renderMerge = res => {
        state.lastMerge = res;
        const area = document.getElementById('mergeResultArea');
        area.classList.remove('hidden');
        const m = res.merged;
        const headline = document.getElementById('mergeHeadline');
        if (m.groupUsedPct != null) {
          headline.textContent = '已汇总 ' + m.memberCount + ' 位成员（' + m.poolLabel + ' · ' + m.metricLabel + '）：全组本周已用 ' + fmtPct(m.groupUsedPct) + '，剩余 ' + fmtPct(m.remainingPct) + '。';
        } else {
          headline.textContent = '已汇总 ' + m.memberCount + ' 位成员（' + m.poolLabel + '）：当前缺少剩余周额度%采样，可在上方手动填写剩余%以换算每人占周总额度%。';
        }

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
            '<td>' + mem.usage.req + '</td>'
          ].join('');
          tbody.appendChild(tr);
        });
      };

      const renderMonthly = (archives, monthly) => {
        state.archives = archives;
        state.monthly = monthly;

        const months = [...new Set(archives.map(a => a.month || a.weekKey.slice(0, 7)))].sort().reverse();
        const mSelect = document.getElementById('monthSelect');
        const prevVal = mSelect.value;
        mSelect.innerHTML = months.length
          ? months.map(m => '<option value="' + m + '">' + m + '</option>').join('')
          : '<option value="">暂无月份</option>';
        if (prevVal && months.includes(prevVal)) mSelect.value = prevVal;

        const sumBox = document.getElementById('monthlySummaryBox');
        if (!monthly || monthly.weekCount === 0) {
          sumBox.textContent = '暂无该月份的归档周报，可在“家庭合并”页计算后点击“归档本周记录”。';
        } else {
          sumBox.textContent = monthly.month + '（共 ' + monthly.weekCount + ' 周 · ' + monthly.poolLabel + ' · ' + monthly.metricLabel + '），累计统计消耗 ' + fmtTok(monthly.grandValue);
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
            '<td>' + mem.weeksParticipated + ' 周</td>'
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
          row.innerHTML = '<span>周期 ' + arc.weekKey + '（' + (arc.reports?.length || 0) + ' 位成员）</span>';
          const delBtn = document.createElement('button');
          delBtn.className = 'danger ghost';
          delBtn.textContent = '删除';
          delBtn.onclick = async () => {
            await api('/api/archives/' + encodeURIComponent(arc.id), { method: 'DELETE' });
            await loadArchives();
            toast('已删除归档');
          };
          row.appendChild(delBtn);
          listEl.appendChild(row);
        }
      };

      const loadOverview = async () => {
        const ov = await api('/api/overview');
        state.overview = ov;
        renderOverview();
      };

      const loadArchives = async () => {
        const month = document.getElementById('monthSelect').value || '';
        const poolKey = document.getElementById('monthPoolSelect').value || 'gemini';
        const data = await api('/api/archives?month=' + encodeURIComponent(month) + '&poolKey=' + encodeURIComponent(poolKey));
        renderMonthly(data.archives, data.monthly);
      };

      document.querySelectorAll('.tab').forEach(tab => {
        tab.onclick = () => {
          document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
          tab.classList.add('active');
          const key = tab.dataset.tab;
          ['mine', 'merge', 'monthly'].forEach(k => {
            document.getElementById('tab-' + k).classList.toggle('hidden', k !== key);
          });
          if (key === 'monthly') void loadArchives();
        };
      });

      document.getElementById('saveNameBtn').onclick = async () => {
        const memberName = document.getElementById('nameInput').value.trim();
        if (!memberName) return toast('昵称不能为空');
        await api('/api/settings', { method: 'POST', body: JSON.stringify({ memberName }) });
        await loadOverview();
        toast('昵称已更新');
      };

      document.getElementById('metricSelect').onchange = async e => {
        await api('/api/settings', { method: 'POST', body: JSON.stringify({ defaultMetric: e.target.value }) });
        await loadOverview();
        if (state.lastMerge) document.getElementById('runMergeBtn').click();
        if (!document.getElementById('tab-monthly').classList.contains('hidden')) await loadArchives();
      };

      document.getElementById('refreshBtn').onclick = async () => {
        await loadOverview();
        toast('已刷新本地统计');
      };

      document.getElementById('copyTokenBtn').onclick = () => {
        if (state.overview?.token) void copyText(state.overview.token);
      };

      document.getElementById('copyJsonBtn').onclick = () => {
        if (state.overview?.report) void copyText(JSON.stringify(state.overview.report, null, 2));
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
            body: JSON.stringify({ text, includeSelf, poolKey, metric, overrideRemainingFraction })
          });
          renderMerge(res);
          if (res.errors?.length) toast('合并完成（有 ' + res.errors.length + ' 条异常口令被跳过）');
        } catch (err) {
          toast(err.message);
        }
      };

      document.getElementById('copySummaryBtn').onclick = () => {
        if (state.lastMerge?.summaryText) void copyText(state.lastMerge.summaryText);
      };

      document.getElementById('saveArchiveBtn').onclick = async () => {
        if (!state.lastMerge?.reports?.length) return toast('请先执行合并');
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
        toast('本周合并记录已归档');
      };

      document.getElementById('monthSelect').onchange = () => void loadArchives();
      document.getElementById('monthPoolSelect').onchange = () => void loadArchives();
      document.getElementById('copyMonthlyBtn').onclick = () => {
        if (state.monthly?.summaryText) void copyText(state.monthly.summaryText);
      };

      void loadOverview().then(() => loadArchives());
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

  return {
    config,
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
        const merged = mergeFamilyReports({
          reports,
          metric: body.metric || config.defaultMetric,
          poolKey: body.poolKey || config.defaultPool,
          overrideRemainingFraction: body.overrideRemainingFraction ?? null
        });
        return sendJson(res, 200, {
          merged,
          reports,
          errors: extracted.errors,
          summaryText: formatGroupSummaryText(merged)
        });
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    }

    if (req.method === 'GET' && url.pathname === '/api/archives') {
      const archives = store.listArchives();
      const config = store.getConfig();
      const months = [...new Set(archives.map(a => a.month || a.weekKey.slice(0, 7)))].sort().reverse();
      const month = url.searchParams.get('month') || months[0] || '';
      const poolKey = url.searchParams.get('poolKey') || config.defaultPool;
      const monthly = aggregateMonthlyArchives(archives, {
        month,
        poolKey,
        metric: config.defaultMetric
      });
      return sendJson(res, 200, {
        archives,
        monthly: {
          ...monthly,
          summaryText: formatMonthlySummaryText(monthly)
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
