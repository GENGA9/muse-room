---
name: muse-room-space
description: Meta Muse 스페이스 안의 '뮤즈 룸'(방 화면·대화·목소리·사용량)을 설치하고 업데이트하는 안내의 첫 장. 하려는 일에 맞는 문서 하나를 골라 읽는다. 사용자가 캐릭터 그림을 붙이고 '이 그림으로 메이드를 교체해 줘'라고 하거나 메이드 표정에 영상을 넣어 달라고 할 때도 여기서 시작한다. 기존 시험 스페이스와 방 데이터는 건드리지 않는다.
---

# 뮤즈 룸 — 스페이스판 안내

Meta Muse 에이전트가 스페이스 안에 **뮤즈 룸**을 설치하고 새 판으로 올릴 때 쓰는 문서다. 아래 표에서 지금 할 일의 문서만 읽는다.

| 할 일 | 읽을 문서 |
| --- | --- |
| 설치된 방을 새 판으로 올리기 | [UPDATE.md](UPDATE.md) → [STAGES.md](STAGES.md) → [CHECKS.md](CHECKS.md) |
| 업데이트가 실패해 되돌리기 | [ROLLBACK.md](ROLLBACK.md) |
| 처음 설치하기 | [INSTALL.md](INSTALL.md) → [STAGES.md](STAGES.md) → [INSTALL-CHECKS.md](INSTALL-CHECKS.md) |
| `~/.ssh/config` 링크가 없거나 끊김 | [SSH-LINK.md](SSH-LINK.md) |
| 설치된 방에서 무언가 안 됨 | [TROUBLESHOOTING.md](TROUBLESHOOTING.md) |
| 시나리오 카드를 넣거나, 코드에 넣었던 카드 옮기기 | [CARDS.md](CARDS.md) |
| 카드·이야기·그림·설정이 그대로인지 적어 두고 대조하기 | [GAME-DATA.md](GAME-DATA.md) |
| 캐릭터 그림을 받아 메이드 바꾸기 | [MAID-PROMPT.md](MAID-PROMPT.md) |
| 메이드 표정에 짧은 영상 넣기(사용자가 원할 때만) | [MAID-VIDEO-PROMPT.md](MAID-VIDEO-PROMPT.md) |

문서에서 `<REPO>`는 받아 둔 저장소의 `space` 폴더(보통 `$HOME/workspace/muse-room/space`), `<SPACE>`는 '뮤즈 룸' 스페이스 폴더, `<VOICE_HOME>`은 방 데이터 폴더(`<SPACE>/server/src/config.json`의 `install.voiceHome`, 보통 `$HOME/.muse-room`)의 절대 경로다. 명령의 `<…>`는 실제 값으로 바꿔 쓴다.

## 어떤 일에서나 지킬 것

- 확인하지 않은 항목을 된다고 보고하지 않는다. 결과는 통과 / 실패 / 미확인으로 나눈다.
- 실행 위험 검사나 확인 창에 막히면 우회하지 않는다. 하던 단계, 막힌 명령이나 파일, 화면에 나온 문구를 그대로 사용자에게 보여 주고 답을 기다린다. 이유 문구가 없으면 없다고 적는다.
- 기존 시험 스페이스, 방 데이터(`$HOME/.muse-room`), 대화 기록, DB의 데이터, `<SPACE>/shared/maids/`(등록한 메이드의 그림과 `clips` 폴더의 영상), `<SPACE>/shared/roleplay-cards/`와 `<SPACE>/shared/roleplay-art/`(사용자 카드와 그 그림)는 지우거나 덮어쓰지 않는다.
- 설정 파일의 내용, 키, 암호는 출력하지 않는다. 저장소의 원격 주소와 ssh 별칭은 바꾸지 않는다.
- 켜진 프로세스를 이름으로 찾아 끄지 않는다. 옛 방을 끄거나 음성 모델을 두 번 올리는 일은 먼저 묻는다.
- 막히면 추측으로 고치지 말고 멈춰서 오류 문구를 그대로 알린다.

## 핵심 제약

- 스페이스 서버 액션은 호출마다 새로 시작하고 VM의 `127.0.0.1`에 닿지 못한다. 스페이스 → 뮤즈 전달은 DB(`room_turns`)와 `ctx.agent.spawnTask`만 쓴다.
- `<SPACE>/shared/`는 VM 스크립트가 쓰고 스페이스 privileged 핸들러가 읽기만 한다(액션에서 쓰면 `EROFS`).
- 에이전트가 부르는 액션(`saveReply`, `voiceReady`, `viewAttachment`, `viewDrawing`, `submitDrawingGuess`, `submitDrawingPictures`)은 `ctx.invalidateQueries()`를 부르지 않는다(부르면 화면이 새로고침된다).
- 번들 파일 하나는 **16,777,216바이트**까지만 재생된다. 넘으면 빌드는 되지만 재생이 실패한다.

## 시나리오 카드 추가

사용자가 롤플레잉 카드를 만들어 달라거나 넣어 달라고 하면 [CARDS.md](CARDS.md)대로 넣는다. 카드는 DB에, 그림은 `shared/`에 들어가서 업데이트가 건드리지 않고, 다시 빌드하거나 게시하지 않아도 목록에 나온다. **`server/src`나 `client/src`의 코드(`roleplay-card-pack.ts`, `roleplay/worlds/`, `roleplay-art.ts` 등)를 고쳐 넣지 않는다.** 코드에 넣은 카드는 업데이트 때 덮어쓰기 대상이 된다.

## 메이드 교체

사용자가 캐릭터 그림을 한 장 또는 여러 장 붙이고 메이드를 바꿔 달라고 하면 [MAID-PROMPT.md](MAID-PROMPT.md)를 처음부터 끝까지 읽고 그 순서대로 한다. 참고 그림으로 그리고 고치는 도구를 쓸 수 있는지, 붙인 그림을 실제로 읽을 수 있는지 먼저 확인하고, 안 되면 멈추고 알린다. `<REPO>/reference/seated-room.png`를 방으로 쓴 기본 그림을 사용자에게 확인받은 뒤 표정을 만들어 등록한다.

- 다시 빌드하거나 게시하지 않는다. 방의 설정 '메이드'에서 사용자가 고른다. 뮤즈가 대신 고르지 않는다.
- 교체한 메이드는 앉은 자세의 표정 그림으로 보이고, 목소리와 미리 만든 대사는 기본 뮤즈 것을 쓴다. 그림을 읽지 못하면 기본 뮤즈로 보이고 이유가 설정에 나온다.
- 새 캐릭터는 등록 방식으로만 넣는다. 화면·서버 코드를 고쳐 넣으면 업데이트 때 덮어쓰기 대상이 된다.
- 표정 영상은 그림을 등록한 뒤 **사용자가 원한다고 할 때만** [MAID-VIDEO-PROMPT.md](MAID-VIDEO-PROMPT.md)대로 넣는다. 사용량이 들기 때문에 대기 → 웃음 → 나머지 순서로 하나씩 만들고 하나마다 확인받는다. 영상이 없는 표정은 그림으로 나오므로 언제 멈춰도 된다.
