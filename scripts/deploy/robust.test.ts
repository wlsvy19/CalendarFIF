// build-install ㆍ deploy가 어떤 경우에도 견디는지(2026-12-15): 잠금, 일시 파일 오류 다시 하기, 네트워크 다시 하기,
// 깨진 의존성 찾기, 한국어 안내. 실제 빌드와 올리기는 하지 않는다(가짜 명령과 가짜 fetch).
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
// @ts-expect-error: 타입 정의가 없는 .mjs
import * as common from './common.mjs';

const require = createRequire(import.meta.url);
const buildLock = require('./buildLock.cjs');
const { hintFor, checkDiskSpace } = require('./failureHints.cjs');

common.retryTiming.fsDelaysMs = [1, 1];
common.retryTiming.netBaseMs = 1;
vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
vi.spyOn(process.stderr, 'write').mockImplementation(() => true);

const dirs: string[] = [];
const tempDir = () => {
  const d = mkdtempSync(path.join(os.tmpdir(), 'calfif-robust-'));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  vi.unstubAllGlobals();
});

describe('잠금', () => {
  test('살아 있는 다른 실행이 잡고 있으면 기다렸다가 그 실행이 끝나면 잡는다', async () => {
    const lockPath = path.join(tempDir(), 'x.lock');
    const holder = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
    await buildLock.acquireBuildLock({ lockPath, pid: holder.pid, label: 'build-install' });
    const waits: string[] = [];
    const acquiring = buildLock.acquireBuildLock({ lockPath, pid: process.pid, label: 'deploy', pollMs: 50, onWait: (h: { label: string }) => waits.push(h.label) });
    await new Promise((r) => setTimeout(r, 300));
    expect(waits).toEqual(['build-install']);
    holder.kill();
    const got = await acquiring;
    expect(got.label).toBe('deploy');
    expect(buildLock.releaseBuildLock({ lockPath, pid: process.pid })).toBe(true);
  });

  test('기다림 안내는 「앞 작업이 끝나길 기다리는 중」으로 시작한다', () => {
    expect(buildLock.formatWaitMessage({ label: 'deploy', pid: 1, startedAt: new Date().toISOString() }, 0)).toMatch(/^앞 작업이 끝나길 기다리는 중: deploy/);
  });

  test('acquireLocks는 같은 자리를 한 번만, 늘 같은 차례로 잡고 releaseLocks가 모두 푼다', async () => {
    const a = tempDir();
    const b = tempDir();
    await common.acquireLocks([b, a, a.toUpperCase()], 'test');
    const pa = buildLock.resolveLockPath(a);
    const pb = buildLock.resolveLockPath(b);
    expect(JSON.parse(require('node:fs').readFileSync(pa, 'utf8')).pid).toBe(process.pid);
    expect(JSON.parse(require('node:fs').readFileSync(pb, 'utf8')).pid).toBe(process.pid);
    common.releaseLocks();
    expect(require('node:fs').existsSync(pa)).toBe(false);
    expect(require('node:fs').existsSync(pb)).toBe(false);
  });
});

describe('일시 파일 오류 다시 하기', () => {
  test('EBUSY로 두 번 실패하면 다시 해서 세 번째에 성공한다', async () => {
    let calls = 0;
    const runner = async () => {
      calls += 1;
      if (calls < 3) throw Object.assign(new Error('실패'), { output: "EBUSY: resource busy or locked, rmdir 'x'" });
    };
    await common.streamRetry('pack', { runner });
    expect(calls).toBe(3);
  });

  test('컴파일 오류처럼 다시 해도 같은 실패는 바로 멈춘다', async () => {
    let calls = 0;
    const runner = async () => {
      calls += 1;
      throw Object.assign(new Error('실패'), { output: 'error TS2322: Type mismatch' });
    };
    await expect(common.streamRetry('tsc', { runner })).rejects.toThrow('실패');
    expect(calls).toBe(1);
  });

  test('onFail이 고쳤다고 하면(깨진 모듈) 한 번 더 한다', async () => {
    let calls = 0;
    const runner = async () => {
      calls += 1;
      if (calls === 1) throw Object.assign(new Error('실패'), { output: "Error: Cannot find module 'vite'" });
    };
    const onFail = vi.fn(async () => true);
    await common.streamRetry('pack', { runner, onFail });
    expect(onFail).toHaveBeenCalledTimes(1);
    expect(calls).toBe(2);
  });
});

