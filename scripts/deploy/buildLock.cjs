#!/usr/bin/env node
'use strict';

// GitFIF(scripts/buildLock.cjs, 커밋 6dc6216)에서 그대로 옮겼다.

// 저장소 하나의 빌드 ㆍ 설치 ㆍ 배포를 한 번에 하나씩만 돌게 하는 잠금(2026-12-15).
// 오너가 Windows-build-install 과 Windows-deploy 를 동시에 눌러, 두 실행이 같은 .vite\build 와 packager 임시 폴더를
// 서로 지워 둘 다 깨졌다. 뒤에 누른 쪽은 「앞 작업이 끝나길 기다리는 중」 을 보이고 기다렸다가 이어서 돈다.
// - 잠금 파일은 OS 임시 폴더에 저장소 경로 해시로 둔다(저장소 안에 파일이 생기지 않는다).
// - 잡은 프로세스(PID)가 이미 없으면 비정상 종료로 보고 풀어서 잡는다. 앞 작업이 실패해도 기다리던 쪽은 이어서 돈다.
// - 의존성 없는 Node 파일 하나라 다른 저장소에 그대로 복사해 쓸 수 있다.
//
// 쓰는 법
//   Node 안에서: await acquireBuildLock({ lockPath: resolveLockPath(root), pid: process.pid, label: 'deploy', onWait })
//   PowerShell ㆍ bash 에서: node buildLock.cjs acquire <저장소> --pid <셸 PID> --label <이름>   (잡을 때까지 기다림)
//                           node buildLock.cjs release <저장소> --pid <셸 PID>
//   셸이 끝나면 PID 가 없어지므로 release 를 못 불러도 다음 실행이 풀어 쓴다.

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// PID 는 다시 쓰일 수 있다. 이보다 오래된 잠금은 죽은 것으로 본다(가장 긴 배포도 1시간이 안 걸린다).
const MAX_LOCK_AGE_MS = 3 * 60 * 60 * 1000;

function normalizeRoot(root) {
  let resolved = path.resolve(root).replace(/[\\/]+$/u, '');
  if (process.platform === 'win32') resolved = resolved.replace(/\//gu, '\\').toLowerCase();
  return resolved;
}

function resolveLockPath(root) {
  const hash = crypto.createHash('sha1').update(normalizeRoot(root)).digest('hex').slice(0, 16);
  return path.join(os.tmpdir(), `build-lock-${path.basename(normalizeRoot(root))}-${hash}.lock`);
}

function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: 있지만 신호를 보낼 권한이 없다(살아 있음).
    return error.code === 'EPERM';
  }
}

function readHolder(lockPath) {
  let text;
  try {
    text = fs.readFileSync(lockPath, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  try {
    const holder = JSON.parse(text);
    return holder && typeof holder === 'object' ? { ...holder, raw: text } : { raw: text, broken: true };
  } catch {
    return { raw: text, broken: true };
  }
}

function isStale(holder, now = Date.now()) {
  if (holder.broken) return true;
  if (!isProcessAlive(holder.pid)) return true;
  const startedAt = Date.parse(holder.startedAt);
  return Number.isFinite(startedAt) && now - startedAt > MAX_LOCK_AGE_MS;
}

function tryCreate(lockPath, record) {
  try {
    fs.writeFileSync(lockPath, JSON.stringify(record), { flag: 'wx' });
    return true;
  } catch (error) {
    if (error.code === 'EEXIST') return false;
    throw error;
  }
}

// 죽은 잠금은 읽은 내용이 그대로일 때만 지운다(그사이 다른 쪽이 새로 잡았으면 건드리지 않는다).
function removeIfUnchanged(lockPath, raw) {
  try {
    if (fs.readFileSync(lockPath, 'utf8') === raw) fs.unlinkSync(lockPath);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function acquireBuildLock({
  lockPath,
  pid = process.pid,
  label = 'build',
  pollMs = 2000,
  onWait = () => {},
  onStale = () => {},
} = {}) {
  if (!lockPath) throw new Error('lockPath 가 필요합니다.');
  const record = { pid, label, startedAt: new Date().toISOString(), host: os.hostname() };
  let waitingFor = null;

  for (;;) {
    if (tryCreate(lockPath, record)) return record;

    const holder = readHolder(lockPath);
    if (!holder) continue;
    if (holder.pid === pid && !holder.broken) return holder;

    if (isStale(holder)) {
      onStale(holder);
      removeIfUnchanged(lockPath, holder.raw);
      continue;
    }

    if (!waitingFor || waitingFor.raw !== holder.raw) {
      waitingFor = holder;
      onWait(holder);
    }
    await sleep(pollMs);
  }
}

function releaseBuildLock({ lockPath, pid = process.pid } = {}) {
  const holder = readHolder(lockPath);
  if (!holder || holder.broken || holder.pid !== pid) return false;
  removeIfUnchanged(lockPath, holder.raw);
  return true;
}

function pad(value) {
  return String(value).padStart(2, '0');
}

function formatClock(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '시각 모름';
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function formatWaitMessage(holder, waitedMs) {
  const minutes = Math.floor(waitedMs / 60000);
  const waited = waitedMs > 0 ? ` (${minutes}분째 기다림)` : '';
  return `앞 작업이 끝나길 기다리는 중: ${holder.label} (PID ${holder.pid}, ${formatClock(holder.startedAt)} 시작)${waited}. 끝나면 이어서 진행해요.`;
}

function parseOption(args, name) {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}

async function main(argv) {
  const [command, root, ...rest] = argv;
  const pid = Number(parseOption(rest, '--pid') ?? process.ppid);
  if (!root || !['acquire', 'release', 'path'].includes(command)) {
    console.error('Usage: node buildLock.cjs acquire|release|path <repository> [--pid <pid>] [--label <name>]');
    return 2;
  }
  const lockPath = resolveLockPath(root);

  if (command === 'path') {
    console.log(lockPath);
    return 0;
  }
  if (command === 'release') {
    releaseBuildLock({ lockPath, pid });
    return 0;
  }

  const startedWaiting = Date.now();
  let timer = null;
  await acquireBuildLock({
    lockPath,
    pid,
    label: parseOption(rest, '--label') ?? 'build',
    onStale: (holder) => {
      const who = holder.broken ? '깨진 잠금' : `${holder.label} (PID ${holder.pid})`;
      console.log(`앞 작업(${who})이 이미 끝나 있어 잠금을 풀고 이어서 진행해요.`);
    },
    onWait: (holder) => {
      console.log(formatWaitMessage(holder, Date.now() - startedWaiting));
      clearInterval(timer);
      timer = setInterval(() => console.log(formatWaitMessage(holder, Date.now() - startedWaiting)), 60000);
    },
  });
  clearInterval(timer);
  if (Date.now() - startedWaiting > 1000) console.log('앞 작업이 끝났어요. 이어서 진행해요.');
  return 0;
}

if (require.main === module) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (error) => {
      console.error(error instanceof Error ? error.message : error);
      process.exit(1);
    },
  );
}

module.exports = {
  acquireBuildLock,
  formatWaitMessage,
  isProcessAlive,
  releaseBuildLock,
  resolveLockPath,
};
