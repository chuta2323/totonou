# 開発と配布

Node.js 24を使い、リポジトリ直下で実行します。

```sh
npm ci
npm run dev
```

配色は `src/styles/theme.css`、画面は `src/components/`、保存先とのやり取りは `src/platform/` にあります。

## 検証

```sh
npm run build
npm test
npx playwright install chromium
npm run test:browser
npm run test:vscode
```

VS Codeの試験はエディターの起動が必要です。Linux CIではXvfbを使います。

## 静的配布

`npm run build` で生成した同じ `dist/` をPagesと配布ZIPに使用します。Linuxの `zip` と `unzip` が使える環境で `npm run package:pwa` と `npm run package:vscode` を実行します。パッケージ化では展開後のファイルをビルドと照合します。バージョンは `package.json` にあります。

IISではZIPの中身をそのまま任意のフォルダーに展開し、HTTPSと静的コンテンツ、既定のドキュメントを有効にします。Node.jsの実行は不要です。URLの末尾に `/` を付け、初回はオンラインで開きます。

`web.config` でmanifestのMIMEとキャッシュを設定します。ハッシュ付きの `assets/` のみ最大365日キャッシュし、HTML、サービスワーカー、マニフェストは再検証します。設定がサーバーでロックされている場合は、同等の設定を適用します。更新前にはJSONでバックアップし、ファイルを一式入れ替えます。オンラインで開いてから、そのアプリのタブとウィンドウをすべて閉じ、開き直します。

PRのCIでは配布ファイルを生成します。公開時はPagesの配信元をGitHub Actionsに設定し、確認済みのコミットを対象に公開します。

## 項目名を変更したとき

`src/App.tsx` の `confirmText` が確定操作を受け、`src/application/node-entry.ts` の `renameText` で文書を更新してホストの `commit` に渡します。PWAは `src/platform/browser.ts` でブラウザに自動保存し、VS Codeは `extension/extension.ts` から標準の文書編集を適用します。
