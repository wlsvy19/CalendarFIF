import { afterEach, describe, expect, it, vi } from 'vitest';
import { playTone } from '../tones';
import type { DayValue } from '../../core/types';
import { DESK_PRESS_EVENT, KEYBOARD_DONE_MS, KEYBOARD_PROXY_CLASS, mountEditor, popRect } from './editor';
import { swipeDown } from './fakeSwipe';
import type { EventMap, EventRecord } from '../../core/events';

vi.mock('../tones', () => ({ playTone: vi.fn() }));

// 열어 둔 채 끝난 색 상자가 document에 건 키 처리가 다음 시험의 Esc를 가로채지 않게 바깥을 눌러 닫는다.
afterEach(() => {
  document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
});

function mount(value: DayValue, extra: Record<string, unknown> = {}) {
  const root = document.createElement('div');
  document.body.append(root);
  const onSave = vi.fn();
  const onCancel = vi.fn();
  mountEditor(root, { dateKey: '2026-11-13', value, onSave, onCancel, ...extra });
  const area = root.querySelector<HTMLTextAreaElement>('textarea')!;
  const button = (label: string) => [...root.querySelectorAll('button')].find((b) => b.textContent === label)!;
  /** 배경 도구를 눌러 색 상자를 열고 color를 고른다. */
  const pick = (color: string) => {
    root.querySelector<HTMLElement>('button.tool.color')!.click();
    root.querySelector<HTMLElement>(`[role="radio"][data-color="${color}"]`)!.click();
  };
  return { root, area, button, onSave, onCancel, pick };
}

