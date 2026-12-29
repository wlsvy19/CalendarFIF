import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BrowserWindow, app, globalShortcut, protocol, screen, session, utilityProcess, type UtilityProcess } from 'electron';
import { CH, type DesktopCommand, type DragKind, type HoleRect } from './api';
import { applyDrag, clampBounds, layoutKey, resolveBounds, type DisplayInfo, type Rect } from './bounds';
import { holesIn, iconScreenRects, parseIconGrid, sameHoles, type IconGrid } from './holes';
import { dragBoxIn } from './dragBox';
import { CSP, contentType, isAppUrl, resolveAppPath } from './protocol';
import { BottomLimiter, CrashBackoff, PageInput, Reattacher, adjustStep, isAtBottom, isBlockedKey, leavesPage, ownerStatus, shouldKeepBottom } from './policy';
import type { Runtime } from './runtime';
import { loadDesktopSettings, saveDesktopSettings, type DesktopSettings } from './settings';
import { createSettingsWindow } from './settingsWindow';
import { adoptWindow, findProgman, getExStyle, isWindow, sendToBottom, setTopmost, setToolStyle, windowsBelow, type Hwnd } from './win32';

const WM_WINDOWPOSCHANGED = 0x47;
const ATTACH_FALLBACK_MS = 2000;
const PROGMAN_POLL_MS = 5000;
const KEEP_TOP_MS = 2000; // 맨 위에 보기가 켜져 있을 때 창의 맨 위 표시를 확인하는 간격(keepTop)
const POINTER_POLL_MS = 80; // 흘려보내는 동안 커서 자리를 읽는 간격(watchPointer). 흘려보내지 않을 때는 아무것도 하지 않는다.
const DISPLAY_DEBOUNCE_MS = 500;
/** 창이 앞에 온 뒤 글 칸의 초점을 다시 주라고 하기까지(ms). 바로 그때 주면 입력기가 아직 붙지 않아 듣지 않을 수 있다. */
const IME_REFOCUS_DELAY_MS = 200;

export type AttachMode = 'owned' | 'bottom';

// 뒤의 Task들이 바꾸는 상태. keepBottom이 읽는다.
// hidden은 사용자가 캘린더를 숨겼는지다. 프로세스가 사는 동안 메인 프로세스가 갖고, 다시 만든 창에도 그대로 쓴다(저장하지 않는다).
export const windowState = { interactive: false, alwaysOnTop: false, adjusting: false, hidden: false };
// 시험 실행이 읽는 숫자.
export const blocked = { navigations: 0, popups: 0, bottomAsserts: 0, closes: 0, keys: 0, topReasserts: 0 };
const WS_EX_TOPMOST = 0x8;

let runtime: Runtime;
let settings: DesktopSettings;
let settingsFile = '';
let adjustBefore: Rect | null = null;
let adjustBase: Rect | null = null;
let preloadPath: string;
let iconWorkerPath = '';
let current: BrowserWindow | null = null;
let currentHwnd: Hwnd = 0n;
let currentProgman: Hwnd = 0n;
let mode: AttachMode | null = null;
let quitting = false;
let created = 0;
const reattacher = new Reattacher();
const limiter = new BottomLimiter();
const crashes = new CrashBackoff();
// 지금 창에 걸린 타이머: 거절당한 맨 아래 보내기를 다시 해 보기, 죽은 화면을 다시 띄우기. 창이 없어지거나 앱이 끝나면 지운다.
let bottomRetry: ReturnType<typeof setTimeout> | null = null;
let reloadTimer: ReturnType<typeof setTimeout> | null = null;

function clearTimers(): void {
  if (bottomRetry) clearTimeout(bottomRetry);
  if (reloadTimer) clearTimeout(reloadTimer);
  bottomRetry = null;
  reloadTimer = null;
}

function toBottom(hwnd: Hwnd): boolean {
  blocked.bottomAsserts += 1;
  return sendToBottom(hwnd);
}

// 창 상태가 바뀌었음을 알리는 곳(트레이 메뉴가 다시 만든다).
export const events = { onChange: (): void => {}, onPageGone: (): void => {}, onSettingsFocus: (_on: boolean): void => {} };

const pageInput = new PageInput();

// 입력 상태를 보고하던 화면이 사라졌거나 새로 뜨기 시작했다(다시 불러옴, 렌더러 종료, 창을 닫고 다시 만듦). 새 화면에는 열린 시트가 없으므로
// 창을 다시 입력을 받지 않는 상태로 돌리고 단축키 멈춤도 푼다. 새 페이지는 뜨기 시작할 때 되돌리므로(스크립트가 돌기 전)
// 로그인 화면 같은 새 페이지의 보고는 그 뒤에 와서 유지된다. 지금 창이 아닌 창의 늦은 사건과 끝내는 중에는 하지 않는다.
function pageGone(win: BrowserWindow, navigation: boolean): void {
  if (quitting || win !== current) return;
  settingsWindow.destroy(); // 설정 창의 내용은 이 화면의 스크립트가 움직였다
  if (navigation ? pageInput.navigationStart() : pageInput.reset(pageInput.generation)) {
    windowState.interactive = false;
    if (!win.isDestroyed()) endInput(win);
  }
  events.onPageGone();
}

