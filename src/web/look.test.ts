import { expect, it, vi } from 'vitest';
import { LookSync, newerLook, parseLook, type Look } from './look';
import type { SkinId } from './appearance';

/** 서버의 문서를 흉내 낸다: 시험이 emit으로 보내고, 올린 것은 saved에 남는다. */
function setup(skin: SkinId, saved?: Look, failSave = false) {
  const files = new Map<string, string>(saved ? [['calfif.look.u1', JSON.stringify(saved)]] : []);
  const storage = { getItem: (k: string) => files.get(k) ?? null, setItem: (k: string, v: string) => { files.set(k, v); }, removeItem: (k: string) => { files.delete(k); } };
  const sent: Look[] = [];
  let emit: (look: Look | 'none') => void = () => {};
  const stop = vi.fn();
  const show = vi.fn();
  const sync = new LookSync({
    remote: { watch: (on) => { emit = on; return stop; }, save: async (look) => { sent.push(look); if (failSave) throw new Error('거절'); } },
    storage, uid: 'u1', now: () => 1000, skin, show,
  });
  const off = sync.start();
  return { sync, sent, show, off, stop, emit: (l: Look | 'none') => emit(l), stored: () => JSON.parse(files.get('calfif.look.u1') ?? 'null') as Look | null };
}

it('문서를 읽는다. 모르는 테마나 모양이 다른 것은 null', () => {
  expect(parseLook({ skin: 'sea', at: 5, other: 1 })).toEqual({ skin: 'sea', at: 5 });
  for (const bad of [null, 'sea', {}, { skin: 'neon', at: 5 }, { skin: 'sea' }, { skin: 'sea', at: '5' }, { skin: 'sea', at: -1 }, { skin: 'sea', at: NaN }]) expect(parseLook(bad)).toBeNull();
});

it('나중에 고른 것을 고른다', () => {
  const [a, b]: Look[] = [{ skin: 'sea', at: 5 }, { skin: 'city', at: 6 }];
  expect([newerLook(a, b), newerLook(b, a), newerLook(null, a), newerLook(a, null), newerLook(null, null)]).toEqual([b, b, a, a, null]);
});

it('다른 곳에서 나중에 고른 테마를 걸고 기록한다. 되울림은 하지 않는다', () => {
  const t = setup('default');
  t.emit({ skin: 'sea', at: 500 });
  t.emit({ skin: 'sea', at: 500 });
  expect(t.show.mock.calls).toEqual([['sea']]);
  expect([t.stored(), t.sent]).toEqual([{ skin: 'sea', at: 500 }, []]);
});

it('고르면 기록하고 올린다. 시계가 뒤로 가 있어도 앞의 것보다 나중으로 적는다', async () => {
  const t = setup('sea', { skin: 'sea', at: 5000 });
  await t.sync.pick('cyber');
  expect([t.sent, t.stored(), t.sync.current()]).toEqual([[{ skin: 'cyber', at: 5001 }], { skin: 'cyber', at: 5001 }, { skin: 'cyber', at: 5001 }]);
  expect(t.show).not.toHaveBeenCalled(); // 고른 화면은 스스로 이미 걸었다
});

it('이 기능이 없던 버전에서 고른 테마는, 서버에 아무것도 없으면 올리고 있으면 서버의 것을 따른다', () => {
  const first = setup('forest');
  first.emit('none');
  expect([first.sent, first.stored()]).toEqual([[{ skin: 'forest', at: 1000 }], { skin: 'forest', at: 1000 }]);
  const second = setup('forest');
  second.emit({ skin: 'night', at: 900 });
  expect([second.show.mock.calls, second.sent]).toEqual([[['night']], []]);
  const plain = setup('default');
  plain.emit('none');
  expect(plain.sent).toEqual([]);
});

it('올리지 못했던 것은 다음에 열 때 올린다. 거절돼 옛 문서가 되돌아와도 같은 것을 되풀이해 올리지 않는다', () => {
  const t = setup('space', { skin: 'space', at: 800 }, true);
  t.emit({ skin: 'city', at: 300 });
  t.emit({ skin: 'city', at: 300 });
  t.emit('none');
  expect([t.sent, t.show.mock.calls]).toEqual([[{ skin: 'space', at: 800 }], []]);
});

it('기록이 설정과 다르거나 깨졌으면 언제 골랐는지 모르는 것으로 본다', () => {
  expect(setup('sea', { skin: 'city', at: 800 }).sync.current()).toEqual({ skin: 'sea', at: 0 });
  expect(setup('sea', 'x' as unknown as Look).sync.current()).toEqual({ skin: 'sea', at: 0 });
});

it('그만 듣는다', () => {
  const t = setup('sea');
  t.off();
  expect(t.stop).toHaveBeenCalledOnce();
});
