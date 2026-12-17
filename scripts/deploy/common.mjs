// 윈도우·맥 build-install/deploy 스크립트(scripts/deploy/windows.mjs, mac.mjs)가 함께 쓰는 부분이다. 구조는 레코드펫(scripts/deploy-release.mjs)을 따르고,
// 단계 표시와 단계별 시간, 로그 파일은 GitFIF를 따른다. 2026-12-15부터 deploy는 올리기만 하고 이 PC에 설치하지 않는다
// (설치는 build-install이 한다. 네 저장소의 scripts 이름과 기능을 같게 한 오너 지시).
//
// 바이너리는 어느 저장소에도 커밋하지 않는다. GitHub의 저장소 파일 한도는 100 MiB인데 꾸린 앱은 그보다 크고,
// 바이너리는 릴리스 자산에 두는 것이 맞다. 자산 이름을 버전과 무관하게 고정해
// `releases/latest/download/<이름>` 주소가 늘 최신을 가리킨다. 배포 저장소에는 README와 체크섬만 커밋한다.
//
// 비밀: 토큰은 환경 변수나 git 자격 증명, gh에서 읽어 쓰기만 하고 출력하지 않는다(hide).
// .env.local의 값 가운데 VITE_로 시작하는 것은 Firebase 웹 설정과 공휴일 자료 주소라 이미 공개된 웹앱에도
// 그대로 실려 나가는 값이다. VITE_가 아닌 값(OWNER_UID 등)은 앱에 들어가면 안 되므로 올리기 전에 꾸린 앱을 훑는다.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import buildLock from './buildLock.cjs';
import failureHints from './failureHints.cjs';
import transientRetry from './transientRetry.cjs';

export const { isTransientFsError } = transientRetry;
export const { hintFor, checkDiskSpace } = failureHints;

export const RELEASE_REPOSITORY = 'wlsvy19/CalendarFIF-Release';
export const API = 'https://api.github.com';
export const UPLOADS = 'https://uploads.github.com';
export const sourceRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const releaseRoot = process.env.CALFIF_RELEASE_DIR
  ? path.resolve(sourceRoot, process.env.CALFIF_RELEASE_DIR)
  : path.join(sourceRoot, '..', 'CalendarFIF-Release');
// 앱이 쓰는 Firebase 설정. 하나라도 비면 로그인부터 안 되는 앱이 꾸려진다.
export const REQUIRED_ENV = ['VITE_FIREBASE_API_KEY', 'VITE_FIREBASE_AUTH_DOMAIN', 'VITE_FIREBASE_PROJECT_ID', 'VITE_FIREBASE_APP_ID'];

// ── 로그와 단계 ─────────────────────────────────────────────
let logFile = null;
const secrets = new Set();
export const hide = (text) => {
  let out = String(text);
  for (const s of secrets) if (s) out = out.split(s).join('[숨김]');
  return out;
};
export function addSecret(value) {
  if (value && value.length >= 6) secrets.add(value);
}
// dir을 주면 그 폴더에 적는다(빌드 점검은 저장소의 build\에 아무것도 남기지 않으려고 점검 폴더에 적는다).
export function startLog(name, dir = path.join(sourceRoot, 'build', 'deploy-logs')) {
  mkdirSync(dir, { recursive: true });
  // 이 PC의 시각으로 적는다(UTC로 적으면 한국 시각과 9시간 어긋나 찾기 헷갈린다).
  const d = new Date();
  const p2 = (n) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}_${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}`;
  // 두 실행이 같은 초에 시작해도 한 파일에 섞이지 않게 프로세스 번호를 붙인다.
  logFile = path.join(dir, `${name}-${stamp}-${process.pid}.log`);
  return logFile;
}
// 마지막 출력(64 KiB)을 들고 있다가 실패했을 때 원인을 가려 한국어 안내를 고른다(printFailure).
let recent = '';
export const recentOutput = () => recent;
function write(stream, text) {
  const clean = hide(text);
  stream.write(clean);
  recent = (recent + clean).slice(-64 * 1024);
  if (logFile) appendFileSync(logFile, clean);
}
export const log = (...parts) => write(process.stdout, parts.join(' ') + '\n');
export const logError = (...parts) => write(process.stderr, parts.join(' ') + '\n');

// 로그 파일에만 적는다(화면에는 내지 않는다). 성공한 명령의 긴 출력, 자세한 경로 같은 것.
export const note = (...parts) => record(parts.join(' ') + '\n');
function record(text) {
  const clean = hide(text);
  recent = (recent + clean).slice(-64 * 1024);
  if (logFile) appendFileSync(logFile, clean);
}

// ── 진행 ㆍ 결과 출력 ─────────────────────────────────────────
// GitFIF ㆍ recordpet ㆍ SweetChan과 같은 꼴(2026-12-16 오너: 「쓸데없는 로그를 다 지우고, 다른 프로그램들처럼 시작한 시간 ㆍ
// 걸린 시간 등 같은 형식으로만」. 기준은 SweetChan d5f4ca2의 scripts/deploy/common.mjs):
//   맨 위   CalendarFIF Windows build-install (...) / 소스: ... / Build start: 2026.12.16 10:00:00
//   단계    [k/N] 단계 이름 (청록), 그 아래는 꼭 필요한 한두 줄만 두 칸 들여서
//   맨 끝   단계별 걸린 시간(단계마다) / Build start / Build-install date(또는 Deploy date) / Total time / 성공(파랑) ㆍ 실패(빨강) 띠
// 시험 ㆍ npm ci ㆍ 빌드 도구의 출력은 성공하면 숨기고(로그 파일에는 남는다) 실패하면 실패 부분과 끝부분만 보인다.

/** 2026.12.16 10:04:21 (이 컴퓨터 시각). */
export function formatClock(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}.${p(date.getMonth() + 1)}.${p(date.getDate())} ${p(date.getHours())}:${p(date.getMinutes())}:${p(date.getSeconds())}`;
}

