# AGENTS.md

이 저장소의 공통 지식은 `CLAUDE.md`에 있다. 먼저 그것을 읽는다(한국어로 답한다, 하지 않는 것, 사용자가 정한 것).

## PC 앱 설치와 배포

- Windows build-install: `scripts\Windows-build-install.cmd`(또는 `node scripts/deploy/windows.mjs`). 검사 → 꾸리기 → 이 PC의 `release\CalendarFIF-win32-x64`를 지우고 새 것으로 바꿔 설치 → 켜고 몇 초 뒤 살아 있는지 확인. Release에는 올리지 않는다. 코드를 고친 뒤 PC에 새 버전을 깔아 켤 때는 이것을 쓴다.
- Windows deploy: `scripts\Windows-deploy.cmd`(`--deploy`). `main`을 최신으로 받고 검사와 꾸리기를 한 뒤 공개 저장소 `wlsvy19/CalendarFIF-Release`의 Release `v<버전>`에 `CalendarFIF-win32-x64.zip`을 올린다. 이 PC의 설치본은 지우거나 바꾸거나 켜고 끄지 않는다.
- macOS: `scripts/Mac-build-install.command`, `scripts/Mac-deploy.command`. PC 앱이 Windows 전용이라 검사(타입, 단위 시험)와 안내만 한다.
- 이름과 기능은 GitFIFㆍrecordpetㆍSweetChan과 같다(2026-12-15 오너 지시).
- Node.js(`.nvmrc`)와 deploy의 git은 없거나 낮을 때만 winget(맥은 Homebrew)으로 설치하고, npm 의존성은 `npm ci`로 채운다(`scripts/deploy/ensure-tools.ps1`, `ensure-tools.sh`). 설치하지 못하면 방법을 알리고 멈춘다.
- 실패하면 그 단계에서 멈춘다. 로그는 `build\deploy-logs\`. `.env.local`(git에 없음)이 있어야 한다. 새 Release는 `package.json`의 버전을 올려서 만든다.
- 출력 꼴은 네 저장소 공통이다(2026-12-16): `[k/N]` 단계와 한두 줄, 끝에 단계별 걸린 시간, `Build start`, `Build-install date`ㆍ`Deploy date`, `Total time`, 성공(파랑)ㆍ실패(빨강) 띠. 시험ㆍ빌드 도구 출력은 성공하면 숨기고 실패하면 실패 부분과 끝부분만. 줄을 더할 때 이 꼴을 깨지 않는다.
- 끝 보고 전 확인(2026-12-16 오너 지시, 반드시): build-install ㆍ deploy 스크립트를 고친 작업은 push한 뒤 `%TEMP%` 아래 새 폴더에 origin/main을 깨끗하게 클론해(이 PC의 git 설정 그대로, CRLF로 풀림) `scripts\Windows-build-install.cmd`와 `scripts\Windows-deploy.cmd`를 오너가 탐색기에서 더블클릭하는 것과 똑같이, 관리자가 아닌 창으로 끝까지 돌려 둘 다 성공하는 것을 본 뒤에 끝을 보고한다(세션의 셸이 관리자이면 `explorer.exe "<클론>\scripts\Windows-build-install.cmd"`로 띄우면 관리자가 아닌 창이 된다. 창 제목에 「관리자」가 없는지 본다). 실패하면 고치고 처음부터 다시 한다. 클론에는 `.env.local`을 복사해 두고, 끝나면 클론과 `..\CalendarFIF-Release`를 지운다.
- 시험은 줄끝(CRLF)ㆍ경로 구분자ㆍ작업 폴더에 기대지 않는다. 저장소 파일을 읽는 시험은 `new URL('../파일', import.meta.url)`로 읽고, 줄은 `/\r?\n/`로 나눈다(SweetChan이 `core.autocrlf=true` 클론에서 깨졌다).
- 자세한 것은 `README.md`의 "PC 앱 설치와 배포 (더블클릭)".
