# AGENTS.md

이 저장소의 공통 지식은 `CLAUDE.md`에 있다. 먼저 그것을 읽는다(한국어로 답한다, 하지 않는 것, 사용자가 정한 것).

## PC 앱 설치와 배포

- Windows build-install: `scripts\Windows-build-install.cmd`(또는 `node scripts/deploy/windows.mjs`). 검사 → 꾸리기 → 이 PC의 `release\CalendarFIF-win32-x64`를 지우고 새 것으로 바꿔 설치 → 켜고 몇 초 뒤 살아 있는지 확인. Release에는 올리지 않는다. 코드를 고친 뒤 PC에 새 버전을 깔아 켤 때는 이것을 쓴다.
- Windows deploy: `scripts\Windows-deploy.cmd`(`--deploy`). `main`을 최신으로 받고 검사와 꾸리기를 한 뒤 공개 저장소 `wlsvy19/CalendarFIF-Release`의 Release `v<버전>`에 `CalendarFIF-win32-x64.zip`을 올린다. 이 PC의 설치본은 지우거나 바꾸거나 켜고 끄지 않는다.
- macOS: `scripts/Mac-build-install.command`, `scripts/Mac-deploy.command`. PC 앱이 Windows 전용이라 검사(타입, 단위 시험)와 안내만 한다.
- 이름과 기능은 GitFIFㆍrecordpetㆍSweetChan과 같다(2026-12-15 오너 지시).
- Node.js(`.nvmrc`)와 deploy의 git은 없거나 낮을 때만 winget(맥은 Homebrew)으로 설치하고, npm 의존성은 `npm ci`로 채운다(`scripts/deploy/ensure-tools.ps1`, `ensure-tools.sh`). 설치하지 못하면 방법을 알리고 멈춘다.
- 실패하면 그 단계에서 멈춘다. 로그는 `build\deploy-logs\`. `.env.local`(git에 없음)이 있어야 한다. 새 Release는 `package.json`의 버전을 올려서 만든다.
- 자세한 것은 `README.md`의 "PC 앱 설치와 배포 (더블클릭)".
