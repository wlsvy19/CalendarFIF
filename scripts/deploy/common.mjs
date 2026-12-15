// 윈도우·맥 build-install/deploy 스크립트(scripts/deploy/windows.mjs, mac.mjs)가 함께 쓰는 부분이다. 구조는 레코드펫(scripts/deploy-release.mjs)을 따르고,
// 단계 표시와 단계별 시간, 로그 파일은 GitFIF를 따른다. 2026-12-15부터 deploy는 올리기만 하고 이 PC에 설치하지 않는다
// (설치는 build-install이 한다. 네 저장소의 scripts 이름과 기능을 같게 한 오너 지시).
//
// 바이너리는 어느 저장소에도 커밋하지 않는다. GitHub의 저장소 파일 한도는 100 MiB인데 꾸린 앱은 그보다 크고,
// 바이너리는 릴리스 자산에 두는 것이 맞다. 자산 이름을 버전과 무관하게 고정해
// `releases/latest/download/<이름>` 주소가 늘 최신을 가리킨다. 배포 저장소에는 README와 체크섬만 커밋한다.
//
// 비밀: 토큰은 환경 변수나 git 자격 증명, gh에서 읽어 쓰기만 하고 출력하지 않는다(hide).
// .env.local의 값 가운데 VITE_로 시작하는 것은 Firebase 웹 설정과 공휴일 자료 주소라 이미 공개된 웹앱에도
// 그대로 실려 나가는 값이다. VITE_가 아닌 값(OWNER_UID 등)은 앱에 들어가면 안 되므로 올리기 전에 꾸린 앱을 훑는다.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const RELEASE_REPOSITORY = 'wlsvy19/CalendarFIF-Release';
export const API = 'https://api.github.com';
export const UPLOADS = 'https://uploads.github.com';
export const sourceRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const releaseRoot = process.env.CALFIF_RELEASE_DIR
  ? path.resolve(sourceRoot, process.env.CALFIF_RELEASE_DIR)
  : path.join(sourceRoot, '..', 'CalendarFIF-Release');
// 앱이 쓰는 Firebase 설정. 하나라도 비면 로그인부터 안 되는 앱이 꾸려진다.
export const REQUIRED_ENV = ['VITE_FIREBASE_API_KEY', 'VITE_FIREBASE_AUTH_DOMAIN', 'VITE_FIREBASE_PROJECT_ID', 'VITE_FIREBASE_APP_ID'];

