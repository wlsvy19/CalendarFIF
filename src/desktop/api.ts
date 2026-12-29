// 화면(renderer)은 타입과 SETTINGS_FRAME만 쓰고, preload와 메인은 CH도 쓴다.
/** 화면이 window.open으로 여는 설정 창의 이름. 메인은 이 이름의 빈 창 하나만 허락한다. */
export const SETTINGS_FRAME = 'calfif-settings';
export const CH = {
  interactive: 'calfif:interactive',
  menu: 'calfif:menu',
  command: 'calfif:command',
  getSystem: 'calfif:get-system',
  setSystem: 'calfif:set-system',
  dragStart: 'calfif:drag-start',
  drag: 'calfif:drag',
  passThrough: 'calfif:pass-through',
  iconHoles: 'calfif:icon-holes',
  adjustDone: 'calfif:adjust-done',
  alarm: 'calfif:alarm',
} as const;

export type AlarmTone = 'none' | 'chime' | 'bell';
/** missed: PC가 잠든 사이 지나가 깨어난 뒤에 보이는 것("놓친 알림"). */
export type AlarmPopupItem = { time: string; text: string; date: string; advance: number; missed?: true };
export type Point = { x: number; y: number };
/** 창 안의 네모(CSS 픽셀, 창의 왼쪽 위 기준). 바탕화면 아이콘이 있는 자리. */
export type HoleRect = { x: number; y: number; width: number; height: number };
export type DragKind = 'move' | 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
export type Hotkey = { accelerator: string; enabled: boolean };
export type HotkeyState = 'ok' | 'off' | 'taken' | 'invalid';
export type SystemSettings = { hideHotkey: Hotkey; contentHotkey: Hotkey; startWithWindows: boolean | null };
export type SystemPatch = { hideHotkey?: Hotkey; contentHotkey?: Hotkey; startWithWindows?: boolean };
export type SystemState = { settings: SystemSettings; hotkeys: { hide: HotkeyState; content: HotkeyState }; canStartWithWindows: boolean };
export type SettingsPage = 'calendar' | 'cell' | 'theme' | 'font' | 'advanced' | 'account';
export type DesktopCommand =
  | { type: 'today' }
  | { type: 'openSettings'; page?: SettingsPage }
  | { type: 'signOut' }
  | { type: 'contentHidden'; hidden: boolean }
  | { type: 'adjust'; active: boolean }
  /** 입력을 받는 창이 앞에 왔다: 글 칸의 초점을 다시 준다(한/영 키, src/web/desktop/imeRefocus.ts). */
  | { type: 'refocusText' }
  /** 마우스를 바탕화면으로 흘려보내는 동안 날짜 칸을 두 번 눌렀거나(open) 오른쪽으로 눌렀다(menu). 창 좌표(CSS 픽셀). */
  | { type: 'deskClick'; kind: 'open' | 'menu'; x: number; y: number }
  /** 입력을 받는 동안 어디서든(창 밖 포함) 마우스 단추가 눌렸다(마우스 훅). 편집 화면이 창 밖 누르기와 키(PrtSc 등)를 가린다. */
  | { type: 'deskPress' }
  /** 흘려보내는 동안 커서가 창 위에서 움직였다(메인이 읽은 자리, 창 좌표). forward로 오는 움직임이 끊겨도 단추 위인지 다시 정하게 한다. */
  | { type: 'pointer'; x: number; y: number }
  /** 바탕화면에서 끄는 동안의 선택 상자(창 좌표). 달력이 자기 위에 그린다. null이면 없앤다(dragBox.ts). */
  | { type: 'dragBox'; rect: HoleRect | null }
  /** 메인이 흘려보내기를 풀었다(숨기기, 보이기). 화면은 알린 것을 잊고 다음 움직임에 다시 알린다. */
  | { type: 'mouseReset' };

export interface CalfifDesktop {
  setInteractive(on: boolean): void; // send CH.interactive
  showMenu(at: Point): void; // send CH.menu (제목 줄 메뉴)
  onCommand(listener: (c: DesktopCommand) => void): () => void; // CH.command, 메인 → 화면
  getSystem(): Promise<SystemState>; // invoke CH.getSystem
  setSystem(patch: SystemPatch): Promise<SystemState>; // invoke CH.setSystem
  dragStart(): void; // send CH.dragStart
  drag(kind: DragKind, dx: number, dy: number): void; // send CH.drag
  setPassThrough(on: boolean, armed?: boolean): void; // send CH.passThrough (마우스를 바탕화면으로 보낸다. armed: 그 자리가 날짜 칸)
  onIconHoles(listener: (holes: HoleRect[]) => void): () => void; // CH.iconHoles, 메인 → 화면
  adjustDone(apply: boolean): void; // send CH.adjustDone
  showAlarms(items: AlarmPopupItem[], tone: AlarmTone): void; // send CH.alarm (맨 위 알림 창)
}

declare global {
  interface Window {
    calfifDesktop?: CalfifDesktop;
  }
}
