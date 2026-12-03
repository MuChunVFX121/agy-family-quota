#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';
import { createFamilyStore } from '../lib/store.mjs';
import { getPluginDataDir } from '../lib/paths.mjs';
import { collectLocalOverview } from '../lib/web-ui.mjs';
import { extractTokensFromText } from '../lib/token-codec.mjs';
import {
  formatGroupSummaryText,
  formatPct,
  formatTokens,
  mergeFamilyReports
} from '../lib/calculator.mjs';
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
  console.log(
    lang === 'en'
      ? `Family sync: ${res.bindCodeMasked} | Interval: ${res.intervalMin}m | Members: ${res.reports.length}`
      : `家庭同步：${res.bindCodeMasked} | 活跃间隔：${res.intervalMin} 分钟 | 成员数：${res.reports.length}`
  );
  if (res.summaryText) console.log(res.summaryText);
  process.exit(0);
}

if (cmd === 'sync-leave') {
  await handleAction('sync.leave', { language: lang });
  console.log(lang === 'en' ? 'Left family sync group.' : '已退出家庭共享组并清理缓存。');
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
    if (lang === 'en') {
      const remInfo = p.groupUsedPct != null
        ? `Group used ${formatPct(p.groupUsedPct)} (Left ${formatPct(p.remainingPct)})`
        : 'Remaining unsampled';
      const estInfo = p.selfEstimate?.estimatedSelfWeeklyPct != null
        ? ` | Est. self ${formatPct(p.selfEstimate.estimatedSelfWeeklyPct)}`
        : '';
      console.log(
        `[${label}] ${remInfo} | Local: Eff ${formatTokens(p.usage.effectiveTokens)} / Total ${formatTokens(p.usage.totalTokens)} (${p.usage.req} reqs)${estInfo}`
      );
    } else {
      const remInfo = p.groupUsedPct != null
        ? `全组已用 ${formatPct(p.groupUsedPct)}（剩余 ${formatPct(p.remainingPct)}）`
        : '剩余比例未采样';
      const estInfo = p.selfEstimate?.estimatedSelfWeeklyPct != null
        ? ` | 单机估算本机占周总额度 ${formatPct(p.selfEstimate.estimatedSelfWeeklyPct)}`
        : '';
      console.log(
        `[${label}] ${remInfo} | 本机消耗：有效 ${formatTokens(p.usage.effectiveTokens)} / 总计 ${formatTokens(p.usage.totalTokens)}（${p.usage.req} 次请求）${estInfo}`
      );
    }
  }
  process.exit(0);
}

if (cmd === 'export') {
  if (typeof flags.name === 'string' && flags.name.trim()) {
    store.updateConfig({ memberName: flags.name.trim() });
  }
  const ov = collectLocalOverview();
  if (lang === 'en') {
    console.log(`Member: ${ov.config.memberName} | Cycle: ${ov.report.weekKey}`);
    console.log('Copy the token below and share it in your family chat:');
  } else {
    console.log(`成员：${ov.config.memberName} | 周期：${ov.report.weekKey}`);
    console.log('请复制下方口令发到家庭群：');
  }
  console.log(ov.token);
  process.exit(0);
}

if (cmd === 'merge') {
  const inputArg = rest.join(' ');
  const rawText = inputArg && existsSync(inputArg) ? readFileSync(inputArg, 'utf8') : inputArg;
  const extracted = extractTokensFromText(rawText || '');
  const reports = [...extracted.reports];

  if (flags['include-self']) {
    const self = collectLocalOverview();
    const idx = reports.findIndex(r => r.memberId === self.report.memberId);
    if (idx >= 0) reports[idx] = self.report;
    else reports.push(self.report);
  }

  if (reports.length === 0) {
    console.error(
      lang === 'en'
        ? 'No valid tokens (FQ2:... / AGYFQ1:...) found. Pass chat text, file path, or --include-self.'
        : '未发现有效口令（FQ2:... / AGYFQ1:...）。请传入群聊粘贴文本、文件路径或加上 --include-self。'
    );
    process.exit(1);
  }

  const overrideRemainingFraction = flags.remaining != null ? Number(flags.remaining) : null;
  const merged = mergeFamilyReports({
    reports,
    poolKey: typeof flags.pool === 'string' ? flags.pool : 'gemini',
    metric: typeof flags.metric === 'string' ? flags.metric : 'effective',
    overrideRemainingFraction,
    language: lang
  });

  console.log(formatGroupSummaryText(merged, lang));
  if (extracted.errors.length > 0) {
    console.error(
      lang === 'en'
        ? `\nNote: ${extracted.errors.length} invalid token(s) skipped.`
        : `\n注意：有 ${extracted.errors.length} 条损坏口令已自动跳过。`
    );
  }
  process.exit(0);
}

console.log(`agy-family-quota CLI
Usage / 用法：
  node scripts/cli.mjs status [--name <nickname>] [--lang zh-CN|en]
  node scripts/cli.mjs export [--name <nickname>] [--lang zh-CN|en]
  node scripts/cli.mjs set-name <nickname>
  node scripts/cli.mjs set-lang <zh-CN|en>
  node scripts/cli.mjs sync-create [--interval 15]
  node scripts/cli.mjs sync-join <FGR1:...> [--interval 15]
  node scripts/cli.mjs sync-interval <minutes>
  node scripts/cli.mjs sync-now
  node scripts/cli.mjs sync-status
  node scripts/cli.mjs sync-leave
  node scripts/cli.mjs merge "<chat text or file>" [--include-self] [--pool gemini|3p|argon|all] [--metric effective|total|nonCache] [--remaining 0.4] [--lang zh-CN|en]`);
