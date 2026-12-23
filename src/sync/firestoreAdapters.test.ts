// Firestore에 닿는 얇은 층(달 문서, 알림 문서, 가져오기용 Lite). SDK를 가짜로 바꿔 무엇을 읽고 쓰고 언제 다시 듣는지 본다.
// 실제 규칙과 병합 동작은 에뮬레이터 시험(tests/emulator)이 본다.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Snap = { exists(): boolean; data(): unknown; metadata: { hasPendingWrites: boolean; fromCache: boolean } };
type Listen = { path: string; next(s: Snap): void; error(e: { code: string }): void; stopped: boolean };
const sdk = vi.hoisted(() => ({ docs: new Map<string, unknown>(), sets: [] as { path: string; data: unknown; opts: unknown }[], listens: [] as unknown[], runs: 1, fail: null as unknown }));

vi.mock('firebase/firestore', () => {
  const snapOf = (path: string) => ({ id: path.split('/').pop()!, exists: () => sdk.docs.has(path), data: () => sdk.docs.get(path) });
  return {
    doc: (_db: unknown, ...p: string[]) => p.join('/'),
    collection: (_db: unknown, ...p: string[]) => p.join('/'),
    deleteField: () => 'DEL',
    serverTimestamp: () => 'NOW',
    FieldPath: class { parts: string[]; constructor(...parts: string[]) { this.parts = parts; } },
    getDoc: async (path: string) => snapOf(path),
    getDocs: async (path: string) => ({ forEach: (fn: (d: unknown) => void) => [...sdk.docs.keys()].filter((k) => k.startsWith(`${path}/`)).forEach((k) => fn(snapOf(k))) }),
    runTransaction: async (_db: unknown, fn: (tx: unknown) => Promise<unknown>) => {
      if (sdk.fail) throw sdk.fail;
      let out: unknown;
      let sets: typeof sdk.sets = [];
      for (let i = 0; i < sdk.runs; i += 1) {
        sets = [];
        out = await fn({ get: async (path: string) => snapOf(path), set: (path: string, data: unknown, opts: unknown) => sets.push({ path, data, opts }) });
      }
      sdk.sets.push(...sets);
      return out;
    },
    onSnapshot: (path: string, ...rest: unknown[]) => {
      const [next, error] = rest.filter((x) => typeof x === 'function') as [Listen['next'], Listen['error']];
      const l: Listen = { path, next, error, stopped: false };
      sdk.listens.push(l);
      return () => { l.stopped = true; };
    },
  };
});
vi.mock('firebase/firestore/lite', () => import('firebase/firestore'));

import { LiteMonthStore } from '../importer/liteStore';
import { FirestoreEventsSource } from './firestoreEvents';
import { FirestoreMonthStore } from './firestoreStore';
import { rec } from './testing';

const db = {} as never;
const listens = sdk.listens as Listen[];
const snap = (data: unknown, meta: Partial<Snap['metadata']> = {}): Snap => ({ exists: () => data !== undefined, data: () => data, metadata: { hasPendingWrites: false, fromCache: false, ...meta } });

beforeEach(() => {
  sdk.docs.clear();
  sdk.sets.length = 0;
  sdk.listens.length = 0;
  sdk.runs = 1;
  sdk.fail = null;
  vi.useFakeTimers();
});
afterEach(() => { vi.useRealTimers(); });

describe.each([['웹앱', () => new FirestoreMonthStore(db, 'u1')], ['가져오기', () => new LiteMonthStore(db, 'u1')]] as const)('달 문서 쓰기(%s)', (_name, make) => {
  it('자기 달 문서에 바뀐 날만 합쳐 쓴다', async () => {
    sdk.docs.set('users/u1/months/2026-12', { days: { '24': rec('A') } });
    const seen: unknown[] = [];
    await make().transactMonth('2026-12', (server) => { seen.push(server); return { '25': rec('B'), '24': 'delete' }; });
    expect(seen).toEqual([{ days: { '24': rec('A') } }]);
    expect(sdk.sets).toEqual([{ path: 'users/u1/months/2026-12', data: { days: { '25': rec('B'), '24': 'DEL' }, updatedAt: 'NOW' }, opts: { merge: true } }]);
  });

  it('없는 문서는 null로 알리고, 바꿀 것이 없으면 쓰지 않는다', async () => {
    const decide = vi.fn(() => ({}));
    await make().transactMonth('2027-01', decide);
    expect(decide).toHaveBeenCalledWith(null);
    expect(sdk.sets).toEqual([]);
  });

  it('실패는 그대로 던진다(대기열이 편집을 남기도록)', async () => {
    sdk.fail = { code: 'permission-denied' };
    await expect(make().transactMonth('2026-12', () => ({ '25': rec('B') }))).rejects.toEqual({ code: 'permission-denied' });
  });

  it('트랜잭션이 다시 돌면 마지막 결정만 쓴다', async () => {
    sdk.runs = 3;
    let n = 0;
    await make().transactMonth('2026-12', () => ({ '25': rec(`${(n += 1)}번째`) }));
    expect(sdk.sets).toHaveLength(1);
    expect(sdk.sets[0].data).toMatchObject({ days: { '25': { text: '3번째' } } });
  });
});

