---
name: muse-room-space
description: Meta Muse 스페이스 안에 '뮤즈 룸' 1단계(방 화면·대화·목소리·사용량)를 설치하고 업데이트하는 안내. 사용자가 캐릭터 그림을 붙이고 '이 그림으로 메이드를 교체해 줘'라고 하거나 메이드 표정에 영상을 넣어 달라고 할 때도 이 문서의 9번을 따른다. 기존 시험 스페이스와 방 데이터는 건드리지 않는다.
---

# 뮤즈 룸 — 스페이스판 1단계 설치·업데이트 안내

이 문서는 Meta Muse 에이전트가 스페이스 안에 **뮤즈 룸**을 새로 만들고, 단계별 영상과 `irodori-cpu` 일본어 목소리, 사용량 표시를 연결하는 절차다. 확인하지 않은 항목을 된다고 보고하지 마라.

## 핵심 구조와 실측 한도

- 스페이스 서버 액션은 호출마다 새로 시작하고 VM의 `127.0.0.1`에 닿지 못한다.
- `<SPACE>/shared/`는 VM 스크립트가 쓰고 스페이스 privileged 핸들러가 읽기만 한다(액션에서 쓰면 `EROFS`).
- 스페이스 → 뮤즈 전달은 DB(`room_turns`)와 `ctx.agent.spawnTask`만 쓴다.
- 에이전트가 부르는 액션(`saveReply`, `voiceReady`, `viewAttachment`)은 `ctx.invalidateQueries()`를 부르지 않는다(부르면 화면이 새로고침된다).
- 영상은 **번들에 가져오기(import)** 해서 `assets/<이름>-<해시>` 주소로 재생한다. `shared/`의 영상은 주소로 열 수 없고, `public` 폴더 방식은 확인된 적이 없다.
- 번들 파일 하나는 **16,777,216바이트**까지만 재생된다. 넘으면 빌드는 되지만 재생이 실패한다. 설치 스크립트가 넘는 파일을 거부한다.
- 2026-12-26 실제 스페이스에서 0→1→2→3단계가 모두 빌드·게시·재생되는 것을 확인했다(저장소 커밋 `d3a18b6` 판, 그때 3단계 번들 미디어 합계 229,291,833바이트). 4단계(레거시)는 실제 스페이스에서 확인한 적이 없다. 스크립트는 전체 미디어 합계 한도를 **2,000,000,000바이트(2GB)**로 둔다. 롤플레잉 그림(배경 75장 36,620,578바이트, 인물 330장 54,319,554바이트)과 배경음악 23곡(21,239,118바이트)은 영상 단계와 상관없이 번들에 들어간다. 미리 만든 짧은 음성(대사·감정 소리·입장 인사)은 번들에 들어가지 않고 `<SPACE>/shared/prerecorded-voice/`에 둔다. **이번 판을 개발 PC에서 2026-12-26에 잰 값(실제 스페이스 빌드·게시는 아직 확인하지 않음)**: 번들 미디어(장면 파일 + 롤플레잉 그림·음악)는 0단계 112,179,250바이트, 1단계 122,046,219바이트, 2단계 217,689,916바이트(`seated-v3` 전체), 기본 설치인 3단계 256,330,009바이트(엎드린 자세 `prone-v2` 38,640,093바이트 추가)다. 화면 코드까지 든 `client/` 폴더 전체는 0·1·2·3단계가 113,217,506 / 123,086,154 / 218,732,596 / 257,376,928바이트다. 빌드·게시·재생이 막히면 실패한 단계와 `totalBytes`·`largestFile`·오류 문구를 그대로 알려 달라.
- 액션이 파일을 읽어 돌려주는 크기는 12MB는 되고 13MB는 실패했다.
- PC 실기기에서 `requestFullscreen`은 permissions policy로 거부됐다.
- 아직 옮기지 않은 앱(오늘 보드·가계부·서재·지켜보기)은 메뉴에 넣지 않고, 그 앱을 여는 배경 자리(책장)도 만들지 않는다.
- 설정의 [모드]에서 **앉은 자세(`seated`, 기본)**와 **엎드린 자세(`prone`, 영상 폴더 `prone-v2`)**를 고른다. 고른 모드는 저장되어 새로고침해도 유지된다. `prone-v2` 영상이 설치에 없으면(옛 저장소 판) '엎드린 자세'는 '준비 중'으로 눌리지 않는다.
- 설정의 [메이드]에서 기본 뮤즈와 등록한 표정 그림 세트를 고른다. 그림 세트는 VM 스크립트가 `<SPACE>/shared/maids/`에 등록하고 화면은 읽기만 한다. 만드는 순서는 [MAID-PROMPT.md](MAID-PROMPT.md)에 있다. 등록한 세트에는 표정마다 짧은 영상을 하나씩 더할 수 있고(선택), 그 순서는 [MAID-VIDEO-PROMPT.md](MAID-VIDEO-PROMPT.md)에 있다.
- 가까이(`close`)·옛 엎드린 영상(`prone-v1`)·독립 아바타는 레거시로 설정 화면에서 숨긴다. 가까이는 4단계를 설치했을 때 주소의 `?scene=close`로 열린다. `prone-v1`은 설치하지 않는다.

## 0. 저장소 받기 또는 최신화

방 저장소는 `~/workspace/muse-room`에 두고, 스페이스판은 그 안의 `space/` 폴더다. 영상은 저장소의 `web/home-clips`를 그대로 쓰므로 저장소에 두 번 들어 있지 않다.

### ssh 설정 링크 확인 (받기 전에 먼저)

`$HOME/.ssh/config` 링크가 사라지면 ssh 별칭을 못 찾아 `pull`·`clone`이 `Could not read from remote repository`로 막힐 수 있다. 아래 명령을 먼저 실행한다. 설정이 정상으로 있으면(링크가 아니어도) 아무것도 바꾸지 않는다. 없거나 끊긴 링크일 때만, 계속 남는 홈의 원본 설정 파일로 링크를 다시 건다. 원본 위치 `/home/hatch/.ssh/config`는 추정이므로, 그 파일이 있고 저장소 원격 주소의 ssh 별칭이 그 안에 `Host`로 있을 때만 쓴다. 아직 clone 전이면 `https://github.com/GENGA9/muse-room.git`를 실제 주소로 바꿔 실행한다.

```sh
REPO_DIR="$HOME/workspace/muse-room"
SSH_CONFIG="$HOME/.ssh/config"
SSH_ORIGINAL="/home/hatch/.ssh/config"
if [ -e "$SSH_CONFIG" ]; then
  echo "ssh 설정: 있음, 그대로 둠"
else
  REMOTE_URL=$(git -C "$REPO_DIR" remote get-url origin 2>/dev/null || echo "https://github.com/GENGA9/muse-room.git")
  SSH_HOST=
  NOT_SSH=
  case "$REMOTE_URL" in
    ssh://*) SSH_HOST=${REMOTE_URL#ssh://}; SSH_HOST=${SSH_HOST%%/*}; SSH_HOST=${SSH_HOST#*@}; SSH_HOST=${SSH_HOST%%:*} ;;
    *://*) NOT_SSH=1 ;;
    *:*) SSH_HOST=${REMOTE_URL%%:*}; SSH_HOST=${SSH_HOST#*@} ;;
  esac
  if [ -n "$NOT_SSH" ]; then
    echo "ssh 설정: 원격 주소가 ssh가 아니라 해당 없음"
  elif [ -n "$SSH_HOST" ] && [ -f "$SSH_ORIGINAL" ] && awk -v h="$SSH_HOST" 'tolower($1)=="host"{for(i=2;i<=NF;i++)if($i==h)f=1}END{exit !f}' "$SSH_ORIGINAL"; then
    if [ -L "$SSH_CONFIG" ]; then echo "끊긴 링크의 이전 대상: $(readlink "$SSH_CONFIG")"; fi
    if ln -sfn "$SSH_ORIGINAL" "$SSH_CONFIG" && [ -e "$SSH_CONFIG" ]; then
      echo "ssh 설정: 사라진 링크를 다시 걸었음"
    else
      echo "멈춤: ssh 설정 링크를 걸지 못함"
    fi
  else
    echo "멈춤: 원본 설정 파일이 없거나 원격 주소의 별칭이 그 안에 없음"
  fi
fi
```

- `멈춤`이 나오면 링크를 손으로 만들지 말고 아래 명령으로 넘어가지 않는다. 그 문구를 그대로 보고한다.
- 이 '사라진 링크 다시 걸기'는 사용자가 미리 승인했으므로 묻지 않고 하고 이어 간다. 했으면 보고에 적는다. **승인은 여기까지다.** 키 만들기·복사, 설정 내용·권한·`known_hosts`·원격 주소·별칭 변경, 있는 파일 덮어쓰기, `~/.ssh` 폴더 만들기는 승인되지 않았다. 설정 파일의 내용과 키는 출력하지 않는다(별칭은 있음/없음으로만 확인).
- 링크를 다시 건 뒤에도 `pull`이 실패하면 반복하지 말고 오류 문구를 그대로 보고한다. 링크가 정상인데 나는 `Connection reset`은 프록시 쪽의 일시 문제일 수 있다(확인된 원인은 아니다).