/** 4m 21s ㆍ 38s ㆍ 1h 2m 3s. */
export function formatDuration(ms) {
  const total = Math.max(0, Math.round((Number(ms) || 0) / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h) return `${h}h ${m}m ${s}s`;
  if (m) return `${m}m ${s}s`;
  return `${s}s`;
}

/** 맨 위 머리말. 시작 시각이 바로 보이게 한다. */
export function printHeader(title, startedAt, lines = []) {
  log(title);
  log(`소스: ${sourceRoot}`);
  for (const line of lines) log(line);
  log(`Build start: ${formatClock(new Date(startedAt))}`);
}

const steps = [];
let current = null;
const finishStep = () => {
  if (current) steps.push({ name: current.name, ms: Date.now() - current.at });
  current = null;
};
/** [k/N] 단계 이름(청록). 단계마다 걸린 시간을 잰다. 단계 아래 줄은 detail로 두 칸 들여 쓴다. */
export function step(index, total, name) {
  finishStep();
  current = { name, at: Date.now() };
  log('');
  log(`\x1b[36m[${index}/${total}] ${name}\x1b[0m`);
}
export const detail = (...parts) => log(`  ${parts.join(' ')}`);

/**
 * 끝맺음. 단계별 걸린 시간, 시작 시각 ㆍ 끝난 시각 ㆍ 걸린 시간, 그리고 성공(파랑) ㆍ 실패(빨강) 띠를 찍고 종료 코드를 정한다.
 * 알아본 실패는 할 일을 한국어로 덧붙인다(hintFor). label은 'Build-install' 또는 'Deploy'.
 */
export function finish(error, startedAt, { label = 'Build-install', success = '끝났습니다.', now = new Date() } = {}) {
  finishStep();
  log('');
  if (steps.length) {
    log('단계별 걸린 시간');
    for (const s of steps) log(`  ${formatDuration(s.ms).padStart(7)}  ${s.name}`);
    log('');
  }
  log(`Build start: ${formatClock(new Date(startedAt))}`);
  log(`${label} date: ${formatClock(now)}`);
  log(`Total time: ${formatDuration(now.getTime() - startedAt)}`);
  log('');
  const bar = '==============================';
  if (error) {
    log(`\x1b[1;31m${bar}\x1b[0m`);
    log(`\x1b[1;31m실패: ${error.message}\x1b[0m`);
    for (const line of failureNotes(error)) log(`\x1b[33m  ${line}\x1b[0m`);
    if (logFile) log(`\x1b[33m  전체 기록: ${logFile}\x1b[0m`);
    log(`\x1b[1;31m${bar}\x1b[0m`);
    process.exitCode = 1;
  } else {
    log(`\x1b[1;34m${bar}\x1b[0m`);
    log(`\x1b[1;34m성공: ${success}\x1b[0m`);
    log(`\x1b[1;34m${bar}\x1b[0m`);
  }
}

// ── 명령 실행 ───────────────────────────────────────────────
// 출력을 받아 오는 짧은 명령. 실패하면 멈춘다(okStatus로 허용한 종료 코드는 제외).
export function run(file, args, { cwd = sourceRoot, input, okStatus = [0], shell = false, env = process.env } = {}) {
  const r = spawnSync(file, args, { cwd, input, env, encoding: 'utf8', shell, maxBuffer: 64 * 1024 * 1024 });
  if (r.error) throw new Error(`${file} 실행 실패: ${r.error.code ?? r.error.message}`);
  if (!okStatus.includes(r.status)) throw new Error(`${file} ${args.join(' ')} 실패 (종료 코드 ${r.status})\n${hide(r.stderr ?? '')}`);
  return r.stdout ?? '';
}

// 빌드와 시험처럼 출력이 긴 명령. 출력은 로그 파일에만 적고 화면에는 내지 않는다(2026-12-16 오너: 쓸데없는 로그 지우기).
// 실패하면 그 명령의 실패 부분과 끝부분(failurePart, 기본은 끝 60줄)을 화면에 보인다. 받아 두는 것은 마지막 256 KiB뿐이다.
// 명령은 모두 이 파일들 안의 고정 문자열이라 셸을 거쳐도 바깥 입력이 섞이지 않는다.
// 실패하면 그 명령의 마지막 출력을 error.output에 붙인다(다시 시도할지, 무엇을 안내할지 가른다). 성공하면 출력을 돌려준다.
export function stream(command, { cwd = sourceRoot, env = process.env, failurePart = (text) => tailLines(text, 60) } = {}) {
  note(`> ${command}`);
  return new Promise((resolve, reject) => {
    let output = '';
    const keep = (d) => { const t = d.toString(); output = (output + t).slice(-256 * 1024); record(t); };
    const child = spawn(command, { cwd, env, shell: true });
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    const fail = (message) => {
      const shown = failurePart(stripAnsi(hide(output))).trim();
      if (shown) {
        log(`  --- ${command} 출력(실패 부분과 끝부분) ---`);
        for (const line of shown.split(/\r?\n/)) log(`  ${line}`);
        log('  ---');
      }
      reject(Object.assign(new Error(message), { output }));
    };
    child.on('error', (e) => fail(`${command} 실행 실패: ${e.message}`));
    child.on('close', (code) => (code === 0 ? resolve(output) : fail(`${command} 실패 (종료 코드 ${code})`)));
  });
}

// eslint-disable-next-line no-control-regex
export const stripAnsi = (text) => String(text).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');
export const tailLines = (text, n) => String(text).replace(/\s+$/u, '').split(/\r?\n/).slice(-n).join('\n');

/** vitest 출력에서 시험 수를 읽는다(「Tests  1607 passed (1607)」, 실패가 있으면 「Tests  2 failed | 1605 passed (1607)」). 못 읽으면 null. */
export function vitestCounts(output) {
  const m = /^\s*Tests\s+(.+?)\s+\((\d+)\)\s*$/mu.exec(stripAnsi(output));
  if (!m) return null;
  const count = (word) => Number(new RegExp(`(\\d+) ${word}`, 'u').exec(m[1])?.[1] ?? 0);
  return { tests: Number(m[2]), pass: count('passed'), fail: count('failed') };
}

/** 실패한 vitest 출력에서 보여 줄 부분: 「Failed Tests」(없으면 「Failed Suites」 ㆍ「Unhandled」) 묶음부터 끝까지(최대 150줄), 없으면 끝 80줄. */
export function vitestFailurePart(output) {
  const text = stripAnsi(output);
  const at = text.search(/^.*(?:Failed Tests|Failed Suites|Unhandled (?:Errors|Rejection)).*$/mu);
  if (at < 0) return tailLines(text, 80);
  const lines = text.slice(at).replace(/\s+$/u, '').split(/\r?\n/);
  return lines.length > 150 ? [...lines.slice(0, 120), '  …', ...lines.slice(-30)].join('\n') : lines.join('\n');
}

/**
 * 타입 검사와 단위 시험. 성공하면 출력을 숨기고 「타입 검사 통과」 ㆍ「시험 N개 통과」만, 실패하면 실패한 부분만 보인다.
 * 이 PC가 바쁘면 시간을 재는 시험이 가끔 실패해(2026-11-16, 2026-12-15) 시험은 한 번 더 돌린다. 일꾼 수도 줄인다(CLAUDE.md).
 */
export async function runChecks({ runner = stream } = {}) {
  await runner('npx tsc --noEmit', { failurePart: (text) => tailLines(text, 60) });
  detail('타입 검사 통과');
  for (let attempt = 1; ; attempt += 1) {
    try {
      const output = await runner('npx vitest run --project unit --project dom --maxWorkers=4', { failurePart: vitestFailurePart });
      const counts = vitestCounts(output);
      detail(counts ? `시험 ${counts.tests}개 통과` : '시험 통과');
      return counts;
    } catch (error) {
      const counts = vitestCounts(error.output ?? '');
      const what = counts?.fail ? `시험 ${counts.tests}개 가운데 ${counts.fail}개가 실패했습니다` : '시험이 실패했습니다';
      if (attempt >= 2) throw Object.assign(new Error(`${what}. 위 출력을 확인해 주세요.`), { output: error.output });
      detail(`[다시 시도] ${what}. PC가 바쁠 때 시간을 재는 시험이 가끔 실패해 한 번 더 돌려요.`);
    }
  }
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// 시험에서 기다림을 줄이려고 바꿀 수 있다(scripts/deploy/*.test.ts). 실제 실행은 이 값 그대로다.
export const retryTiming = { fsDelaysMs: [10000, 20000], netBaseMs: 2000 };

// 백신 ㆍ 검색 색인이 파일을 잠깐 잡아 난 실패(EBUSY ㆍ EPERM ㆍ ENOTEMPTY 등)면 잠깐 쉬고 다시 돌린다(모두 3번).
// 컴파일 오류처럼 다시 해도 같은 실패는 바로 멈춘다. onFail(error)이 true를 돌려주면(예: 의존성을 고쳤다) 한 번 더 돈다.
export async function streamRetry(command, { attempts = 3, onFail, runner = stream, ...options } = {}) {
  let fixed = false;
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await runner(command, options);
    } catch (error) {
      if (!fixed && onFail && (await onFail(error))) {
        fixed = true;
        detail(`[다시 시도] 고친 뒤 다시 해요: ${command}`);
        continue;
      }
      if (attempt >= attempts || !isTransientFsError(error.output ?? error.message)) throw error;
      const delay = retryTiming.fsDelaysMs[Math.min(attempt - 1, retryTiming.fsDelaysMs.length - 1)];
      detail(`[다시 시도] 파일 잠금 오류로 실패했어요(백신 ㆍ 검색 색인이 파일을 잠깐 잡은 것으로 보여요). ${Math.round(delay / 1000)}초 뒤 다시 해요 (${attempt + 1}/${attempts}).`);
      await sleep(delay);
    }
  }
}

