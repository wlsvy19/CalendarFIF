import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, deleteDoc, deleteField, doc, getDoc, getDocs, setDoc, updateDoc } from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, it } from 'vitest';
import type { Firestore } from 'firebase/firestore';
import { OWNER, USER, anonDb, createEnv, otherDb, ownerDb, seedDocs, userDb } from './env';

let env: RulesTestEnvironment;
beforeAll(async () => { env = await createEnv(); });
beforeEach(async () => { await env.clearFirestore(); });
afterAll(async () => { await env.cleanup(); });

const month = `users/${OWNER}/months/2026-11`;

it('소유자는 자기 달 문서를 읽고 쓴다', async () => {
  const db = ownerDb(env);
  await assertSucceeds(setDoc(doc(db, month), { days: {} }));
  await assertSucceeds(getDoc(doc(db, month)));
});
it('다른 계정은 소유자의 문서도 자기 문서도 쓰지 못한다', async () => {
  const db = otherDb(env);
  await assertFails(getDoc(doc(db, month)));
  await assertFails(setDoc(doc(db, month), { days: {} }));
  await assertFails(setDoc(doc(db, 'users/someone-else/months/2026-11'), { days: {} }));
});
it('로그인하지 않으면 읽지 못한다', async () => {
  await assertFails(getDoc(doc(anonDb(env), month)));
});
it('달 형식이 아니거나 다른 경로면 소유자도 쓰지 못한다', async () => {
  const db = ownerDb(env);
  await assertFails(setDoc(doc(db, `users/${OWNER}/months/nov`), { days: {} }));
  await assertFails(setDoc(doc(db, `users/${OWNER}/notes/x`), { a: 1 }));
  await assertFails(getDoc(doc(db, 'other/x')));
});

// 검색(2026-12-04 사용자: "돋보기 모양"으로 조회)은 자기 달 문서를 한 번에 목록으로 읽는다.
it('소유자와 허가된 사용자는 자기 달 문서를 목록으로 읽고, 남의 것은 목록으로도 읽지 못한다', async () => {
  await seedDocs(env, { [`access/${USER}`]: grant('user@example.com'), [month]: { days: {} }, [`users/${OWNER}/months/2025-01`]: { days: {} }, [`users/${USER}/months/2026-11`]: { days: {} } });
  const owned = await assertSucceeds(getDocs(collection(ownerDb(env), `users/${OWNER}/months`)));
  if (owned.size !== 2) throw new Error(`목록 수 ${owned.size}`);
  await assertSucceeds(getDocs(collection(userDb(env), `users/${USER}/months`)));
  await assertFails(getDocs(collection(userDb(env), `users/${OWNER}/months`)));
  await assertFails(getDocs(collection(otherDb(env), `users/${OWNER}/months`)));
});

const userMonth = `users/${USER}/months/2026-11`;
const thirdMonth = 'users/third-uid/months/2026-11';
const grant = (email: string, extra: Record<string, unknown> = {}) => ({
  email, role: 'user', disabled: false, createdAt: 1700000000000, ...extra,
});
const ownerAccess = { email: 'test@example.com', role: 'admin', disabled: false, createdAt: 1700000000000 };

