// 빌드 점검(npm run check:build, 2026-12-17 네 저장소 공통 약속): 이름, build-install과 같은 코드 경로, 잠금 ㆍ 설치 ㆍ 올리기를 하지 않음.
import { readFileSync } from 'node:fs';
import { afterEach, expect, test, vi } from 'vitest';
// @ts-expect-error: 타입 정의가 없는 .mjs
import * as common from './common.mjs';

const read = (rel: string): string => readFileSync(new URL(rel, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

afterEach(() => {
  vi.restoreAllMocks();
  process.exitCode = undefined;
});

test('npm run check:build는 인자 없이 windows.mjs --check를 부른다', () => {
  const pkg = JSON.parse(read('../../package.json')) as { scripts: Record<string, string> };
  expect(pkg.scripts['check:build']).toBe('node scripts/deploy/windows.mjs --check');
});

test('점검은 잠금을 잡지 않고 build-install과 같은 꾸리기를 점검 폴더에 하며 설치 ㆍ 올리기 앞에서 멈춘다', () => {
  const src = read('./windows.mjs');
  expect(src).toContain("if (!checking) await acquireLocks(");
  expect(src).toContain('CalendarFIF-check-');
  expect(src).toContain('packEnv.CALFIF_PACK_WORK = checkWork');
  expect(src).toMatch(/if \(checking\) \{[^}]*\} else if \(!deploying\) \{/);
  const pack = read('../pack-desktop.ts');
  expect(pack).toContain("const noInstall = process.argv.includes('--no-install') || work !== null;");
});

test('점검의 끝 요약은 Check date를 쓴다', () => {
  const lines: string[] = [];
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk: string | Uint8Array) => {
    lines.push(...String(chunk).split('\n'));
    return true;
  });
  common.finish(null, Date.now() - 1000, { label: 'Check', success: '빌드 점검을 통과했습니다.' });
  expect(lines.some((l) => l.startsWith('Check date: '))).toBe(true);
  expect(lines.some((l) => l.includes('Total time: '))).toBe(true);
});
