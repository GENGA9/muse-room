# 메이드 표정에 짧은 영상 넣기 (선택)

등록된 메이드의 표정마다 짧은 영상을 하나씩 더하는 순서다. 영상이 있는 표정은 영상으로, 없는 표정은 지금처럼 그림으로 나온다. **한 개만 넣고 멈춰도 방은 온전하다.** `<SPACE>`는 '뮤즈 룸' 스페이스 폴더, `<REPO>`는 이 파일이 있는 폴더, `<id>`는 등록할 때 쓴 메이드 id다.

## 시작하기 전에 확인할 것

하나라도 안 되면 영상을 만들지 말고 이유를 알린 뒤 멈춘다.

1. 정지 그림 세트가 이미 등록돼 있다. 없으면 [MAID-PROMPT.md](MAID-PROMPT.md)부터 한다.
2. **사용자가 영상을 원한다고 말했다.** 그림을 등록했다고 이어서 영상까지 만들지 않는다. 영상은 사용량을 쓴다는 것을 먼저 알린다.
3. 만화·일러스트 캐릭터다. 실제 사람의 사진이나 실제 사람을 닮게 그린 그림으로는 만들지 않는다. 옷차림은 단정해야 하고, 노출이 많은 옷이나 선정적인 동작은 만들지 않는다.
4. 그림 파일을 넣어 영상을 만드는 도구(`media.generate_video`)를 지금 쓸 수 있다. 도구가 바뀌었으면 도구 설명을 다시 읽는다.
5. `ffmpeg -version`과 `ffprobe -version`이 VM에서 된다. 안 되면 새로 설치하지 말고 알린다.

지금 무엇이 있는지는 이렇게 본다. `have`는 영상이 있는 장면, `missing`은 없는 장면이고, `pictures`는 정지 그림이 든 폴더 이름이다.

```sh
node "<REPO>/scripts/add-maid-clip.mjs" --space "<SPACE>" --id "<id>" --list
```

## 알려진 것과 모르는 것

| 알려진 것 | 모르는 것 (아는 것처럼 말하지 않는다) |
| --- | --- |
| 그림 파일을 넣어 14~15초와 30초 mp4를 만들어 본 적이 있다 | 첫 장면과 마지막 장면을 정확히 지정할 수 있는지 |
| 소리가 기본으로 들어간다(등록할 때 스크립트가 지운다) | 해상도와 초당 프레임 수를 고를 수 있는지 |
| 한 요청에 최대 6개까지 된다(**여기서는 1개만 만든다**) | 만들 수 있는 가장 긴 길이 |
| 카메라 고정은 시킬 수 있지만 지켜진다는 보장이 없다 | 영상 하나가 사용량을 얼마나 쓰는지 |

## 순서

**`normal`(대기) → `smile` → 나머지(`shy`, `surprised`, `sad`, `angry`, `talk`)** 순서로 한다. `blink`는 영상을 넣지 않는다. 나머지는 사용자가 원하는 것부터 한다.

장면 하나마다 아래 1~6을 끝까지 하고, **사용자가 다음 것도 만들자고 할 때만** 다음 장면으로 간다. 여러 장면을 한꺼번에 만들지 않는다.

### 1. 남은 사용량을 읽어 알리기

```sh
node "<REPO>/scripts/sync-usage.mjs" --space "<SPACE>" --home "$VOICE_HOME" --once
```

`<SPACE>/shared/usage/state.json`의 `used`(쓴 비율, %)와 `readAt`(읽은 시각)을 적어 둔다. `VOICE_HOME`은 [SKILL.md](SKILL.md)의 방 데이터 폴더다. 값을 읽지 못했으면 읽지 못했다고 알리고, 그래도 만들지 사용자에게 묻는다.

### 2. 영상 하나 만들기

`<SPACE>/shared/maids/<id>/<pictures>/`의 정지 그림을 **읽기만** 해서 넣는다. `smile`이면 `smile` 그림, `normal`이면 `normal` 그림이다. `talk`는 입을 다문 `normal` 그림을 넣는다. 아래 프롬프트를 쓰고, 한 요청에 한 개만 만든다.

### 3. 눈으로 확인하기

만든 영상을 처음부터 끝까지 본다. 직접 재생해 볼 수 없으면 프레임을 한 장에 모아 본다.

```sh
ffmpeg -v error -y -i "<만든 영상>" -vf "fps=2,scale=480:-2,tile=5x6" -frames:v 1 "<작업 폴더>/smile-sheet.png"
```