// 네트워크가 잠깐 끊겨 난 실패인지. git의 출력과 fetch의 오류(cause 코드 포함)를 함께 본다.
const NETWORK_ERROR = /ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNREFUSED|ECONNRESET|ENETUNREACH|EHOSTUNREACH|EPIPE|UND_ERR_\w+|fetch failed|socket hang up|other side closed|Could not resolve host|unable to access 'https|Failed to connect|Connection (?:timed out|reset)|early EOF|RPC failed|TLS connection|TimeoutError|aborted due to timeout|\b(?:500|502|503|504) /iu;
export const isNetworkError = (text) => NETWORK_ERROR.test(String(text ?? ''));
const errorText = (e) => [e?.name, e?.message, e?.cause?.code, e?.cause?.message, e?.output].filter(Boolean).join(' ');

// 네트워크 일(git clone ㆍ fetch ㆍ push, GitHub 요청)을 끊김에 견디게 다시 한다. 2초, 4초, 8초 … 쉬고 모두 attempts번.
export async function withNetworkRetry(what, fn, { attempts = 5 } = {}) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await fn(attempt);
    } catch (error) {
      if (attempt >= attempts || !isNetworkError(errorText(error))) throw error;
      const delay = retryTiming.netBaseMs * 2 ** (attempt - 1);
      detail(`[다시 시도] ${what}: 네트워크가 잠깐 끊긴 것 같아요. ${Math.round(delay / 100) / 10}초 뒤 다시 해요 (${attempt + 1}/${attempts}).`);
      await sleep(delay);
    }
  }
}

