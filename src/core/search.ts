import type { EventRecord } from './events';
import { parseLine, splitLines } from './text';

// 메모 검색(2026-12-04 사용자: "pc버전에서는 동기화 왼쪽에, 모바일은 알아서 적절히 조회하는거 만들어. 돋보기 모양").
// DOM도 Firebase도 모른다. 날짜별 메모 글과 알림·카운트다운에서 찾는다.

export type SearchLine = { text: string; done: boolean; ev?: 'alarm' | 'countdown' };
export type SearchHit = { dateKey: string; lines: SearchLine[] };
export type SearchResult = { hits: SearchHit[]; total: number };

/** 대소문자와 한글 조합 꼴(NFC/NFD)을 가리지 않게 맞춘다. */
export const foldText = (s: string): string => s.normalize('NFC').toLowerCase();

/** 빈칸으로 나눈 낱말들. 모두 들어 있어야 찾은 것으로 본다. */
export const queryTerms = (query: string): string[] => foldText(query).split(/\s+/).filter((t) => t !== '');

/**
 * days: [날짜 키(YYYY-MM-DD), 메모 글]. 한 날의 메모(또는 알림 하나) 안에 낱말이 모두 있으면 그날을 찾은 것으로 보고,
 * 보여 줄 줄은 낱말이 하나라도 든 줄이다. 최근 날짜부터, limit개까지 돌려주고 total은 모두의 수다.
 */
export function searchMemos(
  days: Iterable<readonly [string, string]>,
  events: Iterable<EventRecord>,
  query: string,
  limit = 100,
): SearchResult {
  const terms = queryTerms(query);
  if (terms.length === 0) return { hits: [], total: 0 };
  const has = (s: string): boolean => terms.some((t) => s.includes(t));
  const all = (s: string): boolean => terms.every((t) => s.includes(t));
  const byDate = new Map<string, SearchLine[]>();
  const add = (dateKey: string, lines: SearchLine[]): void => {
    const list = byDate.get(dateKey);
    if (list) list.push(...lines);
    else byDate.set(dateKey, lines);
  };
  for (const [dateKey, text] of days) {
    if (text === '' || !all(foldText(text))) continue;
    const lines = splitLines(text)
      .filter((l) => l.trim() !== '')
      .map(parseLine)
      .filter((l) => has(foldText(l.text)));
    // 낱말이 줄을 건너 나뉘어 있으면 줄마다는 안 든다. 그때는 첫 줄을 보인다.
    add(dateKey, lines.length > 0 ? lines : [parseLine(splitLines(text).find((l) => l.trim() !== '') ?? '')]);
  }
  for (const ev of events) {
    if (!all(foldText(ev.text))) continue;
    add(ev.date, [{ text: ev.text, done: ev.done, ev: ev.type }]);
  }
  const hits = [...byDate.entries()]
    .sort(([a], [b]) => (a < b ? 1 : a > b ? -1 : 0))
    .map(([dateKey, lines]) => ({ dateKey, lines }));
  return { hits: hits.slice(0, limit), total: hits.length };
}

/** 글을 낱말이 든 조각과 아닌 조각으로 나눈다(화면이 든 조각을 칠한다). 겹치는 낱말은 합친다. */
export function markParts(text: string, terms: string[]): { text: string; hit: boolean }[] {
  if (terms.length === 0 || text === '') return [{ text, hit: false }];
  // 대소문자만 맞추면 글자 수가 그대로인 경우에만 자리를 그대로 쓴다(드물게 달라지면 칠하지 않는다).
  const folded = text.toLowerCase();
  if (folded.length !== text.length) return [{ text, hit: false }];
  const marks = new Array<boolean>(text.length).fill(false);
  for (const t of terms) {
    const term = t.normalize('NFC');
    if (term === '') continue;
    for (let i = folded.indexOf(term); i !== -1; i = folded.indexOf(term, i + 1)) marks.fill(true, i, i + term.length);
  }
  const parts: { text: string; hit: boolean }[] = [];
  for (let i = 0; i < text.length; i++) {
    const last = parts.at(-1);
    if (last && last.hit === marks[i]) last.text += text[i];
    else parts.push({ text: text[i], hit: marks[i] });
  }
  return parts;
}
