(() => {
  const version = globalThis.__AGY_FAMILY_QUOTA_VERSION || '0.7.5';
  const buildStamp = globalThis.__AGY_FAMILY_QUOTA_BUILD_STAMP || version;
  if (globalThis.__agyFamilyQuota?.buildStamp === buildStamp) return;
  try {
    globalThis.__agyFamilyQuota?.dispose?.();
  } catch {}

  const COLORS = ['#38bdf8', '#34d399', '#fbbf24', '#f472b6', '#a78bfa', '#fb7185', '#2dd4bf', '#f97316'];
  const POOL_NAMES = {
    'zh-CN': { combined: '双池综合', gemini: 'Gemini', '3p': 'Claude / GPT', argon: 'Argon', other: '其他', all: '全部周池' },
    en: { combined: 'Combined', gemini: 'Gemini', '3p': 'Claude / GPT', argon: 'Argon', other: 'Other', all: 'All Pools' }
  };
  const COPY = {
    'zh-CN': {
      title: '家庭周额度',
      loading: '…',
      namePh: '昵称',
      langBtn: 'EN',
      langTitle: 'Switch to English',
      metricEff: '有效 Token',
      metricTotal: '总 Token',
      metricNonCache: '非缓存',
      refreshTitle: '刷新',
      closeTitle: '关闭',
      updateBtnTitle: '检查更新',
      checkingUpdate: '检查中…',
      updatingBtn: '更新中…',
      updateAvailBtn: v => `更新 v${v}`,
      upToDateMsg: v => `已是最新版本 (v${v})`,
      updateAvailMsg: v => `发现新版本 v${v}，再次点击即可原地更新`,
      updatedMsg: v => `已更新至 v${v}，正在自动热重载…`,
      updatedBtn: '已更新',
      tabMine: '我的本周',
      tabMerge: '家庭共享',
      tabMonthly: '历史统计',
      subMonthly: '当月',
      subWeekly: '周报',
      subTotal: '累计',
      syncBoxDesc: '零账号端到端加密互看，仅在使用产生新消耗时按设定间隔同步（闲置零请求）。',
      syncCreateBtn: '创建家庭',
      syncCreatingBtn: '创建中…',
      syncJoinPh: '粘贴 FGR1:... 家庭码',
      syncJoinBtn: '加入',
      syncJoiningBtn: '加入中…',
      syncEvery: '每',
      syncMinUnit: '分',
      syncNowBtn: '同步',
      syncingBtn: '同步中…',
      syncCopyInviteBtn: '复制邀请指令给朋友',
      syncCopyBindBtn: '家庭码',
      syncLeaveBtn: '退出',
      syncBoundFmt: (cnt, timeStr) => `已绑定 · ${cnt}人 · ${timeStr}`,
      syncAccountMismatch: '当前账号非家庭组号，已暂停计入与推送',
      syncBoundTip: masked => `家庭码 ${masked}（本地 AES-256-GCM 端到端加密，仅分享给信任家人）`,
      syncCreatedMsg: '已创建家庭并复制家庭码',
      syncInviteCopiedMsg: '已复制邀请指令！朋友发给 Antigravity 即可自动安装加入',
      syncJoinedMsg: '已加入家庭并完成首次同步',
      syncDoneMsg: (pushed, pulled) => `同步完成（${pushed ? '已上传' : '无新变化'}，拉取 ${pulled} 条）`,
      syncLeftMsg: '已退出家庭组',
      syncIntervalSaved: '同步间隔已保存',
      syncNeedBindCode: '请先粘贴 FGR1:... 家庭码',
      pendingSync: '待同步',
      staleTipFmt: timeStr => `上次同步 ${timeStr}（旧周期，待对方新周期同步）`,
      removeMemberTitle: '从家庭列表手动移除',
      removeConfirmText: '确认?',
      memberRemovedMsg: name => `已从家庭列表移除 ${name}`,
      mergeBtnText: '合并',
      mergeBtnTitle: '将同昵称多台设备合并为同一成员（消耗累加）',
      memberMergedMsg: name => `已将同名设备合并为 ${name}`,
      deviceBadgeTitle: (cnt, hasAlias) => hasAlias ? `已合并 ${cnt} 台设备（点击拆分）` : `同一账号 ${cnt} 台设备已自动累加`,
      memberUnmergedMsg: name => `已拆分 ${name} 的手动合并设备`,
      neverSynced: '未同步',
      overridePh: '校准剩余%',
      thMember: '成员',
      thWeeklyPct: '周额度',
      thGroupPct: '组内',
      thUsage: '消耗',
      thUpdated: '更新',
      copySummary: '复制群播报',
      saveArchive: '归档本周',
      copyWeekly: '复制周报',
      copyMonthly: '复制月报',
      copyTotal: '复制总报',
      noWeek: '暂无周报',
      noMonth: '暂无月份',
      liveTag: '实时',
      liveIncl: '（含本周实时）',
      noArchive: '暂无历史统计数据，使用或同步一次即可实时生成。',
      thSettlementPct: '结算占比',
      thAvgWeeklyPct: '周均占比',
      thCumUsage: '累计消耗',
      monthSummaryFmt: (m, w, liveStr, p, val) => `${m} · ${w}周${liveStr} · ${p} · 共 ${val}`,
      totalSummaryFmt: (w, liveStr, p, val) => `累计 ${w}周${liveStr} · ${p} · 共 ${val}`,
      deleteBtn: '删',
      badgeDefault: '家庭周',
      badgeTagSelf: '本机·周',
      badgeTagGroup: '全组·周',
      badgeTagShort: '周',
      tipFooter: '点击打开家庭周额度面板',
      unknownCycle: '未知',
      expiredCycle: '已重置',
      refilledSinceFmt: dt => `已重置 · ${dt}起`,
      countdownDh: (d, h) => `${d}天${h}时`,
      countdownHm: (h, m) => (h > 0 ? `${h}时${m}分` : `${m}分`),
      sourceFmt: (c, r, pt) => `会话 ${c} · 请求 ${r} · ${pt ? '已连周/5h实时采样' : '本周/5h统计'}`,
      tagWeekly: '7d',
      tag5h: '5h',
      usedLeftFmt: (u, l) => `用 ${u} · 剩 ${l}`,
      unsampled: '未采样',
      selfEstPrefix: '≈ 本机 ',
      localShort: '本机 ',
      headSummaryFmt: (u, l) => `已用 ${u} · 剩 ${l}`,
      headNoRemFmt: '未采样剩余%，可手动填',
      weeklySummaryFmt: (w, cnt, u, l) => (u != null ? `${w} · ${cnt}人 · 已用 ${u} · 剩 ${l}` : `${w} · ${cnt}人`),
      copied: '已复制',
      copyFail: '复制失败',
      nameEmpty: '昵称不能为空',
      nameSaved: '昵称已保存',
      refreshed: '已刷新',
      deleted: '已删除',
      needMerge: '请先加入家庭并同步',
      archived: '已归档本周',
      badgeTitleHead: wk => `家庭周额度（周期 ${wk}）`,
      badgeTitleLine: (lbl, used, rem, tok) => `${lbl}：已用 ${used}（剩 ${rem}）| 本机 ${tok}`
    },
    en: {
      title: 'Family Quota',
      loading: '…',
      namePh: 'Nickname',
      langBtn: '中',
      langTitle: '切换为简体中文',
      metricEff: 'Effective',
      metricTotal: 'Total',
      metricNonCache: 'Non-Cache',
      refreshTitle: 'Refresh',
      closeTitle: 'Close',
      updateBtnTitle: 'Check for updates',
      checkingUpdate: 'Checking…',
      updatingBtn: 'Updating…',
      updateAvailBtn: v => `Update v${v}`,
      upToDateMsg: v => `Up to date (v${v})`,
      updateAvailMsg: v => `New version v${v} available. Click again to update`,
      updatedMsg: v => `Updated to v${v}, hot-reloading…`,
      updatedBtn: 'Updated',
      tabMine: 'My Week',
      tabMerge: 'Family Sync',
      tabMonthly: 'History',
      subMonthly: 'Monthly',
      subWeekly: 'Weekly',
      subTotal: 'All-Time',
      syncBoxDesc: 'Account-free E2E encrypted sync. Uploads only during active usage at your interval (0 traffic when idle).',
      syncCreateBtn: 'Create Family',
      syncCreatingBtn: 'Creating…',
      syncJoinPh: 'Paste FGR1:... code',
      syncJoinBtn: 'Join',
      syncJoiningBtn: 'Joining…',
      syncEvery: 'Every',
      syncMinUnit: 'm',
      syncNowBtn: 'Sync',
      syncingBtn: 'Syncing…',
      syncCopyInviteBtn: 'Copy AI Invite',
      syncCopyBindBtn: 'Code',
      syncLeaveBtn: 'Leave',
      syncBoundFmt: (cnt, timeStr) => `Bound · ${cnt} members · ${timeStr}`,
      syncAccountMismatch: 'Switched account · family push paused',
      syncBoundTip: masked => `Code ${masked} (Local AES-256-GCM E2E encrypted, share only with trusted family)`,
      syncCreatedMsg: 'Family created & code copied',
      syncInviteCopiedMsg: 'AI invite copied! Friends can paste it straight into Antigravity',
      syncJoinedMsg: 'Joined & synced!',
      syncDoneMsg: (pushed, pulled) => `Synced (${pushed ? 'uploaded' : 'no delta'}, pulled ${pulled})`,
      syncLeftMsg: 'Left family',
      syncIntervalSaved: 'Interval saved',
      syncNeedBindCode: 'Paste FGR1:... code first',
      pendingSync: 'Pending',
      staleTipFmt: timeStr => `Last synced ${timeStr} (previous cycle, waiting for new sync)`,
      removeMemberTitle: 'Remove member from family list',
      removeConfirmText: 'Confirm?',
      memberRemovedMsg: name => `Removed ${name} from family list`,
      mergeBtnText: 'Merge',
      mergeBtnTitle: 'Merge duplicate devices with same nickname (sums usage)',
      memberMergedMsg: name => `Merged devices into ${name}`,
      deviceBadgeTitle: (cnt, hasAlias) => hasAlias ? `Merged ${cnt} devices (click to split)` : `${cnt} devices auto-combined by account`,
      memberUnmergedMsg: name => `Split merged devices for ${name}`,
      neverSynced: 'Never',
      overridePh: 'Left % (opt)',
      thMember: 'Member',
      thWeeklyPct: 'Weekly',
      thGroupPct: 'Group',
      thUsage: 'Usage',
      thUpdated: 'Updated',
      copySummary: 'Copy Summary',
      saveArchive: 'Archive Week',
      copyWeekly: 'Copy Weekly',
      copyMonthly: 'Copy Monthly',
      copyTotal: 'Copy All-Time',
      noWeek: 'No weeks',
      noMonth: 'No months',
      liveTag: 'Live',
      liveIncl: ' (incl. live)',
      noArchive: 'No history records yet. Stats appear automatically after usage or sync.',
      thSettlementPct: 'Share',
      thAvgWeeklyPct: 'Avg 7d',
      thCumUsage: 'Total',
      monthSummaryFmt: (m, w, liveStr, p, val) => `${m} · ${w} wks${liveStr} · ${p} · Total ${val}`,
      totalSummaryFmt: (w, liveStr, p, val) => `All-Time · ${w} wks${liveStr} · ${p} · Total ${val}`,
      deleteBtn: 'Del',
      badgeDefault: 'Family',
      badgeTagSelf: 'Me·7d',
      badgeTagGroup: 'Grp·7d',
      badgeTagShort: '7d',
      tipFooter: 'Click to open family quota panel',
      unknownCycle: '—',
      expiredCycle: 'Reset',
      refilledSinceFmt: dt => `Refilled · since ${dt}`,
      countdownDh: (d, h) => `${d}d${h}h`,
      countdownHm: (h, m) => (h > 0 ? `${h}h${m}m` : `${m}m`),
      sourceFmt: (c, r, pt) => `${c} chats · ${r} reqs · ${pt ? '7d/5h live synced' : 'local 7d/5h'}`,
      tagWeekly: '7d',
      tag5h: '5h',
      usedLeftFmt: (u, l) => `Used ${u} · Left ${l}`,
      unsampled: 'Unsampled',
      selfEstPrefix: '≈ Me ',
      localShort: 'Me ',
      headSummaryFmt: (u, l) => `Used ${u} · Left ${l}`,
      headNoRemFmt: 'Unsampled left %',
      weeklySummaryFmt: (w, cnt, u, l) => (u != null ? `${w} · ${cnt} members · Used ${u} · Left ${l}` : `${w} · ${cnt} members`),
      copied: 'Copied',
      copyFail: 'Copy failed',
      nameEmpty: 'Empty nickname',
      nameSaved: 'Nickname saved',
      refreshed: 'Refreshed',
      deleted: 'Deleted',
      needMerge: 'Join family & sync first',
      archived: 'Week archived',
      badgeTitleHead: wk => `Family Weekly Quota (${wk})`,
      badgeTitleLine: (lbl, used, rem, tok) => `${lbl}: Used ${used} (Left ${rem}) | Mine ${tok}`
    }
  };

  const state = {
    overview: null,
    syncData: null,
    archives: [],
    historyData: null,
    historyView: 'monthly',
    updateInfo: null,
    updating: false,
    activeTab: 'mine',
    open: false,
    loading: false,
    lang: 'zh-CN'
  };

  let disposed = false;
  let seq = 0;
  const pending = new Map();
  let toastTimer = null;

  const t = () => COPY[state.lang] || COPY['zh-CN'];
  const poolName = key => (POOL_NAMES[state.lang] || POOL_NAMES['zh-CN'])[key] || key;

  globalThis.__agyFamilyQuotaReceive = (id, reply) => {
    const item = pending.get(id);
    if (!item) return;
    pending.delete(id);
    clearTimeout(item.timer);
    if (reply && reply.ok === false) item.reject(new Error(reply.error || 'Error'));
    else item.resolve(reply?.data ?? reply);
  };

  function callHost(method, payload = {}) {
    if (disposed) return Promise.reject(new Error('Disposed'));
    const hostFn = globalThis.__agyFamilyQuotaHost;
    if (typeof hostFn !== 'function') return Promise.reject(new Error('Host disconnected'));
    return new Promise((resolve, reject) => {
      const id = ++seq;
      const timeoutMs = method === 'update.apply' ? 45000 : 25000;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`${method} timeout`));
      }, timeoutMs);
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
    const n = Number(ms);
    if (!Number.isFinite(n) || n <= 0) return t().neverSynced;
    const d = new Date(n);
    if (Number.isNaN(d.getTime())) return t().neverSynced;
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  function fmtDateTimeShort(ms) {
    const n = Number(ms);
    if (!Number.isFinite(n) || n <= 0) return t().neverSynced;
    const d = new Date(n);
    if (Number.isNaN(d.getTime())) return t().neverSynced;
    return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  function formatWeekLabel(wk, short = false) {
    const s = String(wk || '');
    const m = s.match(/^(\d{4})-(\d{2}-\d{2})_r(\d+)$/);
    if (m) return short ? `${m[2]} #${m[3]}` : `${m[1]}-${m[2]} #${m[3]}`;
    return short ? s.slice(5) : s;
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function fmtCountdownWeekly(resetMs) {
    const c = t();
    if (!Number.isFinite(resetMs)) return c.unknownCycle;
    const diff = resetMs - Date.now();
    if (diff <= 0) return c.expiredCycle;
    const d = Math.floor(diff / 86400000);
    const h = Math.floor((diff % 86400000) / 3600000);
    return c.countdownDh(d, h);
  }

  function fmtCountdown5h(resetMs, stateStr) {
    const c = t();
    if (stateStr === 'expired') return c.expiredCycle;
    if (!Number.isFinite(resetMs)) return c.unknownCycle;
    const diff = resetMs - Date.now();
    if (diff <= 0) return c.expiredCycle;
    const h = Math.floor(diff / 3600000);
    const m = Math.floor((diff % 3600000) / 60000);
    return c.countdownHm(h, m);
  }

  function toneBarColor(usedPct) {
    if (usedPct == null) return 'var(--accent)';
    if (usedPct >= 85) return '#ef4444';
    if (usedPct >= 60) return '#f59e0b';
    return '#10b981';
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
        --bg-3: #f1f5f9;
        --border: #e2e8f0;
        --text: #0f172a;
        --muted: #64748b;
        --accent: #0284c7;
        --accent-soft: rgba(2, 132, 199, 0.1);
        --bar-empty: #e2e8f0;
        --danger: #dc2626;
        --ok: #10b981;
        --shadow: 0 14px 36px rgba(15, 23, 42, 0.16), 0 0 0 1px var(--border);
      }
      :host(.dark) {
        --bg: #161920;
        --bg-2: #1e232d;
        --bg-3: #262c38;
        --border: #2c3340;
        --text: #eef1f6;
        --muted: #94a3b8;
        --accent: #38bdf8;
        --accent-soft: rgba(56, 189, 248, 0.14);
        --bar-empty: #2c3340;
        --danger: #f87171;
        --ok: #34d399;
        --shadow: 0 14px 36px rgba(0, 0, 0, 0.55), 0 0 0 1px var(--border);
      }
      * { box-sizing: border-box; }
      .panel {
        position: fixed;
        width: 472px;
        max-width: calc(100vw - 20px);
        max-height: calc(100vh - 64px);
        overflow-y: auto;
        pointer-events: auto;
        background: var(--bg);
        color: var(--text);
        border-radius: 10px;
        box-shadow: var(--shadow);
        padding: 10px 12px;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
        font-size: 12px;
        line-height: 1.4;
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      .row { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; }
      .between { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
      .title { font-weight: 600; font-size: 13px; }
      .pill { font-size: 10.5px; padding: 1px 6px; border-radius: 999px; background: var(--accent-soft); color: var(--accent); font-weight: 500; font-variant-numeric: tabular-nums; }
      .muted { color: var(--muted); font-size: 11px; }
      input, select, button {
        font: inherit; color: var(--text); background: var(--bg-2);
        border: 1px solid var(--border); border-radius: 6px; height: 24px; padding: 0 7px;
      }
      input:focus, select:focus { outline: 1px solid var(--accent); border-color: var(--accent); }
      button { cursor: pointer; font-weight: 500; display: inline-flex; align-items: center; justify-content: center; white-space: nowrap; }
      button:hover:not(:disabled) { border-color: var(--accent); }
      button:disabled { opacity: 0.6; cursor: not-allowed; }
      button.primary { background: var(--accent); color: #fff; border-color: transparent; }
      button.soft { background: var(--accent-soft); color: var(--accent); border-color: transparent; }
      button.ghost { background: transparent; border-color: transparent; color: var(--muted); padding: 0 5px; }
      button.ghost:hover:not(:disabled) { color: var(--text); background: var(--bg-3); }
      button.danger { color: var(--danger); }
      .seg-tabs {
        display: grid; grid-template-columns: repeat(3, 1fr); gap: 3px;
        background: var(--bg-3); padding: 2px; border-radius: 7px;
      }
      .tab {
        text-align: center; height: 24px; line-height: 24px; border-radius: 5px;
        color: var(--muted); cursor: pointer; font-size: 11.5px; font-weight: 500;
      }
      .tab.active { background: var(--bg); color: var(--text); font-weight: 600; box-shadow: 0 1px 2px rgba(0,0,0,0.08); }
      .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 7px; }
      .card-box {
        background: var(--bg-2); border: 1px solid var(--border); border-radius: 8px;
        padding: 8px; display: flex; flex-direction: column; gap: 5px;
      }
      .big { font-size: 16px; font-weight: 700; font-variant-numeric: tabular-nums; line-height: 1.2; }
      .progress { height: 6px; border-radius: 999px; background: var(--bar-empty); overflow: hidden; display: flex; width: 100%; }
      .progress.sm { height: 4px; }
      .seg { height: 100%; transition: width .2s ease; }
      .sub-block { padding-top: 5px; border-top: 1px dashed var(--border); display: flex; flex-direction: column; gap: 3px; }
      .tag-mini { font-size: 10px; font-weight: 600; padding: 0 4px; border-radius: 4px; background: var(--bg-3); color: var(--muted); }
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
      .member-rm-btn:hover:not(:disabled) { color: var(--danger); background: var(--bg-3); border-color: transparent; }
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
      .hidden { display: none !important; }
      .toast {
        position: fixed; right: 16px; bottom: 16px; padding: 6px 10px; border-radius: 6px;
        background: var(--text); color: var(--bg); font-size: 11.5px; font-weight: 500;
        opacity: 0; pointer-events: none; transition: opacity .15s; box-shadow: 0 4px 12px rgba(0,0,0,0.2);
      }
      .toast.show { opacity: 1; }
    </style>
    <div class="panel" id="panel">
      <!-- 单行 Header -->
      <div class="between">
        <div class="row">
          <span class="title" id="panelTitle">家庭周额度</span>
          <span class="pill" id="weekBadge">…</span>
        </div>
        <div class="row">
          <button id="updateBtn" class="ghost" style="font-size:11px">v0.7.4</button>
          <button id="langBtn" class="ghost">EN</button>
          <button id="refreshBtn" class="ghost">↻</button>
          <button id="closeBtn" class="ghost">✕</button>
        </div>
      </div>

      <!-- 分段 Tabs + 精简工具条 -->
      <div class="seg-tabs">
        <div class="tab active" data-tab="mine" id="tabBtnMine">我的本周</div>
        <div class="tab" data-tab="merge" id="tabBtnMerge">家庭共享</div>
        <div class="tab" data-tab="monthly" id="tabBtnMonthly">历史统计</div>
      </div>

      <div class="between">
        <input id="nameInput" type="text" placeholder="昵称" style="width:110px" />
        <select id="metricSelect">
          <option value="effective" id="optEff">有效 Token</option>
          <option value="total" id="optTotal">总 Token</option>
          <option value="nonCache" id="optNonCache">非缓存</option>
        </select>
      </div>

      <!-- Tab 1: 我的本周（7d + 5h 双进度） -->
      <div id="tab-mine" style="display:flex;flex-direction:column;gap:6px">
        <span class="muted" id="sourceHint">…</span>
        <div class="grid" id="minePools"></div>
      </div>

      <!-- Tab 2: 家庭共享 -->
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

      <!-- Tab 3: 历史统计（当月结算 / 历史周报 / 累计总计，始终跟随最新数据实时滚动） -->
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
    <div class="toast" id="toast"></div>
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
    $('optEff').textContent = c.metricEff;
    $('optTotal').textContent = c.metricTotal;
    $('optNonCache').textContent = c.metricNonCache;
    $('langBtn').textContent = c.langBtn;
    $('langBtn').title = c.langTitle;
    $('refreshBtn').title = c.refreshTitle;
    $('closeBtn').title = c.closeTitle;
    renderUpdateBtn();
    $('tabBtnMine').textContent = c.tabMine;
    $('tabBtnMerge').textContent = c.tabMerge;
    $('tabBtnMonthly').textContent = c.tabMonthly;
    $('syncBoxDesc').textContent = c.syncBoxDesc;
    if (!$('syncCreateBtn').disabled) $('syncCreateBtn').textContent = c.syncCreateBtn;
    $('syncJoinInput').placeholder = c.syncJoinPh;
    if (!$('syncJoinBtn').disabled) $('syncJoinBtn').textContent = c.syncJoinBtn;
    $('syncEvery1').textContent = c.syncEvery;
    $('syncEvery2').textContent = c.syncEvery;
    $('syncMin1').textContent = c.syncMinUnit;
    $('syncMin2').textContent = c.syncMinUnit;
    if (!$('syncNowBtn').disabled) $('syncNowBtn').textContent = c.syncNowBtn;
    $('syncCopyInviteBtn').textContent = c.syncCopyInviteBtn;
    $('syncCopyBindBtn').textContent = c.syncCopyBindBtn;
    $('syncLeaveBtn').textContent = c.syncLeaveBtn;
    $('overrideRemInput').placeholder = c.overridePh;
    $('thMember').textContent = c.thMember;
    $('thWeeklyPct').textContent = c.thWeeklyPct;
    $('thGroupPct').textContent = c.thGroupPct;
    $('thUsage').textContent = c.thUsage;
    $('thUpdated').textContent = c.thUpdated;
    $('copySummaryBtn').textContent = c.copySummary;
    $('saveArchiveBtn').textContent = c.saveArchive;
    $('hSubMonthly').textContent = c.subMonthly;
    $('hSubWeekly').textContent = c.subWeekly;
    $('hSubTotal').textContent = c.subTotal;
    $('deleteWeekBtn').textContent = c.deleteBtn;
    $('thHCol1').textContent = c.thMember;

    for (const opt of $('mergePoolSelect').options) opt.textContent = poolName(opt.value);
    for (const opt of $('summaryPoolSelect').options) opt.textContent = poolName(opt.value);
    for (const opt of $('weekPoolSelect').options) opt.textContent = poolName(opt.value);
    renderHistoryViewChrome();
  }

  function showToast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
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

  // 顶栏最左侧圆环保持原样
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
    const syncMerged = state.syncData?.enabled ? state.syncData?.merged : null;
    const hasNewerSyncCycle = Boolean(
      Number.isFinite(gemini?.resetTimeMs)
      && gemini.resetTimeMs <= Date.now()
      && syncMerged?.poolKey === 'gemini'
      && syncMerged.groupUsedPct != null
      && Number.isFinite(syncMerged.resetTimeMs)
      && syncMerged.resetTimeMs > gemini.resetTimeMs
    );
    const circumference = 2 * Math.PI * 7.5;

    const displayPct = hasNewerSyncCycle
      ? syncMerged.groupUsedPct
      : (selfEst != null ? selfEst : usedPct);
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
      badgeTag.textContent = !hasNewerSyncCycle && selfEst != null ? c.badgeTagSelf : c.badgeTagGroup;
    } else {
      badgeLabel.textContent = fmtTok(gemini?.usage?.selectedTokens || 0);
      badgeTag.textContent = c.badgeTagShort;
    }

    const headWeekKey = hasNewerSyncCycle && syncMerged.weekKey ? syncMerged.weekKey : ov.report.weekKey;
    const tipLines = [
      c.badgeTitleHead(headWeekKey),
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
    const syncWeekKey = state.syncData?.enabled ? state.syncData?.merged?.weekKey : '';
    const displayWeekKey = syncWeekKey && (!ov.report.weekKey || syncWeekKey > ov.report.weekKey)
      ? syncWeekKey
      : ov.report.weekKey;
    $('weekBadge').textContent = formatWeekLabel(displayWeekKey, true);
    if (popoverShadow.activeElement !== $('nameInput')) {
      $('nameInput').value = ov.config.memberName || '';
    }
    $('metricSelect').value = ov.config.defaultMetric || 'effective';
    $('sourceHint').textContent = c.sourceFmt(ov.stats.conversationCount, ov.stats.requestCount, ov.report.powertoolsAvailable);

    const boxWrap = $('minePools');
    boxWrap.innerHTML = '';
    for (const p of ov.report.detailedPools) {
      const card = document.createElement('div');
      card.className = 'card-box';
      const usedPct = p.groupUsedPct;
      const selfEst = p.selfEstimate?.estimatedSelfWeeklyPct;
      const fh = p.fiveHour || {};
      const fhUsed = fh.groupUsedPct;
      const fhColor = toneBarColor(fhUsed);

      card.innerHTML = [
        `<div class="between"><strong>${poolName(p.key)}</strong><span class="big">${fmtTok(p.usage.selectedTokens)}</span></div>`,
        `<div class="between"><span class="row" style="gap:4px"><span class="tag-mini">${c.tagWeekly}</span><span class="muted">${fmtCountdownWeekly(p.resetTimeMs)}</span>${p.refilledAtMs ? `<span class="tag-mini" style="color:var(--ok)">${escapeHtml(c.refilledSinceFmt(fmtDateTimeShort(p.refilledAtMs)))}</span>` : ''}</span><span class="muted">${usedPct != null ? c.usedLeftFmt(fmtPct(usedPct, 1), fmtPct(p.remainingPct, 1)) : c.unsampled}</span></div>`,
        `<div class="progress"><div class="seg" style="width:${usedPct != null ? Math.min(100, usedPct) : 0}%;background:var(--accent)"></div></div>`,
        selfEst != null ? `<div class="between"><span class="muted">${c.selfEstPrefix}${fmtPct(selfEst)}</span><span class="muted">${p.usage.req} reqs</span></div>` : '',
        `<div class="sub-block">`,
        `<div class="between"><span class="row" style="gap:4px"><span class="tag-mini">${c.tag5h}</span><span class="muted">${fmtCountdown5h(fh.resetTimeMs, fh.state)}</span></span><span class="muted">${fhUsed != null ? c.usedLeftFmt(fmtPct(fhUsed, 1), fmtPct(fh.remainingPct, 1)) : c.unsampled}</span></div>`,
        `<div class="progress sm"><div class="seg" style="width:${fhUsed != null ? Math.min(100, fhUsed) : 0}%;background:${fhColor}"></div></div>`,
        `<div class="between"><span class="muted">${c.localShort}${fmtTok(fh.usage?.selectedTokens || 0)}</span><span class="muted">${fh.usage?.req || 0} reqs</span></div>`,
        `</div>`
      ].join('');
      boxWrap.appendChild(card);
    }

    updateBadgeUI();
  }

  function renderMerge(res) {
    const c = t();
    if (!res?.merged) {
      $('mergeResultArea').classList.add('hidden');
      $('mergeHeadCompact').textContent = '';
      return;
    }
    $('mergeResultArea').classList.remove('hidden');
    const m = res.merged;
    const refillSuffix = m.refilledAtMs ? ` · ${c.refilledSinceFmt(fmtDateTimeShort(m.refilledAtMs))}` : '';
    $('mergeHeadCompact').textContent = (m.groupUsedPct != null
      ? c.headSummaryFmt(fmtPct(m.groupUsedPct), fmtPct(m.remainingPct))
      : c.headNoRemFmt) + refillSuffix;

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
        ? `<span class="tag-mini dev-badge${hasAlias ? ' clickable' : ''}"${hasAlias ? ` data-unmerge-id="${escapeHtml(mem.memberId)}" data-unmerge-name="${escapeHtml(mem.memberName)}"` : ''} title="${escapeHtml(c.deviceBadgeTitle(mem.deviceCount, hasAlias))}">×${mem.deviceCount}</span>`
        : '';
      const mergeBtnHtml = canMerge
        ? `<button type="button" class="member-merge-btn" data-src-id="${escapeHtml(mem.memberId)}" data-dst-id="${escapeHtml(dupTargetId)}" data-merge-name="${escapeHtml(mem.memberName)}" title="${escapeHtml(c.mergeBtnTitle)}">${escapeHtml(c.mergeBtnText)}</button>`
        : '';
      const rmBtnHtml = selfId && !containsSelf
        ? `<button type="button" class="member-rm-btn" data-rm-id="${escapeHtml(mem.memberId)}" data-rm-ids="${escapeHtml(idsList.join(','))}" data-rm-name="${escapeHtml(mem.memberName)}" title="${escapeHtml(c.removeMemberTitle)}">×</button>`
        : '';
      tr.innerHTML = [
        `<td><span class="dot" style="background:${COLORS[idx % COLORS.length]}"></span>${escapeHtml(mem.memberName)}${devBadgeHtml}${mergeBtnHtml}</td>`,
        `<td class="num"><strong>${fmtPct(mem.shareOfWeeklyQuotaPct)}</strong></td>`,
        `<td class="num">${fmtPct(mem.shareOfGroupPct, 1)}</td>`,
        `<td class="num">${fmtTok(mem.value)}</td>`,
        `<td class="num muted" title="${escapeHtml(timeTitle)}">${escapeHtml(timeLabel)}${rmBtnHtml}</td>`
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
      const statusEl = $('syncStatusText');
      const memberCount = syncRes.merged?.memberCount || syncRes.reports?.length || 1;
      const mismatchHtml = syncRes.accountMismatch
        ? ` · <span style="color:var(--danger)">${c.syncAccountMismatch}</span>`
        : '';
      const dotStyle = syncRes.accountMismatch ? ' style="background:var(--danger)"' : '';
      statusEl.innerHTML = `<span class="dot-ok"${dotStyle}></span>${c.syncBoundFmt(memberCount, fmtTimeShort(lastMs))}${mismatchHtml}`;
      statusEl.title = c.syncBoundTip(syncRes.bindCodeMasked || '');
      if (popoverShadow.activeElement !== $('syncIntervalInput2')) {
        $('syncIntervalInput2').value = syncRes.intervalMin || 15;
      }
      const syncWeek = syncRes.merged?.weekKey;
      const selfWeek = state.overview?.report?.weekKey;
      if (syncWeek && (!selfWeek || syncWeek > selfWeek)) {
        $('weekBadge').textContent = formatWeekLabel(syncWeek, true);
      }
      updateBadgeUI();
      renderMerge(syncRes);
    } else {
      renderMerge(null);
    }
  }

  function renderHistoryViewChrome() {
    const c = t();
    const v = state.historyView;
    popoverShadow.querySelectorAll('[data-hview]').forEach(el => {
      el.classList.toggle('active', el.dataset.hview === v);
    });
    $('monthSelect').classList.toggle('hidden', v !== 'monthly');
    $('weekSelect').classList.toggle('hidden', v !== 'weekly');
    $('summaryPoolSelect').classList.toggle('hidden', v === 'weekly');
    $('weekPoolSelect').classList.toggle('hidden', v !== 'weekly');
    $('copyHistoryBtn').textContent = v === 'weekly' ? c.copyWeekly : (v === 'total' ? c.copyTotal : c.copyMonthly);
    if (v === 'weekly') {
      $('thHCol2').textContent = c.thWeeklyPct;
      $('thHCol3').textContent = c.thGroupPct;
      $('thHCol4').textContent = c.thUsage;
    } else {
      $('thHCol2').textContent = c.thSettlementPct;
      $('thHCol3').textContent = c.thAvgWeeklyPct;
      $('thHCol4').textContent = c.thCumUsage;
    }
  }

  function renderHistory(data) {
    const c = t();
    state.archives = data.archives || [];
    state.historyData = data;
    renderHistoryViewChrome();

    const months = data.months || [...new Set(state.archives.map(a => a.month || a.weekKey.slice(0, 7)))].sort().reverse();
    const mSel = $('monthSelect');
    const prevM = mSel.value;
    mSel.innerHTML = months.length
      ? months.map(m => `<option value="${m}">${m}</option>`).join('')
      : `<option value="">${c.noMonth}</option>`;
    if (prevM && months.includes(prevM)) mSel.value = prevM;
    else if (data.monthly?.month && months.includes(data.monthly.month)) mSel.value = data.monthly.month;

    const wSel = $('weekSelect');
    const prevW = wSel.value;
    wSel.innerHTML = state.archives.length
      ? state.archives.map(a => `<option value="${a.id}">${formatWeekLabel(a.weekKey)}${a.isLive ? ' · ' + c.liveTag : ''}</option>`).join('')
      : `<option value="">${c.noWeek}</option>`;
    if (prevW && state.archives.some(a => a.id === prevW)) wSel.value = prevW;
    else if (data.weekly?.id) wSel.value = data.weekly.id;

    const v = state.historyView;
    const bar = $('historyStackedBar');
    const tbody = $('historyTbody');
    const sumBox = $('historySummaryBox');
    const badgeBox = $('historyLiveBadge');

    if (v === 'weekly') {
      const wk = data.weekly;
      const m = wk?.merged;
      $('deleteWeekBtn').classList.toggle('hidden', !wk || Boolean(wk.isLive));
      badgeBox.textContent = wk?.isLive ? c.liveTag : '';
      if (!wk || !m) {
        sumBox.textContent = c.noArchive;
        bar.classList.add('hidden');
        tbody.innerHTML = '';
        return;
      }
      sumBox.textContent = m.groupUsedPct != null
        ? `${formatWeekLabel(wk.weekKey)} · ${wk.memberCount}人 · ${c.headSummaryFmt(fmtPct(m.groupUsedPct), fmtPct(m.remainingPct))}`
        : `${formatWeekLabel(wk.weekKey)} · ${wk.memberCount}人 · ${fmtTok(m.grandValue)}`;

      bar.classList.remove('hidden');
      bar.innerHTML = '';
      (m.members || []).forEach((mem, idx) => {
        const w = mem.shareOfWeeklyQuotaPct != null ? mem.shareOfWeeklyQuotaPct : mem.shareOfGroupPct;
        const seg = document.createElement('div');
        seg.className = 'seg';
        seg.style.width = `${Math.max(0, w)}%`;
        seg.style.background = COLORS[idx % COLORS.length];
        seg.title = `${mem.memberName}: ${fmtPct(w)}`;
        bar.appendChild(seg);
      });

      tbody.innerHTML = '';
      (m.members || []).forEach((mem, idx) => {
        const tr = document.createElement('tr');
        tr.innerHTML = [
          `<td><span class="dot" style="background:${COLORS[idx % COLORS.length]}"></span>${mem.memberName}</td>`,
          `<td class="num"><strong>${fmtPct(mem.shareOfWeeklyQuotaPct)}</strong></td>`,
          `<td class="num">${fmtPct(mem.shareOfGroupPct, 1)}</td>`,
          `<td class="num">${fmtTok(mem.value)}</td>`
        ].join('');
        tbody.appendChild(tr);
      });
      return;
    }

    $('deleteWeekBtn').classList.add('hidden');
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
      seg.style.width = `${Math.max(0, w)}%`;
      seg.style.background = COLORS[idx % COLORS.length];
      seg.title = `${mem.memberName}: ${fmtPct(w)}`;
      bar.appendChild(seg);
    });

    tbody.innerHTML = '';
    (agg.members || []).forEach((mem, idx) => {
      const tr = document.createElement('tr');
      tr.innerHTML = [
        `<td><span class="dot" style="background:${COLORS[idx % COLORS.length]}"></span>${mem.memberName}</td>`,
        `<td class="num"><strong>${fmtPct(mem.shareOfMonthGroupPct)}</strong></td>`,
        `<td class="num">${fmtPct(mem.avgWeeklyQuotaPct)}</td>`,
        `<td class="num">${fmtTok(mem.totalValue)}</td>`
      ].join('');
      tbody.appendChild(tr);
    });
  }

  let lastNativeObserveAt = 0;

  function findAntigravityQuotaService() {
    try {
      const source = document.querySelector('[aria-label="Message input"],[data-agy-original-aria-label="Message input"]')
        || document.querySelector('a[href="/customizations"]')
        || document.querySelector('#root')?.firstElementChild
        || document.body?.firstElementChild;
      if (!source) return null;
      const fiberKey = Object.keys(source).find(k => k.startsWith('__reactFiber$'));
      if (!fiberKey) return null;
      for (let node = source[fiberKey]; node; node = node.return) {
        if (node.tag === 10 && typeof node.memoizedProps?.value?.retrieveUserQuotaSummary === 'function') {
          return node.memoizedProps.value;
        }
      }
    } catch {}
    return null;
  }

  async function observeNativeQuota(force = false) {
    const now = Date.now();
    if (!force && now - lastNativeObserveAt < 60000) return false;
    const svc = findAntigravityQuotaService();
    if (!svc) return false;
    lastNativeObserveAt = now;
    try {
      const reply = await svc.retrieveUserQuotaSummary(force ? { forceRefresh: true } : {});
      const rawGroups = reply?.response?.groups || reply?.groups || [];
      if (!Array.isArray(rawGroups) || rawGroups.length === 0) return false;
      const toResetMs = ts => ts && ts.seconds != null
        ? Number(ts.seconds) * 1000 + Math.floor((Number(ts.nanos) || 0) / 1e6)
        : null;
      const groups = rawGroups.map(g => ({
        displayName: String(g?.displayName || ''),
        buckets: (g?.buckets || []).map(b => ({
          bucketId: String(b?.bucketId || ''),
          window: String(b?.window || ''),
          remainingFraction: b?.remaining?.case === 'remainingFraction'
            ? b.remaining.value
            : (typeof b?.remainingFraction === 'number' ? b.remainingFraction : null),
          resetTimeMs: toResetMs(b?.resetTime)
        }))
      }));
      await callHost('quota.observe', { groups });
      return true;
    } catch {
      return false;
    }
  }

  async function refreshOverview(forceObserve = false) {
    if (state.loading) return;
    state.loading = true;
    try {
      await observeNativeQuota(forceObserve).catch(() => {});
      const ov = await callHost('overview', {});
      state.overview = ov;
      if (ov?.config?.language) state.lang = ov.config.language;
      renderOverview();
      const gemPool = (ov?.report?.detailedPools || []).find(p => p.key === 'gemini');
      if (!state.syncData || (Number.isFinite(gemPool?.resetTimeMs) && gemPool.resetTimeMs <= Date.now())) {
        void callHost('sync.status', {
          poolKey: 'gemini',
          metric: ov?.config?.defaultMetric || $('metricSelect').value || 'effective',
          language: state.lang
        }).then(syncRes => {
          if (syncRes?.enabled) {
            state.syncData = syncRes;
            const syncWeek = syncRes.merged?.weekKey;
            const selfWeek = state.overview?.report?.weekKey;
            if (syncWeek && (!selfWeek || syncWeek > selfWeek)) {
              $('weekBadge').textContent = formatWeekLabel(syncWeek, true);
            }
            updateBadgeUI();
          }
        }).catch(() => {});
      }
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
      weekId: $('weekSelect').value || '',
      poolKey: $('summaryPoolSelect').value || 'combined',
      weekPoolKey: $('weekPoolSelect').value || 'gemini',
      language: state.lang
    });
    renderHistory(data);
  }

  function renderUpdateBtn() {
    const c = t();
    const btn = $('updateBtn');
    if (!btn) return;
    if (state.updating) return;
    const info = state.updateInfo;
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
      btn.textContent = `v${info?.currentVersion || version}`;
      btn.title = c.updateBtnTitle;
    }
  }

  function checkUpdatePassive() {
    callHost('update.check', { force: false })
      .then(res => {
        if (!res) return;
        state.updateInfo = res;
        renderUpdateBtn();
      })
      .catch(() => {});
  }

  function positionPopover() {
    popoverShadow.host.classList.toggle('dark', isDarkTheme());
    const panel = $('panel');
    const r = badgeMount.getBoundingClientRect();
    const panelW = Math.min(472, window.innerWidth - 20);
    const left = Math.max(10, Math.min(r.left, window.innerWidth - panelW - 10));
    const top = Math.max(42, r.bottom + 6);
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
      void checkUpdatePassive();
      if (state.activeTab === 'merge') void loadSyncStatus();
      if (state.activeTab === 'monthly') void loadArchives();
    }
  }

  badgeBtn.addEventListener('click', e => {
    e.stopPropagation();
    setOpen(!state.open);
  });

  $('closeBtn').addEventListener('click', () => setOpen(false));

  popoverShadow.querySelectorAll('[data-tab]').forEach(tab => {
    tab.addEventListener('click', () => {
      const key = tab.dataset.tab;
      state.activeTab = key;
      popoverShadow.querySelectorAll('[data-tab]').forEach(tEl => tEl.classList.toggle('active', tEl === tab));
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
    if (state.activeTab === 'merge') void loadSyncStatus();
    if (state.activeTab === 'monthly') void loadArchives();
  });

  async function saveNickname() {
    const c = t();
    const val = $('nameInput').value.trim();
    if (!val) {
      if (state.overview?.config?.memberName) $('nameInput').value = state.overview.config.memberName;
      return showToast(c.nameEmpty);
    }
    if (val === state.overview?.config?.memberName) return;
    await callHost('settings.update', { memberName: val });
    await refreshOverview();
    showToast(c.nameSaved);
  }
  $('nameInput').addEventListener('blur', () => void saveNickname());
  $('nameInput').addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      e.preventDefault();
      $('nameInput').blur();
    }
  });

  $('metricSelect').addEventListener('change', async e => {
    await callHost('settings.update', { defaultMetric: e.target.value });
    await refreshOverview();
    if (state.syncData?.enabled) void loadSyncStatus();
    if (state.activeTab === 'monthly') await loadArchives();
  });

  $('refreshBtn').addEventListener('click', async () => {
    await refreshOverview(true);
    if (state.activeTab === 'merge') await loadSyncStatus();
    if (state.activeTab === 'monthly') await loadArchives();
    showToast(t().refreshed);
  });

  $('updateBtn').addEventListener('click', async () => {
    const c = t();
    const btn = $('updateBtn');
    if (state.updating) return;
    state.updating = true;
    btn.disabled = true;
    const hasPendingUpdate = Boolean(state.updateInfo?.hasUpdate);
    btn.textContent = hasPendingUpdate ? c.updatingBtn : c.checkingUpdate;
    try {
      if (hasPendingUpdate) {
        const res = await callHost('update.apply', {});
        state.updateInfo = {
          ...(state.updateInfo || {}),
          hasUpdate: false,
          currentVersion: res.toVersion,
          latestVersion: res.toVersion,
          justUpdatedTo: res.toVersion
        };
        showToast(c.updatedMsg(res.toVersion));
      } else {
        const res = await callHost('update.check', { force: true });
        state.updateInfo = res;
        showToast(res.hasUpdate ? c.updateAvailMsg(res.latestVersion) : c.upToDateMsg(res.currentVersion));
      }
    } catch (err) {
      showToast(err.message);
    } finally {
      state.updating = false;
      btn.disabled = false;
      renderUpdateBtn();
    }
  });

  $('syncCreateBtn').addEventListener('click', async () => {
    const c = t();
    const btn = $('syncCreateBtn');
    btn.disabled = true;
    btn.textContent = c.syncCreatingBtn;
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
    } finally {
      btn.disabled = false;
      btn.textContent = t().syncCreateBtn;
    }
  });

  $('syncJoinBtn').addEventListener('click', async () => {
    const c = t();
    const bindCode = $('syncJoinInput').value.trim();
    if (!bindCode) return showToast(c.syncNeedBindCode);
    const btn = $('syncJoinBtn');
    btn.disabled = true;
    btn.textContent = c.syncJoiningBtn;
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
    } finally {
      btn.disabled = false;
      btn.textContent = t().syncJoinBtn;
    }
  });

  async function saveInterval() {
    const intervalMin = Number($('syncIntervalInput2').value) || 15;
    if (intervalMin === state.syncData?.intervalMin) return;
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
  }
  $('syncIntervalInput2').addEventListener('change', () => void saveInterval());

  $('syncNowBtn').addEventListener('click', async () => {
    const c = t();
    const btn = $('syncNowBtn');
    btn.disabled = true;
    btn.textContent = c.syncingBtn;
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
    } finally {
      btn.disabled = false;
      btn.textContent = t().syncNowBtn;
    }
  });

  $('syncCopyInviteBtn').addEventListener('click', async () => {
    try {
      const res = await callHost('sync.getInvitePrompt', { language: state.lang });
      if (res?.invitePrompt) await copyText(res.invitePrompt, t().syncInviteCopiedMsg);
    } catch (err) {
      showToast(err.message);
    }
  });

  $('syncCopyBindBtn').addEventListener('click', async () => {
    const res = await callHost('sync.getBindCode', { language: state.lang });
    if (res?.bindCode) void copyText(res.bindCode);
  });

  $('syncLeaveBtn').addEventListener('click', async () => {
    const res = await callHost('sync.leave', { language: state.lang });
    renderSync(res);
    showToast(t().syncLeftMsg);
  });

  $('mergeTbody').addEventListener('click', async e => {
    const mergeBtn = e.target.closest('.member-merge-btn');
    if (mergeBtn) {
      const remRaw = $('overrideRemInput').value.trim();
      const overrideRemainingFraction = remRaw === '' ? null : Math.max(0, Math.min(1, Number(remRaw) / 100));
      mergeBtn.disabled = true;
      try {
        const res = await callHost('sync.mergeMember', {
          sourceMemberId: mergeBtn.dataset.srcId,
          targetMemberId: mergeBtn.dataset.dstId,
          poolKey: $('mergePoolSelect').value,
          metric: $('metricSelect').value,
          overrideRemainingFraction,
          language: state.lang
        });
        renderSync(res);
        showToast(t().memberMergedMsg(mergeBtn.dataset.mergeName || ''));
      } catch (err) {
        mergeBtn.disabled = false;
        showToast(err.message);
      }
      return;
    }

    const unmergeEl = e.target.closest('[data-unmerge-id]');
    if (unmergeEl) {
      const remRaw = $('overrideRemInput').value.trim();
      const overrideRemainingFraction = remRaw === '' ? null : Math.max(0, Math.min(1, Number(remRaw) / 100));
      try {
        const res = await callHost('sync.unmergeMember', {
          memberId: unmergeEl.dataset.unmergeId,
          poolKey: $('mergePoolSelect').value,
          metric: $('metricSelect').value,
          overrideRemainingFraction,
          language: state.lang
        });
        renderSync(res);
        showToast(t().memberUnmergedMsg(unmergeEl.dataset.unmergeName || ''));
      } catch (err) {
        showToast(err.message);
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
    const remRaw = $('overrideRemInput').value.trim();
    const overrideRemainingFraction = remRaw === '' ? null : Math.max(0, Math.min(1, Number(remRaw) / 100));
    btn.disabled = true;
    try {
      const res = await callHost('sync.removeMember', {
        memberId,
        memberIds,
        poolKey: $('mergePoolSelect').value,
        metric: $('metricSelect').value,
        overrideRemainingFraction,
        language: state.lang
      });
      renderSync(res);
      showToast(t().memberRemovedMsg(memberName));
    } catch (err) {
      btn.disabled = false;
      showToast(err.message);
    }
  });

  $('mergePoolSelect').addEventListener('change', () => {
    if (state.syncData?.enabled) void loadSyncStatus();
  });

  $('overrideRemInput').addEventListener('change', () => {
    if (state.syncData?.enabled) void loadSyncStatus();
  });

  $('copySummaryBtn').addEventListener('click', () => {
    if (state.syncData?.summaryText) void copyText(state.syncData.summaryText);
  });

  $('saveArchiveBtn').addEventListener('click', async () => {
    const c = t();
    if (!state.syncData?.reports?.length) return showToast(c.needMerge);
    await callHost('archives.save', {
      weekKey: state.syncData.merged.weekKey,
      poolKey: state.syncData.merged.poolKey,
      overrideRemainingFraction: state.syncData.merged.remainingSource === 'manual'
        ? state.syncData.merged.remainingFraction
        : null,
      reports: state.syncData.reports
    });
    showToast(c.archived);
  });

  popoverShadow.querySelectorAll('[data-hview]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.historyView = btn.dataset.hview || 'monthly';
      if (state.historyData) renderHistory(state.historyData);
      else void loadArchives();
    });
  });

  $('monthSelect').addEventListener('change', () => void loadArchives());
  $('weekSelect').addEventListener('change', () => void loadArchives());
  $('summaryPoolSelect').addEventListener('change', () => void loadArchives());
  $('weekPoolSelect').addEventListener('change', () => void loadArchives());
  $('copyHistoryBtn').addEventListener('click', () => {
    const d = state.historyData;
    const text = state.historyView === 'weekly'
      ? d?.weekly?.summaryText
      : (state.historyView === 'total' ? d?.total?.summaryText : d?.monthly?.summaryText);
    if (text) void copyText(text);
  });
  $('deleteWeekBtn').addEventListener('click', async () => {
    const id = $('weekSelect').value;
    if (!id) return;
    await callHost('archives.delete', { id });
    $('weekSelect').value = '';
    await loadArchives();
    showToast(t().deleted);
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
    buildStamp,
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
