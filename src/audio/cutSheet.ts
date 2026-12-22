import { beatTicks, TPB } from '../chart/model';
import type { CutSheetDeps } from '../editor/sheetDeps';
import { bindTimeline, bindValueBoxes, drawPlayhead, drawRuler, inlineInput, PLAYHEAD, type ValueBox, valueBoxHtml } from '../ui/daw';
import { addFadeIn, addFadeOut, arrangeLength, arrangeStart, bringToTop, type Clip, clipAt, clipEnd, envAt, type EnvPoint, mapTime, MIN_LEN, refShift, renderClips, renderSize, snapTo, sortEnv, splitClip, trimEnd, trimStart } from './arrange';
import { boostWithLimiter } from './loudness';
import { fitCanvas, IC, ic, TEMPO_TOOLS } from './tempoSheet';
import { bufferChannels, oggName, pcmToOgg } from './toOgg';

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

let deps: CutSheetDeps;

export function initCutSheet(x: CutSheetDeps) {
  deps = x;
}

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
/** 確認再生（並べた音を作って鳴らす。until 秒で止める） */
export const arrPlay = { on: false, until: 0, origin: 0 };

export function openCut() {
  const { audio, ed, toast, openSheet } = deps;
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
const arrNewOffset = () => Math.round((deps.ed.chart.offset - refShift(arrState.clips, -deps.ed.chart.offset) + arrangeStart(arrState.clips)) * 1000) / 1000;
const srcDur = (c: Clip) => arrSources[c.srcId]?.buf.duration ?? arrState.dur;

/**
 * 譜面の小節とグリッドの線（新しい音源の時刻）。div: -1 = 小節の頭だけ、n = 1 小節（4/4）を n 分割。
 * 1 小節目は譜面の 1 小節目で、その前は最初の小節の長さ・BPM で 0・-1… と続ける
 */
function arrGrid(t0: number, t1: number, div: number): { t: number; bar: boolean; beat: boolean; n: number }[] {
  const { ed } = deps;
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
  const { audio } = deps;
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

export function stopArrPlay() {
  const { audio } = deps;
  if (!arrPlay.on) return;
  arrPlay.on = false;
  audio.stop();
}
/** 並べた音を作って（変わっていなければ前に作ったものを使って）、from 秒から鳴らす */
async function startArrPlay(from: number) {
  const { audio, stopPlayback } = deps;
  if (!arrSources.length) return;
  stopPlayback();
  stopArrPlay();
  // 鳴らす音（AudioBuffer）の中に直接書くので、コピーも作らない
  const { buf } = arrRenderShared();
  const origin = arrangeStart(arrState.clips);
  await audio.startAt(from - origin, 1, buf);
  Object.assign(arrPlay, { on: true, until: arrangeLength(arrState.clips), origin });
}
export function tickArrPlay() {
  const { audio, renderSheet } = deps;
  if (deps.currentSheet() !== 'cut') { stopArrPlay(); return; }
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
      ctx.font = '800 11px "Atelier ACS", "Makinas 4 Flat", sans-serif';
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
  const { $, ed } = deps;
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
    ctx.font = '700 11px "Atelier ACS", "Makinas 4 Flat", sans-serif';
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
    ctx.font = '800 13px "Atelier ACS", "Makinas 4 Flat", sans-serif';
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
  const { audio, toast, busy, busyEnd, pickOneFile } = deps;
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

export function renderCutSheet(body: HTMLElement) {
  const { $, audio, ed, toast, closeSheet } = deps;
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
  const { audio, ed, collab, toast, setAudio, busy, busyEnd, safeName } = deps;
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

/** シートを閉じたときに、切り貼りで作った音・足した音源（曲の長さぶん）を手放す */
export function releaseCut(kind: string | null) {
  arrCache = null;
  arrWork = null;
  if (kind === 'cut') arrSources = [];
}
