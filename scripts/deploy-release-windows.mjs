// CalendarFIF Windows 빌드, 이 PC에 설치, 배포 저장소(CalendarFIF-Release)에 올리기.
// "scripts\윈도우 빌드 및 배포.cmd"를 더블클릭하면 이것이 돈다. 한 단계라도 실패하면 그 자리에서 멈춘다.
//
// 순서는 GitFIF를 따라 "이 PC에 설치해 켜지는 것을 본 뒤에 올린다". 켜지지도 않는 앱을 공개하지 않기 위해서다.
// 설치 자리는 지금까지 쓰던 release\CalendarFIF-win32-x64 그대로다(시작 프로그램과 설정이 이어진다).
// 그 자리의 앱이 켜져 있으면 프로세스 번호로 끄고 바꿔 넣은 뒤 다시 켠다(사용자가 2026-11-16에 맡긴 순서).
// 프로그램 이름으로 끄지 않고, 다른 자리에서 도는 CalendarFIF는 건드리지 않는다.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import {
  RELEASE_REPOSITORY, assertCleanSource, assertDependencies, assertEnvLocal, assertNode, assertNoPrivateValues,
  commitReleaseRepository, ensureReleaseRepository, log, logError, mergeChecksums, pullSource, releaseRoot, reportTiming,
  resolveToken, run, sourceRoot, startLog, step, stream, uploadAssets, verifyPublished, version,
} from './deploy-release-common.mjs';
import { releaseNotes, releaseReadme } from './deploy-release-text.mjs';

const TOTAL = 9;
const APP_DIR = 'CalendarFIF-win32-x64';
const appDir = path.join(sourceRoot, 'release', APP_DIR);
const appExe = path.join(appDir, 'CalendarFIF.exe');
const ASSET = `${APP_DIR}.zip`;
const zipPath = path.join(sourceRoot, 'build', 'deploy', ASSET);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 이 자리(release\CalendarFIF-win32-x64\CalendarFIF.exe)에서 도는 프로세스 번호들. 경로는 환경 변수로 넘겨 따옴표 문제를 피한다.
function pidsAt(exe) {
  const out = spawnSync('powershell', ['-NoProfile', '-Command',
    "Get-Process CalendarFIF -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $env:CALFIF_EXE } | ForEach-Object { $_.Id }; exit 0"],
  { encoding: 'utf8', env: { ...process.env, CALFIF_EXE: exe }, timeout: 30000 });
  if (out.status !== 0) throw new Error('실행 중인 CalendarFIF를 확인하지 못했습니다.');
  return out.stdout.split(/\s+/).filter(Boolean).map(Number);
}

async function stopInstalledApp() {
  const pids = pidsAt(appExe);
  if (!pids.length) {
    log('켜져 있는 CalendarFIF가 없습니다.');
    return;
  }
  log(`켜져 있는 CalendarFIF(프로세스 ${pids.join(', ')})를 끕니다.`);
  for (const pid of pids) spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { encoding: 'utf8' });
  for (let i = 0; i < 50 && pidsAt(appExe).length; i++) await sleep(200);
  if (pidsAt(appExe).length) throw new Error('CalendarFIF가 꺼지지 않았습니다. 트레이에서 앱을 끈 뒤 다시 눌러 주세요.');
}

async function startInstalledApp() {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE; // 빈 값이어도 Electron이 Node로 돌아 창 없이 끝난다.
  const child = spawn(appExe, [], { cwd: appDir, env, detached: true, stdio: 'ignore' });
  child.unref();
  // 켜자마자 죽는 앱(설정·모듈 오류)을 가리려고 잠깐 기다린 뒤에도 살아 있는지 본다.
  await sleep(8000);
  const pids = pidsAt(appExe);
  if (!pids.length) throw new Error(`새 앱이 켜진 뒤 바로 꺼졌습니다. ${appExe}를 직접 실행해 오류를 확인해 주세요. 올리지 않고 멈춥니다.`);
  log(`새 앱이 켜져 있습니다(프로세스 ${pids.join(', ')}): ${appExe}`);
}

