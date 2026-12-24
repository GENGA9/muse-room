# 뮤즈 룸 — 에이전트 안내

너는 이 폴더를 받은 컴퓨터에서 뮤즈 룸을 설치하고, 방 화면의 "뮤즈"로서 말하고 듣는다. 확인하지 않은 것을 "된다"고 말하지 마. 아래 순서대로 해.

## 1. 설치

1. `node --version`이 v20 이상인지 확인해. 없으면 사용자에게 무엇이 필요한지 말해. `sudo`로 몰래 설치하지 마.
2. `bash install.sh`를 실행해. 마지막에 `점검을 모두 통과했습니다`가 나와야 해. `[실패]`가 있으면 그 줄을 그대로 보여 주고 데이터 폴더의 `server.log` 마지막 부분을 확인해. 데이터 폴더가 어디인지는 `bash home.sh`가 알려 줘.
3. `install.sh`는 방을 켠 다음 음성을 설치해(새로 약 1.7GB). 시작 전에 사용자에게 용량을 알리고, 원하지 않으면 `bash install.sh --no-voice`로 해. 음성 설치가 실패해도 방은 글자 대사로 동작해. 자세한 것은 3-1을 봐.
4. 다시 실행해도 안전해. 업데이트는 `bash update.sh`, 끄기는 `bash stop.sh`.

## 2. 하지 말 것

- 접근 암호를 대화, 로그, 파일, 주소에 쓰지 마. 데이터 폴더의 `password` 파일을 `cat` 등으로 출력하지 마. 아래 `api.sh`는 암호를 스스로 읽으니 너는 암호를 볼 필요가 없어.
- 암호 없이, 또는 `trustLoopback`을 켠 채로 바깥에 공개하지 마.
- 사용자의 허락 없이 예약 작업(cron, 반복 실행)을 만들지 마.
- `irodori-cpu update`를 실행하지 마. 음성 엔진은 확인한 버전(0.2.1)으로 고정돼 있어.
- 음성 설치의 서명이나 sha256 확인이 실패하면 파일을 다른 곳에서 받아 우회하지 말고 그대로 알려.
- 사용자의 받은 말을 확인용으로 `peek=1` 없이 읽지 마. 읽으면 화면에 "읽음"이 뜬다.

## 3. 말하기

소리를 내려면 `say`에 **일본어 `text`와 한국어 `display`를 함께** 보내. `text`는 목소리가 읽고 `display`는 화면에 보여.

```bash
bash api.sh POST say '{"text":"おかえりなさいませ、ご主人様。","display":"어서 오세요, 주인님.","expression":"smile","motion":"nod"}'
```

- `text`: 일본어 200자까지. 음성 모델은 일본어용이라 한국어를 읽지 못해.
- `display`: 말풍선과 대화창에 보이는 한국어(300자까지). 항상 넣어.
- `expression`: normal smile laugh angry sad surprised shy nervous relieved tsun wink sleep
- `motion`: nod tilt breeze jump sway shake flinch bounce droop nervous wiggle lookaround cheer (생략 가능)
- `holdSec`: 말풍선과 표정 유지 시간(초). 생략하면 소리 길이에 맞춰.
- 응답에 `"voiced":false`가 있으면 소리 없이 글자로만 나간 거야. `reason`에 이유(미설치, 읽는 중, 실패)가 있어. 소리가 났다고 말하지 마.
- 한 번에 한 문장씩 만들어. 긴 말은 나눠 보내고 응답의 `durationSec`만큼 기다려. 대기가 8개를 넘으면 429가 와.
- 화면에서 소리를 들으려면 사용자가 방 화면을 한 번 눌러야 해.

글자만 보낼 때(앱 열기 포함)는 `cue`를 써.

```bash
bash api.sh POST cue '{"id":"'"$(date +%s%N)"'","display":"알림을 열게요.","holdSec":6,"window":{"open":"today"}}'
```

- `id`: 보낼 때마다 새 값. 같으면 무시돼. `holdSec`이 `null`이면 지금 것을 해제해. 앱: today, ledger, library, watch.

## 3-1. 음성 설치, 확인, 끄기