export function registerAppProtocol(root: string): void {
  const headers = (file: string) => ({ 'content-type': contentType(file), 'content-security-policy': CSP });
  protocol.handle('app', async (request) => {
    const file = resolveAppPath(request.url, root);
    if (!file) return new Response('not found', { status: 404, headers: { 'content-security-policy': CSP } });
    try {
      return new Response(new Uint8Array(await readFile(file)), { headers: headers(file) });
    } catch {
      return new Response('not found', { status: 404, headers: { 'content-security-policy': CSP } });
    }
  });
}

// 모든 webContents에 붙이는 보안 규칙과 권한 거절.
export function installSecurity(): void {
  const deny = (e: { preventDefault(): void }, url: string) => {
    if (!isAppUrl(url)) {
      e.preventDefault();
      blocked.navigations += 1;
    }
  };
  app.on('web-contents-created', (_e, wc) => {
    wc.on('will-navigate', (e) => deny(e, e.url));
    wc.on('will-redirect', (e) => deny(e, e.url));
    wc.on('will-attach-webview', (e) => e.preventDefault());
    wc.setWindowOpenHandler(() => {
      blocked.popups += 1;
      return { action: 'deny' };
    });
  });
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
}

export const getWindow = (): BrowserWindow | null => (current && !current.isDestroyed() ? current : null);
export const getHwnd = (): Hwnd => currentHwnd;
export const getProgman = (): Hwnd => currentProgman;
export const getMode = (): AttachMode | null => mode;
// 시험 실행이 읽는다.
export const signals = { secondInstance: 0 };
export const windowsCreated = (): number => created;

export function markQuitting(): void {
  quitting = true;
  clearTimers();
  try {
    iconWorker?.kill();
  } catch {
    // 이미 끝났다.
  }
}

// "맨 아래 지키기". 입력 중이 아니고 맨 아래가 아닐 때만 맨 아래로 보낸다.
// 리미터가 거절하면 리미터가 다음에 허락하는 때에 한 번 다시 해 본다.
export function keepBottom(): void {
  const win = getWindow();
  if (win && windowState.alwaysOnTop) keepTop(win);
  if (!win || !shouldKeepBottom({ ...windowState, hidden: windowState.hidden || !win.isVisible() })) return;
  const hwnd = currentHwnd;
  if (isAtBottom(windowsBelow(hwnd, currentProgman), currentProgman)) {
    limiter.reached();
    return;
  }
  const now = Date.now();
  if (!limiter.allow(now)) return retryBottom(limiter.nextAllowedAt(now) - now);
  // 다음 턴까지 맨 위에 보기가 켜지거나 입력이 시작됐으면 보내지 않는다(맨 아래로 보내면 맨 위 표시가 지워진다).
  setImmediate(() => {
    if (win === current && !win.isDestroyed() && shouldKeepBottom({ ...windowState, hidden: windowState.hidden || !win.isVisible() })) toBottom(hwnd);
  });
}

/**
 * 맨 위에 보기가 켜져 있는데 창에 맨 위 표시가 없으면 다시 건다. 2026-12-04 사용자: "맨위로 보기체크 했는데, 브라우저 띄우면 가려 지는데?".
 * 그때 설정과 Electron의 값은 켜짐이었고 창에는 표시가 없었다. 무엇이 지웠는지는 재현하지 못했다(시험 실행에서는 켬, 입력, 숨기기, 창 새로 만들기
 * 뒤에도 남았다). Electron은 이미 켜진 것으로 알아 setAlwaysOnTop(true)를 다시 해도 걸지 않을 수 있어 Windows에 직접 건다.
 * 창 메시지 처리 밖(keepBottom, 타이머)에서만 부른다.
 */
function keepTop(win: BrowserWindow): void {
  if (!windowState.alwaysOnTop || windowState.adjusting || windowState.hidden || !win.isVisible() || currentHwnd === 0n) return;
  if ((getExStyle(currentHwnd) & WS_EX_TOPMOST) !== 0) return;
  blocked.topReasserts += 1;
  setTopmost(currentHwnd, true);
  settingsWindow.follow();
}

// 기다리는 다시 해 보기는 하나뿐이다. 창이 없어지거나 앱이 끝나면 clearTimers가 지운다.
function retryBottom(delay: number): void {
  if (bottomRetry || quitting) return;
  bottomRetry = setTimeout(() => {
    bottomRetry = null;
    keepBottom();
  }, delay);
}

// 창 메시지 처리(Electron이 창 프로시저 안에서 동기로 부른다) 안에서는 Win32를 부르지 않는다. 확인은 다음 턴으로 미룬다.
const scheduleKeepBottom = (): void => {
  setImmediate(keepBottom);
};

// Electron은 Windows에서 setFocusable을 부를 때마다 작업 표시줄 단추를 되살린다(skipTaskbar를 끈다).
// 바꿀 때마다 작업 표시줄에서 다시 빼고, 붙어 있는 창이면 도구 창 모양(Alt+Tab에서 빠짐)을 다음 턴에 다시 건다.
function setFocusable(win: BrowserWindow, on: boolean): void {
  win.setFocusable(on);
  win.setSkipTaskbar(true);
  setImmediate(() => {
    if (win === current && !win.isDestroyed() && mode === 'owned') setToolStyle(currentHwnd);
  });
}

