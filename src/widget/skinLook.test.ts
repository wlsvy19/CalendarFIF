import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SKIN_IDS, type SkinId } from '../web/appearance';
import { SKINS } from '../web/skins';
import { SKIN_ART_FILES } from './skinArtFiles';
import { PLAIN, SHAPES, TONES, sceneSkin, widgetSkin } from './skinLook';
import { buildScene, type MonthData } from './scene';
import { widgetSize, type Family } from './sizes';
import { buildTree, type Node, type StackNode, type Tree } from './tree';

const css = readFileSync(join(import.meta.dirname, '..', 'web', 'skins.css'), 'utf8');
const themed = SKIN_IDS.filter((id): id is Exclude<SkinId, 'default'> => id !== 'default');
const shotBlock = (id: string): string => css.match(new RegExp(`\\.skin-shot\\[data-skin="${id}"\\] \\{([^}]*)\\}`))![1];
const toHex = (n: string): string => Number(n).toString(16).padStart(2, '0').toUpperCase();

describe('달력의 CSS와 같은 값', () => {
  it.each(themed)('%s: 모서리와 선', (id) => {
    const block = shotBlock(id);
    const [r, g, b, a] = block.match(/--skin-line: rgba\(([^)]+)\)/)![1].split(',').map((v) => v.trim());
    expect(SHAPES[id]).toEqual({ radius: parseInt(block.match(/--skin-radius: (\d+)px/)![1], 10), line: [`#${toHex(r)}${toHex(g)}${toHex(b)}`, Number(a)] });
  });

  it('바탕, 토요일 색, 고른 배경색을 섞는 정도', () => {
    const of = (block: string) => ({
      base: block.match(/--skin-base: ([^;]+);/)![1].toUpperCase(), sat: block.match(/--skin-sat: ([^;]+);/)![1].toUpperCase(), day: parseInt(block.match(/--skin-day: (\d+)%/)![1], 10) / 100,
    });
    const dark = css.match(/:root:not\(\.desk\)\[data-skin\] \{([^}]*--skin-base[^}]*)\}/)![1];
    const [, which, light] = css.match(/:root:not\(\.desk\):is\(([^{]*)\) \{([^}]*--skin-base[^}]*)\}/)!;
    expect([of(dark), of(light)]).toEqual([TONES.dark, TONES.light]);
    for (const s of SKINS) if (s.colors) expect(which.includes(`"${s.id}"`), s.id).toBe(s.light === true);
  });
});

it('그림이 있는 테마는 크기마다 파일이 하나씩 있고, 적어 둔 해시가 내용과 같다', () => {
  const dir = join(import.meta.dirname, '..', '..', 'public', 'skins');
  const withArt = themed.filter((id) => shotBlock(id).includes('--skin-art:'));
  const names = withArt.flatMap((id) => ['small', 'medium', 'large'].map((f) => `${id}-${f}`)).sort();
  expect(Object.keys(SKIN_ART_FILES).sort()).toEqual(names);
  expect(readdirSync(dir).sort()).toEqual(names.map((n) => `${n}.jpg`).sort());
  for (const [name, hash] of Object.entries(SKIN_ART_FILES)) {
    const file = join(dir, `${name}.jpg`);
    expect(existsSync(file) && createHash('sha256').update(readFileSync(file)).digest('hex').slice(0, 10), name).toBe(hash);
  }
});

