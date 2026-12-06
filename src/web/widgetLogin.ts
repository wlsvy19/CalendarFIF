/**
 * 위젯에서 연 달력(Scriptable 안의 웹 화면)이 위젯의 로그인을 이어받는다.
 * 2026-12-06 사용자: "위젯눌러서들어갈때 로그인하라고 자꾸뜨는데 이거 로그인 계속 되게 해라 그냥".
 * Scriptable의 웹 화면은 웹앱의 로그인을 오래 기억하지 못한다(까닭은 iOS 쪽이라 확인하지 못했다). 위젯 스크립트는 키체인에 자기 로그인
 * (갱신 토큰과 계정 ID)을 갖고 있으므로, 달력을 열 때 그것을 주소의 # 뒤에 붙여 넘긴다(src/widget/main.ts의 withLogin).
 * # 뒤는 서버로 가지 않는다. 이 화면은 Firebase Auth가 시작하기 전에 그것을 Auth가 저장해 두는 자리(localStorage)에 적고 주소에서 지운다.
 * Auth는 시작할 때 저장된 사용자를 찾아 갱신 토큰으로 새 토큰을 받는다. 토큰이 죽었으면 전처럼 로그인 화면이 나온다.
 * 적는 모양은 Firebase JS SDK가 저장하는 사용자(UserImpl._fromJSON이 읽는 것)를 따른다. SDK를 올린 뒤 위젯에서 연 달력이 로그인을 묻으면 여기를 본다.
 */

/** src/widget/main.ts의 LOGIN_HASH와 같아야 한다. */
export const LOGIN_HASH = 'wl';

type Place = { search: string; hash: string; pathname: string };
type Store = Pick<Storage, 'getItem' | 'setItem'>;

/** 주소의 # 부분에서 넘겨받은 로그인을 꺼낸다. 남는 #(날짜 등)도 준다. */
export function takeLogin(hash: string): { uid: string; refreshToken: string; rest: string } | null {
  const body = hash.startsWith('#') ? hash.slice(1) : hash;
  if (body === '') return null;
  const parts = body.split('&');
  let found: { uid: string; refreshToken: string } | null = null;
  const rest: string[] = [];
  for (const p of parts) {
    if (p.startsWith(`${LOGIN_HASH}=`)) {
      const v = p.slice(LOGIN_HASH.length + 1);
      const dot = v.indexOf('.');
      if (dot > 0) {
        try {
          const uid = decodeURIComponent(v.slice(0, dot));
          const refreshToken = decodeURIComponent(v.slice(dot + 1));
          if (uid !== '' && refreshToken !== '') found = { uid, refreshToken };
        } catch {
          // 잘못된 글이면 버린다(주소에서는 지운다).
        }
      }
      continue;
    }
    rest.push(p);
  }
  if (!found && rest.length === parts.length) return null;
  return { uid: found?.uid ?? '', refreshToken: found?.refreshToken ?? '', rest: rest.length ? `#${rest.join('&')}` : '' };
}

/**
 * 위젯에서 연 화면이고 주소에 로그인이 붙어 왔으면 Auth의 저장 자리에 적고 주소에서 지운다. 적었으면 true.
 * 같은 계정이 이미 적혀 있으면 갱신 토큰만 바꾼다(받아 둔 토큰은 그대로 쓰게).
 */
export function adoptWidgetLogin(place: Place, store: Store, apiKey: string | undefined, replaceUrl: (url: string) => void): boolean {
  if (!/(?:^\?|&)via=widget(?:&|$)/.test(place.search)) return false;
  const got = takeLogin(place.hash);
  if (!got) return false;
  replaceUrl(`${place.pathname}${place.search}${got.rest}`);
  if (!apiKey || got.uid === '') return false;
  const key = `firebase:authUser:${apiKey}:[DEFAULT]`;
  try {
    type Saved = { uid?: unknown; stsTokenManager?: Record<string, unknown> };
    let saved = null as Saved | null;
    try {
      saved = JSON.parse(store.getItem(key) ?? 'null') as Saved | null;
    } catch {
      saved = null;
    }
    if (saved && saved.uid === got.uid && saved.stsTokenManager && typeof saved.stsTokenManager === 'object') {
      if (saved.stsTokenManager.refreshToken === got.refreshToken) return true;
      store.setItem(key, JSON.stringify({ ...saved, stsTokenManager: { refreshToken: got.refreshToken } }));
      return true;
    }
    store.setItem(
      key,
      JSON.stringify({
        uid: got.uid,
        emailVerified: false,
        isAnonymous: false,
        providerData: [],
        stsTokenManager: { refreshToken: got.refreshToken },
        apiKey,
        appName: '[DEFAULT]',
      }),
    );
    return true;
  } catch {
    return false; // 저장소를 쓸 수 없으면 전처럼 로그인 화면이 나온다
  }
}
