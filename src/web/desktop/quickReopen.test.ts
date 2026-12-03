import { describe, expect, it } from 'vitest';
import { cellKeyAt, createQuickReopen } from './quickReopen';

describe('createQuickReopen', () => {
  it('바깥을 누른 칸을 시간 안에 다시 누르면 그 칸을 연다', () => {
    const q = createQuickReopen(500);
    q.pressOutside('2026-12-23', 1000);
    expect(q.holding(1200)).toBe(true);
    expect(q.press('2026-12-23', 1200)).toBe('2026-12-23');
    expect(q.holding(1250)).toBe(false); // 한 번 쓰면 잊는다
    expect(q.press('2026-12-23', 1300)).toBeNull();
  });

  it('시간이 지났거나 다른 칸이면 열지 않는다', () => {
    const q = createQuickReopen(500);
    q.pressOutside('2026-12-23', 1000);
    expect(q.holding(1501)).toBe(false);
    expect(q.press('2026-12-23', 1501)).toBeNull();
    q.pressOutside('2026-12-23', 2000);
    expect(q.press('2026-12-24', 2100)).toBeNull();
  });

  it('칸이 아닌 바깥을 눌렀으면 기다리지 않는다', () => {
    const q = createQuickReopen(500);
    q.pressOutside(null, 1000);
    expect(q.holding(1100)).toBe(false);
    expect(q.press(null, 1100)).toBeNull();
  });
});

describe('cellKeyAt', () => {
  it('자리로 지금 쪽의 날짜 칸을 찾는다', () => {
    document.body.innerHTML = '<div class="grid current"><button class="cell" data-key="2026-12-23"></button></div><div class="grid"><button class="cell" data-key="2027-01-23"></button></div>';
    const [cur, other] = document.querySelectorAll<HTMLElement>('.cell');
    cur.getBoundingClientRect = () => ({ left: 10, top: 10, right: 60, bottom: 60, width: 50, height: 50, x: 10, y: 10, toJSON: () => ({}) });
    other.getBoundingClientRect = () => ({ left: 10, top: 10, right: 60, bottom: 60, width: 50, height: 50, x: 10, y: 10, toJSON: () => ({}) });
    expect(cellKeyAt(document, 30, 30)).toBe('2026-12-23');
    expect(cellKeyAt(document, 70, 30)).toBeNull();
  });
});
