import type { HoleRect } from '../../desktop/api';

/**
 * PC 앱: 바탕화면에서 끄는 동안 달력 위에 그리는 선택 상자(2026-12-28 사용자). 탐색기가 그리는 상자는 달력 창 밑에 있어 사진 테마에
 * 가린다. 자리는 메인이 창 좌표로 보낸다(src/desktop/dragBox.ts). 마우스는 받지 않는다(desktop.css의 .drag-box).
 */
export function createDragBox(root: HTMLElement): (rect: HoleRect | null) => void {
  let box: HTMLElement | null = null;
  return (rect) => {
    if (!rect) {
      box?.remove();
      box = null;
      return;
    }
    if (!box) {
      box = document.createElement('div');
      box.className = 'drag-box';
      box.setAttribute('aria-hidden', 'true');
      root.append(box);
    }
    box.style.left = `${rect.x}px`;
    box.style.top = `${rect.y}px`;
    box.style.width = `${rect.width}px`;
    box.style.height = `${rect.height}px`;
  };
}