const alarm = (date: string, text: string, time: string): EventRecord => ({
  type: 'alarm', date, text, done: false, repeat: { freq: 'none' }, time, advance: [0], editedAt: 1, editedBy: 'u',
});
const countdown = (date: string, text: string): EventRecord => ({
  type: 'countdown', date, text, done: false, repeat: { freq: 'none' }, kind: 'basic', showBottom: true, editedAt: 1, editedBy: 'u',
});
/** 메모리 안의 EventsView와 save/remove. */
function eventsProp(initial: EventMap = {}) {
  let items = { ...initial };
  const listeners = new Set<() => void>();
  const fire = () => listeners.forEach((fn) => fn());
  const view = {
    items: () => items,
    version: () => 0,
    onChange: (fn: () => void) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
  const save = vi.fn((id: string, rec: EventRecord) => {
    items = { ...items, [id]: rec };
    fire();
  });
  const remove = vi.fn((id: string) => {
    const { [id]: _gone, ...rest } = items;
    items = rest;
    fire();
  });
  return { view, save, remove, iosHint: false, now: () => new Date(2026, 10, 13, 12, 0) };
}

it('날짜와 저장된 값을 보여 준다', () => {
  const { root, area } = mount({ text: 'a\n[+]b', color: 'F12424' });
  expect(root.textContent).toContain('11월 13일 금요일');
  expect(area.value).toBe('a\n[+]b');
  expect(root.querySelector('.swatches, .donebtn')).toBeNull();
  expect(root.querySelectorAll('[role="radio"]')).toHaveLength(0); // 색 상자는 누를 때 뜬다
  root.querySelector<HTMLElement>('button.tool.color')!.click();
  expect(root.querySelectorAll('[role="radio"]')).toHaveLength(23);
  expect(root.querySelector('[role="radio"][aria-checked="true"]')!.getAttribute('data-color')).toBe('F12424');
});
it('팔레트에 없는 색은 단추를 하나 더 둔다', () => {
  const { root } = mount({ text: '', color: 'FF0000' });
  root.querySelector<HTMLElement>('button.tool.color')!.click();
  expect(root.querySelectorAll('[role="radio"]')).toHaveLength(24);
  expect(root.querySelector('[role="radio"][aria-checked="true"]')!.getAttribute('data-color')).toBe('FF0000');
});
it('커서가 있는 줄의 완료 표시를 바꾼다', () => {
  const { area, root } = mount({ text: 'a\n[+]b', color: '' });
  area.setSelectionRange(0, 0);
  root.querySelector<HTMLElement>('button.tool.done')!.click();
  expect(area.value).toBe('[+]a\n[+]b');
});
it('완료는 지금 줄을 [+]로 바꾸고 doneTone이 short면 소리를 낸다', () => {
  vi.mocked(playTone).mockClear();
  const quiet = mount({ text: 'a', color: '' }, { doneTone: 'none' });
  quiet.root.querySelector<HTMLElement>('button.tool.done')!.click();
  expect(quiet.area.value).toBe('[+]a');
  expect(playTone).not.toHaveBeenCalled();
  const loud = mount({ text: 'a', color: '' }, { doneTone: 'short' });
  loud.root.querySelector<HTMLElement>('button.tool.done')!.click();
  expect(loud.area.value).toBe('[+]a');
  expect(playTone).toHaveBeenCalledWith('done');
});
it('도구 단추 넷이 있고 알림과 카운트다운은 events가 없으면 숨는다', () => {
  const plain = mount({ text: '', color: '' });
  const tools = plain.root.querySelector('.editor-tools')!;
  expect(tools.getAttribute('role')).toBe('toolbar');
  expect(tools.getAttribute('aria-label')).toBe('편집 도구');
  expect([...tools.querySelectorAll('button.tool')].map((b) => b.textContent!.trim())).toEqual(['완료', '배경', '알림', '카운트다운']);
  expect(tools.querySelector<HTMLElement>('.alarm')!.hidden).toBe(true);
  expect(tools.querySelector<HTMLElement>('.countdown')!.hidden).toBe(true);
  expect(tools.querySelector<HTMLElement>('.done')!.hidden).toBe(false);
  const full = mount({ text: '', color: '' }, { events: eventsProp() });
  expect(full.root.querySelector<HTMLElement>('button.tool.alarm')!.hidden).toBe(false);
  expect(full.root.querySelector<HTMLElement>('button.tool.countdown')!.hidden).toBe(false);
});
it('events가 없으면 알림·카운트다운 단추와 띠가 없다', () => {
  const { root } = mount({ text: '', color: '' });
  expect(root.querySelector<HTMLElement>('.ev-strip')!.hidden).toBe(true);
  expect(root.querySelector<HTMLElement>('button.tool.alarm')!.hidden).toBe(true);
  root.querySelector<HTMLElement>('button.tool.alarm')!.click();
  expect(root.querySelector('.event-sheet')).toBeNull();
});
it('그날의 알림과 카운트다운이 띠에 칩으로 보이고 누르면 시트가 열린다', () => {
  const ev = eventsProp({ a1: alarm('2026-11-13', '약', '09:30'), c1: countdown('2026-11-13', '시험'), other: alarm('2026-11-14', '다른날', '10:00') });
  const { root } = mount({ text: '', color: '' }, { events: ev });
  const chips = [...root.querySelectorAll<HTMLElement>('.ev-strip button.ev-chip')];
  expect(root.querySelector<HTMLElement>('.ev-strip')!.hidden).toBe(false);
  expect(chips.map((c) => c.textContent)).toEqual(['09:30 약', '시험 오늘']);
  // 앞의 작은 그림은 칸의 줄과 같은 class로 고른다(알림은 종, 카운트다운은 모래시계).
  expect(chips.map((c) => c.className)).toEqual(['ev-chip alarm', 'ev-chip countdown']);
  chips[0].click();
  const sheet = root.querySelector('.event-sheet')!;
  expect(sheet.querySelector('h3')!.textContent).toBe('알림 편집');
  expect(sheet.querySelector<HTMLTextAreaElement>('textarea.ev-text')!.value).toBe('약');
  expect(sheet.closest('.sheet:not(.event-sheet)')).toBeNull(); // 편집 화면 안이 아니라 root에 뜬다
});
it('알림을 저장하면 save가 불리고 띠가 다시 그려진다', () => {
  const ev = eventsProp();
  const { root, area } = mount({ text: '', color: '' }, { events: ev });
  area.value = '병원' + String.fromCharCode(10) + '둘째 줄';
  root.querySelector<HTMLElement>('button.tool.alarm')!.click();
  const text = root.querySelector<HTMLTextAreaElement>('.event-sheet textarea.ev-text')!;
  // 메모의 첫 줄을 미리 넣거나 안내 글로 보이지 않는다. 비우고 저장하면 막는다.
  expect(text.value).toBe('');
  expect(text.placeholder).toBe('무엇을 알릴까요');
  const save = [...root.querySelectorAll<HTMLElement>('.event-sheet button')].find((b) => b.textContent === '저장')!;
  save.click();
  expect(ev.save).not.toHaveBeenCalled();
  expect(root.querySelector('.event-sheet')!.textContent).toContain('글을 적어 주세요');
  text.value = '병원';
  save.click();
  expect(ev.save).toHaveBeenCalledTimes(1);
  expect(ev.save.mock.calls[0][1]).toMatchObject({ type: 'alarm', date: '2026-11-13', text: '병원' });
  expect(root.querySelector('.event-sheet')).toBeNull();
  const chips = [...root.querySelectorAll('.ev-strip button.ev-chip')];
  expect(chips).toHaveLength(1);
  expect(chips[0].textContent).toMatch(/^\d\d:\d\d 병원$/);
});
it('알림을 저장하면 편집 화면도 닫고 달력으로 나간다. 적던 메모가 있으면 같이 저장하고, 없으면 취소로 닫는다', () => {
  const typed = mount({ text: '', color: '' }, { events: eventsProp() });
  typed.area.value = '병원';
  typed.root.querySelector<HTMLElement>('button.tool.alarm')!.click();
  typed.root.querySelector<HTMLTextAreaElement>('.event-sheet textarea.ev-text')!.value = '약';
  [...typed.root.querySelectorAll<HTMLElement>('.event-sheet button')].find((b) => b.textContent === '저장')!.click();
  expect([typed.onSave.mock.calls, typed.onCancel.mock.calls.length]).toEqual([[[{ text: '병원', color: '' }]], 0]);
  const plain = mount({ text: '그대로', color: '' }, { events: eventsProp() });
  plain.root.querySelector<HTMLElement>('button.tool.countdown')!.click();
  plain.root.querySelector<HTMLTextAreaElement>('.event-sheet textarea.ev-text')!.value = '디데이';
  [...plain.root.querySelectorAll<HTMLElement>('.event-sheet button')].find((b) => b.textContent === '저장')!.click();
  expect([plain.onSave.mock.calls.length, plain.onCancel.mock.calls.length]).toEqual([0, 1]);
});
it('알림 시트를 취소하면 편집 화면에 남는다. 저장한 뒤 같은 시트에서 지워도(지금 예약 뒤의 삭제) 남는다', () => {
  const m = mount({ text: '', color: '' }, { events: eventsProp() });
  m.root.querySelector<HTMLElement>('button.tool.alarm')!.click();
  [...m.root.querySelectorAll<HTMLElement>('.event-sheet button')].find((b) => b.textContent === '취소')!.click();
  expect([m.onSave.mock.calls.length, m.onCancel.mock.calls.length, m.root.querySelector('.event-sheet'), !!m.root.querySelector('.sheet:not(.event-sheet)')]).toEqual([0, 0, null, true]);
  // 아이폰의 지금 예약은 시트를 둔 채 저장한다. 이어서 그 시트에서 지우면 편집 화면에 남는다.
  const ev = { ...eventsProp(), iosHint: true, flush: vi.fn(async () => {}) };
  const d = mount({ text: '', color: '' }, { events: ev });
  d.root.querySelector<HTMLElement>('button.tool.alarm')!.click();
  d.root.querySelector<HTMLTextAreaElement>('.event-sheet textarea.ev-text')!.value = '약';
  d.root.querySelector<HTMLElement>('.event-sheet .ev-schedule')!.click();
  expect(ev.save).toHaveBeenCalledTimes(1);
  const buttons = () => [...d.root.querySelectorAll<HTMLElement>('.event-sheet button')];
  buttons().find((b) => b.textContent === '삭제')!.click();
  buttons().find((b) => b.textContent === '한 번 더 누르면 삭제')!.click();
  expect([ev.remove.mock.calls.length, d.onSave.mock.calls.length, d.onCancel.mock.calls.length, d.root.querySelector('.event-sheet')]).toEqual([1, 0, 0, null]);
});
it('알림을 저장해 편집 화면이 (취소로) 닫혀도 저장한 알림은 남는다(save가 이미 불렸다)', () => {
  const ev = eventsProp();
  const { root, onCancel } = mount({ text: '', color: '' }, { events: ev });
  root.querySelector<HTMLElement>('button.tool.countdown')!.click();
  const sheet = root.querySelector('.event-sheet')!;
  sheet.querySelector<HTMLTextAreaElement>('textarea.ev-text')!.value = '디데이';
  [...sheet.querySelectorAll('button')].find((b) => b.textContent === '저장')!.click();
  expect([ev.save.mock.calls.length, onCancel.mock.calls.length, Object.keys(ev.view.items()).length]).toEqual([1, 1, 1]);
});
it('시트가 닫히면 넓은 창에서는 메모 칸에, 폰에서는 편집 화면 시트에 초점이 간다', () => {
  const close = (root: HTMLElement) => {
    root.querySelector<HTMLElement>('button.tool.alarm')!.click();
    [...root.querySelectorAll<HTMLElement>('.event-sheet button')].find((b) => b.textContent === '취소')!.click();
  };
  const wide = mount({ text: '', color: '' }, { events: eventsProp() });
  close(wide.root);
  expect(document.activeElement).toBe(wide.area);
  vi.stubGlobal('innerWidth', 600);
  try {
    const narrow = mount({ text: '', color: '' }, { events: eventsProp() });
    close(narrow.root);
    expect(document.activeElement).not.toBe(narrow.area);
    expect(document.activeElement).toBe(narrow.root.querySelector('.sheet:not(.event-sheet)'));
  } finally {
    vi.unstubAllGlobals();
  }
});
it('시트가 열려 있을 때 Esc는 시트만 닫고 편집 화면은 닫지 않는다', () => {
  const { root, onCancel } = mount({ text: '', color: '' }, { events: eventsProp() });
  root.querySelector<HTMLElement>('button.tool.alarm')!.click();
  root.querySelector('.event-sheet input')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  expect(root.querySelector('.event-sheet')).toBeNull();
  expect(onCancel).not.toHaveBeenCalled();
});
it('배경을 눌러 색을 고르면 메모 칸 바탕과 점이 그 색이 되고 저장에 들어간다', () => {
  const { root, area, pick, button, onSave } = mount({ text: 'x', color: '' });
  const dot = root.querySelector<HTMLElement>('button.tool.color .dot')!;
  expect(area.dataset.color).toBeUndefined();
  pick('009300');
  expect(root.querySelectorAll('[role="radio"]')).toHaveLength(0); // 고르면 상자가 닫힌다
  expect(area.dataset.color).toBe('009300');
  expect(area.style.getPropertyValue('--day-color')).toBe('#009300');
  expect(dot.style.getPropertyValue('--sw')).toBe('#009300');
  button('저장').click();
  expect(onSave).toHaveBeenCalledWith({ text: 'x', color: '009300' });
});
it('색만 바꿔도 바깥 누르기로 닫히지 않는다', () => {
  const { root, pick, onCancel } = mount({ text: 'a', color: '' });
  pick('009300');
  root.querySelector<HTMLElement>('.scrim')!.click();
  expect(onCancel).not.toHaveBeenCalled();
});
it('색 상자가 열린 동안 Esc는 상자만 닫고 편집 화면은 닫지 않는다', () => {
  const { root, onCancel } = mount({ text: 'a', color: '' });
  root.querySelector<HTMLElement>('button.tool.color')!.click();
  root.querySelector<HTMLElement>('[role="radio"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  expect(root.querySelectorAll('[role="radio"]')).toHaveLength(0);
  expect(onCancel).not.toHaveBeenCalled();
});
it('저장하면 다듬은 글과 고른 색을 넘긴다', () => {
  const { area, button, onSave, onCancel, pick } = mount({ text: '', color: '' });
  area.value = 'x  \r\n\r\n';
  pick('009300');
  button('저장').click();
  expect(onSave).toHaveBeenCalledWith({ text: 'x', color: '009300' });
  expect(onCancel).not.toHaveBeenCalled();
});
it('취소와 Esc는 저장하지 않는다', () => {
  const first = mount({ text: 'a', color: '' });
  first.area.value = 'changed';
  first.button('취소').click();
  expect(first.onCancel).toHaveBeenCalledTimes(1);
  expect(first.onSave).not.toHaveBeenCalled();
  const second = mount({ text: 'a', color: '' });
  second.area.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  expect(second.onCancel).toHaveBeenCalledTimes(1);
});
it('저장과 취소는 한 번만 전달된다', () => {
  const saved = mount({ text: 'a', color: '' });
  saved.button('저장').click();
  saved.button('저장').click();
  saved.button('취소').click();
  expect(saved.onSave).toHaveBeenCalledTimes(1);
  expect(saved.onCancel).not.toHaveBeenCalled();
  const cancelled = mount({ text: 'a', color: '' });
  cancelled.area.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  cancelled.button('취소').click();
  cancelled.button('저장').click();
  expect(cancelled.onCancel).toHaveBeenCalledTimes(1);
  expect(cancelled.onSave).not.toHaveBeenCalled();
});
it('한글 조합 중에는 Esc와 Ctrl+Enter를 무시한다', () => {
  const { area, onSave, onCancel } = mount({ text: 'a', color: '' });
  area.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, isComposing: true }));
  area.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, isComposing: true }));
  expect(onCancel).not.toHaveBeenCalled();
  expect(onSave).not.toHaveBeenCalled();
});
it('바깥을 누르면 고친 것이 없을 때만 닫는다', () => {
  const typed = mount({ text: 'a', color: '' });
  typed.area.value = 'a\nb';
  typed.root.querySelector<HTMLElement>('.scrim')!.click();
  expect(typed.onCancel).not.toHaveBeenCalled();
  const recoloured = mount({ text: 'a', color: '' });
  recoloured.pick('009300');
  recoloured.root.querySelector<HTMLElement>('.scrim')!.click();
  expect(recoloured.onCancel).not.toHaveBeenCalled();
  const untouched = mount({ text: 'a', color: 'F12424' });
  untouched.root.querySelector<HTMLElement>('.scrim')!.click();
  expect(untouched.onCancel).toHaveBeenCalledTimes(1);
});
describe('PC 앱(html.desk)에서 바깥을 누르면', () => {
  afterEach(() => {
    document.documentElement.classList.remove('desk');
    vi.useRealTimers();
  });
  it('달력 쪽(덮개)을 누르면 고친 것을 저장하고 닫고, 고친 것이 없으면 그냥 닫는다', () => {
    document.documentElement.classList.add('desk');
    const typed = mount({ text: 'a', color: '' });
    typed.area.value = 'a\nb';
    typed.root.querySelector<HTMLElement>('.scrim')!.click();
    expect(typed.onSave).toHaveBeenCalledWith({ text: 'a\nb', color: '' });
    const untouched = mount({ text: 'a', color: '' });
    untouched.root.querySelector<HTMLElement>('.scrim')!.click();
    expect(untouched.onCancel).toHaveBeenCalledTimes(1);
    expect(untouched.onSave).not.toHaveBeenCalled();
  });
  it('창 밖(바탕화면, 다른 창)을 눌러 창이 초점을 잃으면 저장하고 닫는다. 연 직후와 초점이 금방 돌아오면 하지 않는다', () => {
    vi.useFakeTimers();
    document.documentElement.classList.add('desk');
    const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    const press = (): void => {
      window.dispatchEvent(new Event(DESK_PRESS_EVENT));
    };
    const early = mount({ text: 'a', color: '' });
    early.area.value = 'early';
    press();
    window.dispatchEvent(new Event('blur'));
    vi.advanceTimersByTime(1000);
    expect(early.onSave).not.toHaveBeenCalled(); // 두 번 눌러 연 직후 바탕화면이 초점을 잠깐 가져가는 것
    const typed = mount({ text: 'a', color: '' });
    typed.area.value = 'a\nb';
    vi.advanceTimersByTime(1000);
    window.dispatchEvent(new Event('blur'));
    press(); // 훅의 알림은 초점이 빠진 뒤에 올 수도 있다
    vi.advanceTimersByTime(1000);
    expect(typed.onSave).toHaveBeenCalledWith({ text: 'a\nb', color: '' });
    // 초점이 금방 돌아오면(창 안의 다른 곳) 닫지 않는다
    const back = mount({ text: 'a', color: '' });
    back.area.value = 'back';
    vi.advanceTimersByTime(1000);
    focus.mockReturnValue(true);
    press();
    window.dispatchEvent(new Event('blur'));
    vi.advanceTimersByTime(1000);
    expect(back.onSave).not.toHaveBeenCalled();
    focus.mockRestore();
  });
  it('누르기 없이 초점만 잃으면(PrtSc의 캡처 도구) 닫지 않고, 그 뒤 창 밖을 누르면 닫는다 (2026-12-03)', () => {
    vi.useFakeTimers();
    document.documentElement.classList.add('desk');
    const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    const ed = mount({ text: 'a', color: '' });
    ed.area.value = 'shot';
    vi.advanceTimersByTime(1000);
    window.dispatchEvent(new Event('blur'));
    vi.advanceTimersByTime(5000);
    expect(ed.onSave).not.toHaveBeenCalled();
    expect(ed.onCancel).not.toHaveBeenCalled();
    window.dispatchEvent(new Event(DESK_PRESS_EVENT));
    vi.advanceTimersByTime(1000);
    expect(ed.onSave).toHaveBeenCalledWith({ text: 'shot', color: '' });
    focus.mockRestore();
  });
  it('폰과 웹 화면에서는 창이 초점을 잃어도 닫지 않는다', () => {
    vi.useFakeTimers();
    const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    const web = mount({ text: 'a', color: '' });
    web.area.value = 'web';
    vi.advanceTimersByTime(1000);
    window.dispatchEvent(new Event('blur'));
    vi.advanceTimersByTime(1000);
    expect(web.onSave).not.toHaveBeenCalled();
    focus.mockRestore();
  });
});
it('폰 화면에서 아래로 끌어 닫으면 고친 것이 있을 때 저장하고 없으면 취소한다', () => {
  const untouched = mount({ text: 'a', color: 'F12424' });
  swipeDown(untouched.root.querySelector('.sheet-bar h3')!);
  expect(untouched.onCancel).toHaveBeenCalledTimes(1);
  expect(untouched.onSave).not.toHaveBeenCalled();
  const typed = mount({ text: 'a', color: '' });
  typed.area.value = 'a\nb  ';
  swipeDown(typed.root.querySelector('.sheet-bar h3')!);
  expect(typed.onSave).toHaveBeenCalledWith({ text: 'a\nb', color: '' });
  expect(typed.onCancel).not.toHaveBeenCalled();
  const recoloured = mount({ text: 'a', color: '' });
  recoloured.pick('009300');
  swipeDown(recoloured.area);
  expect(recoloured.onSave).toHaveBeenCalledWith({ text: 'a', color: '009300' });
});
it('끌어 닫은 뒤에 저장 단추가 눌려도 한 번만 전달된다', () => {
  const { root, area, button, onSave, onCancel } = mount({ text: '', color: '' });
  area.value = 'x';
  swipeDown(root.querySelector('.sheet-bar h3')!);
  button('저장').click();
  button('취소').click();
  expect(onSave).toHaveBeenCalledTimes(1);
  expect(onCancel).not.toHaveBeenCalled();
});
it('PC 앱(html.desk)에서는 끌어도 닫히지 않는다', () => {
  document.documentElement.classList.add('desk');
  const { root, onCancel } = mount({ text: '', color: '' });
  swipeDown(root.querySelector('.sheet-bar h3')!);
  expect(onCancel).not.toHaveBeenCalled();
  expect(root.querySelector<HTMLElement>('.sheet')!.style.transform).toBe('');
  document.documentElement.classList.remove('desk');
});
it('보이는 영역의 높이와 위치를 편집 화면에 넘긴다', () => {
  const listeners = new Map<string, Set<() => void>>();
  const viewport = {
    height: 500,
    offsetTop: 0,
    addEventListener(type: string, fn: () => void) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    },
    removeEventListener(type: string, fn: () => void) {
      listeners.get(type)?.delete(fn);
    },
  };
  const fire = (type: string) => { for (const fn of listeners.get(type) ?? []) fn(); };
  const root = document.createElement('div');
  document.body.append(root);
  const handle = mountEditor(root, { dateKey: '2026-11-13', value: { text: '', color: '' }, onSave: vi.fn(), onCancel: vi.fn() }, { visualViewport: viewport });
  const sheet = root.querySelector<HTMLElement>('.sheet')!;
  expect(sheet.style.getPropertyValue('--vv-height')).toBe('500px');
  expect(sheet.style.getPropertyValue('--vv-top')).toBe('0px');
  viewport.height = 300;
  fire('resize');
  expect(sheet.style.getPropertyValue('--vv-height')).toBe('300px');
  viewport.offsetTop = 40;
  fire('scroll');
  expect(sheet.style.getPropertyValue('--vv-top')).toBe('40px');
  handle.destroy();
  expect([...listeners.values()].every((set) => set.size === 0)).toBe(true);
});
it('PC 앱에서는 창이 좁아도 메모 칸에 바로 입력한다', () => {
  vi.stubGlobal('innerWidth', 600);
  const root = document.createElement('div');
  document.body.append(root);
  const handle = mountEditor(root, { dateKey: '2026-11-13', value: { text: '가', color: '' }, onSave: vi.fn(), onCancel: vi.fn() }, { visualViewport: null, focusText: true });
  expect(document.activeElement).toBe(root.querySelector('textarea'));
  handle.destroy();
  vi.unstubAllGlobals();
});
it('끌기 연결 함수를 받았을 때만(PC 앱) 시트와 제목 줄을 넘겨 부르고, destroy에서 끝낸다', () => {
  const { root } = mount({ text: '', color: '' });
  expect(root.querySelector('.sheet-bar')!.classList.contains('drag-handle')).toBe(false);
  const pc = document.createElement('div');
  document.body.append(pc);
  const end = vi.fn();
  const attachDrag = vi.fn(() => ({ destroy: end }));
  const handle = mountEditor(pc, { dateKey: '2026-11-13', value: { text: '', color: '' }, onSave: () => {}, onCancel: () => {} }, { attachDrag });
  expect(attachDrag).toHaveBeenCalledWith(pc.querySelector('.sheet'), pc.querySelector('.sheet-bar'));
  handle.destroy();
  expect(end).toHaveBeenCalled();
});

