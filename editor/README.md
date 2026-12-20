# > totonou.

マインドマップとMarkdownを同じ文書で編集します。VS Codeの「エディターを再度開く」から totonou. を選びます。JSONは画像・注釈・矢印を保持します。Markdownで表現できない変更はJSONで保存してください。

## 編集と保存

- 配色と余白は `src/styles/theme.css` の `:root` で調整します。
- `src/App.tsx` → `src/application/commands.ts` → `src/domain/document.ts` → `platform.commit` の順で編集を追えます。
- ヘッダーの保存は `src/components/Header.tsx` の `saveDocument` が入口です。PWAは `src/platform/browser.ts` で自動保存し、保存ボタンでJSONを書き出します。
- VS Codeは `src/platform/vscode.ts` → `extension/extension.cjs` → TextDocument の順に処理します。履歴はVS Codeが管理します。
- 同じURLの旧版の復元記録は初回に読み取り、元のデータを保持します。

旧版の対照テスト用に、リポジトリ直下で `mkdir -p editor/tests/legacy && git archive afded868fedf411466b5be6f19f18c43aa092391 tests tree.js recovery.js | tar -x -C editor/tests/legacy` を実行します。CIでは自動で用意します。
