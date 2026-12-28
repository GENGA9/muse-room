# 카드·이야기·그림·설정 지키기

업데이트와 되돌리기의 앞뒤로 사용자의 시나리오 카드, 이야기, '뮤즈와 스케치 퀴즈'의 끝난 차례, 설정을 적어 두고 대조하는 방법이다. **읽기만 한다.** 이 문서의 어떤 단계에서도 DB나 `<SPACE>`에 쓰지 않는다.

`<게임 기록 폴더>`는 `$HOME/.muse-room/game-data-<날짜-시각>`처럼 스페이스 밖의 새 폴더다. 보존 검사의 `<보관 폴더>`와 다른 폴더를 쓴다(그 폴더는 비어 있어야 한다). 끝나도 지우지 않는다.

## 적어 두기

`artifact.invoke_action`으로 아래 액션을 부르고, 결과를 정한 이름의 JSON 파일로 적는다. 방 화면은 닫아 두고, 사용자에게 그동안 이야기를 이어 하지 말아 달라고 부탁한다.

| 파일 | 액션 | 적을 것 |
| --- | --- | --- |
| `worlds.json` | `roleplayListWorlds` | 목록 전체. 항목마다 `id`, `name`, `author` |
| `sessions.json` | `roleplayListSessions` | 목록 전체. 항목마다 `id`, `worldId`, `worldName`, `turnCount`, `updatedAt` |
| `settings.json` | `getRoomState` | 결과의 `settings` 객체를 그대로 |
| `cards.json` | `roleplaySavedCards` | 결과를 그대로. 이 액션이 없는 옛 판이면 파일을 만들지 않는다 |
| `drawings.json` | `drawingRounds` | 결과(`rounds`)를 그대로. 이 액션이 없는 옛 판이면 `{"supported":false}`라고 적는다. **파일은 언제나 만든다** |

- 앞의 두 액션은 결과의 `json`에 목록이 글자로 들어 있다. 표지 그림(`cover`)은 크니 옮기지 않는다. `author`가 없으면 뺀다.
- 하나도 빼거나 줄여 적지 않는다. 결과가 잘려 보이면 잘린 채로 적지 말고 알린다.
- `problem`에 글이 있거나 액션이 실패하면 멈추고 문구를 그대로 알린다. 빈 목록으로 적지 않는다.
- `{"supported":false}`는 설치된 판에 `drawingRounds`라는 액션이 아예 없을 때만 적는다(`server/src/drawing-actions.ts`가 없는 판). 액션은 있는데 실패했거나 표를 찾지 못했다고 하면 멈추고 알린다.
- `drawings.json`에는 그림이 들어 있지 않고 크기(`pictureSize`)만 있다. 제시어와 답은 사용자의 기록이니 채팅에 붙이지 않는다.
- 값은 고치거나 해석하지 않는다. 설정에는 할 일 글이 들어 있을 수 있으니 내용을 채팅에 붙이지 않는다.

## 대조하기

[UPDATE.md](UPDATE.md) 8번의 `compare-game-data.mjs`에 먼저 적은 폴더와 나중에 적은 폴더를 준다.

| 종료 코드 | 뜻 | 할 일 |
| --- | --- | --- |
| 0 | 전에 있던 카드·이야기·그림·설정이 모두 그대로다 | `counts`를 보고에 적고 이어 간다. `unverifiedDrawings`가 0이 아니면 아래를 먼저 본다 |
| 5 | 줄었거나 달라졌다 | **멈춘다.** 아래 이름의 목록을 그대로 알리고 답을 기다린다. 지우거나 고쳐서 맞추지 않는다 |
| 1 | 기록을 읽지 못했다 | 문구에 나온 파일을 다시 적고 다시 실행한다 |

- `lostCards`·`lostStories`·`lostDrawings`·`lostSettings`: 사라진 것. `changedCards`·`changedStories`·`changedDrawings`·`changedSettings`: 이름, 턴 수, 마지막 수정 시각, 맞힘 여부, 그림 크기, 값이 달라진 것.
- `counts.drawings`의 `null`은 그쪽 판에 뮤즈와 스케치 퀴즈가 없어서 세지 못했다는 뜻이다. 옛 판에서 올릴 때 `[null, 0]`은 정상이다.
- `unverifiedDrawings`: 먼저 적을 때는 있었는데 나중 판에 뮤즈와 스케치 퀴즈가 없어서 확인하지 못한 차례의 수다. **그대로 있다고 보고하지 않는다.** 이전 판으로 되돌린 뒤라면 정상이고(DB의 표는 남아 있다) 그 수를 보고에 적는다. 업데이트 뒤라면 멈추고 알린다.
- `mergedCards`: DB에 그대로 있지만 기본 카드와 내용까지 같아서 목록에 하나로 보이는 카드다. 잃은 것이 아니다.
- `revealedCards`: 옛 판이 id가 같은 기본 카드 뒤에 숨기고 있던 사용자 카드가 다시 보이는 것이다. 기본 카드도 따로 남아 있다. 멈출 이유가 아니지만 보고에 적는다.
- `movedSettings`: 화면을 열면 저절로 바뀌는 값(읽은 위치, 알림, 창 자리, 목소리 확인 시각)이다. 멈출 이유가 아니다.
- `newCards`·`newStories`: 새로 생긴 것.
- 사용자가 그사이 이야기를 이어 했거나 설정을 바꿨다면 `changed…`에 나온다. 그랬는지 사용자에게 물어 확인하고, 짐작으로 넘어가지 않는다.
- 코드에 직접 넣었던 카드는 [CARDS.md](CARDS.md)대로 다시 넣기 전까지 `lostCards`에 나온다. 보존 검사의 `cards.found`에 있는 이름과 같은지 확인하고, 그 카드뿐이면 바로 넣은 뒤 `after`를 다시 적어 대조한다. 그 밖의 것이 하나라도 있으면 멈춘다.
