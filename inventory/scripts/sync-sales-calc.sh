#!/usr/bin/env bash
# 상담 파일 넷(계산 sales-calc.js · 글 도우미 sales-text.js · 입력 칸 표 consult-fields.js · 덧 규칙 consult-extra.js)과
# 판매 접수 칸 slip-fields.js(판매 ②), 단가표 계산 price-calc.js · 단가표 칸 price-box.js(판매 ④), 붙여 넣은 글 읽기
# paste-read.js · 접수의 손님 글 나누기 customer-split.js를 PC 정본
# (inventory/server/pc/)에서 앱(inventory/app/ui/inv/)으로 그대로 복사해요.
# 정본을 고친 뒤 돌려요. 파일이 다르면 계산 시험(app copy is byte-equal)과 앱 정적 시험이 알려 줘요.
set -euo pipefail
ROOT="$(git rev-parse --show-toplevel)"
for f in sales-calc.js sales-text.js consult-fields.js consult-extra.js slip-fields.js price-calc.js price-box.js paste-read.js customer-split.js; do cp "$ROOT/inventory/server/pc/$f" "$ROOT/inventory/app/ui/inv/$f"; done
echo "앱 상담·접수·단가표·붙여넣기 파일 아홉을 맞췄어요"
