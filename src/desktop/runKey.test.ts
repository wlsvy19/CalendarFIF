import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { afterAll, describe, expect, it } from 'vitest';
import { readRunValue } from './runKey';

// 실제 시작 프로그램에는 쓰지 않는다. 이 시험만의 임시 키를 만들고 지운다.
describe.runIf(process.platform === 'win32')('시작 프로그램 읽기(실제 레지스트리의 임시 키)', () => {
  const key = `Software\\CalendarFIF-test-${process.pid}-${randomBytes(4).toString('hex')}`;
  const command = '"C:\\새 폴더\\CalendarFIF.exe" --x';
  const reg = (...args: string[]) => spawnSync('reg', args, { encoding: 'utf8', timeout: 30000 }).status === 0;
  afterAll(() => {
    reg('delete', `HKCU\\${key}`, '/f');
  }, 60000);

  it('걸린 명령을 한글 경로까지 그대로 읽고, 그 이름이나 키가 없으면 null이다', (ctx) => {
    // reg.exe나 koffi가 막힌 PC에서는 볼 수 없다. 빌드를 막지 않게 건너뛴다.
    try {
      createRequire(import.meta.url)('koffi');
    } catch {
      ctx.skip();
    }
    if (!reg('add', `HKCU\\${key}`, '/v', 'electron.app.CalendarFIF', '/t', 'REG_SZ', '/d', command, '/f')) ctx.skip();
    expect(readRunValue('electron.app.CalendarFIF', key)).toBe(command);
    expect(readRunValue('electron.app.Other', key)).toBeNull();
    expect(readRunValue('electron.app.CalendarFIF', `${key}-none`)).toBeNull();
  }, 60000);
});
