'use strict';

// GitFIF(scripts/transientRetry.cjs, 커밋 6dc6216)에서 그대로 옮겼다.

// 백신 ㆍ 검색 색인이 파일을 잠깐 잡아 생기는 일시 오류(ENOTEMPTY ㆍ EBUSY ㆍ EPERM ㆍ EACCES)를 견디는 다시 시도(2026-12-15).
// 명령의 stderr 를 화면에 그대로 보이면서 모아 두었다가, 실패했고 그 안에 일시 오류가 있으면 잠깐 쉬고 다시 돌린다.
// 컴파일 오류처럼 다시 돌려도 같은 실패는 바로 실패로 끝낸다. 의존성 없는 Node 파일이라 다른 저장소에 그대로 복사해 쓸 수 있다.

const { spawn } = require('node:child_process');

const TRANSIENT_FS_ERROR = /\b(ENOTEMPTY|EBUSY|EPERM|EACCES|EMFILE|ENFILE|UNKNOWN: unknown error)\b|resource busy or locked|being used by another process/iu;

function isTransientFsError(text) {
  return TRANSIENT_FS_ERROR.test(String(text ?? ''));
}

function runOnce(command, args, options) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd ?? process.cwd(),
      env: options.env ?? process.env,
      shell: options.shell ?? process.platform === 'win32',
      stdio: ['inherit', 'inherit', 'pipe'],
      windowsHide: true,
    });
    let stderr = '';
    child.stderr.on('data', (chunk) => {
      process.stderr.write(chunk);
      stderr = (stderr + chunk.toString()).slice(-64 * 1024);
    });
    child.once('error', reject);
    child.once('close', (code, signal) => resolve({ code: code ?? (signal ? 1 : 0), stderr }));
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// 성공하면 0, 아니면 마지막 종료 코드를 돌려준다.
async function runWithTransientRetry(command, args, {
  attempts = 3,
  delaysMs = [10000, 20000],
  label = command,
  log = (message) => console.log(message),
  run = runOnce,
  wait = sleep,
  ...options
} = {}) {
  let result = { code: 1, stderr: '' };
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    result = await run(command, args, options);
    if (result.code === 0) return 0;
    if (attempt === attempts || !isTransientFsError(result.stderr)) return result.code;
    const delay = delaysMs[Math.min(attempt - 1, delaysMs.length - 1)] ?? 10000;
    log(
      `\n[다시 시도] ${label} 이(가) 파일 잠금 오류로 실패했어요(백신 ㆍ 검색 색인이 파일을 잠깐 잡은 것으로 보여요). ` +
        `${Math.round(delay / 1000)}초 뒤 다시 해요 (${attempt + 1}/${attempts}).\n`,
    );
    await wait(delay);
  }
  return result.code;
}

module.exports = { isTransientFsError, runWithTransientRetry };
