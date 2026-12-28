// 이 기기에 저장하는 것들(울린 알림, 설정, 적어 둔 달)이 깨졌거나 막혔을 때, 그리고 알림 시계가 여러 알림을 다룰 때.
import { describe, expect, it, vi } from 'vitest';
import type { AlarmRecord, AlarmTrigger, EventMap } from '../core/events';
import { MemoryStorage, rec } from '../sync/testing';
import { FIRED_KEY, startAlarmClock } from './alarmClock';
import { startAutoFlush } from './autoFlush';
import type { EventsView } from './eventsStore';
import { SEED_MONTHS, readSeed, writeSeed } from './monthSeed';
import { DEFAULT_PREFS, PREFS_KEY, loadPrefs, parsePrefs, savePrefs, type Prefs } from './prefs';
import { hashFor, parseHash } from './router';

const MIN = 60_000;
const START = new Date(2026, 11, 24, 8, 0).getTime();
const alarm = (over: Partial<AlarmRecord> = {}): AlarmRecord => ({
  type: 'alarm', date: '2026-12-24', text: '약', done: false, repeat: { freq: 'none' }, time: '09:00', advance: [0], editedAt: 1, editedBy: 'u', ...over,
});

/** 시계를 돌리는 틀: 걸린 타이머를 시간 차례로 터뜨린다. */
function rig(items: EventMap, storage = new MemoryStorage(), start = START) {
  const s = { now: start, timer: null as { fn: () => void; at: number } | null, rung: [] as { key: string; at: number }[], waits: [] as number[] };
  let changed = (): void => undefined;
  const view = { items: () => items, onChange: (fn: () => void) => { changed = fn; return () => { changed = () => undefined; }; } } as unknown as EventsView;
  const clock = startAlarmClock({
    view, storage, now: () => s.now,
    onRing: (ts: AlarmTrigger[]) => ts.forEach((t) => s.rung.push({ key: t.key, at: s.now })),
    setTimer: (fn, ms) => { s.waits.push(ms); s.timer = { fn, at: s.now + ms }; return s.timer; },
    clearTimer: () => { s.timer = null; },
    doc: { visibilityState: 'visible', addEventListener: () => undefined, removeEventListener: () => undefined },
  });
  return { s, clock, storage, change: () => changed(), runTo: (t: number) => { while (s.timer && s.timer.at <= t) { s.now = s.timer.at; s.timer.fn(); } s.now = t; } };
}

describe('알림 시계', () => {
  it('하루를 돌리면 모든 알림이 제시각에 한 번씩 울린다(같은 시각의 둘, 자정, 미리 알림도)', () => {
    const r = rig({ a: alarm(), b: alarm({ text: '같은 때' }), c: alarm({ date: '2026-12-25', time: '00:00' }), d: alarm({ date: '2026-12-27', time: '10:15', advance: [1, 2, 3] }) });
    r.runTo(START + 26 * 60 * MIN);
    const at = (d: number, h: number, m: number) => new Date(2026, 11, d, h, m).getTime();
    expect(r.s.rung.map((x) => `${x.key}|${x.at}`).sort()).toEqual([
      `a@2026-12-24@0|${at(24, 9, 0)}`, `b@2026-12-24@0|${at(24, 9, 0)}`, `c@2026-12-25@0|${at(25, 0, 0)}`, `d@2026-12-27@3|${at(24, 10, 15)}`,
    ].sort());
    expect(Math.min(...r.s.waits)).toBeGreaterThan(0);
    expect(Math.max(...r.s.waits)).toBeLessThanOrEqual(MIN);
  });

  it.each(['{깨짐', 'null', '[]', '"x"', '{"a@2026-12-24@0":"어제"}'])('울린 기록이 %s여도 울리고, 그 뒤로는 제대로 적는다', (raw) => {
    const storage = new MemoryStorage();
    storage.setItem(FIRED_KEY, raw);
    const r = rig({ a: alarm() }, storage);
    r.runTo(START + 61 * MIN);
    expect(r.s.rung).toHaveLength(1);
    expect(JSON.parse(storage.getItem(FIRED_KEY)!)).toEqual({ 'a@2026-12-24@0': START + 60 * MIN });
    expect(rig({ a: alarm() }, storage, START + 62 * MIN).s.rung).toEqual([]);
  });

  it('멈춘 뒤에는 자료가 바뀌거나 확인해도 울리지 않고, 걸린 타이머도 없다', () => {
    const r = rig({ a: alarm() });
    r.clock.stop();
    r.s.now = START + 60 * MIN;
    r.change();
    r.clock.check();
    expect([r.s.rung, r.s.timer]).toEqual([[], null]);
  });

  it('완료한 알림은 울리지 않는다', () => {
    const r = rig({ a: alarm({ done: true }) });
    r.runTo(START + 70 * MIN);
    expect(r.s.rung).toEqual([]);
  });
});