describe('네트워크 다시 하기', () => {
  test('끊김(fetch failed, ECONNRESET)은 다시 하고 로그인 만료(401)는 다시 하지 않는다', async () => {
    let n = 0;
    const flaky = async () => {
      n += 1;
      if (n < 3) throw new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } });
      return 'ok';
    };
    expect(await common.withNetworkRetry('test', flaky)).toBe('ok');
    expect(n).toBe(3);
    let m = 0;
    await expect(common.withNetworkRetry('test', async () => { m += 1; throw new Error('GitHub 요청 실패 (401 GET ...): Bad credentials'); })).rejects.toThrow('401');
    expect(m).toBe(1);
  });

  test('자산을 올리다 끊기면 반쯤 올라간 임시 자산을 지우고 처음부터 다시 올린다', async () => {
    const dir = tempDir();
    const file = path.join(dir, 'a.zip');
    writeFileSync(file, 'zip-bytes');
    const calls: string[] = [];
    let uploads = 0;
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
    vi.stubGlobal('fetch', async (url: string, init: { method: string }) => {
      const u = String(url).replace(/\?.*$/, '');
      calls.push(`${init.method} ${u.replace(/^https:\/\/[^/]+/, '')}`);
      if (init.method === 'GET' && u.endsWith('/releases/tags/v1.0.0')) return json(200, { id: 7, html_url: 'h', assets: [{ id: 1, name: 'a.zip' }] });
      if (init.method === 'POST' && u.includes('/assets')) {
        uploads += 1;
        if (uploads === 1) throw new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } });
        if (uploads === 2) return json(502, { message: 'Bad Gateway' });
        return json(201, { id: 9 });
      }
      if (init.method === 'GET' && u.endsWith('/releases/7')) return json(200, { id: 7, assets: [{ id: 1, name: 'a.zip' }, { id: 5, name: 'a.zip.uploading' }] });
      if (init.method === 'DELETE' || init.method === 'PATCH') return json(200, {});
      throw new Error(`예상하지 못한 요청 ${init.method} ${u}`);
    });
    const result = await common.uploadAssets({ token: 'fake-token-value', version: '1.0.0', notes: 'n', assets: [{ name: 'a.zip', path: file, contentType: 'application/zip' }] });
    expect(uploads).toBe(3);
    expect(result.uploaded[0].name).toBe('a.zip');
    expect(calls.filter((c) => c === 'DELETE /repos/wlsvy19/CalendarFIF-Release/releases/assets/5')).toHaveLength(2);
    // 새 파일이 다 올라간 뒤에야 옛 파일(1)을 지우고 이름을 바꾼다.
    const lastPost = calls.lastIndexOf(calls.filter((c) => c.startsWith('POST')).at(-1)!);
    expect(calls.indexOf('DELETE /repos/wlsvy19/CalendarFIF-Release/releases/assets/1')).toBeGreaterThan(lastPost);
    expect(calls.at(-1)).toBe('PATCH /repos/wlsvy19/CalendarFIF-Release/releases/assets/9');
  });
});

