import { describe, expect, it } from 'vitest';
import { ensureStartMenuShortcut, shortcutPath, type ShortcutIo } from './startMenu';

const APPDATA = 'C:\\Users\\someone\\AppData\\Roaming';
const EXE = 'C:\\apps\\CalendarFIF-win32-x64\\CalendarFIF.exe';

function fakeIo(existing: string | null, ok = true, there = false): ShortcutIo & { writes: Array<[string, string]> } {
  const writes: Array<[string, string]> = [];
  return { writes, readTarget: () => existing, exists: () => there, write: (path, target) => (writes.push([path, target]), ok) };
}

describe('시작 메뉴 바로 가기(Windows 검색에 나오게)', () => {
  it('없으면 사용자의 시작 메뉴 폴더에 이 실행 파일로 만든다', () => {
    const io = fakeIo(null);
    expect(ensureStartMenuShortcut({ manage: true, loginItem: false, appData: APPDATA, exePath: EXE }, io)).toBe('written');
    expect(io.writes).toEqual([[shortcutPath(APPDATA), EXE]]);
    expect(shortcutPath(APPDATA)).toMatch(/Microsoft[\\/]Windows[\\/]Start Menu[\\/]Programs[\\/]CalendarFIF\.lnk$/);
  });
  it('이미 이 실행 파일을 가리키면 그대로 두고(대소문자는 따지지 않는다), 가리키던 파일이 없어졌으면(폴더를 옮김) 바꾼다', () => {
    const same = fakeIo(EXE.toUpperCase());
    expect(ensureStartMenuShortcut({ manage: true, loginItem: false, appData: APPDATA, exePath: EXE }, same)).toBe('kept');
    expect(same.writes).toEqual([]);
    const moved = fakeIo('D:\\old\\CalendarFIF.exe');
    expect(ensureStartMenuShortcut({ manage: true, loginItem: false, appData: APPDATA, exePath: EXE }, moved)).toBe('written');
  });
  it('다른 자리에 아직 있는 앱을 가리키면 그대로 두고, 시작 프로그램이 이 실행 파일이면(설치본) 이쪽으로 되돌린다', () => {
    const other = fakeIo('D:\\clone\\release\\CalendarFIF-win32-x64\\CalendarFIF.exe', true, true);
    expect(ensureStartMenuShortcut({ manage: true, loginItem: false, appData: APPDATA, exePath: EXE }, other)).toBe('other');
    expect(other.writes).toEqual([]);
    expect(ensureStartMenuShortcut({ manage: true, loginItem: true, appData: APPDATA, exePath: EXE }, other)).toBe('written');
    expect(other.writes).toEqual([[shortcutPath(APPDATA), EXE]]);
  });
  it('개발·시험 실행에서는 건드리지 않고, 만들지 못하면 failed', () => {
    const io = fakeIo(null);
    expect(ensureStartMenuShortcut({ manage: false, loginItem: false, appData: APPDATA, exePath: EXE }, io)).toBe('skipped');
    expect(io.writes).toEqual([]);
    expect(ensureStartMenuShortcut({ manage: true, loginItem: false, appData: APPDATA, exePath: EXE }, fakeIo(null, false))).toBe('failed');
  });
});
