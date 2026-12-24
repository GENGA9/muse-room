---
name: muse-room-space
description: Meta Muse 스페이스 안에 '뮤즈 룸' 1단계(방 화면·대화·목소리·사용량)를 설치하고 업데이트하는 안내. 기존 시험 스페이스와 방 데이터는 건드리지 않는다.
---

# 뮤즈 룸 — 스페이스판 1단계 설치·업데이트 안내

이 문서는 Meta Muse 에이전트가 스페이스 안에 **뮤즈 룸**을 새로 만들고, 단계별 영상과 `irodori-cpu` 일본어 목소리, 사용량 표시를 연결하는 절차다. 확인하지 않은 항목을 된다고 보고하지 마라.

## 핵심 구조와 실측 한도

- 스페이스 서버 액션은 호출마다 새로 시작하고 VM의 `127.0.0.1`에 닿지 못한다.
- `<SPACE>/shared/`는 VM 스크립트가 쓰고 스페이스 privileged 핸들러가 읽기만 한다(액션에서 쓰면 `EROFS`).
- 스페이스 → 뮤즈 전달은 DB(`room_turns`)와 `ctx.agent.spawnTask`만 쓴다.
- 에이전트가 부르는 액션(`saveReply`, `voiceReady`)은 `ctx.invalidateQueries()`를 부르지 않는다(부르면 화면이 새로고침된다).
- 영상은 **번들에 가져오기(import)** 해서 `assets/<이름>-<해시>` 주소로 재생한다. `shared/`의 영상은 주소로 열 수 없고, `public` 폴더 방식은 확인된 적이 없다.
- 번들 파일 하나는 **16,777,216바이트**까지만 재생된다. 넘으면 빌드는 되지만 재생이 실패한다. 설치 스크립트가 넘는 파일을 거부한다.
- 번들 전체는 **약 138MB까지** 빌드·재생을 확인했다(그 위는 시험하지 않았고 MB/MiB 단위는 불명). 4단계 미디어 합계는 136,226,111바이트라 여유가 거의 없다.
- 액션이 파일을 읽어 돌려주는 크기는 12MB는 되고 13MB는 실패했다.
- PC 실기기에서 `requestFullscreen`은 permissions policy로 거부됐다.
- 아직 옮기지 않은 앱(오늘 보드·가계부·서재·지켜보기)과 독립 아바타 모드는 화면에 `준비 중`으로만 둔다.

## 0. 저장소 받기 또는 최신화

방 저장소는 `~/workspace/muse-room`에 두고, 스페이스판은 그 안의 `space/` 폴더다. 영상은 저장소의 `web/home-clips`를 그대로 쓰므로 저장소에 두 번 들어 있지 않다.

```sh
REPO_DIR="$HOME/workspace/muse-room"
if [ -d "$REPO_DIR/.git" ]; then
  git -C "$REPO_DIR" pull -q --ff-only
else
  git clone -q --depth 1 "https://github.com/GENGA9/muse-room" "$REPO_DIR"
fi
git -C "$REPO_DIR" log -1 --format='%h %cI %s'
ls "$REPO_DIR/space"
```

- 이미 받아 둔 clone이 다른 곳에 있으면 새로 받지 말고 그 폴더를 `REPO_DIR`로 써서 `pull`한다.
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
| `client/src/scene-media.ts`, `media-types.d.ts` | `client/src/` | 영상 목록(처음에는 빈 표)과 `mp4`·`webp`·`png`·`svg` 타입 선언 |
| `client/src/viewer/` | `client/src/viewer/` | 뮤즈 룸 화면 코드 |
| `server/src/actions.ts`, `privileged.ts`, `prompt.ts`, `schema.ts` | `server/src/` | 서버 액션·DB 표 |
| `server/src/config.json` | `server/src/config.json` | 아래 경로 수정 |
| `drizzle/0002_muse_room.sql` | `drizzle/` | 첫 마이그레이션 뒤 번호 유지 |

**덮어쓰지 말 것(틀 유지):** `client/src/main.tsx`, `client/src/api.ts`, `client/src/spaceTarget.ts`, `package.json`(`<REPO>/package.json`은 스크립트용이라 복사하지 않는다), 빌드 설정, `drizzle/0001_*.sql`, `space.json`의 `slug`/`platformVersion`/`entry`/`runtime`.

