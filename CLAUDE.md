# TJAtelier の作業ルール

- 返答・報告・質問・作業の途中の連絡は、どんな場合も必ず日本語で書く。英語で答えない（システムからの通知に応えるときも日本語）。
- main に直接 push する（PR は作らない）。
- 画面（UI）に補足的な文を絶対に入れない。説明・ヒント・使い方・注意書き・「〜します」のような添え書き・括弧書きの補足は、ボタンや選択肢の下の小さな説明も含めて一切書かない。必要な情報はラベル（短い名前）だけで伝える。
- 見た目（UI・デザイン）を変えるときは、先に画像や動画で案をいくつか出し、選んでもらってから作る。

## 最重要: 大きいファイルは丸ごと読まない

- `src/main.ts`（約 3,800 行）と `src/style.css`（約 3,400 行）は、どちらも 1 回読むだけで約 5 万トークン。**必ず Grep で行番号を特定してから、Read の offset / limit で前後だけ読む。** 丸ごと読まない。
- 次も 1,500〜3,100 行あるので同じ読み方をする: `src/render/renderer.ts` `src/audio/tempo.ts` `src/editor/view.ts` `src/play/playmode.ts` `src/render/atelier.ts` `src/home/home.ts`

## コマンド

- 依存: `npm ci`（`package-lock.json` は手で作り直さない。依存を変えたら Actions の `lockfile.yml` を手で動かす）
- テスト全部: `npm test`（= `vitest run`。`src/` と `worker/src/` の両方、約 9 秒）
- 1 ファイル: `npx vitest run src/editor/measure.test.ts`　1 件: `npx vitest run <ファイル> -t "<テスト名>"`
- 型検査: `npx tsc --noEmit`（`src/`）と `npm run typecheck:worker`（`worker/src/` と `src/collab/protocol.ts`）
- ビルド: `npm run build`（tsc → vite → `dist/`）　開発: `npm run dev`（http://localhost:5173）
- lint は無い。CI（`deploy.yml`）は `npm ci` → `npm test` → `npm run typecheck:worker` → `npm run build`
- 画面の確認は Playwright で iPhone 横向き（844×390・hasTouch）にする

## フォルダ（名前で分からないものだけ）

- `src/chart/` 譜面のモデル（`model.ts` に tick の定義）と TJA の読み書き
- `src/home/` 曲えらび
- `src/collab/` 合作（リアルタイムの共同編集）。`protocol.ts` は worker も import する
- `src/online/` オンライン対戦のクライアント
- `src/audio/` Web Audio・BPM 推定（`tempo.ts`）・拍の AI（`beatThis.ts`）・音源分離（`demucs.ts`）
- `worker/` Cloudflare Workers ＋ Durable Objects（対戦・合作のサーバー）。手元では `bun worker/dev.ts`、Web 版に `?online=http://127.0.0.1:8787`
- `expo/` と `public/expo/App.js` Expo Go 版（iPhone 用の入れ物）。本体は `public/expo/App.js`
- `tools/ai-export/` 拍の AI を ONNX に書き出す（CI が `ai-models` 枝に置く）
- `public/skins` `public/ai` `public/fonts` `public/sounds` `public/sfx` は画像・音・モデル。読まない
- スキン（画面の見た目）は「アトリエ」のライト／ダークだけ。設定の `skin` は `'std'` だけで、古い `'tnde'` は読み込み時に `'std'` に直す
  - `src/render/frame.ts` プレイ画面の共通の型（1 コマの情報 `PlayFrame`・`PlayMods`・`PlateStyle`・`DEFAULT_PROFILE` など）と座標の定数
  - `src/render/atelier.ts` アトリエのプレイ画面の描画（`AtelierSkin`。絵は読み込まずに図形で描く）
  - `src/atelier.css` アトリエの画面の CSS（`style.css` の後に読む。ライト／ダークの色は `--ac-*` の変数）
  - `src/ui/atelierBg.ts` 背景の絵　`src/ui/atelierPlate.ts` ネームプレート（`.atnp`）　`src/ui/skinSettings.ts` ライト／ダークの切り替えと字（Makinas）　`src/ui/splash.ts` 起動のロゴ
  - `public/skins/atelier` 背景（ライト／ダーク）と太鼓の絵

## 壊しやすいところ

- 譜面の時刻は秒ではなく tick（1 拍 = `TPB` = 11531520）。前の値 6720（`TPB_V2`）のデータは版（`TICK_VER`）を見て直している。tick に触るときは `src/chart/model.ts`・`src/collab/protocol.ts`・`worker/src/collab.ts` の変換をそろえる
- `src/collab/protocol.ts` を変えたら、worker のテストも通す（クライアントとサーバーの版をずらさない）
- main への push はそのまま本番公開になる: Pages は毎回、`worker/**` を変えたら Cloudflare、`expo/**` か `public/expo/**` を変えたら Expo へ配信
- vite の出力ファイル名にハッシュを付けない（端末に残った古い `index.html` が起動のロゴで止まる。`vite.config.ts`・`src/update.ts`）
- `worker/wrangler.toml` の `[[migrations]]` は消したり書き換えたりしない。足すだけ
- 既存の商用タイトルの名称・画像・効果音・公式譜面は同梱しない
- `main.ts` から切り出したシート（`src/editor/strobeSheet.ts` など）は `main.ts` を import しない（循環する）。`main.ts` 側のものは `SheetDeps`（`src/editor/sheetDeps.ts`）にまとめ、`initXxxSheet(deps)` で渡す
- 切り出した側の状態を `main.ts` から書くときは `setXxx()` を通す（`export let` は読むだけ）。`initXxxSheet` は `$`・`ed`・`view` などの定義より後で呼ぶ

## 長い資料（必要なときだけ読む）

- `docs/atelier-design.md` — 作者と決めた見た目の決めごと・案の出し方・まだ決まっていないこと。**見た目を変えるときは必ず読み、新しく決めたら書き足す**
- `README.md` — 使い方・判定・対応する TJA。ユーザーから見える動きを変えるときに読む
- `expo/README.md` — Expo Go 版や配信を触るときに読む
- `public/ai/README.txt` — 拍の AI モデルの入出力を変えるときに読む
