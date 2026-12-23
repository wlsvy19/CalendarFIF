// 반복 계산을 "하루씩 세는 느린 방법"과 견준다. 빠른 계산이 윤년, 월말, 해 넘김에서 빠뜨리거나 더하는 날이 없는지 본다.
import { describe, expect, it } from 'vitest';
import {
  ADVANCE_DAYS, alarmTriggers, countdownChips, countdownStatus, eventsByDate, occurrences, parseEventMap, parseEventRecord,
  type AlarmRecord, type CountdownRecord, type RepeatFreq, type RepeatRule,
} from './events';
import { holidayLabel } from './holidays';
import { addDays } from './layout';
import { lunarDate } from './lunar';

const alarm = (date: string, repeat: RepeatRule, over: Partial<AlarmRecord> = {}): AlarmRecord => ({
  type: 'alarm', date, text: '회의', done: false, repeat, time: '09:30', advance: [0], editedAt: 1, editedBy: 'u', ...over,
});
const countdown = (date: string, repeat: RepeatRule, over: Partial<CountdownRecord> = {}): CountdownRecord => ({
  type: 'countdown', date, text: '기념일', done: false, repeat, kind: 'basic', showBottom: true, editedAt: 1, editedBy: 'u', ...over,
});

const dow = (key: string): number => new Date(`${key}T00:00:00Z`).getUTCDay();
/** 그날에 걸리는가(시작하는 날 뒤만 묻는다). */
function falls(freq: RepeatFreq, start: string, d: string): boolean {
  switch (freq) {
    case 'none': return d === start;
    case 'daily': return true;
    case 'workday': return dow(d) !== 0 && dow(d) !== 6 && holidayLabel(d) === '';
    case 'weekly': return dow(d) === dow(start);
    case 'monthly': return d.slice(8) === start.slice(8);
    case 'yearly': return d.slice(5) === start.slice(5);
    case 'lunarYearly': {
      const a = lunarDate(d)!;
      const b = lunarDate(start)!;
      return !a.leap && a.month === b.month && a.day === b.day;
    }
  }
}
function slow(start: string, rule: RepeatRule, from: string, to: string): string[] {
  const out: string[] = [];
  let n = 0;
  for (let d = start; d <= to; d = addDays(d, 1)) {
    if (rule.until && d > rule.until) break;
    if (!falls(rule.freq, start, d)) continue;
    n += 1;
    if (rule.count !== undefined && n > rule.count) break;
    if (d >= from) out.push(d);
  }
  return out;
}

const FREQS: RepeatFreq[] = ['none', 'daily', 'workday', 'weekly', 'monthly', 'yearly', 'lunarYearly'];
// 윤일, 월말(31일, 30일), 평년 2월 말, 해의 끝과 처음, 음력 설날, 윤달이 든 해
const STARTS = ['2024-02-29', '2025-01-31', '2025-02-28', '2025-04-30', '2025-12-31', '2026-01-01', '2026-02-17'];

describe('하루씩 센 것과 같다', () => {
  describe.each(FREQS)('%s', (freq) => {
    it.each(STARTS)('%s부터', (start) => {
      for (const rule of [{ freq }, { freq, until: '2027-03-01' }, { freq, count: 3 }, { freq, count: 5, until: '2026-06-30' }] as RepeatRule[]) {
        for (const [from, to] of [['2024-01-01', '2028-03-01'], ['2026-02-01', '2026-02-28'], ['2027-12-15', '2028-02-29']]) {
          expect(occurrences(alarm(start, rule), from, to)).toEqual(slow(start, rule, from, to));
        }
      }
    });
  });
});

it('2100년은 윤년이 아니다: 2월 29일의 매년 반복은 2096년 다음이 2104년이다', () => {
  expect(occurrences(alarm('2024-02-29', { freq: 'yearly' }), '2092-01-01', '2110-12-31')).toEqual(['2092-02-29', '2096-02-29', '2104-02-29', '2108-02-29']);
  expect(countdownStatus(countdown('2024-02-29', { freq: 'yearly' }), '2096-03-01')?.date).toBe('2104-02-29');
});

