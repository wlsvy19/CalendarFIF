import { execFile, spawn } from 'node:child_process';
import { Worker } from 'node:worker_threads';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { BrowserWindow, Menu, app, globalShortcut, screen, type MenuItem } from 'electron';
import type { SystemPatch, SystemState } from './api';
import type { MenuAction } from './menu';
import { trayMenu } from './tray';
import { clampBounds, defaultBounds, layoutKey, resolveBounds, SETTINGS_MIN, settingsBounds, type Rect } from './bounds';
import { alarmWindowForSmoke } from './alarmWindow';
import { isAtBottom } from './policy';
import type { Runtime, Scenario } from './runtime';
import { loadDesktopSettings } from './settings';
import { findProgman, getExStyle, getOwner, isWindow, nativeLoaded, nestedNativeCalls, setTopmost, windowsBelow } from './win32';
import {
  blocked, deskMouse, displayInfos, dragBoxWatch, finishAdjust, getHwnd, getMode, getProgman, getSettings, getWindow, iconWatch, keepBottom, sendCommand, setAlwaysOnTop, setStaleProgmanForSmoke, settingsWindow, signals, startAdjust, toggleHidden, windowState, windowsCreated,
} from './window';

// main.ts가 메뉴 항목과 단축키가 부르는 길을 시험 실행에 건넨다.
export type Desk = { runAction(a: MenuAction): void; applySystem(p: SystemPatch): SystemState };
type Result = { fields: Record<string, unknown>; checks: Record<string, boolean> };
const TOTAL_MS = 90000;
const BRIDGE_KEYS = ['adjustDone', 'drag', 'dragStart', 'getSystem', 'onCommand', 'onIconHoles', 'setInteractive', 'setPassThrough', 'setSystem', 'showAlarms', 'showMenu'];
const HIDE_KEY = 'Ctrl+Alt+Shift+F9';
const CONTENT_KEY = 'Ctrl+Alt+Shift+F10';
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function until(test: () => boolean | Promise<boolean>, ms: number): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await test()) return true;
    await sleep(100);
  }
  return test();
}

// 시험 실행에서는 "Windows 시작 시 실행" 등록을 막고 부른 횟수만 센다.
let loginItemCalls = 0;
export function guardLoginItem(): void {
  app.setLoginItemSettings = () => {
    loginItemCalls += 1;
  };
}

// 실패하면 어느 코드였는지 알 수 있게 앞부분을 붙인다(Electron의 오류는 "Script failed to execute"뿐이다).
const js = (win: BrowserWindow, code: string): Promise<unknown> =>
  win.webContents.executeJavaScript(code, true).catch((e: unknown) => {
    throw new Error(`${String(e)} [${code.slice(0, 120)}]`);
  });
// 화면이 죽어 있는 동안에는 executeJavaScript가 던지거나 끝나지 않을 수 있다. 1초 안에 답이 없으면 fallback이다.
async function jsOr(win: BrowserWindow, code: string, fallback: unknown): Promise<unknown> {
  try {
    return await Promise.race([js(win, code), sleep(1000).then(() => fallback)]);
  } catch {
    return fallback;
  }
}
const bottomNow = (): boolean => isAtBottom(windowsBelow(getHwnd(), getProgman()), getProgman());
// 도구 창 모양: WS_EX_TOOLWINDOW가 켜져 있고 WS_EX_APPWINDOW가 꺼져 있다(작업 표시줄과 Alt+Tab에서 빠짐).
const toolStyle = (): boolean => {
  const ex = getExStyle(getHwnd());
  return (ex & 0x80) !== 0 && (ex & 0x40000) === 0;
};

const RENDERED = "document.querySelector('.app.calendar') ? 'calendar' : (document.querySelector('form') ? 'login' : '')";

async function measure(win: BrowserWindow) {
  const hwnd = getHwnd();
  const progman = getProgman();
  const ex = getExStyle(hwnd);
  return {
    mode: getMode(),
    ownerIsProgman: progman !== 0n && getOwner(hwnd) === progman,
    atBottom: isAtBottom(windowsBelow(hwnd, progman), progman),
    toolWindow: (ex & 0x80) !== 0,
    appWindow: (ex & 0x40000) !== 0,
    focusable: win.isFocusable(),
    visible: win.isVisible(),
    progman: `0x${progman.toString(16)}`,
    owner: `0x${getOwner(hwnd).toString(16)}`,
  };
}

// 잠금 화면 뒤에서는 그림이 비어 있을 수 있다. 비면 shot은 null이다(실패 아님).
async function capture(win: BrowserWindow, scenario: Scenario | 'editor' | 'editor-dark' | 'drag-box' | `skin-${string}` | `settings-${string}`): Promise<{ shot: string | null; cornerTransparent: boolean | null }> {
  const image = await Promise.race([win.webContents.capturePage(), sleep(5000).then(() => null)]).catch(() => null);
  if (!image || image.isEmpty()) return { shot: null, cornerTransparent: null };
  const shots = join(dirname(dirname(app.getPath('userData'))), 'shots');
  mkdirSync(shots, { recursive: true });
  writeFileSync(join(shots, `desktop-${scenario}.png`), image.toPNG());
  return { shot: `build/shots/desktop-${scenario}.png`, cornerTransparent: image.toBitmap()[3] === 0 };
}

function secondInstance(): Promise<{ exitCode: number | null; notified: boolean }> {
  const before = signals.secondInstance;
  return new Promise((resolve) => {
    const child = spawn(process.execPath, process.argv.slice(1), { env: process.env, stdio: 'ignore', windowsHide: true });
    const timer = setTimeout(() => child.kill(), 15000);
    child.on('exit', async (code) => {
      clearTimeout(timer);
      await until(() => signals.secondInstance > before, 2000);
      resolve({ exitCode: code, notified: signals.secondInstance > before });
    });
    child.on('error', () => resolve({ exitCode: null, notified: false }));
  });
}

// 시험용 가짜 바탕화면: 따로 도는 PowerShell 창(이 세션이 띄우고 프로세스 번호로 끈다). 달력 창 바로 아래에 같은 크기로 두어
// 달력이 흘려보낸 마우스를 사용자의 바탕화면이나 다른 앱 대신 이 창이 받는다. 받은 단추 사건을 한 줄씩 적는다.
const FAKE_DESK_PS1 = `
param([string]$rect)
$x, $y, $w, $h = $rect.Split(',') | ForEach-Object { [int]$_ }
Add-Type -Name D -Namespace Calfif -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(System.IntPtr v);'
[void][Calfif.D]::SetProcessDpiAwarenessContext([System.IntPtr](-4))
Add-Type -AssemblyName System.Windows.Forms
$f = New-Object System.Windows.Forms.Form
$f.FormBorderStyle = 'None'; $f.StartPosition = 'Manual'; $f.ShowInTaskbar = $false; $f.TopMost = $true
$f.BackColor = [System.Drawing.Color]::FromArgb(30, 60, 90)
$f.Bounds = New-Object System.Drawing.Rectangle($x, $y, $w, $h)
$f.Add_MouseDown({ param($s, $e) [Console]::Out.WriteLine('down ' + $e.Button); [Console]::Out.Flush() })
$f.Add_MouseUp({ param($s, $e) [Console]::Out.WriteLine('up ' + $e.Button); [Console]::Out.Flush() })
$f.Add_Shown({ [Console]::Out.WriteLine('hwnd ' + $f.Handle.ToInt64()); [Console]::Out.Flush() })
[System.Windows.Forms.Application]::Run($f)
`;

async function startFakeDesk(rect: { x: number; y: number; width: number; height: number }): Promise<{ hwnd: bigint; lines: string[]; stop(): void } | null> {
  const file = join(dirname(app.getPath('userData')), 'fake-desk.ps1');
  writeFileSync(file, FAKE_DESK_PS1, 'utf8');
  const child = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file, '-rect', [rect.x, rect.y, rect.width, rect.height].join(',')], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: false });
  const lines: string[] = [];
  let hwnd = 0n;
  let buf = '';
  child.stdout?.on('data', (d: Buffer) => {
    buf += d.toString();
    const parts = buf.split(/\r?\n/);
    buf = parts.pop() ?? '';
    for (const line of parts) {
      if (line.startsWith('hwnd ')) hwnd = BigInt(line.slice(5).trim());
      else if (line.trim()) lines.push(line.trim());
    }
  });
  const stop = (): void => {
    try {
      if (child.pid && child.exitCode === null) process.kill(child.pid);
    } catch {
      // 이미 끝났다.
    }
  };
  if (!(await until(() => hwnd !== 0n, 15000))) {
    stop();
    return null;
  }
  return { hwnd, lines, stop };
}

