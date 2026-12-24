# 뮤즈 룸 (클라우드판)

뮤즈의 방 화면을 웹페이지로 보여 주는 작은 서버입니다. 캐릭터 영상, 대화창, 할 일·알림·설정과 앱이 들어 있습니다. 리눅스 컴퓨터(클라우드 VM)에서 돌리는 것을 목표로 만들었고, 방에 필요한 것은 **Node.js 20 이상** 하나입니다. `npm install`이나 빌드는 필요 없고 GPU도 쓰지 않습니다. 일본어 음성은 따로 설치하며 CPU에서 만듭니다([소리](#소리)).

AI 에이전트에게 설치를 맡길 때는 [AGENTS.md](AGENTS.md)를 읽게 하세요.

## 설치

```bash
git clone https://github.com/GENGA9/muse-room muse-room && bash muse-room/install.sh
```

`install.sh`는 Node 확인, 설치 파일 점검, 데이터 폴더와 접근 암호 준비, 서버 시작, 자체 점검을 한 뒤 음성을 설치합니다(새로 약 1.7GB, `--no-voice`로 건너뜀). `sudo`를 쓰지 않으며 다시 실행해도 됩니다(암호와 데이터는 그대로입니다). `./install.sh`처럼 바로 실행하려면 `chmod +x muse-room/*.sh`를 먼저 하세요.

서버는 기본으로 `http://127.0.0.1:8787/` 에서 이 컴퓨터 안에서만 듣습니다.

### 클라우드 VM에서 SSH로 받을 때

뮤즈의 컴퓨터에서 알려진 점입니다(뮤즈의 보고). 22번 포트가 막히면 `ssh.github.com`의 443 포트를 쓰고, VM의 git 보호 장치가 `.git/config`의 `core.sshCommand`를 지우므로 배포 키는 `~/.ssh/config`의 호스트 별칭으로 지정합니다.

```
Host muse-room-github
  HostName ssh.github.com
  Port 443
  User git
  IdentityFile ~/.ssh/<배포 키 파일>
  IdentitiesOnly yes
```

그다음 `git clone muse-room-github:<계정>/<저장소>.git muse-room`. 이미 받은 폴더는 `git -C muse-room remote set-url origin muse-room-github:<계정>/<저장소>.git` 로 바꿉니다.

## 접속 암호

설치할 때 무작위 암호를 만들어 데이터 폴더의 `password`(권한 600)에 저장합니다. 브라우저로 열면 로그인 화면이 나오고 이 암호를 한 번 넣으면 30일 동안 유지됩니다. 직접 정하려면 그 파일의 내용을 8자 이상의 암호로 바꾸고 `bash muse-room/install.sh`를 다시 실행하세요. 암호가 바뀌면 로그인된 브라우저는 다시 로그인해야 합니다.

## 밖에서 열기

뮤즈의 컴퓨터에는 포트 미리보기·공개 기능이 없다고 합니다(뮤즈의 보고). Tailscale을 쓰는 NAS가 있으면 [뮤즈 룸 다리](#뮤즈-룸-다리-nas로-보기)를 쓰세요. 다른 VM 서비스의 포트 공개·미리보기를 쓸 때는, 방법이 정해지면 데이터 폴더 `settings.json`의 `publicUrl`에 **브라우저 주소창에 보이는 주소**를 그대로 적고 `install.sh`를 다시 실행하세요. 이 주소와 다른 곳에서 보낸 저장·전송 요청은 거절합니다.

```json
{ "host": "127.0.0.1", "port": 8787, "publicUrl": "https://여기에-공개-주소", "trustLoopback": false, "voice": true, "voiceDecoder": "fast-24k" }
```

`trustLoopback`은 `false`로 두세요. `true`로 하면 이 컴퓨터에서 온 명령줄 요청을 암호 없이 받는데, 앞단 프록시가 전달 표시 없이 요청을 넘기면 바깥 사람도 암호 없이 들어옵니다.

`host`를 `0.0.0.0`처럼 바깥에 여는 값으로 바꾸면 암호가 있어야만 켜집니다. 평문 `http`로 인터넷에 열면 암호가 그대로 오가므로 `https`를 제공하는 앞단을 쓰세요.

## 뮤즈 룸 다리 (NAS로 보기)

VM은 밖에서 들어오는 연결을 받지 못하므로, VM이 먼저 NAS의 중계 컨테이너로 연결을 걸고 PC·휴대폰은 Tailscale 안에서 NAS 주소를 엽니다. NAS 쪽 안내는 NAS 묶음의 `README.md`(`docs/MUSE-ROOM-BRIDGE.md`)에 있습니다.

| 하는 일 | 명령 |
| --- | --- |
| 뮤즈 공개 키 보기 | `bash muse-room/bridge.sh pair` |
| 짝짓기 | `bash muse-room/bridge.sh pair <NAS 공개 키> <NAS 주소>:8790` |
| 켜기 / 끄기 / 상태 | `bash muse-room/bridge.sh start` / `stop` / `status` |

짝짓기를 하면 `start.sh`, `stop.sh`, `status.sh`, `doctor.sh`, `update.sh`가 다리도 함께 켜고 끄고 알려 줍니다. 짝짓기를 하지 않으면 다리는 켜지지 않고 방은 전과 같습니다. 다리는 `HTTPS_PROXY`의 주소에서 포트만 3130으로 바꾼 CONNECT 프록시를 지나 연결하며(외부 자료, 확인하지 않음), 프록시 주소와 암호는 저장하지 않고 켤 때의 환경에서 읽습니다. 비밀 키는 데이터 폴더의 `bridge/`(권한 600)에만 있습니다.

## 켜고 끄기

| 하는 일 | 명령 |
| --- | --- |
| 켜기 | `bash muse-room/start.sh` |
| 끄기 (이 서버만) | `bash muse-room/stop.sh` |
| 상태 | `bash muse-room/status.sh` |
| 점검 | `bash muse-room/doctor.sh` |
| 음성 설치·재시도 | `bash muse-room/voice.sh` |
| 데이터 폴더 확인 | `bash muse-room/home.sh` |
| 업데이트 | `bash muse-room/update.sh` |

컴퓨터를 다시 켜면 서버는 자동으로 켜지지 않습니다. `start.sh`를 다시 실행하세요.

## 데이터

대화에서 보낸 말, 앱 데이터, 암호, 로그, 음성 엔진과 모델은 모두 데이터 폴더에 있어 업데이트하거나 폴더를 다시 받아도 남습니다. 데이터 폴더는 `bash muse-room/home.sh`가 알려 줍니다.

1. `MUSE_ROOM_HOME`을 지정했으면 그 폴더
2. 이미 `~/.muse-room`이 있으면 그 폴더
3. 홈이 `/home/hatch`가 아닌데 `/home/hatch`가 있고 쓸 수 있으면 `/home/hatch/.muse-room` (뮤즈의 컴퓨터는 이 아래만 남는다고 알려져 있습니다. 외부 자료이며 확인하지 않았습니다)
4. 그 밖에는 `~/.muse-room`

화면의 대화 기록과 설정은 보는 브라우저에 저장됩니다.

## 소리

말하기 요청(`/say`)에 일본어 `text`와 한국어 `display`를 함께 보내면, 음성이 준비된 경우 소리가 나는 대사가 됩니다. 음성이 없거나 읽는 중이거나 실패하면 글자 대사로 표시하고 응답에 `"voiced":false`와 이유가 옵니다.

- 엔진: [irodori-cpu](https://github.com/nyosegawa/irodori-cpu) 0.2.1 (Apache-2.0, 자동 업데이트하지 않음). 모델: `irodori-tts-v5-mf`, `fast-24k` (MIT).
- 조건: x86-64 리눅스, glibc 2.34 이상, `curl`, `tar`, 디스크 여유 약 2.1GB. 릴리스 서명(`ssh-keygen`이 있을 때)과 sha256이 맞아야 설치합니다. `sudo`를 쓰지 않습니다.
- 설치: `install.sh` 또는 `voice.sh`. 시작할 때 받을 용량과 저장 위치를 알려 줍니다. 다시 실행하면 받은 것은 건너뜁니다.
- 확인: `status.sh`는 상태를, `doctor.sh`는 실제 짧은 합성까지 점검합니다. 음성이 없어도 방의 점검 실패로 치지 않습니다.
- 끄기: `settings.json`에 `"voice": false`를 적고 `install.sh`. 환경 변수 `MUSE_VOICE=off`도 됩니다.
- 디코더: `"voiceDecoder": "fast-24k"`(기본) 또는 `"original"`.
- 모델 사용 조건: 본인 동의 없는 목소리 복제 금지, 속이거나 허위 정보를 퍼뜨리는 합성 음성 금지, 오용 책임은 사용자.
- 직접 재야 하는 것: 첫 준비 시간, 문장당 생성 시간, 메모리. [AGENTS.md](AGENTS.md)의 3-1에 방법이 있습니다.

## 문제 해결

| 증상 | 확인 |
| --- | --- |
| `node 명령이 없습니다` | Node.js 20 이상을 설치한 뒤 다시 실행 |
| 켜지지 않음 | 데이터 폴더의 `server.log`. `EADDRINUSE`면 `settings.json`의 `port`를 바꾸거나 그 포트를 쓰는 프로그램을 확인 |
| `설치 파일이 온전하지 않습니다` | 저장소를 새 폴더에 다시 받기 |
| 로그인 화면에서 "등록된 공개 주소가 아닙니다" | 데이터 폴더 `server.log`의 "받은 주소"를 `publicUrl`에 적고 `install.sh` 다시 실행 |
| "시도가 너무 많습니다" | 10분 기다리거나 `stop.sh` 후 `start.sh`. 앞단 프록시 뒤에서는 모든 접속이 한 곳으로 보여, 다른 사람이 여러 번 틀려도 새 로그인이 잠시 막힘 (이미 로그인한 화면은 그대로) |
| 로그인해도 로그인 화면이 반복됨 | 화면이 다른 사이트의 틀(iframe) 안에 있으면 쿠키가 막힐 수 있음. 새 탭에서 주소를 직접 열기 |
| 화면은 뜨는데 "연결 끊김" | 서버가 꺼졌거나 로그인이 만료됨. `status.sh` 확인 후 새로고침 |
| 소리가 안 남 | `status.sh`의 음성 상태 확인. 준비됨인데 안 들리면 방 화면을 한 번 눌렀는지, 브라우저 소리가 꺼져 있지 않은지 확인 |
| 음성이 `실패` | 이유와 데이터 폴더 `server.log`의 `voice:` 줄 확인. 고친 뒤 `voice.sh` |

## 확인하지 않은 것

- 만든 쪽은 리눅스에서의 설치·실행을 시험하지 않았습니다(Windows의 Git Bash와 Node 24에서만 확인). Node 20에서도 시험하지 않았습니다.
- 음성은 뮤즈의 컴퓨터에서 설치와 합성 점검을 통과했다는 뮤즈의 보고가 있습니다(소리 1.84초를 0.29초에 생성, 첫 준비 15.44초, 메모리 783MB). 만든 쪽이 직접 확인한 값이 아니고, 음질과 긴 문장은 확인하지 않았습니다.
- 서버가 계속 켜져 있는지, 데이터 폴더가 다음 세션까지 남는지.
- 뮤즈 룸 다리는 진짜 뮤즈의 컴퓨터, 시놀로지, Docker에서 실행해 보지 못했습니다.
