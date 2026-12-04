import { describe, expect, it } from 'vitest';
import type { EventRecord } from './events';
import { markParts, queryTerms, searchMemos } from './search';

const alarm = (date: string, text: string): EventRecord => ({
  type: 'alarm', date, text, done: false, repeat: { freq: 'none' }, time: '09:00', advance: [0], editedAt: 1, editedBy: 'test',
});

describe('메모 검색', () => {
  const days: [string, string][] = [
    ['2026-11-20', '치과 예약\n[+]우유 사기\n회의'],
    ['2025-03-02', 'Dentist 확인'],
    ['2026-12-01', '회의 자료\n치과'],
    ['2026-12-02', ''],
  ];

  it('빈 검색어면 아무것도 찾지 않는다', () => {
    expect(searchMemos(days, [], '   ')).toEqual({ hits: [], total: 0 });
  });

  it('낱말이 든 줄만 보이고, 최근 날짜부터 놓는다. 완료 표시는 떼고 done으로 준다', () => {
    const r = searchMemos(days, [], '치과');
    expect(r.total).toBe(2);
    expect(r.hits).toEqual([
      { dateKey: '2026-12-01', lines: [{ text: '치과', done: false }] },
      { dateKey: '2026-11-20', lines: [{ text: '치과 예약', done: false }] },
    ]);
    expect(searchMemos(days, [], '우유').hits[0].lines).toEqual([{ text: '우유 사기', done: true }]);
  });

  it('대소문자를 가리지 않고, 낱말이 여럿이면 그날 메모에 모두 있어야 한다(줄은 달라도 된다)', () => {
    expect(searchMemos(days, [], 'dentist').hits.map((h) => h.dateKey)).toEqual(['2025-03-02']);
    const both = searchMemos(days, [], '치과 회의');
    expect(both.hits.map((h) => h.dateKey)).toEqual(['2026-12-01', '2026-11-20']);
    expect(both.hits[1].lines.map((l) => l.text)).toEqual(['치과 예약', '회의']);
    expect(searchMemos(days, [], '치과 우체국').total).toBe(0);
  });

  it('한글 조합 꼴이 달라도(NFD) 찾는다', () => {
    expect(searchMemos([['2026-01-01', '치과'.normalize('NFD')]], [], '치과').total).toBe(1);
  });

  it('알림과 카운트다운의 글도 찾고, 같은 날의 메모와 한 줄로 묶는다', () => {
    const r = searchMemos(days, [alarm('2026-11-20', '치과 가기'), alarm('2027-01-05', '병원')], '치과');
    expect(r.hits[1]).toEqual({
      dateKey: '2026-11-20',
      lines: [{ text: '치과 예약', done: false }, { text: '치과 가기', done: false, ev: 'alarm' }],
    });
  });

  it('limit개까지 주고 total은 모두의 수다', () => {
    const many: [string, string][] = Array.from({ length: 5 }, (_, i) => [`2026-01-0${i + 1}`, '메모']);
    const r = searchMemos(many, [], '메모', 2);
    expect(r.total).toBe(5);
    expect(r.hits.map((h) => h.dateKey)).toEqual(['2026-01-05', '2026-01-04']);
  });
});

describe('찾은 낱말 칠하기', () => {
  it('든 조각과 아닌 조각으로 나누고, 겹치거나 이어진 낱말은 합친다', () => {
    expect(markParts('치과 예약 치과', queryTerms('치과'))).toEqual([
      { text: '치과', hit: true },
      { text: ' 예약 ', hit: false },
      { text: '치과', hit: true },
    ]);
    expect(markParts('Dentist', queryTerms('DENT tis'))).toEqual([
      { text: 'Dentis', hit: true },
      { text: 't', hit: false },
    ]);
    expect(markParts('메모', [])).toEqual([{ text: '메모', hit: false }]);
  });
});