describe('의존성 찾기', () => {
  const project = () => {
    const root = tempDir();
    writeFileSync(path.join(root, 'package.json'), JSON.stringify({ dependencies: { a: '^1.0.0' }, devDependencies: { electron: '1.0.0' } }));
    writeFileSync(path.join(root, 'package-lock.json'), JSON.stringify({ packages: { 'node_modules/a': { version: '1.2.0' }, 'node_modules/electron': { version: '1.0.0' } } }));
    const pkg = (name: string, version: string) => {
      mkdirSync(path.join(root, 'node_modules', name), { recursive: true });
      writeFileSync(path.join(root, 'node_modules', name, 'package.json'), JSON.stringify({ version }));
    };
    return { root, pkg };
  };

  test('없음, 빠짐, 판이 다름을 가려낸다', () => {
    const { root, pkg } = project();
    expect(common.dependencyProblem(root)).toMatch(/node_modules가 없습니다/);
    pkg('electron', '1.0.0');
    expect(common.dependencyProblem(root)).toMatch(/a 패키지가 빠졌습니다/);
    pkg('a', '1.1.0');
    expect(common.dependencyProblem(root)).toMatch(/a의 판이 다릅니다/);
    pkg('a', '1.2.0');
    expect(common.dependencyProblem(root)).toBeNull();
  });
});

describe('어느 PC에서든 도는 git 부르기(2026-12-17)', () => {
  test('git에 그 저장소만 믿는 safe.directory를 붙인다(전역 설정은 바꾸지 않는다)', () => {
    const args = common.gitArgs(path.join(os.tmpdir(), '공백 있는 폴더'), ['status']);
    expect(args[0]).toBe('-c');
    expect(args[1]).toMatch(/^safe\.directory=.*\/공백 있는 폴더$/);
    expect(args[1]).not.toContain('\\');
    expect(args.slice(2)).toEqual(['status']);
  });

  test('git 사용자 이름 ㆍ 메일이 없는 새 PC에서는 그 실행에만 일반 이름을 채운다', () => {
    expect(common.commitIdentityArgs('x', () => '')).toEqual(['-c', 'user.name=CalendarFIF deploy', '-c', 'user.email=calendarfif-deploy@users.noreply.github.com']);
    expect(common.commitIdentityArgs('x', (k: string) => (k === 'user.name' ? 'someone' : ''))).toEqual(['-c', 'user.email=calendarfif-deploy@users.noreply.github.com']);
    expect(common.commitIdentityArgs('x', () => 'set')).toEqual([]);
  });

  test('push는 찾아 둔 토큰을 환경 변수로만 넘기고 명령줄에 쓰지 않는다', () => {
    const auth = common.pushAuth('tok-123456');
    expect(auth.args.join(' ')).not.toContain('tok-123456');
    expect(auth.args.slice(0, 2)).toEqual(['-c', 'credential.helper=']);
    expect(auth.env.CALFIF_PUSH_TOKEN).toBe('tok-123456');
    expect(auth.env.GIT_TERMINAL_PROMPT).toBe('0');
    expect(common.pushAuth(null).args).toEqual([]);
  });
});

describe('고칠 수 없는 실패의 한국어 안내', () => {
  test.each([
    ['GitHub 요청 실패 (401 GET x): Bad credentials', /GitHub 로그인이 만료/],
    ['getaddrinfo ENOTFOUND api.github.com', /인터넷에 연결되지 않았거나/],
    ['ENOSPC: no space left on device', /디스크 공간이 모자라요/],
    ["EBUSY: resource busy or locked, rename 'x'", /켜 둔 CalendarFIF/],
    ["Error: Cannot find module 'vite'", /CALFIF_FORCE_NPM_CI=1/],
    ["fatal: detected dubious ownership in repository at 'D:/x'", /safe\.directory/],
    ['request to https://registry.npmjs.org/vite failed, reason: unable to verify the first certificate UNABLE_TO_VERIFY_LEAF_SIGNATURE', /인증서/],
    ["fatal: unable to access 'https://github.com/x.git/': SSL certificate problem: unable to get local issuer certificate", /인증서/],
  ])('%s', (text, want) => {
    expect(hintFor(text).join('\n')).toMatch(want);
  });

  test('디스크가 모자라면 미리 알린다', () => {
    const statfs = () => ({ bavail: 1, bsize: 1024 ** 3 });
    expect(checkDiskSpace(['C:\\a'], 3, statfs)[0]).toMatch(/1\.0GB 남음/);
    expect(checkDiskSpace(['C:\\a'], 0.5, statfs)).toEqual([]);
  });
});
