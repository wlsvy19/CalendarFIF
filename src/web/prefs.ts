/**
 * 웹앱(아이폰 화면)의 설정. 기기의 브라우저 저장소에 따로 저장하고 다른 기기와 동기화하지 않는다.
 * PC 앱은 이것을 쓰지 않는다(appearance.ts의 설정을 쓴다).
 */
import type { KeyValueStore } from '../sync/outbox';
import { appearanceVars, DEFAULT_APPEARANCE, SKIN_IDS, WEB_APPEARANCE, type Appearance, type AlarmTone, type Bullet, type SkinId } from './appearance';
import { applySkin, SKINS } from './skins';

export type ThemeMode = 'auto' | 'light' | 'dark';
export type Accent = 'blue' | 'pink' | 'gold' | 'purple' | 'green' | 'orange' | 'yellow' | 'sky';
export type MemoSize = 'small' | 'medium' | 'large';
export type CellGap = 'narrow' | 'normal' | 'wide';
export type LineSpacing = 'tight' | 'normal' | 'loose';
export type { AlarmTone };
export type Prefs = {
  version: 1;
  theme: ThemeMode;
  accent: Accent;
  lunar: boolean;
  solarTerms: boolean; // 24절기와 삼복
  holidays: boolean;
  weekNumbers: boolean;
  weekStart: number; // 0(일요일)~6(토요일)
  memoSize: MemoSize;
  showDone: boolean;
  doneToBottom: boolean;
  bullet: Bullet;
  /** 사용자가 줄 머리를 고른 적이 있다. 없으면 저장된 줄 머리 대신 기본(점)을 쓴다. */
  bulletPicked: boolean;
  cellGap: CellGap;
  lineSpacing: LineSpacing;
  showAlarmTime: boolean;
  doneTone: 'none' | 'short';
  alarmTone: AlarmTone;
  /** 테마. 기본값이 아니면 밝기와 색상(theme, accent) 대신 테마의 것을 쓴다. 고른 밝기와 색상은 그대로 남는다. */
  skin: SkinId;
};

export const PREFS_KEY = 'calfif.prefs';

export const DEFAULT_PREFS: Prefs = {
  version: 1, theme: 'auto', accent: 'blue', lunar: true, solarTerms: true, holidays: true, weekNumbers: false, weekStart: 0,
  memoSize: 'medium', showDone: true, doneToBottom: false, bullet: 'dot', bulletPicked: false,
  cellGap: 'narrow', lineSpacing: 'normal', showAlarmTime: true, doneTone: 'none', alarmTone: 'chime', skin: 'default',
};

/** 칸 사이 간격(px). styles.css의 --cell-gap으로 간다. */
export const CELL_GAP_PX: Record<CellGap, number> = { narrow: 1, normal: 2, wide: 4 };
/** 메모 줄 높이에 곱하는 값(MEMO_METRICS의 줄 높이 × 이 값, 반올림). */
export const LINE_SPACING_FACTOR: Record<LineSpacing, number> = { tight: 0.9, normal: 1, loose: 1.15 };

/** 강조색. light는 밝은 화면에서, dark는 어두운 화면에서 쓴다. 단추의 글자색이자 오늘 표시의 바탕색이다. */
export const ACCENTS: Record<Accent, { light: string; dark: string; label: string }> = {
  blue: { light: '#2550D0', dark: '#8DAEFF', label: '파랑' },
  pink: { light: '#C2185B', dark: '#FF8FB8', label: '분홍' },
  gold: { light: '#8A6200', dark: '#E8C15A', label: '금색' },
  purple: { light: '#6D3FD4', dark: '#B79DFF', label: '보라' },
  green: { light: '#2E7D32', dark: '#86D98B', label: '연두' },
  orange: { light: '#B4530A', dark: '#FFB067', label: '주황' },
  yellow: { light: '#7A6A00', dark: '#F2DC5D', label: '노랑' },
  sky: { light: '#0B6FA8', dark: '#7CCBF5', label: '하늘' },
};

/** 칸 안 메모 줄의 글자 크기와 줄 높이(px). narrow는 폰 화면, wide는 880px 이상. styles.css의 --memo-size, --memo-line으로 간다. */
export const MEMO_METRICS: Record<MemoSize, { narrow: { size: number; line: number }; wide: { size: number; line: number } }> = {
  small: { narrow: { size: 9, line: 12 }, wide: { size: 12, line: 15 } },
  medium: { narrow: { size: 10, line: 13 }, wide: { size: 13, line: 17 } },
  large: { narrow: { size: 12, line: 16 }, wide: { size: 15, line: 20 } },
};

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback);
const choice = <T extends string | number>(v: unknown, list: readonly T[], fallback: T): T => (list.includes(v as T) ? (v as T) : fallback);

