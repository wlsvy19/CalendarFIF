import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AlarmRecord, EventMap } from '../core/events';
import type { KeyValueStore } from '../sync/outbox';
import { FIRED_KEY, MISSED_MAX_COUNT, startAlarmClock } from './alarmClock';
import type { EventsView } from './eventsStore';

const mem = (): KeyValueStore & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v); }, removeItem: (k) => { data.delete(k); } };
};
const alarm = (date: string, time: string, text = '약'): AlarmRecord => ({
  type: 'alarm', date, text, done: false, repeat: { freq: 'none' }, time, advance: [0], editedAt: 0, editedBy: 'dev',
});
const at = (d: string, hh: number, mm: number): number => {
  const [y, m, day] = d.split('-').map(Number);
  return new Date(y, m - 1, day, hh, mm).getTime();
};

let items: EventMap;
let listeners: Set<() => void>;
let view: EventsView;
let t: number;
let timers: { fn: () => void; ms: number; id: number }[];
let nextId: number;
const setTimer = (fn: () => void, ms: number): unknown => { nextId += 1; timers.push({ fn, ms, id: nextId }); return nextId; };
const clearTimer = (id: unknown): void => { timers = timers.filter((x) => x.id !== id); };
const fakeDoc = () => {
  const l = new Map<string, () => void>();
  return {
    visibilityState: 'visible' as DocumentVisibilityState,
    addEventListener: (type: string, fn: () => void) => { l.set(type, fn); },
    removeEventListener: (type: string) => { l.delete(type); },
    fire: (type: string) => l.get(type)?.(),
  };
};

beforeEach(() => {
  items = { a1: alarm('2026-11-20', '09:00') };
  listeners = new Set();
  view = { items: () => items, version: () => 0, onChange: (fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; } };
  t = at('2026-11-20', 8, 59);
  timers = [];
  nextId = 0;
});
afterEach(() => { vi.useRealTimers(); });

const start = (storage: KeyValueStore, onRing = vi.fn(), doc = fakeDoc()) => ({
  onRing,
  doc,
  clock: startAlarmClock({ view, storage, now: () => t, onRing, setTimer, clearTimer, doc: doc as unknown as Pick<Document, 'addEventListener' | 'removeEventListener' | 'visibilityState'> }),
});

