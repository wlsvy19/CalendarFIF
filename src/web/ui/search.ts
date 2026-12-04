import type { EventRecord } from '../../core/events';
import { markParts, queryTerms, searchMemos, type SearchHit } from '../../core/search';
import { openSheet } from './sheet';

/**
 * 메모 검색 시트(2026-12-04 사용자: "pc버전에서는 동기화 왼쪽에, 모바일은 알아서 적절히 조회하는거 만들어. 돋보기 모양").
 * 치는 대로 찾고(잠깐 쉬었다가), 찾은 날을 최근 것부터 줄로 보인다. 줄을 누르면 onPick으로 그 날짜를 연다.
 * 모든 달의 메모는 load()가 받아 온다. 받는 동안과 받지 못했을 때는 지금 가진 달(days())에서 찾고 그렇다고 적는다.
 */
export type SearchProps = {
  /** 지금 가진 날짜별 메모 [날짜 키, 글]. 부를 때마다 새로 읽는다(받는 중에 늘어난다). */
  days(): Iterable<readonly [string, string]>;
  events(): Iterable<EventRecord>;
  /** 모든 달을 받는다. 끝나면 true, 못 받으면 false. */
  load(): Promise<boolean>;
  today(): string;
  onPick(dateKey: string): void;
  onClose(): void;
  /** PC 앱에서만 준다: 시트를 제목 줄로 끌어 옮기게 한다. */
  attachDrag?: (sheet: HTMLElement, handle: HTMLElement) => { destroy(): void };
};

const LIMIT = 100;
const WAIT_MS = 150;
const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
const BELL =
  '<svg class="search-ev" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"></path><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"></path></svg>';
const HOURGLASS =
  '<svg class="search-ev" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 2h12M6 22h12M7 2v4a5 5 0 0 0 10 0V2M7 22v-4a5 5 0 0 1 10 0v4"></path></svg>';

/** "2026년 11월 20일 (금)". 올해면 년도를 뺀다. */
export function hitDateLabel(dateKey: string, today: string): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dow = WEEKDAYS[new Date(y, m - 1, d).getDay()];
  const year = dateKey.slice(0, 4) === today.slice(0, 4) ? '' : `${y}년 `;
  return `${year}${m}월 ${d}일 (${dow})`;
}

export function mountSearch(root: HTMLElement, props: SearchProps): { destroy(): void } {
  const opened = openSheet(root, { className: 'search', titleId: 'searchTitle', title: '검색', onClose: props.onClose });
  const sheet = opened.sheet;
  sheet.insertAdjacentHTML(
    'beforeend',
    `
    <div class="search-field">
      <input type="search" class="search-input" placeholder="메모 검색" aria-label="메모 검색" autocomplete="off" autocapitalize="none" spellcheck="false" enterkeyhint="search">
    </div>
    <p class="search-status" role="status" aria-live="polite"></p>
    <ul class="search-list" aria-label="찾은 날짜"></ul>`,
  );
  const input = sheet.querySelector<HTMLInputElement>('.search-input')!;
  const statusEl = sheet.querySelector<HTMLElement>('.search-status')!;
  const list = sheet.querySelector<HTMLUListElement>('.search-list')!;
  const drag = props.attachDrag?.(sheet, sheet.querySelector<HTMLElement>('.sheet-bar')!);

  let loading: 'busy' | 'done' | 'failed' = 'busy';
  let alive = true;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const lineEl = (line: SearchHit['lines'][number], terms: string[]): HTMLElement => {
    const p = document.createElement('span');
    p.className = line.done ? 'search-line done' : 'search-line';
    if (line.ev) p.insertAdjacentHTML('afterbegin', line.ev === 'alarm' ? BELL : HOURGLASS);
    for (const part of markParts(line.text, terms)) {
      if (part.hit) {
        const mark = document.createElement('mark');
        mark.textContent = part.text;
        p.append(mark);
      } else p.append(part.text);
    }
    return p;
  };

  function render(): void {
    const query = input.value;
    const terms = queryTerms(query);
    list.replaceChildren();
    if (terms.length === 0) {
      statusEl.textContent = loading === 'busy' ? '메모를 불러오는 중' : loading === 'failed' ? '모든 메모를 불러오지 못했습니다. 받아 둔 달에서만 찾습니다.' : '';
      return;
    }
    const { hits, total } = searchMemos(props.days(), props.events(), query, LIMIT);
    const today = props.today();
    for (const hit of hits) {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'search-hit';
      b.dataset.key = hit.dateKey;
      const date = document.createElement('span');
      date.className = 'search-date';
      date.textContent = hitDateLabel(hit.dateKey, today);
      b.append(date, ...hit.lines.slice(0, 4).map((l) => lineEl(l, terms)));
      if (hit.lines.length > 4) {
        const more = document.createElement('span');
        more.className = 'search-more';
        more.textContent = `외 ${hit.lines.length - 4}줄`;
        b.append(more);
      }
      li.append(b);
      list.append(li);
    }
    const count = total === 0 ? '찾은 메모가 없습니다' : total > hits.length ? `${total}건 중 최근 ${hits.length}건` : `${total}건`;
    const note = loading === 'busy' ? ' · 불러오는 중' : loading === 'failed' ? ' · 받아 둔 달에서만 찾았습니다' : '';
    statusEl.textContent = count + note;
  }

  const later = (): void => {
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      if (alive) render();
    }, WAIT_MS);
  };
  input.addEventListener('input', later);
  // 조합 중(한글)에는 input이 오지만 Enter는 조합을 끝내는 것이다. 조합이 끝난 Enter면 바로 찾는다.
  input.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.isComposing) return;
    e.preventDefault();
    if (timer !== null) clearTimeout(timer);
    timer = null;
    render();
  });
  list.addEventListener('click', (e) => {
    const b = (e.target as Element).closest<HTMLElement>('.search-hit');
    if (b?.dataset.key) props.onPick(b.dataset.key);
  });

  render();
  input.focus({ preventScroll: true });
  void props.load().then(
    (ok) => {
      if (!alive) return;
      loading = ok ? 'done' : 'failed';
      render();
    },
    () => {
      if (!alive) return;
      loading = 'failed';
      render();
    },
  );

  return {
    destroy() {
      if (!alive) return;
      alive = false;
      if (timer !== null) clearTimeout(timer);
      drag?.destroy();
      opened.destroy();
    },
  };
}
