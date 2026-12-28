import type { Layout, PageOptions, WeekRule } from '../core/layout';
import type { KeyValueStore } from '../sync/outbox';

export type Bullet = 'none' | 'number' | 'dot';
export type AlarmTone = 'none' | 'chime' | 'bell';
/** PC 앱의 밝기(메모 편집 화면, 설정 창, 메뉴. 설정 → 테마 → 밝기). 시스템은 Windows의 앱 모드를 따른다. 달력의 칸은 자기 색 설정을 쓴다. */
export type DeskTheme = 'system' | 'light' | 'dark';
export type FontSetting = { color: string; size: number };
/** 테마(설정의 테마). 색은 skins.ts, 모서리와 선과 그림은 skins.css의 [data-skin]에 있다. */
export const SKIN_IDS = [
  'default', 'paper', 'night', 'city', 'city3d', 'skyline', 'window', 'cyber', 'sea', 'wave', 'dusk', 'reef', 'forest', 'mist', 'lake', 'alps', 'peak', 'fjord', 'falls',
  'cloudsea', 'canyon', 'dunes', 'salt', 'mirror', 'steppe', 'ridge', 'road', 'field',
  'space', 'galaxy', 'aurora', 'nebula', 'clouds', 'blossom', 'beach', 'maple', 'snow',
] as const;
export type SkinId = (typeof SKIN_IDS)[number];
/** 테마가 바꾸는 값. 글자 크기, 칸 간격, 배치는 테마가 건드리지 않는다. */
export type SkinColors = {
  calendarInk: string; memoInk: string; calendarBg: string; restBg: string; todayBorder: string; titleButton: string;
  holidayInk: string; lunarInk: string; termInk: string; transparency: number; shadow: boolean;
};
export type Appearance = {
  version: 1; layout: Layout; maxRows: number; pastWeeks: number; monthGap: boolean; weekNumbers: boolean;
  shadow: boolean; titleBar: boolean; holidays: boolean; lunar: boolean; solarTerms: boolean; bullet: Bullet; bulletPicked: boolean; cellGap: number;
  lineSpacing: number; doneToBottom: boolean; showDone: boolean; doneTone: 'none' | 'short';
  calendarFont: FontSetting; memoFont: FontSetting; calendarBg: string; restBg: string; todayBorder: string;
  titleButton: string; holidayInk: string; lunarInk: string; termInk: string; transparency: number; weekStart: number;
  firstWeek: WeekRule; showRestDays: boolean; restDays: number[];
  showAlarmTime: boolean; alarmTone: AlarmTone; theme: DeskTheme;
  skin: SkinId;
  /** 테마를 쓰기 전의 내 색. 기본값을 고르면 이것으로 되돌린다. 테마를 쓰지 않으면 null. */
  skinBackup: SkinColors | null;
};

export const APPEARANCE_KEY = 'calfif.appearance';

export const DEFAULT_APPEARANCE: Appearance = {
  version: 1, layout: 'floating', maxRows: 5, pastWeeks: 1, monthGap: true, weekNumbers: false, shadow: true,
  titleBar: true, holidays: true, lunar: false, solarTerms: true, bullet: 'dot', bulletPicked: false, cellGap: 4, lineSpacing: 1.35, doneToBottom: false,
  showDone: true, doneTone: 'none', calendarFont: { color: 'FFFFFF', size: 13 }, memoFont: { color: 'FFFFFF', size: 14 },
  calendarBg: '141820', restBg: '3A1F24', todayBorder: '6AA6FF', titleButton: 'FFFFFF', holidayInk: 'FF6B6B',
  lunarInk: '9FB3C8', termInk: '5FD37A', transparency: 60, weekStart: 0, firstWeek: 'jan1', showRestDays: true, restDays: [0, 6],
  showAlarmTime: true, alarmTone: 'chime', theme: 'system', skin: 'default', skinBackup: null,
};

/** 웹앱(아이폰 화면)의 기본값. 전체 월 배치이고 음력과 공휴일을 보여 준다. */
export const WEB_APPEARANCE: Appearance = { ...DEFAULT_APPEARANCE, layout: 'month', lunar: true, monthGap: false, shadow: false };

type Raw = Record<string, unknown>;

const isObject = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);

