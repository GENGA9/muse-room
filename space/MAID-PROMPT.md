# 메이드 교체: 그림 세트 만들기와 등록

사용자가 대화에 캐릭터 그림을 한 장 또는 여러 장 붙이고 "이 그림으로 메이드를 교체해 줘"라고 하면 이 순서를 따른다. `<SPACE>`는 '뮤즈 룸' 스페이스 폴더, `<REPO>`는 이 파일이 있는 폴더다.

## 시작하기 전에 확인할 것

하나라도 안 되면 그림을 만들지 말고, 무엇이 없는지 사용자에게 그대로 알리고 멈춘다. 추측으로 다른 방법을 쓰지 않는다.

1. 사용자가 붙인 그림을 모두 파일이나 참고 그림으로 실제로 열어 본다. 열리지 않는 장이 있으면 몇 번째인지 알린다. 말로만 들은 생김새로 그리지 않는다.
2. 참고 그림으로 생성·편집하는 도구 `media.image_gen`을 지금 쓸 수 있다. 도구가 없거나 이름이 달라졌으면 다른 도구를 추측해 쓰지 말고 사용자에게 알린다. 한 장을 고쳐 표정만 바꿀 수 없으면 다른 표정을 새로 그려 채우지 않는다.
3. 방 그림 `<REPO>/reference/seated-room.png`(가로 2560, 세로 1440, 인물 없음)가 있다.
4. 모든 그림이 만화·일러스트 캐릭터다. 실제 사람의 사진이거나 실제 사람을 닮게 그린 그림이면 쓰지 않는다고 알린다.
5. 캐릭터의 이름을 모르면 사용자에게 묻는다. 출처나 작가를 사용자가 알려 주면 함께 적고, 모르면 비워 둔다.

그림은 항상 단정한 옷차림과 앉은 자세로 만든다. 노출이 많은 옷, 선정적인 자세나 구도는 만들지 않는다. 받은 그림의 옷이 그렇다면 단정한 메이드복이나 평상복으로 바꿔 그려도 되는지 먼저 묻는다.

## 받은 그림 정리하기

그림마다 역할을 정한다. 한 장이 여러 역할을 맡아도 된다.

| 역할 | 가져올 것 | `normal` 프롬프트 자리 |
| --- | --- | --- |
| 얼굴 정면(가장 중요) | 얼굴형, 눈 모양과 색 | `[F]` |
| 전신·옷 | 옷, 장식, 체형 | `[O]` |
| 옆·뒤·머리 모양 | 머리 모양, 길이, 색 | `[H]` |
| 장신구·소품 | 몸에 단 장식과 그 위치 | `[A]` |
| 표정 예시 | 그 캐릭터다운 표정 | 넣지 않는다. 눈으로 보고 2번의 표정 줄을 다듬는 데만 쓴다 |

- 흐리거나 서로 겹치는 그림은 뺀다. 많이 넣기보다 선명하고 서로 다른 3~5장을 권한다.
- 캐릭터 그림은 9장까지 넣는다. 9장이 넘으면 골라 쓰고 무엇을 뺐는지 알린다.
- 옷, 머리 길이, 눈 색, 그림체가 그림마다 다르면 추측해 섞지 말고 어느 것을 기준으로 할지 묻는다. 서로 다른 인물이 섞여 있으면 누구를 쓸지 묻는다.
- 한 장뿐인데 얼굴이 작거나 가려졌거나 전신이 없으면, 더 있으면 보내 달라고 한 번만 부탁한다. 없다고 하면 있는 것으로 진행하고, 보이지 않아 새로 정한 부분을 확인용 그림과 함께 알린다.

## 만들 그림

작업 폴더 하나에 모두 모은다(예: `$HOME/maid-work/hana/`). `<SPACE>/shared/maids/`에는 직접 쓰지 않는다.

