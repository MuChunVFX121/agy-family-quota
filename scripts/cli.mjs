#!/usr/bin/env node
import { createFamilyStore } from '../lib/store.mjs';
import { getPluginDataDir } from '../lib/paths.mjs';
import { collectLocalOverview } from '../lib/web-ui.mjs';
import { formatPct, formatTokens } from '../lib/calculator.mjs';
import { getPoolLabel, normalizeLanguage } from '../lib/i18n.mjs';
import { createHostActionHandler } from '../lib/titlebar-host.mjs';

function parseArgs(argv) {
  const args = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next != null && !next.startsWith('--')) {
        flags[key] = next;
        i++;
      } else {
        flags[key] = true;
      }
    } else {
      args.push(a);
    }
  }
  return { cmd: args[0] || 'status', rest: args.slice(1), flags };
}

const { cmd, rest, flags } = parseArgs(process.argv.slice(2));
const store = createFamilyStore(getPluginDataDir());
const lang = normalizeLanguage(typeof flags.lang === 'string' ? flags.lang : store.getConfig().language);
const handleAction = createHostActionHandler();

if (cmd === 'set-lang') {
  const target = rest[0] || flags.lang;
  if (!target) {
    console.error('用法 / Usage: cli.mjs set-lang <zh-CN|en>');
    process.exit(1);
  }
  const cfg = store.updateConfig({ language: target });
  console.log(cfg.language === 'en' ? `Language switched to: ${cfg.language}` : `语言已切换为：${cfg.language}`);
  process.exit(0);
}

if (cmd === 'set-name') {
  const name = rest.join(' ').trim() || flags.name;
  if (!name) {
    console.error(lang === 'en' ? 'Usage: cli.mjs set-name <nickname>' : '用法: cli.mjs set-name <成员昵称>');
    process.exit(1);
  }
  const cfg = store.updateConfig({ memberName: name });
  console.log(
    lang === 'en'
      ? `Updated nickname: ${cfg.memberName} (ID: ${cfg.memberId})`
      : `已更新本机昵称为：${cfg.memberName}（成员ID: ${cfg.memberId}）`
  );
  process.exit(0);
}

if (cmd === 'sync-create') {
  const intervalMin = flags.interval != null ? Number(flags.interval) : undefined;
  const res = await handleAction('sync.create', {
    intervalMin,
    poolKey: typeof flags.pool === 'string' ? flags.pool : undefined,
    language: lang
  });
  if (lang === 'en') {
    console.log(`Family room created (Interval: ${res.intervalMin}m). Share this bind code with trusted family:`);
  } else {
    console.log(`已创建零账号加密家庭组（活跃同步间隔 ${res.intervalMin} 分钟），请复制下方绑定码发给信任家人：`);
  }
  console.log(res.bindCode);
  process.exit(0);
}

if (cmd === 'sync-join') {
  const bindCode = rest[0] || flags.code;
  if (!bindCode) {
    console.error(lang === 'en' ? 'Usage: cli.mjs sync-join <FGR1:...>' : '用法: cli.mjs sync-join <FGR1:...>');
    process.exit(1);
  }
  const intervalMin = flags.interval != null ? Number(flags.interval) : undefined;
  const res = await handleAction('sync.join', {
    bindCode,
    intervalMin,
    poolKey: typeof flags.pool === 'string' ? flags.pool : undefined,
    language: lang
  });
  console.log(res.summaryText || (lang === 'en' ? 'Joined family!' : '已加入家庭并完成首次同步'));
  process.exit(0);
}

if (cmd === 'sync-interval') {
  const min = Number(rest[0] || flags.interval);
  const res = await handleAction('sync.update', { intervalMin: min, language: lang });
  console.log(
    lang === 'en'
      ? `Active sync interval updated to ${res.intervalMin} minute(s) (zero traffic when idle).`
      : `已将活跃同步间隔设为 ${res.intervalMin} 分钟（闲置无新消耗时零请求）。`
  );
  process.exit(0);
}

if (cmd === 'sync-now') {
  const res = await handleAction('sync.now', {
    forcePush: true,
    poolKey: typeof flags.pool === 'string' ? flags.pool : undefined,
    metric: typeof flags.metric === 'string' ? flags.metric : undefined,
    language: lang
  });
  console.log(res.summaryText);
  process.exit(0);
}

