#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
node_modules/.bin/tsc -p tsconfig.audit.json
python3 -B tests/v2/audit-import.py
for suite in tests/v2/audit-*.test.mjs; do
  printf '\n%s\n' "$suite"
  node "$suite"
done
