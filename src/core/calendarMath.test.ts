// 달력의 쪽과 주 번호를 넓은 범위에서 본다.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildMonthGrid, monthIdOf, shiftMonth, splitDateKey } from './dates';
import { addDays, buildPage, pageMonths, startOfWeek, stepPage, weekNumber, type Layout, type PageOptions } from './layout';

const opts = (layout: Layout, over: Partial<PageOptions> = {}): PageOptions => ({ layout, maxRows: 5, pastWeeks: 1, weekStart: 0, firstWeek: 'jan1', ...over });
const DAYS = [0, 1, 2, 3, 4, 5, 6];

// 200년을 훑으므로 시간대를 정해 둔다: 날짜 변경선을 옮긴 곳에는 아예 없던 날이 있다(키리티마티 1994-12-31, 사모아 2011-12-30).
// 여러 시간대에서의 계산은 timezones.test.ts가 요즘 해로 본다.
let zone: string | undefined;
beforeAll(() => {
  zone = process.env.TZ;
  process.env.TZ = 'UTC';
});
afterAll(() => {
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
});

it.each([
  ['1900-02-29', false], ['2000-02-29', true], ['2024-02-29', true], ['2026-02-29', false], ['2100-02-29', false], ['2026-04-31', false], ['2026-12-31', true],
  ['2026-00-10', false], ['2026-10-00', false], ['0099-01-01', true], [' 2026-01-01', false], ['2026-01-01\n', false],
])('%j는 실제 날짜인가: %s', (key, real) => {
  expect(splitDateKey(key) !== null).toBe(real);
});

it.each([[0, '2026-05'], [7, '2026-12'], [8, '2027-01'], [-5, '2025-12'], [-17, '2024-12'], [1200, '2126-05'], [-1200, '1926-05']])('2026-05에서 %i달 옮기면 %s', (n, want) => {
  expect(shiftMonth('2026-05', n)).toBe(want);
  expect(shiftMonth(want, -n)).toBe('2026-05');
});

it('날짜를 더하고 빼면 제자리다. 윤일과 세기를 넘겨도 이어진다', () => {
  expect([addDays('2028-02-28', 1), addDays('2028-02-28', 2), addDays('2027-02-28', 1), addDays('2100-02-28', 1), addDays('1999-12-31', 1)])
    .toEqual(['2028-02-29', '2028-03-01', '2027-03-01', '2100-03-01', '2000-01-01']);
  for (const n of [1, 27, 365, 366, 36524, 36525]) expect(addDays(addDays('2026-08-31', n), -n)).toBe('2026-08-31');
});

it('1900년부터 2100년까지 모든 달의 칸: 그달의 날이 한 번씩, 일요일에 시작하고 이레씩이다', () => {
  for (let y = 1900; y <= 2100; y += 1) {
    for (let m = 0; m < 12; m += 1) {
      const id = monthIdOf(y, m);
      const cells = buildMonthGrid(id);
      const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
      const inside = cells.filter((c) => c.inMonth);
      if (cells.length % 7 !== 0 || cells[0].dow !== 0 || inside.length !== last || inside[0].dateKey !== `${id}-01` || inside[last - 1].dateKey !== `${id}-${last}`) throw new Error(`칸이 틀렸다: ${id}`);
    }
  }
});

describe.each(DAYS)('한 주가 %i요일에 시작할 때', (weekStart) => {
  it('주의 시작은 그 요일이고 엿새 안의 앞날이다', () => {
    for (let i = 0; i < 21; i += 1) {
      const d = addDays('2026-12-20', i);
      const s = startOfWeek(d, weekStart);
      expect(new Date(`${s}T00:00:00Z`).getUTCDay()).toBe(weekStart);
      expect(s <= d && addDays(s, 6) >= d).toBe(true);
    }
  });

  it('전체 월은 그달을 모두 담고 앞뒤로 한 주를 넘게 남기지 않는다', () => {
    for (let m = 0; m < 36; m += 1) {
      const id = shiftMonth('2026-01', m);
      const page = buildPage(opts('month', { weekStart }), `${id}-10`);
      const cells = page.rows.flatMap((r) => r.cells);
      expect(page.weekdays[0]).toBe(weekStart);
      expect(page.rows[0].cells.some((c) => c.inMonth) && page.rows.at(-1)!.cells.some((c) => c.inMonth)).toBe(true);
      expect(cells.filter((c) => c.inMonth)).toHaveLength(new Date(Date.UTC(2026, m + 1, 0)).getUTCDate());
    }
  });

  it('주 번호는 해마다 1에서 시작해 하나씩 는다', () => {
    for (const rule of ['jan1', 'iso'] as const) {
      let row = startOfWeek('2024-01-10', weekStart);
      let prev = weekNumber(row, weekStart, rule);
      for (let i = 0; i < 53 * 6; i += 1) {
        row = addDays(row, 7);
        const n = weekNumber(row, weekStart, rule);
        if (n === 1) expect(prev).toBeGreaterThanOrEqual(52);
        else expect(n).toBe(prev + 1);
        prev = n;
      }
    }
  });
});

it.each([['2020-12-28', 53], ['2021-01-04', 1], ['2024-12-30', 1], ['2026-12-28', 53], ['2027-01-04', 1], ['2032-12-27', 53]])('ISO 주 번호: %s에 시작하는 주는 %i주', (row, n) => {
  expect(weekNumber(row, 1, 'iso')).toBe(n);
});

it.each(['floating', 'month', 'week', 'days'] as Layout[])('%s 배치는 앞으로 넘겼다 뒤로 넘기면 같은 쪽이고, 이어진 쪽에 빠진 날이 없다', (layout) => {
  const o = opts(layout);
  const anchor = layout === 'month' ? '2027-12-01' : '2027-12-30';
  expect(stepPage(o, stepPage(o, anchor, 1), -1)).toBe(anchor);
  const cells = buildPage(o, anchor).rows.flatMap((r) => r.cells);
  const next = buildPage(o, stepPage(o, anchor, 1)).rows.flatMap((r) => r.cells);
  expect(next[0].dateKey <= addDays(cells.at(-1)!.dateKey, 1)).toBe(true);
  expect(new Set(pageMonths(buildPage(o, anchor)))).toEqual(new Set(cells.map((c) => c.monthId)));
});

it('변동 월은 지나간 주가 줄 수보다 많아도 오늘이 든 주를 보인다', () => {
  const page = buildPage(opts('floating', { maxRows: 2, pastWeeks: 9 }), '2026-12-23');
  expect(page.rows).toHaveLength(2);
  expect(page.rows[1].cells.some((c) => c.dateKey === '2026-12-23')).toBe(true);
});
