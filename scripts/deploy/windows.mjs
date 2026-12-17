// CalendarFIF Windows 빌드ㆍ설치와 배포. scripts\Windows-build-install.cmd와 scripts\Windows-deploy.cmd(--deploy)가 부른다.
// GitFIFㆍrecordpetㆍSweetChan과 이름과 기능을 같게 했다(2026-12-15 오너 지시).
//
//   node scripts/deploy/windows.mjs            build-install: 검사 → 꾸리기 → 이 PC의 release\CalendarFIF-win32-x64를 지우고
//                                              새로 꾸린 것으로 바꿔 설치 → 켜고 살아 있는지 확인. Release에는 올리지 않는다.
//   node scripts/deploy/windows.mjs --deploy   deploy: main을 최신으로 받고 검사 → 꾸리기 → 비밀 검사 → build\pack-out에서 zip을 만들어
//                                              공개 저장소(CalendarFIF-Release)의 Release에 올린다. 이 PC의 설치본은 지우지도,
//                                              바꾸지도, 켜거나 끄지도 않는다.
//
//   node scripts/deploy/windows.mjs --check    빌드 점검(npm run check:build, 2026-12-17 오너 결정): build-install과 같은 코드로 환경 확인 →
//                                              검사 → 꾸리기와 이번 빌드 확인까지만 한다. 꾸리기는 실행마다 %TEMP%\CalendarFIF-check-<시각>-<id>에
//                                              하고(성공하면 지우고, 실패하면 남겨 경로를 알린다) 설치 ㆍ 앱 끄고 켜기 ㆍ Release는 하지 않는다.
//                                              잠금을 잡지 않고 build\ ㆍ dist-desktop ㆍ release를 쓰지 않아 build-install ㆍ deploy와 동시에 돌아도 된다.
//
// build-install은 지금 폴더의 소스를 그대로 꾸린다(브랜치, 커밋하지 않은 변경을 묻지 않는다). deploy는 무엇이 올라갔는지
// 커밋 하나로 설명되어야 해서 main이 깨끗해야 하고 최신으로 받는다. 한 단계라도 실패하면 그 자리에서 멈춘다.
// 앱을 끄는 것은 build-install의 "이 PC에 설치" 단계뿐이고, 검사와 꾸리기가 모두 끝난 뒤다. 바꿔 넣다가 실패하면
// 남아 있는 앱(옛 것이든 새 것이든)을 다시 켜 두고 멈춘다. 꺼 둔 채로 두지 않는다(2026-12-15).
// 설치 자리는 지금까지 쓰던 release\CalendarFIF-win32-x64 그대로다(시작 프로그램과 설정이 이어진다).
// 그 자리의 앱이 켜져 있으면 프로세스 번호로 끄고 바꿔 넣은 뒤 다시 켠다(사용자가 2026-11-16에 맡긴 순서).
// 프로그램 이름으로 끄지 않고, 다른 자리에서 도는 CalendarFIF는 건드리지 않는다.
//
// 어떤 경우에도 견디게(2026-12-15 오너: 「어떠한 경우라도 이거 관련해서 에러 좀 안 나게 해라」, GitFIF 6dc6216과 같은 기준):
// - 같은 저장소(그리고 같은 설치 자리, 같은 배포 저장소)의 build-install ㆍ deploy는 하나씩 돈다. 뒤에 누른 쪽은 「앞 작업이 끝나길
//   기다리는 중」을 보이고 기다렸다가 이어서 돈다(common.mjs의 acquireLocks).
// - 꾸리기와 바꿔 넣기의 일시 파일 오류(백신)는 몇 번 다시 하고, 깨진 node_modules는 npm ci로 고치고, 네트워크 일은 끊김에 다시 한다.
// - build-install이 앱을 끈 뒤 어디서 실패하든 쓰던 앱(build\pack-replaced에 둔 사본)을 되돌리고, 켜져 있었으면 설치 폴더를 작업 폴더로
//   다시 켠다. Windows 시작 프로그램에 적힌 CalendarFIF 경로도 시작 전 값으로 되돌린다.
// - 스크립트가 고칠 수 없는 실패(로그인 만료, 인터넷 없음, 디스크 가득 참)는 무엇을 하면 되는지 한국어로 알리고 끝낸다.
// 시험용 환경 변수: CALFIF_FAIL_AT=install|start(그 단계에서 실패를 흉내), CALFIF_DEPLOY_DRY_RUN=1(deploy를 올리기 직전에서 멈춤),
// CALFIF_EMU=1(켜는 앱이 에뮬레이터 프로필을 써서 이 PC의 실제 CalendarFIF와 겹치지 않는다. 가짜 설치 자리로 시험할 때).
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, renameSync, rmSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  RELEASE_REPOSITORY, acquireLocks, assertCleanSource, assertDiskSpace, assertEnvLocal, ensureDependencies, assertNode, assertNoPrivateValues,
  commitReleaseRepository, detail, ensureReleaseRepository, finish, log, mergeChecksums, note, printHeader, pullSource, releaseLocks, releaseRoot,
  repairModulesOnce, resolveToken, run, runChecks, sleep, sourceRoot, startLog, step, streamRetry, uploadAssets, verifyPublished, version,
} from './common.mjs';
import { releaseNotes, releaseReadme } from './text.mjs';

