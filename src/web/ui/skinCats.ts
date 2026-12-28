import type { SkinId } from '../appearance';
import { SKIN_CATS } from '../skins';

/**
 * 테마 카드 위에 놓는 카테고리 단추(PC 앱과 웹앱의 설정). 고른 카테고리의 카드만 보이고 나머지는 hidden이다.
 * 처음에는 지금 쓰는 테마가 든 카테고리를 연다. 카테고리를 바꿔도 테마는 그대로다. 보이는 카드가 바뀌면 onShow를 부른다.
 */
export function skinCats(current: SkinId, cards: ReadonlyMap<SkinId, HTMLElement>, onShow: () => void = () => {}): HTMLElement {
  const bar = document.createElement('div');
  bar.className = 'skin-cats';
  bar.setAttribute('role', 'group');
  bar.setAttribute('aria-label', '테마 카테고리');
  const show = (index: number): void => {
    SKIN_CATS.forEach((cat, i) => {
      bar.children[i].setAttribute('aria-pressed', String(i === index));
      for (const id of cat.ids) cards.get(id)!.hidden = i !== index;
    });
    onShow();
  };
  SKIN_CATS.forEach((cat, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'skin-cat';
    b.textContent = cat.label;
    b.addEventListener('click', () => show(i));
    bar.append(b);
  });
  show(SKIN_CATS.findIndex((cat) => cat.ids.includes(current)));
  return bar;
}