// 입력을 받는 상태가 끝났다(편집이나 설정을 닫음, 화면이 사라짐). 사용자가 한 동작 뒤이므로 맨 아래로 보내는 횟수를
// 처음부터 세고, 다음 턴에 맨 아래인지 본다.
function endInput(win: BrowserWindow): void {
  settingsWindow.keepFocus(() => setFocusable(win, false));
  limiter.reached();
  scheduleKeepBottom();
  settingsWindow.follow();
}

export function setInteractive(on: boolean): void {
  const win = getWindow();
  if (!win) return;
  pageInput.report(on);
  windowState.interactive = on;
  if (on) {
    setPassThrough(false); // 편집이나 설정이 떠 있는 동안은 아이콘 자리도 달력이 받는다
    setFocusable(win, true);
    win.focus();
  } else {
    endInput(win);
  }
}

export const getSettings = (): DesktopSettings => settings;
export const settingsPath = (): string => settingsFile;

export function displayInfos(): DisplayInfo[] {
  const primary = screen.getPrimaryDisplay().id;
  return screen.getAllDisplays().map((d) => ({ bounds: d.bounds, workArea: d.workArea, primary: d.id === primary }));
}
const workAreas = (): Rect[] => displayInfos().map((d) => d.workArea);

// 따로 뜨는 설정 창(settingsWindow.ts). 이 창이 떠 있어도 달력은 바탕화면에 그대로 있고 마우스도 전처럼 흘려보낸다.
export const settingsWindow = createSettingsWindow({
  saved: () => {
    const key = layoutKey(displayInfos());
    return Object.hasOwn(settings.settingsWindow, key) ? settings.settingsWindow[key] : null;
  },
  save: (bounds) => {
    const displays = displayInfos();
    if (displays.length > 0) updateSettings({ settingsWindow: { ...settings.settingsWindow, [layoutKey(displays)]: bounds } });
  },
  calendar: () => getWindow()?.getBounds() ?? screen.getPrimaryDisplay().workArea,
  workAreas,
  onTop: () => getWindow()?.isAlwaysOnTop() ?? false,
  onFocus: (on) => events.onSettingsFocus(on),
  onBlocked: () => {
    blocked.popups += 1;
  },
});

// 설정을 바꾸고 저장한다. 설정은 모두 이 길로만 쓴다.
export function updateSettings(patch: Partial<DesktopSettings>): void {
  settings = { ...settings, ...patch };
  saveSettings();
}

function saveSettings(): void {
  try {
    saveDesktopSettings(settingsFile, settings);
  } catch (e) {
    console.error('설정을 저장하지 못했다', e);
  }
}

// 메인 → 화면 명령. 화면이 죽었으면 보낼 곳이 없다.
export function sendCommand(c: DesktopCommand): void {
  const win = getWindow();
  try {
    if (win) win.webContents.send(CH.command, c);
  } catch {
    // 화면이 죽었으면 보낼 곳이 없다.
  }
}

function sendAdjust(win: BrowserWindow, active: boolean): void {
  if (win === current) sendCommand({ type: 'adjust', active });
}

// IPC를 보낸 곳이 지금 창의 앱 화면(주 프레임)인지 본다. 모든 처리기가 쓴다.
export function isFromWindow(e: { sender: Electron.WebContents; senderFrame?: Electron.WebFrameMain | null }): boolean {
  const win = getWindow();
  return !!win && e.sender === win.webContents && e.senderFrame === e.sender.mainFrame && isAppUrl(e.senderFrame?.url);
}

// 조정하는 동안만 Esc를 전역 단축키로 잡아 취소로 쓴다(2026-12-28 사용자: "적용 취소 보이는 상테에서 ESC 누르면 취소 되게").
// 메뉴에서 연 직후에는 이 창에 초점이 없고, 초점을 달라고 해도 Windows가 막을 때가 있어 화면의 keydown만으로는 덮개를 누른 뒤에야 들었다.
// 다른 프로그램이 Esc를 먼저 잡아 등록하지 못하면 화면의 keydown(adjust.ts)이 남는다. 단축키 처리 밖에서 창을 움직인다.
function setAdjusting(on: boolean): void {
  windowState.adjusting = on;
  try {
    if (!on) globalShortcut.unregister('Escape');
    else if (!globalShortcut.isRegistered('Escape')) globalShortcut.register('Escape', () => setImmediate(() => finishAdjust(false)));
  } catch (e) {
    console.error('Esc를 잡지 못했다', e);
  }
}

// 위치 및 크기 조정을 연다(메뉴의 "위치 및 크기"와 시험 실행이 부른다).
export function startAdjust(): void {
  const win = getWindow();
  if (!win) return;
  const step = adjustStep(windowState.adjusting, 'start');
  if (step.action === 'resend') {
    sendAdjust(win, true); // 덮개가 사라졌어도 다시 열린다
    return;
  }
  adjustBefore = win.getBounds();
  adjustBase = null;
  setAdjusting(step.adjusting);
  setPassThrough(false);
  sendHoles(); // 조정하는 동안은 뚫지 않는다
  setFocusable(win, true); // 덮개에서 Esc를 받으려면 눌렀을 때 활성화될 수 있어야 한다
  win.setAlwaysOnTop(true);
  if (!win.isVisible()) {
    windowState.hidden = false; // 조정하려고 보인 캘린더는 숨김이 풀린 것으로 둔다
    win.showInactive();
  }
  settingsWindow.follow();
  sendAdjust(win, true);
}

