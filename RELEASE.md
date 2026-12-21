[アプリを開く](https://chuta2323.github.io/totonou/)

保存データを復元できない場合の書き出しや、Markdownプレビューの自動試験を強化しました。操作方法と保存形式は従来どおりです。

- PWA版はブラウザに自動保存します。旧版の保存記録を残したまま同じURLで初回に読み込みます。更新前に編集中の文書をJSONで保存し、旧版のタブをすべて閉じてください。
- IISでは `-pwa.zip` を展開し、HTTPSの静的サイトで配信します。Node.jsは不要です。
- VS Codeでは `.vsix` をインストールして「エディターを再度開く」を選びます。標準の保存とUndo/Redoが使えます。
- 自動試験はLinuxのChromiumとVS Codeで実施しています。スマートフォン、Windows版VS Code、IIS実機は未確認です。
