/**
 * 바탕화면에서 끌 때의 선택 상자를 달력 위에도 그린다(2026-12-28 사용자: "pc에서 바탕화면에서 드래그 하면 그 영역이 안보이네").
 *
 * 선택 상자는 탐색기가 바탕화면에 그리고, 달력 창은 그 위에 있다. 달력이 비칠 때는 밑의 상자가 보였지만 사진 테마는 뒤를 꽉 채워
 * 가린다. 그래서 바탕화면에서 왼쪽 단추를 눌러 끄는 동안 달력도 같은 자리에 같은 네모를 자기 위에 그린다. 고르는 일은 전처럼
 * 바탕화면이 한다.
 *
 * 누름과 뗌은 마우스 훅(mouseHook.ts)이 알리고, 끄는 동안의 자리는 메인이 커서를 읽는다(window.ts의 startDragBox).
 */
import type { HoleRect, Point } from './api';
import type { Rect } from './bounds';
import type { DeskButton } from './deskClicks';

export type DragBoxEvent = { kind: 'down'; x: number; y: number } | { kind: 'up' };

/** 왼쪽 단추 사건에서 끌기의 시작과 끝을 가린다. onDesk는 누른 자리의 맨 위 창이 바탕화면인지. 바탕화면에서 누르지 않은 것은 알리지 않는다. */
export function createDragBoxTracker() {
  let held = false;
  return (button: DeskButton, x: number, y: number, onDesk: () => boolean): DragBoxEvent | null => {
    if (button === 'ldown') {
      const was = held;
      held = onDesk();
      return held ? { kind: 'down', x, y } : was ? { kind: 'up' } : null;
    }
    if (button !== 'lup' || !held) return null;
    held = false;
    return { kind: 'up' };
  };
}

/** 이만큼(DIP) 움직이기 전에는 끌기가 아니라 누르기다. Windows의 끌기 거리(4)와 같다. */
const DRAG_START = 4;
/** 창 밖으로 나간 변은 이만큼 더 밖에 둔다. 창의 가장자리에 상자의 테두리가 보이지 않게 한다. */
const OUTSIDE = 4;

/** 누른 자리와 지금 자리(화면 좌표)로 만든 상자를 창 안의 좌표로. 아직 끌기가 아니거나 창과 겹치지 않으면 null. */
export function dragBoxIn(start: Point, now: Point, win: Rect): HoleRect | null {
  if (Math.abs(now.x - start.x) < DRAG_START && Math.abs(now.y - start.y) < DRAG_START) return null;
  const left = Math.min(start.x, now.x) - win.x;
  const top = Math.min(start.y, now.y) - win.y;
  const right = Math.max(start.x, now.x) - win.x;
  const bottom = Math.max(start.y, now.y) - win.y;
  if (right <= 0 || bottom <= 0 || left >= win.width || top >= win.height) return null;
  const x = Math.round(Math.max(left, -OUTSIDE));
  const y = Math.round(Math.max(top, -OUTSIDE));
  return { x, y, width: Math.round(Math.min(right, win.width + OUTSIDE)) - x, height: Math.round(Math.min(bottom, win.height + OUTSIDE)) - y };
}