// 회사망처럼 HTTPS를 가운데서 풀어 보는 곳에서는 Node가 Windows 인증서 저장소를 믿어야 npm ci ㆍ Electron 받기 ㆍ GitHub 올리기가 된다.
// 이 PC는 사용자 환경 변수로 켜 두었고(없으면 npm 저장소가 UNABLE_TO_VERIFY_LEAF_SIGNATURE로 막혔다, 2026-12-17), 다른 PC에는 없을 수 있어
// 여기서 켜서 자식 명령(npm ci, 꾸리기)에 물려준다. Windows-*.cmd는 ensure-tools.ps1이 Node를 띄우기 전에 켠다.
if (!process.env.NODE_USE_SYSTEM_CA) process.env.NODE_USE_SYSTEM_CA = '1';
const deploying = process.argv.includes('--deploy');
const checking = !deploying && process.argv.includes('--check');
const TOTAL = deploying ? 8 : checking ? 3 : 5;
const APP_DIR = 'CalendarFIF-win32-x64';
// 설치 자리. 기본은 이 저장소의 release\CalendarFIF-win32-x64. CALFIF_INSTALL_ROOT로 다른 release 폴더를 줄 수 있다
// (scripts/pack-desktop.ts와 같은 값을 쓴다. 워크트리에서 꾸려 이 PC의 원래 설치 자리에 넣을 때).
const installRoot = process.env.CALFIF_INSTALL_ROOT ? path.resolve(sourceRoot, process.env.CALFIF_INSTALL_ROOT) : path.join(sourceRoot, 'release');
const appDir = path.join(installRoot, APP_DIR);
const appExe = path.join(appDir, 'CalendarFIF.exe');
const ASSET = `${APP_DIR}.zip`;
const zipPath = path.join(sourceRoot, 'build', 'deploy', ASSET);
// 꾸린 앱이 놓이는 곳(scripts/pack-desktop.ts의 STAGED_OUT). deploy는 여기서 압축한다.
const packOut = path.join(sourceRoot, 'build', 'pack-out');
const stagedDir = path.join(packOut, APP_DIR);
// 바꿔 넣을 때 쓰던 앱을 옮겨 두는 곳(scripts/pack-desktop.ts의 aside). 새 앱이 켜진 것을 본 뒤에 지운다.
const backupDir = path.join(sourceRoot, 'build', 'pack-replaced');
// 에뮬레이터 프로필로 켜는 시험 실행. 실제 CalendarFIF와 프로필(=한 번에 하나만 뜨는 잠금)이 달라 다른 자리의 앱과 겹치지 않는다.
const emuLaunch = process.env.CALFIF_EMU === '1';
const failAt = (stage) => {
  if (process.env.CALFIF_FAIL_AT === stage) throw new Error(`시험: '${stage}' 단계에서 실패를 흉내 냈습니다(CALFIF_FAIL_AT).`);
};