// 끌어 옮기기와 크기 바꾸기는 위치 조정 상태(메뉴의 "위치 및 크기")에서만 한다. 2026-11-20 사용자: 평소 상태에서 끌려 옮겨지게 했더니
// "마우스 끄는거는 위치 및 크기 눌러서 이 상태일때만 끌게 되야지".
export function beginDrag(): void {
  const win = getWindow();
  if (win && windowState.adjusting) adjustBase = win.getBounds();
}

export function dragTo(kind: DragKind, dx: number, dy: number): void {
  const win = getWindow();
  if (!win || !windowState.adjusting || !adjustBase) return;
  win.setBounds(applyDrag(adjustBase, kind, dx, dy, workAreas()));
}

function saveBounds(placed: Rect): void {
  const displays = displayInfos();
  if (displays.length === 0) return;
  settings = { ...settings, bounds: { ...settings.bounds, [layoutKey(displays)]: placed } };
  saveSettings();
}

export function finishAdjust(apply: boolean, event: 'finish' | 'reload' = 'finish'): void {
  const win = getWindow();
  const step = adjustStep(windowState.adjusting, event);
  if (!win || step.action === 'none') return;
  const areas = workAreas();
  if (apply && event === 'finish') {
    const placed = clampBounds(win.getBounds(), areas);
    win.setBounds(placed);
    saveBounds(placed);
  } else if (adjustBefore) {
    win.setBounds(clampBounds(adjustBefore, areas)); // 그 사이 모니터가 빠졌어도 보이는 곳으로
  }
  adjustBefore = null;
  adjustBase = null;
  setAdjusting(step.adjusting);
  setFocusable(win, windowState.interactive);
  win.setAlwaysOnTop(settings.alwaysOnTop);
  windowState.alwaysOnTop = settings.alwaysOnTop;
  limiter.reached(); // 사용자가 직접 한 동작 뒤이므로 맨 아래로 보내는 횟수를 처음부터 센다.
  keepBottom();
  settingsWindow.follow();
  sendAdjust(win, false);
  sendHoles();
  if (layoutPending) scheduleLayout(); // 조정 중에 온 화면 구성 변화를 이제 반영한다
}

// ---- 바탕화면 아이콘 자리 뚫기(holes.ts). 2026-11-20 사용자: "파일같은것도 위에 냅둘 수 있께 해", "맨 뒤로 보내기 같은 거지". ----
let iconWorker: UtilityProcess | null = null;
let iconWorkerExits = 0;
let iconGrid: IconGrid | null = null;
let iconRects: Rect[] = []; // 화면 좌표(DIP)
let sentHoles: HoleRect[] | null = null;
let passThrough = false;
// 시험 실행이 읽는다.
export const iconWatch = { grids: 0, errors: 0, lastError: '', holesSent: 0, passThrough: () => passThrough, rects: (): Rect[] => iconRects };

/** 아이콘 자리를 창 좌표로 바꿔 화면에 보낸다. 바뀌었을 때만 보낸다. 위치 조정 중에는 뚫지 않는다. */
function sendHoles(): void {
  const win = getWindow();
  if (!win) return;
  const holes = windowState.adjusting ? [] : holesIn(iconRects, win.getBounds());
  if (sentHoles && sameHoles(sentHoles, holes)) return;
  sentHoles = holes;
  iconWatch.holesSent += 1;
  try {
    win.webContents.send(CH.iconHoles, holes);
  } catch {
    // 화면이 죽었으면 다시 뜰 때 보낸다.
  }
}

// ---- 달력 위의 마우스를 바탕화면으로(deskClicks.ts, mouseHook.ts). 2026-11-20 사용자: DesktopCal처럼 달력 위에서 끌면 바탕화면의 선택 상자가 생겨야 한다. ----
let mouseArmed = false;
let sentMouse = '';
let testDesk = 0n;
// 시험 실행이 읽고 쓴다.
export const deskMouse = {
  clicks: 0, ignored: 0, errors: 0, lastError: '',
  /** 훅이 본 단추 사건과 판단(마지막 20개). 날짜 칸 위에서만 오는 것이 아니라 모든 단추 사건이다. 내용은 단추와 까닭뿐이다. */
  trace: [] as string[],
  armed: (): boolean => passThrough && mouseArmed,
  setTestDesk(hwnd: bigint): void {
    testDesk = hwnd;
    pushMouse();
  },
};

/** 훅 스레드가 읽을 상태(날짜 칸 위인지, 창의 자리)를 아이콘 프로세스에 보낸다. 바뀌었을 때만. */
function pushMouse(): void {
  const win = getWindow();
  if (!win || !iconWorker) return;
  let rect: [number, number, number, number] = [0, 0, 0, 0];
  try {
    const r = screen.dipToScreenRect(win, win.getBounds());
    rect = [r.x, r.y, r.x + r.width, r.y + r.height];
  } catch {
    // 자리를 모르면 아무 데도 날짜 칸으로 보지 않는다.
  }
  const mouse = { armed: passThrough && mouseArmed && win.isVisible(), rect, testDesk: testDesk.toString() };
  const text = JSON.stringify(mouse);
  if (text === sentMouse) return;
  sentMouse = text;
  try {
    iconWorker.postMessage({ mouse });
  } catch {
    // 프로세스가 끝나는 중이다. 다시 뜨면 처음부터 보낸다.
  }
}

