import { BrowserWindow, app, nativeTheme, type WebContents } from 'electron';
import { SETTINGS_FRAME } from './api';
import { SETTINGS_MIN, settingsBounds, type Rect } from './bounds';
import { isBlockedKey } from './policy';

// 달력과 따로 뜨는 설정 창. 2026-12-29 사용자: "설정창이 지금 캘린더 안에만 있는데, 밖에 나오게 하고 싶어 … 다른 모니터에도 끌어다 놓을 수
// 있는거지. 그리고 설정창 크기 조절도 가능하게 해."
// 달력 화면이 window.open으로 연 빈 창에 달력 화면의 스크립트가 내용을 그린다(src/web/desktop/settingsWindow.ts). 이 창에는 다리(preload)가 없고,
// 메인에 보내는 요청은 모두 달력 화면에서 온다. 테두리는 없지만 보통 창이다: 제목 줄(CSS의 app-region)로 끌고, 가장자리로 크기를 바꾸고,
// 작업 표시줄에 나온다. 달력의 자식 창으로 두지 않는다(맨 아래로 보내는 달력을 따라 내려간다).
const SAVE_DELAY_MS = 400;
/** 첫 그림이 늦어도(잠금 화면 등) 이만큼 지나면 보인다. */
const SHOW_FALLBACK_MS = 1500;

type Deps = {
  saved(): Rect | null;
  save(bounds: Rect): void;
  /** 달력 창의 자리. 처음에는 그 가운데에 뜬다. */
  calendar(): Rect;
  workAreas(): Rect[];
  /** 달력이 지금 맨 위 창인가(맨 위에 보기, 위치 조정 중). 그러면 설정 창도 맨 위여야 달력에 가리지 않는다. */
  onTop(): boolean;
  /** 이 창이 초점을 받았거나 잃었다(닫힌 것도 잃은 것이다). */
  onFocus(on: boolean): void;
  /** 허락하지 않은 창을 막았다. */
  onBlocked(): void;
};

const same = (a: Rect, b: Rect): boolean => a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;

export function createSettingsWindow(deps: Deps) {
  let win: BrowserWindow | null = null;
  let wanted: Rect | null = null;
  const current = (): BrowserWindow | null => (win && !win.isDestroyed() ? win : null);

  function adopt(child: BrowserWindow): void {
    win = child;
    // 배율이 다른 모니터에 만들면 크기가 어긋날 수 있어 한 번 더 맞춘다.
    if (wanted && !same(child.getBounds(), wanted)) child.setBounds(wanted);
    child.setAlwaysOnTop(deps.onTop());

    // 옮기거나 크기를 바꾼 것만 적는다. 처음 뜬 자리 그대로면 적지 않아서, 달력을 옮기면 다음에는 그 가운데에 뜬다.
    // 화면이 스스로 닫으면(닫기 단추) close가 오지 않고 closed에서는 창의 자리를 읽을 수 없으므로, 바뀔 때마다 읽어 둔다.
    let known = child.getBounds();
    let latest = known;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const save = (): void => {
      if (timer) clearTimeout(timer);
      timer = null;
      if (same(latest, known)) return;
      known = latest;
      deps.save(latest);
    };
    const later = (): void => {
      latest = child.getNormalBounds();
      if (timer) clearTimeout(timer);
      timer = setTimeout(save, SAVE_DELAY_MS);
    };
    child.on('move', later);
    child.on('resize', later);

    let shown = false;
    const show = (): void => {
      if (shown || child.isDestroyed()) return;
      shown = true;
      child.show();
      child.focus();
    };
    child.once('ready-to-show', show);
    setTimeout(show, SHOW_FALLBACK_MS);

    child.on('focus', () => deps.onFocus(true));
    child.on('blur', () => deps.onFocus(false));
    child.on('closed', () => {
      save();
      if (win !== child) return;
      win = null;
      deps.onFocus(false);
    });
    // 다시 읽으면 그려 둔 내용이 사라진다. 확대·축소도 달력과 같이 막는다.
    child.webContents.on('before-input-event', (e, input) => {
      if (isBlockedKey(input)) e.preventDefault();
    });
    child.webContents.setVisualZoomLevelLimits(1, 1).catch(() => {});
  }

  return {
    current,
    /** 달력 화면이 설정 창 하나만 열 수 있게 한다. 그 밖의 창은 막는다. */
    attach(calendar: WebContents): void {
      calendar.setWindowOpenHandler(({ url, frameName }) => {
        if (url !== 'about:blank' || frameName !== SETTINGS_FRAME || current()) {
          deps.onBlocked();
          return { action: 'deny' };
        }
        wanted = settingsBounds(deps.saved(), deps.calendar(), deps.workAreas());
        return {
          action: 'allow',
          overrideBrowserWindowOptions: {
            ...wanted, minWidth: SETTINGS_MIN.width, minHeight: SETTINGS_MIN.height,
            title: 'CalendarFIF 설정', show: false, frame: false, resizable: true, fullscreenable: false, autoHideMenuBar: true,
            backgroundColor: nativeTheme.shouldUseDarkColors ? '#161B22' : '#FFFFFF',
            webPreferences: { preload: undefined, spellcheck: false, devTools: !app.isPackaged },
          },
        };
      });
      calendar.on('did-create-window', (child, details) => {
        if (details.frameName === SETTINGS_FRAME) adopt(child);
      });
    },
    /** 이미 열려 있으면 앞으로 가져온다. */
    focus(): void {
      const child = current();
      if (!child) return;
      if (child.isMinimized()) child.restore();
      child.show();
      child.focus();
    },
    /**
     * 달력의 맨 위 여부나 순서가 바뀌었다(맨 위에 보기, 위치 조정, 숨겼다 보이기, 편집을 끝냄). 설정 창도 똑같이 걸고,
     * 달력이 맨 위면 그 위로 다시 올린다. 초점은 옮기지 않는다.
     */
    follow(): void {
      setImmediate(() => {
        const child = current();
        if (!child) return;
        const top = deps.onTop();
        if (child.isAlwaysOnTop() !== top) child.setAlwaysOnTop(top);
        if (top && child.isVisible() && !child.isMinimized()) child.moveTop();
      });
    },
    /**
     * 달력을 초점을 받지 않는 창으로 바꾸는 일(change)을 감싼다. 그때 Electron이 앞에 있는 창과 상관없이 초점을 달력의 소유자(바탕화면)로
     * 옮긴다. 메모를 적다가 설정 창을 눌러 편집이 끝난 것이면 설정 창이 초점을 되찾는다.
     */
    keepFocus(change: () => void): void {
      const child = current();
      const focused = child?.isFocused() === true;
      change();
      if (child && focused && !child.isDestroyed() && !child.isFocused()) child.focus();
    },
    /** 달력 화면이 사라졌다. 내용을 움직이던 스크립트가 없으므로 창도 없앤다. */
    destroy(): void {
      current()?.destroy();
    },
  };
}
