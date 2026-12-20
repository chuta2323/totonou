# > totonou. v7.0.0

[ブラウザで開く](https://chuta2323.github.io/totonou/) · [配布ファイル](https://github.com/chuta2323/totonou/releases/latest) · [コードの読み方](editor/README.md)

## ローカル起動

Node.js 24で `cd editor` → `npm ci` → `npm run dev`。配色は `editor/src/styles/theme.css`、保存処理は `editor/src/platform/` にあります。ルートの静的ファイルはGitHub Pages用のビルド結果です。

## 検証

`editor` 内で `npm run build` → `npm test` → `npx playwright install chromium` → `npm run test:browser`。旧版との比較に必要な準備は上の「コードの読み方」を参照してください。VS Codeの統合試験は `npm run test:vscode` です。

## 配布

- ReleaseのPWA ZIPを展開し、IISの任意のサブフォルダーに配置します。HTTPS、静的コンテンツ、既定のドキュメントを有効にします。Node.jsは不要です。末尾に / を付けたURLで開いてください。
- 静的ファイルは相対パスです。web.configでwebmanifestのMIMEとキャッシュ再検証を設定します。IISで設定がロックされている場合はサーバー側で同等の設定をしてください。
- 初回はオンラインで開きます。更新時はファイル一式を入れ替え、オンラインで開いてから全タブとアプリを閉じて開き直します。別のURLや端末に移す前にJSONを保存してください。
- VS Codeは「VSIXからのインストール」で導入し、対象ファイルを「エディターを再度開く」から選びます。保存とUndo/RedoはVS Code標準機能です。
