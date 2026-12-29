import { SETTINGS_FRAME } from '../../desktop/api';

/** 달력과 따로 뜬 설정 창. root에 설정을 그리고, 밝기와 테마는 html에 건다. */
export type SettingsWindow = { root: HTMLElement; html: HTMLElement; close(): void; focus(): void };

/**
 * PC 앱의 설정을 그릴 Windows 창을 연다. 2026-12-29 사용자: "설정창이 지금 캘린더 안에만 있는데, 밖에 나오게 하고 싶어 … 다른 모니터에도
 * 끌어다 놓을 수 있는거지. 그리고 설정창 크기 조절도 가능하게 해."
 * 이 화면이 window.open으로 연 빈 창이라 같은 스크립트가 그 안을 그린다. 그래서 로그인, 대기 중인 편집, 고른 모양을 두 화면이 주고받을 일이 없다.
 * 창의 모양과 자리는 메인(src/desktop/settingsWindow.ts)이 정하고, 이 이름의 창 하나만 허락한다. 열지 못하면 null이다(부른 쪽이 달력 안의 상자로 연다).
 * onClosed는 사용자가 그 창을 닫을 때(Alt+F4, 작업 표시줄) 한 번 부른다. close()로 닫아도 온다.
 */
export function openSettingsWindow(host: Window, onClosed: () => void): SettingsWindow | null {
  let win: Window | null = null;
  try {
    win = host.open('about:blank', SETTINGS_FRAME);
  } catch {
    // 아래에서 null을 돌려준다.
  }
  if (!win) return null;
  const opened = win;
  const doc = opened.document;
  const html = doc.documentElement;
  doc.title = 'CalendarFIF 설정';
  html.lang = 'ko';
  html.className = 'desk desk-window';
  // 스타일을 다 읽은 뒤에 보인다. 메인은 첫 그림이 나온 뒤에 창을 띄우므로(ready-to-show) 꾸미지 않은 화면이 비치지 않는다.
  let waiting = 1;
  const ready = (): void => {
    waiting -= 1;
    if (waiting === 0) doc.body.style.visibility = '';
  };
  doc.body.style.visibility = 'hidden';
  for (const from of host.document.querySelectorAll<HTMLLinkElement | HTMLStyleElement>('link[rel="stylesheet"], style')) {
    const copy = doc.importNode(from, true);
    if ('href' in from) {
      waiting += 1;
      (copy as HTMLLinkElement).setAttribute('href', from.href);
      copy.addEventListener('load', ready, { once: true });
      copy.addEventListener('error', ready, { once: true });
    }
    doc.head.append(copy);
  }
  ready();
  let gone = false;
  opened.addEventListener('pagehide', () => {
    if (gone) return;
    gone = true;
    onClosed();
  });
  return { root: doc.body, html, close: () => opened.close(), focus: () => opened.focus() };
}