// PowerShell로 프로세스 ㆍ 레지스트리를 읽는다. PC가 바쁘면(백신 검사, 빌드 직후) PowerShell이 늦게 떠 시간 초과가 날 수 있어
// 세 번까지 다시 하고, 그래도 안 되면 null을 돌려준다(2026-12-16).
function powershellOut(command, env = process.env) {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const out = spawnSync('powershell', ['-NoProfile', '-Command', command], { encoding: 'utf8', env, timeout: 60000 });
    if (!out.error && out.status === 0 && out.stdout !== null) return out.stdout;
  }
  return null;
}

// 이번 실행이 꾸린 앱인지 가리는 표(빌드 번호). 꾸린 앱의 resources\app\build-id.txt에 들어간다(scripts/pack-desktop.ts).
// 시각 비교(파일 수정 시각 >= 빌드 시작)로 가리지 않는다: 시계가 바뀌거나 도구가 시각을 보존하면 틀린다(2026-12-16, SweetChan에서
// 「이번 빌드가 만든 설치 파일을 찾지 못했습니다」로 깨진 것과 같은 종류). 꾸린 뒤, 설치한 뒤, 압축한 뒤에 이 값이 맞는지 본다.
const buildId = `${new Date().toISOString().replace(/[-:.TZ]/g, '')}-${process.pid}-${randomBytes(4).toString('hex')}`;
const BUILD_ID_FILE = path.join('resources', 'app', 'build-id.txt');
const readBuildId = (dir) => {
  try {
    return readFileSync(path.join(dir, BUILD_ID_FILE), 'utf8').trim();
  } catch {
    return null;
  }
};

// Windows 시작 프로그램(HKCU Run)에서 CalendarFIF.exe를 가리키는 값들. 되돌릴 때 쓴다.
const RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
function readRunEntries() {
  const out = powershellOut(
    "$r = Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run' -ErrorAction SilentlyContinue; " +
    "if ($r) { $r.PSObject.Properties | Where-Object { $_.Value -is [string] -and $_.Value -like '*CalendarFIF.exe*' } | ForEach-Object { $_.Name + [char]9 + $_.Value } }; exit 0");
  if (out === null) return null;
  return Object.fromEntries(out.split(/\r?\n/).filter((l) => l.includes('\t')).map((l) => l.split('\t')));
}
function restoreRunEntries(before) {
  if (!before) return;
  const now = readRunEntries();
  if (!now) return;
  for (const [name, value] of Object.entries(before))
    if (now[name] !== value) {
      spawnSync('reg', ['add', RUN_KEY, '/v', name, '/t', 'REG_SZ', '/d', value, '/f'], { encoding: 'utf8' });
      detail(`Windows 시작 프로그램을 원래 값으로 되돌렸습니다: ${name} = ${value}`);
    }
  for (const name of Object.keys(now))
    if (!(name in before)) {
      spawnSync('reg', ['delete', RUN_KEY, '/v', name, '/f'], { encoding: 'utf8' });
      detail(`이번에 생긴 Windows 시작 프로그램 값을 지웠습니다: ${name}`);
    }
}

// 폴더 옮기기. 백신이 막 만든 파일을 잠깐 쥐면 실패하므로 몇 번 다시 한다.
async function moveRetry(from, to) {
  for (let i = 0; ; i++) {
    try {
      renameSync(from, to);
      return;
    } catch (error) {
      if (i >= 9) throw error;
      await sleep(1000);
    }
  }
}

