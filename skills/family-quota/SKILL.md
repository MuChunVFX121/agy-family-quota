---
name: family-quota
description: >-
  统计当前成员本周在 Antigravity 消耗的 Token 及占家庭周总额度的百分比，生成用于发群的离线口令（FQ2:...，兼容 AGYFQ1:...），或合并多名家庭成员的口令计算出每人占本周总额度的百分比。支持中英文切换（--lang zh-CN|en）。
---

# 家庭周额度统计 / Family Weekly Quota（agy-family-quota）

本插件全部数据仅在成员本机计算，不联网、不上传任何对话原文或邮箱地址。

## 常用 CLI 命令

定位已安装插件目录中的 `scripts/cli.mjs` 并运行：

1. **查看本机本周消耗与单机估算参考**：
   ```bash
   node "$HOME/.gemini/config/plugins/agy-family-quota/scripts/cli.mjs" status
   ```
   Windows PowerShell：
   ```powershell
   node "$env:USERPROFILE\.gemini\config\plugins\agy-family-quota\scripts\cli.mjs" status
   ```

2. **生成超短本周统计口令（直接发到家庭群）**：
   ```bash
   node "$HOME/.gemini/config/plugins/agy-family-quota/scripts/cli.mjs" export --name "爸爸"
   ```

3. **切换中英文界面 / 播报语言**：
   ```bash
   node "$HOME/.gemini/config/plugins/agy-family-quota/scripts/cli.mjs" set-lang en
   node "$HOME/.gemini/config/plugins/agy-family-quota/scripts/cli.mjs" set-lang zh-CN
   ```

4. **合并家庭群聊中的口令（支持整段聊天记录混合提取 `FQ2:` 与 `AGYFQ1:`）**：
   ```bash
   node "$HOME/.gemini/config/plugins/agy-family-quota/scripts/cli.mjs" merge "<粘贴的群聊文本>" --include-self --pool gemini --metric effective --lang zh-CN
   ```
   - `--pool` 可选：`gemini`（默认）、`3p`、`argon`、`all`
   - `--metric` 可选：`effective`（默认，有效 Token）、`total`（总 Token）、`nonCache`（非缓存 Token）
   - `--remaining <0~1>` 可选：手动校准剩余周额度比例（例如剩余 40% 传 `--remaining 0.4`）
   - `--lang` 可选：`zh-CN`、`en`
