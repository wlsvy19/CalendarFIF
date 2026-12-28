import { expect, it } from 'vitest';
import { makeFakeHost, type FakeAnswer } from './fakeHost';
import { skinArt } from './skinArt';
import { SKIN_ART_FILES } from './skinArtFiles';

const APP = 'https://example.test/';
const fileOf = (key: string, hash = SKIN_ART_FILES[key]): string => `/docs/calendarfif-skin-${key}-${hash}.jpg`;
const jpeg = (): FakeAnswer => ({ body: 'JPEG 그림' });

it('처음에는 받아서 파일로 두고, 다음에는 받지 않고 그 파일을 쓴다', async () => {
  const host = makeFakeHost({ handler: jpeg });
  expect(await skinArt(host, APP, 'sea', 'large')).toEqual({ image: { image: 'JPEG 그림' }, note: '그림 받음' });
  expect(host.state.requests.map((r) => [r.url, r.timeoutInterval])).toEqual([[`https://example.test/skins/sea-large.jpg?v=${SKIN_ART_FILES['sea-large']}`, 8]]);
  expect(await skinArt(host, APP, 'sea', 'large')).toEqual({ image: { image: 'JPEG 그림' }, note: '그림 있음' });
  expect(host.state.requests).toHaveLength(1);
});

it('그림이 없는 테마는 받지 않는다', async () => {
  const host = makeFakeHost({ handler: jpeg });
  for (const id of ['paper', 'night', 'default'] as const) expect((await skinArt(host, APP, id, 'large')).image).toBeNull();
  expect(host.state.requests).toEqual([]);
});

it('새 테마의 그림을 받으면 다른 테마의 것을 지운다. 같은 테마의 다른 크기는 남긴다', async () => {
  const host = makeFakeHost({ handler: jpeg });
  await skinArt(host, APP, 'sea', 'large');
  await skinArt(host, APP, 'sea', 'small');
  expect(host.state.files.has(fileOf('sea-large')) && host.state.files.has(fileOf('sea-small'))).toBe(true);
  await skinArt(host, APP, 'cyber', 'large');
  expect([...host.state.files.keys()].filter((f) => f.endsWith('.jpg'))).toEqual([fileOf('cyber-large')]);
});

it('받지 못하면 그림 없이 까닭만 준다: 연결 없음, 없는 파일, 그림이 아닌 것. 깨진 파일은 남기지 않는다', async () => {
  const broken = makeFakeHost({ handler: () => { throw new Error('offline'); } });
  expect(await skinArt(broken, APP, 'sea', 'large')).toEqual({ image: null, note: '그림을 받지 못함(offline)' });
  const missing = makeFakeHost({ handler: () => ({ status: 404, body: '<html>' }) });
  expect(await skinArt(missing, APP, 'sea', 'large')).toEqual({ image: null, note: '그림을 받지 못함(404)' });
  const page = makeFakeHost({ handler: () => ({ body: '<html>' }) });
  expect(await skinArt(page, APP, 'sea', 'large')).toEqual({ image: null, note: '받은 것이 그림이 아니다' });
  for (const h of [broken, missing, page]) expect([...h.state.files.keys()]).toEqual([]);
});

it('있던 파일이 깨졌으면 다시 받는다', async () => {
  const host = makeFakeHost({ handler: jpeg, files: { [fileOf('sea-large')]: '깨짐' } });
  expect((await skinArt(host, APP, 'sea', 'large')).note).toBe('그림 받음');
});

it('그림을 파일로 다루지 못하는 오래된 Scriptable에서는 받지 않는다', async () => {
  const host = makeFakeHost({ handler: jpeg });
  const fm = host.FileManager.local() as { readImage?: unknown };
  delete fm.readImage;
  expect((await skinArt(host, APP, 'sea', 'large')).image).toBeNull();
  expect(host.state.requests).toEqual([]);
});