// run()의 네트워크용. 실패의 stderr를 보고 끊김이면 다시 한다.
export const runNet = (what, file, args, options) =>
  withNetworkRetry(what, async () => {
    try {
      return run(file, args, options);
    } catch (error) {
      throw Object.assign(error, { output: error.message });
    }
  }, { attempts: 4 });

// ── git ────────────────────────────────────────────────────
// 어느 PC에서든 같게 돌도록 git을 부를 때 늘 붙이는 것(2026-12-17 오너 상시 규칙: 「어느 PC 이던 간에 잘 돼야 한다」).
// - safe.directory: 다른 Windows 사용자가 만든 폴더(다른 PC에서 복사해 온 폴더, exFAT ㆍ 네트워크 드라이브)는 git 2.35.2부터
//   「dubious ownership」으로 멈춘다. 이 저장소 폴더만 이 실행에서 믿게 한다(전역 설정은 바꾸지 않는다).
// - 판에 따라 없는 옵션(git branch --show-current는 2.22부터)은 쓰지 않는다. 출력 꼴이 바뀌지 않는 plumbing(rev-parse 등)을 쓴다.
export const gitArgs = (cwd, args) => ['-c', `safe.directory=${path.resolve(cwd).split(path.sep).join('/')}`, ...args];
export const git = (args, options = {}) => run('git', gitArgs(options.cwd ?? sourceRoot, args), options);
const gitNet = (what, args, options = {}) => runNet(what, 'git', gitArgs(options.cwd ?? sourceRoot, args), options);

// 배포 저장소에 커밋할 이름. 새 PC의 git에는 user.name ㆍ user.email이 없어 「Please tell me who you are」로 커밋이 멈춘다.
// 있으면 그것을 쓰고, 없는 것만 이 실행에서 일반 이름으로 채운다(전역 설정은 바꾸지 않는다. 개인 메일 주소는 쓰지 않는다).
export function commitIdentityArgs(cwd, read = (key) => spawnSync('git', gitArgs(cwd, ['config', '--get', key]), { cwd, encoding: 'utf8' }).stdout?.trim()) {
  const out = [];
  if (!read('user.name')) out.push('-c', 'user.name=CalendarFIF deploy');
  if (!read('user.email')) out.push('-c', 'user.email=calendarfif-deploy@users.noreply.github.com');
  return out;
}