/** 훅이 날짜 칸의 두 번 누르기나 오른쪽 누르기를 알아챘다(실제 픽셀). 흘려보내는 중일 때만 화면에 창 좌표로 넘긴다. */
function deskClick(e: { kind?: unknown; x?: unknown; y?: unknown }): void {
  const win = getWindow();
  const kind = e.kind === 'open' || e.kind === 'menu' ? e.kind : null;
  if (!win || !kind || typeof e.x !== 'number' || typeof e.y !== 'number' || !deskMouse.armed() || windowState.interactive || windowState.adjusting) {
    deskMouse.ignored += 1;
    return;
  }
  deskMouse.clicks += 1;
  const p = screen.screenToDipPoint({ x: e.x, y: e.y });
  const b = win.getBounds();
  sendCommand({ type: 'deskClick', kind, x: p.x - b.x, y: p.y - b.y });
}

// ---- 바탕화면에서 끄는 동안의 선택 상자를 달력 위에도 그린다(dragBox.ts). ----
const DRAG_BOX_MS = 16;
const DRAG_BOX_MAX_MS = 60_000; // 뗌을 놓쳐도 여기서 멈춘다
let dragBoxTimer: ReturnType<typeof setInterval> | null = null;
let sentBox = 'null';
// 시험 실행이 읽고 쓴다. cursor를 바꾸면 실제 마우스를 움직이지 않고 끌기를 흉내 낸다.
export const dragBoxWatch = { cursor: (): Electron.Point => screen.getCursorScreenPoint(), event: (e: unknown): void => dragBoxEvent(e), active: (): boolean => dragBoxTimer !== null };

function sendDragBox(rect: HoleRect | null): void {
  const text = JSON.stringify(rect);
  if (text === sentBox) return;
  sentBox = text;
  sendCommand({ type: 'dragBox', rect });
}

function stopDragBox(): void {
  if (dragBoxTimer) clearInterval(dragBoxTimer);
  dragBoxTimer = null;
  sendDragBox(null);
}

/** 훅이 바탕화면에서 왼쪽 단추를 눌렀거나 뗐다고 알렸다(누른 자리는 실제 픽셀). 아이콘을 누른 것은 아이콘 옮기기라 상자가 없다. */
function dragBoxEvent(e: unknown): void {
  const { kind, x, y } = (typeof e === 'object' && e !== null ? e : {}) as { kind?: unknown; x?: unknown; y?: unknown };
  stopDragBox();
  if (kind !== 'down' || typeof x !== 'number' || typeof y !== 'number') return;
  const start = screen.screenToDipPoint({ x, y });
  if (iconRects.some((r) => start.x >= r.x && start.x < r.x + r.width && start.y >= r.y && start.y < r.y + r.height)) return;
  const until = Date.now() + DRAG_BOX_MAX_MS;
  dragBoxTimer = setInterval(() => {
    const win = getWindow();
    if (!win || windowState.hidden || windowState.adjusting || !win.isVisible() || Date.now() > until) return stopDragBox();
    sendDragBox(dragBoxIn(start, dragBoxWatch.cursor(), win.getBounds()));
  }, DRAG_BOX_MS);
}

/**
 * 창이 마우스를 바탕화면으로 보낼지(화면이 마우스 자리를 보고 알린다: 단추가 아닌 달력 위, 아이콘 자리). 입력 중, 조정 중에는 받는다.
 * armed는 그 자리가 날짜 칸이라는 뜻이다. 그때 훅이 두 번 누르기와 오른쪽 누르기를 알아챈다.
 */
export function setPassThrough(on: boolean, armed = false): void {
  const win = getWindow();
  if (!win) return;
  const next = on && !windowState.interactive && !windowState.adjusting;
  mouseArmed = next && armed;
  if (next !== passThrough) {
    passThrough = next;
    if (next) win.setIgnoreMouseEvents(true, { forward: true });
    else win.setIgnoreMouseEvents(false);
  }
  pushMouse();
}

/**
 * 흘려보내기를 풀고 화면이 다음 움직임에 다시 정하게 한다. 숨길 때와 보일 때 부른다: 흘려보내던 채로 숨겼다가 보이면 단추("...", 월 넘기기)가
 * 눌리지 않았다(2026-12-04 사용자). 그 순간 창이 마우스를 받게 두면 첫 움직임이 화면에 바로 가고, 다시 흘려보낼 때 Electron이 넘겨주기를
 * 처음부터 건다.
 */
function resetMouse(win: BrowserWindow): void {
  mouseArmed = false;
  if (passThrough) {
    passThrough = false;
    win.setIgnoreMouseEvents(false);
  }
  lastPointer = '';
  sendCommand({ type: 'mouseReset' });
  pushMouse();
}

/**
 * 흘려보내는 동안 커서가 창 위에서 움직이면 그 자리를 화면에 보낸다(창 좌표). 화면은 forward로 오는 mousemove로도 정하지만, 그것이
 * 끊기면(숨겼다 보인 뒤 단추가 안 눌리던 것) 단추 위에 와도 모른 채 계속 흘려보낸다. 이 길이 있으면 단추 위에 오는 순간 창이 다시 받는다.
 * 창 메시지 처리 밖(타이머)에서만 부른다.
 */
