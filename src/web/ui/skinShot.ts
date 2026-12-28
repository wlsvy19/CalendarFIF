/** 테마 카드의 작은 달력 그림(PC 앱과 웹앱의 설정). 색은 카드에 건 --desk-* 변수가, 모서리와 선과 그림은 data-skin이 정한다(skins.css의 .skin-shot). */
export function skinShot(id: string): HTMLElement {
  const shot = document.createElement('span');
  shot.className = 'skin-shot';
  shot.dataset.skin = id;
  shot.setAttribute('aria-hidden', 'true');
  shot.innerHTML = `<span class="shot-bar"><b>12월</b><i></i></span><span class="shot-grid">${
    [7, 8, 9, 10, 11, 12].map((d) => `<span class="shot-cell${d === 9 ? ' today' : ''}${d === 12 ? ' rest' : ''}"><b>${d}</b>${d === 8 || d === 9 ? '<i></i><i></i>' : ''}</span>`).join('')
  }</span>`;
  return shot;
}
