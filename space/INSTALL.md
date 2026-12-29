# 뮤즈 룸 처음 설치

스페이스 안에 뮤즈 룸을 새로 만드는 순서다. 이미 설치된 방을 새 판으로 올릴 때는 [UPDATE.md](UPDATE.md)를 읽는다. `<REPO>`·`<SPACE>`의 뜻과 어떤 일에서나 지킬 것은 [SKILL.md](SKILL.md)에 있다.

## 구조에서 알아 둘 것

- 영상은 **번들에 가져오기(import)** 해서 `assets/<이름>-<해시>` 주소로 재생한다. `shared/`의 영상은 주소로 열 수 없고, `public` 폴더 방식은 확인된 적이 없다.
- 액션이 파일을 읽어 돌려주는 크기는 12MB는 되고 13MB는 실패했다.
- PC 실기기에서 `requestFullscreen`은 permissions policy로 거부됐다.
- 아직 옮기지 않은 앱(오늘 보드·가계부·서재·지켜보기)은 메뉴에 넣지 않고, 그 앱을 여는 배경 자리(책장)도 만들지 않는다.
- 설정의 [모드]에서 **앉은 자세(`seated`, 기본)**와 **엎드린 자세(`prone`, 영상 폴더 `prone-v2`)**를 고른다. 고른 모드는 저장되어 새로고침해도 유지된다. `prone-v2` 영상이 설치에 없으면(옛 저장소 판) '엎드린 자세'는 '준비 중'으로 눌리지 않는다.
- 설정의 [메이드]에서 기본 뮤즈와 등록한 표정 그림 세트를 고른다. 그림 세트는 VM 스크립트가 `<SPACE>/shared/maids/`에 등록하고 화면은 읽기만 한다. 만드는 순서는 [MAID-PROMPT.md](MAID-PROMPT.md)에 있다. 등록한 세트에는 표정마다 짧은 영상을 하나씩 더할 수 있고(선택), 그 순서는 [MAID-VIDEO-PROMPT.md](MAID-VIDEO-PROMPT.md)에 있다.
- 가까이(`close`)·옛 엎드린 영상(`prone-v1`)·독립 아바타는 레거시로 설정 화면에서 숨긴다. 가까이는 4단계를 설치했을 때 주소의 `?scene=close`로 열린다. `prone-v1`은 설치하지 않는다.

## 0. 저장소 받기

방 저장소는 `$HOME/workspace/muse-room`에 두고, 스페이스판은 그 안의 `space/` 폴더다. 영상은 저장소의 `web/home-clips`를 그대로 쓰므로 저장소에 두 번 들어 있지 않다.

```sh
test -e "$HOME/.ssh/config" && echo "ssh 설정 있음" || echo "ssh 설정 없음 또는 끊김"
```

없거나 끊겼을 때만 [SSH-LINK.md](SSH-LINK.md)를 따르고, 거기서 멈추라고 하면 멈춘다. 받아 둔 clone이 없을 때만 새로 받는다.

```sh
git clone -q --depth 1 "https://github.com/GENGA9/muse-room.git" "$HOME/workspace/muse-room"
```

이미 받아 둔 clone이 있으면 새로 받지 말고 그 폴더에서 pull만 한다.

```sh
git -C "$HOME/workspace/muse-room" pull -q --ff-only
```

받은 뒤 커밋을 적고 스페이스판이 있는지 본다.

```sh
git -C "$HOME/workspace/muse-room" log -1 --format='%H %cI %s'
ls "$HOME/workspace/muse-room/space"
```

