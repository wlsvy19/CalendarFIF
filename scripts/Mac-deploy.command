#!/bin/zsh -l
# Finder에서 더블클릭하면 터미널 창이 열리고 이 파일이 실행된다. 확장자 .command가 그 역할을 한다.
# 실행 권한이 없으면 Finder가 열지 못하므로 Git에도 실행 권한을 함께 둔다.
# CalendarFIF 맥 deploy (Mac-deploy.command). PC 앱은 Windows 전용이라 맥에서는 환경 확인, 최신 소스 받기, 타입 검사, 단위 시험까지만 하고
# 윈도우에서 배포하라고 안내한다(scripts/deploy/mac.mjs --deploy). 단계가 실패하면 그 자리에서 멈춘다.
set -u
cd -- "$(dirname -- "$0")/.." || exit 1

# Node.js(.nvmrc의 버전) 와 git을 먼저 검사하고 없거나 낮을 때만 설치한다(scripts/deploy/ensure-tools.sh).
. "scripts/deploy/ensure-tools.sh"
if ensure_tools deploy; then
  MJS_RAN=1
  node "scripts/deploy/mac.mjs" --deploy
  EXIT_CODE=$?
else
  EXIT_CODE=1
fi

# 단계, 단계별 걸린 시간, 성공 ㆍ 실패 띠는 mac.mjs가 찍는다. 도구를 준비하지 못했을 때만 여기서 실패 띠를 찍는다.
if [ "$EXIT_CODE" -ne 0 ] && [ -z "${MJS_RAN:-}" ]; then
  printf '\033[1;31m==============================\033[0m\n'
  printf '\033[1;31m실패: 도구(Node.js ㆍ git)를 준비하지 못했습니다. 위 안내를 확인해 주세요.\033[0m\n'
  printf '\033[1;31m==============================\033[0m\n'
fi

if [[ -t 0 ]]; then
  echo
  read -r "?Enter를 누르면 끝납니다..."
fi
exit "$EXIT_CODE"