| 장면 | 필수 | 달라지는 것 |
| --- | --- | --- |
| `normal` | 필수 | 차분한 얼굴, 눈을 뜨고 입을 다묾 |
| `smile` | 필수 | 눈이 부드러워진 밝은 웃음 |
| `shy` | 필수 | 볼이 붉고 살짝 수줍은 얼굴 |
| `surprised` | 필수 | 눈이 커지고 입이 조금 벌어짐 |
| `sad` | 필수 | 눈썹 안쪽이 올라가고 입꼬리가 내려감 |
| `angry` | 필수 | 눈썹이 내려가고 입을 꾹 다문 뾰로통한 얼굴 |
| `talk` | 선택 | `normal`에서 입만 벌림. 있으면 말할 때 입이 움직인다 |
| `blink` | 선택 | `normal`에서 눈만 감음. 있으면 눈을 깜박인다 |

- 생성·편집 요청마다 모든 장의 크기를 `WIDTHxHEIGHT` 형식인 **`2560x1440`**으로 지정한다. 3,686,400픽셀이므로 도구의 허용 범위인 262,144~4,608,000픽셀에 들어가고, 긴 변은 짧은 변의 4배 이내다.
- 결과 크기가 다르면 모두 1920x1080처럼 같은 16:9 크기로 맞춘다. VM의 `ffmpeg`로 원본 비율을 유지하며 축소하거나 여백을 넣을 수 있다. 짧은 변은 400 이상, 긴 변은 4096 이하로 맞춘다. jpeg에 회전 표시(EXIF)가 있으면 등록이 거절되니, 바로 세워 png나 webp로 다시 저장한다.
- png, jpeg, webp만 된다. 한 장은 8,388,608바이트까지다. 휴대폰에서 빨리 뜨도록 한 장을 2MB 이하로 저장하는 것을 권한다.

## 순서

### 1. normal 한 장을 만들고 사용자에게 확인받기

그림을 만들기 전에 남은 사용량을 읽는다. 사용량은 백분율로만 확인할 수 있다. 선택 장면을 나중에 따로 만드는 경우에도 그 작업 전후에 각각 읽는다.

`media.image_gen`에는 참고 그림을 최대 10장 넣을 수 있다. 고른 캐릭터 그림을 먼저 넣고 `seated-room.png`를 마지막에 넣는다. 프롬프트에서는 넣은 순서대로 `image 1`, `image 2`처럼 가리킨다. 아래 `normal` 프롬프트로 한 장만 만들어 사용자에게 보여 주고 "이 모습으로 나머지 표정을 만들어도 될까요?"라고 묻는다. **좋다는 답을 받기 전에는 다른 장을 만들지 않는다.** 고쳐 달라는 말이 있으면 그 부분만 바꿔 다시 보여 준다.

### 2. 그 장을 고쳐 나머지 표정 만들기

확인받은 `normal` 파일을 **매번 원본으로** 넣고 얼굴만 고치도록 요청한다. 편집도 그림을 새로 그리는 방식이라 얼굴 밖이 조금 달라질 수 있다. 앞에서 고친 표정을 다시 고쳐 다음 표정을 만들지 않는다. 한 요청에 최대 네 장까지 만들 수 있으므로 필수 다섯 장을 네 장 이하씩 나눠 요청한다. 필수 여섯 장을 먼저 등록하고, 사용자가 원할 때만 사용량을 들여 `talk`와 `blink`를 같은 원본으로 만든다.

### 3. 한 장마다 눈으로 확인하기

| 볼 것 | 나쁜 예 |
| --- | --- |
| 같은 사람인가 | 얼굴형, 눈 색, 머리 모양과 색이 달라짐 |
| 눈과 입 | 눈 크기가 짝짝이거나 초점이 어긋남, 입이 두 개로 보임 |
| 손과 팔 | 손가락 수가 이상함, 팔이 끊기거나 늘어남 |
| 옷과 자세 | 옷 무늬·장식이 바뀜, 앉은 자리나 몸 방향이 달라짐 |
| 방과 카메라 | 가구·창문·빛이 바뀜, 확대되거나 밀림 |
| 크기 | 가로세로 픽셀 수가 `normal`과 다름 |

