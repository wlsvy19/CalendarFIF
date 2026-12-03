import { describe, expect, it } from 'vitest';
import { addHeads, plainSlice, removeHeadBefore, renumber, skipHeads, stripHeads, toggleDoneWithHeads } from './lineHeads';

describe('편집 화면의 줄 머리', () => {
  it('줄마다 점이나 번호를 붙이고, 저장할 때는 뗀다', () => {
    // 점 뒤는 넓은 en 빈칸(U+2002)이다.
    expect(addHeads('', 'dot')).toBe('• ');
    expect(addHeads('회의\n[+]운동', 'dot')).toBe('• 회의\n• [+]운동');
    expect(addHeads('회의\n운동', 'number')).toBe('1. 회의\n2. 운동');
    expect(stripHeads('• 회의\n• [+]운동\n•', 'dot')).toBe('회의\n[+]운동\n');
    expect(stripHeads('1. 회의\n2.운동\n글 3. 가운데', 'number')).toBe('회의\n운동\n글 3. 가운데');
    // 머리를 지운 줄은 그대로 둔다.
    expect(stripHeads('회의', 'dot')).toBe('회의');
  });
  it('번호를 위에서부터 다시 매기고 커서는 같은 글자 뒤에 남는다', () => {
    // "1. a" 뒤에서 Enter → "1. a\n1. |" → 2.
    const text = '1. a\n1. \n2. b';
    const r = renumber(text, { start: 8, end: 8 });
    expect(r).toEqual({ text: '1. a\n2. \n3. b', start: 8, end: 8 });
    // 10번째 줄로 넘어가면 머리가 한 글자 길어지고 커서도 따라간다.
    const nine = Array.from({ length: 9 }, (_, i) => `${i + 1}. x`).join('\n') + '\n1. y';
    const end = nine.length;
    const r2 = renumber(nine, { start: end, end });
    expect([r2.text.split('\n').at(-1), r2.start]).toEqual(['10. y', end + 1]);
    // 머리 없는 줄은 세지 않는다.
    expect(renumber('1. a\n그냥\n5. b', { start: 0, end: 0 }).text).toBe('1. a\n그냥\n2. b');
  });
  it('머리 바로 뒤의 Backspace 한 번에 머리를 통째로 지운다', () => {
    // Enter로 생긴 빈 줄의 점: 한 번에 지워지고 커서는 줄 맨 앞.
    expect(removeHeadBefore('• a\n• ', 6, 'dot')).toEqual({ text: '• a\n', pos: 4 });
    expect(removeHeadBefore('1. a\n2. b', 8, 'number')).toEqual({ text: '1. a\nb', pos: 5 });
    // 머리 뒤가 아니면 건드리지 않는다(글자 하나를 지우는 보통 Backspace).
    expect(removeHeadBefore('• ab', 3, 'dot')).toBeNull();
    expect(removeHeadBefore('ab', 1, 'dot')).toBeNull();
    expect(removeHeadBefore('• ', 0, 'dot')).toBeNull();
  });
  it('완료는 머리 뒤의 글에 붙는다', () => {
    const r = toggleDoneWithHeads('• 회의\n• 운동', 4, 4, 'dot');
    expect([r.text, r.selStart]).toEqual(['• [+]회의\n• 운동', 7]);
    const back = toggleDoneWithHeads(r.text, r.selStart, r.selEnd, 'dot');
    expect([back.text, back.selStart]).toEqual(['• 회의\n• 운동', 4]);
    const n = toggleDoneWithHeads('1. a\n2. b', 0, 9, 'number');
    expect(n.text).toBe('1. [+]a\n2. [+]b');
  });
});

describe('줄 머리를 고르지 않기 (2026-12-03)', () => {
  const text = addHeads('PJT 빼서 적용\n정수기 필터', 'dot'); // "• PJT 빼서 적용\n• 정수기 필터", 머리는 두 글자
  const line2 = text.indexOf('\n') + 1;
  const same = (p: number) => ({ start: p, end: p });

  it('머리부터 고른 줄은 머리 뒤부터 고른다', () => {
    expect(skipHeads(text, { start: 0, end: line2 - 1 }, same(0), 'dot')).toEqual({ start: 2, end: line2 - 1 });
  });
  it('뒤 줄의 머리에서 끝나면 앞 줄의 끝까지만 고른다', () => {
    expect(skipHeads(text, { start: 4, end: line2 + 1 }, same(4), 'dot')).toEqual({ start: 4, end: line2 - 1 });
  });
  it('머리를 누르거나 Home으로 간 커서는 머리 뒤에 둔다', () => {
    expect(skipHeads(text, same(line2), same(line2 + 5), 'dot')).toEqual(same(line2 + 2));
  });
  it('머리 바로 뒤에서 왼쪽으로 가면 앞 줄의 끝으로 넘어간다', () => {
    expect(skipHeads(text, same(line2 + 1), same(line2 + 2), 'dot')).toEqual(same(line2 - 1));
  });
  it('첫 줄의 머리 바로 뒤에서 왼쪽으로 가면 그대로 있다', () => {
    expect(skipHeads(text, same(1), same(2), 'dot')).toEqual(same(2));
  });
  it('머리 밖의 범위는 그대로 둔다', () => {
    expect(skipHeads(text, { start: 3, end: line2 + 4 }, same(3), 'dot')).toEqual({ start: 3, end: line2 + 4 });
  });
  it('번호 머리도 같다', () => {
    const n = addHeads('가\n나', 'number'); // "1. 가\n2. 나"
    expect(skipHeads(n, { start: 0, end: 4 }, same(0), 'number')).toEqual({ start: 3, end: 4 });
  });
  it('복사하는 글에는 머리를 넣지 않는다', () => {
    expect(plainSlice(text, 0, text.length, 'dot')).toBe('PJT 빼서 적용\n정수기 필터');
    expect(plainSlice(text, 6, line2 + 5, 'dot')).toBe('빼서 적용\n정수기');
    const n = addHeads('가\n나', 'number'); // "1. 가\n2. 나"
    expect(plainSlice(n, 0, n.length, 'number')).toBe('가\n나');
  });
});