// ── 로그와 단계 ─────────────────────────────────────────────
let logFile = null;
const secrets = new Set();
export const hide = (text) => {
  let out = String(text);
  for (const s of secrets) if (s) out = out.split(s).join('[숨김]');
  return out;
};
export function addSecret(value) {
  if (value && value.length >= 6) secrets.add(value);
}
export function startLog(name) {
  const dir = path.join(sourceRoot, 'build', 'deploy-logs');
  mkdirSync(dir, { recursive: true });
  // 이 PC의 시각으로 적는다(UTC로 적으면 한국 시각과 9시간 어긋나 찾기 헷갈린다).
  const d = new Date();
  const p2 = (n) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}_${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}`;
  logFile = path.join(dir, `${name}-${stamp}.log`);
  return logFile;
}
function write(stream, text) {
  const clean = hide(text);
  stream.write(clean);
  if (logFile) appendFileSync(logFile, clean);
}
export const log = (...parts) => write(process.stdout, parts.join(' ') + '\n');
export const logError = (...parts) => write(process.stderr, parts.join(' ') + '\n');

const steps = [];
let current = null;
const finishStep = () => {
  if (current) steps.push({ name: current.name, ms: Date.now() - current.at });
  current = null;
};
export function step(index, total, name) {
  finishStep();
  current = { name, at: Date.now() };
  log('');
  log(`\x1b[36m[${index}/${total}] ${name}\x1b[0m`);
}
const fmt = (ms) => {
  const s = Math.round(ms / 1000);
  return s >= 60 ? `${Math.floor(s / 60)}분 ${s % 60}초` : `${s}초`;
};
export function reportTiming(startedAt) {
  finishStep();
  log('');
  log('단계별 걸린 시간');
  for (const s of steps) log(`  ${fmt(s.ms).padStart(8)}  ${s.name}`);
  log(`  ${fmt(Date.now() - startedAt).padStart(8)}  전체`);
  if (logFile) log(`로그: ${logFile}`);
}

// ── 명령 실행 ───────────────────────────────────────────────
// 출력을 받아 오는 짧은 명령. 실패하면 멈춘다(okStatus로 허용한 종료 코드는 제외).
export function run(file, args, { cwd = sourceRoot, input, okStatus = [0], shell = false } = {}) {
  const r = spawnSync(file, args, { cwd, input, encoding: 'utf8', shell, maxBuffer: 64 * 1024 * 1024 });
  if (r.error) throw new Error(`${file} 실행 실패: ${r.error.code ?? r.error.message}`);
  if (!okStatus.includes(r.status)) throw new Error(`${file} ${args.join(' ')} 실패 (종료 코드 ${r.status})\n${hide(r.stderr ?? '')}`);
  return r.stdout ?? '';
}

// 빌드와 시험처럼 출력이 긴 명령. 화면과 로그 파일에 그대로 흘려보낸다(받아 두면 버퍼를 넘겨 죽는다).
// 명령은 모두 이 파일들 안의 고정 문자열이라 셸을 거쳐도 바깥 입력이 섞이지 않는다.
export function stream(command, { cwd = sourceRoot, env = process.env } = {}) {
  log(`> ${command}`);
  return new Promise((resolve, reject) => {
    const child = spawn(command, { cwd, env, shell: true });
    child.stdout.on('data', (d) => write(process.stdout, d.toString()));
    child.stderr.on('data', (d) => write(process.stderr, d.toString()));
    child.on('error', (e) => reject(new Error(`${command} 실행 실패: ${e.message}`)));
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`${command} 실패 (종료 코드 ${code})`))));
  });
}

// ── 준비 검사 ───────────────────────────────────────────────
export function assertNode() {
  const [major] = process.versions.node.split('.').map(Number);
  if (major < 22) throw new Error(`Node.js ${process.versions.node}은(는) 너무 옛 버전입니다. Node.js 22 이상(이 저장소는 24로 만든다)을 설치해 주세요.`);
  log(`node: ${process.execPath} v${process.versions.node}`);
}

const DEPENDENCY_MARKERS = ['node_modules/electron/package.json', 'node_modules/@electron/packager/package.json', 'node_modules/tsx/package.json'];
const dependenciesMissing = () => DEPENDENCY_MARKERS.some((at) => !existsSync(path.join(sourceRoot, at)));

// node_modules가 없거나 덜 설치됐으면 npm ci 로 채운다(다른 PC에서 받은 뒤 더블클릭 한 번으로 설치되게).
export async function ensureDependencies() {
  if (!dependenciesMissing()) {
    log('node_modules: 있음');
    return;
  }
  log('node_modules가 없거나 덜 설치되어 npm ci 를 합니다(처음 한 번, 몇 분 걸릴 수 있습니다).');
  await stream('npm ci --no-audit --no-fund');
  if (dependenciesMissing()) throw new Error('npm ci 뒤에도 필요한 패키지가 없습니다. 위 출력의 오류를 확인해 주세요.');
}

export function readEnvFile(file) {
  const values = {};
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (m) values[m[1]] = m[2].trim().replace(/^(['"])(.*)\1$/, '$2');
  }
  return values;
}

// .env.local은 Firebase 접속 정보라 git에 없다. 다른 PC에서는 직접 가져다 둬야 한다. 없으면 안내하고 멈춘다.
export function assertEnvLocal() {
  const file = path.join(sourceRoot, '.env.local');
  const guide =
    '\n  .env.local은 저장소가 공개라 git에 넣지 않는 파일입니다. 원래 쓰던 PC의 CalendarFIF 폴더에서 .env.local을 복사해' +
    `\n  ${file} 에 두고 다시 눌러 주세요. 들어가야 할 이름은 .env.example에 있습니다.`;
  if (!existsSync(file)) throw new Error(`.env.local이 없습니다.${guide}`);
  const values = readEnvFile(file);
  const missing = REQUIRED_ENV.filter((k) => !values[k]);
  if (missing.length) throw new Error(`.env.local에 값이 비어 있습니다: ${missing.join(', ')}${guide}`);
  // 앱에 실리면 안 되는 값(VITE_가 아닌 것)을 숨김 목록에 넣고, 꾸린 앱을 훑을 때 쓴다.
  const privateValues = Object.entries(values).filter(([k, v]) => !k.startsWith('VITE_') && v).map(([, v]) => v);
  for (const v of privateValues) addSecret(v);
  log(`.env.local: 있음 (필수 ${REQUIRED_ENV.length}개 채워짐, 앱에 실리면 안 되는 값 ${privateValues.length}개는 꾸린 뒤 검사)`);
  return { privateValues };
}

// 무엇이 올라갔는지 커밋 하나로 설명되어야 한다.
export function assertCleanSource() {
  const branch = run('git', ['branch', '--show-current']).trim();
  if (branch !== 'main') throw new Error(`소스가 main이 아니라 ${branch || '(분리된 HEAD)'}에 있습니다. main으로 바꾼 뒤 다시 눌러 주세요.`);
  if (run('git', ['status', '--porcelain']).trim())
    throw new Error('소스에 커밋하지 않은 변경이 있습니다. 먼저 커밋하거나 정리해 주세요(git status로 확인).');
}

export function pullSource() {
  run('git', ['pull', '--ff-only', 'origin', 'main']);
  return run('git', ['rev-parse', '--short', 'HEAD']).trim();
}

// 배포 저장소를 소스 옆(../CalendarFIF-Release)에 받아 두고 최신으로 맞춘다. 비어 있는 저장소도 받는다.
export function ensureReleaseRepository() {
  if (!existsSync(path.join(releaseRoot, '.git'))) {
    log(`배포 저장소를 받습니다: ${releaseRoot}`);
    run('git', ['clone', `https://github.com/${RELEASE_REPOSITORY}.git`, releaseRoot], { cwd: path.dirname(releaseRoot) });
  }
  if (run('git', ['status', '--porcelain'], { cwd: releaseRoot }).trim())
    throw new Error(`배포 저장소에 커밋하지 않은 변경이 있습니다: ${releaseRoot}`);
  const remoteHasMain = run('git', ['ls-remote', '--heads', 'origin', 'main'], { cwd: releaseRoot }).trim().length > 0;
  if (remoteHasMain) {
    run('git', ['fetch', 'origin', 'main'], { cwd: releaseRoot });
    run('git', ['checkout', '-B', 'main', 'origin/main'], { cwd: releaseRoot });
  } else {
    log('배포 저장소가 비어 있습니다. 올릴 때 README와 체크섬으로 첫 커밋을 만듭니다.');
  }
  return remoteHasMain;
}