`normal`과 번갈아 보며 얼굴 밖에 달라진 곳이 있는지 본다. 나쁜 장만 다시 만든다. **한 장에 다시 만들기는 세 번까지다.** 세 번을 넘으면 멈추고, 가장 나은 장과 문제를 사용자에게 보여 주고 어떻게 할지 묻는다. 선택인 `talk`와 `blink`는 세 번 안에 안 되면 빼고 등록한다.

### 4. 얼굴 상자를 재고 maid.json 쓰기

`normal` 그림에서 **앞머리 아래 이마부터 턱 끝까지, 한쪽 볼 끝에서 다른 쪽 볼 끝까지**를 감싸는 상자를 픽셀로 잰다. 머리카락 전체나 목은 넣지 않는다. x와 w는 그림 가로로, y와 h는 세로로 나눠 0~1로 적는다. 예를 들어 2560x1440 그림에서 왼쪽 위가 (1150, 170), 크기가 152x140이면 다음과 같다.

```json
{
  "version": 1,
  "id": "hana",
  "name": "하나",
  "face": { "x": 0.4492, "y": 0.1181, "w": 0.0594, "h": 0.0972 },
  "files": {
    "normal": "normal.png",
    "smile": "smile.png",
    "shy": "shy.png",
    "surprised": "surprised.png",
    "sad": "sad.png",
    "angry": "angry.png",
    "talk": "talk.png",
    "blink": "blink.png"
  },
  "credit": { "source": "사용자가 알려 준 출처", "author": "사용자가 알려 준 작가" }
}
```

- `id`는 영어 소문자·숫자·붙임표로 1~32자. `muse`와 `default`는 쓸 수 없다.
- `name`은 화면에 보이는 이름으로 20자까지.
- 만들지 않은 선택 장면은 `files`에서 줄을 뺀다. `credit`을 모르면 통째로 뺀다.
- 표정은 이 상자와 그 둘레만 바뀌어 보인다. 상자가 틀리면 눈이나 입이 잘리므로, 잰 자리를 그림에 겹쳐 그려 보고 맞는지 확인한다.

### 5. 등록하고 알리기

먼저 검사만 하고, 문제가 없으면 등록한다.

```sh
node "<REPO>/scripts/register-maid.mjs" --space "<SPACE>" --from "<작업 폴더>" --check
node "<REPO>/scripts/register-maid.mjs" --space "<SPACE>" --from "<작업 폴더>"
```

- 문제가 있으면 모두 한 번에 나오고 아무것도 등록되지 않는다. 나온 것을 전부 고친 뒤 다시 실행한다.
- 이미 있는 `id`면 멈춘다. **사용자가 그 메이드를 새 그림으로 바꾸라고 했을 때만** `--replace`를 붙인다. 이전 세트의 그림 폴더는 지워지지 않고, 이전 `maid.json`은 출력의 `backup`에 나온 이름으로 남는다. 되돌리려면 그 파일을 같은 폴더의 `maid.json`으로 복사한다.
- 사용자가 등록된 메이드에 선택 장면을 추가해 달라고 하면 확인받은 필수 여섯 장과 새 선택 장면을 한 작업 폴더에 모은다. `maid.json`에 새 파일을 추가하고 같은 `id`로 `--replace --check`를 실행한 뒤 `--replace`로 등록한다.
- 스페이스를 다시 빌드하거나 게시할 필요는 없다. 등록한 폴더를 손으로 지우거나 고치지 않는다.

끝나면 사용자에게 이렇게 알린다.

> ‘하나’를 등록했어요. 방의 설정에서 ‘메이드’를 열면 목록에 있어요. 고르면 바로 바뀌고, ‘뮤즈’를 고르면 언제든 원래대로 돌아가요.

