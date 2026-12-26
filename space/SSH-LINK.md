# ssh 설정 링크 다시 걸기

`$HOME/.ssh/config`가 **없거나 끊긴 링크일 때만** 읽는다. 정상으로 있으면(링크가 아니어도) 아무것도 바꾸지 않는다. 링크가 사라지면 ssh 별칭을 못 찾아 `pull`·`clone`이 `Could not read from remote repository`로 막힐 수 있다.

사용자가 정한 범위는 하나다. **아래 1~3이 모두 맞으면 묻지 않고 링크만 다시 걸고 이어서 진행한다.** 하나라도 다르면 만들지 말고 멈춰서 알린다. 실행 위험 검사가 이 명령을 막으면 우회하지 말고 문구를 보여 준다.

1. 원격 주소가 ssh인지 보고 별칭을 읽는다. `별칭:소유자/저장소`나 `git@별칭:소유자/저장소`면 `:` 앞(`@` 뒤)이, `ssh://git@별칭/…`이면 `@`와 `/` 사이가 별칭이다. `https://`면 ssh 설정이 필요 없으니 이 문서를 끝낸다. 아직 clone 전이면 받은 저장소 주소에서 읽는다.

   ```sh
   git -C "$HOME/workspace/muse-room" remote get-url origin
   ```

2. 원래 설정 파일이 실제로 있는지 본다. 이 위치는 추정이라 파일이 있을 때만 쓴다.

   ```sh
   test -f /home/hatch/.ssh/config && echo "원본 있음" || echo "원본 없음"
   ```

3. 그 안에 별칭이 `Host`로 있는지 본다. 설정 내용은 출력하지 않는다.

   ```sh
   awk -v alias="<별칭>" 'tolower($1)=="host"{for(i=2;i<=NF;i++)if($i==alias)found=1}END{print found?"별칭 있음":"별칭 없음"}' /home/hatch/.ssh/config
   ```

4. 모두 맞으면 링크만 건다. 이미 있는 파일은 덮어쓰지 않고, `~/.ssh` 폴더가 없으면 만들지 않고 실패한다.

   ```sh
   test -e "$HOME/.ssh/config" || ln -sfn /home/hatch/.ssh/config "$HOME/.ssh/config"
   test -e "$HOME/.ssh/config" && echo "링크를 다시 걸었음" || echo "멈춤: 링크를 걸지 못함"
   ```

- 했으면 보고에 적고, 하던 문서의 `pull`(또는 `clone`)로 돌아간다. `멈춤`이면 그 문구를 알리고 `pull`하지 않는다.
- 이 범위 밖은 하지 않는다: 키 만들기·복사, 설정 내용·권한·`known_hosts`·원격 주소·별칭 변경, 있는 파일 덮어쓰기, `~/.ssh` 폴더 만들기. 설정 내용과 키는 출력하지 않는다.
- 링크를 다시 건 뒤에도 `pull`이 실패하면 반복하지 말고 오류 문구를 그대로 알린다. 링크가 정상인데 나는 `Connection reset`은 프록시 쪽의 일시 문제일 수 있다(확인된 원인은 아니다).
