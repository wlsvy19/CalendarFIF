import { describe, expect, it } from 'vitest';
import { capLines, estimateWidth, fitText, memoLines, wrapText } from './text';

describe('estimateWidth', () => {
  it('is 0 for an empty string', () => expect(estimateWidth('', 10)).toBe(0));
  it('counts Hangul as full width and Latin as 0.6', () => {
    expect(estimateWidth('가나', 10)).toBe(20);
    expect(estimateWidth('ab', 10)).toBeCloseTo(12);
    expect(estimateWidth('회의a', 10)).toBeCloseTo(26);
  });
  it('counts a space as 0.3 of the size', () => {
    expect(estimateWidth(' ', 10)).toBeCloseTo(3);
    expect(estimateWidth('가 나', 10)).toBeCloseTo(23);
    expect(estimateWidth('a b', 10)).toBeCloseTo(15);
  });
  it('counts CJK and full-width forms as full width', () => {
    expect(estimateWidth('日本', 10)).toBe(20);
    expect(estimateWidth('Ａ', 10)).toBe(10);
  });
});

describe('fitText', () => {
  it('returns an empty string for an empty string', () => expect(fitText('', 10, 50)).toBe(''));
  it('keeps text that fits', () => expect(fitText('회의', 10, 20)).toBe('회의'));
  it('cuts exactly at the limit', () => {
    expect(fitText('가나다라', 10, 30)).toBe('가나다');
    expect(fitText('가나다라', 10, 29.9)).toBe('가나');
  });
  it('cuts mixed text', () => expect(fitText('회의 meeting', 10, 40)).toBe('회의 me'));
  it('returns nothing when not even one character fits', () => expect(fitText('가', 10, 5)).toBe(''));
});

describe('memoLines', () => {
  it('is empty for an empty memo', () => expect(memoLines('')).toEqual([]));
  it('drops blank lines and strips the done mark', () => {
    expect(memoLines('회의\n\n[+]장보기\n  \nlunch')).toEqual([
      { text: '회의', done: false },
      { text: '장보기', done: true },
      { text: 'lunch', done: false },
    ]);
  });
});

describe('capLines', () => {
  it('replaces the overflow with a count', () => expect(capLines(['a', 'b', 'c', 'd'], 3)).toEqual({ shown: ['a', 'b'], more: 2 }));
  it('keeps lines that fit', () => expect(capLines(['a', 'b'], 3)).toEqual({ shown: ['a', 'b'], more: 0 }));
  it('keeps exactly max lines', () => expect(capLines(['a', 'b', 'c'], 3)).toEqual({ shown: ['a', 'b', 'c'], more: 0 }));
  it('shows nothing for max <= 0', () => expect(capLines(['a', 'b'], 0)).toEqual({ shown: [], more: 2 }));
});

describe('wrapText', () => {
  it('keeps a line that fits', () => expect(wrapText('안녕', 10, 30)).toEqual(['안녕']));
  it('returns nothing for an empty string', () => expect(wrapText('', 10, 30)).toEqual([]));
  it('breaks at the last space that fits', () => {
    expect(wrapText('가나 다라 마바', 10, 50)).toEqual(['가나 다라', '마바']);
  });
  it('breaks exactly at a space', () => expect(wrapText('가나다 라마', 10, 30)).toEqual(['가나다', '라마']));
  it('breaks inside a word that is too wide', () => expect(wrapText('가나다라마바사', 10, 30)).toEqual(['가나다', '라마바', '사']));
  // 달력(styles.css의 .wrap-lines .ln, word-break: normal)처럼 한글은 낱말 중간에서도 끊어 행을 채운다(2026-12-03).
  it('fills the row by breaking between Hangul syllables', () => {
    expect(wrapText('• 근게이동생 결혼', 10, 45)).toEqual(['• 근게이', '동생 결혼']);
    expect(wrapText('등 시큐어코딩, 웹', 10, 60)).toEqual(['등 시큐어코', '딩, 웹']);
  });
  it('still keeps a Latin word whole when a space fits', () => {
    expect(wrapText('가 karem', 10, 40)).toEqual(['가', 'karem']);
  });
  it('stops when not even one character fits',() => expect(wrapText('가나', 10, 5)).toEqual([]));
  it('fits every piece', () => {
    for (const piece of wrapText('이 스크립트를 한 번 실행해 Scriptable', 12, 60)) expect(estimateWidth(piece, 12)).toBeLessThanOrEqual(60);
  });
});
