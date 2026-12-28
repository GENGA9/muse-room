# 뮤즈 룸 업데이트

설치된 뮤즈 룸을 새 판으로 올리는 순서다. 위에서 아래로 한 단계씩 한다. 이 문서와 [STAGES.md](STAGES.md), [CHECKS.md](CHECKS.md), 카드·이야기·그림을 지키는 [GAME-DATA.md](GAME-DATA.md)만 읽으면 된다. 실패했을 때만 [ROLLBACK.md](ROLLBACK.md)를 읽는다. `<REPO>`·`<SPACE>`·`<VOICE_HOME>`의 뜻과 어떤 일에서나 지킬 것은 [SKILL.md](SKILL.md)에 있다.

파일을 지우고 복사하는 일은 손으로 하지 않고 `update-space.mjs`가 한다. 이 스크립트는 기본이 미리 보기이고, `--apply`를 붙일 때만 바꾼다. 하는 일은 4번에 모두 적었다.

## 이번 판에서 바뀐 것

- 휴대폰에서 방의 모든 캐릭터 영상(인사, 대기, 말하기, 듣기, 생각, 웃기, 쓰다듬기, 엎드린 자세)을 통째로 받아 재생한다. 사용자 아이폰의 '영상 시험'에서 앱 전용 주소로 바로 재생할 때만 끊기는 것이 확인되어 바꿨다. 받지 못한 영상만 전처럼 주소로 바로 재생한다. **고친 판을 실제 아이폰에서 본 결과는 아직 없으니 '고쳤다'고 보고하지 않는다.** 화질과 영상 파일은 그대로이고 PC의 재생 방식도 그대로다.
- 설정 → 캐릭터 영상 → `자세히`의 글에 `통째로 받은 영상으로 재생`이나 `주소로 바로 재생`이 나오고, 주소로 돌아간 영상이 있으면 이름과 이유가 붙는다. `영상 시험`의 판정 글도 지금 방식에 맞췄다.
- 롤플레잉의 시작 화면, 학생 파일, `장면 보기` 입력줄에 방 화면의 단추·입력칸 색이 섞이던 것을 고쳤다.
- 카드, 서버 동작, 저장 방식은 `be221be` 판과 같다.
- `9f132bc`나 `1f5bebb` 판에서 올라오면 `be221be` 판의 변경도 함께 들어온다: 넣은 시나리오 카드 네 장(`poison-in-the-bottle`, `the-immaculate-maid`, `cf-pw5-hina-chan-v1`, `cf-pw-crash-into-another-world-v1`)이 원본 카드의 구성을 따른 전용 화면으로 열린다. 이전의 큰 그림 화면은 `장면 보기`로 볼 수 있다. 하던 이야기도 본문이 같은 카드이면 새 화면으로 열리고 저장된 글과 값은 그대로다(`【Day 1 | Survivors: …】`나 `[KILL BROADCAST]` 같은 표식만 화면에서 한국어로 바꿔 보여 준다). 학생 파일과 난이도 고르기는 새로 시작하는 이야기에만 나온다. `poison-in-the-bottle`에는 학생 메모, 지도 표시, 가방의 쓰기·버리기, 가려 둔 속마음이 더해졌다. 메모·표시·버리기는 액션 `roleplayEdit`로 저장하고 뮤즈를 깨우지 않는다. 기본 두 세계와 사용자가 추가한 다른 카드는 전과 같은 화면이다.
- `1f5bebb` 판에서 올라오면 `9f132bc` 판의 변경도 함께 들어온다: 휴대폰 인사의 세 조각을 한 영상으로 이어 재생하고, `poison-in-the-bottle`의 생존자 수를 사망 기록에 맞춰 낮춰 보여 주며, 방 대화에서 답을 쓰는 동안 작업 중 표시가 나온다.
- `be221be`·`9f132bc`·`1f5bebb` 판에서 올라오면 새 마이그레이션은 없다. 더 옛 판에서 올라오면 그 사이에 생긴 것이 3번의 `migrations.added`에 나온다.
- 영상·그림·음성은 그 세 판과 같고 새 판 3단계의 `client/`는 323,289,319바이트다([STAGES.md](STAGES.md)).