### 받기

```sh
REPO_DIR="$HOME/workspace/muse-room"
if [ -d "$REPO_DIR/.git" ]; then
  git -C "$REPO_DIR" pull -q --ff-only
else
  git clone -q --depth 1 "https://github.com/GENGA9/muse-room.git" "$REPO_DIR"
fi
git -C "$REPO_DIR" log -1 --format='%h %cI %s'
ls "$REPO_DIR/space"
```

- 이미 받아 둔 clone이 다른 곳에 있으면 새로 받지 말고 그 폴더를 `REPO_DIR`로 써서 `pull`한다(위 'ssh 설정 링크 확인'의 `REPO_DIR`도 그 폴더로 바꾼다).
- 설치돼 있는 원격 주소와 `~/.ssh/config`의 ssh 별칭은 바꾸지 않는다. `pull`이 실패하면 키나 암호를 출력하지 말고 오류 문구를 그대로 보고한다.
- `space/` 폴더가 없으면 저장소에 스페이스판이 아직 올라오지 않은 것이므로 멈추고 보고한다.

이 문서에서 `<REPO>`는 `$REPO_DIR/space`다. 단독 묶음(영상까지 든 폴더)을 따로 받았다면 그 폴더가 `<REPO>`다.

## 1. 새 스페이스 '뮤즈 룸' 만들기

- 스페이스 도구로 이름이 **`뮤즈 룸`**인 새 TypeScript 스페이스를 만든다.
- **기존 시험 스페이스와 기존 방 데이터(`$HOME/.muse-room` 등)는 지우거나 덮어쓰지 않는다.**
- 새 스페이스 폴더의 절대 경로를 확인한다(아래에서 `<SPACE>`).

## 2. 틀 파일 구조 먼저 확인 (다르면 멈추고 보고)

파일을 덮어쓰기 전에 `<SPACE>` 안의 틀 파일 목록을 확인한다.

예상되는 틀 파일:
- `client/src/main.tsx`
- `client/src/api.ts`
- `client/src/App.tsx`
- `client/src/theme.css`
- `server/src/actions.ts`
- `server/src/schema.ts`
- `drizzle/0001_initial.sql` (또는 첫 마이그레이션 파일)
- `package.json`, `space.json`

**틀 파일 이름이나 폴더 구조가 위와 다르면 추측으로 지우거나 고치지 말고, `<SPACE>`의 파일 목록을 그대로 사용자에게 보고하고 멈춘다.**

## 3. 파일 덮어쓰기

| 복사할 파일 (`<REPO>` 기준) | 대상 (`<SPACE>/`) | 비고 |
| --- | --- | --- |
| `client/src/App.tsx`, `viewer-entry.ts`, `space.css` | `client/src/` | 화면 껍데기와 스페이스 전용 배치 |
| `client/src/scene-media.ts`, `media-types.d.ts` | `client/src/` | 영상 목록(처음에는 빈 표)과 `mp4`·`webp`·`png`·`svg`·`m4a` 타입 선언 |
| `client/src/viewer/` | `client/src/viewer/` | 뮤즈 룸 화면 코드 |
| `client/src/line-voice.ts` | `client/src/` | 짧은 대사 음성 목록(처음에는 빈 표). `App.tsx`가 불러오므로 함께 복사하고, 음성은 5번의 `stage-videos.mjs`가 채운다 |
| `client/src/emotion-voice.ts` | `client/src/` | 감정 소리 목록(처음에는 빈 표). `App.tsx`가 불러오므로 함께 복사하고, 소리는 5번의 `stage-videos.mjs`가 채운다 |
| `client/src/roleplay-art.ts`, `client/src/art/` 폴더 전체 | `client/src/` | 롤플레잉 장소 배경·인물 그림, 배경음악(`art/music/*.m4a`)과 그 목록. `App.tsx`가 불러오므로 함께 복사한다 |
| `server/src/actions.ts`, `attachments.ts`, `routines.ts`, `privileged.ts`, `prompt.ts`, `schema.ts` | `server/src/` | 서버 액션과 DB 스키마. `attachments.ts`는 대화 첨부, `routines.ts`는 할 일 창의 루틴 요청을 처리한다 |
| `server/src/roleplay-actions.ts`, `roleplay-core.ts`, `roleplay-card-pack.ts` | `server/src/` | 롤플레잉 액션과 시나리오 카드 데이터. `roleplay-card-pack.ts`가 빠지면 빌드가 `Cannot find module './roleplay-card-pack'`으로 실패한다 |
| `server/src/roleplay/` 폴더 전체 | `server/src/roleplay/` | 롤플레잉 진행 코드·기본 세계·엔진. `LICENSE`·`NOTICE`도 함께 둔다 |
| `server/src/config.json` | `server/src/config.json` | 아래 경로 수정 |
| `drizzle/0002_muse_room.sql` | `drizzle/` | 첫 마이그레이션 뒤 번호 유지 |
| `drizzle/0003_muse_roleplay.sql` | `drizzle/` | 롤플레잉 표(`roleplay_sessions`, `roleplay_worlds`) |
| `drizzle/0004_muse_attachments.sql` | `drizzle/` | 대화 첨부 표(`room_attachments`, `room_turn_attachments`) |
| `drizzle/0005_muse_routines.sql` | `drizzle/` | 루틴 사본과 확인 시각, 부탁 상태를 저장하는 표·인덱스·트리거 |

**덮어쓰지 말 것(틀 유지):** `client/src/main.tsx`, `client/src/api.ts`, `client/src/spaceTarget.ts`, `package.json`(`<REPO>/package.json`은 스크립트용이라 복사하지 않는다), 빌드 설정, `drizzle/0001_*.sql`, `space.json`의 `slug`/`platformVersion`/`entry`/`runtime`.

추가 작업:
1. `<SPACE>/server/src/config.json`의 `install.spaceDir`를 `<SPACE>`로, `install.scriptsDir`를 `<REPO>/scripts`로, `install.voiceHome`을 방 데이터 폴더(기본 `$HOME/.muse-room`. 옛 방을 `MUSE_ROOM_HOME`으로 다른 폴더에 설치했거나, `$HOME/.muse-room`이 없고 `/home/hatch/.muse-room`이 있으면 그 폴더)의 **절대 경로**로 맞춘다.
2. `<SPACE>/space.json`의 `name`을 `"뮤즈 룸"`, `description`을 `"뮤즈와 방에서 글과 목소리로 대화하는 스페이스"`로 맞춘다.
3. 공유 폴더를 만든다:
   ```sh
   mkdir -p "<SPACE>/shared/voice" "<SPACE>/shared/usage" "<SPACE>/shared/maids"
   ```
4. **Tailwind 스캔 범위 제한.** 번들에 `mp4`가 있으면 Tailwind가 영상 바이너리를 읽어 잘못된 CSS를 만든다. `<SPACE>/client/src/theme.css`에 `@import "tailwindcss";` 줄이 있으면 그 줄만 아래처럼 바꾼다(`@theme` 블록은 그대로).
   ```css
   @import "tailwindcss" source(none);
   @source "./**/*.{tsx,html}";
   ```
   `<SPACE>/client/index.html`이 있으면 `@source "../index.html";`도 넣는다. `theme.css`나 Tailwind를 불러오는 방식이 이와 다르면 추측해서 고치지 말고 파일 내용을 보고한다.
5. 빌드가 `Duplicate identifier`를 `media-types.d.ts`에서 내면 틀이 이미 같은 선언을 가진 것이므로 `<SPACE>/client/src/media-types.d.ts`를 지운다. 그 밖의 타입·모듈 오류는 우회하지 말고 전문을 보고한다. 추가 npm 패키지는 필요 없다.
6. `<SPACE>/server/src/config.json`에 최상위 문자열 `spaceSlug`를 추가하고 `<SPACE>/space.json`의 `slug` 값을 그대로 넣는다. 뮤즈 채팅에 붙이는 부탁이 `artifact.invoke_action`으로 이 설치의 `claimRoutineChat`과 `saveRoutineChat`을 호출할 때 이 값을 쓴다. 설치마다 실제 값을 읽어 넣는다.

## 4. 0단계 빌드 확인 (영상 없음)

영상을 넣기 전에 스페이스 빌드·게시 도구로 빌드하고 화면을 연다.
- 확인: 영상 없이 기본 배경으로 방이 열리고, 대사창·메신저 창·메뉴(대화·할 일·알림·설정·롤플레잉)가 보인다.
- 전체 화면 버튼은 화면이 허용할 때만 구석에 작게 나타나고, 눌렀는데 거부되면 사라진다. 둘 다 정상이다.

## 5. 단계별 영상 설치

