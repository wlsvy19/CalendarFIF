// 두 기기가 같은 날의 메모를 고칠 때(PC와 아이폰). 늘 같은 차례로 도는 난수(씨앗 고정)로 많은 경우를 본다.
import { describe, expect, it } from 'vitest';
import { mergeText, resolveEdit, resolveEdits } from '../core/merge';
import type { DayValue, MonthDoc } from '../core/types';
import { SyncEngine } from './engine';
import { Outbox } from './outbox';
import { FakeMonthStore, MemoryStorage, edit, rec, val } from './testing';
import { applyPending } from './view';

function rng(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 48271) % 2147483647;
    return s / 2147483647;
  };
}
const lines = (t: string): string[] => (t === '' ? [] : t.split('\n'));
const sorted = (t: string): string[] => lines(t).sort();

/** base에서 몇 줄을 지우고 새 줄을 더한다. 새 줄의 이름은 기기마다 달라 겹치지 않는다. */
function change(base: string, tag: string, r: () => number): { text: string; added: string[]; removed: string[] } {
  const kept: string[] = [];
  const removed: string[] = [];
  for (const l of lines(base)) (r() < 0.3 ? removed : kept).push(l);
  const added = Array.from({ length: Math.floor(r() * 3) }, (_, i) => `${tag}${i}`);
  for (const a of added) kept.splice(Math.floor(r() * (kept.length + 1)), 0, a);
  return { text: kept.join('\n'), added, removed };
}

describe('두 기기의 편집을 합친 글', () => {
  it('양쪽이 더한 줄은 모두 남고, 어느 쪽이든 지운 줄은 없고, 아무도 지우지 않은 줄은 남는다(2000판)', () => {
    const r = rng(20261223);
    for (let i = 0; i < 2000; i += 1) {
      const base = Array.from({ length: Math.floor(r() * 6) }, (_, k) => `줄${k}`).join('\n');
      const a = change(base, 'PC', r);
      const b = change(base, '폰', r);
      const gone = new Set([...a.removed, ...b.removed]);
      const want = [...lines(base).filter((l) => !gone.has(l)), ...a.added, ...b.added].sort();
      expect(sorted(mergeText(base, a.text, b.text))).toEqual(want);
      expect(sorted(mergeText(base, b.text, a.text))).toEqual(want); // 어느 쪽이 먼저 올라갔든 같은 줄들이다
    }
  });

  it('올라간 편집을 다시 합쳐도 그대로다(답을 잃고 다시 올릴 때, 2000판)', () => {
    const r = rng(7);
    for (let i = 0; i < 2000; i += 1) {
      const base = Array.from({ length: Math.floor(r() * 6) }, (_, k) => `줄${k}`).join('\n');
      const mine = change(base, 'PC', r).text;
      const once = mergeText(base, mine, change(base, '폰', r).text);
      expect(mergeText(base, mine, once)).toBe(once);
    }
  });

  it.each([
    ['한쪽은 완료로, 한쪽은 새 줄', '장보기', '[+]장보기', '장보기\n약', '약\n[+]장보기'],
    ['둘 다 같은 줄을 완료로', '장보기\n약', '[+]장보기\n약', '[+]장보기\n약', '[+]장보기\n약'],
    ['한쪽은 모두 지우고 한쪽은 한 줄 더함', 'A\nB', '', 'A\nB\nC', 'C'],
    ['같은 줄을 서로 다르게 고침은 둘 다 남음', '회의 10시', '회의 11시', '회의 12시', '회의 12시\n회의 11시'],
    ['가운데 넣은 줄은 앞줄 뒤에', 'A\nB', 'A\nX\nB', 'A\nB\nC', 'A\nX\nB\nC'],
    ['처음부터 겹쳐 새로 적음', '', 'A', 'B', 'B\nA'],
    ['처음부터 같은 글을 적음', '', 'A', 'A', 'A'],
  ])('%s', (_name, base, mine, server, want) => {
    expect(mergeText(base, mine, server)).toBe(want);
  });
});

