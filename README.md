# Kei's Pinboard

Webツールと外部記事を共通カード一覧に置く静的ポータル。Markdown記事の基盤も保持する。Astro・TypeScript・素のCSS・Bunを使用し、表札は `@1m_lcei`、ローカル名は `kei-pinboard`。

リポジトリは [1m-lcei/1m-lcei.github.io](https://github.com/1m-lcei/1m-lcei.github.io)、公開先は [https://1m-lcei.github.io/](https://1m-lcei.github.io/)（base `/`）。

## 開発・検証

Bun・依存は `package.json` / `bun.lock` に合わせる。TypeScriptは `@astrojs/check` のpeer条件に対応する6系を維持する。

SVGO 4.1.0 と css-select 6.0.0 が要求する css-what 7系には既知の問題があるため、`overrides` で修正版の8.1.0を指定している。上位依存の更新時に `bun why css-what` で両経路を確認し、指定なしで修正版になる段階で解除する。解除時も `bun audit` と `bun run verify` で再確認する。

```sh
bun install --frozen-lockfile
bun run dev          # http://127.0.0.1:4321/
bun run verify       # 型・Biome・ビルド・ブラウザ/HTML検証
bun run preview      # ビルドしたdistを確認
bun run demo         # 4322: 隔離した仮記事のプレビュー
bun run social-image # 構図を変更したときにOGPを再生成
```

`verify` はWindowsでEdge/Firefox、LinuxでChromium/Firefoxを使う。公開記事の一覧・個別ページを照合し、記事0件・複数件の表示と作品の並び替えは、本番データから独立した仮データでも検証する。ビルド後は `bun run test firefox` または `bun run test msedge chromium firefox` でブラウザを指定できる。Playwrightブラウザがない場合だけ `bun node_modules/playwright/cli.js install chromium firefox` で取得する。

検証用のサイトコピーは実行終了時に片付ける。結果・画像は `.cache/qa/<ブラウザ>/` に、同時に開始した追加の実行ではログに表示される `.cache/qa/run-*/<ブラウザ>/` に残る。

`results.json` の `initialLoads` にスクロール前の応答本文バイト数とプレビュー取得枚数、`manualReview` にaxeの自動判定保留項目を記録する。取得量はブラウザや実行条件ごとに変わるため比較の参考にする。保留項目は画像と実画面で確認する。

旧検証スクリプトが残したコピーは `bun run clean:qa` で一覧と合計容量を確認できる。検証を停止してから `bun run clean:qa --apply` で削除する。対象は `.cache/qa/` 直下の `content-*`・`metadata-*` のうち、24時間以上更新がなく旧プロジェクト構成を確認できたコピーに限る。依存先へのジャンクションはリンクだけを外す。検証画像やログ、共有ブラウザ、デモ用ディレクトリは残る。

## 編集

| 場所 | 用途 |
| --- | --- |
| `src/data/works.ts` | 名前・説明・任意の注記 `note`・オススメ指定 `recommended`・リンク・タグ・公開日時と出典・画像範囲 |
| `src/styles/global.css` / `src/layouts/SiteLayout.astro` | 見た目・共通表示・メタデータ |
| `src/lib/site.ts` / `astro.config.mjs` | サイト名・説明・公開先・base |
| `src/content/posts/` / `templates/article.md` | Markdown記事とひな形 |
| `public/tools/` / `public/articles/` / `src/assets/textures/` | アイコン・PNG/AVIF・紙とコルク（出典は `assets/`） |
| `public/hanamaru.svg` | 花丸の共通symbol（カードから `use` で参照） |
| `assets/social-preview/board.html` / `public/og/works-board.png` | OGP構図と1200×630の共有画像 |

作品はオススメ指定したものを先頭に、各群で公開日時の新しい順を初期表示する。ソートボタンを押すたびにおすすめ順→新しい順→古い順→おすすめ順と切り替え、単一タグ絞込と併用できる。同時刻は定義順、不明日時は末尾。注記は説明文の下に表示する。[公開日時の出典](assets/publication-sources.md)を参照。

記事は `title`・`description`・`date` が必須、`tags` は任意。`date` は `2026-11-19` のような日付、または `2026-11-19T00:15:00+09:00` のような日時で指定する。時差を省略した日時はUTCとして扱い、一覧と本文には日本時間の年月日を表示する。

URLは原則としてファイル名から生成する。`slug` を手動指定する場合は `#`・`?`・`%`・バックスラッシュを避け、大文字と小文字だけが異なるURLを作らない。`verify` は公開対象の記事本文でもローカルのリンク先・画像を検査する。

`draft: false` の記事だけを `/articles/` に掲載する。下書き用の画像は記事の隣に置き、Markdownから相対パスで参照する。`public/` のファイルはそのまま配信される。記事のURLは一意にする。`memo.md` と `memo/index.md` は同じ `/articles/memo/` になるため、両方を公開するとビルド時にファイル名を表示して停止する。

OGPは実画面3枚の作品ボードで、サイト名やコピーを画像に入れない。共有画像をOGPに指定し、Xは `summary_large_image` を使う。404と仮記事プレビューは `noindex` とし、canonicalと共有画像を付けない。

## CI/CD

`.github/workflows/pages.yml` はPRと `main` pushで固定依存・型・Biome・ビルド・Chromium/Firefox検証を実行する。PRは検証のみ、`main` は成功した同じ `dist/` を公開する。検証用コピー・画像・ソースは公開しない。

`origin` は `https://github.com/1m-lcei/1m-lcei.github.io.git`。PagesのSourceは **GitHub Actions**、`github-pages` 環境にブランチ制限がある場合は `main` を許可する。旧 `/kei-pinboard/` への互換ページは置かない。

公開操作には対象作業への明示的な許可が必要。push後は同一コミットのCI成功と公開HTML・画像・リンクを確認する。[GitHub Pages公式手順](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)を参照。