// push는 찾아 둔 토큰(resolveToken)으로 한다. 그러지 않으면 PC의 git 자격 증명에 기대게 되어, GH_TOKEN이나 gh 로그인만 있는 PC에서
// 로그인 창이 뜨거나 멈춘다. 토큰은 명령줄에 쓰지 않고 환경 변수로 넘겨 이 실행의 자격 증명 도우미가 읽는다.
export function pushAuth(token) {
  if (!token) return { args: [], env: process.env };
  return {
    args: ['-c', 'credential.helper=', '-c', 'credential.helper=!f() { echo username=x-access-token; echo "password=$CALFIF_PUSH_TOKEN"; }; f'],
    env: { ...process.env, CALFIF_PUSH_TOKEN: token, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' },
  };
}

// ── 동시 실행 잠금 ───────────────────────────────────────────
// 같은 저장소의 build-install ㆍ deploy는 한 번에 하나씩 돈다(2026-12-15, GitFIF에서 둘을 동시에 눌러 서로의 빌드 산출물과
// packager 임시 폴더를 지워 둘 다 깨졌다. CalendarFIF도 dist-desktop ㆍ build\desktop ㆍ build\pack-stage ㆍ build\pack-out을 함께 쓴다).
// 뒤에 누른 쪽은 「앞 작업이 끝나길 기다리는 중」을 보이고 기다렸다가 이어서 돈다. 같은 것을 두 번 눌러도 같다.
// 잠금 파일은 OS 임시 폴더에 있고(경로 해시), 잡은 프로세스가 없어지면(창을 닫음, 실패) 다음 실행이 풀어 쓴다.
// 여러 곳(소스, 설치 자리, 배포 저장소)을 잡을 때는 늘 같은 차례(경로 순)로 잡아 서로 기다리다 멈추지 않게 한다.
const heldLocks = [];
export async function acquireLocks(roots, label) {
  const unique = [...new Map(roots.filter(Boolean).map((r) => [path.resolve(r).toLowerCase(), path.resolve(r)])).values()].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
  for (const root of unique) {
    const lockPath = buildLock.resolveLockPath(root);
    const since = Date.now();
    let timer = null;
    await buildLock.acquireBuildLock({
      lockPath, pid: process.pid, label,
      onStale: (h) => detail(`앞 작업(${h.broken ? '깨진 잠금' : `${h.label}, PID ${h.pid}`})이 이미 끝나 있어 잠금을 풀고 이어서 진행해요.`),
      onWait: (h) => {
        detail(`\x1b[33m${buildLock.formatWaitMessage(h, 0)}\x1b[0m`);
        note(`잠금 자리: ${root}`);
        clearInterval(timer);
        timer = setInterval(() => detail(buildLock.formatWaitMessage(h, Date.now() - since)), 60000);
      },
    });
    clearInterval(timer);
    heldLocks.push(lockPath);
    if (Date.now() - since > 1500) detail('앞 작업이 끝났어요. 이어서 진행해요.');
  }
}
export function releaseLocks() {
  while (heldLocks.length) buildLock.releaseBuildLock({ lockPath: heldLocks.pop(), pid: process.pid });
}

// 디스크가 모자라면 몇 분 빌드한 뒤에 깨지지 않게 먼저 멈춘다(꾸린 앱과 그 임시 사본에 3 GB 남짓 든다).
export function assertDiskSpace(paths, minimumGb = 3) {
  const problems = checkDiskSpace(paths, minimumGb);
  if (problems.length) throw new Error(problems.join('\n'));
}

// 멈춘 까닭에 덧붙일 안내. 알아본 경우(로그인 만료, 인터넷, 디스크, 파일 잠금, 깨진 의존성)는 무엇을 하면 되는지 한두 줄(finish가 찍는다).
export function failureNotes(error) {
  const own = hintFor(`${error.message}\n${error.output ?? ''}\n${error.cause?.code ?? ''}`);
  return own.length || error.output ? own : hintFor(recentOutput().slice(-4000));
}

// ── 준비 검사 ───────────────────────────────────────────────
export function assertNode() {
  const [major] = process.versions.node.split('.').map(Number);
  if (major < 22) throw new Error(`Node.js ${process.versions.node}은(는) 너무 옛 버전입니다. Node.js 22 이상(이 저장소는 24로 만든다)을 설치해 주세요.`);
  note(`node: ${process.execPath} v${process.versions.node}`);
}

// node_modules가 없거나, 패키지가 빠졌거나, package-lock.json과 판이 다르면(다른 브랜치에서 받은 뒤, 중간에 끊긴 설치) npm ci로 고친다.
// package.json에 적은 패키지(직접 의존성)만 본다. 다 합쳐 1초가 안 걸린다. CALFIF_FORCE_NPM_CI=1이면 늘 새로 설치한다.
export function dependencyProblem(root = sourceRoot) {
  if (!existsSync(path.join(root, 'node_modules'))) return 'node_modules가 없습니다';
  let lock;
  let pkg;
  try {
    pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
    lock = JSON.parse(readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
  } catch (e) {
    return `package.json이나 package-lock.json을 읽지 못했습니다: ${e.message}`;
  }
  for (const name of Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })) {
    const want = lock.packages?.[`node_modules/${name}`]?.version;
    const file = path.join(root, 'node_modules', name, 'package.json');
    if (!existsSync(file)) return `${name} 패키지가 빠졌습니다`;
    let have;
    try {
      have = JSON.parse(readFileSync(file, 'utf8')).version;
    } catch {
      return `${name} 패키지가 깨졌습니다`;
    }
    if (want && have !== want) return `${name}의 판이 다릅니다(설치 ${have}, package-lock ${want})`;
  }
  // electron의 실행 파일(node_modules/electron/dist)은 보지 않는다. npm 11은 허락하지 않은 설치 스크립트를 돌리지 않아 그것이 없을 수
  // 있고, 꾸리기(@electron/packager)는 Electron을 따로 받아 쓴다.
  return null;
}

export async function ensureDependencies({ force = process.env.CALFIF_FORCE_NPM_CI === '1' } = {}) {
  const problem = force ? 'CALFIF_FORCE_NPM_CI=1' : dependencyProblem();
  if (!problem) {
    note('node_modules: 있음 (package-lock.json과 판이 맞음)');
    return false;
  }
  detail(`부품을 다시 받습니다(npm ci, 몇 분): ${problem}`);
  // npm ci는 node_modules를 지우고 다시 받는다. 백신이 잡은 파일 때문이면 다시 하고, 받는 중 끊기면 npm이 스스로 몇 번 다시 한다.
  await streamRetry('npm ci --no-audit --no-fund');
  const after = dependencyProblem();
  if (after) throw new Error(`npm ci 뒤에도 의존성이 맞지 않습니다(${after}). 위 출력의 오류를 확인해 주세요.`);
  note('node_modules: 다시 설치함');
  return true;
}