// 달력 위의 마우스(2026-11-20 사용자: DesktopCal처럼 달력 위에서 끌면 바탕화면의 선택 상자가 생겨야 한다)와
// 한/영 키(같은 날: "pc버전에서 메모 작성하려고 하는데 한영키 가 안먹어. 영어 밖에 안써져").
// 이 시험 창(에뮬레이터 자료)을 잠시 맨 위에 두고 바로 아래에 가짜 바탕화면(다른 프로세스의 창)을 깐다. 그리고 사용자가 하는 그대로:
// 1) 날짜 칸 위에서 끈다 → 가짜 바탕화면이 누름과 뗌을 받고 편집 화면은 열리지 않는다.
// 2) 날짜 칸을 오른쪽으로 누른다 → 칸 메뉴가 뜨고 가짜 바탕화면은 오른쪽 단추를 받지 않는다.
// 3) 날짜 칸을 두 번 누른다 → 가짜 바탕화면이 누름을 받아 앞에 와 있어도 편집 화면이 열리고 이 창이 맨 앞에 온다.
// 4) 한/영 키를 누르고 r, k를 친다 → 메모 칸에 '가'가 들어간다. 끝나면 한/영을 되돌리고 취소한다.
// 마우스는 누를 자리의 맨 위 창이 가짜 바탕화면(또는 이 창)일 때만, 키는 이 창이 맨 앞일 때만 보낸다(아니면 다른 앱에 간다).
// Win32는 이 시험의 차례(창 메시지 처리 밖)에서만 부른다.
async function deskProbe(win: BrowserWindow): Promise<Record<string, unknown>> {
  const koffi = require('koffi') as typeof import('koffi');
  const u32 = koffi.load('user32.dll');
  const GetForegroundWindow = u32.func('intptr_t __stdcall GetForegroundWindow()');
  const GetCursorPos = u32.func('int __stdcall GetCursorPos(_Out_ int32_t *pt)');
  const SetCursorPos = u32.func('int __stdcall SetCursorPos(int x, int y)');
  const WindowFromPoint = u32.func('intptr_t __stdcall WindowFromPoint(int64_t pt)');
  const GetAncestor = u32.func('intptr_t __stdcall GetAncestor(intptr_t h, uint32_t flags)');
  const GetSystemMetrics = u32.func('int __stdcall GetSystemMetrics(int index)');
  const own = getHwnd();
  const rootAt = (x: number, y: number): bigint => BigInt(GetAncestor(WindowFromPoint((BigInt(y) << 32n) | (BigInt(x) & 0xffffffffn)), 2));
  const front = (): boolean => BigInt(GetForegroundWindow()) === own;
  const input = (fill: (v: DataView) => void): Uint8Array => {
    const b = new Uint8Array(40); // INPUT(x64)
    fill(new DataView(b.buffer));
    return b;
  };
  const mouse = (flags: number, dx = 0, dy = 0) => input((v) => {
    v.setInt32(8, dx, true);
    v.setInt32(12, dy, true);
    v.setUint32(20, flags, true);
  });
  const vs = { x: GetSystemMetrics(76), y: GetSystemMetrics(77), w: GetSystemMetrics(78), h: GetSystemMetrics(79) };
  // 절대 좌표 움직임(저수준 훅을 거치므로 Electron이 흘려보내는 동안의 움직임도 화면에 넘긴다).
  const moveTo = (x: number, y: number) => mouse(0x0001 | 0x8000 | 0x4000, Math.round(((x - vs.x) * 65535) / (vs.w - 1)), Math.round(((y - vs.y) * 65535) / (vs.h - 1)));
  const key = (vk: number, up: boolean) => input((v) => {
    v.setUint32(0, 1, true);
    v.setUint16(8, vk, true);
    v.setUint32(12, up ? 2 : 0, true);
  });
  // 입력은 따로 도는 스레드에서 보낸다. 마우스를 흘려보내는 동안 Electron의 저수준 마우스 훅이 이 메인 스레드에서 돌므로,
  // 여기서 SendInput을 부르면 Windows가 그 훅을 기다리다 0.3초 뒤에 사건을 건너뛰기도 했다(2026-11-20 시험에서 본 것).
  const sender = new Worker(
    "const { parentPort } = require('node:worker_threads'); const k = require('koffi'); const S = k.load('user32.dll').func('uint32_t __stdcall SendInput(uint32_t n, uint8_t *inputs, int size)'); parentPort.on('message', (b) => parentPort.postMessage(S(b.length / 40, b, 40)));",
    { eval: true },
  );
  const send = (...items: Uint8Array[]): Promise<void> => {
    const all = new Uint8Array(40 * items.length);
    items.forEach((it, i) => all.set(it, i * 40));
    return new Promise<void>((resolve) => {
      sender.once('message', () => resolve());
      sender.postMessage(all);
    });
  };
  const tap = (vk: number) => send(key(vk, false), key(vk, true));
  // 절대 좌표로 옮긴 자리가 화면 배치(왼쪽의 보조 모니터, 배율)에 따라 수십 픽셀 어긋났다(2026-12-03). 실제 자리를 읽어 몇 번 고쳐 보낸다.
  const goTo = async (x: number, y: number): Promise<void> => {
    let tx = x;
    let ty = y;
    const c = new Int32Array(2);
    for (let i = 0; i < 4; i++) {
      await send(moveTo(tx, ty));
      GetCursorPos(c);
      if (c[0] === x && c[1] === y) return;
      tx += x - c[0];
      ty += y - c[1];
    }
  };
  const value = async (): Promise<string> => String(await js(win, "(document.querySelector('.sheet textarea') || {}).value ?? ''").catch(() => ''));
  const editorOpen = async (): Promise<boolean> => (await js(win, "!!document.querySelector('.sheet textarea')").catch(() => false)) === true;

  const out: Record<string, unknown> = {};
  // 바탕화면 아이콘은 보통 왼쪽 위에 있고 그 자리는 뚫려(iconHoles.ts) 날짜 칸으로 보지 않는다. 오른쪽 아래의 칸부터 고른다.
  const cells = (await js(win, "[...document.querySelectorAll('.grid.current .cell:not(.other)')].reverse().map((c) => { const r = c.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height - 12, w: r.width }; })")) as { x: number; y: number; w: number }[];
  const saved = new Int32Array(2);
  GetCursorPos(saved);
  // 맨 위에 보기를 켠다(창의 win.setAlwaysOnTop만 하면 맨 아래 지키기가 곧 다시 내린다).
  setAlwaysOnTop(true);
  await sleep(300);
  const b = win.getBounds();
  // 바탕화면 아이콘 자리는 뚫려(iconHoles.ts) 날짜 칸으로 보지 않는다. 아이콘이 없는 칸을 고른다(2026-12-03: 왼쪽 모니터의 아이콘 위였다).
  const inIcon = (p: { x: number; y: number }): boolean => iconWatch.rects().some((r) => b.x + p.x >= r.x - 4 && b.x + p.x < r.x + r.width + 4 && b.y + p.y >= r.y - 4 && b.y + p.y < r.y + r.height + 4);
  const at = cells.find((c) => !inIcon(c)) ?? null;
  if (!at) {
    setAlwaysOnTop(false);
    return { skipped: 'no cell away from desktop icons' };
  }
  const deskRect = screen.dipToScreenRect(win, b);
  const fake = await startFakeDesk(deskRect);
  if (!fake) {
    setAlwaysOnTop(false);
    return { skipped: 'fake desktop did not start' };
  }
  // 가짜 바탕화면을 맨 위 창으로 올리고(PowerShell의 TopMost는 걸리지 않았다), 이 창을 그 위로 올린다.
  const SetWindowPos = u32.func('int __stdcall SetWindowPos(intptr_t h, intptr_t after, int x, int y, int cx, int cy, uint32_t flags)');
  const raise = async (): Promise<void> => {
    SetWindowPos(fake.hwnd, -1, 0, 0, 0, 0, 0x13); // HWND_TOPMOST, NOSIZE|NOMOVE|NOACTIVATE
    await sleep(100);
    win.moveTop();
    await sleep(100);
  };
  await raise();
  deskMouse.setTestDesk(fake.hwnd);
  const pt = screen.dipToScreenPoint({ x: b.x + at.x, y: b.y + at.y });
  const ptMenu = screen.dipToScreenPoint({ x: b.x + at.x, y: b.y + at.y - 4 });
  const restore = async (): Promise<void> => {
    void sender.terminate();
    SetCursorPos(saved[0], saved[1]);
    deskMouse.setTestDesk(0n);
    fake.stop();
    await js(win, "(() => { const c = document.querySelector('.sheet .textbtn.start'); if (c) c.click(); return 1; })()").catch(() => {});
    setAlwaysOnTop(false);
    await until(() => !win.isFocusable(), 3000);
  };
  // 날짜 칸 위로 마우스를 옮기면 화면이 알려 창이 마우스를 흘려보내고(그 아래는 가짜 바탕화면), 날짜 칸으로 표시된다.
  await goTo(pt.x, pt.y);
  out.armed = await until(() => deskMouse.armed(), 3000);
  // 실제 마우스가 같이 움직이면(사람이 PC를 쓰는 중) 자리를 벗어난다. 몇 번 다시 옮겨 본다.
  for (let i = 0; i < 4 && !out.armed; i++) {
    await goTo(pt.x + (i % 2 ? 1 : -1), pt.y);
    await goTo(pt.x, pt.y);
    out.armed = await until(() => deskMouse.armed(), 1500);
  }
  // 사용자의 다른 맨 위 창이 그 자리를 덮고 있을 수 있다. 몇 번 다시 올려 본다.
  for (let i = 0; i < 5 && rootAt(pt.x, pt.y) !== fake.hwnd; i++) await raise();
  out.underIsFakeDesk = rootAt(pt.x, pt.y) === fake.hwnd;
  if (!out.underIsFakeDesk) {
    const GetWindowRect = u32.func('int __stdcall GetWindowRect(intptr_t h, _Out_ int32_t *r)');
    const GetClassNameW = u32.func('int __stdcall GetClassNameW(intptr_t h, _Out_ uint16_t *buf, int n)');
    const r = new Int32Array(4);
    GetWindowRect(fake.hwnd, r);
    const under = rootAt(pt.x, pt.y);
    const name = new Uint16Array(64);
    const n = GetClassNameW(under, name, 64);
    out.diag = { pt, own: String(own), fake: String(fake.hwnd), under: String(under), underClass: String.fromCharCode(...name.slice(0, n)), fakeRect: [...r], deskRect };
  }
  if (!out.armed) out.armDiag = { at, passThroughOnly: deskMouse.armed(), el: await js(win, `(() => { const e = document.elementFromPoint(${at.x}, ${at.y}); return e ? e.tagName + '.' + e.className + ' busy=' + (!!document.querySelector('.sheet, .cellmenu, .datepick')) : null; })()`).catch((e) => String(e)), cursor: (() => { const c = new Int32Array(2); GetCursorPos(c); return [...c]; })(), pt };
  // 4) 편집 화면이 떠 있는 채 다른 날짜 칸을 빠르게 두 번 누르면 그 칸이 열린다(quickReopen.ts. 2026-12-03 사용자: 두 번째가 안 열렸다).
  // 바탕화면으로 흘려보내기(armed)와 상관없이 돈다: 편집 화면이 떠 있는 동안은 창이 마우스를 받는다.
  // 5) 고를 때 줄 머리(점, 번호)는 고르지 않는다(lineHeads.ts의 skipHeads. 2026-12-03 사용자).
  // 앞 단계에서 편집 화면이 닫혔을 수 있다(창이 초점을 잃으면 저장하고 닫는다). 날짜 칸의 두 번 누르기 사건으로 다시 연다.
  const ensureEditor = async (): Promise<boolean> => {
    if (await editorOpen()) return true;
    await js(win, `(() => { const c = document.elementFromPoint(${at.x}, ${at.y})?.closest('.grid.current .cell'); c?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); return !!c; })()`).catch(() => false);
    return until(editorOpen, 3000);
  };
  const headCheck = async (): Promise<void> => {
    out.headEditor = await ensureEditor();
    await js(win, "(() => { const t = document.querySelector('.sheet textarea'); if (!t) return 0; t.focus(); t.value = '\\u2022\\u2002가나\\n\\u2022\\u2002다라'; t.setSelectionRange(0, 3); return 1; })()").catch(() => 0);
    await sleep(200);
    out.headSkipped = await js(win, "(() => { const t = document.querySelector('.sheet textarea'); return t ? [t.selectionStart, t.selectionEnd].join('-') : null; })()").catch((e) => String(e));
  };
  const reopenCheck = async (): Promise<void> => {
    out.reopenFromEditor = await ensureEditor();
    await sleep(300);
    const other = ((await js(win, "(() => { const s = document.querySelector('.sheet')?.getBoundingClientRect(); const hit = (r) => s && r.right > s.left && r.left < s.right && r.bottom > s.top && r.top < s.bottom; return [...document.querySelectorAll('.grid.current .cell:not(.other)')].reverse().filter((x) => { const r = x.getBoundingClientRect(); return x.dataset.key && location.hash !== '#' + x.dataset.key && !hit(r); }).map((c) => { const r = c.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height - 12, key: c.dataset.key }; }); })()")) as { x: number; y: number; key: string }[]).find((c) => !inIcon(c));
    if (other) {
      const p2 = screen.dipToScreenPoint({ x: b.x + other.x, y: b.y + other.y });
      await goTo(p2.x, p2.y);
      await sleep(150);
      for (let i = 0; i < 5 && rootAt(p2.x, p2.y) !== own; i++) await raise(); // 누름을 받은 가짜 바탕화면이 앞에 와 있을 수 있다
      out.reopenPointOwn = rootAt(p2.x, p2.y) === own;
      if (!out.reopenPointOwn) { const under = rootAt(p2.x, p2.y); const nm = new Uint16Array(64); const n = u32.func("int __stdcall GetClassNameW(intptr_t h, _Out_ uint16_t *buf, int n)")(under, nm, 64); out.reopenUnder = { under: String(under), own: String(own), fake: String(fake.hwnd), cls: String.fromCharCode(...nm.slice(0, n)), p2, b }; }
      if (out.reopenPointOwn) {
        await send(mouse(0x0002), mouse(0x0004));
        await sleep(40);
        win.moveTop(); // 시험의 가짜 바탕화면은 보통 창이라 달력이 초점을 놓으면 그 위로 올라온다. 실제 바탕화면처럼 달력 밑에 둔다.
        await goTo(p2.x + 1, p2.y); // 사람의 손은 두 누름 사이에 한두 픽셀 움직인다. 그 움직임에 창이 마우스를 바탕화면으로 돌려보냈다.
        await sleep(30);
        await send(mouse(0x0002), mouse(0x0004));
        out.reopenedOther = await until(async () => (await js(win, `location.hash === ${JSON.stringify('#' + other.key)} && !!document.querySelector('.sheet textarea')`).catch(() => false)) === true, 3000);
      }
    } else out.reopenedOther = 'no other cell';
  };
  // 6) 누르기 없이 초점만 잃으면(PrtSc의 캡처 도구가 초점을 가져간다) 편집 화면을 닫지 않고, 그 뒤 창 밖을 누르면 저장하고 닫는다
  // (editor.ts의 DESK_PRESS_EVENT. 2026-12-03 사용자: 배경 상자를 연 채 PrtSc를 눌렀는데 캡처에 안 떴다).
  const outsideCheck = async (): Promise<void> => {
    out.outsideEditor = await ensureEditor();
    if (!out.outsideEditor) return;
    await sleep(900); // 연 직후에는 초점을 잃어도 보지 않는다(DESK_BLUR_GRACE_MS)
    const SetForegroundWindow = u32.func('int __stdcall SetForegroundWindow(intptr_t h)');
    SetForegroundWindow(fake.hwnd);
    out.keyBlurLostFocus = await until(() => !front(), 1500);
    await sleep(900);
    out.keptOnKeyBlur = await editorOpen();
    await goTo(pt.x, pt.y);
    await sleep(150);
    // 가짜 바탕화면이 앞에 와서 그 자리를 덮었을 때만 누른다(이 창을 누르면 창 밖 누르기가 아니다).
    out.outsidePointFake = rootAt(pt.x, pt.y) === fake.hwnd;
    if (out.outsidePointFake) {
      await send(mouse(0x0002), mouse(0x0004));
      out.closedOnOutsidePress = await until(async () => !(await editorOpen()), 3000);
    }
  };
  if (!out.armed || !out.underIsFakeDesk) {
    // 흘려보내기가 안 되는 환경(2026-12-03 이 PC: 왼쪽 모니터)에서도 이 확인은 한다. 편집 화면은 두 번 누르기 사건으로 연다.
    out.editorOpened = (await js(win, `(() => { const c = document.elementFromPoint(${at.x}, ${at.y})?.closest('.grid.current .cell'); c?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); return !!c; })()`).catch(() => false)) === true && (await until(editorOpen, 3000));
    if (out.editorOpened) await headCheck();
    if (out.editorOpened) await reopenCheck();
    if (out.editorOpened) await outsideCheck();
    await restore();
    return { ...out, skipped: 'not armed or point not fake desktop' };
  }
  // 0) 숨겼다가 다시 보인 뒤에도 단추가 눌린다(2026-12-04 사용자: "캘린더 숨기기 후 오른쪽아래 트레이에서 다시 열었는데 ... 이거 안눌려",
  // "월 넘기는것도 안눌린다"). 날짜 칸 위(흘려보내는 중)에서 숨기고 보인 뒤 "다음 달" 단추로 옮겨 실제로 누른다.
  {
    const nextAt = (await js(win, "(() => { const b = document.querySelector('.app-nav [aria-label^=\"다음\"]'); if (!b) return { x: -1, y: -1, diag: location.hash + ' | ' + (document.querySelector('.app-nav')?.outerHTML.slice(0, 300) ?? 'no nav') + ' | ' + document.body.className + ' ' + (document.querySelector('#app')?.firstElementChild?.className ?? '') }; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()")) as { x: number; y: number; diag?: string };
    if (nextAt.diag !== undefined) out.hideShowDiag = nextAt.diag;
    const ptNext = screen.dipToScreenPoint({ x: b.x + nextAt.x, y: b.y + nextAt.y });
    const title = (): Promise<unknown> => js(win, "document.querySelector('.grid.current .cell')?.dataset.key ?? ''").catch(() => '');
    await js(win, "window.__downs = 0; window.__clicks = 0; document.addEventListener('mousedown', () => { window.__downs++; }, true); document.addEventListener('click', () => { window.__clicks++; }, true); 1");
    const counts = (): Promise<unknown> => js(win, "window.__downs + '/' + window.__clicks").catch(() => '?');
    // 단추로 옮겨 실제로 누르고, 쪽이 넘어갔는지 본다. 넘어갔으면 되돌린다.
    const clickNext = async (tag: string): Promise<void> => {
      await goTo(pt.x, pt.y);
      await sleep(300);
      await goTo(ptNext.x, ptNext.y);
      out[tag + 'ButtonTaken'] = await until(() => !iconWatch.passThrough(), 2000);
      out[tag + 'PointOwn'] = rootAt(ptNext.x, ptNext.y) === own;
      { const c = new Int32Array(2); GetCursorPos(c); out[tag + 'Cursor'] = [c[0], c[1], ptNext.x, ptNext.y]; }
      { const p = screen.getCursorScreenPoint(); const wb = win.getBounds(); const x = p.x - wb.x; const y = p.y - wb.y; out[tag + 'Ptr'] = [x, y, Math.round(nextAt.x), Math.round(nextAt.y), await js(win, 'document.elementFromPoint(' + x + ',' + y + ')?.className ?? null').catch(() => '?')]; }
      { const samples: boolean[] = []; for (let k = 0; k < 6; k++) { samples.push(iconWatch.passThrough()); await sleep(100); } out[tag + 'PassSamples'] = samples.map((v) => (v ? 1 : 0)).join(''); }
      if (!out[tag + 'PointOwn']) return;
      const before = await title();
      await send(mouse(0x0002), mouse(0x0004));
      out[tag + 'Clicked'] = await until(async () => (await title()) !== before, 2000);
      out[tag + 'Counts'] = await counts();
      if (out[tag + 'Clicked']) await js(win, "document.querySelector('.app-nav [aria-label^=\"이전\"]').click(); 1").catch(() => {});
      await sleep(600); // 다음 누름과 두 번 누르기로 묶이지 않게
    };
    await clickNext('beforeHide'); // 숨기기 전: 이 시험의 누르기가 듣는지 견줄 것
    await goTo(pt.x, pt.y);
    await until(() => deskMouse.armed(), 2000);
    out.hideShowArmedBefore = iconWatch.passThrough();
    toggleHidden();
    await sleep(400);
    toggleHidden();
    await sleep(600);
    await raise();
    await clickNext('hideShow');
    await sleep(600); // 다음 누름과 두 번 누르기로 묶이지 않게
    await goTo(pt.x, pt.y);
    await until(() => deskMouse.armed(), 2000);
  }
  // 1) 끌기: 가짜 바탕화면이 누름과 뗌을 받는다. 끄는 동안 달력도 같은 자리에 선택 상자를 그린다(dragBox.ts).
  // 앞 단계나 사용자의 창 때문에 그 자리가 달라졌을 수 있다. 누르기 직전의 자리를 다시 맞추고 적어 둔다.
  for (let i = 0; i < 5 && rootAt(pt.x, pt.y) !== fake.hwnd; i++) await raise();
  { const c = new Int32Array(2); GetCursorPos(c); out.dragAt = { cursor: [c[0], c[1]], want: [pt.x, pt.y], underFake: rootAt(pt.x, pt.y) === fake.hwnd, armed: deskMouse.armed(), pass: iconWatch.passThrough(), icon: inIcon(at) }; }
  const traceFrom = deskMouse.trace.length;
  await send(mouse(0x0002)); // 왼쪽 누름
  await sleep(50);
  for (let i = 1; i <= 4; i++) {
    await goTo(pt.x + i * 10, pt.y);
    await sleep(30);
  }
  await sleep(100);
  out.dragBox = await js(win, "(() => { const b = document.querySelector('.drag-box'); if (!b) return null; const r = b.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round); })()");
  await send(mouse(0x0004));
  await sleep(300);
  out.dragTrace = deskMouse.trace.slice(traceFrom === 20 ? -4 : traceFrom);
  out.dragBoxGone = (await js(win, "!document.querySelector('.drag-box')")) === true;
  out.dragToDesk = fake.lines.includes('down Left') && fake.lines.includes('up Left');
  out.dragOpenedEditor = await editorOpen();
  // 2) 오른쪽 누르기: 칸 메뉴가 뜨고 가짜 바탕화면은 받지 않는다.
  await sleep(600); // 앞의 누름과 두 번 누르기로 묶이지 않게
  await goTo(ptMenu.x, ptMenu.y);
  await until(() => deskMouse.armed(), 2000);
  for (let i = 0; i < 5 && rootAt(ptMenu.x, ptMenu.y) !== fake.hwnd; i++) await raise();
  out.menuSent = rootAt(ptMenu.x, ptMenu.y) === fake.hwnd;
  if (out.menuSent) await send(mouse(0x0008), mouse(0x0010));
  out.cellMenu = await until(async () => (await js(win, "!!document.querySelector('.cellmenu')").catch(() => false)) === true, 3000);
  out.rightSwallowed = !fake.lines.some((l) => l.endsWith('Right'));
  await js(win, "(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return 1; })()").catch(() => {});
  if (!(await until(async () => (await js(win, "!document.querySelector('.cellmenu')").catch(() => true)) === true, 1000))) {
    // Esc로 닫히지 않으면 메뉴 밖을 누른 것처럼 알린다.
    await js(win, "(() => { document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); return 1; })()").catch(() => {});
  }
  await sleep(600);
  // 3) 두 번 누르기: 가짜 바탕화면이 누름을 받아 앞에 오지만, 편집 화면이 열리고 이 창이 맨 앞에 온다.
  await goTo(pt.x, pt.y);
  out.armedAgain = await until(() => deskMouse.armed(), 3000);
  const clicksBefore = deskMouse.clicks;
  for (let i = 0; i < 5 && rootAt(pt.x, pt.y) !== fake.hwnd; i++) await raise();
  out.openSent = rootAt(pt.x, pt.y) === fake.hwnd;
  if (!out.openSent) {
    await restore();
    return { ...out, skipped: 'point covered before double click' };
  }
  await send(mouse(0x0002), mouse(0x0004), mouse(0x0002), mouse(0x0004));
  out.hookClicks = (await until(() => deskMouse.clicks > clicksBefore, 3000)) ? deskMouse.clicks - clicksBefore : 0;
  out.editorOpened = await until(async () => (await js(win, "document.activeElement && document.activeElement.matches('.sheet textarea')").catch(() => false)) === true, 4000);
  out.foreground = await until(front, 3000);
  await sleep(300); // 창이 앞에 온 뒤 글 칸의 초점을 다시 주는 것(imeRefocus.ts)이 끝나게
  if (out.editorOpened && out.foreground) {
    const before = await value();
    await tap(0x15); // 한/영
    await sleep(200);
    if (front()) {
      await tap(0x52); // r
      await tap(0x4b); // k
      await sleep(300);
    }
    const after = await value();
    out.typedKorean = after.slice(before.length).includes('가');
    out.typed = after.slice(before.length);
    out.bounces = await js(win, 'document.documentElement.dataset.imeBounce || 0').catch(() => null);
    if (front()) {
      await tap(0x1b); // Esc: 조합을 끝낸다(편집 화면의 Esc는 조합 중이면 듣지 않는다)
      await sleep(100);
      await tap(0x15); // 한/영을 되돌린다
      await sleep(100);
    }
    await js(win, `(() => { const t = document.querySelector('.sheet textarea'); if (t) { t.value = ${JSON.stringify(before)}; t.dispatchEvent(new Event('input', { bubbles: true })); } return 1; })()`).catch(() => {});
  }
  if (out.editorOpened) await headCheck();
  if (out.editorOpened) await reopenCheck();
  if (out.editorOpened) await outsideCheck();
  out.fakeDeskEvents = fake.lines.slice(0, 20);
  out.hookErrors = deskMouse.errors;
  out.hookIgnored = deskMouse.ignored;
  out.hookTrace = deskMouse.trace.slice(-10);
  out.hookLastError = deskMouse.lastError;
  await restore();
  return out;
}

