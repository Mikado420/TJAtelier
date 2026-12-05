import { defineConfig } from 'vite';

// ビルドごとの版（GitHub Actions ではコミットの SHA）。
// version.json として一緒に公開し、アプリは起動時・復帰時にこれを見て新しい版があれば自動で読み直す。
const buildId = process.env.GITHUB_SHA ?? `local-${Date.now()}`;
// 画面に出す版: 公開の通し番号（公開のたびに 1 つ増える）と、公開した日（日本時間）
const buildNum = process.env.GITHUB_RUN_NUMBER ?? '0';
const buildDate = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10).replace(/-/g, '.');

export default defineConfig(({ command }) => ({
  // base: './' にしておくと GitHub Pages のサブパス (/リポジトリ名/) でもそのまま動く
  base: './',
  define: {
    __BUILD_ID__: JSON.stringify(command === 'serve' ? 'dev' : buildId),
    __BUILD_NUM__: JSON.stringify(command === 'serve' ? 'dev' : buildNum),
    __BUILD_DATE__: JSON.stringify(buildDate),
  },
  // 別のスレッド（BPM の測定）は ES モジュールにする（拍の AI の実行環境をあとから import するため）
  worker: {
    format: 'es',
    rolldownOptions: {
      output: {
        entryFileNames: 'assets/[name].js',
        chunkFileNames: 'assets/[name].js',
      },
    },
  },
  build: {
    // ファイル名に公開ごとの印（ハッシュ）を付けない。
    // 付けると、端末に残っていた古い index.html が、公開し直して消えた古い名前のファイルを読みに行き、
    // 見た目もプログラムも読めずに起動のロゴで止まる。名前を変えなければ、古い index.html からでも起動でき、
    // 起動したら新しい版を見つけて読み直す（src/update.ts）
    rolldownOptions: {
      output: {
        entryFileNames: 'assets/[name].js',
        // wasm-media-encoders は、そのままだと名前が es.js になる。これまでと同じ index2.js にする
        chunkFileNames: (c) => (c.facadeModuleId?.includes('/wasm-media-encoders/') ? 'assets/index2.js' : 'assets/[name].js'),
        assetFileNames: 'assets/[name][extname]',
      },
    },
  },
  plugins: [
    {
      name: 'version-json',
      apply: 'build',
      generateBundle() {
        this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ id: buildId }) });
      },
    },
    {
      // 古いファイルが端末に残らないよう、index.html から読むファイルには版を付ける（?v=…）
      name: 'asset-version',
      apply: 'build',
      transformIndexHtml: {
        order: 'post',
        handler: (html) => html.replace(/((?:src|href)="\.\/assets\/[^"?]+)"/g, `$1?v=${buildId.slice(0, 12)}"`),
      },
    },
  ],
}));