it('허가된 사용자는 자기 달 문서를 읽고 쓴다', async () => {
  await seedDocs(env, { [`access/${USER}`]: grant('user@example.com') });
  const db = userDb(env);
  await assertSucceeds(setDoc(doc(db, userMonth), { days: {} }));
  await assertSucceeds(getDoc(doc(db, userMonth)));
});
it('허가된 사용자도 소유자나 허가된 제3자의 달 문서는 읽고 쓰지 못한다', async () => {
  await seedDocs(env, {
    [`access/${USER}`]: grant('user@example.com'),
    'access/third-uid': grant('third@example.com'),
    [thirdMonth]: { days: {} },
    [month]: { days: {} },
  });
  const db = userDb(env);
  await assertFails(getDoc(doc(db, month)));
  await assertFails(setDoc(doc(db, month), { days: {} }));
  await assertFails(getDoc(doc(db, thirdMonth)));
  await assertFails(setDoc(doc(db, thirdMonth), { days: {} }));
});
it('사용 허가 문서가 없는 계정은 자기 달 문서도 읽고 쓰지 못한다', async () => {
  const db = userDb(env);
  await assertFails(getDoc(doc(db, userMonth)));
  await assertFails(setDoc(doc(db, userMonth), { days: {} }));
});
it('사용 중지된 사용자는 자기 달 문서를 읽고 쓰지 못한다', async () => {
  await seedDocs(env, { [`access/${USER}`]: grant('user@example.com', { disabled: true }) });
  const db = userDb(env);
  await assertFails(getDoc(doc(db, userMonth)));
  await assertFails(setDoc(doc(db, userMonth), { days: {} }));
});
it('소유자는 다른 사용자의 달 문서를 읽고 쓰지 못한다', async () => {
  await seedDocs(env, { [`access/${USER}`]: grant('user@example.com'), [userMonth]: { days: {} } });
  const db = ownerDb(env);
  await assertFails(getDoc(doc(db, userMonth)));
  await assertFails(setDoc(doc(db, userMonth), { days: {} }));
});
it('소유자는 사용자의 허가 문서를 만들고 고치고 지우고, 목록을 본다', async () => {
  const db = ownerDb(env);
  const ref = doc(db, `access/${USER}`);
  await assertSucceeds(setDoc(ref, grant('user@example.com')));
  await assertSucceeds(setDoc(ref, grant('user@example.com', { disabled: true })));
  await assertSucceeds(getDocs(collection(db, 'access')));
  await assertSucceeds(deleteDoc(ref));
});
it('사용자는 자기 허가 문서만 읽고, 목록과 모든 쓰기는 거절된다', async () => {
  await seedDocs(env, {
    [`access/${USER}`]: grant('user@example.com'),
    'access/third-uid': grant('third@example.com'),
  });
  const db = userDb(env);
  await assertSucceeds(getDoc(doc(db, `access/${USER}`)));
  await assertFails(getDoc(doc(db, 'access/third-uid')));
  await assertFails(getDocs(collection(db, 'access')));
  await assertFails(setDoc(doc(db, 'access/third-uid'), grant('third@example.com')));
  await assertFails(setDoc(doc(db, `access/${USER}`), grant('user@example.com', { disabled: false })));
  await assertFails(setDoc(doc(db, `access/${USER}`), grant('user@example.com', { role: 'admin' })));
  await assertFails(updateDoc(doc(db, `access/${USER}`), { disabled: false }));
  await assertFails(deleteDoc(doc(db, `access/${USER}`)));
  await assertFails(deleteDoc(doc(db, 'access/third-uid')));
  // 아직 없는 문서를 새로 만드는 시도
  await assertFails(setDoc(doc(db, 'access/new-uid'), grant('new@example.com')));
});
it('가입만 한 낯선 계정은 자기 허가 문서를 스스로 만들지 못한다', async () => {
  const db = otherDb(env);
  await assertFails(setDoc(doc(db, 'access/someone-else'), grant('x@example.com')));
  await assertFails(setDoc(doc(db, 'access/someone-else'), grant('x@example.com', { role: 'admin' })));
  await assertFails(setDoc(doc(db, `users/someone-else/months/2026-11`), { days: {} }));
});
it('소유자의 관리자 허가 문서는 사용자 역할이나 사용 중지로 고쳐지지 않는다', async () => {
  await seedDocs(env, { [`access/${OWNER}`]: ownerAccess });
  const ref = doc(ownerDb(env), `access/${OWNER}`);
  await assertFails(setDoc(ref, { ...ownerAccess, role: 'user' }));
  await assertFails(setDoc(ref, { ...ownerAccess, disabled: true }));
  await assertFails(updateDoc(ref, { role: 'user' }));
  await assertFails(updateDoc(ref, { disabled: true }));
  await assertSucceeds(updateDoc(ref, { email: 'new@example.com' }));
});
it('달 컬렉션 목록은 소유자와 허가된 사용자가 자기 것만 읽는다', async () => {
  // 검색(2026-12-04 사용자: "돋보기 모양"으로 조회)이 자기 달 문서를 한 번에 목록으로 읽는다. 그 전에는 목록 읽기를 모두 막았다.
  await seedDocs(env, {
    [`access/${USER}`]: grant('user@example.com'),
    'access/off-uid': grant('off@example.com', { disabled: true }),
    [month]: { days: {} },
    [`users/${OWNER}/months/2025-01`]: { days: {} },
    [userMonth]: { days: {} },
  });
  const off = env.authenticatedContext('off-uid').firestore() as unknown as Firestore;
  const owned = await assertSucceeds(getDocs(collection(ownerDb(env), `users/${OWNER}/months`)));
  if (owned.size !== 2) throw new Error(`목록 수 ${owned.size}`);
  await assertSucceeds(getDocs(collection(userDb(env), `users/${USER}/months`)));
  await assertFails(getDocs(collection(off, 'users/off-uid/months')));
  await assertFails(getDocs(collection(otherDb(env), 'users/someone-else/months')));
  await assertFails(getDocs(collection(userDb(env), `users/${OWNER}/months`)));
});
it('허가된 두 사용자는 서로의 달 문서를 읽고 쓰지 못한다', async () => {
  const aMonth = 'users/user-a/months/2026-11';
  const bMonth = 'users/user-b/months/2026-11';
  await seedDocs(env, {
    'access/user-a': grant('a@example.com'),
    'access/user-b': grant('b@example.com'),
    [aMonth]: { days: {} },
    [bMonth]: { days: {} },
  });
  const a = env.authenticatedContext('user-a').firestore() as unknown as Firestore;
  const b = env.authenticatedContext('user-b').firestore() as unknown as Firestore;
  await assertSucceeds(getDoc(doc(a, aMonth)));
  await assertSucceeds(getDoc(doc(b, bMonth)));
  await assertFails(getDoc(doc(a, bMonth)));
  await assertFails(setDoc(doc(a, bMonth), { days: {} }));
  await assertFails(getDoc(doc(b, aMonth)));
  await assertFails(setDoc(doc(b, aMonth), { days: {} }));
});
it('소유자는 자기 허가 문서를 관리자로 만들 수 있고, 다른 값이나 삭제는 거절된다', async () => {
  const db = ownerDb(env);
  const ref = doc(db, `access/${OWNER}`);
  await assertFails(setDoc(ref, { ...ownerAccess, role: 'user' }));
  await assertFails(setDoc(ref, { ...ownerAccess, disabled: true }));
  await assertSucceeds(setDoc(ref, ownerAccess));
  await assertFails(deleteDoc(ref));
});
it('소유자도 사용자의 허가 문서를 관리자 역할로 만들지 못한다', async () => {
  await assertFails(setDoc(doc(ownerDb(env), `access/${USER}`), grant('user@example.com', { role: 'admin' })));
});
it('허가 문서의 모양이 틀리면 소유자도 쓰지 못한다', async () => {
  const db = ownerDb(env);
  const ref = doc(db, `access/${USER}`);
  const { createdAt: _drop, ...missing } = grant('user@example.com');
  await assertFails(setDoc(ref, missing));
  await assertFails(setDoc(ref, grant('user@example.com', { extra: 1 })));
  await assertFails(setDoc(ref, grant('')));
  await assertFails(setDoc(ref, grant('user@example.com', { disabled: 'no' })));
  await assertFails(setDoc(ref, grant('user@example.com', { createdAt: 'today' })));
  await assertFails(setDoc(ref, grant('user@example.com', { role: 'owner' })));
  await assertFails(setDoc(ref, grant('a'.repeat(321))));
  await assertFails(setDoc(ref, grant('user@example.com', { email: 42 })));
  await assertSucceeds(setDoc(ref, grant('user@example.com')));
});
it('로그인하지 않으면 사용 허가 문서를 읽지 못한다', async () => {
  await seedDocs(env, { [`access/${USER}`]: grant('user@example.com') });
  const db = anonDb(env);
  await assertFails(getDoc(doc(db, `access/${USER}`)));
  await assertFails(getDocs(collection(db, 'access')));
});

