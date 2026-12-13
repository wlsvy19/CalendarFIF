// CalendarFIF macOS 쪽 "빌드 및 배포". "scripts/맥 빌드 및 배포.command"를 더블클릭하면 이것이 돈다.
//
// CalendarFIF PC 앱은 Windows 전용이다(Win32 API로 바탕화면에 붙고, 네이티브 모듈 koffi는 win32-x64만 꾸린다).
// 그래서 맥에는 빌드해 설치할 앱도, Release에 올릴 맥용 파일도 없다. 맥에서 꾸린 Windows 앱은 그 자리에서 켜 볼 수
// 없어 확인 안 된 바이너리를 공개하게 되므로 교차 빌드도 하지 않는다(2026-12-14 결정).
// 같은 단계 구조로 환경 확인, 최신 소스 받기, 타입 검사, 단위 시험까지 하고 윈도우에서 배포하라고 안내한 뒤 끝낸다.
import {
  assertCleanSource, assertDependencies, assertNode, log, logError, pullSource, reportTiming, run, sourceRoot, startLog, step, stream, version,
} from './deploy-release-common.mjs';

const TOTAL = 4;
const startedAt = Date.now();
const logPath = startLog('mac');
try {
  log('CalendarFIF macOS 검사');
  log(`소스: ${sourceRoot}`);
  log(`로그: ${logPath}`);

  step(1, TOTAL, '환경 확인');
  if (process.platform !== 'darwin') throw new Error('이 스크립트는 macOS용입니다. Windows에서는 "윈도우 빌드 및 배포.cmd"를 씁니다.');
  assertNode();
  assertDependencies();

  step(2, TOTAL, '저장소 상태 확인과 최신 소스 받기');
  assertCleanSource();
  const lockBefore = run('git', ['rev-parse', 'HEAD:package-lock.json']).trim();
  const commit = pullSource();
  log(`소스: main ${commit}, 버전 ${version()}`);
  if (run('git', ['rev-parse', 'HEAD:package-lock.json']).trim() !== lockBefore) {
    log('받은 소스에서 의존성이 바뀌어 npm ci 를 합니다.');
    await stream('npm ci');
  }

  step(3, TOTAL, '소스 검사 (타입 검사, 단위 시험)');
  await stream('npx tsc --noEmit');
  await stream('npx vitest run --project unit --project dom --maxWorkers=4');

  step(4, TOTAL, '설치와 배포');
  log('\x1b[33mCalendarFIF PC 앱은 Windows 전용이라 이 맥에 설치하거나 Release에 올릴 것이 없습니다.\x1b[0m');
  log('앱을 꾸려 설치하고 CalendarFIF-Release에 올리려면 Windows PC에서 git pull 한 뒤');
  log('"scripts\\윈도우 빌드 및 배포.cmd"를 더블클릭해 주세요. 맥에서는 위 검사까지만 했습니다.');
} catch (error) {
  logError('');
  logError(`\x1b[31m멈춤: ${error.message}\x1b[0m`);
  process.exitCode = 1;
} finally {
  reportTiming(startedAt);
}