let lastPointer = '';
function watchPointer(): void {
  const win = getWindow();
  if (!win || !passThrough || windowState.hidden || !win.isVisible()) return;
  const p = screen.getCursorScreenPoint();
  const b = win.getBounds();
  const x = p.x - b.x;
  const y = p.y - b.y;
  if (x < 0 || y < 0 || x >= b.width || y >= b.height) return;
  const key = `${x},${y}`;
  if (key === lastPointer) return;
  lastPointer = key;
  sendCommand({ type: 'pointer', x, y });
}

function applyIconGrid(): void {
  try {
    iconRects = iconGrid ? iconScreenRects(iconGrid).map((r) => screen.screenToDipRect(null, r)) : [];
  } catch {
    iconRects = [];
  }
  sendHoles();
}

/** 아이콘 자리를 읽는 프로세스를 띄운다. 죽으면 조금씩 더 기다렸다가 다시 띄우고, 여러 번 죽으면 그만둔다(뚫지 않은 채로 둔다). */
function startIconWatch(): void {
  if (quitting || !iconWorkerPath || iconWorker) return;
  let child: UtilityProcess;
  try {
    child = utilityProcess.fork(iconWorkerPath, [], { serviceName: 'CalendarFIF desktop icons' });
  } catch (e) {
    console.error('바탕화면 아이콘 자리를 읽는 프로세스를 띄우지 못했다', e);
    return;
  }
  iconWorker = child;
  sentMouse = '';
  pushMouse();
  child.on('message', (m: unknown) => {
    if (typeof m === 'object' && m !== null && 'deskClick' in m) {
      deskClick(((m as { deskClick: unknown }).deskClick ?? {}) as { kind?: unknown; x?: unknown; y?: unknown });
      return;
    }
    if (typeof m === 'object' && m !== null && 'dragBox' in m) {
      dragBoxEvent((m as { dragBox: unknown }).dragBox);
      return;
    }
    if (typeof m === 'object' && m !== null && 'deskPress' in m) {
      // 편집 화면이 떠 있는 동안만 화면에 넘긴다: 창이 초점을 잃은 것이 누르기 때문인지 가린다(editor.ts).
      if (windowState.interactive) sendCommand({ type: 'deskPress' });
      return;
    }
    if (typeof m === 'object' && m !== null && 'mouseTrace' in m) {
      deskMouse.trace.push(String((m as { mouseTrace: unknown }).mouseTrace).slice(0, 80));
      if (deskMouse.trace.length > 20) deskMouse.trace.shift();
      return;
    }
    if (typeof m === 'object' && m !== null && 'mouseError' in m) {
      deskMouse.errors += 1;
      deskMouse.lastError = String((m as { mouseError: unknown }).mouseError).slice(0, 200);
      console.error('마우스 훅:', deskMouse.lastError);
      return;
    }
    if (typeof m === 'object' && m !== null && 'error' in m) {
      iconWatch.errors += 1;
      iconWatch.lastError = String((m as { error: unknown }).error).slice(0, 200);
      console.error('바탕화면 아이콘 자리를 읽지 못했다:', iconWatch.lastError);
      iconGrid = null;
      applyIconGrid();
      return;
    }
    const grid = parseIconGrid(typeof m === 'object' && m !== null ? (m as { grid?: unknown }).grid : null);
    if (!grid) return;
    iconWatch.grids += 1;
    iconGrid = grid;
    applyIconGrid();
  });
  child.on('exit', () => {
    if (iconWorker === child) iconWorker = null;
    stopDragBox(); // 뗌을 알릴 훅이 없다
    if (quitting) return;
    iconGrid = null;
    applyIconGrid();
    iconWorkerExits += 1;
    if (iconWorkerExits <= 5) setTimeout(startIconWatch, 10000 * iconWorkerExits);
  });
}

let layoutPending = false;
let layoutTimer: ReturnType<typeof setTimeout> | null = null;

// 화면 구성에 맞는 자리로 옮긴다. 모니터가 하나도 없거나 조정 중이면 미루고 다음 때에 다시 한다.
function scheduleLayout(): void {
  layoutPending = true;
  if (layoutTimer) clearTimeout(layoutTimer);
  layoutTimer = setTimeout(() => {
    layoutTimer = null;
    const win = getWindow();
    if (!win || windowState.adjusting) return; // finishAdjust가 다시 부른다
    const placed = resolveBounds(settings.bounds, displayInfos());
    if (!placed) return scheduleLayout();
    layoutPending = false;
    win.setBounds(placed);
  }, DISPLAY_DEBOUNCE_MS);
}

function watchDisplays(): void {
  screen.on('display-added', scheduleLayout);
  screen.on('display-removed', scheduleLayout);
  screen.on('display-metrics-changed', scheduleLayout);
  // 배율이 바뀌면 실제 픽셀을 DIP로 바꾸는 값도 바뀐다.
  const iconsSoon = (): void => {
    setImmediate(applyIconGrid);
  };
  screen.on('display-added', iconsSoon);
  screen.on('display-removed', iconsSoon);
  screen.on('display-metrics-changed', iconsSoon);
}

