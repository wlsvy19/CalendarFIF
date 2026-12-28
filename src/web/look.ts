/**
 * 고른 테마를 서버의 문서 하나(users/{uid}/data/look)로 나눈다. 아이폰에서는 홈 화면 앱과 위젯에서 연 달력의 저장소가 따로이고
 * 위젯은 둘 다 읽지 못한다. 그래서 고른 테마를 여기 적어 셋이 같은 테마를 쓴다(2026-12-28 사용자: "모바일 위젯에는 테마 적용 안되고 있어").
 * PC 앱은 테마를 따로 고른다(appearance.ts). 여기를 읽지도 쓰지도 않는다.
 * 나중에 고른 것이 이긴다(at, 밀리초). 위젯도 이 파일의 parseLook과 newerLook을 쓴다.
 */
import { SKIN_IDS, type SkinId } from './appearance';
import type { KeyValueStore } from '../sync/outbox';

export type Look = { skin: SkinId; at: number };

/** 서버 문서나 보관해 둔 것을 읽는다. 모르는 테마(새 버전이 적은 것)나 모양이 다른 것은 null. */
export function parseLook(raw: unknown): Look | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { skin, at } = raw as { skin?: unknown; at?: unknown };
  const id = SKIN_IDS.find((s) => s === skin);
  return id !== undefined && typeof at === 'number' && Number.isFinite(at) && at >= 0 ? { skin: id, at } : null;
}

export const newerLook = (a: Look | null, b: Look | null): Look | null => (a && b ? (b.at > a.at ? b : a) : a ?? b);

export type LookRemote = {
  /** 서버의 문서를 듣는다. 문서가 없다고 서버가 답했으면 'none'. 읽지 못하는 모양이면 부르지 않는다. */
  watch(onLook: (look: Look | 'none') => void): () => void;
  save(look: Look): Promise<void>;
};

const keyOf = (uid: string): string => `calfif.look.${uid}`;

export class LookSync {
  private mine: Look;
  /** 이 화면에서 올린 것의 at. 서버가 거절하면 되돌아온 문서를 또 듣게 되므로 같은 것을 두 번 올리지 않는다. */
  private sent = -1;
  constructor(private deps: {
    remote: LookRemote;
    storage: KeyValueStore;
    uid: string;
    now(): number;
    /** 이 기기의 설정에 든 테마. */
    skin: SkinId;
    /** 다른 곳에서 고른 테마를 이 화면에 건다. */
    show(skin: SkinId): void;
  }) {
    this.mine = this.saved(deps.skin);
  }

  /** 고른 때를 적어 둔 것. 없거나 설정의 테마와 다르면(이 기능이 없던 버전에서 골랐다) 언제 골랐는지 모르는 것(0)으로 본다. */
  private saved(skin: SkinId): Look {
    try {
      const look = parseLook(JSON.parse(this.deps.storage.getItem(keyOf(this.deps.uid)) ?? 'null'));
      if (look?.skin === skin) return look;
    } catch {
      // 깨진 것은 없는 것으로 본다.
    }
    return { skin, at: 0 };
  }

  private keep(look: Look): void {
    this.mine = look;
    try {
      this.deps.storage.setItem(keyOf(this.deps.uid), JSON.stringify(look));
    } catch {
      // 저장소가 막힌 브라우저: 다음에 열 때 서버의 것을 따른다.
    }
  }

  current(): Look {
    return this.mine;
  }

  start(): () => void {
    return this.deps.remote.watch((got) => {
      if (got === 'none') {
        // 서버에 아직 아무것도 없다. 이 기기에서 전에 고른 테마가 있으면 올린다(기본값이면 다른 기기가 고른 것이 먼저 오게 둔다).
        if (this.mine.skin !== 'default' && this.mine.at === 0) this.keep({ skin: this.mine.skin, at: this.deps.now() });
        if (this.mine.at > 0) this.send();
        return;
      }
      if (got.at > this.mine.at) {
        const changed = got.skin !== this.mine.skin;
        this.keep(got);
        if (changed) this.deps.show(got.skin);
      } else if (got.at < this.mine.at && got.skin !== this.mine.skin) {
        this.send(); // 이 기기에서 나중에 고른 것이 올라가지 못했다
      }
    });
  }

  private send(): void {
    if (this.sent === this.mine.at) return;
    this.sent = this.mine.at;
    this.deps.remote.save(this.mine).catch(() => {});
  }

  /** 이 기기에서 골랐다. 돌려주는 약속은 서버에 올라가면 끝난다(연결이 없으면 연결될 때까지). */
  pick(skin: SkinId): Promise<void> {
    this.keep({ skin, at: Math.max(this.deps.now(), this.mine.at + 1) });
    this.sent = this.mine.at;
    return this.deps.remote.save(this.mine);
  }
}