**영상 화질은 낮추지 않는다.** 기본 설치는 **0단계 → 1단계 → 2단계 → 3단계**에서 끝낸다(2단계까지가 앉은 자세 전체 약 106MB, 3단계에서 엎드린 자세를 더한다). 단계마다 `stage-videos.mjs` 실행 → 스페이스 빌드 → 화면 재생 확인을 반복한다. 앉은 장면만 설치하려면 2단계에서 끝낸다. **4단계는 레거시 모드(`?scene=close`)를 일부러 넣을 때만** 실행한다. `prone-v2`가 없는 옛 저장소 판에서는 3단계가 앉은 자세만 넣고 그 사실을 화면에 알리며 성공한다. 그 안내가 나오면 저장소를 최신화한 뒤 다시 실행한다.

```sh
node "<REPO>/scripts/stage-videos.mjs" --space "<SPACE>" --stage 1
node "<REPO>/scripts/stage-videos.mjs" --space "<SPACE>" --stage 2
node "<REPO>/scripts/stage-videos.mjs" --space "<SPACE>" --stage 3
```

| 단계 | 들어가는 장면 | 구분 | `totalBytes`: 영상·정지 그림 합계 | 직전 단계 대비 | 번들 미디어: 롤플레잉 그림·음악 포함 | 공유 음성(고유 WAV) |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| `--stage 0` | 영상 없음 | 기본 확인 | 0 | - | 112,179,250 | 27개 7,369,188 |
| `--stage 1` | `seated-v3`의 `idle.mp4` + 정지 그림 | 기본 중간 | 9,866,969 | +9,866,969 | 122,046,219 | 27개 7,369,188 |
| `--stage 2` | `seated-v3` 전체 | 앉은 자세 완료 | 105,510,666 | +95,643,697 | 217,689,916 | 29개 7,868,476 |
| `--stage 3` | `prone-v2` 추가 | **기본 완료** | 144,150,759 | +38,640,093 | 256,330,009 | 29개 7,868,476 |
| `--stage 4` | `v2` 추가 | 레거시 선택(실제 스페이스 미확인) | 199,168,379 | +55,017,620 | 311,347,629 | 29개 7,868,476 |

- `totalBytes`와 `largestFile`은 `stage-videos.mjs`가 넣는 영상·정지 그림만 센다. 롤플레잉 그림과 음악(`client/src/art/`, 배경 75장 36,620,578바이트 + 인물 330장 54,319,554바이트 + 23곡 21,239,118바이트 = 112,179,250바이트)은 단계와 상관없이 번들에 함께 들어가며, 이 둘을 더한 값이 '번들 미디어' 열이다. 화면 코드와 짧은 음성은 여기에 없다. 그림·음악이 바뀌면 달라지므로 실제 값은 묶음을 만들 때 출력되는 `롤플레잉 그림`·`롤플레잉 음악` 줄을 따른다. 받아 온 시나리오 카드 네 장은 서버 데이터(1,041,822바이트)로 들어가며 위 합계에는 없다. 0~3단계 빌드·게시·재생은 `d3a18b6` 판을 실제 스페이스에서 확인한 것이고, 위 표의 용량은 이번 판을 개발 PC에서 잰 값이다.
- 짧은 음성 WAV는 모두 `<SPACE>/shared/prerecorded-voice/`에 내용 해시 이름(`<sha256>.wav`)으로 놓는다. `client/src/line-voice.ts`·`emotion-voice.ts`·`scene-media.ts`에는 파일 이름표만 남고, 화면은 그 음성이 필요할 때 서버 액션 `readPrerecordedVoice`로 읽는다. 스크립트는 WAV를 모두 `shared/`에 놓은 뒤에 세 TS 이름표를 교체한다. 출력의 `prerecordedVoices`에 고유 개수·바이트와 이번에 새로 추가한 개수(`added`)가 나온다. 0·1단계는 27개 7,369,188바이트이고, 입장 인사 WAV 2개는 2단계부터 더해져 29개 7,868,476바이트다. 이미 있는 파일은 다시 쓰지 않고 지우지도 않는다.
- 짧은 대사 음성 20개(wav 6,639,280바이트)의 원본은 저장소의 `web/home-voice/v1`(단독 묶음은 `media/home-voice/v1`)이고, 다른 곳을 쓸 때만 `--voice`를 준다. 감정 소리는 배치표(`client/src/viewer/home/emotion-placement.json`)에 적힌 종류만 `web/home-voice/emotion-v1`(단독 묶음은 `media/home-voice/emotion-v1`)에서 읽으며, 지금 배치표(앉은 장면과 엎드린 장면)는 7개(wav 729,908바이트)다. 다른 곳을 쓸 때만 `--emotion`을 준다. 화면은 첫 영상과 입장 인사가 지나가고 목소리가 켜져 있으며 조용할 때 지금 장면의 배치에 쓰는 감정 소리를 하나씩 미리 읽는다. 출력의 `lineVoices`·`emotionSounds`에 개수와 wav 바이트가 나온다. 원본이 없으면 대사는 자막만, 감정 소리는 영상만 나온다.
- 인사 음성(`seated-v3`·`prone-v2`의 wav)은 같은 내용이면 한 번만 넣는다. 출력의 `sceneVoices`에 개수 2개와 wav 499,288바이트가 나온다(0·1단계는 0개).
- 게시된 화면에서 `readPrerecordedVoice`가 음성을 읽는지는 아직 확인하지 않았다. 대사를 읽지 못하면 자막만 나오고 콘솔에 `대사 음성을 읽지 못했습니다`가 남는다. 인사 음성을 받지 못하면 입장 인사는 소리 없이 하고, '인사 보기'는 `인사 음성을 받지 못했습니다` 문구를 보여 준다.
- 영상 원본은 저장소의 `web/home-clips`(단독 묶음은 `media/home-clips`)다. 다른 곳을 쓸 때만 `--source`를 준다.
- 정지 그림 PNG 세 장은 묶음의 `stills/`에 든 WebP로 바꿔 넣는다. 원본 PNG가 묶음을 만들 때와 다르면 PNG를 그대로 넣고 출력의 `originalStills`에 적는다. 이 경우 크기가 위 표보다 커지므로 보고한다.
- 출력의 `skipped`에 장면이 있으면 받은 저장소 판에 그 영상이 없는 것이다. 보고하고 넘어간다. `prone-v2`가 빠지면 `엎드린 자세 영상(prone-v2)이 아직 없어`로 시작하는 안내가 함께 나온다.
- 스크립트는 `<SPACE>/.muse-room-stage`에 새 파일을 만들고 검사한 뒤 `client/src/`의 `media/` 폴더와 `scene-media.ts`·`line-voice.ts`·`emotion-voice.ts`를 교체하고, 옛 판이 만든 `line-voice/`·`emotion-voice/`·`scene-voice/` 폴더를 걷어 낸다. 이 파일과 폴더는 손으로 고치지 않는다. 교체에 실패하면 이전 파일이 유지되고, `shared/prerecorded-voice/`에 이미 놓은 WAV는 남는다. 3단계는 작업 중 약 155MB의 디스크가 더 필요하다. 실행이 끊기면 `.muse-room-stage`를 지우지 말고 같은 명령을 다시 실행한다(되돌리지 못했다는 안내가 나온 때도 같다).

### 실패하면 되돌리기

1. 빌드나 재생이 실패한 단계 번호, 출력의 `totalBytes`·`largestFile`, 오류 문구를 적는다.
2. 직전에 통과한 단계 번호로 같은 명령을 다시 실행한다(예: 3단계가 실패하면 `--stage 2`로 앉은 자세만 설치한다).
3. 다시 빌드·게시해 직전 상태가 재생되는지 확인한 뒤 보고한다. 0단계까지 실패하면 영상이 아니라 코드 문제이므로 오류 전문을 보고한다.

## 6. 목소리(`irodori-cpu`)와 사용량 준비

방 데이터 폴더의 `voice/`에 `irodori-cpu`와 음성 파일이 이미 설치되어 있으면 그대로 쓴다.

```sh
VOICE_HOME="$HOME/.muse-room"
node "<REPO>/scripts/speak-turn.mjs" --space "<SPACE>" --home "$VOICE_HOME" --setup
```

설치되어 있지 않으면 사용자에게 약 1.7GB 다운로드를 먼저 알린 뒤 `--install --setup`으로 실행한다.

출력의 `engine`이 `room`이면 켜져 있는 기존 방의 음성을 함께 쓰는 것이고, `daemon`이면 스페이스용 음성 데몬을 쓰는 것이다.

### 종료 코드 3: 모델이 두 번 올라갈 수 있음

기존 방이 켜져 있고 그 방의 음성을 함께 쓸 수 없으면(옛 버전이거나 상태 확인 실패) 새 엔진을 켜지 않고 종료 코드 3으로 끝난다. **사용자에게 아래를 설명하고 고른 것만 실행한다. 승인 없이 옛 방을 끄지 않는다.** 옛 방은 더 배포하지 않아 업데이트할 수 없고, 저장소를 최신화하면 옛 방의 실행 스크립트와 화면 파일이 없어져 옛 방 화면은 더 열리지 않는다. 켜져 있는 옛 방의 음성 엔진은 그대로 함께 쓸 수 있다.