// ── GitHub 토큰 ─────────────────────────────────────────────
// 차례: GH_TOKEN, GITHUB_TOKEN 환경 변수 → git 자격 증명 → gh auth token. 값은 출력하지 않는다.
export function resolveToken() {
  const found = (from, token) => {
    addSecret(token);
    log(`GitHub 토큰: ${from}에서 읽음`);
    return token;
  };
  for (const name of ['GH_TOKEN', 'GITHUB_TOKEN']) if (process.env[name]?.trim()) return found(name, process.env[name].trim());
  const cred = spawnSync('git', ['credential', 'fill'], {
    cwd: sourceRoot, input: 'protocol=https\nhost=github.com\n\n', encoding: 'utf8',
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' }, timeout: 30000,
  });
  const pw = /^password=(.+)$/m.exec(cred.stdout ?? '')?.[1]?.trim();
  if (cred.status === 0 && pw) return found('git 자격 증명', pw);
  const gh = spawnSync('gh', ['auth', 'token'], { encoding: 'utf8', timeout: 30000 });
  if (gh.status === 0 && gh.stdout.trim()) return found('gh', gh.stdout.trim());
  throw new Error('GitHub 쓰기 토큰을 찾지 못했습니다. gh auth login 을 하거나, git으로 github.com에 한 번 push해 자격 증명을 저장하거나, GH_TOKEN 환경 변수에 넣어 주세요.');
}