it('제목 아래에 그날의 음력과 공휴일 이름을 적는다. 둘 다 없으면 줄을 숨긴다', () => {
  const noteOf = (note?: { lunar: string; holiday: string; season?: string }) => {
    const root = document.createElement('div');
    document.body.append(root);
    mountEditor(root, { dateKey: '2026-10-05', value: { text: '', color: '' }, note, onSave: vi.fn(), onCancel: vi.fn() });
    const el = root.querySelector<HTMLElement>('.sheet-note')!;
    return [el.hidden, [...el.children].map((c) => [c.className, c.textContent])];
  };
  expect(noteOf({ lunar: '음력 8월 25일', holiday: '대체공휴일' })).toEqual([false, [['note-lunar', '음력 8월 25일'], ['note-holiday', '대체공휴일']]]);
  expect(noteOf({ lunar: '', holiday: '대체공휴일' })).toEqual([false, [['note-holiday', '대체공휴일']]]);
  expect(noteOf({ lunar: '음력 8월 25일', holiday: '' })).toEqual([false, [['note-lunar', '음력 8월 25일']]]);
  // 절기와 복날은 음력과 공휴일 사이에 적는다.
  expect(noteOf({ lunar: '음력 6월 28일', season: '입추 · 말복', holiday: '' })).toEqual([false, [['note-lunar', '음력 6월 28일'], ['note-season', '입추 · 말복']]]);
  expect(noteOf({ lunar: '', season: '동지', holiday: '' })).toEqual([false, [['note-season', '동지']]]);
  expect(noteOf({ lunar: '', holiday: '' })).toEqual([true, []]);
  expect(noteOf()).toEqual([true, []]);
});
it('Space로 색을 골라도 상자가 다시 열리지 않는다', () => {
  const { root, area } = mount({ text: 'a', color: '' });
  const colorBtn = root.querySelector<HTMLElement>('button.tool.color')!;
  colorBtn.click();
  const sw = root.querySelector<HTMLElement>('[role="radio"][data-color="009300"]')!;
  sw.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
  sw.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true }));
  expect(area.dataset.color).toBe('009300');
  colorBtn.dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true }));
  expect(root.querySelectorAll('[role="radio"]')).toHaveLength(0);
});
it('색 상자가 열린 채 어두운 바깥을 누르면 상자만 닫히고, 한 번 더 누르면 (고친 것이 없으므로) 편집 화면이 닫힌다', () => {
  const { root, onCancel } = mount({ text: 'a', color: '' });
  root.querySelector<HTMLElement>('button.tool.color')!.click();
  const scrim = root.querySelector<HTMLElement>('.scrim')!;
  const tap = (el: HTMLElement) => {
    el.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    el.click();
  };
  tap(scrim);
  expect(root.querySelectorAll('[role="radio"]')).toHaveLength(0);
  expect(onCancel).not.toHaveBeenCalled();
  tap(scrim);
  expect(onCancel).toHaveBeenCalledTimes(1);
});
it('색 상자가 열린 채 다른 도구 단추를 누르면 그 누르기는 상자만 닫는다', () => {
  const { root, area } = mount({ text: 'a', color: '' });
  area.setSelectionRange(0, 0);
  root.querySelector<HTMLElement>('button.tool.color')!.click();
  const done = root.querySelector<HTMLElement>('button.tool.done')!;
  done.dispatchEvent(new Event('pointerdown', { bubbles: true }));
  done.click();
  expect([root.querySelectorAll('[role="radio"]').length, area.value]).toEqual([0, 'a']);
  done.dispatchEvent(new Event('pointerdown', { bubbles: true }));
  done.click();
  expect(area.value).toBe('[+]a');
});
it('close는 끌어 닫기처럼 고친 것이 있으면 저장하고 없으면 취소한다', () => {
  const untouched = document.createElement('div');
  document.body.append(untouched);
  const a = { onSave: vi.fn(), onCancel: vi.fn() };
  mountEditor(untouched, { dateKey: '2026-11-13', value: { text: 'a', color: '' }, ...a }).close();
  expect([a.onSave.mock.calls.length, a.onCancel.mock.calls.length]).toEqual([0, 1]);
  const typed = document.createElement('div');
  document.body.append(typed);
  const b = { onSave: vi.fn(), onCancel: vi.fn() };
  const handle = mountEditor(typed, { dateKey: '2026-11-13', value: { text: 'a', color: '' }, ...b });
  typed.querySelector('textarea')!.value = 'a\nb  ';
  handle.close();
  handle.close(); // 한 번만 전달된다
  expect(b.onSave.mock.calls).toEqual([[{ text: 'a\nb', color: '' }]]);
  expect(b.onCancel).not.toHaveBeenCalled();
});
it('eventSheetOpen은 알림·카운트다운 시트가 열려 있는 동안만 참이다', () => {
  const root = document.createElement('div');
  document.body.append(root);
  const handle = mountEditor(root, { dateKey: '2026-11-13', value: { text: '', color: '' }, events: eventsProp(), onSave: vi.fn(), onCancel: vi.fn() });
  expect(handle.eventSheetOpen()).toBe(false);
  root.querySelector<HTMLElement>('button.tool.alarm')!.click();
  expect(handle.eventSheetOpen()).toBe(true);
  [...root.querySelectorAll<HTMLElement>('.event-sheet button')].find((b) => b.textContent === '취소')!.click();
  expect(handle.eventSheetOpen()).toBe(false);
  handle.destroy();
});
it('아이폰의 지금 예약은 저장한 뒤 events.flush로 서버가 받기를 기다린다', async () => {
  const ev = { ...eventsProp(), iosHint: true, flush: vi.fn(() => new Promise<void>(() => {})) };
  const root = document.createElement('div');
  document.body.append(root);
  const handle = mountEditor(root, { dateKey: '2026-11-13', value: { text: '병원', color: '' }, events: ev, onSave: vi.fn(), onCancel: vi.fn() });
  root.querySelector<HTMLElement>('button.tool.alarm')!.click();
  root.querySelector<HTMLTextAreaElement>('.event-sheet textarea.ev-text')!.value = '병원';
  root.querySelector<HTMLElement>('.event-sheet .ev-schedule')!.click();
  expect(ev.save).toHaveBeenCalledTimes(1);
  expect(ev.save.mock.calls[0][1]).toMatchObject({ type: 'alarm', text: '병원' });
  await vi.waitFor(() => expect(ev.flush).toHaveBeenCalledTimes(1));
  expect(ev.save.mock.invocationCallOrder[0]).toBeLessThan(ev.flush.mock.invocationCallOrder[0]);
  expect(root.querySelector<HTMLButtonElement>('.event-sheet .ev-schedule')!.disabled).toBe(true); // 기다리는 중
  handle.destroy(); // 닫히면 기다리던 것이 끝나도 링크를 만들지 않는다
});
it('바깥을 눌러 색 상자를 닫을 때는 초점을 배경 단추로 옮기지 않는다', () => {
  const { root, area } = mount({ text: 'a', color: '' });
  root.querySelector<HTMLElement>('button.tool.color')!.click();
  area.focus();
  document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
  expect(root.querySelectorAll('[role="radio"]')).toHaveLength(0);
  expect(document.activeElement).toBe(area);
});

