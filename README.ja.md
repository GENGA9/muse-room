[한국어](README.md) · [English](README.en.md) · [日本語](README.ja.md)

# Muse Room（ミューズルーム）

Meta Muse のスペースを、ミューズとの会話やちょっとした遊びが楽しめる仮想デスクトップにする非公式のファンプロジェクトです。

![ソファに座ったミューズがいるPC版のホーム画面](docs/images/room-desktop.webp)

<table>
  <tr>
    <td align="center" width="33%"><img src="docs/images/room-mobile.webp" width="240" alt="ミューズとセリフが見えるスマートフォンのホーム画面"><br>スマートフォンのホーム</td>
    <td align="center" width="33%"><img src="docs/images/chat-mobile.webp" width="240" alt="ミューズとの会話例"><br>会話例</td>
    <td align="center" width="33%"><img src="docs/images/roleplay-mobile.webp" width="240" alt="ロールプレイのシナリオカード一覧"><br>ロールプレイ</td>
  </tr>
</table>

## できること

- 仮想デスクトップから会話やToDo、ゲームを開き、座った姿と腹ばいの姿を切り替えられます。
- ミューズとチャットできます。音声を設定すると、返事を声で聞けます。ToDoの確認、追加、削除もできます。
- ロールプレイでは、シナリオカードを選んで物語を始めたり、途中から再開したりできます。
- **ミューズとスケッチクイズ**で、交互に絵を描いてお題を当てます。
- メイドのメニューから、追加したキャラクターに切り替えられます。

![PCで開いたスケッチクイズのタイトル画面](docs/images/sketch-desktop.webp)

## インストール

次の文をミューズに貼り付けてください。現在、画面の表示と文字で表示される会話は韓国語です。音声で読み上げるセリフは日本語です。

> https://github.com/GENGA9/muse-room.git の space/INSTALL.md を読んで、新しいスペースに「뮤즈 룸（ミューズルーム）」をインストールしてください。音声ファイル（約1.7GB）をダウンロードする前に確認してください。終わったらスペースのURLを教えてください。

[インストール手順](space/INSTALL.md) · [段階ごとの容量](space/STAGES.md)

標準のステージ3では、スペース内の `client/` が約352MBです。この段階で動画などを入れ替える際は、一時的に約181MBの空きが追加で必要です。リポジトリの複製とサーバーファイルの容量は別途必要です。音声エンジンとモデルが未導入の場合は、約1.7GBのダウンロードが発生します。

## 更新

導入済みの場合は、ミューズに [更新手順](space/UPDATE.md) に沿って作業を依頼してください。更新を適用する前に、プレビューの結果と、失われる可能性のある変更を確認してください。

## 利用条件

Muse Room 本体のコードには、個別の配布ライセンスが明記されていません。構成を参考にしたプロジェクトは [NOTICE](space/NOTICE.md) に記載されています。同梱の Yumina エンジンパッケージは Apache 2.0、Zod は MIT です。[エンジンのライセンス](space/server/src/roleplay/vendor/yumina-engine/LICENSE) · [エンジンの告知](space/server/src/roleplay/vendor/yumina-engine/NOTICE)

画像や音声ファイルを再利用するための個別の許諾は、配布文書には記載されていません。取り込んだシナリオカードの作者表記は残し、カードやカードの画像の再配布・商用利用については、それぞれの権利者の許諾範囲を確認してください。[シナリオカードの案内](space/CARDS.md)
