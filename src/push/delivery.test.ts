// 푸시 알림이 빠지거나, 두 번 오거나, 엉뚱한 곳을 여는 경우를 막는다.
import { describe, expect, it, vi } from 'vitest';
import type { AlarmRecord, EventMap } from '../core/events';
import { DEVICE_ID_PATTERN, IOS_LABEL, SENDER_STALE_MS, newDeviceId, parsePushDoc, pushCoversIphone, pushCoversUntil, senderAlive, type PushDoc } from './doc';
import { TEST_FRESH_MS, planSends, type UserData } from './plan';
import { installPushHandlers, noteFrom, type SwScope } from './sw';

const NOW = new Date(2026, 11, 23, 12, 0).getTime();
const DEV_A = 'A'.repeat(20);
const DEV_B = 'B'.repeat(20);
const alarm = (over: Partial<AlarmRecord> = {}): AlarmRecord => ({
  type: 'alarm', date: '2026-12-01', text: '약', done: false, repeat: { freq: 'daily' }, time: '09:00', advance: [0], editedAt: 1, editedBy: 'u', ...over,
});
const doc = (over: Partial<PushDoc> = {}): PushDoc => ({
  devices: { [DEV_A]: { token: 't1', label: IOS_LABEL, at: 1 } }, testAt: 0, sender: { at: NOW, testAt: 0, error: '' }, ...over,
});
const user = (uid: string, events: EventMap, push: PushDoc = doc()): UserData => ({ uid, events, push });

describe('누가 아이폰 알림을 맡는가', () => {
  it('알림 서버의 마지막 확인에서 꼭 15분까지다', () => {
    const d = doc({ sender: { at: NOW, testAt: 0, error: '' } });
    expect(pushCoversUntil(d)).toBe(NOW + SENDER_STALE_MS);
    expect([pushCoversIphone(d, NOW + SENDER_STALE_MS - 1), pushCoversIphone(d, NOW + SENDER_STALE_MS)]).toEqual([true, false]);
    expect([senderAlive(d, NOW + SENDER_STALE_MS - 1), senderAlive(d, NOW + SENDER_STALE_MS)]).toEqual([true, false]);
  });

  it.each([
    ['문서 없음', null], ['보내는 쪽 없음', doc({ sender: null })], ['확인한 적 없음', doc({ sender: { at: 0, testAt: 0, error: '' } })],
    ['기기 없음', doc({ devices: {} })], ['PC 브라우저만', doc({ devices: { [DEV_A]: { token: 't', label: 'PC', at: 1 } } })],
    ['권한 문제 401', doc({ sender: { at: NOW, testAt: 0, error: 'FCM 401 UNAUTHENTICATED' } })], ['권한 문제 403', doc({ sender: { at: NOW, testAt: 0, error: 'FCM 403' } })],
  ])('맡지 않는다(위젯이 알림을 예약한다): %s', (_name, d) => {
    expect(pushCoversUntil(d)).toBe(0);
  });

  it('잠깐의 문제(500, 429)로는 넘기지 않는다: 같은 알림이 두 번 오지 않게', () => {
    for (const error of ['FCM 500', 'FCM 429 quota', '연결 실패']) expect(pushCoversIphone(doc({ sender: { at: NOW, testAt: 0, error } }), NOW)).toBe(true);
  });
});

describe('보낼 것 고르기', () => {
  it('1분마다 이어 돌면 한 달의 알림이 꼭 한 번씩 나간다', () => {
    const users = [user('u1', { a: alarm(), b: alarm({ time: '00:00', advance: [0, 1, 7] }), c: alarm({ time: '23:59', repeat: { freq: 'weekly' } }) })];
    const from = new Date(2026, 11, 20).getTime();
    const to = new Date(2027, 0, 5).getTime();
    const whole = planSends(users, new Date(from), new Date(to), from).sends.map((s) => s.tag);
    const pieces: string[] = [];
    for (let t = from; t < to; t += 60_000) pieces.push(...planSends(users, new Date(t), new Date(t + 60_000), t).sends.map((s) => s.tag));
    expect(whole.length).toBeGreaterThan(60);
    expect([...pieces].sort()).toEqual([...whole].sort());
    expect(new Set(pieces).size).toBe(pieces.length);
  }, 30_000); // 2만 번 넘게 도는 시험이다. 바쁜 PC에서 3초쯤 걸려 기본 5초로는 빠듯하다

  it('사람마다 자기 알림만 자기 기기로 간다. 여러 사람의 것은 울릴 차례로 섞인다', () => {
    const users = [
      user('u1', { a: alarm({ text: '내 것', time: '10:00' }) }),
      user('u2', { a: alarm({ text: '남의 것', time: '09:00' }) }, doc({ devices: { [DEV_B]: { token: 't2', label: IOS_LABEL, at: 1 } } })),
    ];
    const { sends } = planSends(users, new Date(2026, 11, 23), new Date(2026, 11, 24), NOW);
    expect(sends.map((s) => [s.uid, s.token, s.title])).toEqual([['u2', 't2', '남의 것'], ['u1', 't1', '내 것']]);
    expect(sends.every((s) => s.url === '/#2026-12-23')).toBe(true);
  });

  it.each([
    ['방금', 0, true], ['10분 바로 앞', TEST_FRESH_MS - 1, true], ['꼭 10분', TEST_FRESH_MS, false], ['기기 시계가 빨라 앞날', -1, false],
  ])('시험 요청: %s', (_name, age, sent) => {
    const { sends, tests } = planSends([user('u1', {}, doc({ testAt: NOW - age }))], new Date(NOW), new Date(NOW + 60_000), NOW);
    expect([sends.length, tests.length]).toEqual(sent ? [1, 1] : [0, 0]);
  });
});

