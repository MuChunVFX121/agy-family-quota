[简体中文](./README.md) | **English**

# agy-family-quota (Antigravity Family Weekly Quota Tracker)

A zero-account, zero-backend, zero-dependency companion plugin for **Antigravity Family Groups**. Each family member installs it locally to measure their **% share of the weekly quota pool (100%)**. Simply paste a **`FGR1:...` family bind code** once so members can view each other's live weekly consumption via local E2E encryption.

> Fully decoupled from `agy-powertools`: runs standalone on a fresh Antigravity install, and automatically reuses `agy-powertools` weekly quota remaining % & cycle timestamps (plus mounts a live badge at the far left of the top toolbar) when present.

---

## Key Features

1. **Account-Free End-to-End Encrypted Family Sync**
   - **No accounts, no GitHub login, no self-hosted server**: One member clicks **Create Family & Bind Code** to generate a `FGR1:...` code, then clicks **Copy AI Invite** to share a ready-to-send prompt containing both the repo URL and family bind code—friends just paste it into their Antigravity to install and join automatically.
   - **Custom Active-Only Interval (Zero Idle Traffic)**: Configure any sync interval (1–1440 mins, default 15). Syncs **only when new local usage is detected**; sends **0 requests** when idle.
   - **Local AES-256-GCM Encryption**: Payloads are encrypted locally before leaving your machine and contain only aggregated numbers—**never emails, file paths, or chats**.
2. **Exact % Share of the 100% Weekly Quota**
   - Given the latest sampled (or manually entered) remaining weekly quota fraction $r$, total group usage is $(1 - r) \times 100\%$.
   - Each member's percentage of the total weekly quota:
     $$\text{Weekly Quota Share}_i = \frac{\text{Member Usage}_i}{\sum \text{Group Usage}} \times (1 - r) \times 100\%$$
3. **One-Click EN/ZH Switch & 3 Metrics**
   - Switch between **简体中文** and **English** across UI, chat summaries, and CLI.
   - Supports **Effective Tokens (Recommended)** (`Input + Output + 10% × CacheRead`), **Total Tokens**, and **Non-Cache Tokens**.
4. **Weekly Archives & Monthly Rollup**
   - Archive any week with one click and view cumulative monthly shares.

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

---

## Uninstall

- Windows: `powershell -ExecutionPolicy Bypass -File .\uninstall.ps1`
- macOS / Linux: `./uninstall.sh`
(Pass `--purge-data` to also remove archived weekly data.)
