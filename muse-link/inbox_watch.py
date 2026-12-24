#!/usr/bin/env python3
import argparse
import contextlib
import json
import os
import sys
import time
from datetime import datetime
from email.utils import parsedate_to_datetime
from http.client import HTTPException
from pathlib import Path
from urllib.parse import urlencode, urlsplit
from urllib.request import Request, urlopen

try:
    import fcntl

    def lock_now(handle):
        fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)

except ImportError:
    import msvcrt

    def lock_now(handle):
        msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)

EXIT_NEW = 0
EXIT_ERROR = 1
EXIT_USAGE = 2
EXIT_NONE = 10
EXIT_UNREACHABLE = 20
EXIT_BUSY = 30

DEFAULT_STATE_FILE = "~/.muse-link/state.json"
MARK_READ_HOLD_SECONDS = 600
STATE_LOCK_TIMEOUT_SECONDS = 10
PASSWORD_SAFE_HOSTS = {"127.0.0.1", "localhost", "::1"}


class Unreachable(Exception):
    pass


class Rejected(Exception):
    pass


@contextlib.contextmanager
def file_lock(path, timeout):
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "a+b") as handle:
        deadline = time.monotonic() + timeout
        while True:
            try:
                lock_now(handle)
                break
            except OSError:
                if time.monotonic() >= deadline:
                    yield False
                    return
                time.sleep(0.05)
        yield True


class StateStore:
    def __init__(self, path):
        self.path = path
        self.watch_lock_path = path.with_name(path.name + ".watch.lock")
        self.state_lock_path = path.with_name(path.name + ".lock")

    @contextlib.contextmanager
    def locked(self):
        with file_lock(self.state_lock_path, STATE_LOCK_TIMEOUT_SECONDS) as acquired:
            if not acquired:
                raise RuntimeError("상태 파일 잠금을 얻지 못했습니다: " + str(self.state_lock_path))
            yield

    def load(self):
        try:
            text = self.path.read_text(encoding="utf-8")
        except FileNotFoundError:
            return None
        return json.loads(text)

    def save(self, state):
        temporary = self.path.with_name(f"{self.path.name}.{os.getpid()}.tmp")
        with open(temporary, "w", encoding="utf-8") as handle:
            json.dump(state, handle)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temporary, self.path)

    def read(self):
        with self.locked():
            return self.load()


def inbox_request(url, password_file):
    request = Request(url)
    if password_file:
        password = Path(password_file).expanduser().read_text(encoding="utf-8").strip()
        request.add_unredirected_header("Authorization", "Bearer " + password)
    return request


def fetch_page(base_url, after, peek, timeout, password_file):
    query = {"after": after}
    if peek:
        query["peek"] = 1
    try:
        with urlopen(inbox_request(f"{base_url}/inbox?{urlencode(query)}", password_file), timeout=timeout) as response:
            date_header = response.headers.get("Date")
            page = json.loads(response.read().decode("utf-8"))
        messages = [{"id": int(m["id"]), "text": str(m["text"]), "at": str(m["at"])} for m in page["messages"]]
        last_id = int(page["lastId"])
        has_more = bool(page["hasMore"])
        server_time = parsedate_to_datetime(date_header).timestamp() if date_header else time.time()
    except (OSError, HTTPException, ValueError, KeyError, TypeError) as error:
        raise Unreachable(f"{type(error).__name__}: {error}") from error
    return messages, last_id, has_more, server_time


def fetch_all(base_url, after, peek, timeout, password_file):
    collected = []
    while True:
        messages, last_id, has_more, server_time = fetch_page(base_url, after, peek, timeout, password_file)
        collected.extend(messages)
        if not has_more:
            return collected, server_time
        if last_id <= after:
            raise Unreachable("hasMore인데 lastId가 늘지 않습니다")
        after = last_id


def sent_at(message):
    return datetime.fromisoformat(message["at"].replace("Z", "+00:00")).timestamp()


def is_claimed(state):
    return state.get("claimedUntil", 0) > time.time()


def initialize_state(store, base_url, max_age, timeout, password_file):
    messages, server_time = fetch_all(base_url, 0, True, timeout, password_file)
    skipped = [m["id"] for m in messages if sent_at(m) < server_time - max_age]
    with store.locked():
        if store.load() is None:
            store.save({"ackedId": max(skipped, default=0), "deliveredId": 0})


def check_once(store, args, hold):
    if store.read() is None:
        initialize_state(store, args.url, args.max_age, args.timeout, args.password_file)
    state = store.read()
    if not args.mark_read and is_claimed(state):
        return EXIT_BUSY, []
    messages, _ = fetch_all(args.url, state["ackedId"], True, args.timeout, args.password_file)
    if messages and args.mark_read:
        messages, _ = fetch_all(args.url, state["ackedId"], False, args.timeout, args.password_file)
    if not messages:
        return EXIT_NONE, []
    with store.locked():
        state = store.load()
        if not args.mark_read and is_claimed(state):
            return EXIT_BUSY, []
        messages = [m for m in messages if m["id"] > state["ackedId"]]
        if not messages:
            return EXIT_NONE, []
        last_id = messages[-1]["id"]
        state["deliveredId"] = max(state["deliveredId"], last_id)
        if hold > 0:
            state["claimedId"] = last_id
            state["claimedUntil"] = time.time() + hold
        store.save(state)
    return EXIT_NEW, messages