| 볼 것 | 나쁜 예 |
| --- | --- |
| 같은 사람인가 | 중간에 얼굴형, 눈 색, 머리 모양이 달라짐 |
| 눈과 입 | 눈이 짝짝이가 되거나 뭉개짐, 입이 두 개로 보임 |
| 손 | 손가락이 늘거나 녹아 붙음, 팔이 끊김 |
| 카메라 | 확대되거나 밀림, 장면이 바뀜, 소파와 창문이 처음 그림과 어긋남 |
| 방과 옷 | 가구·빛·옷 무늬가 바뀜, 없던 사람이나 글자가 나옴 |
| 처음과 끝 | 첫 장면이 넣은 그림과 다름, 끝에서 처음 자세로 돌아오지 않음 |

뒷부분만 나쁘면 다시 만들지 말고 좋은 구간만 잘라 쓴다. 전체가 나쁘면 프롬프트에서 움직임을 더 작게 고쳐 다시 만든다. **한 장면에 다시 만들기는 두 번까지다.** 그래도 안 되면 멈추고 그 장면은 정지 그림으로 둔다. 다시 만들 때마다 사용량이 든다는 것을 알린다.

### 4. 구간을 골라 검사하기

```sh
node "<REPO>/scripts/add-maid-clip.mjs" --space "<SPACE>" --id "<id>" --scene normal --video "<만든 영상>" --start 0 --seconds 5 --check
```

`--check`는 변환과 크기 검사만 하고 방에는 넣지 않는다.

| 옵션 | 뜻 |
| --- | --- |
| `--start` | 쓸 구간이 시작하는 초. 안 쓰면 0 |
| `--seconds` | 쓸 구간의 길이(초). 반복은 6초, 한 번 재생은 10초까지. 원본이 그보다 길면 꼭 적는다 |
| `--play loop` | 정방향 뒤에 되감기를 붙여 이음새 없이 반복한다. `normal`과 `talk`의 기본값 |
| `--play once` | 한 번 재생하고 정지 그림으로 돌아간다. 나머지 장면의 기본값 |
| `--area` | 방에 겹칠 영역. 아래 '몸 둘레가 어색할 때'를 본다 |

- `normal`은 숨쉬기처럼 되감아도 자연스러운 구간을 고른다. 물건을 들거나 머리카락이 크게 날리는 구간은 피한다.
- 한 번 재생하는 장면은 표정이 시작되고 **처음 자세로 돌아오는 데까지** 자른다. 3~5초가 알맞다.
- 소리 제거, 크기 맞추기, 휴대폰용 형식 변환은 스크립트가 한다. 직접 변환하지 않는다.

### 5. 사용자에게 보여 주고 확인받기

만든 영상과 고른 구간(예: 0초부터 5초), 확인한 것과 아쉬운 점을 보여 주고 "이 영상을 방에 넣을까요?"라고 묻는다. **좋다는 답을 받기 전에는 넣지 않는다.**

### 6. 넣고, 사용량을 다시 읽어 알리기

4번 명령에서 `--check`만 빼고 실행한다.

```sh
node "<REPO>/scripts/add-maid-clip.mjs" --space "<SPACE>" --id "<id>" --scene normal --video "<만든 영상>" --start 0 --seconds 5
```

스페이스를 다시 빌드하거나 게시하지 않는다. 그 메이드를 고른 방이 열려 있으면 1분 안에 새 영상을 알아챈다. 1번처럼 사용량을 다시 읽고 이렇게 알린다.

> 대기 영상을 넣었어요. 방을 열어 두셨다면 곧 움직여요. 사용량은 만들기 전 41%, 지금 44%예요. 그사이 다른 일도 했다면 영상만의 양은 아니라서 정확하지 않아요. 다음은 웃는 영상인데, 만들어 볼까요?

사용량은 전체 비율로만 읽혀서 작업별로 나눌 수 없다. **차이를 영상 하나의 값이라고 단정하지 않는다.** 화면에서 직접 보지 못한 것은 보았다고 하지 않는다.

## 넣은 뒤 고치기

- **바꾸기:** 사용자가 그 장면을 새 영상으로 바꾸라고 했을 때만 같은 명령에 `--replace`를 붙인다. 이전 영상 파일은 남고, 이전 목록은 출력의 `backup`에 나온 이름으로 남는다.
- **빼기:** 그 장면을 다시 정지 그림으로 보이게 한다. 영상 파일은 지워지지 않는다.
  ```sh
  node "<REPO>/scripts/add-maid-clip.mjs" --space "<SPACE>" --id "<id>" --scene smile --remove
  ```
