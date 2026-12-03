[简体中文](./README.md) | **English**

# agy-family-quota (Antigravity Family Weekly Quota Tracker)

A zero-backend, zero-dependency companion plugin for **Antigravity Family Groups**. Each family member installs it locally to measure how much of the **weekly quota pool (100%)** they personally consumed, then shares a **compact offline token (`FQ2:...`)** in group chat so anyone can merge and view everyone's exact percentage—without any backend server, email exposure, or chat history upload.

> Fully decoupled from `agy-powertools`: works standalone on a fresh Antigravity install, and automatically reuses `agy-powertools` weekly quota remaining % & cycle timestamps (plus mounts a live badge at the far left of the top toolbar) when `agy-powertools` is present.

---

## Key Features

1. **Exact % Share of the 100% Weekly Quota**
   - Given the latest sampled (or manually entered) remaining weekly quota fraction $r$, total group usage is $(1 - r) \times 100\%$.
   - Each member's percentage of the total weekly quota:
     $$\text{Weekly Quota Share}_i = \frac{\text{Member Usage}_i}{\sum \text{Group Usage}} \times (1 - r) \times 100\%$$
   - All member shares + remaining quota always sum cleanly to `100%`.
2. **Compact Offline Token (`FQ2:...`) & Instant Chat Merge**
   - Uses compact binary + varint encoding (~50–70 chars) while staying backward-compatible with legacy `AGYFQ1:...` tokens.
   - Paste an entire family group chat snippet containing multiple tokens; the plugin extracts, deduplicates per member, and renders a stacked breakdown bar.
3. **One-Click Chinese / English Switch**
   - Switch between **简体中文** and **English** directly from the toolbar popover, sidebar panel, or CLI (`set-lang`), synced across UI and generated chat summaries.
4. **3 Token Accounting Metrics**
   - **Effective Tokens (Recommended)**: `Input + Output + 10% × CacheRead`, avoiding inflated raw counts from high cache hits.
   - **Total Tokens**: `Input + CacheRead + Output`.
   - **Non-Cache Tokens**: `Input + Output`.
5. **Privacy First**
   - Read-only local parsing of `conversations/*.db`.
   - Exported `FQ2:...` tokens contain only nickname, random member ID, cycle timestamps, aggregated token counts, and remaining fraction—**never emails, file paths, or prompts**.

---

## Quick Install

Requires **Node.js >= 22.5** (built-in `node:sqlite`, no `npm install` needed).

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

Restart Antigravity (or enable **Family Quota** in Customizations) to see the weekly quota ring badge on the **far left of the top toolbar**, or open the **Family Quota** sidebar panel.

---

## Weekly Workflow

1. Each member clicks **Copy Weekly Token** (`FQ2:...`) and drops it into the family chat.
2. Anyone opens **Family Merge**, pastes the whole chat log, clicks **Calculate Share**, and copies the summary back to the group or clicks **Archive Week** for monthly tracking.

---

## CLI Usage

```bash
# Inspect local weekly usage
node ~/.gemini/config/plugins/agy-family-quota/scripts/cli.mjs status

# Set nickname and export a compact FQ2 token
node ~/.gemini/config/plugins/agy-family-quota/scripts/cli.mjs export --name "Alex"

# Switch language (zh-CN or en)
node ~/.gemini/config/plugins/agy-family-quota/scripts/cli.mjs set-lang en

# Merge group chat tokens (including local usage)
node ~/.gemini/config/plugins/agy-family-quota/scripts/cli.mjs merge "<chat log>" --include-self --pool gemini --lang en
```

---

## Uninstall

- Windows: `powershell -ExecutionPolicy Bypass -File .\uninstall.ps1`
- macOS / Linux: `./uninstall.sh`

(Historical weekly archives are preserved by default; pass `--purge-data` to remove them.)
