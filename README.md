[한국어](README.md) · [English](README.en.md) · [日本語](README.ja.md)

# 뮤즈 룸

뮤즈와 대화하고 작은 놀이를 즐기는 가상 데스크톱을 Meta Muse 스페이스에 꾸미는 비공식 팬 프로젝트입니다.

![앉은 모습의 뮤즈가 있는 PC 홈 화면](docs/images/room-desktop.webp)

<table>
  <tr>
    <td align="center" width="33%"><img src="docs/images/room-mobile.webp" width="240" alt="뮤즈와 대사창이 함께 보이는 휴대폰 홈 화면"><br>휴대폰 홈</td>
    <td align="center" width="33%"><img src="docs/images/chat-mobile.webp" width="240" alt="뮤즈와 주고받은 예시 대화"><br>예시 대화</td>
    <td align="center" width="33%"><img src="docs/images/roleplay-mobile.webp" width="240" alt="롤플레잉의 시나리오 카드 목록"><br>롤플레잉</td>
  </tr>
</table>

## 할 수 있는 것

- 가상 데스크톱에서 대화, 할 일, 게임 창을 열고 앉은 모드와 엎드린 모드를 오갈 수 있어요.
- 뮤즈와 글로 대화하고 음성을 설정하면 답을 목소리로 들을 수 있어요. 할 일 창에서는 할 일을 보고 추가하거나 지울 수 있어요.
- 롤플레잉에서 시나리오 카드를 골라 이야기를 시작하거나 이어 할 수 있어요.
- **뮤즈와 스케치 퀴즈**에서 번갈아 그림을 그리고 제시어를 맞혀요.
- 메이드 메뉴에서 추가한 캐릭터로 바꿀 수 있어요.

![PC에서 스케치 퀴즈를 연 화면](docs/images/sketch-desktop.webp)

## 설치

아래 문장을 뮤즈에게 붙여 넣으세요. 화면과 표시 대사는 한국어이고, 목소리로 읽는 대사는 일본어입니다.

> https://github.com/GENGA9/muse-room.git 저장소의 space/INSTALL.md를 읽고 ‘뮤즈 룸’을 새 스페이스에 설치해 줘. 음성 파일(약 1.7GB)은 받기 전에 나에게 먼저 물어봐 줘. 끝나면 스페이스 주소를 알려 줘.

[설치 안내](space/INSTALL.md) · [단계별 용량](space/STAGES.md)

기본 3단계의 스페이스 `client/`는 약 352MB이고, 그 단계에서 영상을 교체하는 동안 디스크에 약 181MB가 더 필요합니다. 저장소 복제본과 서버 파일에는 별도 공간이 필요합니다. 음성 엔진과 모델이 이미 설치되어 있지 않으면 다운로드에 약 1.7GB가 듭니다.

## 업데이트

이미 설치한 룸은 뮤즈에게 [업데이트 안내](space/UPDATE.md)를 읽고 진행해 달라고 하세요. 파일 교체 전에 미리 보기 결과와 사라질 사용자 변경분이 있는지 확인하세요.

## 사용 조건

뮤즈 룸 자체 코드에는 별도의 배포 라이선스가 명시되어 있지 않습니다. 구조를 참고한 프로젝트의 고지는 [NOTICE](space/NOTICE.md)에 있습니다. 포함된 Yumina 엔진 패키지는 Apache 2.0이며, 함께 묶인 Zod는 MIT입니다. [엔진 라이선스](space/server/src/roleplay/vendor/yumina-engine/LICENSE) · [엔진 고지](space/server/src/roleplay/vendor/yumina-engine/NOTICE)

그림과 음성 파일에 대한 별도의 이용 허락은 이 배포판 문서에 명시되어 있지 않습니다. 가져온 시나리오 카드의 작가 표기는 유지하며, 카드나 카드 그림의 재배포·상업 이용은 각 권리자의 허락 범위를 확인하세요. [카드 안내](space/CARDS.md)
