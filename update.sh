#!/usr/bin/env bash
set -euo pipefail
{
  . "$(dirname "${BASH_SOURCE[0]}")/common.sh"
  require_node
  if [ ! -e "$here/.git" ]; then
    echo "git으로 받은 폴더가 아니라 업데이트할 수 없습니다. README.md의 설치 방법으로 다시 받으세요." >&2
    exit 1
  fi
  git -C "$here" pull --ff-only
  exec bash "$here/install.sh" "$@"
}
