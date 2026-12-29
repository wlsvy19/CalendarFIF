// PC 앱의 설정 파일이 깨졌을 때, 그리고 시험ㆍ개발 실행이 사용자의 시작 프로그램ㆍ바로 가기ㆍ프로필을 건드리지 않는지.
// 이 시험은 임시 폴더와 가짜 io만 쓴다. 실제 시작 프로그램과 시작 메뉴에는 닿지 않는다.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyDrag, clampBounds, KEEP_VISIBLE, MIN_SIZE, resolveBounds, type Rect } from './bounds';
import type { DragKind } from './api';
import { resolveRuntime } from './runtime';
import { DEFAULT_DESKTOP_SETTINGS, loadDesktopSettings, parseDesktopSettings, saveDesktopSettings, type DesktopSettings } from './settings';
import { ensureStartMenuShortcut } from './startMenu';
import { startupAction } from './startup';

const dirs: string[] = [];
function tempFile(): string {
  mkdirSync(tmpdir(), { recursive: true });
  const dir = mkdtempSync(join(tmpdir(), 'calfif-settings-test-'));
  dirs.push(dir);
  return join(dir, 'sub', 'settings.json');
}
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

const PICKED: DesktopSettings = {
  version: 1, bounds: { 'a|b': { x: -1920, y: 0, width: 800, height: 600 } }, contentHidden: true, alwaysOnTop: true,
  hideHotkey: { accelerator: 'Ctrl+Alt+J', enabled: true }, contentHotkey: { accelerator: 'Alt+F9', enabled: true }, startWithWindows: false,
  settingsWindow: { k: { x: 2000, y: 40, width: 700, height: 800 } },
};

// 도는 중에 %TEMP%가 비워지면 그 시험만 새 폴더로 다시 돈다(2026-12-23에 %TEMP%가 통째로 비워진 일이 있었다).
describe('설정 파일', { retry: 2 }, () => {
  it('없는 폴더에도 저장하고 다시 읽으면 같다. 임시 파일이 남지 않는다', () => {
    const file = tempFile();
    saveDesktopSettings(file, PICKED);
    saveDesktopSettings(file, { ...PICKED, contentHidden: false });
    expect(loadDesktopSettings(file)).toEqual({ settings: { ...PICKED, contentHidden: false }, status: 'ok' });
    expect(readdirSync(join(file, '..'))).toEqual(['settings.json']);
  });

  it.each(['', '{', '[]', 'null', '"x"', '\u0000\u0000'])('글이 %j면 깨진 것을 옆에 두고 기본값으로 뜬다', (raw) => {
    const file = tempFile();
    saveDesktopSettings(file, PICKED);
    writeFileSync(file, raw);
    expect(loadDesktopSettings(file)).toEqual({ settings: DEFAULT_DESKTOP_SETTINGS, status: 'corrupt' });
    expect(readFileSync(`${file}.corrupt`, 'utf8')).toBe(raw);
    expect(existsSync(file)).toBe(false);
    saveDesktopSettings(file, PICKED);
    expect(loadDesktopSettings(file).status).toBe('ok');
  });

  it.each([
    ['소수', { x: 0.5 }], ['글', { x: '0' }], ['너무 멀다', { x: 100001 }], ['폭 0', { width: 0 }], ['음수 높이', { height: -1 }], ['없는 칸', { y: undefined }], ['NaN', { width: NaN }],
  ])('창 자리가 이상하면(%s) 그 구성만 버린다', (_name, over) => {
    const rect = { x: 0, y: 0, width: 800, height: 600 };
    expect(parseDesktopSettings({ bounds: { bad: { ...rect, ...over }, good: rect } }).bounds).toEqual({ good: rect });
  });

  it('시작 프로그램의 선택은 참과 거짓만 믿는다. 그 밖은 아직 고르지 않은 것이다', () => {
    for (const v of [undefined, null, 0, 1, 'true', {}]) expect(parseDesktopSettings({ startWithWindows: v }).startWithWindows).toBeNull();
    expect([true, false].map((v) => parseDesktopSettings({ startWithWindows: v }).startWithWindows)).toEqual([true, false]);
  });

  it('기본값을 돌려받은 쪽이 고쳐도 다음에 읽는 기본값은 그대로다', () => {
    const s = parseDesktopSettings(null);
    s.hideHotkey.enabled = true;
    s.bounds.x = { x: 0, y: 0, width: 400, height: 300 };
    expect(parseDesktopSettings(null)).toEqual({ ...DEFAULT_DESKTOP_SETTINGS, bounds: {}, hideHotkey: { accelerator: 'Ctrl+Alt+H', enabled: false } });
  });
});