it('기본값은 기본 모습이고, 테마의 색은 화면의 밝기를 따르지 않는다', () => {
  expect(widgetSkin('default')).toBe(PLAIN);
  expect(sceneSkin('default')).toBeNull();
  for (const id of themed) {
    const k = widgetSkin(id);
    for (const d of [...Object.values(k.c), k.base, k.cell, k.rest, k.day('F12424'), k.panel!.line]) {
      expect(d.light, id).toBe(d.dark);
      expect(d.light, id).toMatch(/^#[0-9A-Fa-f]{6}$/);
    }
    expect(k.cell.alpha! > 0.5 && k.cell.alpha! < 1, id).toBe(true);
  }
});

// 지어낸 메모. 칸마다 줄이 많은 날, 긴 줄, 배경색을 고른 날을 섞는다.
const month: MonthData = { monthId: '2026-11', days: {
  '03': { text: '[+]보고서 제출', color: '2E7D32' }, '09': { text: '회의\n자료 정리\n코드 리뷰\n배포 점검\n회고\n주간 보고', color: '' },
  '13': { text: '오늘 할 일\n장보기\nbuy milk\n치과 예약\n운동\n세탁소', color: '' }, '16': { text: '아주아주아주 긴 한국어 메모 한 줄\nlong english memo line that overflows', color: '' },
} };
const build = (family: Family, skin?: SkinId, screen = { width: 390, height: 844 }): Tree => buildTree({ family, size: widgetSize(screen, family), today: '2026-11-13', month, offline: false, skin });
const flat = (nodes: Node[]): Node[] => nodes.flatMap((n) => (n.kind === 'stack' ? [n, ...flat(n.children)] : [n]));
const memoLines = (t: Tree): number => flat(t.children).filter((n) => n.kind === 'text' && n.size === (t.children.length === 1 ? 11 : 9)).length;
const grid = (t: Tree): StackNode => t.children.at(-1) as StackNode;
const cell = (t: Tree, day: number): StackNode => grid(t).children.flatMap((w) => (w as StackNode).children as StackNode[])[day - 1];

describe('위젯에 입힌 테마', () => {
  it('기본값을 주면 주지 않은 것과 똑같다', () => {
    for (const family of ['small', 'medium', 'large'] as const) expect(build(family, 'default')).toEqual(build(family));
  });

  it('칸은 띄워 놓은 둥근 판이다: 평일과 쉬는 날의 바탕, 고른 배경색, 오늘의 테두리', () => {
    const k = widgetSkin('sea');
    const t = build('large', 'sea');
    expect(t.background).toEqual(k.base);
    expect([grid(t).spacing, grid(t).background]).toEqual([2, undefined]); // 사이로 그림이 보인다
    expect(cell(t, 10)).toMatchObject({ background: k.cell, radius: k.panel!.cellRadius, border: { width: 1, color: k.panel!.line } });
    expect([cell(t, 8).background, cell(t, 14).background]).toEqual([k.rest, k.rest]);
    expect(cell(t, 3).background).toEqual(k.day('2E7D32'));
    expect(cell(t, 13).border).toEqual({ width: 1.5, color: k.c.accent });
  });

  it.each(themed)('%s: 메모가 기본 모습보다 덜 보이지 않는다', (id) => {
    for (const screen of [{ width: 390, height: 844 }, { width: 375, height: 667 }, { width: 430, height: 932 }]) {
      for (const family of ['medium', 'large'] as const) expect(memoLines(build(family, id, screen)), `${family} ${screen.width}`).toBeGreaterThanOrEqual(memoLines(build(family, 'default', screen)));
    }
  });

  it('작은 위젯은 판 하나에 담는다. 배경색을 고른 날은 판의 색이다', () => {
    const k = widgetSkin('night');
    const small = (days: MonthData['days']): StackNode => buildTree({ family: 'small', size: { width: 158, height: 158 }, today: '2026-11-13', month: { monthId: '2026-11', days }, offline: false, skin: 'night' }).children[0] as StackNode;
    expect(small({})).toMatchObject({ kind: 'stack', background: k.cell, radius: 8 });
    expect(small({ '13': { text: '회의', color: 'F12424' } }).background).toEqual(k.day('F12424'));
  });

  it('그림 위젯도 테마의 색으로 그린다', () => {
    const scene = JSON.stringify(buildScene({ family: 'large', theme: 'light', size: { width: 364, height: 382 }, today: '2026-11-13', month, offline: false, skin: 'cyber' }));
    expect(scene).toContain(widgetSkin('cyber').c.accent.light);
    expect(scene).not.toContain('#FFFFFF"},"background');
  });
});
