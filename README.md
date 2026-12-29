# > totonou.

マインドマップで考えを広げ、同じ文書をMarkdownで整理できます。VS Codeの配色テーマに合わせて、編集中でも表示色が切り替わります。

**Plan visually, then refine the same document in Markdown.** The editor follows your VS Code color theme. The interface is in Japanese.

![持ち物をチェックリストにしたマップ / Mind map with a packing checklist](https://raw.githubusercontent.com/chuta2323/totonou/main/docs/map.png)

## VS Codeで使う

VS Code 1.100.0以降に対応しています。手動で導入する場合は、拡張機能ビューの「…」から「VSIXからのインストール」を選びます。

1. **新規作成**　Ctrl + Shift + P（Macは ⌘ + Shift + P）でコマンドパレットを開き、`totonou.: New Document` を実行します。
2. **編集**　中心の「無題」をダブルクリックして名前を付けます。「＋」で子項目を追加し、「Markdownへ」で原文とプレビューを確認できます。
3. **保存**　保存ボタンまたは Ctrl + S（Macは ⌘ + S）で保存します。矢印や独自の追加情報を残す場合は、totonou.形式の `.json` を選んでください。

既存の `.md` またはtotonou.形式の `.json` は、エディターのタブを右クリックし「エディターを再度開く」から **totonou.** を選びます。一般のJSONファイルは対象外です。Markdownにはマップ固有の矢印を保存できません。元の書式を維持できない変更は制限される場合があります。

![同じ文書のMarkdown原文とプレビュー / Markdown source and preview](https://raw.githubusercontent.com/chuta2323/totonou/main/docs/markdown.png)

## Getting started in VS Code

Requires VS Code 1.100.0 or later. To install manually, use **Extensions → … → Install from VSIX**.

1. Run **totonou.: New Document** from the Command Palette. For an existing Markdown or totonou. JSON file, right-click its tab and choose **Reopen Editor With… → totonou.**
2. Double-click a node to edit it. Use **+** to add a child. Choose **Markdownへ** to view the source and preview.
3. Save with Ctrl + S or ⌘ + S. Choose totonou. JSON to keep cross-links and custom metadata. Arbitrary JSON files are unsupported. Some edits are restricted when the original Markdown formatting cannot be preserved.

## ブラウザ版 / Web app

[ブラウザで開く](https://chuta2323.github.io/totonou/) · [配布ファイル](https://github.com/chuta2323/totonou/releases/latest) · [IISの設定と開発手順](https://github.com/chuta2323/totonou/blob/main/CONTRIBUTING.md)

ブラウザ版は固定配色です。編集中の文書をブラウザに自動保存し、初回読込後はオフラインでも利用できます。端末間で移す場合は「保存」でJSONを書き出してください。Markdown・OPML・SVG・PNGにも出力できます。スマホではダブルタップで編集し、「⋯」から元に戻す・やり直すを選べます。フッターの倍率を押すと等倍に戻ります。

The web app uses its own colors and saves work in browser storage. Export JSON to back up a document or move it between devices. It does not automatically sync with VS Code.

## サポート / Support

[不具合報告 / Issues](https://github.com/chuta2323/totonou/issues) · [変更履歴 / Changelog](https://github.com/chuta2323/totonou/blob/main/CHANGELOG.md) · [プライバシー / Privacy](https://github.com/chuta2323/totonou/blob/main/PRIVACY.md) · [MIT License](https://github.com/chuta2323/totonou/blob/main/LICENSE)
