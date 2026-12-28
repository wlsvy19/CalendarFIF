/**
 * 위젯에 입히는 테마. 색은 달력과 같은 표(web/skins.ts)에서, 모서리와 선과 토요일 색은 폰 달력의 CSS(web/skins.css)와 같은 값을 쓴다
 * (위젯은 CSS를 읽지 못해 여기 적는다. 같은지는 skinLook.test.ts가 본다). 뒤에 까는 그림은 skinArt.ts가 받는다.
 */
import { DEFAULT_APPEARANCE, type SkinId } from '../web/appearance';
import { applySkin, SKINS } from '../web/skins';
import { PALETTES, dayBackground, mixHex, type Dyn, type Palette } from './theme';

type Shape = { radius: number; line: readonly [hex: string, alpha: number] };
export const SHAPES: Readonly<Record<Exclude<SkinId, 'default'>, Shape>> = {
  paper: { radius: 10, line: ['#5A4A2C', 0.24] },
  night: { radius: 8, line: ['#96B0E8', 0.22] },
  city: { radius: 3, line: ['#B0CEE2', 0.2] },
  city3d: { radius: 5, line: ['#DECEF6', 0.2] },
  skyline: { radius: 4, line: ['#A0BCFF', 0.26] },
  cyber: { radius: 2, line: ['#50E2F5', 0.28] },
  sea: { radius: 12, line: ['#104A62', 0.18] },
  forest: { radius: 7, line: ['#C4E2C6', 0.18] },
  space: { radius: 14, line: ['#C4B6F4', 0.2] },
  wave: { radius: 10, line: ['#96E6F0', 0.24] },
  dusk: { radius: 9, line: ['#FFC4D6', 0.24] },
  reef: { radius: 12, line: ['#8CDEEE', 0.24] },
  mist: { radius: 6, line: ['#D2E2D4', 0.22] },
  lake: { radius: 8, line: ['#A8D6F5', 0.24] },
  alps: { radius: 8, line: ['#B8C8FF', 0.24] },
  galaxy: { radius: 6, line: ['#B2BEFF', 0.24] },
  aurora: { radius: 8, line: ['#96F0C4', 0.22] },
  nebula: { radius: 6, line: ['#8CD6F0', 0.24] },
  clouds: { radius: 14, line: ['#FFC8E0', 0.24] },
  blossom: { radius: 12, line: ['#8C3254', 0.2] },
  beach: { radius: 12, line: ['#14505C', 0.2] },
  maple: { radius: 5, line: ['#FFCEA0', 0.24] },
  snow: { radius: 6, line: ['#BEE2EE', 0.24] },
  window: { radius: 4, line: ['#FFD496', 0.24] },
  cloudsea: { radius: 10, line: ['#FFCDB4', 0.24] },
  peak: { radius: 7, line: ['#FFB9C4', 0.24] },
  canyon: { radius: 4, line: ['#FFD9A0', 0.24] },
  fjord: { radius: 8, line: ['#A0D6F0', 0.24] },
  falls: { radius: 10, line: ['#98EADC', 0.24] },
  dunes: { radius: 8, line: ['#FFCE96', 0.24] },
  salt: { radius: 6, line: ['#C8CEFF', 0.24] },
  mirror: { radius: 12, line: ['#AAC8FF', 0.24] },
  steppe: { radius: 10, line: ['#CDEE96', 0.24] },
  ridge: { radius: 9, line: ['#BEC8FF', 0.24] },
  road: { radius: 4, line: ['#FFD9A8', 0.24] },
  field: { radius: 8, line: ['#A9E2EE', 0.24] },
};
/** 어두운 테마와 밝은 테마의 바탕, 토요일 색, 고른 배경색을 칸 색에 섞는 정도(skins.css의 --skin-base, --skin-sat, --skin-day). */
export const TONES = {
  dark: { base: '#10131F', sat: '#C4DAFF', day: 0.38 },
  light: { base: '#FFFFFF', sat: '#1D3F8C', day: 0.4 },
} as const;

