import { doc, onSnapshot, setDoc, type Firestore } from 'firebase/firestore';
import { parseLook, type LookRemote } from './look';

/** 고른 테마의 문서(users/{uid}/data/look). 읽을 권한이 없거나 들을 수 없으면 이 기기의 것만 쓴다. */
export function firestoreLookRemote(db: Firestore, uid: string): LookRemote {
  const ref = doc(db, 'users', uid, 'data', 'look');
  return {
    // 문서가 없다는 답은 서버가 한 것만 믿는다. 연결이 없을 때도 "없음"이 오므로 metadata의 변화까지 듣는다.
    watch: (onLook) => onSnapshot(ref, { includeMetadataChanges: true }, (snap) => {
      if (!snap.exists()) {
        if (!snap.metadata.fromCache) onLook('none');
        return;
      }
      const look = parseLook(snap.data());
      if (look) onLook(look);
    }, () => {}),
    save: (look) => setDoc(ref, { skin: look.skin, at: look.at }),
  };
}