- 설치돼 있는 원격 주소와 `~/.ssh/config`의 ssh 별칭은 바꾸지 않는다. `pull`이 실패하면 키나 암호를 출력하지 말고 오류 문구를 그대로 보고한다.
- `space/` 폴더가 없으면 저장소에 스페이스판이 아직 올라오지 않은 것이므로 멈추고 보고한다.
- 단독 묶음(영상까지 든 폴더)을 따로 받았다면 그 폴더가 `<REPO>`다. 단독 묶음에는 git 기록이 없어 [UPDATE.md](UPDATE.md)의 보존 검사와 파일 바꾸기를 쓸 수 없다.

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
| `client/src/line-voice.ts` | `client/src/` | 짧은 대사 음성 목록(처음에는 빈 표). `App.tsx`가 불러오므로 함께 복사하고, 음성은 [STAGES.md](STAGES.md)의 `stage-videos.mjs`가 채운다 |
| `client/src/emotion-voice.ts` | `client/src/` | 감정 소리 목록(처음에는 빈 표). `App.tsx`가 불러오므로 함께 복사하고, 소리는 [STAGES.md](STAGES.md)의 `stage-videos.mjs`가 채운다 |
| `client/src/roleplay-art.ts`, `client/src/art/` 폴더 전체 | `client/src/` | 롤플레잉 장소 배경·인물 그림, 배경음악(`art/music/*.m4a`)과 그 목록. `App.tsx`가 불러오므로 함께 복사한다 |
| `client/src/drawing-art.ts` | `client/src/` | `뮤즈와 스케치 퀴즈`의 장면 그림 목록. 그림이 든 묶음이면 파일은 `art/drawing/`에 있고, 없으면 빈 표라서 바스트업만 나온다. `App.tsx`가 불러오므로 함께 복사한다 |
| `server/src/actions.ts`, `attachments.ts`, `routines.ts`, `privileged.ts`, `prompt.ts`, `schema.ts` | `server/src/` | 서버 액션과 DB 스키마. `attachments.ts`는 대화 첨부, `routines.ts`는 할 일 창의 루틴 요청을 처리한다 |
| `server/src/roleplay-actions.ts`, `roleplay-core.ts`, `roleplay-card-pack.ts` | `server/src/` | 롤플레잉 액션과 시나리오 카드 데이터. `roleplay-card-pack.ts`가 빠지면 빌드가 `Cannot find module './roleplay-card-pack'`으로 실패한다 |
| `server/src/roleplay-diagnostics.ts` | `server/src/` | 롤플레잉 턴별 진단 기록. `roleplay-actions.ts`가 불러오므로 함께 복사한다 |
| `server/src/roleplay-added-cards.ts` | `server/src/` | 사용자가 추가한 시나리오 카드와 그 그림을 다루는 액션 |
| `server/src/drawing-actions.ts`, `drawing-words.ts`, `drawing-initials.ts`, `drawing-prompt.ts`, `drawing-picture.ts` | `server/src/` | `뮤즈와 스케치 퀴즈`(그림 맞히기) 직접 추론과 에이전트 호출, 초성, 선 그림 검사. `actions.ts`가 불러오므로 함께 복사한다 |
| `server/src/drawing-word-list.ts`, `drawing-word-hints.ts`, `drawing-judge.ts` | `server/src/` | 뮤즈가 그리는 새 제시어, 종류와 초성 힌트, 정확 판정 규칙. 그림 게임 서버 파일과 함께 복사한다 |
| `server/src/roleplay/` 폴더 전체 | `server/src/roleplay/` | 롤플레잉 진행 코드·기본 세계·엔진. `LICENSE`·`NOTICE`도 함께 둔다 |
| `server/src/config.json` | `server/src/config.json` | 아래 경로 수정 |
| `drizzle/0002_muse_room.sql` | `drizzle/` | 첫 마이그레이션 뒤 번호 유지 |
| `drizzle/0003_muse_roleplay.sql` | `drizzle/` | 롤플레잉 표(`roleplay_sessions`, `roleplay_worlds`) |
| `drizzle/0004_muse_attachments.sql` | `drizzle/` | 대화 첨부 표(`room_attachments`, `room_turn_attachments`) |
| `drizzle/0005_muse_routines.sql` | `drizzle/` | 루틴 사본과 확인 시각, 부탁 상태를 저장하는 표·인덱스·트리거 |
| `drizzle/0006_muse_drawing.sql` | `drizzle/` | `뮤즈와 스케치 퀴즈` 표(`drawing_tasks`, `drawing_rounds`)와 인덱스 |
| `drizzle/0007_muse_roleplay_diagnostics.sql` | `drizzle/` | 롤플레잉 진단 기록 표(`roleplay_diagnostics`)와 인덱스 |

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
- 확인: 영상 없이 기본 배경으로 방이 열리고, 대사창·메신저 창·메뉴(대화·할 일·알림·설정·롤플레잉·뮤즈와 스케치 퀴즈)가 보인다.
- 전체 화면 버튼은 화면이 허용할 때만 구석에 작게 나타나고, 눌렀는데 거부되면 사라진다. 둘 다 정상이다.

## 5. 단계별 영상 설치

[STAGES.md](STAGES.md)를 읽고 0단계 → 1단계 → 2단계 → 3단계를 하나씩 한다. 막히면 직전에 통과한 단계로 돌아가 보고한다.

## 6. 목소리(`irodori-cpu`)와 사용량 준비

방 데이터 폴더의 `voice/`에 `irodori-cpu`와 음성 파일이 이미 설치되어 있으면 그대로 쓴다.

```sh
node "<REPO>/scripts/speak-turn.mjs" --space "<SPACE>" --home "<VOICE_HOME>" --setup
```

설치되어 있지 않으면 사용자에게 약 1.7GB 다운로드를 먼저 알린 뒤 `--install --setup`으로 실행한다.

출력의 `engine`이 `room`이면 켜져 있는 기존 방의 음성을 함께 쓰는 것이고, `daemon`이면 스페이스용 음성 데몬을 쓰는 것이다.

`--setup`이 **종료 코드 3**으로 끝나면 켜져 있는 옛 방 때문에 모델이 두 번 올라갈 수 있는 것이다. [TROUBLESHOOTING.md](TROUBLESHOOTING.md)의 '음성 명령이 종료 코드 3'을 사용자에게 설명하고 고른 것만 한다.

### 사용량

```sh
node "<REPO>/scripts/sync-usage.mjs" --space "<SPACE>" --home "<VOICE_HOME>" --once
```

계속 갱신하려면 사용자 동의 후 `--daemon`을 쓴다(10분 조회, 1시간 또는 변동 시 기록, 35일 보관, 15일 표시). 데몬은 음성 상태와 사용량 파일을 내용이 달라질 때만 쓰고, 사용량이 같으면 최근 조회 시각만 `<SPACE>/shared/usage/checked-at.json`에 따로 적는다. `speak-turn.mjs --turn`·`--roleplay`도 음성 처리를 한 뒤 사용량 파일이 없거나 마지막 조회가 10분을 넘겼으면 한 번 조회한다. 화면은 사용량을 2분 간격으로 읽으므로 답이 온 직후에 숫자가 바로 바뀌지 않을 수 있다.

## 7. 확인과 보고

[INSTALL-CHECKS.md](INSTALL-CHECKS.md)의 항목을 확인해 통과/실패/미확인으로 보고한다. 설치한 저장소 커밋을 함께 적는다. 다음 업데이트의 '설치된 판의 커밋'이다.
