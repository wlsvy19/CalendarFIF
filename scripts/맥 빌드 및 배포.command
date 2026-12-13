#!/bin/zsh -l
# Finder에서 더블클릭하면 터미널 창이 열리고 이 파일이 실행된다. 확장자 .command가 그 역할을 한다.
# 실행 권한이 없으면 Finder가 열지 못하므로 Git에도 실행 권한을 함께 둔다.
# CalendarFIF PC 앱은 Windows 전용이라 맥에서는 환경 확인, 최신 소스 받기, 타입 검사, 단위 시험까지만 하고
# 윈도우에서 배포하라고 안내한다(scripts/deploy-release-mac.mjs). 단계가 실패하면 그 자리에서 멈춘다.
set -u
# Finder가 연 셸에는 Homebrew·nvm 경로가 없을 수 있어 흔한 자리를 더한다.
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"
if ! command -v node >/dev/null 2>&1; then
  NVM_NODE="$(ls -d "$HOME/.nvm/versions/node"/v*/bin 2>/dev/null | sort -V | tail -n 1)"
  [ -n "$NVM_NODE" ] && export PATH="$NVM_NODE:$PATH"
fi
cd -- "$(dirname -- "$0")/.." || exit 1

echo "CalendarFIF macOS 빌드 및 배포"
echo "소스: $PWD"
echo
echo "PC 앱은 Windows 전용입니다. 이 맥에서는 검사까지만 하고 설치·배포는 하지 않습니다."
echo

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js를 찾지 못했습니다. Node.js 24를 설치한 뒤 프로젝트 폴더에서 npm ci 를 실행해 주세요."
  EXIT_CODE=1
else
  node "scripts/deploy-release-mac.mjs"
  EXIT_CODE=$?
fi

echo
# 마지막 결과를 색으로 보인다: 성공은 파란색, 실패는 빨간색.
if [ "$EXIT_CODE" -eq 0 ]; then
  printf '\033[94m==============================\033[0m\n'
  printf '\033[94mSUCCESS: 검사를 마쳤습니다. 설치·배포는 Windows에서 합니다.\033[0m\n'
  printf '\033[94m==============================\033[0m\n'
else
  printf '\033[91m==============================\033[0m\n'
  printf '\033[91mFAIL (종료 코드 %s). 위의 메시지를 확인해 주세요.\033[0m\n' "$EXIT_CODE"
  printf '\033[91m==============================\033[0m\n'
fi

if [[ -t 0 ]]; then
  echo
  read -r "?Enter를 누르면 끝납니다..."
fi
exit "$EXIT_CODE"
