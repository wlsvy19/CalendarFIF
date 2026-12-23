// 메모 글을 다루는 작은 규칙들(다듬기, 완료 표시, 칸에 접기, 검색, 색, 단축키)이 어떤 글에서도 지켜야 할 것.
import { describe, expect, it } from 'vitest';
import { acceleratorFromKey, normalizeAccelerator } from './accelerator';
import { PALETTE, isColor, normalizeColor } from './color';
import { fitRows } from './memoRows';
import { markParts, queryTerms, searchMemos } from './search';
import { DONE_MARK, normalizeText, parseLine, setLineDone, splitLines, toggleDoneInRange } from './text';

const MEMOS = ['', 'A', '\n\nA\n\n\nB  \n\n', 'A\r\nB\rC', '  들여쓰기\n\t탭', '[+]끝\n할 일\n  [+]들여 쓴 끝', '🎄 성탄\n\n\n', '   \n \t ', '[+]', '[+][+]두 번'];

it.each(MEMOS)('%j: 한 번 다듬은 글은 다시 다듬어도 같다(저장할 때마다 바뀌지 않는다)', (raw) => {
  const once = normalizeText(raw);
  expect(normalizeText(once)).toBe(once);
  expect(once).not.toMatch(/\r|[ \t]$|^\n|\n$/);
  expect(splitLines(once).join('\n')).toBe(once);
});

describe('완료 표시', () => {
  it.each(['할 일', '[+]끝', '  [+]들여 쓴 끝', '', '[+]', ' 빈칸 앞'])('%j: 켜고 끄면 글은 그대로다', (line) => {
    const { text } = parseLine(line);
    expect(parseLine(setLineDone(line, true))).toEqual({ done: true, text });
    expect(setLineDone(setLineDone(line, true), false)).toBe(text);
    expect(setLineDone(setLineDone(line, true), true)).toBe(DONE_MARK + text);
  });

  it('줄의 글 안에 둔 커서는 두 번 바꾸면 제자리로 돌아온다. 고르지 않은 줄은 그대로다', () => {
    const text = '하나\n둘째 줄\n\n넷';
    for (let a = 0; a <= text.length; a += 1) {
      for (let b = a; b <= text.length; b += 1) {
        const on = toggleDoneInRange(text, a, b);
        const line = (t: string, p: number) => t.slice(0, p).split('\n').length - 1;
        expect([line(on.text, on.selStart), line(on.text, on.selEnd)]).toEqual([line(text, a), line(text, b)]);
        on.text.split('\n').forEach((l, i) => expect(parseLine(l).text).toBe(text.split('\n')[i]));
        const off = toggleDoneInRange(on.text, on.selStart, on.selEnd);
        expect(off.text).toBe(text);
      }
    }
  });

  it('섞어 고르면 모두 완료로, 모두 완료면 모두 푼다', () => {
    expect(toggleDoneInRange('[+]A\nB', 0, 6).text).toBe('[+]A\n[+]B');
    expect(toggleDoneInRange('[+]A\n[+]B', 0, 9).text).toBe('A\nB');
  });
});

it('칸에 접기: 보이는 행이 칸을 넘지 않고, 빠진 줄 수가 맞고, 줄마다 필요한 것보다 더 받지 않는다', () => {
  const cases = [[], [1], [3], [1, 1], [5, 1, 2], [2, 2, 2, 2], [9, 9, 9], [1, 1, 1, 1, 1, 1]];
  for (const rows of cases) {
    for (let cap = 0; cap <= 10; cap += 1) {
      const { counts, more } = fitRows(rows, cap);
      expect(counts.length + more).toBe(rows.length);
      const used = counts.reduce((a, b) => a + b, 0) + (more > 0 && cap > 0 ? 1 : 0);
      expect(used).toBeLessThanOrEqual(cap);
      counts.forEach((c, i) => expect(c >= 1 && c <= rows[i]).toBe(true));
      if (more === 0 && used < cap) expect(counts).toEqual(rows); // 자리가 남는데 자르지 않는다
    }
  }
});

describe('검색', () => {
  it('찾는 말의 특수문자는 글자 그대로다', () => {
    const days = [['2026-12-24', 'a.b (c) [+] 100%'], ['2026-12-25', 'axb c 100']] as const;
    for (const q of ['a.b', '(c)', '100%', '.*', '\\']) expect(searchMemos(days, [], q).hits.map((h) => h.dateKey)).toEqual(q === '.*' || q === '\\' ? [] : ['2026-12-24']);
  });

  it('칠한 조각을 이어 붙이면 원래 글이다. 이웃한 조각은 번갈아 나온다', () => {
    for (const text of ['회의 회의록 회', 'AbabAB', '', '🎄회의🎄', 'İstanbul 회의']) {
      for (const q of ['회의 회', 'ab a', '없음', '🎄']) {
        const parts = markParts(text, queryTerms(q));
        expect(parts.map((p) => p.text).join('')).toBe(text);
        parts.forEach((p, i) => { if (i > 0) expect(p.hit).not.toBe(parts[i - 1].hit); });
      }
    }
  });
});

it('색: 고를 수 있는 색은 모두 저장되는 색이고, 다시 다듬어도 같다. 모르는 글은 색 없음이다', () => {
  expect(new Set(PALETTE).size).toBe(PALETTE.length);
  for (const c of PALETTE) expect([isColor(c), normalizeColor(c.toLowerCase()), normalizeColor(` #${c} `)]).toEqual([true, c, c]);
  for (const bad of ['fff', '##F12424', 'F1242G', 'F12424FF', 'red', '없음']) expect(normalizeColor(bad)).toBe('');
});

describe('단축키', () => {
  it.each(['Ctrl', 'Alt+Shift', 'Shift+A', 'A', 'Ctrl+A+B', 'Ctrl+Ctrl+A', 'Win+Alt+A', 'Ctrl+F25', 'Ctrl+F0', 'Ctrl+', '+', '', 'Ctrl+Alt+F4', 'Ctrl+한'])('%s는 쓰지 못한다', (raw) => {
    expect(normalizeAccelerator(raw)).toBeNull();
  });

  it('쓸 수 있는 것은 다시 다듬어도 같고, 적는 차례와 대소문자를 가리지 않는다', () => {
    for (const [raw, want] of [['alt + ctrl + h', 'Ctrl+Alt+H'], ['shift+ALT+f24', 'Alt+Shift+F24'], ['ctrl+0', 'Ctrl+0'], ['ctrl+f4', 'Ctrl+F4']]) {
      expect([normalizeAccelerator(raw), normalizeAccelerator(want)]).toEqual([want, want]);
    }
  });

  it('한글 자판이어도 누른 자리로 읽는다. 숫자 자판과 화살표는 쓰지 못한다', () => {
    const key = (code: string, over = {}) => acceleratorFromKey({ ctrlKey: true, altKey: false, shiftKey: false, metaKey: false, code, ...over });
    expect([key('KeyH'), key('Digit7', { shiftKey: true }), key('F12')]).toEqual(['Ctrl+H', 'Ctrl+Shift+7', 'Ctrl+F12']);
    for (const code of ['Numpad7', 'ArrowUp', 'ControlLeft', 'Escape', '']) expect(key(code)).toBeNull();
    expect([key('KeyH', { metaKey: true }), key('KeyH', { ctrlKey: false })]).toEqual([null, null]);
  });
});
