import { plateHtml } from '../ui/atelierPlate';
import { FrameCap } from './frameCap';
import type { AudioEngine } from '../audio/audio';
import type { Course } from '../chart/types';
import { CLEAR_LINE, Game, WINDOW } from '../engine/game';
import { bindInput, resetTouchStats, touchStats } from '../input';
import { Renderer, type Opponent } from '../render/renderer';
import { GlBlur } from './glblur';
import { loadTndeFonts, TndeSkin } from '../render/tnde';
import type { PlateStyle, SkinNeed } from '../render/frame';
import { AtelierSkin, drawModRow, preloadAtelier } from '../render/atelier';
import { applyMods } from '../chart/mods';
import { BUILD_ID } from '../update';
import { forgetRects, isRotated, pixelRatio } from '../orient';
import { blurRGBA } from './boxblur';
import { suggestDonWidth, zoneSamples } from './zone';
import { buildAutoEvents, type AutoEvent } from './auto';
import { Broadcast, type PlayInfo } from './broadcast';
import { TndeOverlay } from './tndeflow';

/** Expo Go のアプリ（expo/App.js）の中で動いているか */
/**
 * Expo Go のアプリで打音を鳴らすか（アプリ v14 から）。true: 指に触れた瞬間にアプリが鳴らす（遅れが少ない）。
 * false: Web 版が鳴らす（アプリで鳴らすと調子が悪いとき、こちらを公開し直すだけで戻せる）
 */
const NATIVE_HIT = true;

export function isNativeHost() {
  return !!(window as unknown as { ReactNativeWebView?: unknown }).ReactNativeWebView;
}

/** アプリへ知らせる（プレイ中だけアプリが指を受け取る） */
function postNative(msg: object) {
  const rn = (window as unknown as { ReactNativeWebView?: { postMessage(s: string): void } }).ReactNativeWebView;
  rn?.postMessage(JSON.stringify(msg));
}

function base64(buf: ArrayBuffer): string {
  const u = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
}

/** 範囲の縦をいっぱいに使う 16:9 の枠（左右は黒帯。縦長なら横をいっぱいにして、上下を黒帯に） */
function fit169(r: { x: number; y: number; w: number; h: number }) {
  if (r.w <= 0 || r.h <= 0) return r;
  let h = r.h;
  let w = (h * 16) / 9;
  if (w > r.w) {
    w = r.w;
    h = (w * 9) / 16;
  }
  return { x: r.x + (r.w - w) / 2, y: r.y + (r.h - h) / 2, w, h };
}

/**
 * 全面+下の、全面の動画のぼかし（画面の px）。画面の半分の細かさの canvas に、ぼかしながら描く
 * （ぼけ方は画面の細かさでぼかしたときとほぼ同じで、描く量は 1/4。録画にもそのまま使う）
 */
const BLUR = 3;
const BLUR_Q = 2;
/** ぼかしで端が薄くならないよう、枠の外まで広げて描く幅（画面の px） */
const BLUR_PAD = BLUR * 3;
/** 動画用の画面の GOGO のあいだ、背景の明るさ（明るさの設定）を何倍にするか */
const GOGO_BRIGHT = 1.5;

export interface PlaySettings {
  speed: number;
  /** 判定オフセット（ms）。＋で判定を遅らせる */
  offset: number;
  /** オート（譜面確認用に自動で叩く） */
  auto?: boolean;
  /** 演奏オプション: ドロン（音符を見せない。下の文字は出す）・あべこべ・ランダム */
  doron?: boolean;
  mirror?: boolean;
  random?: 'off' | 'kimagure' | 'detarame';
  /** タッチ用: 中央のドンの帯の幅（画面の幅に対する割合） */
  donWidth?: number;
  /** 叩くたびにずれ（ms）を表示する */
  showTiming?: boolean;
  /** 打音を鳴らす */
  hitSound?: boolean;
  /** 打音: on = 鳴らす、playOff・off = プレイでは鳴らさない */
  hitMode?: 'on' | 'playOff' | 'off';
  /** タッチを passive で受け取る（iPhone が指を待たずに次へ進むように） */
  passiveTouch?: boolean;
  /** プレイ中のポーズボタンを出す（出さないときは上の真ん中に触れるとポーズ） */
  pauseButton?: boolean;
  /** 左上に FPS を出す */
  showFps?: boolean;
  /**
   * フレームレートを 60 にする。絵を描く時刻を 1/60 秒の目盛りにそろえ（判定・音はそのまま）、
   * 目盛りが進んだときだけ描く（120Hz の画面なら 2 回に 1 回）。ストロボが止まって見えるように
   */
  fps60?: boolean;
  /** コマが落ちるときは、絵の細かさを自動で下げる */
  autoRes?: boolean;
  /** プレイ画面の絵: いつもの / TNDE スキン */
  skin?: 'std' | 'tnde';
  /** プロフィール（ネームプレートの名前・称号・段位） */
  profile?: PlateStyle & { name: string; title: string };
  /** タッチ用の太鼓を半透明で表示する（false で隠す。隠しても叩ける） */
  padVisible?: boolean;
  /** 画面上部を指置きにする（叩いても反応しない） */
  restZone?: boolean;
  /** 指のタッチをポインターイベントで受け取る（iPhone の取りこぼし対策の切り替え） */
  pointerInput?: boolean;
  /** 背景の動画: 全面・下だけ・出さない */
  videoMode?: 'full' | 'both' | 'bottom' | 'off';
  /** 背景の動画の明るさ（0.1〜1） */
  videoDim?: number;
  /** 下に出す動画（下・全面+下）の明るさ（0.1〜1） */
  videoDimBottom?: number;
  /** 下に出す動画の縁取りの色 */
  videoFrame?: 'white' | 'black';
  /** 動画用の画面（レーンを下に、上に曲の情報・ジャケット） */
  broadcast?: boolean;
  /** 譜面分岐: 自動・普通・玄人・達人に固定 */
  branch?: 'auto' | 'N' | 'E' | 'M';
}

/** オンライン対戦のプレイ（PlayMode.startOnline に渡す） */
type Crown = 'allgood' | 'fc' | 'clear' | 'fail';

export interface OnlineHooks {
  /** 自分の様子をサーバーへ送る */
  send(m: object): void;
  /** 相手（届いた様子で書き換わる） */
  opponents: Opponent[];
  /** 曲が終わった（成績） */
  onFinish(stats: { score: number; good: number; ok: number; bad: number; maxCombo: number; rolls: number; crown?: Crown }): void;
  /** 途中でやめた */
  onQuit(): void;
  /** 観戦（自分は叩かず、参加している人のレーンだけを見る） */
  spectate?: boolean;
}

/**
 * テストプレイ画面。エディタの上に重ねて表示する。
 */
export class PlayMode {
  private readonly renderer: Renderer;
  private readonly canvasEl: HTMLCanvasElement;
  /** アプリ（Expo Go）へ最後に送った、打音を鳴らす場所・鳴らすかどうか */
  private nativeGeo = '';
  /** アプリへ最後に送った打音の版 */
  private nativeHitVer = -1;
  private nativeOn = false;
  private nativeGeoAt = 0;
  private readonly bc: Broadcast;
  private readonly input: { refresh: () => void; dispose: () => void };
  private game: Game | null = null;
  private raf = 0;
  private active = false;
  onExit: () => void = () => {};
  /** ポーズ画面で設定（オート）を変えたとき（保存用） */
  onSettingsChange: () => void = () => {};
  /** 結果が出たとき（自己ベストを残す）。オート・タイミング調整のときは呼ばない */
  /** 終わったとき（自己ベストを更新したら true を返す） */
  /** 遊び終わったとき（記録を残す）。自己ベストを更新したか・自己ベストとの差（初めてなら null）・遊んだ回数。記録しないときは null */
  onFinished: (r: { score: number; crown: 'allgood' | 'fc' | 'clear' | 'fail' }) => { best: boolean; diff: number | null; plays: number } | null = () => null;
  /** 今の曲の自己ベスト（記録しないときは null） */
  bestScore: () => number | null = () => null;
  /** ポーズの画面を出したとき（設定の欄を作る） */
  onPauseOpen: () => void = () => {};
  /** いちばん最後に始めたときの引数（「やりなおす」で同じ所から） */
  private lastArgs: Parameters<PlayMode['start']> | null = null;

