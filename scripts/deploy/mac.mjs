// CalendarFIF macOS build-install과 deploy. scripts/Mac-build-install.command와 scripts/Mac-deploy.command(--deploy)가 부른다
// (GitFIFㆍrecordpetㆍSweetChan과 이름을 같게 했다, 2026-12-15).
//
// CalendarFIF PC 앱은 Windows 전용이다(Win32 API로 바탕화면에 붙고, 네이티브 모듈 koffi는 win32-x64만 꾸린다).
// 그래서 맥에는 빌드해 설치할 앱도, Release에 올릴 맥용 파일도 없다. 맥에서 꾸린 Windows 앱은 그 자리에서 켜 볼 수
// 없어 확인 안 된 바이너리를 공개하게 되므로 교차 빌드도 하지 않는다(2026-12-14 결정).
//
//   node scripts/deploy/mac.mjs            환경 확인 → 타입 검사, 단위 시험 → "Windows 전용" 안내
//   node scripts/deploy/mac.mjs --deploy   main을 최신으로 받은 뒤 위와 같이 한다(올리는 것은 Windows의 Windows-deploy.cmd)
import {
  assertCleanSource, ensureDependencies, assertNode, log, logError, pullSource, reportTiming, run, sourceRoot, startLog, step, stream, version,
} from './common.mjs';

const publishing = process.argv.includes('--deploy');
const TOTAL = publishing ? 4 : 3;
const startedAt = Date.now();
const logPath = startLog(publishing ? 'mac-deploy' : 'mac-build-install');
try {
  log(`CalendarFIF macOS ${publishing ? 'deploy' : 'build-install'} 검사`);
  log(`소스: ${sourceRoot}`);
  log(`로그: ${logPath}`);
  let n = 0;

  step(++n, TOTAL, '환경 확인');
  if (process.platform !== 'darwin') throw new Error('이 스크립트는 macOS용입니다. Windows에서는 scripts\\Windows-build-install.cmd나 scripts\\Windows-deploy.cmd를 씁니다.');
  assertNode();
  await ensureDependencies();

  if (publishing) {
    step(++n, TOTAL, '저장소 상태 확인과 최신 소스 받기');
    assertCleanSource();
    const lockBefore = run('git', ['rev-parse', 'HEAD:package-lock.json']).trim();
    const commit = pullSource();
    log(`소스: main ${commit}`);
    if (run('git', ['rev-parse', 'HEAD:package-lock.json']).trim() !== lockBefore) {
      log('받은 소스에서 의존성이 바뀌어 npm ci 를 합니다.');
      await stream('npm ci --no-audit --no-fund');
    }
  }
  log(`버전: ${version()}`);

  step(++n, TOTAL, '소스 검사 (타입 검사, 단위 시험)');
  await stream('npx tsc --noEmit');
  await stream('npx vitest run --project unit --project dom --maxWorkers=4');

  step(++n, TOTAL, publishing ? '배포' : '설치');
  log('\x1b[33mCalendarFIF PC 앱은 Windows 전용이라 이 맥에 설치하거나 Release에 올릴 것이 없습니다.\x1b[0m');
  if (publishing) log('Release에 올리려면 Windows PC에서 git pull 한 뒤 scripts\\Windows-deploy.cmd를 더블클릭해 주세요.');
  else log('PC에 설치하려면 Windows PC에서 scripts\\Windows-build-install.cmd를 더블클릭해 주세요.');
  log('맥에서는 위 검사까지만 했습니다.');
} catch (error) {
  logError('');
  logError(`\x1b[31m멈춤: ${error.message}\x1b[0m`);
  process.exitCode = 1;
} finally {
  reportTiming(startedAt);
}
