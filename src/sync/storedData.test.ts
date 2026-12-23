// 저장된 것(서버의 달 문서, 기기의 대기열)이 깨졌거나 저장소가 막혔을 때.
import { describe, expect, it } from 'vitest';
import { buildEventsWrite, decideEventsWrite, parseEventsDoc } from './eventsDoc';
import { SyncEngine } from './engine';
import { parseMonthDoc } from './monthDoc';
import { Outbox } from './outbox';
import { FakeMonthStore, MemoryStorage, edit, val } from './testing';

const KEY = 'calfif.outbox.u1';

describe('달 문서 읽기', () => {
  it.each([[undefined], [null], ['글'], [[]], [{}], [{ days: null }], [{ days: [] }], [{ days: 'x' }]])('%j는 빈 달이다', (raw) => {
    expect(parseMonthDoc(raw)).toEqual({ days: {} });
  });

  it('빠지거나 틀린 칸은 채우고, 틀린 날만 버린다', () => {
    expect(parseMonthDoc({
      days: {
        '01': { text: 'A', color: 'F12424', editedAt: 5, editedBy: 'pc', extra: 1 }, '02': {}, '03': { text: 3, color: null, editedAt: '5', editedBy: 7 },
        '04': { text: 'B', editedAt: NaN }, '05': { text: 'C', editedAt: Infinity }, '6': { text: '한 자리' }, '007': { text: '세 자리' }, day: { text: 'x' }, '08': null, '09': ['x'],
      },
    })).toEqual({
      days: {
        '01': { text: 'A', color: 'F12424', editedAt: 5, editedBy: 'pc' }, '02': { text: '', color: '', editedAt: 0, editedBy: '' }, '03': { text: '', color: '', editedAt: 0, editedBy: '' },
        '04': { text: 'B', color: '', editedAt: 0, editedBy: '' }, '05': { text: 'C', color: '', editedAt: 0, editedBy: '' },
      },
    });
  });
});

describe('대기열', () => {
  it('앱을 껐다 켜도 차례, 보낸 표시까지 그대로 남아 이어서 올라간다', async () => {
    const storage = new MemoryStorage();
    const first = new Outbox(storage, 'u1');
    first.put(edit('2026-12', '24', '', 'A', 1));
    first.markSent('2026-12');
    first.put(edit('2026-12', '24', 'A', 'A\nB', 2));
    const again = new Outbox(storage, 'u1');
    expect(again.list()).toEqual([{ ...edit('2026-12', '24', '', 'A', 1), sent: true }, edit('2026-12', '24', 'A', 'A\nB', 2)]);
    const store = new FakeMonthStore();
    await new SyncEngine({ store, outbox: again, editedBy: 'pc' }).flush();
    expect(store.docs.get('2026-12')!.days['24'].text).toBe('A\nB');
    expect(new Outbox(storage, 'u1').list()).toEqual([]);
  });

  it('계정마다 따로다: 다른 계정으로 로그인해도 앞 계정의 편집이 올라가지 않는다', () => {
    const storage = new MemoryStorage();
    new Outbox(storage, 'u1').put(edit('2026-12', '24', '', '내 메모'));
    expect(new Outbox(storage, 'u2').list()).toEqual([]);
    expect(new Outbox(storage, 'u1').list()).toHaveLength(1);
  });

  it('도중에 저장소가 가득 차도 앞에 쌓인 편집까지 메모리에 이어 두고, 모두 올린다', async () => {
    const storage = new MemoryStorage();
    const outbox = new Outbox(storage, 'u1');
    outbox.put(edit('2026-12', '24', '', 'A', 1));
    storage.failWrites = true;
    outbox.put(edit('2026-12', '25', '', 'B', 2));
    expect([outbox.persistent, outbox.list().map((e) => e.day)]).toEqual([false, ['24', '25']]);
    const store = new FakeMonthStore();
    await new SyncEngine({ store, outbox, editedBy: 'pc' }).flush();
    expect(Object.keys(store.docs.get('2026-12')!.days).sort()).toEqual(['24', '25']);
    expect(outbox.list()).toEqual([]);
  });

  it('저장소를 읽지 못하면 던지지 않고 빈 대기열이다', () => {
    const blocked = { getItem: () => { throw new Error('막힘'); }, setItem: () => { throw new Error('막힘'); }, removeItem: () => { throw new Error('막힘'); } };
    const outbox = new Outbox(blocked, 'u1');
    expect(outbox.list()).toEqual([]);
    outbox.put(edit('2026-12', '24', '', 'A'));
    expect(outbox.list()).toHaveLength(1);
  });

  it.each([
    ['객체', '{}'], ['null', 'null'], ['편집 하나가 깨짐', JSON.stringify([edit('2026-12', '24', '', 'A'), { ...edit('2026-12', '25', '', 'B'), editedAt: '1' }])],
    ['sent가 거짓', JSON.stringify([{ ...edit('2026-12', '24', '', 'A'), sent: false }])], ['next가 없음', JSON.stringify([{ ...edit('2026-12', '24', '', 'A'), next: null }])],
  ])('%s: 원래 글을 옆에 남기고 새로 시작하며, 그 뒤의 편집은 저장된다', (_name, raw) => {
    const storage = new MemoryStorage();
    storage.setItem(KEY, raw);
    const outbox = new Outbox(storage, 'u1');
    expect([outbox.corruptDetected, outbox.list()]).toEqual([true, []]);
    expect([...storage.data].filter(([k]) => k.startsWith(`${KEY}.corrupt.`)).map(([, v]) => v)).toEqual([raw]);
    outbox.put(edit('2026-12', '26', '', 'C'));
    expect(new Outbox(storage, 'u1').list().map((e) => e.day)).toEqual(['26']);
  });
});

