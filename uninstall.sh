#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
echo "正在卸载 agy-family-quota..."
node "${SCRIPT_DIR}/scripts/install.mjs" --uninstall "$@"