it('끝내는 날(until)이 시작보다 앞이면 하루도 없고, 시작과 같으면 하루다', () => {
  for (const freq of FREQS.filter((f) => f !== 'none' && f !== 'workday')) {
    expect(occurrences(alarm('2026-05-06', { freq, until: '2026-05-05' }), '2026-01-01', '2027-12-31')).toEqual([]);
    expect(occurrences(alarm('2026-05-06', { freq, until: '2026-05-06' }), '2026-01-01', '2027-12-31')).toEqual(['2026-05-06']);
  }
});

it('물은 구간이 뒤집혔거나 시작보다 앞이면 비어 있다', () => {
  for (const freq of FREQS) {
    expect(occurrences(alarm('2026-05-06', { freq }), '2026-06-30', '2026-06-01')).toEqual([]);
    expect(occurrences(alarm('2026-05-06', { freq }), '2025-01-01', '2026-05-05')).toEqual([]);
  }
});

describe('미리 알림', () => {
  it.each(ADVANCE_DAYS.map((a) => [a]))('%i일 전 알림이 달과 해를 넘겨 앞의 날에 울린다', (a) => {
    const rec = alarm('2027-01-01', { freq: 'none' }, { advance: [a] });
    const [t, ...rest] = alarmTriggers('x', rec, new Date(2026, 11, 1), new Date(2027, 1, 1));
    expect(rest).toEqual([]);
    expect(t.at).toEqual(new Date(2027, 0, 1 - a, 9, 30));
    expect([t.occurrence, t.key]).toEqual(['2027-01-01', `x@2027-01-01@${a}`]);
  });

  it('반복의 끝난 뒤에는 미리 알림도 없다', () => {
    const rec = alarm('2026-05-04', { freq: 'weekly', count: 2 }, { advance: [0, 1] });
    expect(alarmTriggers('x', rec, new Date(2026, 4, 1), new Date(2026, 5, 30)).map((t) => t.key)).toEqual(['x@2026-05-04@1', 'x@2026-05-04@0', 'x@2026-05-11@1', 'x@2026-05-11@0']);
  });

  it('첫날의 미리 알림은 시작하는 날보다 앞에 울린다', () => {
    const rec = alarm('2026-05-04', { freq: 'daily' }, { advance: [7] });
    expect(alarmTriggers('x', rec, new Date(2026, 3, 1), new Date(2026, 3, 28)).map((t) => t.key)).toEqual(['x@2026-05-04@7']);
  });
});

describe('카운트다운', () => {
  it.each([
    ['2027-12-24', 1], ['2027-12-25', 0], ['2027-12-26', 365], ['2028-02-29', 300], ['2028-12-25', 0],
  ])('%s에 본 매년 12월 25일은 %i일 남았다', (today, days) => {
    expect(countdownStatus(countdown('2020-12-25', { freq: 'yearly' }), today)?.days).toBe(days);
  });

  it('반복 없는 것은 윤일을 끼고도 날 수가 맞다', () => {
    const rec = countdown('2028-03-01', { freq: 'none' });
    expect([countdownStatus(rec, '2028-02-28')?.days, countdownStatus(rec, '2028-02-29')?.days, countdownStatus(rec, '2029-03-01')?.days]).toEqual([2, 1, -365]);
  });

  it('횟수가 끝난 카운트다운은 아래 줄에서 빠진다', () => {
    const items = { a: countdown('2026-01-10', { freq: 'monthly', count: 2 }) };
    expect(countdownChips(items, '2026-02-10').map((c) => [c.date, c.days])).toEqual([['2026-02-10', 0]]);
    expect(countdownChips(items, '2026-02-11')).toEqual([]);
  });

  it('음력 생일의 나이는 음력 해로 센다(양력으로 해를 넘긴 섣달 생일)', () => {
    // 음력 1990년 12월 1일 = 1991-01-16. 다음 해 섣달 초하루는 음력 1991년이다.
    const l = lunarDate('1991-01-16')!;
    expect([l.year, l.month, l.day]).toEqual([1990, 12, 1]);
    const st = countdownStatus(countdown('1991-01-16', { freq: 'lunarYearly' }, { kind: 'birthday' }), '2027-01-01')!;
    const got = lunarDate(st.date)!;
    expect([got.month, got.day, st.age]).toEqual([12, 1, got.year - 1990]);
  });
});

