**简体中文** | [English](./README_EN.md)

# agy-family-quota（Antigravity 家庭周额度统计插件）

<<<<<<< HEAD
[![Version](https://img.shields.io/badge/version-v0.5.0-38bdf8.svg)](https://github.com/MuChunVFX121/agy-family-quota)
=======
[![Version](https://img.shields.io/badge/version-v0.5.2-38bdf8.svg)](https://github.com/MuChunVFX121/agy-family-quota)
>>>>>>> 7aec53b (feat: 精简模型池与历史周报，并新增检查更新与一键原地更新功能 (v0.5.2))
[![License: MIT](https://img.shields.io/badge/License-MIT-10b981.svg)](./LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.5-339933.svg)](https://nodejs.org/)
[![Dependencies](https://img.shields.io/badge/dependencies-zero-a78bfa.svg)](#架构与隐私安全说明)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-64748b.svg)](#快速安装)

一个专为 **Antigravity / Google One 家庭组与小团队** 打造的**零账号、零后端、零依赖**透明用量统计插件。每位成员安装后，都能在本机统计自己消耗的 Token 占**本周共享周额度（100%）的百分比**，并同屏查看 5 小时短期额度；只需**粘贴一次家庭绑定码（`FGR1:...`）**，全员即可通过本地端到端加密互看彼此本周占比。

> 本插件与 `agy-powertools` 完全解耦：既可在纯净 Antigravity 上独立运行，也会在检测到 `agy-powertools` 时自动复用其周池 / 5 小时采样数据，并挂载到顶部栏最左侧。

---

## 界面预览

<table>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/images/preview-my-week.png" alt="我的本周：7d 周额度与 5h 短期额度双进度条" width="460" /><br/>
      <sub><b>我的本周</b>：7d 周池 + 5h 短期额度同屏进度与本机估算</sub>
    </td>
    <td width="50%" align="center">
      <img src="./docs/images/preview-family-sync.png" alt="家庭共享：多成员占本周总额度百分比汇总" width="460" /><br/>
      <sub><b>家庭共享</b>：零账号 E2E 加密互看与全组占比堆积条</sub>
    </td>
  </tr>
</table>

> 以上预览使用模拟数据生成，不含任何真实账号或绑定码信息。

---

## 核心特性

1. **7d 周额度 + 5h 短期额度同屏可视化**
   - 每个模型池（`Claude / GPT`、`Gemini`）卡片同屏展示 **7d 周池** 与 **5h 短期窗口** 的已用 / 剩余比例、重置倒计时与本机请求数。
   - 根据本机或成员带回的周额度剩余比例 $r$，自动将本地消耗换算为**占全组本周总额度（100%）的精确百分比**：
     $$\text{周总额度占比}_i = \frac{\text{成员消耗}_i}{\sum \text{全组消耗}} \times (1 - r) \times 100\%$$
     所有成员占比之和 + 剩余周额度严格等于 `100%`。
2. **零账号端到端加密家庭互看 + AI 一键邀请**
   - **无需注册账号、无需 GitHub Token、无需自建服务器**：任意一人点击 **「创建家庭」** 生成 `FGR1:...` 家庭绑定码即可开组。
   - **复制邀请指令给朋友**：一键生成包含本仓库地址与 `FGR1:...` 家庭码的完整提示词，朋友直接发给自己的 Antigravity，AI 会自动拉取安装并完成绑定。
3. **活跃期自定义间隔同步，闲置零请求**
   - 支持自定义同步间隔（1~1440 分钟，默认 `15` 分钟）。
   - 系统在触发定时同步前会校验本地消费指纹：**仅当本机产生新的使用消耗时才上传加密汇总；Antigravity 闲置不用期间发出请求数为 `0`**。
4. **3 种计量口径 · 中英文切换 · 历史周报**
   - 支持 **有效 Token（默认推荐）**（`输入 + 输出 + 10% × 缓存读取`）、**总 Token**、**非缓存 Token**。
   - 顶部弹窗、右侧边栏、群聊播报模板与 CLI 均支持 **简体中文 / English** 一键切换。
   - 一键保存每周快照，随时按周回看各池成员占比堆积图、明细与群播报文本。

---

## 独立运行 vs 搭配 `agy-powertools`

| 能力 | 独立安装 `agy-family-quota` | 搭配 `agy-powertools` |
| :--- | :---: | :---: |
| 本机 Token 消耗按周 / 5h 窗口精确统计 | 支持 | 支持 |
| 零账号 `AES-256-GCM` 端到端加密家庭互看 | 支持 | 支持 |
| 手动填入剩余%校准全员周额度占比 | 支持 | 自动读取实时采样，免手填 |
| 7d / 5h 官方剩余比例与精确重置倒计时 | — | 自动复用实时采样数据 |
| 顶部工具栏实时进度圆环 + 悬浮弹窗 | 支持 | 支持（自动停靠 `5h` 指标左侧） |
| 历史周报归档与群聊播报 | 支持 | 支持 |

---

## 快速安装

要求本机已安装 **Node.js >= 22.5**（使用内置 `node:sqlite` 与原生 `crypto`，零第三方 `npm` 依赖）。

### 方式一：直接让你的 Antigravity 自动安装（推荐）

复制下面这段话发给你的 Antigravity 对话框即可全自动安装：

```text
请帮我从 https://github.com/MuChunVFX121/agy-family-quota 克隆并安装 agy-family-quota 插件（Windows 运行 install.ps1，macOS/Linux 运行 install.sh），完成后提醒我重启或启用插件。
```

### 方式二：命令行手动安装

**Windows (PowerShell)**
```powershell
git clone https://github.com/MuChunVFX121/agy-family-quota.git
cd agy-family-quota
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

**macOS / Linux**
```bash
git clone https://github.com/MuChunVFX121/agy-family-quota.git
cd agy-family-quota
chmod +x ./install.sh ./uninstall.sh
./install.sh
```

安装完成后重启 Antigravity（或在插件管理页启用 **家庭周额度**），即可从顶部栏最左侧圆环或右侧边栏「家庭周额度」打开面板。

---

## 架构与隐私安全说明

本插件面向开源社区审计，代码全量使用零依赖 Node.js ESM 编写，关键数据链路如下：

1. **本地只读统计，绝不读取隐私内容**
   - 仅以 `readOnly: true` 方式读取本地 `~/.gemini/antigravity/conversations/*.db`，并按 `request_id` 去重汇总各模型池 Token 计数。
   - **绝不读取或上传**对话上下文、提示词正文、项目路径或任何账号邮箱明文。
2. **离开本机前先编码再 `AES-256-GCM` 加密**
   - 本周汇总先编码为紧凑二进制 `FQ2:` 负载，随后使用 `FGR1:...` 家庭码内含的 128-bit 随机密钥在本地派生加密密钥执行 `AES-256-GCM`（`E1:`）认证加密。
   - 只有持有同一份 `FGR1:...` 绑定码的家庭成员可以解密内容。
3. **无账号盲中继 & 12 小时临时保留**
   - 默认通过匿名订阅通道（`https://ntfy.sh` 派生临时 Topic）转发密文信封，服务端仅保留约 12 小时且无法解密；本机 `sync-cache.json` 自动保存 14 天内已拉取成员数据，确保离线成员统计不丢失。
   - 如需私有部署中继，可在插件数据目录 `config.json` 中自定义 `sync.relayUrl` 指向自建 `ntfy` 实例。
4. **活跃触发 + 零后台偷跑**
   - 通过 `createSyncScheduler` 在每次定时检查前比对本地用量指纹，仅当出现增量消耗且距上次同步达到用户设定间隔时才发包，空转期零网络请求。

---

## 使用流程与常用 CLI

### 界面使用

1. **创建家庭（仅 1 人操作一次）**：打开面板 **「家庭共享」** → 设置自己的活跃同步间隔（默认 `15` 分）→ 点击 **「创建家庭」**。
2. **一键邀请朋友加入**：点击 **「复制邀请指令给朋友」** 发给家人/队友，对方粘贴给自己的 Antigravity 即可全自动安装并加入；若对方已安装，也可直接复制 `FGR1:...` 家庭码点击 **「加入」**。
3. **日常自动互看**：使用期间按间隔自动同步；随时点击 **「复制群播报」** 或 **「归档本周」**，并在 **「历史周报」** 随时回看往周明细。

### 常用 CLI 命令

```bash
node scripts/cli.mjs status               # 查看本机本周 & 5h 额度统计
node scripts/cli.mjs set-name "昵称"      # 修改展示昵称
node scripts/cli.mjs sync-create 15       # 创建家庭并设 15 分钟活跃间隔
node scripts/cli.mjs sync-join "FGR1:..." # 加入家庭并立即同步
node scripts/cli.mjs sync-invite          # 输出可发给朋友的 AI 一键安装邀请文案
node scripts/cli.mjs sync-now             # 手动立即同步一次
node scripts/cli.mjs check-update         # 检查 GitHub 是否有新版本
node scripts/cli.mjs update               # 原地更新到本地插件目录（保留数据）
```

---

## 检查更新与更新插件

- **界面一键更新**：打开面板点击右上角版本号胶囊（如 `v0.5.2`）即可检查更新；发现新版本后再次点击高亮的 **`更新 vX.Y.Z`** 按钮即可原地更新代码，**100% 保留家庭绑定码、配置与历史周报**，更新完成后重启 Antigravity 生效（面板未打开时保持 0 网络请求）。
- **CLI 更新**：在插件目录执行 `node scripts/cli.mjs check-update` / `node scripts/cli.mjs update`。
- **AI 一句话更新**：也可以直接对 Antigravity 说「帮我把 agy-family-quota 更新到 GitHub 最新版并覆盖安装」。

---

## 卸载

- **Windows**：`powershell -ExecutionPolicy Bypass -File .\uninstall.ps1`
- **macOS / Linux**：`./uninstall.sh`

（默认保留历史周报归档与配置；如需彻底清理本地数据请追加 `--purge-data`）

---

## License

基于 [MIT License](./LICENSE) 开源。
