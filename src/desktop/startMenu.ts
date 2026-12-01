/**
 * 시작 메뉴의 바로 가기. 꾸린 앱은 설치하지 않고 폴더에서 실행하므로 Windows 검색(시작 → "CalendarF…")에 나오지 않았다.
 * 2026-12-01 사용자: "윈도우 눌러서 검색하는거에 CalendarFI 라고 했는데 왜 안나오냐".
 * Windows 검색은 시작 메뉴 폴더의 바로 가기로 앱을 찾는다. 그래서 꾸린 앱의 실제 실행이 시작할 때마다 사용자의 시작 메뉴
 * (`%APPDATA%\Microsoft\Windows\Start Menu\Programs\CalendarFIF.lnk`)에 이 실행 파일을 가리키는 바로 가기가 있는지 보고,
 * 없거나 다른 곳을 가리키면 새로 만든다.
 */
import { join } from 'node:path';

export const SHORTCUT_NAME = 'CalendarFIF.lnk';

export function shortcutPath(appData: string): string {
  return join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', SHORTCUT_NAME);
}

export interface ShortcutIo {
  /** 바로 가기가 가리키는 실행 파일. 없거나 읽지 못하면 null. */
  readTarget(path: string): string | null;
  /** 바로 가기를 만들거나 바꾼다. 성공하면 true. */
  write(path: string, target: string): boolean;
}

/** 'kept': 이미 맞다, 'written': 만들었다, 'failed': 만들지 못했다, 'skipped': 꾸린 앱의 실제 실행이 아니다. */
export function ensureStartMenuShortcut(p: { manage: boolean; appData: string; exePath: string }, io: ShortcutIo): 'kept' | 'written' | 'failed' | 'skipped' {
  if (!p.manage) return 'skipped';
  const path = shortcutPath(p.appData);
  const target = io.readTarget(path);
  if (target !== null && target.toLowerCase() === p.exePath.toLowerCase()) return 'kept';
  return io.write(path, p.exePath) ? 'written' : 'failed';
}
