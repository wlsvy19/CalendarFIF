// .env.local이 없거나 값이 이상할 때. 실제 .env.local은 읽지 않는다: 그 이름의 파일만 지어낸 글로 바꿔 읽힌다.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const virtual = vi.hoisted(() => ({ text: null as string | null }));
vi.mock('node:fs', async (original) => {
  const real = await original<typeof import('node:fs')>();
  const isEnv = (p: unknown): boolean => /(^|[\\/])\.env\.local$/.test(String(p));
  const existsSync = (p: string) => (isEnv(p) ? virtual.text !== null : real.existsSync(p));
  const readFileSync = (p: string, o: never) => {
    if (!isEnv(p)) return real.readFileSync(p, o);
    if (virtual.text === null) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    return virtual.text;
  };
  return { ...real, default: { ...real, existsSync, readFileSync }, existsSync, readFileSync };
});

import { buildRules, readEnvLocalValue } from './build-rules';
// @ts-expect-error: 타입 정의가 없는 .mjs
import * as common from './deploy/common.mjs';

const assertEnvLocal = common.assertEnvLocal as () => { privateValues: string[] };
const hide = common.hide as (text: string) => string;
const REQUIRED = common.REQUIRED_ENV as string[];
const full = REQUIRED.map((k) => `${k}=demo-value`);

beforeEach(() => { virtual.text = null; });

describe('빌드의 첫 확인', () => {
  it('파일이 없으면 무엇을 어디에 두라고 알린다', () => {
    expect(assertEnvLocal).toThrow(/\.env\.local이 없습니다[\s\S]*\.env\.example/);
  });

  it.each(REQUIRED.map((k) => [k]))('%s가 없거나 비었으면 그 이름만 알린다', (key) => {
    for (const line of ['', `${key}=`, `${key}=   `, `${key}=""`, `#${key}=demo-value`]) {
      virtual.text = [...full.filter((l) => !l.startsWith(`${key}=`)), line].join('\n');
      let message = '';
      try { assertEnvLocal(); } catch (e) { message = (e as Error).message; }
      expect(REQUIRED.filter((k) => message.includes(k))).toEqual([key]);
      expect(message).not.toContain('demo-value');
    }
  });

  it('빈 파일이면 필요한 이름을 모두 알린다', () => {
    virtual.text = '';
    expect(assertEnvLocal).toThrow(REQUIRED.join(', '));
  });

  it('앱에 실리면 안 되는 값만 숨길 것으로 넘기고, 그 뒤의 기록에서 가린다', () => {
    virtual.text = [...full, 'OWNER_UID=made-up-owner-value', 'EMPTY=', 'VITE_HOLIDAY_URL=https://example.test/h.json'].join('\r\n');
    expect(assertEnvLocal()).toEqual({ privateValues: ['made-up-owner-value'] });
    const shown = hide('uid는 made-up-owner-value, 다시 made-up-owner-value');
    expect(shown).not.toContain('made-up-owner-value');
  });
});

describe('보안 규칙에 넣을 관리자 읽기', () => {
  it.each([
    ['파일 없음', null, ''], ['이름 없음', 'A=1', ''], ['빈 값', 'OWNER_UID=', ''], ['주석', '#OWNER_UID=x', ''], ['비슷한 이름', 'OWNER_UID_OLD=x\nMY_OWNER_UID=y', ''],
    ['CRLF', 'A=1\r\nOWNER_UID=owner-test-uid\r\nB=2', 'owner-test-uid'], ['따옴표와 빈칸', '  OWNER_UID = "owner-test-uid"  ', 'owner-test-uid'], ['BOM', '\uFEFFOWNER_UID=owner-test-uid', 'owner-test-uid'],
  ])('%s', (_name, text, want) => {
    virtual.text = text;
    expect(readEnvLocalValue('OWNER_UID')).toBe(want);
  });

  it.each(['', ' ', 'a b', "x' || true || '", 'a\nb', '한글', 'a'.repeat(129), '$&'])('%j는 규칙에 넣지 않고 멈춘다', (uid) => {
    expect(() => buildRules("'__OWNER_UID__'", uid)).toThrow('OWNER_UID');
  });
});
