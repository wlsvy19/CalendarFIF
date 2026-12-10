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

/**
 * 토큰이 정말 죽었다는 Auth 오류(이때만 로그아웃해 로그인 화면을 보인다). SDK가 사용자를 지우는 둘(user-token-expired, user-disabled)에
 * 갱신 토큰 자체가 틀린 것들을 더했다. 그 밖(too-many-requests, internal-error, 네트워크 등)은 잠깐의 일이라 로그인을 그대로 둔다.
 * 0.9.56은 네트워크 오류만 빼고 모두 로그아웃시켰다. 2026-12-10 사용자: "위젯 눌러서 들어가면 종종 로그인 하라고 뜨던데 … 하루에 한번정도".
 */
const DEAD_CODES = new Set(['auth/user-token-expired', 'auth/user-disabled', 'auth/invalid-user-token', 'auth/invalid-refresh-token', 'auth/user-not-found']);
export function loginIsDead(code: unknown): boolean {
  return typeof code === 'string' && DEAD_CODES.has(code);
}

/** 위젯에서 연 화면의 로그인 이어받기가 어떻게 됐는지(로그인 화면에 까닭을 적는다). sessionStorage의 이 키에 둔다. */
export const LOGIN_NOTE_KEY = 'calfif.widgetLogin';
export type LoginNote = 'none' | 'adopted' | 'unsaved' | `dead:${string}`;

/** 위젯에서 연 화면에 로그인 화면이 나올 때 그 밑에 적을 까닭. 위젯에서 연 화면이 아니면(note가 null) 빈 글. */
export function loginNoteText(note: string | null): string {
  if (note === null || note === '') return '';
  if (note === 'none') return '위젯이 로그인을 넘기지 않았습니다. 위젯이 로그아웃 상태인지 Scriptable의 메뉴에서 보세요.';
  if (note === 'unsaved') return '이 화면이 넘겨받은 로그인을 저장하지 못했습니다.';
  if (note.startsWith('dead:')) return `위젯의 로그인이 거절됐습니다(${note.slice(5)}). 위젯도 다시 로그인해야 합니다.`;
  return '넘겨받은 로그인이 사라졌습니다.';
}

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
export function adoptWidgetLogin(
  place: Place,
  store: Store,
  apiKey: string | undefined,
  replaceUrl: (url: string) => void,
  note: (n: LoginNote) => void = () => {},
): boolean {
  if (!/(?:^\?|&)via=widget(?:&|$)/.test(place.search)) return false;
  const got = takeLogin(place.hash);
  if (!got) {
    note('none');
    return false;
  }
  replaceUrl(`${place.pathname}${place.search}${got.rest}`);
  if (!apiKey || got.uid === '') {
    note('none');
    return false;
  }
  const ok = writeLogin(store, apiKey, got);
  note(ok ? 'adopted' : 'unsaved');
  return ok;
}

function writeLogin(store: Store, apiKey: string, got: { uid: string; refreshToken: string }): boolean {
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
