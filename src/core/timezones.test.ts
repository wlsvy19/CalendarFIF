// 날짜 계산이 기기의 시간대와 서머타임에 흔들리지 않는지. 시험 안에서 시간대를 바꿔 가며 돈다(이 PC의 시간대에 기대지 않는다).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { alarmText } from '../push/plan';
import { planNotices } from '../widget/alarms';
import { refreshAt } from '../widget/refresh';
import { buildMonthGrid, splitDateKey, todayKey } from './dates';
import { alarmTriggers, countdownStatus, occurrences, type AlarmRecord, type CountdownRecord } from './events';
import { addDays, buildPage, weekNumber } from './layout';

const alarm = (over: Partial<AlarmRecord> = {}): AlarmRecord => ({
  type: 'alarm', date: '2026-03-01', text: '약', done: false, repeat: { freq: 'daily' }, time: '09:30', advance: [0], editedAt: 1, editedBy: 'u', ...over,
});
const birthday: CountdownRecord = {
  type: 'countdown', date: '1990-03-29', text: '생일', done: false, repeat: { freq: 'yearly' }, kind: 'birthday', showBottom: true, editedAt: 1, editedBy: 'u',
};

const ZONES = ['Asia/Seoul', 'UTC', 'America/New_York', 'Europe/London', 'Australia/Lord_Howe', 'America/St_Johns', 'Pacific/Kiritimati', 'Pacific/Pago_Pago'];

describe.each(ZONES)('%s', (zone) => {
  let before: string | undefined;
  beforeAll(() => {
    before = process.env.TZ;
    process.env.TZ = zone;
  });
  afterAll(() => {
    if (before === undefined) delete process.env.TZ;
    else process.env.TZ = before;
  });

  it('시험이 정말 그 시간대로 돈다', () => {
    // 시간대가 바뀌지 않는 실행기(worker thread)로 옮기면 여기서 알린다.
    const want = new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(Date.UTC(2026, 0, 15, 12));
    const d = new Date(Date.UTC(2026, 0, 15, 12));
    expect(`${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`).toBe(want);
  });

  it('달력 칸은 빠지거나 겹치는 날 없이 이어지고, 두 가지로 만든 쪽이 같다(2025~2028년)', () => {
    for (let y = 2025; y <= 2028; y += 1) {
      for (let m = 1; m <= 12; m += 1) {
        const monthId = `${y}-${String(m).padStart(2, '0')}`;
        const cells = buildMonthGrid(monthId);
        cells.forEach((c, i) => { if (i > 0) expect(c.dateKey).toBe(addDays(cells[i - 1].dateKey, 1)); });
        const page = buildPage({ layout: 'month', maxRows: 6, pastWeeks: 0, weekStart: 0, firstWeek: 'jan1' }, `${monthId}-15`);
        expect(page.rows.flatMap((r) => r.cells)).toEqual(cells);
      }
    }
  });

  it('한 해의 모든 날이 실제 날짜로 읽힌다(서머타임이 바뀌는 날도)', () => {
    for (let d = '2026-01-01'; d <= '2026-12-31'; d = addDays(d, 1)) expect(splitDateKey(d)).toEqual({ monthId: d.slice(0, 7), day: d.slice(8) });
  });

  it('오늘은 그 기기의 자정에 바뀐다', () => {
    for (const [y, m, d, key] of [[2026, 2, 8, '2026-03-08'], [2026, 9, 25, '2026-10-25'], [2026, 11, 31, '2026-12-31'], [2028, 1, 29, '2028-02-29']] as const) {
      expect(todayKey(new Date(y, m, d, 0, 0, 0))).toBe(key);
      expect(todayKey(new Date(y, m, d, 23, 59, 59, 999))).toBe(key);
      expect(todayKey(new Date(y, m, d + 1, 0, 0, 0))).toBe(addDays(key, 1));
    }
  });

  it('매일 알림은 한 해 내내 하루 한 번, 벽시계의 그 시각에 울린다', () => {
    const t = alarmTriggers('a', alarm({ date: '2026-01-01' }), new Date(2026, 0, 1), new Date(2027, 0, 1));
    expect(t).toHaveLength(365);
    expect(new Set(t.map((x) => x.key)).size).toBe(365);
    for (const x of t) expect([todayKey(x.at), x.at.getHours(), x.at.getMinutes()]).toEqual([x.occurrence, 9, 30]);
  });

  it('구간을 1시간씩 이어 붙여도 알림이 빠지거나 두 번 나오지 않는다(서머타임이 바뀌는 달)', () => {
    for (const month of [2, 3, 9, 10]) {
      // 02:30은 서머타임이 시작하는 날에 없거나, 끝나는 날에 두 번 있는 시각이다.
      const rec = alarm({ date: '2026-01-01', time: '02:30', advance: [0, 1] });
      const from = new Date(2026, month, 1).getTime();
      const to = new Date(2026, month + 1, 1).getTime();
      const whole = alarmTriggers('a', rec, new Date(from), new Date(to)).map((x) => x.key);
      const pieces: string[] = [];
      for (let t = from; t < to; t += 3_600_000) pieces.push(...alarmTriggers('a', rec, new Date(t), new Date(Math.min(to, t + 3_600_000))).map((x) => x.key));
      expect(pieces.sort()).toEqual([...whole].sort());
      expect(new Set(whole).size).toBe(whole.length);
    }
  });

  it('반복하는 날, 남은 날 수, 주 번호는 시간대와 상관없이 같다', () => {
    expect(occurrences(alarm({ repeat: { freq: 'weekly' } }), '2026-03-01', '2026-04-05')).toEqual(['2026-03-01', '2026-03-08', '2026-03-15', '2026-03-22', '2026-03-29', '2026-04-05']);
    expect(countdownStatus(birthday, '2026-03-01')).toEqual({ date: '2026-03-29', days: 28, age: 36 });
    expect(countdownStatus(birthday, '2026-03-30')).toEqual({ date: '2027-03-29', days: 364, age: 37 });
    expect(weekNumber('2026-03-29', 0, 'jan1')).toBe(14);
  });

  it('위젯의 알림 예약은 오늘부터 이레, 같은 시각까지다', () => {
    const plan = planNotices({ a: alarm() }, new Date(2026, 2, 5, 9, 30), 'https://example.test');
    expect(plan.map((p) => todayKey(p.at))).toEqual(['2026-03-05', '2026-03-06', '2026-03-07', '2026-03-08', '2026-03-09', '2026-03-10', '2026-03-11']);
  });

  it('위젯은 어느 날이든 자정 5초 뒤에 다시 그려 달라고 한다', () => {
    for (let i = 0; i < 365; i += 1) {
      const next = refreshAt(new Date(2026, 0, 1 + i, 23, 59, 30));
      expect([todayKey(next), next.getSeconds()]).toEqual([addDays('2026-01-01', i + 1), 5]);
    }
  });

  it('푸시의 요일은 그 날짜의 요일이다', () => {
    expect(alarmText({ text: '약', time: '09:00', advance: 1, occurrence: '2026-03-08' }).body).toBe('하루 전 알림 · 3월 8일 (일) 09:00');
    expect(alarmText({ text: '약', time: '09:00', advance: 3, occurrence: '2026-10-25' }).body).toBe('사흘 전 알림 · 10월 25일 (일) 09:00');
  });
});
