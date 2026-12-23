// 알림ㆍ카운트다운을 두 기기에서 고치고, 연결이 끊기고, 앱이 꺼져도 끝에는 두 화면과 서버가 같은지(씨앗을 정한 난수).
import { afterEach, describe, expect, it } from 'vitest';
import type { AlarmRecord, EventMap } from '../core/events';
import { decideEventsWrite, type EventsWriteResult, type PendingChange } from '../sync/eventsDoc';
import { MemoryStorage } from '../sync/testing';
import { EventsStore, type EventsSource, type SnapshotMeta } from './eventsStore';

const alarm = (text: string): AlarmRecord => ({
  type: 'alarm', date: '2026-12-24', text, done: false, repeat: { freq: 'none' }, time: '09:00', advance: [0], editedAt: 0, editedBy: '',
});
function rng(seed: number): () => number {
  let s = seed;
  return () => { s = (s * 48271) % 2147483647; return s / 2147483647; };
}

/** 서버 하나. 기기마다 연결을 끊을 수 있고, 썼는데 답을 잃을 수도 있다. */
class Server {
  doc: EventMap = {};
  source(net: { down: boolean; loseAnswer: boolean }): EventsSource & { deliver(meta?: SnapshotMeta): void } {
    let listener: ((items: EventMap, meta?: SnapshotMeta) => void) | null = null;
    return {
      subscribe: (onData) => { listener = onData; return () => { listener = null; }; },
      write: async (pending: Record<string, PendingChange>): Promise<EventsWriteResult> => {
        if (net.down) throw new Error('offline');
        const { changes, result } = decideEventsWrite(this.doc, pending);
        const next = { ...this.doc };
        for (const [id, c] of Object.entries(changes)) {
          if (c === 'delete') delete next[id];
          else next[id] = c;
        }
        this.doc = next;
        if (net.loseAnswer) throw new Error('답을 잃음');
        return result;
      },
      deliver: (meta) => { if (!net.down || meta?.confirmed === false) listener?.(this.doc, meta); }, // 확인되지 않은 것은 SDK의 캐시가 준다
    };
  }
}

const open: EventsStore[] = [];
afterEach(() => { for (const s of open.splice(0)) s.destroy(); });

function device(server: Server, name: string, clock: () => number) {
  const net = { down: false, loseAnswer: false };
  const storage = new MemoryStorage();
  const d = {
    net, source: server.source(net), store: null as unknown as EventsStore,
    /** 앱을 껐다 켠다. 저장소는 그대로다. */
    restart(): void {
      d.store?.destroy();
      d.source = server.source(net);
      d.store = new EventsStore({ source: d.source, storage, uid: 'u1', editedBy: name, now: clock });
      open.push(d.store);
    },
  };
  d.restart();
  return d;
}
const settle = async (): Promise<void> => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); };
/** 화면이 하는 대로 고른다: 고치고 지우는 것은 보이는 것뿐이고, 새로 만드는 것은 늘 새 이름이다(newEventId). */
function pick(d: { store: EventsStore }, r: () => number, fresh: string): string {
  const ids = Object.keys(d.store.items());
  return ids.length === 0 || r() < 0.4 ? fresh : ids[Math.floor(r() * ids.length) % ids.length];
}
const texts = (m: EventMap): Record<string, string> => Object.fromEntries(Object.entries(m).map(([k, v]) => [k, v.text]).sort());