it('다시 올리기는 올릴 것이 있을 때만 돌고, 멈추면 어떤 일에도 돌지 않는다', () => {
  vi.useFakeTimers();
  try {
    let pending = 0;
    const flush = vi.fn(async () => undefined);
    const target = new EventTarget();
    const doc = { visibilityState: 'hidden' };
    const stop = startAutoFlush({ flush, status: () => ({ state: pending ? 'waiting' : 'synced', pending }) as never }, target, doc, 1000);
    expect(flush).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(5000);
    target.dispatchEvent(new Event('visibilitychange')); // 가려질 때는 아니다
    expect(flush).toHaveBeenCalledTimes(1);
    pending = 1;
    vi.advanceTimersByTime(2000);
    expect(flush).toHaveBeenCalledTimes(3);
    stop();
    doc.visibilityState = 'visible';
    target.dispatchEvent(new Event('online'));
    target.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersByTime(5000);
    expect(flush).toHaveBeenCalledTimes(3);
  } finally {
    vi.useRealTimers();
  }
});

describe('설정', () => {
  it.each(['', '{', 'null', '[]', '3', '{"theme":3,"accent":"red","weekStart":7,"memoSize":null,"lunar":"no"}'])('저장된 글이 %j여도 기본값으로 뜬다', (raw) => {
    const store = new MemoryStorage();
    store.setItem(PREFS_KEY, raw);
    expect(loadPrefs(store)).toEqual(DEFAULT_PREFS);
  });

  it('저장소가 막혀 있어도 기본값으로 뜬다', () => {
    const blocked = { getItem: () => { throw new Error('막힘'); }, setItem: () => undefined, removeItem: () => undefined };
    expect(loadPrefs(blocked)).toEqual(DEFAULT_PREFS);
  });

  it('고른 값은 저장하고 다시 읽어도 같다. 모르는 칸은 버린다', () => {
    const picked: Prefs = {
      version: 1, theme: 'dark', accent: 'sky', lunar: false, solarTerms: false, holidays: false, weekNumbers: true, weekStart: 6, memoSize: 'large', showDone: false, doneToBottom: true,
      bullet: 'none', bulletPicked: true, cellGap: 'wide', lineSpacing: 'loose', showAlarmTime: false, doneTone: 'short', alarmTone: 'none', skin: 'forest',
    };
    const store = new MemoryStorage();
    savePrefs(store, picked);
    expect(loadPrefs(store)).toEqual(picked);
    expect(parsePrefs({ ...picked, next: 1 })).toEqual(picked);
    for (const key of Object.keys(DEFAULT_PREFS) as (keyof Prefs)[]) expect(picked[key] === DEFAULT_PREFS[key]).toBe(key === 'version'); // 모든 칸을 본다
  });
});

describe('적어 둔 달', () => {
  it('다시 본 달은 지우는 차례에서 뒤로 간다. 계정마다 따로 센다', () => {
    const store = new MemoryStorage();
    const id = (i: number) => `2026-${String(i).padStart(2, '0')}`;
    for (let i = 1; i <= SEED_MONTHS; i += 1) writeSeed(store, 'u1', id(i), { days: { '01': rec(`${i}`) } });
    writeSeed(store, 'u1', id(1), { days: { '01': rec('다시') } });
    writeSeed(store, 'u2', id(1), null);
    writeSeed(store, 'u1', id(SEED_MONTHS + 1), null);
    expect(readSeed(store, 'u1', id(1))!.days['01'].text).toBe('다시');
    expect([readSeed(store, 'u1', id(2)), readSeed(store, 'u1', id(3))?.days['01'].text, readSeed(store, 'u2', id(1))]).toEqual([undefined, '3', null]);
  });

  it('틀린 날만 버리고 나머지는 그린다', () => {
    const store = new MemoryStorage();
    store.setItem('calfif.monthSeed.u1.2026-12', JSON.stringify({ days: { '24': rec('A'), '25': { text: 1 }, 'x': rec('B'), '26': null } }));
    expect(readSeed(store, 'u1', '2026-12')).toEqual({ days: { '24': rec('A') } });
  });
});

it.each(['#2026-02-29', '#2026-12-32', '#2026-1-1', '#없는곳', '#2026-12-24/x', '##2026-12-24', '#'])('주소 %s는 달력이다', (hash) => {
  expect(parseHash(hash)).toEqual({ name: 'calendar' });
});
it('쪽의 주소는 다시 읽으면 같은 쪽이다', () => {
  for (const r of [{ name: 'calendar' }, { name: 'day', dateKey: '2028-02-29' }, { name: 'settings' }, { name: 'users' }] as const) expect(parseHash(hashFor(r))).toEqual(r);
});