describe('저장할 때의 값', () => {
  it.each([['f12424', 'F12424'], ['#009300', '009300'], ['red', ''], ['12345', '']])('색 %s은 %j로 저장한다', async (raw, want) => {
    const store = new FakeMonthStore();
    const engine = new SyncEngine({ store, outbox: new Outbox(new MemoryStorage(), 'u1'), editedBy: 'pc' });
    engine.saveEdit('2026-12', '24', val(''), val('A', raw));
    await engine.flush();
    expect(store.docs.get('2026-12')!.days['24'].color).toBe(want);
  });

  it('구독을 끊은 쪽에는 알리지 않는다', async () => {
    const engine = new SyncEngine({ store: new FakeMonthStore(), outbox: new Outbox(new MemoryStorage(), 'u1'), editedBy: 'pc' });
    const seen: string[] = [];
    engine.subscribe((s) => seen.push(s.state))();
    engine.onCommit((m) => seen.push(m))();
    engine.saveEdit('2026-12', '24', val(''), val('A'));
    await engine.flush();
    expect(seen).toEqual([]);
  });
});

describe('알림 문서', () => {
  const raw = { type: 'alarm', date: '2026-12-24', text: '약', time: '09:00', repeat: { freq: 'weekly', count: 3 }, advance: [0, 1], editedAt: 5, editedBy: 'pc' };
  it.each([[undefined], ['x'], [{ items: null }], [{ items: [] }], [{ items: 'x' }]])('%j는 알림이 없는 문서다', (doc) => {
    expect(parseEventsDoc(doc)).toEqual({});
  });

  it('쓴 것을 다시 읽으면 같다', () => {
    const items = parseEventsDoc({ items: { a: raw } });
    const w = buildEventsWrite(items, { deleteField: () => 'DEL', serverTimestamp: () => 'NOW' })!;
    expect(parseEventsDoc(JSON.parse(JSON.stringify(w.data)))).toEqual(items);
  });

  it('여러 번 보내도 두 번째부터는 쓸 것이 없다', () => {
    const server = parseEventsDoc({ items: { a: raw } });
    const pending = { a: { change: { ...server.a, text: '새 글', editedAt: 9 }, editedAt: 9, wasNew: false } };
    const once = decideEventsWrite(server, pending);
    expect(once.result.written).toEqual(['a']);
    expect(decideEventsWrite({ ...server, a: once.changes.a as typeof server.a }, pending)).toEqual({ changes: {}, result: { written: ['a'], dropped: [] } });
  });
});
