// 위젯이 읽고 그리는 자료의 끝 경우: 윤년과 다른 달의 알림 줄, 올리지 못한 편집, 긴 메모의 접기, REST 값, 버전 비교.
import { describe, expect, it } from 'vitest';
import type { AlarmRecord, CountdownRecord } from '../core/events';
import { planNotices, reconcile } from './alarms';
import { decodeValue, parseEventsDocument, parseMonthDocument, parseMonthTimes } from './api';
import { ALARM_MARK, COUNTDOWN_MARK, withEventLines } from './eventLines';
import { ABSENT_DAY_TTL_MS, applyPending, countPending, parsePendingMessage, pendingStateOf, savedBetween, settlePending, type PendingDay, type PendingState } from './pending';
import { capLines, estimateWidth, fitText, memoLines, wrapText } from './text';
import { isNewer } from './update';

const alarm = (over: Partial<AlarmRecord> = {}): AlarmRecord => ({
  type: 'alarm', date: '2028-02-01', text: '약', done: false, repeat: { freq: 'daily' }, time: '09:00', advance: [0], editedAt: 1, editedBy: 'u', ...over,
});
const countdown = (over: Partial<CountdownRecord> = {}): CountdownRecord => ({
  type: 'countdown', date: '2028-02-29', text: '기념일', done: false, repeat: { freq: 'none' }, kind: 'basic', showBottom: true, editedAt: 1, editedBy: 'u', ...over,
});

describe('알림 줄', () => {
  it.each([['2027-02', 28], ['2028-02', 29], ['2028-04', 30], ['2028-12', 31]])('%s의 매일 알림은 %i일 모두에 나온다', (monthId, n) => {
    const month = withEventLines({ monthId, days: {} }, { a: alarm({ date: '2026-01-01' }) });
    expect(Object.keys(month.days)).toHaveLength(n);
    expect(month.days[String(n)].text).toBe(`${ALARM_MARK} 09:00 약`);
  });

  it('쪽 끝에 보이는 다른 달에도 넣고, 그 달만 바뀌어도 새 달을 준다. 받은 것은 바꾸지 않는다', () => {
    const month = { monthId: '2028-01', days: { '31': { text: 'A', color: '' } }, others: { '2028-02': { '29': { text: 'B', color: 'F12424' } }, '2027-12': {} } };
    const copy = structuredClone(month);
    const out = withEventLines(month, { c: countdown() });
    expect(out.days).toBe(month.days);
    expect(out.others!['2028-02']['29']).toEqual({ text: `${COUNTDOWN_MARK} 기념일\nB`, color: 'F12424' });
    expect(out.others!['2027-12']).toEqual({});
    expect(month).toEqual(copy);
  });
});

describe('아이폰 알림 예약', () => {
  it('이름은 날마다 다르고, 두 번째 계획은 더하거나 지울 것이 없다', () => {
    const now = new Date(2028, 1, 26, 8, 0);
    const plan = planNotices({ a: alarm({ advance: [0, 1] }), b: alarm({ time: '21:00' }) }, now, 'https://example.test/');
    expect(new Set(plan.map((p) => p.id)).size).toBe(plan.length);
    expect(plan.every((p, i) => i === 0 || p.at >= plan[i - 1].at)).toBe(true);
    expect(plan[0].openURL).toBe('https://example.test/#2028-02-26');
    expect(reconcile(plan, plan.map((p) => p.id))).toEqual({ remove: [], add: [] });
  });

  it('48개를 넘으면 가까운 것부터 남긴다(iOS는 64개까지만 쥔다)', () => {
    const items = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`a${i}`, alarm({ time: `${String(10 + i)}:00` })]));
    const plan = planNotices(items, new Date(2028, 1, 1), 'https://example.test');
    expect(plan).toHaveLength(48);
    expect(plan.at(-1)!.at).toEqual(new Date(2028, 1, 5, 17, 0));
    expect(planNotices(items, new Date(2028, 1, 1), 'https://example.test', 0)).toEqual([]);
  });
});

