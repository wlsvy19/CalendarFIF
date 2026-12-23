// 기기 하나가 잇달아 고치는 동안 올리기가 아무 때나 실패해도(쓰기 전에 실패, 쓰였는데 답을 잃음, 트랜잭션이 다시 돎, 앱을 다시 켬)
// 끝에는 서버에 마지막으로 저장한 메모의 줄이 모두 있고 더 있는 줄도 없어야 한다. 씨앗을 정해 둔 난수라 늘 같은 차례로 돈다.
import { expect, it } from 'vitest';
import type { DayChange, DayRecord, DayValue, MonthDoc } from '../core/types';
import { SyncEngine, type MonthStore } from './engine';
import { Outbox } from './outbox';
import { MemoryStorage } from './testing';
import { applyPending } from './view';

function randomOf(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
}

type Mode = 'ok' | 'failBefore' | 'failAfter';

class FlakyStore implements MonthStore {
  docs = new Map<string, Record<string, DayRecord>>();
  calm = false;
  constructor(private readonly random: () => number) {}

  async transactMonth(monthId: string, decide: (server: MonthDoc | null) => Record<string, DayChange>): Promise<void> {
    await Promise.resolve();
    const modes: Mode[] = ['ok', 'ok', 'failBefore', 'failAfter'];
    const mode = this.calm ? 'ok' : modes[Math.floor(this.random() * modes.length) % modes.length];
    if (mode === 'failBefore') throw Object.assign(new Error('unavailable'), { code: 'unavailable' });
    const read = (): MonthDoc | null => {
      const days = this.docs.get(monthId);
      return days ? { days: { ...days } } : null;
    };
    if (!this.calm && this.random() < 0.3) decide(read()); // 트랜잭션이 다시 돈다
    const changes = decide(read());
    const next = { ...(this.docs.get(monthId) ?? {}) };
    for (const [day, change] of Object.entries(changes)) {
      if (change === 'delete') delete next[day];
      else next[day] = change;
    }
    this.docs.set(monthId, next);
    await Promise.resolve();
    if (mode === 'failAfter') throw Object.assign(new Error('deadline'), { code: 'deadline-exceeded' });
  }
}

const TEXTS = ['', 'a', 'a\nb', 'b', 'a\na', 'c\na\nb', 'a\nb\nc', 'x', 'a\na\nb', 'b\na\na', 'a\nb\na', 'b\nb', 'a\na\na', '[+]a\na'];
const COLORS = ['', 'F12424', '009300'];
const MONTHS = ['2026-11', '2026-12'];
const DAYS = ['01', '02'];
const sortedLines = (text: string): string[] => text.split('\n').sort();

async function round(seed: number): Promise<string[]> {
  const random = randomOf(seed);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length) % list.length];
  const server = new FlakyStore(random);
  const storage = new MemoryStorage();
  let outbox = new Outbox(storage, 'u1');
  let t = 1000;
  let engine = new SyncEngine({ store: server, outbox, editedBy: 'pc', now: () => t });
  const shown = (monthId: string): Record<string, DayValue> => {
    const days = server.docs.get(monthId);
    return applyPending(monthId, days ? { days } : null, outbox.list(), 'pc');
  };
  const saved = new Map<string, DayValue>();
  const problems: string[] = [];

  for (let step = 0; step < 25; step += 1) {
    t += 10;
    const monthId = pick(MONTHS);
    const day = pick(DAYS);
    const base = shown(monthId)[day] ?? { text: '', color: '' };
    const next = { text: pick(TEXTS), color: pick(COLORS) };
    engine.saveEdit(monthId, day, base, next);
    saved.set(`${monthId}-${day}`, next);
    const after = shown(monthId)[day] ?? { text: '', color: '' };
    if (after.text !== next.text || after.color !== next.color) problems.push(`seed ${seed} step ${step}: 저장한 직후의 화면 ${JSON.stringify(after)} ≠ ${JSON.stringify(next)}`);
    if (random() < 0.5) await engine.flush();
    if (random() < 0.15) {
      // 앱을 다시 켠다: 대기열은 저장소에 남아 있다.
      await engine.flush();
      outbox = new Outbox(storage, 'u1');
      engine = new SyncEngine({ store: server, outbox, editedBy: 'pc', now: () => t });
    }
  }
  server.calm = true;
  for (let i = 0; i < 5 && outbox.list().length > 0; i += 1) await engine.flush();
  if (outbox.list().length > 0) problems.push(`seed ${seed}: 대기열이 비지 않았다`);
  for (const [key, want] of saved) {
    const got = server.docs.get(key.slice(0, 7))?.[key.slice(8)] ?? { text: '', color: '' };
    // 줄의 차례는 다시 올리는 길에 따라 달라질 수 있다(줄 단위로 합친다). 줄을 잃거나 더 생기지 않는지를 본다.
    if (sortedLines(got.text).join('\n') !== sortedLines(want.text).join('\n') || got.color !== want.color) {
      problems.push(`seed ${seed}: ${key} 서버 ${JSON.stringify({ text: got.text, color: got.color })} ≠ 저장한 값 ${JSON.stringify(want)}`);
    }
  }
  return problems;
}

it('올리기가 아무 때나 실패해도 끝에는 서버에 마지막으로 저장한 줄이 그대로 있다', async () => {
  const problems: string[] = [];
  for (let seed = 1; seed <= 400; seed += 1) problems.push(...(await round(seed * 7919)));
  expect(problems).toEqual([]);
});