it('기기 이름은 난수가 끝값이어도 규칙에 맞는다(보안 규칙이 이 꼴만 받는다)', () => {
  for (const r of [0, 0.5, 1 - Number.EPSILON, 1]) {
    const id = newDeviceId(() => r);
    expect(id).toMatch(DEVICE_ID_PATTERN);
    expect(id).toMatch(/^[A-Za-z]/);
  }
});

it.each([[null], ['x'], [[]], [{ devices: [] }], [{ devices: { [DEV_A]: null }, sender: [] }], [{ devices: { [DEV_A]: { token: '' } } }], [{ devices: { [DEV_A]: { token: 'x'.repeat(4097) } } }]])(
  '틀린 푸시 문서 %# 는 기기 없는 문서다',
  (raw) => {
    expect(parsePushDoc(raw)).toEqual({ devices: {}, testAt: 0, sender: null });
  },
);

describe('알림을 누를 때 여는 주소', () => {
  const ORIGIN = 'https://demo-calfif.example';

  it.each([
    ['//evil.example'], ['/\\evil.example'], ['/\\/evil.example'], ['/\t/evil.example'], ['/\n/evil.example'], ['https://evil.example'], ['javascript:alert(1)'], ['evil'], [''], [7], [null],
  ])('%j는 달력을 연다(다른 사이트로 가지 않는다)', (url) => {
    const note = noteFrom({ data: { title: 'x', url } });
    expect(new URL(note.url, ORIGIN).href).toBe(`${ORIGIN}/`);
  });

  it('우리가 보내는 주소는 그대로 연다', () => {
    for (const url of ['/', '/#2026-12-24', '/?via=push#2026-12-24']) expect(noteFrom({ data: { url } }).url).toBe(url);
  });

  function worker(clients: unknown[]) {
    const handlers: Record<string, (e: unknown) => void> = {};
    const openWindow = vi.fn(async () => undefined);
    const scope = {
      location: { origin: ORIGIN }, registration: { showNotification: vi.fn(async () => undefined) },
      clients: { matchAll: async () => clients, openWindow }, addEventListener: (type: string, fn: (e: unknown) => void) => { handlers[type] = fn; },
    };
    installPushHandlers(scope as unknown as SwScope);
    const click = async (data: unknown): Promise<void> => {
      let work: Promise<unknown> = Promise.resolve();
      handlers.notificationclick({ notification: { close() {}, data }, waitUntil: (p: Promise<unknown>) => { work = p; } });
      await work;
    };
    return { click, openWindow };
  }

  it('창을 옮기지 못하면 날짜를 메시지로 알린다', async () => {
    const postMessage = vi.fn();
    const w = worker([{ url: `${ORIGIN}/`, focus: async () => undefined, navigate: async () => { throw new Error('x'); }, postMessage }]);
    await w.click({ url: '/#2026-12-24' });
    expect(postMessage).toHaveBeenCalledWith({ type: 'calfif-open', hash: '#2026-12-24' });
    expect(w.openWindow).not.toHaveBeenCalled();
  });

  it('이미 그 날짜를 보고 있으면 옮기지 않고, 다른 사이트의 창은 쓰지 않는다', async () => {
    const navigate = vi.fn();
    await worker([{ url: `${ORIGIN}/#2026-12-24`, focus: async () => undefined, navigate }]).click({ url: '/#2026-12-24' });
    expect(navigate).not.toHaveBeenCalled();
    const other = worker([{ url: 'https://other.example/', focus: async () => undefined, navigate }]);
    await other.click({ url: '/#2026-12-24' });
    expect(other.openWindow).toHaveBeenCalledWith(`${ORIGIN}/#2026-12-24`);
  });
});