if (cmd === 'sync-status') {
  const res = await handleAction('sync.status', {
    poolKey: typeof flags.pool === 'string' ? flags.pool : undefined,
    metric: typeof flags.metric === 'string' ? flags.metric : undefined,
    language: lang
  });
  if (!res.enabled) {
    console.log(lang === 'en' ? 'Family sync is not bound.' : '当前未绑定家庭共享组。');
    process.exit(0);
  }
  const memberCnt = res.merged?.memberCount || res.reports.length;
  console.log(
    lang === 'en'
      ? `Family sync: ${res.bindCodeMasked} | Interval: ${res.intervalMin}m | Members: ${memberCnt} (${res.reports.length} devices)`
      : `家庭同步：${res.bindCodeMasked} | 活跃间隔：${res.intervalMin} 分钟 | 成员数：${memberCnt}（共 ${res.reports.length} 台设备）`
  );
  if (res.summaryText) console.log(res.summaryText);
  process.exit(0);
}

if (cmd === 'sync-leave') {
  await handleAction('sync.leave', { language: lang });
  console.log(lang === 'en' ? 'Left family sync group.' : '已退出家庭共享组并清理缓存。');
  process.exit(0);
}

if (cmd === 'sync-remove') {
  const memberId = String(rest[0] || flags.id || '').trim();
  if (!memberId) {
    console.error(lang === 'en' ? 'Usage: cli.mjs sync-remove <memberId>' : '用法: cli.mjs sync-remove <成员ID>');
    process.exit(1);
  }
  const res = await handleAction('sync.removeMember', {
    memberId,
    poolKey: typeof flags.pool === 'string' ? flags.pool : undefined,
    metric: typeof flags.metric === 'string' ? flags.metric : undefined,
    language: lang
  });
  console.log(
    lang === 'en'
      ? `Removed member ${memberId}. Remaining members: ${res.merged?.memberCount || res.reports.length}`
      : `已从家庭列表移除成员 ${memberId}，当前剩余成员数：${res.merged?.memberCount || res.reports.length}`
  );
  if (res.summaryText) console.log(res.summaryText);
  process.exit(0);
}

if (cmd === 'sync-merge') {
  const sourceMemberId = String(rest[0] || flags.from || '').trim();
  const targetMemberId = String(rest[1] || flags.to || '').trim();
  if (!sourceMemberId || !targetMemberId) {
    console.error(lang === 'en' ? 'Usage: cli.mjs sync-merge <sourceId> <targetId>' : '用法: cli.mjs sync-merge <源成员ID> <目标成员ID>');
    process.exit(1);
  }
  const res = await handleAction('sync.mergeMember', {
    sourceMemberId,
    targetMemberId,
    poolKey: typeof flags.pool === 'string' ? flags.pool : undefined,
    metric: typeof flags.metric === 'string' ? flags.metric : undefined,
    language: lang
  });
  console.log(
    lang === 'en'
      ? `Merged ${sourceMemberId} into ${targetMemberId}. Active members: ${res.merged?.memberCount || res.reports.length}`
      : `已将设备 ${sourceMemberId} 合并到 ${targetMemberId}，当前成员数：${res.merged?.memberCount || res.reports.length}`
  );
  if (res.summaryText) console.log(res.summaryText);
  process.exit(0);
}

if (cmd === 'sync-unmerge') {
  const memberId = String(rest[0] || flags.id || '').trim();
  if (!memberId) {
    console.error(lang === 'en' ? 'Usage: cli.mjs sync-unmerge <memberId>' : '用法: cli.mjs sync-unmerge <成员ID>');
    process.exit(1);
  }
  const res = await handleAction('sync.unmergeMember', {
    memberId,
    poolKey: typeof flags.pool === 'string' ? flags.pool : undefined,
    metric: typeof flags.metric === 'string' ? flags.metric : undefined,
    language: lang
  });
  console.log(
    lang === 'en'
      ? `Unmerged ${memberId}. Active members: ${res.merged?.memberCount || res.reports.length}`
      : `已拆分设备 ${memberId}，当前成员数：${res.merged?.memberCount || res.reports.length}`
  );
  if (res.summaryText) console.log(res.summaryText);
  process.exit(0);
}

if (cmd === 'sync-invite') {
  const res = await handleAction('sync.getInvitePrompt', { language: lang });
  console.log(res.invitePrompt);
  process.exit(0);
}

if (cmd === 'check-update') {
  const res = await handleAction('update.check', { force: true });
  if (res.hasUpdate) {
    console.log(
      lang === 'en'
        ? `Update available: v${res.currentVersion} -> v${res.latestVersion} (${res.repoUrl}). Run "node scripts/cli.mjs update" to install.`
        : `发现新版本：v${res.currentVersion} -> v${res.latestVersion}（${res.repoUrl}），可执行 node scripts/cli.mjs update 原地更新。`
    );
  } else {
    console.log(
      lang === 'en'
        ? `Already up to date (v${res.currentVersion}).`
        : `当前已是最新版本（v${res.currentVersion}）。`
    );
  }
  process.exit(0);
}

