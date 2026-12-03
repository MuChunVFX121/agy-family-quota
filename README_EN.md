[简体中文](./README.md) | **English**

# agy-family-quota (Antigravity Family Weekly Quota Tracker)

[![Version](https://img.shields.io/badge/version-v0.7.1-38bdf8.svg)](https://github.com/MuChunVFX121/agy-family-quota)
[![License: MIT](https://img.shields.io/badge/License-MIT-10b981.svg)](./LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.5-339933.svg)](https://nodejs.org/)
[![Dependencies](https://img.shields.io/badge/dependencies-zero-a78bfa.svg)](#architecture-security--privacy)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-64748b.svg)](#quick-install)

An **account-free, zero-backend, zero-dependency** companion plugin for **Antigravity / Google One Family Groups & small teams**. Every member tracks their local token consumption as an **exact % share of the shared weekly quota pool (100%)** alongside 5-hour window status—then pastes one **`FGR1:...` family bind code** to view each other's live weekly breakdown via local end-to-end encryption.

> Fully decoupled from `agy-powertools`: runs standalone on a fresh Antigravity install, and automatically reuses `agy-powertools` weekly & 5h quota sampling (plus mounts a live badge at the far left of the top toolbar) whenever present.

---

## UI Preview

<table>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/images/preview-family-sync-en.png" alt="Family Sync view showing multi-member weekly quota percentages" width="460" /><br/>
      <sub><b>Family Sync</b>: Account-free E2E encrypted multi-member weekly shares</sub>
    </td>
    <td width="50%" align="center">
      <img src="./docs/images/preview-my-week.png" alt="My Week view showing 7d weekly and 5h window progress bars" width="460" /><br/>
      <sub><b>My Week</b>: Dual 7d + 5h progress bars, reset countdowns & local estimate</sub>
    </td>
  </tr>
</table>

> Previews use fictional sample data and contain no real account details or live bind codes.

---

## Key Features

1. **Dual 7d Weekly + 5h Window Visibility**
   - Each model pool (`Claude / GPT`, `Gemini`) card displays both **7d weekly** and **5h short-window** used/remaining percentages, reset countdowns, and local request counts.
   - Using the latest sampled (or manually calibrated) remaining weekly quota fraction $r$, each member's share of the **100% shared weekly quota** is computed as:
     $$\text{Weekly Quota Share}_i = \frac{\text{Member Usage}_i}{\sum \text{Group Usage}} \times (1 - r) \times 100\%$$
     All member shares + remaining weekly quota always sum to `100%`.
2. **Account-Free E2E Encrypted Family Sync & One-Click AI Invite**
   - **No sign-ups, no GitHub tokens, no self-hosted server required**: one member clicks **Create Family** to generate a `FGR1:...` code.
   - **Copy AI Invite**: generates a self-contained prompt embedding both this repository URL and your `FGR1:...` bind code—friends just paste it into their Antigravity to install and join automatically.
3. **Custom Active-Only Sync Interval (Zero Idle Traffic)**
   - Configure any sync interval from `1` to `1440` minutes (default `15`).
   - Checks a local usage fingerprint before every sync tick: **uploads only when new local usage is detected; sends `0` requests while idle**.
4. **3 Token Metrics · EN/ZH Toggle · Live History (Monthly / Weekly / All-Time)**
   - Switch between **Effective Tokens (Recommended)** (`Input + Output + 10% × CacheRead`), **Total Tokens**, and **Non-Cache Tokens**.
   - One-click **EN / 中文** toggle across the topbar popover, sidebar UI, group summaries, and CLI.
   - **Always-Live Monthly, Weekly & All-Time Stats**: auto-persists weekly snapshots on sync and merges the live current week seamlessly, featuring a **Combined** settlement view (normalized across Gemini and Claude/GPT by weekly quota % points to 100%) for fair end-of-month cost sharing.

---

## Standalone vs. with `agy-powertools`

| Capability | Standalone `agy-family-quota` | With `agy-powertools` |
| :--- | :---: | :---: |
| Local token aggregation across 7d & 5h windows | Yes | Yes |
| Account-free `AES-256-GCM` E2E encrypted family sync | Yes | Yes |
| Live 7d & 5h remaining % + exact reset countdowns | **Yes (Native Self-Sampling)** | Auto-selects freshest sample |
| Group weekly quota share math (members + left = 100%) | Yes | Yes |
| Topbar progress ring & compact popover UI | Yes | Yes (docked left of `5h` badge) |
| Live monthly settlement, weekly & all-time history | Yes | Yes |

---

## Quick Install

Requires **Node.js >= 22.5** (uses built-in `node:sqlite` and `node:crypto` with zero external `npm` dependencies).

### Option 1: Ask Your Antigravity to Install (Recommended)

Copy and paste this prompt into your Antigravity chat:

```text
Please clone and install https://github.com/MuChunVFX121/agy-family-quota (run install.ps1 on Windows or install.sh on macOS/Linux), then let me know when to restart or enable the plugin.
```

### Option 2: Manual CLI Install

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

Restart Antigravity (or enable **Family Quota** in Plugin Manager), then open the panel from the leftmost toolbar ring or the sidebar panel.

---

## Architecture, Security & Privacy

Designed as a small, auditable, zero-dependency ESM codebase:

1. **Read-Only Local SQLite Aggregation**
   - Opens `~/.gemini/antigravity/conversations/*.db` in `readOnly: true` mode and deduplicates requests by `request_id` to aggregate per-pool token counts.
   - **Never reads or transmits** prompt text, chat histories, local file paths, or account email addresses.
2. **Local Compression & `AES-256-GCM` Encryption**
   - Serializes weekly totals into a compact binary `FQ2:` payload, then encrypts locally with `AES-256-GCM` (`E1:`) using a key derived from the 128-bit secret inside `FGR1:...`.
   - Only members holding the exact `FGR1:...` bind code can decrypt shared reports.
3. **Ephemeral Blind Relay & Custom Self-Hosting**
   - Uses an ephemeral derived topic on `https://ntfy.sh` (~12h server retention, zero server-side decryption capability), backed by a local 14-day `sync-cache.json`.
   - Set `sync.relayUrl` in your plugin `config.json` to point to any self-hosted `ntfy` server.
4. **Zero-Idle-Traffic Scheduler**
   - `createSyncScheduler` skips network calls unless local usage deltas exist and the configured active interval has elapsed.

---

## Workflow & CLI Quick Reference

```bash
node scripts/cli.mjs status               # Inspect local 7d & 5h stats
node scripts/cli.mjs set-name "Alice"     # Set display nickname
node scripts/cli.mjs sync-create 15       # Create family with 15m active interval
node scripts/cli.mjs sync-join "FGR1:..." # Join an existing family & sync
node scripts/cli.mjs sync-invite          # Print ready-to-send AI invite prompt
node scripts/cli.mjs sync-now             # Trigger immediate sync
node scripts/cli.mjs check-update         # Check GitHub for newer release
node scripts/cli.mjs update               # Self-update in place (preserves local data)
```

---

## Updating

- **In-App One-Click Update**: Click the version pill (e.g., `v0.5.2`) in the top-right of the panel to check GitHub; when an update is available, click the highlighted **`Update vX.Y.Z`** button to update in place while **preserving your config, bind code, and weekly archives**, then restart Antigravity (sends 0 background requests when panel is closed).
- **CLI**: Run `node scripts/cli.mjs check-update` or `node scripts/cli.mjs update`.
- **Ask AI**: Tell Antigravity `"Please update agy-family-quota to the latest GitHub version in place"`.

---

## Uninstall

- **Windows**: `powershell -ExecutionPolicy Bypass -File .\uninstall.ps1`
- **macOS / Linux**: `./uninstall.sh`

(Weekly archives and config are preserved by default; pass `--purge-data` to wipe all plugin data.)

---

## License

Released under the [MIT License](./LICENSE).
