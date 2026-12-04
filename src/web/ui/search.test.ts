// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { hitDateLabel, mountSearch, type SearchProps } from './search';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
  document.documentElement.className = '';
});

function setup(over: Partial<SearchProps> = {}) {
  const root = document.createElement('div');
  document.body.append(root);
  // 처음에는 이번 달만 가졌다가, 모든 달을 받으면 지난해 것이 늘어난다(지어낸 자료).
  let days: [string, string][] = [['2026-12-01', '치과 예약\n장보기']];
  let finish: (ok: boolean) => void = () => {};
  const props: SearchProps = {
    days: () => days,
    events: () => [],
    load: () =>
      new Promise<boolean>((resolve) => {
        finish = (ok) => {
          if (ok) days = [...days, ['2025-05-10', '치과 정기 검진']];
          resolve(ok);
        };
      }),
    today: () => '2026-12-04',
    onPick: vi.fn(),
    onClose: vi.fn(),
    ...over,
  };
  const handle = mountSearch(root, props);
  const input = root.querySelector<HTMLInputElement>('.search-input')!;
  const type = async (text: string) => {
    input.value = text;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await vi.advanceTimersByTimeAsync(200);
  };
  const hits = () => [...root.querySelectorAll<HTMLElement>('.search-hit')];
  const status = () => root.querySelector('.search-status')!.textContent;
  return { root, props, handle, input, type, hits, status, finish: async (ok: boolean) => { finish(ok); await vi.advanceTimersByTimeAsync(0); } };
}

it('열면 검색 칸에 초점이 가고, 모든 메모를 받는 동안은 그렇다고 적는다', () => {
  const { input, status } = setup();
  expect(document.activeElement).toBe(input);
  expect(status()).toBe('메모를 불러오는 중');
});

it('치는 대로 받아 둔 달에서 먼저 찾고, 다 받으면 다시 찾아 지난 메모도 보인다. 찾은 낱말은 칠한다', async () => {
  const { type, hits, status, finish } = setup();
  await type('치과');
  expect(hits().map((h) => h.dataset.key)).toEqual(['2026-12-01']);
  expect(status()).toBe('1건 · 불러오는 중');
  expect(hits()[0].querySelector('mark')?.textContent).toBe('치과');
  expect(hits()[0].querySelector('.search-date')?.textContent).toBe('12월 1일 (화)');
  await finish(true);
  expect(hits().map((h) => h.dataset.key)).toEqual(['2026-12-01', '2025-05-10']);
  expect(status()).toBe('2건');
  expect(hits()[1].querySelector('.search-date')?.textContent).toBe('2025년 5월 10일 (토)');
});

it('받지 못하면 받아 둔 달에서만 찾았다고 적는다. 없으면 없다고 적는다', async () => {
  const { type, status, finish } = setup();
  await finish(false);
  await type('치과');
  expect(status()).toBe('1건 · 받아 둔 달에서만 찾았습니다');
  await type('우체국');
  expect(status()).toBe('찾은 메모가 없습니다 · 받아 둔 달에서만 찾았습니다');
});

it('찾은 줄을 누르면 그 날짜로 onPick, 닫기와 Esc는 onClose', async () => {
  const { root, props, type, hits } = setup();
  await type('장보기');
  hits()[0].click();
  expect(props.onPick).toHaveBeenCalledWith('2026-12-01');
  root.querySelector<HTMLElement>('.sheet')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  expect(props.onClose).toHaveBeenCalledTimes(1);
});

it('한글 조합 중의 Enter로는 찾지 않고, 조합이 끝난 Enter는 기다리지 않고 바로 찾는다', () => {
  const { input, hits } = setup();
  input.value = '치과';
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true }));
  expect(hits().length).toBe(0);
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  expect(hits().length).toBe(1);
});

it('날짜 표시: 올해면 년도를 뺀다', () => {
  expect(hitDateLabel('2026-11-20', '2026-12-04')).toBe('11월 20일 (금)');
  expect(hitDateLabel('2024-02-29', '2026-12-04')).toBe('2024년 2월 29일 (목)');
});
