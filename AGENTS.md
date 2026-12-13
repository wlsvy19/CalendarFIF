# AGENTS.md

이 저장소의 공통 지식은 `CLAUDE.md`에 있다. 먼저 그것을 읽는다(한국어로 답한다, 하지 않는 것, 사용자가 정한 것).

## PC 앱 빌드 및 배포

- Windows: `git pull` 뒤 `scripts\윈도우 빌드 및 배포.cmd`를 더블클릭한다. 검사 → 꾸리기 → 이 PC의 `release\CalendarFIF-win32-x64`에 설치하고 켜기 → 공개 저장소 `wlsvy19/CalendarFIF-Release`의 Release `v<버전>`에 `CalendarFIF-win32-x64.zip` 올리기. 실패하면 그 단계에서 멈춘다. 로그는 `build\deploy-logs\`.
- macOS: `scripts/맥 빌드 및 배포.command`. PC 앱이 Windows 전용이라 검사(타입, 단위 시험)와 안내만 한다.
- `.env.local`(git에 없음)이 있어야 한다. 없으면 안내하고 멈춘다. 새 Release는 `package.json`의 버전을 올려서 만든다.
- 자세한 것은 `README.md`의 "PC 앱 빌드 및 배포 (더블클릭)".
