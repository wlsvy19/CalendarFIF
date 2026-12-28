import { expect, it } from 'vitest';
import { createDragBoxTracker, dragBoxIn } from './dragBox';

const WIN = { x: 100, y: 50, width: 800, height: 600 };

it('바탕화면에서 왼쪽 단추를 누르면 시작을, 떼면 끝을 알린다', () => {
  const track = createDragBoxTracker();
  expect(track('ldown', 10, 20, () => true)).toEqual({ kind: 'down', x: 10, y: 20 });
  expect(track('lup', 90, 80, () => false)).toEqual({ kind: 'up' });
  expect(track('lup', 90, 80, () => true)).toBeNull();
});

it('다른 창에서 누른 것과 오른쪽 단추는 알리지 않는다', () => {
  const track = createDragBoxTracker();
  expect(track('ldown', 10, 20, () => false)).toBeNull();
  expect(track('lup', 10, 20, () => true)).toBeNull();
  let asked = 0;
  for (const b of ['rdown', 'rup'] as const) expect(track(b, 10, 20, () => (asked++, true))).toBeNull();
  expect(asked).toBe(0);
});

it('뗌을 놓친 채 다른 창을 누르면 끝난 것으로 알리고, 바탕화면을 다시 누르면 새로 시작한다', () => {
  const track = createDragBoxTracker();
  track('ldown', 10, 20, () => true);
  expect(track('ldown', 30, 40, () => true)).toEqual({ kind: 'down', x: 30, y: 40 });
  expect(track('ldown', 50, 60, () => false)).toEqual({ kind: 'up' });
  expect(track('lup', 50, 60, () => true)).toBeNull();
});

it('어느 쪽으로 끌어도 창 안의 좌표로 된 네모가 나온다', () => {
  const box = { x: 100, y: 100, width: 200, height: 150 };
  expect(dragBoxIn({ x: 200, y: 150 }, { x: 400, y: 300 }, WIN)).toEqual(box);
  expect(dragBoxIn({ x: 400, y: 300 }, { x: 200, y: 150 }, WIN)).toEqual(box);
  expect(dragBoxIn({ x: 400, y: 150 }, { x: 200, y: 300 }, WIN)).toEqual(box);
});

it('조금 흔들린 누르기에는 상자가 없고, 한 방향으로만 끌어도 상자가 있다', () => {
  expect(dragBoxIn({ x: 200, y: 150 }, { x: 203, y: 147 }, WIN)).toBeNull();
  expect(dragBoxIn({ x: 200, y: 150 }, { x: 260, y: 150 }, WIN)).toEqual({ x: 100, y: 100, width: 60, height: 0 });
});

it('창 밖에서 시작한 끌기는 창과 겹칠 때만 그리고, 창 밖으로 나간 변은 조금 밖에 둔다', () => {
  expect(dragBoxIn({ x: 0, y: 0 }, { x: 90, y: 400 }, WIN)).toBeNull();
  expect(dragBoxIn({ x: 0, y: 0 }, { x: 300, y: 250 }, WIN)).toEqual({ x: -4, y: -4, width: 204, height: 204 });
  expect(dragBoxIn({ x: 500, y: 350 }, { x: 5000, y: 3000 }, WIN)).toEqual({ x: 400, y: 300, width: 404, height: 304 });
});
