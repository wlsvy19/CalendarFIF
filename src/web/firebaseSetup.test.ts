// Firebase를 켜는 곳(설정값 읽기), 허가 문서, 계정 만들기. SDK는 가짜라 어느 프로젝트에도 닿지 않는다.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const calls = vi.hoisted(() => ({ log: [] as unknown[][], fail: {} as Record<string, unknown>, snaps: [] as { next(s: unknown): void; error(e: unknown): void }[], hang: false }));

vi.mock('firebase/app', () => ({
  initializeApp: (options: unknown, name?: string) => { calls.log.push(['initializeApp', options, name]); return { options, name }; },
  deleteApp: async (app: { name?: string }) => { calls.log.push(['deleteApp', app.name]); },
}));
vi.mock('firebase/auth', () => {
  const made = (user: string) => async (_auth: unknown, email: string) => {
    if (calls.fail[user]) throw calls.fail[user];
    return { user: { uid: `${user}:${email}` } };
  };
  return {
    browserLocalPersistence: 'localStorage', indexedDBLocalPersistence: 'indexedDB', inMemoryPersistence: 'memory',
    getAuth: () => { calls.log.push(['getAuth']); return 'auth'; },
    initializeAuth: (_app: unknown, o: { persistence: unknown }) => { calls.log.push(['initializeAuth', o.persistence]); return 'auth'; },
    connectAuthEmulator: (_auth: unknown, url: string) => { calls.log.push(['connectAuthEmulator', url]); },
    createUserWithEmailAndPassword: made('create'), signInWithEmailAndPassword: made('lookup'),
    signOut: async () => { calls.log.push(['signOut']); if (calls.fail.signOut) throw calls.fail.signOut; },
  };
});
vi.mock('firebase/firestore', () => ({
  initializeFirestore: (_app: unknown, o: Record<string, unknown>) => { calls.log.push(['initializeFirestore', o]); return 'db'; },
  connectFirestoreEmulator: (_db: unknown, host: string, port: number) => { calls.log.push(['connectFirestoreEmulator', host, port]); },
  persistentLocalCache: () => 'cache', persistentMultipleTabManager: () => 'tabs',
  doc: (_db: unknown, ...p: string[]) => p.join('/'), collection: (_db: unknown, ...p: string[]) => p.join('/'),
  onSnapshot: (_ref: unknown, ...rest: unknown[]) => {
    const [next, error] = rest.filter((x) => typeof x === 'function') as [(s: unknown) => void, (e: unknown) => void];
    calls.snaps.push({ next, error });
    return () => undefined;
  },
  setDoc: async (path: string, data: unknown) => { if (calls.fail.setDoc) throw calls.fail.setDoc; calls.log.push(['setDoc', path, data]); },
  runTransaction: async (_db: unknown, fn: (tx: unknown) => Promise<void>) => {
    if (calls.hang) return new Promise(() => undefined);
    if (calls.fail.tx) throw calls.fail.tx;
    const op = (name: string) => (path: string, data?: unknown) => calls.log.push([name, path, data]);
    return fn({ set: op('set'), update: op('update'), delete: op('delete') });
  },
}));

import { firebaseAccountMaker } from './accountMaker';
import { firestoreAccessSource, firestoreUsersSource } from './accessStore';
import { initFirebase, senderIdFromAppId } from './firebase';

const ENV = { VITE_FIREBASE_API_KEY: 'demo-key', VITE_FIREBASE_AUTH_DOMAIN: 'demo-calfif.example', VITE_FIREBASE_PROJECT_ID: 'demo-calfif', VITE_FIREBASE_APP_ID: '1:123456:web:abc' };
const of = (name: string): unknown[][] => calls.log.filter((c) => c[0] === name);
const DOC = { email: 'test@example.com', role: 'user' as const, disabled: false, createdAt: 1 };

beforeEach(() => {
  calls.log.length = 0;
  calls.snaps.length = 0;
  calls.fail = {};
  calls.hang = false;
});
afterEach(() => { vi.useRealTimers(); });