type Colors = Record<'surface' | 'ink' | 'muted' | 'hairline' | 'accent' | 'onAccent' | 'sun' | 'sat' | 'term', Dyn>;
export type WidgetSkin = {
  c: Colors;
  /** 위젯의 바탕. 그림이 있으면 그림이 덮는다. */
  base: Dyn;
  cell: Dyn;
  /** 토요일, 일요일, 공휴일의 칸. */
  rest: Dyn;
  /** 날짜의 배경색(RRGGBB)을 칸에 깐 색. */
  day(color: string): Dyn;
  /** 테마가 있으면 칸을 띄우고 모서리를 둥글리고 선을 두른다. 기본 모습이면 null. */
  panel: { line: Dyn; radius: number; cellRadius: number } | null;
};

const pair = (key: keyof Palette): Dyn => ({ light: PALETTES.light[key], dark: PALETTES.dark[key] });
/** 테마의 색은 화면의 밝기를 따르지 않는다(달력도 그렇다). */
const flat = (hex: string, alpha?: number): Dyn => ({ light: hex, dark: hex, ...(alpha === undefined ? {} : { alpha }) });

export const PLAIN: WidgetSkin = {
  c: {
    surface: pair('surface'), ink: pair('ink'), muted: pair('muted'), hairline: pair('hairline'),
    accent: pair('accent'), onAccent: pair('onAccent'), sun: pair('sun'), sat: pair('sat'), term: pair('term'),
  },
  base: pair('surface'), cell: pair('surface'), rest: pair('surface'),
  day: (color) => ({ light: dayBackground(color, 'light'), dark: dayBackground(color, 'dark') }),
  panel: null,
};

/** 위젯의 칸은 폰의 칸보다 작아서 모서리를 이보다 둥글리지 않는다(날짜 숫자가 모서리에 걸린다). */
const MAX_CELL_RADIUS = 6;
const MAX_BAR_RADIUS = 11;

/** 테마의 모습. 기본값이면 PLAIN. */
export function widgetSkin(id: SkinId): WidgetSkin {
  const skin = SKINS.find((s) => s.id === id);
  if (id === 'default' || !skin?.colors) return PLAIN;
  const a = applySkin(DEFAULT_APPEARANCE, id);
  const theme = skin.light ? 'light' : 'dark';
  const tone = TONES[theme];
  const { radius, line } = SHAPES[id];
  const alpha = Math.round(100 - a.transparency) / 100;
  const solid = `#${a.calendarBg}`;
  const ink = flat(`#${a.memoFont.color}`);
  return {
    c: {
      surface: flat(solid), ink, muted: flat(`#${a.lunarInk}`), hairline: flat(...line), accent: flat(`#${a.todayBorder}`),
      onAccent: flat(PALETTES[theme].onAccent), sun: flat(`#${a.holidayInk}`), sat: flat(tone.sat), term: flat(`#${a.termInk}`),
    },
    base: flat(tone.base), cell: flat(solid, alpha), rest: flat(`#${a.restBg}`, alpha),
    day: (color) => flat(mixHex(`#${color}`, solid, tone.day)),
    panel: { line: flat(...line), radius: Math.min(radius, MAX_BAR_RADIUS), cellRadius: Math.min(Math.round(radius * 7) / 10, MAX_CELL_RADIUS) },
  };
}

/** 그림 위젯(scene.ts)이 쓰는 색. 그림 위젯은 테마의 색만 따르고 뒤에 그림을 깔지 않는다. 기본값이면 null. */
export function sceneSkin(id: SkinId): { palette: Palette; day(color: string): string } | null {
  const k = widgetSkin(id);
  if (!k.panel) return null;
  const of = (d: Dyn): string => d.light;
  return {
    palette: {
      surface: of(k.c.surface), surface2: of(k.c.surface), ink: of(k.c.ink), muted: of(k.c.muted), hairline: mixHex(of(k.c.ink), of(k.c.surface), 0.18),
      accent: of(k.c.accent), onAccent: of(k.c.onAccent), sun: of(k.c.sun), sat: of(k.c.sat), term: of(k.c.term),
    },
    day: (color) => of(k.day(color)),
  };
}
