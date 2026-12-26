import { expect, it } from 'vitest';
import { mayClaim, programOf, startupAction, tryLoginItem } from './startup';

const claimable = (): boolean => true;

it('자동 실행: 첫 실행에서 켜고 저장하며, 켜 둔 앱이 시스템에 이 실행 파일로 걸려 있지 않으면 다시 건다', () => {
  expect([
    startupAction({ manage: true, saved: null, system: false, claimable }),
    startupAction({ manage: true, saved: null, system: true, claimable }),
    startupAction({ manage: true, saved: true, system: false, claimable }), // 폴더를 옮겼거나 다시 꾸렸다
    startupAction({ manage: true, saved: true, system: true, claimable }),
    startupAction({ manage: true, saved: false, system: false, claimable }),
    startupAction({ manage: true, saved: false, system: true, claimable }),
  ]).toEqual([
    { register: true, save: true }, { register: true, save: true }, { register: true, save: null },
    { register: null, save: null }, { register: null, save: null }, { register: null, save: null },
  ]);
});
it('개발, 에뮬레이터, 시험 실행(관리하지 않음)에서는 어떤 경우에도 건드리지 않는다', () => {
  const none = { register: null, save: null };
  for (const saved of [null, true, false]) for (const system of [null, true, false]) expect(startupAction({ manage: false, saved, system, claimable })).toEqual(none);
});
it('시작 항목을 거는 함수가 던져도 막히지 않고 적용하지 못했다고 돌려준다', () => {
  const calls: boolean[] = [];
  expect(tryLoginItem((v) => calls.push(v), true)).toBe(true);
  expect(tryLoginItem(() => { throw new Error('레지스트리 거절'); }, false)).toBe(false);
  expect(calls).toEqual([true]);
});

const INSTALLED = 'C:\\apps\\release\\CalendarFIF-win32-x64\\CalendarFIF.exe';
const CLONE = 'D:\\clone\\release\\CalendarFIF-win32-x64\\CalendarFIF.exe';
/** 시작 프로그램에 registered가 걸린 PC에서 exe를 켰을 때 하는 일. files는 그 PC에 있는 실행 파일. */
const launch = (exe: string, registered: string | null, files: string[], saved: boolean | null = true) =>
  startupAction({ manage: true, saved, system: registered === exe, claimable: () => mayClaim(registered, exe, (p) => files.includes(p)) });

it('다른 폴더에서 켠 앱은 이미 걸린 설치본이 있으면 시작 프로그램을 가져가지 않고, 저장도 하지 않는다', () => {
  const none = { register: null, save: null };
  for (const saved of [null, true, false]) expect(launch(CLONE, INSTALLED, [INSTALLED, CLONE], saved)).toEqual(none);
  expect(launch('C:\\apps\\build\\pack-out\\CalendarFIF-win32-x64\\CalendarFIF.exe', INSTALLED, [INSTALLED])).toEqual(none);
});
it('설치본은 처음 설치, 같은 자리의 재설치, 자리를 옮긴 재설치에서 시작 프로그램을 맞춘다', () => {
  expect(launch(INSTALLED, null, [INSTALLED], null)).toEqual({ register: true, save: true }); // 처음 설치
  expect(launch(INSTALLED, null, [INSTALLED])).toEqual({ register: true, save: null }); // 걸린 것이 지워졌다
  expect(launch(INSTALLED, INSTALLED, [INSTALLED])).toEqual({ register: null, save: null }); // 같은 자리: 이미 맞다
  const moved = 'E:\\새 자리\\CalendarFIF-win32-x64\\CalendarFIF.exe';
  expect(launch(moved, INSTALLED, [moved])).toEqual({ register: true, save: null }); // 옛 자리의 파일이 없어졌다
  const old = 'C:\\apps\\release\\0.6.0\\CalendarFIF-win32-x64\\CalendarFIF.exe';
  expect(launch(INSTALLED, old, [INSTALLED, old])).toEqual({ register: true, save: null }); // 같은 release의 예전 버전 폴더
});
it('걸린 명령에서 실행 파일만 꺼내고, 대소문자와 구분자가 달라도 같은 자리로 본다', () => {
  expect(['"C:\\a b\\CalendarFIF.exe" --x', 'C:\\a b\\CalendarFIF.exe --x', ' C:\\a\\CalendarFIF.EXE ', '"C:\\a\\CalendarFIF.exe"'].map(programOf))
    .toEqual(['C:\\a b\\CalendarFIF.exe', 'C:\\a b\\CalendarFIF.exe', 'C:\\a\\CalendarFIF.EXE', 'C:\\a\\CalendarFIF.exe']);
  expect(mayClaim(INSTALLED.toUpperCase().replaceAll('\\', '/'), INSTALLED, () => true)).toBe(true);
});
