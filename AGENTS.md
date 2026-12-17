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
- 끝 보고 전 확인(2026-12-16 오너 지시, 반드시. 2026-12-17부터 스크립트를 고친 작업만이 아니라 모든 기능 추가 ㆍ 수정 작업에 한다, 아래 「기능 작업도 빌드 ㆍ 재설치 ㆍ 배포를 깨지 않는다」): 작업을 push한 뒤 `%TEMP%` 아래 새 폴더에 origin/main을 깨끗하게 클론해(이 PC의 git 설정 그대로, CRLF로 풀림) `scripts\Windows-build-install.cmd`와 `scripts\Windows-deploy.cmd`를 오너가 탐색기에서 더블클릭하는 것과 똑같이, 관리자가 아닌 창으로 끝까지 돌려 둘 다 성공하는 것을 본 뒤에 끝을 보고한다(세션의 셸이 관리자이면 `explorer.exe "<클론>\scripts\Windows-build-install.cmd"`로 띄우면 관리자가 아닌 창이 된다. 창 제목에 「관리자」가 없는지 본다). 실패하면 고치고 처음부터 다시 한다. 클론에는 `.env.local`을 복사해 두고, 끝나면 클론과 `..\CalendarFIF-Release`를 지운다.
- 끝 보고 전 확인의 실사용 조건(2026-12-16 오너 지시, 반드시. SweetChan이 깨끗한 클론에서는 통과하고 오너의 원본 폴더에서 「이번 빌드가 만든 설치 파일을 찾지 못했습니다」로 깨졌다): 깨끗한 클론만으로 끝내지 않는다. (A) 오너 원본 폴더 `C:\sw\CalendarFIF`를 `node_modules` ㆍ `build` ㆍ `dist-*` ㆍ `release`까지 통째로 `C:\sw-copies\CalendarFIF`에 복사하고(`%TEMP%`가 아닌 곳, 옛 산출물 ㆍ 찌꺼기 그대로) origin/main 최신으로 맞춘 뒤, 오너의 설치본이 켜진 상태에서 build-install을 연달아 두 번, deploy를 연달아 두 번 탐색기로 띄워 끝까지 돌린다(복사본의 설치 자리가 원본과 같게 그때만 사용자 환경 변수 `CALFIF_INSTALL_ROOT=C:\sw\CalendarFIF\release`를 걸고 창이 뜬 뒤 지운다. 배포 저장소는 `C:\sw-copies\CalendarFIF-Release`에 따로 받힌다). (B) 마지막으로 원본 폴더에서 `git pull --ff-only` 뒤 build-install ㆍ deploy를 한 번씩 돌린다(원본의 `node_modules` ㆍ 산출물은 지우지 않는다. 끝나면 `git status`가 깨끗하고 origin/main과 같아야 한다). 실행마다 끝 화면(단계별 걸린 시간 ㆍ Build start ㆍ Total time ㆍ 성공 띠)을 그 cmd 창만 캡처해 `C:\sw-copies\shots\CalendarFIF-A1-build-install-1.png` 꼴로 둔다(앱 화면은 찍지 않는다). 하나라도 실패하면 고치고 A부터 다시 한다. Release의 마지막 것은 최신 main이어야 한다. 끝나면 복사본을 지우고 캡처는 남긴다.
- 기능 작업도 빌드 ㆍ 재설치 ㆍ 배포를 깨지 않는다(2026-12-17 오너 상시 규칙. 오너 말: 「앞으로 기능 추가/수정 등 됐을 때 빌드 재설치 배포에 영향 없게, 지금처럼 무조건 성공하게 해야 돼. 기능 추가 수정을 한다고 해서 여기에 영향을 주면 안 되는 거야.」): 위의 실사용 조건 확인(A 복사본에서 설치본이 켜진 채 build-install ㆍ deploy 연달아 두 번씩, B 원본에서 `git pull` 뒤 한 번씩, 끝 화면 캡처)은 스크립트를 고친 작업만이 아니라 웹 ㆍ 위젯 ㆍ PC 앱의 모든 기능 추가 ㆍ 수정 작업의 끝 보고 전에 한다. 기능 작업이 `scripts\` ㆍ 빌드 설정(`vite.config.*`, `tsconfig*.json`, `firebase.json`, `pack-desktop.ts` 등) ㆍ 의존성(`package.json` ㆍ `package-lock.json`)을 건드렸으면 무엇을 왜 바꿨는지 끝 보고에 따로 적는다.
- 빌드 점검 `npm run check:build`(2026-12-17 오너 결정, 네 저장소 공통 이름): push 전에 꼭 돌린다. build-install과 같은 코드(`windows.mjs --check`)로 환경 확인 → 타입 검사 ㆍ 단위 시험 → PC 앱 꾸리기와 빌드 번호 확인까지만 하고, 설치 ㆍ 앱 끄고 켜기 ㆍ Release ㆍ 올리기는 하지 않는다. 꾸리기 ㆍ 로그는 실행마다 `%TEMP%\CalendarFIF-check-<시각>-<id>`에 두고(`pack-desktop.ts`의 `CALFIF_PACK_WORK`) 성공하면 지우고 실패하면 남겨 경로를 알린다. 잠금을 잡지 않고 이 폴더의 `build\` ㆍ `dist-desktop` ㆍ `release`를 쓰지 않아 build-install ㆍ deploy와 동시에 돌아도 된다. 성공 0, 실패 0 아님. 이것은 끝 보고 전 실사용 조건 확인(두 .cmd 끝까지)을 대신하지 않고 앞에서 더 빨리 잡는 용도다.
- 부르는 말: 오너가 「4개 프로젝트」 또는 「프로그램」이라고 하면 GitFIF ㆍ CalendarFIF ㆍ SweetChan ㆍ recordpet 네 개를 가리킨다(새로 만들면 여기에 더한다).
- 빌드 결과는 파일 시각으로 고르지 않는다(2026-12-16): `windows.mjs`가 실행마다 빌드 번호를 만들어 `CALFIF_BUILD_ID`로 `pack-desktop.ts`에 넘기고, 꾸린 앱의 `resources\app\build-id.txt`를 꾸린 뒤 ㆍ 설치한 뒤 ㆍ zip 안에서 맞춰 본다.
- 시험은 줄끝(CRLF)ㆍ경로 구분자ㆍ작업 폴더에 기대지 않는다. 저장소 파일을 읽는 시험은 `new URL('../파일', import.meta.url)`로 읽고, 줄은 `/\r?\n/`로 나눈다(SweetChan이 `core.autocrlf=true` 클론에서 깨졌다).
- 자세한 것은 `README.md`의 "PC 앱 설치와 배포 (더블클릭)".
