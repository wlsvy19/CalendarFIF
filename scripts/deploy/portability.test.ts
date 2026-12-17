// 어느 PC에서든 git pull 뒤 빌드 ㆍ 재설치 ㆍ 배포가 되게(2026-12-17 오너 상시 규칙: 「다른 PC 에서 git pull 받은 후 빌드 설치 배포를
// 해도 이상 없이 잘 돼야 해. 즉 어느 PC 이던 간에 잘 돼야 한다.」). 이 PC에만 있는 것에 기대는 코드를 push 전 점검(npm run check:build의
// 단위 시험)에서 막는 가벼운 검사다. git을 부르지 않는다(build-install은 git이 없는 PC에서도 돈다).
//
// 막는 것:
// 1. 코드(시험 아닌 파일)에 오너 PC의 경로(C:\sw\…, C:\sw-copies\…, C:\Users\<이름>\…, /c/sw/…)를 적은 것. 주석은 보지 않는다.
//    경로는 저장소 폴더(import.meta.url, resolve('.'))와 OS 값(os.tmpdir(), %APPDATA%)에서 만든다.
// 2. 시험이 작업 폴더(process.cwd(), readFileSync('상대 경로'))에 기대는 것. new URL('../파일', import.meta.url)로 읽는다.
// 3. 파일을 읽는 시험이 줄을 '\n'으로만 나누는 것(core.autocrlf=true 클론에서는 CRLF로 풀린다). /\r?\n/로 나누거나 \r\n을 먼저 바꾼다.
// 4. .cmd가 ASCII가 아니거나 .gitattributes의 eol=crlf가 빠진 것, ensure-tools.ps1의 BOM이 빠진 것(PowerShell 5.1이 한글을 깨뜨린다).
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { expect, test } from 'vitest';

const root = fileURLToPath(new URL('../../', import.meta.url));
const SKIP_DIRS = new Set(['node_modules', '.git', 'build', 'dist', 'dist-desktop', 'dist-desktop-emu', 'release', '.tools', 'coverage']);
const CODE = /\.(?:[cm]?[jt]s|json|cmd|ps1|sh|command|html)$/u;

function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) walk(path.join(dir, e.name), out);
    } else if (CODE.test(e.name)) out.push(path.join(dir, e.name));
  }
  return out;
}

