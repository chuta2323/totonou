# totonou. Phase 1 検証版

現行 v6.0.1 (main afded868fedf411466b5be6f19f18c43aa092391) の独立した試作です。
現行公開版のファイル・VERSION・デプロイ設定は変更しません。

## 起動

Node.js 22以上。prototypeで `npm install`、`npm run dev`。
`npm run build` で dist を生成し、`npm test`、`npx playwright install chromium`、`npm run test:browser`。
VS Codeの拡張機能検証はビルド後、`code --extensionDevelopmentPath=<prototypeの絶対パス>`。
別のウィンドウで既存JSONまたはMarkdownのコピーを開き、「エディターを再度開く」から totonou. Phase 1 を選択する。
標準保存、Undo/Redo、外部テキスト編集、同一文書の複数表示、無効JSONを確認する。
自動統合テストは Linux CI で `xvfb-run -a npm run test:vscode`。実際の TextDocument / WorkspaceEdit / 標準コマンドを検証する。Webview の実操作は手動確認も行う。

## コードの流れ

- 色・余白・フォント：src/style.css の :root。保存ボタンの色は button / --surface。
- ボタン追加：src/App.tsx の header または actions。
- 編集：App.apply → editDocument → platform.commit → platform.publish / VS Code document message → React state。
- 保存：App の保存ボタン → browserPlatform.save（JSON出力）または vscodePlatform.save → extension の document.save。
- src/domain/tree.mjs は既存 tree.js に ESM export を追加したもの。移行の検証に絞り、既存アルゴリズムを流用。
- browser.ts がブラウザの履歴と保存を管理。vscode.ts はホストに処理を委譲し、文書履歴なし。
- build で生成する sw.js は成果物ハッシュと scope を使い、開いている旧画面が閉じるまで新しい worker は待機。別パスのキャッシュには触れない。
- dist の同一ファイルを任意のサブディレクトリへ配信する。IISは静的コンテンツ・HTTPSを有効にし、web.config の MIME / キャッシュ設定をホストの制約に合わせて確認する。Node.jsはビルドにのみ必要。
- Markdownは既存の変換器を利用する。構造や注釈が保存できない場合は拒否する。構造編集後はMarkdownの書式が正規化される。矢印はJSONのみ。
- 試作は既存のすべての表示機能や操作（画像・表の編集、ドラッグ、モバイル操作等）を実装しない。自動保存は隔離したキー。
- 既存テストは変更しない。

## 検証状況

ローカル実行環境の切断により、VS Codeでの起動・IIS実機・性能測定は未実施。実際の検証結果はテスト実行結果を参照。
