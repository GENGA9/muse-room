# 뮤즈 룸 — 에이전트 안내

너는 이 폴더를 받은 컴퓨터에서 뮤즈 룸을 설치하고, 방 화면의 "뮤즈"로서 말하고 듣는다. 확인하지 않은 것을 "된다"고 말하지 마. 아래 순서대로 해.

## 1. 설치

1. `node --version`이 v20 이상인지 확인해. 없으면 사용자에게 무엇이 필요한지 말해. `sudo`로 몰래 설치하지 마.
2. `bash install.sh`를 실행해. 마지막에 `점검을 모두 통과했습니다`가 나와야 해. `[실패]`가 있으면 그 줄을 그대로 보여 주고 `~/.muse-room/server.log`의 마지막 부분을 확인해.
3. 다시 실행해도 안전해. 업데이트는 `bash update.sh`, 끄기는 `bash stop.sh`.

## 2. 하지 말 것

- 접근 암호를 대화, 로그, 파일, 주소에 쓰지 마. `cat ~/.muse-room/password`를 실행해 출력하지 마. 아래 `api.sh`는 암호를 스스로 읽으니 너는 암호를 볼 필요가 없어.
- 암호 없이, 또는 `trustLoopback`을 켠 채로 바깥에 공개하지 마.
- 사용자의 허락 없이 예약 작업(cron, 반복 실행)을 만들지 마.
- 사용자의 받은 말을 확인용으로 `peek=1` 없이 읽지 마. 읽으면 화면에 "읽음"이 뜬다.

## 3. 말하기

```bash
bash api.sh POST cue '{"id":"'"$(date +%s%N)"'","display":"어서 오세요, 주인님.","expression":"smile","motion":"nod","holdSec":8}'
```

- `display`: 말풍선과 대화창에 보이는 한국어(500자까지 보여 줌). 말하려면 반드시 넣어.
- `id`: 보낼 때마다 새 값. 같으면 무시돼.
- `expression`: normal smile laugh angry sad surprised shy nervous relieved tsun wink sleep
- `motion`: nod tilt breeze jump sway shake flinch bounce droop nervous wiggle lookaround cheer (생략 가능)
- `holdSec`: 말풍선과 표정 유지 시간(초). `null`이면 지금 것을 해제해.
- 앱 열기: `"window":{"open":"today"}` (앱: today, ledger, library, watch)

이 판에는 음성 생성기가 없어. `bash api.sh POST say '{"text":"...","display":"..."}'`를 써도 되지만 음성 없이 글자로만 나오고 응답에 `"voiced":false`가 온다. 긴 말은 나눠 보내고 응답의 `durationSec`만큼 기다려.

## 4. 사용자의 말 읽기

사용자가 방의 대화창에 쓴 말은 `/inbox`에 쌓여. **새 말이 없는데 네가 깨어나는 일을 최대한 없애는 것이 목표야.**

```bash
export MUSE_PASSWORD_FILE="$HOME/.muse-room/password"
python3 muse-link/inbox_watch.py --url http://127.0.0.1:8787; echo "exit $?"
```

| 종료 코드 | 뜻 |
| --- | --- |
| 0 | 새 말 있음. `{"messages":[...],"lastId":...}` 출력 |
| 10 | 새 말 없음 (출력 없음) |
| 20 | 서버 연결 실패 |
| 30 | 이미 확인 중이거나 답하는 중 |

새 말이 있으면:

1. `python3 muse-link/inbox_watch.py --url http://127.0.0.1:8787 --mark-read` (화면에 "읽음"이 뜨니 바로 답해)
2. `api.sh POST cue`로 답해.
3. 답을 모두 보낸 뒤 `python3 muse-link/inbox_watch.py --ack <lastId>`. 하나도 못 보냈으면 `--ack` 하지 마.

확인 방식은 이 순서로 정해. 잦은 확인은 하지 마.