/** 화면이 가려지거나 다시 보이는 것을 흉내 낸다. */
function setVisibility(state: 'hidden' | 'visible'): void {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
}

describe('화면이 가려질 때 저장해 두기(onKeep)', () => {
  afterEach(() => setVisibility('visible'));

  it('고친 것이 있으면 지금 값을 넘기고 편집 화면은 그대로 둔다. 같은 값으로 다시 가려지면 넘기지 않는다', () => {
    const onKeep = vi.fn();
    const { root, area, pick, onSave, onCancel } = mount({ text: '회의', color: '' }, { onKeep });
    setVisibility('hidden');
    expect(onKeep).not.toHaveBeenCalled(); // 고친 것이 없다
    setVisibility('visible');
    area.value = '회의\n병원  ';
    pick('F12424');
    setVisibility('hidden');
    expect(onKeep.mock.calls).toEqual([[{ text: '회의\n병원', color: 'F12424' }]]);
    expect([onSave.mock.calls.length, onCancel.mock.calls.length, !!root.querySelector('.sheet')]).toEqual([0, 0, true]);
    setVisibility('visible');
    setVisibility('hidden');
    expect(onKeep).toHaveBeenCalledTimes(1);
    // 더 고치면 다시 넘긴다.
    setVisibility('visible');
    area.value = '회의';
    setVisibility('hidden');
    expect(onKeep.mock.calls[1]).toEqual([{ text: '회의', color: 'F12424' }]);
  });

  it('고친 것이 없으면, 저장된 글이 다듬어지지 않은 것이어도 넘기지 않는다', () => {
    const onKeep = vi.fn();
    mount({ text: '끝에 빈칸  ', color: '' }, { onKeep });
    setVisibility('hidden');
    expect(onKeep).not.toHaveBeenCalled();
  });

  it('다시 보일 때는 넘기지 않는다', () => {
    const onKeep = vi.fn();
    const { area } = mount({ text: '', color: '' }, { onKeep });
    area.value = '적는 중';
    setVisibility('visible');
    expect(onKeep).not.toHaveBeenCalled();
  });

  it('저장해 둔 뒤 취소하면 처음 값을 다시 넘겨 되돌리고 닫는다', () => {
    const onKeep = vi.fn();
    const { area, button, onSave, onCancel } = mount({ text: '회의', color: '' }, { onKeep });
    area.value = '회의\n병원';
    setVisibility('hidden');
    setVisibility('visible');
    button('취소').click();
    expect(onKeep.mock.calls).toEqual([[{ text: '회의\n병원', color: '' }], [{ text: '회의', color: '' }]]);
    expect([onSave.mock.calls.length, onCancel.mock.calls.length]).toEqual([0, 1]);
  });

  it('저장해 둔 것이 없으면 취소는 되돌리지 않는다', () => {
    const onKeep = vi.fn();
    const { area, button, onCancel } = mount({ text: '회의', color: '' }, { onKeep });
    area.value = '회의\n병원';
    button('취소').click();
    expect([onKeep.mock.calls.length, onCancel.mock.calls.length]).toEqual([0, 1]);
  });

  it('저장해 둔 뒤 저장을 누르면 지금 값을 저장으로 넘긴다(되돌리지 않는다)', () => {
    const onKeep = vi.fn();
    const { area, button, onSave } = mount({ text: '회의', color: '' }, { onKeep });
    area.value = '회의\n병원';
    setVisibility('hidden');
    setVisibility('visible');
    area.value = '회의\n병원\n약국';
    button('저장').click();
    expect(onKeep).toHaveBeenCalledTimes(1);
    expect(onSave.mock.calls).toEqual([[{ text: '회의\n병원\n약국', color: '' }]]);
  });

  it('닫힌 뒤와 치운 뒤에는 넘기지 않는다', () => {
    const onKeep = vi.fn();
    const closed = mount({ text: '', color: '' }, { onKeep });
    closed.area.value = '가';
    closed.button('저장').click();
    setVisibility('hidden');
    expect(onKeep).not.toHaveBeenCalled();
    setVisibility('visible');

    const root = document.createElement('div');
    document.body.append(root);
    const handle = mountEditor(root, { dateKey: '2026-11-13', value: { text: '', color: '' }, onSave: vi.fn(), onCancel: vi.fn(), onKeep });
    root.querySelector<HTMLTextAreaElement>('textarea')!.value = '나';
    handle.destroy();
    setVisibility('hidden');
    expect(onKeep).not.toHaveBeenCalled();
  });

  it('onKeep이 없으면 가려져도 아무 일도 없다', () => {
    const { area, onSave, onCancel } = mount({ text: '', color: '' });
    area.value = '가';
    setVisibility('hidden');
    expect([onSave.mock.calls.length, onCancel.mock.calls.length]).toEqual([0, 0]);
  });
});