그림을 다 만든 뒤 남은 사용량을 다시 읽는다. 보고에는 작업 전후에 남은 백분율 각각과 만든 장 수, 다시 만든 장, 빼고 등록한 장면을 적는다. 사이에 다른 작업이 섞였다면 백분율 차이로 이 작업의 사용량을 정확히 알 수 없다고 적는다. 화면에서 직접 보지 못한 것은 보았다고 하지 않는다.

## 다른 곳에서 만든 그림

PC 같은 다른 곳에서 만든 그림도 위와 같은 폴더(그림과 `maid.json`)로 받으면 3번 확인부터 이어서 등록한다. 인물이 우리 방의 소파에 앉은 전체 장면이어야 하고, 모든 장의 크기가 같아야 한다. 인물만 오려 낸 그림이나 다른 방의 그림이면 등록하지 말고 1번부터 만들지 묻는다.

## 코드에 직접 넣었던 캐릭터 옮기기

업데이트의 '캐릭터 보존 검사'([UPDATE.md](UPDATE.md) 2번)에서 화면 코드나 그림 폴더에 직접 넣은 캐릭터가 나왔고, 사용자가 옮겨도 좋다고 했을 때만 한다. 원본과 `<보관 폴더>`의 파일은 지우거나 고치지 않는다.

1. `<보관 폴더>/changed/`에서 그 캐릭터의 그림을 새 작업 폴더로 **복사**한다. 필수 여섯 장면(`normal`·`smile`·`shy`·`surprised`·`sad`·`angry`)이 모두 있고, 우리 방 소파에 앉은 전체 장면이며, 크기가 같아야 그대로 등록할 수 있다.
2. 모자라거나 다르면 등록하지 않는다. 무엇이 모자란지 알리고, 가진 그림을 참고로 1번부터 새로 만들지 묻는다. 한 장을 여러 장면에 돌려쓰지 않는다. 코드로 넣은 움직임이나 말투는 이 방식으로 옮겨지지 않는다고 함께 알린다.
3. 얼굴 상자를 재고 `maid.json`을 쓴 뒤 위 5번대로 `--check`, 등록을 한다. `<SPACE>/shared/maids/`에 이미 있는 `id`와 겹치지 않게 하고 `--replace`는 쓰지 않는다.

새 캐릭터는 항상 이 문서의 등록 방식으로만 넣는다. 화면 코드(`client/src`)나 서버 코드(`server/src`)를 고쳐 넣으면 다음 업데이트 때 덮어쓰기 대상이 된다.

## 복사해서 쓰는 프롬프트

도구가 한국어를 잘 따르지 않으면 영어 문장을 쓴다. 대괄호 안은 캐릭터에 맞게 채운다.

### normal

캐릭터 그림을 1번부터 넣고 방 `seated-room.png`는 마지막에 넣는다. 그림을 뺐으면 번호가 당겨지므로 넣은 순서로 다시 센다. 사용자에게 말할 때는 사용자가 붙인 순서의 번호를 쓴다. 요청 크기는 `2560x1440`.

- `[R]`은 방의 번호, `[N]`은 캐릭터 그림의 마지막 번호다. 한 장이면 `Images 1 to [N] are`를 `Image 1 is a`로, `references`를 `reference`로, `their`를 `its`로 바꾼다.
- 따로 맡은 그림이 없는 역할은 `[F]`와 같은 번호를 적는다. 한 역할에 여러 장이면 `images 1 and 2`처럼 함께 적는다.
- 장신구가 없으면 `the accessories from image [A]`를, 옷이 보이지 않거나 바꿔 그리기로 했으면 `the outfit from image [O]`를 지우고 쉼표와 `and`를 바로잡는다. `Outfit:` 줄은 남겨 참고 그림의 옷을 그대로, 또는 새로 정한 옷을 적는다. 대괄호를 남기지 않는다.