async function attach(_rt: Runtime, desk: Desk): Promise<Result> {
  let win = getWindow();
  if (!win) return { fields: {}, checks: { window: false } };
  const first0 = win;
  const firstHwnd = getHwnd();
  await until(() => getMode() !== null, 10000);
  await until(async () => (await js(first0, RENDERED)) === 'calendar', 15000);
  const rendered = (await js(first0, RENDERED)) as string;
  // 로그인 화면은 입력을 위해 창을 활성화 가능하게 둔다. 달력으로 넘어가 입력이 끝나면 다시 맨 아래로 간다.
  await until(() => !first0.isFocusable() && bottomNow(), 3000);
  // 끌어 옮기기는 위치 조정 상태에서만 된다(2026-11-20 사용자). 평소 상태에서 끌기를 보내도 창은 그대로다.
  const fromBounds = first0.getBounds();
  await js(first0, "window.calfifDesktop.dragStart(); window.calfifDesktop.drag('move', 30, 20); 1");
  const freeMoveIgnored = !(await until(() => first0.getBounds().x !== fromBounds.x || first0.getBounds().y !== fromBounds.y, 1500));
  // 바탕화면 아이콘 자리를 읽는 프로세스(iconWorker)가 자리를 보냈는지. 읽기만 한다.
  await until(() => iconWatch.grids > 0 || iconWatch.errors > 0, 10000);
  // 창을 아이콘 하나 위로 옮기면 달력에 그 자리가 뚫리고, 화면이 알리면 마우스를 바탕화면으로 보낸다. 시험 뒤 제자리로.
  let holeCut = false;
  let passThroughToggled = false;
  const icon = iconWatch.rects()[0];
  if (icon) {
    const keep = first0.getBounds();
    first0.setBounds({ ...keep, x: Math.round(icon.x - 20), y: Math.round(icon.y - 20) });
    const clip = "(document.querySelector('.calendar') || {style:{}}).style.clipPath || ''";
    holeCut = await until(async () => String(await js(first0, clip)).includes('evenodd'), 4000);
    await js(first0, 'window.calfifDesktop.setPassThrough(true); 1');
    const on = await until(() => iconWatch.passThrough(), 2000);
    await js(first0, 'window.calfifDesktop.setPassThrough(false); 1');
    passThroughToggled = on && (await until(() => !iconWatch.passThrough(), 2000));
    first0.setBounds(keep);
    await until(async () => !String(await js(first0, clip)).includes('evenodd') || keep.x === icon.x, 4000);
  }
  // 흘려보내던 채로 숨겼다가 보이면 흘려보내기를 풀고 화면이 다시 정한다(2026-12-04 사용자: 트레이에서 다시 연 뒤 단추가 안 눌렸다).
  await js(first0, 'window.calfifDesktop.setPassThrough(true); 1');
  const passBeforeHide = await until(() => iconWatch.passThrough(), 2000);
  toggleHidden();
  await sleep(300);
  const releasedOnHide = !iconWatch.passThrough();
  toggleHidden();
  await sleep(300);
  const hideShowReleased = passBeforeHide && releasedOnHide && !iconWatch.passThrough() && first0.isVisible();
  const icons = { iconGrids: iconWatch.grids, iconErrors: iconWatch.errors, iconLastError: iconWatch.lastError, holesSent: iconWatch.holesSent, iconCount: iconWatch.rects().length, holeCut, passThroughToggled, hideShowReleased };
  const first = await measure(win);
  const bridgeKeys = (await js(win, 'Object.keys(window.calfifDesktop || {}).sort()')) as string[];
  const rendererGlobals = (await js(win, '[typeof require, typeof process].join(",")')) as string;
  // Electron의 기본 메뉴가 없고(그 단축키도 없다) 창은 최소화할 수 없다.
  const applicationMenu = Menu.getApplicationMenu() === null ? null : 'installed';
  const minimizable = first0.isMinimizable();

  const navBefore = blocked.navigations;
  const popBefore = blocked.popups;
  const popup = await js(win, "(() => { const w = window.open('https://example.invalid/'); location.href = 'https://example.invalid/'; return w === null; })()");
  await sleep(500);
  const stayed = win.webContents.getURL().startsWith('app://calfif/');
  const navigationBlocked = stayed && blocked.navigations > navBefore;
  const popupBlocked = popup === true && blocked.popups > popBefore;

  // 입력을 받는 동안과 끝난 뒤에도 도구 창 모양이 남는다(Electron의 setFocusable이 작업 표시줄 단추를 되살리므로 앱이 다시 뺀다).
  const interactive: boolean[] = [];
  const toolWindowDuring: boolean[] = [];
  for (const on of [true, false]) {
    await js(first0, `window.calfifDesktop.setInteractive(${on})`);
    await until(() => first0.isFocusable() === on, 2000);
    interactive.push(first0.isFocusable());
    await sleep(200); // 도구 창 모양은 다음 턴에 다시 건다
    toolWindowDuring.push(toolStyle());
  }
  const atBottomAfterInteractive = await until(bottomNow, 2000);
  // 맨 위에 보기: Electron의 값이 아니라 실제 창의 WS_EX_TOPMOST를 본다(2026-12-04 사용자: "맨위로 보기체크 했는데, 브라우저 띄우면 가려 지는데?").
  // 켠 직후, 입력을 받았다가 끝난 뒤, 숨겼다 보인 뒤, 끈 뒤.
  const topEx = (): boolean => (getExStyle(getHwnd()) & 0x8) !== 0;
  const topSteps: Record<string, boolean | string> = {};
  let topStep = 'start';
  try {
    // 제목 줄 메뉴("…")가 닫힐 때 부르는 keepBottom이 항목을 누른 것(맨 위에 보기 켜기)보다 먼저 오는 차례: 다음 턴의 맨 아래로 보내기가
    // 맨 위 표시를 지우면 안 된다. 창을 위로 올려 맨 아래가 아니게 한 뒤 같은 차례에 둘을 부른다.
    first0.moveTop();
    await sleep(300);
    topStep = 'menuRace';
    const assertsBefore = blocked.bottomAsserts;
    topSteps.menuRaceBottomBefore = isAtBottom(windowsBelow(getHwnd(), getProgman()), getProgman());
    keepBottom();
    setAlwaysOnTop(true);
    await sleep(600);
    topSteps.menuRace = topEx();
    topSteps.menuRaceBottomCalls = String(blocked.bottomAsserts - assertsBefore);
    setAlwaysOnTop(false);
    await sleep(600);
    setAlwaysOnTop(true);
    await sleep(500);
    topStep = 'on'; topSteps.on = topEx();
    topStep = 'onElectron'; topSteps.onElectron = first0.isAlwaysOnTop();
    await js(first0, 'window.calfifDesktop.setInteractive(true)');
    await sleep(400);
    topStep = 'interactive'; topSteps.interactive = topEx();
    await js(first0, 'window.calfifDesktop.setInteractive(false)');
    await sleep(600);
    topStep = 'afterInput'; topSteps.afterInput = topEx();
    toggleHidden();
    await sleep(300);
    toggleHidden();
    await sleep(600);
    topStep = 'afterHideShow'; topSteps.afterHideShow = topEx();
    // 밖에서 맨 위 표시가 지워져도(사용자의 앱에서 본 상태) 앱이 2초 안팎에 다시 건다(window.ts의 keepTop).
    const reBefore = blocked.topReasserts;
    setTopmost(getHwnd(), false);
    await sleep(150);
    topSteps.stripped = !topEx();
    await until(topEx, 4000);
    topStep = 'recovered'; topSteps.recovered = topEx();
    topSteps.reasserts = String(blocked.topReasserts - reBefore);
    setAlwaysOnTop(false);
    await sleep(600);
    topStep = 'off'; topSteps.off = topEx();
  } catch (e) {
    topSteps.error = topStep + ': ' + String(e);
    setAlwaysOnTop(false);
  }
  const onTopReal = topSteps.menuRace === true && topSteps.on === true && topSteps.interactive === true && topSteps.afterInput === true && topSteps.afterHideShow === true && topSteps.recovered === true && topSteps.off === false;
  const ime = await deskProbe(first0);

  const shotInfo = await capture(first0, 'attach');
  // 메모 편집 화면(쪽지 모양)의 그림: 메모가 있는 첫 칸을 두 번 누른 것으로 쳐서 열고 찍은 뒤 Esc로 닫는다(지어낸 자료).
  // 라이트와 다크 테마(설정 → 테마 → 밝기) 둘 다 찍는다.
  const editorShots: (string | null)[] = [];
  for (const theme of ['light', 'dark'] as const) {
    const opened = await js(first0, `(() => { document.documentElement.dataset.theme = '${theme}'; const c = [...document.querySelectorAll('.grid.current .cell')].find((x) => x.querySelector('.ln')) ?? document.querySelector('.grid.current .cell'); c?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); return !!c; })()`).catch(() => false);
    await sleep(800);
    editorShots.push(opened ? (await capture(first0, theme === 'light' ? 'editor' : 'editor-dark')).shot : null);
    await js(first0, `document.querySelector('.sheet')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); document.documentElement.removeAttribute('data-theme'); 1`).catch(() => undefined);
    await sleep(300);
  }
  const editorShot = editorShots.join(' ');

  // 탐색기 재시작 흉내: 창을 없애면 5초 안에 다시 붙은 창이 있어야 한다.
  const createdBefore = windowsCreated();
  first0.destroy();
  const recreated = await until(() => windowsCreated() > createdBefore && getMode() === 'owned', 5000);
  win = getWindow();
  const second = win ? await measure(win) : null;
  // 맨 아래로 보낸 횟수는 여기까지(보통의 동작)만 센다. 아래 시험은 일부러 맨 아래가 아닌 상태를 만든다.
  const bottomAssertsNormal = blocked.bottomAsserts;

  // 맨 위에 보기를 켠 채 창을 새로 만들면(앱을 다시 켬, 탐색기 재시작) 새 창도 실제로 맨 위여야 한다.
  if (win) {
    setAlwaysOnTop(true);
    const createdBeforeTop = windowsCreated();
    win.destroy();
    await until(() => windowsCreated() > createdBeforeTop && getMode() === 'owned', 5000);
    const topWin = getWindow();
    if (topWin) await until(async () => (await jsOr(topWin, RENDERED, '')) === 'calendar' && !topWin.isFocusable(), 15000);
    await sleep(1500);
    topSteps.afterRecreate = topEx();
    topSteps.afterRecreateElectron = topWin?.isAlwaysOnTop() ?? false;
    setAlwaysOnTop(false);
    await sleep(500);
    win = getWindow();
  }

  // 앱이 끝나는 중이 아니면 창을 닫을 수 없다(Alt+F4와 같은 길). 닫혔으면 다시 만든 창으로 이어 간다.
  let closeBlocked = false;
  if (win) {
    const closesBefore = blocked.closes;
    const createdBeforeClose = windowsCreated();
    win.close();
    await sleep(500);
    closeBlocked = !win.isDestroyed() && win.isVisible() && getWindow() === win && windowsCreated() === createdBeforeClose && blocked.closes > closesBefore;
    if (!closeBlocked) await until(() => windowsCreated() > createdBeforeClose && getMode() === 'owned', 5000);
  }

  let minimizeRestored = false;
  let crash: Record<string, unknown> = { crashRecovered: false };
  let ownerLost: Record<string, unknown> = { ownerLostRecovered: false };
  const w = getWindow();
  if (w) {
    await until(async () => (await jsOr(w, RENDERED, '')) === 'calendar' && !w.isFocusable(), 15000);
    // 그래도 최소화되면 활성화하지 않고 되돌린다.
    w.minimize();
    minimizeRestored = await until(() => !w.isMinimized() && w.isVisible() && !w.isFocusable(), 2000);
    crash = await crashAndRecover(w, desk);
    ownerLost = await loseOwner(firstHwnd);
  }

  const instance = await secondInstance();
  const fields = {
    ...first, rendered, bridgeKeys, rendererGlobals, applicationMenu, minimizable, navigationBlocked, popupBlocked, interactive,
    toolWindowWhileInteractive: toolWindowDuring[0], toolWindowAfterInteractive: toolWindowDuring[1], atBottomAfterInteractive, closeBlocked,
    recreated, ownerIsProgmanAfterRecreate: second?.ownerIsProgman ?? false, atBottomAfterRecreate: second?.atBottom ?? false, minimizeRestored, ...crash, ...ownerLost,
    loginItemCalls, nativeLoaded: nativeLoaded(), nestedNativeCalls: nestedNativeCalls(), bottomAsserts: bottomAssertsNormal, bottomAssertsTotal: blocked.bottomAsserts,
    secondInstance: instance, ...shotInfo, editorShot, freeMoveIgnored, ...icons, ime, topSteps,
  };
  const checks = {
    mode: first.mode === 'owned', ownerIsProgman: first.ownerIsProgman, atBottom: first.atBottom, toolWindow: first.toolWindow,
    appWindow: !first.appWindow, focusable: !first.focusable, visible: first.visible, rendered: rendered === 'calendar',
    bridgeKeys: JSON.stringify(bridgeKeys) === JSON.stringify(BRIDGE_KEYS), rendererGlobals: rendererGlobals === 'undefined,undefined',
    applicationMenu: applicationMenu === null, minimizable: minimizable === false, closeBlocked, minimizeRestored,
    navigationBlocked, popupBlocked, interactive: interactive[0] === true && interactive[1] === false, atBottomAfterInteractive,
    toolWindowWhileInteractive: toolWindowDuring[0] === true, toolWindowAfterInteractive: toolWindowDuring[1] === true,
    recreated, ownerIsProgmanAfterRecreate: fields.ownerIsProgmanAfterRecreate, crashRecovered: crash.crashRecovered === true, ownerLostRecovered: ownerLost.ownerLostRecovered === true,
    loginItemCalls: loginItemCalls === 0, nativeLoaded: fields.nativeLoaded, nestedNativeCalls: fields.nestedNativeCalls === 0,
    secondInstance: instance.exitCode === 0 && instance.notified, bottomAsserts: bottomAssertsNormal <= 20,
    // 그 자리를 사용자의 창이 덮고 있어 마우스를 보내지 않았으면(skipped) 건너뛴 것으로 둔다.
    deskDrag: ime.skipped !== undefined || (ime.dragToDesk === true && ime.dragOpenedEditor === false), dragBox: ime.skipped !== undefined || (Array.isArray(ime.dragBox) && ime.dragBoxGone === true), deskMenu: ime.skipped !== undefined || (ime.cellMenu === true && ime.rightSwallowed === true),
    deskOpen: ime.skipped !== undefined || (ime.editorOpened === true && ime.foreground === true), imeKorean: ime.skipped !== undefined || ime.typedKorean === true, headNotSelected: ime.headSkipped === undefined || ime.headSkipped === '2-3', deskReopenOther: ime.reopenedOther === undefined || (ime.reopenFromEditor === true && ime.reopenedOther === true) || ime.reopenedOther === 'no other cell', deskKeyBlurKeeps: ime.keyBlurLostFocus !== true || ime.keptOnKeyBlur === true, deskOutsideCloses: ime.outsidePointFake !== true || ime.closedOnOutsidePress === true, hideShowClicks: ime.beforeHideClicked !== true || ime.hideShowPointOwn !== true || ime.hideShowClicked === true, hideShowReleased, onTopReal: onTopReal && topSteps.afterRecreate === true, mouseHookErrors: ime.hookErrors === undefined || ime.hookErrors === 0, freeMoveIgnored, iconsRead: icons.iconGrids > 0 && icons.iconErrors === 0, holeCut: icons.iconCount === 0 || (holeCut && passThroughToggled),
  };
  return { fields, checks };
}

