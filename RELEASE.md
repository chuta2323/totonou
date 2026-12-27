[アプリを開く](https://chuta2323.github.io/totonou/)

ヘッダーから文書全体をJSON・Markdown・OPML・SVG・PNGでコピーできます。印刷の表記を簡潔にしました。通常画面の確定・取消ボタンとMarkdownの書式バーを省き、脚注の識別子を短縮しました。マップではコードブロックの本文を編集し、言語・引用・水平線はMarkdownで指定できます。

- PWA版はブラウザに自動保存します。旧版の保存記録を残したまま同じURLで初回に読み込みます。更新前に編集中の文書をJSONで保存し、旧版のタブをすべて閉じてください。
- IISでは `-pwa.zip` を展開し、HTTPSの静的サイトで配信します。Node.jsは不要です。
- VS Codeでは `.vsix` をインストールして「エディターを再度開く」を選びます。標準の保存とUndo/Redoが使えます。
- 自動試験はLinuxのChromiumとVS Codeで実施しています。スマートフォン、Windows版VS Code、IIS実機は未確認です。