describe('설정값으로 켜기', () => {
  it('실제 설정에서는 에뮬레이터에 붙지 않는다. 켜는 값은 꼭 "1"이다', () => {
    for (const v of [undefined, '', '0', 'true', ' 1']) initFirebase({ ...ENV, VITE_USE_EMULATOR: v });
    expect([...of('connectFirestoreEmulator'), ...of('connectAuthEmulator')]).toEqual([]);
    initFirebase({ ...ENV, VITE_USE_EMULATOR: '1' });
    expect(of('connectFirestoreEmulator')).toEqual([['connectFirestoreEmulator', '127.0.0.1', 8085]]);
    expect(of('connectAuthEmulator')).toEqual([['connectAuthEmulator', 'http://127.0.0.1:9095']]);
  });

  it('.env.local이 없어 값이 하나도 없어도 던지지 않는다(화면이 뜨고 로그인에서 알린다)', () => {
    expect(() => initFirebase({})).not.toThrow();
    expect(of('initializeApp')[0][1]).toEqual({ apiKey: undefined, authDomain: undefined, projectId: undefined, appId: undefined, messagingSenderId: undefined });
  });

  it.each([
    ['적은 것이 먼저', '999', '1:123456:web:abc', '999'], ['비었으면 앱 ID에서', '', '1:123456:web:abc', '123456'], ['앱 ID가 이상하면 없다', undefined, 'web:abc', undefined],
  ])('푸시의 보내는 쪽 번호: %s', (_name, sender, appId, want) => {
    initFirebase({ ...ENV, VITE_FIREBASE_APP_ID: appId, VITE_FIREBASE_MESSAGING_SENDER_ID: sender });
    expect(of('initializeApp')[0][1]).toMatchObject({ messagingSenderId: want });
  });

  it.each([[undefined], [''], ['1:'], ['1:abc:web:x'], ['2:123:web:x'], [' 1:123:web:x']])('앱 ID %j에서는 번호를 꺼내지 않는다', (id) => {
    expect(senderIdFromAppId(id)).toBeUndefined();
  });

  it('로그인 저장 자리: 위젯에서 연 화면은 localStorage부터, PC 앱은 IndexedDB부터, 웹은 기본', () => {
    initFirebase(ENV, { widget: true });
    initFirebase({ ...ENV, VITE_DESKTOP: '1' });
    expect(of('initializeAuth').map((c) => c[1])).toEqual([['localStorage', 'indexedDB'], ['indexedDB', 'localStorage']]);
    expect(of('getAuth')).toEqual([]);
    initFirebase(ENV);
    expect(of('getAuth')).toHaveLength(1);
  });

  it('긴 폴링은 하나만 켠다(둘을 같이 켜면 SDK가 던진다)', () => {
    initFirebase(ENV);
    initFirebase({ ...ENV, VITE_FORCE_LONG_POLLING: '1' });
    expect(of('initializeFirestore').map((c) => c[1])).toEqual([
      { localCache: 'cache', experimentalAutoDetectLongPolling: true }, { localCache: 'cache', experimentalForceLongPolling: true },
    ]);
  });
});