const registeredHotkeys = (): number => [HIDE_KEY, CONTENT_KEY].filter((k) => globalShortcut.isRegistered(k)).length;

// 화면(렌더러)을 Electron의 길로 죽인다. 입력 중(단축키 멈춤)이었어도 죽은 뒤 5초 안에 같은 창에 달력이 다시 그려지고,
// 창은 입력을 받지 않으며 맨 아래에 있고, 켜 둔 단축키(하나)가 다시 등록되어야 한다. 시간은 render-process-gone에서 잰다.
async function crashAndRecover(win: BrowserWindow, desk: Desk): Promise<Record<string, unknown>> {
  desk.applySystem({ hideHotkey: { accelerator: HIDE_KEY, enabled: true } });
  await js(win, 'window.calfifDesktop.setInteractive(true)');
  const pausedBeforeCrash = await until(() => win.isFocusable() && registeredHotkeys() === 0, 3000);
  let goneAt = 0;
  let reloadStartedMs: number | null = null;
  let loaded = false;
  const gone = new Promise<string>((resolve) =>
    win.webContents.once('render-process-gone', (_e, d) => {
      goneAt = Date.now();
      win.webContents.once('did-start-navigation', () => (reloadStartedMs = Date.now() - goneAt));
      win.webContents.once('did-finish-load', () => (loaded = true));
      resolve(d.reason);
    }),
  );
  win.webContents.forcefullyCrashRenderer();
  const crashReason = await Promise.race([gone, sleep(3000).then(() => 'none')]);
  if (crashReason === 'none') return { crashRecovered: false, crashReason, pausedBeforeCrash };
  // 죽은 화면이나 읽는 중인 화면에는 묻지 않는다(executeJavaScript가 늦게 답해 잰 시간이 늘어난다).
  const recovered = async () =>
    loaded && getWindow() === win && !win.isFocusable() && registeredHotkeys() === 1 && bottomNow() && (await jsOr(win, RENDERED, '')) === 'calendar';
  const ok = await until(recovered, Math.max(0, 5000 - (Date.now() - goneAt)));
  const crashRecoveredMs = Date.now() - goneAt;
  desk.applySystem({ hideHotkey: { accelerator: HIDE_KEY, enabled: false } });
  return { crashRecovered: pausedBeforeCrash && ok && crashRecoveredMs <= 5000, crashReason, crashRecoveredMs, reloadStartedMs, pausedBeforeCrash };
}