const ev = { items: {}, updatedAt: 1 };
it('소유자는 자기 events 문서를 읽고 쓴다', async () => {
  const db = ownerDb(env);
  await assertSucceeds(setDoc(doc(db, `users/${OWNER}/data/events`), ev));
  await assertSucceeds(getDoc(doc(db, `users/${OWNER}/data/events`)));
});
it('events 말고 다른 data 문서는 못 쓴다', async () => {
  const db = ownerDb(env);
  await assertFails(setDoc(doc(db, `users/${OWNER}/data/other`), ev));
  await assertFails(getDoc(doc(db, `users/${OWNER}/data/other`)));
});
it('허가된 사용자는 자기 events만, 중지된 사용자는 못 쓴다', async () => {
  await seedDocs(env, {
    [`access/${USER}`]: grant('user@example.com'),
    'access/off-uid': grant('off@example.com', { disabled: true }),
  });
  const db = userDb(env);
  await assertSucceeds(setDoc(doc(db, `users/${USER}/data/events`), ev));
  await assertSucceeds(getDoc(doc(db, `users/${USER}/data/events`)));
  await assertFails(setDoc(doc(db, `users/${OWNER}/data/events`), ev));
  const off = env.authenticatedContext('off-uid').firestore() as unknown as Firestore;
  await assertFails(setDoc(doc(off, 'users/off-uid/data/events'), ev));
  await assertFails(getDoc(doc(off, 'users/off-uid/data/events')));
});
it('다른 계정의 events는 못 읽는다', async () => {
  await seedDocs(env, { [`users/${OWNER}/data/events`]: ev });
  await assertFails(getDoc(doc(otherDb(env), `users/${OWNER}/data/events`)));
  await assertFails(getDoc(doc(anonDb(env), `users/${OWNER}/data/events`)));
  await assertFails(getDoc(doc(otherDb(env), 'users/someone-else/data/events')));
});

