import { initializeApp, type FirebaseApp } from 'firebase/app';
import { browserLocalPersistence, connectAuthEmulator, getAuth, indexedDBLocalPersistence, initializeAuth, type Auth } from 'firebase/auth';
import {
  connectFirestoreEmulator,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  type Firestore,
} from 'firebase/firestore';

/** 앱 ID(1:<프로젝트 번호>:web:...)에서 FCM의 보내는 쪽 번호(프로젝트 번호)를 꺼낸다. 없으면 undefined. */
export function senderIdFromAppId(appId: string | undefined): string | undefined {
  const m = /^1:(\d+):/.exec(appId ?? '');
  return m ? m[1] : undefined;
}

// app은 사용자 추가가 두 번째 앱 인스턴스를 같은 설정(app.options)으로 만들 때 쓴다.
export type FirebaseHandles = { app: FirebaseApp; auth: Auth; db: Firestore };

/**
 * widget: 위젯에서 연 화면(Scriptable 안). 로그인 저장 자리를 localStorage부터 본다. 위젯이 넘긴 로그인은 localStorage에 적히는데
 * (widgetLogin.ts), 기본 순서(IndexedDB부터)면 IndexedDB에 남은 옛 사용자가 있을 때 그것이 먼저 잡혀 넘긴 로그인이 쓰이지 않는다.
 * 위젯이 늘 쓰는 살아 있는 토큰을 먼저 쓰게 한다.
 */
export function initFirebase(env: Record<string, string | undefined>, opts: { widget?: boolean } = {}): FirebaseHandles {
  const app = initializeApp({
    apiKey: env.VITE_FIREBASE_API_KEY,
    authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
    projectId: env.VITE_FIREBASE_PROJECT_ID,
    appId: env.VITE_FIREBASE_APP_ID,
    // 푸시 알림(FCM)이 쓴다. 따로 적지 않았으면 앱 ID에서 꺼낸다.
    messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID || senderIdFromAppId(env.VITE_FIREBASE_APP_ID),
  });
  const forceLongPolling = env.VITE_FORCE_LONG_POLLING === '1';
  const db = initializeFirestore(app, {
    localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
    ...(forceLongPolling ? { experimentalForceLongPolling: true } : { experimentalAutoDetectLongPolling: true }),
  });
  // PC 앱은 팝업과 리디렉트 처리기 없이 만든다. 그 처리기가 Auth 도메인의 페이지를 읽기 때문이다.
  const auth =
    env.VITE_DESKTOP === '1'
      ? initializeAuth(app, { persistence: [indexedDBLocalPersistence, browserLocalPersistence] })
      : opts.widget
        ? initializeAuth(app, { persistence: [browserLocalPersistence, indexedDBLocalPersistence] })
        : getAuth(app);
  if (env.VITE_USE_EMULATOR === '1') {
    connectFirestoreEmulator(db, '127.0.0.1', 8085);
    connectAuthEmulator(auth, 'http://127.0.0.1:9095', { disableWarnings: true });
  }
  return { app, auth, db };
}