| 선택 | 승인 뒤 실행 | 영향 |
| --- | --- | --- |
| 옛 방 끄기(권장) | `kill "$(node -p 'JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).pid' "$VOICE_HOME/server.json")"` | 옛 방과 그 음성 엔진이 꺼진다. 다시 켤 수 없다 |
| 둘 다 유지 | 위 `speak-turn.mjs` 명령에 `--second-engine` 추가 | 음성 모델 메모리를 두 배 쓴다 |

선택한 뒤 `--setup`을 다시 실행한다. `--second-engine` 승인은 `$VOICE_HOME/space-voice/second-engine-approved` 파일로 남는다. 철회하면 그 파일을 지운다.

### 사용량

```sh
node "<REPO>/scripts/sync-usage.mjs" --space "<SPACE>" --home "$VOICE_HOME" --once
```

계속 갱신하려면 사용자 동의 후 `--daemon`을 쓴다(10분 조회, 1시간 또는 변동 시 기록, 35일 보관, 15일 표시). 데몬은 음성 상태와 사용량 파일을 내용이 달라질 때만 쓰고, 사용량이 같으면 최근 조회 시각만 `<SPACE>/shared/usage/checked-at.json`에 따로 적는다. `speak-turn.mjs --turn`·`--roleplay`도 음성 처리를 한 뒤 사용량 파일이 없거나 마지막 조회가 10분을 넘겼으면 한 번 조회한다. 화면은 사용량을 2분 간격으로 읽으므로 답이 온 직후에 숫자가 바로 바뀌지 않을 수 있다.

## 7. 동작 확인 및 보고 항목

설치 후 실제로 확인해 **통과/실패/미확인**으로 나누어 보고한다.

1. 스페이스 빌드·게시 성공 여부와 틀 파일 변경 여부
2. 단계(0~3, 레거시 모드를 넣었을 때는 4)를 0 → 1 → 2 → 3 순서로 하나씩 빌드·게시·재생한 결과와, 실패 시 단계·`totalBytes`·`largestFile`·오류 문구
3. 인사 한 마디 전송 → `spawnTask` 깨어남 → `saveReply`(일본어 `text` + 한국어 `display`) → `<SPACE>/shared/voice/turn-<id>-1.wav` 생성과 걸린 시간(초)
4. 한국어 대사가 먼저 보이고 소리가 문장 순서대로 나는지(소리는 사용자에게 확인 요청)
5. 답을 기다리는 중에 이어서 두 번째 말을 보내도 둘 다 답이 오는지
6. 새로고침 뒤 메신저 창에 대화가 남는지
7. `<SPACE>/shared/usage/state.json` 생성과 남은 사용량 표시
8. 기본 장면(앉은 자세)에서 머리와 구두가 창에 가리지 않고 빈 띠가 없는지, 한글이 깨지지 않는지(레거시 장면을 넣었을 때는 해당 장면도 `?scene=`으로 확인). 3단계를 설치했으면 설정에서 '엎드린 자세'를 골라 얼굴이 상단·아이콘·대사창에 가리지 않는지, 새로고침 뒤에도 유지되는지, 머리 쓰다듬기와 얼굴·리본·손·구두 누르기가 반응하는지, 다시 '앉은 자세'로 돌아가는지 확인한다. 엎드린 자세에서 구두를 눌러 다리를 까딱이는 동안 얼굴을 눌렀을 때 다리가 두 벌로 비치지 않는지도 본다(사용자에게 확인 요청). 휴대폰 세로 화면에서는 구두가 오른쪽 끝에 일부만 보이는 것이 정상이다
9. 아래 `롤플레잉 확인`의 결과
10. 처음 들어오거나 4시간 넘게 방을 비웠다가 들어오면 뮤즈가 일어나 커트시를 하고 "아, 지금 오셨네요. / 어서 오세요, 주인님."을 말한 뒤 앉는지(PC와 휴대폰). 엎드린 자세에서는 일어나지 않고 엎드린 채 같은 두 마디를 말한다. 화면이 소리를 막으면 앉아 있다가 첫 누름에 시작한다. 4시간이 안 되어 새로고침하거나 다시 열거나 탭을 오가면 인사 없이 바로 평소 모습이어야 한다. 이 4시간 조건은 영상이 2단계 이상 들어가 인사가 영상이나 음성으로 실제 시작된 때부터 걸린다. 0단계는 인사하지 않고, 1단계는 소리 없는 자막 인사가 새로고침마다 다시 나올 수 있다(둘 다 기록을 남기지 않는다). 입과 소리가 맞는지는 사용자에게 확인 요청한다. 설정 '캐릭터 영상'의 '인사 보기' 단추를 누르면 4시간 조건과 상관없이 인사를 바로 볼 수 있다(설정 창이 닫히고 인사한다). 시험용이라 4시간 조건의 인사 기록은 바꾸지 않지만 '자세히'의 '인사 N번' 수에는 들어간다. 말하는 중·답변을 기다리는 중·입장 인사를 기다리는 중·방 준비 중·이미 인사 중이면 창이 닫히지 않고 이유가 나온다. 휴대폰에서는 영상과 음성을 받는 동안 기다렸다가 인사하고, 받기 어려우면 앉은 채 말로 한다. '인사 보기'를 눌렀는데 영상을 받는 중이면 `인사 영상을 받는 중입니다. N%`처럼 진행률이 나오고, 받지 못하면 이유 문구가 나온다.
11. 인사가 끝난 뒤 머리를 쓰다듬으면 자막과 함께 목소리가 나는지(사용자에게 확인 요청). 자막만 나오면 콘솔의 `대사 음성을 읽지 못했습니다` 문구를 적는다
12. 휴대폰에서 상단바와 대사창이 노치·하단 막대에 가리지 않는지 보고, 화면 안에서 읽은 `env(safe-area-inset-top)`과 `env(safe-area-inset-bottom)` 값을 적는다. 앞선 판의 게시본에서 안전 영역을 직접 고친 곳이 있으면 새 판과 겹쳐 여백이 두 번 들어가지 않는지 확인하고, 겹치면 고치기 전에 보고한다
13. 휴대폰에서 설정의 '캐릭터 영상' 아래 '자세히'에 나오는 영상 진단 한 줄을 그대로 적는다. 방에 다시 들어온 적이 없는데 `방 N번째`의 숫자가 늘면 웹뷰가 다시 켜진 것이다
14. 설정에 '메이드' 항목이 있고 '뮤즈'가 골라져 있는지, 등록한 세트가 없을 때 방법 안내가 보이는지. 이 확인을 위해 그림을 새로 만들거나 등록하지 않는다. 사용자가 이미 등록한 세트가 있으면 고른 뒤 그림과 이름이 바뀌는지, 새로고침 뒤에도 유지되는지, '뮤즈'를 고르면 영상으로 돌아가는지 확인한다. 그 세트에 이미 넣은 표정 영상이 있으면 대기 영상이 끊기지 않고 반복되는지, 영상과 그림이 바뀔 때 얼굴이 두 겹으로 보이지 않는지도 PC와 휴대폰에서 사용자에게 확인 요청한다. 이 확인을 위해 영상을 새로 만들지 않는다
15. 설정의 [글자 크기](100·115·130·150%)를 바꾸면 글자가 바로 바뀌고 새로고침 뒤에도 유지되는지. PC와 휴대폰은 따로 저장된다(`room_settings`의 `text-size:desktop`·`text-size:mobile`). 첫 화면에는 같은 기기 구분의 브라우저 캐시를 먼저 적용한다. 롤플레잉 `상태창` 맨 위의 `가-`/`가+`도 같은 설정이다
16. **설치 뒤 그림 한 장과 글 파일 하나를 보내 확인한다.** 대화창의 클립 단추로 글자가 든 그림 한 장을 "여기 뭐라고 적혀 있어?"와 함께 보내고, 이어서 짧은 `txt` 파일 하나를 보낸다. 말풍선에 축소판과 파일 이름이 보이는지, 새로고침 뒤에도 남는지, 답이 실제 내용과 맞는지 본다. 에이전트 작업 기록에서 `viewAttachment`의 `ok`와, false면 `reason`·`detail`을 그대로 적는다. 이어서 휴대폰으로 찍은 큰 사진 한 장도 보낸다(화면 → 액션 요청은 base64 1,000,000자는 되고 1,048,576자는 실패한 것으로 재어져, 화면이 첨부 하나를 90만 자 아래로 줄여 보낸다). 그림은 `ctx.inference.complete`로 보는데 시험 스페이스에서 작은 도형 그림이 된 것까지만 확인됐고, 이 방과 큰 사진에서는 확인된 적이 없다. 안 되면 뮤즈가 "사진을 열어 보지 못했다"고 답하는 것이 정상이며, 본 것처럼 답하면 실패로 보고한다

17. 아래 `할 일 확인`을 한 번 한다.

### 할 일 확인