describe('올리지 못한 편집', () => {
  const NOW = 10_000_000;
  const e = (day: string, text: string, editedAt: number, color = ''): PendingDay => ({ monthId: '2026-12', day, text, color, editedAt });
  const state = (edits: PendingDay[], age = 0): PendingState => ({ uid: 'u1', savedAt: NOW - age, edits });

  it('웹 화면의 글 → 보관 파일 → 다시 읽기를 거쳐도 같다', () => {
    const edits = [e('24', '줄\n"따옴표" \\ 🎄', 5, 'F12424'), e('25', '', 6)];
    const parsed = parsePendingMessage(JSON.stringify({ v: 1, n: 3, uid: 'u1', edits }))!;
    expect(pendingStateOf(JSON.parse(JSON.stringify({ ...parsed, savedAt: 9 })))).toEqual({ uid: 'u1', savedAt: 9, edits });
  });

  it('얹은 편집의 수와 실제로 얹힌 날이 같다. 서버가 따라잡으면 지운 뒤에도 다시 얹히지 않는다', () => {
    const s = state([e('24', '새', 100), e('25', '묵은', 100), e('26', '없던 날', 100)]);
    const times = { '24': 50, '25': 100 };
    expect(countPending('2026-12', times, s, 'u1', NOW)).toBe(2);
    expect(applyPending('2026-12', { '24': { text: '옛', color: '' }, '25': { text: '서버', color: '' } }, times, s, 'u1', NOW)).toEqual({
      '24': { text: '새', color: '' }, '25': { text: '서버', color: '' }, '26': { text: '없던 날', color: '' },
    });
    const settled = settlePending('2026-12', { '24': 100, '25': 100, '26': 100 }, s, NOW);
    expect(settled.edits).toEqual([]);
    expect(applyPending('2026-12', {}, {}, settled, 'u1', NOW)).toEqual({});
  });

  it('서버에 없는 날의 편집은 꼭 20초까지 둔다', () => {
    const at = (age: number) => settlePending('2026-12', {}, state([e('24', 'A', 1)], age), NOW).edits.length;
    expect([at(ABSENT_DAY_TTL_MS), at(ABSENT_DAY_TTL_MS + 1)]).toEqual([1, 0]);
  });

  it('저장과 올라감이 어떤 차례로 섞여도 저장이 있었는지 가린다', () => {
    // 저장 +1, 올라감 +1. k번 저장하고 그 가운데 u번 올라간 사이를 한 번에 읽었을 때
    for (let had = 0; had <= 3; had += 1) {
      for (let k = 0; k <= 3; k += 1) {
        for (let u = 0; u <= had + k; u += 1) {
          const old = Array.from({ length: had }, (_, i) => e(String(10 + i), 'x', 1));
          const added = Array.from({ length: k }, (_, i) => e(String(20 + i), 'y', 2));
          const after = [...old, ...added].slice(u);
          expect(savedBetween({ edits: old, n: 5 }, { edits: after, n: 5 + k + u })).toBe(k > 0);
        }
      }
    }
  });
});

