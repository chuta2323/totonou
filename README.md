# > totonou.

マインドマップで広げた考えを、同じ文書のMarkdownで整理できます。

[ブラウザで開く](https://chuta2323.github.io/totonou/) · [配布ファイル](https://github.com/chuta2323/totonou/releases/latest)

1. マップのノードをダブルクリックまたはダブルタップして編集します。「＋」で下の階層に項目を追加できます。
2. 「Markdownへ」で文章を確認し、入力欄を離れるかマップに戻ると変更が反映されます。コードの言語・引用・水平線はMarkdownで指定します。
3. ブラウザに編集中の文書を自動保存します。「保存」から形式（JSON・Markdown・OPML・SVG・PNG）を選択できます。JSONを選ぶと文書を手元に残せます。矢印などの構造を保持する場合や、別端末に移す場合はJSONを使います。

初回のオンライン読み込みが済むとオフラインでも利用できます。VS CodeではVSIXをインストールし、JSONまたはMarkdownを「エディターを再度開く」から totonou. で開きます。保存とUndo/RedoはVS Codeの標準操作です。

VS Code版はエディターの配色テーマに自動で追従します。テーマ変更は開いているマップとMarkdown画面にも反映されます。ブラウザ版の配色は固定です。

VS Codeで新規作成するには、コマンドパレット（Ctrl / ⌘ + Shift + P）から `totonou.: New Document` を実行します。初回保存はマップの保存ボタンまたは Ctrl / ⌘ + S で、保存先に `.json` または `.md` を指定します。矢印などMarkdownに保持できない情報がある場合はJSONを選んでください。

PCでは Ctrl / ⌘ + Z で元に戻し、Ctrl / ⌘ + Shift + Z でやり直せます。スマホではマップの「⋯」に両操作があります。フッターの倍率を押すと100%に戻ります。

VS CodeではCtrl / ⌘ + Sで入力途中の内容も保存できます。復元できない下書きがある場合は、表示されたボタンで書き出せます。Markdown・OPMLでは保持できる情報に制限があります。

自分のサーバーではReleaseのPWA ZIPをHTTPSで静的配信できます。[IISの設定と開発手順](CONTRIBUTING.md)
