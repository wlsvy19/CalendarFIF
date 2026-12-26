import { win32 } from 'node:path';

const samePath = (a: string, b: string): boolean => win32.normalize(a).toLowerCase() === win32.normalize(b).toLowerCase();

/**
 * 시작 프로그램이나 바로 가기에 이미 걸린 실행 파일(target)을 지금 실행 파일로 바꿔도 되는가(2026-12-26 오너 결정 C3).
 * 다른 폴더의 앱이 걸려 있고 그 파일이 아직 있으면 바꾸지 않는다. 클론이나 꾸린 자리에서 켜 본 앱이 설치본의 자리를 가져가던 것을 막는다.
 * 걸린 것이 없거나(처음 설치), 그 파일이 없어졌으면(설치 폴더를 옮김) 바꾼다. 같은 release 폴더에 남은 예전 버전 폴더
 * (release\0.6.0 등)는 같은 설치 자리의 옛것이라 파일이 남아 있어도 바꾼다.
 */
export function mayClaim(target: string | null, exePath: string, exists: (path: string) => boolean): boolean {
  if (target === null || samePath(target, exePath)) return true;
  const fromRelease = win32.relative(win32.dirname(win32.dirname(exePath)), target);
  if (/^\d+\.\d+\.\d+\\/.test(fromRelease)) return true;
  return !exists(target);
}

/** 시작 프로그램에 적힌 명령에서 실행 파일의 경로만 꺼낸다("C:\...\CalendarFIF.exe" --인자). */
export function programOf(command: string): string {
  const s = command.trim();
  const quoted = /^"([^"]*)"/.exec(s);
  if (quoted) return quoted[1];
  return /^.*?\.exe(?=\s|$)/i.exec(s)?.[0] ?? s;
}

// Windows 시작 시 실행. 꾸린 앱의 실제 실행에서만(manage) 정한다.
// 첫 실행(저장된 값이 없을 때)에는 켜고 그 선택을 저장한다. 켜 두었는데 시스템에 이 실행 파일로 걸려 있지 않으면
// (폴더를 옮겼거나 다시 꾸렸다) 지금 실행 파일로 다시 건다. 꺼 두었으면 건드리지 않는다.
// 어느 쪽이든 다른 자리의 앱이 걸려 있으면(claimable이 거짓) 건드리지 않고, 저장도 하지 않아 다음 시작에 다시 본다.
// system은 시스템이 이 실행 파일을 시작 항목으로 알고 있는지다. claimable은 걸 일이 있을 때만 부른다.
export function startupAction(p: { manage: boolean; saved: boolean | null; system: boolean | null; claimable: () => boolean }): { register: boolean | null; save: boolean | null } {
  const none = { register: null, save: null };
  if (!p.manage) return none;
  const wanted = p.saved === null || (p.saved && p.system === false);
  if (!wanted || (p.system !== true && !p.claimable())) return none;
  return { register: true, save: p.saved === null ? true : null };
}

// Windows 시작 항목을 거는 함수는 던질 수 있다. 던지면 거짓(적용하지 못함)을 돌려준다.
export function tryLoginItem(set: (openAtLogin: boolean) => void, openAtLogin: boolean): boolean {
  try {
    set(openAtLogin);
    return true;
  } catch {
    return false;
  }
}