describe('startAlarmClock', () => {
  it('시각이 되면 울리고 다시 check해도 두 번 울리지 않는다', () => {
    const { clock, onRing } = start(mem());
    expect(onRing).not.toHaveBeenCalled();
    t = at('2026-11-20', 9, 0);
    clock.check();
    clock.check();
    expect(onRing).toHaveBeenCalledTimes(1);
    expect(onRing.mock.calls[0][0][0].key).toBe('a1@2026-11-20@0');
    clock.stop();
  });

  it('10분 넘게 지난 것은 울리지 않는다', () => {
    const { clock, onRing } = start(mem());
    t = at('2026-11-20', 9, 11);
    clock.check();
    expect(onRing).not.toHaveBeenCalled();
    clock.stop();
  });

  it('10분 안에 지난 것은 깨어난 뒤에도 울린다', () => {
    const { clock, onRing } = start(mem());
    t = at('2026-11-20', 9, 8);
    clock.check();
    expect(onRing).toHaveBeenCalledTimes(1);
    clock.stop();
  });

  it('다시 시작해도 저장소에 적힌 것은 울리지 않는다', () => {
    const storage = mem();
    const first = start(storage);
    t = at('2026-11-20', 9, 0);
    first.clock.check();
    first.clock.stop();
    const second = start(storage);
    second.clock.check();
    expect(second.onRing).not.toHaveBeenCalled();
    second.clock.stop();
  });

  it('다른 탭이 저장소에 적은 것은 다시 읽어 거른다', () => {
    const storage = mem();
    const { clock, onRing } = start(storage);
    t = at('2026-11-20', 9, 0);
    storage.setItem(FIRED_KEY, JSON.stringify({ 'a1@2026-11-20@0': t }));
    clock.check();
    expect(onRing).not.toHaveBeenCalled();
    clock.stop();
  });

  it('자료가 바뀌면 다음 타이머를 다시 건다', () => {
    const { clock } = start(mem());
    expect(timers).toHaveLength(1);
    expect(timers[0].ms).toBe(60_000); // 1분 뒤라 최대치
    items = { a1: alarm('2026-11-20', '09:00'), b1: alarm('2026-11-20', '08:59', '이른') };
    t = at('2026-11-20', 8, 58) + 59_000; // 08:58:59
    for (const fn of [...listeners]) fn();
    expect(timers).toHaveLength(1); // 이전 타이머를 지우고 하나만
    expect(timers[0].ms).toBe(1_000); // 08:59까지 1초
    clock.stop();
    expect(timers).toHaveLength(0);
    expect(listeners.size).toBe(0);
  });

  it('보이게 되면 check한다', () => {
    const { clock, onRing, doc } = start(mem());
    t = at('2026-11-20', 9, 5);
    doc.visibilityState = 'hidden';
    doc.fire('visibilitychange');
    expect(onRing).not.toHaveBeenCalled();
    doc.visibilityState = 'visible';
    doc.fire('visibilitychange');
    expect(onRing).toHaveBeenCalledTimes(1);
    clock.stop();
  });

  it('30일 넘은 기록은 지운다', () => {
    const storage = mem();
    storage.setItem(FIRED_KEY, JSON.stringify({ old: t - 31 * 86_400_000, recent: t - 86_400_000 }));
    const { clock } = start(storage);
    clock.check();
    expect(JSON.parse(storage.data.get(FIRED_KEY)!)).toEqual({ recent: t - 86_400_000 });
    clock.stop();
  });

  it('저장소가 던져도 메모리로 기억한다', () => {
    const broken: KeyValueStore = {
      getItem: () => { throw new Error('blocked'); },
      setItem: () => { throw new Error('blocked'); },
      removeItem: () => { throw new Error('blocked'); },
    };
    const { clock, onRing } = start(broken);
    t = at('2026-11-20', 9, 0);
    clock.check();
    clock.check();
    expect(onRing).toHaveBeenCalledTimes(1);
    clock.stop();
  });

  it('울린 알림을 같은 날 늦은 시각으로 고치면 새 시각에 다시 울리고 두 번은 울리지 않는다', () => {
    const { clock, onRing } = start(mem());
    t = at('2026-11-20', 9, 0);
    clock.check();
    expect(onRing).toHaveBeenCalledTimes(1);
    items = { a1: alarm('2026-11-20', '09:30') };
    t = at('2026-11-20', 9, 10);
    clock.check();
    expect(onRing).toHaveBeenCalledTimes(1);
    t = at('2026-11-20', 9, 30);
    clock.check();
    clock.check();
    expect(onRing).toHaveBeenCalledTimes(2);
    clock.stop();
  });

  it('now에 딱 맞는 것은 한 번 울린다', () => {
    const { clock, onRing } = start(mem());
    t = at('2026-11-20', 9, 0);
    clock.check();
    clock.check();
    expect(onRing).toHaveBeenCalledTimes(1);
    clock.stop();
  });

  it('울리는 쪽이 던져도 다음 타이머를 걸고, 다음 알림도 울린다', () => {
    items = { a1: alarm('2026-11-20', '09:00'), b1: alarm('2026-11-20', '09:30', '둘째') };
    const onRing = vi.fn((triggers: { key: string }[]): void => {
      throw new Error(`화면 오류 ${triggers[0].key}`);
    });
    const { clock } = start(mem(), onRing);
    const first = timers[0];
    t = at('2026-11-20', 9, 0);
    expect(() => clock.check()).toThrow('화면 오류');
    expect(onRing).toHaveBeenCalledTimes(1);
    expect(timers).toHaveLength(1);
    expect(timers[0].id).not.toBe(first.id); // 던진 뒤에도 새 타이머를 걸었다(멈추지 않았다)
    const second = timers[0];
    t = at('2026-11-20', 9, 30);
    expect(() => second.fn()).toThrow('화면 오류');
    expect(onRing).toHaveBeenCalledTimes(2);
    expect(onRing.mock.calls[1][0][0].key).toBe('b1@2026-11-20@0');
    expect(timers).toHaveLength(1);
    expect(timers[0].id).not.toBe(second.id);
    clock.stop();
  });

  it('now보다 1분 뒤인 것은 아직 울리지 않고 다음 check에 한 번 울린다', () => {
    const { clock, onRing } = start(mem());
    t = at('2026-11-20', 8, 59);
    clock.check();
    expect(onRing).not.toHaveBeenCalled();
    t = at('2026-11-20', 9, 0);
    clock.check();
    clock.check();
    expect(onRing).toHaveBeenCalledTimes(1);
    clock.stop();
  });
});