1. 기존 사용자 루틴의 ID와 상태를 기록한다. `할 일`을 열어 저장된 목록과 마지막 확인 시각(첫 설치는 아직 확인하지 않았다는 표시)을 보고, 창 열기만으로 `spawnTask`가 추가되지 않는지 확인한다.
2. `새로 고침`을 한 번 누른다. 목록과 마지막 확인 시각에 `cron.list` 결과가 반영되고, 시스템 루틴은 숨겨지며 꺼진 루틴은 `꺼짐`으로 표시되는지 본다. 조회가 실패하면 이전 목록이 유지돼야 한다.
3. 실행 시각을 충분히 뒤로 잡은 시험용 루틴 하나를 `추가 부탁`한다. 문구를 복사해 사용자의 뮤즈 채팅에 붙이고 `claimRoutineChat`의 성공과 `saveRoutineChat` 결과를 확인한다. 할 일 창에서 `등록됨`과 새 루틴 ID의 목록 반영을 확인한다.
4. 그 시험용 루틴의 `지우기`를 누르고 이름을 확인한 뒤 한 번 확정한다. `부탁하는 중`일 때 항목이 남고, 같은 ID의 삭제 확인을 저장한 뒤에만 사라지는지 본다. 스페이스에서 삭제가 실패하면 이유를 기록하고, 제공된 채팅 문구를 붙여 그 ID 하나만 지운 뒤 다시 확인한다.
5. `새로 고침`으로 마무리한다. 시험용 ID가 사라지고 기존 사용자 루틴의 ID와 상태가 그대로인지 대조한다. PC와 휴대폰에서 글자 크기 100~150%로 열어 보고, 복사가 제한된 화면에서는 글을 선택해 복사한다.

2026-12-25 확인 범위는 스페이스 에이전트의 `cron.list`와 목록 저장(약 6초), 스페이스 에이전트의 `cron.add` 소유자 오류까지다. 채팅 루틴 추가·저장과 스페이스 또는 채팅 삭제는 이 변경을 적용한 실제 스페이스에서 확인이 필요하다.

### 롤플레잉 확인

1. 메뉴의 `롤플레잉`을 누르면 PC에서는 창, 휴대폰에서는 전체 화면으로 세계 목록이 보인다. 카드를 넣지 않은 묶음은 `비 오는 저택의 하루`, `안개 항구의 의뢰` 두 세계다. 카드를 넣어 만든 묶음은 그 두 세계에 받아 온 카드 네 장이 더해져 여섯 세계가 보인다. 각 카드의 작가 이름이 목록과 시작 화면에 그대로 보인다. 여섯 세계 모두 표지가 보여야 한다(표지 그림이 없는 '13년의 골칫거리'와 기본 두 세계는 장소 배경과 인물 그림으로 만든 표지다).
2. 세계를 골라 시작하면 화면 전체가 장소 배경으로 바뀌고 아래 대사창에 시작 장면이 문단 단위로 바로 나온다(뮤즈를 깨우지 않으며 소리는 없다). 대사창이나 `다음`을 누르면 다음 문단으로 넘어가고, 마지막 쪽에서 선택지와 입력창을 쓴다. 배경이 검게만 나오면 `client/src/art/`와 `roleplay-art.ts`를 복사했는지 확인한다.
3. 행동 한 줄을 보내면 뮤즈 에이전트가 깨어 `roleplaySubmit`을 부르고, 한국어 글·상태값 변화·선택지가 나온다. 뮤즈가 장소를 옮기면 배경이 겹쳐 넘어간다. 걸린 시간(초)을 적는다.
4. 이어서 `<SPACE>/shared/voice/rp-s<영문숫자>-<번호>-<문장>.wav`가 생기고, 방의 인물이 표정·동작과 함께 일본어로 말한다. 방 대화의 소리와 겹치지 않는지 사용자에게 확인 요청한다.
5. `상태창`에서 값을 보고, `기록`에서 이전 턴으로 되돌리기와 `이 답 다시 쓰기`를 한 번씩 한다. 다시 쓴 턴에서 옛 소리가 나지 않아야 한다. 상태창 맨 위의 `가-`/`가+`로 글자 크기가 바뀌는지도 본다.
6. 창을 닫았다 다시 열면 이야기가 `이어하기`에 남아 있고, 닫는 순간 소리가 멈춘다.
7. '또 다른 삶으로의 추락'·'13년의 골칫거리'·'완벽한 메이드'·'병 속의 독'을 새로 시작해 말하는 인물의 그림이 나오는지, '병 속의 독'과 '안개 항구의 의뢰'를 새로 시작해 장소 그림이 나오고 낮·밤이 바뀌면 그림도 바뀌는지 본다. 업데이트 전에 시작한 이야기가 있으면 열어 본다. 저장된 내용은 바꾸지 않고 화면에서만 최신 카드의 인물·표정 그림, 장소 배경, 표지를 겹쳐 보여 주므로, 하던 '병 속의 독' 이야기에서도 말하는 학생의 그림이 나와야 한다. 이야기의 글·상태값·규칙·상태창 모양은 시작할 때의 카드 그대로다. 겹치지 않는 경우: 직접 가져온 다른 카드(받아 온 카드와 작가·이름이 다른 것), 화자 이름이 두 인물 이상에 해당해 누구인지 정할 수 없는 때(그림 없음), 저장된 상태값으로 최신 카드의 장소를 알 수 없는 때(시작할 때 방식의 장소).
8. 롤플레잉 화면 머리말에 남은 사용량이 보이고, 누르면 사용량 창이 열리는지 본다.
9. 배경음악: 롤플레잉 이야기 화면에서 장소에 맞는 음악이 나는지(소리는 사용자에게 확인 요청), `상태창`의 `음악` 줄에서 켜기·끄기와 크기를 바꾼 뒤 새로고침해도 유지되는지, 롤플레잉 창을 닫거나 앱을 내리면(다른 탭·홈 화면) 멈추는지 본다. 처음 설정은 켜짐·35%이고, 방 설정에서 목소리를 끄면 음악도 나지 않는다. 소리는 화면을 한 번 누른 뒤에 난다.
10. 큰 카드: 가져오기 요청이 900,000자를 넘으면 화면이 카드를 압축해 보내고(그래도 표지가 안 들어가면 표지를 줄이거나 빼고 알린다), 압축해도 900,000자를 넘는 카드는 `가져올 수 없습니다`라고 알린다. 카드 파일의 글은 2MB까지다. 이 확인을 위해 카드를 새로 만들지 않는다.

뮤즈에게 보내는 지시문과 `roleplaySubmit`의 결과 `status`(`applied`·`invalid`·`stale`·`missing`)는 에이전트 작업 기록에서 확인한다.

## 8. 업데이트 절차

