---
name: family-quota
description: >-
  统计当前成员本周在 Antigravity 消耗的 Token 及占家庭周总额度的百分比，支持零账号端到端加密家庭绑定同步（FGR1:...，支持自定义活跃同步间隔且闲置零请求）、超短离线口令（FQ2:...，兼容 AGYFQ1:...）以及中英文切换。
---

# 家庭周额度统计 / Family Weekly Quota（agy-family-quota）

本插件全部解析在成员本机只读完成；开启家庭绑定同步时，仅将聚合统计数字在本地用 AES-256-GCM 端到端加密后传输，且闲置无新消耗时零网络请求。

## 常用 CLI 命令

定位已安装插件目录中的 `scripts/cli.mjs` 并运行：

1. **查看本机本周消耗**：
   ```powershell
   node "$env:USERPROFILE\.gemini\config\plugins\agy-family-quota\scripts\cli.mjs" status
   ```

2. **零账号家庭加密绑定同步（创建 / 加入 / 设间隔 / 立即同步）**：
   ```powershell
   node "$env:USERPROFILE\.gemini\config\plugins\agy-family-quota\scripts\cli.mjs" sync-create --interval 15
   node "$env:USERPROFILE\.gemini\config\plugins\agy-family-quota\scripts\cli.mjs" sync-join "FGR1:..." --interval 15
   node "$env:USERPROFILE\.gemini\config\plugins\agy-family-quota\scripts\cli.mjs" sync-interval 10
   node "$env:USERPROFILE\.gemini\config\plugins\agy-family-quota\scripts\cli.mjs" sync-now
   ```

3. **生成超短本周统计口令（离线手动发群）**：
   ```powershell
   node "$env:USERPROFILE\.gemini\config\plugins\agy-family-quota\scripts\cli.mjs" export --name "爸爸"
   ```

4. **切换中英文界面 / 播报语言**：
   ```powershell
   node "$env:USERPROFILE\.gemini\config\plugins\agy-family-quota\scripts\cli.mjs" set-lang en
   node "$env:USERPROFILE\.gemini\config\plugins\agy-family-quota\scripts\cli.mjs" set-lang zh-CN
   ```