// 탐색기 재시작 흉내(실제 길): 붙어 있는 Progman 핸들을 이미 없어진 창(앞에서 없앤 첫 창)의 핸들로 바꾼다.
// 주기적인 확인이 이를 알아채고 8초 안에 실제 Progman이 소유한, 보이고 입력을 받지 않으며 맨 아래인 창 하나가 있어야 한다.
async function loseOwner(stale: bigint): Promise<Record<string, unknown>> {
  const staleIsWindow = isWindow(stale);
  const before = getWindow();
  const createdBefore = windowsCreated();
  setStaleProgmanForSmoke(stale);
  const lostAt = Date.now();
  const ok = await until(() => {
    const w = getWindow();
    if (!w || w === before || windowsCreated() <= createdBefore || getMode() !== 'owned') return false;
    const real = findProgman();
    return real !== 0n && getProgman() === real && getOwner(getHwnd()) === real && w.isVisible() && !w.isFocusable() && bottomNow() && BrowserWindow.getAllWindows().length === 1;
  }, 8000);
  return { ownerLostRecovered: staleIsWindow === false && ok, ownerLostRecoveredMs: Date.now() - lostAt, staleIsWindow, windowsAfterOwnerLost: BrowserWindow.getAllWindows().length };
}

const same = (a: Rect, b: Rect | null | undefined) => !!b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
const rectOf = (r: Rect): Rect => ({ x: r.x, y: r.y, width: r.width, height: r.height });

// 실제 Esc 키를 한 번 누른다. 이 앱이 Esc를 전역 단축키로 잡고 있을 때만 보낸다(아니면 다른 앱에 간다). 보냈으면 true.
async function pressEscape(): Promise<boolean> {
  const koffi = require('koffi') as typeof import('koffi');
  const u32 = koffi.load('user32.dll');
  const SendInput = u32.func('uint32_t __stdcall SendInput(uint32_t n, uint8_t *inputs, int size)');
  if (!(await until(() => globalShortcut.isRegistered('Escape'), 1000))) return false;
  const keys = new Uint8Array(80); // INPUT(x64) 둘: 누름과 뗌
  const v = new DataView(keys.buffer);
  for (const at of [0, 40]) {
    v.setUint32(at, 1, true);
    v.setUint16(at + 8, 0x1b, true);
    v.setUint32(at + 12, at ? 2 : 0, true);
  }
  return SendInput(2, keys, 40) === 2;
}

// 위치 조정을 앱 안의 길(IPC 메시지와 setBounds)로만 움직여 본다. 마우스 입력은 흉내 내지 않는다.
async function bounds(rt: Runtime): Promise<Result> {
  const win = getWindow();
  if (!win) return { fields: {}, checks: { window: false } };
  await until(() => getMode() !== null, 10000);
  await until(async () => (await js(win, RENDERED)) !== '', 15000);
  const displays = displayInfos();
  const key = layoutKey(displays);
  const initial = rectOf(win.getBounds());
  const overlayOpen = async (open: boolean) => until(async () => ((await js(win, "!!document.querySelector('.adjust')")) as boolean) === open, 3000);
  const send = (code: string) => js(win, `window.calfifDesktop.${code}`);
  const bottom = () => isAtBottom(windowsBelow(getHwnd(), getProgman()), getProgman());

  startAdjust();
  const topDuring = win.isAlwaysOnTop();
  const overlayShown = await overlayOpen(true);
  await send('dragStart()');
  await send("drag('move', -50000, 0)");
  await until(() => win.getBounds().x !== initial.x, 3000);
  const offscreen = rectOf(win.getBounds());
  const visibleOverlap = displays.some((d) => {
    const w = d.workArea;
    return Math.min(offscreen.x + offscreen.width, w.x + w.width) - Math.max(offscreen.x, w.x) >= 80 && Math.min(offscreen.y + offscreen.height, w.y + w.height) - Math.max(offscreen.y, w.y) >= 80;
  });
  await send('adjustDone(false)');
  await until(() => !windowState.adjusting, 3000);
  await until(() => win.getBounds().x === initial.x, 3000);
  const cancelled = rectOf(win.getBounds());
  const overlayClosedAfterCancel = await overlayOpen(false);

  // 메뉴에서 연 뒤 아무 데도 누르지 않고 Esc: 옮긴 것이 취소된다(2026-12-28 사용자).
  startAdjust();
  await overlayOpen(true);
  await send('dragStart()');
  await send("drag('move', -120, 0)");
  await until(() => win.getBounds().x !== initial.x, 3000);
  const escSent = await pressEscape();
  const escCancelled = escSent && (await until(() => !windowState.adjusting, 3000)) && same(rectOf(win.getBounds()), initial) && (await overlayOpen(false));
  if (windowState.adjusting) await send('adjustDone(false)');
  await until(() => !windowState.adjusting, 3000);
  const escReleased = !globalShortcut.isRegistered('Escape'); // 끝나면 다른 앱이 Esc를 쓸 수 있다

  // 위쪽의 안내 막대를 마우스로 끌면 창이 그만큼 옮겨진다(2026-12-28 사용자). 이 창에만 보내는 입력이라 사용자의 마우스는 움직이지 않는다.
  startAdjust();
  await overlayOpen(true);
  const hint = (await js(win, "(() => { const r = document.querySelector('.adjust-hint').getBoundingClientRect(); return { x: Math.round(r.left + 60), y: Math.round(r.top + r.height / 2) }; })()")) as { x: number; y: number };
  const barFrom = rectOf(win.getBounds());
  const mouse = (type: 'mouseDown' | 'mouseMove' | 'mouseUp', dx: number, dy: number) =>
    win.webContents.sendInputEvent({ type, button: 'left', clickCount: 1, x: hint.x, y: hint.y, globalX: barFrom.x + hint.x + dx, globalY: barFrom.y + hint.y + dy, modifiers: type === 'mouseMove' ? ['leftbuttondown'] : [] });
  mouse('mouseDown', 0, 0);
  mouse('mouseMove', -40, 0);
  mouse('mouseMove', -90, 0);
  await until(() => win.getBounds().x === barFrom.x - 90, 3000);
  mouse('mouseUp', -90, 0);
  const barMoved = { from: barFrom, to: rectOf(win.getBounds()) };
  const barDragged = barMoved.to.x === barFrom.x - 90 && barMoved.to.width === barFrom.width;
  await send('adjustDone(false)');
  await until(() => !windowState.adjusting, 3000);
  await until(() => win.getBounds().x === initial.x, 3000);

  startAdjust();
  await send('dragStart()');
  await send("drag('se', -200, -100)");
  await until(() => win.getBounds().width !== initial.width, 3000);
  await send('adjustDone(true)');
  await until(() => !windowState.adjusting, 3000);
  const applied = rectOf(win.getBounds());
  const topAfter = win.isAlwaysOnTop();
  const atBottomAfter = await until(bottom, 3000);
  const overlayClosedAfterApply = await overlayOpen(false);

  const saved = loadDesktopSettings(join(rt.profileDir, 'settings.json'));
  const savedBounds = saved.settings.bounds[key];
  const reloaded = resolveBounds(saved.settings.bounds, displays);
  const fields = {
    layoutKey: key, initial, offscreen, cancelled, cancelRestored: same(cancelled, initial), applied, savedBounds, reloaded,
    settingsStatus: saved.status, alwaysOnTop: [topDuring, topAfter], atBottomAfter, loginItemCalls, overlayShown, overlayClosedAfterCancel, overlayClosedAfterApply, barMoved, escSent, escCancelled, escReleased, escAfterApply: globalShortcut.isRegistered('Escape'),
  };
  const checks = {
    initialIsDefault: same(initial, defaultBounds(displays)),
    offscreenVisible: visibleOverlap && same(offscreen, clampBounds(offscreen, displays.map((d) => d.workArea))),
    cancelRestored: same(cancelled, initial),
    appliedWidth: applied.width === initial.width - 200 && applied.height === initial.height - 100,
    savedMatches: same(applied, savedBounds), reloadedMatches: same(applied, reloaded),
    alwaysOnTop: topDuring === true && topAfter === false, atBottomAfter,
    overlay: overlayShown && overlayClosedAfterCancel && overlayClosedAfterApply, barDragged, escCancelled, escReleased: escReleased && !globalShortcut.isRegistered('Escape'), loginItemCalls: loginItemCalls === 0,
  };
  return { fields, checks };
}

const trayLabels = (): string[] => (trayMenu()?.items ?? []).map((i) => (i.type === 'separator' ? '-' : i.label));
const trayItem = (label: string): MenuItem | undefined => trayMenu()?.items.find((i) => i.label === label);
const TRAY_EXPECTED = ['캘린더 숨기기', '내용 숨기기', '맨 위에 보기', '-', '위치 및 크기', '설정', 'Windows 시작 시 실행', '-', '제품 정보', '닫기'];

// 트레이 메뉴 항목을 실제 Menu의 항목으로 눌러 본다. 단축키는 눌러 볼 수 없으므로 같은 동작 함수를 부른다.
async function tray(rt: Runtime, desk: Desk): Promise<Result> {
  const win = getWindow();
  if (!win) return { fields: {}, checks: { window: false } };
  await until(() => getMode() !== null, 10000);
  await until(async () => (await js(win, RENDERED)) !== '', 15000);
  const settingsFile = join(rt.profileDir, 'settings.json');
  const savedSettings = () => loadDesktopSettings(settingsFile).settings;
  const htmlHidden = async () => (await js(win, "document.documentElement.classList.contains('content-hidden')")) as boolean;
  const bottom = () => isAtBottom(windowsBelow(getHwnd(), getProgman()), getProgman());
  const click = (label: string) => trayItem(label)?.click();

  const trayCreated = trayMenu() !== null;
  const menuNames = trayLabels();
  const start = trayItem('Windows 시작 시 실행');
  const startItem = { checked: start?.checked, enabled: start?.enabled };

  const visible: boolean[] = [];
  click('캘린더 숨기기');
  visible.push(win.isVisible());
  const labelWhenHidden = trayLabels()[0];
  const hiddenState = windowState.hidden;
  click('캘린더 보이기');
  visible.push(win.isVisible());
  const labelWhenShown = trayLabels()[0];

  const contentHidden: boolean[] = [];
  const contentSaved: boolean[] = [];
  click('내용 숨기기');
  await until(htmlHidden, 3000);
  contentHidden.push(await htmlHidden());
  contentSaved.push(savedSettings().contentHidden);
  const contentLabelWhenHidden = trayLabels()[1];
  click('내용 보이기');
  await until(async () => !(await htmlHidden()), 3000);
  contentHidden.push(await htmlHidden());
  contentSaved.push(savedSettings().contentHidden);

  const onTop: boolean[] = [];
  click('맨 위에 보기');
  onTop.push(win.isAlwaysOnTop());
  const onTopSaved = savedSettings().alwaysOnTop;
  const onTopChecked = trayItem('맨 위에 보기')?.checked;
  click('맨 위에 보기');
  onTop.push(win.isAlwaysOnTop());
  const atBottomAfterOnTopOff = await until(bottom, 3000);

  // 화면이 입력을 받는 동안(로그인 화면 포함)은 단축키가 멈춰 등록되지 않는다. 달력이 뜨고 입력이 끝난 뒤에 등록을 본다.
  // 끝나지 않으면 단축키 실패가 아니라 이것으로 알린다.
  const inputEndedBeforeHotkeys = await until(async () => (await js(win, RENDERED)) === 'calendar' && !win.isFocusable(), 15000);
  // 설정 바꾸기는 화면의 다리(IPC)로 보낸다.
  const bridge = (patch: string) => js(win, `window.calfifDesktop.setSystem(${patch})`) as Promise<SystemState>;
  const hotkeyPatch = (key: string, name: 'hideHotkey' | 'contentHotkey', enabled: boolean) => `{ ${name}: { accelerator: '${key}', enabled: ${enabled} } }`;
  await bridge(hotkeyPatch(HIDE_KEY, 'hideHotkey', true));
  const both = await bridge(hotkeyPatch(CONTENT_KEY, 'contentHotkey', true));
  const registeredBoth = [globalShortcut.isRegistered(HIDE_KEY), globalShortcut.isRegistered(CONTENT_KEY)];
  const off = await bridge(hotkeyPatch(HIDE_KEY, 'hideHotkey', false));
  const hideRegisteredAfterOff = globalShortcut.isRegistered(HIDE_KEY);
  const contentRegisteredAfterOff = globalShortcut.isRegistered(CONTENT_KEY);
  const badPatchState = (await js(win, "window.calfifDesktop.setSystem('x')")) as SystemState;
  const badPatchIgnored = JSON.stringify(badPatchState.settings) === JSON.stringify(off.settings);
  const startPatch = await bridge('{ startWithWindows: true }');
  const system = (await js(win, 'window.calfifDesktop.getSystem()')) as SystemState;

  // 시험이 끝나면 단축키를 모두 풀고 설정도 되돌린다.
  desk.applySystem({ hideHotkey: { accelerator: HIDE_KEY, enabled: false }, contentHotkey: { accelerator: CONTENT_KEY, enabled: false } });
  const noneRegistered = !globalShortcut.isRegistered(HIDE_KEY) && !globalShortcut.isRegistered(CONTENT_KEY);

  // 숨긴 채로 창이 다시 만들어져도(탐색기 재시작과 같은 길) 새 창은 보이지 않게 붙고, 보이기를 누르면 보인다.
  click('캘린더 숨기기');
  const createdBefore = windowsCreated();
  win.destroy();
  await until(() => windowsCreated() > createdBefore && getMode() === 'owned', 5000);
  const win2 = getWindow();
  const hiddenSurvivesRecreate = !!win2 && win2 !== win && getMode() === 'owned' && !win2.isVisible() && windowState.hidden && trayLabels()[0] === '캘린더 보이기';
  click('캘린더 보이기');
  const shownAfterRecreate = !!win2 && (await until(() => win2.isVisible() && getOwner(getHwnd()) === getProgman(), 2000));

  const fields = {
    trayCreated, trayMenu: menuNames, startItem, labelWhenHidden, hiddenState, labelWhenShown, contentLabelWhenHidden, visible, contentHidden,
    contentHiddenSaved: contentSaved.every((v, i) => v === contentHidden[i]), alwaysOnTop: onTop, onTopSaved, onTopChecked, atBottomAfterOnTopOff,
    inputEndedBeforeHotkeys, hotkeys: both.hotkeys, registeredBoth, hotkeysAfterOff: off.hotkeys, hideRegisteredAfterOff, contentRegisteredAfterOff, badPatchIgnored,
    startWithWindowsAfterPatch: startPatch.settings.startWithWindows, canStartWithWindows: system.canStartWithWindows, noneRegistered, hiddenSurvivesRecreate, shownAfterRecreate, loginItemCalls,
  };
  const checks = {
    trayCreated, trayMenu: JSON.stringify(menuNames) === JSON.stringify(TRAY_EXPECTED),
    startItem: startItem.checked === false && startItem.enabled === false,
    visible: visible[0] === false && visible[1] === true, hiddenState, labels: labelWhenHidden === '캘린더 보이기' && labelWhenShown === '캘린더 숨기기' && contentLabelWhenHidden === '내용 보이기',
    contentHidden: contentHidden[0] === true && contentHidden[1] === false, contentHiddenSaved: fields.contentHiddenSaved,
    alwaysOnTop: onTop[0] === true && onTop[1] === false, onTopSaved, onTopChecked: onTopChecked === true, atBottomAfterOnTopOff,
    inputEndedBeforeHotkeys, hotkeys: both.hotkeys.hide === 'ok' && both.hotkeys.content === 'ok', registeredBoth: registeredBoth[0] && registeredBoth[1],
    hideOff: off.hotkeys.hide === 'off' && !hideRegisteredAfterOff && contentRegisteredAfterOff, badPatchIgnored,
    startIgnored: startPatch.settings.startWithWindows === null && system.canStartWithWindows === false, noneRegistered, hiddenSurvivesRecreate, shownAfterRecreate,
    loginItemCalls: loginItemCalls === 0,
  };
  return { fields, checks };
}