## 1. 저장소 최신화

```sh
test -e "$HOME/.ssh/config" && echo "ssh 설정 있음" || echo "ssh 설정 없음 또는 끊김"
```

없거나 끊겼을 때만 [SSH-LINK.md](SSH-LINK.md)를 따르고, 거기서 멈추라고 하면 멈춘다. 이어서 pull 전 커밋을 적고, 받고, 받은 뒤 커밋을 적는다.

```sh
git -C "$HOME/workspace/muse-room" rev-parse HEAD
git -C "$HOME/workspace/muse-room" pull --ff-only
git -C "$HOME/workspace/muse-room" rev-parse HEAD
```

새로 clone하지 않는다. clone이 다른 폴더에 있으면 그 경로를 쓴다. `pull`이 실패하면 반복하지 말고 오류 문구를 그대로 알린다.

**설치된 판의 커밋**을 정한다. pull 전 커밋과 다를 수 있다.

- 지난 업데이트나 설치가 끝까지 됐으면 그때 깔린 판이다.
- 지난 업데이트를 되돌렸으면 되돌린 뒤 보고한 판이다(저장소는 이미 더 새 판까지 받아져 있다).
- 적어 둔 곳이 없으면 2번 명령에서 `--installed`를 뺀다. 가장 비슷한 판을 찾아 출력의 `installed`에 적으니 그 값을 보고한다.

지금 통과해 있는 영상 단계도 적어 둔다.

**사용자의 카드·이야기·그림·설정을 적어 둔다.** 덮어쓰기 전에 [GAME-DATA.md](GAME-DATA.md)의 '적어 두기'대로 `<게임 기록 폴더>/before`에 남긴다. 읽기만 한다. 적지 못하면 다음 단계로 가지 말고 알린다.

## 2. 캐릭터 보존 검사

등록한 메이드와, 화면·서버 코드나 그림을 직접 고쳐 넣은 캐릭터와 시나리오 카드를 잃지 않게 하는 검사다. `<SPACE>`는 읽기만 하고, 사라질 파일과 등록한 메이드의 사본, 코드에 직접 넣은 카드(`cards/`)를 보관 폴더에 남긴다. `<보관 폴더>`는 `$HOME/.muse-room/space-keep-<날짜-시각>`처럼 스페이스 밖의 아직 없는 폴더다. 업데이트가 끝나도 지우지 않는다.

```sh
node "<REPO>/scripts/inspect-space.mjs" --space "<SPACE>" --installed "<설치된 판의 커밋>" --keep "<보관 폴더>"
```

| 종료 코드 | 뜻 | 할 일 |
| --- | --- | --- |
| 0 | 사라질 파일이 없음 | 3번으로 간다. `outside`(업데이트가 건드리지 않는 추가 파일)와 `settings`(`config.json`에서 달라진 값)는 보고에 적는다. `cards.found`나 `cards.unread`가 비어 있지 않으면 0이어도 아래 '코드에 넣은 시나리오 카드'를 먼저 본다 |
| 3 | 업데이트로 사라질 파일이 있음(`atRisk`) | **아무것도 덮어쓰지 않고 멈춘다.** 아래를 따른다 |
| 4 | `--installed`에 적은 판이 실제 설치와 맞지 않음 | 보관한 것이 없다. 기록을 다시 확인하고 맞는 커밋으로 다시 실행한다 |
| 1 | 검사 실패 | 멈추고 오류 문구를 그대로 알린다. 저장소에 그 커밋이 없다는 문구면 거기 적힌 `fetch`를 한 번만 하고 다시 실행한다 |

**종료 코드 3이면:**

