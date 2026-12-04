import { setUiSound } from './ui/curtain';
import { audioKey, loadDrums, saveDrums } from './audio/drumCache';
import { mountGridBg } from './ui/gridBg';
import { OnlineScreen } from './online/online';
import { loadBest, saveBest } from './home/home';
import { canNativeSave, nativeAppVersion, nativeSave, onNativeSaveError } from './io/nativeSave';
import './style.css';
import { AudioEngine, type HitSound } from './audio/audio';
import { beatTicks, branchPath, COURSE_NAMES, contentEnd, FORCE_COND, forcedOf, measureAt, measures, preMeasureOf, newChart, parseScroll, type BranchNo, type EBranch, scrollText, sortCourse, toPlayable, TPB, type EChart, type ECourse, type EEvent, type ENote } from './chart/model';
import { parseTJA } from './chart/tja';
import { tjaText } from './chart/tjaPatch';
import { tjaGutterHtml, tjaLinesHtml, tjaMarks } from './editor/tjaHighlight';
import type { Course, Note } from './chart/types';
import { Renderer } from './render/renderer';
import { loadTndeNotes } from './render/tndeNotes';
import { DEFAULT_PROFILE, type PlateStyle } from './render/tnde';
import { serverBase } from './online/net';
import { Game } from './engine/game';
import { DEMO_TJA } from './demo';
import { buildAutoEvents, type AutoEvent } from './play/auto';
import { bindTimeline, bindValueBoxes, drawPlayhead, drawRuler, inlineInput, PLAYHEAD, valueBoxHtml, type ValueBox } from './ui/daw';
import { addFadeIn, addFadeOut, arrangeLength, arrangeStart, bringToTop, clipAt, clipEnd, envAt, mapTime, MIN_LEN, refShift, renderClips, renderSize, snapTo, sortEnv, splitClip, trimEnd, trimStart, type Clip, type EnvPoint } from './audio/arrange';
import type { BeatAI } from './audio/beatThis';
import { analyzeTempo, computeMeters, planBars, planBeatTimes, planTimeAt, tempoPlan, type Meter, type TempoOptions, type TempoPlan, type TempoResult } from './audio/tempo';
import { meterAt as meterAtTick, moveBoundary, nudge, removeSection, sectionAtTime, sections as editSections, setBpm, setEnd, setMeter, setStart, shiftDownbeat, splitAt, tickAtTime } from './editor/tempoEdit';
import { applyGrad, gradValid, type Grad } from './editor/grad';
import { applySim, tileClip } from './editor/gimmick';
import { applyStrobe, strobeInfo, strobeN, strobeValid, type StrobeOpts } from './editor/strobe';
import { FrameCap } from './play/frameCap';
import { writeCourseBody } from './chart/tjaWrite';

import { DIVISORS, Editor, type Tool } from './editor/editor';
import { BRANCH_COLOR, BRANCH_NAME, EditorView, eventText, EVENT_COLOR, type EventItem, type EventShow, type GhostRow } from './editor/view';
import { isVideoName, loadFiles, type AudioFile } from './io/load';
import { encodeSJIS } from './chart/sjis';
import { analyzeCourse, simulateRolls } from './chart/analyze';
import { drawChartImage } from './chart/chartImage';
import { mountTimeline } from './ui/infoTimeline';
import { bufferChannels, isOgg, oggName, pcmToOgg } from './audio/toOgg';
import { oggDuration } from './audio/duration';
import { boostWithLimiter, oggSampleRate } from './audio/loudness';
import { loadAudio, loadChart } from './io/storage';
import { addFolder, listFolderColors, listSongs, loadSongAudio, loadSongData, loadSongVideo, newId, repairLibrary, saveSong, setFolderColors, saveSongJacket, saveSongVideo, loadSongJacket, saveSongBgImage, loadSongBgImage, setCurrentId, setVideoOffset } from './io/library';
import { Home, folderColor } from './home/home';
import type { PlayInfo } from './play/broadcast';
import { isZipBlob, readZip, readZipIndex, writeZip } from './io/zip';
import { BACKUP_MANIFEST, exportBackup, importBackup } from './io/backup';
import { isNativeHost, PlayMode } from './play/playmode';
import { fitRoot, localPoint, pixelRatio, typing } from './orient';
import { BUILD_DATE, BUILD_NUM, startAutoUpdate } from './update';
import { Collab, collabProjects, sharedMap } from './collab/controller';
import { CollabLobby } from './collab/lobby';
import { forgetJoined } from './collab/session';
import type { RoomSettings } from './collab/protocol';

fitRoot();

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

// ---------- 設定 ----------

/** iPhone / iPad か */
const IS_IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
/** Expo Go で開くリンク（EAS Update で配信。.github/workflows/expo-update.yml） */
const EXPO_LINK = 'exp://u.expo.dev/66852881-5978-446f-9869-8169b13ab3c3?runtime-version=exposdk:58.0.0&channel-name=main';

/** 太鼓の大きさ 100% のときの、面の横幅（画面の幅に対する割合） */
const DRUM_BASE = 0.605;

/** プロフィールの初期値（id = 登録した ID、key = その ID を持っている印。サーバーに見せる合言葉） */
const DEFAULT_PROFILE_FULL = { ...DEFAULT_PROFILE, id: '', key: '', name: 'プレイヤー', title: 'TJAtelier テストプレイ' };
const settings = {
  /** 前の版の「1 拍を何分割」（読み込みの引き継ぎ用） */
  divisor: 0,
  /** グリッド: 1 小節（4/4、全音符）を何分割するか */
  grid: 0,
  zoom: 220,
  /** 拡大率を自分で変えたか（変えるまではプレイ画面と同じ間隔） */
  zoomSet: false,
  rate: 1,
  speed: 1,
  offset: 0,
  hitSound: true,
  /** 打音: on = いつも鳴らす、playOff = プレイのときだけ鳴らさない、off = 鳴らさない */
  hitMode: 'on' as 'on' | 'playOff' | 'off',
  metronome: false,
  auto: false,
  doron: false,
  mirror: false,
  random: 'off' as 'off' | 'kimagure' | 'detarame',
  showTiming: false,
  pointerInput: false,
  // iPhone / iPad の Safari は両手交互の速い連打でタッチを落とすので、既定で指置きを使う（Expo Go の中では使わない）
  restZone: IS_IOS,
  passiveTouch: false,
  pauseButton: true,
  /** 動画用の画面 */
  broadcast: false,
  /** プレイ中に左上へ FPS を出す */
  showFps: false,
  /** フレームレートを 60 にする（無制限なら画面の更新ごとに描く） */
  fps60: false,
  /** プレイ中にコマが落ちるときは、絵の細かさを自動で下げる */
  autoRes: true,
  /** プレイ画面の絵: いつもの / TNDE スキン */
  skin: 'std' as 'std' | 'tnde',
  /** タッチ用の太鼓を半透明で表示する（隠しても叩ける） */
  padVisible: true,
  /** 譜面情報: 連打・風船のシミュレーションの秒速（打/秒） */
  rollRate: 30,
  /** タッチ用の中央のドンの帯の幅 */
  donWidth: 0.6,
  /** タッチ用の太鼓の大きさ（%、75〜125）。100% の面の横幅は画面の幅の DRUM_BASE。donWidth はここから決まる */
  drumSize: 0,
  /** TJA のテキストを太字で表示する */
  tjaBold: false,
  /** 音量の比率（自動で揃えた後に掛ける）。音源 : 打音 : メトロノーム */
  volMusic: 1,
  volHit: 0.8,
  volMetro: 1.2,
  /** 画面の音（タップ・フォルダ・結果・曲名） */
  volUi: 1,
  /** 背景の動画: 全面・下だけ・出さない */
  videoMode: 'full' as 'full' | 'both' | 'bottom' | 'off',
  /** 譜面分岐: 自動・普通・玄人・達人に固定 */
  branch: 'auto' as 'auto' | 'N' | 'E' | 'M',
  /** エディタ: 譜面分岐のほかの分岐も下に並べる */
  brStack: false,
  /** 背景の動画の明るさ（0.1〜1） */
  videoDim: 0.5,
  /** 下に出す動画（下・全面+下）の明るさ */
  videoDimBottom: 0.5,
  /** 下に出す動画の縁取りの色 */
  videoFrame: 'white' as 'white' | 'black',
  /** 拡大率の決め方の版（2 = プレイ画面と同じ間隔） */
  zoomVer: 0,
  /** レーンの下に出すイベントの種類 */
  evShow: { bpm: true, scroll: true, measure: true, gogo: true, barline: true, delay: true, jpos: true, lyric: true, section: true, levelhold: true } as EventShow,
  /** 打音の比率の初期値を 0.8 にした版 */
  hitVolVer: 0,
  /** プロフィール（ID・名前・称号・段位）。ネームプレートに出す */
  profile: { ...DEFAULT_PROFILE_FULL },
};
try {
  // 横スクロール化で拡大率の意味が変わったので v2 のキーで保存
  const saved = JSON.parse(localStorage.getItem('malody-web:settings2') ?? '{}');
  Object.assign(settings, saved);
  // 下の動画の明るさは、前の版では動画の明るさ 1 つだった
  if (saved.videoDimBottom === undefined && typeof saved.videoDim === 'number') settings.videoDimBottom = saved.videoDim;
  // 背景の動画の「上だけ」は「下だけ」にした
  if ((settings.videoMode as string) === 'top') settings.videoMode = 'bottom';
  // 前の版はプレイをオートだけにしていて、その間に保存した auto: true が残っているので一度だけ戻す
  // 打音のオンオフを 3 つの選び方にした（前の版でオフにしていたら「鳴らさない」）
  if (!localStorage.getItem('malody-web:hitMode')) {
    if (settings.hitSound === false) settings.hitMode = 'off';
    settings.hitSound = true;
    localStorage.setItem('malody-web:hitMode', '1');
  }
  // 連打の秒速の初期値を 30 に変えた（前の初期値 15 のままなら 30 に）
  if (!localStorage.getItem('malody-web:rollRate30')) {
    if (settings.rollRate === 15) settings.rollRate = 30;
    localStorage.setItem('malody-web:rollRate30', '1');
  }
  // 太鼓の大きさ（%）: 前の版の「ドンの幅」から引き継ぐ
  if (!settings.drumSize) {
    settings.drumSize = settings.donWidth === 0.6 ? 100 : Math.max(75, Math.min(125, Math.round((settings.donWidth / DRUM_BASE) * 100)));
  }
  settings.donWidth = (DRUM_BASE * settings.drumSize) / 100;
  settings.profile = { ...DEFAULT_PROFILE_FULL, ...(settings.profile ?? {}) };
  if (!localStorage.getItem('malody-web:manualPlay')) {
    settings.auto = false;
    localStorage.setItem('malody-web:manualPlay', '1');
  }
} catch { /* 使えない環境 */ }
const saveSettings = () => {
  try { localStorage.setItem('malody-web:settings2', JSON.stringify(settings)); } catch { /* 無視 */ }
};

// ---------- 本体 ----------

const audio = new AudioEngine();
const ed = new Editor();
// グリッドは 1 小節の分割数。前の版（1 拍の分割数）で保存したものは 4 倍して引き継ぐ
/** グリッドの分割数: 1 以上の整数ならどれでも（負の数・0・小数は使えない） */
const gridOk = (n: number) => Number.isSafeInteger(n) && n >= 1;
if (!settings.grid && settings.divisor) settings.grid = settings.divisor * 4;
ed.divisor = gridOk(settings.grid) ? settings.grid : 16;
const view = new EditorView($<HTMLCanvasElement>('editor'), ed);
/** 合作（リアルタイム共同編集）。開いている間は、エディタの譜面 = 開いているレーン */
const collab = new Collab({
  ed,
  view,
  toast: (m) => toast(m),
  setAudio: (f) => setAudio(f, false),
  showEditor: () => {
    clearTimeout(saveTimer);
    currentSongId = null;
    playFromHome = false;
    currentVideo = null;
    play.setVideo(null, 0);
    void refreshJacket(null);
    home.hide();
    updateHeader();
  },
  showHome: async () => { await home.show(currentSongId); },
  isPlaying: () => playing,
  startPlayback: () => startPlayback(),
  stopPlayback: () => stopPlayback(),
  updateHeader: () => updateHeader(),
  rebuildHits: () => rebuildHits(),
  saveTja: (c, name) => saveTjaOf(c, name),
  saveZip: (c) => saveZipOf(c),
  startTest: (f) => startTest(f),
  busy: (m, p) => busy(m, p),
  busyEnd: () => busyEnd(),
  // 入れなかった: 部屋をさがす画面に戻る（あいことばが違えば聞き直す。部屋が消えていたら一覧から外す）
  onDenied: (id, msg) => void (async () => {
    if (msg.includes('見つかりません')) forgetJoined(id);
    await leaveCollab();
    await home.show(currentSongId);
    await collabLobby.open({ msg, retry: msg.includes('あいことば') ? id : undefined });
  })(),
});
/** オンライン作業の部屋をさがす・作る画面 */
const collabLobby = new CollabLobby({
  toast: (m) => toast(m),
  songs: async () => (await listSongs()).map((x) => ({ id: x.id, title: x.title, subtitle: x.subtitle })),
  enter: (id, join) => void collab.open(id, join),
  create: (songId, room) => void shareSong(songId, room),
  closed: () => void home.show(currentSongId),
});
/** 合作を閉じて、エディタを空にする */
async function leaveCollab() {
  if (collab.active) collab.close(false);
  ed.load(newChart(), null, 0);
  await setAudio(null, false);
}
// 拡大率の初期値をプレイ画面と同じ音符の間隔に変えたので、前の版で自分で変えた拡大率は一度だけ初期値に戻す
// 打音を差し替えたので、打音の音量の比率を一度だけ 0.8 にする
if (!settings.hitVolVer) {
  settings.volHit = 0.8;
  settings.hitVolVer = 1;
}
if (settings.zoomVer !== 2) {
  settings.zoomSet = false;
  settings.zoomVer = 2;
}
view.playSpeed = settings.speed;
settings.evShow = Object.assign({ bpm: true, scroll: true, measure: true, gogo: true, barline: true, delay: true, jpos: true, lyric: true, section: true, levelhold: true }, settings.evShow);
view.evShow = settings.evShow;
view.onEventTap = (items) => openEvents(items);
const applyMix = () => audio.setMix({ music: settings.volMusic, hit: settings.volHit, metro: settings.volMetro, ui: settings.volUi });
/** ハイスピードを変えたら、自分で拡大率を変えていない限りエディタの間隔も合わせる */
const applyPlayZoom = () => {
  view.playSpeed = settings.speed;
  if (!settings.zoomSet) view.setZoom(view.defaultZoom);
};
// 拡大率: 自分で変えるまではプレイ画面と同じ音符の間隔（画面の高さに比例）
// 右のアイコンバーとツールも Malody の画面と同じ比率で大きさを決める（CSS の --es）
/** 上のタイムラインの配置: レーンの下の命令の段の位置（拡大率の表示をそこに出す）。#DELAY の段の数でも変わる */
let stageKey = '';
function syncStageVars() {
  const stage = $('editor').parentElement!;
  const L = view.L;
  const key = `${view.stack}|${L.ctlTop}|${L.evH}|${L.tlBottom}|${L.laneY}|${L.laneH}|${L.colW}|${L.playX}`;
  if (key === stageKey) return;
  stageKey = key;
  stage.classList.toggle('stack', view.stack);
  stage.style.setProperty('--ev-top', `${L.ctlTop}px`);
  stage.style.setProperty('--ev-h', `${L.evH}px`);
  stage.style.setProperty('--tl-h', `${L.tlBottom - L.ctlTop}px`);
  stage.style.setProperty('--lane-bot', `${L.laneY + L.laneH}px`);
  stage.style.setProperty('--col-w', `${L.colW}px`);
  stage.style.setProperty('--play-x', `${L.playX}px`);
}
const onViewResize = () => {
  document.documentElement.style.setProperty('--es', String(view.s));
  syncStageVars();
  if (!settings.zoomSet) view.setZoom(view.defaultZoom);
};
view.onResize = onViewResize;
onViewResize();
if (settings.zoomSet) view.zoom = Math.min(2400, Math.max(20, settings.zoom));
applyMix();
// 画面の音（タップ・フォルダの開け閉め・結果・曲名）
for (const n of ['tap', 'folder', 'result', 'title']) void audio.loadUi(n, `sfx/${n}.mp3`);
setUiSound((n) => audio.playUi(n));
/** タップで鳴らすもの（プレイ中の太鼓は鳴らさない。フォルダの帯はフォルダの音） */
const TAP_SEL = 'button, a[href], input, select, summary, label, [data-song], [data-h], [data-dcourse], [role="button"], .hr';
document.addEventListener('pointerdown', (e) => {
  const t = e.target as HTMLElement | null;
  if (!t || !t.closest) return;
  const play = document.getElementById('play');
  if (play && !play.classList.contains('hidden') && play.contains(t) && !t.closest('.pause-menu, #playPause')) return;
  if (t.closest('[data-fbar]') && !t.closest('.hfb-acts button')) return;
  if (!t.closest(TAP_SEL)) return;
  audio.playUi('tap');
}, true);
const play = new PlayMode($('play'), $<HTMLCanvasElement>('game'), $('result'), audio, settings);
// スキンの絵は、最初の画面が出たあとに裏で読み込み始める（最初の曲を早く始められるように）
setTimeout(() => play.preloadSkin(), 1500);
// プレイ画面などの文字（マキナス 4 Flat。もじワク研究）。canvas に描くので、起動したらすぐ読み込む。
// ページからの相対の場所で読む（GitHub Pages のサブパスでも、ローカルでも同じ）
try {
  const ff = new FontFace('Makinas 4 Flat', 'url(fonts/Makinas-4-Flat.woff)', { display: 'swap' });
  document.fonts.add(ff);
  void ff.load().catch(() => {});
} catch { /* FontFace が使えない */ }

let playable: Note[] = [];
let playing = false;
let lastTime = 0;

// ---------- トースト ----------

let toastTimer = 0;
function toast(msg: string) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.classList.remove('show'), 2600);
}

// ---------- 音源 ----------

/** 何回目の setAudio か（読み込み中に別の曲を開いたら、前の曲の音源で上書きしない） */
let audioGen = 0;
async function setAudio(file: AudioFile | null, save = true) {
  const gen = ++audioGen;
  ed.audio = file;
  try {
    await audio.loadMusic(file ? file.data.slice(0) : null);
  } catch {
    if (gen === audioGen) toast(`「${file?.name}」は再生できません`);
  }
  if (gen !== audioGen) return;
  if (save) {
    if (collab.active) void collab.audioChanged(file);
    else void persist(file);
  }
  view.setWave(...computePeaks());
  view.duration = audio.musicDuration;
  updateHeader();
}

/** 波形用に 1 秒あたり 400 個の最大振幅を作る */
function computePeaks(): [Float32Array | null, number] {
  const buf = audio.buffer;
  if (!buf) return [null, 0];
  const rate = 400;
  const n = Math.ceil(buf.duration * rate);
  const peaks = new Float32Array(n);
  const per = buf.sampleRate / rate;
  for (let ch = 0; ch < Math.min(2, buf.numberOfChannels); ch++) {
    const data = buf.getChannelData(ch);
    for (let i = 0; i < n; i++) {
      const a = Math.floor(i * per);
      const b = Math.min(data.length, Math.floor((i + 1) * per));
      let m = peaks[i];
      for (let k = a; k < b; k += 4) {
        const v = data[k] < 0 ? -data[k] : data[k];
        if (v > m) m = v;
      }
      peaks[i] = m;
    }
  }
  // 小さい曲でも見やすいように正規化
  let max = 0;
  for (const v of peaks) if (v > max) max = v;
  if (max > 0) for (let i = 0; i < n; i++) peaks[i] = Math.min(1, peaks[i] / max);
  return [peaks, rate];
}

// ---------- 再生 ----------

function endTime() {
  const contentT = ed.timing.tickToTime(contentEnd(ed.course)) + 2;
  return Math.max(contentT, audio.musicDuration);
}

let hitEvents: AutoEvent[] = [];
let hitIdx = 0;
/** 合作の見比べ: 自分のレーンの打音の左右と、いっしょに鳴らすほかのレーンの打音 */
let ownPan = 0;
let extraHits: (AutoEvent & { pan: number })[] = [];
let extraIdx = 0;
function buildExtraHits(after: number, strict: boolean) {
  const mix = collab.active ? collab.mix() : { own: 0, others: [] };
  ownPan = mix.own;
  extraHits = mix.others
    .flatMap((o) => buildAutoEvents(o.course.notes, after).filter((e) => (strict ? e.t > after : e.t >= after - 0.001)).map((e) => ({ ...e, pan: o.pan })))
    .sort((a, b) => a.t - b.t);
  extraIdx = 0;
}
let metroEvents: { t: number; strong: boolean }[] = [];
let metroIdx = 0;

async function startPlayback() {
  if (playing) return;
  const from = ed.timing.tickToTime(view.pos);
  playable = toPlayable(ed.chart, ed.course).notes;
  // 打音はプレイ画面のオートと同じ予定（音符・連打・風船）を、その時刻ちょうどに予約して鳴らす。
  // 判定枠にちょうど乗っている音符（再生を始めた位置の音符）も鳴らす
  hitEvents = buildAutoEvents(playable, from).filter((e) => e.t >= from - 0.001);
  hitIdx = 0;
  buildExtraHits(from, false);
  // メトロノーム: 拍子に合わせて 1 小節に「分子」の回数（4/4 なら 4 回、7/8 なら 8 分音符で 7 回）
  metroEvents = [];
  metroIdx = 0;
  const fromTick = view.pos;
  const endTick = ed.timing.timeToTick(endTime()) + TPB * 4;
  // 曲の頭より前の小節（1 小節目と同じ拍子）でも鳴らす
  const m0 = ed.measureOf(0);
  const lead = [];
  for (let k = Math.round(ed.minPos / m0.length); k < 0; k++) lead.push({ ...m0, start: k * m0.length });
  for (const m of [...lead, ...ed.measuresUntil(endTick)]) {
    if (m.start + m.length <= fromTick - 1) continue;
    if (m.start > endTick) break;
    const beat = beatTicks(m);
    for (let k = 0; k < m.num - 1e-9; k++) {
      const tick = m.start + Math.round(k * beat);
      if (tick < fromTick - 1) continue;
      metroEvents.push({ t: ed.timing.tickToTime(tick), strong: k === 0 });
    }
  }
  await audio.startAt(from, settings.rate);
  lastTime = from;
  playing = true;
  view.playing = true;
  hitHorizon = -Infinity;
  // 始めた位置の音符は、次の画面の書き換えを待たずにすぐ予約する（待つと間に合わず鳴らないことがある）
  scheduleAhead(from);
  view.invalidate();
}

/** 打音・メトロノームを予約し終えた時刻 */
let hitHorizon = -Infinity;
/** これから 0.3 秒以内に鳴る打音を予約する */
function scheduleAhead(t: number) {
  const until = t + 0.3 * settings.rate;
  while (hitIdx < hitEvents.length && hitEvents[hitIdx].t <= until) {
    const e = hitEvents[hitIdx++];
    if (settings.hitMode === 'off') continue;
    audio.scheduleHit(e.kind, e.t, ownPan);
    if (e.pop) audio.scheduleHit('balloon', e.t, ownPan);
  }
  while (extraIdx < extraHits.length && extraHits[extraIdx].t <= until) {
    const e = extraHits[extraIdx++];
    if (settings.hitMode === 'off') continue;
    audio.scheduleHit(e.kind, e.t, e.pan);
    if (e.pop) audio.scheduleHit('balloon', e.t, e.pan);
  }
  while (metroIdx < metroEvents.length && metroEvents[metroIdx].t <= until) {
    const e = metroEvents[metroIdx++];
    if (settings.metronome) audio.scheduleMetro(e.strong, e.t);
  }
  hitHorizon = Math.max(hitHorizon, until);
}

/** 再生中に譜面を変えたら、まだ予約していない打音を作り直す（置いたばかりの音符も鳴るように） */
function rebuildHits() {
  if (!playing) return;
  playable = toPlayable(ed.chart, ed.course).notes;
  const after = hitHorizon;
  hitEvents = buildAutoEvents(playable, after).filter((e) => e.t > after);
  hitIdx = 0;
  if (collab.active) buildExtraHits(after, true);
}

function stopPlayback() {
  if (!playing) return;
  playing = false;
  audio.stop();
  view.playing = false;
  view.posTime = null;
  view.invalidate();
}

function tickPlayback() {
  const t = audio.now();
  if (t < lastTime) return; // 再生開始直後
  view.pos = ed.timing.timeToTick(t);
  view.posTime = t;

  scheduleAhead(t);
  lastTime = t;
  if (t > endTime()) stopPlayback();
  view.invalidate();
}

// ---------- プレビュー（エディタの上: プレイ画面のレーンの帯を、そのまま縮小して出す） ----------
const pvBox = $('edPreview');
const pvRenderer = new Renderer($<HTMLCanvasElement>('edPreviewCv'));
let pvPlateKey = '';
pvRenderer.preview = true;
pvRenderer.touch = false;
/** プレビューの譜面とオートの状態（譜面が変わったら・前へ戻ったら作り直す） */
let pv: { course: Course; game: Game; events: AutoEvent[]; idx: number; t: number } | null = null;
let pvDirty = true;
let pvRect = '';
/** 最後にプレビューを描き直した時刻（叩いた演出が終わるまでは描き続ける） */
let pvActiveUntil = 0;
/** 見本の大きさが変わった（作り直した canvas は空なので、次のフレームで必ず描き直す） */
let pvResized = true;
// Renderer も同じ canvas を見張って作り直す。こちらはその後に呼ばれるので、描き直しの合図だけ出す
new ResizeObserver(() => { pvResized = true; }).observe($('edPreviewCv'));
function pvSync() {
  const r = view.L.pv;
  const key = `${r.x}|${r.y}|${r.w}|${r.h}`;
  if (key === pvRect) return;
  pvRect = key;
  pvBox.style.left = `${r.x}px`;
  pvBox.style.top = `${r.y}px`;
  pvBox.style.width = `${r.w}px`;
  pvBox.style.height = `${r.h}px`;
  pvBox.classList.toggle('hidden', r.h < 8);
  pvRenderer.resize();
  pvResized = true;
}
function pvBuild(now: number) {
  // 譜面分岐もテストプレイと同じに流す（分岐の設定が N・E・M ならその譜面。おまかせなら、玄人・達人を開いているときはその譜面、普通なら分岐の条件どおり）
  const course = toPlayable(ed.chart, ed.mainCourse);
  const set = ({ N: 0, E: 1, M: 2 } as Record<string, number | undefined>)[settings.branch ?? 'auto'];
  const game = new Game(course.notes, { ...course, fixed: set ?? (ed.branch ? ed.branch : undefined) });
  const events = buildAutoEvents(course.notes);
  // 今の位置までは、オートで叩いた状態にしておく（演出は出さない）
  let idx = 0;
  for (; idx < events.length && events[idx].t < now; idx++) {
    const e = events[idx];
    game.update(e.t);
    if (e.note && !game.active(e.note)) continue;
    game.hit(e.kind, e.t);
  }
  game.update(now);
  game.onJudge = (e) => { pvRenderer.pushJudge(e); pvActiveUntil = performance.now() + 700; };
  game.onBranch = (i, a, b) => { pvRenderer.pushBranch(a, b, course.branches?.[i]?.start ?? 0); pvActiveUntil = performance.now() + 1200; };
  pv = { course, game, events, idx, t: now };
  pvDirty = false;
}
/** フレームレート 60 のときの、エディタの見本の描くコマの決め方 */
const pvCap = new FrameCap();
function pvFrame(force: boolean) {
  pvSync();
  if (pvBox.classList.contains('hidden')) return;
  const now = playing && view.posTime !== null ? view.posTime : ed.timing.tickToTime(view.pos);
  // フレームレート 60 のとき: 再生中は、描く時刻を 1/60 秒のコマにそろえ、コマが進んだときだけ描く
  const cap = settings.fps60 && playing;
  const want = force;
  if (!pv || pvDirty || now < pv.t - 1e-4) pvBuild(now);
  else if (now > pv.t) {
    const p = pv;
    for (; p.idx < p.events.length && p.events[p.idx].t <= now; p.idx++) {
      const e = p.events[p.idx];
      p.game.update(e.t);
      if (e.note && !p.game.active(e.note)) continue;
      p.game.hit(e.kind, e.t);
    }
    p.game.update(now);
    p.t = now;
    force = true;
  }
  if (pvResized) { force = true; pvResized = false; }
  if (!force && performance.now() > pvActiveUntil) return;
  let drawAt = now;
  if (cap) {
    const at = pvCap.next(now, performance.now());
    if (at === null && !want) return;
    if (at !== null) drawAt = at;
  } else pvCap.reset();
  pvRenderer.speed = settings.speed;
  // ネームプレートはプロフィールのとおり（変わったときだけ入れ直す）
  const pfKey = JSON.stringify(settings.profile);
  if (pfKey !== pvPlateKey) {
    pvPlateKey = pfKey;
    pvRenderer.plate = { name: settings.profile.name || 'プレイヤー', title: settings.profile.title, profile: { ...settings.profile } };
  }
  pvRenderer.draw(pv!.game, pv!.course, drawAt, { title: ed.chart.title, course: ed.course.name, level: ed.course.level });
}
ed.onChange(() => { pvDirty = true; });

function loop() {
  // 1 コマで失敗しても止めない（次のコマを必ず予約する）
  requestAnimationFrame(loop);
  try {
    loopBody();
  } catch (e) {
    console.error(e);
  }
}
function loopBody() {
  if (playing && !play.isActive) tickPlayback();
  if (collab.active && !play.isActive) collab.frame(playing);
  if (tempoPreview.on) tickTempoPreview();
  if (arrPlay.on) tickArrPlay();
  // プレイ画面を出している間は、隠れているエディタを描き直さない
  if (!document.body.classList.contains('playing')) {
    const redraw = view.dirty || pvDirty;
    view.frame();
    pvFrame(redraw);
    updateHud();
  }
}
requestAnimationFrame(loop);

// ---------- ヘッダ・ツールバー ----------

function updateHeader() {
  $<HTMLButtonElement>('btnUndo').disabled = collab.active ? !collab.canUndo : !ed.canUndo;
  $<HTMLButtonElement>('btnRedo').disabled = collab.active ? !collab.canRedo : !ed.canRedo;
  // 再生速度（右のバーのボタン）。1.0 以外は色を変える
  $('rateLabel').textContent = `${settings.rate.toFixed(settings.rate === 1 ? 1 : 2)}x`;
  $('btnRate').classList.toggle('on', settings.rate !== 1);
  updateDivStep();
  view.invalidate();
}

// ノーツのボタンは 6 つ（ドン・カッ・大ドン・大カッは別々）。置いてあるノーツはタップで消える。
// 連打のボタンは、選んでいるときにもう一度タップすると連打⇔大連打 が切り替わる
const TOOL_GROUPS: Record<string, Tool[]> = {
  don: ['don'],
  ka: ['ka'],
  bigDon: ['bigDon'],
  bigKa: ['bigKa'],
  roll: ['roll', 'bigRoll'],
  balloon: ['balloon'],
  gogo: ['gogo'],
  scroll: ['scroll'],
  bpm: ['bpm'],
  measure: ['measure'],
  select: ['select'],
};
const TOOL_LOOK: Record<Tool, { label: string; cls: string }> = {
  don: { label: 'ドン', cls: 'don' },
  ka: { label: 'カッ', cls: 'ka' },
  bigDon: { label: '大ドン', cls: 'don big' },
  bigKa: { label: '大カッ', cls: 'ka big' },
  roll: { label: '連打', cls: 'roll' },
  bigRoll: { label: '大連打', cls: 'roll big' },
  balloon: { label: '風船', cls: 'balloon' },
  erase: { label: '消去', cls: 'erase' },
  gogo: { label: 'GOGO', cls: 'gogo' },
  scroll: { label: 'SCROLL・グラデ', cls: 'cmd scroll' },
  bpm: { label: 'BPMCHANGE', cls: 'cmd bpm' },
  measure: { label: 'MEASURE', cls: 'cmd measure' },
  select: { label: '選択', cls: 'cmd select' },
};
/** 各ボタンが今どちらの音符になっているか */
const groupTool: Record<string, Tool> = { don: 'don', ka: 'ka', bigDon: 'bigDon', bigKa: 'bigKa', roll: 'roll', balloon: 'balloon', gogo: 'gogo', scroll: 'scroll', bpm: 'bpm', measure: 'measure', select: 'select' };
const groupOf = (t: Tool) => Object.keys(TOOL_GROUPS).find((g) => TOOL_GROUPS[g].includes(t))!;
/** 選択ツールにする前の道具（選択の操作の ✕ で戻る） */
let toolBeforeSelect: Tool = 'don';

function setTool(t: Tool) {
  const prevTool = ed.tool;
  if (t === 'select' && prevTool !== 'select') toolBeforeSelect = prevTool;
  ed.tool = t;
  groupTool[groupOf(t)] = t;
  // 始点を決めた後に別の種類のツールに替えたら、始点を取り消す（連打・大連打・風船どうしはそのまま終点を選べる）
  const longs: Tool[] = ['roll', 'bigRoll', 'balloon'];
  const keep = (longs.includes(t) && longs.includes(prevTool)) || (t === 'gogo' && prevTool === 'gogo') || (t === 'scroll' && prevTool === 'scroll');
  if (ed.pendingLong !== null && !keep) ed.pendingLong = null;
  // 選択ツールをやめたら選んでいる範囲も外す
  if (t !== 'select') ed.sel = null;
  updateSelBar();
  document.querySelectorAll<HTMLButtonElement>('#tools .tool').forEach((b) => {
    const g = b.dataset.group!;
    const look = TOOL_LOOK[groupTool[g]];
    b.className = `tool ${look.cls}`;
    b.classList.toggle('active', g === groupOf(t));
    b.title = look.label;
  });
  view.invalidate();
}

document.querySelectorAll<HTMLButtonElement>('#tools .tool').forEach((b) => {
  b.addEventListener('click', () => {
    const list = TOOL_GROUPS[b.dataset.group!];
    const cur = groupTool[b.dataset.group!];
    // もう選んでいるなら組のもう一方へ、選んでいなければ前に使っていた方で選ぶ
    setTool(ed.tool === cur ? list[(list.indexOf(cur) + 1) % list.length] : cur);
  });
});
setTool('don');

// ---------- エディタの TNDE スキン（下の道具・右の帯のしるし・音符・上のレーン） ----------
const ED_ICONS: Record<string, string> = {
  btnHome: '<path d="M2.5 12 12 3.5l9.5 8.5h-2.8v8.5h-4.5v-5.8h-4.4v5.8H5.3V12z"/>',
  btnUndo: '<path d="M2.8 10.3 9.5 3.8v3.8h4.5a6.8 6.8 0 0 1 0 13.6H9.5v-4.4H14a2.4 2.4 0 0 0 0-4.8H9.5v4.6z"/>',
  btnRedo: '<path d="M21.2 10.3 14.5 3.8v3.8H10a6.8 6.8 0 0 0 0 13.6h4.5v-4.4H10a2.4 2.4 0 0 1 0-4.8h4.5v4.6z"/>',
  btnMenu: '<rect x="3" y="4" width="18" height="3.8" rx="1.9"/><rect x="3" y="10.1" width="18" height="3.8" rx="1.9"/><rect x="3" y="16.2" width="18" height="3.8" rx="1.9"/>',
  btnTest: '<path d="M6.5 3.5 20.5 12 6.5 20.5z" stroke-linejoin="round" stroke-width="1.6"/>',
  btnSettings: '<g fill="#fff">' + [0, 45, 90, 135].map((d) => `<rect x="9.6" y="1.2" width="4.8" height="21.6" rx="1.2" transform="rotate(${d} 12 12)"/>`).join('') + '<circle cx="12" cy="12" r="7.6"/></g><circle cx="12" cy="12" r="3.2" fill="#4d9fbe"/>',
};
const TOOL_ICONS: Record<string, string> = {
  scroll: '<path d="M2 14h8M1 20h9M2 26h8" stroke="#b07ce8" stroke-width="3" stroke-linecap="round" fill="none"/><path d="M12 11l8 9-8 9h5l8-9-8-9z" fill="#a46ae8"/><path d="M20 11l8 9-8 9h5l8-9-8-9z" fill="#b884f0"/><path d="M28 11l8 9-8 9h4.5l8-9-8-9z" fill="#cca2f8"/>',
  bpm: '<path d="M12 36 16.5 4h7L28 36z" fill="#4fb8e6"/><path d="M15.5 30h9" stroke="#2a7fa8" stroke-width="2.4"/><path d="M20 28.5 28.5 8" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/><circle cx="26" cy="14" r="2.8" fill="#ffd23f"/>',
  measure: '<text x="20" y="28" text-anchor="middle" fill="#ffd23f">4/4</text>',
  select: '<rect x="4" y="7" width="24" height="20" rx="2.5" fill="none" stroke="#6fc4ea" stroke-width="3" stroke-dasharray="4.8 3.4"/><path d="M19 18 37 26l-8 2.5-4 7.5z" fill="#6fc4ea"/>',
};
const edOrig = new Map<Element, string>();
const BASE_URL = new URL('./', document.baseURI).href;
function applyEdSkin() {
  const on = settings.skin === 'tnde';
  $('app').classList.toggle('tnde-ed', on);
  document.body.classList.toggle('tnde-ui', on);
  const swap = (el: Element | null, html: string) => {
    if (!el) return;
    if (!edOrig.has(el)) edOrig.set(el, el.innerHTML);
    el.innerHTML = on ? html : edOrig.get(el)!;
  };
  for (const [id, d] of Object.entries(ED_ICONS)) swap(document.querySelector(`#${id} svg`), d);
  for (const [g, d] of Object.entries(TOOL_ICONS)) swap(document.querySelector(`#tools [data-group="${g}"] svg`), d);
  if (on) loadTndeNotes(BASE_URL, () => view.invalidate());
  view.tnde = on;
  view.invalidate();
  if (on) {
    void play.tndeSkin().then((sk) => {
      if (settings.skin !== 'tnde' || !sk) return;
      pvRenderer.tnde = sk;
      pvResized = true;
    });
  } else {
    pvRenderer.tnde = null;
    pvResized = true;
  }
}
applyEdSkin();

// グリッド（音符の間隔）: 下の「‹ 間隔 ›」。‹ › で 1/8〜1/64 を 1 つずつ、真ん中をタップで自由グリッド
const setDivisor = (d: number) => {
  ed.divisor = d;
  settings.grid = d;
  saveSettings();
  updateHeader();
  view.invalidate();
};
/** 今の間隔から dir の向きに、いちばん近い決まった間隔（自由グリッドのときも、その向きの近い所へ） */
const stepDivisor = (dir: 1 | -1) => {
  const d = ed.divisor;
  const next = dir > 0 ? DIVISORS.find((v) => v > d) : [...DIVISORS].reverse().find((v) => v < d);
  if (next !== undefined) setDivisor(next);
};
function updateDivStep() {
  $('divLabel').textContent = `1/${ed.divisor}`;
  $<HTMLButtonElement>('divPrev').disabled = ed.divisor <= DIVISORS[0];
  $<HTMLButtonElement>('divNext').disabled = ed.divisor >= DIVISORS[DIVISORS.length - 1];
  $('divMid').classList.toggle('free', !DIVISORS.includes(ed.divisor));
  // 桁の多い分割数は文字を小さく
  $('divLabel').style.fontSize = ed.divisor >= 1000 ? `${Math.max(9, 15 - (String(ed.divisor).length - 3) * 1.5)}px` : '';
}
$('divPrev').addEventListener('click', () => stepDivisor(-1));
$('divNext').addEventListener('click', () => stepDivisor(1));
$('divMid').addEventListener('click', () => {
  closeMenus();
  const v = prompt('1 小節の分割数', String(ed.divisor));
  if (v === null) return;
  // 全角の数字も受け付ける。小数・負の数・0 は使えない
  const t = v.trim().replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
  const n = /^\d+$/.test(t) ? Number(t) : NaN;
  if (!gridOk(n)) {
    toast('1 以上の整数を入力してください');
    return;
  }
  setDivisor(n);
  toast(`グリッドを 1/${n} にしました`);
});

// 拡大・縮小（波形の右上）。真ん中は今の拡大率の表示で、タップで初期値（プレイ画面と同じ間隔）に戻す
const resetZoom = () => {
  settings.zoomSet = false;
  saveSettings();
  view.setZoom(view.defaultZoom);
};
$('zoomIn').addEventListener('click', () => view.setZoom(view.zoom * 1.25));
$('zoomOut').addEventListener('click', () => view.setZoom(view.zoom / 1.25));
$('zoomReset').addEventListener('click', resetZoom);

// 今の位置の小節・BPM・拍子と、拡大率の表示（毎フレーム、変わったときだけ書き換える）
let hudKey = '';
function updateHud() {
  syncStageVars();
  const at = Math.max(0, ed.snap(view.pos));
  const m = ed.measureOf(at);
  const bpm = String(Number(ed.timing.bpmAt(at).toFixed(3)));
  const zoom = `${Math.round((view.zoom / view.defaultZoom) * 100)}%`;
  const key = `${m.index}|${bpm}|${m.num}/${m.den}|${zoom}`;
  if (key === hudKey) return;
  hudKey = key;
  $('piBar').textContent = String(m.index + 1);
  $('piBpm').textContent = bpm;
  $('piMeter').textContent = `${m.num}/${m.den}`;
  $('zoomLabel').textContent = zoom;
  $('zoomReset').classList.toggle('on', zoom !== '100%');
}

// ---------- メニュー（右の ≡ を押すと、編集・ファイル・再生のタブとアイコンのタイルを出す） ----------

const ICON: Record<string, string> = {
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>',
  tja: '<path d="M14 3H6v18h12V7z"/><path d="M14 3v4h4M9 12h6M9 16h4"/>',
  tempo: '<path d="M2 13h4l3-8 5 15 3-9 2 2h3"/>',
  open: '<path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M4 20h16"/>',
  audio: '<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>',
  cut: '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M20 4 8.1 15.9M14.5 14.5 20 20M8.1 8.1 12 12"/>',
  new: '<path d="M14 3H6v18h12V7z"/><path d="M14 3v4h4M12 11v6M9 14h6"/>',
  sample: '<path d="M4 19V5l8 4 8-4v14l-8-4z"/>',
  save: '<path d="M5 3h11l3 3v15H5z"/><path d="M8 3v6h8V3M8 21v-7h8v7"/>',
  zip: '<path d="M6 3h9l3 3v15H6z"/><path d="M11 3v2h2v2h-2v2h2v2h-2v2"/>',
  copy: '<rect x="8" y="8" width="12" height="12"/><path d="M16 8V4H4v12h4"/>',
  metro: '<path d="M9 3h6l4 18H5z"/><path d="M12 16 18 6"/><path d="M7.5 15h9"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
};
type Tile = { label: string; icon?: string; on?: boolean; primary?: boolean; keep?: boolean; wide?: boolean; run: () => void } | { head: string };
type MenuTab = 'edit' | 'file' | 'play';
/** メニューは右から出る縦長の板に、編集・ファイル・再生をまとまりごとに上から並べる（タブは使わない） */
const MENU_GROUPS: [MenuTab, string][] = [['edit', '編集'], ['file', 'ファイル'], ['play', '再生']];
const menuPanel = $('menuPanel');
function menuTiles(tab: MenuTab): Tile[] {
  if (tab === 'edit') {
    return [
      { label: '曲の情報', icon: 'info', run: () => openSheet('info') },
      { label: 'TJA', icon: 'tja', run: () => openSheet('events') },
      { label: 'BPM 測定', icon: 'tempo', run: () => startTempo() },
      { label: '譜面情報', icon: 'chart', run: () => openAnalysis() },
    ];
  }
  if (tab === 'file') {
    return [
      { head: '読み込み' },
      { label: '読み込む', icon: 'open', primary: true, run: () => void fileAction('open') },
      { label: '切り貼り', icon: 'cut', run: () => void fileAction('cut') },
      { head: '書き出し' },
      { label: '.tja 保存', icon: 'save', run: () => void fileAction('saveTja') },
      { label: '.zip 保存', icon: 'zip', run: () => void fileAction('saveZip') },
    ];
  }
  return [
    { label: settings.metronome ? 'メトロノーム ON' : 'メトロノーム OFF', icon: 'metro', on: settings.metronome, keep: true, wide: true, run: () => {
      settings.metronome = !settings.metronome;
      saveSettings();
      updateHeader();
    } },
  ];
}
const svgIcon = (k: string) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[k] ?? ''}</svg>`;
function renderMenu() {
  // ファイルは中に「読み込み」「書き出し」の見出しがあるので、まとまりの見出しは付けない
  const tiles: Tile[] = MENU_GROUPS.flatMap(([k, n]) => (k === 'file' ? menuTiles(k) : [{ head: n }, ...menuTiles(k)]));
  let grid = '';
  let html = '';
  const flush = () => { if (grid) html += `<div class="mp-grid">${grid}</div>`; grid = ''; };
  tiles.forEach((t, i) => {
    if ('head' in t) { flush(); html += `<h4>${esc(t.head)}</h4>`; return; }
    grid += `<button data-ti="${i}" class="${t.on ? 'on' : ''} ${t.primary ? 'primary' : ''} ${t.icon ? '' : 'txt'} ${t.wide ? 'wide' : ''}">${t.icon ? svgIcon(t.icon) : ''}<span>${esc(t.label)}</span></button>`;
  });
  flush();
  menuPanel.innerHTML = html;
  menuPanel.onclick = (e) => {
    e.stopPropagation();
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-ti]');
    if (!b) return;
    const t = tiles[Number(b.dataset.ti)];
    if (!('run' in t)) return;
    // メトロノーム・再生速度は、続けて選べるように開いたまま
    if (t.keep) { t.run(); renderMenu(); return; }
    closeMenus();
    t.run();
  };
}
const menuOpen = () => !menuPanel.classList.contains('hidden');
const closeMenu = () => {
  menuPanel.classList.add('hidden');
  $('btnMenu').classList.remove('open');
};
// 再生速度: 押すたびに 1.0 → 0.75 → 0.5 → 0.25 → 1.0
const RATES = [1, 0.75, 0.5, 0.25];
/** 再生速度を 1 段階変える（dir = 1 で速く、-1 で遅く） */
function stepRate(dir: 1 | -1) {
  const i = RATES.indexOf(settings.rate);
  const next = RATES[Math.max(0, Math.min(RATES.length - 1, (i < 0 ? 0 : i) - dir))];
  if (next === settings.rate) return;
  settings.rate = next;
  saveSettings();
  updateHeader();
  if (playing) { stopPlayback(); void startPlayback(); }
}
$('btnRate').addEventListener('click', () => {
  closeMenus();
  settings.rate = RATES[(RATES.indexOf(settings.rate) + 1) % RATES.length] ?? 1;
  saveSettings();
  updateHeader();
  if (playing) { stopPlayback(); void startPlayback(); }
});
$('btnMenu').addEventListener('click', (e) => {
  e.stopPropagation();
  closeFlyMenu();
  if (menuOpen()) { closeMenu(); return; }
  renderMenu();
  menuPanel.classList.remove('hidden');
  $('btnMenu').classList.add('open');
});

// ---------- テストプレイの 2 段のメニュー（右のアイコンを押すと、その少し左に項目の一覧を出す） ----------

type FlyItem = { label: string; primary?: boolean; run: () => void };
const flyMenu = $('flyMenu');
let flyKind = '';
const closeFlyMenu = () => {
  flyMenu.classList.add('hidden');
  document.querySelectorAll('.side [data-fly].open').forEach((b) => b.classList.remove('open'));
  flyKind = '';
};
/** メニューを全部閉じる */
function closeMenus() {
  closeFlyMenu();
  closeMenu();
}
function flyItems(kind: string): FlyItem[] {
  if (kind === 'test') {
    return [
      { label: '最初から', primary: true, run: () => void startTest(true) },
      { label: '今の位置から', run: () => void startTest(false) },
    ];
  }
  return [];
}
function openFlyMenu(btn: HTMLElement) {
  const kind = btn.dataset.fly!;
  const items = flyItems(kind);
  flyMenu.innerHTML = items.map((it, i) => `<button data-fi="${i}" class="${it.primary ? 'primary' : ''}">${esc(it.label)}</button>`).join('');
  flyMenu.classList.remove('hidden');
  btn.classList.add('open');
  flyKind = kind;
  // 押したボタンの上端にメニューの上端をそろえる（はみ出すときは下にそろえる）
  const app = $('app');
  const top = btn.offsetTop - (btn.parentElement as HTMLElement).scrollTop;
  flyMenu.style.top = `${Math.max(8, Math.min(top, app.offsetHeight - flyMenu.offsetHeight - 8))}px`;
  flyMenu.onclick = (e) => {
    e.stopPropagation();
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-fi]');
    if (!b) return;
    closeFlyMenu();
    items[Number(b.dataset.fi)].run();
  };
}
document.querySelectorAll<HTMLButtonElement>('.side [data-fly]').forEach((btn) => btn.addEventListener('click', (e) => {
  e.stopPropagation();
  closeMenu();
  if (flyKind === btn.dataset.fly) closeFlyMenu();
  else openFlyMenu(btn);
}));
document.addEventListener('pointerdown', (e) => {
  const t = e.target as HTMLElement;
  if (flyKind && !flyMenu.contains(t) && !t.closest('.side [data-fly]')) closeFlyMenu();
  if (menuOpen() && !menuPanel.contains(t) && !t.closest('#btnMenu')) closeMenu();
});

view.onZoomChange = (z) => {
  if (Math.abs(z - view.defaultZoom) < 0.5 && !settings.zoomSet) return; // 自動調整のとき
  settings.zoom = z;
  settings.zoomSet = true;
  saveSettings();
};
// 合作中は自分の変更だけを戻す
const undo = () => (collab.active ? collab.undo() : ed.undo());
const redo = () => (collab.active ? collab.redo() : ed.redo());
$('btnUndo').addEventListener('click', undo);
$('btnRedo').addEventListener('click', redo);
view.onPlayToggle = () => (playing ? stopPlayback() : void startPlayback());

// ---------- 編集 ----------

view.onUserScroll = () => { stopPlayback(); closeHitsPop(); };

// ---------- 風船の打数（風船を長押し: 上に − 打数 ＋。打数を押すと数字を入力） ----------
let hitsPop: HTMLElement | null = null;
function closeHitsPop() {
  hitsPop?.remove();
  hitsPop = null;
}
function openHitsPop(n: ENote, cx: number, cy: number) {
  closeHitsPop();
  const stage = document.querySelector<HTMLElement>('.stage')!;
  const el = document.createElement('div');
  el.className = 'hits-pop';
  el.innerHTML = '<button data-h="-1" aria-label="打数を減らす">−</button><button data-h="v" class="hp-v" aria-label="打数"></button><button data-h="1" aria-label="打数を増やす">＋</button>';
  stage.appendChild(el);
  hitsPop = el;
  const vBtn = el.querySelector<HTMLButtonElement>('.hp-v')!;
  const show = () => { vBtn.textContent = String(n.hits ?? 5); };
  show();
  // 押した所の上（上が足りなければ下）。端からはみ出さないように
  const p = localPoint({ clientX: cx, clientY: cy }, stage);
  const w = el.offsetWidth;
  const h = el.offsetHeight;
  const below = p.y - h - 22 < 4;
  el.classList.toggle('below', below);
  const left = Math.max(4, Math.min(stage.clientWidth - w - 4, p.x - w / 2));
  el.style.left = `${left}px`;
  el.style.top = `${below ? p.y + 22 : p.y - h - 22}px`;
  el.style.setProperty('--ax', `${Math.max(10, Math.min(w - 10, p.x - left))}px`);
  const set = (v: number) => {
    if (!(v >= 1)) return;
    ed.setBalloonHits(n, Math.min(9999, Math.round(v)));
    show();
  };
  el.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-h]');
    if (!b) return;
    if (b.dataset.h !== 'v') { set((n.hits ?? 5) + Number(b.dataset.h)); return; }
    // 打数を押したら、その場で数字を入力
    const inp = document.createElement('input');
    inp.type = 'text';
    inp.inputMode = 'numeric';
    inp.className = 'hp-in';
    inp.value = String(n.hits ?? 5);
    vBtn.replaceWith(inp);
    inp.focus();
    inp.select();
    let done = false;
    const commit = () => {
      if (done) return;
      done = true;
      const v = Number(inp.value.trim());
      if (Number.isFinite(v) && v >= 1) set(v);
      if (inp.isConnected) inp.replaceWith(vBtn);
      show();
    };
    inp.addEventListener('keydown', (k) => {
      if (k.key === 'Enter') { k.preventDefault(); commit(); }
      if (k.key === 'Escape') { k.preventDefault(); done = true; inp.replaceWith(vBtn); }
    });
    inp.addEventListener('blur', commit);
  });
}
// 吹き出しの外を押したら閉じる
document.addEventListener('pointerdown', (e) => {
  if (hitsPop && !hitsPop.contains(e.target as Node)) closeHitsPop();
}, true);
view.onLongPress = (tick, tol, cx, cy) => {
  if (collab.active && !collab.canTap(tick)) return false;
  const n = ed.balloonAt(tick, tol);
  if (!n) return false;
  openHitsPop(n, cx, cy);
  return true;
};
view.onTap = (tick, tol) => {
  // 合作: 編集できない所（担当範囲の外など）は、タップしても何もしない
  if (collab.active && !collab.canTap(tick)) return;
  const r = ed.tap(tick, tol);
  if (r.message) toast(r.message);
  updateSelBar();
  if (r.newGrad || r.editGrad || r.point || r.gradPick) $('toast').classList.remove('show');
  if (r.gradPick) {
    gradPick = r.gradPick;
    openSheet('gpick');
  }
  if (r.point) openPoint(r.point.kind, r.point.tick);
  if (r.newGrad) {
    const from = ed.timing.scrollAt(r.newGrad.start);
    gradEdit = { grad: { ...r.newGrad, from, to: from * 2, mode: 'linear', digits: 3, speed: 'visualEnd', basis: 'time' } };
    openSheet('grad');
  }
  if (r.editGrad) {
    gradEdit = { grad: { ...r.editGrad }, old: r.editGrad };
    openSheet('grad');
  }
};

// ---------- 選択（コピー・切り取り・貼り付け） ----------

/** 「命令」（命令もコピーする）の ON / OFF を覚えておく */
const CLIP_EV_KEY = 'malody-web:clipEvents';
try { ed.clipEvents = localStorage.getItem(CLIP_EV_KEY) === '1'; } catch { /* 読めない */ }

/** 選択ツールのときだけ、ツールの上に操作のボタンを出す */
function updateSelBar() {
  const bar = $('selBar');
  const on = ed.tool === 'select';
  bar.classList.toggle('hidden', !on);
  // 選択中は、道具の帯の所に選択の操作を出す（道具の帯は隠す）
  $('editor').parentElement!.classList.toggle('selecting', on);
  if (!on || !ed.sel) closeGimMenu();
  if (!on) return;
  const n = ed.selectedNotes().length;
  const has = !!ed.sel;
  bar.querySelector<HTMLElement>('.sel-info')!.textContent = has ? `${n} 個` : ed.pendingLong !== null ? '終点' : '始点';
  bar.querySelectorAll<HTMLButtonElement>('[data-sel]').forEach((b) => {
    const k = b.dataset.sel!;
    if (k === 'exit') return;
    b.disabled = k === 'ev' ? false : k === 'paste' ? !ed.clip : k === 'clear' ? !has && ed.pendingLong === null : k === 'gim' ? !has : (k === 'copy' || k === 'cut') && ed.clipEvents ? !has : !has || !n;
    if (k === 'ev') b.classList.toggle('on', ed.clipEvents);
    if (k === 'adopt') b.classList.toggle('hidden', !collab.active || !!collab.lane?.main);
  });
}
function selAction(k: string) {
  if (k === 'exit') { setTool(toolBeforeSelect === 'select' ? 'don' : toolBeforeSelect); return; }
  if (k === 'adopt') { collab.adoptSelection(); updateSelBar(); view.invalidate(); return; }
  if (k === 'ev') {
    ed.clipEvents = !ed.clipEvents;
    try { localStorage.setItem(CLIP_EV_KEY, ed.clipEvents ? '1' : '0'); } catch { /* 保存できない */ }
    updateSelBar();
    return;
  }
  if (k === 'gim') { toggleGimMenu(); return; }
  if (k === 'copy') { const n = ed.copySelection(); toast(`${n} 個コピーしました`); }
  else if (k === 'cut') { const n = ed.cutSelection(); toast(`${n} 個切り取りました`); }
  else if (k === 'del') { const n = ed.deleteSelection(); toast(`${n} 個消しました`); }
  else if (k === 'paste') {
    stopPlayback();
    const at = Math.max(0, ed.snap(view.pos));
    const n = ed.paste(at);
    toast(`判定枠の位置に ${n} 個貼り付けました`);
  } else if (k === 'clear') ed.clearSelection();
  updateSelBar();
  view.invalidate();
}
$('selBar').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-sel]');
  if (b && !b.disabled) selAction(b.dataset.sel!);
});

// ---------- ギミック（あべこべ・同時出現・敷き詰め） ----------

const gimMenu = $('gimMenu');
function closeGimMenu() {
  $('gimMenu').classList.add('hidden');
  $('selBar').querySelector('[data-sel="gim"]')?.classList.remove('on');
}
function toggleGimMenu() {
  if (!gimMenu.classList.contains('hidden')) { closeGimMenu(); return; }
  const btn = $('selBar').querySelector<HTMLElement>('[data-sel="gim"]')!;
  gimMenu.querySelector<HTMLButtonElement>('[data-gim="fill"]')!.disabled = !ed.clip;
  gimMenu.querySelector<HTMLButtonElement>('[data-gim="bars"]')!.disabled = !ed.selectedNotes().length;
  gimMenu.querySelector<HTMLButtonElement>('[data-gim="branch"]')!.classList.toggle('hidden', collab.active);
  gimMenu.classList.remove('hidden');
  btn.classList.add('on');
  // ボタンの上に、右端をそろえて出す
  const host = (gimMenu.offsetParent as HTMLElement | null) ?? document.body;
  const hr = host.getBoundingClientRect();
  const br = btn.getBoundingClientRect();
  gimMenu.style.right = `${Math.max(4, hr.right - br.right)}px`;
  gimMenu.style.top = 'auto';
  gimMenu.style.bottom = `${Math.max(4, hr.bottom - br.top + 6)}px`;
}
gimMenu.addEventListener('click', (e) => {
  e.stopPropagation();
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-gim]');
  if (!b || b.disabled) return;
  closeGimMenu();
  const k = b.dataset.gim;
  if (!ed.sel) return;
  if (k === 'flip') {
    const n = ed.flipSelection();
    toast(n ? `${n} 個入れ替えました` : '入れ替える音符がありません');
    updateSelBar();
    view.invalidate();
  } else if (k === 'sim') {
    gimEdit = { kind: 'sim', start: ed.sel.start, end: ed.sel.end, digits: 3, fill: 'replace' };
    openSheet('sim');
  } else if (k === 'strobe') {
    const n = strobeN(ed.timing.bpmAt(ed.sel.start), strobeLast.fps > 0 ? strobeLast.fps : 60);
    const v = strobeLast.mode === 'count' ? 1 : n;
    strobeEdit = { start: ed.sel.start, end: ed.sel.end, o: { ...strobeLast, from: v, to: v } };
    openSheet('strobe');
  } else if (k === 'fill' && ed.clip) {
    gimEdit = { kind: 'fill', start: ed.sel.start, end: ed.sel.end, digits: 3, fill: 'replace' };
    openSheet('fill');
  } else if (k === 'bars') {
    // 選んだ音符すべての位置に小節線（#MEASURE）
    const n = ed.barlinesAtNotes();
    if (n) toast(`${n} か所に小節線を置きました`);
    updateSelBar();
    view.invalidate();
  } else if (k === 'branch') {
    openBranchAt(ed.sel.start);
  }
});
document.addEventListener('pointerdown', (e) => {
  const t = e.target as HTMLElement;
  if (!gimMenu.classList.contains('hidden') && !gimMenu.contains(t) && !t.closest('[data-sel="gim"]')) closeGimMenu();
});

let gimEdit: { kind: 'sim' | 'fill'; start: number; end: number; digits: number; fill: 'replace' | 'empty' } | null = null;

function renderGimSheet(body: HTMLElement) {
  const st = gimEdit!;
  const sim = st.kind === 'sim';
  $('sheetTitle').textContent = sim ? '同時出現' : '敷き詰め';
  const clip = ed.clip;
  const form = sim
    ? `<label class="field"><span>小数の桁数</span><input type="number" min="0" max="6" step="1" inputmode="numeric" data-gm="digits" value="${st.digits}"></label>`
    : `<div class="btns grad-seg" style="grid-template-columns: repeat(2, minmax(0, 1fr))">
        <button data-gfill="replace" class="${st.fill === 'replace' ? 'primary' : ''}">置き換え</button>
        <button data-gfill="empty" class="${st.fill === 'empty' ? 'primary' : ''}">空きだけ</button>
      </div>`;
  const m1 = ed.measureOf(st.start);
  const m2 = ed.measureOf(st.end);
  body.innerHTML = `
    <div class="grad-layout">
      <div class="grad-form">
        ${form}
        <div class="btns">
          <button data-gmact="cancel">やめる</button>
          <button data-gmact="ok" class="primary">置く</button>
        </div>
      </div>
      <div class="grad-tja">
        <div class="grad-tja-head">${m1.index + 1}〜${m2.index + 1}</div>
        <pre id="gradTja"></pre>
      </div>
    </div>`;
  const preview = () => {
    const c = JSON.parse(JSON.stringify(ed.course)) as ECourse;
    if (sim) applySim(c, st.start, st.end, ed.chart.bpm, st.digits);
    else if (clip) tileClip(c, st.start, st.end, clip, st.fill);
    body.querySelector<HTMLElement>('#gradTja')!.innerHTML = rangeTjaPreview(c, st.start, st.end);
  };
  body.querySelector<HTMLInputElement>('input[data-gm="digits"]')?.addEventListener('input', (e) => {
    const inp = e.target as HTMLInputElement;
    if (inp.value.trim() === '') return;
    st.digits = Math.max(0, Math.min(6, Math.round(Number(inp.value)))) || 0;
    preview();
  });
  body.querySelectorAll<HTMLButtonElement>('[data-gfill]').forEach((b) => b.addEventListener('click', () => {
    st.fill = b.dataset.gfill as 'replace' | 'empty';
    body.querySelectorAll<HTMLButtonElement>('[data-gfill]').forEach((x) => x.classList.toggle('primary', x === b));
    preview();
  }));
  body.querySelectorAll<HTMLButtonElement>('[data-gmact]').forEach((b) => b.addEventListener('click', () => {
    if (b.dataset.gmact === 'ok') {
      const keep = ed.sel;
      ed.sel = { start: st.start, end: st.end };
      const n = sim ? ed.simSelection(st.digits) : ed.fillSelection(st.fill);
      ed.sel = keep;
      toast(sim ? `${n} か所に #SCROLL を置きました` : `${n} 個置きました`);
    }
    gimEdit = null;
    closeSheet();
    updateSelBar();
    view.invalidate();
  }));
  preview();
}

// ---------- ストロボ ----------

/** 前に使った設定（種類・fps・付け方・桁数を次も使う） */
let strobeLast: StrobeOpts = { kind: 'bar', fps: 60, from: 0, to: 0, mode: 'linear', digits: 3 };
let strobeEdit: { start: number; end: number; o: StrobeOpts } | null = null;

function renderStrobeSheet(body: HTMLElement) {
  const st = strobeEdit!;
  const o = st.o;
  $('sheetTitle').textContent = 'ストロボ';
  const seg = (key: string, items: [string, string][], cur: string) =>
    `<div class="btns grad-seg" style="grid-template-columns: repeat(${items.length}, minmax(0, 1fr))">${items.map(([v, label]) => `<button data-sset="${key}" data-v="${v}" class="${v === cur ? 'primary' : ''}">${label}</button>`).join('')}</div>`;
  const inp = (key: string, label: string, v: number) =>
    `<label class="field stb-f"><span>${label}</span><input type="text" inputmode="decimal" autocapitalize="off" autocomplete="off" data-s="${key}" value="${v}"></label>`;
  body.innerHTML = `
    <div class="grad-layout">
      <div class="grad-form">
        ${seg('kind', [['bar', '小節線'], ['roll', '連打'], ['bigRoll', '大連打']], o.kind)}
        <div class="stb-grid">${inp('fps', 'fps', o.fps)}${inp('digits', '小数の桁数', o.digits)}${inp('from', '開始値', o.from)}${inp('to', '終了値', o.to)}</div>
        ${seg('mode', [['linear', '等差'], ['geometric', '等比'], ['count', '本数']], o.mode)}
        <div class="stb-chips" id="stbChips"></div>
        <div class="btns">
          <button data-sact="cancel">やめる</button>
          <button data-sact="ok" class="primary">置く</button>
        </div>
      </div>
      <div class="grad-tja">
        <div class="grad-tja-head" id="stbHead"></div>
        <pre id="gradTja"></pre>
      </div>
    </div>`;
  const ok = body.querySelector<HTMLButtonElement>('[data-sact="ok"]')!;
  const fmt = (v: number) => String(Math.round(v * 10) / 10);
  const preview = () => {
    const info = strobeValid(o) ? strobeInfo(ed.mainCourse, st.start, st.end, ed.chart.bpm, o) : null;
    const can = !!info && info.frames > 0;
    ok.disabled = !can;
    const chips: string[] = [];
    if (info) {
      chips.push(info.ns.map((n) => `1/${n}`).join('・'));
      if (o.mode === 'count') {
        const [v0, v1] = info.scroll.map((v) => String(Number(v.toFixed(Math.min(6, o.digits)))));
        chips.push(v0 === v1 ? `#SCROLL ${v0}` : `#SCROLL ${v0} → ${v1}`);
      } else {
        const [c0, c1] = info.count.map(fmt);
        chips.push(c0 === c1 ? `${c0}本` : `${c0} → ${c1}本`);
      }
      const [d0, d1] = info.drift.map((d) => d.toFixed(1));
      chips.push(d0 === d1 ? `ずれ ${d0}px` : `ずれ ${d0} → ${d1}px`);
      if (info.delay) chips.push('#DELAY');
    }
    body.querySelector<HTMLElement>('#stbChips')!.innerHTML = chips.map((t) => `<span>${esc(t)}</span>`).join('');
    const pre = body.querySelector<HTMLElement>('#gradTja')!;
    const headEl = body.querySelector<HTMLElement>('#stbHead')!;
    if (!can) { pre.textContent = ''; headEl.textContent = ''; return; }
    const c = JSON.parse(JSON.stringify(ed.mainCourse)) as ECourse;
    const ms = measures(c, st.end + TPB * 16);
    const m1 = measureAt(ms, st.start);
    const m2 = measureAt(ms, st.end);
    const meOld = m2.start === st.end ? st.end : m2.start + m2.length;
    const before = c.events.length;
    applyStrobe(c, st.start, st.end, ed.chart.bpm, o);
    // ストロボの区間の後ろ（元の次の小節の頭）まで見せる
    const added = c.events.slice(before);
    const last = Math.max(meOld, ...added.map((e) => e.tick));
    const html = rangeTjaPreview(c, m1.start, Math.max(m1.start, last - 1));
    pre.innerHTML = html;
    headEl.textContent = m1.index === m2.index ? `${m1.index + 1}` : `${m1.index + 1}〜${m2.index + 1}`;
  };
  body.querySelectorAll<HTMLButtonElement>('[data-sset]').forEach((b) => b.addEventListener('click', () => {
    const key = b.dataset.sset!;
    if (key === 'kind') o.kind = b.dataset.v as StrobeOpts['kind'];
    if (key === 'mode') {
      const m = b.dataset.v as StrobeOpts['mode'];
      // 本数とほかを切り替えたら、開始値・終了値を #SCROLL ⇔ 本数（N ÷ 値）に直す
      if ((m === 'count') !== (o.mode === 'count')) {
        const n = strobeN(ed.timing.bpmAt(st.start), o.fps > 0 ? o.fps : 60);
        const conv = (v: number) => (v ? Number((n / v).toFixed(3)) : v);
        o.from = conv(o.from);
        o.to = conv(o.to);
        body.querySelector<HTMLInputElement>('input[data-s="from"]')!.value = String(o.from);
        body.querySelector<HTMLInputElement>('input[data-s="to"]')!.value = String(o.to);
      }
      o.mode = m;
    }
    body.querySelectorAll<HTMLButtonElement>(`[data-sset="${key}"]`).forEach((x) => x.classList.toggle('primary', x === b));
    preview();
  }));
  body.querySelectorAll<HTMLInputElement>('input[data-s]').forEach((inp) => inp.addEventListener('input', () => {
    const key = inp.dataset.s as 'fps' | 'digits' | 'from' | 'to';
    const v = Number(inp.value.trim());
    if (inp.value.trim() === '' || !Number.isFinite(v)) { ok.disabled = true; return; }
    if (key === 'digits') o.digits = Math.max(0, Math.min(6, Math.round(v)));
    else o[key] = v;
    preview();
  }));
  body.querySelectorAll<HTMLButtonElement>('[data-sact]').forEach((b) => b.addEventListener('click', () => {
    if (b.dataset.sact === 'ok') {
      if (b.disabled) return;
      const keep = ed.sel;
      ed.sel = { start: st.start, end: st.end };
      const r = ed.strobeSelection(o);
      ed.sel = keep;
      strobeLast = { ...o };
      if (r) toast(`${r.frames} コマ置きました`);
    }
    strobeEdit = null;
    closeSheet();
    updateSelBar();
    view.invalidate();
  }));
  preview();
}

// ---------- 譜面情報 ----------

/** 譜面情報を出す譜面（エディタの今の譜面か、曲選択で選んだ曲）と難易度、曲の長さ（秒） */
let analysisOf: { chart: EChart; course: number; length: number; branch?: BranchNo } | null = null;
/** 譜面画像の URL（作り直すときに前のものを空ける） */
let analysisBlob = '';
/** 譜面情報の「譜面の流れ」の後片付け */
let disposeTimeline: (() => void) | null = null;

function openAnalysis() {
  analysisOf = { chart: ed.chart, course: ed.courseIndex, length: audio.buffer ? audio.musicDuration : 0 };
  openSheet('analysis');
}

const COURSE_JA: Record<string, string> = { Easy: 'かんたん', Normal: 'ふつう', Hard: 'むずかしい', Oni: 'おに', Edit: 'おに（裏）' };
/** 1:52.340 のような時間 */
const fmtSec3 = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(3).padStart(6, '0')}`;
const fmtNum = (n: number) => n.toLocaleString('ja-JP');
/** BPM の表示（小数は 3 桁まで） */
const fmtBpm = (b: number) => String(Number(b.toFixed(3)));

function renderAnalysisSheet(body: HTMLElement) {
  disposeTimeline?.();
  disposeTimeline = null;
  const A = analysisOf!;
  const chart = A.chart;
  const ci = Math.max(0, Math.min(A.course, chart.courses.length - 1));
  const main = chart.courses[ci];
  $('sheetTitle').textContent = '譜面情報';
  if (!main) { body.innerHTML = '<p class="note">難易度がありません</p>'; return; }
  // 譜面分岐: 分岐ごとに通したときの数
  const hasBr = !!main.branches?.length;
  // 普通（0）の branchPath は分岐の区間ごと全部を持ったままなので、区間を外して普通譜面だけにする
  const pathOf = (k: BranchNo): ECourse => (k ? branchPath(main, k) : { ...main, branches: undefined });
  const course = hasBr ? pathOf(A.branch ?? 0) : main;
  const a = analyzeCourse(chart, course);
  const sum = (xs: number[]) => xs.reduce((p, q) => p + q, 0);
  const donAll = a.don + a.bigDon;
  const donPct = a.notes ? (donAll / a.notes) * 100 : 50;
  const sub = chart.subtitle.replace(/^--/, '');
  // 上の帯: 曲名と難易度の切り替え（スクロールしても消えない）
  const tabs = chart.courses.map((c, i) => `<button data-an-course="${i}" class="an-tab hd-${esc(c.name.toLowerCase())} ${i === ci ? 'on' : ''}"><span>${esc(COURSE_JA[c.name] ?? c.name)}</span><b>★${c.level}</b></button>`).join('');
  $('sheetTitle').innerHTML = `<span class="an-ttl"><b>${esc(chart.title || '（無題）')}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</span><span class="an-tabs">${tabs}</span>`;
  $('sheetTitle').querySelectorAll<HTMLButtonElement>('[data-an-course]').forEach((b) => b.addEventListener('click', () => {
    A.course = Number(b.dataset.anCourse);
    renderAnalysisSheet(body);
  }));
  /** 名前の下に数字（視線が横に飛ばないように） */
  const item = (k: string, v: string, cls = '') => `<div class="an-st ${cls}"><span>${k}</span><b>${v}</b></div>`;
  const unit = (u: string) => `<small>${u}</small>`;
  // BPM: 最低〜最高（基本 BPM = いちばん長く流れている BPM）
  const bpmText = a.bpmMin === a.bpmMax ? fmtBpm(a.bpmMin) : `${fmtBpm(a.bpmMin)}〜${fmtBpm(a.bpmMax)}(${fmtBpm(a.bpmMain)})`;
  const hasRB = a.rolls.length > 0 || a.balloons.length > 0;
  // 分岐ごとのノーツ数（押すとその分岐の数字にする）
  const brRow = hasBr
    ? `<div class="an-st"><span>分岐ごとのノーツ数</span><b class="an-brs">${BRANCH_NAME.map((n, k) => `<button data-an-br="${k}" class="br-${k} ${(A.branch ?? 0) === k ? 'on' : ''}">${n} ${fmtNum(analyzeCourse(chart, pathOf(k as BranchNo)).notes)}</button>`).join('')}</b></div>`
    : '';
  const card = (title: string, inner: string, cls = '', extra = '') => `<section class="an-p an-c ${cls}"><h3>${title}${extra}</h3><div class="an-cb">${inner}</div></section>`;
  const rate = `<span class="an-rate">
      <small>秒速</small>
      <button data-rate="-1" aria-label="秒速を下げる">−</button>
      <input type="number" id="anRate" min="1" max="60" step="0.5" inputmode="decimal" value="${settings.rollRate}">
      <button data-rate="1" aria-label="秒速を上げる">＋</button>
    </span>`;
  body.innerHTML = `
    <div class="an-cards ${hasRB ? 'three' : ''}">
      ${card('曲', `${item('演奏時間', fmtSec3(a.playTime))}${item('BPM', bpmText)}${item('小節数', String(a.measureCount))}`)}
      ${card('ノーツ', `${item('総ノーツ数', fmtNum(a.notes))}${item('天井スコア', fmtNum(a.ceiling))}${item('平均密度', `${a.density.toFixed(2)}${unit('打/秒')}`)}
        <div class="an-st an-ratio"><span>ドン : カッ</span><b><em class="don">${donPct.toFixed(1)}%</em> : <em class="ka">${(100 - donPct).toFixed(1)}%</em></b><div class="an-bar"><i style="width:${donPct.toFixed(2)}%"></i></div></div>${brRow}`)}
      ${hasRB ? card('連打・風船', '<div id="anSum"></div>') : ''}
    </div>
    ${card('譜面の流れ', '<div class="an-timeline" id="anTimeline"></div>', 'an-flow')}
    ${hasRB ? card('連打・風船の内訳', '<div class="an-det" id="anDet"></div>', '', rate) : ''}
    ${card('譜面画像', '<div class="an-img" id="anImg"></div>', 'an-imgp', '<span class="an-imgbtn"><button data-an-img="save" class="primary">画像を保存</button></span>')}`;

  /** 連打・風船: 上のまとめ（本数に関係なく同じ大きさ）と、1 本ずつの内訳（連打は左・風船は右、1 行に 1 本） */
  const paintSim = () => {
    const r = simulateRolls(a, settings.rollRate);
    const sumEl = document.getElementById('anSum');
    if (sumEl) {
      const parts: string[] = [];
      if (a.rolls.length) parts.push(item(`連打 ${a.rolls.length}本`, `<em class="roll">${sum(a.rolls.map((x) => x.sec)).toFixed(3)}${unit('秒')}</em> → ${fmtNum(r.rollHits)}${unit('打')}`));
      if (a.balloons.length) {
        const all = r.popped === a.balloons.length;
        parts.push(item(`風船 ${a.balloons.length}個`, `<em class="balloon">${fmtNum(sum(a.balloons.map((x) => x.hits)))}${unit('打')}</em> → 割れる <em class="${all ? 'pop' : 'miss'}">${r.popped}</em>${unit(`/${a.balloons.length}`)}`));
      }
      parts.push(item('スコア（全良）', fmtNum(a.ceiling - r.balloonLoss + r.rollScore)));
      sumEl.innerHTML = parts.join('');
    }
    const det = document.getElementById('anDet');
    if (det) {
      const bar = (n: number) => `${n}${unit('小節')}`;
      const col = (title: string, cls: string, rows: string) => `<div class="an-dc ${cls}"><div class="an-dh">${title}</div>${rows}</div>`;
      const rolls = a.rolls.map((x, i) => `<div class="an-dr"><i>${i + 1}</i><span>${bar(x.bar)}</span><span>${x.sec.toFixed(3)}${unit('秒')}</span><b>${r.roll[i]}${unit('打')}</b></div>`).join('');
      const balloons = a.balloons.map((x, i) => {
        const ok = r.balloon[i] >= x.hits;
        return `<div class="an-dr ${ok ? '' : 'miss'}"><i>${i + 1}</i><span>${bar(x.bar)}</span><span>${x.hits}${unit('打')}・${x.sec.toFixed(2)}${unit('秒')}</span><b>${ok ? '割れる' : `あと ${x.hits - r.balloon[i]}`}</b></div>`;
      }).join('');
      det.innerHTML = `${a.rolls.length ? col(`連打 ${a.rolls.length}本`, 'roll', rolls) : '<div></div>'}${a.balloons.length ? col(`風船 ${a.balloons.length}個`, 'balloon', balloons) : '<div></div>'}`;
    }
  };
  paintSim();
  const rateIn = body.querySelector<HTMLInputElement>('#anRate');
  const setRate = (v: number) => {
    if (!(v > 0)) return;
    settings.rollRate = Math.round(Math.min(60, v) * 10) / 10;
    saveSettings();
    paintSim();
  };
  rateIn?.addEventListener('input', () => setRate(Number(rateIn.value)));
  body.querySelectorAll<HTMLButtonElement>('[data-rate]').forEach((b) => b.addEventListener('click', () => {
    setRate(Math.max(1, settings.rollRate + Number(b.dataset.rate)));
    if (rateIn) rateIn.value = String(settings.rollRate);
  }));
  body.querySelectorAll<HTMLButtonElement>('[data-an-br]').forEach((b) => b.addEventListener('click', () => {
    A.branch = Number(b.dataset.anBr) as BranchNo;
    renderAnalysisSheet(body);
  }));

  // 譜面の流れ（横のレーンと密度。時刻の位置をそろえる）
  disposeTimeline = mountTimeline(body.querySelector<HTMLElement>('#anTimeline')!, {
    course: toPlayable(chart, course), secs: a.secs, density: a.density, firstTime: a.firstTime, lastTime: a.lastTime,
  });

  // 譜面画像（重いので、画面を出してから作る）
  if (analysisBlob) URL.revokeObjectURL(analysisBlob);
  analysisBlob = '';
  let blobUrl = '';
  const name = `${(chart.title || 'chart').replace(/[\\/:*?"<>|]/g, '_')}_${course.name}.png`;
  setTimeout(() => {
    const host = document.getElementById('anImg');
    if (!host || sheet !== 'analysis') return;
    const cv = drawChartImage(chart, course);
    cv.toBlob((b) => {
      releaseCanvas(cv);
      if (!b || !document.body.contains(host)) return;
      blobUrl = analysisBlob = URL.createObjectURL(b);
      host.innerHTML = `<img src="${blobUrl}" alt="譜面画像">`;
    }, 'image/png');
  }, 30);
  body.querySelector('[data-an-img="save"]')!.addEventListener('click', async () => {
    if (!blobUrl) return;
    const b = await (await fetch(blobUrl)).blob();
    if (canNativeSave()) { void nativeSaveToast(b, name, 'image/png'); return; }
    const file = new File([b], name, { type: 'image/png' });
    // スマホは共有（写真に保存など）、パソコンはダウンロード
    const nav = navigator as Navigator & { canShare?: (d: object) => boolean };
    if (nav.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file], title: name }); return; } catch { /* やめた */ return; }
    }
    const a2 = document.createElement('a');
    a2.href = blobUrl;
    a2.download = name;
    a2.click();
  });
}

/** グラデのつなぎ目（始点・終点）をタップしたときの選択肢 */
let gradPick: { tick: number; before?: Grad; after?: Grad; inside?: Grad } | null = null;

function renderGradPickSheet(body: HTMLElement) {
  const gp = gradPick!;
  const range = (g: Grad) => `${ed.label(g.start)} 〜 ${ed.label(g.end)}`;
  const val = (g: Grad) => `${g.from} → ${g.to}`;
  $('sheetTitle').textContent = gp.inside ? 'グラデ' : gp.before && gp.after ? 'グラデのつなぎ目' : gp.before ? 'グラデの終点' : 'グラデの始点';
  const items: string[] = [];
  const pin = gp.inside && ed.eventAt('scroll', gp.tick);
  if (gp.inside) {
    items.push(`<button data-gp="inside" class="gp-item"><b>グラデを開く</b><small>${val(gp.inside)}　${range(gp.inside)}</small></button>`);
    items.push(`<button data-gp="point" class="gp-item"><b>${pin && pin.kind === 'scroll' && pin.pin ? 'この SCROLL を変える' : 'ここに SCROLL を置く'}</b></button>`);
  } else {
  if (gp.before) items.push(`<button data-gp="before" class="gp-item"><b>前のグラデを開く</b><small>${val(gp.before)}　${range(gp.before)}</small></button>`);
  if (gp.after) items.push(`<button data-gp="after" class="gp-item"><b>後ろのグラデを開く</b><small>${val(gp.after)}　${range(gp.after)}</small></button>`);
  if (!gp.after) items.push(`<button data-gp="new" class="gp-item"><b>ここから新しいグラデ</b></button>`);
  else if (!gp.before) items.push(`<button data-gp="new" class="gp-item"><b>ここまでの新しいグラデ</b></button>`);
  items.push(`<button data-gp="point" class="gp-item"><b>ここに SCROLL を置く</b></button>`);
  }
  body.innerHTML = `<div class="gp-list">${items.join('')}</div>`;
  // タップで開いた直後に、そのタップから来るクリックがちょうど指の下のボタンを押してしまわないように
  const openedAt = performance.now();
  body.querySelectorAll<HTMLButtonElement>('[data-gp]').forEach((b) => b.addEventListener('click', () => {
    if (performance.now() - openedAt < 350) return;
    const k = b.dataset.gp;
    const g = k === 'before' ? gp.before : k === 'after' ? gp.after : k === 'inside' ? gp.inside : undefined;
    gradPick = null;
    if (g) {
      gradEdit = { grad: { ...g }, old: g };
      openSheet('grad');
    } else if (k === 'new') {
      closeSheet();
      ed.startScrollAt(gp.tick);
    } else if (k === 'point') {
      closeSheet();
      openPoint('scroll', gp.tick);
    }
  }));
}

/** 設定画面で編集中のグラデ */
let gradEdit: { grad: Grad; old?: Grad } | null = null;

let saveTimer = 0;
/** 開いている曲（ライブラリの id） */
let currentSongId: string | null = null;
/** 開いている曲を保存する（audio を渡したときは音源も） */
async function persist(audioFile?: AudioFile | null) {
  clearTimeout(saveTimer);
  // 曲を開いていないとき（曲選択の画面だけのとき）は保存しない
  if (!currentSongId) return;
  // 音源を読み込み中（まだ無い）ときは、覚えている長さを変えない
  await saveSong(currentSongId, { chart: ed.chart, courseIndex: ed.courseIndex }, audioFile, audio.buffer ? audio.musicDuration : undefined);
}
/** 音源のファイル名を WAVE: に合わせる（曲の情報や TJA のテキストで WAVE: を変えたとき） */
function syncAudioName() {
  const a = ed.audio;
  const w = ed.chart.wave;
  if (!a || !w || w === a.name) return;
  // WAVE: の書き方はそのまま（TJA のテキストを変えない）。音源のファイル名だけ合わせる
  const name = isVideoName(a.name) ? a.name : oggName(w);
  if (name === a.name) return;
  ed.audio = { name, data: a.data };
  void persist(ed.audio);
}
ed.onChange((structural) => {
  view.invalidate();
  updateHeader();
  if (structural) {
    collab.onEdit();
    if (!collab.active) syncAudioName();
    rebuildHits();
    updateSelBar();
    clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => void persist(), 600);
    refreshSheet();
    syncBranches();
  }
});

// ---------- 譜面分岐（エディタ） ----------

const BR_SHORT = ['N', 'E', 'M'];
const BR_TYPE: Record<EBranch['type'], string> = { p: '精度', r: '連打', s: 'スコア' };
const brCtl = document.createElement('div');
brCtl.className = 'br-ctl hidden';
brCtl.innerHTML = `${BR_SHORT.map((t, k) => `<button data-br="${k}" class="br-${k}">${t}</button>`).join('')}<button data-br="stack" class="br-stack" aria-label="分岐を並べる"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="5"/><rect x="3" y="15" width="18" height="5"/><path d="M3 12h18" stroke-dasharray="2 2"/></svg></button>`;
$('editor').parentElement!.appendChild(brCtl);
brCtl.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-br]');
  if (!b) return;
  if (b.dataset.br === 'stack') {
    settings.brStack = !settings.brStack;
    saveSettings();
    syncBranches(true);
    return;
  }
  ed.setBranch(Number(b.dataset.br) as BranchNo);
});
/** 下に並べたほかの分岐をタップしたら、その分岐を開く */
{
  const collabTap = view.onGhostTap;
  view.onGhostTap = (id) => (id.startsWith('br:') ? ed.setBranch(Number(id.slice(3)) as BranchNo) : collabTap(id));
}

/** 選んだ範囲が、今ある区間に重なるか */
let brGhostKey = '';
const brGhostCache: ({ fp: string; bpm: number; offset: number; chart: EChart } | undefined)[] = [];
/** 譜面の中身の目印（音符・命令の位置と値） */
function brPrint(c: ECourse) {
  let h = 0;
  const mix = (v: number) => { h = (Math.imul(h ^ v, 2654435761) + 0x9e3779b9) | 0; };
  for (const n of c.notes) { mix(n.tick); mix(n.type.length * 7 + n.type.charCodeAt(0)); mix(n.endTick ?? -1); mix(n.hits ?? -1); }
  for (const e of c.events) { mix(e.tick); mix(e.kind.charCodeAt(0) + e.kind.length * 31); const v = e as { value?: number; on?: boolean; num?: number; den?: number; im?: number; text?: string }; mix(Math.round((v.value ?? 0) * 1e6)); mix(v.on ? 1 : 0); mix(v.num ?? 0); mix(v.den ?? 0); mix(Math.round((v.im ?? 0) * 1e6)); mix(v.text?.length ?? 0); }
  return `${c.notes.length}|${c.events.length}|${h}|${c.scrollMode ?? ''}`;
}
/** 区間・分岐の切り替え・下に並べる分岐を、譜面に合わせる */
function syncBranches(force = false) {
  const main = ed.mainCourse;
  const bs = (!collab.active && main?.branches) || [];
  if (!bs.length && ed.branch) ed.branch = 0;
  view.branches = bs.map((b) => ({ a: b.start, b: b.end, label: branchLabel(b) }));
  view.branchNo = ed.branch;
  brCtl.classList.toggle('hidden', !bs.length);
  brCtl.querySelectorAll<HTMLButtonElement>('[data-br]').forEach((b) => b.classList.toggle('on', b.dataset.br === 'stack' ? settings.brStack : Number(b.dataset.br) === ed.branch));
  if (collab.active) return;
  // ほかの分岐を下に並べる（区間の外は暗く）
  const key = bs.length && settings.brStack ? `${ed.branch}|${ed.courseIndex}|${ed.undoCount}` : '';
  if (!force && key === brGhostKey) return;
  brGhostKey = key;
  if (!key) {
    if (view.ghosts.some((g) => g.id.startsWith('br:'))) view.ghosts = [];
    view.invalidate();
    return;
  }
  const rows: GhostRow[] = [];
  for (const k of [0, 1, 2] as BranchNo[]) {
    if (k === ed.branch) continue;
    const path = k ? branchPath(main, k) : { ...main, branches: undefined };
    // 中身が前と同じなら、前の譜面をそのまま使う（描くための表を作り直さない）
    const fp = brPrint(path);
    const old = brGhostCache[k];
    const chart: EChart = old && old.fp === fp && old.bpm === ed.chart.bpm && old.offset === ed.chart.offset ? old.chart : { ...ed.chart, courses: [path] };
    brGhostCache[k] = { fp, bpm: ed.chart.bpm, offset: ed.chart.offset, chart };
    // 並べるときは譜面（chart）から描くので、秒の表は作らない
    rows.push({
      id: `br:${k}`, name: BRANCH_NAME[k], color: BRANCH_COLOR[k], main: false,
      notes: [], bars: [], chart,
      focus: bs.map((b) => [b.start, b.end] as [number, number]),
    });
  }
  view.ghosts = rows;
  view.invalidate();
}

/** 区間の条件の画面 */
/** 分岐の印の文字（強制分岐は分岐先） */
const FORCE_NAME = ['普通', '玄人', '達人'];
function branchLabel(b: EBranch): string {
  const f = forcedOf(b);
  return f !== null ? `強制 ${FORCE_NAME[f]}` : `${BR_TYPE[b.type]} ${b.x}/${b.y}`;
}

/** 分岐の設定（始まりの位置だけで決める。old があれば変更） */
let brEdit: { at: number; old?: EBranch; type: EBranch['type'] | 'f'; x: number; y: number; force: BranchNo; pre: boolean } | null = null;

/** 位置 tick の小節に分岐を置く・変える画面を開く */
function openBranchAt(tick: number) {
  const head = ed.branchHead(tick);
  const old = ed.branchAt(head);
  openBranchEdit(old, head);
}
function openBranchEdit(old: EBranch | undefined, at: number) {
  const f = old ? forcedOf(old) : null;
  brEdit = old
    ? { at: old.start, old, type: f !== null ? 'f' : old.type, x: f !== null ? 60 : old.x, y: f !== null ? 80 : old.y, force: f ?? 2, pre: !!preMeasureOf(ed.mainCourse, old) }
    : { at, type: 'p', x: 60, y: 80, force: 2, pre: true };
  openSheet('branch');
}
const brCfg = (b: NonNullable<typeof brEdit>) =>
  b.type === 'f' ? { type: 'p' as const, x: FORCE_COND[b.force][0], y: FORCE_COND[b.force][1], pre: b.pre } : { type: b.type, x: b.x, y: b.y, pre: b.pre };

function renderBranchSheet(body: HTMLElement) {
  const st = brEdit!;
  $('sheetTitle').textContent = '分岐';
  const seg = (key: string, items: [string, string][], cur: string) =>
    `<div class="btns grad-seg" style="grid-template-columns: repeat(${items.length}, minmax(0, 1fr))">${items.map(([v, label]) => `<button data-bset="${key}" data-v="${v}" class="${v === cur ? 'primary' : ''}">${label}</button>`).join('')}</div>`;
  const draw = () => {
    body.innerHTML = `
    <div class="grad-layout">
      <div class="grad-form">
        ${seg('type', [['p', '精度'], ['r', '連打'], ['s', 'スコア'], ['f', '強制']], st.type)}
        ${st.type === 'f'
          ? seg('force', [['0', '普通'], ['1', '玄人'], ['2', '達人']], String(st.force))
          : `<label class="field"><span>玄人</span><input type="number" inputmode="decimal" step="any" data-bv="x" value="${st.x}"></label>
             <label class="field"><span>達人</span><input type="number" inputmode="decimal" step="any" data-bv="y" value="${st.y}"></label>`}
        <h3>判定</h3>
        ${seg('pre', [['0', '1小節前'], ['1', '直前']], st.pre ? '1' : '0')}
        <div class="btns${st.old ? ' three' : ''}">
          ${st.old ? '<button data-bact="del">消す</button>' : ''}
          <button data-bact="cancel">やめる</button>
          <button data-bact="ok" class="primary">${st.old ? '変更' : '置く'}</button>
        </div>
      </div>
      <div class="grad-tja">
        <div class="grad-tja-head">${ed.measureOf(st.at).index + 1}</div>
        <pre id="gradTja"></pre>
      </div>
    </div>`;
    body.querySelectorAll<HTMLButtonElement>('[data-bset]').forEach((x) => x.addEventListener('click', () => {
      const k = x.dataset.bset;
      const v = x.dataset.v!;
      if (k === 'type') st.type = v as typeof st.type;
      else if (k === 'force') st.force = Number(v) as BranchNo;
      else if (k === 'pre') st.pre = v === '1';
      draw();
    }));
    body.querySelectorAll<HTMLInputElement>('input[data-bv]').forEach((inp) => inp.addEventListener('input', () => {
      const v = Number(inp.value);
      if (inp.value.trim() === '' || !Number.isFinite(v)) return;
      if (inp.dataset.bv === 'x') st.x = v;
      else st.y = v;
      preview();
    }));
    body.querySelectorAll<HTMLButtonElement>('[data-bact]').forEach((x) => x.addEventListener('click', () => {
      const act = x.dataset.bact;
      if (act === 'ok') {
        const b = ed.placeBranch(st.at, brCfg(st), st.old);
        if (!b) return;
        ed.clearSelection();
        ed.setBranch(ed.branch);
      } else if (act === 'del' && st.old) ed.removeBranch(st.old);
      brEdit = null;
      closeSheet();
      updateSelBar();
      view.invalidate();
    }));
    preview();
  };
  const preview = () => {
    // 置いたあとの .tja（分岐の前の小節から、分岐の区間の終わりまで）
    const tmp = new Editor(JSON.parse(JSON.stringify(ed.chart)) as EChart);
    tmp.selectCourse(ed.courseIndex);
    const old = st.old ? tmp.mainCourse.branches?.find((b) => b.start === st.old!.start) : undefined;
    const b = tmp.placeBranch(st.at, brCfg(st), old);
    const pre = document.getElementById('gradTja');
    if (!b || !pre) return;
    const c = tmp.mainCourse;
    const text = ['#START', ...writeCourseBody(c), '#END'].join('\n');
    const lines = text.split('\n');
    const k = (c.branches ?? []).indexOf(b);
    let li = -1;
    for (let i = 0, n = -1; i < lines.length; i++) if (lines[i].startsWith('#BRANCHSTART') && ++n === k) { li = i; break; }
    if (li < 0) return;
    // 前の小節の頭（2 つ前の「,」の次の行）から
    let from = li;
    for (let commas = 0; from > 1; from--) { if (lines[from - 1].trim().endsWith(',')) { if (++commas === 2) break; } }
    // 分岐の終わり（#BRANCHEND か次の #BRANCHSTART）のあと 1 小節まで
    let to = li + 1;
    while (to < lines.length && !lines[to].startsWith('#BRANCHEND') && !lines[to].startsWith('#BRANCHSTART') && lines[to] !== '#END') to++;
    if (lines[to]?.startsWith('#BRANCHEND')) to++;
    while (to < lines.length && lines[to] !== '#END' && !lines[to].startsWith('#BRANCHSTART')) { to++; if (lines[to - 1].trim().endsWith(',')) break; }
    pre.innerHTML = tjaLinesHtml(text, tjaMarks(text), from, to);
  };
  draw();
}

// ---------- キーボード（PC） ----------

const KEY_TOOLS: Record<string, Tool> = {
  Digit1: 'don', Digit2: 'ka', Digit3: 'bigDon', Digit4: 'bigKa',
  Digit5: 'roll', Digit6: 'bigRoll', Digit7: 'balloon',
};

/** Alt を押してから、ほかのキーを押していない（離したら大音符にする） */
let altSolo = false;
window.addEventListener('keydown', (e) => { if (e.code !== 'AltLeft' && e.code !== 'AltRight') altSolo = false; }, true);
window.addEventListener('keyup', (e) => {
  if (e.code !== 'AltLeft' && e.code !== 'AltRight') return;
  e.preventDefault();
  const solo = altSolo;
  altSolo = false;
  const t = e.target;
  if (!solo || t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement) return;
  if (play.isActive || !$('sheet').classList.contains('hidden') || !$('home').classList.contains('hidden')) return;
  toggleBigAtPos();
});
window.addEventListener('keydown', (e) => {
  const t = e.target;
  if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement) return;
  if (play.isActive || !$('sheet').classList.contains('hidden') || !$('home').classList.contains('hidden')) return;
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.code === 'KeyZ') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
  // 再生速度: Z で遅く、C で速く（1.0・0.75・0.5・0.25）
  if (!mod && !e.altKey && (e.code === 'KeyZ' || e.code === 'KeyC')) { e.preventDefault(); stepRate(e.code === 'KeyC' ? 1 : -1); return; }
  if (mod && e.code === 'KeyY') { e.preventDefault(); redo(); return; }
  if (mod && (e.code === 'KeyC' || e.code === 'KeyX' || e.code === 'KeyV')) {
    if (e.code !== 'KeyV' && !ed.sel) return;
    e.preventDefault();
    if (e.code === 'KeyV' && ed.tool !== 'select') setTool('select');
    selAction(e.code === 'KeyC' ? 'copy' : e.code === 'KeyX' ? 'cut' : 'paste');
    return;
  }
  if ((e.code === 'Delete' || e.code === 'Backspace') && ed.sel) { e.preventDefault(); selAction('del'); return; }
  if (e.code === 'Escape' && ed.sel) { selAction('clear'); return; }
  if (mod) return;
  if (e.code === 'Space') { e.preventDefault(); playing ? stopPlayback() : void startPlayback(); return; }
  // 置く: 面 F・J（ドン）、縁 D・K（カッ）、R 連打（もう一度で終点）、E 風船。Alt を押しながらで大音符。Tab で範囲選択（始点 → 終点）
  const big = e.altKey;
  const PLACE: Record<string, Tool> = {
    KeyF: big ? 'bigDon' : 'don', KeyJ: big ? 'bigDon' : 'don',
    KeyD: big ? 'bigKa' : 'ka', KeyK: big ? 'bigKa' : 'ka',
    KeyR: big ? 'bigRoll' : 'roll', KeyE: 'balloon', Tab: 'select',
  };
  if (PLACE[e.code] && !e.repeat) { e.preventDefault(); keyPlace(PLACE[e.code]); return; }
  // Alt だけ（離したとき）: 判定枠の位置の音符を大音符に（大音符なら元に）。連打も
  if (e.code === 'AltLeft' || e.code === 'AltRight') { e.preventDefault(); if (!e.repeat) altSolo = true; return; }
  if (KEY_TOOLS[e.code]) { setTool(KEY_TOOLS[e.code]); return; }
  const move = (ticks: number) => {
    e.preventDefault();
    stopPlayback();
    view.pos = Math.max(ed.minPos, Math.round(ed.snapView(view.pos) + ticks));
    view.invalidate();
  };
  if (e.code === 'ArrowRight') move(ed.step);
  else if (e.code === 'ArrowLeft') move(-ed.step);
  // 上下の矢印: 間隔（グリッド）を変える
  else if (e.code === 'ArrowUp') { e.preventDefault(); stepDivisor(1); }
  else if (e.code === 'ArrowDown') { e.preventDefault(); stepDivisor(-1); }
  else if (e.code === 'PageUp') move(ed.measureOf(view.pos).length);
  else if (e.code === 'PageDown') move(-ed.measureOf(Math.max(0, view.pos - 1)).length);
  else if (e.code === 'Home') move(-view.pos);
  else if (e.code === 'Equal') view.setZoom(view.zoom * 1.25);
  else if (e.code === 'Minus') view.setZoom(view.zoom / 1.25);
});

/** キーで置く位置（再生中は今の再生位置、止まっているときは判定枠の位置。グリッドに寄せる） */
function keyTick() {
  const raw = playing ? ed.timing.timeToTick(audio.now()) : view.pos;
  return Math.max(0, ed.snap(raw));
}

/** キーで音符を置く・消す（タップと同じ。連打・風船・範囲選択は 2 回で始点と終点） */
function keyPlace(tool: Tool) {
  if (ed.tool !== tool) setTool(tool);
  view.onTap(keyTick(), 1);
  view.invalidate();
}

/** 判定枠の位置の音符を大音符にする（大音符なら元に戻す） */
function toggleBigAtPos() {
  const tick = keyTick();
  const n = ed.course.notes.find((x) => x.tick === tick) ?? ed.course.notes.find((x) => x.endTick !== undefined && x.tick <= tick && tick <= x.endTick);
  if (!n) return;
  const SWAP: Partial<Record<string, ENote['type']>> = { don: 'bigDon', bigDon: 'don', ka: 'bigKa', bigKa: 'ka', roll: 'bigRoll', bigRoll: 'roll' };
  const to = SWAP[n.type];
  if (!to) return;
  if (collab.active && !collab.canTap(n.tick)) return;
  ed.mutate(() => { n.type = to; });
}

// ---------- シート ----------

type SheetKind = 'info' | 'settings' | 'events' | 'grad' | 'sim' | 'fill' | 'strobe' | 'point' | 'evlist' | 'tempo' | 'cut' | 'gpick' | 'analysis' | 'branch';
let sheet: SheetKind | null = null;

function openSheet(kind: SheetKind) {
  stopPlayback();
  stopTempoPreview();
  sheet = kind;
  $('sheet').classList.remove('hidden');
  // TJA の画面は縦いっぱいに使う
  $('sheet').classList.toggle('tja', kind === 'events');
  // グラデの設定は縦いっぱい・横広めで、左に設定、右に .tja の書き方
  $('sheet').classList.toggle('grad', kind === 'grad' || kind === 'sim' || kind === 'fill' || kind === 'strobe' || kind === 'branch');
  // BPM・OFFSET の画面は画面いっぱい
  $('sheet').classList.toggle('tempo', kind === 'tempo' || kind === 'cut');
  // 譜面情報は縦いっぱい・横広め
  $('sheet').classList.toggle('info', kind === 'analysis' || kind === 'settings');
  // 譜面情報は画面いっぱいに、情報・譜面の流れ・譜面画像を 1 画面で
  $('sheet').classList.toggle('an', kind === 'analysis');
  document.body.classList.toggle('tja-open', kind === 'events');
  setTjaPortrait(kind === 'events');
  renderSheet();
}
/** 切り貼りで使う音源（0 = 譜面の音源、ほかは足した音源） */
let arrSources: ArrSource[] = [];
/**
 * 切り貼りの確認再生・反映で並べた音を書く所（並べ方が同じなら作り直さない）。
 * 曲の長さぶんあるので、並べ方が変わっても新しく作らずに上書きする（足りないときだけ作り直す）。
 * 編集して再生するたびに作ると、iPhone では古いものがすぐに片付かずに溜まって、アプリが落ちる
 */
let arrCache: { key: string; buf: AudioBuffer } | null = null;
/** トラックを重ねるときの作業用（arrCache と同じく使い回す） */
let arrWork: Float32Array[] | null = null;

/**
 * 画面から外したキャンバスのメモリをすぐ空ける。
 * iPhone の Safari はキャンバスのメモリの合計に上限があり、外したキャンバスも GC されるまでメモリを使い続ける。
 * 切り貼り・BPM 測定の画面は操作のたびに描き直す（キャンバスを作り直す）ので、放っておくと上限を超えて
 * 波形が描かれなくなり（動かしても変わらないように見える）、最後はアプリが落ちる
 */
const releaseCanvas = (n: Node) => {
  const list = n instanceof HTMLCanvasElement ? [n] : n instanceof Element ? [...n.querySelectorAll('canvas')] : [];
  for (const c of list) { c.width = 0; c.height = 0; }
};
new MutationObserver((recs) => { for (const r of recs) r.removedNodes.forEach(releaseCanvas); })
  .observe($('sheetBody'), { childList: true, subtree: true });

/**
 * TJA の画面は縦画面にしたい: アプリの中ではアプリに向きの固定を頼み、ブラウザでは画面の向きの固定を試す。
 * 固定できなかったら、そのまま今の向き（横画面）で出す（画面を回して出すと、キーボードの向きと合わなくなる）
 */
const touchDevice = () => matchMedia('(pointer: coarse)').matches;
// アプリが向きを固定できなかったとき
(window as unknown as { __orientResult?: (r: string, portrait: number) => void }).__orientResult = (r, portrait) => {
  if (r !== 'ok' && portrait) toast(`縦に固定できませんでした（${r}）`);
};
function setTjaPortrait(on: boolean) {
  const rn = (window as unknown as { ReactNativeWebView?: { postMessage(s: string): void } }).ReactNativeWebView;
  rn?.postMessage(JSON.stringify({ type: 'orient', portrait: on }));
  const so = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
  if (!rn && touchDevice()) {
    if (on) so?.lock?.('portrait').catch(() => {});
    else try { so?.unlock?.(); } catch { /* 固定できない */ }
  }
}

function closeSheet() {
  settingsShownTab = null;
  stopTempoPreview();
  stopArrPlay();
  // 切り貼りで作った音・足した音源（曲の長さぶん）は持ち続けない
  arrCache = null;
  arrWork = null;
  if (sheet === 'cut') arrSources = [];
  // 閉じた画面のキャンバスも空ける
  $('sheetBody').querySelectorAll('canvas').forEach(releaseCanvas);
  disposeTimeline?.();
  disposeTimeline = null;
  sheet = null;
  document.body.classList.remove('tja-open');
  setTjaPortrait(false);
  $('sheet').classList.add('hidden');
}
function refreshSheet() {
  if (!sheet) return;
  // 入力中は描き直さない（フォーカスが外れるため）
  if ($('sheetBody').contains(document.activeElement) && (document.activeElement instanceof HTMLInputElement || document.activeElement instanceof HTMLTextAreaElement)) return;
  // TJA のテキストは書き換え中かもしれないので、譜面が変わっても勝手に描き直さない
  if (sheet === 'events' && document.getElementById('tjaText')) return;
  if (sheet === 'grad' || sheet === 'sim' || sheet === 'fill' || sheet === 'strobe' || sheet === 'point' || sheet === 'tempo' || sheet === 'cut' || sheet === 'gpick' || sheet === 'analysis' || sheet === 'branch') return;
  if (sheet === 'evlist') { renderSheet(); return; }
  renderSheet();
}

$('sheetClose').addEventListener('click', closeSheet);
// TJA の文字の太さ（ふつう / 太字）。入力欄と色付きの文字の両方を同じ太さにする
const applyTjaBold = () => {
  $('sheet').classList.toggle('tja-bold', settings.tjaBold);
  $('sheetBold').classList.toggle('on', settings.tjaBold);
  $('sheetBold').setAttribute('aria-pressed', String(settings.tjaBold));
};
applyTjaBold();
$('sheetBold').addEventListener('click', () => {
  settings.tjaBold = !settings.tjaBold;
  saveSettings();
  applyTjaBold();
  scheduleTjaHl();
});
$('sheet').addEventListener('click', (e) => { if (e.target === $('sheet')) closeSheet(); });
$('btnSettings').addEventListener('click', () => { closeMenus(); openSheet('settings'); });

/** TNDE スキンの設定画面の絵（CSS からは公開フォルダの場所が分からないので、ここで渡す） */
for (const [k, f] of [['--tnde-cfg-bg', 'cfg/bg.webp'], ['--tnde-cfg-item', 'cfg/item.webp'], ['--tnde-back', 'sel/diffBar.webp'], ['--tnde-pattern', 'sel/pattern.webp'], ['--tnde-info-bg', 'cfg/info_bg.webp'], ['--tnde-cfg-bg2', 'cfg/bg2.webp'], ...['don', 'ka', 'bigDon', 'bigKa', 'roll', 'bigRoll', 'balloon'].map((n) => [`--ed-${n}`, `ed/${n}.webp`])]) {
  document.documentElement.style.setProperty(k, `url("${new URL(`skins/tnde/${f}`, document.baseURI).href}")`);
}
function renderSheet() {
  const body = $('sheetBody');
  // TNDE スキンのときの設定画面（本家のコンフィグ画面の素材で着せ替える）
  $('sheet').classList.toggle('tnde-set', sheet === 'settings' && settings.skin === 'tnde');
  $('sheet').classList.toggle('tnde-an', sheet === 'analysis' && settings.skin === 'tnde');
  $('sheet').classList.toggle('tnde-gr', (sheet === 'grad' || sheet === 'sim' || sheet === 'fill' || sheet === 'strobe' || sheet === 'branch') && settings.skin === 'tnde');
  $('sheet').classList.toggle('tnde-b', settings.skin === 'tnde' && !!sheet && !['settings', 'analysis', 'grad', 'sim', 'fill', 'strobe', 'branch'].includes(sheet));
  if (sheet === 'info') {
    $('sheetTitle').textContent = '曲・難易度の情報';
    const c = ed.chart;
    const courses = c.courses
      .map(
        (co, i) => `<div class="item course-item cd-${esc(co.name.toLowerCase())} ${i === ed.courseIndex ? 'current' : ''}">
          <div class="grow">${esc(co.name)} ★${co.level}<div class="pos">${co.notes.length}ノーツ</div></div>
          ${i === ed.courseIndex ? '' : `<button data-course="${i}">編集する</button>`}
        </div>`,
      )
      .join('');
    body.innerHTML = `
      <h3>曲</h3>
      <label class="field"><span>タイトル</span><input type="text" data-meta="title" value="${esc(c.title)}"></label>
      <label class="field"><span>サブタイトル</span><input type="text" data-meta="subtitle" value="${esc(c.subtitle)}"></label>
      <label class="field"><span>BPM</span><input type="number" step="any" inputmode="decimal" data-meta="bpm" value="${c.bpm}"></label>
      <label class="field"><span>OFFSET (秒)</span><input type="number" step="0.001" inputmode="decimal" data-meta="offset" value="${c.offset}"></label>
      <div class="btns three">
        <button data-off="-0.01">−10ms</button><button data-off="-0.001">−1ms</button><button data-off="0.01">+10ms</button>
      </div>
      <label class="field"><span>DEMOSTART</span><input type="number" step="0.01" inputmode="decimal" data-meta="demoStart" value="${c.demoStart}"></label>
      <label class="field"><span>音源名</span><input type="text" data-meta="wave" value="${esc(c.wave)}" placeholder="${esc(ed.audio?.name ?? '曲名.ogg')}" autocomplete="off"></label>
      <label class="field"><span>譜面作者</span><input type="text" data-hdr="MAKER" value="${esc(hdrOf(c, 'MAKER'))}" autocomplete="off"></label>
      <div class="field"><span>ジャケット</span><div class="vid-row jk-row">${currentJacket ? `<img class="jk-thumb" src="${currentJacket.url}" alt="">` : ''}<b>${esc(currentJacket?.name ?? '')}</b><button data-act="pickJacket">${currentJacket ? '変える' : '選ぶ'}</button>${currentJacket ? '<button data-act="rmJacket" class="danger">外す</button>' : ''}</div></div>
      <div class="field"><span>背景の画像</span><div class="vid-row jk-row">${currentBg ? `<img class="jk-thumb bg" src="${currentBg.url}" alt="">` : ''}<b>${esc(currentBg?.name ?? '')}</b><button data-act="pickBg">${currentBg ? '変える' : '選ぶ'}</button>${currentBg ? '<button data-act="rmBg" class="danger">外す</button>' : ''}</div></div>
      ${currentVideo ? `<div class="field"><span>背景の動画</span><div class="vid-row"><b>${esc(currentVideo.name)}</b><button data-act="rmVideo" class="danger">外す</button></div></div>
      <label class="field"><span>動画のずれ (秒)</span><input type="number" step="0.01" inputmode="decimal" data-voff value="${currentVideo.offset}"></label>` : ''}

      <h3>${collab.active ? `レーン（${esc(ed.course.name)}）` : '難易度'}</h3>
      ${collab.active ? '' : `<div class="list">${courses}</div>
      <label class="field"><span>難易度名</span>
        <select data-course-name>${COURSE_NAMES.map((n) => `<option ${n === ed.course.name ? 'selected' : ''}>${n}</option>`).join('')}</select>
      </label>`}
      <label class="field"><span>レベル</span><input type="number" min="1" max="10" inputmode="numeric" data-course-level value="${ed.course.level}"></label>
      <label class="field"><span>流れ方</span>
        <select data-course-scroll>
          <option value="" ${!ed.course.scrollMode ? 'selected' : ''}>ふつう</option>
          <option value="hb" ${ed.course.scrollMode ? 'selected' : ''}>#HBSCROLL</option>
        </select>
      </label>
      ${collab.active ? '' : `<div class="btns three">
        <button data-act="addCourse">追加</button>
        <button data-act="dupCourse">複製</button>
        <button data-act="delCourse" class="danger" ${c.courses.length <= 1 ? 'disabled' : ''}>削除</button>
      </div>`}`;
  } else if (sheet === 'settings') {
    $('sheetTitle').textContent = '設定';
    const t = settingsTab;
    const pane =
      t === 'play' ? `<h4 class="st-h">叩き方</h4><div class="st-row"><span>オート</span>${autoBtn(settings.auto)}</div>${hitRow()}
          <h4 class="st-h">譜面</h4>${chartRows()}
          <h4 class="st-h">見た目</h4>${skinRow()}
          <div class="st-btns">
            <button data-act="calibrate">タイミング調整</button>
            ${!isNativeHost() && IS_IOS ? `<a class="st-link" href="${EXPO_LINK}">Expo Go で開く</a>` : ''}
          </div>`
      : t === 'prof' ? profileRows()
      : t === 'view' ? viewRows(true)
      : t === 'vol' ? volumeRows()
      : t === 'ed' ? `<div class="st-sub">表示するイベント</div>
          <div class="st-chips">${(Object.keys(EV_NAMES) as (keyof EventShow)[]).map((k) => `<label class="st-chip" style="--c:${EVENT_COLOR[k]}"><input type="checkbox" data-evshow="${k}" ${settings.evShow[k] ? 'checked' : ''}><span>${EV_NAMES[k]}</span></label>`).join('')}</div>`
      : `<div class="st-btns">
            <button data-act="backup">バックアップを書き出す</button>
            <button data-act="restore">バックアップから戻す</button>
          </div>
          <p class="st-ver"><b>v${esc(BUILD_NUM)}</b>${BUILD_DATE ? `<span>${esc(BUILD_DATE)}</span>` : ''}${isNativeHost() ? `<span>アプリ v${nativeAppVersion() || '2 以前'}</span>` : ''}</p>`;
    // タブを替えたときだけ、選んだ印をすべらせて、中身を横から出す
    const idx = SETTINGS_TABS.findIndex(([k]) => k === t);
    const from = settingsShownTab === null ? idx : SETTINGS_TABS.findIndex(([k]) => k === settingsShownTab);
    const swap = settingsShownTab !== null && settingsShownTab !== t;
    settingsShownTab = t;
    body.innerHTML = `
      <div class="st-wrap">
        <nav class="st-nav" style="--from:${from};--to:${idx}"><i class="st-ind ${swap ? 'go' : ''}" aria-hidden="true"></i>${SETTINGS_TABS.map(([k, l, d]) => `<button data-sttab="${k}" class="${k === t ? 'on' : ''}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg><span>${l}</span></button>`).join('')}</nav>
        <section class="an-card st-card st-pane ${swap ? 'swap' : ''}" data-tab="${t}" data-label="${SETTINGS_TABS[idx]?.[1] ?? ''}">${pane}</section>
      </div>`;
  } else if (sheet === 'cut') {
    renderCutSheet(body);
  } else if (sheet === 'tempo') {
    renderTempoSheet(body);
  } else if (sheet === 'evlist' && evList) {
    renderEvListSheet(body);
  } else if (sheet === 'branch' && brEdit) {
    renderBranchSheet(body);
  } else if (sheet === 'point' && pointEdit) {
    renderPointSheet(body);
  } else if (sheet === 'grad' && gradEdit) {
    renderGradSheet(body);
  } else if ((sheet === 'sim' || sheet === 'fill') && gimEdit) {
    renderGimSheet(body);
  } else if (sheet === 'strobe' && strobeEdit) {
    renderStrobeSheet(body);
  } else if (sheet === 'gpick' && gradPick) {
    renderGradPickSheet(body);
  } else if (sheet === 'analysis' && analysisOf) {
    renderAnalysisSheet(body);
  } else if (sheet === 'events') {
    // TJA のテキスト（譜面全体）。書き換えて「反映」すると譜面に反映する
    $('sheetTitle').textContent = 'TJA';
    const text = tjaText(ed.chart);
    body.innerHTML = `
      <p class="tja-status" id="tjaStatus"></p>
      <div class="tja-wrap">
        <pre class="tja-hl" aria-hidden="true"><div id="tjaHl"></div></pre>
        <div class="tja-gutter" aria-hidden="true"><div id="tjaGut"></div></div>
        <textarea id="tjaText" class="tja-text" spellcheck="false" autocapitalize="off" autocomplete="off" autocorrect="off" wrap="off"></textarea>
      </div>`;
    const ta = body.querySelector<HTMLTextAreaElement>('#tjaText')!;
    ta.value = text;
    ta.addEventListener('scroll', scheduleTjaHl, { passive: true });
    // 文字を打ったときだけ、カーソルの行がキーボードの上に見えるようにする
    ta.addEventListener('input', () => fitTjaSoon());
    tjaHl.text = '';
    tjaHl.lh = 0;
    tjaSync.last = text;
    tjaSync.session = false;
    // 今いる小節の行が見えるところまでスクロールする
    const line = tjaLineOf(text, ed.course.name, ed.measureOf(Math.max(0, view.pos)).index);
    requestAnimationFrame(() => {
      const lh = parseFloat(getComputedStyle(ta).lineHeight) || 18;
      ta.scrollTop = Math.max(0, (line - 3) * lh);
      renderTjaHl();
    });
  }
}

// キーボードを出しても TJA の画面の大きさは変えない。入力を終えたら（フォーカスが外れたら）待たずに反映する
$('sheet').addEventListener('focusout', (e) => {
  if ((e.target as HTMLElement).id === 'tjaText') {
    syncTja();
    setTimeout(fitTjaKeyboard, 60);
  }
});
window.visualViewport?.addEventListener('resize', scheduleTjaHl);

/**
 * TJA のテキストがキーボードに隠れないように。
 * 画面の大きさは変えずに、キーボードが重なっている高さ（--tja-kb）だけテキストの下に余白を足して
 * 最後の行までキーボードの上にスクロールできるようにし、カーソルのある行がキーボードの上に見えるようにスクロールする
 */
function fitTjaKeyboard(scroll = true) {
  const ta = document.getElementById('tjaText') as HTMLTextAreaElement | null;
  const sh = $('sheet');
  if (!ta || document.activeElement !== ta) {
    sh.style.removeProperty('--tja-kb');
    return;
  }
  const vv = window.visualViewport;
  const r = ta.getBoundingClientRect();
  // 見えている範囲の下端（キーボードの上端）より下にあるテキスト欄の高さ
  const visBottom = vv ? vv.offsetTop + vv.height : window.innerHeight;
  const cover = Math.max(0, Math.round(r.bottom - visBottom));
  sh.style.setProperty('--tja-kb', `${cover}px`);
  // 文字を選んでいる間・カーソルを動かしている間は、こちらでスクロールしない（指の動きと取り合いになって飛ぶ）
  if (!scroll || ta.selectionStart !== ta.selectionEnd) return;
  // カーソルのある行が、キーボードの上の見えている所に入るように
  const lh = parseFloat(getComputedStyle(ta).lineHeight) || 18;
  const padTop = parseFloat(getComputedStyle(ta).paddingTop) || 0;
  const line = ta.value.slice(0, ta.selectionStart ?? 0).split('\n').length - 1;
  const y = padTop + line * lh;
  const visH = ta.clientHeight - cover;
  const margin = lh * 1.5;
  if (y + lh + margin > ta.scrollTop + visH) ta.scrollTop = y + lh + margin - visH;
  else if (y - lh < ta.scrollTop) ta.scrollTop = Math.max(0, y - lh);
}
const fitTjaSoon = (scroll = true) => requestAnimationFrame(() => fitTjaKeyboard(scroll));
window.visualViewport?.addEventListener('resize', () => { fitTjaSoon(); setTimeout(fitTjaKeyboard, 300); });
window.visualViewport?.addEventListener('scroll', () => fitTjaSoon(false));
document.addEventListener('selectionchange', () => { if (document.activeElement?.id === 'tjaText') fitTjaSoon(false); });
$('sheet').addEventListener('focusin', (e) => {
  if ((e.target as HTMLElement).id !== 'tjaText') return;
  // キーボードが出きってからもう一度（出る途中は高さが変わっていく）
  fitTjaSoon();
  setTimeout(fitTjaKeyboard, 350);
  setTimeout(fitTjaKeyboard, 700);
});

/** TJA のテキストで、その難易度の n 小節目（0 から）がある行 */
function tjaLineOf(text: string, course: string, measure: number): number {
  const lines = text.split('\n');
  let i = lines.findIndex((l) => l.trim().toUpperCase() === `COURSE:${course}`.toUpperCase());
  if (i < 0) return 0;
  while (i < lines.length && !lines[i].trim().toUpperCase().startsWith('#START')) i++;
  let m = 0;
  for (i++; i < lines.length; i++) {
    const l = lines[i].trim();
    if (l.toUpperCase().startsWith('#END')) break;
    if (l.startsWith('#') || l === '') continue;
    if (m === measure) return i;
    m += (l.match(/,/g) ?? []).length;
  }
  return i;
}

/**
 * TJA のテキストの自動反映。軽くするための工夫:
 * - 入力のたびではなく、手を止めて 350ms たってから 1 回だけ読み込む（入力中は何もしない）
 * - 日本語の変換中（確定前）は読み込まない
 * - 前回反映したテキストと同じなら何もしない
 * - 元に戻すの記録（譜面全体の写し）は、書き始めの 1 回だけ作る
 * - 保存は譜面の変更から 600ms 後にまとめて 1 回（既存の仕組み）
 */
const tjaSync = { timer: 0, last: '', session: false, composing: false, status: '' };

function setTjaStatus(text: string, bad = false) {
  if (tjaSync.status === text) return;
  tjaSync.status = text;
  const el = document.getElementById('tjaStatus');
  if (!el) return;
  el.textContent = text;
  el.classList.toggle('bad', bad);
}

function syncTja() {
  clearTimeout(tjaSync.timer);
  const ta = document.getElementById('tjaText') as HTMLTextAreaElement | null;
  if (!ta || tjaSync.composing) return;
  const text = ta.value;
  if (text === tjaSync.last) return;
  let chart;
  try {
    chart = parseTJA(text);
  } catch (err) {
    setTjaStatus(`読み込めません: ${err instanceof Error ? err.message : String(err)}`, true);
    return;
  }
  if (!chart.courses.length) {
    setTjaStatus('#START〜#END が見つかりません', true);
    return;
  }
  tjaSync.last = text;
  ed.replaceChart(chart, !tjaSync.session);
  tjaSync.session = true;
  setTjaStatus('反映済み');
}

/**
 * 色分けの表示（入力欄の後ろに重ねた pre に、見えている行だけ色付きで描く）。
 * 入力・スクロールのたびに、次の描画のタイミングで 1 回だけ描き直す
 */
const tjaHl = { raf: 0, text: '', marks: null as ReturnType<typeof tjaMarks> | null, lh: 0 };

function scheduleTjaHl() {
  if (tjaHl.raf) return;
  tjaHl.raf = requestAnimationFrame(() => {
    tjaHl.raf = 0;
    renderTjaHl();
  });
}

function renderTjaHl() {
  const ta = document.getElementById('tjaText') as HTMLTextAreaElement | null;
  const inner = document.getElementById('tjaHl');
  if (!ta || !inner) return;
  const text = ta.value;
  if (text !== tjaHl.text || !tjaHl.marks) {
    tjaHl.text = text;
    tjaHl.marks = tjaMarks(text);
  }
  if (!tjaHl.lh) tjaHl.lh = parseFloat(getComputedStyle(ta).lineHeight) || 18;
  const lh = tjaHl.lh;
  const first = Math.max(0, Math.floor(ta.scrollTop / lh) - 4);
  const count = Math.ceil(ta.clientHeight / lh) + 8;
  inner.innerHTML = tjaLinesHtml(text, tjaHl.marks, first, first + count);
  inner.style.transform = `translate(${-ta.scrollLeft}px, ${first * lh - ta.scrollTop}px)`;
  // 左端の行番号・小節番号（横にはスクロールしない）
  const gut = document.getElementById('tjaGut');
  if (gut) {
    gut.innerHTML = tjaGutterHtml(tjaHl.marks, first, first + count);
    gut.style.transform = `translateY(${first * lh - ta.scrollTop}px)`;
  }
}

// ---------- 設定の欄（設定の画面とプレイのポーズ画面で同じものを使う） ----------

const stSwitch = (key: string, label: string, on: boolean) =>
  `<label class="st-row"><span>${label}</span><input type="checkbox" class="st-sw" data-set="${key}" ${on ? 'checked' : ''}></label>`;
/** スライダーと、数字を入れられる欄（scale = 表示の倍率。ドンの幅は % で出す） */
const stRange = (key: string, label: string, min: number, max: number, step: number, v: number, scale = 1, unit = '') =>
  `<div class="st-row st-range"><span>${label}</span><input type="range" min="${min}" max="${max}" step="${step}" data-set="${key}" value="${v}">` +
  `<label class="st-num"><input type="${key === 'speed' ? 'text' : 'number'}" inputmode="decimal" step="any" data-set="${key}" data-scale="${scale}" value="${numText(key, v * scale)}"><i>${unit}</i></label></div>`;
/** 数字の欄に出す文字（ハイスピードは難易度選択と同じ「×1.0」） */
const numText = (key: string, x: number) => (key === 'speed' ? `×${x.toFixed(1)}` : String(Number(x.toFixed(3))));
/** オートの切り替え（設定・ポーズ・難易度選択で同じ形のボタン） */
const autoBtn = (on: boolean) => `<button class="st-auto ${on ? 'on' : ''}" data-autobtn aria-pressed="${on}">オート ${on ? 'ON' : 'OFF'}</button>`;
const HIT_MODES = [['on', 'オン'], ['playOff', 'プレイだけオフ'], ['off', 'オフ']] as const;
/** プレイの設定（叩き方に関わるもの） */
function playRows() {
  return hitRow() + chartRows() + skinRow();
}
const SKINS: [typeof settings.skin, string][] = [['std', 'いつもの'], ['tnde', 'TNDE']];
/** プレイ画面の絵の欄 */
function skinRow() {
  return `
    <div class="st-row"><span>スキン</span><div class="st-seg">${SKINS.map(([v, l]) => `<button data-skin="${v}" class="${settings.skin === v ? 'on' : ''}">${l}</button>`).join('')}</div></div>`;
}
function onSkinClick(b: HTMLButtonElement) {
  settings.skin = b.dataset.skin as typeof settings.skin;
  saveSettings();
  b.parentElement!.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
  play.applySettings();
  home.skinChanged();
  applyEdSkin();
}
/** 打音の欄 */
function hitRow() {
  return `
    <div class="st-row"><span>打音</span><div class="st-seg">${HIT_MODES.map(([v, l]) => `<button data-hitmode="${v}" class="${settings.hitMode === v ? 'on' : ''}">${l}</button>`).join('')}</div></div>`;
}
/** 譜面の流れ方・判定の欄 */
function chartRows() {
  return `
    ${stRange('speed', 'ハイスピード', 0.5, 4, 0.1, settings.speed)}
    ${stRange('offset', '判定調整', -300, 300, 1, settings.offset, 1, 'ms')}
    <div class="st-row"><span>譜面分岐</span><div class="st-seg four">${BRANCH_MODES.map(([v, l]) => `<button data-brmode="${v}" class="${settings.branch === v ? 'on' : ''}">${l}</button>`).join('')}</div></div>`;
}
/** 表示の設定（プレイ画面の見た目） */
function viewRows(heads = false) {
  return `
    ${heads ? '<h4 class="st-h">太鼓</h4>' : ''}
    ${stSwitch('padVisible', '太鼓を表示', settings.padVisible)}
    ${stRange('drumSize', '太鼓の大きさ', 75, 125, 1, settings.drumSize, 1, '%')}
    ${stSwitch('pauseButton', 'ポーズボタンを表示', settings.pauseButton)}
    ${!isNativeHost() && IS_IOS ? stSwitch('restZone', '上を指置きに', settings.restZone) : ''}
    ${heads ? '<h4 class="st-h">画面</h4>' : ''}
    ${stSwitch('broadcast', '動画用の画面', settings.broadcast)}
    ${stSwitch('showFps', 'FPS を表示', settings.showFps)}
    <div class="st-row"><span>フレームレート</span><div class="st-seg two">${([['0', '無制限'], ['1', '60']] as const).map(([v, l]) => `<button data-fpscap="${v}" class="${(settings.fps60 ? '1' : '0') === v ? 'on' : ''}">${l}</button>`).join('')}</div></div>
    ${stSwitch('autoRes', '重いときは画質を下げる', settings.autoRes)}
    <div class="st-row"><span>背景の動画</span><div class="st-seg four">${VIDEO_MODES.map(([v, l]) => `<button data-vmode="${v}" class="${settings.videoMode === v ? 'on' : ''}">${l}</button>`).join('')}</div></div>
    ${stRange('videoDim', '全面の明るさ', 0.1, 1, 0.05, settings.videoDim, 100, '%')}
    ${stRange('videoDimBottom', '下の明るさ', 0.1, 1, 0.05, settings.videoDimBottom, 100, '%')}
    <div class="st-row"><span>縁取り</span><div class="st-seg two">${([['white', '白'], ['black', '黒']] as const).map(([v, l]) => `<button data-vframe="${v}" class="${settings.videoFrame === v ? 'on' : ''}">${l}</button>`).join('')}</div></div>`;
}
const BRANCH_MODES: [typeof settings.branch, string][] = [['auto', '自動'], ['N', 'N'], ['E', 'E'], ['M', 'M']];
function onBranchModeClick(b: HTMLButtonElement) {
  settings.branch = b.dataset.brmode as typeof settings.branch;
  saveSettings();
  b.parentElement!.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
}
const VIDEO_MODES: [typeof settings.videoMode, string][] = [['both', '全面+下'], ['full', '全面'], ['bottom', '下'], ['off', 'なし']];
function volumeRows() {
  return `
    ${stRange('volMusic', '音源', 0, 2, 0.05, settings.volMusic, 100, '%')}
    ${stRange('volHit', '打音', 0, 2, 0.05, settings.volHit, 100, '%')}
    ${stRange('volMetro', 'メトロノーム', 0, 2, 0.05, settings.volMetro, 100, '%')}
    ${stRange('volUi', '画面の音', 0, 2, 0.05, settings.volUi, 100, '%')}`;
}

/** 設定の欄が変わったとき（スライダー・数字の欄・スイッチ）。変わったら true */
function onSettingInput(el: HTMLInputElement, commit: boolean): boolean {
  const key = el.dataset.set as keyof typeof settings | undefined;
  if (!key) return false;
  if (el.type === 'checkbox') (settings[key] as boolean) = el.checked;
  else {
    const scale = Number(el.dataset.scale || 1);
    const raw = el.value.trim().replace(/^[×xX]\s*/, '');
    // 入力の途中（空・「-」だけなど）は、確定するまで反映しない
    if (raw === '' || !Number.isFinite(Number(raw))) {
      if (commit) el.value = numText(key, (settings[key] as number) * scale);
      return false;
    }
    let v = Number(raw) / scale;
    if (key === 'speed') v = Math.max(0.1, Math.min(10, v));
    else if (key === 'donWidth') v = Math.max(0.1, Math.min(0.95, v));
    else if (key === 'drumSize') v = Math.max(75, Math.min(125, Math.round(v)));
    else if (key.startsWith('vol')) v = Math.max(0, Math.min(4, v));
    (settings[key] as number) = v;
    // 同じ行のスライダーと数字の欄をそろえる
    el.closest('.st-row')?.querySelectorAll<HTMLInputElement>(`input[data-set="${key}"]`).forEach((o) => {
      if (o === el && !commit) return;
      o.value = o.type === 'range' ? String(v) : numText(key, v * Number(o.dataset.scale || 1));
    });
  }
  if (key === 'drumSize') settings.donWidth = (DRUM_BASE * settings.drumSize) / 100;
  saveSettings();
  if (key.startsWith('vol')) applyMix();
  if (key === 'speed') applyPlayZoom();
  return true;
}

/** 打音（オン / プレイだけオフ / オフ）のボタン */
function onHitModeClick(b: HTMLButtonElement) {
  settings.hitMode = b.dataset.hitmode as typeof settings.hitMode;
  saveSettings();
  b.parentElement!.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
}

function onFpsCapClick(b: HTMLButtonElement) {
  settings.fps60 = b.dataset.fpscap === '1';
  saveSettings();
  b.parentElement!.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
}
/** 背景の動画（全面 / 下だけ / 出さない）のボタン */
function onVideoFrameClick(b: HTMLButtonElement) {
  settings.videoFrame = b.dataset.vframe === 'black' ? 'black' : 'white';
  saveSettings();
  b.parentElement!.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
  play.applySettings();
}
function onVideoModeClick(b: HTMLButtonElement) {
  settings.videoMode = b.dataset.vmode as typeof settings.videoMode;
  saveSettings();
  b.parentElement!.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
  play.applySettings();
}

const TITLE_STYLES: [string, string][] = [['wood', '木'], ['gold', '金'], ['purple', '紫'], ['custom', 'カスタム']];
const TITLE_DESIGNS: [PlateStyle['titleStyle'], string][] = [['goldc', '金'], ['purplec', '紫']];
const DAN_FRAMES: [PlateStyle['danFrame'], string][] = [['silver', '銀'], ['gold', '金'], ['rainbow', '虹']];
const DAN_PASSES: [PlateStyle['danPass'], string][] = [['red', '赤合格'], ['gold', '金合格']];
/** ID の欄の状態（'' = ふつう） */
let profIdState: '' | 'busy' | 'taken' | 'bad' | 'net' = '';
/** 登録できなかった ID（欄に残しておく） */
let profIdDraft: string | null = null;
const PROF_ID_STATE: Record<string, string> = { busy: '確認中', taken: '使用中', bad: '使えない文字', net: 'つながらない' };
/** プロフィールの欄 */
function profileRows() {
  const p = settings.profile;
  const seg = <T extends string>(key: string, items: [T, string][], cur: T, cls = '') =>
    `<div class="st-seg ${cls}">${items.map(([v, l]) => `<button data-prof="${key}" data-v="${v}" class="${v === cur ? 'on' : ''}">${l}</button>`).join('')}</div>`;
  const custom = p.titleStyle === 'goldc' || p.titleStyle === 'purplec';
  return `
    <div class="st-row"><span>ID</span><input class="st-text ${profIdState && profIdState !== 'busy' ? 'err' : ''}" data-ptext="id" value="${esc(profIdDraft ?? p.id)}" maxlength="16" autocapitalize="off" autocomplete="off" autocorrect="off" spellcheck="false">${profIdState ? `<em class="st-state">${PROF_ID_STATE[profIdState]}</em>` : ''}</div>
    <div class="st-row"><span>名前</span><input class="st-text" data-ptext="name" value="${esc(p.name)}" maxlength="16" autocomplete="off"></div>
    <div class="st-row"><span>称号</span><input class="st-text" data-ptext="title" value="${esc(p.title)}" maxlength="24" autocomplete="off"></div>
    <div class="st-row"><span>称号の色</span>${seg('titleStyle', TITLE_STYLES, custom ? 'custom' : p.titleStyle, 'four')}</div>
    ${custom ? `<div class="st-row"><span>デザイン</span>${seg('titleStyle', TITLE_DESIGNS, p.titleStyle, 'two')}</div>
    <div class="st-row"><span>色</span><input type="color" class="st-color" data-ptext="titleColor" value="${esc(p.titleColor)}"><input class="st-text" data-ptext="titleColor" value="${esc(p.titleColor)}" maxlength="7" autocapitalize="off" autocomplete="off" spellcheck="false"></div>` : ''}
    <h4 class="st-h">段位</h4>
    <label class="st-row"><span>段位を表示</span><input type="checkbox" class="st-sw" data-pdan="1" ${p.danOn ? 'checked' : ''}></label>
    ${p.danOn ? `
    <div class="st-row"><span>段位</span><input class="st-text" data-ptext="dan" value="${esc(p.dan)}" autocomplete="off"></div>
    <div class="st-row"><span>枠</span>${seg('danFrame', DAN_FRAMES, p.danFrame)}</div>
    <div class="st-row"><span>合格</span>${seg('danPass', DAN_PASSES, p.danPass, 'two')}</div>` : ''}`;
}
/** プロフィールを保存して、プレイ画面に伝える */
function saveProfile() {
  saveSettings();
  play.applySettings();
}
/** プロフィールの文字の欄（確定したとき） */
function onProfileText(el: HTMLInputElement) {
  const p = settings.profile;
  const k = el.dataset.ptext!;
  const v = el.value.trim();
  if (k === 'id') { void claimProfileId(v); return; }
  if (k === 'name') p.name = v || 'プレイヤー';
  else if (k === 'title') p.title = v;
  else if (k === 'dan') {
    // 段位は 1〜3 文字（空にはできない）
    const d = [...v].slice(0, 3).join('');
    if (d) p.dan = d;
  } else if (k === 'titleColor') {
    const c = /^#?[0-9a-f]{6}$/i.test(v) ? (v.startsWith('#') ? v : `#${v}`).toLowerCase() : p.titleColor;
    p.titleColor = c;
  }
  saveProfile();
  renderSheet();
}
/** ID を登録する（ほかの人と同じ ID は使えない。サーバーで確かめる） */
async function claimProfileId(raw: string) {
  const p = settings.profile;
  const id = raw.trim();
  profIdDraft = null;
  if (id === p.id) { profIdState = ''; renderSheet(); return; }
  if (id === '') {
    if (p.id) void fetch(`${serverBase()}/id/release`, { method: 'POST', body: JSON.stringify({ id: p.id, key: p.key }) }).catch(() => {});
    p.id = '';
    profIdState = '';
    saveProfile();
    renderSheet();
    return;
  }
  if (!/^[A-Za-z0-9_]{3,16}$/.test(id)) { profIdState = 'bad'; profIdDraft = id; renderSheet(); return; }
  if (!p.key) p.key = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
  saveSettings();
  profIdState = 'busy';
  profIdDraft = id;
  renderSheet();
  try {
    const r = await fetch(`${serverBase()}/id/claim`, { method: 'POST', body: JSON.stringify({ id, key: p.key, old: p.id }) });
    const j = (await r.json()) as { ok: boolean; reason?: string };
    if (j.ok) { p.id = id; profIdState = ''; profIdDraft = null; saveProfile(); }
    else profIdState = j.reason === 'bad' ? 'bad' : 'taken';
  } catch {
    profIdState = 'net';
  }
  if (settingsShownTab === 'prof') renderSheet();
}
function onProfileClick(b: HTMLButtonElement) {
  const p = settings.profile as Record<string, unknown>;
  let v = b.dataset.v;
  // カスタム: 前に選んでいたデザイン（無ければ紫）
  if (b.dataset.prof === 'titleStyle' && v === 'custom') v = p.titleStyle === 'goldc' || p.titleStyle === 'purplec' ? (p.titleStyle as string) : p.titleStyle === 'gold' ? 'goldc' : 'purplec';
  p[b.dataset.prof!] = v;
  saveProfile();
  renderSheet();
}

/** 設定の画面のタブ */
type SettingsTab = 'prof' | 'play' | 'view' | 'vol' | 'ed' | 'data';
let settingsTab: SettingsTab = 'play';
/** 設定の画面で最後に出したタブ（閉じたら null） */
let settingsShownTab: SettingsTab | null = null;
const SETTINGS_TABS: [SettingsTab, string, string][] = [
  ['prof', 'プロフィール', 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c0-4 3.6-7 8-7s8 3 8 7'],
  ['play', 'プレイ', 'M7 4v16l13-8z'],
  ['view', '表示', 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z'],
  ['vol', '音量', 'M4 9v6h4l5 4V5L8 9zM17 8a5 5 0 0 1 0 8M19.5 5.5a8.5 8.5 0 0 1 0 13'],
  ['ed', 'エディタ', 'M4 20h4L19 9l-4-4L4 16z'],
  ['data', 'データ', 'M12 3c5 0 8 1.5 8 3v12c0 1.5-3 3-8 3s-8-1.5-8-3V6c0-1.5 3-3 8-3zM4 6c0 1.5 3 3 8 3s8-1.5 8-3M4 12c0 1.5 3 3 8 3s8-1.5 8-3'],
];

$('sheetBody').addEventListener('click', (e) => {
  const tb = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-sttab]');
  if (tb) {
    settingsTab = tb.dataset.sttab as SettingsTab;
    renderSheet();
    return;
  }
  const ab = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-autobtn]');
  if (ab) {
    settings.auto = !settings.auto;
    saveSettings();
    ab.outerHTML = autoBtn(settings.auto);
    return;
  }
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-hitmode]');
  if (b) onHitModeClick(b);
  const v = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-vmode]');
  if (v) onVideoModeClick(v);
  const vf = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-vframe]');
  if (vf) onVideoFrameClick(vf);
  const fc = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-fpscap]');
  if (fc) onFpsCapClick(fc);
  const sk = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-skin]');
  if (sk) onSkinClick(sk);
  const br = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-brmode]');
  if (br) onBranchModeClick(br);
  const pb = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-prof]');
  if (pb) onProfileClick(pb);
});
$('sheetBody').addEventListener('change', (e) => {
  const el = e.target as HTMLInputElement;
  if (el.dataset.ptext) onProfileText(el);
  else if (el.dataset.pdan) {
    settings.profile.danOn = el.checked;
    saveProfile();
    renderSheet();
  }
});
$('sheetBody').addEventListener('keydown', (e) => {
  const el = e.target as HTMLInputElement;
  if (e.key === 'Enter' && el.dataset?.ptext) el.blur();
});
$('sheetBody').addEventListener('input', (e) => { onSettingInput(e.target as HTMLInputElement, false); });
$('sheetBody').addEventListener('change', (e) => { onSettingInput(e.target as HTMLInputElement, true); });


$('sheetBody').addEventListener('input', (e) => {
  if ((e.target as HTMLElement).id !== 'tjaText') return;
  scheduleTjaHl();
  fitTjaSoon();
  clearTimeout(tjaSync.timer);
  setTjaStatus('入力中…');
  tjaSync.timer = window.setTimeout(syncTja, 350);
});
$('sheetBody').addEventListener('compositionstart', () => { tjaSync.composing = true; });
$('sheetBody').addEventListener('compositionend', () => {
  tjaSync.composing = false;
  clearTimeout(tjaSync.timer);
  tjaSync.timer = window.setTimeout(syncTja, 350);
});

$('sheetBody').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest('button');
  if (!b) return;
  const d = b.dataset;
  if (d.act) void fileAction(d.act);
  else if (d.course) ed.selectCourse(Number(d.course));
  else if (d.off) ed.mutate(() => { ed.chart.offset = Number((ed.chart.offset + Number(d.off)).toFixed(4)); });
  else if (d.ev) addEventAction(d.ev);
  else if (d.jump) {
    const ev = ed.course.events[Number(d.jump)];
    if (ev) { view.pos = ev.tick; view.invalidate(); closeSheet(); }
  } else if (d.del) {
    const ev = ed.course.events[Number(d.del)];
    if (ev) ed.removeEvent(ev);
  }
});

$('sheetBody').addEventListener('change', (e) => {
  const el = e.target as HTMLInputElement | HTMLSelectElement;
  const d = el.dataset;
  if (d.voff !== undefined) {
    // 背景の動画のずれ（秒）
    const v = Number(el.value);
    if (!Number.isFinite(v) || !currentSongId || !currentVideo) return;
    currentVideo.offset = Math.max(-60, Math.min(60, v));
    play.setVideoOffset(currentVideo.offset);
    void setVideoOffset(currentSongId, currentVideo.offset);
    return;
  }
  if (d.hdr) {
    const k = d.hdr;
    const v = el.value.trim();
    ed.mutate(() => setHdr(ed.chart, k, v));
    return;
  }
  if (d.meta) {
    const key = d.meta as 'title' | 'subtitle' | 'bpm' | 'offset' | 'demoStart' | 'wave';
    if (key === 'wave') {
      // 音源名（WAVE:）。音源は .ogg（動画の音を使う曲は動画の名前のまま）
      const raw = el.value.trim().replace(/[\\/:*?"<>|]+/g, '_');
      const name = raw ? (isVideoName(raw) ? raw : oggName(raw)) : '';
      el.value = name;
      ed.mutate(() => { ed.chart.wave = name; });
      return;
    }
    ed.mutate(() => {
      if (key === 'title' || key === 'subtitle') ed.chart[key] = el.value;
      else {
        const v = Number(el.value);
        if (Number.isFinite(v) && (key !== 'bpm' || v > 0)) ed.chart[key] = v;
      }
    });
  } else if (d.courseName !== undefined) {
    ed.mutate(() => { ed.course.name = el.value; });
  } else if (d.courseScroll !== undefined) {
    const v = el.value;
    ed.mutate(() => {
      if (v === 'hb') ed.course.scrollMode = v;
      else delete ed.course.scrollMode;
    });
  } else if (d.courseLevel !== undefined) {
    const v = Number(el.value);
    if (v > 0) ed.mutate(() => { ed.course.level = Math.round(v); });
  }
});


function addEventAction(kind: string) {
  const tick = ed.snap(Math.max(0, view.pos));
  const ask = (label: string, def: string) => {
    const v = prompt(label, def);
    return v === null ? null : v.trim();
  };
  let ev: EEvent | null = null;
  if (kind === 'bpm') {
    const v = ask('BPM', String(ed.timing.bpmAt(tick)));
    if (v && Number(v) > 0) ev = { tick, kind: 'bpm', value: Number(v) };
  } else if (kind === 'scroll') {
    const v = ask('SCROLL', '1');
    if (v && Number.isFinite(Number(v))) ev = { tick, kind: 'scroll', value: Number(v) };
  } else if (kind === 'measure') {
    const m = ed.measureOf(tick);
    const v = ask('拍子', `${m.num}/${m.den}`);
    const mm = v?.match(/^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/);
    if (mm && Number(mm[1]) > 0 && Number(mm[2]) > 0) ev = { tick, kind: 'measure', num: Number(mm[1]), den: Number(mm[2]) };
    else if (v) toast('「3/4」の形で入力してください');
  } else if (kind === 'delay') {
    const v = ask('DELAY', '0.5');
    if (v && Number.isFinite(Number(v))) ev = { tick, kind: 'delay', value: Number(v) };
  } else if (kind === 'gogoOn') ev = { tick, kind: 'gogo', on: true };
  else if (kind === 'gogoOff') ev = { tick, kind: 'gogo', on: false };
  else if (kind === 'barOn') ev = { tick, kind: 'barline', on: true };
  else if (kind === 'barOff') ev = { tick, kind: 'barline', on: false };
  if (ev) {
    ed.addEvent(ev);
    toast(`${eventText(ev)} を追加しました`);
  }
}

// ---------- ファイル ----------

const fileOpen = $<HTMLInputElement>('fileOpen');

/** 読み込みの使い方: any = 何でも（譜面は新しい曲に）、audio = 開いている曲の音源を差し替える */
let importMode: 'any' | 'audio' = 'any';
/**
 * ファイルを選ぶ。at（画面の位置）を渡すと、そこにファイルの欄を置いてから開く
 * （iPhone は選ぶ方法のメニューをファイルの欄の所に出す。隠したままだと変な所に大きな影が出る）
 */
function pickFiles(mode: 'any' | 'audio', at?: { x: number; y: number; w: number; h: number }) {
  importMode = mode;
  if (at) {
    fileOpen.hidden = false;
    fileOpen.style.cssText = `position:fixed;left:${at.x}px;top:${at.y}px;width:${at.w}px;height:${at.h}px;opacity:0;z-index:9999;pointer-events:none`;
    const done = () => { fileOpen.hidden = true; fileOpen.style.cssText = ''; };
    window.addEventListener('focus', () => setTimeout(done, 500), { once: true });
    fileOpen.addEventListener('change', done, { once: true });
  }
  fileOpen.click();
}

fileOpen.addEventListener('change', async () => {
  const files = Array.from(fileOpen.files ?? []);
  fileOpen.value = '';
  if (!files.length) return;
  try {
    await importFiles(files, importMode);
  } catch (err) {
    busyEnd();
    toast(`読み込めませんでした: ${(err as Error).message}`);
  }
});

// ---------- 処理中の表示 ----------

function busy(msg: string, p?: number) {
  $('busy').classList.remove('hidden');
  $('busyMsg').textContent = msg;
  $('busyBar').style.width = p === undefined ? '0%' : `${Math.round(p * 100)}%`;
  $('busyBar').parentElement!.classList.toggle('hidden', p === undefined);
}
function busyEnd() {
  $('busy').classList.add('hidden');
}

/** 音源を .ogg にする（.ogg ならそのまま）。長さ（秒）も返す */
async function convertAudio(a: AudioFile, label = a.name, quiet = false, videoToOgg = false): Promise<{ file: AudioFile; length: number }> {
  // .ogg は、ファイルの中の情報から長さを読む（音のデータに直さないので速い）
  if (isOgg(a.data)) {
    const len = oggDuration(a.data);
    if (len !== null) return { file: { name: oggName(a.name), data: a.data }, length: len };
  }
  // 音のデータに直す・.ogg にする所は、メモリを多く使うので 1 曲ずつ
  return decodeLock.run(async () => {
    if (!quiet) busy(`「${label}」を読み込んでいます…`);
    const buf = await audio.ctx.decodeAudioData(a.data.slice(0));
    if (isOgg(a.data)) return { file: { name: oggName(a.name), data: a.data }, length: buf.duration };
    // 動画（mp4 など）は変換しない（背景の動画にもそのまま使う）
    if (isVideoName(a.name) && !videoToOgg) return { file: a, length: buf.duration };
    const data = await pcmToOgg(bufferChannels(buf), buf.sampleRate, quiet ? undefined : (p) => busy(`「${label}」を .ogg にしています…`, p));
    return { file: { name: oggName(a.name), data }, length: buf.duration };
  });
}

/** 1 つずつしか動かさない処理（音のデータに直す・.ogg にする） */
const decodeLock = (() => {
  let tail: Promise<unknown> = Promise.resolve();
  return {
    run<T>(fn: () => Promise<T>): Promise<T> {
      const p = tail.then(fn, fn);
      tail = p.catch(() => {});
      return p;
    },
  };
})();

/** 読み込みで同時に処理する曲の数（多すぎるとメモリが足りなくなる） */
const IMPORT_PARALLEL = 3;

/**
 * いくつかの中から 1 つ選んでもらう（選ばずに閉じたら null）。
 * 読み込み中の表示（busy）より手前に出す
 */
function choose<T extends string>(title: string, options: { value: T; label: string; sub?: string }[]): Promise<T | null> {
  return new Promise((resolve) => {
    const el = document.createElement('div');
    el.className = 'choice';
    el.innerHTML = `<div class="choice-panel"><h2>${esc(title)}</h2>${options
      .map((o) => `<button data-v="${esc(o.value)}"><b>${esc(o.label)}</b>${o.sub ? `<small>${esc(o.sub)}</small>` : ''}</button>`)
      .join('')}<button class="choice-cancel" data-v="">やめる</button></div>`;
    el.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('button');
      if (!b && e.target !== el) return;
      el.remove();
      resolve(((b?.dataset.v as T) || null) as T | null);
    });
    document.body.appendChild(el);
  });
}

/** mp4 だけ（音源が別に無い動画）を読み込むとき: 音だけ .ogg にするか、動画も背景に使うか */
const askVideoOnly = () =>
  choose('mp4 の読み込み方', [
    { value: 'audio', label: '音だけ' },
    { value: 'video', label: '動画も' },
  ]);

/** 読み込み: .tja・.zip・音源を何でも。譜面は新しい曲として一覧に入れ、音源はすべて .ogg にする */
async function importFiles(files: File[], mode: 'any' | 'audio') {
  busy('読み込んでいます…');
  // バックアップの .zip は、曲の一覧に戻す
  const rest: File[] = [];
  let restored = 0;
  for (const f of files) {
    // バックアップかどうかは zip の目次だけで見分ける（曲の zip をここで全部展開しない）
    if (await isZipBlob(f)) {
      const index = await readZipIndex(f);
      if (index.some((e) => e.name === BACKUP_MANIFEST)) {
        busy('バックアップから戻しています…');
        restored += await importBackup(await readZip(await f.arrayBuffer()));
        continue;
      }
    }
    rest.push(f);
  }
  if (restored || !rest.length) {
    if (!rest.length) {
      busyEnd();
      closeSheet();
      toast(restored ? `バックアップから ${restored} 曲を戻しました` : '読み込めるファイルがありませんでした');
      if (restored) await home.show(null);
      return;
    }
    toast(`バックアップから ${restored} 曲を戻しました`);
  }
  files = rest;
  busy('譜面を読んでいます…');
  const r = await loadFiles(files);
  const folder = home.visible ? home.currentFolder : '';
  // エディタで読み込んだのが音源だけ・TJA だけなら、今の曲のそれだけを置き換える
  if ((currentSongId || collab.active) && !home.visible && mode === 'any') {
    if (!r.songs.length && r.audios.length === 1) {
      if (!collab.canChangeAudio()) { busyEnd(); return; }
      mode = 'audio';
    } else if (r.songs.length === 1 && !r.audios.length && !r.songs[0].audio && !r.songs[0].video && !r.songs[0].jacket && !r.songs[0].bgImage) {
      busyEnd();
      const chart = r.songs[0].chart;
      if (!chart.courses.length) { toast('#START〜#END が見つかりません'); return; }
      // 音源はそのまま（TJA に WAVE: が無ければ今の音源の名前）
      if (!chart.wave) chart.wave = ed.chart.wave;
      stopPlayback();
      ed.replaceChart(chart);
      closeSheet();
      toast(`譜面を「${chart.title || '（無題）'}」に置き換えました`);
      return;
    }
  }
  // mp4 だけの曲があれば、音だけにするか動画も使うかを先に聞く
  let mp4Mode: 'audio' | 'video' | null = null;
  if (r.songs.some((x) => x.video?.fromAudio) || r.audios.some((x) => isVideoName(x.name))) {
    busyEnd();
    mp4Mode = await askVideoOnly();
    if (!mp4Mode) return;
    busy('譜面を読んでいます…');
  }
  // 曲は何曲か同時に入れる（音源・動画は、その曲を入れるときに 1 曲分だけ読み出す）
  const addedAt: (string | undefined)[] = [];
  const folderMade = new Map<string, Promise<unknown>>();
  let done = 0;
  const total = r.songs.length;
  const step = () => { if (total > 1) busy(`曲を入れています… ${done} / ${total}`, done / total); };
  step();
  const addSong = async (sng: (typeof r.songs)[number], idx: number) => {
    let a: AudioFile | null = null;
    let len = 0;
    let video: { name: string; data: ArrayBuffer | null; fromAudio: boolean } | null = null;
    // mp4 だけの曲: 音は .ogg にする。動画は「動画も使う」ときだけ、別に持つ
    const mp4Only = !!sng.video?.fromAudio;
    const vfromAudio = false;
    let vdata: ArrayBuffer | null = null;
    if (mp4Only && mp4Mode === 'audio') sng.video = undefined;
    if (sng.audio) {
      try {
        const raw = { name: sng.audio.name, data: await sng.audio.read() };
        if (mp4Only && sng.video) vdata = raw.data;
        const c = await convertAudio(raw, sng.chart.title || raw.name, total > 1, mp4Only);
        a = c.file;
        len = c.length;
        // 読み込んだ TJA のテキストは元のまま（WAVE: が無いときだけ入れる。mp4 を .ogg にしたときは .ogg の名前に）
        if (!sng.chart.wave || mp4Only) sng.chart.wave = a.name;
      } catch {
        // 動画の音が読めない（音の無い動画など）: 動画だけ使う
        if (!mp4Only) r.skipped.push(sng.audio.name);
      }
    }
    if (sng.video && !sng.chart.extra.some(([k]) => k.toUpperCase() === 'BGMOVIE')) setBgMovie(sng.chart, sng.video.name);
    const id = newId();
    // genre.ini があれば、そのジャンル名のフォルダに入れる
    const f = sng.genre ? sng.genre.split('/').map((x) => x.slice(0, 40)).join('/') : folder;
    if (sng.genre) {
      if (!folderMade.has(f)) folderMade.set(f, addFolder(f).catch(() => {}));
      await folderMade.get(f);
    }
    await saveSong(id, { chart: sng.chart, courseIndex: 0 }, a, len, f);
    a = null;
    if (sng.video) {
      if (total <= 1) busy(`「${sng.chart.title || sng.video.name}」の動画を入れています…`);
      // 音源と同じファイル（mp4 だけの曲）なら、動画は持たない
      video = { name: sng.video.name, data: vdata ?? (await sng.video.read()), fromAudio: vfromAudio };
      vdata = null;
      await saveSongVideo(id, video);
      video = null;
    }
    if (sng.jacket) {
      try { await saveSongJacket(id, { name: sng.jacket.name, data: await sng.jacket.read() }); } catch { /* 読めない */ }
    }
    if (sng.bgImage) {
      try { await saveSongBgImage(id, { name: sng.bgImage.name, data: await sng.bgImage.read() }); } catch { /* 読めない */ }
    }
    addedAt[idx] = id;
    done++;
    step();
  };
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(IMPORT_PARALLEL, total) }, async () => {
      while (next < total) {
        const idx = next++;
        await addSong(r.songs[idx], idx);
      }
    }),
  );
  const added = addedAt.filter((x): x is string => !!x);
  // genre.ini の GenreColor・FontColor を、そのフォルダの色・文字の色にする
  if (Object.keys(r.genreColors).length || Object.keys(r.genreFonts).length) await setFolderColors(r.genreColors, r.genreFonts).catch(() => {});
  // 譜面の無い音源: 編集中で「音源を読み込む」なら今の曲に、ほかは音源ごとに新しい曲
  for (const src of r.audios) {
    let c: { file: AudioFile; length: number };
    const isMp4 = isVideoName(src.name);
    let data: ArrayBuffer | null = await src.read();
    // mp4: 音は .ogg に。「動画も使う」なら、元の mp4 を背景の動画として別に持つ
    const vdata = isMp4 && mp4Mode === 'video' ? data : null;
    try { c = await convertAudio({ name: src.name, data }, src.name, false, isMp4); } catch { r.skipped.push(src.name); continue; }
    data = null;
    const raw = { name: src.name };
    if (mode === 'audio' && (currentSongId || collab.active) && !home.visible) {
      busyEnd();
      await applyAudioOnly(c.file);
      // 「動画も使う」なら、背景の動画にも使う
      if (vdata && currentSongId) {
        await saveSongVideo(currentSongId, { name: raw.name, data: vdata, fromAudio: false });
        ed.mutate(() => setBgMovie(ed.chart, raw.name));
        await refreshVideo(currentSongId);
      }
      return;
    }
    const chart = newChart(raw.name.replace(/\.[^.]+$/, ''));
    chart.wave = c.file.name;
    if (vdata) setBgMovie(chart, raw.name);
    const id = newId();
    await saveSong(id, { chart, courseIndex: 0 }, c.file, c.length, folder);
    if (vdata) await saveSongVideo(id, { name: raw.name, data: vdata, fromAudio: false });
    added.push(id);
  }
  busyEnd();
  closeSheet();
  const skip = r.skipped.length ? `（読めなかったファイル: ${r.skipped.slice(0, 3).join('、')}${r.skipped.length > 3 ? ' ほか' : ''}）` : '';
  if (!added.length) { toast(`読み込めるファイルがありませんでした${skip}`); return; }
  toast(`${added.length} 曲を追加しました${skip}`);
  if (home.visible) await home.added(added[0]);
  else if (added.length === 1) await openSong(added[0], 'edit');
  else await home.show();
}

/** 譜面のヘッダ（extra）の値 */
function hdrOf(chart: { extra: [string, string][] }, key: string) {
  return chart.extra.find(([k]) => k.toUpperCase() === key)?.[1] ?? '';
}
/** 譜面のヘッダ（extra）を書き換える（空なら消す） */
function setHdr(chart: { extra: [string, string][] }, key: string, v: string) {
  const i = chart.extra.findIndex(([k]) => k.toUpperCase() === key);
  if (!v) { if (i >= 0) chart.extra.splice(i, 1); return; }
  if (i >= 0) chart.extra[i] = [chart.extra[i][0], v];
  else chart.extra.push([key, v]);
}

/** 譜面のヘッダの BGMOVIE: を、背景の動画の名前にする（TJAPlayer などでもその動画が流れるように） */
function setBgMovie(chart: { extra: [string, string][] }, name: string) {
  const i = chart.extra.findIndex(([k]) => k.toUpperCase() === 'BGMOVIE');
  if (i >= 0) chart.extra[i] = [chart.extra[i][0], name];
  else chart.extra.push(['BGMOVIE', name]);
}

async function applyAudioOnly(a: AudioFile) {
  await setAudio(a);
  ed.mutate(() => {
    ed.chart.wave = a.name;
    if (!ed.chart.title || ed.chart.title === '新しい譜面') ed.chart.title = a.name.replace(/\.[^.]+$/, '');
  });
  toast(`音源「${a.name}」を設定しました`);
}

/** Expo Go のアプリへファイルを渡す（受け取れないときは知らせる） */
async function nativeSaveToast(blob: Blob, name: string, mime?: string) {
  // 古いアプリ（v7 まで）は、届いたものを全部ためてから保存するので、大きいファイルでは落ちる。送らずに知らせる
  if (nativeAppVersion() < 8 && blob.size > 24 * 1024 * 1024) {
    toast('アプリが古いため保存できません。Expo Go を完全に閉じて開き直してください');
    return;
  }
  toast('保存の準備をしています…');
  try {
    const r = await nativeSave(blob, name, mime);
    if (r === 'old') {
      const v = nativeAppVersion();
      toast(v ? `アプリ（v${v}）から返事がありません。もう一度押してください` : 'アプリから返事がありません。Expo Go を完全に閉じて、開き直してください');
    }
  } catch {
    toast('書き出せませんでした');
  }
}
onNativeSaveError((msg) => toast(`保存できませんでした（${msg}）`));

function download(blob: Blob, name: string) {
  if (canNativeSave()) {
    void nativeSaveToast(blob, name);
    return;
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

const safeName = (s: string) => (s || 'chart').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 80);

/** 書き出す音源の音量（アプリの中で保存している音源に対して） */
/**
 * 書き出す音源（.zip に入れる .ogg）: 設定の音量の比率（音源 : 打音）に合わせた大きさにする。
 * 音源と打音（ドン）を同じ大きさに揃えてから比率を掛けるので、書き出した先で打音をそのまま鳴らすと、エディタと同じ聞こえ方になる。
 * 大きくして音割れする所はリミッターで抑える。元の .ogg のサンプリング周波数のまま読み、高音質（品質 8）で .ogg にし直す。
 * アプリの中の音源（保存しているもの）は変えないので、何度書き出しても劣化は重ならない。
 * 倍率がほぼ 1 のときや、うまくいかないときは、元の音源をそのまま返す
 */
async function exportAudioData(a: AudioFile): Promise<ArrayBuffer> {
  try {
    busy('書き出す音源の音量を合わせています…', 0);
    const rate = oggSampleRate(a.data) || audio.buffer?.sampleRate || 44100;
    let buf: AudioBuffer;
    try {
      buf = await new OfflineAudioContext(2, 1, rate).decodeAudioData(a.data.slice(0));
    } catch {
      buf = await audio.ctx.decodeAudioData(a.data.slice(0));
    }
    const gain = audio.exportGain(buf, settings.volMusic, settings.volHit);
    if (Math.abs(gain - 1) < 0.01) {
      busyEnd();
      return a.data;
    }
    const msg = `書き出す音源の音量を ×${gain.toFixed(2)} にしています…`;
    busy(msg, 0);
    const chs = boostWithLimiter(bufferChannels(buf), buf.sampleRate, gain);
    const data = await pcmToOgg(chs, buf.sampleRate, (p) => busy(msg, p), 8);
    busyEnd();
    toast('書き出しました');
    return data;
  } catch (err) {
    busyEnd();
    toast('音量を合わせられませんでした');
    return a.data;
  }
}

/** 譜面を .tja で保存する */
function saveTjaOf(chart: EChart, name = chart.title) {
  download(new Blob([encodeSJIS(tjaText(chart)).buffer as ArrayBuffer], { type: 'application/octet-stream' }), `${safeName(name)}.tja`);
}
/** 譜面と音源を .zip で保存する */
async function saveZipOf(chart: EChart) {
  const name = safeName(chart.title);
  const files: { name: string; data: Uint8Array; compress?: boolean }[] = [];
  if (ed.audio) {
    chart.wave = ed.audio.name;
    files.push({ name: `${name}/${ed.audio.name}`, data: new Uint8Array(await exportAudioData(ed.audio)) });
  }
  if (currentJacket && hdrOf(chart, 'PREIMAGE') === currentJacket.name) {
    files.push({ name: `${name}/${currentJacket.name}`, data: new Uint8Array(await (await fetch(currentJacket.url)).arrayBuffer()) });
  }
  if (currentBg && hdrOf(chart, 'BGIMAGE') === currentBg.name && currentBg.name !== currentJacket?.name) {
    files.push({ name: `${name}/${currentBg.name}`, data: new Uint8Array(await (await fetch(currentBg.url)).arrayBuffer()) });
  }
  const tja = encodeSJIS(tjaText(chart));
  files.unshift({ name: `${name}/${name}.tja`, data: tja, compress: true });
  download(await writeZip(files), `${name}.zip`);
}

/**
 * ファイルを 1 つ選ぶ。iPhone では、ページに入っていない input は選んだ後に change が来ないことがあるので、
 * 選び終わるまでページに入れておく（見えない所に。sheetBody の外）
 */
let pickingInput: HTMLInputElement | null = null;
function pickOneFile(accept: string, use: (f: File) => Promise<void> | void) {
  pickingInput?.remove();
  const inp = document.createElement('input');
  inp.type = 'file';
  inp.accept = accept;
  inp.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0';
  document.body.appendChild(inp);
  pickingInput = inp;
  let done = false;
  const got = async () => {
    const f = inp.files?.[0];
    if (done || !f) return;
    done = true;
    inp.remove();
    if (pickingInput === inp) pickingInput = null;
    try {
      await use(f);
    } catch (err) {
      busyEnd();
      toast(`「${f.name}」を入れられませんでした: ${(err as Error).message}`);
    }
  };
  inp.addEventListener('change', () => void got());
  inp.addEventListener('input', () => void got());
  inp.click();
}

async function fileAction(act: string) {
  if (act === 'open') pickFiles('any');
  else if (act === 'audio') { if (collab.canChangeAudio()) pickFiles('audio'); }
  else if (act === 'cut') { if (collab.canChangeAudio()) openCut(); }
  else if (act === 'tempo') startTempo();
  else if (act === 'new') {
    await createSong(newChart());
    closeSheet();
  } else if (act === 'sample') {
    await createSong(parseTJA(DEMO_TJA));
    closeSheet();
  } else if (act === 'saveTja') {
    saveTjaOf(ed.chart);
  } else if (act === 'saveZip') {
    await saveZipOf(ed.chart);
  } else if (act === 'copy') {
    try {
      await navigator.clipboard.writeText(tjaText(ed.chart));
      toast('TJA をコピーしました');
    } catch {
      toast('コピーできませんでした');
    }
  } else if (act === 'addCourse' || act === 'dupCourse') {
    const used = new Set(ed.chart.courses.map((c) => c.name));
    const name = COURSE_NAMES.find((n) => !used.has(n)) ?? 'Edit';
    ed.addCourse(name, act === 'dupCourse' ? ed.course.level : 1, act === 'dupCourse' ? ed.course : undefined);
    toast(`${name} を${act === 'dupCourse' ? '複製して' : ''}追加しました`);
  } else if (act === 'pickBg') {
    if (!currentSongId) return;
    pickOneFile('image/*', async (f) => {
      const id = currentSongId;
      if (!id) return;
      const name = f.name.replace(/[\\/:*?"<>|]+/g, '_') || 'bg.png';
      await saveSongBgImage(id, { name, data: await f.arrayBuffer() });
      ed.mutate(() => setHdr(ed.chart, 'BGIMAGE', name));
      await refreshJacket(id);
      if (sheet === 'info') renderSheet();
    });
  } else if (act === 'rmBg') {
    if (!currentSongId) return;
    await saveSongBgImage(currentSongId, null);
    ed.mutate(() => setHdr(ed.chart, 'BGIMAGE', ''));
    await refreshJacket(currentSongId);
    renderSheet();
  } else if (act === 'pickJacket') {
    if (!currentSongId) return;
    pickOneFile('image/*', async (f) => {
      const id = currentSongId;
      if (!id) return;
      const name = f.name.replace(/[\\/:*?"<>|]+/g, '_') || 'jacket.png';
      await saveSongJacket(id, { name, data: await f.arrayBuffer() });
      ed.mutate(() => setHdr(ed.chart, 'PREIMAGE', name));
      await refreshJacket(id);
      if (sheet === 'info') renderSheet();
    });
  } else if (act === 'rmJacket') {
    if (!currentSongId) return;
    await saveSongJacket(currentSongId, null);
    ed.mutate(() => setHdr(ed.chart, 'PREIMAGE', ''));
    await refreshJacket(currentSongId);
    renderSheet();
  } else if (act === 'rmVideo') {
    if (!currentSongId || !confirm('背景の動画を外しますか？')) return;
    await saveSongVideo(currentSongId, null);
    ed.mutate(() => { ed.chart.extra = ed.chart.extra.filter(([k]) => k.toUpperCase() !== 'BGMOVIE'); });
    await refreshVideo(currentSongId);
    openSheet('info');
  } else if (act === 'backup') {
    busy('バックアップを作っています…', 0);
    try {
      const r = await exportBackup(async (blob, name) => {
        download(blob, name);
        await new Promise((res) => setTimeout(res, 1500));
      }, (p) => busy('バックアップを作っています…', p));
      busyEnd();
      toast(r.parts > 1 ? `${r.songs} 曲を ${r.parts} つのファイルに書き出しました` : `${r.songs} 曲を書き出しました`);
    } catch (err) {
      busyEnd();
      toast(`書き出せませんでした: ${(err as Error).message}`);
    }
  } else if (act === 'restore') {
    closeSheet();
    pickFiles('any');
  } else if (act === 'calibrate') {
    stopPlayback();
    closeSheet();
    await play.startCalibration();
  } else if (act === 'delCourse') {
    if (confirm(`${ed.course.name} を削除しますか？`)) ed.removeCourse(ed.courseIndex);
  }
}

// ---------- 打音 ----------

/** 打音は同梱の dong / ka / balloon を使う（無ければ内蔵の合成音） */
async function applyHitSound(kind: HitSound, f: AudioFile) {
  try {
    await audio.setCustomHit(kind, f.data);
  } catch { /* 再生できない */ }
}

// ---------- テストプレイ ----------

/** 曲えらびから直接プレイした（結果画面の「もどる」で曲えらびへ） */
let playFromHome = false;

/** 最後に「最初から」で始めたか（結果画面の「もう一度」で同じ所から始める） */
let lastTestFromStart = true;

async function startTest(fromStart = lastTestFromStart) {
  $('back').textContent = playFromHome ? '曲えらびへ' : 'エディタへ';
  lastTestFromStart = fromStart;
  stopPlayback();
  closeSheet();
  const course = toPlayable(ed.chart, ed.mainCourse);
  if (!course.notes.length) {
    toast('ノーツがありません');
    return;
  }
  const from = fromStart ? -Infinity : ed.timing.tickToTime(ed.snap(Math.max(0, view.pos)));
  // 合作の見比べ: ほかのレーンを 2 つまで下に並べてオートで流す
  const cmp = collab.active ? collab.compareCourses() : null;
  play.setCompare(cmp?.list ?? null, cmp?.own ?? 0);
  await play.start(course, from, {
    title: ed.chart.title,
    course: ed.course.name,
    level: ed.course.level,
    genre: ed.chart.extra.find(([k]) => k.toUpperCase() === 'GENRE')?.[1],
    sub: ed.chart.subtitle,
    maker: hdrOf(ed.chart, 'MAKER') || hdrOf(ed.chart, `NOTESDESIGNER${Math.max(0, (COURSE_NAMES as readonly string[]).indexOf(ed.course.name))}`) || undefined,
    jacket: currentJacket?.url,
    folder: currentSongId ? await folderOf(currentSongId).catch(() => undefined) : undefined,
    stage: stageNo,
  });
}

$('growFace').addEventListener('click', () => {
  if (play.suggestedDonWidth == null) return;
  settings.drumSize = Math.max(75, Math.min(125, Math.round((play.suggestedDonWidth / DRUM_BASE) * 100)));
  settings.donWidth = (DRUM_BASE * settings.drumSize) / 100;
  saveSettings();
  $('growFace').closest('.edgehint')!.classList.add('hidden');
  toast(`太鼓の大きさを ${settings.drumSize}% にしました`);
});
$('applyCalib').addEventListener('click', () => {
  settings.offset = Math.max(-300, Math.min(300, play.suggested));
  saveSettings();
  $('applyCalib').closest('.calib')!.classList.add('hidden');
  toast(`判定調整を ${settings.offset}ms にしました`);
});
$('back').addEventListener('click', () => {
  if (!playFromHome) { play.close(); return; }
  // 曲えらびへ戻る: 曲えらびが出るまで、後ろのエディタを隠して、リザルトの画面を残しておく（エディタが一瞬見えないように）
  playFromHome = false;
  $('app').style.visibility = 'hidden';
  play.close(true);
  void (async () => {
    try {
      await persist();
      await home.show(currentSongId);
    } finally {
      play.closeTnde();
      $('app').style.visibility = '';
    }
  })();
});
// ポーズ: 左上のボタン。つづける／はじめから（曲の最初から）／エディタへ
$('playPause').addEventListener('click', () => play.pause());
$('pauseResume').addEventListener('click', () => void play.resume());
$('pauseRetry').addEventListener('click', () => void (play.lastWasCalibration ? play.startCalibration() : play.retry()));
// ポーズの画面の設定（変えたら今のプレイにすぐ反映）
play.onPauseOpen = () => {
  // オンライン対戦: 曲は止まらない。やりなおし・オートは無く、「やめる」で部屋に戻る
  $('pauseBack').textContent = play.isOnline ? 'やめる' : playFromHome ? '曲えらびへ' : 'エディタへ';
  $('pauseMenu').querySelector('h2')!.textContent = play.isOnline ? 'メニュー' : 'ポーズ';
  renderPauseSettings();
};
/** ポーズの画面の設定（左の列のタブで、プレイ・表示・音量を切り替える） */
let pauseTab: 'play' | 'view' | 'vol' = 'play';
function renderPauseSettings() {
  $('pauseTabs').innerHTML = SETTINGS_TABS.filter(([k]) => k === 'play' || k === 'view' || k === 'vol')
    .map(([k, l, d]) => `<button data-ptab="${k}" class="${k === pauseTab ? 'on' : ''}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg><span>${l}</span></button>`).join('');
  $('pauseSettings').innerHTML =
    pauseTab === 'play' ? `${play.isOnline ? '' : `<div class="st-row"><span>オート</span>${autoBtn(!!settings.auto)}</div>`}${playRows()}`
    : pauseTab === 'view' ? viewRows()
    : volumeRows();
  play.refreshPauseMode();
}
$('pauseTabs').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-ptab]');
  if (!b) return;
  pauseTab = b.dataset.ptab as typeof pauseTab;
  renderPauseSettings();
});
$('pauseSettings').addEventListener('click', (e) => {
  const t = e.target as HTMLElement;
  if (t.closest('[data-autobtn]')) { play.setAuto(!settings.auto); return; }
  const hm = t.closest<HTMLButtonElement>('[data-hitmode]');
  if (hm) onHitModeClick(hm);
  const vm = t.closest<HTMLButtonElement>('[data-vmode]');
  if (vm) onVideoModeClick(vm);
  const vf = t.closest<HTMLButtonElement>('[data-vframe]');
  if (vf) onVideoFrameClick(vf);
  const fc = t.closest<HTMLButtonElement>('[data-fpscap]');
  if (fc) onFpsCapClick(fc);
  const sk = t.closest<HTMLButtonElement>('[data-skin]');
  if (sk) onSkinClick(sk);
  const br = t.closest<HTMLButtonElement>('[data-brmode]');
  if (br) onBranchModeClick(br);
});
const onPauseSetting = (e: Event, commit: boolean) => {
  if (onSettingInput(e.target as HTMLInputElement, commit)) play.applySettings();
};
$('pauseSettings').addEventListener('input', (e) => onPauseSetting(e, false));
$('pauseSettings').addEventListener('change', (e) => onPauseSetting(e, true));
play.onSettingsChange = saveSettings;
$('pauseRestart').addEventListener('click', () => void (play.lastWasCalibration ? play.startCalibration() : startTest(true)));
$('pauseBack').addEventListener('click', () => {
  if (play.isOnline) { play.quitOnline(); return; }
  play.close();
  if (playFromHome) {
    playFromHome = false;
    void (async () => { await persist(); await home.show(currentSongId); })();
  }
});
$('retry').addEventListener('click', () => void (play.lastWasCalibration ? play.startCalibration() : startTest()));
play.onExit = () => view.invalidate();
// 曲の最初から自分で叩いたときだけ、自己ベストとして残す
play.onError = (msg) => toast(msg);
play.bestScore = () => (currentSongId && lastTestFromStart ? loadBest(currentSongId, ed.course.name)?.score ?? null : null);
play.onFinished = (r) => {
  if (!currentSongId || !lastTestFromStart) return null;
  const prev = loadBest(currentSongId, ed.course.name);
  const plays = saveBest(currentSongId, ed.course.name, r.score, r.crown);
  return { best: !!prev && r.score > prev.score, diff: prev ? r.score - prev.score : null, plays };
};
// 結果画面: Enter でもう一度、Esc で戻る
window.addEventListener('keydown', (e) => {
  if ($('result').classList.contains('hidden') || e.altKey || e.ctrlKey || e.metaKey) return;
  if (e.key === 'Enter') $('retry').click();
  else if (e.key === 'Escape') $('back').click();
  else return;
  e.preventDefault();
  e.stopImmediatePropagation();
}, true);

// ---------- 起動 ----------

/**
 * サイトに置かれた打音（public/sounds/dong.* と ka.*）を探す。
 * リポジトリに打音ファイルを置けば、全員の既定の打音になる（端末で読み込んだ音があればそちらが優先）。
 */
async function siteHitSound(kind: HitSound): Promise<AudioFile | null> {
  const names = kind === 'don' ? ['dong', 'don'] : kind === 'ka' ? ['ka'] : ['balloon', 'Balloon'];
  for (const n of names) {
    for (const ext of ['wav', 'ogg', 'mp3', 'm4a']) {
      try {
        const res = await fetch(`sounds/${n}.${ext}`, { cache: 'no-cache' });
        const type = res.headers.get('content-type') ?? '';
        if (res.ok && !type.includes('text/html')) return { name: `${n}.${ext}`, data: await res.arrayBuffer() };
      } catch { /* ない */ }
    }
  }
  return null;
}

async function boot() {
  for (const k of ['don', 'ka', 'balloon'] as const) {
    const f = await siteHitSound(k);
    if (f) await applyHitSound(k, f);
  }
  // 一覧から消えてしまった曲・フォルダを戻す（以前の読み込みで、同時に書いて消えたもの）
  const back = await repairLibrary().catch(() => 0);
  if (back) toast(`一覧から消えていた ${back} 曲を「未分類」に戻しました`);
  // 前の版で 1 曲だけ保存していた譜面は、曲の一覧に移す。一覧が空ならサンプル譜面を入れておく
  if (!(await listSongs()).length) {
    const saved = await loadChart();
    const id = newId();
    if (saved?.chart?.courses?.length) {
      const a = await loadAudio();
      await saveSong(id, { chart: saved.chart, courseIndex: saved.courseIndex }, a, a ? await audioLength(a) : 0);
    } else await saveSong(id, { chart: parseTJA(DEMO_TJA), courseIndex: 0 }, null, 0);
    await setCurrentId(id);
  }
  ed.load(newChart(), null, 0);
  view.pos = 0;
  updateHeader();
  await home.show();
}

/** 音源の長さ（秒）。再生できない形式なら 0 */
function audioLength(a: AudioFile): Promise<number> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(new Blob([a.data]));
    const el = new Audio();
    const done = (v: number) => { URL.revokeObjectURL(url); resolve(Number.isFinite(v) ? v : 0); };
    el.preload = 'metadata';
    el.onloadedmetadata = () => done(el.duration);
    el.onerror = () => done(0);
    setTimeout(() => done(0), 4000);
    el.src = url;
  });
}

/** この起動で、曲えらびから遊んだ曲の数（プレイ画面の「○曲目」） */
let stageNo = 0;
/** 曲のフォルダ: 曲えらびで開いているフォルダ。すべての一覧からなら、曲が入っている最初のフォルダ */
async function folderOf(id: string): Promise<PlayInfo['folder']> {
  const e = (await listSongs()).find((x) => x.id === id);
  const open = home.currentFolder;
  const key = open && e?.folders.includes(open) ? open : e?.folders[0];
  const colors = await listFolderColors().catch(() => ({}) as Record<string, string>);
  if (!key) return { name: '未分類', color: '#5a6670', custom: false };
  return { name: key.split('/').pop()!, color: folderColor(key, colors), custom: !!colors[key] };
}

/** 一覧の曲をエディタで開く（play ならそのままテストプレイ） */
async function openSong(id: string, mode: 'edit' | 'play', course?: string) {
  const data = await loadSongData(id);
  if (!data?.chart?.courses) { toast('この曲を開けませんでした'); return; }
  // TNDE スキンで遊ぶとき: 読み込み画面の幕を先に閉じる（読み込む間、エディタが見えないように）
  if (mode === 'play' && settings.skin === 'tnde') {
    const j = await loadSongJacket(id).catch(() => undefined);
    const ju = j ? URL.createObjectURL(new Blob([j.data])) : undefined;
    await play.beginLoading({ title: data.chart.title, sub: data.chart.subtitle, jacket: ju });
  }
  try {
    await openSongInner(id, mode, data, course);
  } finally {
    // 始められなかったとき（譜面が空など）は幕を消す
    play.cancelLoading();
    document.body.classList.remove('pre-play');
  }
}

async function openSongInner(id: string, mode: 'edit' | 'play', data: NonNullable<Awaited<ReturnType<typeof loadSongData>>>, course?: string) {
  if (course) {
    const ci = data.chart.courses.findIndex((c) => c.name === course);
    if (ci >= 0) data.courseIndex = ci;
  }
  playFromHome = mode === 'play';
  if (playFromHome) stageNo++;
  clearTimeout(saveTimer);
  stopPlayback();
  if (collab.active) collab.close(false);
  currentSongId = id;
  void setCurrentId(id);
  ed.load(data.chart, null, data.courseIndex);
  view.pos = 0;
  // 前の曲の音源はすぐ外す（新しい音源を読み終わる前に再生しても、前の曲が流れないように。読み込み中の前の曲の音源も捨てる）
  void setAudio(null, false);
  // エディタは譜面だけ先に出す（音源の読み込み・変換を待たない）
  if (mode === 'edit') { home.hide(); updateHeader(); }
  let a = await loadSongAudio(id);
  // 前の版で入れた .mp3 などは、開いたときに .ogg にしておく
  if (a && !isOgg(a.data) && !isVideoName(a.name)) {
    try {
      a = (await convertAudio(a, data.chart.title)).file;
      data.chart.wave = a.name;
      ed.chart.wave = a.name;
      await saveSong(id, { chart: ed.chart, courseIndex: ed.courseIndex }, a);
    } catch { /* そのまま使う */ }
    busyEnd();
  }
  if (id !== currentSongId) return;
  await Promise.all([setAudio(a, false), refreshVideo(id), refreshJacket(id)]);
  if (id !== currentSongId) return;
  // 長さが分からなかった曲は、開いたときに覚える
  if (audio.buffer) void persist();
  // 遊ぶとき: 曲えらびを隠してからプレイ画面が出るまで、後ろのエディタを見せない（幕が閉じきる前に読み終わったとき）
  if (mode === 'play') document.body.classList.add('pre-play');
  home.hide();
  updateHeader();
  if (mode === 'play') await startTest(true);
}

/** 開いている曲のジャケット（曲の情報・動画用の画面に出す） */
let currentJacket: { name: string; url: string } | null = null;
/** 開いている曲の背景の画像（プレイで、動画を流さないときに全面に出す） */
let currentBg: { name: string; url: string } | null = null;
/** ジャケットと背景の画像を読み直す */
async function refreshJacket(id: string | null) {
  if (currentJacket) URL.revokeObjectURL(currentJacket.url);
  if (currentBg) URL.revokeObjectURL(currentBg.url);
  currentJacket = null;
  currentBg = null;
  const j = id ? await loadSongJacket(id).catch(() => undefined) : undefined;
  if (j && id === currentSongId) currentJacket = { name: j.name, url: URL.createObjectURL(new Blob([j.data])) };
  const g = id ? await loadSongBgImage(id).catch(() => undefined) : undefined;
  if (g && id === currentSongId) currentBg = { name: g.name, url: URL.createObjectURL(new Blob([g.data])) };
  // 動画用の画面では、背景の画像が無ければジャケットを背景の画像と同じように出す
  const mine = id === currentSongId;
  play.setBgImage(g && mine ? new Blob([g.data]) : null, j && mine ? new Blob([j.data]) : null);
}

/** 開いている曲の背景の動画（プレイで流す） */
let currentVideo: { name: string; offset: number } | null = null;
const videoType = (name: string) => (/\.mov$/i.test(name) ? 'video/quicktime' : /\.webm$/i.test(name) ? 'video/webm' : 'video/mp4');
async function refreshVideo(id: string | null) {
  const v = id ? await loadSongVideo(id) : null;
  const e = id && v ? (await listSongs()).find((x) => x.id === id) : undefined;
  currentVideo = v ? { name: v.name, offset: e?.videoOffset ?? 0 } : null;
  play.setVideo(v ? new Blob([v.data], { type: videoType(v.name) }) : null, currentVideo?.offset ?? 0);
}

/** 新しい曲を一覧に作って開く */
async function createSong(chart: EChart, folder = '') {
  const id = newId();
  await saveSong(id, { chart, courseIndex: 0 }, null, 0, folder);
  await openSong(id, 'edit');
}

const online = new OnlineScreen({
  audio,
  play,
  toast,
  videoOn: () => settings.videoMode !== 'off',
  tnde: () => settings.skin === 'tnde',
  plate: () => ({ name: settings.profile.name || 'プレイヤー', title: settings.profile.title, profile: { ...settings.profile } }),
  diffOpen: (od) => home.openOnlineDiff(od),
  diffClose: () => home.closeOnlineDiff(),
  // オンラインで読み込んだ音源・動画から、開いていた曲のものに戻す
  closed: () => void (async () => {
    const a = currentSongId ? await loadSongAudio(currentSongId) : null;
    await audio.loadMusic(a ? a.data.slice(0) : null).catch(() => {});
    await refreshVideo(currentSongId);
  })(),
});

mountGridBg($('result'));
mountGridBg($('home'));
const home = new Home({
  audio,
  open: openSong,
  playOpts: () => ({ speed: settings.speed, auto: !!settings.auto, doron: !!settings.doron, mirror: !!settings.mirror, random: settings.random ?? 'off' }),
  tndeSkin: () => settings.skin === 'tnde',
  tndeObj: () => play.tndeSkin(),
  plate: () => ({ name: settings.profile.name || 'プレイヤー', title: settings.profile.title, profile: { ...settings.profile } }),
  setPlayOpt: (k, v) => {
    (settings as Record<string, unknown>)[k] = v;
    saveSettings();
    if (k === 'speed') applyPlayZoom();
  },
  importFiles: (at) => pickFiles('any', at),
  create: (folder) => createSong(newChart(), folder),
  settings: () => openSheet('settings'),
  online: () => online.open(),
  analyze: (id, course) => void (async () => {
    const d = await loadSongData(id);
    if (!d) { toast('譜面を読み込めませんでした'); return; }
    const e = (await listSongs()).find((x) => x.id === id);
    // 難易度えらびから開いたときは、選んでいる難易度を見せる
    const ci = course ? d.chart.courses.findIndex((c) => c.name === course) : -1;
    analysisOf = { chart: d.chart, course: ci >= 0 ? ci : d.courseIndex, length: e?.length ?? 0 };
    openSheet('analysis');
  })(),
  toast,
  collab: {
    list: () => collabProjects(),
    open: (id) => void collab.open(id),
    lobby: () => void collabLobby.open(),
    forget: (id) => forgetJoined(id),
    share: (id) => void collabLobby.open({ createFor: id }),
    sharedOf: (id) => sharedMap()[id],
  },
});

(window as unknown as { __collab?: Collab; __play?: PlayMode }).__collab = collab;
(window as unknown as { __play?: PlayMode }).__play = play;

/** 曲からオンライン作業の部屋を作る（全部の難易度が本譜面になり、音源もサーバーに置く） */
async function shareSong(id: string, room: RoomSettings) {
  const data = await loadSongData(id);
  if (!data?.chart?.courses) { toast('この曲を開けませんでした'); return; }
  stopPlayback();
  const a = await loadSongAudio(id);
  await collab.share(data.chart, a && !isVideoName(a.name) ? a : null, id, room);
}

$('btnHome').addEventListener('click', async () => {
  closeMenus();
  stopPlayback();
  if (collab.active) {
    collab.close();
    await leaveCollab();
  }
  await persist();
  await home.show(currentSongId);
});
// 16:9 の枠（左右の黒帯）: 曲えらび・結果・オンラインの画面のとき。エディタ・プレイ（自分で帯を描く）のときは外す
{
  const rootEl = $('root');
  const shown = (el: Element | null) => !!el && !el.classList.contains('hidden');
  let on: boolean | null = null;
  const update = () => {
    const playing = shown($('play'));
    if (playing) document.body.classList.remove('pre-play');
    const fr = !playing && (shown($('home')) || shown($('result')) || [...rootEl.querySelectorAll(':scope > .ol')].some(shown));
    if (fr === on) return;
    on = fr;
    document.body.classList.toggle('fr169', fr);
    // 画面の大きさが変わったので、キャンバスの画面に測り直させる
    window.dispatchEvent(new Event('resize'));
  };
  const mo = new MutationObserver(update);
  for (const id of ['home', 'play', 'result']) mo.observe($(id), { attributes: true, attributeFilter: ['class'] });
  const watchOl = () => { for (const el of rootEl.querySelectorAll(':scope > .ol')) mo.observe(el, { attributes: true, attributeFilter: ['class'] }); };
  new MutationObserver(() => { watchOl(); update(); }).observe(rootEl, { childList: true });
  watchOl();
  update();
}

// 起動のロゴ: 効果音を読み込んでから、音と動きをそろえて始める。
// 曲えらびの準備ができて、ロゴを 2 秒見せたら、もう一つの効果音とともに帯が駆け抜けて消える。
// 効果音が鳴っているあいだは試聴（曲の音）を鳴らさない
const splashEl = document.getElementById('splash');
const logoSound = (name: string) => {
  const a = new Audio(`sfx/${name}.mp3`);
  a.preload = 'auto';
  a.volume = Math.max(0, Math.min(1, 0.8 * (settings.volUi ?? 1)));
  return a;
};
const sIn = logoSound('logo-in');
const sOut = logoSound('logo-out');
/** 鳴らす（自動で鳴らせない環境では鳴らさない） */
const playLogo = (a: HTMLAudioElement) => { if ((settings.volUi ?? 1) > 0) a.play().catch(() => {}); };
const ready = (a: HTMLAudioElement) => new Promise<void>((r) => {
  if (a.readyState >= 3) return r();
  a.addEventListener('canplaythrough', () => r(), { once: true });
  a.addEventListener('error', () => r(), { once: true });
});
let splashAt = performance.now();
// 起動の効果音（約 2 秒）と、消えるときの効果音（約 2 秒）が終わるまでは試聴しない
home.holdPreview(splashAt + 5000);
void Promise.race([Promise.all([ready(sIn), ready(sOut)]), new Promise((r) => setTimeout(r, 500))]).then(() => {
  splashAt = performance.now();
  splashEl?.classList.add('go');
  playLogo(sIn);
});
void boot().finally(async () => {
  if (!splashEl) return;
  // ロゴの動きが始まってから 2 秒見せる
  while (!splashEl.classList.contains('go')) await new Promise((r) => setTimeout(r, 50));
  setTimeout(() => {
    splashEl.classList.add('out');
    playLogo(sOut);
    home.holdPreview(performance.now() + 2000);
    setTimeout(() => splashEl.remove(), 1000);
  }, Math.max(0, 2000 - (performance.now() - splashAt)));
});

// 動作確認用（URL に ?debug を付けたときだけ）
if (new URLSearchParams(location.search).has('debug')) {
  (window as unknown as { __malody: unknown }).__malody = { ed, view, play, audio, settings };
}

startAutoUpdate({
  // テストプレイ・再生中、設定や BPM 測定などの画面を開いている間、読み込み・書き出し中、文字を入力中は待つ
  // （閉じたら、待っていた更新がすぐ入る）
  canReload: () => !play.isActive && !playing && !sheet && !typing() && $('busy').classList.contains('hidden'),
  beforeReload: async () => {
    if (currentSongId) await persist();
  },
  notify: toast,
});

// ---------- グラデ ----------

function renderGradSheet(body: HTMLElement) {
  const st = gradEdit!;
  const g = st.grad;
  const m1 = ed.measureOf(g.start);
  const m2 = ed.measureOf(g.end);
  const seg = (key: string, items: [string, string][], cur: string) =>
    `<div class="btns grad-seg" style="grid-template-columns: repeat(${items.length}, minmax(0, 1fr))">${items.map(([v, label]) => `<button data-gset="${key}" data-v="${v}" class="${v === cur ? 'primary' : ''}">${label}</button>`).join('')}</div>`;
  // 前の終点基準（開始値だけ始点の BPM が基準）は、開いたら今の終点基準にする
  if (g.speed === 'visual') g.speed = 'visualEnd';
  $('sheetTitle').textContent = st.old ? 'グラデを変更' : 'グラデ';
  body.innerHTML = `
    <div class="grad-layout">
      <div class="grad-form">
        <label class="field"><span>開始値</span><input type="text" autocapitalize="off" autocomplete="off" data-g="from" value="${g.from}"></label>
        <label class="field"><span>終了値</span><input type="text" autocapitalize="off" autocomplete="off" data-g="to" value="${g.to}"></label>
        ${seg('mode', [['linear', '等差'], ['geometric', '等比']], g.mode)}
        <h3>進み方の基準</h3>
        ${seg('basis', [['time', '秒数'], ['count', '個数']], g.basis ?? 'count')}
        <label class="field"><span>小数の桁数</span><input type="number" min="0" max="6" step="1" inputmode="numeric" data-g="digits" value="${g.digits}"></label>
        <h3>#BPMCHANGE</h3>
        ${seg('speed', [['visualEnd', '終点基準'], ['visualBase', '始点基準'], ['scroll', 'SCROLL値']], g.speed ?? 'scroll')}
        <p class="grad-err" id="gradErr"></p>
        <div class="btns${st.old ? ' three' : ''}">
          ${st.old ? '<button data-gact="del">グラデを消す</button>' : ''}
          <button data-gact="cancel">やめる</button>
          <button data-gact="ok" class="primary">${st.old ? '変更' : '置く'}</button>
        </div>
      </div>
      <div class="grad-tja">
        <div class="grad-tja-head">${m1.index + 1}〜${m2.index + 1}</div>
        <pre id="gradTja"></pre>
      </div>
    </div>`;
  const preview = () => {
    const err = gradValid(g);
    body.querySelector('#gradErr')!.textContent = err ?? '';
    const pre = body.querySelector<HTMLElement>('#gradTja')!;
    if (err) { pre.textContent = ''; return; }
    pre.innerHTML = gradTjaPreview(g, st.old);
  };
  body.querySelectorAll<HTMLInputElement>('input[data-g]').forEach((inp) => {
    inp.addEventListener('input', () => {
      const k = inp.dataset.g as 'from' | 'to' | 'digits';
      if (inp.value.trim() === '') return;
      const v = Number(inp.value);
      g[k] = k === 'digits' ? Math.max(0, Math.min(6, Math.round(v))) : v;
      preview();
    });
  });
  body.querySelectorAll<HTMLButtonElement>('[data-gset]').forEach((b) => {
    b.addEventListener('click', () => {
      const key = b.dataset.gset!;
      const v = b.dataset.v!;
      if (key === 'mode') g.mode = v as Grad['mode'];
      else if (key === 'speed') g.speed = v as Grad['speed'];
      else if (key === 'basis') g.basis = v as Grad['basis'];
      body.querySelectorAll<HTMLButtonElement>(`[data-gset="${key}"]`).forEach((x) => x.classList.toggle('primary', x === b));
      preview();
    });
  });
  body.querySelectorAll<HTMLButtonElement>('[data-gact]').forEach((b) => {
    b.addEventListener('click', () => {
      const act = b.dataset.gact;
      if (act === 'ok') {
        const err = gradValid(g);
        if (err) { toast(err); return; }
        ed.setGrad({ ...g }, st.old);
        toast(st.old ? 'グラデを変更しました' : 'グラデを置きました');
      } else if (act === 'del' && st.old) {
        ed.removeGrad(st.old);
        toast('グラデを消しました');
      }
      gradEdit = null;
      closeSheet();
    });
  });
  preview();
}

/** グラデを置いた後の .tja のうち、範囲の小節の部分を色付きの HTML で返す */
function gradTjaPreview(g: Grad, old?: Grad): string {
  const c = JSON.parse(JSON.stringify(ed.course)) as ECourse;
  if (old) c.events = c.events.filter((e) => !(e.kind === 'scroll' && e.tick >= old.start && e.tick <= old.end));
  sortCourse(c);
  applyGrad(c, g, ed.chart.bpm);
  return rangeTjaPreview(c, g.start, g.end);
}

/** 譜面 c の .tja のうち、範囲 [start, end] の小節の部分を色付きの HTML で返す */
function rangeTjaPreview(c: ECourse, start: number, end: number): string {
  sortCourse(c);
  const text = ['#START', ...writeCourseBody(c), '#END'].join('\n');
  const marks = tjaMarks(text);
  const ms = measures(c, Math.max(0, end));
  const a = measureAt(ms, Math.max(0, start)).index + 1;
  const b = measureAt(ms, Math.max(0, end)).index + 1;
  const n = marks.lineStarts.length;
  const lineText = (li: number) => text.slice(marks.lineStarts[li], li + 1 < n ? marks.lineStarts[li + 1] - 1 : text.length).trim();
  // 小節の最初の行と、その前に並ぶ命令の行（#SCROLL など）から
  const head = (mNo: number) => {
    let li = -1;
    for (let i = 0; i < n; i++) if (marks.measure[i] === mNo) { li = i; break; }
    if (li < 0) return -1;
    while (li > 1 && lineText(li - 1).startsWith('#')) li--;
    return li;
  };
  const from = Math.max(1, head(a));
  let to = head(b + 1);
  if (to < 0) to = n - 1;
  return tjaLinesHtml(text, marks, from, to);
}

// ---------- SCROLL / BPMCHANGE / MEASURE（1 か所） ----------

let pointEdit: { kind: 'scroll' | 'bpm' | 'measure' | 'lyric'; tick: number } | null = null;

function openPoint(kind: 'scroll' | 'bpm' | 'measure' | 'lyric', tick: number) {
  pointEdit = { kind, tick };
  openSheet('point');
}

function renderPointSheet(body: HTMLElement) {
  const { kind, tick } = pointEdit!;
  const m = ed.measureOf(tick);
  const at = ed.eventAt(kind, tick);
  // グラデが置いた #SCROLL は、新しく置く扱い（単体で置いたものだけ変更・消す）
  const cur = at && at.kind === 'scroll' && !at.pin && ed.gradAt(tick) ? undefined : at;
  const title = { scroll: '#SCROLL', bpm: '#BPMCHANGE', measure: '#MEASURE', lyric: '#LYRIC' }[kind];
  let value = '';
  if (kind === 'scroll') value = cur && cur.kind === 'scroll' ? scrollText(cur.value, cur.im) : scrollText(ed.timing.scrollAt(tick), ed.timing.scrollImAt(tick));
  else if (kind === 'lyric') value = cur && cur.kind === 'lyric' ? cur.text : '';
  else if (kind === 'bpm') value = String(cur && cur.kind === 'bpm' ? cur.value : ed.timing.bpmAt(tick));
  else value = `${m.num}/${m.den}`;
  $('sheetTitle').textContent = title;
  const label = { scroll: 'SCROLL', bpm: 'BPM', measure: '拍子', lyric: '歌詞' }[kind];
  body.innerHTML = `
    <label class="field"><span>${label}</span><input type="text" autocapitalize="off" autocomplete="off" id="pointValue" value="${esc(value)}"></label>
    <div class="btns${cur ? ' three' : ''}">
      ${cur ? '<button data-pact="del">消す</button>' : ''}
      <button data-pact="cancel">やめる</button>
      <button data-pact="ok" class="primary">${cur ? '変更' : '置く'}</button>
    </div>`;
  const inp = body.querySelector<HTMLInputElement>('#pointValue')!;
  const ok = () => {
    const v = inp.value.trim();
    let ev: EEvent | null = null;
    if (kind === 'scroll') {
      const sc = parseScroll(v);
      if (sc) ev = { tick, kind: 'scroll', value: sc.value, ...(sc.im ? { im: sc.im } : {}) };
    } else if (kind === 'lyric') {
      ev = { tick, kind: 'lyric', text: v.slice(0, 500) };
    } else if (kind === 'bpm') {
      if (Number(v) > 0) ev = { tick, kind: 'bpm', value: Number(v) };
    } else {
      const mm = v.match(/^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/);
      if (mm && Number(mm[1]) > 0 && Number(mm[2]) > 0) ev = { tick, kind: 'measure', num: Number(mm[1]), den: Number(mm[2]) };
    }
    if (!ev) {
      toast(kind === 'measure' ? '「3/4」の形で入力してください' : kind === 'bpm' ? '0 より大きい数を入力してください' : '数を入力してください');
      return;
    }
    ed.addEvent(ev);
    toast(`${eventText(ev)} を置きました`);
    pointEdit = null;
    closeSheet();
  };
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') ok(); });
  body.querySelectorAll<HTMLButtonElement>('[data-pact]').forEach((b) => {
    b.addEventListener('click', () => {
      const act = b.dataset.pact;
      if (act === 'ok') { ok(); return; }
      if (act === 'del' && cur) {
        ed.removeEvent(cur);
        toast(`${title} を消しました`);
      }
      pointEdit = null;
      closeSheet();
    });
  });
}

// ---------- レーンの下のイベント（タップしたとき） ----------

const EV_NAMES: Partial<Record<keyof EventShow, string>> = {
  bpm: 'BPM', scroll: 'SCROLL', measure: '拍子', delay: 'DELAY', barline: '小節線の表示', jpos: '判定枠の移動',
};

/** 一覧に出しているイベント */
let evList: EventItem[] | null = null;

/** 1 つだけならそのまま変更の画面、重なってまとめたものは一覧を出す */
function openEvents(items: EventItem[]) {
  if (items.length === 1) {
    const it = items[0];
    const e = it.events[0];
    if (it.branch !== undefined) {
      const b = ed.mainCourse.branches?.[it.branch];
      if (b) openBranchEdit(b, b.start);
      return;
    }
    if (it.grad) {
      gradEdit = { grad: { ...it.grad }, old: it.grad };
      openSheet('grad');
      return;
    }
    if (e.kind === 'scroll' || e.kind === 'bpm' || e.kind === 'measure') {
      openPoint(e.kind, e.tick);
      return;
    }
  }
  evList = items;
  openSheet('evlist');
}

function renderEvListSheet(body: HTMLElement) {
  const items = (evList ?? []).filter((it) => (it.branch !== undefined && !!ed.mainCourse.branches?.[it.branch]) || it.events.some((e) => ed.course.events.includes(e)));
  $('sheetTitle').textContent = 'イベント';
  if (!items.length) {
    body.innerHTML = '<p class="note">イベントはありません</p>';
    return;
  }
  body.innerHTML = `<div class="ev-list">${items.map((it, i) => {
    const e = it.events[0];
    const br = it.branch !== undefined ? ed.mainCourse.branches?.[it.branch] : undefined;
    const name = br ? `#BRANCHSTART ${br.type},${br.x},${br.y}` : it.grad ? `グラデ ${it.grad.from}→${it.grad.to}（${it.grad.mode === 'linear' ? '等差' : '等比'}）` : esc(eventText(e));
    const editable = !!br || !!it.grad || e.kind === 'scroll' || e.kind === 'bpm' || e.kind === 'measure';
    return `<div class="ev-row"><i style="background:${br ? BRANCH_COLOR[Math.max(1, ed.branch)] : EVENT_COLOR[e.kind]}"></i><div class="ev-name">${name}<small>${posText(it.tick)}</small></div>
      ${editable ? `<button data-evi="${i}" data-evact="edit">変更</button>` : ''}<button data-evi="${i}" data-evact="del">消す</button></div>`;
  }).join('')}</div>`;
  body.querySelectorAll<HTMLButtonElement>('[data-evact]').forEach((b) => {
    b.addEventListener('click', () => {
      const it = items[Number(b.dataset.evi)];
      if (b.dataset.evact === 'edit') {
        openEvents([it]);
        return;
      }
      const br = it.branch !== undefined ? ed.mainCourse.branches?.[it.branch] : undefined;
      if (br) ed.removeBranch(br);
      else if (it.grad) ed.removeGrad(it.grad);
      else ed.removeEvent(it.events[0]);
      toast('消しました');
      // 一覧を描き直す（refreshSheet から）
    });
  });
}

$('sheetBody').addEventListener('change', (e) => {
  const el = e.target as HTMLInputElement;
  const k = el.dataset.evshow as keyof EventShow | undefined;
  if (!k) return;
  settings.evShow[k] = el.checked;
  saveSettings();
  view.evShow = settings.evShow;
  view.invalidate();
});

/** 位置の表示（小節・拍） */
function posText(tick: number) {
  const m = ed.measureOf(tick);
  const beat = (tick - m.start) / beatTicks(m) + 1;
  return `小節 ${m.index + 1}・${Number(beat.toFixed(3))} 拍目`;
}

// ---------- BPM・OFFSET の自動測定 ----------

const tempoState: {
  running: boolean; progress: number; result: TempoResult | null; error: string; mul: number[]; shift: number;
  /** OFFSET の手での微調整（秒、＋で拍の線が後ろへ） */
  fine: number;
  /** 波形の表示: 真ん中の時刻と、表示する長さ（秒） */
  viewAt: number; span: number;
  /** 測り直すときに小節の頭にする時刻（秒） */
  anchors: number[];
  /** 波形をタップして置くカーソル（秒、拍の位置。-1 は無し） */
  cursor: number;
  /** 区間ごとに手で決めた拍子（null は自動） */
  meterSel: (Meter | null)[];
  /** 手で直した案（区間を分ける・動かす・消す・BPM を書き換えたら、ここに測った案を写して直していく。null は測ったまま） */
  plan: TempoPlan | null;
  /** 元に戻す・やり直す */
  undo: string[]; redo: string[];
  /** 選んでいる区間 */
  sel: number;
  /** 波形の上の 1 本指の操作（移動・拍の線・分ける） */
  tool: TempoTool;
} = {
  running: false, progress: 0, result: null, error: '', mul: [], shift: 0, fine: 0, viewAt: 0, span: 2,
  anchors: [], cursor: -1, meterSel: [], plan: null, undo: [], redo: [], sel: 0, tool: 'hand',
};

/** 今の案（手で直していればその案、まだなら測った結果から作る） */
function curTempoPlan(): TempoPlan | null {
  const st = tempoState;
  if (!st.result) return null;
  return st.plan ?? tempoPlan(st.result, TPB, st.mul, st.shift, st.fine);
}
/** 測ったままの案で、区間が測った結果の区間と 1 対 1 のとき（拍子の「自動」や ÷2・×2 を測った結果の側で扱える） */
function tempoRaw(): boolean {
  const st = tempoState;
  const p = curTempoPlan();
  return !st.plan && !!st.result && !!p && p.changes.length + 1 === st.result.segments.length;
}
function tempoSnap(): string {
  const st = tempoState;
  return JSON.stringify({ plan: st.plan, mul: st.mul, shift: st.shift, fine: st.fine, meterSel: st.meterSel, meters: st.result?.meters ?? null, sel: st.sel });
}
function tempoPush() {
  const st = tempoState;
  // 値の箱をドラッグしている間は、最初の 1 回だけ覚える
  if (tempoBatch > 0) {
    if (tempoBatchPushed) return;
    tempoBatchPushed = true;
  }
  st.undo.push(tempoSnap());
  if (st.undo.length > 200) st.undo.shift();
  st.redo = [];
}
function tempoRestore(s: string) {
  const st = tempoState;
  const v = JSON.parse(s) as { plan: TempoPlan | null; mul: number[]; shift: number; fine: number; meterSel: (Meter | null)[]; meters: TempoResult['meters'] | null; sel: number };
  Object.assign(st, { plan: v.plan, mul: v.mul, shift: v.shift, fine: v.fine, meterSel: v.meterSel, sel: v.sel });
  if (st.result) st.result.meters = v.meters ?? undefined;
}
/** 案を手で直す（変わったときだけ、元に戻せるように覚えてから） */
function tempoEditPlan(fn: (p: TempoPlan) => TempoPlan | null, sel?: number): boolean {
  const st = tempoState;
  const p0 = curTempoPlan();
  if (!p0) return false;
  const p = fn(p0);
  if (!p || JSON.stringify(p) === JSON.stringify(p0)) return false;
  tempoPush();
  st.plan = p;
  if (sel !== undefined) st.sel = sel;
  st.sel = Math.max(0, Math.min(p.changes.length, st.sel));
  return true;
}

/** 測定画面の確認再生: 区間の少し前から音源を流し、案の拍でメトロノームを鳴らす（調整するとすぐ反映） */
const tempoPreview = { on: false, row: -1, scheduled: 0 };
async function startTempoPreview(row: number, from: number) {
  stopPlayback();
  Object.assign(tempoPreview, { on: false, row, scheduled: from - 0.001 });
  tempoState.viewAt = from + tempoState.span * 0.3;
  await audio.startAt(from, 1);
  if (tempoPreview.row === row) tempoPreview.on = true;
}
function stopTempoPreview() {
  if (tempoPreview.row === -1) return;
  tempoPreview.on = false;
  tempoPreview.row = -1;
  audio.stop();
}
function tickTempoPreview() {
  const st = tempoState;
  if (sheet !== 'tempo' || !st.result) { stopTempoPreview(); return; }
  const p = curTempoPlan();
  if (!p) return;
  const now = audio.now();
  if (now > st.result.duration + 0.5) {
    stopTempoPreview();
    renderSheet();
    return;
  }
  // これから 0.25 秒以内に鳴る拍を予約する
  const horizon = now + 0.25;
  for (const b of planBeatTimes(p, TPB, horizon)) {
    if (b.t > tempoPreview.scheduled && b.t >= now - 0.02) audio.scheduleMetro(b.bar, b.t);
  }
  tempoPreview.scheduled = Math.max(tempoPreview.scheduled, horizon);
  // 波形は今の位置を追いかける
  st.viewAt = now + st.span * 0.3;
  drawTempoWave(p, now);
  drawTempoOverview(p, now);
  updateTempoLcd();
}

/** 音源を 1 ch にまとめて、別のスレッドで測る（使えないときはこの画面で測る） */
function startTempo(again = false) {
  const buf = audio.buffer;
  if (!buf) {
    toast('先に音源を読み込んでください');
    return;
  }
  stopPlayback();
  stopTempoPreview();
  const mono = new Float32Array(buf.length);
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < d.length; i++) mono[i] += d[i] / buf.numberOfChannels;
  }
  // 測り直し（again）のときは、手で決めた 1 拍目・拍子・表示の位置をそのまま使う
  const keep = again ? { viewAt: tempoState.viewAt, span: tempoState.span } : { viewAt: -1, span: 2, anchors: [], meterSel: [] };
  Object.assign(tempoState, { running: true, progress: 0, result: null, error: '', mul: [], shift: 0, fine: 0, plan: null, undo: [], redo: [], sel: 0, cursor: -1, ...keep });
  const opts: TempoOptions = { anchors: [...tempoState.anchors], meters: [...tempoState.meterSel] };
  if (again) renderSheet();
  else openSheet('tempo');
  const done = (r: TempoResult) => {
    tempoState.running = false;
    tempoState.result = r;
    tempoState.mul = r.segments.map(() => 1);
    // 区間の数が変わったら、手で決めた拍子は使えないので自動に戻す
    if (tempoState.meterSel.length !== r.segments.length) tempoState.meterSel = r.segments.map(() => null);
    if (sheet === 'tempo') renderSheet();
  };
  const fail = (msg: string) => {
    tempoState.running = false;
    tempoState.error = msg;
    if (sheet === 'tempo') renderSheet();
  };
  const runHere = () => {
    setTimeout(() => {
      try { done(analyzeTempo(mono, buf.sampleRate, undefined, opts)); } catch (err) { fail(err instanceof Error ? err.message : String(err)); }
    }, 50);
  };
  const setBar = (p: number) => {
    tempoState.progress = p;
    const bar = document.getElementById('tempoBar');
    if (bar) bar.style.width = `${Math.round(p * 100)}%`;
  };
  // 音源分離と拍の AI（Beat This!）の結果は、同じ音源なら使い回す（測り直しのたびに AI を動かさない）
  const hit = tempoAI && tempoAI.buf === buf ? tempoAI.ai : null;
  if (hit) opts.ai = hit;
  const dHit = tempoDrums && tempoDrums.buf === buf ? tempoDrums : null;
  if (dHit) {
    opts.drums = dHit.drums;
    opts.drumsSr = dHit.sr;
  }
  const run = ++tempoRun;
  // 0. 曲からドラムだけを取り出す（別のスレッドで動かし、終わったら閉じてメモリを返す）。できなければ飛ばす
  // 前回の分離の途中でアプリが落ちていたら（印が残っていたら）、次からは分離しない
  const DM_KEY = 'tjatelier-demucs-gpu';
  let dmLevel = 0;
  try {
    const t = localStorage.getItem(DM_KEY);
    dmLevel = t ? 1 : Number(localStorage.getItem(DM_KEY + '-level') ?? 0);
    if (t) localStorage.setItem(DM_KEY + '-level', String(dmLevel));
    localStorage.removeItem(DM_KEY);
  } catch {
    dmLevel = 0;
  }
  // 音源分離は GPU でだけ動かす（CPU では iPhone で長く、メモリが足りず落ちるため）
  const dmPrefer = USE_DEMUCS ? (['webgpu'] as const).slice(dmLevel) : [];
  const gpuOk = !!(navigator as unknown as { gpu?: unknown }).gpu;
  // 進み具合の割り振り: ドラムの取り出し 0〜DM、拍の AI DM〜AI、測る AI〜1
  const DM = dHit || !dmPrefer.length || !gpuOk ? 0 : 0.6;
  const AI = DM + (hit ? 0 : DM === 0 ? 0.7 : 0.2);
  if (!dHit && dmPrefer.length && gpuOk) {
    // 前に同じ曲から取り出したドラムが端末にあれば、それを使う
    const key = audioKey(mono, buf.sampleRate);
    void loadDrums(key).then((saved) => {
      if (run !== tempoRun || !tempoState.running) return;
      if (saved) {
        tempoDrums = { buf: buf!, drums: saved.drums, sr: saved.sr };
        opts.drums = saved.drums;
        opts.drumsSr = saved.sr;
        beatAI();
      } else separate(key);
    });
    return;
  }
  beatAI();
  function separate(key: string) {
    if (!buf) return;
    let dw: Worker | null = null;
    try {
      dw = new Worker(new URL('./audio/demucsWorker.ts', import.meta.url), { type: 'module' });
    } catch {
      dw = null;
    }
    if (dw) {
      const w = dw;
      const next = (drums?: Float32Array, sr?: number) => {
        w.terminate();
        try {
          localStorage.removeItem(DM_KEY);
        } catch {
          // 印を消せなくても続ける
        }
        if (run !== tempoRun || !tempoState.running) return;
        if (drums && sr) {
          tempoDrums = { buf: buf!, drums, sr };
          void saveDrums(key, drums, sr);
          opts.drums = drums;
          opts.drumsSr = sr;
        }
        beatAI();
      };
      w.onmessage = (e: MessageEvent<{ type: string; p?: number; drums?: Float32Array; sr?: number; backend?: string; message?: string }>) => {
        if (e.data.type === 'progress') setBar((e.data.p ?? 0) * DM);
        else if (e.data.type === 'backend') {
          try {
            localStorage.setItem(DM_KEY, e.data.backend ?? '');
          } catch {
            // 印を残せなくても続ける
          }
        }
        else if (e.data.type === 'done') {
          console.info('音源分離', e.data.backend);
          next(e.data.drums, e.data.sr);
        } else {
          console.warn('音源分離を使えませんでした', e.data.message);
          next();
        }
      };
      w.onerror = () => next();
      w.postMessage({ mono, sr: buf.sampleRate, base: new URL('./', location.href).href, prefer: dmPrefer });
      return;
    }
    beatAI();
  }
  // 1. 拍の AI を別のスレッドで動かし、終わったらそのスレッドを閉じる（AI の使ったメモリを返してから測る）
  //    AI が動かせないときは、これまでの測り方だけで測る
  function beatAI() {
  if (!buf) return;
  if (!hit) {
    let bw: Worker | null = null;
    try {
      bw = new Worker(new URL('./audio/beatWorker.ts', import.meta.url), { type: 'module' });
    } catch {
      bw = null;
    }
    if (bw) {
      const w = bw;
      const next = (ai?: BeatAI) => {
        w.terminate();
        if (run !== tempoRun || !tempoState.running) return;
        if (ai) {
          tempoAI = { buf, ai };
          opts.ai = ai;
        }
        measure();
      };
      w.onmessage = (e: MessageEvent<{ type: string; p?: number; ai?: BeatAI; message?: string }>) => {
        if (e.data.type === 'progress') setBar(DM + (e.data.p ?? 0) * (AI - DM));
        else if (e.data.type === 'done') next(e.data.ai);
        else {
          console.warn('拍の AI を使えませんでした', e.data.message);
          next();
        }
      };
      w.onerror = () => next();
      w.postMessage({ mono, sr: buf.sampleRate, base: new URL('./', location.href).href });
      return;
    }
  }
  measure();
  }
  // 2. BPM・OFFSET を測る
  function measure() {
  if (!buf) return;
  let worker: Worker;
  try {
    worker = new Worker(new URL('./audio/tempoWorker.ts', import.meta.url), { type: 'module' });
  } catch {
    runHere();
    return;
  }
  let started = false;
  worker.onmessage = (e: MessageEvent<{ type: string; p?: number; result?: TempoResult; message?: string }>) => {
    started = true;
    const m = e.data;
    if (m.type === 'progress') {
      setBar(AI + (m.p ?? 0) * (1 - AI));
    } else if (m.type === 'done' && m.result) {
      worker.terminate();
      if (run !== tempoRun) return;
      done(m.result);
    } else if (m.type === 'error') {
      worker.terminate();
      fail(m.message ?? '測れませんでした');
    }
  };
  worker.onerror = () => {
    worker.terminate();
    if (!started) runHere();
    else fail('測れませんでした');
  };
  // 測れなかったときにこの画面で測り直せるよう、データは渡さずに写す（transfer しない）
  worker.postMessage({ mono, sr: buf.sampleRate, opts });
  }
}
/** 測るたびに増える番号 */
let tempoRun = 0;
/** 拍の AI の結果（音源ごと。測り直しのたびに AI を動かさない） */
let tempoAI: { buf: AudioBuffer; ai: BeatAI } | null = null;
/** 音源分離でドラムを取り出してから測るか */
const USE_DEMUCS = true;
/** 曲から取り出したドラムの音（音源ごと） */
let tempoDrums: { buf: AudioBuffer; drums: Float32Array; sr: number } | null = null;

const fmtSec = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;

const METER_CHOICES = ['2/4', '3/4', '4/4', '5/4', '6/4', '7/4', '3/8', '5/8', '6/8', '7/8', '9/8', '12/8'];
const parseMeter = (v: string): Meter => { const [n, d] = v.split('/').map(Number); return { num: n, den: d }; };
function meterOptions(auto: Meter | undefined, sel: Meter | null, withAuto = true) {
  const a = auto ? `${auto.num}/${auto.den}` : '4/4';
  const cur = sel ? `${sel.num}/${sel.den}` : withAuto ? 'auto' : a;
  const list = METER_CHOICES.includes(cur) || cur === 'auto' ? METER_CHOICES : [...METER_CHOICES, cur];
  return (withAuto ? `<option value="auto" ${cur === 'auto' ? 'selected' : ''}>自動（${a}）</option>` : '') + list.map((m) => `<option value="${m}" ${cur === m ? 'selected' : ''}>${m}</option>`).join('');
}

/** 区間の色（BPM ごとに色相を変える。だんだん変わる所は少しずつ色が変わる） */
function tempoColor(bpm: number, alpha = 1) {
  // 淡い青（--accent の色相）でそろえ、BPM ごとに色相と濃さを少しずつ変えて見分ける
  const k = ((Math.log2(bpm / 60) * 2.3) % 1 + 1) % 1;
  return `hsla(${(180 + k * 40).toFixed(0)}, ${(32 + k * 14).toFixed(0)}%, ${(30 + k * 18).toFixed(0)}%, ${alpha})`;
}

/** tick → 「小節 n」「小節 n 拍 b」 */
function tempoBarLabel(p: TempoPlan, tick: number) {
  if (tick < 0) return '曲の頭';
  const bars = planBars(p, TPB, tick);
  const b = bars[bars.length - 1] ?? { tick: 0, n: 1 };
  const beat = (tick - b.tick) / TPB;
  return Math.abs(beat) < 1e-6 ? `小節 ${b.n}` : `小節 ${b.n} 拍 ${Number((beat + 1).toFixed(2))}`;
}

/** 波形のダブルタップを見分けるための、前のタップ（描き直しても消えないように外に置く） */
let tempoLastTap = { at: 0, t: 0 };

/** その時刻にいちばん近い拍の時刻 */
function nearestBeat(p: TempoPlan, t: number): number {
  const tick = tickAtTime(p, TPB, t);
  const sec = editSections(p)[sectionAtTime(p, TPB, t)];
  return planTimeAt(p, TPB, sec.s + Math.round((tick - sec.s) / TPB) * TPB);
}

/** 波形の上のルーラー（小節の番号）の高さ */
const T_RULER = 22;
/** 置く・動かすツール（FL Studio Mobile のように、左の列で選ぶ） */
type TempoTool = 'hand' | 'slide' | 'split';
const TEMPO_TOOLS: [TempoTool, string, string][] = [
  ['hand', '移動', '<path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V12"/><path d="M11 11V4.5a1.5 1.5 0 0 1 3 0V11"/><path d="M14 11V6.5a1.5 1.5 0 0 1 3 0V14c0 4-2.5 7-6 7-2.6 0-4.2-1.4-5.6-3.6L3.6 14.6a1.5 1.5 0 0 1 2.5-1.6L8 15.5"/>'],
  ['slide', '拍の線', '<path d="M4 4v16M10 4v16M16 4v16"/><path d="m18 9 3 3-3 3"/><path d="M13 12h8"/>'],
  ['split', '分ける', '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M20 4 8.1 15.9M14.5 14.5 20 20M8.1 8.1 12 12"/>'],
];
const ic = (d: string) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const IC = {
  close: ic('<path d="M6 6l12 12M18 6 6 18"/>'),
  undo: ic('<path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>'),
  redo: ic('<path d="m15 14 5-5-5-5"/><path d="M20 9H10a6 6 0 0 0 0 12h3"/>'),
  play: ic('<path d="M7 4.5v15l12.5-7.5z" class="fill"/>'),
  stop: ic('<rect x="6" y="6" width="12" height="12" class="fill"/>'),
  home: ic('<path d="M6 5v14"/><path d="M19 5v14L9 12z" class="fill"/>'),
  plus: ic('<path d="M12 5v14M5 12h14"/>'),
  minus: ic('<path d="M5 12h14"/>'),
  fit: ic('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>'),
  ok: ic('<path d="m5 12.5 4.5 4.5L19 7.5"/>'),
  trash: ic('<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>'),
};

/** 上のバーの表示（カーソルまたは再生中の位置: 小節 : 拍 と、時刻） */
function updateTempoLcd() {
  const st = tempoState;
  const pos = document.getElementById('tempoLcdPos');
  const p = curTempoPlan();
  if (!pos || !p) return;
  const at = tempoPreview.on ? audio.now() : st.cursor >= 0 ? st.cursor : -1;
  pos.textContent = at >= 0 ? tempoBarLabel(p, Math.round(tickAtTime(p, TPB, at))).replace('小節 ', '').replace(' 拍 ', ' : ') : '—';
  $('tempoLcdTime').textContent = at >= 0 ? fmtSec(at) : '';
  pos.closest('.daw-lcd')?.classList.toggle('empty', at < 0);
}

/** 区間の BPM を変えるドラッグ・tap 入力・‹ › を、元に戻すの記録 1 回にまとめる */
let tempoBatch = 0;
let tempoBatchPushed = false;

function renderTempoSheet(body: HTMLElement) {
  $('sheetTitle').textContent = 'BPM・OFFSET';
  const st = tempoState;
  const bindCancel = () => body.querySelectorAll<HTMLButtonElement>('[data-tact]').forEach((b) => b.addEventListener('click', () => {
    if (b.dataset.tact === 'ok') {
      const p = curTempoPlan()!;
      ed.applyTempo(p);
      toast(`BPM ${p.bpm}・OFFSET ${p.offset.toFixed(3)} を入れました`);
    }
    closeSheet();
  }));
  if (st.running || st.error || !st.result || !curTempoPlan()) {
    const msg = st.running ? '曲全体を調べています…' : st.error ? `測れませんでした: ${st.error}` : '拍が見つかりませんでした';
    body.innerHTML = `<div class="daw">
      <header class="daw-top"><button class="daw-ic" data-tact="cancel" aria-label="閉じる">${IC.close}</button></header>
      <div class="daw-wait"><p>${msg}</p>${st.running ? `<div class="tempo-progress"><i id="tempoBar" style="width:${Math.round(st.progress * 100)}%"></i></div>` : ''}</div>
    </div>`;
    bindCancel();
    return;
  }
  const r = st.result;
  const plan0 = curTempoPlan()!;
  // 波形の最初の表示: 最初の 1 拍目のあたり
  if (st.viewAt < 0) st.viewAt = Math.max(0, -plan0.offset + st.span * 0.3);
  const secs = editSections(plan0);
  st.sel = Math.max(0, Math.min(secs.length - 1, st.sel));
  const raw = tempoRaw();
  const sec = secs[st.sel];
  const fmtB = (b: number) => String(Number(b.toFixed(3)));
  const meterSel = raw
    ? `<select data-tmeter aria-label="拍子">${meterOptions(r.meterAuto?.[st.sel], st.meterSel[st.sel] ?? null)}</select>`
    : `<select data-tmeter aria-label="拍子">${meterOptions(undefined, meterAtTick(plan0, Math.max(0, sec.s)), false)}</select>`;
  const firstBar = (() => {
    // 音源の頭以降で最初の小節の頭（この拍から測り直す所）
    const bars = planBars(plan0, TPB, Math.max(0, ...plan0.changes.map((c) => c.tick)) + 64 * TPB);
    for (const b of bars) { const t = planTimeAt(plan0, TPB, b.tick); if (t >= -0.02) return { t: Math.max(0, t), n: b.n }; }
    return { t: 0, n: 1 };
  })();
  const playing = tempoPreview.row !== -1;
  body.innerHTML = `<div class="daw">
    <header class="daw-top">
      <button class="daw-ic" data-tact="cancel" aria-label="やめる">${IC.close}</button>
      <button class="daw-ic" data-tundo aria-label="元に戻す" ${st.undo.length ? '' : 'disabled'}>${IC.undo}</button>
      <button class="daw-ic" data-tredo aria-label="やり直す" ${st.redo.length ? '' : 'disabled'}>${IC.redo}</button>
      <span class="daw-sep"></span>
      <button class="daw-ic" data-thome aria-label="区間の頭へ">${IC.home}</button>
      <button class="daw-ic daw-play ${playing ? 'on' : ''}" data-tplayhere aria-label="${playing ? '止める' : 'カーソルから再生'}">${playing ? IC.stop : IC.play}</button>
      <div class="daw-lcd"><b id="tempoLcdPos"></b><small id="tempoLcdTime"></small></div>
      <span class="daw-sp"></span>
      <button class="daw-btn" data-tremeasure>測り直す</button>
      <button class="daw-ok" data-tact="ok">${IC.ok}<span>入れる</span></button>
    </header>
    <div class="daw-main">
      <nav class="daw-tools">
        ${TEMPO_TOOLS.map(([k, label, d]) => `<button data-ttool="${k}" class="${st.tool === k ? 'on' : ''}">${ic(d)}<small>${label}</small></button>`).join('')}
      </nav>
      <div class="daw-stage">
        <canvas id="tempoOverview" class="daw-ov"></canvas>
        <canvas id="tempoWave" class="daw-wave"></canvas>
      </div>
    </div>
    <footer class="daw-insp" style="--c:${tempoColor(sec.bpm)}">
      ${valueBoxHtml('sec', '区間', { cls: 'dv-sec' })}
      ${valueBoxHtml('bpm', 'BPM', { cls: 'dv-big', extra: '<div class="dv-x"><button data-tmul="0.5">÷2</button><button data-tmul="2">×2</button></div>' })}
      <div class="dv"><span class="dv-l">拍子</span>${meterSel}</div>
      ${valueBoxHtml('shift', '1 拍目')}
      <span class="daw-sp"></span>
      <div class="daw-acts ic">
        <button data-tplay class="${tempoPreview.row === st.sel ? 'on' : ''}" aria-label="${tempoPreview.row === st.sel ? '止める' : '区間を再生'}">${tempoPreview.row === st.sel ? IC.stop : IC.play}</button>
        <button data-tsplit ${st.cursor >= 0 ? '' : 'disabled'} aria-label="カーソルで分ける">${ic(TEMPO_TOOLS[2][2])}</button>
        <button data-tdel class="bad" ${secs.length > 1 ? '' : 'disabled'} aria-label="区間を消す">${IC.trash}</button>
      </div>
    </footer>
  </div>`;
  bindCancel();
  const rerender = () => renderTempoSheet(body);
  const cv = body.querySelector<HTMLCanvasElement>('#tempoWave')!;
  const W = () => Math.max(1, cv.clientWidth);
  const lcd = updateTempoLcd;
  let refreshBoxes = () => {};
  const update = () => {
    const p = curTempoPlan()!;
    drawTempoWave(p, tempoPreview.on ? audio.now() : -1);
    drawTempoOverview(p, tempoPreview.on ? audio.now() : -1);
    lcd();
    refreshBoxes();
  };
  const selectAt = (t: number) => { st.sel = sectionAtTime(curTempoPlan()!, TPB, t); };
  const clampView = () => { st.viewAt = Math.max(-st.span * 0.4, Math.min(r.duration + st.span * 0.4, st.viewAt)); };

  // ---- 曲全体の帯: タップで区間を選ぶ・境目をドラッグ・帯をドラッグで表示する所を動かす ----
  const ov = body.querySelector<HTMLCanvasElement>('#tempoOverview')!;
  const ovTime = (x: number) => Math.max(0, Math.min(r.duration, (x / Math.max(1, ov.clientWidth)) * r.duration));
  bindTempoDrag(ov, ovTime, () => (r.duration / Math.max(1, ov.clientWidth)) * 10, {
    tap: (t) => {
      selectAt(t);
      if (!tempoPreview.on) st.viewAt = t;
      rerender();
    },
    pan: (t) => { if (!tempoPreview.on) { st.viewAt = t; update(); } },
    after: rerender,
  });

  // ---- 波形: ルーラーでカーソル・境目のドラッグ・ツールごとの操作・2 本指でピンチ ----
  const cvTime = (x: number) => st.viewAt - st.span / 2 + (x / W()) * st.span;
  const tapAt = (t: number) => {
    const p = curTempoPlan()!;
    if (st.tool === 'split') {
      const res = splitAt(p, TPB, nearestBeat(p, t));
      if (!res) toast('区間の頭では分けられません');
      else tempoEditPlan(() => res.plan, res.index);
      rerender();
      return;
    }
    const now = performance.now();
    if (now - tempoLastTap.at < 400 && Math.abs(t - tempoLastTap.t) < st.span * 0.03) {
      // ダブルタップ: そこから新しい区間
      tempoLastTap = { at: 0, t: 0 };
      const res = splitAt(p, TPB, t);
      if (res) tempoEditPlan(() => res.plan, res.index);
      rerender();
      return;
    }
    tempoLastTap = { at: now, t };
    st.cursor = Math.max(0, Math.min(r.duration, nearestBeat(p, t)));
    selectAt(st.cursor);
    rerender();
  };
  bindTimeline(cv, {
    single: (x, y) => {
      const p = curTempoPlan()!;
      const t = cvTime(x);
      if (y < T_RULER) {
        // ルーラー: なぞってカーソルを拍に合わせて動かす
        const set = (xx: number) => {
          const q = curTempoPlan()!;
          st.cursor = Math.max(0, Math.min(r.duration, nearestBeat(q, cvTime(xx))));
          selectAt(st.cursor);
          update();
        };
        set(x);
        return { move: (xx) => set(xx), end: () => rerender() };
      }
      // 境目（区間の頭）の近く: どのツールでも境目を動かす
      let k = -1;
      let best = (st.span / W()) * 14;
      editSections(p).forEach((s, i) => {
        if (i === 0) return;
        const d = Math.abs(planTimeAt(p, TPB, s.s) - t);
        if (d < best) { best = d; k = i; }
      });
      if (k > 0) {
        const base = p;
        let pushed = false;
        return {
          move: (xx) => {
            const prev = editSections(base)[k - 1];
            const tp = planTimeAt(base, TPB, prev.s);
            const to = prev.s + ((cvTime(xx) - tp) * prev.bpm * TPB) / 60;
            const q = moveBoundary(base, TPB, k, to);
            if (JSON.stringify(q) !== JSON.stringify(curTempoPlan())) {
              if (!pushed) { tempoPush(); pushed = true; }
              st.plan = q;
              st.sel = k;
              update();
            }
          },
          end: (moved) => { if (moved) rerender(); else tapAt(t); },
        };
      }
      if (st.tool === 'slide') {
        // 拍の線ツール: 横にドラッグで拍の線を動かす
        let s0: { plan: TempoPlan | null; fine: number } | null = null;
        return {
          move: (_xx, _yy, dx) => {
            if (!s0) { tempoPush(); s0 = { plan: st.plan ? curTempoPlan() : null, fine: st.fine }; }
            const d = Math.round(((dx / W()) * st.span) * 1000) / 1000;
            if (s0.plan) st.plan = nudge(s0.plan, d);
            st.fine = Math.round((s0.fine + d) * 1000) / 1000;
            update();
          },
          end: (moved) => { if (moved) rerender(); else tapAt(t); },
        };
      }
      // 移動・分けるツール: ドラッグで表示する所を動かす、タップは各ツールの操作
      const v0 = st.viewAt;
      return {
        move: (_xx, _yy, dx) => {
          if (tempoPreview.on) return;
          st.viewAt = v0 - (dx / W()) * st.span;
          clampView();
          update();
        },
        end: (moved) => { if (!moved) tapAt(t); },
      };
    },
    pan: (dx) => {
      if (tempoPreview.on) return;
      st.viewAt -= (dx / W()) * st.span;
      clampView();
      update();
    },
    zoom: (k, x) => {
      const tx = cvTime(x);
      st.span = Math.min(64, Math.max(0.25, st.span * k));
      if (!tempoPreview.on) st.viewAt = tx - (x / W() - 0.5) * st.span;
      clampView();
      update();
    },
  });

  // ---- 値の箱（上下にドラッグ・‹ ›・タップで入力） ----
  const curSec = () => editSections(curTempoPlan()!)[st.sel];
  const goSec = (i: number) => {
    const p = curTempoPlan()!;
    const ss = editSections(p);
    st.sel = Math.max(0, Math.min(ss.length - 1, i));
    const t = st.sel === 0 ? Math.max(0, -p.offset) : planTimeAt(p, TPB, ss[st.sel].s);
    if (!tempoPreview.on) st.viewAt = t + st.span * 0.3;
  };
  // BPM を書き換える（区間の長さはそのままで、後ろの区間の時刻は変わらない）
  const setSelBpm = (b: number) => {
    if (!(b >= 10 && b <= 2000)) { toast('BPM は 10〜2000 で入れてください'); return; }
    tempoEditPlan((p) => setBpm(p, TPB, st.sel, b));
  };
  const stepTick = (tick: number, dir: number) => tick + dir * TPB;
  const box = (k: string) => body.querySelector<HTMLElement>(`[data-dv="${k}"]`)!;
  const nudgeFine = (d: number) => {
    // 手で直した案では案の OFFSET を動かし、表示用に動かした量も数えておく
    if (st.plan) tempoEditPlan((p) => nudge(p, d));
    else tempoPush();
    st.fine = Math.round((st.fine + d) * 1000) / 1000;
  };
  refreshBoxes = bindValueBoxes(body, {
    sec: {
      get: () => `${st.sel + 1}/${editSections(curTempoPlan()!).length}`,
      step: (n) => goSec(st.sel + n),
      px: 28,
    },
    bpm: {
      get: () => fmtB(curSec().bpm),
      step: (n) => {
        const cur = curSec().bpm;
        // 小数の BPM は、まず整数にそろえる
        const base = cur !== Math.round(cur) ? (n > 0 ? Math.ceil(cur) - 1 : Math.floor(cur) + 1) : cur;
        setSelBpm(base + n);
      },
      px: 9,
      tap: () => inlineInput(box('bpm'), fmtB(curSec().bpm), (v) => { setSelBpm(Number(v)); rerender(); }),
    },
    start: {
      get: () => (st.sel === 0 ? '曲の頭' : tempoBarLabel(curTempoPlan()!, curSec().s).replace('小節 ', '').replace(' 拍 ', ' : ')),
      disabled: () => st.sel === 0,
      step: (n) => {
        for (let k = 0; k < Math.abs(n); k++) {
          const i = st.sel;
          tempoEditPlan((p) => {
            const q = setStart(p, TPB, i, stepTick(editSections(p)[i].s, Math.sign(n)));
            // またいで区間が減ったら、選ぶ区間も前へ
            st.sel = Math.min(i, editSections(q).length - 1) - (editSections(p).length - editSections(q).length);
            return q;
          });
        }
      },
      px: 16,
    },
    end: {
      get: () => (curSec().e === Infinity ? '最後' : tempoBarLabel(curTempoPlan()!, curSec().e).replace('小節 ', '').replace(' 拍 ', ' : ')),
      disabled: () => curSec().e === Infinity,
      step: (n) => {
        for (let k = 0; k < Math.abs(n); k++) {
          const i = st.sel;
          tempoEditPlan((p) => { const e = editSections(p)[i].e; return e === Infinity ? null : setEnd(p, TPB, i, stepTick(e, Math.sign(n))); });
        }
      },
      px: 16,
    },
    fine: {
      get: () => { const fm = Math.round(st.fine * 1000); return `${fm >= 0 ? '+' : ''}${fm}ms`; },
      step: (n) => nudgeFine(n * 0.001),
      px: 5,
      tap: () => inlineInput(box('fine'), String(Math.round(st.fine * 1000)), (v) => {
        const ms = Number(v.replace(/ms$/i, ''));
        if (Number.isFinite(ms)) nudgeFine(ms / 1000 - st.fine);
        rerender();
      }),
    },
    shift: {
      get: () => curTempoPlan()!.offset.toFixed(3),
      step: (n) => {
        if (st.plan) tempoEditPlan((p) => shiftDownbeat(p, TPB, n));
        else { tempoPush(); st.shift += n; }
        // 動かした 1 拍目（赤い線）が見えるところへ
        if (!tempoPreview.on) st.viewAt = -curTempoPlan()!.offset + st.span * 0.3;
      },
      px: 26,
    },
  }, {
    begin: () => { tempoBatch++; if (tempoBatch === 1) tempoBatchPushed = false; },
    end: () => { tempoBatch = Math.max(0, tempoBatch - 1); },
    changed: () => update(),
  });
  update();
  // 箱の ‹ › はその場で描き直す。ドラッグが終わったら、ボタンの使える・使えないも直すため作り直す
  body.querySelectorAll<HTMLElement>('[data-dvs]').forEach((b) => b.addEventListener('click', rerender));
  body.querySelectorAll<HTMLElement>('[data-dvv]').forEach((v) => v.addEventListener('pointerup', () => setTimeout(() => { if (!body.querySelector('.dv-in')) rerender(); }, 0)));

  const on = (sel: string, fn: (b: HTMLElement) => void) => body.querySelectorAll<HTMLElement>(sel).forEach((b) => b.addEventListener('click', () => { fn(b); rerender(); }));
  on('[data-ttool]', (b) => { st.tool = b.dataset.ttool as TempoTool; });
  on('[data-tundo]', () => {
    const s = st.undo.pop();
    if (!s) return;
    st.redo.push(tempoSnap());
    tempoRestore(s);
  });
  on('[data-tredo]', () => {
    const s = st.redo.pop();
    if (!s) return;
    st.undo.push(tempoSnap());
    tempoRestore(s);
  });
  on('[data-thome]', () => {
    const p = curTempoPlan()!;
    const s = editSections(p)[st.sel];
    st.cursor = Math.max(0, st.sel === 0 ? Math.max(0, -p.offset) : planTimeAt(p, TPB, s.s));
    if (!tempoPreview.on) st.viewAt = st.cursor + st.span * 0.3;
  });
  on('[data-tsplit]', () => {
    if (st.cursor < 0) return;
    const res = splitAt(curTempoPlan()!, TPB, st.cursor);
    if (!res) toast('区間の頭では分けられません');
    else tempoEditPlan(() => res.plan, res.index);
  });
  const curTick = () => Math.round(tickAtTime(curTempoPlan()!, TPB, st.cursor));
  on('[data-tfrom]', () => { if (st.cursor >= 0) tempoEditPlan((p) => setStart(p, TPB, st.sel, curTick())); });
  on('[data-tto]', () => { if (st.cursor >= 0) tempoEditPlan((p) => setEnd(p, TPB, st.sel, curTick())); });
  on('[data-tmul]', (b) => {
    const m = Number(b.dataset.tmul);
    if (tempoRaw()) {
      // 測ったままなら、測った結果の側で倍・半分にする（拍子も合わせて変わる）
      tempoPush();
      st.mul[st.sel] = Math.min(4, Math.max(0.25, st.mul[st.sel] * m));
    } else {
      const cur = editSections(curTempoPlan()!)[st.sel].bpm;
      tempoEditPlan((q) => setBpm(q, TPB, st.sel, cur * m));
    }
  });
  body.querySelector<HTMLSelectElement>('[data-tmeter]')?.addEventListener('change', (e) => {
    const v = (e.target as HTMLSelectElement).value;
    if (tempoRaw()) {
      tempoPush();
      st.meterSel[st.sel] = v === 'auto' ? null : parseMeter(v);
      // 拍子だけなら測り直さずに、小節の頭を決め直す
      computeMeters(r, st.meterSel, st.anchors);
    } else tempoEditPlan((p) => setMeter(p, st.sel, parseMeter(v)));
    rerender();
  });
  on('[data-tdel]', () => {
    const i = st.sel;
    tempoEditPlan((p) => removeSection(p, TPB, i), Math.max(0, i - 1));
  });
  body.querySelectorAll<HTMLButtonElement>('[data-tzoom]').forEach((b) => b.addEventListener('click', () => {
    st.span = Math.min(64, Math.max(0.25, st.span * Number(b.dataset.tzoom)));
    update();
  }));
  // 今の 1 拍目（OFFSET の所。音源の頭より前なら、その次の小節の頭）を小節の頭として測り直す
  body.querySelector('[data-tremeasure]')?.addEventListener('click', () => {
    st.anchors = [firstBar.t];
    startTempo(true);
  });
  on('[data-tplayhere]', () => {
    if (tempoPreview.row !== -1) stopTempoPreview();
    else void startTempoPreview(-2, st.cursor >= 0 ? st.cursor : Math.max(0, st.viewAt - st.span / 2));
  });
  on('[data-tplay]', () => {
    if (tempoPreview.row === st.sel) stopTempoPreview();
    else {
      const p = curTempoPlan()!;
      const s = editSections(p)[st.sel];
      void startTempoPreview(st.sel, Math.max(0, (st.sel === 0 ? 0 : planTimeAt(p, TPB, s.s)) - 1));
    }
  });
}

/**
 * 帯・波形の上の指の操作。境目（区間の頭）の近くを押したらその境目を動かす。
 * それ以外は、動かさずに離したら tap、動かしたら slide（拍の線を動かす）か pan（表示する所を動かす）
 */
function bindTempoDrag(
  cv: HTMLCanvasElement,
  timeAt: (x: number) => number,
  grab: () => number,
  h: {
    tap: (t: number) => void;
    pan?: (t: number) => void;
    slide?: (dt: number, start: unknown) => void;
    slideStart?: () => unknown;
    after: () => void;
  },
) {
  const st = tempoState;
  let drag: { x: number; t: number; moved: boolean; k: number; base: TempoPlan | null; pushed: boolean; start: unknown } | null = null;
  cv.addEventListener('pointerdown', (e) => {
    cv.setPointerCapture(e.pointerId);
    const x = localPoint(e, cv).x;
    const t = timeAt(x);
    const p = curTempoPlan();
    let k = -1;
    if (p) {
      // いちばん近い境目（区間 1 以降の頭）
      let best = grab();
      editSections(p).forEach((s, i) => {
        if (i === 0) return;
        const d = Math.abs(planTimeAt(p, TPB, s.s) - t);
        if (d < best) { best = d; k = i; }
      });
    }
    drag = { x, t, moved: false, k, base: p, pushed: false, start: undefined };
  });
  cv.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const x = localPoint(e, cv).x;
    if (!drag.moved && Math.abs(x - drag.x) < 6) return;
    drag.moved = true;
    const t = timeAt(x);
    if (drag.k > 0 && drag.base) {
      // 境目を動かす（前の区間の拍に合わせる）
      const base = drag.base;
      const prev = editSections(base)[drag.k - 1];
      const tp = planTimeAt(base, TPB, prev.s);
      const to = prev.s + ((t - tp) * prev.bpm * TPB) / 60;
      const p = moveBoundary(base, TPB, drag.k, to);
      if (JSON.stringify(p) !== JSON.stringify(curTempoPlan())) {
        if (!drag.pushed) { tempoPush(); drag.pushed = true; }
        st.plan = p;
        st.sel = drag.k;
        drawTempoWave(p, tempoPreview.on ? audio.now() : -1);
        drawTempoOverview(p, tempoPreview.on ? audio.now() : -1);
      }
      return;
    }
    if (h.slide && h.slideStart) {
      if (drag.start === undefined) drag.start = h.slideStart();
      if (drag.start !== null) h.slide(t - drag.t, drag.start);
      return;
    }
    h.pan?.(t);
  });
  const end = () => {
    if (!drag) return;
    const d = drag;
    drag = null;
    if (!d.moved) h.tap(d.t);
    else h.after();
  };
  cv.addEventListener('pointerup', end);
  cv.addEventListener('pointercancel', () => {
    if (drag?.moved) h.after();
    drag = null;
  });
}

/** キャンバスの大きさを画面に合わせる */
function fitCanvas(cv: HTMLCanvasElement) {
  // 3 倍の画面でも 2 倍で描く（見た目はほぼ同じで、キャンバスのメモリは半分以下）
  const dpr = Math.min(2, pixelRatio());
  const W = Math.max(1, cv.clientWidth);
  const H = Math.max(1, cv.clientHeight);
  if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) {
    cv.width = Math.round(W * dpr);
    cv.height = Math.round(H * dpr);
  }
  const ctx = cv.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, W, H };
}

/** 曲全体の波形（帯の背景用。音源ごとに 1 度だけ作る） */
let ovPeaks: { buf: AudioBuffer; peaks: Float32Array } | null = null;
function overviewPeaks(buf: AudioBuffer): Float32Array {
  if (ovPeaks?.buf === buf) return ovPeaks.peaks;
  const N = 2048;
  const peaks = new Float32Array(N);
  const chs = Array.from({ length: buf.numberOfChannels }, (_, i) => buf.getChannelData(i));
  for (let k = 0; k < N; k++) {
    const a = Math.floor((k / N) * buf.length);
    const b = Math.floor(((k + 1) / N) * buf.length);
    const step = Math.max(1, Math.floor((b - a) / 400));
    let m = 0;
    for (let i = a; i < b; i += step) for (const d of chs) m = Math.max(m, Math.abs(d[i]));
    peaks[k] = m;
  }
  ovPeaks = { buf, peaks };
  return peaks;
}

/** 曲全体の帯: 区間ごとに色を変え、BPM を書く。だんだん変わる所（短い区間が続く所）は「105→145」とまとめて書く */
function drawTempoOverview(plan: TempoPlan, playhead = -1) {
  const cv = document.getElementById('tempoOverview') as HTMLCanvasElement | null;
  const buf = audio.buffer;
  const st = tempoState;
  if (!cv || !buf || !st.result) return;
  const { ctx, W, H } = fitCanvas(cv);
  const dur = st.result.duration;
  const xOf = (t: number) => (Math.max(0, Math.min(dur, t)) / dur) * W;
  ctx.fillStyle = '#1d2023';
  ctx.fillRect(0, 0, W, H);
  const secs = editSections(plan);
  const xs = secs.map((s, i) => ({
    x0: i === 0 ? 0 : xOf(planTimeAt(plan, TPB, s.s)),
    x1: s.e === Infinity ? W : xOf(planTimeAt(plan, TPB, s.e)),
    bpm: s.bpm,
  }));
  xs.forEach((s) => {
    ctx.fillStyle = tempoColor(s.bpm);
    ctx.fillRect(s.x0, 0, Math.max(1, s.x1 - s.x0), H);
  });
  // 波形
  const peaks = overviewPeaks(buf);
  ctx.fillStyle = 'rgba(255,255,255,0.28)';
  for (let x = 0; x < W; x++) {
    const k0 = Math.floor((x / W) * peaks.length);
    const k1 = Math.max(k0 + 1, Math.floor(((x + 1) / W) * peaks.length));
    let m = 0;
    for (let k = k0; k < k1; k++) m = Math.max(m, peaks[k]);
    const h = m * (H - 20);
    ctx.fillRect(x, (H - 18) / 2 - h / 2, 1, Math.max(1, h));
  }
  // BPM の文字（狭い区間が続く所はまとめる）
  ctx.textAlign = 'center';
  ctx.fillStyle = '#fff';
  for (let i = 0; i < xs.length; ) {
    let j = i;
    if (xs[i].x1 - xs[i].x0 < 40) while (j + 1 < xs.length && xs[j + 1].x1 - xs[j + 1].x0 < 40) j++;
    const x0 = xs[i].x0;
    const x1 = xs[j].x1;
    const fmt = (b: number) => String(Number(b.toFixed(2)));
    const label = j > i ? `${fmt(xs[i].bpm)}→${fmt(xs[j].bpm)}` : fmt(xs[i].bpm);
    ctx.font = '800 13px "Makinas 4 Flat", sans-serif';
    if (ctx.measureText(label).width + 6 > x1 - x0) ctx.font = '800 10px "Makinas 4 Flat", sans-serif';
    if (ctx.measureText(label).width + 2 < x1 - x0) {
      ctx.fillStyle = 'rgba(0,0,0,0.55)';
      const w = ctx.measureText(label).width + 6;
      ctx.fillRect((x0 + x1) / 2 - w / 2, H - 19, w, 16);
      ctx.fillStyle = '#fff';
      ctx.fillText(label, (x0 + x1) / 2, H - 6);
    }
    i = j + 1;
  }
  ctx.textAlign = 'left';
  // 選んでいる区間
  const s = xs[st.sel];
  if (s) {
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 3;
    ctx.strokeRect(s.x0 + 1.5, 1.5, Math.max(3, s.x1 - s.x0 - 3), H - 3);
  }
  // 境目（つまみ）。狭い区間が続く所は細い線だけ
  xs.forEach((q, i) => {
    if (i === 0) return;
    const narrow = q.x1 - q.x0 < 12 || q.x0 - xs[i - 1].x0 < 12;
    if (narrow) {
      ctx.fillStyle = 'rgba(0,0,0,0.45)';
      ctx.fillRect(q.x0 - 0.5, 0, 1, H - 20);
      return;
    }
    ctx.fillStyle = '#000';
    ctx.fillRect(q.x0 - 2.5, 0, 5, H);
    ctx.fillStyle = '#fff';
    ctx.fillRect(q.x0 - 1, 0, 2, H);
  });
  // 下の波形に出している範囲
  const v0 = xOf(st.viewAt - st.span / 2);
  const v1 = xOf(st.viewAt + st.span / 2);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2;
  ctx.strokeRect(v0, 1, Math.max(3, v1 - v0), H - 2);
  if (playhead >= 0) {
    ctx.fillStyle = '#93cde2';
    ctx.fillRect(xOf(playhead) - 1, 0, 2, H);
  }
}

/** 確認画面の波形: 上にルーラー（小節の番号）、音の波形の上に案の拍の線（小節の頭は太い線、最初の 1 拍目は水色）と、BPM の変わり目の旗 */
function drawTempoWave(plan: TempoPlan, playhead = -1) {
  const cv = document.getElementById('tempoWave') as HTMLCanvasElement | null;
  const buf = audio.buffer;
  if (!cv || !buf) return;
  const st = tempoState;
  const { ctx, W, H: HH } = fitCanvas(cv);
  ctx.fillStyle = '#1d2023';
  ctx.fillRect(0, 0, W, HH);
  const t0 = st.viewAt - st.span / 2;
  const t1 = st.viewAt + st.span / 2;
  const xOf = (t: number) => ((t - t0) / st.span) * W;
  const beats = planBeatTimes(plan, TPB, t1 + 1);
  // ルーラー: 拍の目盛りと小節の番号（詰まるときは間引く）
  let lastLabel = -1e9;
  const marks: { x: number; major: boolean; label?: string }[] = [];
  for (const b of beats) {
    if (b.t < t0 - 0.01 || b.t > t1 + 0.01) continue;
    const x = xOf(b.t);
    const m: { x: number; major: boolean; label?: string } = { x, major: b.bar };
    if (b.bar && x - lastLabel >= 30) { m.label = String(b.n); lastLabel = x; }
    marks.push(m);
  }
  drawRuler(ctx, W, T_RULER, marks);
  ctx.save();
  ctx.translate(0, T_RULER);
  const H = HH - T_RULER;
  ctx.beginPath();
  ctx.rect(0, 0, W, H);
  ctx.clip();
  // 選んでいる区間を薄く塗る
  const secs = editSections(plan);
  const sel = secs[st.sel];
  if (sel) {
    const a = st.sel === 0 ? 0 : planTimeAt(plan, TPB, sel.s);
    const b = sel.e === Infinity ? (st.result?.duration ?? t1) : planTimeAt(plan, TPB, sel.e);
    ctx.fillStyle = 'rgba(77,159,190,0.16)';
    ctx.fillRect(xOf(a), 0, xOf(b) - xOf(a), H);
  }
  // 波形（1 px ごとの最大・最小）
  const sr = buf.sampleRate;
  const chs = Array.from({ length: buf.numberOfChannels }, (_, i) => buf.getChannelData(i));
  ctx.fillStyle = '#5b8fa3';
  const mid = H / 2 + 10;
  const amp = H / 2 - 14;
  for (let x = 0; x < W; x++) {
    const a = Math.floor((t0 + (x / W) * st.span) * sr);
    const b = Math.floor((t0 + ((x + 1) / W) * st.span) * sr);
    if (b <= 0 || a >= buf.length) continue;
    let mn = 0;
    let mx = 0;
    const step = Math.max(1, Math.floor((b - a) / 200));
    for (let i = Math.max(0, a); i < Math.min(buf.length, b); i += step) {
      let v = 0;
      for (const d of chs) v += d[i];
      v /= chs.length;
      if (v < mn) mn = v;
      if (v > mx) mx = v;
    }
    ctx.fillRect(x, mid - mx * amp, 1, Math.max(1, (mx - mn) * amp));
  }
  // 拍の線
  beats.forEach((b, k) => {
    if (b.t < t0 - 0.01 || b.t > t1 + 0.01) return;
    const x = xOf(b.t);
    ctx.fillStyle = k === 0 ? '#93cde2' : b.bar ? 'rgba(255,255,255,0.85)' : 'rgba(255,255,255,0.3)';
    ctx.fillRect(x - (b.bar ? 1 : 0.5), 0, b.bar ? 2 : 1, H);
  });
  // BPM の変わり目の旗（選んでいる区間は白）
  ctx.font = '800 13px "Makinas 4 Flat", sans-serif';
  secs.forEach((s, i) => {
    const t = planTimeAt(plan, TPB, s.s);
    const label = String(Number(s.bpm.toFixed(3)));
    const w = ctx.measureText(label).width + 12;
    if (i === 0 && t < t0) {
      // 最初の区間の旗は、画面の左端に小さく
      if (t0 < (secs[1] ? planTimeAt(plan, TPB, secs[1].s) : Infinity)) {
        ctx.fillStyle = i === st.sel ? '#ffffff' : tempoColor(s.bpm);
        ctx.globalAlpha = 0.9;
        ctx.fillRect(0, 0, w, 20);
        ctx.globalAlpha = 1;
        ctx.fillStyle = i === st.sel ? '#111' : '#fff';
        ctx.fillText(label, 6, 15);
      }
      return;
    }
    if (t < t0 - 1 || t > t1) return;
    const x = xOf(t);
    ctx.fillStyle = i === st.sel ? '#ffffff' : tempoColor(s.bpm);
    ctx.fillRect(x - 1.5, 0, 3, H);
    ctx.fillRect(x, 0, w, 20);
    // つまみ（下の端）
    ctx.fillRect(x - 6, H - 16, 12, 16);
    ctx.fillStyle = i === st.sel ? '#111' : '#fff';
    ctx.fillText(label, x + 6, 15);
  });
  // 音源の頭（0 秒）より前
  if (t0 < 0) {
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.fillRect(0, 0, xOf(0), H);
  }
  ctx.fillStyle = 'rgba(255,255,255,0.45)';
  ctx.font = '11px "Makinas 4 Flat", sans-serif';
  ctx.fillText(fmtSec(Math.max(0, t0)), 4, H - 5);
  ctx.restore();
  // カーソル（止まっている間は黄色の再生位置。再生中は点線で残す）
  if (st.cursor >= t0 && st.cursor <= t1) {
    const x = xOf(st.cursor);
    if (playhead < 0) drawPlayhead(ctx, x, HH, T_RULER);
    else {
      ctx.strokeStyle = 'rgba(255,201,77,0.6)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(x, T_RULER);
      ctx.lineTo(x, HH);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }
  // 確認再生中の今の位置
  if (playhead >= t0 && playhead <= t1) drawPlayhead(ctx, xOf(playhead), HH, T_RULER);
}

// ---------- 音源の切り貼り ----------
// FL Studio Mobile のプレイリストのように、音源をクリップにして並べる。トラックを足して重ねられ、別の音源も足せる。
// 画面のスクロールは、上の小節のバー（横）か、トラックの空き所・下の ＋ の所（縦横）をドラッグ（再生中も勝手には動かさない）。
// トラックの空き所をタップすると ＋ が出て、もう一度タップするとファイルから音源を取り込んでそこに置く。
// ルーラーをタップすると切り取りのマーク（黄色）がそこへ、マークを長押ししてから動かしても動く。
// マークを下へドラッグして、切りたいトラックの上で離すと、そこでクリップを切る。
// マーク・クリップの移動・端・音量の点はグリッドに合わせる。2 本指で横に拡大・縮小、縦に開くとトラックの高さ。
// 小節は譜面の 1 小節目を 1 として、その前は 0・-1…。クリップは 0 より前（1 小節目より前）にも置ける。
// 「反映」で並べた音を .ogg にし（0 より前に置いた分は音源が前に伸びる）、1 小節目の所に OFFSET を合わせる。
// 左はトラックの見出し（FL Studio Mobile のように）。トラックごとに赤→黄→緑→青→紫の順に色分けする

/** グリッド: -1 = 小節の頭、0 = なし、n = 1 小節（4/4）を n 分割（エディタのグリッドと同じ数え方） */
const ARR_GRIDS = [-1, 2, 4, 8, 16, 32, 0];
const arrGridLabel = (g: number) => (g === -1 ? '小節' : g === 0 ? 'なし' : `1/${g}`);
type ArrTool = 'move' | 'auto';
/** 音源（0 = 譜面の音源、ほかは足した音源） */
interface ArrSource { name: string; buf: AudioBuffer }
const arrState = {
  clips: [] as Clip[],
  /** トラックの数 */
  tracks: 1,
  /** 選んでいるクリップ（-1 は無し） */
  sel: -1,
  /** 譜面の音源の長さ */
  dur: 0,
  viewAt: 0,
  span: 1,
  /** 縦のスクロール（px） */
  vscroll: 0,
  /** トラックの高さの倍率（1 = 画面に収まる高さ） */
  vz: 1,
  /** 切り取りのマーク（再生もここから） */
  play: 0,
  /** 見出しで選んだトラック（クリップを選んでいないとき、見出しを色付きにする） */
  curTrack: 0,
  /** 空き所をタップして出した ＋（ここに音源を取り込む） */
  addAt: null as { track: number; t: number } | null,
  /** 上のバーの「…」のメニュー */
  more: false,
  /** グリッド（初めて開いたときはエディタのグリッド） */
  grid: NaN,
  tool: 'move' as ArrTool,
  gridMenu: false,
  /** マークを長押しして掴んでいるか（表示用） */
  markHold: false,
  /** マークを下へドラッグ中（離すと切る）。その指の y（キャンバスの中）。-1 は無し */
  cutDrag: -1,
  undo: [] as string[],
  redo: [] as string[],
};
/** 確認再生（並べた音を作って鳴らす。until 秒で止める） */
const arrPlay = { on: false, until: 0, origin: 0 };

function openCut() {
  const buf = audio.buffer;
  if (!buf) { toast('先に音源を読み込んでください'); return; }
  const d = Math.round(buf.duration * 1000) / 1000;
  if (Number.isNaN(arrState.grid)) arrState.grid = [2, 4, 8, 16, 32].includes(ed.divisor) ? ed.divisor : 4;
  arrSources = [{ name: ed.audio?.name ?? '音源', buf }];
  Object.assign(arrState, {
    clips: [{ src: 0, len: d, pos: 0, env: [], track: 0, srcId: 0 }],
    tracks: 1, sel: -1, dur: d, viewAt: d / 2, span: d * 1.04, vscroll: 0, vz: 1, play: 0, curTrack: 0, addAt: null, more: false,
    undo: [], redo: [], gridMenu: false, markHold: false, cutDrag: -1, tool: 'move',
  });
  arrCache = null;
  arrWork = null;
  openSheet('cut');
}

const fmtCut = (t: number) => `${t < 0 ? '-' : ''}${Math.floor(Math.abs(t) / 60)}:${(Math.abs(t) % 60).toFixed(2).padStart(5, '0')}`;
/** 「1:23.45」「83.45」を秒に */
const parseCut = (v: string) => {
  const m = v.match(/^(\d+):(\d+(?:\.\d*)?)$/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : Number(v);
};

const arrSnap = () => JSON.stringify({ clips: arrState.clips, sel: arrState.sel, tracks: arrState.tracks });
function arrPush() {
  arrState.undo.push(arrSnap());
  if (arrState.undo.length > 200) arrState.undo.shift();
  arrState.redo = [];
}
function arrRestore(s: string) {
  const v = JSON.parse(s) as { clips: Clip[]; sel: number; tracks: number };
  arrState.clips = v.clips;
  arrState.sel = v.sel;
  arrState.tracks = v.tracks;
}

/** 表示に使う長さ（譜面の音源より短くしても、その長さまでは見えるように） */
const arrTotal = () => Math.max(arrangeLength(arrState.clips), arrState.dur);
/** 新しい音源の OFFSET（1 小節目の頭が、新しい音源の何秒目か、のマイナス） */
const arrNewOffset = () => Math.round((ed.chart.offset - refShift(arrState.clips, -ed.chart.offset) + arrangeStart(arrState.clips)) * 1000) / 1000;
const srcDur = (c: Clip) => arrSources[c.srcId]?.buf.duration ?? arrState.dur;

/**
 * 譜面の小節とグリッドの線（新しい音源の時刻）。div: -1 = 小節の頭だけ、n = 1 小節（4/4）を n 分割。
 * 1 小節目は譜面の 1 小節目で、その前は最初の小節の長さ・BPM で 0・-1… と続ける
 */
function arrGrid(t0: number, t1: number, div: number): { t: number; bar: boolean; beat: boolean; n: number }[] {
  const sh = refShift(arrState.clips, -ed.chart.offset);
  const tm = ed.timing;
  const out: { t: number; bar: boolean; beat: boolean; n: number }[] = [];
  const endTick = Math.max(0, tm.timeToTick(t1 - sh)) + TPB * 8;
  const step = div > 0 ? (TPB * 4) / div : Infinity;
  const ms = ed.measuresUntil(endTick);
  if (ms.length) {
    const m0 = ms[0];
    const h0 = tm.tickToTime(0) + sh;
    const st = div > 0 ? step : m0.length;
    const dt = tm.tickToTime(st) - tm.tickToTime(0);
    const beat0 = beatTicks(m0);
    const pre: { t: number; bar: boolean; beat: boolean; n: number }[] = [];
    for (let k = 1; dt > 0 && h0 - k * dt >= t0 - 0.5 && k < 100000; k++) {
      const t = h0 - k * dt;
      if (t > t1 + 0.5) continue;
      const back = k * st;
      const tick = (((-back) % m0.length) + m0.length) % m0.length;
      pre.push({ t, bar: tick === 0, beat: Math.abs(tick / beat0 - Math.round(tick / beat0)) < 1e-6, n: Math.floor(-back / m0.length) + 1 });
    }
    out.push(...pre.reverse());
  }
  for (const m of ms) {
    const head = tm.tickToTime(m.start) + sh;
    if (head > t1 + 0.5) break;
    if (tm.tickToTime(m.start + m.length) + sh < t0 - 0.5) continue;
    const beat = beatTicks(m);
    for (let k = 0; k * step < m.length - 1e-6 || k === 0; k++) {
      const tick = k * (div > 0 ? step : 0);
      const t = tm.tickToTime(m.start + tick) + sh;
      if (t >= t0 - 0.5 && t <= t1 + 0.5) out.push({ t, bar: k === 0, beat: Math.abs(tick / beat - Math.round(tick / beat)) < 1e-6, n: m.index + 1 });
      if (div <= 0) break;
    }
  }
  return out;
}

/**
 * グリッドに合わせる: いちばん近いグリッドの線へ（タップでもドラッグでも）。
 * ほかのクリップの端・マーク・0 秒が tol 秒以内でグリッドより近ければ、そちらへ。グリッドが「なし」ならそのまま
 */
function arrQuantize(t: number, tol: number, except = -1, withMark = true): number {
  const a = arrState;
  if (a.grid === 0) return t;
  const win = Math.max(4, a.span);
  let g = t;
  let gd = Infinity;
  for (const x of arrGrid(t - win, t + win, a.grid)) { const d = Math.abs(x.t - t); if (d < gd) { gd = d; g = x.t; } }
  const edges = a.clips.flatMap((c, i) => (i === except ? [] : [c.pos, clipEnd(c)]));
  const e = snapTo(t, [...edges, ...(withMark ? [a.play] : []), 0], tol);
  return e !== t && Math.abs(e - t) < gd ? e : g;
}

/**
 * 並べた音を arrCache に書いて（並べ方が変わっていなければ前のまま）、その音と、チャンネルごとの中身（長さ n）を返す。
 * 入れ物は少し長めに作り、後ろは無音（再生は並べた長さで止める）
 */
function arrRenderShared(): { buf: AudioBuffer; chs: Float32Array[] } {
  const sr = arrSources[0].buf.sampleRate;
  const srcs = arrSources.map((s) => bufferChannels(s.buf));
  const { n, nch } = renderSize(srcs, sr, arrState.clips);
  const key = JSON.stringify(arrState.clips) + arrSources.length;
  const view = (b: AudioBuffer) => Array.from({ length: nch }, (_, i) => b.getChannelData(i).subarray(0, n));
  if (arrCache?.key === key) return { buf: arrCache.buf, chs: view(arrCache.buf) };
  let b = arrCache?.buf;
  if (!b || b.numberOfChannels !== nch || b.length < n) {
    // 足りないときだけ作り直す（前のものを先に手放す）
    arrCache = null;
    b = audio.ctx.createBuffer(nch, Math.ceil(n * 1.2), sr);
  } else {
    for (let i = 0; i < nch; i++) b.getChannelData(i).fill(0);
  }
  arrCache = { key, buf: b };
  let work: Float32Array[] | undefined;
  if (new Set(arrState.clips.map((c) => c.track)).size > 1) {
    if (!arrWork || arrWork.length < nch || arrWork[0].length < n) {
      arrWork = null;
      arrWork = Array.from({ length: nch }, () => new Float32Array(Math.ceil(n * 1.2)));
    }
    work = arrWork;
  }
  const chs = view(b);
  renderClips(srcs, sr, arrState.clips, chs, work);
  return { buf: b, chs };
}

function stopArrPlay() {
  if (!arrPlay.on) return;
  arrPlay.on = false;
  audio.stop();
}
/** 並べた音を作って（変わっていなければ前に作ったものを使って）、from 秒から鳴らす */
async function startArrPlay(from: number) {
  if (!arrSources.length) return;
  stopPlayback();
  stopArrPlay();
  // 鳴らす音（AudioBuffer）の中に直接書くので、コピーも作らない
  const { buf } = arrRenderShared();
  const origin = arrangeStart(arrState.clips);
  await audio.startAt(from - origin, 1, buf);
  Object.assign(arrPlay, { on: true, until: arrangeLength(arrState.clips), origin });
}
function tickArrPlay() {
  if (sheet !== 'cut') { stopArrPlay(); return; }
  const now = audio.now() + arrPlay.origin;
  if (now >= arrPlay.until) {
    stopArrPlay();
    renderSheet();
    return;
  }
  // 画面は動かさない（スクロールは上の小節のバーだけ）
  drawArr(now);
}

/** ルーラーの高さ・クリップの見出しの高さ・上下のすき間・「トラックを足す」の行の高さ */
const A_RULER = 26;
const A_HEAD = 16;
const A_PAD = 4;
const A_ADD = 56;

/** トラックの高さと、縦にスクロールできる量（キャンバスの高さ HH から） */
function arrLanes(HH: number) {
  const a = arrState;
  const avail = Math.max(60, HH - A_RULER - A_ADD);
  const fit = Math.max(64, avail / Math.max(1, a.tracks));
  const laneH = Math.max(44, Math.min(avail * 2, fit * a.vz));
  const content = a.tracks * laneH + A_ADD;
  const maxScroll = Math.max(0, content - (HH - A_RULER));
  a.vscroll = Math.max(0, Math.min(maxScroll, a.vscroll));
  /** トラック i の上端（キャンバスの中） */
  const top = (i: number) => A_RULER + i * laneH - a.vscroll;
  return { laneH, top, maxScroll };
}
/** オートメーションの線を引く範囲（トラックの上端 y0 から） */
const arrEnvBox = (y0: number, laneH: number) => ({ top: y0 + A_PAD + A_HEAD + 5, h: Math.max(8, laneH - A_PAD * 2 - A_HEAD - 10) });

/** クリップの中の波形（その音源の src から、オートメーションの音量を掛けて。上下に余白を残す） */
function drawClipWave(ctx: CanvasRenderingContext2D, c: Clip, x0: number, x1: number, y0: number, h: number, W: number) {
  const buf = arrSources[c.srcId]?.buf;
  if (!buf) return;
  const chs = bufferChannels(buf);
  const sr = buf.sampleRate;
  const a = arrState;
  const t0 = a.viewAt - a.span / 2;
  const mid = y0 + h / 2;
  const amp = (h / 2) * 0.78;
  for (let x = Math.max(0, Math.floor(x0)); x < Math.min(W, Math.ceil(x1)); x++) {
    const ta = t0 + (x / W) * a.span;
    const tb = t0 + ((x + 1) / W) * a.span;
    const s0 = Math.floor((c.src + ta - c.pos) * sr);
    const s1 = Math.floor((c.src + tb - c.pos) * sr);
    if (s1 <= 0 || s0 >= buf.length) continue;
    let mx = 0;
    const step = Math.max(1, Math.floor((s1 - s0) / 160));
    for (let i = Math.max(0, s0); i < Math.min(buf.length, s1); i += step) for (const ch of chs) { const v = Math.abs(ch[i]); if (v > mx) mx = v; }
    const g = envAt(c.env, c.src + ta - c.pos);
    ctx.fillRect(x, mid - mx * amp * g, 1, Math.max(1, mx * amp * 2 * g));
  }
}

/** トラックの色: 赤→黄→緑→青→紫の順（強くなりすぎないよう、彩度を抑える） */
const ARR_HUES = [6, 44, 128, 204, 272];
const arrColor = (track: number, on: boolean) => {
  const h = ARR_HUES[track % ARR_HUES.length];
  return {
    solid: `hsl(${h}, 38%, 52%)`,
    head: on ? `hsl(${h}, 45%, 74%)` : `hsl(${h}, 38%, 52%)`,
    body: `hsla(${h}, 38%, 50%, ${on ? 0.4 : 0.26})`,
    wave: on ? `hsl(${h}, 55%, 86%)` : `hsl(${h}, 40%, 70%)`,
  };
};
/** 見出しを色付きにするトラック（選んでいるクリップのトラック、無ければ見出しで選んだトラック） */
const arrActiveTrack = () => arrState.clips[arrState.sel]?.track ?? arrState.curTrack;

/** 左のトラックの見出し（FL Studio Mobile のように。選んでいるトラックは色で塗り、ほかは色付きのアイコン） */
function drawArrHeads(HH: number) {
  const hc = document.getElementById('arrHead') as HTMLCanvasElement | null;
  if (!hc) return;
  const a = arrState;
  const { ctx, W } = fitCanvas(hc);
  const L = arrLanes(HH);
  const act = arrActiveTrack();
  // 右の 46px に描く（左の余り = ノッチの所は背景だけ）
  const bw = 46;
  const x0 = W - bw;
  ctx.fillStyle = '#17191c';
  ctx.fillRect(0, 0, W, HH);
  ctx.fillStyle = '#25282c';
  ctx.fillRect(0, 0, W, A_RULER);
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, A_RULER, W, HH - A_RULER);
  ctx.clip();
  for (let i = 0; i < a.tracks; i++) {
    const y = L.top(i);
    const on = i === act;
    const col = arrColor(i, true);
    ctx.fillStyle = on ? col.solid : '#2a2d31';
    ctx.fillRect(0, y + 1, W, L.laneH - 2);
    // 波形のアイコン
    const cx = x0 + bw / 2;
    const cy = y + L.laneH / 2 - (L.laneH >= 60 ? 6 : 0);
    const hs = [0.25, 0.55, 1, 0.7, 0.4, 0.85, 0.5, 0.3, 0.15];
    const hm = Math.min(13, L.laneH * 0.22);
    ctx.fillStyle = on ? '#ffffff' : col.solid;
    hs.forEach((v, k) => ctx.fillRect(cx - 9 + k * 2.2, cy - hm * v, 1.4, hm * v * 2));
    if (L.laneH >= 60) {
      ctx.font = '800 11px "Makinas 4 Flat", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = on ? 'rgba(255,255,255,0.9)' : 'rgba(255,255,255,0.45)';
      ctx.fillText(String(i + 1), cx, cy + hm + 14);
      ctx.textAlign = 'left';
    }
  }
  ctx.restore();
  ctx.fillStyle = 'rgba(255,255,255,0.14)';
  ctx.fillRect(W - 1, 0, 1, HH);
}

function drawArr(playhead = -1) {
  const a = arrState;
  if (!arrSources.length) return;
  const len = arrangeLength(a.clips);
  const lcd = document.getElementById('arrLcdPos');
  if (lcd) {
    const t = playhead >= 0 ? playhead : a.play;
    lcd.textContent = fmtCut(t);
    const g = arrGrid(t - 30, t + 0.001, 4).filter((x) => x.t <= t + 1e-6);
    const bars = g.filter((x) => x.bar);
    const bar = bars[bars.length - 1];
    $('arrLcdBar').textContent = bar ? `小節 ${bar.n} 拍 ${g.filter((x) => x.beat && x.t >= bar.t - 1e-6).length}` : '—';
  }
  const start = arrangeStart(a.clips);
  const info = document.getElementById('arrLen');
  if (info) info.textContent = fmtCut(len - start);
  const off = document.getElementById('arrOff');
  if (off) off.textContent = `${ed.chart.offset.toFixed(3)} → ${arrNewOffset().toFixed(3)}`;
  // マーク（再生中は再生位置）の所の、譜面の BPM と拍子
  const tb = document.getElementById('arrBpm');
  if (tb) {
    const at = playhead >= 0 ? playhead : a.play;
    const tick = Math.max(0, ed.timing.timeToTick(at - refShift(a.clips, -ed.chart.offset)));
    const bpm = ed.timing.bpmAt(tick);
    const m = ed.measureOf(tick);
    tb.textContent = String(Number(bpm.toFixed(3)));
    $('arrMeter').textContent = `${m.num}/${m.den}`;
  }

  const cv = document.getElementById('arrWave') as HTMLCanvasElement | null;
  if (!cv) return;
  const { ctx, W, H: HH } = fitCanvas(cv);
  const t0 = a.viewAt - a.span / 2;
  const t1 = t0 + a.span;
  const xOf = (t: number) => ((t - t0) / a.span) * W;
  const L = arrLanes(HH);
  drawArrHeads(HH);
  ctx.fillStyle = '#1d2023';
  ctx.fillRect(0, 0, W, HH);
  // グリッド（なしのときは拍を薄く）
  const div = a.grid === 0 ? 4 : a.grid;
  const grid = arrGrid(t0, t1, div);
  const fine = grid.filter((g) => !g.bar);
  const pxGrid = fine.length > 1 ? Math.abs(xOf(fine[1].t) - xOf(fine[0].t)) : 99;
  // トラック（下に描いてから、上にルーラー）
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, A_RULER, W, HH - A_RULER);
  ctx.clip();
  for (let i = 0; i < a.tracks; i++) {
    const y = L.top(i);
    ctx.fillStyle = i % 2 ? '#202326' : '#1d2023';
    ctx.fillRect(0, y, W, L.laneH);
    ctx.fillStyle = 'rgba(255,255,255,0.07)';
    ctx.fillRect(0, y + L.laneH - 1, W, 1);
  }
  for (const g of grid) {
    if (!g.bar && pxGrid < 5) continue;
    ctx.fillStyle = g.bar ? (g.n === 1 ? 'rgba(147,205,226,0.55)' : 'rgba(255,255,255,0.16)') : g.beat ? 'rgba(255,255,255,0.08)' : 'rgba(255,255,255,0.04)';
    ctx.fillRect(Math.round(xOf(g.t)), A_RULER, g.n === 1 && g.bar ? 2 : 1, a.tracks * L.laneH - a.vscroll);
  }
  if (xOf(len) < W) {
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    ctx.fillRect(Math.max(0, xOf(len)), A_RULER, W, a.tracks * L.laneH - a.vscroll);
  }
  // 新しい音源の頭より前（0 秒か、0 より前に置いたいちばん前のクリップより前）
  if (xOf(start) > 0) {
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    ctx.fillRect(0, A_RULER, xOf(start), a.tracks * L.laneH - a.vscroll);
  }
  // クリップ（下から順に）
  const autoMode = a.tool === 'auto';
  a.clips.forEach((c, i) => {
    const xa = xOf(c.pos);
    const xb = xOf(clipEnd(c));
    const y0 = L.top(c.track) + A_PAD;
    const ch = L.laneH - A_PAD * 2;
    if (xb < -2 || xa > W + 2 || y0 + ch < A_RULER || y0 > HH) return;
    const on = i === a.sel;
    const col = arrColor(c.track, on);
    ctx.fillStyle = col.body;
    ctx.fillRect(xa, y0, xb - xa, ch);
    ctx.fillStyle = col.head;
    ctx.fillRect(xa, y0, xb - xa, A_HEAD);
    ctx.save();
    ctx.beginPath();
    ctx.rect(xa, y0, Math.max(0, xb - xa), ch);
    ctx.clip();
    ctx.fillStyle = on ? '#1d2023' : '#fff';
    ctx.font = '700 11px "Makinas 4 Flat", sans-serif';
    const nm = c.srcId ? `${arrSources[c.srcId]?.name ?? ''} ` : '';
    if (nm) ctx.fillText(nm, Math.max(xa, 0) + 6, y0 + 12);
    ctx.fillStyle = col.wave;
    drawClipWave(ctx, c, xa, xb, y0 + A_HEAD + 1, ch - A_HEAD - 2, W);
    // オートメーションの線（音量）。上が 100%、下が 0%。線より上を暗くして、下がっている所を見せる
    if (c.env.length || (autoMode && on)) {
      const eb = arrEnvBox(L.top(c.track), L.laneH);
      const yv = (v: number) => eb.top + (1 - v) * eb.h;
      const pts: [number, number][] = [[xa, yv(envAt(c.env, c.src))]];
      for (const p of c.env) if (p.s > c.src && p.s < c.src + c.len) pts.push([xOf(c.pos + p.s - c.src), yv(p.v)]);
      pts.push([xb, yv(envAt(c.env, c.src + c.len))]);
      ctx.fillStyle = 'rgba(0,0,0,0.32)';
      ctx.beginPath();
      ctx.moveTo(xa, eb.top);
      for (const [x, y] of pts) ctx.lineTo(x, y);
      ctx.lineTo(xb, eb.top);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = autoMode && on ? '#ffffff' : 'rgba(255,255,255,0.7)';
      ctx.lineWidth = autoMode && on ? 2.5 : 1.5;
      ctx.beginPath();
      pts.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.stroke();
      if (autoMode && on) {
        for (const p of c.env) {
          if (p.s < c.src - 1e-6 || p.s > c.src + c.len + 1e-6) continue;
          const x = xOf(c.pos + p.s - c.src);
          ctx.fillStyle = '#fff';
          ctx.beginPath();
          ctx.arc(x, yv(p.v), 7, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#4d9fbe';
          ctx.beginPath();
          ctx.arc(x, yv(p.v), 3.5, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    ctx.restore();
    ctx.fillStyle = '#1d2023';
    ctx.fillRect(xa, y0, 1, ch);
    if (on) {
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 2;
      ctx.strokeRect(xa + 1, y0 + 1, xb - xa - 2, ch - 2);
    }
  });
  // 選んでいるクリップの端のつまみ（丸）。オートメーションのときは出さない
  const s = a.clips[a.sel];
  if (s && !autoMode) {
    const cy = L.top(s.track) + L.laneH / 2;
    for (const x of [xOf(s.pos), xOf(clipEnd(s))]) {
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.arc(x, cy, 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#4d9fbe';
      ctx.fillRect(x - 3, cy - 5, 1.5, 10);
      ctx.fillRect(x + 1.5, cy - 5, 1.5, 10);
    }
  }
  // 空き所をタップして出した ＋（もう一度タップで音源を取り込む）
  if (a.addAt && a.addAt.track < a.tracks) {
    const x = xOf(a.addAt.t);
    const y = L.top(a.addAt.track) + L.laneH / 2;
    const col = arrColor(a.addAt.track, true);
    ctx.fillStyle = col.solid;
    ctx.fillRect(Math.round(x) - 1, L.top(a.addAt.track) + A_PAD, 2, L.laneH - A_PAD * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.beginPath();
    ctx.arc(x, y, 17, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = col.solid;
    ctx.fillRect(x - 8, y - 1.5, 16, 3);
    ctx.fillRect(x - 1.5, y - 8, 3, 16);
  }
  // トラックを足す（いちばん下の丸い ＋）
  const ay = L.top(a.tracks);
  if (ay < HH) {
    const cx = W / 2;
    const cy = ay + A_ADD / 2;
    ctx.fillStyle = 'rgba(255,255,255,0.82)';
    ctx.beginPath();
    ctx.arc(cx, cy, 20, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#1d2023';
    ctx.fillRect(cx - 9, cy - 1.5, 18, 3);
    ctx.fillRect(cx - 1.5, cy - 9, 3, 18);
  }
  ctx.restore();
  // ルーラー: 小節の番号（1 小節目より前は 0・-1…。詰まるときは間引く）。ここをドラッグすると画面が動く
  let lastLabel = -1e9;
  const marks = grid.filter((g) => g.bar || pxGrid >= 5).map((g) => {
    const x = xOf(g.t);
    const m: { x: number; major: boolean; label?: string } = { x, major: g.bar };
    if (g.bar && (x - lastLabel >= 34 || g.n === 1)) { m.label = String(g.n); lastLabel = x; }
    return m;
  });
  drawRuler(ctx, W, A_RULER, marks);
  // 切り取りのマーク（再生もここから）: 縦の線と、ルーラーの中の三角 1 つ。長押しで掴んでいる間は大きく
  const mx = xOf(a.play);
  ctx.fillStyle = playhead >= 0 ? 'rgba(255,201,77,0.55)' : PLAYHEAD;
  ctx.fillRect(Math.round(mx) - 1, A_RULER, 2, HH - A_RULER);
  const tr = a.markHold || a.cutDrag >= 0 ? 12 : 9;
  ctx.fillStyle = PLAYHEAD;
  ctx.beginPath();
  ctx.moveTo(mx - tr, A_RULER - tr * 1.7);
  ctx.lineTo(mx + tr, A_RULER - tr * 1.7);
  ctx.lineTo(mx, A_RULER);
  ctx.closePath();
  ctx.fill();
  if (a.markHold || a.cutDrag >= 0) {
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 2;
    ctx.stroke();
  }
  // マークを下へドラッグ中: 切る所を見せる（トラックのクリップの上で離すと、そこで切る）
  if (a.cutDrag >= 0) {
    const tk = Math.floor((a.cutDrag - A_RULER + a.vscroll) / L.laneH);
    const ci = a.cutDrag > A_RULER + 10 && tk >= 0 && tk < a.tracks ? clipAt(a.clips, a.play, tk) : -1;
    const ready = ci >= 0;
    ctx.strokeStyle = ready ? '#ff7a6a' : 'rgba(255,255,255,0.7)';
    ctx.lineWidth = 3;
    ctx.setLineDash([7, 5]);
    ctx.beginPath();
    ctx.moveTo(mx, A_RULER);
    ctx.lineTo(mx, Math.min(HH, Math.max(A_RULER, a.cutDrag)));
    ctx.stroke();
    ctx.setLineDash([]);
    const label = ready ? '✂ ここで切る' : a.cutDrag > A_RULER + 10 ? 'クリップなし' : '✂';
    ctx.font = '800 13px "Makinas 4 Flat", sans-serif';
    const lw = ctx.measureText(label).width + 16;
    const lx = Math.max(4, Math.min(W - lw - 4, mx + 10));
    const ly = Math.min(HH - 30, Math.max(A_RULER + 6, a.cutDrag - 14));
    ctx.fillStyle = ready ? '#ff7a6a' : 'rgba(29,32,35,0.92)';
    ctx.fillRect(lx, ly, lw, 26);
    ctx.fillStyle = '#fff';
    ctx.fillText(label, lx + 8, ly + 18);
  }
  // 再生中の位置
  if (playhead >= 0) drawPlayhead(ctx, xOf(playhead), HH, A_RULER);
  // 下の欄の「マークで分割」は、マークがクリップの中にあるときだけ
  const sp = document.querySelector<HTMLButtonElement>('.daw-insp [data-abub="split"]');
  const sc0 = a.clips[a.sel];
  if (sp && sc0) sp.disabled = !(a.play > sc0.pos + MIN_LEN && a.play < clipEnd(sc0) - MIN_LEN);
  // クリップの上の操作ボタン（選んでいるとき・オートメーションでないとき）
  const bub = document.getElementById('arrBub');
  if (bub) {
    const sc = a.clips[a.sel];
    // クリップのトラックの上に出す（上が空いていなければ、トラックの下）。つまみに重ならないように
    const lt = sc ? L.top(sc.track) : 0;
    const by = sc ? (lt - 38 >= A_RULER + 2 ? lt - 38 : lt + L.laneH + 4) : 0;
    const vis = !!sc && xOf(clipEnd(sc)) > 0 && xOf(sc.pos) < W && playhead < 0 && by > A_RULER && by + 34 < HH;
    bub.classList.toggle('hidden', !vis);
    bub.classList.toggle('auto', autoMode);
    if (vis && sc) {
      const cx = Math.max(xOf(sc.pos), 0) / 2 + Math.min(xOf(clipEnd(sc)), W) / 2;
      const bw = bub.offsetWidth;
      bub.style.left = `${cv.offsetLeft + Math.max(4, Math.min(W - bw - 4, cx - bw / 2))}px`;
      bub.style.top = `${cv.offsetTop + by}px`;
      bub.querySelector<HTMLButtonElement>('[data-abub="split"]')!.disabled = !(a.play > sc.pos + MIN_LEN && a.play < clipEnd(sc) - MIN_LEN);
      bub.querySelector<HTMLButtonElement>('[data-aenv="clear"]')!.disabled = !sc.env.length;
    }
  }
}

const ARR_IC = {
  dup: '<rect x="8" y="8" width="12" height="12" rx="1"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>',
  fin: '<path d="M3 20 21 5v15z"/>',
  fout: '<path d="M3 5l18 15H3z"/>',
  flat: '<path d="M3 8h18M3 8v12h18V8"/>',
  auto: '<path d="M3 17 9 8l6 6 6-9"/><circle cx="9" cy="8" r="2" class="fill"/><circle cx="15" cy="14" r="2" class="fill"/>',
  grid: '<path d="M4 4v16M10 4v16M16 4v16M20 4v16"/><path d="M2 20h20"/>',
};

/** 別の音源を読み込んで、track の t 秒の所に置く */
function arrAddSource(track: number, t: number, onDone: () => void) {
  pickOneFile('audio/*,.ogg,.mp3,.wav,.m4a,.aac,.flac', async (f) => {
    try {
      busy(`「${f.name}」を読み込んでいます…`);
      const buf = await audio.ctx.decodeAudioData(await f.arrayBuffer());
      busyEnd();
      const a = arrState;
      arrPush();
      arrSources.push({ name: f.name.replace(/\.[^.]+$/, ''), buf });
      a.tracks = Math.max(a.tracks, track + 1);
      a.clips = [...a.clips, { src: 0, len: Math.round(buf.duration * 1000) / 1000, pos: Math.round(t * 1000) / 1000, env: [], track, srcId: arrSources.length - 1 }];
      a.sel = a.clips.length - 1;
      a.addAt = null;
      toast(`「${f.name}」をトラック ${track + 1} に置きました`);
      onDone();
    } catch {
      busyEnd();
      toast(`「${f.name}」は読み込めませんでした`);
    }
  });
}

function renderCutSheet(body: HTMLElement) {
  $('sheetTitle').textContent = '音源の切り貼り';
  const a = arrState;
  a.sel = a.sel < a.clips.length ? a.sel : -1;
  const sel = a.clips[a.sel];
  const usedTracks = new Set(a.clips.map((c) => c.track));
  const emptyTracks = Array.from({ length: a.tracks }, (_, i) => i).filter((i) => !usedTracks.has(i));
  // 下の欄: 新しい音源の長さ・OFFSET・マークの所の BPM と拍子（分割・複製などはクリップの上のボタンで）。
  // クリップを選んでいるときは、その位置と長さも（上下にドラッグ・タップで入力）
  // 下の欄: 選んでいるクリップの位置・長さと操作。OFFSET は変わるときだけ
  const offChanged = Math.abs(arrNewOffset() - ed.chart.offset) > 0.0005;
  const insp = `
    ${sel && a.tool !== 'auto' ? `${valueBoxHtml('pos', '位置', { steppers: false })}${valueBoxHtml('len', '長さ', { steppers: false })}` : ''}
    ${offChanged ? `<div class="dv dv-info dv-wide"><span class="dv-l">OFFSET</span><b id="arrOff"></b></div>` : ''}
    <span class="daw-sp"></span>
    ${sel ? `<div class="daw-acts ic">${a.tool === 'auto'
      ? `<button data-aenv="in" aria-label="フェードイン">${ic(ARR_IC.fin)}</button><button data-aenv="out" aria-label="フェードアウト">${ic(ARR_IC.fout)}</button><button data-aenv="clear" aria-label="音量を戻す" ${sel.env.length ? '' : 'disabled'}>${ic(ARR_IC.flat)}</button>`
      : `<button data-abub="split" aria-label="マークで分割" ${a.play > sel.pos + MIN_LEN && a.play < clipEnd(sel) - MIN_LEN ? '' : 'disabled'}>${ic(TEMPO_TOOLS[2][2])}</button><button data-abub="dup" aria-label="複製">${ic(ARR_IC.dup)}</button><button data-abub="del" class="bad" aria-label="削除">${IC.trash}</button>`}</div>` : ''}`;
  body.innerHTML = `<div class="daw">
    <header class="daw-top">
      <button class="daw-ic" data-aact="cancel" aria-label="やめる">${IC.close}</button>
      <button class="daw-ic" data-aundo aria-label="元に戻す" ${a.undo.length ? '' : 'disabled'}>${IC.undo}</button>
      <button class="daw-ic" data-aredo aria-label="やり直す" ${a.redo.length ? '' : 'disabled'}>${IC.redo}</button>
      <span class="daw-sep"></span>
      <button class="daw-ic" data-ahome aria-label="マークを頭へ">${IC.home}</button>
      <button class="daw-ic daw-play ${arrPlay.on ? 'on' : ''}" data-aplay aria-label="${arrPlay.on ? '止める' : 'マークから再生'}">${arrPlay.on ? IC.stop : IC.play}</button>
      <div class="daw-lcd"><b id="arrLcdPos"></b><small id="arrLcdBar"></small></div>
      <span class="daw-sep"></span>
      <button class="daw-tg ${a.tool === 'auto' ? 'on' : ''}" data-aauto aria-pressed="${a.tool === 'auto'}">${ic(ARR_IC.auto)}<span>音量</span></button>
      <button class="daw-tg ${a.gridMenu ? 'open' : ''}" data-agrid>${ic(ARR_IC.grid)}<span>${arrGridLabel(a.grid)}</span></button>
      <button class="daw-ic ${a.more ? 'open' : ''}" data-amore aria-label="そのほか">${ic('<circle cx="5" cy="12" r="1.8" class="fill"/><circle cx="12" cy="12" r="1.8" class="fill"/><circle cx="19" cy="12" r="1.8" class="fill"/>')}</button>
      <span class="daw-sp"></span>
      <button class="daw-ok" data-aact="ok">${IC.ok}<span>反映</span></button>
    </header>
    <div class="daw-main">
      ${a.gridMenu ? `<div class="arr-gridmenu">${ARR_GRIDS.map((g) => `<button data-agridset="${g}" class="${g === a.grid ? 'on' : ''}">${arrGridLabel(g)}</button>`).join('')}</div>` : ''}
      ${a.more ? `<div class="arr-gridmenu arr-more">
        <button data-adelempty ${emptyTracks.length && a.tracks > 1 ? '' : 'disabled'}>空のトラックを消す</button>
        <button data-areset ${a.undo.length ? '' : 'disabled'}>最初の状態に戻す</button>
      </div>` : ''}
      <div class="daw-stage">
        <div class="arr-row"><canvas id="arrHead" class="arr-head"></canvas><canvas id="arrWave" class="daw-wave"></canvas></div>
      </div>
    </div>
    <footer class="daw-insp fit ${sel || offChanged ? '' : 'hidden'}">${insp}</footer>
  </div>`;
  const rerender = () => renderCutSheet(body);
  // グリッド・「…」のメニューは、そのボタンの下に出す
  for (const [q, bq] of [['.arr-gridmenu:not(.arr-more)', '[data-agrid]'], ['.arr-more', '[data-amore]']] as const) {
    const gm = body.querySelector<HTMLElement>(q);
    if (!gm) continue;
    const gb = body.querySelector<HTMLElement>(bq)!;
    gm.style.left = `${Math.max(4, Math.min(gb.offsetLeft, body.clientWidth - gm.offsetWidth - 4))}px`;
  }
  const clampView = () => {
    const total = arrTotal();
    a.span = Math.min(total * 1.3, Math.max(0.05, a.span));
    // 0 より前（1 小節目より前）にも、表示の幅ぶんは動ける
    const lo = Math.min(arrangeStart(a.clips), 0) - a.span * 0.8;
    a.viewAt = Math.max(lo, Math.min(total + a.span * 0.3, a.viewAt));
  };
  let refreshBoxes = () => {};
  const update = () => { drawArr(arrPlay.on ? audio.now() : -1); refreshBoxes(); };

  const cv = $<HTMLCanvasElement>('arrWave');
  const W = () => Math.max(1, cv.clientWidth);
  const lanes = () => arrLanes(Math.max(1, cv.clientHeight));
  const tAt = (x: number) => a.viewAt - a.span / 2 + (x / W()) * a.span;
  const xAt = (t: number) => ((t - (a.viewAt - a.span / 2)) / a.span) * W();
  /** キャンバスの y にあるトラック（-1 はルーラー、tracks は「トラックを足す」の行より下） */
  const trackAt = (y: number) => Math.floor((y - A_RULER + a.vscroll) / lanes().laneH);
  const tol = () => (12 / W()) * a.span;
  const snap = (t: number, except = -1, withMark = true) => arrQuantize(t, tol(), except, withMark);
  /** ドラッグ中: グリッドの線（端・マーク）の近くに来たときだけ吸い付き、ほかは指のとおりに動く */
  const magnet = () => (14 / W()) * a.span;
  const snapNear = (t: number, except = -1) => { const g = snap(t, except); return Math.abs(g - t) <= magnet() ? g : t; };
  /** 動かし始めたら 1 回だけ元に戻すの記録を取る */
  const once = () => { let done = false; return () => { if (!done) { arrPush(); done = true; } }; };
  let lastPointTap = { at: 0, k: -1 };
  bindTimeline(cv, {
    single: (x, y) => {
      const t = tAt(x);
      if (y < A_RULER) {
        // ルーラー: ドラッグで画面を動かす。タップでマークをそこへ（グリッドに合わせる）。
        // マークを長押ししてから横に動かすとマークが動き、マークを下へドラッグしてトラックの上で離すとそこで切る
        const v0 = a.viewAt;
        const nearMark = Math.abs(x - xAt(a.play)) < 24;
        let hold = false;
        let mode: 'none' | 'scroll' | 'cut' = 'none';
        const timer = nearMark ? window.setTimeout(() => { hold = true; a.markHold = true; navigator.vibrate?.(15); update(); }, 300) : 0;
        const setMark = (xx: number) => { a.play = snap(tAt(xx), -1, false); update(); };
        return {
          move: (xx, yy, dx) => {
            const dy = yy - y;
            if (mode === 'none' && nearMark && dy > 14 && dy > Math.abs(dx) * 1.2) mode = 'cut';
            if (mode === 'cut') { clearTimeout(timer); a.markHold = false; a.cutDrag = yy; update(); return; }
            if (hold) { setMark(xx); return; }
            if (mode === 'none' && Math.abs(dx) < 6) return;
            mode = 'scroll';
            clearTimeout(timer);
            a.viewAt = v0 - (dx / W()) * a.span;
            clampView();
            update();
          },
          end: (moved) => {
            clearTimeout(timer);
            a.markHold = false;
            if (mode === 'cut') {
              const yy = a.cutDrag;
              a.cutDrag = -1;
              const tk = trackAt(yy);
              if (yy > A_RULER + 10 && tk >= 0 && tk < a.tracks) {
                const i = clipAt(a.clips, a.play, tk);
                if (i < 0) toast('マークの所にクリップがありません');
                else {
                  const res = splitClip(a.clips, i, a.play);
                  if (!res) toast('マークがクリップの端に近すぎて切れません');
                  else { arrPush(); a.clips = res; a.sel = i + 1; }
                }
              }
              rerender();
              return;
            }
            if (!moved && !hold) setMark(x);
            if (hold || !moved) rerender();
          },
          cancel: () => { clearTimeout(timer); a.markHold = false; a.cutDrag = -1; update(); },
        };
      }
      const tk = trackAt(y);
      /** 空き所・＋ の行のドラッグ: 縦横に画面を動かす */
      const panBoth = () => {
        const v0 = a.viewAt;
        const vs0 = a.vscroll;
        return (_xx: number, yy: number, dx: number) => {
          a.viewAt = v0 - (dx / W()) * a.span;
          a.vscroll = vs0 - (yy - y);
          clampView();
          update();
        };
      };
      // 「トラックを足す」の丸い ＋
      if (tk >= a.tracks) {
        const onPlus = tk === a.tracks && Math.hypot(x - W() / 2, y - (lanes().top(a.tracks) + A_ADD / 2)) < 28;
        return {
          move: panBoth(),
          end: (moved) => {
            if (moved || !onPlus) return;
            arrPush();
            a.tracks += 1;
            a.curTrack = a.tracks - 1;
            a.sel = -1;
            a.addAt = null;
            rerender();
          },
        };
      }
      const s = a.clips[a.sel];
      const hit = tk >= 0 && tk < a.tracks ? clipAt(a.clips, t, tk) : -1;
      if (a.tool === 'auto') {
        // オートメーション: 選んでいるクリップの線の上で、点を足す・動かす・消す
        if (!s || hit !== a.sel) {
          return { move: panBoth(), end: (moved) => { if (!moved) { a.sel = hit; a.addAt = null; rerender(); } } };
        }
        const eb = arrEnvBox(lanes().top(s.track), lanes().laneH);
        const vAt = (yyy: number) => Math.max(0, Math.min(1, 1 - (yyy - eb.top) / eb.h));
        const ptX = (p: EnvPoint) => xAt(s.pos + p.s - s.src);
        const ptY = (p: EnvPoint) => eb.top + (1 - p.v) * eb.h;
        let k = -1;
        let best = 18;
        s.env.forEach((p, i) => { const d = Math.hypot(ptX(p) - x, ptY(p) - y); if (d < best) { best = d; k = i; } });
        const push = once();
        const sAt = (xx: number) => {
          const c = a.clips[a.sel];
          const tt = Math.max(c.pos, Math.min(clipEnd(c), snap(tAt(xx), a.sel)));
          return c.src + (tt - c.pos);
        };
        return {
          move: (xx, yyy) => {
            push();
            const c = a.clips[a.sel];
            const v = vAt(yyy);
            if (k < 0) {
              // 何も無い所からドラッグ: 点を作ってそのまま動かす
              const s0 = sAt(xx);
              c.env = sortEnv([...c.env, { s: s0, v }]);
              k = c.env.findIndex((p) => Math.abs(p.s - Math.round(s0 * 1000) / 1000) < 1e-6);
            }
            const lo = k > 0 ? c.env[k - 1].s + 0.001 : -Infinity;
            const hi = k + 1 < c.env.length ? c.env[k + 1].s - 0.001 : Infinity;
            c.env[k] = { s: Math.round(Math.max(lo, Math.min(hi, sAt(xx))) * 1000) / 1000, v: Math.round(v * 1000) / 1000 };
            update();
          },
          end: (moved) => {
            const c = a.clips[a.sel];
            if (!moved) {
              const now = performance.now();
              if (k >= 0 && lastPointTap.k === k && now - lastPointTap.at < 400) {
                // ダブルタップ: 点を消す
                arrPush();
                c.env = c.env.filter((_, i) => i !== k);
                lastPointTap = { at: 0, k: -1 };
              } else if (k >= 0) {
                lastPointTap = { at: now, k };
              } else {
                // 線のあたりをタップ: 点を足す
                arrPush();
                c.env = sortEnv([...c.env, { s: sAt(x), v: vAt(y) }]);
                lastPointTap = { at: 0, k: -1 };
              }
            }
            rerender();
          },
        };
      }
      if (s && s.track === tk) {
        // 端（丸いつまみ・縦の辺）: 詰める・伸ばす
        const nearA = Math.abs(x - xAt(s.pos)) < 16;
        const nearB = Math.abs(x - xAt(clipEnd(s))) < 16;
        if (nearA || nearB) {
          const push = once();
          const left = nearA && (!nearB || Math.abs(x - xAt(s.pos)) <= Math.abs(x - xAt(clipEnd(s))));
          return {
            move: (xx) => {
              push();
              const c = a.clips[a.sel];
              const tt = snapNear(tAt(xx), a.sel);
              a.clips[a.sel] = left ? trimStart(c, tt) : trimEnd(c, tt, srcDur(c));
              update();
            },
            end: (moved) => { if (moved) rerender(); },
          };
        }
      }
      if (hit >= 0) {
        // クリップ: タップで選ぶ、ドラッグで動かす（横はグリッドに合わせる、縦はトラックを移る）
        const c0 = a.clips[hit];
        const push = once();
        let idx = hit;
        return {
          move: (_xx, yy, dx) => {
            if (idx === hit) {
              push();
              const r = bringToTop(a.clips, hit);
              a.clips = r.clips;
              idx = r.index;
              a.sel = idx;
            }
            // 指のとおりに動かし、頭か終わりがグリッドの線の近くに来たら吸い付く
            const raw = c0.pos + (dx / W()) * a.span;
            const sa = snapNear(raw, idx);
            const sb = snapNear(raw + c0.len, idx) - c0.len;
            const da = Math.abs(sa - raw);
            const db = Math.abs(sb - raw);
            let pos = raw;
            if (da > 0 && (db === 0 || da <= db)) pos = sa;
            else if (db > 0) pos = sb;
            const track = Math.max(0, Math.min(a.tracks - 1, trackAt(yy)));
            a.clips[idx] = { ...a.clips[idx], pos: Math.round(pos * 1000) / 1000, track };
            update();
          },
          end: (moved) => {
            if (!moved) a.sel = hit;
            a.addAt = null;
            rerender();
          },
        };
      }
      // 何も無い所: ドラッグで縦横に画面を動かす。タップで ＋ を出し、＋ をタップで音源を取り込む
      return {
        move: panBoth(),
        end: (moved) => {
          if (moved) return;
          const ad = a.addAt;
          if (ad && ad.track === tk && Math.hypot(x - xAt(ad.t), y - (lanes().top(tk) + lanes().laneH / 2)) < 26) {
            arrAddSource(tk, ad.t, rerender);
            return;
          }
          a.sel = -1;
          a.curTrack = tk;
          a.addAt = { track: tk, t: snap(t) };
          rerender();
        },
      };
    },
    pan: (dx) => { a.viewAt -= (dx / W()) * a.span; clampView(); update(); },
    zoom: (k, x) => {
      const tx = tAt(x);
      a.span *= k;
      clampView();
      a.viewAt = tx - (x / W() - 0.5) * a.span;
      clampView();
      update();
    },
    // 縦に開く・閉じる: トラックの高さ
    vzoom: (k) => { a.vz = Math.max(0.5, Math.min(4, a.vz * k)); update(); },
  });

  // ---- 値の箱（選んでいるクリップ） ----
  const r3 = (v: number) => Math.round(v * 1000) / 1000;
  const setSel = (fn: (c: Clip) => Clip) => { if (a.clips[a.sel]) a.clips[a.sel] = fn(a.clips[a.sel]); };
  const timeBox = (k: string, get: (c: Clip) => number, set: (c: Clip, v: number) => Clip): ValueBox => ({
    get: () => (a.clips[a.sel] ? fmtCut(get(a.clips[a.sel])) : '—'),
    step: (n: number) => setSel((c) => set(c, r3(get(c) + n * 0.01))),
    px: 4,
    tap: () => {
      const c = a.clips[a.sel];
      const el = body.querySelector<HTMLElement>(`[data-dv="${k}"]`);
      if (!c || !el) return;
      inlineInput(el, fmtCut(get(c)), (v) => { const t = parseCut(v); if (Number.isFinite(t)) { arrPush(); setSel((cc) => set(cc, r3(t))); } rerender(); });
    },
  });
  let pushed = false;
  refreshBoxes = sel && a.tool !== 'auto' ? bindValueBoxes(body, {
    pos: timeBox('pos', (c) => c.pos, (c, v) => ({ ...c, pos: v })),
    len: timeBox('len', (c) => c.len, (c, v) => trimEnd(c, c.pos + v, srcDur(c))),
  }, {
    begin: () => { if (!pushed) { arrPush(); pushed = true; } },
    end: () => { pushed = false; },
    changed: () => update(),
  }) : () => {};
  update();
  body.querySelectorAll<HTMLElement>('[data-dvs]').forEach((b) => b.addEventListener('click', rerender));
  // 長押しで文字の選択・メニューが出ないように
  for (const el of [cv, $('arrHead')]) el.addEventListener('contextmenu', (e) => e.preventDefault());

  // ---- 左の見出し: タップでそのトラックを選ぶ、縦にドラッグで上下に動かす、2 本指で拡大・縮小 ----
  const hc = $<HTMLCanvasElement>('arrHead');
  bindTimeline(hc, {
    single: (_x, y) => {
      const vs0 = a.vscroll;
      return {
        move: (_xx, yy) => { a.vscroll = vs0 - (yy - y); update(); },
        end: (moved) => {
          if (moved) return;
          const tk = trackAt(y);
          if (tk < 0 || tk >= a.tracks) return;
          a.curTrack = tk;
          if (a.clips[a.sel]?.track !== tk) a.sel = -1;
          rerender();
        },
      };
    },
    pan: () => {},
    zoom: (k) => { a.span *= k; clampView(); update(); },
    vzoom: (k) => { a.vz = Math.max(0.5, Math.min(4, a.vz * k)); update(); },
  });

  // ---- ボタン ----
  const on = (q: string, fn: (b: HTMLElement) => void) => body.querySelectorAll<HTMLElement>(q).forEach((b) => b.addEventListener('click', () => { fn(b); rerender(); }));
  on('[data-aauto]', () => { a.tool = a.tool === 'auto' ? 'move' : 'auto'; a.gridMenu = false; });
  on('[data-agrid]', () => { a.gridMenu = !a.gridMenu; a.more = false; });
  on('[data-amore]', () => { a.more = !a.more; a.gridMenu = false; });
  on('[data-agridset]', (b) => { a.grid = Number(b.dataset.agridset); a.gridMenu = false; });
  on('[data-aundo]', () => { const s = a.undo.pop(); if (!s) return; a.redo.push(arrSnap()); arrRestore(s); });
  on('[data-aredo]', () => { const s = a.redo.pop(); if (!s) return; a.undo.push(arrSnap()); arrRestore(s); });
  on('[data-ahome]', () => {
    // マークを新しい音源の頭へ
    a.play = arrangeStart(a.clips);
    if (a.play < a.viewAt - a.span / 2 || a.play > a.viewAt + a.span / 2) a.viewAt = a.play + a.span * 0.45;
  });
  on('[data-adesel]', () => { a.sel = -1; });
  on('[data-adelempty]', () => {
    // 空のトラックを消して、残ったトラックを詰める（トラック 1 は残す）
    const used = [...new Set(a.clips.map((c) => c.track))].sort((x, y) => x - y);
    if (!used.length) return;
    arrPush();
    a.clips = a.clips.map((c) => ({ ...c, track: used.indexOf(c.track) }));
    a.tracks = Math.max(1, used.length);
    a.more = false;
    a.addAt = null;
  });
  on('[data-areset]', () => {
    arrPush();
    a.clips = [{ src: 0, len: a.dur, pos: 0, env: [], track: 0, srcId: 0 }];
    a.tracks = 1;
    a.sel = -1;
    a.more = false;
    a.addAt = null;
  });
  // フェードの長さ: 1 小節（譜面の頭の BPM で）、クリップの半分まで
  const fadeLen = (c: Clip) => Math.min(c.len / 2, (60 / (ed.chart.bpm > 0 ? ed.chart.bpm : 120)) * 4);
  on('[data-aenv]', (b) => {
    const c = a.clips[a.sel];
    if (!c) return;
    arrPush();
    const k = b.dataset.aenv;
    a.clips[a.sel] = k === 'in' ? addFadeIn(c, fadeLen(c)) : k === 'out' ? addFadeOut(c, fadeLen(c)) : { ...c, env: [] };
  });
  const splitAtMark = (i: number) => {
    const res = splitClip(a.clips, i, a.play);
    if (!res) { toast('マークがクリップの端に近すぎて分けられません'); return; }
    arrPush();
    a.clips = res;
    a.sel = i + 1;
  };
  on('[data-abub]', (b) => {
    const i = a.sel;
    const c = a.clips[i];
    if (!c) return;
    const k = b.dataset.abub;
    if (k === 'split') splitAtMark(i);
    else if (k === 'dup') {
      // すぐ後ろに複製して、それを選ぶ（ドラッグで好きな所へ）
      arrPush();
      a.clips = [...a.clips, { ...c, pos: r3(clipEnd(c)), env: c.env.map((p) => ({ ...p })) }];
      a.sel = a.clips.length - 1;
      const e = clipEnd(a.clips[a.sel]);
      if (e > a.viewAt + a.span / 2) a.viewAt = e - a.span * 0.4;
    } else if (k === 'del') {
      if (a.clips.length <= 1) { toast('最後のクリップは消せません'); return; }
      arrPush();
      a.clips = a.clips.filter((_, j) => j !== i);
      a.sel = -1;
    }
  });
  body.querySelector('[data-aplay]')!.addEventListener('click', async () => {
    if (arrPlay.on) { stopArrPlay(); rerender(); return; }
    await startArrPlay(Math.min(a.play, Math.max(0, arrangeLength(a.clips) - 0.05)));
    rerender();
  });
  body.querySelectorAll<HTMLButtonElement>('[data-aact]').forEach((b) => b.addEventListener('click', async () => {
    stopArrPlay();
    if (b.dataset.aact === 'ok') await applyCut();
    closeSheet();
  }));
}

/**
 * 並べた音を .ogg にする。曲の長さぶんの配列はこの中だけで持つ（終わったら手放せるように）。
 * 確認再生と同じ所に書いて使い（メモリを 2 つぶん使わない）、作業用は書いたらすぐ手放す。
 * トラックを重ねて大きくなった所は、音割れしないようにリミッターで抑える（1 トラックだけなら何もしない）。
 * リミッターはその配列のまま書き換えるので、書いた後は確認再生には使わない
 */
async function encodeArrangement(progress: (p: number) => void): Promise<ArrayBuffer> {
  const sr = arrSources[0].buf.sampleRate;
  const multi = new Set(arrState.clips.map((c) => c.track)).size > 1;
  const shared = arrRenderShared().chs;
  arrWork = null;
  if (arrCache) arrCache.key = '';
  const chs = multi ? boostWithLimiter(shared, sr, 1, 0.99, true) : shared;
  return pcmToOgg(chs, sr, progress);
}

/** 反映: 並べた音を .ogg にして音源を入れ替え、譜面の 1 小節目の所に OFFSET を、DEMOSTART もその音の所に合わせる */
async function applyCut() {
  const a = arrState;
  if (!arrSources.length) return;
  const c0 = a.clips[0];
  if (a.clips.length === 1 && arrSources.length === 1 && c0.pos === 0 && c0.src === 0 && Math.abs(c0.len - a.dur) < 0.002 && !c0.env.length) return; // 変えていない
  try {
    busy('切り貼りした音源を .ogg にしています…', 0);
    const data = await encodeArrangement((p) => busy('切り貼りした音源を .ogg にしています…', p));
    // 並べた音・作業用・元の音源はもう使わないので、新しい音源を読む前に手放す
    // （曲の長さぶんの音をいくつも同時に持つと、iPhone では反映の途中でアプリが落ちる）
    arrCache = null;
    arrWork = null;
    arrSources = [];
    await audio.loadMusic(null);
    const name = oggName(ed.audio?.name ?? `${safeName(ed.chart.title)}.ogg`);
    const shift = refShift(a.clips, -ed.chart.offset);
    const start = arrangeStart(a.clips);
    // 新しい音源は start（0 か、0 より前のいちばん前のクリップ）から始まる。1 小節目の所に OFFSET を合わせる
    const demo = (mapTime(a.clips, ed.chart.demoStart) ?? ed.chart.demoStart + shift) - start;
    const newOffset = arrNewOffset();
    // 合作: ほかのレーンの OFFSET も同じだけずらす
    if (collab.active) collab.noteShift(newOffset - ed.chart.offset);
    ed.mutate(() => {
      ed.chart.offset = newOffset;
      ed.chart.demoStart = Math.max(0, Math.round(demo * 1000) / 1000);
      ed.chart.wave = name;
    });
    await setAudio({ name, data });
    busyEnd();
    toast('切り貼りを反映しました');
  } catch (err) {
    busyEnd();
    toast(`反映できませんでした: ${(err as Error).message}`);
  }
}