// 실행 중인 CalendarFIF.exe를 경로와 함께 읽는 PowerShell 머리. Get-Process의 Path는 막 만들어져 멈춰 있는(아직 시작하지 않은)
// 프로세스에서 비어 나온다(2026-12-16 오너 원본 폴더: 앱을 끄는 사이 옛 앱이 네트워크 서비스 자식을 다시 띄웠고, 부모가 죽어 그 자식이
// 멈춘 채 남아 경로를 읽지 못해 설치가 멈췄다). 그래서 Win32_Process의 ExecutablePath를 보고, 비었으면 명령줄의 첫 낱말에서 경로를 읽는다.
// 경로는 환경 변수(CALFIF_EXE)로 넘겨 따옴표 문제를 피한다.
const CALFIF_PROCS_PS = String.raw`$exe = $env:CALFIF_EXE; function Get-CalfifProcs { Get-CimInstance Win32_Process -Filter "Name='CalendarFIF.exe'" -ErrorAction SilentlyContinue | ForEach-Object { $p = $_.ExecutablePath; if (-not $p -and $_.CommandLine -match '^\s*"([^"]+)"') { $p = $Matches[1] } elseif (-not $p -and $_.CommandLine -match '^\s*(\S+)') { $p = $Matches[1] }; [pscustomobject]@{ Id = [int]$_.ProcessId; Parent = [int]$_.ParentProcessId; Path = [string]$p } } }; `;
const calfifPs = (body, exe) => powershellOut(CALFIF_PROCS_PS + body, { ...process.env, CALFIF_EXE: exe });

// 이 자리(release\CalendarFIF-win32-x64\CalendarFIF.exe)에서 도는 프로세스 번호들.
function pidsAt(exe) {
  const out = calfifPs('Get-CalfifProcs | Where-Object { $_.Path -eq $exe } | ForEach-Object { $_.Id }; exit 0', exe);
  if (out === null) throw new Error('실행 중인 CalendarFIF를 확인하지 못했습니다.');
  return out.split(/\s+/).filter(Boolean).map(Number);
}

// 다른 자리(다른 폴더의 설치본)에서 도는 CalendarFIF. 앱은 한 번에 하나만 뜨므로(single instance) 이것이 켜져 있으면
// 새로 설치한 앱이 켜지자마자 스스로 꺼진다. 오래 걸리는 빌드 전에 알리고 멈춘다. 그 앱은 끄지 않는다.
function otherRunningPaths(exe) {
  const out = calfifPs('Get-CalfifProcs | Where-Object { $_.Path -and $_.Path -ne $exe } | ForEach-Object { $_.Path } | Sort-Object -Unique; exit 0', exe);
  if (out === null) throw new Error('실행 중인 CalendarFIF를 확인하지 못했습니다.');
  return out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
}

// 이 자리의 CalendarFIF.exe만 끈다. 끌 때마다 경로를 다시 읽고 프로세스 번호로만 끈다.
// - taskkill /T(프로세스 트리)는 쓰지 않는다: 부모 프로세스 번호가 재사용되면 앱과 상관없는 프로세스가 「자식」으로 잡혀 함께 꺼진다
//   (2026-12-16 실사용 확인에서 연달아 누른 build-install의 앞 cmd 창이 뒤 실행이 앱을 끌 때 같이 닫혔다).
// - 맨 위(부모가 이 앱이 아닌 것, 곧 Electron의 메인)부터 끈다. 자식을 먼저 끄면 메인이 자식을 다시 띄우고, 그 자식이 부모를 잃고
//   멈춘 채 남는다(2026-12-16 오너 원본 폴더). 메인이 꺼지면 자식은 스스로 끝난다. 남은 것은 다음 차례에 끈다.
function killAt(exe) {
  calfifPs('for ($round = 0; $round -lt 6; $round++) { $mine = @(Get-CalfifProcs | Where-Object { $_.Path -eq $exe }); if (-not $mine.Count) { break }; ' +
    '$ids = @($mine | ForEach-Object { $_.Id }); $roots = @($mine | Where-Object { $ids -notcontains $_.Parent }); if (-not $roots.Count) { $roots = $mine }; ' +
    'foreach ($p in $roots) { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue }; Start-Sleep -Milliseconds 1500 }; exit 0', exe);
}

async function stopInstalledApp() {
  const pids = pidsAt(appExe);
  if (!pids.length) {
    note('켜져 있는 CalendarFIF가 없습니다.');
    return;
  }
  detail(`켜져 있던 CalendarFIF(프로세스 ${pids.join(', ')})를 껐습니다.`);
  killAt(appExe);
  for (let i = 0; i < 50 && pidsAt(appExe).length; i++) await sleep(200);
  if (pidsAt(appExe).length) throw new Error('CalendarFIF가 꺼지지 않았습니다. 트레이에서 앱을 끈 뒤 다시 눌러 주세요.');
}