1. `<보관 폴더>/changed/`(지금 파일)와 `original/`(설치된 판의 원본)을 비교해 파일마다 무엇을 바꾼 것인지, 어떤 캐릭터의 것인지 적는다. 모르면 모른다고 적는다.
2. 파일 목록, 캐릭터, 새 판의 등록 방식으로 옮길 수 있는지를 사용자에게 알리고 답을 기다린다. **답을 받기 전에는 등록도 덮어쓰기도 하지 않는다.**
3. 옮길 수 있고 사용자가 좋다고 하면 [MAID-PROMPT.md](MAID-PROMPT.md)의 '코드에 직접 넣었던 캐릭터 옮기기'대로 등록한 뒤, 새 보관 폴더로 이 검사를 다시 한다(앞의 보관 폴더도 지우지 않는다). 옮길 수 없는 것은 이유를 알린다.
4. 사용자가 그 파일들을 덮어써도 된다고 한 뒤에만 3·4번 명령에 `--overwrite-listed`를 붙여 이어 간다. 고친 코드를 새 판에 손으로 합치지 않는다.

**코드에 넣은 시나리오 카드:** 출력의 `cards.found`는 설치된 판에 없거나(`added`) 내용이 다른(`modified`) 카드이고, `<보관 폴더>/cards/<이름>/`에 다시 넣을 수 있는 `card.json`과 그림으로 꺼내 두었다.

- 카드 이름과 `missingPictures`(찾지 못한 그림)를 사용자에게 알린다. 덮어써도 된다는 답을 받아 새 판을 올린 뒤, 7번의 0단계 게시가 되면 [CARDS.md](CARDS.md)대로 바로 넣는다. 그때까지는 목록에서 잠시 빠진다.
- `cards.unread`는 카드가 있을 수 있는데 꺼내지 못한 코드다. **카드가 없다고 보고하지 않는다.** 파일 이름과 이유를 알리고, CARDS.md의 '꺼내지 못한 카드'를 따른다. 사용자의 답 없이 덮어쓰지 않는다.

## 3. 바꿀 목록 미리 보기

`<백업 폴더>`는 `$HOME/.muse-room/space-backup-<날짜-시각>`처럼 스페이스 밖의 아직 없는 폴더다. 미리 보기는 아무것도 쓰지 않는다. 백업 폴더에는 설치돼 있는 `client/src`와 `server/src`가 통째로 복사된다(`be221be`·`9f132bc`·`1f5bebb` 판 3단계 설치면 약 325MB). 4번 전에 그만큼의 공간이 남아 있는지 `df -h "$HOME"`로 본다.

```sh
node "<REPO>/scripts/update-space.mjs" --space "<SPACE>" --record "<보관 폴더>/record.json" --backup "<백업 폴더>"
```

- `added`·`changed`·`removed`가 바뀔 파일의 전부다. `from`이 설치된 판, `to`가 새 판인지 확인한다.
- `migrations.added`는 새로 넣을 DB 마이그레이션, `alreadyThere`는 같은 파일이 이미 있는 것(되돌렸던 설치에 남아 있을 수 있다)이다. `missing`이 비어 있지 않으면 설치된 판에 있던 마이그레이션 파일이 없는 것이니 4번으로 가지 말고 알린다.
- `<REPO>/scripts/`는 복사하지 않고 저장소에서 바로 쓴다. `settings.scriptsDir`가 `<REPO>/scripts`가 아니거나 `settings.spaceSlug`가 `다름`이면 고치지 말고 알린다.
- 종료 코드 3이면 사라질 파일이 있는 것이니 2번의 '종료 코드 3이면'을 따른다. 5면 등록한 메이드나 보관한 파일이 기록과 다른 것이니 멈추고 알린다. 그 밖의 오류는 문구를 그대로 알린다. 끊긴 실행의 흔적이 있다는 문구면 [TROUBLESHOOTING.md](TROUBLESHOOTING.md)의 '중간에 끊긴 실행'을 따른다.

## 4. 백업하고 바꾸기

3번과 같은 명령에 `--apply`를 붙인다.

```sh
node "<REPO>/scripts/update-space.mjs" --space "<SPACE>" --record "<보관 폴더>/record.json" --backup "<백업 폴더>" --apply
```

이 명령이 하는 일은 이것이 전부다.

