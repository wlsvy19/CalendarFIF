import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PALETTE } from '../core/color';
import { applyDeskTheme, DEFAULT_APPEARANCE, parseAppearance, SKIN_IDS, type Appearance } from './appearance';
import { applyPrefs, DEFAULT_PREFS } from './prefs';
import { applySkin, SKIN_CATS, SKINS } from './skins';

const mine: Appearance = {
  ...DEFAULT_APPEARANCE, calendarBg: '', restBg: '123456', todayBorder: 'ABCDEF', transparency: 35, shadow: false, cellGap: 7, lunar: true,
  calendarFont: { color: 'EEEEEE', size: 17 }, memoFont: { color: 'DDDDDD', size: 18 },
};

describe('테마 고르기', () => {
  it('모든 테마가 카테고리 하나에 한 번씩, 같은 차례로 들어 있고 이름이 겹치지 않는다', () => {
    expect(SKINS.map((s) => s.id)).toEqual([...SKIN_IDS]);
    expect(SKIN_CATS.flatMap((c) => c.ids)).toEqual([...SKIN_IDS]);
    expect(SKIN_CATS.map((c) => c.label)).toEqual(['기본', '도시', '바다', '숲과 산', '지평선', '하늘과 우주', '계절']);
    expect(new Set(SKINS.map((s) => s.label)).size).toBe(SKINS.length);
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
    expect(applySkin(SKINS.reduce((a, s) => applySkin(a, s.id), applySkin(mine, 'paper')), 'default')).toEqual(mine);
    const through = SKINS.filter((s) => s.colors).reduce((a, s) => applySkin(a, s.id), mine);
    expect([through.skin, applySkin(through, 'default')]).toEqual(['snow', mine]);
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

// 그림이 있는 테마는 칸과 바탕화면 사이에 반투명한 하늘(--skin-sky)과 그림(--skin-art)을 깐다. skins.css와 SVG에서 색을 읽어 그 위에서도 본다.
const css = readFileSync(join(import.meta.dirname, 'skins.css'), 'utf8');
const hex = (h: string): number[] => channels(h.replace('#', ''));
type Photo = { files: Record<string, string>; blocks: string[]; pixel: string };
const photos = JSON.parse(readFileSync(join(import.meta.dirname, 'assets', 'skin-photos.json'), 'utf8')) as Record<string, Photo>;
function scene(id: string): { sky: number[][]; art: { color: number[]; dot: boolean }[] } {
  const block = css.match(new RegExp(`\\.skin-shot\\[data-skin="${id}"\\] \\{([^}]*)\\}`))?.[1] ?? '';
  const sky = [...(block.match(/--skin-sky:([^;]+);/)?.[1] ?? '').matchAll(/rgba\(([^)]+)\)/g)].map((m) => m[1].split(',').map(Number));
  const file = block.match(/--skin-art: url\('([^']+)'\)/)?.[1];
  // 사진은 글자 크기의 칸으로 나눠 잰 가장 밝은 자리들(밝은 테마는 가장 어두운 자리들)과 그런 점 하나의 색을 skin-photos.json에 적어 두었다.
  const photo = photos[id];
  if (photo) return { sky, art: [...photo.blocks.map((c) => ({ color: hex(c), dot: false })), { color: hex(photo.pixel), dot: true }] };
  const svg = file ? readFileSync(join(import.meta.dirname, file), 'utf8') : '';
  // class="dot"은 창문, 별처럼 글자보다 작은 것이다. 글자 하나를 덮지 못하므로 기준을 낮게 본다.
  const art = [...svg.matchAll(/<[a-z]+ [^>]*>/gi)].flatMap(([tag]) =>
    [...tag.matchAll(/(?:fill|stroke|stop-color)="(#[0-9a-f]{6})"/gi)].map((m) => ({ color: hex(m[1]), dot: tag.includes('class="dot"') })));
  return { sky, art };
}

it('사진 테마의 파일은 밝기를 잰 그 파일이고, PC용과 폰용과 카드용이 모두 CSS에 걸려 있다', () => {
  expect(Object.keys(photos).sort()).toEqual(SKINS.filter((s) => css.includes(`skin-${s.id}-wide.webp`)).map((s) => s.id).sort());
  expect(Object.keys(photos)).toHaveLength(29);
  for (const [id, photo] of Object.entries(photos)) {
    expect(Object.keys(photo.files).sort()).toEqual(['card', 'tall', 'wide'].map((n) => `skin-${id}-${n}.webp`));
    for (const [file, hash] of Object.entries(photo.files)) {
      expect(createHash('sha256').update(readFileSync(join(import.meta.dirname, 'assets', file))).digest('hex').slice(0, 10), file).toBe(hash);
      expect(css, file).toContain(`url('./assets/${file}')`);
    }
  }
});

it('기본 카테고리 밖의 테마에는 하늘과 그림이 있다', () => {
  for (const id of SKIN_CATS.slice(1).flatMap((c) => c.ids)) {
    expect(scene(id).sky.length, id).toBeGreaterThanOrEqual(3);
    expect(scene(id).art.length, id).toBeGreaterThanOrEqual(4);
  }
});

it.each(SKINS.filter((s) => s.colors).map((s) => s.id))('%s: 어떤 바탕화면 위에서도 글자가 읽힌다', (id) => {
  const a = applySkin(DEFAULT_APPEARANCE, id);
  const alpha = (100 - a.transparency) / 100;
  const { sky, art } = scene(id);
  const walls = [0, 255].flatMap((w) => (sky.length ? sky.map(([r, g, b, o]) => [r, g, b].map((v) => v * o + w * (1 - o))) : [[w, w, w]]));
  const behind = [...walls.map((color) => ({ color, dot: false })), ...art];
  for (const { color, dot } of behind) {
    for (const bg of [a.calendarBg, a.restBg]) {
      const cell = channels(bg).map((v, i) => v * alpha + color[i] * (1 - alpha));
      const where = `${bg} / 뒤 ${color.map(Math.round)}${dot ? ' (작은 것)' : ''}`;
      for (const [name, ink] of Object.entries({ date: a.calendarFont.color, memo: a.memoFont.color, holiday: a.holidayInk, lunar: a.lunarInk, term: a.termInk, button: a.titleButton })) {
        expect(contrast(channels(ink), cell), `${name} ${ink} / ${where}`).toBeGreaterThanOrEqual(dot ? 3 : 4.5);
      }
      if (!dot) expect(contrast(channels(a.todayBorder), cell), `오늘 테두리 / ${where}`).toBeGreaterThanOrEqual(3);
    }
  }
});

// 폰과 웹 화면(skins.css의 :root:not(.desk)). 토요일은 PC와 달리 파란 글씨이고, 배경색을 고른 날은 테마의 칸 색에 섞는다.
const phoneVar = (id: string, name: string): string => {
  const light = SKINS.find((s) => s.id === id)?.light === true;
  const block = css.match(light ? /:root:not\(\.desk\):is\(([^{]*)\) \{([^}]*)\}/ : /:root:not\(\.desk\)\[data-skin\] \{([^}]*)\}/)!;
  if (light) expect(block[1]).toContain(`[data-skin="${id}"]`);
  return block.at(-1)!.match(new RegExp(`${name}: ([^;]+);`))![1];
};
it.each(SKINS.filter((s) => s.colors).map((s) => s.id))('%s: 폰 화면의 토요일과 배경색을 고른 날도 읽힌다', (id) => {
  const a = applySkin(DEFAULT_APPEARANCE, id);
  const alpha = (100 - a.transparency) / 100;
  const { sky, art } = scene(id);
  const base = hex(phoneVar(id, '--skin-base'));
  const behind = [...(sky.length ? sky.map(([r, g, b, o]) => [r, g, b].map((v, i) => v * o + base[i] * (1 - o))) : [base]), ...art.filter((x) => !x.dot).map((x) => x.color)];
  for (const back of behind) {
    const rest = channels(a.restBg).map((v, i) => v * alpha + back[i] * (1 - alpha));
    expect(contrast(hex(phoneVar(id, '--skin-sat')), rest), `토요일 / 뒤 ${back.map(Math.round)}`).toBeGreaterThanOrEqual(4.5);
  }
  const share = parseFloat(phoneVar(id, '--skin-day')) / 100;
  for (const color of PALETTE) {
    const cell = channels(a.calendarBg).map((v, i) => v * (1 - share) + channels(color)[i] * share);
    expect(contrast(channels(a.memoFont.color), cell), `메모 / ${color}`).toBeGreaterThanOrEqual(4.5);
    for (const ink of [a.lunarInk, a.termInk, a.holidayInk]) expect(contrast(channels(ink), cell), `${ink} / ${color}`).toBeGreaterThanOrEqual(3);
  }
});

it('index.html이 첫 화면 전에 거는 밝기가 테마의 밝기와 같다', () => {
  const html = readFileSync(join(import.meta.dirname, '..', '..', 'index.html'), 'utf8');
  const code = html.match(/<script>([\s\S]*?)<\/script>/)![1];
  const run = (prefs: unknown): (string | null)[] => {
    const root = document.createElement('html');
    new Function('localStorage', 'document', code)({ getItem: () => JSON.stringify(prefs) }, { documentElement: root });
    return [root.getAttribute('data-theme'), root.getAttribute('data-skin')];
  };
  expect([run({}), run({ theme: 'light' }), run({ theme: 'dark', skin: 'default' })]).toEqual([[null, null], ['light', null], ['dark', null]]);
  for (const s of SKINS.filter((x) => x.colors)) {
    const root = document.createElement('html');
    applyPrefs(root, { ...DEFAULT_PREFS, theme: 'auto', skin: s.id });
    expect(run({ theme: s.light ? 'dark' : 'light', skin: s.id }), s.id).toEqual([root.dataset.theme, s.id]);
  }
});

it('밝은 테마를 적은 CSS의 목록마다 밝은 테마가 모두 있다(빠지면 배경색을 고른 날의 어두운 글씨가 짙은 칸에 묻힌다)', () => {
  const light = SKINS.filter((s) => s.light).map((s) => `[data-skin="${s.id}"]`).sort();
  const desk = readFileSync(join(import.meta.dirname, 'desktop.css'), 'utf8');
  for (const [name, text] of [['skins.css', css], ['desktop.css', desk]]) {
    const lists = [...text.matchAll(/:is\(((?:\[data-skin="[a-z0-9]+"\](?:, )?)+)\)/g)].map((m) => m[1].split(', ').sort());
    expect(lists.length, name).toBeGreaterThan(0);
    for (const list of lists) expect(list, name).toEqual(light);
  }
});