describe('긴 메모를 접기', () => {
  const TEXTS = ['회의 준비 자료 정리하고 보내기', 'https://example.test/a/very/long/path/without/spaces', '가나다라마바사아자차카타파하', '🎄🎁 성탄 선물 고르기 🎅', 'mixed 한글 and English 단어 123', 'a', '병원 10:30 (2층)'];

  it.each(TEXTS)('%s: 글자를 잃지 않고 폭을 넘지 않는다', (text) => {
    for (const size of [9, 11, 13]) {
      for (let width = size; width <= 160; width += 3) {
        const rows = wrapText(text, size, width);
        expect(rows.join('').replaceAll(' ', '')).toBe(text.replaceAll(' ', ''));
        for (const r of rows) expect(estimateWidth(r, size)).toBeLessThanOrEqual(width + 1e-6);
      }
    }
  });

  it('자른 글은 앞부분이고, 그림 글자를 반으로 자르지 않는다', () => {
    for (const text of TEXTS) {
      for (let w = 0; w <= 80; w += 1) {
        const cut = fitText(text, 10, w);
        expect(text.startsWith(cut)).toBe(true);
        expect(cut).toBe([...cut].join(''));
        expect(/[\uD800-\uDBFF]$/.test(cut)).toBe(false);
      }
    }
  });

  it('보이는 줄과 "+N"을 더하면 언제나 모든 줄이다', () => {
    for (let n = 0; n <= 8; n += 1) {
      for (let max = 0; max <= 9; max += 1) {
        const { shown, more } = capLines(Array.from({ length: n }, (_, i) => i), max);
        expect(shown.length + more).toBe(n);
        expect(shown.length + (more > 0 ? 1 : 0)).toBeLessThanOrEqual(Math.max(1, max));
      }
    }
  });

  it('완료 표시만 있는 줄은 빈 줄로 보고 뺀다', () => {
    expect(memoLines('[+]\n[+]  \n  [+]끝\n할 일')).toEqual([{ text: '끝', done: true }, { text: '할 일', done: false }]);
  });
});

describe('서버의 REST 값', () => {
  it('값의 종류마다 풀고, 모르는 것은 undefined', () => {
    expect(decodeValue({ mapValue: { fields: {
      s: { stringValue: '' }, i: { integerValue: '1766448000000' }, d: { doubleValue: 1.5 }, b: { booleanValue: false }, n: { nullValue: null }, t: { timestampValue: '2026-12-23T00:00:00Z' },
      a: { arrayValue: { values: [{ integerValue: '0' }, { integerValue: '7' }] } }, empty: { arrayValue: {} }, m: { mapValue: {} }, g: { geoPointValue: {} },
    } } })).toEqual({ s: '', i: 1766448000000, d: 1.5, b: false, n: null, t: '2026-12-23T00:00:00Z', a: [0, 7], empty: [], m: {}, g: undefined });
    for (const bad of [null, 'x', [], {}, 3]) expect(decodeValue(bad)).toBeUndefined();
  });

  it('달 문서의 메모와 고친 시각은 저마다 읽는다: 한쪽이 이상해도 다른 쪽을 버리지 않는다', () => {
    const day = (fields: unknown) => ({ mapValue: { fields } });
    const json = { fields: { days: { mapValue: { fields: {
      '24': day({ text: { stringValue: 'A' }, color: { stringValue: '#f12424' }, editedAt: { integerValue: 'x' } }),
      '25': day({ text: { integerValue: '1' }, editedAt: { integerValue: '7' } }), '32': day({ text: { stringValue: 'B' } }),
    } } } } };
    expect(parseMonthDocument(json)).toEqual({ '24': { text: 'A', color: 'F12424' } });
    expect(parseMonthTimes(json)).toEqual({ '25': 7 });
  });

  it.each([[null], [{}], [{ fields: {} }], [{ fields: { items: { stringValue: 'x' } } }], [{ fields: { items: { mapValue: {} } } }]])('알림 문서 %j는 알림이 없다', (json) => {
    expect(parseEventsDocument(json)).toEqual({});
  });
});

it('버전 비교: 옛것에서 새것 차례로 늘어놓으면 뒤의 것만 새것이다(0.9.10이 0.9.9보다 새것이다)', () => {
  const order = ['0.9.0 (2026-11-16)', '0.9.9 (2026-11-17)', '0.9.10 (2026-11-17)', '0.9.10 (2026-11-18)', '0.10.0 (2026-01-01)', '1.0.0'];
  order.forEach((a, i) => order.forEach((b, j) => expect([a, b, isNewer(a, b)]).toEqual([a, b, i > j])));
  for (const bad of [undefined, '', '0.9', 'v0.9.1', '0.9.1-beta']) expect([isNewer(bad, '0.0.1'), isNewer('9.9.9', bad)]).toEqual([false, false]);
});
