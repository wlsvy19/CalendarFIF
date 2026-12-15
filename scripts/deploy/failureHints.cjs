#!/usr/bin/env node
'use strict';

// GitFIF(scripts/failureHints.cjs, 커밋 6dc6216)에서 옮겨 CalendarFIF 문구로 바꿨다.
// 빌드 ㆍ 설치 ㆍ 배포 스크립트가 스스로 고칠 수 없는 실패(GitHub 로그인 만료, 인터넷 끊김, 디스크 가득 참 등)를
// 에러 더미 대신 한국어 한두 줄로 알리기 위한 도우미(2026-12-15 오너 지시). 의존성 없는 Node 파일이라 다른 저장소에
// 그대로 복사해 쓸 수 있다.
//
//   node failureHints.cjs hint "<오류 문구>"            → 알아본 경우 안내 줄을 찍는다(없으면 아무것도 찍지 않음).
//   node failureHints.cjs disk <최소 GB> <경로...>       → 공간이 모자라면 안내를 찍고 종료 코드 1.

const fs = require('node:fs');
const path = require('node:path');

const HINTS = [
  {
    pattern: /\b(401|403)\b|Bad credentials|인증 정보가 없습니다|authentication failed|credential/iu,
    lines: [
      'GitHub 로그인이 만료됐거나 권한이 없어요.',
      '터미널에서 `git credential-manager github login` 으로 다시 로그인한 뒤 다시 실행하세요(또는 GH_TOKEN 에 쓰기 권한 토큰).',
    ],
  },
  {
    pattern: /ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNREFUSED|ECONNRESET|ENETUNREACH|EHOSTUNREACH|getaddrinfo|Could not resolve host|unable to access 'https|연결 실패|socket hang up/iu,
    lines: [
      '인터넷에 연결되지 않았거나 GitHub 에 닿지 않아요(몇 번 다시 시도한 뒤에도 실패).',
      '인터넷 ㆍ VPN ㆍ 회사 프록시 연결을 확인한 뒤 다시 실행하세요.',
    ],
  },
  {
    pattern: /ENOSPC|not enough space|There is not enough space|disk full|디스크 공간/iu,
    lines: [
      '디스크 공간이 모자라요.',
      '휴지통 ㆍ %TEMP% ㆍ 오래된 빌드 산출물(build ㆍ dist-desktop)을 정리해 몇 GB 를 비운 뒤 다시 실행하세요.',
    ],
  },
  {
    pattern: /ENOTEMPTY|EBUSY|EPERM|EACCES|being used by another process|resource busy or locked/iu,
    lines: [
      '다른 프로그램(백신 ㆍ 탐색기 ㆍ 편집기 ㆍ 켜 둔 CalendarFIF)이 파일을 잡고 있어요(자동으로 몇 번 다시 시도한 뒤에도 실패).',
      '그 프로그램을 닫거나 잠시 뒤 다시 실행하세요.',
    ],
  },
  {
    pattern: /Cannot find module|MODULE_NOT_FOUND|ERR_MODULE_NOT_FOUND/iu,
    lines: [
      '설치된 의존성(node_modules)이 깨졌어요.',
      'CALFIF_FORCE_NPM_CI=1 로 다시 실행하면 의존성을 처음부터 다시 설치해요(node_modules 를 잡은 프로그램은 먼저 닫아요).',
    ],
  },
];

function hintFor(text) {
  const value = String(text ?? '');
  const found = HINTS.find((hint) => hint.pattern.test(value));
  return found ? found.lines : [];
}

function nearestExistingPath(target) {
  let current = path.resolve(target);
  while (!fs.existsSync(current)) {
    const parent = path.dirname(current);
    if (parent === current) return current;
    current = parent;
  }
  return current;
}

// 경로가 있는 드라이브(볼륨)마다 남은 공간을 본다. statfs 를 못 쓰는 환경이면 검사하지 않는다(막지 않는다).
function checkDiskSpace(paths, minimumGb, statfs = fs.statfsSync) {
  if (typeof statfs !== 'function') return [];
  const seen = new Set();
  const problems = [];
  for (const target of paths) {
    const existing = nearestExistingPath(target);
    const volume = path.parse(existing).root || existing;
    if (seen.has(volume.toLowerCase())) continue;
    seen.add(volume.toLowerCase());
    let freeBytes;
    try {
      const stats = statfs(existing);
      freeBytes = Number(stats.bavail) * Number(stats.bsize);
    } catch {
      continue;
    }
    const freeGb = freeBytes / 1024 ** 3;
    if (freeGb < minimumGb) {
      problems.push(
        `디스크 공간이 모자라요: ${volume} 에 ${freeGb.toFixed(1)}GB 남음(빌드에 ${minimumGb}GB 이상 필요). ` +
          '휴지통 ㆍ %TEMP% ㆍ 오래된 빌드 산출물을 정리한 뒤 다시 실행하세요.',
      );
    }
  }
  return problems;
}

if (require.main === module) {
  const [command, ...rest] = process.argv.slice(2);
  if (command === 'hint') {
    for (const line of hintFor(rest.join(' '))) console.log(line);
    process.exit(0);
  }
  if (command === 'disk') {
    const [minimum, ...paths] = rest;
    const problems = checkDiskSpace(paths, Number(minimum) || 3);
    for (const line of problems) console.log(line);
    process.exit(problems.length > 0 ? 1 : 0);
  }
  console.error('Usage: node failureHints.cjs hint <text> | disk <minimumGb> <path...>');
  process.exit(2);
}

module.exports = { checkDiskSpace, hintFor };
