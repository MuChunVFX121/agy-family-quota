---
name: family-quota
description: >-
  统计当前成员本周在 Antigravity 消耗的 Token 及占家庭周总额度的百分比，生成用于发群的离线口令（AGYFQ1:...），或合并多名家庭成员的口令计算出每人占本周总额度的百分比。当用户询问本周家庭额度、生成周报口令或合并群聊口令时使用。
---

# 家庭周额度统计（agy-family-quota）

本插件全部数据仅在成员本机计算，不联网、不上传任何对话原文或邮箱地址。

## 常用 CLI 命令

定位已安装插件目录（或当前仓库目录）中的 `scripts/cli.mjs` 并运行：

1. **查看本机本周消耗与单机估算参考**：
   ```bash
   node "$HOME/.gemini/config/plugins/agy-family-quota/scripts/cli.mjs" status
   ```
   Windows PowerShell：
   ```powershell
   node "$env:USERPROFILE\.gemini\config\plugins\agy-family-quota\scripts\cli.mjs" status
   ```

2. **生成本周统计口令（直接发到家庭群）**：
   ```bash
   node "$HOME/.gemini/config/plugins/agy-family-quota/scripts/cli.mjs" export --name "爸爸"
   ```

3. **合并家庭群聊中的口令（支持整段聊天记录直接作为参数或文件传入）**：
   ```bash
   node "$HOME/.gemini/config/plugins/agy-family-quota/scripts/cli.mjs" merge "<粘贴的群聊文本>" --include-self --pool gemini --metric effective
   ```
   - `--pool` 可选：`gemini`（默认）、`3p`、`argon`、`all`
   - `--metric` 可选：`effective`（默认，有效 Token）、`total`（总 Token）、`nonCache`（非缓存 Token）
   - `--remaining <0~1>` 可选：手动校准剩余周额度比例（例如剩余 40% 传 `--remaining 0.4`）

4. **打开可视化侧边栏面板**：
   在回复中给出 `[家庭周额度面板](sidecar://agy-family-quota/family-quota/)` 方便用户一键打开图形面板查看堆叠占比条和历史月报。