// 테마마다 [문서에 걸린 이름, 저장된 이름, 칸의 모서리].
const SKIN_RESULTS = ['paper paper 10px', 'night night 8px', 'city city 3px', 'city3d city3d 5px', 'skyline skyline 4px', 'window window 4px', 'cyber cyber 2px', 'sea sea 12px', 'wave wave 10px', 'dusk dusk 9px', 'reef reef 12px', 'forest forest 7px', 'mist mist 6px', 'lake lake 8px', 'alps alps 8px', 'peak peak 7px', 'fjord fjord 8px', 'falls falls 10px', 'cloudsea cloudsea 10px', 'canyon canyon 4px', 'dunes dunes 8px', 'salt salt 6px', 'mirror mirror 12px', 'steppe steppe 10px', 'ridge ridge 9px', 'road road 4px', 'field field 8px', 'space space 14px', 'galaxy galaxy 6px', 'aurora aurora 8px', 'nebula nebula 6px', 'clouds clouds 14px', 'blossom blossom 12px', 'beach beach 12px', 'maple maple 5px', 'snow snow 6px', ' default 4px'];
// 창의 여러 자리를 누르면 Windows가 무엇으로 보는지(WM_NCHITTEST) 다른 프로세스(PowerShell)에서 묻는다. 마우스는 움직이지 않는다.
// 1은 창 안, 2는 끌어 옮기는 제목 줄, 10~17은 크기를 바꾸는 가장자리다(왼쪽 10, 오른쪽 11, 위 12, 아래 15, 오른쪽 아래 17).
function hitTest(win: BrowserWindow, points: Record<string, [number, number]>): Promise<Record<string, number>> {
  const hwnd = win.getNativeWindowHandle().readBigInt64LE(0).toString();
  const lines = Object.entries(points).map(([name, [x, y]]) => `'${name} ' + [S.H]::SendMessageW([IntPtr]${hwnd}, 0x84, [IntPtr]::Zero, [IntPtr]([long](((${Math.round(y)} -band 0xffff) -shl 16) -bor (${Math.round(x)} -band 0xffff))))`);
  const script = `Add-Type -Name H -Namespace S -MemberDefinition '[DllImport("user32.dll")] public static extern System.IntPtr SendMessageW(System.IntPtr h, uint m, System.IntPtr w, System.IntPtr l);'; ${lines.join('; ')}`;
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-Command', script], { timeout: 15000, windowsHide: true }, (_e, out) => {
      resolve(Object.fromEntries(String(out).trim().split(/\r?\n/).filter(Boolean).map((l) => [l.split(' ')[0], Number(l.split(' ')[1])])));
    });
  });
}