if (cmd === 'update') {
  const res = await handleAction('update.apply', {});
  console.log(
    lang === 'en'
      ? `Updated ${res.fromVersion} -> ${res.toVersion} at ${res.targetDir}. Restart Antigravity to apply.`
      : `已更新插件：v${res.fromVersion} -> v${res.toVersion}（${res.targetDir}），重启 Antigravity 后生效。`
  );
  process.exit(0);
}

if (cmd === 'status') {
  if (typeof flags.name === 'string' && flags.name.trim()) {
    store.updateConfig({ memberName: flags.name.trim() });
  }
  const ov = collectLocalOverview();
  if (lang === 'en') {
    console.log(`Member: ${ov.config.memberName} (ID: ${ov.config.memberId}) | Cycle: ${ov.report.weekKey}`);
    console.log(`Chats scanned: ${ov.stats.conversationCount} | Requests: ${ov.stats.requestCount}`);
    console.log(`Weekly quota samples: ${ov.report.powertoolsAvailable ? 'agy-powertools synced' : 'none (7d fallback)'}`);
  } else {
    console.log(`成员：${ov.config.memberName}（ID: ${ov.config.memberId}） | 周期：${ov.report.weekKey}`);
    console.log(`扫描本地会话：${ov.stats.conversationCount} 个 | 请求事件：${ov.stats.requestCount} 条`);
    console.log(`周额度采样：${ov.report.powertoolsAvailable ? '已连接 agy-powertools' : '未发现采样（按近7天统计）'}`);
  }
  console.log('---');
  for (const p of ov.report.detailedPools) {
    const label = getPoolLabel(p.key, lang);
    const fh = p.fiveHour;
    if (lang === 'en') {
      const remInfo = p.groupUsedPct != null
        ? `7d used ${formatPct(p.groupUsedPct)} (Left ${formatPct(p.remainingPct)})`
        : '7d unsampled';
      const fhInfo = fh?.groupUsedPct != null
        ? ` | 5h used ${formatPct(fh.groupUsedPct)} (Left ${formatPct(fh.remainingPct)}, local ${formatTokens(fh.usage.selectedTokens)})`
        : '';
      const estInfo = p.selfEstimate?.estimatedSelfWeeklyPct != null
        ? ` | Est. self ${formatPct(p.selfEstimate.estimatedSelfWeeklyPct)}`
        : '';
      console.log(
        `[${label}] ${remInfo} | Local: Eff ${formatTokens(p.usage.effectiveTokens)} / Total ${formatTokens(p.usage.totalTokens)} (${p.usage.req} reqs)${estInfo}${fhInfo}`
      );
    } else {
      const remInfo = p.groupUsedPct != null
        ? `周已用 ${formatPct(p.groupUsedPct)}（剩 ${formatPct(p.remainingPct)}）`
        : '周剩余未采样';
      const fhInfo = fh?.groupUsedPct != null
        ? ` | 5h已用 ${formatPct(fh.groupUsedPct)}（剩 ${formatPct(fh.remainingPct)}，本机 ${formatTokens(fh.usage.selectedTokens)}）`
        : '';
      const estInfo = p.selfEstimate?.estimatedSelfWeeklyPct != null
        ? ` | 单机估算本机占比 ${formatPct(p.selfEstimate.estimatedSelfWeeklyPct)}`
        : '';
      console.log(
        `[${label}] ${remInfo} | 本机：有效 ${formatTokens(p.usage.effectiveTokens)} / 总计 ${formatTokens(p.usage.totalTokens)}（${p.usage.req} 次）${estInfo}${fhInfo}`
      );
    }
  }
  process.exit(0);
}

console.log(`agy-family-quota CLI
Usage / 用法：
  node scripts/cli.mjs status [--name <nickname>] [--lang zh-CN|en]
  node scripts/cli.mjs set-name <nickname>
  node scripts/cli.mjs set-lang <zh-CN|en>
  node scripts/cli.mjs sync-create [--interval 15]
  node scripts/cli.mjs sync-join <FGR1:...> [--interval 15]
  node scripts/cli.mjs sync-interval <minutes>
  node scripts/cli.mjs sync-now
  node scripts/cli.mjs sync-status
  node scripts/cli.mjs sync-invite [--lang zh-CN|en]
  node scripts/cli.mjs sync-remove <memberId>
  node scripts/cli.mjs sync-merge <sourceId> <targetId>
  node scripts/cli.mjs sync-unmerge <memberId>
  node scripts/cli.mjs sync-leave
  node scripts/cli.mjs check-update
  node scripts/cli.mjs update`);
