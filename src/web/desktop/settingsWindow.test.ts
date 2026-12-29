import { afterEach, expect, it, vi } from 'vitest';
import { SETTINGS_FRAME } from '../../desktop/api';
import { openSettingsWindow } from './settingsWindow';

/** 달력의 문서 흉내. 스타일 파일을 정말로 읽으러 가지 않게 문서에 붙이지 않고 목록으로만 준다. */
let styles: HTMLElement[] = [];
afterEach(() => { styles = []; });
function linkTo(href: string): HTMLLinkElement {
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.setAttribute('href', href);
  styles.push(link);
  return link;
}

/** 새 창 흉내: 빈 문서와 사건만 있다. */
function fakeWindow() {
  const doc = document.implementation.createHTMLDocument('');
  // 옮겨 온 <link>는 읽기를 시작하지 않는 가짜로 바꾼다. 읽기가 끝난 것은 시험이 알린다.
  const links: HTMLElement[] = [];
  doc.importNode = ((node: HTMLElement) => {
    if (node.tagName !== 'LINK') return node.cloneNode(true);
    const copy = doc.createElement('meta');
    links.push(copy);
    return copy;
  }) as typeof doc.importNode;
  const on = new Map<string, () => void>();
  return { document: doc, links, addEventListener: (type: string, fn: () => void) => void on.set(type, fn), close: vi.fn(), focus: vi.fn(), fire: (type: string) => on.get(type)?.() };
}
const hostOf = (open: unknown) => ({ open, document: { querySelectorAll: () => styles } }) as unknown as Window;

it('빈 창을 정해진 이름으로 열고, 달력의 스타일을 옮기고, 제목과 desk 표시를 단다', () => {
  const link = linkTo('/assets/a.css');
  const style = document.createElement('style');
  style.textContent = '.x{}';
  styles.push(style);
  const win = fakeWindow();
  const open = vi.fn(() => win);
  const opened = openSettingsWindow(hostOf(open), vi.fn())!;
  expect(open).toHaveBeenCalledWith('about:blank', SETTINGS_FRAME);
  expect(opened.root).toBe(win.document.body);
  expect(opened.html).toBe(win.document.documentElement);
  expect([win.document.title, win.document.documentElement.lang, win.document.documentElement.className]).toEqual(['CalendarFIF 설정', 'ko', 'desk desk-window']);
  // 빈 창에는 자기 주소가 없으므로 주소는 온전한 것이어야 한다.
  expect([win.links[0].getAttribute('href'), win.links[0].parentElement === win.document.head, link.href.startsWith('http')]).toEqual([link.href, true, true]);
  expect([...win.document.querySelectorAll('style')].map((s) => s.textContent)).toContain('.x{}');
});

it('스타일을 다 읽기 전에는 보이지 않게 두고, 다 읽거나 읽지 못하면 보인다', () => {
  for (const event of ['load', 'error']) {
    styles = [];
    linkTo('/assets/a.css');
    const win = fakeWindow();
    openSettingsWindow(hostOf(() => win), vi.fn());
    expect(win.document.body.style.visibility).toBe('hidden');
    win.links[0].dispatchEvent(new Event(event));
    expect(win.document.body.style.visibility).toBe('');
  }
  styles = [];
  const bare = fakeWindow();
  openSettingsWindow(hostOf(() => bare), vi.fn());
  expect(bare.document.body.style.visibility).toBe('');
});

it('창이 닫히면(Alt+F4, 작업 표시줄) 한 번 알리고, 닫기와 앞으로 가져오기를 그 창에 한다', () => {
  const win = fakeWindow();
  const onClosed = vi.fn();
  const opened = openSettingsWindow(hostOf(() => win), onClosed)!;
  opened.focus();
  opened.close();
  expect([win.focus.mock.calls.length, win.close.mock.calls.length, onClosed.mock.calls.length]).toEqual([1, 1, 0]);
  win.fire('pagehide');
  win.fire('pagehide');
  expect(onClosed).toHaveBeenCalledTimes(1);
});

it('창을 열지 못하면(막힘, 던짐) null이다', () => {
  expect(openSettingsWindow(hostOf(() => null), vi.fn())).toBeNull();
  expect(openSettingsWindow(hostOf(() => { throw new Error('막힘'); }), vi.fn())).toBeNull();
});
