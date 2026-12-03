/**
 * PC 앱: 편집 화면이 떠 있을 때 다른 날짜 칸을 두 번 누르면 그 칸을 연다(2026-12-03 사용자: "12월 22일을 더블클릭했어. 그다음 바로
 * 23 일을 더블클릭을 했는데, 약간 좀 빠르게 하니까 두번째꺼가 안열려").
 *
 * 편집 화면이 떠 있는 동안은 달력이 마우스를 받으므로 첫 누름은 편집 화면의 바깥(덮개)에 가서 저장하고 닫는다. 그 뒤 창이 마우스를
 * 바탕화면으로 다시 흘려보내면 두 번째 누름은 바탕화면의 마우스 훅(src/desktop/deskClicks.ts)에 짝 없는 첫 누름으로 가서 열리지 않았다.
 * 그래서 덮개를 누른 뒤 두 번 누르기 시간 동안은 달력이 계속 마우스를 받고(holding), 그 사이 같은 칸을 다시 누르면 연다(press).
 */
export type QuickReopen = {
  /** 편집 화면의 바깥을 눌렀다. key는 그 자리의 날짜 칸(없으면 null), t는 누른 때(ms). */
  pressOutside(key: string | null, t: number): void;
  /** 두 번째 누름을 기다리는 중인지. 그동안은 마우스를 바탕화면으로 흘려보내지 않는다. */
  holding(t: number): boolean;
  /** 편집 화면이 닫힌 뒤의 누름. 앞의 바깥 누름과 같은 칸이고 시간 안이면 그 칸을 돌려준다. 한 번 쓰면 잊는다. */
  press(key: string | null, t: number): string | null;
};

export function createQuickReopen(timeMs: number): QuickReopen {
  let first: { key: string; t: number } | null = null;
  const within = (t: number): boolean => first !== null && t - first.t >= 0 && t - first.t <= timeMs;
  return {
    pressOutside(key, t) {
      first = key === null ? null : { key, t };
    },
    holding: (t) => within(t),
    press(key, t) {
      const hit = within(t) && key !== null && key === first?.key ? key : null;
      first = null;
      return hit;
    },
  };
}

/** 그 자리(창 좌표)의 지금 쪽 날짜 칸. 편집 화면이 떠 있으면 달력이 inert라 elementFromPoint로는 찾지 못해 칸의 자리로 찾는다. */
export function cellKeyAt(root: ParentNode, x: number, y: number): string | null {
  for (const cell of root.querySelectorAll<HTMLElement>('.grid.current .cell')) {
    const r = cell.getBoundingClientRect();
    if (x >= r.left && x < r.right && y >= r.top && y < r.bottom) return cell.dataset.key ?? null;
  }
  return null;
}