async function github(method, url, token, { body, binary, contentType } = {}) {
  const headers = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'calendarfif-deploy' };
  if (binary) headers['Content-Type'] = contentType;
  else if (body) headers['Content-Type'] = 'application/json';
  const answer = await fetch(url, { method, headers, body: binary ?? (body ? JSON.stringify(body) : undefined) });
  const text = await answer.text();
  let parsed = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = null; }
  return { status: answer.status, body: parsed };
}

// 릴리스를 찾거나 만들고 자산을 올린다. 새 파일을 임시 이름(.uploading)으로 끝까지 올린 뒤에야 옛 파일을 지우고
// 이름을 바꾼다(레코드펫: 올리는 도중 끊겨 내려받을 파일이 사라진 일이 있었다). 다른 OS의 자산은 건드리지 않는다.
export async function uploadAssets({ token, version, notes, assets }) {
  const ask = async (method, url, options) => {
    const a = await github(method, url, token, options);
    if (a.status >= 400) throw new Error(`GitHub 요청 실패 (${a.status} ${method} ${url.replace(/\?.*$/, '')}): ${hide(a.body?.message ?? '')}`);
    return a.body;
  };
  const tag = `v${version}`;
  const found = await github('GET', `${API}/repos/${RELEASE_REPOSITORY}/releases/tags/${tag}`, token);
  let release = found.status === 200 ? found.body : null;
  if (!release && found.status !== 404) throw new Error(`GitHub 요청 실패 (${found.status}): 릴리스 ${tag} 확인`);
  if (!release) {
    release = await ask('POST', `${API}/repos/${RELEASE_REPOSITORY}/releases`, { body: { tag_name: tag, target_commitish: 'main', name: `CalendarFIF ${tag}`, body: notes } });
    log(`릴리스 ${tag}를 만들었습니다.`);
  } else log(`릴리스 ${tag}가 이미 있어 같은 이름의 자산만 바꿉니다.`);
  const uploaded = [];
  for (const asset of assets) {
    const bytes = readFileSync(asset.path);
    const staging = `${asset.name}.uploading`;
    for (const e of release.assets ?? []) if (e.name === staging) await ask('DELETE', `${API}/repos/${RELEASE_REPOSITORY}/releases/assets/${e.id}`);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    log(`${asset.name} (${(bytes.length / 1048576).toFixed(1)} MiB)을 올립니다. 몇 분 걸릴 수 있습니다.`);
    const added = await ask('POST', `${UPLOADS}/repos/${RELEASE_REPOSITORY}/releases/${release.id}/assets?name=${encodeURIComponent(staging)}`, { binary: bytes, contentType: asset.contentType });
    if (!Number.isInteger(added?.id)) throw new Error(`올린 ${asset.name}의 자산 번호를 받지 못해 옛 파일을 그대로 둡니다.`);
    for (const e of release.assets ?? []) if (e.name === asset.name) await ask('DELETE', `${API}/repos/${RELEASE_REPOSITORY}/releases/assets/${e.id}`);
    await ask('PATCH', `${API}/repos/${RELEASE_REPOSITORY}/releases/assets/${added.id}`, { body: { name: asset.name } });
    log(`올렸습니다: ${asset.name} ${bytes.length} byte, SHA256 ${sha256}`);
    uploaded.push({ name: asset.name, sha256, bytes: bytes.length });
  }
  return { tag, url: release.html_url, uploaded };
}

