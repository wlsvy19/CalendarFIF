// CalendarFIF macOS build-install과 deploy. scripts/Mac-build-install.command와 scripts/Mac-deploy.command(--deploy)가 부른다
// (GitFIFㆍrecordpetㆍSweetChan과 이름을 같게 했다, 2026-12-15).
//
// CalendarFIF PC 앱은 Windows 전용이다(Win32 API로 바탕화면에 붙고, 네이티브 모듈 koffi는 win32-x64만 꾸린다).
// 그래서 맥에는 빌드해 설치할 앱도, Release에 올릴 맥용 파일도 없다. 맥에서 꾸린 Windows 앱은 그 자리에서 켜 볼 수
// 없어 확인 안 된 바이너리를 공개하게 되므로 교차 빌드도 하지 않는다(2026-12-14 결정).
//
//   node scripts/deploy/mac.mjs            환경 확인 → 타입 검사, 단위 시험 → "Windows 전용" 안내
//   node scripts/deploy/mac.mjs --deploy   main을 최신으로 받은 뒤 위와 같이 한다(올리는 것은 Windows의 Windows-deploy.cmd)
//
// Windows와 같은 기준(2026-12-15): 같은 저장소의 실행은 하나씩(뒤에 누른 쪽은 기다렸다가 이어서), 깨진 node_modules는 npm ci로 고치고,
// git pull은 끊김에 다시 하고, 고칠 수 없는 실패는 한국어 안내로 끝낸다. 맥에는 설치하는 앱이 없어 되돌릴 것도 없다.
import os from 'node:os';
import {
  acquireLocks, assertCleanSource, assertDiskSpace, detail, ensureDependencies, assertNode, finish, note, printHeader, pullSource, releaseLocks,
  runChecks, sourceRoot, startLog, step, version,
} from './common.mjs';

const publishing = process.argv.includes('--deploy');
const TOTAL = publishing ? 4 : 3;
const startedAt = Date.now();
const label = publishing ? 'Deploy' : 'Build-install';
const logPath = startLog(publishing ? 'mac-deploy' : 'mac-build-install');
try {
  printHeader(`CalendarFIF macOS ${publishing ? 'deploy' : 'build-install'} (검사와 안내만, PC 앱은 Windows 전용)`, startedAt);
  note(`로그: ${logPath}`);
  await acquireLocks([sourceRoot], publishing ? 'mac-deploy' : 'mac-build-install');
  let n = 0;

  step(++n, TOTAL, '환경 확인');
  if (process.platform !== 'darwin') throw new Error('이 스크립트는 macOS용입니다. Windows에서는 scripts\\Windows-build-install.cmd나 scripts\\Windows-deploy.cmd를 씁니다.');
  assertNode();
  assertDiskSpace([sourceRoot, os.tmpdir()], 1);
  await ensureDependencies();
  detail(`Node ${process.versions.node}, 부품 맞음, 버전 ${version()}`);

  if (publishing) {
    step(++n, TOTAL, '저장소 상태 확인과 최신 소스 받기');
    assertCleanSource();
    const commit = await pullSource();
    await ensureDependencies(); // 받은 소스에서 의존성이 바뀌었으면 다시 설치한다
    detail(`main ${commit}`);
  }

  step(++n, TOTAL, '소스 검사 (타입 검사, 단위 시험)');
  await runChecks();

  step(++n, TOTAL, publishing ? '배포' : '설치');
  detail('\x1b[33mCalendarFIF PC 앱은 Windows 전용이라 이 맥에 설치하거나 Release에 올릴 것이 없습니다.\x1b[0m');
  if (publishing) detail('Release에 올리려면 Windows PC에서 git pull 한 뒤 scripts\\Windows-deploy.cmd를 더블클릭해 주세요.');
  else detail('PC에 설치하려면 Windows PC에서 scripts\\Windows-build-install.cmd를 더블클릭해 주세요.');
  finish(null, startedAt, { label, success: '맥에서 할 검사를 마쳤습니다(설치 ㆍ 올리기는 Windows에서).' });
} catch (error) {
  finish(error, startedAt, { label });
} finally {
  releaseLocks();
}