async function startInstalledApp() {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE; // 빈 값이어도 Electron이 Node로 돌아 창 없이 끝난다.
  // 이 스크립트만 쓰는 값은 앱에 넘기지 않는다(CALFIF_EMU는 시험 실행에서 일부러 넘긴다).
  for (const k of ['CALFIF_BUILD_ID', 'CALFIF_FAIL_AT', 'CALFIF_KEEP_REPLACED', 'CALFIF_DEPLOY_DRY_RUN', 'CALFIF_INSTALL_ROOT', 'CALFIF_NO_PAUSE', 'CALFIF_FORCE_NPM_CI']) delete env[k];
  // Start-Process(ShellExecute)로 띄운다. Node의 spawn은 Windows에서 이 스크립트의 출력 핸들을 앱에 물려주어,
  // 출력을 받아 가는 쪽(자동 설치를 부른 도구, 파이프)이 앱이 꺼질 때까지 끝나지 않았다.
  const started = spawnSync('powershell', ['-NoProfile', '-Command', 'Start-Process -FilePath $env:CALFIF_EXE -WorkingDirectory $env:CALFIF_DIR'],
    { env: { ...env, CALFIF_EXE: appExe, CALFIF_DIR: appDir }, stdio: 'ignore', timeout: 60000 });
  if (started.status !== 0) throw new Error(`새 앱을 켜지 못했습니다(종료 코드 ${started.status}): ${appExe}`);
  // 켜자마자 죽는 앱(설정·모듈 오류, 다른 자리의 CalendarFIF)을 가리려고 몇 초 뒤에 두 번 살아 있는지 본다.
  // GitFIF에서 "배포 뒤 자동 실행 안 됨"이 있었다. 살아 있지 않으면 실패로 알린다.
  for (const waitMs of [8000, 4000]) {
    await sleep(waitMs);
    if (process.env.CALFIF_FAIL_AT === 'start' || !pidsAt(appExe).length) {
      if (process.env.CALFIF_FAIL_AT === 'start') throw new Error('시험: 새 앱이 켜진 뒤 꺼진 것으로 흉내 냈습니다(CALFIF_FAIL_AT=start).');
      const others = otherRunningPaths(appExe);
      const why = others.length ? ` 다른 자리의 CalendarFIF가 켜져 있습니다: ${others.join(', ')}` : ` ${appExe}를 직접 실행해 오류를 확인해 주세요.`;
      throw new Error(`새 앱이 켜진 뒤 바로 꺼졌습니다.${why}`);
    }
  }
  const alive = pidsAt(appExe);
  detail(`켜져 있음(12초 뒤 확인, 프로세스 ${alive.length}개, 작업 폴더 = 설치 폴더)`);
  note(`프로세스: ${alive.join(', ')}`);
}

