(() => {
  const version = globalThis.__AGY_FAMILY_QUOTA_VERSION || '0.3.0';
  if (globalThis.__agyFamilyQuota?.version === version) return;
  try {
    globalThis.__agyFamilyQuota?.dispose?.();
  } catch {}

  const COLORS = ['#38bdf8', '#34d399', '#fbbf24', '#f472b6', '#a78bfa', '#fb7185', '#2dd4bf', '#f97316'];
  const POOL_NAMES = {
    'zh-CN': { gemini: 'Gemini 周池', '3p': 'Claude / GPT 周池', argon: 'Argon 周池', other: '其他模型', all: '全部周池汇总' },
    en: { gemini: 'Gemini Weekly', '3p': 'Claude / GPT Weekly', argon: 'Argon Weekly', other: 'Other Models', all: 'All Weekly Pools' }
  };
  const COPY = {
    'zh-CN': {
      title: '家庭周额度统计',
      loading: '加载中',
      weekPrefix: '周期 ',
      namePh: '昵称',
      save: '保存',
      langBtn: 'EN',
      langTitle: 'Switch to English',
      metricEff: '有效 Token',
      metricTotal: '总 Token',
      metricNonCache: '非缓存',
      refresh: '刷新',
      close: '关闭',
      tabMine: '我的本周',
      tabMerge: '家庭共享',
      tabMonthly: '历史月报',
      copyToken: '复制本周口令发群',
      copyJson: '复制 JSON',
      tokenLabel: '我的本周统计口令（仅含聚合数字，不含邮箱与对话内容）',
      chars: ' 字符',
      syncBoxDesc: '零账号端到端加密互看：一方点「创建家庭」生成绑定码，家人粘贴即可实时互看；仅在使用产生新消耗时按设定间隔同步，不用时不发请求。',
      syncCreateBtn: '创建家庭并生成绑定码',
      syncJoinPh: '粘贴家人发来的 FGR1:... 绑定码',
      syncJoinBtn: '加入家庭',
      syncIntervalLabel: '活跃同步间隔(分)',
      syncSaveInterval: '保存间隔',
      syncNowBtn: '立即同步',
      syncCopyBindBtn: '复制家庭绑定码',
      syncLeaveBtn: '退出家庭',
      syncBoundFmt: (cnt, masked, timeStr) => `已绑定家庭（${masked} · ${cnt} 位成员 · 上次同步 ${timeStr}）`,
      syncPrivacyNote: '提示：仅将绑定码分享给信任家人，上传内容已在本地端到端加密。',
      syncCreatedMsg: '已创建家庭并自动复制绑定码，快发给家人吧',
      syncJoinedMsg: '已加入家庭并完成首次同步',
      syncDoneMsg: (pushed, pulled) => `同步完成（${pushed ? '已上传本机最新消耗' : '无新变化'}，拉取 ${pulled} 条记录）`,
      syncLeftMsg: '已退出当前家庭组',
      syncIntervalSaved: '已更新活跃同步间隔',
      syncNeedBindCode: '请先粘贴 FGR1:... 家庭绑定码',
      neverSynced: '尚未同步',
      offlineSummaryTitle: '离线口令手动合并（无需联网 / 兼容 FQ2 与 AGYFQ1）',
      mergeTip: '把家庭微信群里包含多条 FQ2:... 口令的整段聊天记录粘贴在下方：',
      pastePh: '粘贴家庭成员发的 FQ2:...（或 AGYFQ1:...）口令，支持聊天记录混排',
      includeSelf: '含本机本周',
      overridePh: '校准剩余%(可选)',
      runMerge: '计算本周占比',
      thMember: '成员',
      thWeeklyPct: '占本周总额度 %',
      thGroupPct: '占全组已用 %',
      thUsage: '消耗量',
      thUpdated: '更新',
      copySummary: '复制群聊播报',
      saveArchive: '归档本周记录',
      monthlyTip: '按自然月累计已归档的家庭周报',
      copyMonthly: '复制月报',
      noMonth: '暂无月份',
      noArchive: '暂无该月归档周报，在“家庭共享”页计算后点“归档本周记录”即可累计。',
      thMonthPct: '占当月总消耗 %',
      thAvgWeeklyPct: '周均占周额度 %',
      thCumUsage: '累计消耗量',
      thWeeks: '周数',
      deleteBtn: '删除',
      badgeDefault: '家庭周',
      badgeTagSelf: '本机·周',
      badgeTagGroup: '全组·周',
      badgeTagShort: '周',
      tipFooter: '点击打开家庭统计与实时共享面板',
      unknownCycle: '未知周期',
      expiredCycle: '本周期已到期',
      countdown: (d, h) => `${d}天 ${h}小时后重置`,
      sourceFmt: (c, r, pt) => `会话 ${c} 个 · 请求 ${r} 条 · ${pt ? '已同步周额度采样' : '未连接 powertools 采样'}`,
      groupUsedRem: '全组本周已用 / 剩余',
      unsampled: '未采样',
      selfEst: '单机估算本机占周总额度',
      reqCache: '请求 / 缓存读取',
      reqUnit: ' 次',
      mergeHeadOk: (cnt, pool, used, rem) => `已汇总 ${cnt} 位成员（${pool}）：全组本周已用 ${used}，剩余 ${rem}。`,
      mergeHeadNoRem: (cnt, pool) => `已汇总 ${cnt} 位成员（${pool}）：缺少剩余周额度%，可在上方手动输入剩余%换算。`,
      monthSummaryFmt: (m, w, p, met, val) => `${m}（共 ${w} 周 · ${p} · ${met}），累计统计 ${val}`,
      arcRowFmt: (w, cnt) => `周期 ${w}（${cnt} 位成员）`,
      weekUnit: ' 周',
      copied: '已复制到剪贴板',
      copyFail: '复制失败，请手动选中复制',
      nameEmpty: '昵称不能为空',
      nameSaved: '昵称已更新',
      refreshed: '已刷新',
      deleted: '已删除归档',
      needMerge: '请先同步或执行合并',
      archived: '已归档本周记录',
      mergeSkip: n => `合并完成（跳过 ${n} 条异常口令）`,
      badgeTitleHead: wk => `家庭周额度（周期 ${wk}）`,
      badgeTitleLine: (lbl, used, rem, tok) => `${lbl}：已用 ${used}（剩余 ${rem}）| 本机 ${tok}`
    },
    en: {
      title: 'Family Weekly Quota',
      loading: 'Loading',
      weekPrefix: 'Cycle ',
      namePh: 'Nickname',
      save: 'Save',
      langBtn: '中文',
      langTitle: '切换为简体中文',
      metricEff: 'Effective Tokens',
      metricTotal: 'Total Tokens',
      metricNonCache: 'Non-Cache',
      refresh: 'Refresh',
      close: 'Close',
      tabMine: 'My Week',
      tabMerge: 'Family Sync',
      tabMonthly: 'Monthly',
      copyToken: 'Copy Weekly Token',
      copyJson: 'Copy JSON',
      tokenLabel: 'My weekly share token (aggregated counts only, no emails or chats)',
      chars: ' chars',
      syncBoxDesc: 'Account-free E2E encrypted sync: one member creates a bind code, others paste it to view live shares. Only syncs during active usage at your chosen interval.',
      syncCreateBtn: 'Create Family & Bind Code',
      syncJoinPh: 'Paste FGR1:... bind code from family',
      syncJoinBtn: 'Join Family',
      syncIntervalLabel: 'Active Interval(m)',
      syncSaveInterval: 'Save',
      syncNowBtn: 'Sync Now',
      syncCopyBindBtn: 'Copy Bind Code',
      syncLeaveBtn: 'Leave',
      syncBoundFmt: (cnt, masked, timeStr) => `Bound (${masked} · ${cnt} members · Last ${timeStr})`,
      syncPrivacyNote: 'Tip: Share bind code only with trusted family. Payloads are E2E encrypted locally.',
      syncCreatedMsg: 'Family created & bind code copied!',
      syncJoinedMsg: 'Joined family and synced!',
      syncDoneMsg: (pushed, pulled) => `Synced (${pushed ? 'uploaded local' : 'no local delta'}, pulled ${pulled})`,
      syncLeftMsg: 'Left family group',
      syncIntervalSaved: 'Sync interval updated',
      syncNeedBindCode: 'Please paste a FGR1:... bind code first',
      neverSynced: 'Never',
      offlineSummaryTitle: 'Manual Offline Token Merge (FQ2 / AGYFQ1)',
      mergeTip: 'Paste group chat messages containing FQ2:... tokens below:',
      pastePh: 'Paste FQ2:... (or AGYFQ1:...) tokens from your family group chat',
      includeSelf: 'Include mine',
      overridePh: 'Left % (optional)',
      runMerge: 'Calculate Share',
      thMember: 'Member',
      thWeeklyPct: 'Weekly Quota %',
      thGroupPct: 'Group Share %',
      thUsage: 'Usage',
      thUpdated: 'Updated',
      copySummary: 'Copy Chat Summary',
      saveArchive: 'Archive Week',
      monthlyTip: 'Monthly rollup from archived weekly reports',
      copyMonthly: 'Copy Monthly',
      noMonth: 'No months',
      noArchive: 'No archived weeks yet. Merge/sync a week and click "Archive Week".',
      thMonthPct: 'Month Share %',
      thAvgWeeklyPct: 'Avg Weekly %',
      thCumUsage: 'Total Usage',
      thWeeks: 'Weeks',
      deleteBtn: 'Delete',
      badgeDefault: 'Family',
      badgeTagSelf: 'Me·7d',
      badgeTagGroup: 'Grp·7d',
      badgeTagShort: '7d',
      tipFooter: 'Click to open family quota & live sync panel',
      unknownCycle: 'Unknown cycle',
      expiredCycle: 'Cycle expired',
      countdown: (d, h) => `${d}d ${h}h left`,
      sourceFmt: (c, r, pt) => `${c} chats · ${r} reqs · ${pt ? 'powertools synced' : 'no powertools samples'}`,
      groupUsedRem: 'Group Used / Left',
      unsampled: 'Unsampled',
      selfEst: 'Est. Self Share of Weekly',
      reqCache: 'Reqs / Cache Read',
      reqUnit: '',
      mergeHeadOk: (cnt, pool, used, rem) => `Merged ${cnt} members (${pool}): Group used ${used}, left ${rem}.`,
      mergeHeadNoRem: (cnt, pool) => `Merged ${cnt} members (${pool}): Missing remaining %, enter Left % above to compute quota share.`,
      monthSummaryFmt: (m, w, p, met, val) => `${m} (${w} wks · ${p} · ${met}), Total ${val}`,
      arcRowFmt: (w, cnt) => `Cycle ${w} (${cnt} members)`,
      weekUnit: ' wks',
      copied: 'Copied to clipboard',
      copyFail: 'Copy failed, please copy manually',
      nameEmpty: 'Nickname cannot be empty',
      nameSaved: 'Nickname updated',
      refreshed: 'Refreshed',
      deleted: 'Archive deleted',
      needMerge: 'Sync or merge first',
      archived: 'Week archived',
      mergeSkip: n => `Merged (${n} invalid tokens skipped)`,
      badgeTitleHead: wk => `Family Weekly Quota (${wk})`,
      badgeTitleLine: (lbl, used, rem, tok) => `${lbl}: Used ${used} (Left ${rem}) | Mine ${tok}`
    }
  };

  const state = {
    overview: null,
    syncData: null,
    lastMerge: null,
    archives: [],
    monthly: null,
    activeTab: 'mine',
    open: false,
    loading: false,
    lang: 'zh-CN'
  };

  let disposed = false;
  let seq = 0;
  const pending = new Map();

  const t = () => COPY[state.lang] || COPY['zh-CN'];
  const poolName = key => (POOL_NAMES[state.lang] || POOL_NAMES['zh-CN'])[key] || key;

  globalThis.__agyFamilyQuotaReceive = (id, reply) => {
    const item = pending.get(id);
    if (!item) return;
    pending.delete(id);
    clearTimeout(item.timer);
    if (reply && reply.ok === false) {
      item.reject(new Error(reply.error || 'Error'));
    } else {
      item.resolve(reply?.data ?? reply);
    }
  };

  function callHost(method, payload = {}) {
    if (disposed) return Promise.reject(new Error('Disposed'));
    const hostFn = globalThis.__agyFamilyQuotaHost;
    if (typeof hostFn !== 'function') {
      return Promise.reject(new Error('Host disconnected'));
    }
    return new Promise((resolve, reject) => {
      const id = ++seq;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`${method} timeout`));
      }, 12000);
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

  function fmtTimeShort(ms) {
    if (!ms) return t().neverSynced;
    const d = new Date(ms);
    return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  function fmtCountdown(resetMs) {
    const c = t();
    if (!Number.isFinite(resetMs)) return c.unknownCycle;
    const diff = resetMs - Date.now();
    if (diff <= 0) return c.expiredCycle;
    const d = Math.floor(diff / 86400000);
    const h = Math.floor((diff % 86400000) / 3600000);
    return c.countdown(d, h);
  }

  function findToolbar() {
    const direct = document.querySelector('[data-testid="pane-titlebar-toolbar"]');
    if (direct) return direct;
    const more = document.querySelector('[data-testid="titlebar-more-actions"]');
    return more?.parentElement?.parentElement || null;
  }

  const badgeMount = document.createElement('span');
  badgeMount.dataset.agyFamilyQuotaRoot = 'toolbar-badge';
  badgeMount.style.cssText = 'display:inline-flex;align-items:center;flex-shrink:0;margin-right:4px;-webkit-app-region:no-drag;app-region:no-drag;';
  const badgeShadow = badgeMount.attachShadow({ mode: 'open' });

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
    <button type="button" id="badgeBtn" title="家庭周额度统计">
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
        width: 590px;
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
      .pool-card, .sync-box {
        background: var(--bg-2); border: 1px solid var(--border); border-radius: 8px;
        padding: 9px; display: flex; flex-direction: column; gap: 6px;
      }
      .big { font-size: 18px; font-weight: 700; font-variant-numeric: tabular-nums; }
      .progress { height: 9px; border-radius: 999px; background: var(--bar-empty); overflow: hidden; display: flex; width: 100%; }
      .seg { height: 100%; transition: width .2s ease; }
      .token-box {
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 11px; word-break: break-all; background: var(--bg-2);
        border: 1px dashed var(--border); border-radius: 7px; padding: 7px; max-height: 68px; overflow: auto;
      }
      textarea { width: 100%; min-height: 68px; resize: vertical; }
      .notice { padding: 7px 9px; border-radius: 7px; background: var(--accent-soft); font-size: 12px; }
      table { width: 100%; border-collapse: collapse; font-size: 12px; }
      th, td { text-align: left; padding: 6px 5px; border-bottom: 1px solid var(--border); }
      th { color: var(--muted); font-weight: 500; }
      .dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 5px; vertical-align: middle; }
      .hidden { display: none !important; }
      .toast { align-self: flex-end; font-size: 11.5px; color: var(--accent); min-height: 16px; }
      details { border: 1px solid var(--border); border-radius: 8px; padding: 7px 9px; }
      summary { cursor: pointer; font-weight: 500; color: var(--muted); font-size: 12px; }
    </style>
    <div class="panel" id="panel">
      <div class="between">
        <div class="row">
          <span class="title" id="panelTitle">家庭周额度统计</span>
          <span class="badge" id="weekBadge">加载中</span>
        </div>
        <div class="row">
          <input id="nameInput" type="text" placeholder="昵称" style="width:90px" />
          <button id="saveNameBtn">保存</button>
          <select id="metricSelect">
            <option value="effective" id="optEff">有效 Token</option>
            <option value="total" id="optTotal">总 Token</option>
            <option value="nonCache" id="optNonCache">非缓存</option>
          </select>
          <button id="langBtn" class="ghost">EN</button>
          <button id="refreshBtn" class="ghost">刷新</button>
          <button id="closeBtn" class="ghost">✕</button>
        </div>
      </div>

      <div class="tabs">
        <div class="tab active" data-tab="mine" id="tabBtnMine">我的本周</div>
        <div class="tab" data-tab="merge" id="tabBtnMerge">家庭共享</div>
        <div class="tab" data-tab="monthly" id="tabBtnMonthly">历史月报</div>
      </div>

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
          <div class="between"><span class="muted" id="tokenLabel"></span><span class="muted" id="tokenLen"></span></div>
          <div class="token-box" id="myTokenBox">...</div>
        </div>
      </div>

      <div id="tab-merge" class="hidden" style="display:flex;flex-direction:column;gap:8px">
        <!-- 零账号端到端加密同步区 -->
        <div class="sync-box">
          <div id="syncUnboundArea" style="display:flex;flex-direction:column;gap:7px">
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

          <div id="syncBoundArea" class="hidden" style="display:flex;flex-direction:column;gap:7px">
            <div class="between">
              <span id="syncStatusText" style="font-weight:500"></span>
              <div class="row">
                <span class="muted" id="syncIntervalLabel2">活跃同步间隔(分)</span>
                <input id="syncIntervalInput2" type="number" min="1" max="1440" value="15" style="width:68px" />
                <button id="syncSaveIntervalBtn">保存间隔</button>
              </div>
            </div>
            <div class="between">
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
          <input id="overrideRemInput" type="number" min="0" max="100" step="0.1" style="width:130px" />
        </div>

        <div id="mergeResultArea" class="hidden" style="display:flex;flex-direction:column;gap:8px">
          <div class="notice" id="mergeHeadline"></div>
          <div class="progress" id="mergeStackedBar"></div>
          <table>
            <thead>
              <tr><th id="thMember">成员</th><th id="thWeeklyPct">占本周总额度 %</th><th id="thGroupPct">占全组已用 %</th><th id="thUsage">消耗量</th><th id="thUpdated">更新</th></tr>
            </thead>
            <tbody id="mergeTbody"></tbody>
          </table>
          <div class="row">
            <button id="copySummaryBtn" class="primary">复制群聊播报</button>
            <button id="saveArchiveBtn">归档本周记录</button>
          </div>
        </div>

        <details>
          <summary id="offlineSummaryTitle">离线口令手动合并（无需联网 / 兼容 FQ2 与 AGYFQ1）</summary>
          <div style="display:flex;flex-direction:column;gap:6px;margin-top:8px">
            <span class="muted" id="mergeTip"></span>
            <textarea id="pasteInput"></textarea>
            <div class="row">
              <label class="row" style="gap:4px"><input type="checkbox" id="includeSelfChk" checked /><span id="includeSelfLabel">含本机本周</span></label>
              <button id="runMergeBtn" class="primary">计算本周占比</button>
            </div>
          </div>
        </details>
      </div>

      <div id="tab-monthly" class="hidden" style="display:flex;flex-direction:column;gap:8px">
        <div class="between">
          <span class="muted" id="monthlyTip"></span>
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
        <div class="notice" id="monthlySummaryBox"></div>
        <table>
          <thead>
            <tr><th id="thMName">成员</th><th id="thMonthPct">占当月总消耗 %</th><th id="thAvgWeeklyPct">周均占周额度 %</th><th id="thCumUsage">累计消耗量</th><th id="thWeeks">周数</th></tr>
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

  function applyStaticCopy() {
    const c = t();
    $('panelTitle').textContent = c.title;
    $('nameInput').placeholder = c.namePh;
    $('saveNameBtn').textContent = c.save;
    $('optEff').textContent = c.metricEff;
    $('optTotal').textContent = c.metricTotal;
    $('optNonCache').textContent = c.metricNonCache;
    $('langBtn').textContent = c.langBtn;
    $('langBtn').title = c.langTitle;
    $('refreshBtn').textContent = c.refresh;
    $('closeBtn').title = c.close;
    $('tabBtnMine').textContent = c.tabMine;
    $('tabBtnMerge').textContent = c.tabMerge;
    $('tabBtnMonthly').textContent = c.tabMonthly;
    $('copyTokenBtn').textContent = c.copyToken;
    $('copyJsonBtn').textContent = c.copyJson;
    $('tokenLabel').textContent = c.tokenLabel;
    $('syncBoxDesc').textContent = c.syncBoxDesc;
    $('syncCreateBtn').textContent = c.syncCreateBtn;
    $('syncJoinInput').placeholder = c.syncJoinPh;
    $('syncJoinBtn').textContent = c.syncJoinBtn;
    $('syncIntervalLabel1').textContent = c.syncIntervalLabel;
    $('syncIntervalLabel2').textContent = c.syncIntervalLabel;
    $('syncSaveIntervalBtn').textContent = c.syncSaveInterval;
    $('syncNowBtn').textContent = c.syncNowBtn;
    $('syncCopyBindBtn').textContent = c.syncCopyBindBtn;
    $('syncLeaveBtn').textContent = c.syncLeaveBtn;
    $('syncPrivacyNote').textContent = c.syncPrivacyNote;
    $('offlineSummaryTitle').textContent = c.offlineSummaryTitle;
    $('mergeTip').textContent = c.mergeTip;
    $('pasteInput').placeholder = c.pastePh;
    $('includeSelfLabel').textContent = c.includeSelf;
    $('overrideRemInput').placeholder = c.overridePh;
    $('runMergeBtn').textContent = c.runMerge;
    $('thMember').textContent = c.thMember;
    $('thWeeklyPct').textContent = c.thWeeklyPct;
    $('thGroupPct').textContent = c.thGroupPct;
    $('thUsage').textContent = c.thUsage;
    $('thUpdated').textContent = c.thUpdated;
    $('copySummaryBtn').textContent = c.copySummary;
    $('saveArchiveBtn').textContent = c.saveArchive;
    $('monthlyTip').textContent = c.monthlyTip;
    $('copyMonthlyBtn').textContent = c.copyMonthly;
    $('thMName').textContent = c.thMember;
    $('thMonthPct').textContent = c.thMonthPct;
    $('thAvgWeeklyPct').textContent = c.thAvgWeeklyPct;
    $('thCumUsage').textContent = c.thCumUsage;
    $('thWeeks').textContent = c.thWeeks;

    for (const opt of $('mergePoolSelect').options) opt.textContent = poolName(opt.value);
    for (const opt of $('monthPoolSelect').options) opt.textContent = poolName(opt.value);
  }

  function showToast(msg) {
    const el = $('toast');
    el.textContent = msg;
    setTimeout(() => {
      if (el.textContent === msg) el.textContent = '';
    }, 2400);
  }

  async function copyText(text, okMsg) {
    const c = t();
    try {
      await navigator.clipboard.writeText(text);
      showToast(okMsg || c.copied);
    } catch {
      showToast(c.copyFail);
    }
  }

  // 顶栏最左侧圆环严格保持原样，仅显示本机状态
  function updateBadgeUI() {
    const c = t();
    const ov = state.overview;
    if (!ov?.report) {
      badgeLabel.textContent = c.badgeDefault;
      badgeTag.textContent = '';
      return;
    }
    const pools = ov.report.detailedPools || [];
    const gemini = pools.find(p => p.key === 'gemini') || pools[0];
    const usedPct = gemini?.groupUsedPct;
    const selfEst = gemini?.selfEstimate?.estimatedSelfWeeklyPct;
    const circumference = 2 * Math.PI * 7.5;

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
      badgeTag.textContent = selfEst != null ? c.badgeTagSelf : c.badgeTagGroup;
    } else {
      badgeLabel.textContent = fmtTok(gemini?.usage?.selectedTokens || 0);
      badgeTag.textContent = c.badgeTagShort;
    }

    const tipLines = [
      c.badgeTitleHead(ov.report.weekKey),
      ...pools.map(p => c.badgeTitleLine(poolName(p.key), fmtPct(p.groupUsedPct), fmtPct(p.remainingPct), fmtTok(p.usage.selectedTokens))),
      c.tipFooter
    ];
    badgeBtn.title = tipLines.join('\n');
  }

  function renderOverview() {
    const c = t();
    applyStaticCopy();
    const ov = state.overview;
    if (!ov) return;
    $('weekBadge').textContent = `${c.weekPrefix}${ov.report.weekKey}`;
    $('nameInput').value = ov.config.memberName || '';
    $('metricSelect').value = ov.config.defaultMetric || 'effective';
    $('sourceHint').textContent = c.sourceFmt(ov.stats.conversationCount, ov.stats.requestCount, ov.report.powertoolsAvailable);

    const boxWrap = $('minePools');
    boxWrap.innerHTML = '';
    for (const p of ov.report.detailedPools) {
      const card = document.createElement('div');
      card.className = 'pool-card';
      const usedPct = p.groupUsedPct;
      const selfEst = p.selfEstimate?.estimatedSelfWeeklyPct;
      card.innerHTML = [
        `<div class="between"><strong>${poolName(p.key)}</strong><span class="muted">${fmtCountdown(p.resetTimeMs)}</span></div>`,
        `<div class="big">${fmtTok(p.usage.selectedTokens)}</div>`,
        `<div class="progress"><div class="seg" style="width:${usedPct != null ? Math.min(100, usedPct) : 0}%;background:var(--accent)"></div></div>`,
        `<div class="between"><span class="muted">${c.groupUsedRem}</span><span>${usedPct != null ? `${fmtPct(usedPct)} / ${fmtPct(p.remainingPct)}` : c.unsampled}</span></div>`,
        selfEst != null
          ? `<div class="between"><span class="muted">${c.selfEst}</span><span><strong>${fmtPct(selfEst)}</strong></span></div>`
          : `<div class="between"><span class="muted">${c.reqCache}</span><span>${p.usage.req}${c.reqUnit} / ${fmtTok(p.usage.cr)}</span></div>`
      ].join('');
      boxWrap.appendChild(card);
    }

    $('myTokenBox').textContent = ov.token;
    $('tokenLen').textContent = `${ov.token.length}${c.chars}`;
    updateBadgeUI();
  }

  function renderMerge(res) {
    const c = t();
    state.lastMerge = res;
    if (!res?.merged) {
      $('mergeResultArea').classList.add('hidden');
      return;
    }
    $('mergeResultArea').classList.remove('hidden');
    const m = res.merged;
    const pLbl = poolName(m.poolKey);
    $('mergeHeadline').textContent = m.groupUsedPct != null
      ? c.mergeHeadOk(m.memberCount, pLbl, fmtPct(m.groupUsedPct), fmtPct(m.remainingPct))
      : c.mergeHeadNoRem(m.memberCount, pLbl);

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
        `<td class="muted">${fmtTimeShort(mem.generatedAtMs)}</td>`
      ].join('');
      tbody.appendChild(tr);
    });
  }

  function renderSync(syncRes) {
    const c = t();
    state.syncData = syncRes;
    const enabled = Boolean(syncRes?.enabled);
    $('syncUnboundArea').classList.toggle('hidden', enabled);
    $('syncBoundArea').classList.toggle('hidden', !enabled);
    if (enabled) {
      const lastMs = Math.max(syncRes.lastPullAtMs || 0, syncRes.lastPushAtMs || 0);
      $('syncStatusText').textContent = c.syncBoundFmt(
        syncRes.reports?.length || 1,
        syncRes.bindCodeMasked || '',
        fmtTimeShort(lastMs)
      );
      $('syncIntervalInput2').value = syncRes.intervalMin || 15;
      if (syncRes.merged) renderMerge(syncRes);
    }
  }

  function renderMonthly(data) {
    const c = t();
    state.archives = data.archives || [];
    state.monthly = data.monthly || null;
    const months = [...new Set(state.archives.map(a => a.month || a.weekKey.slice(0, 7)))].sort().reverse();
    const mSel = $('monthSelect');
    const prev = mSel.value;
    mSel.innerHTML = months.length
      ? months.map(m => `<option value="${m}">${m}</option>`).join('')
      : `<option value="">${c.noMonth}</option>`;
    if (prev && months.includes(prev)) mSel.value = prev;

    const mon = state.monthly;
    $('monthlySummaryBox').textContent = (!mon || mon.weekCount === 0)
      ? c.noArchive
      : c.monthSummaryFmt(mon.month, mon.weekCount, poolName(mon.poolKey), mon.metricLabel, fmtTok(mon.grandValue));

    const tbody = $('monthlyTbody');
    tbody.innerHTML = '';
    for (const mem of (mon?.members || [])) {
      const tr = document.createElement('tr');
      tr.innerHTML = [
        `<td>${mem.memberName}</td>`,
        `<td><strong>${fmtPct(mem.shareOfMonthGroupPct)}</strong></td>`,
        `<td>${fmtPct(mem.avgWeeklyQuotaPct)}</td>`,
        `<td>${fmtTok(mem.totalValue)}</td>`,
        `<td>${mem.weeksParticipated}${c.weekUnit}</td>`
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
      row.innerHTML = `<span>${c.arcRowFmt(arc.weekKey, arc.reports?.length || 0)}</span>`;
      const del = document.createElement('button');
      del.className = 'danger ghost';
      del.textContent = c.deleteBtn;
      del.onclick = async () => {
        await callHost('archives.delete', { id: arc.id });
        await loadArchives();
        showToast(c.deleted);
      };
      row.appendChild(del);
      listEl.appendChild(row);
    }
  }

  async function refreshOverview() {
    if (state.loading) return;
    state.loading = true;
    try {
      const ov = await callHost('overview', {});
      state.overview = ov;
      if (ov?.config?.language) state.lang = ov.config.language;
      renderOverview();
    } catch {
      // 忽略静默轮询失败
    } finally {
      state.loading = false;
    }
  }

  async function loadSyncStatus() {
    const remRaw = $('overrideRemInput').value.trim();
    const overrideRemainingFraction = remRaw === '' ? null : Math.max(0, Math.min(1, Number(remRaw) / 100));
    const res = await callHost('sync.status', {
      poolKey: $('mergePoolSelect').value,
      metric: $('metricSelect').value,
      overrideRemainingFraction,
      language: state.lang
    });
    renderSync(res);
  }

  async function loadArchives() {
    const data = await callHost('archives.list', {
      month: $('monthSelect').value || '',
      poolKey: $('monthPoolSelect').value || 'gemini',
      language: state.lang
    });
    renderMonthly(data);
  }

  function positionPopover() {
    popoverShadow.host.classList.toggle('dark', isDarkTheme());
    const panel = $('panel');
    const r = badgeMount.getBoundingClientRect();
    const panelW = Math.min(590, window.innerWidth - 24);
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
      applyStaticCopy();
      void refreshOverview();
      if (state.activeTab === 'merge') void loadSyncStatus();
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
      popoverShadow.querySelectorAll('.tab').forEach(tEl => tEl.classList.toggle('active', tEl === tab));
      ['mine', 'merge', 'monthly'].forEach(k => {
        $(`tab-${k}`).classList.toggle('hidden', k !== key);
      });
      if (key === 'merge') void loadSyncStatus();
      if (key === 'monthly') void loadArchives();
    });
  });

  $('langBtn').addEventListener('click', async () => {
    const nextLang = state.lang === 'en' ? 'zh-CN' : 'en';
    state.lang = nextLang;
    applyStaticCopy();
    renderOverview();
    await callHost('settings.update', { language: nextLang }).catch(() => {});
    if (state.activeTab === 'merge') {
      if ($('pasteInput').value.trim()) $('runMergeBtn').click();
      else void loadSyncStatus();
    }
    if (state.activeTab === 'monthly') void loadArchives();
  });

  $('saveNameBtn').addEventListener('click', async () => {
    const c = t();
    const memberName = $('nameInput').value.trim();
    if (!memberName) return showToast(c.nameEmpty);
    await callHost('settings.update', { memberName });
    await refreshOverview();
    showToast(c.nameSaved);
  });

  $('metricSelect').addEventListener('change', async e => {
    await callHost('settings.update', { defaultMetric: e.target.value });
    await refreshOverview();
    if (state.syncData?.enabled) void loadSyncStatus();
    else if (state.lastMerge) $('runMergeBtn').click();
    if (state.activeTab === 'monthly') await loadArchives();
  });

  $('refreshBtn').addEventListener('click', async () => {
    await refreshOverview();
    if (state.activeTab === 'merge') await loadSyncStatus();
    showToast(t().refreshed);
  });

  $('copyTokenBtn').addEventListener('click', () => {
    if (state.overview?.token) void copyText(state.overview.token);
  });

  $('copyJsonBtn').addEventListener('click', () => {
    if (state.overview?.report) void copyText(JSON.stringify(state.overview.report, null, 2));
  });

  $('syncCreateBtn').addEventListener('click', async () => {
    const c = t();
    const intervalMin = Number($('syncIntervalInput1').value) || 15;
    try {
      const res = await callHost('sync.create', {
        intervalMin,
        poolKey: $('mergePoolSelect').value,
        metric: $('metricSelect').value,
        language: state.lang
      });
      renderSync(res);
      if (res.bindCode) await copyText(res.bindCode, c.syncCreatedMsg);
    } catch (err) {
      showToast(err.message);
    }
  });

  $('syncJoinBtn').addEventListener('click', async () => {
    const c = t();
    const bindCode = $('syncJoinInput').value.trim();
    if (!bindCode) return showToast(c.syncNeedBindCode);
    const intervalMin = Number($('syncIntervalInput1').value) || 15;
    try {
      const res = await callHost('sync.join', {
        bindCode,
        intervalMin,
        poolKey: $('mergePoolSelect').value,
        metric: $('metricSelect').value,
        language: state.lang
      });
      $('syncJoinInput').value = '';
      renderSync(res);
      showToast(c.syncJoinedMsg);
    } catch (err) {
      showToast(err.message);
    }
  });

  $('syncSaveIntervalBtn').addEventListener('click', async () => {
    const intervalMin = Number($('syncIntervalInput2').value) || 15;
    try {
      const res = await callHost('sync.update', {
        intervalMin,
        poolKey: $('mergePoolSelect').value,
        metric: $('metricSelect').value,
        language: state.lang
      });
      renderSync(res);
      showToast(t().syncIntervalSaved);
    } catch (err) {
      showToast(err.message);
    }
  });

  $('syncNowBtn').addEventListener('click', async () => {
    const remRaw = $('overrideRemInput').value.trim();
    const overrideRemainingFraction = remRaw === '' ? null : Math.max(0, Math.min(1, Number(remRaw) / 100));
    try {
      const res = await callHost('sync.now', {
        forcePush: true,
        poolKey: $('mergePoolSelect').value,
        metric: $('metricSelect').value,
        overrideRemainingFraction,
        language: state.lang
      });
      renderSync(res);
      showToast(t().syncDoneMsg(res.pushed, res.pulledCount));
    } catch (err) {
      showToast(err.message);
    }
  });

  $('syncCopyBindBtn').addEventListener('click', async () => {
    const res = await callHost('sync.getBindCode', {});
    if (res?.bindCode) void copyText(res.bindCode);
  });

  $('syncLeaveBtn').addEventListener('click', async () => {
    const res = await callHost('sync.leave', { language: state.lang });
    renderSync(res);
    renderMerge(null);
    showToast(t().syncLeftMsg);
  });

  $('mergePoolSelect').addEventListener('change', () => {
    if (state.syncData?.enabled) void loadSyncStatus();
    else if (state.lastMerge && $('pasteInput').value.trim()) $('runMergeBtn').click();
  });

  $('overrideRemInput').addEventListener('change', () => {
    if (state.syncData?.enabled) void loadSyncStatus();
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
        overrideRemainingFraction,
        language: state.lang
      });
      renderMerge(res);
      if (res.errors?.length) showToast(t().mergeSkip(res.errors.length));
    } catch (err) {
      showToast(err.message);
    }
  });

  $('copySummaryBtn').addEventListener('click', () => {
    if (state.lastMerge?.summaryText) void copyText(state.lastMerge.summaryText);
  });

  $('saveArchiveBtn').addEventListener('click', async () => {
    const c = t();
    if (!state.lastMerge?.reports?.length) return showToast(c.needMerge);
    await callHost('archives.save', {
      weekKey: state.lastMerge.merged.weekKey,
      poolKey: state.lastMerge.merged.poolKey,
      overrideRemainingFraction: state.lastMerge.merged.remainingSource === 'manual'
        ? state.lastMerge.merged.remainingFraction
        : null,
      reports: state.lastMerge.reports
    });
    showToast(c.archived);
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
  applyStaticCopy();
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
      for (const item of pending.values()) clearTimeout(item.timer);
      pending.clear();
      badgeMount.remove();
      popoverMount.remove();
      delete globalThis.__agyFamilyQuota;
    }
  };
})();