const startedAt = Date.now();
const logPath = startLog('windows');
try {
  log('CalendarFIF Windows 빌드, 이 PC에 설치, 배포');
  log(`소스: ${sourceRoot}`);
  log(`배포 저장소: ${releaseRoot} (https://github.com/${RELEASE_REPOSITORY})`);
  log(`로그: ${logPath}`);

  step(1, TOTAL, '환경 확인');
  if (process.platform !== 'win32') throw new Error('Windows 배포는 Windows에서만 합니다.');
  assertNode();
  assertDependencies();
  const { privateValues } = assertEnvLocal();

  step(2, TOTAL, '저장소 상태 확인과 최신 소스 받기');
  assertCleanSource();
  const lockBefore = run('git', ['rev-parse', 'HEAD:package-lock.json']).trim();
  const commit = pullSource();
  log(`소스: main ${commit}`);
  if (run('git', ['rev-parse', 'HEAD:package-lock.json']).trim() !== lockBefore) {
    log('받은 소스에서 의존성이 바뀌어 npm ci 를 합니다.');
    await stream('npm ci');
  }
  const ver = version();
  log(`버전: ${ver}`);
  const releaseHasMain = ensureReleaseRepository();

  step(3, TOTAL, 'GitHub 인증 확인');
  const token = resolveToken();

  step(4, TOTAL, '소스 검사 (타입 검사, 단위 시험)');
  await stream('npx tsc --noEmit');
  // 이 PC가 바쁘면 기본 병렬에서 5초 제한에 걸리는 시험이 있어 일꾼 수를 줄인다(CLAUDE.md).
  await stream('npx vitest run --project unit --project dom --maxWorkers=4');

  step(5, TOTAL, 'PC 앱 꾸리기');
  const buildStartedAt = Date.now();
  await stream('npx tsx scripts/pack-desktop.ts --no-install');
  const packedMain = path.join(sourceRoot, 'build', 'pack-out', APP_DIR, 'resources', 'app', 'desktop', 'main.cjs');
  if (!existsSync(packedMain) || statSync(packedMain).mtimeMs < buildStartedAt)
    throw new Error('이번 빌드가 앱을 새로 꾸리지 못했습니다. 위 빌드 출력의 오류를 확인해 주세요. 옛 앱을 설치하거나 올리지 않고 멈춥니다.');

  step(6, TOTAL, '이 PC에 설치하고 켜기');
  await stopInstalledApp();
  await stream('npx tsx scripts/pack-desktop.ts --install');
  await startInstalledApp();

  step(7, TOTAL, '비밀 검사와 압축');
  assertNoPrivateValues(appDir, privateValues);
  mkdirSync(path.dirname(zipPath), { recursive: true });
  rmSync(zipPath, { force: true });
  // Windows에 든 tar(bsdtar)로 zip을 만든다. Compress-Archive보다 훨씬 빠르다.
  run(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe'), ['-a', '-c', '-f', zipPath, '-C', path.join(sourceRoot, 'release'), APP_DIR]);
  log(`압축: ${zipPath} (${(statSync(zipPath).size / 1048576).toFixed(1)} MiB)`);

  step(8, TOTAL, 'GitHub Release에 올리기');
  if (!releaseHasMain) {
    // 비어 있는 저장소에는 릴리스(태그)를 만들 수 없어 README로 첫 커밋을 먼저 올린다.
    writeFileSync(path.join(releaseRoot, 'README.md'), releaseReadme(ver));
    commitReleaseRepository('처음 만듦: README');
  }
  const result = await uploadAssets({
    token, version: ver, notes: releaseNotes(ver),
    assets: [{ name: ASSET, path: zipPath, contentType: 'application/zip' }],
  });

  step(9, TOTAL, '배포 저장소 갱신과 공개 주소 확인');
  const sumsPath = path.join(releaseRoot, 'SHA256SUMS.txt');
  writeFileSync(sumsPath, mergeChecksums(existsSync(sumsPath) ? readFileSync(sumsPath, 'utf8') : '', result.uploaded));
  writeFileSync(path.join(releaseRoot, 'README.md'), releaseReadme(ver));
  commitReleaseRepository(`배포: Windows ${result.tag} (소스 ${commit})`);
  const url = await verifyPublished(ASSET, result.uploaded[0].bytes);
  log('');
  log(`릴리스: ${result.url}`);
  log(`내려받기: ${url}`);
} catch (error) {
  logError('');
  logError(`\x1b[31m멈춤: ${error.message}\x1b[0m`);
  process.exitCode = 1;
} finally {
  reportTiming(startedAt);
}