it('폰에서도 열면 메모 칸의 글 끝에 커서가 간다(2026-11-18 사용자). 닫으면 글자판을 띄우던 숨은 칸으로는 초점을 돌려주지 않는다', () => {
  vi.stubGlobal('innerWidth', 390);
  try {
    const proxy = document.createElement('input');
    proxy.className = KEYBOARD_PROXY_CLASS;
    document.body.append(proxy);
    proxy.focus();
    const { area, button } = mount({ text: '첫 줄\n둘째 줄', color: '' });
    expect(document.activeElement).toBe(area);
    expect([area.selectionStart, area.selectionEnd]).toEqual([area.value.length, area.value.length]);
    button('취소').click();
    expect(document.activeElement).not.toBe(proxy);
    proxy.remove();
  } finally {
    vi.unstubAllGlobals();
  }
});

describe('폰: 글자판의 완료', () => {
  const blurTo = (area: HTMLTextAreaElement, to: Element | null) => {
    area.dispatchEvent(new FocusEvent('blur', { relatedTarget: to }));
    if (to instanceof HTMLElement) to.focus();
    else (document.activeElement as HTMLElement | null)?.blur();
  };
  const phone = () => {
    vi.useFakeTimers();
    vi.stubGlobal('innerWidth', 390);
  };
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('메모 칸이 초점을 어디로도 옮기지 않고 놓으면(글자판의 완료) 고친 것을 저장하고 닫는다', () => {
    phone();
    const { area, onSave, onCancel } = mount({ text: '가', color: '' });
    area.value = '가\n나';
    blurTo(area, null);
    expect(onSave).not.toHaveBeenCalled();
    vi.advanceTimersByTime(KEYBOARD_DONE_MS);
    expect(onSave).toHaveBeenCalledWith({ text: '가\n나', color: '' });
    expect(onCancel).not.toHaveBeenCalled();
  });
  it('고친 것이 없으면 그냥 닫는다', () => {
    phone();
    const { area, onSave, onCancel } = mount({ text: '가', color: '' });
    blurTo(area, null);
    vi.advanceTimersByTime(KEYBOARD_DONE_MS);
    expect([onSave.mock.calls.length, onCancel.mock.calls.length]).toEqual([0, 1]);
  });
  it('그 사이 취소를 누르면 취소다. 초점이 다른 곳(시트, 단추)으로 가거나 글 칸으로 돌아오면 닫지 않는다', () => {
    phone();
    const a = mount({ text: '가', color: '' });
    a.area.value = '바꿈';
    blurTo(a.area, null);
    a.button('취소').click();
    vi.advanceTimersByTime(KEYBOARD_DONE_MS);
    expect([a.onSave.mock.calls.length, a.onCancel.mock.calls.length]).toEqual([0, 1]);

    const b = mount({ text: '가', color: '' });
    b.area.value = '바꿈';
    blurTo(b.area, b.root.querySelector('.sheet'));
    vi.advanceTimersByTime(KEYBOARD_DONE_MS);
    blurTo(b.area, null);
    b.area.focus(); // 완료 도구처럼 곧바로 다시 초점을 준다
    vi.advanceTimersByTime(KEYBOARD_DONE_MS);
    expect([b.onSave.mock.calls.length, b.onCancel.mock.calls.length]).toEqual([0, 0]);
  });
  it('앱을 나가며 초점을 잃은 것이면 닫지 않는다. 넓은 화면과 PC 앱도 닫지 않는다', () => {
    phone();
    const a = mount({ text: '가', color: '' });
    blurTo(a.area, null);
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    vi.advanceTimersByTime(KEYBOARD_DONE_MS);
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    expect(a.onCancel).not.toHaveBeenCalled();

    vi.stubGlobal('innerWidth', 1024);
    const b = mount({ text: '가', color: '' });
    blurTo(b.area, null);
    vi.advanceTimersByTime(KEYBOARD_DONE_MS);
    expect(b.onCancel).not.toHaveBeenCalled();
  });
});

