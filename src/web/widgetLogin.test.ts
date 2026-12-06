import { describe, expect, it } from 'vitest';
import { adoptWidgetLogin, takeLogin } from './widgetLogin';

const KEY = 'firebase:authUser:key-test:[DEFAULT]';
const memStore = (init: Record<string, string> = {}) => {
  const m = new Map(Object.entries(init));
  return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};

describe('takeLogin', () => {
  it('# 뒤의 로그인을 꺼내고 나머지를 남긴다', () => {
    expect(takeLogin('#wl=owner-test-uid.tok%2Fen')).toEqual({ uid: 'owner-test-uid', refreshToken: 'tok/en', rest: '' });
    expect(takeLogin('#2026-12-06&wl=u.t')).toEqual({ uid: 'u', refreshToken: 't', rest: '#2026-12-06' });
    expect(takeLogin('#2026-12-06')).toBeNull();
    expect(takeLogin('')).toBeNull();
  });
  it('잘못된 값은 버리고 주소에서는 지운다', () => {
    expect(takeLogin('#wl=nodot')).toEqual({ uid: '', refreshToken: '', rest: '' });
  });
});

describe('adoptWidgetLogin', () => {
  const place = { pathname: '/', search: '?via=widget&t=1', hash: '#wl=owner-test-uid.refresh-1' };

  it('위젯에서 연 화면이면 Auth의 저장 자리에 적고 주소에서 지운다', () => {
    const store = memStore();
    const urls: string[] = [];
    expect(adoptWidgetLogin(place, store, 'key-test', (u) => urls.push(u))).toBe(true);
    expect(urls).toEqual(['/?via=widget&t=1']);
    const saved = JSON.parse(store.m.get(KEY)!);
    expect(saved).toMatchObject({ uid: 'owner-test-uid', emailVerified: false, isAnonymous: false, stsTokenManager: { refreshToken: 'refresh-1' }, appName: '[DEFAULT]' });
  });

  it('위젯에서 연 화면이 아니면 아무것도 하지 않는다', () => {
    const store = memStore();
    const urls: string[] = [];
    expect(adoptWidgetLogin({ ...place, search: '?t=1' }, store, 'key-test', (u) => urls.push(u))).toBe(false);
    expect(urls).toEqual([]);
    expect(store.m.size).toBe(0);
  });

  it('같은 계정이 적혀 있으면 갱신 토큰만 바꾼다', () => {
    const before = { uid: 'owner-test-uid', email: 'test@example.com', emailVerified: true, isAnonymous: false, stsTokenManager: { refreshToken: 'old', accessToken: 'a', expirationTime: 5 } };
    const store = memStore({ [KEY]: JSON.stringify(before) });
    adoptWidgetLogin(place, store, 'key-test', () => {});
    expect(JSON.parse(store.m.get(KEY)!)).toEqual({ ...before, stsTokenManager: { refreshToken: 'refresh-1' } });
  });

  it('같은 토큰이면 그대로 둔다', () => {
    const before = JSON.stringify({ uid: 'owner-test-uid', stsTokenManager: { refreshToken: 'refresh-1', accessToken: 'a' } });
    const store = memStore({ [KEY]: before });
    adoptWidgetLogin(place, store, 'key-test', () => {});
    expect(store.m.get(KEY)).toBe(before);
  });
});