추가 작업:
1. `<SPACE>/server/src/config.json`의 `install.spaceDir`를 `<SPACE>`로, `install.scriptsDir`를 `<REPO>/scripts`로, `install.voiceHome`을 방 데이터 폴더(기본 `$HOME/.muse-room`, `bash "$REPO_DIR/home.sh"`가 알려 준다)의 **절대 경로**로 맞춘다.
2. `<SPACE>/space.json`의 `name`을 `"뮤즈 룸"`, `description`을 `"뮤즈와 방에서 글과 목소리로 대화하는 스페이스"`로 맞춘다.
3. 공유 폴더를 만든다:
   ```sh
   mkdir -p "<SPACE>/shared/voice" "<SPACE>/shared/usage"
   ```
4. **Tailwind 스캔 범위 제한.** 번들에 `mp4`가 있으면 Tailwind가 영상 바이너리를 읽어 잘못된 CSS를 만든다. `<SPACE>/client/src/theme.css`에 `@import "tailwindcss";` 줄이 있으면 그 줄만 아래처럼 바꾼다(`@theme` 블록은 그대로).
   ```css
   @import "tailwindcss" source(none);
   @source "./**/*.{tsx,html}";
   ```
   `<SPACE>/client/index.html`이 있으면 `@source "../index.html";`도 넣는다. `theme.css`나 Tailwind를 불러오는 방식이 이와 다르면 추측해서 고치지 말고 파일 내용을 보고한다.
5. 빌드가 `Duplicate identifier`를 `media-types.d.ts`에서 내면 틀이 이미 같은 선언을 가진 것이므로 `<SPACE>/client/src/media-types.d.ts`를 지운다. 그 밖의 타입·모듈 오류는 우회하지 말고 전문을 보고한다. 추가 npm 패키지는 필요 없다.

## 4. 0단계 빌드 확인 (영상 없음)

영상을 넣기 전에 스페이스 빌드·게시 도구로 빌드하고 화면을 연다.
- 확인: 영상 없이 기본 배경으로 방이 열리고, 대사창·메신저 창·메뉴(준비 중 앱 포함)가 보인다.
- 전체 화면 버튼은 화면이 허용할 때만 구석에 작게 나타나고, 눌렀는데 거부되면 사라진다. 둘 다 정상이다.

## 5. 단계별 영상 설치

**영상 화질은 낮추지 않는다.** 단계마다 `stage-videos.mjs` 실행 → 스페이스 빌드 → 화면 재생 확인을 반복한다.

```sh
node "<REPO>/scripts/stage-videos.mjs" --space "<SPACE>" --stage 1
```

| 단계 | 들어가는 장면 | 미디어 누적 크기(바이트) | 직전 단계 대비 |
| --- | --- | ---: | ---: |
| `--stage 0` | 영상 없음 | 0 | - |
| `--stage 1` | `v2`의 `idle.mp4` + 정지 그림 | 6,739,744 | +6,739,744 |
| `--stage 2` | `v2` 전체 | 55,017,620 | +48,277,876 |
| `--stage 3` | `prone-v1` 추가 | 61,218,452 | +6,200,832 |
| `--stage 4` | `seated-v1` 추가 | 136,226,111 | +75,007,659 |

- 영상 원본은 저장소의 `web/home-clips`(단독 묶음은 `media/home-clips`)다. 다른 곳을 쓸 때만 `--source`를 준다.
- 정지 그림 PNG 세 장은 묶음의 `stills/`에 든 WebP로 바꿔 넣는다. 원본 PNG가 묶음을 만들 때와 다르면 PNG를 그대로 넣고 출력의 `originalStills`에 적는다. 이 경우 크기가 위 표보다 커지므로 보고한다.
- 출력의 `skipped`에 장면이 있으면 저장소에 그 영상이 아직 없는 것이다. 보고하고 넘어간다.
- 스크립트는 `client/src/media/`를 새로 채우고 `client/src/scene-media.ts`를 다시 쓴다. 두 곳은 손으로 고치지 않는다.

### 실패하면 되돌리기

1. 빌드나 재생이 실패한 단계 번호, 출력의 `totalBytes`·`largestFile`, 오류 문구를 적는다.
2. 직전에 통과한 단계 번호로 같은 명령을 다시 실행한다(예: 4단계가 실패하면 `--stage 3`).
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

기존 방이 켜져 있고 그 방의 음성을 함께 쓸 수 없으면(옛 버전이거나 상태 확인 실패) 새 엔진을 켜지 않고 종료 코드 3으로 끝난다. **사용자에게 아래를 설명하고 고른 것만 실행한다. 승인 없이 옛 방을 끄거나 업데이트하지 않는다.**