def watch(store, args, hold):
    deadline = time.monotonic() + args.wait
    while True:
        try:
            status, messages = check_once(store, args, hold)
            failure = None
        except Unreachable as error:
            status, messages, failure = EXIT_UNREACHABLE, [], error
        remaining = deadline - time.monotonic()
        if status == EXIT_NEW or remaining <= 0:
            break
        time.sleep(min(args.interval, remaining))
    if failure:
        print(f"서버에 연결하지 못했습니다: {failure}", file=sys.stderr)
    if messages:
        print(json.dumps({"messages": messages, "lastId": messages[-1]["id"]}, ensure_ascii=False))
    return status


def acknowledge(store, message_id):
    with store.locked():
        state = store.load()
        if state is None or message_id > state["deliveredId"]:
            raise Rejected(f"{message_id}는 이 스크립트가 아직 내보낸 적 없는 id입니다")
        state["ackedId"] = max(state["ackedId"], message_id)
        if message_id >= state.get("claimedId", 0):
            state.pop("claimedId", None)
            state.pop("claimedUntil", None)
        store.save(state)
    return EXIT_NEW


def parse_arguments(argv):
    parser = argparse.ArgumentParser(
        description="PC cue 서버의 새 사용자 메시지를 확인합니다.",
        epilog="종료 코드: 0 새 메시지(JSON 출력) 또는 ack 성공, 10 새 메시지 없음, 20 연결 실패, "
        "30 다른 실행이 확인 중이거나 답하는 중, 2 잘못된 인자, 1 그 밖의 오류",
    )
    parser.add_argument("--url", default=os.environ.get("MUSE_URL"), help="서버 기준 주소 (환경변수 MUSE_URL)")
    parser.add_argument(
        "--state",
        default=os.environ.get("MUSE_STATE_FILE") or DEFAULT_STATE_FILE,
        help=f"상태 파일 (환경변수 MUSE_STATE_FILE, 기본 {DEFAULT_STATE_FILE})",
    )
    parser.add_argument(
        "--password-file",
        default=os.environ.get("MUSE_PASSWORD_FILE"),
        help="접근 암호 파일 (환경변수 MUSE_PASSWORD_FILE). 뮤즈 룸을 같은 컴퓨터에서 확인할 때 씁니다",
    )
    parser.add_argument("--ack", type=int, metavar="ID", help="답을 보낸 뒤 이 id까지 처리 완료로 저장")
    parser.add_argument("--mark-read", action="store_true", help="새 메시지를 가져오며 PC 화면에 읽음으로 표시")
    parser.add_argument("--wait", type=float, default=0, metavar="SECONDS", help="새 메시지가 올 때까지 기다릴 최대 시간")
    parser.add_argument("--interval", type=float, default=5, metavar="SECONDS", help="--wait 중 확인 간격 (기본 5)")
    parser.add_argument(
        "--hold",
        type=float,
        metavar="SECONDS",
        help=f"내보낸 뒤 ack 전까지 다른 확인을 30으로 끝내는 시간 (기본 0, --mark-read는 {MARK_READ_HOLD_SECONDS})",
    )
    parser.add_argument("--max-age", type=float, default=600, metavar="SECONDS", help="첫 실행 때 이보다 오래된 메시지는 건너뜀")
    parser.add_argument("--timeout", type=float, default=15, metavar="SECONDS", help="요청 하나의 제한 시간 (기본 15)")
    args = parser.parse_args(argv)
    if args.ack is None and not args.url:
        parser.error("--url 또는 환경변수 MUSE_URL이 필요합니다")
    if args.interval <= 0:
        parser.error("--interval은 0보다 커야 합니다")
    if args.url:
        args.url = args.url.rstrip("/")
    if args.url and args.password_file:
        parts = urlsplit(args.url)
        if parts.scheme != "https" and parts.hostname not in PASSWORD_SAFE_HOSTS:
            parser.error("암호는 https 주소나 이 컴퓨터의 주소로만 보냅니다")
    return args


def main(argv=None):
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(encoding="utf-8")
    args = parse_arguments(argv)
    store = StateStore(Path(args.state).expanduser())
    try:
        if args.ack is not None:
            return acknowledge(store, args.ack)
        hold = args.hold if args.hold is not None else (MARK_READ_HOLD_SECONDS if args.mark_read else 0)
        if args.mark_read and not args.wait:
            return watch(store, args, hold)
        with file_lock(store.watch_lock_path, 0) as acquired:
            if not acquired:
                return EXIT_BUSY
            return watch(store, args, hold)
    except Rejected as error:
        print(error, file=sys.stderr)
        return EXIT_USAGE
    except (OSError, RuntimeError, ValueError, KeyError, TypeError) as error:
        print(f"오류: {type(error).__name__}: {error}", file=sys.stderr)
        return EXIT_ERROR


if __name__ == "__main__":
    sys.exit(main())