// 체크섬 파일은 두 OS가 함께 쓴다. 이번에 올린 파일 줄만 바꾸고 나머지는 그대로 둔다.
export function mergeChecksums(before, entries) {
  const names = new Set(entries.map((e) => e.name));
  const kept = String(before).split(/\r?\n/).map((l) => l.trim()).filter((l) => l && ![...names].some((n) => l.endsWith(` ${n}`)));
  return [...kept, ...entries.map((e) => `${e.sha256}  ${e.name}`)].join('\n') + '\n';
}

// 배포 저장소에 README(처음 한 번)와 체크섬을 커밋하고 push한다. 비어 있는 저장소에서는 이것이 첫 커밋이 된다.
export function commitReleaseRepository(message) {
  const files = ['README.md', 'SHA256SUMS.txt'].filter((f) => existsSync(path.join(releaseRoot, f)));
  run('git', ['add', ...files], { cwd: releaseRoot });
  const staged = spawnSync('git', ['diff', '--cached', '--quiet'], { cwd: releaseRoot });
  if (staged.status === 0) {
    log('배포 저장소에 바뀐 것이 없습니다.');
    return false;
  }
  run('git', ['commit', '-m', message], { cwd: releaseRoot });
  run('git', ['push', 'origin', 'HEAD:main'], { cwd: releaseRoot });
  log('배포 저장소에 커밋하고 push했습니다.');
  return true;
}

// 공개 주소로 실제로 내려받아지는지(크기까지) 본다.
export async function verifyPublished(name, bytes) {
  const url = `https://github.com/${RELEASE_REPOSITORY}/releases/latest/download/${name}`;
  for (let i = 0; i < 6; i++) {
    const a = await fetch(url, { method: 'HEAD', redirect: 'follow' });
    const size = Number(a.headers.get('content-length'));
    if (a.status === 200 && size === bytes) {
      log(`공개 주소 확인: ${url} (${size} byte)`);
      return url;
    }
    await new Promise((r) => setTimeout(r, 5000));
  }
  throw new Error(`올렸지만 공개 주소에서 같은 파일을 확인하지 못했습니다: ${url}`);
}

// 꾸린 앱에 실리면 안 되는 값과 파일이 없는지 본다. Firebase 웹 설정(VITE_*)은 공개되는 값이라 검사하지 않는다.
export function assertNoPrivateValues(dir, privateValues) {
  const bad = [];
  const walk = (at) => {
    for (const e of readdirSync(at, { withFileTypes: true })) {
      const p = path.join(at, e.name);
      if (e.isDirectory()) { walk(p); continue; }
      if (/^\.env/i.test(e.name) || e.name === '.firebaserc' || e.name === '.mcp.json') bad.push(`${path.relative(dir, p)} (파일 자체)`);
      if (!privateValues.length && !secrets.size) continue;
      if (statSync(p).size > 64 * 1024 * 1024) continue;
      // 값은 모두 ASCII라 latin1로 읽으면 텍스트와 바이너리를 한 번에 훑는다.
      const text = readFileSync(p).toString('latin1');
      for (const v of [...privateValues, ...secrets])
        if (text.includes(v)) { bad.push(path.relative(dir, p)); break; }
    }
  };
  walk(dir);
  if (bad.length) throw new Error(`꾸린 앱에 공개되면 안 되는 값이나 파일이 들어 있어 올리지 않습니다:\n  ${[...new Set(bad)].slice(0, 20).join('\n  ')}`);
  log(`비밀 검사: 꾸린 앱에서 .env 파일과 앱에 실리면 안 되는 값, 토큰을 찾지 못함 (${dir})`);
}

export const version = () => JSON.parse(readFileSync(path.join(sourceRoot, 'package.json'), 'utf8')).version;
