# totonou. 再構築の開発版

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


## 再構築の変更点

- Reactの共通画面をヘッダー、マップ、Markdown、フッターに分離。配色は `src/styles/theme.css`。
- 編集操作は `src/application/commands.ts` から文書とホストに渡す。保存はヘッダーの `saveDocument` から `platform.save` を追う。
- 既存JSONの未知の項目は対応するノードに付けたまま保存する。Markdownファイル上で編集位置を特定できる場合は該当行だけ変更する。特定できない場合は原文エディターで編集する。
- ブラウザ版は同じ配信パスにある現行版の復元記録から確定済み文書を読み取る。現行版の復元記録には書き込まない。
- Webviewからの編集には応答を返す。古い文書バージョンの編集を拒否し、失敗時は入力欄を保持する。
- 旧版の全機能との比較は継続中。現行版の細かな操作感とバージョン間の比較は継続中。


- 表と画像にはMindmap専用フォームを用意。表のセルと列揃え、ローカル画像と代替テキストを編集できる。
- タッチ端末では二本指でマップを拡大縮小し、ノード長押し後に枝を移動できる。短い一指のスワイプはスクロール。
- PWAの印刷ボタンはMindmap全体または現在のMarkdownを印刷する。
- PWAでは入力途中のテキスト、Markdown、注釈、表、画像を元の文書と照合して復元する。ドラフトの保存では確定済み文書を変更しない。旧版の未確定の見出し、テキスト、注釈、表、ブロック、画像参照付きMarkdownも復元対象。

- Mindmapの枝を、子孫・枝の内部の矢印・JSON補助情報を含めてコピーできる。端末の権限が利用できない場合は「直前の枝を貼り付け」を使う。
- コードブロック、引用、水平線の専用フォームを追加。コード中のバッククォートに合わせてフェンスを選ぶ。
- PWAは倍率・スクロール位置・折りたたみ状態を文書ごとに復元する。初回に限り、同じ配信パスに残っている旧版の表示状態も復元対象になる。
- 表示設定から全体表示・最大幅・等間隔・枝のフォーカスを切り替えられる。コンパクト画面では間隔を詰めて表示する。
- Mindmapでチェック項目を切り替えられる。F2で編集、Ctrl/Cmd+Enterで確定、Ctrl/Cmd+ZでUndo、Deleteで削除確認を開く。
- Mindmapの項目横から子項目の入力を開始できる。Tabで子、Enterで次の兄弟へ進み、「上に追加」で前の兄弟へ進む。Shift+Enterまたは改行ボタンは同じ項目内で改行する。別の項目やマップの余白を押すと文字入力を確定する。
- 狭い画面では編集操作の一部を「⋯」にまとめた。ノードの右クリックまたは長押しからも表示できる。ドラッグ中は画面端で自動スクロールする。
- Markdown変更で接続先を特定できない矢印がある場合は確認を出し、承認を受けた場合にその矢印だけを解除する。
- キーボードでマップを移動する場合は矢印、選択中にShift+Enterで上の兄弟、編集中のShift+Enterで改行。入力確定までは空の項目を文書ファイルやUndo履歴に追加しない。