describe('PC 앱의 쪽지 모양(누른 칸 위에 뜬다)', () => {
  it('칸의 가운데에 칸 폭으로 놓고, 작은 칸이면 최소 크기, 창 밖으로 나가지 않는다', () => {
    const view = { width: 1200, height: 900 };
    expect(popRect({ left: 165, top: 108, width: 173, height: 184 }, view)).toEqual({ left: 152, top: 70, width: 200, height: 260 });
    expect(popRect({ left: 400, top: 300, width: 240, height: 200 }, view)).toEqual({ left: 400, top: 264, width: 240, height: 272 });
    // 오른쪽 아래 끝 칸: 창 안으로 밀어 넣는다. 왼쪽 위 끝 칸: 가장자리에 8px 남긴다.
    expect(popRect({ left: 1100, top: 820, width: 100, height: 80 }, view)).toEqual({ left: 992, top: 632, width: 200, height: 260 });
    expect(popRect({ left: 0, top: 0, width: 100, height: 80 }, view)).toEqual({ left: 8, top: 8, width: 200, height: 260 });
    // 창이 더 작으면 창에 맞춘다.
    expect(popRect({ left: 0, top: 0, width: 300, height: 300 }, { width: 250, height: 200 })).toEqual({ left: 8, top: 8, width: 234, height: 184 });
  });
  it('제목은 큰 날짜 숫자와 월·요일, 저장은 체크 단추, 취소 단추는 숨고 Esc로 취소한다. 덮개는 투명하다', () => {
    const root = document.createElement('div');
    document.body.append(root);
    const onSave = vi.fn();
    const onCancel = vi.fn();
    mountEditor(root, { dateKey: '2026-11-10', value: { text: 'a', color: 'F12424' }, note: { lunar: '음 10.1', holiday: '' }, onSave, onCancel }, { anchor: { left: 165, top: 108, width: 173, height: 184 } });
    const sheet = root.querySelector<HTMLElement>('.sheet')!;
    expect([sheet.classList.contains('memo-pop'), root.querySelector('.scrim')!.classList.contains('clear')]).toEqual([true, true]);
    expect([sheet.style.left, sheet.style.top, sheet.style.width, sheet.style.height]).toEqual(['152px', '70px', '200px', '260px']);
    const h3 = sheet.querySelector('h3')!;
    expect([h3.querySelector('.pop-day')!.textContent, h3.querySelector('.pop-when')!.textContent, h3.getAttribute('aria-label')]).toEqual(['10', '11월 화요일', '2026년 11월 10일 화요일']);
    expect([sheet.querySelector<HTMLElement>('.sheet-note')!.hidden, sheet.querySelector('.sheet-note')!.textContent]).toEqual([false, '음 10.1']);
    expect(sheet.style.getPropertyValue('--day-color')).toBe('#F12424');
    const cancelBtn = sheet.querySelector<HTMLButtonElement>('.textbtn.start')!;
    const saveBtn = sheet.querySelector<HTMLButtonElement>('.textbtn.end')!;
    expect([cancelBtn.hidden, saveBtn.getAttribute('aria-label'), saveBtn.querySelector('svg') !== null]).toEqual([true, '저장', true]);
    expect(sheet.querySelector<HTMLButtonElement>('.tool.color')!.getAttribute('aria-label')).toBe('배경');
    sheet.querySelector('textarea')!.value = 'a\nb';
    saveBtn.click();
    expect(onSave).toHaveBeenCalledWith({ text: 'a\nb', color: 'F12424' });

    const root2 = document.createElement('div');
    document.body.append(root2);
    const onCancel2 = vi.fn();
    mountEditor(root2, { dateKey: '2026-11-10', value: { text: 'a', color: '' }, onSave: vi.fn(), onCancel: onCancel2 }, { anchor: { left: 0, top: 0, width: 100, height: 100 } });
    root2.querySelector<HTMLElement>('.sheet')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(onCancel2).toHaveBeenCalled();
  });
  it('배경 상자가 떠 있을 때 쪽지 바깥을 한 번 누르면 상자와 편집 화면이 같이 닫힌다 (2026-12-03)', () => {
    document.documentElement.classList.add('desk');
    const root = document.createElement('div');
    document.body.append(root);
    const onSave = vi.fn();
    const onCancel = vi.fn();
    mountEditor(root, { dateKey: '2026-11-10', value: { text: 'a', color: '' }, onSave, onCancel }, { anchor: { left: 165, top: 108, width: 173, height: 184 } });
    const sheet = root.querySelector<HTMLElement>('.sheet')!;
    const scrim = root.querySelector<HTMLElement>('.scrim')!;
    sheet.querySelector('textarea')!.value = 'a\nb';
    // 쪽지 안(메모 칸)을 누르면 상자만 닫힌다
    sheet.querySelector<HTMLElement>('button.tool.color')!.click();
    expect(sheet.querySelector('.palette')).not.toBeNull();
    const area = sheet.querySelector('textarea')!;
    area.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    area.click();
    expect([sheet.querySelector('.palette'), onSave.mock.calls.length]).toEqual([null, 0]);
    // 쪽지 바깥(덮개)을 누르면 상자를 닫고 그 누르기로 저장하고 닫는다
    sheet.querySelector<HTMLElement>('button.tool.color')!.click();
    expect(sheet.querySelector('.palette')).not.toBeNull();
    scrim.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    scrim.click();
    expect(sheet.querySelector('.palette')).toBeNull();
    expect(onSave).toHaveBeenCalledWith({ text: 'a\nb', color: '' });
  });
  it('자리를 주지 않으면(웹, 폰) 전과 같다', () => {
    const { root } = mount({ text: 'a', color: '' });
    const sheet = root.querySelector<HTMLElement>('.sheet')!;
    expect([sheet.classList.contains('memo-pop'), sheet.querySelector<HTMLElement>('.textbtn.start')!.hidden, sheet.querySelector('h3')!.textContent]).toEqual([false, false, '11월 13일 금요일']);
  });
});