describe('저장된 알림 읽기', () => {
  const good = { type: 'alarm', date: '2026-11-20', text: '회의', time: '09:30' };
  it.each([
    ['없는 날', { ...good, date: '2027-02-29' }], ['없는 달', { ...good, date: '2026-13-01' }], ['0일', { ...good, date: '2026-01-00' }], ['0000년', { ...good, date: '0000-01-01' }],
    ['날짜가 수', { ...good, date: 20261120 }], ['24시', { ...good, time: '24:00' }], ['60분', { ...good, time: '09:60' }], ['한 자리 시', { ...good, time: '9:30' }],
    ['시각 없음', { ...good, time: undefined }], ['빈칸뿐인 글', { ...good, text: ' \n ' }], ['201자', { ...good, text: 'a'.repeat(201) }], ['글이 수', { ...good, text: 1 }],
    ['모르는 종류', { ...good, type: 'memo' }], ['배열', [good]], ['null', null],
  ])('%s은 버린다', (_name, raw) => {
    expect(parseEventRecord(raw)).toBeNull();
  });

  it.each([
    [{ freq: 'daily', until: '2027-02-29' }, { freq: 'daily' }], [{ freq: 'daily', count: 0 }, { freq: 'daily' }], [{ freq: 'daily', count: 1.5 }, { freq: 'daily' }],
    [{ freq: 'daily', count: '3' }, { freq: 'daily' }], [{ freq: 'daily', count: 100000 }, { freq: 'daily' }], [{ freq: 'hourly', count: 3 }, { freq: 'none' }],
    ['daily', { freq: 'none' }], [{ freq: 'weekly', until: '2028-02-29', count: 99999 }, { freq: 'weekly', until: '2028-02-29', count: 99999 }],
  ])('반복 %j는 %j로 읽는다', (raw, want) => {
    expect(parseEventRecord({ ...good, repeat: raw })?.repeat).toEqual(want);
  });

  it('미리 알림은 아는 날만, 겹치지 않게, 오름차순으로, 다섯까지', () => {
    const adv = (advance: unknown) => (parseEventRecord({ ...good, advance }) as AlarmRecord).advance;
    expect(adv([7, 1, 1, 4, '2', 0])).toEqual([0, 1, 7]);
    expect(adv([7, 5, 3, 2, 1, 0])).toEqual([0, 1, 2, 3, 5]);
    for (const bad of [undefined, 'x', [], [4, -1]]) expect(adv(bad)).toEqual([0]);
  });

  it('하나가 깨져도 나머지는 읽고, 다시 읽어도 같다', () => {
    const map = parseEventMap({ ok: good, bad: { ...good, time: 'x' }, 'no-id': good, cd: { type: 'countdown', date: '2026-12-25', text: ' 성탄 ' } });
    expect(Object.keys(map)).toEqual(['ok', 'cd']);
    expect(map.cd.text).toBe('성탄');
    expect(parseEventMap(JSON.parse(JSON.stringify(map)))).toEqual(map);
    for (const bad of [null, [], 'x', 1]) expect(parseEventMap(bad)).toEqual({});
  });
});

it('날짜별 줄은 구간의 날만, 날짜 차례로 준다(달을 넘긴 매일 반복)', () => {
  const map = eventsByDate({ d: alarm('2028-01-01', { freq: 'daily' }) }, '2028-02-27', '2028-03-02');
  expect([...map.keys()]).toEqual(['2028-02-27', '2028-02-28', '2028-02-29', '2028-03-01', '2028-03-02']);
});
