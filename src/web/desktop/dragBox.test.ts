import { expect, it } from 'vitest';
import { createDragBox } from './dragBox';

it('받은 자리에 상자 하나를 그려 옮기고, null이면 없앤다', () => {
  const root = document.createElement('div');
  const show = createDragBox(root);
  show(null);
  expect(root.children).toHaveLength(0);
  show({ x: 10, y: 20, width: 30, height: 40 });
  show({ x: 12, y: 20, width: 80, height: 90 });
  const boxes = root.querySelectorAll<HTMLElement>('.drag-box');
  expect(boxes).toHaveLength(1);
  const { left, top, width, height } = boxes[0].style;
  expect([left, top, width, height]).toEqual(['12px', '20px', '80px', '90px']);
  show(null);
  expect(root.children).toHaveLength(0);
  show({ x: 1, y: 2, width: 3, height: 4 });
  expect(root.querySelectorAll('.drag-box')).toHaveLength(1);
});