// 설정을 앱 안의 길(메뉴의 "설정", 화면의 입력 이벤트, 다리)로 열어 보고 닫는다. 설정은 달력과 따로 뜨는 창이다(settingsWindow.ts).
// 단축키는 끝날 때 모두 푼다.
async function settings(rt: Runtime, desk: Desk): Promise<Result> {
  const win = getWindow();
  if (!win) return { fields: {}, checks: { window: false } };
  await until(() => getMode() !== null, 10000);
  await until(async () => (await js(win, RENDERED)) === 'calendar', 15000);
  await until(() => !win.isFocusable(), 3000);
  const bottom = () => isAtBottom(windowsBelow(getHwnd(), getProgman()), getProgman());
  const savedWindow = () => loadDesktopSettings(join(rt.profileDir, 'settings.json')).settings.settingsWindow[layoutKey(displayInfos())] ?? null;
  const areas = () => displayInfos().map((d) => d.workArea);
  const equal = (a: Rect | null, b: Rect | null) => a !== null && b !== null && Math.abs(a.x - b.x) <= 1 && Math.abs(a.y - b.y) <= 1 && Math.abs(a.width - b.width) <= 1 && Math.abs(a.height - b.height) <= 1;
  /** 설정 창이 뜨고 내용이 그려질 때까지 기다린다. */
  const openedWindow = async (): Promise<BrowserWindow | null> => {
    await until(() => settingsWindow.current()?.isVisible() === true, 5000);
    const w = settingsWindow.current();
    return w && (await until(async () => (await jsOr(w, "!!document.querySelector('.desk-settings')", false)) === true, 3000)) ? w : null;
  };
  const gone = () => until(() => settingsWindow.current() === null, 3000);

  const t0 = Date.now();
  desk.runAction('settings');
  let set = await openedWindow();
  const openedMs = Date.now() - t0;
  if (!set) return { fields: { openedMs }, checks: { opened: false } };
  const opened = true;
  const place = rectOf(set.getBounds());
  const wantedPlace = settingsBounds(null, win.getBounds(), areas());
  const clickTab = (name: string) => js(set!, `[...document.querySelectorAll('[role="tab"]')].find((t) => t.textContent === '${name}').click()`);
  const rowOf = (label: string) => `[...document.querySelectorAll('.srow')].find((r) => r.querySelector('.srow-label').textContent === '${label}')`;
  const tabs = (await js(set, "[...document.querySelectorAll('[role=\"tab\"]')].map((t) => t.textContent)")) as string[];

  // 달력은 바탕화면에 그대로 있다: 덮이지 않고, 입력을 받는 창으로 바뀌지 않고, 맨 아래다. 설정 창에는 메인으로 가는 다리가 없다.
  const calendarUntouched = {
    noSheet: (await js(win, "!document.querySelector('.sheet, .scrim')")) as boolean,
    notFocusable: !win.isFocusable(), atBottom: await until(bottom, 3000), hash: (await js(win, 'location.hash')) as string,
  };
  const bridgeInWindow = (await js(set, 'typeof window.calfifDesktop')) as string;
  const windowTitle = set.getTitle();
  const taskbar = (getExStyle(set.getNativeWindowHandle().readBigInt64LE(0)) & 0x80) === 0; // 도구 창이 아니다(작업 표시줄에 나온다)

  // 내용이 창을 채우고, 제목 줄은 창을 끄는 자리이고, 가장자리는 크기를 바꾸는 자리다.
  type Fit = { fills: boolean; columns: number; scheme: string; bg: string };
  const fit = async (): Promise<Fit> => (await js(set!, "(() => { const r = document.querySelector('.desk-settings').getBoundingClientRect(); return { fills: r.left === 0 && r.top === 0 && Math.abs(r.right - innerWidth) < 1 && Math.abs(r.bottom - innerHeight) < 1, columns: getComputedStyle(document.querySelector('.skin-cards')).gridTemplateColumns.split(' ').length, scheme: getComputedStyle(document.documentElement).colorScheme, bg: getComputedStyle(document.body).backgroundColor }; })()")) as Fit;
  await clickTab('테마');
  await sleep(300);
  const small = await fit();
  await capture(set, 'settings-default');
  const px = screen.dipToScreenRect(set, set.getBounds());
  const zoom = px.width / set.getBounds().width;
  const midY = px.y + px.height / 2;
  const hits = await hitTest(set, {
    bar: [px.x + 60 * zoom, px.y + 22 * zoom], close: [px.x + px.width - 30 * zoom, px.y + 22 * zoom], inside: [px.x + 60 * zoom, midY],
    left: [px.x - 3, midY], right: [px.x + px.width + 2, midY], top: [px.x + px.width / 2, px.y + 1], bottom: [px.x + px.width / 2, px.y + px.height + 2], corner: [px.x + px.width + 2, px.y + px.height + 2],
  });

  // 다른 모니터로 옮기고(하나뿐이면 같은 모니터의 다른 자리) 넓힌다. 저장되고, 닫았다 열면 그 자리와 크기로 뜬다.
  const here = screen.getDisplayMatching(set.getBounds()).id;
  const other = screen.getAllDisplays().find((d) => d.id !== here);
  const area = (other ?? screen.getDisplayMatching(set.getBounds())).workArea;
  const target: Rect = { x: area.x + 40, y: area.y + 30, width: Math.min(980, area.width - 80), height: Math.min(720, area.height - 60) };
  set.setBounds(target);
  await sleep(300);
  if (!equal(rectOf(set.getBounds()), target)) set.setBounds(target); // 배율이 다른 모니터로 넘어가며 크기가 한 번 어긋날 수 있다
  const movedTo = rectOf(set.getBounds());
  const onOther = other ? screen.getDisplayMatching(set.getBounds()).id === other.id : null;
  const saved1 = await until(() => equal(savedWindow(), movedTo), 3000);
  await sleep(200);
  const wide = await fit();
  await capture(set, 'settings-wide');
  // 제목 줄을 두 번 눌러 최대화해도 내용이 화면 밖으로 나가지 않고, 옮겨 둔 자리와 크기는 그대로 기억한다.
  set.maximize();
  await until(() => set!.isMaximized(), 2000);
  await sleep(700);
  const full = set.getContentBounds();
  const fullArea = screen.getDisplayMatching(full).workArea;
  const inner = (await js(set, '[innerWidth, innerHeight]')) as number[];
  const maximized = { full, fullArea, inner, saved: savedWindow() };
  set.unmaximize();
  await until(() => !set!.isMaximized(), 2000);
  await sleep(300);
  set.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'F5' });
  await sleep(300);
  const reloadBlocked = (await js(set, "!!document.querySelector('.desk-settings')")) as boolean;
  // 닫기 단추를 진짜 마우스 입력으로 누른다.
  const closeAt = (await js(set, "(() => { const r = [...document.querySelectorAll('.desk-settings .textbtn')].find((b) => b.textContent === '닫기').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()")) as { x: number; y: number };
  for (const type of ['mouseDown', 'mouseUp'] as const) set.webContents.sendInputEvent({ type, x: Math.round(closeAt.x), y: Math.round(closeAt.y), button: 'left', clickCount: 1 });
  const closeButton = await gone();
  desk.runAction('settings');
  set = await openedWindow();
  if (!set) return { fields: { closeButton }, checks: { reopened: false } };
  const again = rectOf(set.getBounds());
  // 옮기자마자 닫기 단추로 닫아도 그 자리를 적는다.
  const quick: Rect = { ...movedTo, x: movedTo.x + 25, width: movedTo.width - 30 };
  set.setBounds(quick);
  await js(set, "[...document.querySelectorAll('.desk-settings .textbtn')].find((b) => b.textContent === '닫기').click()");
  await gone();
  const quickSaved = equal(savedWindow(), quick);
  desk.runAction('settings');
  set = await openedWindow();
  if (!set) return { fields: { quickSaved }, checks: { reopenedAgain: false } };
  const minimum = set.getMinimumSize();

  // Windows에서 닫아도(Alt+F4) 정리되어 다시 열린다. 적어 둔 바른 색은 반영된다.
  await js(set, `(() => { const i = ${rowOf('휴일 배경색')}.querySelector('input.hex'); i.value = '102030'; })()`);
  set.close();
  const closedByOs = await gone();
  const flushed = (await js(win, "JSON.parse(localStorage.getItem('calfif.appearance')).restBg")) as string;
  // 설정 창이 떠 있는 채로 또 열면 창은 하나고 앞으로 온다.
  desk.runAction('settings');
  set = await openedWindow();
  if (!set) return { fields: { closedByOs }, checks: { reopenedAfterOsClose: false } };
  const windowsBefore = BrowserWindow.getAllWindows().length;
  set.minimize();
  await until(() => set!.isMinimized(), 2000);
  desk.runAction('settings');
  const raisedAgain = (await until(() => !set!.isMinimized() && set!.isVisible(), 2000)) && BrowserWindow.getAllWindows().length === windowsBefore;

  // 맨 위에 보기: 설정 창도 맨 위이고 달력보다 위에 있다. 달력이 입력을 받느라 앞에 왔다가 끝나도 그렇다.
  const aboveCalendar = () => windowsBelow(set!.getNativeWindowHandle().readBigInt64LE(0), getProgman()).some((e) => e.hwnd === getHwnd());
  setAlwaysOnTop(true);
  const onTopTogether = (await until(() => set!.isAlwaysOnTop() && aboveCalendar(), 2000));
  await js(win, 'window.calfifDesktop.setInteractive(true)');
  await until(() => win.isFocusable(), 2000);
  await sleep(300);
  await js(win, 'window.calfifDesktop.setInteractive(false)');
  const aboveAfterInput = await until(aboveCalendar, 2000);
  // 캘린더를 숨겼다 보여도 설정 창이 위에 있다.
  toggleHidden();
  await until(() => !win.isVisible(), 2000);
  toggleHidden();
  await until(() => win.isVisible(), 2000);
  const aboveAfterHide = await until(aboveCalendar, 2000);
  // 위치 조정 중에 맨 위에 보기를 끄고 켠 것도 조정이 끝나면 설정 창에 걸린다. 조정하는 동안은 달력이 맨 위라 설정 창도 그 위다.
  startAdjust();
  setAlwaysOnTop(false);
  await sleep(200);
  finishAdjust(false);
  const adjustOff = await until(() => !win.isAlwaysOnTop() && !set!.isAlwaysOnTop(), 2000);
  startAdjust();
  // 사용자의 앱이 켜져 있으면 조정 중인 시험 달력의 맨 위 표시가 바로 풀린다(bounds 시험과 같은 환경의 한계). 그때는 볼 수 없어 null이다.
  const aboveWhileAdjust = win.isAlwaysOnTop() ? await until(() => set!.isAlwaysOnTop() && aboveCalendar(), 2000) : null;
  setAlwaysOnTop(true);
  await sleep(200);
  finishAdjust(false);
  const adjustOn = await until(() => win.isAlwaysOnTop() && set!.isAlwaysOnTop() && aboveCalendar(), 2000);
  setAlwaysOnTop(false);
  const onTopOff = (await until(() => !set!.isAlwaysOnTop(), 2000)) && (await until(bottom, 3000));

  // 메모를 적다가 설정 창을 누르면(달력의 편집이 끝난다) 초점이 설정 창에 남고, 밑에 있던 다른 창이 앞으로 나오지 않는다.
  const decoy = new BrowserWindow({ show: false, width: 300, height: 200, x: place.x, y: place.y, title: 'smoke decoy', skipTaskbar: true });
  decoy.showInactive();
  decoy.moveTop();
  await js(win, 'window.calfifDesktop.setInteractive(true)');
  await until(() => win.isFocused(), 2000);
  set.focus();
  const focusReady = await until(() => set!.isFocused(), 2000);
  await js(win, 'window.calfifDesktop.setInteractive(false)');
  await sleep(600);
  const focusKept = { ready: focusReady, settings: set.isFocused(), decoy: decoy.isFocused(), bottom: await until(bottom, 2000) };
  decoy.destroy();

  // 테마를 하나씩 골라 찍고 기본값으로 되돌린다. 되돌아왔는지는 바로 아래의 칸 배경(처음 색)으로도 본다.
  await clickTab('테마');
  const skins: string[] = [];
  for (const id of ['paper', 'night', 'city', 'city3d', 'skyline', 'window', 'cyber', 'sea', 'wave', 'dusk', 'reef', 'forest', 'mist', 'lake', 'alps', 'peak', 'fjord', 'falls', 'cloudsea', 'canyon', 'dunes', 'salt', 'mirror', 'steppe', 'ridge', 'road', 'field', 'space', 'galaxy', 'aurora', 'nebula', 'clouds', 'blossom', 'beach', 'maple', 'snow', 'default']) {
    await js(set, `document.querySelector('.skin-card input[value="${id}"]').click()`);
    skins.push((await js(win, `(() => { return [document.documentElement.dataset.skin ?? '', JSON.parse(localStorage.getItem('calfif.appearance')).skin, getComputedStyle(document.querySelector('.calendar .cell')).borderRadius].join(' '); })()`)) as string);
    if (id !== 'default') {
      await sleep(400);
      await capture(win, `skin-${id}`);
    }
  }
  // 사진 테마를 고른 채로도 설정 창은 읽기 좋은 바탕이다(그림은 달력에만 깔린다).
  await js(set, "document.querySelector('.skin-card input[value=\"dunes\"]').click(); [...document.querySelectorAll('.skin-cats button, .chips button, [role=\"radio\"], button')].find((b) => b.textContent === '지평선')?.click()");
  await sleep(500);
  const photo = await fit();
  await capture(set, 'settings-photo');
  await js(set, "document.querySelector('.skin-card input[value=\"default\"]').click()");
  // 밝기는 설정 창에도 걸린다.
  await js(set, "[...document.querySelectorAll('.srow input[type=\"radio\"]')].find((i) => i.value === 'dark').click()");
  await sleep(200);
  const dark = await fit();
  await capture(set, 'settings-dark');
  await js(set, "[...document.querySelectorAll('.srow input[type=\"radio\"]')].find((i) => i.value === 'light').click()");
  const light = await fit();
  await clickTab('글꼴 및 색상');
  await js(set, `(() => { const i = ${rowOf('투명도')}.querySelector('input[type="range"]'); i.value = '30'; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  const cellBg = (await js(win, "document.documentElement.style.getPropertyValue('--desk-cell-bg')")) as string;
  const savedTransparency = (await js(win, "JSON.parse(localStorage.getItem('calfif.appearance')).transparency")) as number;

  await clickTab('고급');
  const hideRow = rowOf('캘린더 숨기기 단축키');
  await until(async () => ((await js(set!, `${hideRow}.querySelector('input.hotkey').disabled`)) as boolean) === false, 5000);
  await js(set, `${hideRow}.querySelector('input.hotkey').dispatchEvent(new KeyboardEvent('keydown', { code: 'F9', key: 'F9', ctrlKey: true, altKey: true, shiftKey: true, bubbles: true }))`);
  await js(set, `${hideRow}.querySelector('input[role="switch"]').click()`);
  // 설정 창이 앞에 있는 동안은 전역 단축키를 모두 멈춘다. 바꾼 값은 저장되고 결과(ok)는 등록해 보고 풀어서 알린다.
  await until(() => getSettings().hideHotkey.enabled, 3000);
  const registered = () => [HIDE_KEY, CONTENT_KEY].filter((k) => globalShortcut.isRegistered(k)).length;
  set.focus();
  const focused = await until(() => set!.isFocused(), 3000);
  // 사용자가 다른 창에서 일하고 있으면 Windows가 초점을 주지 않을 수 있다. 그때는 초점을 받은 사건을 흉내 내어 멈추는지만 본다.
  if (!focused) set.emit('focus');
  const registeredWhileFocused = (await until(() => registered() === 0, 3000)) ? 0 : registered();
  const saved = getSettings().hideHotkey;
  const hotkeyState = desk.applySystem({}).hotkeys.hide;
  const registeredWhileFocusedAfterApply = registered();
  const startSwitchDisabled = (await js(set, `${rowOf('Windows 시작 시 실행')}.querySelector('input[role="switch"]').disabled`)) as boolean;

  await js(set, "[...document.querySelectorAll('.desk-settings .textbtn')].find((b) => b.textContent === '닫기').click()");
  const closed = await gone();
  const interactiveAfterClose = win.isFocusable();
  const atBottomAfterClose = await until(bottom, 3000);
  // 설정 창이 닫히면 켜 둔 단축키(하나)가 다시 등록된다.
  const registeredAfterClose = await until(() => registered() === 1, 3000) ? 1 : registered();
  const hotkey = { accelerator: saved.accelerator, state: hotkeyState, registered: globalShortcut.isRegistered(HIDE_KEY) };

  // 바탕화면에서 끄는 동안의 선택 상자(dragBox.ts): 훅이 보내는 것과 같은 사건과 가짜 커서로 본다(실제 마우스는 움직이지 않는다).
  await js(win, "document.documentElement.dataset.skin = 'fjord'; 1");
  const bw = win.getBounds();
  const at = (fx: number, fy: number) => ({ x: Math.round(bw.x + bw.width * fx), y: Math.round(bw.y + bw.height * fy) });
  const from = at(0.55, 0.3);
  const realCursor = dragBoxWatch.cursor;
  let now = from;
  dragBoxWatch.cursor = () => now;
  dragBoxWatch.event({ kind: 'down', ...screen.dipToScreenPoint(from) });
  await sleep(120);
  const boxOnPress = await js(win, "(() => { const b = document.querySelector('.drag-box'); if (!b) return null; const r = b.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round); })()");
  now = at(0.85, 0.8);
  await sleep(400);
  const boxOnDrag = (await js(win, "(() => { const b = document.querySelector('.drag-box'); if (!b) return null; const r = b.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round); })()")) as number[] | null;
  await capture(win, 'drag-box');
  dragBoxWatch.event({ kind: 'up' });
  await sleep(120);
  const boxAfter = await js(win, "(() => { const b = document.querySelector('.drag-box'); if (!b) return null; const r = b.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round); })()");
  dragBoxWatch.cursor = realCursor;
  const boxWant = [from.x - bw.x, from.y - bw.y, now.x - from.x, now.y - from.y];
  const dragBox = { boxOnPress, boxOnDrag, boxWant, boxAfter, active: dragBoxWatch.active() };
  const dragBoxOk = boxOnPress === null && boxOnDrag !== null && boxOnDrag.every((v, i) => Math.abs(v - boxWant[i]) <= 1) && boxAfter === null && !dragBox.active;
  await js(win, "delete document.documentElement.dataset.skin; 1");

  // 입력 중에 화면이 사라지면(창을 없애고 다시 만드는 길) 멈춘 단축키가 다시 등록되고 창은 입력을 받지 않는다. 떠 있던 설정 창도 없어진다.
  desk.runAction('settings');
  const openBeforeRecreate = (await openedWindow()) !== null;
  await js(win, 'window.calfifDesktop.setInteractive(true)');
  const pausedBeforeRecreate = await until(() => win.isFocusable() && registered() === 0, 3000);
  const createdBefore = windowsCreated();
  win.destroy();
  await until(() => windowsCreated() > createdBefore && getMode() === 'owned', 5000);
  const win2 = getWindow();
  if (win2) await until(async () => (await js(win2, RENDERED)) === 'calendar', 15000);
  const registeredAfterRecreate = await until(() => registered() === 1, 3000) ? 1 : registered();
  const focusableAfterRecreate = win2 ? win2.isFocusable() : null;
  const settingsGoneAfterRecreate = settingsWindow.current() === null && BrowserWindow.getAllWindows().length === 1;

  // 창을 열지 못할 때 쓰는 달력 안의 상자(#settings)로 본다. 첫 시작의 순서: 열린 설정 위에서 페이지를 다시 불러와도, 새 페이지가 다시 열어 입력을 요청하면 그 요청이 남는다(되돌리기가 늦지 않다).
  let reloadFocusable: boolean | null = null;
  let reloadRegistered: number | null = null;
  if (win2) {
    const sheetOn = (open: boolean) => until(async () => ((await js(win2, "!!document.querySelector('.desk-settings')")) as boolean) === open, 5000);
    await js(win2, "location.hash = 'settings'");
    await sheetOn(true);
    win2.webContents.reload();
    await until(async () => (await js(win2, RENDERED)) === 'calendar', 15000);
    if (!(await sheetOn(true))) {
      await js(win2, "location.hash = 'settings'");
      await sheetOn(true);
    }
    await until(() => win2.isFocusable() && registered() === 0, 3000);
    reloadFocusable = win2.isFocusable();
    reloadRegistered = registered();
    await js(win2, "[...document.querySelectorAll('.desk-settings .textbtn')].find((b) => b.textContent === '닫기').click()");
    await sheetOn(false);
    await until(() => !win2.isFocusable(), 3000);
  }

  // 시험이 끝나면 단축키를 풀고 설정도 되돌린다.
  desk.applySystem({ hideHotkey: { accelerator: HIDE_KEY, enabled: false } });
  const noneRegistered = registered() === 0;

  const fields = { opened, openedMs, place, wantedPlace, tabs, calendarUntouched, bridgeInWindow, windowTitle, taskbar, small, wide, maximized, photo, dark, light, hits, target, movedTo, onOther, saved1, reloadBlocked, closeButton, again, minimum, closedByOs, flushed, raisedAgain, quickSaved, onTopTogether, aboveAfterInput, aboveAfterHide, adjustOff, aboveWhileAdjust, adjustOn, onTopOff, focusKept, skins, cellBg, savedTransparency, hotkey, focused, registeredWhileFocused, registeredWhileFocusedAfterApply, registeredAfterClose, openBeforeRecreate, settingsGoneAfterRecreate, pausedBeforeRecreate, registeredAfterRecreate, focusableAfterRecreate, reloadFocusable, reloadRegistered, startSwitchDisabled, noneRegistered, closed, dragBox, interactiveAfterClose, atBottomAfterClose, nestedNativeCalls: nestedNativeCalls(), loginItemCalls };
  const checks = {
    opened, place: equal(place, wantedPlace), dragBoxOk, tabs: JSON.stringify(tabs) === JSON.stringify(['캘린더', '셀', '테마', '글꼴 및 색상', '고급', '계정']),
    calendarUntouched: calendarUntouched.noSheet && calendarUntouched.notFocusable && calendarUntouched.atBottom && calendarUntouched.hash === '',
    bridgeInWindow: bridgeInWindow === 'undefined', windowTitle: windowTitle === 'CalendarFIF 설정', taskbar,
    fills: small.fills && wide.fills, moreCards: wide.columns > small.columns, dark: dark.scheme === 'dark' && dark.bg !== light.bg && light.scheme === 'light',
    dragByBar: hits.bar === 2 && hits.close === 1 && hits.inside === 1, resizeByEdges: hits.left === 10 && hits.right === 11 && hits.top === 12 && hits.bottom === 15 && hits.corner === 17,
    moved: equal(movedTo, target) && onOther !== false, savedBounds: saved1, remembered: equal(again, movedTo), minimum: minimum[0] === SETTINGS_MIN.width && minimum[1] === SETTINGS_MIN.height,
    maximized: Math.abs(full.width - fullArea.width) <= 1 && Math.abs(full.height - fullArea.height) <= 1 && Math.abs(full.x - fullArea.x) <= 1 && Math.abs(full.y - fullArea.y) <= 1 && Math.abs(inner[0] - fullArea.width) <= 1 && equal(maximized.saved, movedTo),
    photo: photo.fills && photo.bg === small.bg,
    reloadBlocked, closeButton, closedByOs, flushed: flushed === '102030', raisedAgain, quickSaved, onTopTogether, aboveAfterInput, aboveAfterHide, adjustOff, aboveWhileAdjust: aboveWhileAdjust !== false, adjustOn, onTopOff,
    // 다른 창에서 일하고 있어 Windows가 초점을 주지 않았으면(ready가 false) 볼 수 없다.
    focusKept: (!focusKept.ready || (focusKept.settings && !focusKept.decoy)) && focusKept.bottom,
    skins: JSON.stringify(skins) === JSON.stringify(SKIN_RESULTS),
    cellBg: cellBg === 'rgba(20, 24, 32, 0.7)', savedTransparency: savedTransparency === 30,
    hotkey: hotkey.accelerator === HIDE_KEY && hotkey.state === 'ok' && hotkey.registered, startSwitchDisabled,
    registeredWhileFocused: registeredWhileFocused === 0 && registeredWhileFocusedAfterApply === 0, registeredAfterClose: registeredAfterClose === 1,
    openBeforeRecreate, settingsGoneAfterRecreate, pausedBeforeRecreate, registeredAfterRecreate: registeredAfterRecreate === 1, focusableAfterRecreate: focusableAfterRecreate === false,
    reloadFocusable: reloadFocusable === true, reloadRegistered: reloadRegistered === 0, noneRegistered, closed,
    interactiveAfterClose: interactiveAfterClose === false, atBottomAfterClose, nestedNativeCalls: nestedNativeCalls() === 0, loginItemCalls: loginItemCalls === 0,
  };
  return { fields, checks };
}

// 끝에서 끝까지: 시험 스크립트(desktop-run.ts)가 에뮬레이터에 아이폰의 편집을 흉내 내어 쓰면 앱이 5초 안에 보여 주고,
// 앱에서 바꾼 배경색이 에뮬레이터에 올라간다. 진행은 e2e.json에 단계마다 적어 스크립트가 읽는다.
async function e2e(rt: Runtime): Promise<Result> {
  const win = getWindow();
  if (!win) return { fields: {}, checks: { window: false } };
  const dir = rt.statusDir as string;
  const progress: Record<string, unknown> = {};
  const mark = (patch: Record<string, unknown>) => {
    Object.assign(progress, patch);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'e2e.json'), JSON.stringify({ scenario: 'e2e', ...progress }));
  };
  const todayHas = "!!document.querySelector('.cell.today')?.textContent.includes('원격 시험 메모')";
  const synced = async () => ((await js(win, "document.querySelector('.sync-text')?.textContent")) as string | null) === '동기화됨';
  const menuClick = (selector: string) => js(win, `document.querySelector('${selector}').click()`);

  await until(() => getMode() !== null, 10000);
  const ready = await until(async () => (await js(win, RENDERED)) === 'calendar', 15000);
  mark({ phase: ready ? 'ready' : 'failed' });

  let remoteSeen = false;
  const waitEnd = Date.now() + 30000;
  while (ready && !remoteSeen && Date.now() < waitEnd) {
    remoteSeen = (await js(win, todayHas)) === true;
    if (!remoteSeen) await sleep(250);
  }
  mark({ remoteSeen });

  let localEditDone = false;
  let uploaded = false;
  if (remoteSeen) {
    await js(win, "document.querySelector('.cell.today').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 40, clientY: 40 }))");
    await until(async () => (await js(win, "!!document.querySelector('.cellmenu [data-action=\"color\"]')")) as boolean, 3000);
    await menuClick('.cellmenu [data-action="color"]');
    await menuClick('.cellmenu .swatch[data-color="F12424"]');
    // 색을 고르면 메뉴가 닫힌다.
    localEditDone = await until(async () => !((await js(win, "!!document.querySelector('.cellmenu')")) as boolean), 3000);
    mark({ localEditDone });
    // 올리는 중으로 바뀌었다가 다시 동기화됨이 되면 올라간 것이다. 너무 빨라 못 본 경우도 있어 기다림은 짧게 둔다.
    await until(async () => !(await synced()), 2000);
    uploaded = await until(synced, 20000);
    mark({ uploaded });
  }
  // 시험 스크립트가 에뮬레이터에서 색을 확인해 결과 파일을 쓸 때까지 기다린다. 그 전에 끝나면 올리는 일이 끊긴다.
  const verified = await until(() => existsSync(join(dir, 'e2e-result.json')), 20000);
  return { fields: { ...progress, loginItemCalls }, checks: { ready, remoteSeen, localEditDone, uploaded, verified, loginItemCalls: loginItemCalls === 0 } };
}

// 알림: 에뮬레이터에 지금 분에 울리는 알림을 하나 쓰면(아이폰의 편집을 흉내 낸다) 앱의 알림 시계가 울려 맨 위 알림 창이 뜬다.
// 창에 글이 있고, 확인을 누르면 닫히는지 본다.
const FIRESTORE_DOCS = 'http://127.0.0.1:8085/v1/projects/demo-calfif/databases/(default)/documents';
async function alarm(): Promise<Result> {
  const win = getWindow();
  if (!win) return { fields: {}, checks: { window: false } };
  await until(() => getMode() !== null, 10000);
  const ready = await until(async () => (await js(win, RENDERED)) === 'calendar', 15000);
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  // 그 분의 시작은 이미 지났으므로 문서가 들어오는 즉시 울린다(시계는 10분 안에 지난 알림을 울린다).
  const time = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  const str = (stringValue: string) => ({ stringValue });
  const fields = {
    items: { mapValue: { fields: { smokealarm1: { mapValue: { fields: {
      type: str('alarm'), date: str(date), text: str('시험 알림'), done: { booleanValue: false },
      repeat: { mapValue: { fields: { freq: str('none') } } }, time: str(time),
      advance: { arrayValue: { values: [{ integerValue: '0' }] } }, editedAt: { integerValue: String(Date.now()) }, editedBy: str('iphone'),
    } } } } } },
  };
  const put = await fetch(`${FIRESTORE_DOCS}/users/owner-test-uid/data/events`, {
    method: 'PATCH', headers: { authorization: 'Bearer owner', 'content-type': 'application/json' }, body: JSON.stringify({ fields }),
  });
  const seeded = put.ok;
  const wroteAt = Date.now();
  const opened = await until(() => alarmWindowForSmoke() !== null, 15000);
  const popup = alarmWindowForSmoke();
  const openedMs = Date.now() - wroteAt;
  let text = '';
  let hasTime = false;
  let title = '';
  let flags = { alwaysOnTop: false, resizable: true, visible: false, focused: true };
  let bounds: Rect | null = null;
  let onWorkArea = false;
  let closed = false;
  if (popup) {
    // 창의 페이지는 렌더러가 뜨고 소리를 준비하는 동안 늦게 읽힐 수 있다(이 PC에서 7초쯤 잰 적이 있다). 계획대로 15초 안에
    // 글이 나오기를 기다리고, 창은 첫 그림을 그린 뒤(ready-to-show, 글보다 몇 ms 늦다) 보이므로 보일 때까지 기다린 뒤에 잰다.
    // 끝내 글이 없거나 보이지 않으면 text나 visible이 실패한다.
    await until(async () => ((await jsOr(popup, "document.body ? document.body.innerText : ''", '')) as string).includes('시험 알림'), 15000);
    await until(() => popup.isDestroyed() || popup.isVisible(), 5000);
    text = (await jsOr(popup, "document.body ? document.body.innerText : ''", '')) as string;
    hasTime = ((await jsOr(popup, "!!document.querySelector('li b')", false)) as boolean) && ((await jsOr(popup, "document.querySelector('li b').textContent", '')) as string) === time;
    title = popup.getTitle();
    flags = { alwaysOnTop: popup.isAlwaysOnTop(), resizable: popup.isResizable(), visible: popup.isVisible(), focused: popup.isFocused() };
    bounds = rectOf(popup.getBounds());
    const area = screen.getPrimaryDisplay().workArea;
    onWorkArea = bounds.x + bounds.width <= area.x + area.width && bounds.y + bounds.height <= area.y + area.height && bounds.x >= area.x && bounds.y >= area.y;
    await js(popup, "document.getElementById('ok').click()");
    closed = await until(() => alarmWindowForSmoke() === null, 3000);
  }
  const calendarOnly = BrowserWindow.getAllWindows().length === 1;
  const fieldsOut = { ready, seeded, seedStatus: put.status, time, opened, openedMs, text, hasTime, title, ...flags, bounds, onWorkArea, closed, calendarOnly, nestedNativeCalls: nestedNativeCalls(), loginItemCalls };
  const checks = {
    ready, seeded, opened, text: text.includes('시험 알림'), hasTime, title: title === 'CalendarFIF 알림', alwaysOnTop: flags.alwaysOnTop, notResizable: !flags.resizable,
    visible: flags.visible, notFocused: !flags.focused, onWorkArea, closed, calendarOnly, nestedNativeCalls: nestedNativeCalls() === 0, loginItemCalls: loginItemCalls === 0,
  };
  return { fields: fieldsOut, checks };
}

const SCENARIOS: Partial<Record<Scenario, (rt: Runtime, desk: Desk) => Promise<Result>>> = { attach, bounds, tray, settings, e2e, alarm };

export async function runSmoke(rt: Runtime, desk: Desk): Promise<void> {
  const scenario = rt.smoke as Scenario;
  const run = SCENARIOS[scenario];
  let result: Result;
  let timedOut = false;
  try {
    result = await Promise.race([
      run ? run(rt, desk) : Promise.resolve<Result>({ fields: { error: '시나리오가 아직 없다' }, checks: { implemented: false } }),
      sleep(TOTAL_MS).then(() => {
        timedOut = true;
        return { fields: {}, checks: {} } as Result;
      }),
    ]);
  } catch (e) {
    result = { fields: { error: String(e), stack: e instanceof Error ? String(e.stack).split('\n').slice(0, 8).join(' | ') : '' }, checks: { noError: false } };
  }
  const failures = [...Object.entries(result.checks).filter(([, ok]) => !ok).map(([name]) => name), ...(timedOut ? ['timeout'] : [])];
  mkdirSync(rt.statusDir as string, { recursive: true });
  writeFileSync(join(rt.statusDir as string, `${scenario}.json`), JSON.stringify({ scenario, ok: failures.length === 0, failures, ...result.fields }, null, 2));
  app.quit();
}
