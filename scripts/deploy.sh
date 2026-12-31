#!/usr/bin/env bash
# lotto-645-analyzer 배포 스크립트
# 빈 공개 저장소(hw3238/lotto-645-analyzer)가 만들어진 뒤 저장소 루트에서 실행하면
# main 브랜치 push + GitHub Pages 활성화까지 한 번에 처리한다.
#
#   bash scripts/deploy.sh            # 기본 저장소 hw3238/lotto-645-analyzer
#   REPO=hw3238/다른이름 bash scripts/deploy.sh
set -euo pipefail

REPO="${REPO:-hw3238/lotto-645-analyzer}"

if ! git remote get-url origin >/dev/null 2>&1; then
  git remote add origin "https://github.com/${REPO}.git"
fi

git push -u origin HEAD:main

# GitHub Pages 활성화 (이미 활성화되어 있으면 409 — 무시)
gh api --method POST "repos/${REPO}/pages" \
  -f "source[branch]=main" -f "source[path]=/" >/dev/null 2>&1 || true

echo "Pushed. Pages: https://${REPO%%/*}.github.io/${REPO##*/}/"