// 못 붙이면(Win32 호출이 막히면) 일반 맨 아래 창으로 남는다.
function adopt(progman: Hwnd): boolean {
  if (!adoptWindow(currentHwnd, progman)) return false;
  currentProgman = progman;
  mode = 'owned';
  return true;
}

// 붙인 창을 보인다. 사용자가 숨겨 둔 캘린더면 보이지 않은 채로 둔다(보이기를 누르면 showWindow가 보인다).
function reveal(win: BrowserWindow): void {
  if (windowState.hidden) return;
  win.showInactive();
  if (shouldKeepBottom(windowState)) toBottom(currentHwnd);
}

function attach(win: BrowserWindow): void {
  const progman = findProgman();
  if (progman !== 0n && adopt(progman)) {
    reveal(win);
    return;
  }
  mode = 'bottom';
  reveal(win);
  const poll = setInterval(() => {
    if (win !== current || win.isDestroyed()) return clearInterval(poll);
    const found = findProgman();
    if (found === 0n) return;
    clearInterval(poll);
    if (!adopt(found)) return;
    if (shouldKeepBottom(windowState)) toBottom(currentHwnd);
  }, PROGMAN_POLL_MS);
}

const startUrl = (): string => `app://calfif/index.html${runtime.emulator ? '?autologin=1' : ''}`;

// 화면(렌더러)이 죽었다. 투명한 창이 자리를 덮고 동기화도 멈추므로 잠시 뒤 같은 창에 화면을 다시 띄운다.
// 기다리는 시간은 CrashBackoff가 정한다. 끝내는 중이거나 그 사이 창이 바뀌었으면 하지 않는다.
function scheduleReload(win: BrowserWindow): void {
  if (quitting || win !== current) return;
  if (reloadTimer) clearTimeout(reloadTimer);
  reloadTimer = setTimeout(() => {
    reloadTimer = null;
    if (quitting || win !== current || win.isDestroyed()) return;
    crashes.reloaded(Date.now());
    win.loadURL(startUrl()).catch(() => {}); // 다시 죽으면 render-process-gone이 다음 시도를 건다
  }, crashes.crashed(Date.now()));
}

// 화면 확대·축소는 늘 1이다(키는 isBlockedKey가 막고, 손가락 확대도 막는다).
function resetZoom(win: BrowserWindow): void {
  win.webContents.setZoomFactor(1);
  win.webContents.setVisualZoomLevelLimits(1, 1).catch(() => {});
}

export function createDesktopWindow(): BrowserWindow {
  const old = getWindow();
  clearTimers(); // 옛 창의 타이머는 새 창에 쓰지 않는다
  if (old) {
    settingsWindow.destroy();
    current = null; // closed 처리기가 예기치 않은 닫힘으로 보지 않게 먼저 뗀다. destroy()는 close 사건을 내지 않는다.
    old.destroy();
  }
  const placed = resolveBounds(settings.bounds, displayInfos());
  if (!placed) scheduleLayout(); // 모니터가 없으면 기본 자리로 만들고 곧 제자리를 찾는다
  const win = new BrowserWindow({
    ...(placed ?? {}),
    frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false, skipTaskbar: true,
    resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
    show: false, focusable: false,
    webPreferences: {
      preload: preloadPath, contextIsolation: true, nodeIntegration: false, sandbox: true,
      spellcheck: false, backgroundThrottling: false, devTools: !app.isPackaged,
    },
  });
  current = win;
  currentHwnd = win.getNativeWindowHandle().readBigInt64LE(0);
  currentProgman = 0n;
  mode = null;
  windowState.interactive = false;
  setAdjusting(false);
  windowState.alwaysOnTop = settings.alwaysOnTop;
  win.setAlwaysOnTop(settings.alwaysOnTop);
  adjustBefore = null;
  adjustBase = null;
  passThrough = false;
  sentHoles = null;
  limiter.reached();
  created += 1;

  // 잠금 화면 등으로 첫 그림이 늦어도 붙도록, ready-to-show가 없으면 잠시 뒤에 붙인다.
  let attached = false;
  const once = () => {
    if (attached || win.isDestroyed() || win !== current) return;
    attached = true;
    attach(win);
  };
  win.once('ready-to-show', once);
  setTimeout(once, ATTACH_FALLBACK_MS);

  settingsWindow.attach(win.webContents); // installSecurity가 모든 창을 막아 둔 것 위에 설정 창 하나만 연다
  win.webContents.on('render-process-gone', () => {
    finishAdjust(false, 'reload');
    pageGone(win, false);
    scheduleReload(win);
  });
  win.webContents.on('did-start-navigation', (details) => {
    if (leavesPage(details)) pageGone(win, true);
  });
  win.webContents.on('did-finish-load', () => {
    finishAdjust(false, 'reload');
    resetZoom(win);
    sendCommand({ type: 'contentHidden', hidden: settings.contentHidden });
    if (win !== current) return;
    // 새 화면에는 뚫린 자리가 없다. 마우스도 다시 받는다.
    sentHoles = null;
    setPassThrough(false);
    sendHoles();
  });
  // 창이 옮겨지거나 크기가 바뀌면 뚫을 자리도 바뀐다. 창 메시지 처리 안이므로 다음 턴에 한다.
  const holesSoon = (): void => {
    setImmediate(() => {
      if (win !== current || win.isDestroyed()) return;
      sendHoles();
      pushMouse();
    });
  };
  win.on('move', holesSoon);
  win.on('resize', holesSoon);
  // 다시 읽기와 확대·축소 키는 화면에 보내지 않는다(편집 중에 누르면 쓰던 글이 없어진다).
  win.webContents.on('before-input-event', (e, input) => {
    if (!isBlockedKey(input)) return;
    e.preventDefault();
    blocked.keys += 1;
  });
  // 사용자는 창을 닫을 수 없다(Alt+F4, 화면의 window.close). 앱이 끝날 때만 닫힌다.
  win.on('close', (e) => {
    if (quitting) return;
    e.preventDefault();
    blocked.closes += 1;
  });
  // 최소화할 수 없는 창이지만 그래도 최소화되면 활성화하지 않고 되돌린다. 창 메시지 처리 안이므로 다음 턴에 한다.
  win.on('minimize', () => {
    setImmediate(() => {
      if (win === current && !win.isDestroyed() && win.isMinimized() && !windowState.hidden) win.showInactive();
    });
  });
  win.on('focus', scheduleKeepBottom);
  // 입력을 받는 동안 창이 앞에 오면 화면에 글 칸의 초점을 다시 주라고 한다. 활성화되기 전에 초점을 받은 글 칸은 한/영 키가 듣지 않는다
  // (2026-11-20 사용자: "한영키 가 안먹어"). 입력기가 붙을 시간을 조금 준다.
  win.on('focus', () => {
    setTimeout(() => {
      if (win === current && !win.isDestroyed() && windowState.interactive && win.isFocused()) sendCommand({ type: 'refocusText' });
    }, IME_REFOCUS_DELAY_MS);
  });
  win.hookWindowMessage(WM_WINDOWPOSCHANGED, scheduleKeepBottom);
  win.on('show', () => events.onChange());
  win.on('hide', () => events.onChange());
  win.on('closed', () => {
    if (win !== current) return;
    clearTimers();
    pageGone(win, false);
    current = null;
    mode = null;
    reattacher.closed(quitting);
  });

  void win.loadURL(startUrl());
  return win;
}