1. 0번의 'ssh 설정 링크 확인'을 실행한 뒤(`멈춤`이면 여기서 멈추고 보고) `git -C "$REPO_DIR" rev-parse HEAD`로 pull 전 커밋을 적어 두고 저장소를 최신화한다: `git -C "$REPO_DIR" pull --ff-only`
2. `<REPO>/release.json`의 파일 해시를 확인한다.
3. **덮어쓰기 전 복구용 백업을 만든다.** 용량 한도나 빌드 오류로 업데이트가 실패해도 쓰던 판을 바로 되돌릴 수 있게 `<SPACE>`의 `client/src`와 `server/src`를 새로 만든 빈 임시 폴더(예: `$HOME/.muse-room/space-backup-<날짜-시각>`)에 복사해 두고, 지금 통과해 있는 영상 단계 번호를 적어 둔다. 새 폴더에 백업하고 이전 백업은 지우지 않는다. 스페이스에 이미 게시돼 쓰던 판은 새 게시가 성공하기 전까지 그대로 남는다. 롤플레잉 이야기 가운데 압축하기 전 저장 내용이 100만 자를 넘는 것은 새 판이 압축해 저장하며, 이전 판으로 되돌리면 열리지 않는다. 지우지 말고 새 판을 다시 올린다. **설치된 판의 커밋**을 백업 폴더에 적는다. 보통은 pull 전 커밋이고, 이전 업데이트를 되돌렸던 설치라면 그때 적어 둔 커밋이다(저장소는 이미 더 새 판까지 받아져 있을 수 있으므로 pull 전 커밋을 그대로 쓰지 않는다). `<SPACE>/.muse-room-stage`가 남아 있으면 백업 전에 **설치된 판의** `stage-videos.mjs`를 지금 통과해 있는 단계 번호로 다시 실행한다(다른 판의 스크립트를 쓰면 음성 이름표가 화면 코드와 맞지 않는다). 새로 만든 빈 폴더에 `git -C "$REPO_DIR" archive <설치된 판의 커밋> | tar -x -C <빈 폴더>`로 풀어 `<빈 폴더>/space/scripts/stage-videos.mjs`를 쓴다. **백업한 뒤 4번으로 가기 전에 아래 '캐릭터 보존 검사'를 하고, 종료 코드가 0이 아니면 아무것도 덮어쓰지 않는다.**
4. 3번 표의 파일 중 `server/src/config.json`, `client/src/scene-media.ts`를 뺀 것(`client/src/line-voice.ts`·`emotion-voice.ts` 포함)과 새로 생긴 `drizzle/*.sql`만 복사한다. `client/src/media/`는 묶음에 없는 생성물이라 복사하지 않는다(6번의 `stage-videos.mjs`가 만든다). 옛 `client/src/line-voice/`·`emotion-voice/`·`scene-voice/` 폴더는 6번의 `stage-videos.mjs`가 걷어 낸다. `<SPACE>/shared/prerecorded-voice/`는 지우지 않는다. `client/src/viewer/`, `server/src/roleplay/`, `client/src/art/`는 원래 묶음에서 온 파일만 있는 폴더이므로(직접 고치거나 추가한 파일은 보존 검사가 찾아낸다) 겹쳐 쓰지 말고 `<SPACE>`의 폴더를 지운 뒤 새로 복사한다(겹쳐 쓰면 새 판에서 없어진 파일이 남는다. 예: `client/src/viewer/home/http-transport.ts`). `client/src/roleplay-art.ts`도 함께 복사한다(`<REPO>`에 `art/`가 없으면 그림이 없는 판이므로 `roleplay-art.ts`만 복사한다). 설치할 때 `Duplicate identifier` 때문에 지웠던 `client/src/media-types.d.ts`는 다시 복사되므로, 빌드에서 같은 오류가 나면 다시 지운다. 롤플레잉이 처음 들어가는 업데이트에서는 `drizzle/0003_muse_roleplay.sql`이 새 파일이며, `server/src/roleplay/` 폴더 전체와 `server/src/roleplay-actions.ts`·`roleplay-core.ts`를 빠뜨리지 않는다. `server/src/roleplay-card-pack.ts`는 시나리오 카드 데이터라 업데이트할 때마다 다시 복사한다(빠지면 빌드가 실패한다). 대화 첨부가 처음 들어가는 업데이트에서는 `drizzle/0004_muse_attachments.sql`이 새 파일이며 `server/src/attachments.ts`를 빠뜨리지 않는다. 이미 적용된 `0002`·`0003`은 다시 넣거나 고치지 않는다. 업데이트를 되돌렸던 설치에는 `<SPACE>/drizzle/`에 `0004`·`0005`가 남아 있을 수 있다. 새 판의 파일과 `cmp`로 비교해 같으면 그대로 두고, 적용됐는지는 마이그레이션 기록으로 확인해 이미 적용된 것은 다시 적용하지 않는다. 내용이 다르면 멈추고 보고한다.
5. **`server/src/config.json`은 8번의 `spaceSlug` 추가 외에 기존 값을 유지한다.** 이미 적용된 `drizzle/*.sql`, 틀 파일, `theme.css`의 스캔 제한, DB의 대화·롤플레잉·첨부·설정 데이터도 유지한다. 이전에 저장된 장면이 가까이(`close`)나 옛 엎드린 자세(`prone`)였더라도 화면은 앉은 자세로 열리며 다른 저장 값은 바뀌지 않는다. 설정에서 '엎드린 자세'를 새로 고르면 `prone-v2`로 저장되어 그때부터 유지된다.
6. **`stage-videos.mjs`를 반드시 다시 실행하고, 업데이트에서도 0 → 1 → 2 → 3 순서로 단계별로 확인한다.** 4번에서 복사한 `client/src/line-voice.ts`·`emotion-voice.ts`는 빈 표라서 실행하지 않으면 짧은 대사가 자막만 나오고 감정 소리가 나지 않는다. 새 클라이언트·서버를 복사한 뒤 각 단계에서 `stage-videos.mjs`를 실행하면 옛 음성 폴더를 걷어 내고 음성을 `<SPACE>/shared/prerecorded-voice/`에 놓는다. **첫 게시 전에 7번(음성 데몬 다시 켜기)과 8번(`scriptsDir` 확인)을 먼저 한다.** 그다음 단계마다 `stage-videos.mjs` 실행 → 9번대로 빌드·게시 → 화면 재생 확인(0단계는 영상 없이 방이 열리는지)을 하고, 통과한 단계 번호를 적은 뒤 다음 단계로 넘어간다. 목표 단계는 기본 3단계다(앉은 장면만 둘 때는 2단계에서 끝내고, 레거시 가까이 모드를 계속 쓸 때만 4단계까지 간다). 낮은 단계를 게시하는 동안 게시된 화면에는 그 단계의 영상만 나온다. `<REPO>/scripts/`는 저장소에서 바로 쓰므로 복사하지 않는다.
   ```sh
   node "<REPO>/scripts/stage-videos.mjs" --space "<SPACE>" --stage 0
   node "<REPO>/scripts/stage-videos.mjs" --space "<SPACE>" --stage 1
   node "<REPO>/scripts/stage-videos.mjs" --space "<SPACE>" --stage 2
   node "<REPO>/scripts/stage-videos.mjs" --space "<SPACE>" --stage 3
   ```
   - 네 줄을 한꺼번에 실행하지 않는다. 한 줄을 실행할 때마다 빌드·게시·재생을 확인한다.
   - 어느 단계에서 막히면 직전에 통과한 단계로 돌아간다. 0단계가 막히면 영상이 아니라 코드 문제이므로 9번을, 1단계부터 막히면 10번을 따른다.
   - **이미 옛 4단계(또는 옛 3단계)로 설치한 스페이스를 기본 3단계로 업데이트할 때:** 3단계를 실행하면 스크립트가 `<SPACE>/client/src/media/`를 `seated-v3`와 `prone-v2`만 든 새 폴더로 바꾸고 `client/src/scene-media.ts`도 다시 쓴다. 쓰지 않게 된 `prone-v1`·`v2` 영상 파일은 `<SPACE>/client/src/media/`와 `client/src/scene-media.ts`(최종 빌드 묶음)에서 실제로 빠진다. 출력의 `scenes`가 `["seated-v3","prone-v2"]`(`prone-v2`가 없는 옛 저장소 판이면 `["seated-v3"]`)인지 확인한다. 앉은 장면만 남기려면 `--stage 2`를 쓴다.
7. **켜져 있던 음성 데몬은 옛 코드 그대로 돌고 있으므로 새 파일을 받은 뒤 한 번 끄고 다시 켠다.** 옛 데몬은 상태 파일을 0.5초마다 다시 써서 스페이스 게시(제출)를 막는다.
   ```sh
   curl -s -X POST http://127.0.0.1:47134/stop
   for i in $(seq 1 30); do curl -s -o /dev/null http://127.0.0.1:47134/health || break; sleep 1; done
   node "<REPO>/scripts/speak-turn.mjs" --space "<SPACE>" --home "$VOICE_HOME" --setup
   ```
   `VOICE_HOME`은 `<SPACE>/server/src/config.json`의 `install.voiceHome` 값이다. 가운데 줄은 옛 데몬이 완전히 끝날 때까지 기다린다(끝나는 중에 `--setup`을 실행하면 실패한다). 다른 포트(`--port`)로 켰다면 그 포트를 쓴다. 데몬이 없어 연결이 거부되면 그대로 다음 명령을 실행한다. `sync-usage.mjs --daemon`을 켜 두었다면 그 프로세스도 끄고 다시 켠다.
