(() => {
  const version = globalThis.__AGY_FAMILY_QUOTA_VERSION || '0.1.0';
  if (globalThis.__agyFamilyQuota?.version === version) return;
  try {
    globalThis.__agyFamilyQuota?.dispose?.();
  } catch {}

  const COLORS = ['#38bdf8', '#34d399', '#fbbf24', '#f472b6', '#a78bfa', '#fb7185', '#2dd4bf', '#f97316'];
  const state = {
    overview: null,
    lastMerge: null,
    archives: [],
    monthly: null,
    activeTab: 'mine',
    open: false,
    loading: false,
    mergePoolKey: 'gemini',
    monthSelected: '',
    monthPoolKey: 'gemini'
  };

  let disposed = false;
  let seq = 0;
  const pending = new Map();

  // 宿主双向通信（通过 CDP Runtime.addBinding 实现，零跨域与 CSP 限制）
  globalThis.__agyFamilyQuotaReceive = (id, reply) => {
    const item = pending.get(id);
    if (!item) return;
    pending.delete(id);
    clearTimeout(item.timer);
    if (reply && reply.ok === false) {
      item.reject(new Error(reply.error || '请求失败'));
    } else {
      item.resolve(reply?.data ?? reply);
    }
  };

  function callHost(method, payload = {}) {
    if (disposed) return Promise.reject(new Error('已卸载'));
    const hostFn = globalThis.__agyFamilyQuotaHost;
    if (typeof hostFn !== 'function') {
      return Promise.reject(new Error('宿主通道未连接'));
    }
    return new Promise((resolve, reject) => {
      const id = ++seq;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`${method} 超时`));
      }, 10000);
      pending.set(id, { resolve, reject, timer });
      try {
        hostFn(JSON.stringify({ id, method, payload }));
      } catch (err) {
        pending.delete(id);
        clearTimeout(timer);
        reject(err);
      }
    });
  }

  function isDarkTheme() {
    const cls = document.body?.className || '';
    const htmlCls = document.documentElement?.className || '';
    if (/theme-dark|\bdark\b/i.test(cls) || /\bdark\b/i.test(htmlCls)) return true;
    if (/theme-light|\blight\b/i.test(cls)) return false;
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches || false;
  }

  function fmtTok(n) {
    const v = Number(n) || 0;
    if (v >= 1e9) return (v / 1e9).toFixed(2) + 'B';
    if (v >= 1e6) return (v / 1e6).toFixed(2) + 'M';
    if (v >= 1e3) return (v / 1e3).toFixed(1) + 'K';
    return String(Math.round(v));
  }

  function fmtPct(v, digits = 2) {
    if (v == null || !Number.isFinite(v)) return '--';
    return v.toFixed(digits) + '%';
  }

  function fmtCountdown(resetMs) {
    if (!Number.isFinite(resetMs)) return '未知周期';
    const diff = resetMs - Date.now();
    if (diff <= 0) return '本周期已到期';
    const d = Math.floor(diff / 86400000);
    const h = Math.floor((diff % 86400000) / 3600000);
    return `${d}天 ${h}小时后重置`;
  }

  function findToolbar() {
    const direct = document.querySelector('[data-testid="pane-titlebar-toolbar"]');
    if (direct) return direct;
    const more = document.querySelector('[data-testid="titlebar-more-actions"]');
    return more?.parentElement?.parentElement || null;
  }

  // 顶栏徽章宿主节点（Shadow DOM 隔离样式）
  const badgeMount = document.createElement('span');
  badgeMount.dataset.agyFamilyQuotaRoot = 'toolbar-badge';
  badgeMount.style.cssText = 'display:inline-flex;align-items:center;flex-shrink:0;margin-right:4px;-webkit-app-region:no-drag;app-region:no-drag;';
  const badgeShadow = badgeMount.attachShadow({ mode: 'open' });

  // 悬浮面板宿主节点（Shadow DOM 挂载到 body）
  const popoverMount = document.createElement('div');
  popoverMount.dataset.agyFamilyQuotaRoot = 'popover';
  popoverMount.style.cssText = 'position:fixed;inset:0;z-index:2147483000;pointer-events:none;display:none;';
  const popoverShadow = popoverMount.attachShadow({ mode: 'open' });

  badgeShadow.innerHTML = `
    <style>
      :host { display: inline-flex; align-items: center; }
      button {
        display: inline-flex; align-items: center; gap: 6px;
        height: 28px; padding: 0 8px; border-radius: 6px;
        border: 1px solid transparent; background: transparent;
        color: inherit; font-family: inherit; font-size: 12px; font-weight: 500;
        cursor: pointer; user-select: none; white-space: nowrap;
        -webkit-app-region: no-drag; app-region: no-drag;
        transition: background-color .15s, border-color .15s, color .15s;
      }
      button:hover { background: rgba(127, 127, 127, 0.12); }
      button.active { background: rgba(56, 189, 248, 0.14); border-color: rgba(56, 189, 248, 0.4); }
      .ring-wrap { width: 15px; height: 15px; display: inline-flex; align-items: center; justify-content: center; }
      .label { font-variant-numeric: tabular-nums; letter-spacing: -0.1px; }
      .tag { font-size: 10px; opacity: 0.72; }
    </style>
    <button type="button" id="badgeBtn" title="家庭周额度统计（点击打开面板）">
      <span class="ring-wrap">
        <svg width="15" height="15" viewBox="0 0 20 20">
          <circle cx="10" cy="10" r="7.5" fill="none" stroke="currentColor" stroke-opacity="0.22" stroke-width="2.4"></circle>
          <circle id="ringArc" cx="10" cy="10" r="7.5" fill="none" stroke="#0284c7" stroke-width="2.4"
            stroke-linecap="round" transform="rotate(-90 10 10)"
            stroke-dasharray="47.12" stroke-dashoffset="47.12"></circle>
        </svg>
      </span>
      <span class="label" id="badgeLabel">家庭周</span>
      <span class="tag" id="badgeTag"></span>
    </button>
  `;

  popoverShadow.innerHTML = `
    <style>
      :host {
        --bg: #ffffff;
        --bg-2: #f8fafc;
        --border: #e2e8f0;
        --text: #0f172a;
        --muted: #64748b;
        --accent: #0284c7;
        --accent-soft: rgba(2, 132, 199, 0.1);
        --bar-empty: #e2e8f0;
        --danger: #dc2626;
        --shadow: 0 18px 48px rgba(15, 23, 42, 0.18), 0 0 0 1px var(--border);
      }
      :host(.dark) {
        --bg: #161920;
        --bg-2: #1e232d;
        --border: #2c3340;
        --text: #eef1f6;
        --muted: #94a3b8;
        --accent: #38bdf8;
        --accent-soft: rgba(56, 189, 248, 0.14);
        --bar-empty: #2c3340;
        --danger: #f87171;
        --shadow: 0 18px 48px rgba(0, 0, 0, 0.55), 0 0 0 1px var(--border);
      }
      * { box-sizing: border-box; }
      .panel {
        position: fixed;
        width: 560px;
        max-width: calc(100vw - 24px);
        max-height: calc(100vh - 70px);
        overflow-y: auto;
        pointer-events: auto;
        background: var(--bg);
        color: var(--text);
        border-radius: 12px;
        box-shadow: var(--shadow);
        padding: 12px;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
        font-size: 12.5px;
        line-height: 1.45;
        display: flex;
        flex-direction: column;
        gap: 10px;
      }
      .row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
      .between { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
      .title { font-weight: 600; font-size: 13.5px; }
      .badge { font-size: 11px; padding: 1px 7px; border-radius: 999px; background: var(--accent-soft); color: var(--accent); font-weight: 500; }
      .muted { color: var(--muted); font-size: 11.5px; }
      input, select, textarea, button {
        font: inherit; color: var(--text); background: var(--bg-2);
        border: 1px solid var(--border); border-radius: 7px; padding: 4px 8px;
      }
      input:focus, select:focus, textarea:focus { outline: 1px solid var(--accent); border-color: var(--accent); }
      button { cursor: pointer; font-weight: 500; }
      button:hover { border-color: var(--accent); }
      button.primary { background: var(--accent); color: #fff; border-color: transparent; }
      button.ghost { background: transparent; }
      button.danger { color: var(--danger); }
      .tabs { display: flex; gap: 6px; }
      .tab {
        flex: 1; text-align: center; padding: 6px 8px; border-radius: 7px;
        border: 1px solid var(--border); background: var(--bg-2); color: var(--muted); cursor: pointer;
      }
      .tab.active { background: var(--accent-soft); color: var(--accent); border-color: var(--accent); font-weight: 600; }
      .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 8px; }
      .pool-card {
        background: var(--bg-2); border: 1px solid var(--border); border-radius: 8px;
        padding: 9px; display: flex; flex-direction: column; gap: 5px;
      }
      .big { font-size: 18px; font-weight: 700; font-variant-numeric: tabular-nums; }
      .progress { height: 9px; border-radius: 999px; background: var(--bar-empty); overflow: hidden; display: flex; width: 100%; }
      .seg { height: 100%; transition: width .2s ease; }
      .token-box {
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 11px; word-break: break-all; background: var(--bg-2);
        border: 1px dashed var(--border); border-radius: 7px; padding: 7px; max-height: 68px; overflow: auto;
      }
      textarea { width: 100%; min-height: 76px; resize: vertical; }
      .notice { padding: 7px 9px; border-radius: 7px; background: var(--accent-soft); font-size: 12px; }
      table { width: 100%; border-collapse: collapse; font-size: 12px; }
      th, td { text-align: left; padding: 6px 5px; border-bottom: 1px solid var(--border); }
      th { color: var(--muted); font-weight: 500; }
      .dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 5px; vertical-align: middle; }
      .hidden { display: none !important; }
      .toast {
        align-self: flex-end; font-size: 11.5px; color: var(--accent); min-height: 16px;
      }
    </style>
    <div class="panel" id="panel">
      <div class="between">
        <div class="row">
          <span class="title">家庭周额度统计</span>
          <span class="badge" id="weekBadge">加载中</span>
        </div>
        <div class="row">
          <input id="nameInput" type="text" placeholder="昵称" style="width:94px" />
          <button id="saveNameBtn">保存</button>
          <select id="metricSelect" title="统计口径">
            <option value="effective">有效 Token</option>
            <option value="total">总 Token</option>
            <option value="nonCache">非缓存</option>
          </select>
          <button id="refreshBtn" class="ghost">刷新</button>
          <button id="closeBtn" class="ghost" title="关闭">✕</button>
        </div>
      </div>

      <div class="tabs">
        <div class="tab active" data-tab="mine">我的本周</div>
        <div class="tab" data-tab="merge">家庭合并</div>
        <div class="tab" data-tab="monthly">历史月报</div>
      </div>

      <!-- 我的本周 -->
      <div id="tab-mine" style="display:flex;flex-direction:column;gap:8px">
        <div class="between">
          <span class="muted" id="sourceHint">正在读取本地会话…</span>
          <div class="row">
            <button id="copyTokenBtn" class="primary">复制本周口令发群</button>
            <button id="copyJsonBtn">复制 JSON</button>
          </div>
        </div>
        <div class="grid" id="minePools"></div>
        <div>
          <div class="between"><span class="muted">我的本周统计口令（仅含聚合数字，不含邮箱与对话内容）</span><span class="muted" id="tokenLen"></span></div>
          <div class="token-box" id="myTokenBox">生成中…</div>
        </div>
      </div>

      <!-- 家庭合并 -->
      <div id="tab-merge" class="hidden" style="display:flex;flex-direction:column;gap:8px">
        <span class="muted">把家庭微信群里包含多条 <code>AGYFQ1:...</code> 口令的整段聊天记录粘贴在下方：</span>
        <textarea id="pasteInput" placeholder="粘贴家庭成员发的 AGYFQ1:... 口令（支持聊天记录混排）"></textarea>
        <div class="row">
          <label class="row" style="gap:4px"><input type="checkbox" id="includeSelfChk" checked />含本机本周</label>
          <select id="mergePoolSelect">
            <option value="gemini">Gemini 周池</option>
            <option value="3p">Claude / GPT 周池</option>
            <option value="argon">Argon 周池</option>
            <option value="all">全部周池汇总</option>
          </select>
          <input id="overrideRemInput" type="number" min="0" max="100" step="0.1" placeholder="校准剩余%(可选)" style="width:120px" />
          <button id="runMergeBtn" class="primary">计算本周占比</button>
        </div>
        <div id="mergeResultArea" class="hidden" style="display:flex;flex-direction:column;gap:8px">
          <div class="notice" id="mergeHeadline"></div>
          <div class="progress" id="mergeStackedBar"></div>
          <table>
            <thead>
              <tr><th>成员</th><th>占本周总额度 %</th><th>占全组已用 %</th><th>消耗量</th><th>请求数</th></tr>
            </thead>
            <tbody id="mergeTbody"></tbody>
          </table>
          <div class="row">
            <button id="copySummaryBtn" class="primary">复制群聊播报</button>
            <button id="saveArchiveBtn">归档本周记录</button>
          </div>
        </div>
      </div>

      <!-- 历史月报 -->
      <div id="tab-monthly" class="hidden" style="display:flex;flex-direction:column;gap:8px">
        <div class="between">
          <span class="muted">按自然月累计已归档的家庭周报</span>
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
        <div class="notice" id="monthlySummaryBox">暂无归档记录</div>
        <table>
          <thead>
            <tr><th>成员</th><th>占当月总消耗 %</th><th>周均占周额度 %</th><th>累计消耗量</th><th>周数</th></tr>
          </thead>
          <tbody id="monthlyTbody"></tbody>
        </table>
        <div id="archiveList"></div>
      </div>

      <div class="toast" id="toast"></div>
    </div>
  `;

  const $ = id => popoverShadow.getElementById(id);
  const badgeBtn = badgeShadow.getElementById('badgeBtn');
  const ringArc = badgeShadow.getElementById('ringArc');
  const badgeLabel = badgeShadow.getElementById('badgeLabel');
  const badgeTag = badgeShadow.getElementById('badgeTag');

  function showToast(msg) {
    const el = $('toast');
    el.textContent = msg;
    setTimeout(() => {
      if (el.textContent === msg) el.textContent = '';
    }, 2200);
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      showToast('已复制到剪贴板');
    } catch {
      showToast('复制失败，请手动选中复制');
    }
  }

  function updateBadgeUI() {
    const ov = state.overview;
    if (!ov?.report) return;
    const pools = ov.report.detailedPools || [];
    const gemini = pools.find(p => p.key === 'gemini') || pools[0];
    const usedPct = gemini?.groupUsedPct;
    const remPct = gemini?.remainingPct;
    const selfEst = gemini?.selfEstimate?.estimatedSelfWeeklyPct;
    const circumference = 2 * Math.PI * 7.5;

    // 环上高亮显示已用占比（有本机估算则展示，否则展示全组周池已用%）
    const displayPct = selfEst != null ? selfEst : usedPct;
    const ratio = displayPct != null ? Math.max(0, Math.min(1, displayPct / 100)) : 0;
    ringArc.setAttribute('stroke-dashoffset', (circumference * (1 - ratio)).toFixed(2));
    const dark = isDarkTheme();
    const toneColor = displayPct == null
      ? (dark ? '#38bdf8' : '#0284c7')
      : displayPct >= 85
        ? '#ef4444'
        : displayPct >= 60
          ? '#f59e0b'
          : (dark ? '#38bdf8' : '#0284c7');
    ringArc.setAttribute('stroke', toneColor);

    if (displayPct != null) {
      badgeLabel.textContent = `${displayPct.toFixed(1)}%`;
      badgeTag.textContent = selfEst != null ? '本机·周' : '全组·周';
    } else {
      badgeLabel.textContent = fmtTok(gemini?.usage?.selectedTokens || 0);
      badgeTag.textContent = '周';
    }

    const tipLines = [
      `家庭周额度（周期 ${ov.report.weekKey}）`,
      ...pools.map(p => `${p.label}：已用 ${fmtPct(p.groupUsedPct)}（剩余 ${fmtPct(p.remainingPct)}）| 本机 ${fmtTok(p.usage.selectedTokens)}`),
      '点击打开家庭统计与群聊合并面板'
    ];
    badgeBtn.title = tipLines.join('\n');
  }

  function renderOverview() {
    const ov = state.overview;
    if (!ov) return;
    $('weekBadge').textContent = `周期 ${ov.report.weekKey}`;
    $('nameInput').value = ov.config.memberName || '';
    $('metricSelect').value = ov.config.defaultMetric || 'effective';
    $('sourceHint').textContent = `会话 ${ov.stats.conversationCount} 个 · 请求 ${ov.stats.requestCount} 条 · ${ov.report.powertoolsAvailable ? '已同步周额度采样' : '未连接 powertools 采样'}`;

    const boxWrap = $('minePools');
    boxWrap.innerHTML = '';
    for (const p of ov.report.detailedPools) {
      const card = document.createElement('div');
      card.className = 'pool-card';
      const usedPct = p.groupUsedPct;
      const selfEst = p.selfEstimate?.estimatedSelfWeeklyPct;
      card.innerHTML = [
        `<div class="between"><strong>${p.label}</strong><span class="muted">${fmtCountdown(p.resetTimeMs)}</span></div>`,
        `<div class="big">${fmtTok(p.usage.selectedTokens)}</div>`,
        `<div class="progress"><div class="seg" style="width:${usedPct != null ? Math.min(100, usedPct) : 0}%;background:var(--accent)"></div></div>`,
        `<div class="between"><span class="muted">全组本周已用 / 剩余</span><span>${usedPct != null ? `${fmtPct(usedPct)} / ${fmtPct(p.remainingPct)}` : '未采样'}</span></div>`,
        selfEst != null
          ? `<div class="between"><span class="muted">单机估算本机占周总额度</span><span><strong>${fmtPct(selfEst)}</strong></span></div>`
          : `<div class="between"><span class="muted">请求 / 缓存读取</span><span>${p.usage.req} 次 / ${fmtTok(p.usage.cr)}</span></div>`
      ].join('');
      boxWrap.appendChild(card);
    }

    $('myTokenBox').textContent = ov.token;
    $('tokenLen').textContent = `${ov.token.length} 字符`;
    updateBadgeUI();
  }

  function renderMerge(res) {
    state.lastMerge = res;
    const area = $('mergeResultArea');
    area.classList.remove('hidden');
    const m = res.merged;
    $('mergeHeadline').textContent = m.groupUsedPct != null
      ? `已汇总 ${m.memberCount} 位成员（${m.poolLabel}）：全组本周已用 ${fmtPct(m.groupUsedPct)}，剩余 ${fmtPct(m.remainingPct)}。`
      : `已汇总 ${m.memberCount} 位成员（${m.poolLabel}）：缺少剩余周额度%，可在上方手动输入剩余%换算。`;

    const bar = $('mergeStackedBar');
    bar.innerHTML = '';
    m.members.forEach((mem, idx) => {
      const w = mem.shareOfWeeklyQuotaPct != null ? mem.shareOfWeeklyQuotaPct : mem.shareOfGroupPct;
      const seg = document.createElement('div');
      seg.className = 'seg';
      seg.style.width = `${Math.max(0, w)}%`;
      seg.style.background = COLORS[idx % COLORS.length];
      seg.title = `${mem.memberName}: ${fmtPct(w)}`;
      bar.appendChild(seg);
    });

    const tbody = $('mergeTbody');
    tbody.innerHTML = '';
    m.members.forEach((mem, idx) => {
      const tr = document.createElement('tr');
      tr.innerHTML = [
        `<td><span class="dot" style="background:${COLORS[idx % COLORS.length]}"></span>${mem.memberName}</td>`,
        `<td><strong>${fmtPct(mem.shareOfWeeklyQuotaPct)}</strong></td>`,
        `<td>${fmtPct(mem.shareOfGroupPct)}</td>`,
        `<td>${fmtTok(mem.value)}</td>`,
        `<td>${mem.usage.req}</td>`
      ].join('');
      tbody.appendChild(tr);
    });
  }

  function renderMonthly(data) {
    state.archives = data.archives || [];
    state.monthly = data.monthly || null;
    const months = [...new Set(state.archives.map(a => a.month || a.weekKey.slice(0, 7)))].sort().reverse();
    const mSel = $('monthSelect');
    const prev = mSel.value;
    mSel.innerHTML = months.length
      ? months.map(m => `<option value="${m}">${m}</option>`).join('')
      : '<option value="">暂无月份</option>';
    if (prev && months.includes(prev)) mSel.value = prev;

    const mon = state.monthly;
    $('monthlySummaryBox').textContent = (!mon || mon.weekCount === 0)
      ? '暂无该月归档周报，在“家庭合并”页计算后点“归档本周记录”即可累计。'
      : `${mon.month}（共 ${mon.weekCount} 周 · ${mon.poolLabel} · ${mon.metricLabel}），累计统计 ${fmtTok(mon.grandValue)}`;

    const tbody = $('monthlyTbody');
    tbody.innerHTML = '';
    for (const mem of (mon?.members || [])) {
      const tr = document.createElement('tr');
      tr.innerHTML = [
        `<td>${mem.memberName}</td>`,
        `<td><strong>${fmtPct(mem.shareOfMonthGroupPct)}</strong></td>`,
        `<td>${fmtPct(mem.avgWeeklyQuotaPct)}</td>`,
        `<td>${fmtTok(mem.totalValue)}</td>`,
        `<td>${mem.weeksParticipated} 周</td>`
      ].join('');
      tbody.appendChild(tr);
    }

    const listEl = $('archiveList');
    listEl.innerHTML = '';
    for (const arc of state.archives) {
      const row = document.createElement('div');
      row.className = 'between';
      row.style.padding = '4px 0';
      row.style.borderBottom = '1px solid var(--border)';
      row.innerHTML = `<span>周期 ${arc.weekKey}（${arc.reports?.length || 0} 位成员）</span>`;
      const del = document.createElement('button');
      del.className = 'danger ghost';
      del.textContent = '删除';
      del.onclick = async () => {
        await callHost('archives.delete', { id: arc.id });
        await loadArchives();
        showToast('已删除归档');
      };
      row.appendChild(del);
      listEl.appendChild(row);
    }
  }

  async function refreshOverview() {
    if (state.loading) return;
    state.loading = true;
    try {
      state.overview = await callHost('overview', {});
      renderOverview();
    } catch {
      // 忽略静默轮询失败
    } finally {
      state.loading = false;
    }
  }

  async function loadArchives() {
    const data = await callHost('archives.list', {
      month: $('monthSelect').value || '',
      poolKey: $('monthPoolSelect').value || 'gemini'
    });
    renderMonthly(data);
  }

  function positionPopover() {
    popoverShadow.host.classList.toggle('dark', isDarkTheme());
    const panel = $('panel');
    const r = badgeMount.getBoundingClientRect();
    const panelW = Math.min(560, window.innerWidth - 24);
    const left = Math.max(12, Math.min(r.left, window.innerWidth - panelW - 12));
    const top = Math.max(44, r.bottom + 8);
    panel.style.left = `${Math.round(left)}px`;
    panel.style.top = `${Math.round(top)}px`;
  }

  function setOpen(nextOpen) {
    state.open = nextOpen;
    badgeBtn.classList.toggle('active', nextOpen);
    popoverMount.style.display = nextOpen ? 'block' : 'none';
    if (nextOpen) {
      if (!popoverMount.isConnected && document.body) document.body.appendChild(popoverMount);
      positionPopover();
      void refreshOverview();
      if (state.activeTab === 'monthly') void loadArchives();
    }
  }

  badgeBtn.addEventListener('click', e => {
    e.stopPropagation();
    setOpen(!state.open);
  });

  $('closeBtn').addEventListener('click', () => setOpen(false));

  popoverShadow.querySelectorAll('.tab').forEach(tab => {
    tab.addEventListener('click', () => {
      const key = tab.dataset.tab;
      state.activeTab = key;
      popoverShadow.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t === tab));
      ['mine', 'merge', 'monthly'].forEach(k => {
        $(`tab-${k}`).classList.toggle('hidden', k !== key);
      });
      if (key === 'monthly') void loadArchives();
    });
  });

  $('saveNameBtn').addEventListener('click', async () => {
    const memberName = $('nameInput').value.trim();
    if (!memberName) return showToast('昵称不能为空');
    await callHost('settings.update', { memberName });
    await refreshOverview();
    showToast('昵称已更新');
  });

  $('metricSelect').addEventListener('change', async e => {
    await callHost('settings.update', { defaultMetric: e.target.value });
    await refreshOverview();
    if (state.lastMerge) $('runMergeBtn').click();
    if (state.activeTab === 'monthly') await loadArchives();
  });

  $('refreshBtn').addEventListener('click', async () => {
    await refreshOverview();
    showToast('已刷新');
  });

  $('copyTokenBtn').addEventListener('click', () => {
    if (state.overview?.token) void copyText(state.overview.token);
  });

  $('copyJsonBtn').addEventListener('click', () => {
    if (state.overview?.report) void copyText(JSON.stringify(state.overview.report, null, 2));
  });

  $('runMergeBtn').addEventListener('click', async () => {
    const remRaw = $('overrideRemInput').value.trim();
    const overrideRemainingFraction = remRaw === '' ? null : Math.max(0, Math.min(1, Number(remRaw) / 100));
    try {
      const res = await callHost('merge', {
        text: $('pasteInput').value,
        includeSelf: $('includeSelfChk').checked,
        poolKey: $('mergePoolSelect').value,
        metric: $('metricSelect').value,
        overrideRemainingFraction
      });
      renderMerge(res);
      if (res.errors?.length) showToast(`合并完成（跳过 ${res.errors.length} 条异常口令）`);
    } catch (err) {
      showToast(err.message);
    }
  });

  $('copySummaryBtn').addEventListener('click', () => {
    if (state.lastMerge?.summaryText) void copyText(state.lastMerge.summaryText);
  });

  $('saveArchiveBtn').addEventListener('click', async () => {
    if (!state.lastMerge?.reports?.length) return showToast('请先执行合并');
    await callHost('archives.save', {
      weekKey: state.lastMerge.merged.weekKey,
      poolKey: state.lastMerge.merged.poolKey,
      overrideRemainingFraction: state.lastMerge.merged.remainingSource === 'manual'
        ? state.lastMerge.merged.remainingFraction
        : null,
      reports: state.lastMerge.reports
    });
    showToast('已归档本周记录');
  });

  $('monthSelect').addEventListener('change', () => void loadArchives());
  $('monthPoolSelect').addEventListener('change', () => void loadArchives());
  $('copyMonthlyBtn').addEventListener('click', () => {
    if (state.monthly?.summaryText) void copyText(state.monthly.summaryText);
  });

  const onDocClick = e => {
    if (!state.open) return;
    const path = e.composedPath?.() || [];
    if (!path.includes(badgeMount) && !path.includes(popoverMount)) {
      setOpen(false);
    }
  };
  const onKeyDown = e => {
    if (e.key === 'Escape' && state.open) setOpen(false);
  };
  const onResize = () => {
    if (state.open) positionPopover();
  };
  const onFocus = () => {
    void refreshOverview();
  };

  document.addEventListener('click', onDocClick, true);
  document.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('resize', onResize);
  window.addEventListener('focus', onFocus);

  function ensureMounted() {
    if (disposed) return;
    const toolbar = findToolbar();
    if (toolbar && toolbar.firstChild !== badgeMount) {
      toolbar.insertBefore(badgeMount, toolbar.firstChild);
    }
    if (document.body && !popoverMount.isConnected) {
      document.body.appendChild(popoverMount);
    }
  }

  const observer = new MutationObserver(() => ensureMounted());
  if (document.documentElement) {
    observer.observe(document.documentElement, { childList: true, subtree: true });
  }
  ensureMounted();
  void refreshOverview();
  const pollTimer = setInterval(() => void refreshOverview(), 30000);

  globalThis.__agyFamilyQuota = {
    version,
    dispose() {
      disposed = true;
      clearInterval(pollTimer);
      observer.disconnect();
      document.removeEventListener('click', onDocClick, true);
      document.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('focus', onFocus);
      for (const item of pending.values()) {
        clearTimeout(item.timer);
      }
      pending.clear();
      badgeMount.remove();
      popoverMount.remove();
      delete globalThis.__agyFamilyQuota;
    }
  };
})();