- **몸 둘레가 어색할 때:** 방은 정지 그림이고 영상은 인물 둘레만 가장자리를 흐리게 해서 겹친다. 소파나 배경이 흔들려 보이면 영역을 좁힌다. 영역은 그 메이드의 모든 영상에 함께 쓰인다.
  ```sh
  node "<REPO>/scripts/add-maid-clip.mjs" --space "<SPACE>" --id "<id>" --area upper
  ```
  `figure`(기본, 온몸), `upper`(윗몸), `face`(얼굴만), 또는 그림 안의 상자 `x,y,w,h`(0~1, 예 `0.3,0,0.4,0.85`)를 쓴다. 팔이나 머리카락이 상자 밖으로 나가면 잘려 보이니 넉넉히 잡는다.
- 정지 그림 세트를 `register-maid.mjs --replace`로 새로 등록하면 옛 그림으로 만든 영상은 나오지 않는다. 새 그림으로 영상을 다시 만들지 사용자에게 묻는다. 영상을 만들던 중이었으면 멈춘다.
- `<SPACE>/shared/maids/` 안의 파일을 손으로 고치거나 지우지 않는다.

## 안 될 때

스크립트가 실패하면 방은 실행하기 전 그대로다. 나온 문구를 사용자에게 그대로 알린다.

| 문구 | 할 일 |
| --- | --- |
| `ffmpeg`나 `ffprobe`를 찾을 수 없음, 인코더가 없음 | 설치하지 말고 알린 뒤 멈춘다 |
| 가로세로 비율이 다름 | 늘이거나 잘라 맞추지 않는다. 정지 그림과 같은 비율로 만들 수 있을 때만 다시 만든다 |
| 쓸 구간이 상한보다 김 | 영상을 보고 `--start`와 `--seconds`를 정한다 |
| 한 개 상한 8,388,608바이트를 넘음 | 안내한 길이로 `--seconds`를 줄인다. 화질을 낮춘 파일을 따로 만들지 않는다 |
| 영상이 이미 있음 | 사용자에게 바꿀지 묻고, 바꾸라고 하면 `--replace` |
| 그림 세트가 새로 등록됨 | 멈추고 새 그림으로 다시 만들지 묻는다 |
| 영상 만들기 도구가 실패하거나 한도에 닿음 | 다시 요청하지 말고 지금까지 넣은 장면을 알린 뒤 멈춘다 |

넣었는데 방에서 그림만 보이면, 기기의 '동작 줄이기'가 켜져 있거나 휴대폰의 저전력 모드가 자동 재생을 막는 것일 수 있다. 이때 그림으로 보이는 것은 정상이다. 화면을 한 번 누르면 다시 재생해 본다.

## 복사해서 쓰는 프롬프트

아래 공통 문장 뒤에 장면 한 줄을 붙인다. 도구에 첫 장면을 지정하는 칸이 있으면 넣은 그림을 첫 장면으로 지정하고, 없으면 문장으로만 시킨다. 마지막 장면을 지정하는 칸이 있으면 같은 그림을 넣는다.

### 공통 문장

```text
Animate this exact anime illustration. Start from the input image as the first frame. Locked-off static camera on a tripod: no zoom, no pan, no shake, no cut. Keep the room, furniture, window, lighting, colors, outfit, hairstyle, face shape and seated pose exactly the same. Only the character moves, with small, slow and elegant movement. Hands stay resting on the lap and keep their shape. At the end she returns to exactly the same pose and expression as the first frame and holds still. One continuous shot, no text, no extra people. Silent: no music, no voice, no sound effects.
```

### 장면별 한 줄

| 장면 | 넣는 그림 | 이어 붙일 한 줄 |
| --- | --- | --- |
| `normal` | `normal` | `She sits calmly and breathes softly, shoulders rising and falling very slightly, with one or two natural blinks. Mouth stays closed. Hair barely moves.` |
| `smile` | `smile` | `Her warm smile grows a little softer and brighter, she tilts her head very slightly and blinks once, then settles back.` |
| `shy` | `shy` | `She lowers her eyes shyly for a moment with blushing cheeks, tucks her chin in slightly, then looks back.` |
| `surprised` | `surprised` | `She holds a small startled breath, shoulders lifting slightly, blinks twice, then relaxes back.` |
| `sad` | `sad` | `She lets out a quiet breath, her gaze drops for a moment, then slowly returns. No tears.` |
| `angry` | `angry` | `She pouts a little more and turns her eyes away for a moment, then looks back. Her head stays almost still.` |
| `talk` | `normal` | `She speaks gently to the viewer with small natural mouth movements and calm eyes, blinking now and then. Her head stays almost still.` |
