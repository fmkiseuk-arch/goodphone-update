#!/usr/bin/env bash
# 상담 계산 파일을 PC 정본(inventory/server/pc/sales-calc.js)에서 앱(inventory/app/ui/inv/sales-calc.js)으로 그대로 복사해요.
# 정본을 고친 뒤 돌려요. 두 파일이 다르면 계산 시험(app copy is byte-equal)과 앱 정적 시험이 알려 줘요.
set -euo pipefail
ROOT="$(git rev-parse --show-toplevel)"
cp "$ROOT/inventory/server/pc/sales-calc.js" "$ROOT/inventory/app/ui/inv/sales-calc.js"
echo "앱 계산 파일을 맞췄어요"