describe('시험ㆍ개발 실행은 사용자의 PC를 바꾸지 않는다', () => {
  const base = { appPath: 'app', appData: 'appdata' };
  const smoke = ['1', 'attach', 'bounds', 'tray', 'settings', 'e2e', 'alarm'].map((s) => ({ CALFIF_SMOKE: s, CALFIF_PROFILE_DIR: 'tmp-profile' }));

  it.each([
    ...smoke.map((env) => [`시험 ${env.CALFIF_SMOKE}`, { env, isPackaged: true, emulatorBuild: false }] as const),
    ['에뮬레이터 실행', { env: { CALFIF_EMU: '1' }, isPackaged: true, emulatorBuild: false }] as const,
    ['에뮬레이터용으로 꾸린 앱', { env: {}, isPackaged: true, emulatorBuild: true }] as const,
    ['프로필을 따로 준 꾸린 앱', { env: { CALFIF_PROFILE_DIR: 'tmp-profile' }, isPackaged: true, emulatorBuild: false }] as const,
    ['꾸리지 않은 개발 실행', { env: {}, isPackaged: false, emulatorBuild: false }] as const,
  ])('%s: 시작 프로그램도 바로 가기도 손대지 않는다', (_name, p) => {
    const { manageLoginItem: manage } = resolveRuntime({ ...base, ...p });
    const claimable = vi.fn(() => true);
    for (const saved of [null, true, false]) for (const system of [null, true, false]) expect(startupAction({ manage, saved, system, claimable })).toEqual({ register: null, save: null });
    expect(claimable).not.toHaveBeenCalled(); // 레지스트리도 읽지 않는다
    const io = { readTarget: vi.fn(() => null), exists: vi.fn(() => false), write: vi.fn(() => true) };
    expect(ensureStartMenuShortcut({ manage, loginItem: true, appData: base.appData, exePath: 'app.exe' }, io)).toBe('skipped');
    expect([io.readTarget, io.write].map((f) => f.mock.calls.length)).toEqual([0, 0]);
  });

  it('시험과 에뮬레이터는 사용자의 프로필 폴더를 쓰지 않는다. 시험에 프로필을 주지 않으면 뜨지 않는다', () => {
    const real = resolveRuntime({ ...base, env: {}, isPackaged: true, emulatorBuild: false }).profileDir;
    for (const env of [...smoke, { CALFIF_EMU: '1' }]) expect(resolveRuntime({ ...base, env, isPackaged: true, emulatorBuild: false }).profileDir).not.toBe(real);
    expect(resolveRuntime({ ...base, env: {}, isPackaged: true, emulatorBuild: true }).profileDir).not.toBe(real);
    expect(() => resolveRuntime({ ...base, env: { CALFIF_SMOKE: 'tray' }, isPackaged: true, emulatorBuild: false })).toThrow('CALFIF_PROFILE_DIR');
    expect(() => resolveRuntime({ ...base, env: { CALFIF_SMOKE: 'toString', CALFIF_PROFILE_DIR: 'x' }, isPackaged: true, emulatorBuild: false })).toThrow('CALFIF_SMOKE');
  });
});

describe('창 자리', () => {
  const AREAS: Rect[] = [{ x: 0, y: 0, width: 1920, height: 1040 }, { x: -2560, y: -200, width: 2560, height: 1400 }];
  const KINDS: DragKind[] = ['move', 'n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];

  it('어떻게 끌어도 최소 크기를 지키고 화면에 80px은 남는다', () => {
    for (const kind of KINDS) {
      for (const dx of [-9000, -300, 0, 300, 9000]) {
        for (const dy of [-9000, -300, 0, 300, 9000]) {
          const r = applyDrag({ x: 100, y: 100, width: 800, height: 600 }, kind, dx, dy, AREAS);
          expect(r.width >= MIN_SIZE.width && r.height >= MIN_SIZE.height).toBe(true);
          const seen = AREAS.some((a) => Math.min(a.x + a.width, r.x + r.width) - Math.max(a.x, r.x) >= KEEP_VISIBLE && Math.min(a.y + a.height, r.y + r.height) - Math.max(a.y, r.y) >= KEEP_VISIBLE);
          expect([kind, dx, dy, seen]).toEqual([kind, dx, dy, true]);
          expect(clampBounds(r, AREAS)).toEqual(r); // 다시 켜도 그 자리다
        }
      }
    }
  });

  it('저장된 구성 이름이 객체의 기본 이름과 같아도 헷갈리지 않는다', () => {
    const d = { bounds: AREAS[0], workArea: AREAS[0], primary: true };
    expect(resolveBounds({}, [d])).toEqual(resolveBounds(JSON.parse('{"constructor":{"x":1,"y":1,"width":400,"height":300}}') as Record<string, Rect>, [d]));
  });
});
