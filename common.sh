#!/usr/bin/env bash
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

require_node() {
  if ! command -v node >/dev/null 2>&1; then
    echo "Node.js 20 이상이 필요합니다. 지금은 node 명령이 없습니다." >&2
    echo "이 컴퓨터의 공식 방법(패키지 관리자, nvm, https://nodejs.org 의 설치 파일)으로 설치한 뒤 다시 실행하세요. 이 스크립트는 대신 설치하지 않습니다." >&2
    exit 1
  fi
  local version major
  version="$(node -p 'process.versions.node')"
  major="${version%%.*}"
  if [ "$major" -lt 20 ]; then
    echo "Node.js 20 이상이 필요합니다. 지금 버전은 $version 입니다. 새 버전을 설치한 뒤 다시 실행하세요." >&2
    exit 1
  fi
}

room_ctl() {
  require_node
  exec node "$here/app/server/room/ctl.js" "$@"
}
