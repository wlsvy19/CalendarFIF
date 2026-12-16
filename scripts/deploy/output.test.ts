// build-install ㆍ deploy의 출력 꼴(2026-12-16, 네 저장소 공통): 시각과 걸린 시간의 꼴, 시험 출력에서 수 읽기와 실패 부분 고르기,
// 긴 명령의 출력을 성공하면 숨기고 실패하면 끝부분만 보이기, 끝 요약.
import { afterEach, describe, expect, test, vi } from 'vitest';
// @ts-expect-error: 타입 정의가 없는 .mjs
import * as common from './common.mjs';

const shown = () => {
  const lines: string[] = [];
  const spy = vi.spyOn(process.stdout, 'write').mockImplementation((chunk: string | Uint8Array) => {
    lines.push(...String(chunk).split('\n').filter((l) => l !== ''));
    return true;
  });
  return { lines, spy };
};

afterEach(() => {
  vi.restoreAllMocks();
  process.exitCode = undefined;
});

describe('시각과 걸린 시간', () => {
  test('Build start 꼴은 yyyy.MM.dd HH:mm:ss', () => {
    expect(common.formatClock(new Date(2026, 11, 16, 9, 5, 7))).toBe('2026.12.16 09:05:07');
  });
  test('걸린 시간은 3s ㆍ 1m 2s ㆍ 1h 0m 5s', () => {
    expect(common.formatDuration(3200)).toBe('3s');
    expect(common.formatDuration(62_000)).toBe('1m 2s');
    expect(common.formatDuration(3_605_000)).toBe('1h 0m 5s');
    expect(common.formatDuration(-5)).toBe('0s');
  });
});

describe('시험 출력', () => {
  const ok = '\n RUN  v5.1.0 C:/x\n\n Test Files  124 passed (124)\n      Tests  1607 passed (1607)\n   Start at  10:15:42\n';
  const bad = [
    ' RUN  v5.1.0 C:/x',
    ' ✓ a.test.ts (3 tests)',
    '⎯⎯⎯⎯⎯⎯⎯ Failed Tests 1 ⎯⎯⎯⎯⎯⎯⎯',
    ' FAIL  b.test.ts > 무엇',
    'AssertionError: expected 1 to be 2',
    ' Test Files  1 failed | 123 passed (124)',
    '      Tests  1 failed | 1606 passed (1607)',
  ].join('\r\n');
  test('통과한 시험 수를 읽는다(색 글자와 CRLF가 섞여도)', () => {
    expect(common.vitestCounts(ok)).toEqual({ tests: 1607, pass: 1607, fail: 0 });
    expect(common.vitestCounts(`\x1b[2m      Tests \x1b[22m \x1b[1m\x1b[32m12 passed\x1b[39m\x1b[22m (12)\r\n`)).toEqual({ tests: 12, pass: 12, fail: 0 });
    expect(common.vitestCounts(bad)).toEqual({ tests: 1607, pass: 1606, fail: 1 });
    expect(common.vitestCounts('아무것도 없음')).toBeNull();
  });
  test('실패하면 Failed Tests 묶음부터 보이고, 통과한 시험 줄은 보이지 않는다', () => {
    const part = common.vitestFailurePart(bad);
    expect(part.startsWith('⎯⎯⎯⎯⎯⎯⎯ Failed Tests 1')).toBe(true);
    expect(part).toContain('AssertionError');
    expect(part).not.toContain('a.test.ts');
  });
  test('Failed Tests가 없으면 끝 80줄', () => {
    const long = Array.from({ length: 200 }, (_, i) => `줄 ${i}`).join('\n');
    const part = common.vitestFailurePart(long).split('\n');
    expect(part).toHaveLength(80);
    expect(part.at(-1)).toBe('줄 199');
  });
});

describe('긴 명령의 출력', () => {
  test('성공하면 화면에 아무것도 내지 않고 출력을 돌려준다', async () => {
    const { lines } = shown();
    const out = await common.stream(`"${process.execPath}" -e "for (let i = 0; i < 50; i++) console.log('build line ' + i)"`);
    expect(out).toContain('build line 49');
    expect(lines).toEqual([]);
  });
  test('실패하면 끝부분만 보이고 오류에 출력을 붙인다', async () => {
    const { lines } = shown();
    const failing = `"${process.execPath}" -e "for (let i = 0; i < 100; i++) console.log('line ' + i); process.exit(3)"`;
    const error = await common.stream(failing).catch((e: Error & { output?: string }) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain('종료 코드 3');
    expect((error as { output?: string }).output).toContain('line 0');
    const text = lines.join('\n');
    expect(text).toContain('line 99');
    expect(text).not.toContain('line 10\n');
    expect(lines.filter((l) => /^ {2}line \d+$/.test(l))).toHaveLength(60);
  });
});

describe('끝 요약', () => {
  test('단계별 걸린 시간, Build start, Build-install date, Total time, 파란 성공 띠', () => {
    const { lines } = shown();
    const startedAt = new Date(2026, 11, 16, 10, 0, 0).getTime();
    common.step(1, 1, '환경 확인');
    common.finish(null, startedAt, { label: 'Build-install', success: '새 앱을 켰습니다.', now: new Date(2026, 11, 16, 10, 6, 43) });
    const text = lines.join('\n');
    expect(text).toContain('단계별 걸린 시간');
    expect(text).toMatch(/\d+s {2}환경 확인/);
    expect(text).toContain('Build start: 2026.12.16 10:00:00');
    expect(text).toContain('Build-install date: 2026.12.16 10:06:43');
    expect(text).toContain('Total time: 6m 43s');
    expect(text).toContain('\x1b[1;34m성공: 새 앱을 켰습니다.');
    expect(process.exitCode).toBeUndefined();
  });
  test('실패하면 빨간 띠와 종료 코드 1, deploy는 Deploy date', () => {
    const { lines } = shown();
    const startedAt = Date.now();
    common.finish(new Error('시험 실패'), startedAt, { label: 'Deploy' });
    const text = lines.join('\n');
    expect(text).toContain('Deploy date: ');
    expect(text).toContain('\x1b[1;31m실패: 시험 실패');
    expect(process.exitCode).toBe(1);
  });
});