1. `<REPO>`의 파일이 `release.json`의 해시와 같은지, 보존 검사 기록과 지금 상태가 맞는지 다시 확인한다. 하나라도 어긋나면 바꾸지 않고 끝난다.
2. `<SPACE>`의 `client/src`와 `server/src`를 `<백업 폴더>`에 복사하고 해시를 대조한다. 설치된 판의 커밋, 영상 단계, 파일 해시를 `backup.json`에 적는다.
3. 미리 보기에 나온 파일만 바꾼다. **삭제는 `client/src/viewer`, `client/src/art`, `server/src/roleplay` 안에서 새 판에 없는 파일만** 한다. 새 `drizzle/*.sql`은 넣기만 하고, 이미 있는 것은 고치지 않는다(내용이 다르면 멈춘다).
4. `server/src/config.json`에는 `spaceSlug`가 없을 때 `space.json`의 `slug` 값을 넣는다. 다른 값은 그대로 둔다.
5. 중간에 실패하면 바꾼 파일을 원래대로 돌려놓고 오류를 낸다.

`shared/`, `space.json`, 스페이스 틀 파일(`main.tsx`, `api.ts`, `spaceTarget.ts`, `theme.css`), `client/src/media/`, `client/src/scene-media.ts`, DB는 건드리지 않는다. 빌드·게시도 하지 않는다. `applied`가 `true`인지 확인한다.

## 5. 마이그레이션 적용

`migrations.added`의 파일을 틀의 방식대로 적용한다. 마이그레이션 목록 파일이 있는 틀이면 앞 번호와 같은 방식으로 등록한다. `alreadyThere`의 파일은 마이그레이션 기록으로 적용됐는지 확인해, **이미 적용된 것은 다시 적용하거나 고치지 않는다.** `0005_muse_routines.sql`의 `statement-breakpoint` 사이에 있는 트리거 본문은 하나의 SQL 문으로 적용돼야 한다. `0006_muse_drawing.sql`은 `뮤즈의 화실`이 쓰는 새 표 두 개(`drawing_tasks`, `drawing_rounds`)와 그 인덱스만 만들고, 있던 표에는 손대지 않는다. 틀 파일과 DB의 대화·롤플레잉·첨부·설정 데이터는 그대로 둔다.

이 단계에서는 표를 새로 만들거나 칸을 더하기만 한다. 롤플레잉(`roleplay_worlds`·`roleplay_sessions`), 설정(`room_settings`), 화실(`drawing_rounds`), 대화 표의 행을 지우거나 고치는 문장(`DELETE`·`UPDATE`·`REPLACE`·`DROP`)이 적용 목록에 있거나 틀의 도구가 표를 지우고 다시 만들겠다고 하면 **적용하지 말고 멈춰서 알린다.** DB를 초기화하거나 새로 만들지 않는다.

## 6. 음성 데몬 다시 켜기

켜져 있던 데몬은 옛 코드로 돌고 있고, 아주 옛 데몬은 상태 파일을 계속 다시 써서 게시를 막는다. 첫 게시 전에 끄고 새 파일로 켠다.

```sh
node "<REPO>/scripts/speak-turn.mjs" --space "<SPACE>" --home "<VOICE_HOME>" --stop
node "<REPO>/scripts/speak-turn.mjs" --space "<SPACE>" --home "<VOICE_HOME>" --setup
```

- `--stop`은 이 방의 음성 데몬인지 확인한 뒤 그 데몬에만 끄기를 요청하고 최대 30초 기다린다. 꺼져 있었으면 `wasRunning: false`로 성공한다. 실패하면 `--setup`으로 넘어가지 말고 문구를 알린다. 프로세스를 찾아 끄지 않는다. 다른 `--port`로 켰다면 두 명령에 같은 포트를 준다.
- `--setup`이 종료 코드 3이면 [TROUBLESHOOTING.md](TROUBLESHOOTING.md)의 '음성 명령이 종료 코드 3'을 사용자에게 설명하고 답을 기다린다.
- `sync-usage.mjs --daemon`을 켜 두었다면 켠 세션에서 끝내고 같은 명령으로 다시 켠다. 켠 곳을 모르면 그대로 두고 보고에 적는다.

