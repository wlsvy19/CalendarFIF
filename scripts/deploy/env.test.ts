// .env.local 읽기(build-install ㆍ deploy ㆍ check:build의 첫 확인). 줄끝, 따옴표, 주석, BOM이 섞여도 같은 값을 읽어야 한다.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test as run } from 'vitest';
// @ts-expect-error: 타입 정의가 없는 .mjs
import * as common from './common.mjs';

const readEnvFile = common.readEnvFile as (file: string) => Record<string, string>;
const dirs: string[] = [];
// 도는 중에 %TEMP%가 비워지면 그 시험만 새 폴더로 다시 돈다(2026-12-23에 %TEMP%가 통째로 비워진 일이 있었다).
const test = (name: string, fn: () => void): void => run(name, { retry: 2 }, fn);

function envFile(content: string): string {
  mkdirSync(tmpdir(), { recursive: true });
  const dir = mkdtempSync(join(tmpdir(), 'calfif-env-test-'));
  dirs.push(dir);
  const file = join(dir, '.env.local');
  writeFileSync(file, content, 'utf8');
  return file;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

test('줄끝이 CRLF든 LF든 같은 값을 읽는다', () => {
  const lines = ['VITE_FIREBASE_API_KEY=demo-key', 'VITE_FIREBASE_PROJECT_ID=demo-calfif', 'OWNER_UID=owner-test-uid'];
  const want = { VITE_FIREBASE_API_KEY: 'demo-key', VITE_FIREBASE_PROJECT_ID: 'demo-calfif', OWNER_UID: 'owner-test-uid' };
  expect(readEnvFile(envFile(lines.join('\n')))).toEqual(want);
  expect(readEnvFile(envFile(`${lines.join('\r\n')}\r\n`))).toEqual(want);
});

test('이름과 값 둘레의 빈칸, 값을 감싼 따옴표를 뗀다', () => {
  const values = readEnvFile(envFile(['  A = one  ', 'B="two words"', "C='three'", 'D="안 닫힌 따옴표', 'E='].join('\n')));
  expect(values).toEqual({ A: 'one', B: 'two words', C: 'three', D: '"안 닫힌 따옴표', E: '' });
});

test('값 안의 = 는 값이다', () => {
  expect(readEnvFile(envFile('VITE_HOLIDAY_URL=https://example.com/holidays.json?a=1&b=2'))).toEqual({
    VITE_HOLIDAY_URL: 'https://example.com/holidays.json?a=1&b=2',
  });
});

test('주석 줄, 빈 줄, = 가 없는 줄은 건너뛴다', () => {
  expect(readEnvFile(envFile(['# 설명', '', '#A=1', '그냥 글', 'B=2'].join('\n')))).toEqual({ B: '2' });
});

test('파일 맨 앞의 BOM이 첫 이름에 붙지 않는다(메모장이나 Windows PowerShell로 저장한 파일)', () => {
  expect(readEnvFile(envFile('\uFEFFVITE_FIREBASE_API_KEY=demo-key\r\nB=2\r\n'))).toEqual({ VITE_FIREBASE_API_KEY: 'demo-key', B: '2' });
});

test('같은 이름이 두 번 나오면 뒤의 값이다', () => {
  expect(readEnvFile(envFile('A=1\nA=2'))).toEqual({ A: '2' });
});