// 캘린더를 보인다(보이기, 설정 열기, 두 번째 실행). 아직 붙이지 않은 창은 붙일 때 보인다.
export function showWindow(): void {
  windowState.hidden = false;
  const win = getWindow();
  if (win && mode !== null && !win.isVisible()) win.showInactive();
  if (win) resetMouse(win);
  keepBottom();
  settingsWindow.follow();
  pushMouse();
}

export const isHidden = (): boolean => windowState.hidden;

// 캘린더 숨기기와 보이기. 숨김은 저장하지 않는다. 위치 조정 중에는 숨기지 않는다.
export function toggleHidden(): void {
  if (windowState.hidden) return showWindow();
  if (windowState.adjusting) return;
  windowState.hidden = true;
  const win = getWindow();
  win?.hide();
  if (win) resetMouse(win);
  pushMouse();
}

// 맨 위에 보기. 켜면 맨 아래 지키기가 멈추고, 끄면 다시 맨 아래로 보낸다. 위치 조정 중에는 조정이 끝날 때 반영된다.
export function setAlwaysOnTop(on: boolean): void {
  updateSettings({ alwaysOnTop: on });
  const win = getWindow();
  if (!win || windowState.adjusting) return;
  windowState.alwaysOnTop = on;
  win.setAlwaysOnTop(on);
  settingsWindow.follow();
  if (!on) {
    limiter.reached();
    keepBottom();
  }
}

export function setContentHidden(hidden: boolean): void {
  updateSettings({ contentHidden: hidden });
  sendCommand({ type: 'contentHidden', hidden });
}

// 시험 실행에서만 쓴다: 붙어 있는 Progman 핸들을 이미 없어진 창의 핸들로 바꾼다.
// 탐색기가 다시 시작되어 Progman이 바뀌었을 때처럼, 주기적인 확인이 이를 알아채고 창을 다시 만들어야 한다.
export function setStaleProgmanForSmoke(stale: Hwnd): void {
  if (runtime.smoke) currentProgman = stale;
}

// 창 만들기와 탐색기 재시작 대응을 시작한다.
export function startDesktopWindow(rt: Runtime, preload: string, iconWorkerFile = ''): void {
  runtime = rt;
  preloadPath = preload;
  iconWorkerPath = iconWorkerFile;
  settingsFile = join(rt.profileDir, 'settings.json');
  const loaded = loadDesktopSettings(settingsFile);
  if (loaded.status === 'corrupt') console.error('settings.json이 깨져 있어 settings.json.corrupt로 옮기고 기본 설정으로 시작한다');
  settings = loaded.settings;
  windowState.alwaysOnTop = settings.alwaysOnTop;
  watchDisplays();
  createDesktopWindow();
  startIconWatch();
  setInterval(watchPointer, POINTER_POLL_MS);
  setInterval(() => {
    const win = getWindow();
    if (win && !quitting) keepTop(win);
  }, KEEP_TOP_MS);
  setInterval(() => {
    if (!quitting && current && mode === 'owned' && ownerStatus(isWindow(currentProgman)) === 'lost') reattacher.ownerLost();
  }, PROGMAN_POLL_MS);
  setInterval(() => {
    if (!quitting && reattacher.tick(findProgman() !== 0n) === 'create') createDesktopWindow();
  }, 1000);
}