describe('계정 만들기', () => {
  it('두 번째 앱에서 메모리에만 로그인해 만들고, 로그아웃하고 지운다(관리자의 로그인은 그대로다)', async () => {
    const maker = firebaseAccountMaker({ projectId: 'demo-calfif' }, {});
    expect(await maker.create('a@example.com', 'demo-password')).toBe('create:a@example.com');
    expect(await maker.lookup('a@example.com', 'demo-password')).toBe('lookup:a@example.com');
    const names = of('initializeApp').map((c) => c[2]);
    expect(names.every((n) => typeof n === 'string' && n !== '')).toBe(true);
    expect(new Set(names).size).toBe(2);
    expect(of('initializeAuth').map((c) => c[1])).toEqual(['memory', 'memory']);
    expect(of('signOut')).toHaveLength(2);
    expect(of('deleteApp').map((c) => c[1])).toEqual(names);
    expect(of('connectAuthEmulator')).toEqual([]);
  });

  it('실패하면 코드만 던지고, 그때도 앱을 지운다. 뒷정리의 실패는 결과를 바꾸지 않는다', async () => {
    const maker = firebaseAccountMaker({}, { emulatorAuthUrl: 'http://127.0.0.1:9095' });
    calls.fail = { create: { code: 'auth/email-already-in-use', message: 'a@example.com' }, signOut: new Error('x') };
    await expect(maker.create('a@example.com', 'demo-password')).rejects.toEqual({ code: 'auth/email-already-in-use' });
    expect(of('deleteApp')).toHaveLength(1);
    expect(of('connectAuthEmulator')).toHaveLength(1);
    calls.fail = { signOut: new Error('x') };
    expect(await maker.create('b@example.com', 'demo-password')).toBe('create:b@example.com');
  });
});

describe('허가 문서', () => {
  it('내 문서를 읽어 상태와 함께 알리고, 모양이 틀리면 없는 것으로 본다', () => {
    const seen: unknown[] = [];
    const errors: string[] = [];
    firestoreAccessSource('db' as never).watch('u1', (s) => seen.push(s), (c) => errors.push(c));
    const snap = (data: unknown, fromCache = false) => ({ exists: () => data !== undefined, data: () => data, metadata: { fromCache, hasPendingWrites: false } });
    for (const s of [snap(undefined, true), snap(DOC), snap({ ...DOC, role: 'owner' })]) calls.snaps[0].next(s);
    calls.snaps[0].error({ code: 'permission-denied' });
    expect(seen).toEqual([{ doc: null, fromCache: true, hasPendingWrites: false }, { doc: DOC, fromCache: false, hasPendingWrites: false }, { doc: null, fromCache: false, hasPendingWrites: false }]);
    expect(errors).toEqual(['permission-denied']);
  });

  it('사용자 목록은 이메일 차례이고, 깨진 문서 하나가 나머지를 가리지 않는다', () => {
    const rows = vi.fn();
    firestoreUsersSource('db' as never).watchAll(rows, () => undefined);
    const d = (id: string, data: unknown) => ({ id, data: () => data });
    calls.snaps[0].next({ docs: [d('u2', { ...DOC, email: 'b@example.com' }), d('bad', {}), d('u1', { ...DOC, email: 'a@example.com' })] });
    expect(rows.mock.calls[0][0].map((r: { uid: string }) => r.uid)).toEqual(['u1', 'u2']);
  });

  it('목록 쓰기는 그 사람의 문서에만 하고, 중지는 다른 칸을 건드리지 않는다', async () => {
    const users = firestoreUsersSource('db' as never);
    await users.put('u1', DOC);
    await users.setDisabled('u1', true);
    await users.remove('u1');
    expect(calls.log).toEqual([['set', 'access/u1', DOC], ['update', 'access/u1', { disabled: true }], ['delete', 'access/u1', undefined]]);
  });

  it('연결이 없으면 10초 뒤에 실패로 끝난다. 오류에는 코드만 남는다', async () => {
    vi.useFakeTimers();
    calls.hang = true;
    const users = firestoreUsersSource('db' as never);
    const waiting = expect(users.put('u1', DOC)).rejects.toEqual({ code: 'unavailable' });
    await vi.advanceTimersByTimeAsync(10_000);
    await waiting;
    calls.hang = false;
    calls.fail.tx = Object.assign(new Error('x'), { code: 'permission-denied' });
    await expect(users.remove('u1')).rejects.toEqual({ code: 'permission-denied' });
    calls.fail.setDoc = new Error('코드 없음');
    await expect(firestoreAccessSource('db' as never).claimAdmin('u1', 'test@example.com')).rejects.toEqual({ code: 'unknown' });
  });
});
