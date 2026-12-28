/**
 * PC 앱의 테마(설정 → 테마). DesktopCal 3.35의 테마 고르기를 따른 것이고 테마의 모습은 새로 만들었다.
 * 고르면 모양 설정의 색을 바꿔 쓰고, 테마를 쓰기 전의 색은 skinBackup에 두었다가 기본값을 고르면 되돌린다.
 * 모서리, 선, 머리의 바탕, 뒤에 까는 그림은 desktop.css의 [data-skin]에 있다. 테마를 더하려면 두 곳과 SkinId에 더한다.
 */
import { DEFAULT_APPEARANCE, type Appearance, type SkinColors, type SkinId } from './appearance';

export type Skin = { id: SkinId; label: string; note: string; colors: SkinColors | null };

// 색은 바탕화면이 검거나 흴 때 모두 글자 대비가 4.5를 넘게 골랐다(skins.test.ts). 도시는 칸 뒤에 하늘 그림이 한 겹 더 있어 칸을 더 비치게 했다.
export const SKINS: readonly Skin[] = [
  { id: 'default', label: '기본값', note: '내가 고른 색', colors: null },
  {
    id: 'paper', label: '한지', note: '밝은 종이에 먹 글씨',
    colors: {
      calendarInk: '2B2A27', memoInk: '1F1E1C', calendarBg: 'FAF7F0', restBg: 'F8E9E0', todayBorder: 'A8431A', titleButton: '4A463E',
      holidayInk: '8E1C15', lunarInk: '4E4A40', termInk: '155427', transparency: 15, shadow: false,
    },
  },
  {
    id: 'night', label: '밤하늘', note: '짙은 남색에 금색',
    colors: {
      calendarInk: 'F3E9D2', memoInk: 'F5F6FA', calendarBg: '101B36', restBg: '2A1E3F', todayBorder: 'F2C14E', titleButton: 'F2C14E',
      holidayInk: 'FFB0A4', lunarInk: 'BCC8E2', termInk: '8BE3AC', transparency: 20, shadow: false,
    },
  },
  {
    id: 'city', label: '도시', note: '불 켜진 저녁 빌딩',
    colors: {
      calendarInk: 'F1F5F8', memoInk: 'FFFFFF', calendarBg: '17212B', restBg: '301F2B', todayBorder: '4FD8EB', titleButton: '8BE6F3',
      holidayInk: 'FFC4C8', lunarInk: 'C9D5DF', termInk: '93E9BA', transparency: 38, shadow: false,
    },
  },
];

function pickColors(a: Appearance): SkinColors {
  return {
    calendarInk: a.calendarFont.color, memoInk: a.memoFont.color, calendarBg: a.calendarBg, restBg: a.restBg, todayBorder: a.todayBorder,
    titleButton: a.titleButton, holidayInk: a.holidayInk, lunarInk: a.lunarInk, termInk: a.termInk, transparency: a.transparency, shadow: a.shadow,
  };
}

function putColors(a: Appearance, { calendarInk, memoInk, ...rest }: SkinColors): Appearance {
  return { ...a, ...rest, calendarFont: { ...a.calendarFont, color: calendarInk }, memoFont: { ...a.memoFont, color: memoInk } };
}

/** 테마를 건 모양. 지금 쓰는 테마를 다시 고르면 고쳐 쓴 색을 건드리지 않는다. */
export function applySkin(a: Appearance, id: SkinId): Appearance {
  if (id === a.skin) return a;
  const mine = a.skin === 'default' ? pickColors(a) : (a.skinBackup ?? pickColors(DEFAULT_APPEARANCE));
  const colors = SKINS.find((s) => s.id === id)?.colors ?? null;
  return colors ? { ...putColors(a, colors), skin: id, skinBackup: mine } : { ...putColors(a, mine), skin: 'default', skinBackup: null };
}
