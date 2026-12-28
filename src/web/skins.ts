/**
 * PC 앱과 웹앱의 테마(설정의 테마). DesktopCal 3.35의 테마 고르기를 따른 것이고 테마의 모습은 새로 만들었다.
 * 고르면 모양 설정의 색을 바꿔 쓰고, 테마를 쓰기 전의 색은 skinBackup에 두었다가 기본값을 고르면 되돌린다.
 * 모서리, 선, 하늘, 뒤에 까는 그림은 skins.css의 [data-skin]에 있다. 테마를 더하려면 두 곳과 SKIN_IDS에 더한다(밝은 테마는 index.html에도).
 * 설정에서는 카테고리로 나눠 보인다(SKIN_CATS, ui/skinCats.ts).
 * 웹앱은 색을 저장하지 않고 고른 테마의 ID만 저장한다(prefs.ts의 skin).
 */
import { DEFAULT_APPEARANCE, type Appearance, type SkinColors, type SkinId } from './appearance';

export type Skin = { id: SkinId; label: string; note: string; colors: SkinColors | null; /** 밝은 바탕에 어두운 글씨 */ light?: boolean };

// 색은 바탕화면이 검거나 흴 때 모두 글자 대비가 4.5를 넘게 골랐다(skins.test.ts). 그림이 있는 테마는 칸 뒤에 하늘이 한 겹 더 있어 칸을 더 비치게 했다.
export const SKINS: readonly Skin[] = [
  { id: 'default', label: '기본값', note: '내가 고른 색', colors: null },
  {
    id: 'paper', label: '한지', note: '밝은 종이에 먹 글씨', light: true,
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
    id: 'city', label: '도시 2D', note: '불 켜진 저녁 빌딩',
    colors: {
      calendarInk: 'F1F5F8', memoInk: 'FFFFFF', calendarBg: '17212B', restBg: '301F2B', todayBorder: '4FD8EB', titleButton: '8BE6F3',
      holidayInk: 'FFC4C8', lunarInk: 'C9D5DF', termInk: '93E9BA', transparency: 38, shadow: false,
    },
  },
  {
    id: 'city3d', label: '도시 3D', note: '위에서 본 입체 도시',
    colors: {
      calendarInk: 'F5F2FA', memoInk: 'FFFFFF', calendarBg: '19162E', restBg: '33172E', todayBorder: 'FFC46B', titleButton: 'FFD596',
      holidayInk: 'FFCACB', lunarInk: 'D6D3E8', termInk: 'A0F0C4', transparency: 38, shadow: false,
    },
  },
  {
    id: 'skyline', label: '도시 야경', note: '빛나는 고층 도시 사진',
    colors: {
      calendarInk: 'F2F6FF', memoInk: 'FFFFFF', calendarBg: '090D1E', restBg: '220E20', todayBorder: 'FFB861', titleButton: 'B9D2FF',
      holidayInk: 'FFC9CD', lunarInk: 'D9E0F4', termInk: 'A6F3CF', transparency: 44, shadow: false,
    },
  },
  {
    id: 'window', label: '창가의 남자', note: '밤 도시를 내려다보는 뒷모습',
    colors: {
      calendarInk: 'FBF5EA', memoInk: 'FFFFFF', calendarBg: '0E0F14', restBg: '26121A', todayBorder: 'FFC069', titleButton: 'FFD9A0',
      holidayInk: 'FFC9C4', lunarInk: 'E0DDD6', termInk: 'AEF2C4', transparency: 48, shadow: false,
    },
  },
  {
    id: 'cyber', label: '사이버펑크', note: '비에 젖은 네온 거리',
    colors: {
      calendarInk: 'EAF7FF', memoInk: 'FFFFFF', calendarBg: '0D0A1C', restBg: '240B24', todayBorder: 'FFE94A', titleButton: '86F1FB',
      holidayInk: 'FFC6E1', lunarInk: 'DAD7F2', termInk: '92F7D3', transparency: 44, shadow: false,
    },
  },
  {
    id: 'sea', label: '바다', note: '한낮의 파도와 돛단배', light: true,
    colors: {
      calendarInk: '10293A', memoInk: '0C2130', calendarBg: 'F3FAFC', restBg: 'FDEFEA', todayBorder: 'BE3517', titleButton: '0A4E69',
      holidayInk: '951024', lunarInk: '274A5D', termInk: '0A4D2C', transparency: 28, shadow: false,
    },
  },
  {
    id: 'wave', label: '파도', note: '하늘에서 본 에메랄드 파도',
    colors: {
      calendarInk: 'EAFBFF', memoInk: 'FFFFFF', calendarBg: '04202A', restBg: '241826', todayBorder: 'FFD166', titleButton: '8FE9F2',
      holidayInk: 'FFC9CC', lunarInk: 'CFE6EC', termInk: 'A6F5C8', transparency: 44, shadow: false,
    },
  },
  {
    id: 'dusk', label: '노을 바다', note: '분홍빛으로 저무는 바다',
    colors: {
      calendarInk: 'F6F1FF', memoInk: 'FFFFFF', calendarBg: '14142E', restBg: '2E1228', todayBorder: 'FFC27A', titleButton: 'FFC9D6',
      holidayInk: 'FFC8D2', lunarInk: 'DAD9F0', termInk: 'A8F2CF', transparency: 44, shadow: false,
    },
  },
  {
    id: 'reef', label: '바닷속', note: '산호와 물고기 떼',
    colors: {
      calendarInk: 'EAFAFF', memoInk: 'FFFFFF', calendarBg: '03202E', restBg: '28182A', todayBorder: 'FFB35C', titleButton: '8FE6F0',
      holidayInk: 'FFC9CB', lunarInk: 'CDE5EE', termInk: 'A4F4CA', transparency: 44, shadow: false,
    },
  },
  {
    id: 'forest', label: '숲', note: '안개 낀 아침 전나무',
    colors: {
      calendarInk: 'EFF6EC', memoInk: 'FFFFFF', calendarBg: '10241C', restBg: '2B201D', todayBorder: 'BDE86C', titleButton: 'CDEE96',
      holidayInk: 'FFCFC6', lunarInk: 'D0DED2', termInk: 'A9F0BC', transparency: 32, shadow: false,
    },
  },
  {
    id: 'mist', label: '안개 숲', note: '안개에 잠긴 전나무 숲',
    colors: {
      calendarInk: 'F1F5EE', memoInk: 'FFFFFF', calendarBg: '101814', restBg: '261A18', todayBorder: 'D7E3A0', titleButton: 'CFE0D2',
      holidayInk: 'FFCDC6', lunarInk: 'D5DED6', termInk: 'AEEFBE', transparency: 44, shadow: false,
    },
  },
  {
    id: 'lake', label: '산속 호수', note: '옥빛 호수에 비친 산',
    colors: {
      calendarInk: 'EEF7FF', memoInk: 'FFFFFF', calendarBg: '0A1C2C', restBg: '271827', todayBorder: 'FFD27A', titleButton: 'A8DCF5',
      holidayInk: 'FFC9CC', lunarInk: 'D2E2EE', termInk: 'A8F3C6', transparency: 44, shadow: false,
    },
  },
  {
    id: 'alps', label: '설산', note: '해 뜨기 전 푸른 설산',
    colors: {
      calendarInk: 'F0F4FF', memoInk: 'FFFFFF', calendarBg: '0F1836', restBg: '2A163A', todayBorder: 'FFD0A0', titleButton: 'C3D2FF',
      holidayInk: 'FFCAD6', lunarInk: 'D8DFF5', termInk: 'A8F1D0', transparency: 44, shadow: false,
    },
  },
  {
    id: 'cloudsea', label: '구름바다', note: '구름 위로 솟은 산봉우리',
    colors: {
      calendarInk: 'F4F3FF', memoInk: 'FFFFFF', calendarBg: '141430', restBg: '2C1430', todayBorder: 'FFC58A', titleButton: 'FFD0B0',
      holidayInk: 'FFC9D0', lunarInk: 'DBDDF0', termInk: 'AAF2D0', transparency: 48, shadow: false,
    },
  },
  {
    id: 'peak', label: '붉은 봉우리', note: '붉게 물든 바위산',
    colors: {
      calendarInk: 'FFF2F6', memoInk: 'FFFFFF', calendarBg: '1E1430', restBg: '381430', todayBorder: 'FFB38A', titleButton: 'FFD0D8',
      holidayInk: 'FFCBD2', lunarInk: 'E6DAEA', termInk: 'B2F3D0', transparency: 48, shadow: false,
    },
  },
  {
    id: 'canyon', label: '대협곡', note: '끝없이 이어지는 협곡',
    colors: {
      calendarInk: 'FFF6E8', memoInk: 'FFFFFF', calendarBg: '1C130B', restBg: '331410', todayBorder: 'FFC65C', titleButton: 'FFD9A0',
      holidayInk: 'FFD0C4', lunarInk: 'EADFCF', termInk: 'BDF2B4', transparency: 48, shadow: false,
    },
  },
  {
    id: 'fjord', label: '피오르', note: '절벽 끝에서 내려다본 협만',
    colors: {
      calendarInk: 'ECF7FF', memoInk: 'FFFFFF', calendarBg: '081A28', restBg: '26171F', todayBorder: 'FFD27A', titleButton: '9FDDF5',
      holidayInk: 'FFC9CC', lunarInk: 'D0E2EC', termInk: 'A8F3C8', transparency: 48, shadow: false,
    },
  },
  {
    id: 'falls', label: '큰 폭포', note: '옥빛 못으로 쏟아지는 물줄기',
    colors: {
      calendarInk: 'EAFBF8', memoInk: 'FFFFFF', calendarBg: '07201F', restBg: '26191E', todayBorder: 'FFD166', titleButton: '98EBDD',
      holidayInk: 'FFCACB', lunarInk: 'CFE6E2', termInk: 'ADF5C6', transparency: 48, shadow: false,
    },
  },
  {
    id: 'space', label: '우주', note: '별과 고리 행성',
    colors: {
      calendarInk: 'F0ECFB', memoInk: 'FFFFFF', calendarBg: '15122B', restBg: '2C1530', todayBorder: 'C9A9FF', titleButton: 'D6C1FF',
      holidayInk: 'FFC2CE', lunarInk: 'CECCE8', termInk: '9BEDC7', transparency: 36, shadow: false,
    },
  },
  {
    id: 'galaxy', label: '은하수', note: '산 위로 솟은 은하수',
    colors: {
      calendarInk: 'F1F1FF', memoInk: 'FFFFFF', calendarBg: '0A0E22', restBg: '260F24', todayBorder: 'FFC58A', titleButton: 'C9D4FF',
      holidayInk: 'FFC8CE', lunarInk: 'D8DCF2', termInk: 'A6F2CE', transparency: 44, shadow: false,
    },
  },
  {
    id: 'aurora', label: '오로라', note: '침엽수 위의 초록 오로라',
    colors: {
      calendarInk: 'EFFBF5', memoInk: 'FFFFFF', calendarBg: '0C1420', restBg: '271026', todayBorder: '8CF5B8', titleButton: 'A9F2C9',
      holidayInk: 'FFC9D6', lunarInk: 'D5E4E0', termInk: 'A9F5CB', transparency: 44, shadow: false,
    },
  },
  {
    id: 'nebula', label: '성운', note: '푸른빛과 주황빛 성운',
    colors: {
      calendarInk: 'EEF6FF', memoInk: 'FFFFFF', calendarBg: '0A0F1F', restBg: '28111C', todayBorder: '7CE3F2', titleButton: '9FE3F5',
      holidayInk: 'FFC8CA', lunarInk: 'D5DFEE', termInk: 'A6F3CB', transparency: 44, shadow: false,
    },
  },
  {
    id: 'clouds', label: '노을 구름', note: '보랏빛 구름과 분홍 하늘',
    colors: {
      calendarInk: 'FBF1FF', memoInk: 'FFFFFF', calendarBg: '1A1334', restBg: '35132D', todayBorder: 'FFD0A0', titleButton: 'FFC7DA',
      holidayInk: 'FFCBD5', lunarInk: 'E0D9F2', termInk: 'AFF3D2', transparency: 42, shadow: false,
    },
  },
  {
    id: 'blossom', label: '벚꽃', note: '활짝 핀 분홍 벚꽃', light: true,
    colors: {
      calendarInk: '3A1F2B', memoInk: '2A1520', calendarBg: 'FFF8FA', restBg: 'FFECF1', todayBorder: 'B8285A', titleButton: '7E2446',
      holidayInk: '8F0A28', lunarInk: '5A3645', termInk: '0E4727', transparency: 32, shadow: false,
    },
  },
  {
    id: 'beach', label: '여름 해변', note: '아침 햇살이 드는 모래밭', light: true,
    colors: {
      calendarInk: '12303A', memoInk: '0C242C', calendarBg: 'F6FBFB', restBg: 'FFF1EA', todayBorder: 'B8431A', titleButton: '0A4E5C',
      holidayInk: '951024', lunarInk: '2C4852', termInk: '0A4D2C', transparency: 34, shadow: false,
    },
  },
  {
    id: 'maple', label: '단풍', note: '붉게 물든 숲길',
    colors: {
      calendarInk: 'FFF4EA', memoInk: 'FFFFFF', calendarBg: '1C0F0C', restBg: '33100F', todayBorder: 'FFC04D', titleButton: 'FFCF9A',
      holidayInk: 'FFD2C8', lunarInk: 'EBD9CE', termInk: 'B6F2B4', transparency: 44, shadow: false,
    },
  },
  {
    id: 'snow', label: '겨울 숲', note: '눈 내린 고요한 숲',
    colors: {
      calendarInk: 'EFF8FB', memoInk: 'FFFFFF', calendarBg: '0C1C24', restBg: '281A22', todayBorder: '9FE6F5', titleButton: 'B9E2EE',
      holidayInk: 'FFCACF', lunarInk: 'D2E1E7', termInk: 'A8F0C8', transparency: 44, shadow: false,
    },
  },
];

/** 설정에서 테마를 나눠 보이는 카테고리. 모든 테마가 한 번씩, SKINS의 차례대로 들어간다. */
export const SKIN_CATS: readonly { label: string; ids: readonly SkinId[] }[] = [
  { label: '기본', ids: ['default', 'paper', 'night'] },
  { label: '도시', ids: ['city', 'city3d', 'skyline', 'window', 'cyber'] },
  { label: '바다', ids: ['sea', 'wave', 'dusk', 'reef'] },
  { label: '숲과 산', ids: ['forest', 'mist', 'lake', 'alps'] },
  { label: '대자연', ids: ['cloudsea', 'peak', 'canyon', 'fjord', 'falls'] },
  { label: '하늘과 우주', ids: ['space', 'galaxy', 'aurora', 'nebula', 'clouds'] },
  { label: '계절', ids: ['blossom', 'beach', 'maple', 'snow'] },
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