```text
Anime illustration, one full 16:9 scene. Use image [R] as the exact room: keep its camera, framing, furniture, window, lighting and colors unchanged. Place the character from image [F] sitting upright in the middle of the sofa in image [R], facing the viewer, knees together, both hands resting on the lap, feet on the floor. Take the face shape, eyes and eye color from image [F], the hairstyle and hair color from image [H], the outfit from image [O], and the accessories from image [A]: [short description]. Outfit: [modest outfit, fully covered]. Images 1 to [N] are character references only: do not copy their backgrounds, text or poses. Only image [R] supplies the background. Calm neutral expression, eyes open, mouth closed. The head is clearly visible and not covered by hands or hair. Soft shadow on the sofa that matches the room light. No text, no watermark, no extra people.
```

한 장일 때의 예(방은 image 2):

```text
Anime illustration, one full 16:9 scene. Use image 2 as the exact room: keep its camera, framing, furniture, window, lighting and colors unchanged. Place the character from image 1 sitting upright in the middle of the sofa in image 2, facing the viewer, knees together, both hands resting on the lap, feet on the floor. Take the face shape, eyes and eye color from image 1, the hairstyle and hair color from image 1, the outfit from image 1, and the accessories from image 1: round face, brown eyes, short black bob, red hair ribbon. Outfit: a long-sleeved navy maid dress with a high collar, a white apron and a knee-length skirt. Image 1 is a character reference only: do not copy its background, text or pose. Only image 2 supplies the background. Calm neutral expression, eyes open, mouth closed. The head is clearly visible and not covered by hands or hair. Soft shadow on the sofa that matches the room light. No text, no watermark, no extra people.
```

여러 장일 때의 예(1 얼굴, 2 전신·옷, 3 뒷머리, 4 머리 장식, 방은 image 5):

```text
Anime illustration, one full 16:9 scene. Use image 5 as the exact room: keep its camera, framing, furniture, window, lighting and colors unchanged. Place the character from image 1 sitting upright in the middle of the sofa in image 5, facing the viewer, knees together, both hands resting on the lap, feet on the floor. Take the face shape, eyes and eye color from image 1, the hairstyle and hair color from image 3, the outfit from image 2, and the accessories from image 4: soft oval face, blue eyes, long silver hair tied low, a small flower hairpin on the left side. Outfit: the long-sleeved black maid dress and white apron from image 2, fully covered. Images 1 to 4 are character references only: do not copy their backgrounds, text or poses. Only image 5 supplies the background. Calm neutral expression, eyes open, mouth closed. The head is clearly visible and not covered by hands or hair. Soft shadow on the sofa that matches the room light. No text, no watermark, no extra people.
```

### 나머지 장에 공통으로 붙이는 문장

원본 그림은 확인받은 `normal` 한 장이다. 요청 크기는 `2560x1440`. 아래 문장 뒤에 결과마다 대응하는 표정 줄을 붙인다.

```text
Edit this image. Change only the facial expression. Keep the same person, face shape, hair, outfit, hands, pose, camera, framing, room, lighting, colors and image size exactly as they are. Do not move or rescale the head.
```

| 장면 | 이어 붙일 한 줄 |
| --- | --- |
| `smile` | `New expression: a warm gentle smile with softly curved eyes, mouth closed or slightly open.` |
| `shy` | `New expression: shy, blushing cheeks, eyes looking slightly down, small embarrassed smile.` |
| `surprised` | `New expression: surprised, eyes wide open, raised eyebrows, small open mouth.` |
| `sad` | `New expression: sad, inner eyebrows raised, lowered eyelids, corners of the mouth turned down, no tears.` |
| `angry` | `New expression: pouting and a little angry, lowered eyebrows, mouth tightly closed.` |
| `talk` | `Keep the neutral eyes and eyebrows. Only open the mouth naturally as if speaking a vowel.` |
| `blink` | `Keep the neutral mouth and eyebrows. Only close both eyes naturally as in a blink.` |

등록을 마친 뒤 사용자가 표정에 짧은 영상을 원하면 [MAID-VIDEO-PROMPT.md](MAID-VIDEO-PROMPT.md)를 읽고 하나씩 넣는다.