// 빌드 도중 'Cannot find module'이 나오면 의존성이 깨진 것이다. 한 번 새로 설치하고 그 명령을 다시 하게 한다(streamRetry의 onFail).
export const repairModulesOnce = async (error) => {
  if (!/Cannot find module|MODULE_NOT_FOUND|ERR_MODULE_NOT_FOUND/u.test(`${error.output ?? ''}${error.message}`)) return false;
  detail('빌드가 모듈을 찾지 못했어요. 부품을 새로 받고 다시 해요.');
  await ensureDependencies({ force: true });
  return true;
};

export function readEnvFile(file) {
  const values = {};
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (m) values[m[1]] = m[2].trim().replace(/^(['"])(.*)\1$/, '$2');
  }
  return values;
}

// .env.local은 Firebase 접속 정보라 git에 없다. 다른 PC에서는 직접 가져다 둬야 한다. 없으면 안내하고 멈춘다.
export function assertEnvLocal() {
  const file = path.join(sourceRoot, '.env.local');
  const guide =
    '\n  .env.local은 저장소가 공개라 git에 넣지 않는 파일입니다. 원래 쓰던 PC의 CalendarFIF 폴더에서 .env.local을 복사해' +
    `\n  ${file} 에 두고 다시 눌러 주세요. 들어가야 할 이름은 .env.example에 있습니다.`;
  if (!existsSync(file)) throw new Error(`.env.local이 없습니다.${guide}`);
  const values = readEnvFile(file);
  const missing = REQUIRED_ENV.filter((k) => !values[k]);
  if (missing.length) throw new Error(`.env.local에 값이 비어 있습니다: ${missing.join(', ')}${guide}`);
  // 앱에 실리면 안 되는 값(VITE_가 아닌 것)을 숨김 목록에 넣고, 꾸린 앱을 훑을 때 쓴다.
  const privateValues = Object.entries(values).filter(([k, v]) => !k.startsWith('VITE_') && v).map(([, v]) => v);
  for (const v of privateValues) addSecret(v);
  note(`.env.local: 있음 (필수 ${REQUIRED_ENV.length}개 채워짐, 앱에 실리면 안 되는 값 ${privateValues.length}개는 꾸린 뒤 검사)`);
  return { privateValues };
}

// 무엇이 올라갔는지 커밋 하나로 설명되어야 한다.
export function assertCleanSource() {
  const branch = git(['rev-parse', '--abbrev-ref', 'HEAD']).trim();
  if (branch !== 'main') throw new Error(`소스가 main이 아니라 ${branch === 'HEAD' || !branch ? '(분리된 HEAD)' : branch}에 있습니다. main으로 바꾼 뒤 다시 눌러 주세요.`);
  if (git(['status', '--porcelain']).trim())
    throw new Error('소스에 커밋하지 않은 변경이 있습니다. 먼저 커밋하거나 정리해 주세요(git status로 확인).');
}

export async function pullSource() {
  await gitNet('git pull', ['pull', '--ff-only', 'origin', 'main']);
  return git(['rev-parse', '--short', 'HEAD']).trim();
}

// 배포 저장소를 소스 옆(../CalendarFIF-Release)에 받아 두고 최신으로 맞춘다. 비어 있는 저장소도 받는다.
export async function ensureReleaseRepository() {
  if (!existsSync(path.join(releaseRoot, '.git'))) {
    detail(`배포 저장소를 받습니다: ${releaseRoot}`);
    mkdirSync(path.dirname(releaseRoot), { recursive: true });
    await withNetworkRetry('배포 저장소 받기', async () => {
      // 받다가 끊겨 반쯤 생긴 폴더가 있으면 지우고 다시 받는다.
      if (existsSync(releaseRoot) && !existsSync(path.join(releaseRoot, '.git', 'HEAD'))) rmSync(releaseRoot, { recursive: true, force: true, maxRetries: 5 });
      try {
        run('git', ['clone', `https://github.com/${RELEASE_REPOSITORY}.git`, releaseRoot], { cwd: path.dirname(releaseRoot) });
      } catch (error) {
        rmSync(releaseRoot, { recursive: true, force: true, maxRetries: 5 });
        throw Object.assign(error, { output: error.message });
      }
    }, { attempts: 4 });
  }
  if (git(['status', '--porcelain'], { cwd: releaseRoot }).trim())
    throw new Error(`배포 저장소에 커밋하지 않은 변경이 있습니다: ${releaseRoot}`);
  const remoteHasMain = (await gitNet('배포 저장소 확인', ['ls-remote', '--heads', 'origin', 'main'], { cwd: releaseRoot })).trim().length > 0;
  if (remoteHasMain) {
    await gitNet('배포 저장소 받기', ['fetch', 'origin', 'main'], { cwd: releaseRoot });
    git(['checkout', '-B', 'main', 'origin/main'], { cwd: releaseRoot });
  } else {
    detail('배포 저장소가 비어 있습니다. 올릴 때 README와 체크섬으로 첫 커밋을 만듭니다.');
  }
  return remoteHasMain;
}

// ── GitHub 토큰 ─────────────────────────────────────────────
// 차례: GH_TOKEN, GITHUB_TOKEN 환경 변수 → git 자격 증명 → gh auth token. 값은 출력하지 않는다.
export function resolveToken() {
  const found = (from, token) => {
    addSecret(token);
    note(`GitHub 토큰: ${from}에서 읽음`);
    return token;
  };
  for (const name of ['GH_TOKEN', 'GITHUB_TOKEN']) if (process.env[name]?.trim()) return found(name, process.env[name].trim());
  const cred = spawnSync('git', ['credential', 'fill'], {
    cwd: sourceRoot, input: 'protocol=https\nhost=github.com\n\n', encoding: 'utf8',
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' }, timeout: 30000,
  });
  const pw = /^password=(.+)$/m.exec(cred.stdout ?? '')?.[1]?.trim();
  if (cred.status === 0 && pw) return found('git 자격 증명', pw);
  const gh = spawnSync('gh', ['auth', 'token'], { encoding: 'utf8', timeout: 30000 });
  if (gh.status === 0 && gh.stdout.trim()) return found('gh', gh.stdout.trim());
  throw new Error('GitHub 쓰기 토큰을 찾지 못했습니다. gh auth login 을 하거나, git으로 github.com에 한 번 push해 자격 증명을 저장하거나, GH_TOKEN 환경 변수에 넣어 주세요.');
}

async function github(method, url, token, { body, binary, contentType } = {}) {
  const headers = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'calendarfif-deploy' };
  if (binary) headers['Content-Type'] = contentType;
  else if (body) headers['Content-Type'] = 'application/json';
  const answer = await fetch(url, { method, headers, body: binary ?? (body ? JSON.stringify(body) : undefined), signal: AbortSignal.timeout(binary ? 30 * 60000 : 60000) });
  const text = await answer.text();
  let parsed = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = null; }
  return { status: answer.status, body: parsed };
}

