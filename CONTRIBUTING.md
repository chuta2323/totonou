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

## 公開と復旧

公開前に `package.json` とロックファイルの版を合わせます。メジャーバージョンのReleaseを作成する場合は `RELEASE.md` を更新します。PRの `site` ジョブで直前の配布ZIPと照合値を確認し、Pagesの配信元がGitHub Actionsになってからmainにマージします。mainへのpushでのみ、未使用のタグを確認してPagesに公開します。手動実行は検証のみです。

Pages用成果物は隠しファイルの `.nojekyll` も含めます。すべてのバージョンで公開後にZIPと配信ファイルの一致、起動、オフライン再読込を確認します。GitHub Release（PWA ZIP・VSIX）は、最新のReleaseよりメジャーバージョンが大きい `X.0.0` の公開時のみ作成します。マイナー・パッチ更新はPagesへのデプロイのみです。メジャー更新でもコミットメッセージに `[deploy-only]` を含めるとReleaseを作成しません。IIS設定と `.nojekyll` はHTTP照合の対象外です。

公開後に障害が発生したら、直前の正常なPages実行のdeployジョブだけを再実行します。初回移行時や成果物の期限切れ時は、siteジョブに記録したZIPをSHA-256で照合し、展開した内容をPages用成果物として再配信します。ブラウザ保存を削除せず、オンラインで開き直し、全タブを閉じてから再起動し、旧版のワーカーと文書の復元を確認します。
