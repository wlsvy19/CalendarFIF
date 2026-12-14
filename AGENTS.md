# AGENTS.md

이 저장소의 공통 지식은 `CLAUDE.md`에 있다. 먼저 그것을 읽는다(한국어로 답한다, 하지 않는 것, 사용자가 정한 것).

## PC 앱 설치와 배포

- Windows 설치: `scripts\윈도우 설치.cmd`(또는 `node scripts/deploy/windows.mjs`). 검사 → 꾸리기 → 이 PC의 `release\CalendarFIF-win32-x64`에 설치 → 켜고 몇 초 뒤 살아 있는지 확인. Release에는 올리지 않는다. 코드를 고친 뒤 PC에 새 버전을 깔아 켤 때는 이것을 쓴다.
- Windows 배포: `scripts\윈도우 배포.cmd`(`--publish`). `main`을 최신으로 받고 설치와 같은 일을 한 뒤 공개 저장소 `wlsvy19/CalendarFIF-Release`의 Release `v<버전>`에 `CalendarFIF-win32-x64.zip`을 올린다.
- macOS: `scripts/맥 설치.command`, `scripts/맥 배포.command`. PC 앱이 Windows 전용이라 검사(타입, 단위 시험)와 안내만 한다.
- Node.js(`.nvmrc`)와 배포의 git은 없거나 낮을 때만 winget(맥은 Homebrew)으로 설치하고, npm 의존성은 `npm ci`로 채운다(`scripts/deploy/ensure-tools.ps1`, `ensure-tools.sh`). 설치하지 못하면 방법을 알리고 멈춘다.
- 실패하면 그 단계에서 멈춘다. 로그는 `build\deploy-logs\`. `.env.local`(git에 없음)이 있어야 한다. 새 Release는 `package.json`의 버전을 올려서 만든다.
- 자세한 것은 `README.md`의 "PC 앱 설치와 배포 (더블클릭)".
