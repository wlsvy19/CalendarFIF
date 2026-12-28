/**
 * 위젯 뒤에 깔 테마 그림을 받아 이 아이폰의 파일로 둔다. 한 번 받으면 다시 받지 않는다(그림이 바뀌면 이름의 해시가 달라져 새로 받는다).
 * 받지 못해도 위젯은 테마의 색으로 그린다. 던지지 않는다.
 */
import type { SkinId } from '../web/appearance';
import type { Host } from './host';
import type { Family } from './sizes';
import { SKIN_ART_FILES } from './skinArtFiles';

/** image: Scriptable의 그림(없으면 null). note: 메뉴의 상태에 적을 글. */
export type SkinArt = { image: unknown; note: string };
const PREFIX = 'calendarfif-skin-';
const LIST_FILE = 'calendarfif-skins.json';
const TIMEOUT_S = 8;

type Files = ReturnType<Host['FileManager']['local']>;
const pathOf = (fm: Files, name: string): string => fm.joinPath(fm.documentsDirectory(), name);

function readImage(fm: Files, name: string): unknown {
  const path = pathOf(fm, name);
  if (!fm.fileExists(path)) return null;
  try {
    const image = fm.readImage?.(path) ?? null;
    if (image !== null) return image;
  } catch {
    // 아래에서 지우고 다시 받는다.
  }
  try {
    fm.remove(path);
  } catch {
    // 지우지 못하면 덮어쓴다.
  }
  return null;
}

/** 받아 둔 그림의 이름들. 다른 테마의 것을 지울 때 쓴다. */
function listed(fm: Files): string[] {
  try {
    const parsed: unknown = JSON.parse(fm.readString(pathOf(fm, LIST_FILE)));
    return Array.isArray(parsed) ? parsed.filter((n): n is string => typeof n === 'string' && n.startsWith(PREFIX)) : [];
  } catch {
    return [];
  }
}

/** 새로 받은 그림을 적고, 다른 테마나 옛 그림의 파일을 지운다(크기만 다른 것은 다른 위젯이 쓰므로 남긴다). */
function tidy(fm: Files, skin: SkinId, name: string): void {
  try {
    const wanted = new Set(Object.entries(SKIN_ART_FILES).filter(([key]) => key.startsWith(`${skin}-`)).map(([key, hash]) => fileName(key, hash)));
    const names = [...new Set([...listed(fm), name])];
    const kept = names.filter((n) => wanted.has(n));
    fm.writeString(pathOf(fm, LIST_FILE), JSON.stringify(kept));
    for (const n of names) if (!wanted.has(n) && fm.fileExists(pathOf(fm, n))) fm.remove(pathOf(fm, n));
  } catch {
    // 옛 그림이 남을 뿐이다.
  }
}

const fileName = (key: string, hash: string): string => `${PREFIX}${key}-${hash}.jpg`;

export async function skinArt(host: Host, appUrl: string, skin: SkinId, family: Family): Promise<SkinArt> {
  const key = `${skin}-${family}`;
  const hash = SKIN_ART_FILES[key];
  if (hash === undefined) return { image: null, note: '그림 없는 테마' };
  try {
    const fm = host.FileManager.local();
    if (typeof fm.readImage !== 'function' || typeof fm.write !== 'function') return { image: null, note: '이 Scriptable은 그림을 파일로 다루지 못한다' };
    const name = fileName(key, hash);
    const have = readImage(fm, name);
    if (have !== null) return { image: have, note: '그림 있음' };
    const req = new host.Request(`${appUrl.replace(/\/+$/, '')}/skins/${key}.jpg?v=${hash}`);
    req.timeoutInterval = TIMEOUT_S;
    if (typeof req.load !== 'function') return { image: null, note: '이 Scriptable은 그림을 받지 못한다' };
    const data = await req.load();
    const status = req.response?.statusCode;
    if (status !== undefined && status !== 200) return { image: null, note: `그림을 받지 못함(${status})` };
    fm.write(pathOf(fm, name), data);
    const image = readImage(fm, name); // 그림이 아니면(안내 쪽을 받았다) 파일을 지우고 null
    if (image === null) return { image: null, note: '받은 것이 그림이 아니다' };
    tidy(fm, skin, name);
    return { image, note: '그림 받음' };
  } catch (e) {
    return { image: null, note: `그림을 받지 못함(${(e instanceof Error && e.message !== '' ? e.message : '알 수 없는 오류').slice(0, 60)})` };
  }
}
