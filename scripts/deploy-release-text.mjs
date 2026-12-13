// 공개 배포 저장소(CalendarFIF-Release)의 README와 릴리스 글. 공개되는 글이라 프로젝트 ID, 웹앱 주소,
// 이메일, 계정 ID를 넣지 않는다.
import { RELEASE_REPOSITORY } from './deploy-release-common.mjs';

const download = `https://github.com/${RELEASE_REPOSITORY}/releases/latest/download/CalendarFIF-win32-x64.zip`;

export function releaseNotes(version) {
  return [
    `CalendarFIF PC 바탕화면 달력 ${version} (Windows 10/11, x64)`,
    '',
    '- `CalendarFIF-win32-x64.zip`을 받아 원하는 폴더에 풀고 `CalendarFIF.exe`를 실행합니다.',
    '- 서명하지 않은 개인용 앱이라 Windows SmartScreen 경고가 나올 수 있습니다(추가 정보 → 실행).',
    '- 관리자가 사용을 허락한 계정으로만 로그인할 수 있습니다.',
    '- 받은 파일은 저장소의 `SHA256SUMS.txt`로 확인할 수 있습니다.',
  ].join('\n');
}

export function releaseReadme(version) {
  return `# CalendarFIF

PC(Windows)와 아이폰에서 날짜별 메모를 함께 보는 개인용 달력의 배포 저장소입니다.
소스는 따로 있고, 이 저장소에는 설명과 체크섬만 있습니다. 앱 파일은 Releases에 있습니다.

## 내려받기

- 최신 버전(${version}): [CalendarFIF-win32-x64.zip](${download})
- 모든 버전: [Releases](https://github.com/${RELEASE_REPOSITORY}/releases)

## 설치 (Windows 10/11, x64)

1. zip을 받아 원하는 폴더에 풉니다.
2. 풀린 \`CalendarFIF-win32-x64\` 폴더의 \`CalendarFIF.exe\`를 실행합니다.
3. SmartScreen 경고가 나오면 "추가 정보" → "실행"을 누릅니다(서명하지 않은 개인용 앱입니다).
4. 관리자가 사용을 허락한 계정으로 로그인합니다.

처음 실행하면 Windows 시작 프로그램과 시작 메뉴에 등록됩니다. 새 버전은 앱을 끈 뒤 같은 폴더에 덮어 풀면 됩니다.
macOS용 PC 앱은 아직 없습니다.

## 확인

\`SHA256SUMS.txt\`에 올린 파일의 SHA-256이 있습니다. PowerShell에서 \`Get-FileHash CalendarFIF-win32-x64.zip\`으로 비교합니다.
`;
}