  constructor(
    private readonly root: HTMLElement,
    canvas: HTMLCanvasElement,
    private readonly result: HTMLElement,
    private readonly audio: AudioEngine,
    private readonly settings: PlaySettings,
  ) {
    this.renderer = new Renderer(canvas);
    // 開発用: 見た目の見比べ（renderer.debugCompareLayers）をブラウザから呼べるように
    if (import.meta.env.DEV) (window as unknown as { __play?: unknown }).__play = this;
    this.canvasEl = canvas;
    this.bc = new Broadcast(root);
    // 画面の大きさ・向きが変わったら動画を置き直す（レーンの位置が決まってから）
    new ResizeObserver(() => requestAnimationFrame(() => { forgetRects(); this.placeVideo(); this.bc.place(this.renderer.frame); })).observe(root);
    this.input = bindInput(
      root,
      canvas,
      () => {
        const L = this.renderer.layout;
        // ポーズボタンを出さないときは、上の真ん中（レーンより上・横幅の 4 割）に触れるとポーズ
        const pause = this.settings.pauseButton === false || this.renderer.broadcast ? { bottom: L.laneY, half: L.w * 0.2, go: () => this.pause() } : undefined;
        return { x: L.drumX, half: L.drumHalf, y: L.drumY, ry: L.drumRY, restBottom: L.restBottom, pause };
      },
      (kind, side, at, pt, silent) => {
        // オートのときは叩いた入力を受け付けない
        if (!this.active || this.paused || !this.game || this.auto || this.spectating) return;
        // 打音をいちばん先に鳴らす（判定や絵の処理で遅れないように）。アプリが鳴らしたときは鳴らさない
        if (this.hitOn && !silent) this.audio.playHit(kind);
        this.renderer.pushHit(kind, side);
        if (pt) this.renderer.pushTouch(kind, pt.x, pt.y);
        // 叩いた瞬間の時刻で判定（処理が遅れてもずれない）
        const hitT = this.time(at);
        this.pushTap(kind, side, hitT);
        const r = this.game.hit(kind, hitT, pt?.ring);
        if (this.settings.showTiming) {
          const ms = (d: number) => `${d > 0 ? '+' : ''}${Math.round(d * 1000)}ms`;
          if (r.type === 'judged') this.renderer.pushTiming(ms(r.delta), r.delta > 0 ? '#ffb070' : '#8fd0ff');
          else if (r.type === 'big') this.renderer.pushTiming('大音符の2打目', '#ffe25a');
          else if (r.type === 'roll') this.renderer.pushTiming('連打', '#ffe25a');
          else if (r.type === 'none') {
            if (r.wrongColor && r.nearest === null) this.renderer.pushTiming('色違い', '#c0c0c0');
            else if (r.nearest !== null) this.renderer.pushTiming(`判定なし ${ms(r.nearest)}`, '#ff6b6b');
            else this.renderer.pushTiming('近くに音符なし', '#c0c0c0');
          }
        }
      },
      () => !!this.settings.pointerInput,
      () => {},
      () => !!this.settings.passiveTouch,
    );
    // Expo Go のアプリ: アプリで鳴らした打音が鳴り始めなかったとき（端末が重いときなど）は、こちらで鳴らす
    (window as unknown as { __nativeHitMiss?: (k: string) => void }).__nativeHitMiss = (k) => {
      if (!this.active || this.paused || this.auto || this.spectating || !this.hitOn) return;
      if (k === 'don' || k === 'ka') this.audio.playHit(k);
    };
    window.addEventListener('keydown', (e) => {
      if (this.active && e.code === 'Escape' && !this.online) {
        if (this.paused) void this.resume();
        else this.pause();
      }
    });
    // 別のタブ・アプリへ移ったら、裏で流し続けずにポーズする
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && !this.online) this.pause();
    });
  }

  /** オートで叩くか（オンライン対戦では自分で叩く） */
  private get auto() {
    return !!this.settings.auto && !this.online;
  }

  /** オンライン対戦中なら、そのやりとり */
  private online: OnlineHooks | null = null;
  /** オンライン: まだ送っていない判定 [音符の番号, 0 良 / 1 可 / 2 不可, 判定した曲の時刻（ms）] */
  private outbox: [number, number, number][] = [];
  /** オンライン: まだ送っていない入力（何もない所を叩いたものも） [曲の時刻（ms）, 0 ドン左 / 1 ドン右 / 2 カッ左 / 3 カッ右] */
  private tapbox: [number, number][] = [];
  private lastSent = 0;
  private lastSentKey = '';

  /** オンライン対戦を観戦している */
  private get spectating() {
    return !!this.online?.spectate;
  }

  get isOnline() {
    return !!this.online;
  }

  /**
   * オンライン対戦: 曲の 0 秒が performance.now() の zeroPerf（ms）になるように始める（全員が同じ時刻に始まる）。
   * 途中から入っても、その時刻の位置から流れる
   */
  async startOnline(course: Course, info: PlayInfo, zeroPerf: number, hooks: OnlineHooks) {
    this.online = hooks;
    this.outbox = [];
    this.tapbox = [];
    this.lastSent = 0;
    this.lastSentKey = '';
    this.calibrating = false;
    this.lastArgs = null;
    this.hidePause();
    const game = new Game(course.notes);
    const index = new Map(game.states.map((st, i) => [st.note, i]));
    const CODE = { good: 0, ok: 1, bad: 2 } as const;
    game.onJudge = (e) => {
      this.renderer.pushJudge(e);
      const i = index.get(e.note);
      // 判定した時刻（叩いた時刻。見逃しは判定が終わった時刻）もいっしょに送る（相手の画面で、音符とずれずに出す）
      if (i !== undefined) this.outbox.push([i, CODE[e.judge], Math.round((e.note.time + e.delta) * 1000)]);
    };
    game.onRoll = (st) => this.renderer.pushRoll(st);
    this.renderer.reset();
    // 打音を前もって用意（最初の一打が遅れないように）
    this.audio.prewarmHits();
    this.renderer.spectate = !!hooks.spectate;
    this.renderer.setOpponents(hooks.opponents);
    this.renderer.donWidth = this.settings.donWidth ?? 0.6;
    this.applyInputMode();
    this.input.refresh();
    resetTouchStats();
    this.game = game;
    this.root.classList.remove('hidden');
    this.root.classList.add('online');
    document.body.classList.add('playing');
    this.result.classList.add('hidden');
    this.stopVideo();
    this.renderer.broadcast = false;
    this.bc.hide();
    this.applyVideo(false);
    this.resetRes();
    this.renderer.resize();
    this.placeVideo();
    this.renderer.speed = this.settings.speed;
    this.applyPlate();
    this.active = true;
    postNative({ type: 'play', active: true });
    // 先に音を出せる状態にしてから位置を決める（待った時間のぶん、ほかの人より遅れて始まらないように）
    await this.audio.resume();
    // 音が出るまでの 30ms を足して、今の再生位置から始める
    const pos = (performance.now() + 30 - zeroPerf) / 1000;
    await this.audio.startAt(pos, 1);
    const lastTime = Math.max(0, ...course.notes.filter((n) => !n.dummy).map((n) => n.endTime ?? n.time));
    const music = this.audio.musicDuration;
    const tailEnd = Math.max(0, ...course.notes.filter((n) => n.dummy).map((n) => n.endTime ?? n.time));
    const endAt = Math.max(music > 0 ? Math.max(music + 1, lastTime + 1.5) : lastTime + 2, tailEnd + 1.5);
    this.autoEvents = [];
    this.autoIdx = 0;
    this.soundIdx = 0;
    this.perf = { frames: 0, work: 0, workMax: 0, gapMax: 0, slow: 0, last: 0 };
    (window as unknown as { __playPerf?: unknown }).__playPerf = this.perf;
    // 終わりの帯は、音源と譜面がどちらも終わってから
    this.cur = { course, info, endAt, clicks: [], fxAt: this.endFxTime(lastTime, course.endTime), tailEnd };
    this.endWall = 0;
    this.fadeAt = 0;
    this.timeFloor = -Infinity;
    this.runLoop();
  }

  /**
   * オンライン: 自分の様子を送る（毎フレーム呼ぶ）。判定・入力があれば 25ms ごと（1 秒に 40 回まで）にまとめて、
   * 点数などの変化だけなら 50ms ごと。送りすぎてサーバーに捨てられないよう、1 回にまとめる
   */
  private sendOnline(game: Game, force = false) {
    const o = this.online;
    if (!o) return;
    const t = performance.now();
    const has = this.outbox.length > 0 || this.tapbox.length > 0;
    if (!force && t - this.lastSent < (has ? 15 : 50)) return;
    const st = game.stats;
    const key = `${st.score}|${st.combo}|${Math.round(st.gauge)}`;
    if (!force && !has && key === this.lastSentKey && t - this.lastSent < 2000) return;
    this.lastSent = t;
    this.lastSentKey = key;
    o.send({ t: 'st', s: st.score, c: st.combo, g: Math.round(st.gauge * 10) / 10, j: this.outbox.splice(0, 300), h: this.tapbox.splice(0, 120) });
  }

  /** オンライン: 叩いた入力を送る準備（何もない所を叩いたものも） */
  private pushTap(kind: 'don' | 'ka', side: 'L' | 'R', t: number) {
    if (!this.online || this.spectating) return;
    this.tapbox.push([Math.round(t * 1000), (kind === 'ka' ? 2 : 0) + (side === 'R' ? 1 : 0)]);
    if (this.tapbox.length > 400) this.tapbox.shift();
  }

  /** オンライン: 途中でやめる */
  quitOnline() {
    const o = this.online;
    if (!o) return;
    this.online = null;
    this.hidePause();
    this.active = false;
    postNative({ type: 'play', active: false });
    this.nativeGeo = '';
    this.nativeOn = false;
    postNative({ type: 'hitgeo', on: false });
    cancelAnimationFrame(this.raf);
    this.audio.stop();
    this.renderer.spectate = false;
    this.renderer.setOpponents([]);
    this.leaveScreen();
    o.onQuit();
  }

  /** プレイ画面を閉じる（結果画面は出さない） */
  private leaveScreen() {
    this.closeTnde();
    this.stopVideo();
    this.bc.hide();
    this.root.classList.add('hidden');
    this.root.classList.remove('online');
    document.body.classList.remove('playing');
    this.result.classList.add('hidden');
  }

  /**
   * アプリ（Expo Go）が指に触れた瞬間に自分で打音を鳴らせるように、太鼓の位置（画面に対する割合）と、
   * 今鳴らしてよいか、打音の音そのものを送る（変わったときだけ）。アプリが鳴らした打音は、こちらでは鳴らさない
   */
  private syncNativeHit() {
    if (!isNativeHost()) return;
    const on = this.active && !this.paused && !this.auto && !this.spectating && this.hitOn && !isRotated();
    // 位置を測るのは 0.3 秒ごと（鳴らすかどうかが変わったときはすぐ）
    const t = performance.now();
    if (on === this.nativeOn && t - this.nativeGeoAt < 300) return;
    this.nativeOn = on;
    this.nativeGeoAt = t;
    if (on && this.nativeHitVer !== this.audio.hitVersion) {
      this.nativeHitVer = this.audio.hitVersion;
      postNative({ type: 'hitsound', don: base64(this.audio.hitWav('don')), ka: base64(this.audio.hitWav('ka')) });
    }
    const W = window.innerWidth || 1;
    const H = window.innerHeight || 1;
    const L = this.renderer.layout;
    const r = this.canvasEl.getBoundingClientRect();
    const q = (v: number) => Math.round(v * 10000) / 10000;
    const pauseZone = this.settings.pauseButton === false || this.renderer.broadcast;
    const btn = Array.from(this.root.querySelectorAll<HTMLElement>(':scope > button'))
      .map((b) => b.getBoundingClientRect())
      .filter((b) => b.width > 0)
      .map((b) => [q(b.left / W), q(b.top / H), q(b.right / W), q(b.bottom / H)]);
    const geo = on
      ? {
          on: true,
          // アプリで打音を鳴らすか（false ならアプリは鳴らさず、こちらで鳴らす。アプリを更新しなくても切り替えられる）
          native: NATIVE_HIT,
          x: q((r.left + L.drumX) / W),
          half: q(L.drumHalf / W),
          y: q((r.top + L.drumY) / H),
          ry: q(L.drumRY / H),
          rest: L.restBottom ? q((r.top + L.restBottom) / H) : 0,
          pause: pauseZone ? { bottom: q((r.top + L.laneY) / H), half: q((L.w * 0.2) / W) } : null,
          btn,
        }
      : { on: false };
    const key = JSON.stringify(geo);
    if (key === this.nativeGeo) return;
    this.nativeGeo = key;
    postNative({ type: 'hitgeo', ...geo });
  }

  /** プレイで打音を鳴らすか */
  private get hitOn() {
    return (this.settings.hitMode ?? 'on') === 'on' && this.settings.hitSound !== false;
  }

  get isActive() {
    return this.active;
  }

  private time(perfMs = performance.now()) {
    return this.audio.now(perfMs) - this.settings.offset / 1000;
  }

  /** タイミング調整の測定中か */
  private calibrating = false;

  /**
   * タイミング調整: 0.6 秒おきのドンに合わせてクリック音を鳴らし、叩いたずれを測る。
   * 音符の間隔が広いので、端末の音の遅れが ±300ms あっても別の音符と取り違えずに測れる。
   */
  async startCalibration() {
    const N = 24;
    const notes = Array.from({ length: N }, (_, i) => ({
      type: 'don' as const, time: 1 + i * 0.6, bpm: 100, scroll: 1, gogo: false,
    }));
    const bars = Array.from({ length: Math.ceil(N / 4) + 1 }, (_, i) => ({ time: 1 + i * 2.4, bpm: 100, scroll: 1 }));
    this.calibrating = true;
    await this.start(
      { name: 'Oni', level: 0, notes, bars, gogo: [] },
      1,
      { title: 'タイミング調整', course: 'Oni', level: 0 },
      notes.map((n) => n.time),
    );
  }

  /** fromTime 秒の位置から（2秒前から助走して）開始。clicks を渡すとその時刻にクリック音を鳴らす */
  async start(course: Course, fromTime: number, info: PlayInfo, clicks?: number[]) {
    this.lastArgs = [course, fromTime, info, clicks];
    if (!clicks) this.calibrating = false;
    // 演奏オプション（あべこべ・ランダム）。タイミング調整には使わない
    if (!this.calibrating) {
      const notes = applyMods(course.notes, { mirror: this.settings.mirror, random: this.settings.random });
      if (notes !== course.notes) course = { ...course, notes };
    }
    this.renderer.doron = !this.calibrating && !!this.settings.doron;
    // 演奏オプションの印（左のパネル・リザルトに出す）
    this.renderer.mods = this.calibrating ? null : {
      speed: this.settings.speed, doron: !!this.settings.doron, mirror: !!this.settings.mirror,
      random: this.settings.random ?? 'off', auto: this.auto,
    };
    this.hidePause();
    // fromTime が 0 以下なら曲の最初から（最初の音符が 1 秒より前なら、その 1 秒前から）
    const first = (course.notes[0]?.time ?? 0) - 1;
    const from = fromTime <= 0 ? Math.min(0, first) : Math.max(fromTime, first);
    const notes = course.notes.filter((n) => (n.endTime ?? n.time) >= from - 0.05);
    // 判定・点数・ゲージは譜面全体で数える。途中から始めたときは、そこまでをオートで叩いた状態にしておく
    // （最初から通したときと、最後のコンボ数・点数・ゲージが一致する）
    const fix = ({ N: 0, E: 1, M: 2 } as Record<string, number | undefined>)[this.settings.branch ?? 'auto'];
    const game = new Game(course.notes, { ...course, fixed: fix });
    game.onBranch = (i, a, b) => this.renderer.pushBranch(a, b, course.branches?.[i]?.start ?? 0);
    const split = from - 0.05;
    const allAuto = buildAutoEvents(course.notes);
    for (const e of allAuto) {
      if (e.t >= split) break;
      game.update(e.t);
      if (e.note && !game.active(e.note)) continue;
      game.hit(e.kind, e.t);
    }
    game.update(split);
    game.onJudge = (e) => this.renderer.pushJudge(e);
    game.onRoll = (st) => this.renderer.pushRoll(st);
    this.renderer.reset();
    // 打音を前もって用意（最初の一打が遅れないように）
    this.audio.prewarmHits();
    this.renderer.donWidth = this.settings.donWidth ?? 0.6;
    // 合作の見比べ: ほかのレーンを下に並べる（タイミング調整のときは出さない）
    const cmp = !this.calibrating && this.compare.length > 0;
    this.renderer.setOpponents(cmp ? this.compare.map((c) => c.o) : []);
    if (cmp) this.resetCompare(from - 2);
    this.applyInputMode();
    this.input.refresh();
    resetTouchStats();
    this.game = game;

    // 選曲画面で先に閉じ始めた幕（beginLoading）があれば、それをそのまま使う
    const early = this.early;
    this.early = null;
    if (!early) this.closeTnde();
    this.renderer.prevBest = this.auto || clicks || fromTime > 0 ? null : this.bestScore();
    // スキンの読み込みは 8 秒まで待つ（読み込めない絵があっても遊べるように）
    // 譜面に風船・ゴーゴーが無ければ、その動きの絵は読まない（メモリを抑える）
    // 風船・ゴーゴーの大きな動きの絵は、その少し前に読む（最初の風船・ゴーゴーがすぐなら読み込み画面の間に読む）
    const firstBalloon = course.notes.find((n) => n.type === 'balloon' && (n.endTime ?? n.time) >= fromTime);
    const firstGogo = course.gogo.find(([, b]) => b >= fromTime);
    const need = {
      balloon: course.notes.some((n) => n.type === 'balloon'), gogo: course.notes.some((n) => n.gogo),
      balloonAt: (firstBalloon?.time ?? Infinity) - fromTime, gogoAt: (firstGogo?.[0] ?? Infinity) - fromTime,
    };
    const prep = Promise.race([this.applySkin(info.title, need).catch(() => {}), new Promise((r) => setTimeout(r, 8000))]);
    // TNDE スキンで曲の最初から遊ぶとき: 本家と同じ読み込み画面（幕が閉じて曲名 → 用意ができたら幕が開く）
    let curtain: { open(): Promise<void> } | null = null;
    if (early) {
      early.ready(prep);
      curtain = await early.curtain;
    } else if (this.settings.skin === 'tnde' && this.tnde && !clicks && fromTime <= 0 && !cmp) {
      const sk = this.tnde;
      const ok = await Promise.race([sk.needScreen('load').then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), 1500))]);
      if (ok) {
        this.audio.playUi('tnde:decide');
        curtain = await this.overlay.loading(sk, info.title, info.sub, prep, undefined, info.jacket);
      }
    }
    // スキンの用意ができて最初のコマを描くまでは、ゲーム画面を隠しておく（前のコマやいつもの見た目が一瞬見えないように）
    this.canvasEl.style.visibility = 'hidden';
    forgetRects();
    this.firstFrame = true;
    this.root.classList.remove('hidden');
    // プレイ中は後ろのエディタを描かない・重ねて表示しない（プレイ画面に全部の力を使う）
    document.body.classList.add('playing');
    this.result.classList.add('hidden');
    this.stopVideo();
    this.renderer.broadcast = this.broadcastOn;
    this.gogoLit = false;
    this.applyVideo(false);
    this.resetRes();
    await prep;
    this.renderer.resize();
    this.placeVideo();
    this.showBroadcast(course, info);
    this.renderer.speed = this.settings.speed;
    this.applyPlate();
    // 音が鳴り始めるのを待つ間も、始まりの画面を出しておく（暗いまま待たせない）
    try { this.renderer.draw(game, course, from - 2, info); } catch { /* 次のコマで描く */ }
    this.firstFrame = false;
    this.canvasEl.style.visibility = '';
    this.active = true;
    postNative({ type: 'play', active: true });
    await this.audio.startAt(from - 2, 1);
    for (const t of clicks ?? []) this.audio.scheduleTick(t);
    if (curtain) void curtain.open().then(() => this.tnde?.dropScreen('load'));

    const lastTime = Math.max(from, ...notes.filter((n) => !n.dummy).map((n) => n.endTime ?? n.time));
    // 音源があるときは、音源が完全に終わってから 1 秒後に終える。ないときは最後の音符の 2 秒後
    const music = this.audio.musicDuration;
    // #END の後ろの音符（飾り）が流れきるまでは結果へ進まない
    const tailEnd = Math.max(0, ...notes.filter((n) => n.dummy).map((n) => n.endTime ?? n.time));
    const endAt = Math.max(music > 0 && !this.calibrating ? Math.max(music + 1, lastTime + 1.5) : lastTime + 2, tailEnd + 1.5);

    this.autoEvents = allAuto.filter((e) => e.t >= split);
    this.autoIdx = 0;
    this.soundIdx = 0;
    this.perf = { frames: 0, work: 0, workMax: 0, gapMax: 0, slow: 0, last: 0 };
    // 終わりの帯は、音源と譜面がどちらも終わってから
    // TNDE スキン: 本家と同じく、最後の音符を叩き終えたらすぐ演出を出す
    const fxAt = this.calibrating ? lastTime + 0.4 : this.endFxTime(lastTime, course.endTime);
    this.cur = { course, info, endAt, clicks: clicks ?? [], fxAt, tailEnd };
    this.endWall = 0;
    this.fadeAt = 0;
    this.timeFloor = -Infinity;
    this.runLoop();
  }

  /** 今のプレイの内容（ポーズから続けるときに使う） */
  private cur: {
    course: Course; info: PlayInfo; endAt: number; clicks: number[];
    /** クリア・フルコンボなどの帯を出す時刻（秒） */
    fxAt?: number;
    /** #END の後ろの音符（飾り）が流れ終わる時刻（秒。無ければ 0） */
    tailEnd?: number;
  } | null = null;

  /**
   * クリア・フルコンボなどの演出を出す時刻（そのあと結果へ）。
   * - 音源がある: 音源が終わった 1 秒後か、最後の音符の 8 秒後の早いほう
   * - 音源が無い: 最後の音符の 1 秒後
   * - #END の後ろに音符がある: #END の時刻（その音符は演出の後に流れてくる）
   */
  private endFxTime(lastNote: number, endTime?: number) {
    const music = this.audio.musicDuration;
    let t = music > 0 ? Math.max(lastNote + 0.4, Math.min(music + 1, lastNote + 8)) : lastNote + 1;
    // #END の後ろに音符がある: #END の所で出す（その後ろの音符は、演出の後に流れてくる）
    if (endTime !== undefined) t = Math.max(lastNote + 0.4, Math.min(t, endTime));
    return t;
  }
  /** 曲の終わりの帯を出した時刻（performance.now()。0 = まだ） */
  private endWall = 0;
  private endHold = 3000;
  private paused = false;
  private pausedAt = 0;
  private timeFloor = -Infinity;

  /** 続けて起きたエラーの数 */
  private loopErrors = 0;
  /** エラーを知らせる（画面の下に出す） */
  onError: (msg: string) => void = () => {};

  private runLoop() {
    this.loopErrors = 0;
    const game = this.game!;
    const { course, info, endAt } = this.cur!;
    cancelAnimationFrame(this.raf);
    this.perf.last = 0;
    this.cap.reset();
    let lastDraw = -Infinity;
    const loop = (ts?: number) => {
      // 描くところなどで失敗しても、画面が止まったままにならないようにする（オンラインは結果へ進める）
      try {
        step(ts ?? performance.now());
      } catch (err) {
        console.error(err);
        this.loopErrors++;
        if (this.loopErrors === 1) this.onError(`プレイ中にエラー: ${(err as Error)?.message ?? err}`);
        if (this.loopErrors > 30 || this.online) { this.finish(); return; }
        this.raf = requestAnimationFrame(loop);
      }
    };
    const step = (ts: number) => {
      if (!this.active || this.paused) return;
      this.syncNativeHit();
      const t0 = performance.now();
      const P = this.perf;
      if (P.last) {
        const gap = t0 - P.last;
        if (gap > P.gapMax) P.gapMax = gap;
        if (gap > 34) P.slow++;
      }
      P.last = t0;
      this.watchRes(t0);
      // 続けた直後は音が出るまで時計が少し戻ることがあるので、止めた時刻より前には戻さない
      const now = Math.max(this.time(), this.timeFloor);
      // 描く時刻は、このフレームの基準時刻（rAF のタイムスタンプ）から求める（処理の始まりの遅れで揺れない）。
      // 時計の補正で少しだけ前に戻るときは、前のフレームの時刻のままにする（大きく戻ったときはそのまま）
      let frameT = Math.max(this.time(ts), this.timeFloor);
      if (frameT < lastDraw && lastDraw - frameT < 0.05) frameT = lastDraw;
      lastDraw = frameT;
      // 60fps のとき: 描く時刻は 1/60 秒の目盛り。目盛りが進んだとき（止まっていれば 1/60 秒ごと）だけ描く
      let drawAt = frameT;
      let draw = true;
      if (this.settings.fps60) {
        const at = this.cap.next(frameT, ts);
        if (at === null) draw = false;
        else drawAt = at;
      }
      if (draw) this.tickFps(t0);
      this.syncVideo();
      if (draw) this.paintBlur();
      if (this.auto && !this.calibrating) {
        this.scheduleSounds(now);
        this.autoPlay(game, now);
      }
      game.update(now);
      if (this.compare.length && !this.online && !this.calibrating) this.stepCompare(now);
      if (this.online && !this.spectating) this.sendOnline(game);
      if (draw) {
        this.renderer.draw(game, course, drawAt, info);
        if (this.firstFrame) {
          this.firstFrame = false;
          this.canvasEl.style.visibility = '';
        }
        if (this.renderer.broadcast) this.bc.update(drawAt);
      }
      this.watchGogo(course, now);
      const w = performance.now() - t0;
      P.frames++;
      P.work += w;
      if (w > P.workMax) P.workMax = w;
      // 最後の音符が終わったら、クリア・フルコンボなどの帯を出し、少し見せてから結果へ
      if (!this.calibrating && !this.spectating && !this.endWall && now > (this.cur?.fxAt ?? Infinity)) {
        this.endWall = performance.now();
        const st = game.stats;
        const fc = st.bad === 0 && game.totalHitNotes > 0;
        const kind = fc && st.ok === 0 ? 'allgood' : fc ? 'fc' : st.gauge >= CLEAR_LINE ? 'clear' : 'fail';
        this.endHold = this.renderer.showEnd(kind, (this.cur?.tailEnd ?? 0) > 0);
        // TNDE スキン: 「クリア成功！」「フルコンボだドン！」などの声
        if (this.renderer.skinEnd(kind)) this.audio.playUi(`tnde:${kind}`);
        // アトリエ: 板が開く瞬間（0.35 秒）にジングルのいちばん大きい所（頭から 0.15 秒）が来るように鳴らす。Failed... は鳴らさない
        else if (this.renderer.atelierEnd && kind !== 'fail') setTimeout(() => this.audio.playUi('at-end'), 200);
      }
      // 帯を出したら、曲が終わっても帯を見せきってから結果へ
      // 演出を出す前に曲が終わっても、演出を見せてから結果へ（演出の時刻より前には終えない）
      if (this.endWall ? performance.now() - this.endWall > this.endHold && now > (this.cur?.tailEnd ?? 0) + 1 : now > endAt && (this.calibrating || this.spectating || now > (this.cur?.fxAt ?? 0))) {
        // TNDE スキン: 本家と同じく、1.5 秒かけて暗くしてからリザルトへ
        if (this.tndeResult() && this.endWall) {
          if (!this.fadeAt) {
            this.fadeAt = performance.now();
            this.overlay.fadeOut(1500);
            this.resReady = false;
            this.resLoad = false;
          }
          const el = performance.now() - this.fadeAt;
          // ほぼ暗くなったら、プレイの絵を手放してからリザルトの絵を読む（両方を一度に持つと iPhone はメモリが足りずに落ちる）
          if (el >= 1400 && !this.resLoad) {
            this.resLoad = true;
            const sk = this.tnde!;
            sk.release(true);
            void sk.needScreen('res').then(() => { this.resReady = true; });
          }
          // 読み込めるまで暗いまま待つ（8 秒まで）
          if (el < 1500 || (!this.resReady && el < 8000)) {
            this.raf = requestAnimationFrame(loop);
            return;
          }
        }
        this.finish();
        return;
      }
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  /** オート・太鼓の表示・指置きを、設定に合わせる（描き直しが要るときは true） */
  private applyInputMode() {
    // Expo Go のアプリの中ではアプリが指を受け取るので、指置きはいらない（Safari などでは設定のとおり）
    const coarse = isNativeHost() || matchMedia('(pointer: coarse)').matches;
    const restZone = !isNativeHost() && coarse && !!this.settings.restZone && !this.auto && !this.spectating;
    // オートのときは叩かないので、タッチ用の太鼓も出さない
    const touch = coarse && !this.auto && !this.spectating;
    const padVisible = this.settings.padVisible !== false;
    // 動画用の画面ではポーズボタンを出さない（上の真ん中に触れるか Esc でポーズ）
    this.root.classList.toggle('no-pause-btn', this.settings.pauseButton === false || this.broadcastOn);
    const R = this.renderer;
    const changed = R.restZone !== restZone || R.touch !== touch || R.padVisible !== padVisible;
    R.restZone = restZone;
    R.touch = touch;
    R.padVisible = padVisible;
    return changed;
  }

  /** ポーズ画面の「プレイ / オート」の表示 */
  /** ポーズの画面の「プレイ / オート」を今の設定に合わせる（設定の欄を描き直したとき） */
  refreshPauseMode() {
    this.paintPauseMode();
  }

  private paintPauseMode() {
    const on = !!this.settings.auto;
    this.root.querySelectorAll<HTMLButtonElement>('[data-autobtn]').forEach((b) => {
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
      b.textContent = `オート ${on ? 'ON' : 'OFF'}`;
    });
  }

  /** ポーズ画面で、プレイ（自分で叩く）とオートを切り替える。続けたところから切り替わる */
  setAuto(auto: boolean) {
    if (!!this.settings.auto === auto) return;
    this.settings.auto = auto;
    this.onSettingsChange();
    if (this.applyInputMode()) this.renderer.resize();
    this.paintPauseMode();
  }

  /** 前に始めた所から、もう一度始める */
  async retry() {
    if (!this.lastArgs) return;
    const [c, from, info, clicks] = this.lastArgs;
    if (clicks) this.calibrating = true;
    await this.start(c, from, info, clicks);
  }

  /** 設定（ハイスピード・ドンの幅・太鼓の表示など）を今のプレイに反映する */
  /** TNDE スキン（初めて使うときに読み込む） */
  private tnde: TndeSkin | null = null;
  /** TNDE スキンの読み込み画面・リザルト画面を描く所 */
  private overlay = new TndeOverlay();
  /** リザルトの曲 */
  private resBgm: { stop(): void } | null = null;
  private resBgmTimer = 0;
  /** 終わりの暗転を始めた時刻（performance.now()。0 = まだ） */
  private fadeAt = 0;
  /** リザルトの絵を読み始めたか・読み終えたか */
  private resLoad = false;
  private resReady = false;
  /** 選曲画面で決めてすぐに閉じ始めた読み込み画面の幕（start で受け取る） */
  private early: { curtain: Promise<{ open(): Promise<void> }>; ready(p: Promise<unknown>): void } | null = null;
  /**
   * TNDE スキン: 選曲画面で曲を決めたらすぐに読み込み画面の幕を閉じ始める（音源などを読み込む間、
   * 後ろのエディタや前の画面が見えないように）。続けて start を呼ぶ。呼ばなかったときは cancelLoading で消す
   */
  async beginLoading(info: { title: string; sub?: string; jacket?: string }) {
    if (this.settings.skin !== 'tnde') return false;
    const sk = await this.tndeSkin();
    if (!sk) return false;
    const ok = await Promise.race([sk.needScreen('load').then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), 6000))]);
    if (!ok) return false;
    this.closeTnde();
    // （「さあ始まるドン！」の声は、曲えらびで決めたときに鳴らしている）
    let done!: (p: Promise<unknown>) => void;
    const ready = new Promise<unknown>((r) => { done = (p) => r(p); });
    this.early = { curtain: this.overlay.loading(sk, info.title, info.sub, ready, undefined, info.jacket), ready: done };
    return true;
  }
  cancelLoading() {
    if (!this.early) return;
    this.early.ready(Promise.resolve());
    this.early = null;
    this.closeTnde();
  }
  /** 読み込み画面・リザルト画面を消す（曲も止める） */
  closeTnde() {
    this.overlay.hide();
    clearTimeout(this.resBgmTimer);
    this.resBgm?.stop();
    this.resBgm = null;
    this.tnde?.dropScreen('res');
  }
  /** TNDE スキンのリザルト画面を出すか */
  private tndeResult() {
    return !!this.tnde && this.renderer.skin === this.tnde && this.settings.skin === 'tnde' && !this.calibrating && !this.spectating && !this.online;
  }
  private tndeLoad: Promise<void> | null = null;
  /** スキンの用意ができてから最初のコマを描くまで（ゲーム画面を隠しておく） */
  private firstFrame = false;
  /** 設定のスキンを渡す。まだ読み込んでいなければ読み込み、読み込めたら描き直す */
  /** TNDE スキン（読み込んでから。スキンが TNDE でなければ null） */
  async tndeSkin() {
    await this.applySkin().catch(() => {});
    return this.settings.skin === 'tnde' ? this.tnde : null;
  }
  /** スキン（アトリエでも TNDE でも。エディタの見本に使う） */
  async anySkin() {
    await this.applySkin().catch(() => {});
    return this.settings.skin === 'tnde' ? this.tnde : this.atelier;
  }
  /** アプリを開いたときに、スキンの絵（曲で変わらないもの）を裏で読み込み始める */
  preloadSkin() {
    void this.applySkin().catch(() => {});
  }

  /** TNDE スキンの声・リザルトの音（アトリエでは使わないので読まない。iPhone のメモリを抑える） */
  private tndeSounds = false;
  private loadTndeSounds() {
    if (this.tndeSounds) return;
    this.tndeSounds = true;
    for (const [k, f] of [['clear', 'clear'], ['fc', 'fc'], ['allgood', 'dfc']]) void this.audio.loadUi(`tnde:${k}`, `skins/tnde/se/${f}.ogg`, true);
    // 読み込み画面・リザルト画面の音（声は曲と同じくらいの大きさに）
    for (const k of ['decide', 'resGauge', 'resPom', 'rankIn', 'crownClear', 'crownFc', 'crownDfc', 'best']) void this.audio.loadUi(`tnde:${k}`, `skins/tnde/se/${k}.ogg`, 'se');
    for (const k of ['resIn', 'resBgm']) void this.audio.loadUi(`tnde:${k}`, `skins/tnde/se/${k}.ogg`);
    for (const k of ['resClear', 'resFailed']) void this.audio.loadUi(`tnde:${k}`, `skins/tnde/se/${k}.ogg`, true);
  }

  /** アトリエ スキン（絵は読み込まずに図形で描く） */
  private atelier = new AtelierSkin();
  private atelierFonts: Promise<void> | null = null;

  private applySkin(title?: string, need?: SkinNeed) {
    const R = this.renderer;
    if (this.settings.skin !== 'tnde') {
      preloadAtelier();
      this.atelierFonts ??= loadTndeFonts('skins/tnde/');
      return this.atelierFonts.then(() => {
        if (R.skin !== this.atelier) {
          if (R.skin) this.atelier.dropCaches();
          R.skin = this.atelier;
          R.resize();
        }
        return title === undefined ? undefined : this.atelier.prepare(title, need);
      });
    }
    // 曲ごとに使う背景・踊り子の絵だけを読み込んでおく（ほかは手放す。iPhone は絵のメモリが足りないと描くたびに読み直して重くなる）
    if (this.tnde) {
      if (R.skin !== this.tnde) this.tnde.dropCaches();
      this.loadTndeSounds();
      R.skin = this.tnde;
      return title === undefined ? Promise.resolve() : this.tnde.prepare(title, need);
    }
    this.tndeLoad ??= TndeSkin.load('skins/tnde/', title).then(
      (s) => {
        this.tnde = s;
        this.loadTndeSounds();
        if (this.settings.skin === 'tnde') R.skin = s;
        R.resize();
      },
      () => { this.tndeLoad = null; },
    );
    return this.tndeLoad.then(() => (title !== undefined ? this.tnde?.prepare(title, need) : undefined));
  }

  /** プロフィールをネームプレートに */
  private applyPlate() {
    const pf = this.settings.profile;
    if (pf) this.renderer.plate = { name: pf.name || 'プレイヤー', title: pf.title, profile: { ...pf } };
  }

  applySettings() {
    const R = this.renderer;
    void this.applySkin();
    R.speed = this.settings.speed;
    this.applyPlate();
    R.donWidth = this.settings.donWidth ?? 0.6;
    this.applyInputMode();
    const bc = this.online ? false : this.broadcastOn;
    const bcChanged = R.broadcast !== bc;
    R.broadcast = bc;
    this.applyVideo(false);
    R.resize();
    this.placeVideo();
    if (bcChanged && this.cur) this.showBroadcast(this.cur.course, this.cur.info);
    else this.bc.place(R.frame);
  }

  /** 動画用の画面にするか（タイミング調整のときはしない） */
  /** 絵の細かさの自動調整: 2 秒ごとに、コマ落ちの割合を見る */
  private res = { at: 0, frames: 0, slow: 0, last: 0, gaps: [] as number[] };
  /** 前の曲で下げた細かさ（曲ごとに 3 倍から始めて、また始めの 2 秒が引っかからないように、この起動の間は覚えておく） */
  private resCap = 3;
  private resetRes() {
    this.renderer.dprCap = this.settings.autoRes === false ? 3 : this.resCap;
    this.res = { at: 0, frames: 0, slow: 0, last: 0, gaps: [] };
  }
  private watchRes(t: number) {
    if (this.settings.autoRes === false || this.renderer.dprCap <= 1.5) return;
    const R = this.res;
    if (R.last) {
      const gap = t - R.last;
      // 隠れていた・止まっていたあとの長い間は数えない
      if (gap < 250) {
        R.frames++;
        R.gaps.push(gap);
      }
    }
    R.last = t;
    if (!R.at) R.at = t;
    if (t - R.at < 2000) return;
    // その端末のふつうの 1 コマの間隔（速いほうから 2 割の所）の 1.6 倍以上かかったコマを「落ちた」とする
    const gs = R.gaps.slice().sort((a, b) => a - b);
    const p20 = gs[Math.floor(gs.length * 0.2)] ?? 16.7;
    // 全体がずっと遅いとき（どのコマも遅い）も分かるように、60 コマ/秒より遅い値は使わない
    const base = Math.min(17.5, p20);
    const slow = gs.filter((g) => g > base * 1.6).length;
    // 2 秒のうち 1 割以上落ちていたら細かさを下げる（一度下げたら戻さない。ちらつかないように）
    // 2 倍まで下げてもずっと 30 コマ/秒のまま（省電力モードなどで端末が 30 に決めている）なら、それ以上は下げない
    if (gs.length >= 8 && slow / gs.length >= 0.1) {
      const cur = Math.min(this.renderer.dprCap, this.renderer.drawRatio);
      const next = cur > 2 ? 2 : p20 < 25 ? 1.5 : cur;
      if (next < cur) {
        this.renderer.dprCap = this.resCap = next;
        this.renderer.resize();
      }
    }
    R.at = t;
    R.gaps = [];
  }

  /** フレームレート 60 のときの、描くコマの決め方 */
  private readonly cap = new FrameCap();

  /** FPS の表示（0.5 秒ごとに数え直す） */
  private fpsEl: HTMLElement | null = null;
  private fpsAt = 0;
  private fpsN = 0;
  private tickFps(t: number) {
    const on = !!this.settings.showFps;
    if (!on) {
      if (this.fpsEl && !this.fpsEl.classList.contains('hidden')) this.fpsEl.classList.add('hidden');
      return;
    }
    if (!this.fpsEl) {
      this.fpsEl = document.createElement('div');
      this.fpsEl.className = 'play-fps';
      this.root.append(this.fpsEl);
    }
    this.fpsEl.classList.remove('hidden');
    this.fpsN++;
    if (!this.fpsAt) this.fpsAt = t;
    const dt = t - this.fpsAt;
    if (dt >= 500) {
      this.fpsEl.textContent = `${Math.round((this.fpsN * 1000) / dt)} FPS`;
      this.fpsN = 0;
      this.fpsAt = t;
    }
  }

  private get broadcastOn() {
    return !!this.settings.broadcast && !this.calibrating;
  }

  /** 動画用の画面の、レーン以外の部分を出す・消す */
  private showBroadcast(course: Course, info: PlayInfo) {
    if (!this.renderer.broadcast) { this.bc.hide(); return; }
    const backdrop = !!this.videoMode || (!!this.bgImgUrl && !this.calibrating);
    this.bc.show(course, info, this.audio.buffer, this.audio.musicDuration, backdrop);
    this.bc.place(this.renderer.frame);
  }

  // ---------- 背景の動画 ----------

  private video: HTMLVideoElement | null = null;
  private vdim: HTMLElement | null = null;
  /** 全面+下のときの、全面のぼかした動画（枠と、その中の canvas） */
  private vblur: HTMLElement | null = null;
  /** vblur の大きさ（ResizeObserver で覚える。まだ来ていなければ null） */
  private vblurSize: { w: number; h: number } | null = null;
  private vblurCv: HTMLCanvasElement | null = null;
  private videoUrl = '';
  private videoOffset = 0;
  private videoCheck = 0;

  /** 背景の動画を決める（null で無し）。offset = 動画のずれ（秒。+ で動画を先へ） */
  setVideo(src: Blob | null, offset = 0) {
    this.videoOffset = offset;
    if (this.videoUrl) URL.revokeObjectURL(this.videoUrl);
    this.videoUrl = '';
    if (!src) {
      if (this.video) {
        this.video.pause();
        this.video.removeAttribute('src');
        this.video.load();
      }
    } else {
      if (!this.video) {
        const v = document.createElement('video');
        v.className = 'play-video';
        v.muted = true;
        v.playsInline = true;
        v.setAttribute('playsinline', '');
        v.setAttribute('aria-hidden', 'true');
        v.preload = 'auto';
        // 暗くするのは動画のフィルターではなく、上に重ねた黒い板で（iPhone ではフィルターが重い）
        const dim = document.createElement('div');
        dim.className = 'play-vdim';
        // 全面+下: 全面にうすくぼかして出す動画（小さく描いて広げる）
        const blur = document.createElement('div');
        blur.className = 'play-vblur hidden';
        blur.setAttribute('aria-hidden', 'true');
        const bcv = document.createElement('canvas');
        blur.append(bcv);
        this.vblurCv = bcv;
        this.vblur2d = bcv;
        this.root.prepend(dim);
        this.root.prepend(v);
        this.root.prepend(blur);
        this.video = v;
        this.vdim = dim;
        this.vblur = blur;
        // ぼかしの枠の大きさは、変わったときだけ読む（毎フレーム clientWidth を読むとレイアウトの計算が走ることがある）
        new ResizeObserver(() => { this.vblurSize = { w: blur.clientWidth, h: blur.clientHeight }; }).observe(blur);
        // コマが出るたびに、その位置と時刻を覚える（ずれを正確に測るため）
        type RVFC = (cb: (now: number, m: { mediaTime: number }) => void) => number;
        const rvfc = (v as unknown as { requestVideoFrameCallback?: RVFC }).requestVideoFrameCallback?.bind(v);
        if (rvfc) {
          const onFrame = (_n: number, m: { mediaTime: number }) => {
            this.vFrame = { media: m.mediaTime, at: performance.now() };
            rvfc(onFrame);
          };
          rvfc(onFrame);
        }
      }
      this.vFrame = null;
      this.vPrimed = false;
      this.videoUrl = URL.createObjectURL(src);
      this.video.src = this.videoUrl;
    }
    if (this.active) this.applySettings();
  }

  /** 背景の画像（読み込んだ絵と、16:9 の枠にぼかして暗くして描いた canvas） */
  private bgImg: HTMLImageElement | null = null;
  private bgCv: HTMLCanvasElement | null = null;
  /** 動画用の画面で、背景の画像を暗くする黒い板（GOGO のあいだ薄くするため、絵に焼き込まない） */
  private bgDim: HTMLElement | null = null;
  /** 動画用の画面で、GOGO のあいだ背景を明るくしているか */
  private gogoLit = false;
  /** いま出す絵（背景の画像。動画用の画面で背景の画像が無ければジャケット） */
  private bgImgUrl = '';
  private bgOwnUrl = '';
  private bgJkUrl = '';
  /** bgCv に描いた絵の大きさ・暗さ（同じなら描き直さない） */
  private bgKey = '';

  /** 背景の画像を決める（null で無し）。動画を流さないときに、16:9 の枠に出す。jacket: 動画用の画面で、背景の画像が無いときに代わりに出す */
  setBgImage(src: Blob | null, jacket: Blob | null = null) {
    for (const u of [this.bgOwnUrl, this.bgJkUrl]) if (u) URL.revokeObjectURL(u);
    this.bgOwnUrl = src ? URL.createObjectURL(src) : '';
    this.bgJkUrl = jacket ? URL.createObjectURL(jacket) : '';
    this.syncBgSrc(true);
    if (this.active) this.applySettings();
  }

  /** 出す絵を選び直す（動画用の画面に切り替えたときも）。force: 絵が入れ替わったので必ず読み直す */
  private syncBgSrc(force = false) {
    const want = this.bgOwnUrl || (this.renderer.broadcast ? this.bgJkUrl : '');
    if (!force && want === this.bgImgUrl) return;
    this.bgImgUrl = want;
    this.bgKey = '';
    if (want && !this.bgCv) {
      const cv = document.createElement('canvas');
      cv.className = 'play-bgimg hidden';
      cv.setAttribute('aria-hidden', 'true');
      this.root.prepend(cv);
      this.bgCv = cv;
      const dim = document.createElement('div');
      dim.className = 'play-vdim hidden';
      cv.after(dim);
      this.bgDim = dim;
      const im = new Image();
      im.onload = () => { this.bgKey = ''; this.paintBgImg(); };
      this.bgImg = im;
    }
    if (this.bgImg) {
      if (this.bgImgUrl) this.bgImg.src = this.bgImgUrl;
      else this.bgImg.removeAttribute('src');
    }
  }

  /**
   * 背景の画像を、16:9 の枠（左右は黒帯）に、全面+下の動画の後ろと同じぼかしと暗さ（動画の明るさの設定）で描く。
   * 画面の大きさ・明るさの設定・絵が変わったときだけ描き直す
   */
  private paintBgImg() {
    const cv = this.bgCv;
    const im = this.bgImg;
    if (!cv || cv.classList.contains('hidden')) return;
    const r = fit169({ x: 0, y: 0, w: this.root.clientWidth, h: this.root.clientHeight });
    for (const el of [cv, this.bgDim]) if (el) Object.assign(el.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px` });
    if (!im || !im.complete || !im.naturalWidth) return;
    // 画面の実際の細かさ（端末の画素・PC の拡大のぶん）で描く。大きすぎる画面では 3840 px までにする
    const q = Math.min(pixelRatio(), 3840 / Math.max(1, r.w));
    const w = Math.max(8, Math.round(r.w * q));
    const h = Math.max(8, Math.round(r.h * q));
    // 動画用の画面では暗さを絵に焼き込まない（上の黒い板で暗くする）
    const dim = this.renderer.broadcast ? 0 : 1 - this.dimOf(false);
    const key = `${this.bgImgUrl}|${w}x${h}|${dim}`;
    if (key === this.bgKey) return;
    this.bgKey = key;
    cv.width = w;
    cv.height = h;
    const g = cv.getContext('2d');
    if (!g) return;
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
    if (this.canFilter === null) {
      g.filter = 'blur(1px)';
      this.canFilter = g.filter === 'blur(1px)';
      g.filter = 'none';
    }
    // 枠より BLUR_PAD 広く描く（端がぼけて薄くならないように）。枠いっぱいに切り抜く
    const pad = BLUR_PAD * q;
    const k = Math.max((w + pad * 2) / im.naturalWidth, (h + pad * 2) / im.naturalHeight);
    const dw = im.naturalWidth * k;
    const dh = im.naturalHeight * k;
    try {
      if (this.canFilter) {
        g.filter = `blur(${BLUR * q}px)`;
        g.drawImage(im, (w - dw) / 2, (h - dh) / 2, dw, dh);
        g.filter = 'none';
      } else {
        // ぼかしが使えない（iPhone の Safari など）: #root の px の細かさで描いて画素を直接ぼかし、なめらかに広げる
        // （ぼけた絵なので、広げても粗くならない。画面の細かさのままぼかすより軽い）
        const s = Math.min(1, 1 / q);
        const t = document.createElement('canvas');
        const tw = (t.width = Math.max(4, Math.round(w * s)));
        const th = (t.height = Math.max(4, Math.round(h * s)));
        const tg = t.getContext('2d', { willReadFrequently: true });
        if (tg) {
          tg.imageSmoothingQuality = 'high';
          tg.drawImage(im, (tw - dw * s) / 2, (th - dh * s) / 2, dw * s, dh * s);
          const px = tg.getImageData(0, 0, tw, th);
          blurRGBA(px.data, tw, th, BLUR * q * s);
          tg.putImageData(px, 0, 0);
          g.drawImage(t, 0, 0, w, h);
        }
      }
    } catch { /* 描けない絵 */ }
    if (dim > 0) {
      g.fillStyle = `rgba(0,0,0,${dim})`;
      g.fillRect(0, 0, w, h);
    }
  }

  setVideoOffset(sec: number) {
    this.videoOffset = sec;
  }

  /** 今の動画の出し方（'' = 出さない） */
  private get videoMode(): '' | 'full' | 'both' | 'bottom' {
    const m = (this.settings.videoMode as string) === 'top' ? 'bottom' : this.settings.videoMode ?? 'full';
    if (!this.videoUrl || m === 'off' || this.calibrating) return '';
    // 動画用の画面では、いつも全面の背景に
    return this.renderer.broadcast ? 'full' : m;
  }

  /** 動画の出し方を背景・動画の要素に反映する（resize = 背景を描き直す） */
  private applyVideo(resize = true) {
    this.syncBgSrc();
    const vmode = this.videoMode;
    // 背景の画像（動画を流さないとき。16:9 の枠に、動画の明るさの設定で暗くしてぼかす）
    const img = !vmode && !!this.bgImgUrl && !this.calibrating;
    if (this.bgCv) {
      this.bgCv.classList.toggle('hidden', !img);
      if (!img) { this.bgCv.width = this.bgCv.height = 0; this.bgKey = ''; }
      else this.paintBgImg();
    }
    // 全面+下: 後ろは全面にうすくぼかした動画を出すので、絵は全面のときと同じく背景を塗らない
    const mode = vmode === 'both' ? 'full' : vmode || (img ? 'full' : '');
    const R = this.renderer;
    R.movie = !!vmode;
    const v = this.video;
    this.vblur?.classList.toggle('hidden', vmode !== 'both');
    if (vmode !== 'both' && this.vblurCv) {
      // 使わないときは GPU の係も手放す（次に使うときに作り直す）
      if (this.glb) {
        this.glb.dispose();
        this.glb = undefined;
        if (this.vblur && this.vblur2d) this.vblur.replaceChildren(this.vblur2d);
        this.vblurCv = this.vblur2d;
      }
      if (this.vblurCv) this.vblurCv.width = this.vblurCv.height = 0;
      this.blurKey = '';
    }
    this.bgDim?.classList.toggle('hidden', !img || !R.broadcast);
    if (v) {
      v.classList.toggle('hidden', !vmode);
      this.vdim?.classList.toggle('hidden', !vmode);
      if (!vmode) v.pause();
    }
    this.applyDim();
    if (R.videoMode !== mode) {
      R.videoMode = mode;
      if (resize) R.resize();
    }
    this.placeVideo();
  }

  /** 背景の動画・画像を暗くする板の濃さ（動画用の画面の GOGO のあいだは、明るさの設定の 1.5 倍の明るさにする） */
  private applyDim() {
    const lit = this.renderer.broadcast && this.gogoLit;
    const dim = (bottom: boolean) => 1 - Math.min(1, this.dimOf(bottom) * (lit ? GOGO_BRIGHT : 1));
    const vm = this.videoMode;
    if (this.vdim) this.vdim.style.opacity = String(dim(vm === 'both' || vm === 'bottom'));
    if (this.bgDim) this.bgDim.style.opacity = String(dim(false));
  }

  /** 動画用の画面: GOGO に入った・抜けたら、背景の明るさを変える */
  private watchGogo(course: Course, now: number) {
    const on = this.renderer.broadcast && !this.calibrating && course.gogo.some(([a, b]) => now >= a && now < b);
    if (on === this.gogoLit) return;
    this.gogoLit = on;
    this.applyDim();
  }

  /** 下に出す動画の縁取りの太さ（画面の px） */
  private frameLine() {
    return Math.max(1, Math.round(this.renderer.frame.s * 4 * 2) / 2);
  }

  /** 動画の明るさ（bottom = 下に出す動画） */
  private dimOf(bottom: boolean) {
    const v = bottom ? this.settings.videoDimBottom ?? this.settings.videoDim : this.settings.videoDim;
    return Math.max(0.1, Math.min(1, v ?? 0.5));
  }

  /** GPU でぼかす係（undefined = まだ作っていない、null = 使えない） */
  private glb: GlBlur | null | undefined = undefined;
  /** GPU が使えないときの canvas */
  private vblur2d: HTMLCanvasElement | null = null;
  /** ぼかした絵を作った動画の位置と大きさ・暗さ（同じなら描き直さない） */
  private blurKey = '';
  /** canvas でぼかしを使えるか（使えなければ、縮めて広げることでぼかす） */
  private canFilter: boolean | null = null;
  /** ぼかしを使えないときの、間の小さな canvas */
  private blurTmp: HTMLCanvasElement | null = null;

  /**
   * 全面+下: 動画を、画面の半分の細かさの canvas にぼかしながら描いて全面に出す。動画のコマが変わったときだけ描く。
   * 枠の外（左右の帯）にははみ出さない。暗さも canvas の中で付ける
   */
  private paintBlur() {
    const box = this.vblur;
    const v = this.video;
    if (!box || !v || this.videoMode !== 'both' || v.readyState < 2 || !v.videoWidth) return;
    if (!this.vblurSize) this.vblurSize = { w: box.clientWidth, h: box.clientHeight };
    const W = this.vblurSize.w;
    const H = this.vblurSize.h;
    // GPU（WebGL）でぼかす。画面と同じ細かさ（画面の px）で、動画のコマが変わったときだけ
    if (this.glb === undefined) this.glb = GlBlur.create();
    const gb = this.glb;
    if (gb && !gb.lost) {
      if (gb.canvas.parentElement !== box) {
        Object.assign(gb.canvas.style, { left: '0px', top: '0px', width: '100%', height: '100%' });
        box.replaceChildren(gb.canvas);
        this.vblurCv = gb.canvas;
      }
      const gw = Math.max(8, Math.round(W));
      const gh = Math.max(8, Math.round(H));
      const bright = this.dimOf(false);
      const gkey = `${this.vFrame ? this.vFrame.media : v.currentTime}|${gw}x${gh}|${bright}|gl`;
      if (gkey === this.blurKey) return;
      this.blurKey = gkey;
      if (gb.draw(v, gw, gh, BLUR, bright)) return;
      if (!gb.lost) return;
      // GPU が使えなくなった: canvas の描き方に戻す
      gb.dispose();
      this.glb = null;
      if (this.vblur2d) {
        box.replaceChildren(this.vblur2d);
        this.vblurCv = this.vblur2d;
      }
    }
    const c = this.vblurCv;
    if (!c) return;
    const w = Math.max(8, Math.round(W / BLUR_Q));
    const h = Math.max(8, Math.round(H / BLUR_Q));
    const dim = 1 - this.dimOf(false);
    // 動画のコマ（コマが出た通知が無い端末では再生位置）が変わったときだけ描く
    const key = `${this.vFrame ? this.vFrame.media : v.currentTime}|${w}x${h}|${dim}`;
    if (key === this.blurKey) return;
    this.blurKey = key;
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
      Object.assign(c.style, { left: '0px', top: '0px', width: '100%', height: '100%' });
    }
    const g = c.getContext('2d');
    if (!g) return;
    if (this.canFilter === null) {
      g.filter = 'blur(1px)';
      this.canFilter = g.filter === 'blur(1px)';
      g.filter = 'none';
    }
    // 動画は枠より BLUR_PAD 広く描く（端がぼけて薄くならないように）
    const pad = BLUR_PAD / BLUR_Q;
    const k = Math.max((w + pad * 2) / v.videoWidth, (h + pad * 2) / v.videoHeight);
    const dw = v.videoWidth * k;
    const dh = v.videoHeight * k;
    try {
      if (this.canFilter) {
        g.filter = `blur(${BLUR / BLUR_Q}px)`;
        g.drawImage(v, (w - dw) / 2, (h - dh) / 2, dw, dh);
        g.filter = 'none';
      } else {
        // ぼかしが使えない: さらに半分に縮めてから広げる
        const t = (this.blurTmp ??= document.createElement('canvas'));
        const tw = Math.max(4, Math.round(w / 2));
        const th = Math.max(4, Math.round(h / 2));
        if (t.width !== tw || t.height !== th) { t.width = tw; t.height = th; }
        t.getContext('2d')?.drawImage(v, (tw - dw / 2) / 2, (th - dh / 2) / 2, dw / 2, dh / 2);
        g.drawImage(t, 0, 0, w, h);
      }
    } catch { /* 描けないコマ */ }
    if (dim > 0) {
      g.fillStyle = `rgba(0,0,0,${dim})`;
      g.fillRect(0, 0, w, h);
    }
  }

  /**
   * 動画を置く。上だけに出すときは、レーンより上の範囲に置く。
   * 16:9 のときは、その範囲の縦をいっぱいに使う 16:9 の枠を真ん中に置き（左右は黒帯）、動画は枠に合わせて切り抜く
   */
  private placeVideo() {
    this.paintBgImg();
    const v = this.video;
    if (!v) return;
    const m = this.videoMode;
    const t = m === 'bottom' || m === 'both' ? this.renderer.layout?.bottom : null;
    const full = { x: 0, y: 0, w: this.root.clientWidth, h: this.root.clientHeight };
    const r = fit169(t ? { x: t.x, y: t.y, w: t.w, h: t.h } : full);
    const set = (el: HTMLElement | null, q: { x: number; y: number; w: number; h: number }) => {
      if (el) Object.assign(el.style, { left: `${q.x}px`, top: `${q.y}px`, width: `${q.w}px`, height: `${q.h}px` });
    };
    set(v, r);
    set(this.vdim, r);
    // 下に出す動画には縁取り（白か黒。16:9 の枠の高さ 1125 に対して 4 の太さ）
    if (v) v.style.boxShadow = t ? `0 0 0 ${this.frameLine()}px ${this.settings.videoFrame === 'black' ? '#000' : '#fff'}` : '';
    // 全面+下: ぼかした動画は、全面のときの動画と同じ所（左右の帯はそのまま）
    set(this.vblur, fit169(full));
  }

  /** 動画が最後にコマを出したときの位置（requestVideoFrameCallback。currentTime より正確） */
  private vFrame: { media: number; at: number } | null = null;
  /** 曲の前に、動画を最初のコマまで用意したか */
  private vPrimed = false;
  /** 大きくずれ始めた時刻（0 = ずれていない） */
  private vDriftSince = 0;

  /** 今の動画の位置（秒）の見積もり */
  private videoPos(v: HTMLVideoElement) {
    const f = this.vFrame;
    if (f && !v.paused) return f.media + (performance.now() - f.at) / 1000;
    return v.currentTime;
  }

  /**
   * 動画を曲に合わせる。iPhone では速さを変えたり位置を飛ばしたりすると止まりやすいので、
   * 最初に合わせたあとは、大きなずれ（0.4 秒）が 1 秒続いたときだけ位置を合わせ直す
   */
  private syncVideo() {
    const v = this.video;
    if (!v || !this.videoMode) return;
    const t = this.audio.now() + this.videoOffset;
    const dur = Number.isFinite(v.duration) ? v.duration : Infinity;
    if (t >= dur) {
      if (!v.paused) v.pause();
      return;
    }
    const wall = performance.now();
    if (t < 0) {
      // 曲が始まる前: 最初のコマまで用意しておき、再生にかかる時間のぶん少し早めに流し始める
      if (!this.vPrimed && v.readyState >= 1) {
        this.vPrimed = true;
        try { v.currentTime = Math.max(0, t); } catch { /* まだ読み込み中 */ }
      }
      if (t >= -0.08 && v.paused) void v.play().catch(() => {});
      else if (t < -0.2 && !v.paused) v.pause();
      return;
    }
    if (v.paused) {
      // 止まっていた（ポーズから戻った・途中から）: 位置を合わせてから流す
      if (wall < this.videoCheck) return;
      this.videoCheck = wall + 400;
      if (Math.abs(v.currentTime - t) > 0.15) { try { v.currentTime = t; } catch { /* まだ読み込み中 */ } }
      if (v.playbackRate !== 1) v.playbackRate = 1;
      void v.play().catch(() => {});
      return;
    }
    if (wall < this.videoCheck) return;
    const d = this.videoPos(v) - t;
    if (Math.abs(d) <= 0.4) { this.vDriftSince = 0; return; }
    if (!this.vDriftSince) { this.vDriftSince = wall; return; }
    if (wall - this.vDriftSince < 1000) return;
    // 1 秒続けてずれている: 位置を合わせ直す（飛んだ先で動き出すまでの分だけ先へ）
    this.vDriftSince = 0;
    this.videoCheck = wall + 1500;
    try { v.currentTime = t + 0.1; } catch { /* まだ読み込み中 */ }
  }

  private stopVideo() {
    this.video?.pause();
    this.videoCheck = 0;
    this.vPrimed = false;
    this.vDriftSince = 0;
  }

  /** ポーズ（曲を止めて、ポーズのメニューを出す） */
  pause() {
    if (!this.active || this.paused) return;
    if (this.online) {
      // オンライン対戦は止められない（メニューだけ出す。曲は流れ続ける）
      this.onPauseOpen();
      this.root.querySelector('#pauseMenu')?.classList.remove('hidden');
      // メニューの間は、アプリ（Expo Go）が指を横取りしないようにする（スライダーなどを触れるように）
      postNative({ type: 'play', active: false });
      this.nativeGeo = '';
      this.nativeOn = false;
      postNative({ type: 'hitgeo', on: false });
      return;
    }
    this.paused = true;
    this.stopVideo();
    this.pausedAt = this.audio.now();
    this.timeFloor = this.time();
    cancelAnimationFrame(this.raf);
    this.audio.stop();
    // メニューの間は、アプリ（Expo Go）が指を横取りしないようにする（スライダー・数字の欄・スイッチを触れるように）
    postNative({ type: 'play', active: false });
    this.nativeGeo = '';
    this.nativeOn = false;
    postNative({ type: 'hitgeo', on: false });
    this.onPauseOpen();
    this.paintPauseMode();
    this.root.querySelector('#pauseMenu')?.classList.remove('hidden');
  }

  /** 止めた所から続ける */
  async resume() {
    if (this.online) {
      this.hidePause();
      return;
    }
    if (!this.active || !this.paused || !this.cur) return;
    this.hidePause();
    const at = this.pausedAt;
    await this.audio.startAt(at, 1);
    for (const t of this.cur.clicks) if (t > at) this.audio.scheduleTick(t);
    // 止めたときに予約して鳴らなかった打音を、もう一度予約し直す
    this.soundIdx = this.autoEvents.findIndex((e) => e.t >= at);
    if (this.soundIdx < 0) this.soundIdx = this.autoEvents.length;
    for (const c of this.compare) {
      c.sidx = c.ev.findIndex((e) => e.t >= at);
      if (c.sidx < 0) c.sidx = c.ev.length;
    }
    // ポーズ中にオートへ切り替えたときは、止めた所から自動で叩く（それより前は叩かない）
    this.autoIdx = this.soundIdx;
    this.runLoop();
  }

  private hidePause() {
    const wasOpen = !this.root.querySelector('#pauseMenu')?.classList.contains('hidden');
    this.paused = false;
    this.root.querySelector('#pauseMenu')?.classList.add('hidden');
    // 続けるときは、またアプリが指を受け取る
    if (wasOpen && this.active) postNative({ type: 'play', active: true });
  }

  /** 描画の重さの記録（結果画面の診断用） */
  perf = { frames: 0, work: 0, workMax: 0, gapMax: 0, slow: 0, last: 0 };

  /** オートで叩く予定（時刻順）。音はこの時刻に予約して鳴らす */
  private autoEvents: AutoEvent[] = [];
  /** 合作の見比べテストプレイ: いっしょに流すほかのレーン（オートで叩く。打音は左右に分ける） */
  private compare: { o: Opponent; ev: AutoEvent[]; sidx: number; nidx: number; pan: number }[] = [];
  /** 見比べのときの、自分のレーンの打音の左右 */
  private ownPan = 0;

  /** 見比べのレーンを決める（次の start から。null で外す） */
  setCompare(list: { name: string; course: Course; pan: number }[] | null, ownPan = 0) {
    this.ownPan = list?.length ? ownPan : 0;
    this.compare = (list ?? []).slice(0, 3).map((c, k) => ({
      o: {
        id: `cmp${k}`, name: c.name, tag: '見比べ（オート）', score: 0, combo: 0, gauge: 0, good: 0, ok: 0, bad: 0, marks: new Uint8Array(c.course.notes.length), fx: null, status: '' as const,
        course: c.course.name, lane: { game: new Game(c.course.notes), course: c.course, vis: [], bars: [] },
      },
      ev: buildAutoEvents(c.course.notes), sidx: 0, nidx: 0, pan: c.pan,
    }));
  }

  /** 見比べのレーンをオートで進める（音を予約し、叩いた印を付ける） */
  private stepCompare(now: number) {
    for (const c of this.compare) {
      while (c.sidx < c.ev.length && c.ev[c.sidx].t <= now + 0.3) {
        const e = c.ev[c.sidx++];
        if (!this.hitOn || e.t < now - 0.05) continue;
        this.audio.scheduleHit(e.kind, e.t, c.pan);
        if (e.pop) this.audio.scheduleHit('balloon', e.t, c.pan);
      }
      const notes = c.o.lane!.course.notes;
      while (c.nidx < notes.length && notes[c.nidx].time <= now) {
        const i = c.nidx++;
        const n = notes[i];
        if (n.type === 'roll' || n.type === 'bigRoll' || n.type === 'balloon') continue;
        c.o.marks[i] = 1;
        c.o.good++;
        c.o.combo++;
        c.o.score += 1000;
        c.o.gauge = Math.min(100, c.o.gauge + 100 / Math.max(1, notes.length) * 1.4);
        c.o.fx = { j: 1, t: performance.now(), i };
      }
    }
  }

  /** 見比べのレーンを、from 秒の位置から始める */
  private resetCompare(from: number) {
    for (const c of this.compare) {
      c.sidx = c.ev.findIndex((e) => e.t >= from);
      if (c.sidx < 0) c.sidx = c.ev.length;
      c.nidx = 0;
      c.o.marks.fill(0);
      c.o.good = c.o.ok = c.o.bad = c.o.combo = c.o.score = 0;
      c.o.gauge = 0;
      c.o.fx = null;
      // 始める位置より前は叩いたことにする
      this.stepCompareMarks(c, from);
    }
  }

  private stepCompareMarks(c: PlayMode['compare'][number], until: number) {
    const notes = c.o.lane!.course.notes;
    while (c.nidx < notes.length && notes[c.nidx].time < until) {
      const i = c.nidx++;
      if (notes[i].type === 'roll' || notes[i].type === 'bigRoll' || notes[i].type === 'balloon') continue;
      c.o.marks[i] = 1;
      c.o.good++;
      c.o.combo++;
      c.o.score += 1000;
    }
  }
  private autoIdx = 0;
  private soundIdx = 0;
  private autoSide: 'L' | 'R' = 'L';

  /** これから 0.3 秒以内に鳴る打音を、音符の時刻ちょうどに鳴るよう予約する（叩いた処理の遅れで音がずれない） */
  private scheduleSounds(now: number) {
    const ev = this.autoEvents;
    const on = this.hitOn;
    const g = this.game;
    while (this.soundIdx < ev.length && ev[this.soundIdx].t <= now + 0.3) {
      const e = ev[this.soundIdx++];
      if (!on || e.t < now - 0.05) continue;
      if (e.note && g && !g.active(e.note)) continue;
      this.audio.scheduleHit(e.kind, e.t, this.ownPan);
      if (e.pop) this.audio.scheduleHit('balloon', e.t, this.ownPan);
    }
  }

  /** 予定の時刻になった打撃を判定に渡す（音は scheduleSounds で予約済み） */
  private autoPlay(game: Game, now: number) {
    const ev = this.autoEvents;
    while (this.autoIdx < ev.length && ev[this.autoIdx].t <= now) {
      const e = ev[this.autoIdx++];
      game.update(e.t);
      if (e.note && !game.active(e.note)) continue;
      this.autoSide = this.autoSide === 'L' ? 'R' : 'L';
      this.renderer.pushHit(e.kind, this.autoSide);
      this.pushTap(e.kind, this.autoSide, e.t);
      game.hit(e.kind, e.t);
    }
  }

  finish() {
    if (!this.active) return;
    this.stopVideo();
    this.hidePause();
    this.active = false;
    postNative({ type: 'play', active: false });
    this.nativeGeo = '';
    this.nativeOn = false;
    postNative({ type: 'hitgeo', on: false });
    cancelAnimationFrame(this.raf);
    this.audio.stop();
    const g = this.game;
    if (!g) return;
    if (this.online) {
      const o = this.online;
      if (!o.spectate) this.sendOnline(g, true);
      this.online = null;
      this.renderer.spectate = false;
      this.renderer.setOpponents([]);
      this.leaveScreen();
      const s = g.stats;
      // 自分で叩いて最後まで遊んだときは、王冠も渡す（記録に残す）
      const fc = s.bad === 0 && g.totalHitNotes > 0;
      const crown = !o.spectate && !this.auto ? (fc && s.ok === 0 ? 'allgood' : fc ? 'fc' : s.gauge >= CLEAR_LINE ? 'clear' : 'fail') as Crown : undefined;
      o.onFinish({ score: s.score, good: s.good, ok: s.ok, bad: s.bad, maxCombo: s.maxCombo, rolls: s.rolls, crown });
      return;
    }
    if (this.calibrating) {
      this.showCalibration(g);
      return;
    }
    const s = g.stats;
    const total = g.totalHitNotes || 1;
    const acc = ((s.good + s.ok * 0.5) / total) * 100;
    // スコア・良可不可などは結果のカードに出す。ここ（くわしい記録）には調べるための情報だけ
    const rows: [string, string][] = [];
    // 叩いたタイミングのずれ（オートのときは出さない）。
    // 判定幅の外だった打撃も含めて中央値を取るので、端末の音の遅れが 114ms より大きくても調整できる
    const calib = this.result.querySelector<HTMLElement>('.calib')!;
    calib.classList.add('hidden');
    this.paintTimingBar(this.auto ? [] : [...g.deltas, ...g.outside]);
    if (!this.auto) {
      const T = g.taps;
      const all = [...g.deltas, ...g.outside].sort((a, b) => a - b);
      rows.push(['叩いた回数', `${T.total}（判定 ${T.judged}・連打 ${T.roll + T.big}）`]);
      if (T.none > 0) {
        const out = g.outside;
        const outMean = out.length ? Math.round((out.reduce((a, b) => a + b, 0) / out.length) * 1000) : 0;
        const parts = [];
        if (out.length) parts.push(`判定幅の外 ${out.length}（平均 ${outMean > 0 ? '+' : ''}${outMean}ms）`);
        if (T.wrongColor) parts.push(`色違い ${T.wrongColor}`);
        const rest = T.none - out.length - T.wrongColor;
        if (rest > 0) parts.push(`近くに音符なし ${rest}`);
        rows.push(['判定されなかった', `${T.none}：${parts.join('・')}`]);
      }
      if (all.length >= 8) {
        const med = all[Math.floor(all.length / 2)];
        const mean = g.deltas.length ? g.deltas.reduce((a, b) => a + b, 0) / g.deltas.length : med;
        const sd = g.deltas.length
          ? Math.sqrt(g.deltas.reduce((a, b) => a + (b - mean) ** 2, 0) / g.deltas.length)
          : 0;
        const ms = Math.round(med * 1000);
        rows.push(['ずれ', `${ms > 0 ? '+' : ''}${ms}ms ${Math.abs(ms) <= 5 ? 'ちょうど' : ms > 0 ? '遅め' : '早め'}`]);
        if (g.deltas.length) rows.push(['ばらつき', `±${Math.round(sd * 1000)}ms`]);
        this.suggested = Math.round(this.settings.offset + med * 1000);
        if (Math.abs(ms) > 5) {
          calib.classList.remove('hidden');
          calib.querySelector('button')!.textContent = `判定調整 ${this.settings.offset} → ${this.suggested}ms`;
        }
      }
    }
    // 見逃しの内訳（その音符の前後 114ms に何が起きていたか）
    if (!this.auto) {
      const taps = g.log.filter((x) => x.e === 'tap') as Extract<typeof g.log[number], { e: 'tap' }>[];
      const misses = g.log.filter((x) => x.e === 'miss') as Extract<typeof g.log[number], { e: 'miss' }>[];
      if (misses.length) {
        let wrong = 0;
        let stolen = 0;
        let none = 0;
        const rings: number[] = [];
        for (const m of misses) {
          const isDonNote = m.type === 'don' || m.type === 'bigDon';
          const near = taps.filter((t) => Math.abs(t.t - m.t) <= WINDOW.bad);
          const other = near.find((t) => (t.kind === 'don') !== isDonNote);
          const same = near.find((t) => (t.kind === 'don') === isDonNote);
          if (other) {
            wrong++;
            if (other.ring !== undefined) rings.push(other.ring);
          } else if (same) stolen++;
          else none++;
        }
        const parts = [];
        if (wrong) {
          const avg = rings.length ? `、ドンの帯の端からの位置 平均 ${(rings.reduce((a, b) => a + b, 0) / rings.length).toFixed(2)}` : '';
          parts.push(`色違いで叩いた ${wrong}${avg}`);
        }
        if (stolen) parts.push(`同じ色で叩いたが別の音符に使われた ${stolen}`);
        if (none) parts.push(`近くで叩いていない ${none}`);
        rows.push(['見逃し', `${misses.length}：${parts.join('・')}`]);
      }
    }
    // 不具合を調べるための情報
    const c = this.audio.clockInfo();
    rows.push([
      '音の遅れ',
      `${c.latencyMs}ms（${c.mode === 'outputTimestamp' ? '再生位置から' : '端末の申告値'}、申告 ${c.outputLatencyMs}/${c.baseLatencyMs}ms）`,
    ]);
    const S = touchStats;
    if (S.starts + S.recovered + S.pointers + S.native > 0) {
      rows.push([
        'タッチ',
        `${isNativeHost() ? `アプリ方式 ${S.native}・` : ''}${this.settings.pointerInput ? 'ポインター方式' : 'タッチ方式'}／touchstart ${S.starts}・pointerdown ${S.pointers}・補った ${S.recovered}・瞬間移動 ${S.jumps}・指置き ${S.rests}・取り消し ${S.cancels}/${S.pointerCancels}・同時に触れた指 最大 ${S.maxFingers}本`,
      ]);
    }
    const P = this.perf;
    if (P.frames) {
      rows.push([
        '描画',
        `1コマ平均 ${(P.work / P.frames).toFixed(1)}ms・最大 ${P.workMax.toFixed(0)}ms／コマ落ち ${P.slow}回（最長 ${P.gapMax.toFixed(0)}ms）`,
      ]);
    }
    rows.push(['判定調整', `${this.settings.offset}ms`]);
    rows.push(['バージョン', BUILD_ID.slice(0, 7)]);
    // 叩いた位置から、ドンの帯のちょうどいい幅を提案する
    const cur = this.settings.donWidth ?? 0.6;
    const sug = this.auto ? null : suggestDonWidth(zoneSamples(g.log, cur), cur);
    this.suggestedDonWidth = sug ? sug.width : null;
    const hint = this.result.querySelector<HTMLElement>('.edgehint');
    if (hint) {
      hint.classList.toggle('hidden', !sug);
      if (sug) {
        hint.querySelector('button')!.textContent = `ドンの幅 ${Math.round(cur * 100)} → ${Math.round(sug.width * 100)}%`;
      }
    }
    this.result.querySelector('dl')!.innerHTML = rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');
    if (this.tndeResult() && this.showTndeResult(g, acc)) return;
    this.showResultCard(g, acc);
  }

  /** TNDE スキンのリザルト画面（絵が読み込めていなければ false: いつもの結果を出す） */
  private showTndeResult(g: Game, acc: number) {
    const sk = this.tnde!;
    if (!sk.pic('res/Panel3') || !sk.pic('res/Bg0')) return false;
    const s = g.stats;
    const info = this.cur?.info ?? { title: '', course: '', level: 0 };
    const fc = s.bad === 0 && g.totalHitNotes > 0;
    const allGood = fc && s.ok === 0;
    const rec = this.showResultCard(g, acc, undefined, false);
    const pf = this.settings.profile;
    const COURSE: Record<string, number> = { Easy: 0, Normal: 1, Hard: 2, Oni: 3, Edit: 4 };
    this.audio.stop();
    // 曲: 始まりの音 → くり返しの曲
    const intro = this.audio.playUi('tnde:resIn');
    this.resBgmTimer = window.setTimeout(() => { this.resBgm = this.audio.playUi('tnde:resBgm', true); }, (intro?.duration ?? 0) * 1000);
    const back = document.getElementById('back');
    this.overlay.showResult(
      sk,
      {
        title: info.title,
        stage: info.stage ?? 1,
        course: COURSE[info.course] ?? 3,
        score: s.score,
        good: s.good,
        ok: s.ok,
        bad: s.bad,
        rolls: s.rolls,
        maxCombo: s.maxCombo,
        gauge: Math.max(0, Math.min(100, s.gauge)),
        clearLine: CLEAR_LINE,
        crown: allGood ? 'dfc' : fc ? 'fc' : s.gauge >= CLEAR_LINE ? 'clear' : 'none',
        best: rec?.best ? Math.max(0, rec.diff ?? 0) : null,
        plate: { name: pf?.name || 'プレイヤー', title: pf?.title ?? '', profile: pf ? { ...pf } : undefined },
        mods: this.renderer.mods,
      },
      (n) => this.audio.playUi(`tnde:${n}`),
      [
        ['もう一度', () => { this.closeTnde(); document.getElementById('retry')?.click(); }],
        // （リザルトの絵は、戻る先の画面が出るまで残す。曲えらびへ戻るときに後ろのエディタが一瞬見えないように）
        [back?.textContent || 'エディタへ', () => { back?.click(); }],
      ],
      {
        acc: this.auto ? undefined : `${acc.toFixed(2)}%`,
        tim: this.auto ? null : timingSpan([...g.deltas, ...g.outside]),
        don: this.suggestedDonWidth == null ? null : {
          label: document.getElementById('growFace')?.textContent ?? '',
          act: () => document.getElementById('growFace')?.click(),
        },
      },
    );
    // リザルトの間は、プレイの絵（どんちゃん・背景など）を手放す（リザルトの絵と合わせるとメモリが足りなくなる）。
    // もう一度遊ぶときは、読み込み画面の間に読み直す
    sk.release(true);
    return true;
  }

  /**
   * タイミングのバー。0 を中心に、遅れ（+）は左の赤・早い（−）は右の水色。
   * 外れ値を除いた一番遅い所から一番早い所までを光らせ、平均を線で出す。測れた打撃が少ないときは出さない
   */
  private paintTimingBar(raw: number[]) {
    const box = this.result.querySelector<HTMLElement>('.res-tim')!;
    const v = raw.filter((d) => Math.abs(d) < 0.3).sort((a, b) => a - b);
    box.classList.toggle('hidden', v.length < 8);
    if (v.length < 8) return;
    const q = (p: number) => v[Math.round(p * (v.length - 1))];
    const q1 = q(0.25);
    const q3 = q(0.75);
    const iqr = q3 - q1;
    const ok = v.filter((d) => d >= q1 - 1.5 * iqr && d <= q3 + 1.5 * iqr);
    const early = ok[0];
    const late = ok[ok.length - 1];
    const mean = ok.reduce((a, b) => a + b, 0) / ok.length;
    const range = Math.max(0.03, Math.max(Math.abs(early), Math.abs(late)) * 1.25);
    const x = (d: number) => 50 - (d / range) * 50;
    const L = x(late);
    const E = x(early);
    const bar = box.querySelector<HTMLElement>('.res-tbar')!;
    const seg = (cls: string, a: number, b: number) => {
      const el = bar.querySelector<HTMLElement>(cls)!;
      el.style.display = b > a ? '' : 'none';
      el.style.left = `${a}%`;
      el.style.width = `${Math.max(0, b - a)}%`;
    };
    seg('.tb-late', L, Math.min(E, 50));
    seg('.tb-early', Math.max(L, 50), E);
    const ms = (d: number) => `${Math.abs(Math.round(d * 1000))}ms`;
    const mark = (cls: string, d: number) => {
      const el = bar.querySelector<HTMLElement>(cls)!;
      el.style.left = `${x(d)}%`;
      el.textContent = ms(d);
      el.classList.toggle('late', d > 0);
      el.classList.toggle('early', d <= 0);
      // 0 や端の文字と重なるときは出さない
      el.style.display = Math.abs(x(d) - 50) < 7 || x(d) < 13 || x(d) > 87 ? 'none' : '';
    };
    mark('.tb-a', late);
    mark('.tb-b', early);
    bar.querySelector<HTMLElement>('.tb-mean')!.style.left = `${x(mean)}%`;
    const ml = bar.querySelector<HTMLElement>('.tb-meanl')!;
    ml.style.left = `${Math.max(12, Math.min(88, x(mean)))}%`;
    ml.textContent = `平均 ${ms(mean)}`;
  }

  private fitBound = false;
  /** アトリエのリザルト: 画面に収まる 16:9 の大きさから 1 点の大きさ（--u）を決める（画面の回転・大きさが変わったときも） */
  private fitResult() {
    const fit = () => {
      const root = document.getElementById('root') ?? document.body;
      const w = root.clientWidth || window.innerWidth;
      const h = root.clientHeight || window.innerHeight;
      this.result.style.setProperty('--u', `${Math.min(w / 1280, h / 720)}px`);
    };
    fit();
    if (!this.fitBound) {
      this.fitBound = true;
      window.addEventListener('resize', () => requestAnimationFrame(fit));
    }
  }

  /** 結果のカード（スコア・良可不可・王冠など）を出して、数を数え上げる */
  private showResultCard(g: Game, acc: number, given?: ReturnType<PlayMode['onFinished']>, show = true) {
    const R = this.result;
    const s = g.stats;
    const info = this.cur?.info ?? { title: '', course: '', level: 0 };
    const cleared = s.gauge >= CLEAR_LINE;
    const fc = s.bad === 0 && g.totalHitNotes > 0;
    const allGood = fc && s.ok === 0;
    const rank = allGood ? 'allgood' : fc ? 'fc' : cleared ? 'clear' : 'fail';
    const COURSE: Record<string, [string, string]> = {
      Easy: ['かんたん', 'var(--c-easy)'], Normal: ['ふつう', 'var(--c-normal)'], Hard: ['むずかしい', 'var(--c-hard)'], Oni: ['おに', 'var(--c-oni)'], Edit: ['おに（裏）', 'var(--c-edit)'],
    };
    const [cl, cc] = COURSE[info.course] ?? [info.course, 'var(--btn)'];
    R.classList.remove('res-calib', 'go', 'counting', 'r-best', 'r-allgood', 'r-fc', 'r-clear', 'r-fail');
    R.classList.add(`r-${rank}`);
    // 自己ベストを更新したときだけ印を出す（はじめて遊んだときは出さない）
    const rec = given !== undefined ? given : this.auto ? null : this.onFinished({ score: s.score, crown: rank });
    if (rec?.best) R.classList.add('r-best');
    // 記録: 自己ベストとの差（はじめてのときは出さない）・精度（オートでは出さない）・プレイ回数
    R.querySelector('.res-rec')!.classList.remove('hidden');
    R.querySelector('.rr-acc')!.classList.toggle('hidden', this.auto);
    R.querySelector('.res-acc2')!.textContent = `${acc.toFixed(2)}%`;
    R.querySelector('.rr-plays')!.classList.toggle('hidden', !rec);
    R.querySelector('.rr-diff')!.classList.toggle('hidden', !rec || rec.diff === null);
    if (rec) {
      const d = R.querySelector<HTMLElement>('.res-diff')!;
      if (rec.diff !== null) {
        d.textContent = `${rec.diff >= 0 ? '+' : '−'}${Math.abs(rec.diff).toLocaleString()}`;
        d.classList.toggle('up', rec.diff > 0);
        d.classList.toggle('down', rec.diff < 0);
      }
      R.querySelector('.res-plays')!.textContent = String(rec.plays);
    }
    R.querySelector('.res-title')!.textContent = info.title;
    const badge = R.querySelector<HTMLElement>('.res-course')!;
    if (document.body.classList.contains('at')) {
      // アトリエ: 難易度の名前・10 の目盛り・レベルの数
      const nm = document.createElement('b');
      nm.textContent = cl;
      const meter = document.createElement('i');
      for (let k = 0; k < 10; k++) meter.appendChild(document.createElement('s')).classList.toggle('on', k < info.level);
      const lv = document.createElement('em');
      lv.textContent = String(info.level);
      badge.replaceChildren(nm, meter, lv);
    } else badge.textContent = `${cl} ★${info.level}`;
    badge.style.setProperty('--cc', cc);
    R.querySelector('.res-stage')!.textContent = `${info.stage ?? 1} 曲目`;
    this.fitResult();
    drawModRow(R.querySelector<HTMLCanvasElement>('.res-mods')!, this.renderer.mods);
    const pf = this.settings.profile;
    R.querySelector('.res-plate')!.innerHTML = plateHtml(pf?.name || 'プレイヤー', pf?.title ?? '', pf);
    // スコアのランク（50 万点から 7 段階）
    const sr = [500000, 600000, 700000, 800000, 900000, 950000, 1000000].filter((v) => s.score >= v).length;
    const srEl = R.querySelector<HTMLElement>('.res-srank')!;
    srEl.classList.toggle('hidden', sr === 0);
    srEl.querySelector('b')!.textContent = ['', 'E', 'D', 'C', 'B', 'A', 'S', 'SS'][sr];
    // ゲージ: プレイ中と同じく、クリアまでは青・クリアからは黄色（満タンは虹色）
    const gv = Math.max(0, Math.min(100, s.gauge));
    const gi = R.querySelector<HTMLElement>('.res-gauge i')!;
    gi.style.width = `${gv}%`;
    gi.style.backgroundSize = gv > 0 ? `${10000 / gv}% 100%` : '';
    gi.classList.toggle('full', gv >= 100);
    const ge = R.querySelector<HTMLElement>('.res-gauge');
    ge?.style.setProperty('--cl', `${CLEAR_LINE}%`);
    R.querySelector<HTMLElement>('.res-gauge em')!.style.left = `${CLEAR_LINE}%`;
    R.querySelector('.res-acc')!.textContent = `精度 ${acc.toFixed(2)}%`;
    R.querySelector('.res-rank')!.textContent = { allgood: '全良', fc: 'フルコンボ', clear: 'クリア', fail: '' }[rank];
    const targets: [HTMLElement, number][] = [[R.querySelector<HTMLElement>('#resScore')!, s.score]];
    for (const k of ['good', 'ok', 'bad', 'rolls', 'maxCombo'] as const) targets.push([R.querySelector<HTMLElement>(`[data-c="${k}"]`)!, s[k]]);
    for (const [el] of targets) setNum(el, '0');
    if (!show) return rec;
    R.classList.remove('hidden');
    this.audio.playUi('result');
    // 数え上げ（0.35 秒後から 0.8 秒かけて）→ 背景が明るくなり、王冠と吹き出しが出る（CSS）
    const t0 = performance.now() + 350;
    const step = () => {
      if (R.classList.contains('hidden')) return;
      const k = Math.max(0, Math.min(1, (performance.now() - t0) / 800));
      if (k > 0) R.classList.add('counting');
      const e = 1 - (1 - k) * (1 - k);
      for (const [el, v] of targets) setNum(el, String(Math.round(v * e)));
      if (k < 1) requestAnimationFrame(step);
      else R.classList.add('go');
    };
    requestAnimationFrame(step);
    return rec;
  }

  /** 結果画面で提案する判定調整の値（ms） */
  suggested = 0;

  /** 結果画面で提案するドンの帯の幅（提案がなければ null） */
  suggestedDonWidth: number | null = null;



  private showCalibration(g: Game) {
    const all = [...g.deltas, ...g.outside].filter((d) => Math.abs(d) < 0.3).sort((a, b) => a - b);
    const calib = this.result.querySelector<HTMLElement>('.calib')!;
    // 判定調整のボタンはタイミングの欄の中にあるので、欄は出しておく（バーなどは CSS で隠れる）
    this.result.querySelector('.res-tim')!.classList.remove('hidden');
    const rows: [string, string][] = [['叩いた回数', `${g.taps.total}`], ['測れた数', `${all.length}`]];
    if (all.length >= 8) {
      // 外れ値に強いよう、中央付近の半分の平均を使う
      const q = all.slice(Math.floor(all.length / 4), Math.ceil((all.length * 3) / 4));
      const mid = q.reduce((a, b) => a + b, 0) / q.length;
      const sd = Math.sqrt(all.reduce((a, b) => a + (b - mid) ** 2, 0) / all.length);
      const ms = Math.round(mid * 1000);
      rows.push(['ずれ', `${ms > 0 ? '+' : ''}${ms}ms ${Math.abs(ms) <= 5 ? 'ちょうど' : ms > 0 ? '遅め' : '早め'}`]);
      rows.push(['ばらつき', `±${Math.round(sd * 1000)}ms`]);
      this.suggested = Math.round(this.settings.offset + mid * 1000);
      calib.classList.remove('hidden');
      calib.querySelector('button')!.textContent = `判定調整 ${this.settings.offset} → ${this.suggested}ms`;
    } else {
      rows.push(['結果', '測定不足']);
      calib.classList.add('hidden');
    }
    const c = this.audio.clockInfo();
    rows.push(['音の遅れ', `${c.latencyMs}ms`]);
    this.result.classList.remove('go', 'counting', 'r-best', 'r-allgood', 'r-fc', 'r-clear', 'r-fail');
    this.result.classList.add('res-calib');
    this.result.querySelector('.res-title')!.textContent = 'タイミング調整';
    this.result.querySelector('dl')!.innerHTML = rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');
    this.result.classList.remove('hidden');
  }

  /** 結果を出さずに止める（途中でやめた） */
  private stopQuietly() {
    this.stopVideo();
    this.hidePause();
    this.active = false;
    postNative({ type: 'play', active: false });
    this.nativeGeo = '';
    this.nativeOn = false;
    postNative({ type: 'hitgeo', on: false });
    cancelAnimationFrame(this.raf);
    this.audio.stop();
  }

  /** 「もう一度」で同じモードをやり直す */
  get lastWasCalibration() {
    return this.calibrating;
  }

  /** keepScreen: 読み込み・リザルトの画面は残す（次の画面が出てから closeTnde で消す） */
  close(keepScreen = false) {
    // 途中でやめたときは結果も記録も出さずに止める（最後まで遊んだときは finish 済み）
    if (this.active && !this.online) this.stopQuietly();
    else this.finish();
    this.root.classList.add('hidden');
    document.body.classList.remove('playing');
    this.result.classList.add('hidden');
    if (!keepScreen) this.closeTnde();
    // プレイの絵（曲ごとの背景など）を手放す。選曲画面の絵と合わせてメモリが足りなくならないように
    this.tnde?.release();
    this.onExit();
  }
}


/** 数え上げる数。アトリエでは数字を 1 字ずつ同じ幅の箱に入れる（1 だけ細いので、数が変わるたびに字がずれてちらつかないように） */
function setNum(el: HTMLElement, s: string) {
  if (!document.body.classList.contains('at')) { el.textContent = s; return; }
  el.replaceChildren(...[...s].map((ch) => {
    if (!/[0-9]/.test(ch)) return document.createTextNode(ch);
    const i = document.createElement('i');
    i.textContent = ch;
    return i;
  }));
}

/** タイミングのバー（TNDE のリザルト）: 外れ値を除いた遅れ・早い所と平均を 0〜100%（50 がちょうど）で。少ないときは null */
function timingSpan(raw: number[]) {
  const v = raw.filter((d) => Math.abs(d) < 0.3).sort((a, b) => a - b);
  if (v.length < 8) return null;
  const q = (p: number) => v[Math.round(p * (v.length - 1))];
  const q1 = q(0.25), q3 = q(0.75), iqr = q3 - q1;
  const ok = v.filter((d) => d >= q1 - 1.5 * iqr && d <= q3 + 1.5 * iqr);
  const early = ok[0], late = ok[ok.length - 1];
  const mean = ok.reduce((a, b) => a + b, 0) / ok.length;
  const range = Math.max(0.03, Math.max(Math.abs(early), Math.abs(late)) * 1.25);
  const x = (d: number) => 50 - (d / range) * 50;
  const L = x(late), E = x(early);
  return {
    late: L < Math.min(E, 50) ? [L, Math.min(E, 50)] as [number, number] : null,
    early: Math.max(L, 50) < E ? [Math.max(L, 50), E] as [number, number] : null,
    mean: x(mean),
  };
}
