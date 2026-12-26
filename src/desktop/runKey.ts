// Windows 시작 프로그램(HKCU의 Run)에 걸린 명령을 읽는다. 쓰지 않는다.
// Electron의 getLoginItemSettings는 지금 실행 파일과 경로가 같은 항목만 알려 주어, 다른 자리의 앱이 걸려 있는지는 알 수 없다.

export const RUN_KEY = String.raw`Software\Microsoft\Windows\CurrentVersion\Run`;
const HKEY_CURRENT_USER = -2147483647; // (HKEY)(LONG)0x80000001
const RRF_RT_REG_SZ = 0x2; // 글 값만(REG_EXPAND_SZ는 풀어서 준다)
const ERROR_SUCCESS = 0;
const ERROR_FILE_NOT_FOUND = 2;
const MAX_BYTES = 65536;

/** Run에 이 이름으로 걸린 명령. 없으면 null이고, 읽지 못하면 던진다(없는 것과 다르다). key는 시험에서만 준다. */
export function readRunValue(name: string, key: string = RUN_KEY): string | null {
  // koffi는 부를 때 읽는다(win32.ts와 같은 까닭: koffi.node가 막힌 PC에서도 앱은 떠야 한다).
  const koffi = require('koffi') as typeof import('koffi');
  const get = koffi.load('advapi32.dll').func('int32_t __stdcall RegGetValueW(intptr_t key, str16 sub, str16 name, uint32_t flags, void *type, void *data, void *size)');
  const data = Buffer.alloc(MAX_BYTES);
  const size = Buffer.alloc(4);
  size.writeUInt32LE(MAX_BYTES);
  const code = Number(get(HKEY_CURRENT_USER, key, name, RRF_RT_REG_SZ, null, data, size));
  if (code === ERROR_FILE_NOT_FOUND) return null;
  if (code !== ERROR_SUCCESS) throw new Error(`RegGetValueW ${code}`);
  return data.toString('utf16le', 0, size.readUInt32LE()).replace(/\0+$/, '');
}
