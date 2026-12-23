// DesktopCal 가져오기를 되풀이하는 동안 아이폰에서 고친 것과 섞여도 메모를 잃지 않는지. 자료는 모두 지어낸 것이다.
import { describe, expect, it } from 'vitest';
import type { DayValue } from '../core/types';
import { FakeMonthStore, rec } from '../sync/testing';
import { bgrToRgb, convertRows, decodeContent, type SourceRow } from './convert';
import { checkDeletes, planEdits } from './plan';
import { uploadEdits, verifyAgainstCloud } from './upload';

const row = (day: string, content: string, stime = 100, bgcolor = ''): SourceRow => ({ key: `dkcal_mdays_${day}`, content, bgcolor, stime });

/** 가져오기 한 번: 바꾸기 → 계획 → 올리기 → 상태 적기(cli와 같은 차례). */
function importer(store: FakeMonthStore) {
  let state: Record<string, DayValue> | null = null;
  return async (rows: SourceRow[], now = 1_000_000) => {
    const { days } = convertRows(rows);
    const edits = planEdits(days, state, now);
    const next: Record<string, DayValue> = { ...(state ?? {}) };
    await uploadEdits(store, edits, (monthId, done) => {
      for (const e of done) {
        if (e.next.text === '' && e.next.color === '') delete next[`${monthId}-${e.day}`];
        else next[`${monthId}-${e.day}`] = e.next;
      }
    });
    state = next;
    return { edits, days };
  };
}
const text = (store: FakeMonthStore, monthId: string, day: string) => store.docs.get(monthId)?.days[day]?.text;

describe('되풀이하는 가져오기', () => {
  it('바뀐 것이 없으면 두 번째부터는 아무것도 올리지 않고, 대조가 모두 같다', async () => {
    const store = new FakeMonthStore();
    const run = importer(store);
    const rows = [row('20260228', '월말'), row('20280229', '윤일', 100, 'ff'), row('20261231', '송년'), row('20270101', '', 100, '009300')];
    const { days } = await run(rows);
    expect((await run(rows)).edits).toEqual([]);
    const cloud = { getMonth: async (id: string) => store.docs.get(id) ?? null };
    expect(await verifyAgainstCloud(cloud, days)).toMatchObject({ source: 4, same: 4, different: 0, missing: 0 });
  });

  it('PC와 아이폰이 같은 날에 저마다 더한 줄이 둘 다 남고, 다음 회차에 되돌아가지 않는다', async () => {
    const store = new FakeMonthStore();
    const run = importer(store);
    await run([row('20261224', 'A')]);
    store.docs.get('2026-12')!.days['24'] = rec('A\n폰', '', 500_000);
    await run([row('20261224', 'A\r\nPC', 600)]);
    const both = text(store, '2026-12', '24')!.split('\n').sort();
    expect(both).toEqual(['A', 'PC', '폰'].sort());
    await run([row('20261224', 'A\r\nPC', 600)]);
    expect(text(store, '2026-12', '24')!.split('\n').sort()).toEqual(both);
  });

  it('PC에서 지운 날은 지워지되, 아이폰에서 더한 줄은 남는다', async () => {
    const store = new FakeMonthStore();
    const run = importer(store);
    await run([row('20261224', 'A'), row('20261225', 'B')]);
    store.docs.get('2026-12')!.days['25'] = rec('B\n폰', '', 500_000);
    await run([]);
    expect(store.docs.get('2026-12')!.days['24']).toBeUndefined();
    expect(text(store, '2026-12', '25')).toBe('폰');
  });

  it('처음 가져올 때 아이폰의 글이 더 새것이면 그대로 두고, 그 뒤 PC에서 고치면 합친다', async () => {
    const store = new FakeMonthStore({ '2026-12': { days: { '24': rec('폰', '', 500_000) } } });
    const run = importer(store);
    await run([row('20261224', 'PC', 100)]);
    expect(text(store, '2026-12', '24')).toBe('폰');
    await run([row('20261224', 'PC\r\n더함', 900)]);
    expect(text(store, '2026-12', '24')!.split('\n').sort()).toEqual(['PC', '더함', '폰'].sort());
  });

  it('한 달이 실패하면 멈추고, 다시 하면 남은 것만 올라간다', async () => {
    const store = new FakeMonthStore();
    const run = importer(store);
    store.failMonths.add('2027-01');
    const rows = [row('20261231', 'A'), row('20270101', 'B')];
    await expect(run(rows)).rejects.toBeDefined();
    store.failMonths.clear();
    await run(rows);
    expect([text(store, '2026-12', '31'), text(store, '2027-01', '01')]).toEqual(['A', 'B']);
  });
});

it('빈 파일을 읽었을 때(모든 날이 사라짐) 3일 이상이면 늘 막는다', () => {
  for (let n = 1; n <= 40; n += 1) {
    const state = Object.fromEntries(Array.from({ length: n }, (_, i) => [`2026-${String(1 + Math.floor(i / 28)).padStart(2, '0')}-${String(1 + (i % 28)).padStart(2, '0')}`, { text: 'x', color: '' }]));
    expect([n, checkDeletes(planEdits(new Map(), state, 1), state).blocked]).toEqual([n, n >= 3]);
  }
});

describe('DesktopCal의 글', () => {
  it('색은 두 번 뒤집으면 제자리다. 앞의 0이 빠져 있어도 같다', () => {
    for (const rgb of ['F12424', '009300', '4A0081', 'FF0000', '000001', '010000']) {
      const stored = bgrToRgb(rgb)!;
      expect(bgrToRgb(stored)).toBe(rgb);
      expect(bgrToRgb(stored.replace(/^0+(?=.)/, '').toLowerCase())).toBe(rgb);
    }
  });

  it('되돌린 글에 다시 되돌릴 것이 있어도 한 번만 한다(적은 그대로 보인다)', () => {
    expect(decodeContent('&amp;lt; &lt;b&gt;').text).toBe('&amp;lt; <b>');
    expect(decodeContent('&lt;font color=red&gt;글&lt;/font&gt;')).toEqual({ text: '<font color=red>글</font>', fontTags: 0 });
    expect(decodeContent('<FONT color="#ff0000">빨강</FONT> 보통')).toEqual({ text: '빨강 보통', fontTags: 1 });
  });
});