// 릴리스를 찾거나 만들고 자산을 올린다. 새 파일을 임시 이름(.uploading)으로 끝까지 올린 뒤에야 옛 파일을 지우고
// 이름을 바꾼다(레코드펫: 올리는 도중 끊겨 내려받을 파일이 사라진 일이 있었다). 다른 OS의 자산은 건드리지 않는다.
// 네트워크가 끊기거나(fetch 오류) GitHub이 잠깐 5xx ㆍ 429를 내면 다시 한다. 4xx(로그인 만료 등)는 다시 해도 같아 바로 돌려준다.
async function githubRetry(method, url, token, options) {
  return withNetworkRetry(`GitHub ${method}`, async () => {
    const a = await github(method, url, token, options);
    if (a.status >= 500 || a.status === 429) throw new Error(`${a.status} GitHub 일시 오류`);
    return a;
  });
}

export async function uploadAssets({ token, version, notes, assets }) {
  const ask = async (method, url, options) => {
    const a = await githubRetry(method, url, token, options);
    if (a.status >= 400) throw new Error(`GitHub 요청 실패 (${a.status} ${method} ${url.replace(/\?.*$/, '')}): ${hide(a.body?.message ?? '')}`);
    return a.body;
  };
  const tag = `v${version}`;
  const found = await githubRetry('GET', `${API}/repos/${RELEASE_REPOSITORY}/releases/tags/${tag}`, token);
  let release = found.status === 200 ? found.body : null;
  if (!release && found.status !== 404) throw new Error(`GitHub 요청 실패 (${found.status}): 릴리스 ${tag} 확인`);
  if (!release) {
    release = await ask('POST', `${API}/repos/${RELEASE_REPOSITORY}/releases`, { body: { tag_name: tag, target_commitish: 'main', name: `CalendarFIF ${tag}`, body: notes } });
    note(`릴리스 ${tag}를 만들었습니다.`);
  } else note(`릴리스 ${tag}가 이미 있어 같은 이름의 자산만 바꿉니다.`);
  const uploaded = [];
  for (const asset of assets) {
    const bytes = readFileSync(asset.path);
    const staging = `${asset.name}.uploading`;
    for (const e of release.assets ?? []) if (e.name === staging) await ask('DELETE', `${API}/repos/${RELEASE_REPOSITORY}/releases/assets/${e.id}`);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    detail(`${tag}에 ${asset.name} (${(bytes.length / 1048576).toFixed(1)} MiB)을 올립니다. 몇 분 걸릴 수 있습니다.`);
    // 올리는 도중 끊기면 GitHub에 반쯤 올라간 임시 자산이 남는다. 다시 할 때마다 그것을 지우고 처음부터 올린다.
    const added = await withNetworkRetry(`${asset.name} 올리기`, async (attempt) => {
      if (attempt > 1) {
        const now = await ask('GET', `${API}/repos/${RELEASE_REPOSITORY}/releases/${release.id}`);
        for (const e of now.assets ?? []) if (e.name === staging) await ask('DELETE', `${API}/repos/${RELEASE_REPOSITORY}/releases/assets/${e.id}`);
      }
      const a = await github('POST', `${UPLOADS}/repos/${RELEASE_REPOSITORY}/releases/${release.id}/assets?name=${encodeURIComponent(staging)}`, token, { binary: bytes, contentType: asset.contentType });
      if (a.status >= 500 || a.status === 429) throw new Error(`${a.status} GitHub 일시 오류`);
      if (a.status >= 400) throw new Error(`GitHub 요청 실패 (${a.status} POST 자산 올리기): ${hide(a.body?.message ?? '')}`);
      return a.body;
    }, { attempts: 4 });
    if (!Number.isInteger(added?.id)) throw new Error(`올린 ${asset.name}의 자산 번호를 받지 못해 옛 파일을 그대로 둡니다.`);
    for (const e of release.assets ?? []) if (e.name === asset.name) await ask('DELETE', `${API}/repos/${RELEASE_REPOSITORY}/releases/assets/${e.id}`);
    await ask('PATCH', `${API}/repos/${RELEASE_REPOSITORY}/releases/assets/${added.id}`, { body: { name: asset.name } });
    note(`올렸습니다: ${asset.name} ${bytes.length} byte, SHA256 ${sha256}`);
    uploaded.push({ name: asset.name, sha256, bytes: bytes.length });
  }
  return { tag, url: release.html_url, uploaded };
}