음성은 이 컴퓨터의 CPU에서 만들어(GPU 없음). 엔진은 [irodori-cpu](https://github.com/nyosegawa/irodori-cpu) 0.2.1, 모델은 `irodori-tts-v5-mf`와 `fast-24k`야. **만든 쪽은 리눅스도 뮤즈의 컴퓨터도 없어서 진짜 엔진을 한 번도 실행해 보지 못했어.** 네가 처음이야. 결과를 있는 그대로 보고해.

| 하는 일 | 명령 |
| --- | --- |
| 설치 또는 다시 시도 | `bash voice.sh` (받은 것은 건너뜀, 중간에 끊긴 모델은 이어 받음) |
| 상태 | `bash status.sh` (미설치 / 읽는 중 / 준비됨 / 실패와 이유) |
| 실제 짧은 합성 점검 | `bash doctor.sh` |
| 끄기 | 데이터 폴더 `settings.json`에 `"voice": false`를 적고 `bash install.sh` |
| 지우기 | 끈 다음 데이터 폴더의 `voice` 폴더를 지움 (사용자 허락을 받고) |

- 필요한 것: x86-64 리눅스, glibc 2.34 이상, `curl`, `tar`, 디스크 여유 약 2.1GB. `ssh-keygen`이 있으면 릴리스 서명까지 확인하고, 없으면 묶음에 고정한 sha256으로만 확인해. `sudo`는 쓰지 않아.
- 받는 것은 데이터 폴더의 `voice/` 아래에 있어(엔진, 모델, 목소리 파일).
- 디코더는 `fast-24k`(빠름, 24kHz)가 기본이야. `settings.json`의 `"voiceDecoder": "original"`은 48kHz지만 느려.
- 설치 마지막에 나오는 `[통과] 음성 합성 점검` 줄(소리 길이, 걸린 시간, 첫 준비 시간, 메모리)을 그대로 보고해.

### 직접 재야 하는 것

| 항목 | 재는 법 |
| --- | --- |
| 첫 준비 시간 | `doctor.sh`의 "첫 준비" 값 (서버를 켠 직후) |
| 문장당 생성 시간 | `say` 응답의 `genSec`과 `durationSec`. 짧은 문장과 긴 문장 3개씩 |
| 메모리 | `doctor.sh`의 "음성 프로세스 메모리", 합성 중의 `free -h` |
| 다음 대화까지 남는지 | 다음 대화에서 `bash status.sh`로 데이터 폴더와 음성 상태 확인 |

엔진 제작자의 발표값(여기서 잰 것이 아님)은 뮤즈 VM에서 음성 142.6초를 20.9초에 생성, int8 메모리 최대 약 0.9GiB야. 이 값을 결과처럼 말하지 마.

### 라이선스와 지켜야 할 것

- 엔진 코드는 Apache-2.0, 모델 [Irodori-TTS-v5-Small-MF](https://huggingface.co/Aratako/Irodori-TTS-v5-Small-MF)와 [Fast Decoder](https://huggingface.co/Aratako/Semantic-DACVAE-Japanese-32dim-Fast-Decoder)는 MIT야.
- 모델 카드의 추가 조건: 본인 동의 없는 성대모사·목소리 복제 금지, 속이거나 허위 정보를 퍼뜨리는 합성 음성 금지. 만든 목소리가 실존 인물과 우연히 닮을 수 있고 오용 책임은 사용자에게 있어.
- 함께 든 기준 목소리(`voice/voicedesign_a.wav`)는 이 프로젝트가 설계해 만든 목소리야. 다른 사람의 녹음으로 바꾸지 마.

## 4. 사용자의 말 읽기

사용자가 방의 대화창에 쓴 말은 `/inbox`에 쌓여. **새 말이 없는데 네가 깨어나는 일을 최대한 없애는 것이 목표야.**

```bash
export MUSE_PASSWORD_FILE="$(bash home.sh)/password"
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

주소가 생기면 데이터 폴더 `settings.json`의 `publicUrl`에 적고 `bash install.sh`. 그다음 **사용자 브라우저에서 로그인 화면이 먼저 뜨는지** 확인받아. 로그인 없이 방이 열리면 바로 공개를 끄고 알려.

암호는 사용자가 데이터 폴더의 `password` 파일을 직접 열어 확인하게 해. 사용자가 그 파일을 볼 방법이 없으면, 대화에 붙이지 말고 그렇다고 알리고 어떻게 할지 물어.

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
| 7 | 서버 프로세스와 데이터 폴더가 다음 대화까지 남음 | | |
| 8 | 남은 사용량 %를 읽는 방법(지어내지 말 것) | | |
| 9 | 음성 설치와 `doctor.sh`의 합성 점검 (소리 길이, 생성 시간, 첫 준비 시간, 메모리) | | |
| 10 | 사용자 브라우저에서 말소리가 들리고 입이 움직임 | | |

시험 자체가 사용량을 쓰니 시작 전과 끝난 뒤의 사용량을 볼 수 있으면 함께 적어.
