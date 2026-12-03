**简体中文** | [English](./README_EN.md)

# agy-family-quota（Antigravity 家庭周额度统计插件）

一个专为 **Antigravity 家庭组** 打造的零后端、零依赖补充插件。每一位家庭成员安装后，都能在本机直接统计自己消耗的 Token 占**家庭周总额度（100%）的百分比**，并通过极简的**超短离线口令（`FQ2:...`）**在微信/QQ群里一键汇总全组比例，无需自建服务器，也不上传任何对话内容或账号邮箱。

> 本插件与 `agy-powertools` 完全解耦：可独立安装运行在空白 Antigravity 上；若已安装 `agy-powertools`，则会自动复用其周额度剩余比例与重置周期，并挂载到顶部栏最左侧（`5h` 指标旁）。

---

## 核心特性

1. **以「本周总额度 100%」为基准的准确占比**
   - 根据本机或成员口令带回的周额度剩余比例 $r$，本周全组已用周额度为 $(1 - r) \times 100\%$。
   - 每位成员占本周总额度的百分比：
     $$\text{周总额度占比}_i = \frac{\text{成员消耗}_i}{\sum \text{全组消耗}} \times (1 - r) \times 100\%$$
   - 所有成员占比之和 + 剩余周额度 = `100%`，闭环清晰。
2. **超短离线口令 + 群聊一键合并**
   - 采用紧凑二进制编码生成约 **50~70 字符**的 `FQ2:...` 短口令（同时向下兼容旧版 `AGYFQ1:...`），发群干净利落。
   - 任意成员把微信群里包含多条口令的**整段聊天记录**直接粘贴进面板，自动识别提取、按成员去重并绘制堆叠占比条。
3. **中英文一键切换**
   - 顶栏悬浮面板、右侧边栏面板、群聊播报文本与 CLI 均支持 **简体中文 / English** 一键切换，设置自动持久化。
4. **3 种计量口径随时切换**
   - **有效 Token（默认推荐）**：`输入 + 输出 + 10% × 缓存读取`，避免高缓存命中把裸 Token 虚高放大，最接近真实额度扣减比例。
   - **总 Token**：`输入 + 缓存读取 + 输出` 全量统计。
   - **非缓存 Token**：仅 `输入 + 输出`。
5. **严格隐私保护**
   - 全部解析在本地只读完成，不修改 `conversations/*.db`。
   - 生成的 `FQ2:...` 口令仅含昵称、随机成员 ID、周期时间戳、聚合 Token 数和剩余比例，**绝不包含邮箱明文、文件路径或对话内容**。

---

## 快速安装

要求本机已安装 **Node.js >= 22.5**（内置 `node:sqlite`，无需 `npm install`）。

### Windows (PowerShell)
```powershell
git clone https://github.com/p1218860560-png/agy-family-quota.git
cd agy-family-quota
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

### macOS / Linux
```bash
git clone https://github.com/p1218860560-png/agy-family-quota.git
cd agy-family-quota
chmod +x ./install.sh ./uninstall.sh
./install.sh
```

安装后重启 Antigravity（或在插件管理页启用 **家庭周额度**），即可在**顶部栏最左侧（`5h` 指标旁）**看到常驻周额度圆环徽章，点击直接展开悬浮面板；同时也可在右侧边栏打开「家庭周额度」面板，或在对话中直接让助手帮你查看/生成/合并口令。

---

## 每周家庭协作流程

1. **平时使用**：每位家庭成员正常使用 Antigravity（无需额外操作）。
2. **周末/重置前汇总**：
   - 各成员打开面板 → 修改自己的昵称（如 `爸爸`、`小明`）→ 点击 **「复制本周口令发群」**，把 `FQ2:...` 发到家庭群。
   - 任意一人打开面板 **「家庭合并」** → 把群聊记录整段粘贴进来 → 点击 **「计算本周占比」** → 点击 **「复制群聊播报」** 发回群里，或点击 **「归档本周记录」** 保存到月度账本。

---

## 命令行（CLI）用法

```bash
# 查看本机本周统计
node ~/.gemini/config/plugins/agy-family-quota/scripts/cli.mjs status

# 设置昵称并导出本周发群超短口令
node ~/.gemini/config/plugins/agy-family-quota/scripts/cli.mjs export --name "小明"

# 切换默认语言（zh-CN 或 en）
node ~/.gemini/config/plugins/agy-family-quota/scripts/cli.mjs set-lang en

# 合并群聊文本中的多条口令（并自动包含自己本机数据）
node ~/.gemini/config/plugins/agy-family-quota/scripts/cli.mjs merge "<整段群聊文本>" --include-self --pool gemini
```

---

## 卸载

- Windows：`powershell -ExecutionPolicy Bypass -File .\uninstall.ps1`
- macOS / Linux：`./uninstall.sh`

（默认保留历史周报归档；如需彻底删除数据请追加 `--purge-data`）
