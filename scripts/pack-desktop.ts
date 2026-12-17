import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { packager } from '@electron/packager';
import { bundleProblem, guardDecision, hasTopLevelKoffiRequire, inUsePaths, staleReleases, swapDir } from './pack-check';
import { stageManifest } from './pack-manifest';

// 사용법: tsx scripts/pack-desktop.ts [--emu | --install | --clean | --no-install]
// 기본은 실제 프로젝트용이다. build/pack-out/에 꾸린 뒤 release/CalendarFIF-win32-x64/에 바꿔 넣는다.
// 버전 폴더(release/0.6.0/ 같은 것)는 만들지 않는다(사용자가 정했다: release 바로 아래에 CalendarFIF-win32-x64 하나만).
// 자리가 늘 같으므로 Windows 시작 프로그램도 그대로 맞는다.
// release의 앱이 실행 중이면 바꿔 넣지 않고 멈춘다. 꾸린 것은 build/pack-out/에 남으니 앱을 끄고 --install로 바꿔 넣는다.
// 바꿔 넣은 뒤 예전 방식의 버전 폴더를 지운다. 실행 중이거나 Windows 시작 프로그램이 가리키는 것은 남긴다.
// --emu는 에뮬레이터용(build/release-emu/)이다. --clean은 꾸리지 않고 버전 폴더 정리만 한다.
const emu = process.argv.includes('--emu');
const cleanOnly = process.argv.includes('--clean');
const installOnly = process.argv.includes('--install');
// --no-install: build/pack-out에 꾸리기만 하고 바꿔 넣지 않는다(배포 스크립트가 앱을 끈 뒤 --install로 바꿔 넣는다).
// CALFIF_PACK_WORK=<폴더>: 빌드 점검(npm run check:build)용. 화면 묶음 ㆍ 메인 묶음 ㆍ 꾸리기 자리 ㆍ packager 임시 폴더를 모두 그 폴더 안에 두고
// 바꿔 넣지 않는다. 이 작업 폴더의 build\ ㆍ dist-desktop ㆍ release와 build-install ㆍ deploy가 쓰는 자리는 건드리지 않는다(2026-12-17).
const work = !emu && process.env.CALFIF_PACK_WORK ? resolve(process.env.CALFIF_PACK_WORK) : null;
const noInstall = process.argv.includes('--no-install') || work !== null;
const root = resolve('.');
const APP_DIR = 'CalendarFIF-win32-x64';
const STAGED_OUT = 'build/pack-out';
// 설치 자리(release 폴더). 기본은 이 저장소의 release다. 다른 작업 폴더(워크트리)에서 꾸린 것을 이 PC의 원래 설치 자리에
// 넣을 때는 CALFIF_INSTALL_ROOT에 그 release 폴더를 준다(2026-12-15: 원본 폴더의 소스를 건드리지 않고 설치하려고).
const releaseDir = process.env.CALFIF_INSTALL_ROOT ? resolve(root, process.env.CALFIF_INSTALL_ROOT) : resolve(root, 'release');
const target = resolve(releaseDir, APP_DIR);
// 백신 ㆍ 검색 색인이 막 만든 파일을 잠깐 쥐면 지우기가 EBUSY ㆍ EPERM ㆍ ENOTEMPTY로 실패한다. Node가 스스로 몇 번 다시 하게 한다.
const removeDir = (p: string): void => rmSync(p, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
// @electron/packager는 시작할 때 <tmpdir>\electron-packager를 통째로 지운다. 기본(%TEMP%)을 쓰면 다른 저장소나 다른 작업 폴더의
// 꾸리기와 서로 지운다(GitFIF에서 2026-12-15에 그렇게 깨졌다). 이 작업 폴더만의 자리를 쓴다(같은 폴더의 꾸리기는 잠금으로 하나씩 돈다).
const packagerTmp = work
  ? resolve(work, 'packager-tmp')
  : resolve(tmpdir(), `calendarfif-packager-${createHash('sha1').update(root.toLowerCase()).digest('hex').slice(0, 12)}`);
const readJson = (path: string) => JSON.parse(readFileSync(resolve(root, path), 'utf8')) as { version: string; dependencies?: Record<string, string> };

// 실행 중인 CalendarFIF.exe의 경로를 줄마다 낸다(읽지 못하면 '?'). Get-Process의 Path는 막 만들어져 멈춰 있는 프로세스에서 비어 나와
// (2026-12-16 오너 원본 폴더: 앱을 끄는 사이 옛 앱이 다시 띄운 자식이 부모를 잃고 멈춘 채 남았다) Win32_Process의 ExecutablePath를 보고,
// 비었으면 명령줄의 첫 낱말에서 경로를 읽는다.
const RUNNING_PATHS_PS = String.raw`Get-CimInstance Win32_Process -Filter "Name='CalendarFIF.exe'" -ErrorAction SilentlyContinue | ForEach-Object { $p = $_.ExecutablePath; if (-not $p -and $_.CommandLine -match '^\s*"([^"]+)"') { $p = $Matches[1] } elseif (-not $p -and $_.CommandLine -match '^\s*(\S+)') { $p = $Matches[1] }; if ($p) { $p } else { '?' } }; `;
// 쓰이고 있는 실행 파일을 줄마다 하나씩 낸다: 실행 중인 앱의 경로(읽지 못하면 '?')와, Windows 시작 프로그램에 적힌 명령('RUN:'을 붙인다).
const IN_USE_PS =
  RUNNING_PATHS_PS +
  "$run = Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run' -ErrorAction SilentlyContinue; " +
  "if ($run) { $run.PSObject.Properties | Where-Object { $_.Value -is [string] -and $_.Value -like '*CalendarFIF.exe*' } | ForEach-Object { 'RUN:' + $_.Value } }; exit 0";
const hasPackagedApp = (dir: string): boolean => existsSync(resolve(dir, 'CalendarFIF.exe')) || existsSync(resolve(dir, 'CalendarFIF-win32-x64', 'CalendarFIF.exe'));

/** release에 keep 폴더만 남긴다. 실행 중이거나 Windows 시작 프로그램이 가리키는 옛 버전은 남기고 알린다. 확인하지 못하면 아무것도 지우지 않는다. */
function removeOldReleases(keep: string): void {
  if (!existsSync(resolve(releaseDir, keep))) {
    console.log(`release/${keep}이 없어서 옛 버전을 지우지 않았다.`);
    return;
  }
  const entries = readdirSync(releaseDir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => ({ name: e.name, hasApp: hasPackagedApp(resolve(releaseDir, e.name)) }));
  const inUse = inUsePaths(spawnSync('powershell', ['-NoProfile', '-Command', IN_USE_PS], { encoding: 'utf8', timeout: 30000 }));
  if (inUse === null) {
    console.log('실행 중인 앱과 Windows 시작 프로그램을 확인하지 못해서 옛 버전을 지우지 않았다.');
    return;
  }
  const { remove, busy } = staleReleases(entries, keep, inUse, releaseDir);
  for (const name of remove) {
    try {
      removeDir(resolve(releaseDir, name));
      console.log(`옛 버전을 지웠다: release/${name}`);
    } catch (e) {
      // 옛 버전을 못 지운 것은 설치 실패가 아니다. 다음 꾸리기나 npm run desktop:clean이 지운다.
      console.log(`옛 버전 release/${name}을 지우지 못해 남겨 두었다: ${String(e)}`);
    }
  }
  for (const name of busy) {
    console.log(`옛 버전 release/${name}은 실행 중이거나 Windows 시작 프로그램이 가리키고 있어서 남겨 두었다. 새 버전으로 바꿔 실행한 뒤 \`npm run desktop:clean\`을 돌리면 지워진다.`);
  }
  if (remove.length === 0 && busy.length === 0) console.log('지울 옛 버전이 없다.');
}

// 켜진 것이 없으면 Get-Process가 (조용히) 실패해 종료 코드가 1이 되므로 끝에 exit 0을 둔다. 그러지 않으면 "확인하지 못했다"로 멈춘다.
// PC가 바쁘면(백신 검사, 빌드 직후) PowerShell이 늦게 떠 시간 초과가 날 수 있어 세 번까지 다시 한다(2026-12-16).
const runningApps = () => {
  const probe = () =>
    spawnSync('powershell', ['-NoProfile', '-Command', RUNNING_PATHS_PS + 'exit 0'], { encoding: 'utf8', timeout: 60000 });
  let r = probe();
  for (let i = 1; i < 3 && (r.error || r.status !== 0); i += 1)
    r = probe();
  return r;
};

// 막 만든 파일을 백신이 잠깐 쥐고 있으면 폴더 옮기기가 실패할 수 있어 몇 번 다시 한다.
function renameRetry(from: string, to: string): void {
  for (let i = 0; ; i += 1) {
    try {
      renameSync(from, to);
      return;
    } catch (e) {
      if (i >= 9) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
    }
  }
}

/** build/pack-out에 꾸린 앱을 release/CalendarFIF-win32-x64에 바꿔 넣고 옛 버전 폴더를 지운다. 그 자리의 앱이 실행 중이면 멈춘다. */
function install(): void {
  const staged = resolve(root, STAGED_OUT, APP_DIR);
  if (!existsSync(resolve(staged, 'CalendarFIF.exe'))) {
    console.error(`바꿔 넣을 앱이 없다: ${staged}. 먼저 npm run desktop:pack을 돌린다.`);
    process.exit(1);
  }
  const decision = guardDecision(runningApps(), target);
  if (!decision.ok) {
    console.error(`${decision.message}\n꾸린 앱은 ${staged}에 있다. 앱을 끄고 npm run desktop:install을 돌리면 바꿔 넣는다.`);
    process.exit(1);
  }
  mkdirSync(releaseDir, { recursive: true });
  const aside = resolve(root, 'build/pack-replaced');
  removeDir(aside);
  // CALFIF_KEEP_REPLACED=1: 쓰던 앱을 build/pack-replaced에 남긴다. scripts/deploy/windows.mjs가 새 앱이 켜진 것을 본 뒤에 지우고,
  // 켜지지 않으면 이것으로 되돌린다.
  const keep = process.env.CALFIF_KEEP_REPLACED === '1';
  const problem = swapDir({ exists: existsSync, rename: renameRetry, remove: (p) => (keep ? undefined : removeDir(p)) }, staged, target, aside);
  if (problem) {
    console.error(problem);
    process.exit(1);
  }
  console.log(`바꿔 넣었다: ${resolve(target, 'CalendarFIF.exe')}`);
  removeOldReleases(APP_DIR);
}

if (cleanOnly) {
  removeOldReleases(APP_DIR);
  process.exit(0);
}
if (installOnly) {
  install();
  process.exit(0);
}

const build = (extra: NodeJS.ProcessEnv, cliArgs: string[]) => {
  const r = spawnSync('npx', ['vite', 'build', ...cliArgs], { stdio: 'inherit', shell: true, cwd: root, env: { ...process.env, ...extra } });
  if (r.status !== 0) process.exit(r.status ?? 1);
};

const out = emu ? 'build/release-emu' : STAGED_OUT;
const outDir = work ? resolve(work, 'pack-out') : resolve(root, out);
// vite가 묶음을 쓰는 곳. 점검(work)일 때는 --outDir로 그 폴더 안으로 옮긴다.
const rendererDir = work ? resolve(work, 'dist-desktop') : resolve(root, emu ? 'dist-desktop-emu' : 'dist-desktop');
const desktopBuildDir = work ? resolve(work, 'desktop') : resolve(root, 'build/desktop');
const outDirArgs = (dir: string): string[] => (work ? ['--outDir', JSON.stringify(dir)] : []);
// 꾸리는 곳(build/pack-out)의 앱이 켜져 있으면 지우다 멈춘다. 켜져 있거나 확인하지 못하면 아무것도 하지 않고 멈춘다.
// 위치를 읽지 못한 프로세스는 '?'로 알린다. release의 앱은 꾸리는 동안 켜져 있어도 된다(바꿔 넣을 때 본다).
const ensureNotRunning = (): void => {
  if (emu) return;
  const decision = guardDecision(runningApps(), outDir);
  if (!decision.ok) {
    console.error(decision.message);
    process.exit(1);
  }
};
ensureNotRunning();

const emuBuild = emu ? '1' : '0';
build({}, ['--mode', emu ? 'desktop-emu' : 'desktop', ...outDirArgs(rendererDir)]);
// 고른 변형과 화면 묶음이 맞아야 한다(실제 앱에 에뮬레이터 설정이 들어가거나 그 반대가 되지 않게).
const bundleText = readdirSync(resolve(rendererDir, 'assets'))
  .filter((name) => name.endsWith('.js'))
  .map((name) => readFileSync(resolve(rendererDir, 'assets', name), 'utf8'))
  .join('\n');
const problem = bundleProblem(emu, bundleText);
if (problem) {
  console.error(problem);
  process.exit(1);
}
build({ CALFIF_EMU_BUILD: emuBuild }, ['-c', 'vite.desktop.config.ts', ...outDirArgs(desktopBuildDir)]);
build({ CALFIF_EMU_BUILD: emuBuild, VITE_DESKTOP_ENTRY: 'preload' }, ['-c', 'vite.desktop.config.ts', ...outDirArgs(desktopBuildDir)]);
build({ CALFIF_EMU_BUILD: emuBuild, VITE_DESKTOP_ENTRY: 'iconWorker' }, ['-c', 'vite.desktop.config.ts', ...outDirArgs(desktopBuildDir)]);

if (hasTopLevelKoffiRequire(readFileSync(resolve(desktopBuildDir, 'main.cjs'), 'utf8'))) {
  console.error('main.cjs가 맨 위에서 koffi를 읽는다. koffi.node를 못 읽는 PC에서 앱이 시작 전에 죽는다');
  process.exit(1);
}

const stage = work ? resolve(work, 'pack-stage') : resolve(root, 'build/pack-stage');
removeDir(stage);
mkdirSync(stage, { recursive: true });
// 이번 꾸리기의 빌드 번호(scripts/deploy/windows.mjs가 CALFIF_BUILD_ID로 넘긴다). 꾸린 앱의 resources/app/build-id.txt가 되고,
// 스크립트는 파일 시각이 아니라 이 값으로 「이번에 꾸린 앱」인지 확인한다.
if (process.env.CALFIF_BUILD_ID) writeFileSync(resolve(stage, 'build-id.txt'), `${process.env.CALFIF_BUILD_ID}\n`);
writeFileSync(resolve(stage, 'package.json'), JSON.stringify(stageManifest(readJson('package.json'), readJson('node_modules/koffi/package.json').version), null, 2));
cpSync(desktopBuildDir, resolve(stage, 'desktop'), { recursive: true });
cpSync(rendererDir, resolve(stage, 'dist-desktop'), { recursive: true });
// koffi의 실행 파일(.node)은 플랫폼별 패키지에 들어 있다.
for (const dir of ['koffi', '@koromix/koffi-win32-x64']) cpSync(resolve(root, 'node_modules', dir), resolve(stage, 'node_modules', dir), { recursive: true });

ensureNotRunning(); // 빌드에 걸린 시간 동안 앱이 켜졌을 수 있다
const made = await packager({
  dir: stage,
  out: outDir,
  name: 'CalendarFIF',
  // 실행 파일의 아이콘. npx tsx scripts/make-icons.ts가 만든다.
  icon: resolve(root, 'public/favicon.ico'),
  platform: 'win32',
  arch: 'x64',
  electronVersion: readJson('node_modules/electron/package.json').version,
  overwrite: true,
  prune: false,
  asar: false,
  tmpdir: packagerTmp,
});
console.log(`꾸렸다: ${made.join(', ')}`);
if (!emu && !noInstall) install();