it('가져오기의 대조는 없는 달을 null로 읽는다', async () => {
  sdk.docs.set('users/u1/months/2026-12', { days: { '24': rec('A') } });
  const store = new LiteMonthStore(db, 'u1');
  expect([await store.getMonth('2026-12'), await store.getMonth('2027-01')]).toEqual([{ days: { '24': rec('A') } }, null]);
});

it('검색은 자기 달만, 달 번호 꼴인 문서만 읽는다', async () => {
  sdk.docs.set('users/u1/months/2026-12', { days: { '24': rec('A') } });
  sdk.docs.set('users/u1/months/메모', { days: { '24': rec('B') } });
  sdk.docs.set('users/u2/months/2026-12', { days: { '24': rec('C') } });
  expect([...(await new FirestoreMonthStore(db, 'u1').listMonths())]).toEqual([['2026-12', { days: { '24': rec('A') } }]]);
});

describe.each([
  ['달 문서', (onData: (v: unknown) => void, onError: (e: unknown) => void) => new FirestoreMonthStore(db, 'u1').subscribeMonth('2026-12', onData, onError)],
  ['알림 문서', (onData: (v: unknown) => void, onError: (e: unknown) => void) => new FirestoreEventsSource(db, 'u1').subscribe(onData, onError)],
])('%s 듣기', (_name, listen) => {
  it('끊기면 2초, 4초, 8초... 최대 60초 뒤에 다시 듣고, 받으면 2초로 돌아간다', () => {
    const onError = vi.fn();
    listen(() => {}, onError);
    for (const wait of [2000, 4000, 8000, 16000, 32000, 60000, 60000]) {
      const n = listens.length;
      listens[n - 1].error({ code: 'unavailable' });
      vi.advanceTimersByTime(wait - 1);
      expect(listens).toHaveLength(n);
      vi.advanceTimersByTime(1);
      expect(listens).toHaveLength(n + 1);
    }
    expect(onError).toHaveBeenCalledTimes(7);
    const n = listens.length;
    listens[n - 1].next(snap(undefined));
    listens[n - 1].error({ code: 'unavailable' });
    vi.advanceTimersByTime(2000);
    expect(listens).toHaveLength(n + 1);
  });

  it('그만 들으면 듣던 것을 끊고, 기다리던 다시 듣기도 하지 않는다', () => {
    const stop = listen(() => {}, () => {});
    listens[0].error({ code: 'unavailable' });
    stop();
    vi.advanceTimersByTime(120_000);
    expect(listens).toHaveLength(1);
    expect(listens[0].stopped).toBe(true);
  });
});

it('달 듣기: 문서가 없으면 null, 코드가 없는 오류는 unknown', () => {
  const got: unknown[] = [];
  const codes: string[] = [];
  new FirestoreMonthStore(db, 'u1').subscribeMonth('2026-12', (d) => got.push(d), (c) => codes.push(c));
  listens[0].next(snap(undefined));
  listens[0].next(snap({ days: { '24': rec('A') } }));
  listens[0].error({ code: '' });
  expect([got, codes]).toEqual([[null, { days: { '24': rec('A') } }], ['unknown']]);
});

it.each([[{}, true], [{ hasPendingWrites: true }, false], [{ fromCache: true }, false]])('알림 듣기: 서버가 확인한 스냅숏인가 %j → %s', (meta, confirmed) => {
  const onData = vi.fn();
  new FirestoreEventsSource(db, 'u1').subscribe(onData, () => {});
  listens[0].next(snap(undefined, meta));
  expect(onData).toHaveBeenCalledWith({}, { confirmed });
});

it('알림 쓰기: 고른 항목만 통째로 바꾸고, 진 것은 dropped로 알린다. 쓸 것이 없으면 쓰지 않는다', async () => {
  const ev = (text: string, editedAt: number) => ({ type: 'alarm' as const, date: '2026-12-24', text, done: false, repeat: { freq: 'none' as const }, time: '09:00', advance: [0], editedAt, editedBy: 'pc' });
  sdk.docs.set('users/u1/data/events', { items: { old: ev('옛', 1), newer: ev('서버', 9) } });
  const source = new FirestoreEventsSource(db, 'u1');
  const p = (text: string) => ({ change: ev(text, 5), editedAt: 5, wasNew: false });
  expect(await source.write({ old: p('새'), newer: p('짐') })).toEqual({ written: ['old'], dropped: ['newer'] });
  expect(sdk.sets).toEqual([{ path: 'users/u1/data/events', data: { items: { old: ev('새', 5) }, updatedAt: 'NOW' }, opts: { mergeFields: [{ parts: ['items', 'old'] }, { parts: ['updatedAt'] }] } }]);
  sdk.sets.length = 0;
  expect(await source.write({ newer: p('짐') })).toEqual({ written: [], dropped: ['newer'] });
  expect(sdk.sets).toEqual([]);
});