## 7. 영상 단계마다 빌드·게시

[STAGES.md](STAGES.md)대로 `--stage 0` → `1` → `2` → `3`을 **하나씩** 한다. 단계마다 `stage-videos.mjs` 실행 → 빌드 → 게시 → 화면 확인을 하고 통과한 번호를 적는다. 0단계도 건너뛰지 않는다(4번에서 넣은 짧은 음성 이름표가 빈 표라서, 실행하지 않으면 대사가 자막만 나온다). 휴대폰용 인사 영상 3개는 2단계부터 들어간다.

**0단계 게시가 되면 화면 확인보다 먼저** 8번의 2(카드·이야기·그림·설정 대조)를 한다. 빠진 것이 2번에서 꺼낸 카드뿐이면 CARDS.md대로 바로 넣고 다시 대조한다. 0이 나오기 전에는 1단계로 가지 않는다.

- 빌드가 `client/src/media-types.d.ts`의 `Duplicate identifier`만 내면 틀에 같은 선언이 있는 것이므로 그 파일 하나만 지우고 다시 빌드한다.
- 그 밖의 타입·모듈 오류는 지시문으로 덮거나 고치지 않는다. 화면 코드 첫 줄의 `// @ts-nocheck`는 묶음에 원래 들어 있는 것이다.
- 막히면 실패한 상태로 다시 게시하지 말고 [ROLLBACK.md](ROLLBACK.md)를 읽는다. 새 게시가 성공하기 전까지 쓰던 판은 그대로 남는다.

## 8. 마무리

1. 보존 검사를 새 판 기준으로 대조한다.

   ```sh
   node "<REPO>/scripts/inspect-space.mjs" --space "<SPACE>" --installed "<새 판의 커밋>" --against "<보관 폴더>/record.json"
   ```

   - 0이면 이상이 없다. `customFilesNotInPlace`에는 사용자가 덮어써도 된다고 한 파일만 나온다.
   - 5면 등록한 메이드가 없어지거나 달라졌거나(`lostMaidFiles`·`changedMaidFiles`) 보관한 사본이 달라진 것이다(`damagedCopies`). 아무것도 지우지 말고 알린다. 사본은 `<보관 폴더>/maids/`에 있다.
   - 3이면 기록에 없던 파일이 새로 고쳐진 것이다(`unrecordedAtRisk`). 목록을 알린다.
2. 카드·이야기·그림·설정을 업데이트 전과 대조한다. [GAME-DATA.md](GAME-DATA.md)의 '적어 두기'대로 `<게임 기록 폴더>/after`에 다시 적고 실행한다.

   ```sh
   node "<REPO>/scripts/compare-game-data.mjs" --before "<게임 기록 폴더>/before" --after "<게임 기록 폴더>/after"
   ```

   0이고 `unverifiedDrawings`도 0이면 그대로다. `unverifiedDrawings`가 0보다 크면 새 판에서 화실 기록을 확인하지 못한 것이니 0이어도 멈추고 알린다. 5면 줄었거나 달라진 것이 있으니 멈추고 목록을 알린다. 1이면 기록을 읽지 못한 것이니 다시 적는다. 자세한 것은 GAME-DATA.md의 '대조하기'에 있다.
3. [CHECKS.md](CHECKS.md)의 17개를 확인해 보고한다.
4. 보관 폴더와 백업 폴더, 게임 기록 폴더의 위치, 새로 설치된 판의 커밋을 보고에 적는다. 백업은 지우지 않는다. 디스크를 비우려면 사용자가 폴더를 지정했을 때만 지운다. 보관 폴더와 게임 기록 폴더는 어떤 경우에도 지우지 않는다.

세트는 그대로인데 설정의 '메이드' 목록에 안 보이면 `artifact.invoke_action`으로 `listMaids`를 불러 `maids`의 id와 `broken`의 id·이유를 그대로 적는다. 손으로 고치지 않는다. 업데이트하면서 메이드 그림이나 표정 영상을 만들거나 등록하지 않는다(2번에서 사용자가 답한 옮기기는 제외).