describe('썼는데 답을 잃고 다시 보낼 때, 다음 스냅숏이 오기 전에도', () => {
  function start() {
    let now = 1000;
    const server = new Server();
    const d = device(server, 'pc', () => (now += 10));
    return { server, d };
  }
  it('지운 알림이 화면에 다시 나타나지 않는다', async () => {
    const { server, d } = start();
    d.store.save('a', alarm('약'));
    await settle();
    d.source.deliver({ confirmed: true });
    d.net.loseAnswer = true;
    d.store.remove('a');
    await settle();
    d.net.loseAnswer = false;
    await d.store.flush();
    expect(server.doc).toEqual({});
    expect(d.store.items()).toEqual({});
  });
  it('새로 만든 알림이 사라지지 않고, 고친 알림이 옛 글로 돌아가지 않는다', async () => {
    const { server, d } = start();
    d.store.save('a', alarm('옛'));
    await settle();
    d.source.deliver({ confirmed: true });
    d.net.loseAnswer = true;
    d.store.save('a', alarm('새'));
    d.store.save('b', alarm('하나 더'));
    await settle();
    d.net.loseAnswer = false;
    await d.store.flush();
    expect(texts(server.doc)).toEqual({ a: '새', b: '하나 더' });
    expect(texts(d.store.items())).toEqual({ a: '새', b: '하나 더' });
  });
});

describe('두 기기의 알림', () => {
  it('아무 때나 끊기고 꺼져도, 다시 이어지면 두 화면과 서버가 같다(150판)', async () => {
    const r = rng(1223);
    for (let round = 0; round < 150; round += 1) {
      let now = 1_000_000;
      const server = new Server();
      const pc = device(server, 'pc', () => now);
      const phone = device(server, 'phone', () => now - 90_000); // 시계가 1분 반 늦다
      for (let step = 0; step < 25; step += 1) {
        now += 1 + Math.floor(r() * 5000);
        const d = r() < 0.5 ? pc : phone;
        const id = pick(d, r, `e${step}`);
        const what = r();
        if (what < 0.45) d.store.save(id, alarm(`${round}-${step}`));
        else if (what < 0.6 && d.store.items()[id]) d.store.remove(id);
        else if (what < 0.7) d.net.down = !d.net.down;
        else if (what < 0.78) d.net.loseAnswer = !d.net.loseAnswer;
        else if (what < 0.88) d.restart();
        else d.source.deliver({ confirmed: r() < 0.7 });
        await settle();
      }
      for (const d of [pc, phone]) d.net.down = d.net.loseAnswer = false;
      now += 11_000; // 올린 값은 스냅숏에 보이지 않아도 10초까지는 화면에 남긴다(그 사이의 낡은 스냅숏 때문에 깜박이지 않게)
      for (let i = 0; i < 2; i += 1) {
        for (const d of [pc, phone]) {
          await d.store.flush();
          for (const x of [pc, phone]) x.source.deliver({ confirmed: true });
          await settle();
        }
      }
      expect([round, texts(pc.store.items()), texts(phone.store.items())]).toEqual([round, texts(server.doc), texts(server.doc)]);
    }
  });

  it('혼자 쓰는 기기는 연결이 끊겼다 이어져도 마지막에 저장한 그대로다(150판)', async () => {
    const r = rng(77);
    for (let round = 0; round < 150; round += 1) {
      let now = 1_000_000;
      const server = new Server();
      const d = device(server, 'pc', () => now);
      const want: Record<string, string> = {};
      for (let step = 0; step < 20; step += 1) {
        now += Math.floor((r() - 0.3) * 4000); // 시계가 뒤로도 간다
        const id = pick(d, r, `e${step}`);
        const what = r();
        if (what < 0.5) { want[id] = `${round}-${step}`; d.store.save(id, alarm(want[id])); }
        else if (what < 0.65) { if (want[id] !== undefined) { d.store.remove(id); delete want[id]; } }
        else if (what < 0.75) d.net.down = !d.net.down;
        else if (what < 0.85) d.net.loseAnswer = !d.net.loseAnswer;
        else if (what < 0.93) { d.restart(); d.source.deliver({ confirmed: false }); } // 켜면 SDK가 받아 둔 것부터 준다
        else d.source.deliver({ confirmed: true });
        await settle();
      }
      d.net.down = d.net.loseAnswer = false;
      await d.store.flush();
      d.source.deliver({ confirmed: true });
      await settle();
      expect([round, texts(server.doc)]).toEqual([round, Object.fromEntries(Object.entries(want).sort())]);
      expect(texts(d.store.items())).toEqual(texts(server.doc));
    }
  });
});
