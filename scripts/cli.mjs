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

if (cmd === 'set-name') {
  const name = rest.join(' ').trim() || flags.name;
  if (!name) {
    console.error('用法: cli.mjs set-name <成员昵称>');
    process.exit(1);
  }
  const cfg = store.updateConfig({ memberName: name });
  console.log(`已更新本机昵称为：${cfg.memberName}（成员ID: ${cfg.memberId}）`);
  process.exit(0);
}

if (cmd === 'status') {
  if (typeof flags.name === 'string' && flags.name.trim()) {
    store.updateConfig({ memberName: flags.name.trim() });
  }
  const ov = collectLocalOverview();
  console.log(`成员：${ov.config.memberName}（ID: ${ov.config.memberId}） | 周期：${ov.report.weekKey}`);
  console.log(`扫描本地会话：${ov.stats.conversationCount} 个 | 请求事件：${ov.stats.requestCount} 条`);
  console.log(`周额度采样：${ov.report.powertoolsAvailable ? '已连接 agy-powertools' : '未发现采样（按近7天统计）'}`);
  console.log('---');
  for (const p of ov.report.detailedPools) {
    const remInfo = p.groupUsedPct != null
      ? `全组已用 ${formatPct(p.groupUsedPct)}（剩余 ${formatPct(p.remainingPct)}）`
      : '剩余比例未采样';
    const estInfo = p.selfEstimate?.estimatedSelfWeeklyPct != null
      ? ` | 单机估算本机占周总额度 ${formatPct(p.selfEstimate.estimatedSelfWeeklyPct)}`
      : '';
    console.log(
      `[${p.label}] ${remInfo} | 本机消耗：有效 ${formatTokens(p.usage.effectiveTokens)} / 总计 ${formatTokens(p.usage.totalTokens)}（${p.usage.req} 次请求）${estInfo}`
    );
  }
  process.exit(0);
}

if (cmd === 'export') {
  if (typeof flags.name === 'string' && flags.name.trim()) {
    store.updateConfig({ memberName: flags.name.trim() });
  }
  const ov = collectLocalOverview();
  console.log(`成员：${ov.config.memberName} | 周期：${ov.report.weekKey}`);
  console.log('请复制下方口令发到家庭群：');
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
    console.error('未发现有效口令（AGYFQ1:...）。请传入群聊粘贴文本、文件路径或加上 --include-self。');
    process.exit(1);
  }

  const overrideRemainingFraction = flags.remaining != null ? Number(flags.remaining) : null;
  const merged = mergeFamilyReports({
    reports,
    poolKey: typeof flags.pool === 'string' ? flags.pool : 'gemini',
    metric: typeof flags.metric === 'string' ? flags.metric : 'effective',
    overrideRemainingFraction
  });

  console.log(formatGroupSummaryText(merged));
  if (extracted.errors.length > 0) {
    console.error(`\n注意：有 ${extracted.errors.length} 条损坏口令已自动跳过。`);
  }
  process.exit(0);
}

console.log(`agy-family-quota CLI
用法：
  node scripts/cli.mjs status [--name 昵称]
  node scripts/cli.mjs export [--name 昵称]
  node scripts/cli.mjs set-name <昵称>
  node scripts/cli.mjs merge "<群聊文本或文件路径>" [--include-self] [--pool gemini|3p|argon|all] [--metric effective|total|nonCache] [--remaining 0.4]`);
