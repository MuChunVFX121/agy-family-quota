#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
echo "正在安装 agy-family-quota（家庭周额度统计插件）..."
node "${SCRIPT_DIR}/scripts/install.mjs"
