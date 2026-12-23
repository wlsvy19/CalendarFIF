// 메모를 올렸는데 서버의 답을 잃은 뒤 다시 올릴 때 화면이 어떻게 보이는지. 서버는 이미 고친 값이라 다시 쓸 것은 없다.
import { afterEach, expect, it, vi } from 'vitest';
import { SyncEngine } from '../sync/engine';
import { Outbox } from '../sync/outbox';
import { FakeMonthStore, MemoryStorage, rec, val } from '../sync/testing';
import type { MonthDoc } from '../core/types';
import { CalendarStore } from './state';

const M = '2026-12';
afterEach(() => { vi.useRealTimers(); });

function app(days: MonthDoc['days']) {
  vi.useFakeTimers();
  const server = new FakeMonthStore({ [M]: { days } });
  const outbox = new Outbox(new MemoryStorage(), 'u1');
  const engine = new SyncEngine({ store: server, outbox, editedBy: 'pc', now: () => 500 });
  let push: (doc: MonthDoc | null) => void = () => undefined;
  const source = { subscribeMonth: (id: string, fn: (doc: MonthDoc | null) => void) => { if (id === M) push = fn; return () => undefined; } };
  const store = new CalendarStore({ source, outbox, editedBy: 'pc', initialMonth: M });
  engine.onCommit((id, changes) => store.noteCommitted(id, changes));
  push(server.docs.get(M)!);
  /** 올리기: 서버에는 닿았는데 답을 잃고, 다시 올린다. 스냅숏은 아직 오지 않는다. */
  const loseAndRetry = async (): Promise<void> => {
    server.failAfterCommit.add(M);
    await engine.flush();
    expect(outbox.list()).toHaveLength(1);
    server.failAfterCommit.clear();
    await engine.flush();
    expect(outbox.list()).toEqual([]);
  };
  return { server, engine, store, loseAndRetry, push: () => push(server.docs.get(M)!) };
}

it('고친 메모가 고치기 전으로 돌아가 보이지 않는다', async () => {
  const a = app({ '24': rec('A') });
  a.engine.saveEdit(M, '24', val('A'), val('A\nB', 'F12424'));
  await a.loseAndRetry();
  expect(a.store.days(M)['24']).toMatchObject({ text: 'A\nB', color: 'F12424' });
  a.push();
  expect(a.store.days(M)['24']).toMatchObject({ text: 'A\nB', color: 'F12424' });
});

it('지운 메모가 다시 나타나지 않고, 새로 적은 메모가 사라지지 않는다', async () => {
  const gone = app({ '24': rec('A') });
  gone.engine.saveEdit(M, '24', val('A'), val(''));
  await gone.loseAndRetry();
  expect(gone.store.days(M)).toEqual({});
  const made = app({});
  made.engine.saveEdit(M, '25', val(''), val('성탄'));
  await made.loseAndRetry();
  expect(made.store.days(M)['25']).toMatchObject({ text: '성탄' });
});

it('그 사이 다른 기기가 고쳤으면 서버의 그 값을 보인다. 스냅숏이 오면 그것을 따른다', async () => {
  const a = app({ '24': rec('A') });
  a.engine.saveEdit(M, '24', val('A'), val('A\nB'));
  a.server.failAfterCommit.add(M);
  await a.engine.flush();
  a.server.docs.get(M)!.days['24'] = rec('A\nB\n폰', '', 900);
  a.server.failAfterCommit.clear();
  await a.engine.flush();
  expect(a.store.days(M)['24'].text).toBe('A\nB\n폰');
  a.server.docs.get(M)!.days['24'] = rec('폰만', '', 950);
  a.push();
  expect(a.store.days(M)['24'].text).toBe('폰만');
});
