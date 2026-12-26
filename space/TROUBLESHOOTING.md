# 문제 해결

설치나 업데이트가 끝난 방에서 무언가 안 되거나, 다른 문서가 여기를 가리킬 때 해당 항목만 읽는다.

| 증상 | 확인할 곳 | 조치 |
| --- | --- | --- |
| 60초 안에 답이 없음 | `room_turns.dispatched`, `error` | `dispatched`는 0이면 안 보냄, 1이면 보냄, 그보다 큰 수면 그 시각(밀리초)까지 보내는 중이다. `spawnTask` 실패 또는 `saveReply`가 불리지 않음. 화면의 `다시 보내기`로 재시도 |
| 방을 열어도 음성 준비 작업이 돌지 않음 | `<SPACE>/shared/voice/status.json`의 `state`·`at`, `room_settings`의 `voiceWake`·`voiceConfirmedAt` | 6시간 안에 음성 준비가 확인됐으면 정상이다(10분 안에 보낸 말이 있거나 목소리를 꺼도 돌지 않는다). 바로 켜려면 `speak-turn.mjs --setup` |
| 글은 보이는데 소리가 안 남 | `<SPACE>/shared/voice/status.json`, `turn-<id>-<seq>.failed`, `<VOICE_HOME>/space-voice/daemon.log` | `speak-turn.mjs --setup` 다시 실행, 화면을 한 번 눌러 소리 잠금 해제. 음성 WAV는 8,388,608바이트를 넘으면 읽지 않는다 |
| 음성 명령이 종료 코드 3 | 아래 '음성 명령이 종료 코드 3' | 사용자 선택 뒤 다시 실행 |
| 화면 모양이 깨짐 | `theme.css`의 `@source` | [INSTALL.md](INSTALL.md) 3번의 스캔 제한 확인 |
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
| 메이드가 목록에 없거나 고를 수 없다고 나옴 | 설정 '메이드' 아래 문구, `listMaids`의 `broken`, `<SPACE>/shared/maids/<id>/maid.json` | [UPDATE.md](UPDATE.md) 2번 보존 검사 출력의 `maids`에서 `problem`을 본다(옛 판은 이름이 규칙에 맞지 않거나 `maid.json`이 없는 폴더를 말없이 뺀다). 폴더를 손으로 고치지 말고 문구를 그대로 적은 뒤, 작업 폴더에서 `register-maid.mjs --check`로 검사하고 사용자 확인 뒤 `--replace`로 다시 등록 |
| 메이드의 표정 영상이 나오지 않고 그림만 보임 | `add-maid-clip.mjs --list`의 `have`, 기기의 '동작 줄이기'와 저전력 모드 | `have`에 없으면 넣지 않은 것이다. 그림 세트를 새로 등록했으면 옛 영상은 쓰지 않는다. 동작 줄이기가 켜져 있으면 그림이 정상이고, 저전력 모드면 화면을 한 번 누른다 |
| `EROFS` 쓰기 오류 | `server/src/privileged.ts` | 액션은 `shared/`를 읽기만 한다. 쓰기는 VM 스크립트에서만 |

## 음성 명령이 종료 코드 3

기존 방이 켜져 있고 그 방의 음성을 함께 쓸 수 없으면(옛 버전이거나 상태 확인 실패) 새 엔진을 켜지 않고 종료 코드 3으로 끝난다. **사용자에게 아래를 설명하고 고른 것만 실행한다. 승인 없이 옛 방을 끄지 않는다.** 옛 방은 더 배포하지 않아 업데이트할 수 없고, 저장소를 최신화하면 옛 방의 실행 스크립트와 화면 파일이 없어져 옛 방 화면은 더 열리지 않는다. 켜져 있는 옛 방의 음성 엔진은 그대로 함께 쓸 수 있다.

| 선택 | 승인 뒤 실행 | 영향 |
| --- | --- | --- |
| 옛 방 끄기(권장) | 아래 '옛 방 끄기' | 옛 방과 그 음성 엔진이 꺼진다. 다시 켤 수 없다 |
| 둘 다 유지 | 하던 `speak-turn.mjs … --setup` 명령에 `--second-engine` 추가 | 음성 모델 메모리를 두 배 쓴다 |

**옛 방 끄기:** 사용자가 고른 뒤에만 한다. `<VOICE_HOME>/server.json`의 `pid` 값을 읽고, 그 번호의 프로세스가 옛 방 서버인지 확인한 뒤 그 번호만 끈다. 프로세스가 없거나 다른 프로그램이면 끄지 말고 알린다. 이름으로 찾아 끄지 않는다.

```sh
ps -o pid=,args= -p <pid>
kill <pid>
```

선택한 뒤 `--setup`을 다시 실행한다. `--second-engine` 승인은 `<VOICE_HOME>/space-voice/second-engine-approved` 파일로 남는다. 철회하면 그 파일을 지운다.

## 중간에 끊긴 실행

`<SPACE>/.muse-room-update`나 `<SPACE>/.muse-room-stage`가 남아 있으면 파일을 바꾸던 스크립트가 끊긴 것이다. 지우지 않는다. 안에 원래 파일이 들어 있을 수 있다. 아래 명령은 바꾸다 만 파일을 바꾸기 전으로 돌려놓고 임시 폴더를 지운다. 새 파일을 넣지는 않는다.

```sh
node "<REPO>/scripts/update-space.mjs" --space "<SPACE>" --recover
```

그다음 하던 문서로 돌아가 미리 보기부터 다시 한다. 백업 폴더는 새 이름으로 만든다. 다른 명령이 아직 실행 중이라는 문구면 끝날 때까지 기다리고, 이 스크립트가 만들지 않은 폴더라는 문구면 지우지 말고 알린다.

## 옛 방식 백업으로 되돌리기

`backup.json`이 없는 백업(예전에 손으로 복사한 `space-backup-…`)은 `update-space.mjs`가 받지 않는다. 사용자에게 알리고, 되돌려도 좋다는 답을 받은 뒤에만 한다.

1. [ROLLBACK.md](ROLLBACK.md) 1번의 보존 검사를 하고, 0이 아니면 멈춘다.
2. 백업에 `client/src`와 `server/src`가 모두 들어 있는지 확인하고, 지금의 두 폴더를 스페이스 밖의 새 폴더로 옮겨 둔다(지우지 않는다).
3. 백업의 두 폴더를 그 자리에 복사한다. 겹쳐 쓰면 새 판의 파일이 남아 옛 `schema.ts`와 타입이 맞지 않는다. `<SPACE>/shared/`는 그대로 두고, 새 `stage-videos.mjs`는 실행하지 않는다.
4. ROLLBACK.md 4번부터 이어서 한다.

백업이 아예 없으면 추측으로 만들지 말고 알린다. 사용자가 저장소의 옛 판에서 다시 깔기를 원하면, 새로 만든 빈 폴더에 `git archive <설치된 판의 커밋>`으로 그 판을 풀고 [INSTALL.md](INSTALL.md) 3번 표대로 복사한 뒤 **그 판의** `stage-videos.mjs`를 쓰던 단계 번호로 실행한다.