describe('놓친 알림(잠든 사이 지나간 것)', () => {
  const SETTLE = 30_000;
  const startPc = (storage: KeyValueStore = mem()) => {
    const onRing = vi.fn();
    const onMissed = vi.fn();
    const doc = fakeDoc() as unknown as Document;
    const clock = startAlarmClock({ view, storage, now: () => t, onRing, onMissed, setTimer, clearTimer, doc });
    /** 그때 깨어나 확인하고, 기다린 뒤 다시 확인한다. */
    const wake = (when: number) => { t = when; clock.check(); t += SETTLE; clock.check(); };
    return { clock, onRing, onMissed, wake, keys: () => onMissed.mock.calls.map((c) => (c[0] as { key: string }[]).map((x) => x.key)) };
  };

  it('깨어나고 30초 뒤에 한 번만 보이고, 울리지는 않는다. 다시 잠들었다 깨거나 앱을 다시 켜도 또 보이지 않는다', () => {
    const storage = mem();
    const pc = startPc(storage);
    t = at('2026-11-20', 11, 0);
    pc.clock.check();
    expect(pc.onMissed).not.toHaveBeenCalled();
    expect(timers.map((x) => x.ms)).toEqual([SETTLE]);
    t += SETTLE;
    pc.clock.check();
    pc.clock.check();
    expect(pc.keys()).toEqual([['a1@2026-11-20@0']]);
    pc.wake(at('2026-11-20', 15, 0));
    pc.clock.stop();
    const again = startPc(storage);
    again.wake(at('2026-11-20', 18, 0));
    expect([pc.onMissed.mock.calls.length, pc.onRing.mock.calls.length, again.onMissed.mock.calls.length, again.onRing.mock.calls.length]).toEqual([1, 0, 0, 0]);
    again.clock.stop();
  });

  it('10분까지는 울리고 그보다 늦은 것만 놓친 알림이다. 둘 다에 나오지 않는다', () => {
    items = { late: alarm('2026-11-20', '09:49'), edge: alarm('2026-11-20', '09:50'), soon: alarm('2026-11-20', '09:55') };
    const pc = startPc();
    pc.wake(at('2026-11-20', 10, 0));
    expect(pc.onRing.mock.calls.flatMap((c) => c[0].map((x: { id: string }) => x.id))).toEqual(['edge', 'soon']);
    expect(pc.keys()).toEqual([['late@2026-11-20@0']]);
    pc.clock.stop();
  });

  it('잠들기 전에 이미 울린 것은 보이지 않는다', () => {
    const pc = startPc();
    t = at('2026-11-20', 9, 0);
    pc.clock.check();
    pc.wake(at('2026-11-20', 12, 0));
    expect([pc.onRing.mock.calls.length, pc.onMissed.mock.calls.length]).toEqual([1, 0]);
    pc.clock.stop();
  });

  it('하루보다 오래된 것은 보이지 않고, 많으면 가장 최근 것만 보인다', () => {
    items = { daily: { ...alarm('2026-11-01', '09:00'), repeat: { freq: 'daily' } } };
    const pc = startPc();
    t = at('2026-11-20', 9, 0);
    pc.clock.check();
    pc.wake(at('2026-11-23', 8, 0)); // 사흘 동안 잠들었다: 21일 것은 버리고 22일 것만
    expect(pc.keys()).toEqual([['daily@2026-11-22@0']]);
    items = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`m${i}`, alarm('2026-11-23', `10:${String(i).padStart(2, '0')}`)]));
    pc.wake(at('2026-11-23', 12, 0));
    expect(pc.keys()[1]).toHaveLength(MISSED_MAX_COUNT);
    expect(pc.keys()[1].at(-1)).toBe('m29@2026-11-23@0');
    pc.wake(at('2026-11-23', 14, 0));
    expect(pc.onMissed).toHaveBeenCalledTimes(2); // 넘쳐서 버린 것도 다시 나오지 않는다
    pc.clock.stop();
  });

  it('기다리는 동안 다른 기기에서 완료하거나 지운 것이 들어오면 보이지 않고, 잠든 사이 만든 것은 보인다', () => {
    const pc = startPc();
    t = at('2026-11-20', 11, 0);
    pc.clock.check();
    items = { a1: { ...alarm('2026-11-20', '09:00'), done: true }, b1: alarm('2026-11-20', '10:00', '폰에서 만든 것') };
    for (const fn of [...listeners]) fn();
    t += SETTLE;
    pc.clock.check();
    expect(pc.keys()).toEqual([['b1@2026-11-20@0']]);
    pc.clock.stop();
  });

  it('깨어 있을 때 지난 시각으로 만든 알림이나, 앱을 켜기 전에 지난 알림은 놓친 알림이 아니다', () => {
    t = at('2026-11-20', 12, 0);
    const pc = startPc(); // 09:00 것은 앱을 켜기 전에 지났다
    items = { ...items, b1: alarm('2026-11-20', '10:00') };
    for (const fn of [...listeners]) fn();
    for (let i = 0; i < 30; i += 1) { t += 60_000; pc.clock.check(); }
    expect([pc.onRing.mock.calls.length, pc.onMissed.mock.calls.length]).toEqual([0, 0]);
    pc.clock.stop();
  });

  it('기다리는 동안 다시 잠들면 두 번의 사이를 합쳐 한 번에 보인다', () => {
    items = { a1: alarm('2026-11-20', '09:00'), b1: alarm('2026-11-20', '13:00') };
    const pc = startPc();
    t = at('2026-11-20', 11, 0);
    pc.clock.check();
    pc.wake(at('2026-11-20', 15, 0));
    expect(pc.keys()).toEqual([['a1@2026-11-20@0', 'b1@2026-11-20@0']]);
    pc.clock.stop();
  });

  it('놓친 알림을 보이는 쪽이 던져도 제때 울릴 것은 울리고 다음 타이머를 건다', () => {
    items = { a1: alarm('2026-11-20', '09:00'), b1: alarm('2026-11-20', '11:01') };
    const pc = startPc();
    pc.onMissed.mockImplementation(() => { throw new Error('창 오류'); });
    t = at('2026-11-20', 11, 0);
    pc.clock.check();
    t = at('2026-11-20', 11, 1);
    expect(() => pc.clock.check()).toThrow('창 오류');
    expect(pc.onRing).toHaveBeenCalledTimes(1);
    expect(timers).toHaveLength(1);
    pc.clock.stop();
  });
});