| 선택 | 승인 뒤 실행 | 영향 |
| --- | --- | --- |
| 옛 방 업데이트(권장) | `bash "$REPO_DIR/update.sh"` | 옛 방이 다시 시작하고 음성을 함께 쓴다 |
| 옛 방 끄기 | `bash "$REPO_DIR/stop.sh"` | `bash "$REPO_DIR/start.sh"` 전까지 옛 방을 쓸 수 없다 |
| 둘 다 유지 | 위 `speak-turn.mjs` 명령에 `--second-engine` 추가 | 음성 모델 메모리를 두 배 쓴다 |

선택한 뒤 `--setup`을 다시 실행한다. `--second-engine` 승인은 `$VOICE_HOME/space-voice/second-engine-approved` 파일로 남는다. 철회하면 그 파일을 지운다.

### 사용량

```sh
node "<REPO>/scripts/sync-usage.mjs" --space "<SPACE>" --home "$VOICE_HOME" --once
```

계속 갱신하려면 사용자 동의 후 `--daemon`을 쓴다(10분 조회, 1시간 또는 변동 시 기록, 35일 보관, 15일 표시).

## 7. 동작 확인 및 보고 항목

설치 후 실제로 확인해 **통과/실패/미확인**으로 나누어 보고한다.

1. 스페이스 빌드·게시 성공 여부와 틀 파일 변경 여부
2. 단계(0~4)별 결과와, 실패 시 단계·`totalBytes`·오류 문구
3. 인사 한 마디 전송 → `spawnTask` 깨어남 → `saveReply`(일본어 `text` + 한국어 `display`) → `<SPACE>/shared/voice/turn-<id>-1.wav` 생성과 걸린 시간(초)
4. 한국어 대사가 먼저 보이고 소리가 문장 순서대로 나는지(소리는 사용자에게 확인 요청)
5. 답을 기다리는 중에 이어서 두 번째 말을 보내도 둘 다 답이 오는지
6. 새로고침 뒤 메신저 창에 대화가 남는지
7. `<SPACE>/shared/usage/state.json` 생성과 남은 사용량 표시
8. 기본·누운·앉은 장면에서 머리와 구두가 창에 가리지 않고 빈 띠가 없는지, 한글이 깨지지 않는지

## 8. 업데이트 절차

1. 저장소 최신화: `git -C "$REPO_DIR" pull --ff-only`
2. `<REPO>/release.json`의 파일 해시를 확인한다.
3. 3번 표의 파일 중 `server/src/config.json`, `client/src/scene-media.ts`를 뺀 것과 새로 생긴 `drizzle/*.sql`만 복사한다.
4. **`server/src/config.json`, 이미 적용된 `drizzle/*.sql`, 틀 파일, `theme.css`의 스캔 제한은 그대로 둔다.**
5. 지금 통과해 있는 단계 번호로 `stage-videos.mjs`를 다시 실행한다.
6. 빌드·게시 후 `speak-turn.mjs --setup`으로 음성을 다시 확인한다.

## 문제 해결

| 증상 | 확인할 곳 | 조치 |
| --- | --- | --- |
| 60초 안에 답이 없음 | `room_turns.dispatched`, `error` | `spawnTask` 실패 또는 `saveReply`가 불리지 않음. 화면의 `다시 보내기`로 재시도 |
| 글은 보이는데 소리가 안 남 | `<SPACE>/shared/voice/status.json`, `turn-<id>-<seq>.failed`, `$VOICE_HOME/space-voice/daemon.log` | `speak-turn.mjs --setup` 다시 실행, 화면을 한 번 눌러 소리 잠금 해제. 음성 WAV는 8,388,608바이트를 넘으면 읽지 않는다 |
| 음성 명령이 종료 코드 3 | 6번의 표 | 사용자 선택 뒤 다시 실행 |
| 화면 모양이 깨짐 | `theme.css`의 `@source` | 3번의 스캔 제한 확인 |
| 영상이 재생되지 않음 | `stage-videos.mjs` 출력 | 직전 단계로 되돌리고 크기 보고 |
| 답이 올 때마다 화면이 새로고침됨 | `server/src/actions.ts` | `saveReply`·`voiceReady`에 `ctx.invalidateQueries()`가 있으면 제거 |
| `EROFS` 쓰기 오류 | `server/src/privileged.ts` | 액션은 `shared/`를 읽기만 한다. 쓰기는 VM 스크립트에서만 |