describe('편집 화면의 줄 머리(설정의 줄 머리)', () => {
  it('열면 줄마다 머리가 보이고, 저장하는 글에는 없다. 고치지 않았으면 고친 것이 아니다', () => {
    const { area, root, onSave, onCancel } = mount({ text: '회의\n운동', color: '' }, { heads: 'number' });
    expect(area.value).toBe('1. 회의\n2. 운동');
    root.querySelector<HTMLElement>('.scrim')!.click(); // 웹 모양: 고친 것이 없을 때만 닫힌다
    expect(onCancel).toHaveBeenCalled();
    const b = mount({ text: '', color: '' }, { heads: 'dot' });
    expect(b.area.value).toBe('• ');
    b.area.value = '• 장보기';
    b.button('저장').click();
    expect(b.onSave).toHaveBeenCalledWith({ text: '장보기', color: '' });
    expect(onSave).not.toHaveBeenCalled();
  });
  it('Enter로 생긴 새 줄에 머리를 붙이고 번호를 다시 매긴다', () => {
    const { area } = mount({ text: 'a\nb', color: '' }, { heads: 'number' });
    // "1. a" 끝에서 Enter: 브라우저가 줄을 넣은 뒤 input이 온다.
    area.value = '1. a\n\n2. b';
    area.setSelectionRange(5, 5);
    area.dispatchEvent(new InputEvent('input', { inputType: 'insertLineBreak' }));
    expect([area.value, area.selectionStart]).toEqual(['1. a\n2. \n3. b', 8]);
    // 바로 Backspace 한 번: 머리가 통째로 지워지고 아래 번호가 다시 매겨진다.
    const back = new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true });
    area.dispatchEvent(back);
    expect([back.defaultPrevented, area.value, area.selectionStart]).toEqual([true, '1. a\n\n2. b', 5]);
  });
  it('폰: 조합 중이라고 온 줄바꿈에도 머리를 붙이고, 키 없이 오는 지우기(beforeinput)로도 머리를 지운다', () => {
    const { area } = mount({ text: 'a', color: '' }, { heads: 'dot' });
    area.value = '• a\n';
    area.setSelectionRange(4, 4);
    area.dispatchEvent(new InputEvent('input', { inputType: 'insertLineBreak', isComposing: true }));
    expect([area.value, area.selectionStart]).toEqual(['• a\n• ', 6]);
    const del = new InputEvent('beforeinput', { inputType: 'deleteContentBackward', cancelable: true });
    area.dispatchEvent(del);
    expect([del.defaultPrevented, area.value, area.selectionStart]).toEqual([true, '• a\n', 4]);
    // 머리 뒤가 아니면 막지 않는다.
    const plain = new InputEvent('beforeinput', { inputType: 'deleteContentBackward', cancelable: true });
    area.setSelectionRange(3, 3);
    area.dispatchEvent(plain);
    expect(plain.defaultPrevented).toBe(false);
  });
});