describe('배경색', () => {
  const at = (editedAt: number, base: DayValue, next: DayValue) => ({ monthId: '2026-12', day: '24', base, next, editedAt });
  it.each([
    ['나중에 고친 내 색이 이긴다', 300, 'F12424'], ['서버가 나중이면 서버의 색', 100, '009300'], ['같은 때면 서버의 색', 200, '009300'],
  ])('%s', (_name, mineAt, want) => {
    const got = resolveEdit(at(mineAt, val('A'), val('A\nB', 'F12424')), rec('A\nC', '009300', 200), 'pc');
    expect(got).toMatchObject({ color: want });
    expect(sorted((got as DayValue).text)).toEqual(['A', 'B', 'C']); // 색에서 져도 글은 잃지 않는다
  });

  it('다른 기기가 그날을 지웠어도 내가 더한 줄은 남는다', () => {
    expect(resolveEdit(at(300, val('A', 'F12424'), val('A\nB', 'F12424')), null, 'pc')).toEqual({ text: 'B', color: '', editedAt: 300, editedBy: 'pc' });
  });

  it('내가 지우는 사이 다른 기기가 줄을 더했으면 그 줄만 남는다', () => {
    expect(resolveEdit(at(300, val('A'), val('')), rec('A\nB', '', 200), 'pc')).toMatchObject({ text: 'B' });
  });
});

it('화면에 얹어 보이는 값은 올렸을 때 서버에 남는 값과 같다(500판)', () => {
  const r = rng(99);
  for (let i = 0; i < 500; i += 1) {
    const base = 'A\nB\nC';
    const first = change(base, '하나', r).text;
    const second = change(first, '둘', r).text;
    const pending = [edit('2026-12', '24', base, first, 100), edit('2026-12', '24', first, second, 200)];
    const server = { days: { '24': rec(change(base, '폰', r).text, '', 150) } };
    const written = resolveEdits(pending, server.days, 'pc')['24'] ?? server.days['24'];
    const shown = applyPending('2026-12', server, pending, 'pc')['24'];
    expect(shown?.text ?? '').toBe(written === 'delete' ? '' : written.text);
  }
});

describe('두 기기가 한 서버에 올린다', () => {
  function device(store: FakeMonthStore, name: string, now: number) {
    const outbox = new Outbox(new MemoryStorage(), 'u1');
    return { outbox, engine: new SyncEngine({ store, outbox, editedBy: name, now: () => now }) };
  }
  const DOC: Record<string, MonthDoc> = { '2026-12': { days: { '24': rec('A') } } };

  it('오프라인에서 저마다 고친 것이 차례로 올라가면 둘 다 남는다', async () => {
    const store = new FakeMonthStore(DOC);
    const pc = device(store, 'pc', 200);
    const phone = device(store, 'phone', 100);
    store.failMonths.add('2026-12');
    pc.engine.saveEdit('2026-12', '24', val('A'), val('A\nPC'));
    phone.engine.saveEdit('2026-12', '24', val('A'), val('A\n폰'));
    await Promise.all([pc.engine.flush(), phone.engine.flush()]);
    expect(store.docs.get('2026-12')!.days['24'].text).toBe('A');
    store.failMonths.clear();
    await pc.engine.flush();
    await phone.engine.flush();
    expect(sorted(store.docs.get('2026-12')!.days['24'].text)).toEqual(['A', 'PC', '폰'].sort());
    expect([pc.outbox.list(), phone.outbox.list()]).toEqual([[], []]);
  });

  it('다른 날을 고친 것은 서로 건드리지 않는다', async () => {
    const store = new FakeMonthStore(DOC);
    const pc = device(store, 'pc', 200);
    const phone = device(store, 'phone', 100);
    pc.engine.saveEdit('2026-12', '25', val(''), val('성탄'));
    phone.engine.saveEdit('2026-12', '24', val('A'), val(''));
    await pc.engine.flush();
    await phone.engine.flush();
    expect(store.docs.get('2026-12')!.days).toEqual({ '25': { text: '성탄', color: '', editedAt: 200, editedBy: 'pc' } });
  });

  it('한 달이 막혀도 다른 달은 올라간다', async () => {
    const store = new FakeMonthStore();
    const pc = device(store, 'pc', 200);
    store.failMonths.add('2026-12');
    pc.engine.saveEdit('2026-12', '31', val(''), val('송년'));
    pc.engine.saveEdit('2027-01', '01', val(''), val('신정'));
    await pc.engine.flush();
    expect(store.docs.get('2027-01')!.days['01'].text).toBe('신정');
    expect(pc.engine.status()).toEqual({ state: 'waiting', pending: 1 });
  });
});