const files = [
  ...walk(path.join(root, 'scripts')),
  ...walk(path.join(root, 'src')),
  ...readdirSync(root).filter((n) => /^(?:vite.*\.ts|vitest\.config\.ts|package\.json|tsconfig.*\.json|firebase\.json)$/u.test(n)).map((n) => path.join(root, n)),
];
const rel = (f: string): string => path.relative(root, f).split(path.sep).join('/');
const isTest = (f: string): boolean => /\.test\.[cm]?[jt]s$/u.test(f);
const read = (f: string): string => readFileSync(f, 'utf8');
// 주석 줄(//, #, rem, ::, * 로 시작하는 줄)은 설명이라 보지 않는다.
const codeLines = (text: string): string[] => text.split(/\r?\n/u).filter((l) => !/^\s*(?:\/\/|#|\*|\/\*|rem\b|::)/iu.test(l));

const OWNER_PATH = /\b[A-Za-z]:(?:\\\\|\\|\/)+(?:sw|sw-copies|Users)(?:\\\\|\\|\/)|(?:^|[\s'"`(])\/c\/(?:sw|Users)\//iu;

test('검사가 볼 파일을 찾는다', () => {
  expect(files.some((f) => rel(f) === 'scripts/deploy/windows.mjs')).toBe(true);
  expect(files.some((f) => rel(f) === 'src/desktop/main.ts')).toBe(true);
});

test('경로 찾기 정규식이 오너 PC 경로를 잡고 지어낸 시험 값은 시험 밖에서만 막는다', () => {
  for (const bad of ['C:\\sw\\CalendarFIF', 'c:/sw/x', "'C:\\\\Users\\\\user\\\\AppData'", ' /c/sw/CalendarFIF', 'D:\\sw-copies\\x'])
    expect(bad).toMatch(OWNER_PATH);
  for (const ok of ['path.join(os.tmpdir(), "x")', 'release\\CalendarFIF-win32-x64', '%APPDATA%\\CalendarFIF', 'https://example.com/c/sw/'])
    expect(ok).not.toMatch(OWNER_PATH);
});

test('코드에 이 PC의 경로(C:\\sw, C:\\Users\\<이름>)를 적지 않는다', () => {
  const found = files
    .filter((f) => !isTest(f))
    .flatMap((f) => codeLines(read(f)).filter((l) => OWNER_PATH.test(l)).map((l) => `${rel(f)}: ${l.trim().slice(0, 160)}`));
  expect(found).toEqual([]);
});

test('시험은 작업 폴더에 기대지 않는다(process.cwd(), 상대 경로 readFileSync)', () => {
  const found = files
    .filter(isTest)
    .filter((f) => !f.endsWith(`${path.sep}portability.test.ts`))
    .flatMap((f) => codeLines(read(f)).filter((l) => /process\.cwd\(\)|readFileSync\(\s*['"](?![A-Za-z]:|\/)/u.test(l)).map((l) => `${rel(f)}: ${l.trim().slice(0, 160)}`));
  expect(found).toEqual([]);
});

test("파일을 읽는 시험은 줄을 '\\n'으로만 나누지 않는다(CRLF로 풀린 클론)", () => {
  const found = files
    .filter(isTest)
    .filter((f) => !f.endsWith(`${path.sep}portability.test.ts`))
    .filter((f) => {
      const t = read(f);
      return /readFileSync|readFile\(/u.test(t) && /\.split\(\s*['"`]\\n['"`]\s*\)/u.test(t) && !/\\r/u.test(t);
    })
    .map(rel);
  expect(found).toEqual([]);
});

test('.cmd는 ASCII만 쓰고 CRLF로 풀리며, ensure-tools.ps1은 BOM이 붙은 UTF-8이다', () => {
  const cmds = files.filter((f) => f.endsWith('.cmd'));
  expect(cmds.length).toBeGreaterThanOrEqual(2);
  for (const f of cmds) expect([rel(f), [...readFileSync(f)].every((b) => b < 0x80)]).toEqual([rel(f), true]);
  expect(read(path.join(root, '.gitattributes'))).toMatch(/^\*\.cmd\s+text\s+eol=crlf\s*$/mu);
  expect([...readFileSync(path.join(root, 'scripts', 'deploy', 'ensure-tools.ps1')).subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
});

test('build-install ㆍ deploy는 이 PC에만 있는 것에 기대지 않는다', () => {
  const ps = read(path.join(root, 'scripts', 'deploy', 'ensure-tools.ps1'));
  // 회사망의 인증서: 이 PC는 사용자 환경 변수로 켜 두었다. 스크립트가 스스로 켠다.
  expect(ps).toContain("if (-not $env:NODE_USE_SYSTEM_CA) { $env:NODE_USE_SYSTEM_CA = '1' }");
  // 실행 정책이 그룹 정책으로 막힌 PC: 스크립트 블록으로 불러도 저장소 폴더를 찾는다.
  expect(ps).toMatch(/\$root = if \(\$PSScriptRoot\)/u);
  for (const name of ['Windows-build-install.cmd', 'Windows-deploy.cmd']) {
    const cmd = read(path.join(root, 'scripts', name));
    expect(cmd).toContain('[scriptblock]::Create([IO.File]::ReadAllText(');
    expect(cmd).toContain("(Get-ExecutionPolicy) -in 'AllSigned','Restricted'");
  }
  const win = read(path.join(root, 'scripts', 'deploy', 'windows.mjs'));
  expect(win).toContain("if (!process.env.NODE_USE_SYSTEM_CA) process.env.NODE_USE_SYSTEM_CA = '1';");
  const common = read(path.join(root, 'scripts', 'deploy', 'common.mjs'));
  // git 판에 따라 없는 옵션을 쓰지 않는다(branch --show-current는 2.22부터).
  expect(common).not.toMatch(/'branch',\s*'--show-current'/u);
  // deploy의 git은 모두 safe.directory를 붙이는 git()/gitNet()으로 부른다.
  expect(common).not.toMatch(/\brun(?:Net)?\(\s*(?:'[^']*',\s*)?'git',\s*\[\s*'(?!clone)/u);
});
