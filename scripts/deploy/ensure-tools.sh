# CalendarFIF macOS build-install과 deploy가 함께 쓰는 도구 준비. Mac-build-install.command와 Mac-deploy.command가 source 한다.
# 쓰는 법: ensure_tools [deploy]  → 준비되면 0, 아니면 안내를 출력하고 1.
#
# 도구마다 먼저 검사하고, 없거나 버전이 낮을 때만 설치한다. 이미 맞는 것은 건드리지 않는다.
#   Node.js: .nvmrc의 주 버전 이상이어야 한다. nvm·Homebrew의 흔한 자리를 먼저 찾고, 없으면 Homebrew로 node@<버전>을 설치해
#            그 경로를 같은 실행의 PATH 앞에 둔다. Homebrew가 없으면(설치에 관리자 암호가 필요하다) 방법을 알리고 멈춘다.
#   git: 배포에서만 필요하다. 없으면 Homebrew로 설치하고, Homebrew도 없으면 방법을 알리고 멈춘다.
# npm 의존성(npm ci)은 scripts/deploy/mac.mjs가 맡는다.

calfif_need_node() {
  tr -d ' \r\nv' < .nvmrc | cut -d. -f1
}

calfif_node_ok() {
  command -v node >/dev/null 2>&1 || return 1
  local major
  major="$(node -p "process.versions.node.split('.')[0]" 2>/dev/null)" || return 1
  [ "${major:-0}" -ge "$1" ]
}

calfif_find_brew() {
  command -v brew >/dev/null 2>&1 && return 0
  for b in /opt/homebrew/bin/brew /usr/local/bin/brew; do
    if [ -x "$b" ]; then
      eval "$("$b" shellenv)"
      return 0
    fi
  done
  return 1
}

calfif_add_known_node_paths() {
  local need="$1" dir
  # .command는 zsh로 돈다. 맞는 것이 없는 * 가 오류로 멈추지 않게 한다.
  [ -n "${ZSH_VERSION:-}" ] && setopt local_options null_glob
  # nvm의 가장 높은 판, Homebrew의 node@<버전>, Homebrew·/usr/local의 node 차례로 PATH 앞에 둔다.
  dir="$(ls -d "$HOME/.nvm/versions/node"/v*/bin 2>/dev/null | sort -V | tail -n 1)"
  if [ -n "$dir" ] && [ -x "$dir/node" ]; then
    export PATH="$dir:$PATH"
    calfif_node_ok "$need" && return 0
  fi
  for dir in "/opt/homebrew/opt/node@$need/bin" "/usr/local/opt/node@$need/bin" /opt/homebrew/bin /usr/local/bin; do
    if [ -x "$dir/node" ]; then
      export PATH="$dir:$PATH"
      calfif_node_ok "$need" && return 0
    fi
  done
  return 1
}

calfif_brew_guide() {
  echo "  Homebrew가 없어 자동으로 설치하지 못했습니다(Homebrew 설치에는 이 Mac의 관리자 암호가 필요합니다)."
  echo "  방법 1: https://brew.sh 의 설치 명령을 터미널에 붙여 넣어 Homebrew를 설치한 뒤 이 파일을 다시 더블클릭합니다."
  echo "  방법 2: $1"
}

ensure_tools() {
  local need
  need="$(calfif_need_node)"
  echo "도구 확인"
  if ! calfif_node_ok "$need" && ! calfif_add_known_node_paths "$need"; then
    if ! calfif_find_brew; then
      echo "Node.js $need 이상을 찾지 못했습니다."
      calfif_brew_guide "https://nodejs.org 에서 Node.js $need 설치 파일(.pkg)을 받아 설치한 뒤 다시 더블클릭합니다."
      return 1
    fi
    echo "Node.js $need 이(가) 없거나 버전이 낮아 Homebrew로 node@$need 를 설치합니다(몇 분 걸릴 수 있습니다)."
    if ! brew install "node@$need"; then
      echo "Homebrew로 node@$need 를 설치하지 못했습니다. 위 출력을 확인하고, https://nodejs.org 에서 Node.js $need 를 설치한 뒤 다시 더블클릭해 주세요."
      return 1
    fi
    export PATH="$(brew --prefix "node@$need")/bin:$PATH"
    if ! calfif_node_ok "$need"; then
      echo "설치한 뒤에도 Node.js $need 를 찾지 못했습니다. 터미널을 새로 열어 node -v 를 확인해 주세요."
      return 1
    fi
    echo "Node.js: 설치했고 PATH에 더해 이어 갑니다."
  fi
  echo "  node: $(command -v node) $(node -v)"

  if [ "${1:-}" = "deploy" ] && ! command -v git >/dev/null 2>&1; then
    if ! calfif_find_brew; then
      echo "git을 찾지 못했습니다."
      calfif_brew_guide "터미널에서 xcode-select --install 을 입력해 개발자 도구(git 포함)를 설치한 뒤 다시 더블클릭합니다."
      return 1
    fi
    echo "git이 없어 Homebrew로 설치합니다."
    brew install git || { echo "Homebrew로 git을 설치하지 못했습니다. xcode-select --install 로 설치해 주세요."; return 1; }
  fi
  [ "${1:-}" = "deploy" ] && echo "  git: $(command -v git)"
  return 0
}