// 체크섬 파일은 두 OS가 함께 쓴다. 이번에 올린 파일 줄만 바꾸고 나머지는 그대로 둔다.
export function mergeChecksums(before, entries) {
  const names = new Set(entries.map((e) => e.name));
  const kept = String(before).split(/\r?\n/).map((l) => l.trim()).filter((l) => l && ![...names].some((n) => l.endsWith(` ${n}`)));
  return [...kept, ...entries.map((e) => `${e.sha256}  ${e.name}`)].join('\n') + '\n';
}

// 배포 저장소에 README(처음 한 번)와 체크섬을 커밋하고 push한다. 비어 있는 저장소에서는 이것이 첫 커밋이 된다.
export async function commitReleaseRepository(message, token) {
  const files = ['README.md', 'SHA256SUMS.txt'].filter((f) => existsSync(path.join(releaseRoot, f)));
  git(['add', ...files], { cwd: releaseRoot });
  const staged = spawnSync('git', gitArgs(releaseRoot, ['diff', '--cached', '--quiet']), { cwd: releaseRoot });
  if (staged.status === 0) {
    note('배포 저장소에 바뀐 것이 없습니다.');
    return false;
  }
  git([...commitIdentityArgs(releaseRoot), 'commit', '-m', message], { cwd: releaseRoot });
  const auth = pushAuth(token);
  await gitNet('배포 저장소 push', [...auth.args, 'push', 'origin', 'HEAD:main'], { cwd: releaseRoot, env: auth.env });
  note('배포 저장소에 커밋하고 push했습니다.');
  return true;
}

// 공개 주소로 실제로 내려받아지는지(크기까지) 본다.
export async function verifyPublished(name, bytes) {
  const url = `https://github.com/${RELEASE_REPOSITORY}/releases/latest/download/${name}`;
  for (let i = 0; i < 10; i++) {
    let a = null;
    try {
      a = await fetch(url, { method: 'HEAD', redirect: 'follow', signal: AbortSignal.timeout(60000) });
    } catch (error) {
      detail(`공개 주소 확인이 끊겼어요(${error.cause?.code ?? error.message}). 5초 뒤 다시 봐요.`);
    }
    const size = Number(a?.headers.get('content-length'));
    if (a?.status === 200 && size === bytes) {
      note(`공개 주소 확인: ${url} (${size} byte)`);
      return url;
    }
    await new Promise((r) => setTimeout(r, 5000));
  }
  throw new Error(`올렸지만 공개 주소에서 같은 파일을 확인하지 못했습니다: ${url}`);
}

// 꾸린 앱에 실리면 안 되는 값과 파일이 없는지 본다. Firebase 웹 설정(VITE_*)은 공개되는 값이라 검사하지 않는다.
export function assertNoPrivateValues(dir, privateValues) {
  const bad = [];
  const walk = (at) => {
    for (const e of readdirSync(at, { withFileTypes: true })) {
      const p = path.join(at, e.name);
      if (e.isDirectory()) { walk(p); continue; }
      if (/^\.env/i.test(e.name) || e.name === '.firebaserc' || e.name === '.mcp.json') bad.push(`${path.relative(dir, p)} (파일 자체)`);
      if (!privateValues.length && !secrets.size) continue;
      if (statSync(p).size > 64 * 1024 * 1024) continue;
      // 값은 모두 ASCII라 latin1로 읽으면 텍스트와 바이너리를 한 번에 훑는다.
      const text = readFileSync(p).toString('latin1');
      for (const v of [...privateValues, ...secrets])
        if (text.includes(v)) { bad.push(path.relative(dir, p)); break; }
    }
  };
  walk(dir);
  if (bad.length) throw new Error(`꾸린 앱에 공개되면 안 되는 값이나 파일이 들어 있어 올리지 않습니다:\n  ${[...new Set(bad)].slice(0, 20).join('\n  ')}`);
  detail('비밀 검사 통과(.env 파일, 앱에 실리면 안 되는 값, 토큰 없음)');
}

export const version = () => JSON.parse(readFileSync(path.join(sourceRoot, 'package.json'), 'utf8')).version;