export function parsePrefs(input: unknown): Prefs {
  const raw = isObject(input) ? input : {};
  const d = DEFAULT_PREFS;
  return {
    version: 1,
    theme: choice(raw.theme, ['auto', 'light', 'dark'] as const, d.theme),
    accent: choice(raw.accent, Object.keys(ACCENTS) as Accent[], d.accent),
    lunar: bool(raw.lunar, d.lunar),
    solarTerms: bool(raw.solarTerms, d.solarTerms),
    holidays: bool(raw.holidays, d.holidays),
    weekNumbers: bool(raw.weekNumbers, d.weekNumbers),
    weekStart: choice(raw.weekStart, [0, 1, 2, 3, 4, 5, 6] as const, d.weekStart),
    memoSize: choice(raw.memoSize, ['small', 'medium', 'large'] as const, d.memoSize),
    showDone: bool(raw.showDone, d.showDone),
    doneToBottom: bool(raw.doneToBottom, d.doneToBottom),
    // 줄 머리의 기본은 점이다(2026-11-16). 그 앞에 저장된 설정에는 그때의 기본(없음)이 들어 있으므로, 사용자가 고른 적이 있을 때만 저장된 값을 쓴다.
    bullet: raw.bulletPicked === true ? choice(raw.bullet, ['none', 'number', 'dot'] as const, d.bullet) : d.bullet,
    bulletPicked: raw.bulletPicked === true,
    cellGap: choice(raw.cellGap, ['narrow', 'normal', 'wide'] as const, d.cellGap),
    lineSpacing: choice(raw.lineSpacing, ['tight', 'normal', 'loose'] as const, d.lineSpacing),
    showAlarmTime: bool(raw.showAlarmTime, d.showAlarmTime),
    doneTone: choice(raw.doneTone, ['none', 'short'] as const, d.doneTone),
    alarmTone: choice(raw.alarmTone, ['none', 'chime', 'bell'] as const, d.alarmTone),
    skin: choice(raw.skin, SKIN_IDS, d.skin),
  };
}

export function loadPrefs(store: KeyValueStore): Prefs {
  try {
    const text = store.getItem(PREFS_KEY);
    return parsePrefs(text === null ? null : JSON.parse(text));
  } catch {
    return parsePrefs(null);
  }
}

export function savePrefs(store: KeyValueStore, prefs: Prefs): void {
  store.setItem(PREFS_KEY, JSON.stringify(prefs));
}

/** 달력에 넘길 설정. 웹의 기본 배치(전체 월)에 고른 값만 얹는다. */
export function prefsAppearance(p: Prefs): Appearance {
  return {
    ...WEB_APPEARANCE,
    lunar: p.lunar, solarTerms: p.solarTerms, holidays: p.holidays, weekNumbers: p.weekNumbers, weekStart: p.weekStart,
    showDone: p.showDone, doneToBottom: p.doneToBottom, bullet: p.bullet,
    showAlarmTime: p.showAlarmTime, alarmTone: p.alarmTone, doneTone: p.doneTone,
  };
}

/** 테마의 색 변수(skins.css가 쓴다). --skin-solid는 비치지 않는 칸 색이다. */
export function skinVars(id: SkinId): Record<string, string> {
  const a = applySkin(DEFAULT_APPEARANCE, id);
  return { ...appearanceVars(a), '--skin-solid': `#${a.calendarBg}` };
}

/**
 * 밝기와 강조색과 테마를 문서(html)에 건다. 색은 변수 둘로 주고, 지금 어느 쪽을 쓸지는 styles.css가 정한다.
 * 테마를 쓰면 편집과 설정 화면도 테마의 밝기와 단추 색을 따른다. 첫 화면 전의 밝기는 index.html이 같은 규칙으로 건다.
 */
export function applyPrefs(el: HTMLElement, p: Prefs): void {
  const skin = SKINS.find((s) => s.id === p.skin && s.colors);
  const theme = skin ? (skin.light ? 'light' : 'dark') : p.theme;
  if (theme === 'auto') el.removeAttribute('data-theme');
  else el.dataset.theme = theme;
  const accent = skin?.colors ? { light: `#${skin.colors.titleButton}`, dark: `#${skin.colors.titleButton}` } : ACCENTS[p.accent];
  el.style.setProperty('--accent-light', accent.light);
  el.style.setProperty('--accent-dark', accent.dark);
  if (skin) el.dataset.skin = skin.id;
  else el.removeAttribute('data-skin');
  for (const [name, value] of Object.entries(skinVars(p.skin))) {
    if (skin) el.style.setProperty(name, value);
    else el.style.removeProperty(name);
  }
  el.style.setProperty('--cell-gap', `${CELL_GAP_PX[p.cellGap]}px`);
}