8. 롤플레잉 음성은 새 `speak-turn.mjs`의 `--roleplay` 옵션이 필요하므로 `server/src/config.json`의 `install.scriptsDir`가 1번에서 최신화한 `<REPO>/scripts`를 가리키는지 확인한다. 루틴 창을 처음 넣는 업데이트에서는 `server/src/routines.ts`와 `drizzle/0005_muse_routines.sql`의 복사를 확인하고, 3번의 방법으로 기존 `server/src/config.json`에 `spaceSlug`만 추가한다. 설치 틀에 마이그레이션 목록 파일이 있으면 `0004`와 같은 방식으로 `0005`를 등록한다. `statement-breakpoint` 사이에 있는 트리거 본문은 하나의 SQL 문으로 적용돼야 한다.
9. 6번의 각 단계에서 빌드·게시한다. 화면 코드(`client/src/viewer/`)의 `.ts` 파일 첫 줄 `// @ts-nocheck`는 묶음을 만들 때 넣은 것이다. 이전 설치에서 손으로 넣은 `// @ts-nocheck`는 새 파일로 덮어쓰면 되고 따로 지우거나 다시 넣을 필요가 없다. 그 밖의 파일에서 타입 오류가 나면 지시문을 넣어 덮지 말고 전문을 보고한다. **빌드가 실패하면**(4번의 `media-types.d.ts` 중복 선언만 난 경우는 제외) 되돌리기 전에 빌드가 쓰는 타입 검사를 서버와 클라이언트 모두 끝까지 돌려 오류를 전부 모아 그대로 보고한다(한 번에 하나씩만 발견해 여러 번 오가지 않게 한다). 이때 파일은 고치지 않는다. 그런 다음 `<SPACE>`의 `client/src`·`server/src`를 지우고 3번에서 백업해 둔 두 폴더를 복사해 되돌린다(용량 때문이면 10번을 따른다). 타입 검사를 돌리는 방법을 모르면 모른다고 적고 타입 검사 없이 되돌린다. **되돌리기(`client/src`·`server/src`를 지우기) 직전과 되돌린 뒤에 '캐릭터 보존 검사'를 한다.** 이번 업데이트에서 새 판을 한 번이라도 게시했으면, 되돌린 뒤 다시 빌드·게시해 쓰던 판이 재생되는지 확인한다. **되돌릴 때 새 `stage-videos.mjs`를 실행하지 않는다.** 백업에는 그때의 생성 파일까지 들어 있어 그대로 복사하면 된다. 백업 대신 설치된 판의 커밋에서 클라이언트·서버를 다시 복사해 되돌리는 경우에만 3번의 방법으로 푼 그 판의 `stage-videos.mjs`를 같은 단계로 실행한다. `<SPACE>/shared/prerecorded-voice/`는 그대로 둔다. 백업을 복사한 뒤 `<SPACE>/.muse-room-stage`가 남아 있으면 지우고(남겨 두면 다음 실행이 새 판의 생성 파일을 되살린다), 지금 설치된 판의 커밋을 보고하고 백업 폴더에 남긴다.
10. **용량 때문에 업데이트 빌드·게시·재생이 1단계 이상에서 실패하면**: 실패한 상태로 다시 게시하지 않는다(마지막으로 성공한 게시가 그대로 남는다). 먼저 6번에서 직전에 통과한 단계 번호로 `stage-videos.mjs`를 다시 실행해 빌드·게시·재생을 확인한다. 통과하면 그 단계에서 멈추고 실패한 단계·`totalBytes`·`largestFile`·오류 문구를 보고한다. 실제 스페이스에서는 3단계까지 확인됐고(2026-12-26, `d3a18b6` 판) 4단계는 확인한 적이 없다. 2단계에서 막혀 1단계에 머물면 앉은 자세 대기 영상만 남으므로, 업데이트 전에 2단계 이상을 쓰고 있었다면 그 사실을 알리고 3번의 백업(이전 판)으로 되돌릴지 사용자에게 묻는다. 백업이 되돌리는 것은 `client/src`·`server/src`뿐이고 DB의 대화와 이야기는 그대로 남는다(새 판에서 시작한 이야기도 이전 판에서 열린다. 다만 압축하기 전 저장 내용이 100만 자를 넘어 새 판이 압축해 저장한 이야기는 이전 판에서 열리지 않으므로, 지우지 말고 새 판을 다시 올린다). 그래도 실패하면 `<SPACE>`의 `client/src`·`server/src`를 지우고 3번에서 백업해 둔 두 폴더를 그 자리에 복사해 로컬 폴더까지 쓰던 판으로 되돌린 뒤(지우지 않고 겹쳐 쓰면 새 판의 파일이 남아 옛 `schema.ts`와 타입이 맞지 않는다), 다시 빌드·게시해 쓰던 판이 재생되는지 확인한 뒤 실패한 단계·`totalBytes`·`largestFile`·오류 문구를 보고한다. 이때도 9번의 되돌리기 전후 '캐릭터 보존 검사'와 9번 끝의 되돌린 뒤 처리(새 `stage-videos.mjs` 실행 금지, `.muse-room-stage` 지우기, 설치된 판의 커밋 남기기)를 한다.
11. 목표 단계까지 게시와 재생 확인이 끝나면 '캐릭터 보존 검사'의 업데이트 뒤 대조를 하고, 이상이 없으면 이번에 만든 임시 백업(`space-backup-…`)을 지우고(낮은 단계에서 멈췄거나 되돌렸거나 대조에 이상이 있으면 지우지 말고 위치를 보고한다. 보존 검사의 `space-keep-…` 폴더는 어떤 경우에도 지우지 않는다) `7. 동작 확인 및 보고 항목`의 `할 일 확인`과 `롤플레잉 확인`을 한 번 한다.
12. `<SPACE>/shared/maids/`는 사용자가 등록한 메이드 그림과 표정 영상이다. 업데이트할 때 지우거나 옮기지 않는다. 폴더가 없으면 그대로 두어도 된다(등록 스크립트가 만든다).

### 캐릭터 보존 검사

등록한 세트(`<SPACE>/shared/maids/`)와, 화면·서버 코드나 그림을 직접 고쳐 넣은 캐릭터를 잃지 않게 하는 검사다. `<SPACE>`는 읽기만 하고, 설치된 판의 원본과 다른 파일을 찾아 스페이스 밖의 `--keep` 폴더에 복사한다.

**덮어쓰기 전:**

```sh
KEEP="$HOME/.muse-room/space-keep-$(date +%Y%m%d-%H%M%S)"
node "<REPO>/scripts/inspect-space.mjs" --space "<SPACE>" --repo "$REPO_DIR" --installed "<설치된 판의 커밋>" --keep "$KEEP"
echo "종료 코드 $?"
```

설치된 판의 커밋을 적어 둔 곳이 없으면 `--installed`를 뺀다. 파일이 가장 비슷한 판을 스크립트가 찾아 `installed`에 적으니 그 값을 보고한다.

| 종료 코드 | 뜻 | 할 일 |
| --- | --- | --- |
| 0 | 사라질 파일이 없음 | 이어서 진행한다. `outside`(업데이트가 건드리지 않는 추가 파일)와 `settings`(`config.json`에서 달라진 값)는 보고에 적는다 |
| 3 | 업데이트로 사라질 파일이 있음(`atRisk`) | **덮어쓰지 않고 멈춘다.** 아래 '사라질 파일이 나오면'을 따른다 |
| 4 | `--installed`에 적은 판이 실제 설치와 맞지 않음 | 보관한 것이 없다. 적어 둔 기록을 다시 확인하고 맞는 커밋으로 다시 실행한다 |
| 1 | 검사 실패 | 멈추고 오류 문구를 그대로 보고한다. 저장소에 그 커밋이 없다는 문구면 거기 적힌 `fetch`를 한 번만 하고 다시 실행한다 |

**사라질 파일이 나오면(종료 코드 3):**

1. `$KEEP/changed/`(지금 파일)와 `$KEEP/original/`(설치된 판의 원본)을 비교해 파일마다 무엇을 바꾼 것인지, 어떤 캐릭터의 것인지 적는다. 모르면 모른다고 적는다.
2. 사용자에게 파일 목록과 캐릭터 이름, 새 판의 등록 방식으로 옮길 수 있는지를 알리고 답을 기다린다. **답을 받기 전에는 등록도 덮어쓰기도 하지 않는다.**
3. 옮길 수 있고 사용자가 좋다고 하면 MAID-PROMPT.md의 '코드에 직접 넣었던 캐릭터 옮기기'대로 등록한다. 옮길 수 없는 것은 이유를 알린다.
4. 사용자가 그 파일들을 덮어써도 된다고 한 뒤에만 4번으로 간다. 고친 코드를 새 판에 손으로 합치지 않는다.

**업데이트 뒤와 되돌린 뒤:**

```sh
node "<REPO>/scripts/inspect-space.mjs" --space "<SPACE>" --repo "$REPO_DIR" --installed "<지금 깔려 있는 판의 커밋>" --against "$KEEP/record.json"
echo "종료 코드 $?"
```

- 종료 코드 5면 등록한 세트가 없어지거나 달라졌거나(`lostMaidFiles`·`changedMaidFiles`) 보관한 파일이 달라진 것이다(`damagedCopies`). 아무것도 지우지 말고 보고한다. 등록한 세트의 사본은 `$KEEP/maids/`에 있다.
- 되돌린 뒤에는 `customFilesNotInPlace`가 빈 목록이어야 한다. 남아 있으면 직접 고쳤던 파일이 돌아오지 않은 것이니 그 목록을 보고한다. 업데이트 뒤에는 사용자가 덮어써도 된다고 한 파일만 나온다.
- 3이면 앞선 기록에 없던 파일이 새로 고쳐진 것이다(`unrecordedAtRisk`). 그 목록을 보고한다.
- 되돌리기 직전에는 **새 폴더로** 덮어쓰기 전 명령을 한 번 더 실행한다(`--installed`에는 새 판의 커밋). 새 판을 쓰는 동안 고친 파일이 있으면 3이 나오므로 되돌리기 전에 멈추고 알린다.
- 세트는 그대로인데 설정의 '메이드' 목록에 안 보이면 `artifact.invoke_action`으로 `listMaids`를 불러 `maids`의 id와 `broken`의 id·이유를 그대로 적는다. 이 판부터는 폴더 이름이 규칙에 맞지 않거나 `maid.json`이 없는 폴더도 `broken`에 이유가 나온다. 옛 판은 그런 폴더를 말없이 빼므로 검사 출력의 `maids`에 있는 `problem`을 적는다. 손으로 고치지 않는다.
- `$KEEP` 폴더는 지우지 않고 위치를 보고한다.