const lookPath = `users/${OWNER}/data/look`;
it('소유자는 고른 테마를 쓰고 읽는다. 모양이 다르거나 지우는 것은 안 된다', async () => {
  const db = ownerDb(env);
  await assertSucceeds(setDoc(doc(db, lookPath), { skin: 'sea', at: 1700000000000 }));
  await assertSucceeds(setDoc(doc(db, lookPath), { skin: 'cyber', at: 1700000000001 }));
  await assertSucceeds(getDoc(doc(db, lookPath)));
  for (const bad of [{ skin: 'sea' }, { at: 1 }, { skin: 'sea', at: 'now' }, { skin: 5, at: 1 }, { skin: '', at: 1 }, { skin: 'x'.repeat(21), at: 1 }, { skin: 'sea', at: 1, more: 1 }]) await assertFails(setDoc(doc(db, lookPath), bad));
  await assertFails(deleteDoc(doc(db, lookPath)));
});
it('다른 계정과 중지된 사용자는 고른 테마를 읽고 쓰지 못한다', async () => {
  await seedDocs(env, { [lookPath]: { skin: 'sea', at: 1 }, 'access/off-uid': grant('off@example.com', { disabled: true }) });
  await assertFails(getDoc(doc(otherDb(env), lookPath)));
  await assertFails(setDoc(doc(otherDb(env), lookPath), { skin: 'city', at: 2 }));
  await assertFails(getDoc(doc(anonDb(env), lookPath)));
});

const pushPath = `users/${OWNER}/data/push`;
const device = { token: 'fcm-token-example', label: '아이폰', at: 1 };
it('소유자는 push 문서에 기기와 시험 요청을 쓰고 읽고 지운다', async () => {
  const db = ownerDb(env);
  await assertSucceeds(setDoc(doc(db, pushPath), { devices: { AAAAAAAAAAAAAAAAAAAA: device } }, { merge: true }));
  await assertSucceeds(setDoc(doc(db, pushPath), { testAt: 1700000000000 }, { merge: true }));
  await assertSucceeds(getDoc(doc(db, pushPath)));
  await assertSucceeds(updateDoc(doc(db, pushPath), { 'devices.AAAAAAAAAAAAAAAAAAAA': deleteField() }));
  await assertSucceeds(deleteDoc(doc(db, pushPath)));
});
it('웹앱은 push 문서의 sender를 쓰지 못하고, 모르는 칸이나 너무 많은 기기도 쓰지 못한다', async () => {
  await seedDocs(env, { [pushPath]: { devices: {}, sender: { at: 1, testAt: 0, error: '' } } });
  const db = ownerDb(env);
  await assertFails(setDoc(doc(db, pushPath), { sender: { at: 2, testAt: 0, error: '' } }, { merge: true }));
  await assertFails(setDoc(doc(db, `users/${OWNER}/data/push2`), { devices: {} }));
  await assertFails(setDoc(doc(db, pushPath), { other: 1 }, { merge: true }));
  await assertFails(setDoc(doc(db, pushPath), { testAt: 'now' }, { merge: true }));
  const many: Record<string, unknown> = {};
  for (let i = 0; i < 6; i += 1) many[`A${String(i).padStart(19, '0')}`] = device;
  await assertFails(setDoc(doc(db, pushPath), { devices: many }, { merge: true }));
  // sender가 있는 문서에 기기를 더하는 것은 된다.
  await assertSucceeds(setDoc(doc(db, pushPath), { devices: { AAAAAAAAAAAAAAAAAAAA: device } }, { merge: true }));
  // 새로 만들 때 sender를 넣지 못한다.
  await assertFails(setDoc(doc(db, `users/${OWNER}/data/push`), { devices: {}, testAt: 1, sender: { at: 1 } }));
});
it('다른 계정과 중지된 사용자는 push 문서를 읽고 쓰지 못한다', async () => {
  await seedDocs(env, { [pushPath]: { devices: { AAAAAAAAAAAAAAAAAAAA: device } }, 'access/off-uid': grant('off@example.com', { disabled: true }) });
  await assertFails(getDoc(doc(otherDb(env), pushPath)));
  await assertFails(setDoc(doc(otherDb(env), pushPath), { testAt: 1 }, { merge: true }));
  await assertFails(getDoc(doc(anonDb(env), pushPath)));
  const off = env.authenticatedContext('off-uid').firestore() as unknown as Firestore;
  await assertFails(setDoc(doc(off, 'users/off-uid/data/push'), { testAt: 1 }));
});
