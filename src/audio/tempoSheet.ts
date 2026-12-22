import { TPB } from '../chart/model';
import type { TempoSheetDeps } from '../editor/sheetDeps';
import { moveBoundary, nudge, removeSection, sectionAtTime, sections as editSections, setBpm, setEnd, setMeter, setStart, shiftDownbeat, splitAt, tickAtTime, meterAt as meterAtTick } from '../editor/tempoEdit';
import { pixelRatio, localPoint } from '../orient';
import { bindTimeline, bindValueBoxes, drawPlayhead, drawRuler, inlineInput, valueBoxHtml } from '../ui/daw';
import type { BeatAI } from './beatThis';
import { audioKey, loadDrums, saveDrums } from './drumCache';
import { analyzeTempo, computeMeters, planBars, planBeatTimes, planTimeAt, tempoPlan, type Meter, type TempoOptions, type TempoPlan, type TempoResult } from './tempo';

// ---------- BPM・OFFSET の自動測定 ----------

let deps: TempoSheetDeps;

export function initTempoSheet(x: TempoSheetDeps) {
  deps = x;
}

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
export const tempoPreview = { on: false, row: -1, scheduled: 0 };
async function startTempoPreview(row: number, from: number) {
  const { audio, stopPlayback } = deps;
  stopPlayback();
  Object.assign(tempoPreview, { on: false, row, scheduled: from - 0.001 });
  tempoState.viewAt = from + tempoState.span * 0.3;
  await audio.startAt(from, 1);
  if (tempoPreview.row === row) tempoPreview.on = true;
}
export function stopTempoPreview() {
  const { audio } = deps;
  if (tempoPreview.row === -1) return;
  tempoPreview.on = false;
  tempoPreview.row = -1;
  audio.stop();
}
export function tickTempoPreview() {
  const { audio, renderSheet } = deps;
  const st = tempoState;
  if (deps.currentSheet() !== 'tempo' || !st.result) { stopTempoPreview(); return; }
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
export function startTempo(again = false) {
  const { audio, toast, stopPlayback, openSheet, renderSheet } = deps;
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
    if (deps.currentSheet() === 'tempo') renderSheet();
  };
  const fail = (msg: string) => {
    tempoState.running = false;
    tempoState.error = msg;
    if (deps.currentSheet() === 'tempo') renderSheet();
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
      dw = new Worker(new URL('./demucsWorker.ts', import.meta.url), { type: 'module' });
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
      bw = new Worker(new URL('./beatWorker.ts', import.meta.url), { type: 'module' });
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
    worker = new Worker(new URL('./tempoWorker.ts', import.meta.url), { type: 'module' });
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
export const TEMPO_TOOLS: [TempoTool, string, string][] = [
  ['hand', '移動', '<path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V12"/><path d="M11 11V4.5a1.5 1.5 0 0 1 3 0V11"/><path d="M14 11V6.5a1.5 1.5 0 0 1 3 0V14c0 4-2.5 7-6 7-2.6 0-4.2-1.4-5.6-3.6L3.6 14.6a1.5 1.5 0 0 1 2.5-1.6L8 15.5"/>'],
  ['slide', '拍の線', '<path d="M4 4v16M10 4v16M16 4v16"/><path d="m18 9 3 3-3 3"/><path d="M13 12h8"/>'],
  ['split', '分ける', '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M20 4 8.1 15.9M14.5 14.5 20 20M8.1 8.1 12 12"/>'],
];
export const ic = (d: string) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
export const IC = {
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
  const { $, audio } = deps;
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

export function renderTempoSheet(body: HTMLElement) {
  const { $, ed, audio, toast, closeSheet } = deps;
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
  const { audio } = deps;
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
export function fitCanvas(cv: HTMLCanvasElement) {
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
  const { audio } = deps;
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
    ctx.font = '800 13px "Atelier ACS", "Makinas 4 Flat", sans-serif';
    if (ctx.measureText(label).width + 6 > x1 - x0) ctx.font = '800 10px "Atelier ACS", "Makinas 4 Flat", sans-serif';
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
  const { audio } = deps;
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
  ctx.font = '800 13px "Atelier ACS", "Makinas 4 Flat", sans-serif';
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
  ctx.font = '11px "Atelier ACS", "Makinas 4 Flat", sans-serif';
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
