import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { applyDeskTheme, DEFAULT_APPEARANCE, parseAppearance, type Appearance } from './appearance';
import { applySkin, SKINS } from './skins';

const mine: Appearance = {
  ...DEFAULT_APPEARANCE, calendarBg: '', restBg: '123456', todayBorder: 'ABCDEF', transparency: 35, shadow: false, cellGap: 7, lunar: true,
  calendarFont: { color: 'EEEEEE', size: 17 }, memoFont: { color: 'DDDDDD', size: 18 },
};

describe('테마 고르기', () => {
  it('기본값 하나와 테마 셋이 있다', () => {
    expect(SKINS.map((s) => [s.id, s.label])).toEqual([['default', '기본값'], ['paper', '한지'], ['night', '밤하늘'], ['city', '도시']]);
  });
  it('테마는 색과 투명도와 그림자만 바꾸고 글자 크기와 배치는 그대로 둔다', () => {
    const a = applySkin(mine, 'paper');
    expect(a).toMatchObject({ skin: 'paper', transparency: 15, shadow: false, cellGap: 7, lunar: true, layout: mine.layout });
    expect([a.calendarFont.size, a.memoFont.size]).toEqual([17, 18]);
    expect(a.calendarBg).not.toBe(mine.calendarBg);
    expect(a.memoFont.color).not.toBe(mine.memoFont.color);
  });
  it('기본값으로 돌아가면 테마를 쓰기 전의 색이 그대로 돌아온다. 테마를 바꿔 가며 써도 같다', () => {
    expect(applySkin(applySkin(mine, 'paper'), 'default')).toEqual(mine);
    expect(applySkin(applySkin(applySkin(applySkin(mine, 'paper'), 'night'), 'city'), 'default')).toEqual(mine);
  });
  it('테마를 쓰는 동안 바꾼 글자 크기와 배치는 기본값으로 가도 남고, 고친 색은 버린다', () => {
    const tweaked: Appearance = { ...applySkin(mine, 'night'), todayBorder: '00FF00', cellGap: 2, memoFont: { color: '111111', size: 12 } };
    expect(applySkin(tweaked, 'default')).toEqual({ ...mine, cellGap: 2, memoFont: { color: 'DDDDDD', size: 12 } });
  });
  it('지금 쓰는 테마를 다시 고르면 고쳐 쓴 색을 건드리지 않는다', () => {
    const tweaked: Appearance = { ...applySkin(mine, 'night'), todayBorder: '00FF00' };
    expect(applySkin(tweaked, 'night')).toBe(tweaked);
  });
});

describe('저장 값', () => {
  it('테마와 백업이 저장했다가 읽어도 그대로다', () => {
    const a = applySkin(mine, 'paper');
    const read = parseAppearance(JSON.parse(JSON.stringify(a)));
    expect(read).toEqual(a);
    expect(applySkin(read, 'default')).toEqual(mine);
  });
  it.each(SKINS.map((s) => s.id))('%s: 고른 테마가 다시 켜도 남는다', (id) => {
    expect(parseAppearance(JSON.parse(JSON.stringify(applySkin(mine, id)))).skin).toBe(id);
  });
  it('테마가 없던 때의 설정은 기본값이고 색이 그대로다', () => {
    const { skin: _skin, skinBackup: _backup, ...old } = mine;
    expect(parseAppearance(old)).toEqual(mine);
  });
  it('모르는 테마는 기본값으로, 깨진 백업은 처음 색으로 읽는다', () => {
    expect(parseAppearance({ skin: 'neon', skinBackup: { calendarBg: '000000' } })).toEqual(DEFAULT_APPEARANCE);
    const broken = parseAppearance({ ...applySkin(mine, 'night'), skinBackup: 'x' });
    expect(applySkin(broken, 'default')).toMatchObject({ skin: 'default', calendarBg: DEFAULT_APPEARANCE.calendarBg, transparency: DEFAULT_APPEARANCE.transparency });
  });
});

it('테마를 문서에 건다. 기본값이면 떼고, 밝기와는 따로다', () => {
  const el = document.createElement('div');
  applyDeskTheme(el, { ...applySkin(DEFAULT_APPEARANCE, 'night'), theme: 'light' });
  expect([el.dataset.skin, el.dataset.theme]).toEqual(['night', 'light']);
  applyDeskTheme(el, DEFAULT_APPEARANCE);
  expect([el.hasAttribute('data-skin'), el.hasAttribute('data-theme')]).toEqual([false, false]);
});

// WCAG 대비. 칸은 반투명이라 바탕화면이 새까말 때와 새하얄 때를 모두 본다.
const channels = (hex: string): number[] => [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
const luminance = (rgb: number[]): number => {
  const [r, g, b] = rgb.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: number[], b: number[]): number => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

// 도시는 칸과 바탕화면 사이에 반투명한 하늘을 한 겹 깐다(desktop.css의 --city-sky). 그 색마다 본다.
const citySky = (): number[][] => {
  const css = readFileSync(join(import.meta.dirname, 'desktop.css'), 'utf8').match(/--city-sky:([^;]+);/)?.[1] ?? '';
  return [...css.matchAll(/rgba\(([^)]+)\)/g)].map((m) => m[1].split(',').map(Number));
};
it('도시의 하늘은 색이 셋 이상이다', () => {
  expect(citySky().length).toBeGreaterThanOrEqual(3);
});

it.each(['paper', 'night', 'city'] as const)('%s: 어떤 바탕화면 위에서도 글자가 읽힌다', (id) => {
  const a = applySkin(DEFAULT_APPEARANCE, id);
  const alpha = (100 - a.transparency) / 100;
  const behind = [0, 255].flatMap((wall) => (id === 'city' ? citySky().map(([r, g, b, o]) => [r, g, b].map((v) => v * o + wall * (1 - o))) : [[wall, wall, wall]]));
  for (const wall of behind) {
    for (const bg of [a.calendarBg, a.restBg]) {
      const cell = channels(bg).map((v, i) => v * alpha + wall[i] * (1 - alpha));
      for (const [name, ink] of Object.entries({ date: a.calendarFont.color, memo: a.memoFont.color, holiday: a.holidayInk, lunar: a.lunarInk, term: a.termInk, button: a.titleButton })) {
        expect(contrast(channels(ink), cell), `${name} ${ink} / ${bg} / 뒤 ${wall.map(Math.round)}`).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrast(channels(a.todayBorder), cell), `오늘 테두리 / ${bg} / 뒤 ${wall.map(Math.round)}`).toBeGreaterThanOrEqual(3);
    }
  }
});