## 9. 메이드 교체

사용자가 대화에 캐릭터 그림을 한 장 또는 여러 장 붙이고 메이드를 바꿔 달라고 하면 [MAID-PROMPT.md](MAID-PROMPT.md)를 처음부터 끝까지 읽고 그 순서대로 한다.

1. 참고 그림을 넣어 그리는 도구와 그림을 고치는 도구를 지금 쓸 수 있는지, 붙인 그림을 실제로 읽을 수 있는지 먼저 확인한다. 안 되면 멈추고 무엇이 안 되는지 알린다.
2. `<REPO>/reference/seated-room.png`를 방으로 써서 기본 그림 한 장을 만들고 사용자에게 확인받는다.
3. 확인받은 장을 고쳐 표정을 만들고, `maid.json`을 쓴 뒤 등록한다.
   ```sh
   node "<REPO>/scripts/register-maid.mjs" --space "<SPACE>" --from "<작업 폴더>" --check
   node "<REPO>/scripts/register-maid.mjs" --space "<SPACE>" --from "<작업 폴더>"
   ```
4. 다시 빌드하거나 게시하지 않는다. 사용자에게 방의 설정 '메이드'에서 고르라고 알린다. 뮤즈가 대신 고르지 않는다.

교체한 메이드는 앉은 자세의 표정 그림으로 보이고, 목소리와 미리 만든 대사는 기본 뮤즈 것을 그대로 쓴다. 그림을 읽지 못하면 기본 뮤즈로 보이고 이유가 설정에 나온다.

### 표정에 짧은 영상 넣기 (선택)

그림 세트를 등록한 뒤 **사용자가 영상을 원한다고 할 때만** [MAID-VIDEO-PROMPT.md](MAID-VIDEO-PROMPT.md)를 처음부터 끝까지 읽고 그 순서대로 한다. 사용량이 들기 때문에 대기 → 웃음 → 나머지 순서로 하나씩 만들고, 하나마다 사용자에게 보여 주고 확인받는다. 영상이 없는 표정은 그림으로 나오므로 언제 멈춰도 된다.

```sh
node "<REPO>/scripts/add-maid-clip.mjs" --space "<SPACE>" --id "<id>" --list
node "<REPO>/scripts/add-maid-clip.mjs" --space "<SPACE>" --id "<id>" --scene normal --video "<만든 영상>" --start 0 --seconds 5 --check
node "<REPO>/scripts/add-maid-clip.mjs" --space "<SPACE>" --id "<id>" --scene normal --video "<만든 영상>" --start 0 --seconds 5
```

VM의 `ffmpeg`와 `ffprobe`를 쓴다. 다시 빌드하거나 게시하지 않는다.

## 문제 해결

| 증상 | 확인할 곳 | 조치 |
| --- | --- | --- |
| 60초 안에 답이 없음 | `room_turns.dispatched`, `error` | `dispatched`는 0이면 안 보냄, 1이면 보냄, 그보다 큰 수면 그 시각(밀리초)까지 보내는 중이다. `spawnTask` 실패 또는 `saveReply`가 불리지 않음. 화면의 `다시 보내기`로 재시도 |
| 방을 열어도 음성 준비 작업이 돌지 않음 | `<SPACE>/shared/voice/status.json`의 `state`·`at`, `room_settings`의 `voiceWake`·`voiceConfirmedAt` | 6시간 안에 음성 준비가 확인됐으면 정상이다(10분 안에 보낸 말이 있거나 목소리를 꺼도 돌지 않는다). 바로 켜려면 `speak-turn.mjs --setup` |
| 글은 보이는데 소리가 안 남 | `<SPACE>/shared/voice/status.json`, `turn-<id>-<seq>.failed`, `$VOICE_HOME/space-voice/daemon.log` | `speak-turn.mjs --setup` 다시 실행, 화면을 한 번 눌러 소리 잠금 해제. 음성 WAV는 8,388,608바이트를 넘으면 읽지 않는다 |
| 음성 명령이 종료 코드 3 | 6번의 표 | 사용자 선택 뒤 다시 실행 |
| 화면 모양이 깨짐 | `theme.css`의 `@source` | 3번의 스캔 제한 확인 |
| 영상이 재생되지 않음 | `stage-videos.mjs` 출력 | 설정 → '캐릭터 영상' 줄에 적힌 문구를 받는다. 설치 스크립트가 `avc3` 영상을 거부하면 그 파일을 avc1로 다시 포장한다. 그 밖에는 직전 단계로 되돌리고 크기 보고 |
| 답이 올 때마다 화면이 새로고침됨 | `server/src/actions.ts` | `saveReply`·`voiceReady`에 `ctx.invalidateQueries()`가 있으면 제거 |
| 롤플레잉에서 `답이 늦어지고 있어요` | 에이전트 작업 기록 | 60초 넘게 `roleplaySubmit`이 없었다. 화면의 `다시 시도`로 새 요청을 보낸다(늦게 온 옛 답은 `stale`) |
| 롤플레잉 글은 나오는데 소리가 없음 | `<SPACE>/shared/voice/rp-*.failed`, `daemon.log` | 에이전트가 음성 명령을 실행했는지 확인하고 `--setup`을 다시 실행 |
| 롤플레잉 목록이 열리지 않음 | 빌드 로그의 마이그레이션 | `0003_muse_roleplay.sql`이 적용됐는지 확인. 적용되지 않았으면 `0002`를 적용한 것과 같은 방식으로 `0003`을 적용한다(틀에 마이그레이션 목록 파일이 있으면 `0002`와 같게 등록) |
| 첨부가 `올리지 못했습니다`로 나옴 | 빌드 로그의 마이그레이션, 액션 오류 문구 | `no such table`이면 `0004_muse_attachments.sql`이 적용되지 않은 것이다(글 대화는 그대로 된다). `0003`과 같은 방식으로 적용한다. 그 밖에는 오류 문구와 파일 크기를 그대로 보고한다 |
| 할 일 창이 루틴 저장소 설치를 안내함 | `getRoutineState`와 마이그레이션 기록 | `server/src/routines.ts`가 릴리스에 포함됐는지 확인한다. `0005_muse_routines.sql`의 마지막 SQL 문이 `room_routine_state`에 준비 상태를 기록하므로 마이그레이션이 끝까지 적용돼야 한다 |
| 새로 고침이 실패하거나 2분이 지남 | `saveRoutineTask` 호출 여부와 화면 이유 | 저장된 목록을 확인하고 `새로 고침`을 다시 누른다. `cron.list`가 전부 읽힌 때만 새 목록을 저장한다 |
| 추가 부탁이 `채팅에 붙여 주세요`에 남음 | 채팅에서 호출한 slug, 부탁 번호와 `claimRoutineChat` 응답 | 설치의 `space.json` slug와 `config.json`의 `spaceSlug`를 대조한다. 사용자의 뮤즈 채팅에서 승인 후 `cron.add`와 `saveRoutineChat`을 진행한다. 스페이스에서 깨운 에이전트의 `cron.add`는 채팅 소유자 오류가 난다 |
| 삭제 실패 또는 채팅 작업 중 답이 끊김 | 화면 이유, `saveRoutineTask`·`saveRoutineChat`의 결과 | 삭제 답변이 없거나 실패하면 할 일 창의 채팅 문구로 같은 ID를 확인한다. 이미 없는 ID는 다시 지우지 않는다. 채팅에서 실제 변경 뒤 저장 응답을 놓쳤다면 `새로 고침`으로 먼저 실제 목록을 확인한다 |
| 뮤즈가 `사진을 열어 보지 못했다`고 답함 | 작업 기록의 `viewAttachment` 결과 | `reason`이 `unavailable`이면 이 스페이스에 `ctx.inference`가 없는 것이다. `timeout`·`failed`·`schema`면 `detail`을 그대로 보고한다. 코드를 추측으로 고치지 않는다 |
| 메이드가 목록에 없거나 고를 수 없다고 나옴 | 설정 '메이드' 아래 문구, `listMaids`의 `broken`, `<SPACE>/shared/maids/<id>/maid.json` | 8번 '캐릭터 보존 검사' 출력의 `maids`에서 `problem`을 본다. 폴더를 손으로 고치지 말고 문구를 그대로 적은 뒤, 작업 폴더에서 `register-maid.mjs --check`로 검사하고 사용자 확인 뒤 `--replace`로 다시 등록 |
| 메이드의 표정 영상이 나오지 않고 그림만 보임 | `add-maid-clip.mjs --list`의 `have`, 기기의 '동작 줄이기'와 저전력 모드 | `have`에 없으면 넣지 않은 것이다. 그림 세트를 새로 등록했으면 옛 영상은 쓰지 않는다. 동작 줄이기가 켜져 있으면 그림이 정상이고, 저전력 모드면 화면을 한 번 누른다 |
| `EROFS` 쓰기 오류 | `server/src/privileged.ts` | 액션은 `shared/`를 읽기만 한다. 쓰기는 VM 스크립트에서만 |