function readBool(v: unknown, fallback: boolean): boolean {
  return typeof v === 'boolean' ? v : fallback;
}

function readInt(v: unknown, min: number, max: number, fallback: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback;
  return Math.min(max, Math.max(min, Math.round(v)));
}

function readLineSpacing(v: unknown, fallback: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback;
  return Math.round(Math.min(2, Math.max(1, v)) * 20) / 20;
}

function readChoice<T extends string | number>(v: unknown, list: readonly T[], fallback: T): T {
  return list.includes(v as T) ? (v as T) : fallback;
}

function readColor(v: unknown, fallback: string, allowEmpty: boolean): string {
  if (typeof v !== 'string') return fallback;
  if (v === '') return allowEmpty ? '' : fallback;
  const hex = v.replace(/^#/, '');
  return /^[0-9a-fA-F]{6}$/.test(hex) ? hex.toUpperCase() : fallback;
}

function readFont(v: unknown, fallback: FontSetting, minSize: number, maxSize: number): FontSetting {
  const o = isObject(v) ? v : {};
  return { color: readColor(o.color, fallback.color, false), size: readInt(o.size, minSize, maxSize, fallback.size) };
}

function readRestDays(v: unknown, fallback: number[]): number[] {
  if (!Array.isArray(v)) return fallback;
  const days = v.filter((d): d is number => Number.isInteger(d) && d >= 0 && d <= 6);
  return [...new Set(days)].sort((a, b) => a - b);
}

function readSkinColors(v: unknown): SkinColors {
  const o = isObject(v) ? v : {};
  const d = DEFAULT_APPEARANCE;
  return {
    calendarInk: readColor(o.calendarInk, d.calendarFont.color, false), memoInk: readColor(o.memoInk, d.memoFont.color, false),
    calendarBg: readColor(o.calendarBg, d.calendarBg, true), restBg: readColor(o.restBg, d.restBg, true), todayBorder: readColor(o.todayBorder, d.todayBorder, true),
    titleButton: readColor(o.titleButton, d.titleButton, false), holidayInk: readColor(o.holidayInk, d.holidayInk, false),
    lunarInk: readColor(o.lunarInk, d.lunarInk, false), termInk: readColor(o.termInk, d.termInk, false),
    transparency: readInt(o.transparency, 0, 100, d.transparency), shadow: readBool(o.shadow, d.shadow),
  };
}

export function parseAppearance(input: unknown): Appearance {
  const raw: Raw = isObject(input) ? input : {};
  const d = DEFAULT_APPEARANCE;
  const skin = readChoice(raw.skin, SKIN_IDS, d.skin);
  return {
    version: 1,
    layout: readChoice(raw.layout, ['floating', 'month', 'week', 'days'] as const, d.layout),
    maxRows: readInt(raw.maxRows, 2, 8, d.maxRows),
    pastWeeks: readInt(raw.pastWeeks, 0, 3, d.pastWeeks),
    monthGap: readBool(raw.monthGap, d.monthGap),
    weekNumbers: readBool(raw.weekNumbers, d.weekNumbers),
    shadow: readBool(raw.shadow, d.shadow),
    titleBar: readBool(raw.titleBar, d.titleBar),
    holidays: readBool(raw.holidays, d.holidays),
    lunar: readBool(raw.lunar, d.lunar),
    solarTerms: readBool(raw.solarTerms, d.solarTerms),
    // 줄 머리의 기본은 점이다(2026-11-16). 그 앞에 저장된 설정에는 그때의 기본(없음)이 들어 있으므로, 사용자가 고른 적이 있을 때만 저장된 값을 쓴다.
    bullet: raw.bulletPicked === true ? readChoice(raw.bullet, ['none', 'number', 'dot'] as const, d.bullet) : d.bullet,
    bulletPicked: raw.bulletPicked === true,
    cellGap: readInt(raw.cellGap, 0, 12, d.cellGap),
    lineSpacing: readLineSpacing(raw.lineSpacing, d.lineSpacing),
    doneToBottom: readBool(raw.doneToBottom, d.doneToBottom),
    showDone: readBool(raw.showDone, d.showDone),
    doneTone: readChoice(raw.doneTone, ['none', 'short'] as const, d.doneTone),
    calendarFont: readFont(raw.calendarFont, d.calendarFont, 11, 20),
    memoFont: readFont(raw.memoFont, d.memoFont, 11, 22),
    calendarBg: readColor(raw.calendarBg, d.calendarBg, true),
    restBg: readColor(raw.restBg, d.restBg, true),
    todayBorder: readColor(raw.todayBorder, d.todayBorder, true),
    titleButton: readColor(raw.titleButton, d.titleButton, false),
    holidayInk: readColor(raw.holidayInk, d.holidayInk, false),
    lunarInk: readColor(raw.lunarInk, d.lunarInk, false),
    termInk: readColor(raw.termInk, d.termInk, false),
    transparency: readInt(raw.transparency, 0, 100, d.transparency),
    weekStart: readChoice(raw.weekStart, [0, 1, 2, 3, 4, 5, 6] as const, d.weekStart),
    firstWeek: readChoice(raw.firstWeek, ['jan1', 'iso'] as const, d.firstWeek),
    showRestDays: readBool(raw.showRestDays, d.showRestDays),
    restDays: readRestDays(raw.restDays, [...d.restDays]),
    showAlarmTime: readBool(raw.showAlarmTime, d.showAlarmTime),
    alarmTone: readChoice(raw.alarmTone, ['none', 'chime', 'bell'] as const, d.alarmTone),
    theme: readChoice(raw.theme, ['system', 'light', 'dark'] as const, d.theme),
    skin,
    skinBackup: skin === 'default' ? null : readSkinColors(raw.skinBackup),
  };
}

export function loadAppearance(store: KeyValueStore): Appearance {
  const text = store.getItem(APPEARANCE_KEY);
  if (text === null) return parseAppearance(null);
  try {
    return parseAppearance(JSON.parse(text));
  } catch {
    return parseAppearance(null);
  }
}

export function saveAppearance(store: KeyValueStore, a: Appearance): void {
  store.setItem(APPEARANCE_KEY, JSON.stringify(a));
}

export function pageOptions(a: Appearance): PageOptions {
  return { layout: a.layout, maxRows: a.maxRows, pastWeeks: a.pastWeeks, weekStart: a.weekStart, firstWeek: a.firstWeek };
}

function rgb(hex: string, alpha: number): string {
  if (hex === '') return 'transparent';
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

const solid = (hex: string): string => (hex === '' ? 'transparent' : `#${hex}`);

export function appearanceVars(a: Appearance): Record<string, string> {
  const alpha = Math.round(100 - a.transparency) / 100;
  return {
    '--desk-cal-ink': solid(a.calendarFont.color),
    '--desk-cal-size': `${a.calendarFont.size}px`,
    '--desk-memo-ink': solid(a.memoFont.color),
    '--desk-memo-size': `${a.memoFont.size}px`,
    '--desk-line': String(a.lineSpacing),
    '--desk-gap': `${a.cellGap}px`,
    '--desk-cell-bg': rgb(a.calendarBg, alpha),
    '--desk-rest-bg': rgb(a.restBg, alpha),
    '--desk-today': solid(a.todayBorder),
    '--desk-btn': solid(a.titleButton),
    '--desk-holiday-ink': solid(a.holidayInk),
    '--desk-lunar-ink': solid(a.lunarInk),
    '--desk-term-ink': solid(a.termInk),
    '--desk-day-pct': `${Math.round(Math.max(0.5, alpha) * 100)}%`,
  };
}

/**
 * 테마(desktop.css의 [data-skin])와 밝기(styles.css의 :root[data-theme])를 문서에 건다. 밝기가 시스템이면 떼어 prefers-color-scheme을 따른다.
 * 밝기는 웹앱의 applyPrefs와 같은 방식이다.
 */
export function applyDeskTheme(el: HTMLElement, a: Appearance): void {
  if (a.theme === 'system') el.removeAttribute('data-theme');
  else el.dataset.theme = a.theme;
  if (a.skin === 'default') el.removeAttribute('data-skin');
  else el.dataset.skin = a.skin;
}

export function applyAppearance(el: HTMLElement, a: Appearance): void {
  for (const [name, value] of Object.entries(appearanceVars(a))) el.style.setProperty(name, value);
}