// 쓰던 앱으로 되돌린다: 새 앱을 끄고, build\pack-replaced의 사본을 설치 자리에 다시 넣는다. 사본이 없으면(처음 설치였거나
// 바꿔 넣기 전에 멈춤) 그 자리에 있는 것을 그대로 둔다.
async function rollbackInstall() {
  if (!existsSync(path.join(backupDir, 'CalendarFIF.exe'))) return false;
  killAt(appExe);
  for (let i = 0; i < 50 && pidsAt(appExe).length; i++) await sleep(200);
  if (existsSync(appDir)) {
    const failed = path.join(sourceRoot, 'build', 'pack-failed');
    rmSync(failed, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
    await moveRetry(appDir, failed);
  }
  mkdirSync(installRoot, { recursive: true });
  await moveRetry(backupDir, appDir);
  detail(`쓰던 앱으로 되돌렸습니다: ${appExe}`);
  rmSync(path.join(sourceRoot, 'build', 'pack-failed'), { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  return true;
}

// 이 PC에 설치. 앱을 끈 뒤 어디서 멈추든 쓰던 앱을 되돌리고 켜져 있었으면 다시 켠다.
async function installAndStart(nextStep) {
  // 지난 실행이 남긴 사본은 이번 것이 아니다. 엉뚱한 것으로 되돌리지 않게 먼저 지운다.
  rmSync(backupDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  const wasRunning = pidsAt(appExe).length > 0;
  const runBefore = readRunEntries();
  note(`설치 자리: ${appDir} (${existsSync(appExe) ? (wasRunning ? '설치됨, 켜져 있음' : '설치됨, 꺼져 있음') : '설치되어 있지 않음'})`);
  try {
    await stopInstalledApp();
    failAt('install');
    await streamRetry('npx tsx scripts/pack-desktop.ts --install', { env: { ...process.env, CALFIF_KEEP_REPLACED: '1' } });
    // 설치 자리에 들어간 것이 이번에 꾸린 앱인지 빌드 번호로 본다(옛 앱이 남았거나 다른 실행의 앱이 들어갔으면 멈추고 되돌린다).
    if (readBuildId(appDir) !== buildId) throw new Error(`설치 자리의 앱이 이번에 꾸린 앱이 아닙니다(빌드 번호가 다릅니다): ${appDir}`);
    detail(`바꿔 넣음: ${appDir}`);
    nextStep();
    await startInstalledApp();
  } catch (error) {
    detail(`\x1b[33m설치가 끝나지 않아 원래대로 돌려놓습니다.\x1b[0m`);
    try {
      const restored = await rollbackInstall();
      if (!restored) detail('되돌릴 사본이 없어(처음 설치였거나 바꿔 넣기 전에 멈춤) 설치 자리는 그대로 둡니다.');
      if (wasRunning && existsSync(appExe)) {
        if (process.env.CALFIF_FAIL_AT === 'start') delete process.env.CALFIF_FAIL_AT; // 흉내는 새 앱에만
        detail('끄기 전에 켜져 있던 앱을 다시 켭니다(작업 폴더 = 설치 폴더).');
        await startInstalledApp();
      }
    } catch (again) {
      detail(`\x1b[31m되돌리거나 다시 켜지 못했습니다: ${again.message}\x1b[0m`);
    }
    restoreRunEntries(runBefore);
    throw error;
  }
  rmSync(backupDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  const runAfter = readRunEntries();
  if (runAfter) note(`Windows 시작 프로그램: ${Object.values(runAfter).join(', ') || '(없음)'}`);
}

const startedAt = Date.now();
// 이 PC의 시각으로 yyyyMMdd-HHmmss(점검 폴더 이름. UTC로 적으면 9시간 어긋나 헷갈린다).
const localStamp = (d) => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}${String(d.getSeconds()).padStart(2, '0')}`;
const label = deploying ? 'Deploy' : checking ? 'Check' : 'Build-install';
// 점검의 작업 폴더. 실행마다 새로 만들고 꾸리기 ㆍ로그를 모두 여기에 둔다.
const checkWork = checking ? path.join(os.tmpdir(), `CalendarFIF-check-${localStamp(new Date(startedAt))}-${randomBytes(3).toString('hex')}`) : null;
if (checkWork) mkdirSync(checkWork, { recursive: true });
const logPath = startLog(deploying ? 'windows-deploy' : checking ? 'windows-check' : 'windows-build-install', checkWork ?? undefined);
let outcome = deploying ? '공개 저장소(CalendarFIF-Release)에 올렸습니다. 이 PC의 설치본은 그대로입니다.'
  : checking ? '빌드 점검을 통과했습니다. 설치본 ㆍ 켜진 앱 ㆍ Release는 그대로입니다.' : '새 CalendarFIF를 설치해 켰습니다.';
let failed = false;
try {
  printHeader(`CalendarFIF Windows ${deploying ? 'deploy (Release에 올리기만, 이 PC의 설치본은 건드리지 않음)' : checking ? 'check:build (설치 ㆍ 올리기 없이 빌드 점검만)' : 'build-install (이 PC에만, Release에는 올리지 않음)'}`, startedAt,
    [deploying ? `배포 저장소: ${releaseRoot}` : checking ? `점검 폴더: ${checkWork}` : `설치 자리: ${appDir}`]);
  note(`로그: ${logPath}`);
  // 같은 저장소(build-install은 같은 설치 자리, deploy는 같은 배포 저장소도)의 다른 실행이 끝나길 기다린다.
  // 점검은 잠금을 잡지 않는다(그들의 자리를 쓰지 않으므로 기다리게 하지도, 기다리지도 않는다).
  if (!checking) await acquireLocks([sourceRoot, deploying ? releaseRoot : installRoot], deploying ? 'deploy' : 'build-install');
  let n = 0;

  step(++n, TOTAL, '환경 확인');
  if (process.platform !== 'win32') throw new Error('Windows 빌드ㆍ설치와 배포는 Windows에서만 합니다. 맥에서는 scripts/Mac-build-install.command를 씁니다.');
  assertNode();
  assertDiskSpace([sourceRoot, os.tmpdir(), ...(deploying || checking ? [] : [installRoot])]);
  if (!deploying && !checking && !emuLaunch) {
    const others = otherRunningPaths(appExe);
    if (others.length)
      throw new Error(`다른 자리의 CalendarFIF가 켜져 있습니다: ${others.join(', ')}\n  CalendarFIF는 한 번에 하나만 뜨므로 새로 설치한 앱이 켜지지 않습니다. 그 앱을 트레이에서 끈 뒤 다시 눌러 주세요.`);
  }
  const { privateValues } = assertEnvLocal();
  await ensureDependencies();
  detail(`Node ${process.versions.node}, .env.local 있음, 부품 맞음`);

  let commit = null;
  let releaseHasMain = false;
  let token = null;
  if (deploying) {
    step(++n, TOTAL, '저장소 상태 확인과 최신 소스 받기');
    assertCleanSource();
    commit = await pullSource();
    await ensureDependencies(); // 받은 소스에서 의존성이 바뀌었으면 다시 설치한다
    releaseHasMain = await ensureReleaseRepository();
    detail(`main ${commit}`);

    step(++n, TOTAL, 'GitHub 인증 확인');
    token = resolveToken();
    detail('토큰 있음');
  }
  const ver = version();

  step(++n, TOTAL, '소스 검사 (타입 검사, 단위 시험)');
  await runChecks();

  step(++n, TOTAL, checking ? 'PC 앱 꾸리기와 이번 빌드 확인' : 'PC 앱 꾸리기');
  // build\pack-out에만 꾸린다. release\CalendarFIF-win32-x64(이 PC의 설치본)는 건드리지 않는다.
  // 백신이 파일을 잡아 난 실패는 다시 하고, 모듈을 못 찾으면 의존성을 새로 설치하고 다시 한다.
  // 꾸리기(@electron/packager)는 이 프로세스 안에서 끝까지 기다린다(Windows에서는 자식 프로세스를 띄우지 않는다. 아이콘도 JS로 고친다).
  // stream은 자식 ㆍ 손자가 출력 관을 모두 닫을 때(close)까지 기다린다. 그래도 끝난 뒤 결과는 빌드 번호로 확인한다.
  const packEnv = { ...process.env, CALFIF_BUILD_ID: buildId };
  if (checkWork) packEnv.CALFIF_PACK_WORK = checkWork;
  else delete packEnv.CALFIF_PACK_WORK;
  await streamRetry('npx tsx scripts/pack-desktop.ts --no-install', { onFail: repairModulesOnce, env: packEnv });
  const packedDir = checkWork ? path.join(checkWork, 'pack-out', APP_DIR) : stagedDir;
  const packedMain = path.join(packedDir, 'resources', 'app', 'desktop', 'main.cjs');
  if (!existsSync(packedMain) || !existsSync(path.join(packedDir, 'CalendarFIF.exe')) || readBuildId(packedDir) !== buildId)
    throw new Error('이번 빌드가 앱을 새로 꾸리지 못했습니다. 위 빌드 출력의 오류를 확인해 주세요. 옛 앱을 설치하거나 올리지 않고 멈춥니다.');
  detail(`CalendarFIF ${ver}: ${checking ? packedDir : path.relative(sourceRoot, packedDir)}`);

  if (checking) {
    // 점검은 여기까지다. 설치 ㆍ 앱 끄고 켜기 ㆍ 압축 ㆍ 올리기는 하지 않는다.
  } else if (!deploying) {
    step(++n, TOTAL, '이 PC에 설치 (기존 설치본을 지우고 바꿔 넣기)');
    await installAndStart(() => step(++n, TOTAL, '새 앱 켜고 살아 있는지 확인'));
  } else {
    step(++n, TOTAL, '비밀 검사와 압축');
    assertNoPrivateValues(packedDir, privateValues);
    mkdirSync(path.dirname(zipPath), { recursive: true });
    rmSync(zipPath, { force: true, maxRetries: 10, retryDelay: 500 });
    // Windows에 든 tar(bsdtar)로 zip을 만든다. Compress-Archive보다 훨씬 빠르다. zip 안의 맨 위 폴더는 CalendarFIF-win32-x64다.
    const tarExe = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe');
    run(tarExe, ['-a', '-c', '-f', zipPath, '-C', packOut, APP_DIR]);
    // 압축한 것이 이번 빌드인지 zip 안의 빌드 번호를 꺼내 본다(tar는 끝까지 기다리는 spawnSync로 돈다).
    const inZip = spawnSync(tarExe, ['-x', '-O', '-f', zipPath, `${APP_DIR}/${BUILD_ID_FILE.split(path.sep).join('/')}`], { encoding: 'utf8', timeout: 300000 });
    if (inZip.status !== 0 || inZip.stdout.trim() !== buildId) throw new Error(`압축한 zip이 이번에 꾸린 앱이 아닙니다(빌드 번호가 다릅니다): ${zipPath}`);
    detail(`압축: ${path.relative(sourceRoot, zipPath)} (${(statSync(zipPath).size / 1048576).toFixed(1)} MiB)`);
    if (process.env.CALFIF_DEPLOY_DRY_RUN === '1') {
      outcome = '시험(CALFIF_DEPLOY_DRY_RUN=1): 올리기 직전에서 멈췄습니다. Release와 배포 저장소는 바꾸지 않았습니다.';
    } else {
      step(++n, TOTAL, 'GitHub Release에 올리기');
      if (!releaseHasMain) {
        // 비어 있는 저장소에는 릴리스(태그)를 만들 수 없어 README로 첫 커밋을 먼저 올린다.
        writeFileSync(path.join(releaseRoot, 'README.md'), releaseReadme(ver));
        await commitReleaseRepository('처음 만듦: README', token);
      }
      const result = await uploadAssets({
        token, version: ver, notes: releaseNotes(ver),
        assets: [{ name: ASSET, path: zipPath, contentType: 'application/zip' }],
      });

      step(++n, TOTAL, '배포 저장소 갱신과 공개 주소 확인');
      const sumsPath = path.join(releaseRoot, 'SHA256SUMS.txt');
      writeFileSync(sumsPath, mergeChecksums(existsSync(sumsPath) ? readFileSync(sumsPath, 'utf8') : '', result.uploaded));
      writeFileSync(path.join(releaseRoot, 'README.md'), releaseReadme(ver));
      await commitReleaseRepository(`배포: Windows ${result.tag} (소스 ${commit})`, token);
      const url = await verifyPublished(ASSET, result.uploaded[0].bytes);
      detail(`릴리스: ${result.url}`);
      detail(`내려받기: ${url}`);
      outcome = `CalendarFIF ${result.tag}를 공개 저장소(CalendarFIF-Release)에 올렸습니다. 이 PC의 설치본은 그대로입니다.`;
    }
  }
  finish(null, startedAt, { label, success: outcome });
} catch (error) {
  failed = true;
  finish(error, startedAt, { label });
  if (checkWork) log(`\x1b[33m  점검 폴더를 남겨 둡니다: ${checkWork}\x1b[0m`);
} finally {
  releaseLocks();
  if (checkWork && !failed) rmSync(checkWork, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
}