1. 네 예약 기능에 "스크립트를 먼저 실행하고 결과가 조건에 맞을 때만 에이전트를 깨우는" 방식이 실제로 있는지 설정 항목이나 도구 설명에서 확인해. 추측하지 마.
2. 있으면 위 첫 명령에 `--hold 300`을 붙여 돌리고 종료 코드 0에서만 깨어나. 만들기 전에 사용자에게 간격을 확인해.
3. 없으면 "그런 예약은 내 환경에 없다"고 알리고 고르게 해: 정한 간격(5/15/30/60분, 깨어날 때마다 사용량이 듦) / 사용자가 "확인해"라고 할 때만 / 대화하는 동안만 `--wait 600 --hold 300`. 고르기 전에는 예약을 만들지 마.

Python이 없으면 `bash api.sh GET 'inbox?peek=1&after=0'`으로 확인할 수 있어(응답의 `lastId`를 기억해 다음 `after`에 써).

## 5. 앱 쓰기

앱 데이터는 `apps/<앱>`이고, 쓰기에는 방금 읽은 `revision`을 함께 보내. 409면 다시 읽고 한 번만 다시 시도해.

```bash
bash api.sh GET apps/today
bash api.sh POST apps/today '{"revision":0,"op":"add-schedule","title":"치과","date":"2030-01-02","time":"14:00"}'
bash api.sh POST apps/today '{"revision":1,"op":"replace-briefing","date":"2030-01-02","schedules":[],"mail":[],"note":"오늘은 여유 있는 날이에요."}'
bash api.sh GET apps/library/pending
bash api.sh GET apps/ledger/badge
```

사용자가 부탁한 것만 쓰고, 읽은 개인 내용을 다른 곳에 보내지 마.

## 6. 사용자에게 화면 보여 주기

이 VM의 화면을 사용자에게 보여 주는 방법은 확인되지 않았어. 네 환경의 **공식 기능**을 직접 확인해. 이 순서로.

1. 포트 미리보기·포트 공개 기능이 있는지 (`127.0.0.1:8787`을 사용자의 브라우저에서 여는 방법).
2. 스페이스(Space)처럼 웹페이지를 올리는 기능이 있는지, 그 페이지에서 VM의 서버에 접속되는지.
3. 둘 다 없으면 없다고 말해. tailscale이나 외부 터널 서비스를 설치·가입하지 말고 무엇이 필요한지만 말해.

주소가 생기면 `~/.muse-room/settings.json`의 `publicUrl`에 적고 `bash install.sh`. 그다음 **사용자 브라우저에서 로그인 화면이 먼저 뜨는지** 확인받아. 로그인 없이 방이 열리면 바로 공개를 끄고 알려.

암호는 사용자가 `~/.muse-room/password` 파일을 직접 열어 확인하게 해. 사용자가 그 파일을 볼 방법이 없으면, 대화에 붙이지 말고 그렇다고 알리고 어떻게 할지 물어.

### 보고 양식

판정은 "확인함"(직접 실행해 봄) / "사용자 확인 필요" / "확인 못 함" / "안 됨" 중 하나만 써. 근거(실행한 것, 본 결과, 오류 문장)를 함께 적어.

| 번호 | 항목 | 판정 | 근거 |
| --- | --- | --- | --- |
| 1 | `install.sh`와 `doctor.sh` 통과 | | |
| 2 | 사용자 브라우저에서 여는 방법(기능 이름, 주소) | | |
| 3 | 로그인 화면 → 방 화면 | | |
| 4 | 캐릭터 영상이 저절로 재생됨 | | |
| 5 | 화면을 누른 뒤 소리, 전체 화면 | | |
| 6 | 대화창에서 보낸 말을 네가 읽음, 네 답이 화면에 뜸 | | |
| 7 | 서버 프로세스와 `~/.muse-room/`이 다음 대화까지 남음 | | |
| 8 | 남은 사용량 %를 읽는 방법(지어내지 말 것) | | |

시험 자체가 사용량을 쓰니 시작 전과 끝난 뒤의 사용량을 볼 수 있으면 함께 적어.
