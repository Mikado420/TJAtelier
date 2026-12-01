import type { NoteType } from './types';
import { alignMeasures, branchPath, contentEnd, measures, scrollText, SHARED_KINDS, sortCourse, TPB, TPB_V2, type EBranch, type EChart, type ECourse, type EEvent, type ENote, type Measure } from './model';

/** 編集用モデル → TJA テキスト */

const TYPE_TO_CHAR: Record<NoteType, string> = {
  don: '1', ka: '2', bigDon: '3', bigKa: '4', roll: '5', bigRoll: '6', balloon: '7',
};

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

/** 1 小節に書く文字の数の上限 */
const DIV_MAX = 100000;
/** ぴったり表せないとき、位置のずれをどこまで許すか（前の版の 1 tick） */
const DIV_TOL = TPB / TPB_V2;

/**
 * 1 小節を何文字で書くか: 全部の位置 p が「k 文字目 = round(k × len ÷ d)」で表せる、いちばん小さい d。
 * 17 分割・1000 分割のように tick で割り切れない分割（位置は丸めてある）も、その分割数で書ける。
 * exact（tick の最大公約数で割った数）なら必ず表せるが、tick が細かいのでとても大きくなることがある。
 * DIV_MAX までに無ければ、DIV_TOL までのずれを許して（別の位置が同じ文字にならないように）探す
 */
export function measureDiv(len: number, positions: number[], exact: number): number {
  const fits = (d: number) => positions.every((p) => Math.round((Math.round((p * d) / len) * len) / d) === p);
  const lim = Math.min(exact, DIV_MAX + 1);
  for (let d = 1; d < lim; d++) if (fits(d)) return d;
  if (exact <= DIV_MAX) return exact;
  const ps = [...new Set(positions)].sort((a, b) => a - b);
  const near = (d: number) => {
    let last = -1;
    for (const p of ps) {
      const k = Math.round((p * d) / len);
      if (Math.abs((k * len) / d - p) > DIV_TOL || k === last || k >= d) return false;
      last = k;
    }
    return true;
  };
  for (let d = 1; d <= DIV_MAX; d++) if (near(d)) return d;
  return DIV_MAX;
}
const num = (v: number) => String(Number(v.toFixed(6)));

function eventLine(e: EEvent): string {
  switch (e.kind) {
    case 'bpm': return `#BPMCHANGE ${num(e.value)}`;
    case 'scroll': return `#SCROLL ${scrollText(e.value, e.im)}`;
    case 'measure': return `#MEASURE ${e.num}/${e.den}`;
    case 'gogo': return e.on ? '#GOGOSTART' : '#GOGOEND';
    case 'barline': return e.on ? '#BARLINEON' : '#BARLINEOFF';
    case 'delay': return `#DELAY ${num(e.value)}`;
    case 'jpos': return `#JPOSSCROLL ${num(e.time)} ${num(e.dist)} ${e.dir}`;
    case 'lyric': return e.text ? `#LYRIC ${e.text}` : '#LYRIC';
    case 'section': return '#SECTION';
    case 'levelhold': return '#LEVELHOLD';
  }
}

/** 曲全体のヘッダ（TITLE など。空行は入れない） */
export function writeHead(chart: EChart): string[] {
  const out: string[] = [];
  out.push(`TITLE:${chart.title}`);
  if (chart.subtitle) out.push(`SUBTITLE:${chart.subtitle}`);
  out.push(`BPM:${num(chart.bpm)}`);
  out.push(`WAVE:${chart.wave}`);
  out.push(`OFFSET:${num(chart.offset)}`);
  if (chart.demoStart) out.push(`DEMOSTART:${num(chart.demoStart)}`);
  for (const [k, v] of chart.extra) out.push(`${k}:${v}`);
  return out;
}

/** 難易度ごとのヘッダ（COURSE・LEVEL・BALLOON など。#START の直前の #HBSCROLL も） */
export function writeCourseHead(c: ECourse): string[] {
  sortCourse(c);
  const out: string[] = [];
  out.push(`COURSE:${c.name}`);
  out.push(`LEVEL:${c.level}`);
  const hits = (ns: ENote[]) => ns.filter((n) => n.type === 'balloon').map((n) => n.hits ?? 5);
  const balloons = hits(balloonOrder(c));
  if (c.balloonPaths && c.branches?.length) {
    // 分岐ごとの並び（共通の所も入れる）
    out.push(`BALLOON:${hits(c.notes).join(',')}`);
    for (const [k, p] of [['NOR', 0], ['EXP', 1], ['MAS', 2]] as const) out.push(`BALLOON${k}:${hits(branchPath(c, p).notes).join(',')}`);
  } else if (balloons.length) out.push(`BALLOON:${balloons.join(',')}`);
  for (const [k, v] of c.extra) out.push(`${k}:${v}`);
  if (c.scrollMode) out.push('#HBSCROLL');
  return out;
}

export function writeTJA(chart: EChart): string {
  const out: string[] = [...writeHead(chart), ''];
  for (const c of chart.courses) {
    const h = writeCourseHead(c);
    const hb = h[h.length - 1] === '#HBSCROLL';
    out.push(...(hb ? h.slice(0, -1) : h));
    out.push('');
    if (hb) out.push('#HBSCROLL');
    out.push('#START');
    out.push(...writeCourseBody(c));
    // #END の後ろに音符がある譜面は、本体の途中に #END を書いてある
    if (c.endTick === undefined) out.push('#END');
    out.push('');
  }
  return out.join('\n');
}

/** 音符をテキストに書く順（分岐の区間は 普通 → 玄人 → 達人） */
function balloonOrder(c: ECourse): ENote[] {
  const bs = c.branches ?? [];
  if (!bs.length) return c.notes;
  const out: ENote[] = [];
  let i = 0;
  const ns = c.notes;
  for (const b of bs) {
    while (i < ns.length && ns[i].tick < b.start) out.push(ns[i++]);
    while (i < ns.length && ns[i].tick < b.end) out.push(ns[i++]);
    out.push(...b.e.notes, ...b.m.notes);
  }
  while (i < ns.length) out.push(ns[i++]);
  return out;
}

export function writeCourseBody(c: ECourse): string[] {
  const ms = writeMeasures(c);
  if (c.endTick === undefined) return ms.flat();
  // #END の後ろの音符（終わった後に流れる飾り）: #END を、その位置の小節の前に書く
  const all = measures(c, contentEnd(c));
  const at = all.findIndex((m) => m.start >= c.endTick!);
  const i = at < 0 ? ms.length : Math.min(at, ms.length);
  return [...ms.slice(0, i).flat(), '#END', ...ms.slice(i).flat()];
}

/**
 * 小節ごとの行（命令の行と、音符の行）。atLeast を渡すと、内容が無くてもその数まで小節を書く
 * （元のテキストの小節と 1 つずつ比べるため）
 */
export function writeMeasures(c: ECourse, atLeast = 0): string[][] {
  c = alignMeasures(c);
  const end = contentEnd(c);
  let ms = measures(c, end);
  // 最後の小節の内容があるところまで
  const lastIdx = ms.findIndex((m) => m.start + m.length > end);
  let count = (lastIdx < 0 ? ms.length - 1 : lastIdx) + 1;
  if (atLeast > count) {
    while (ms.length < atLeast) {
      const l = ms[ms.length - 1];
      ms = measures(c, l.start + l.length * (atLeast - ms.length + 1));
    }
    count = atLeast;
  }
  ms = ms.slice(0, count);
  const bs = c.branches ?? [];
  if (!bs.length) return ms.map((m) => measureLines(m, charsOf(c.notes), c.events));
  // 分岐の区間: 区間の最初の小節に、#BRANCHSTART から全部の分岐をまとめて書く（区間のほかの小節は空）
  const out: string[][] = [];
  const shared = c.events.filter((e) => SHARED_KINDS.has(e.kind));
  const nChars = charsOf(c.notes);
  for (const m of ms) {
    // 中身の無い分岐（#BRANCHSTART のすぐ後に #BRANCHEND。分岐の表示だけを変える使い方）は、その小節の前に書く
    const empty = bs.filter((x) => x.start === x.end && x.start >= m.start && x.start < m.start + m.length);
    const head = empty.flatMap((x) => [`#BRANCHSTART ${x.type},${num(x.x)},${num(x.y)}`, ...(x.close ? ['#BRANCHEND'] : [])]);
    const b = bs.find((x) => m.start >= x.start && m.start < x.end);
    if (!b) { out.push([...head, ...measureLines(m, nChars, c.events)]); continue; }
    if (m.start !== b.start && ms.some((x) => x.start === b.start)) { out.push([]); continue; }
    out.push([...head, ...branchLines(b, ms.filter((x) => x.start >= b.start && x.start < b.end), c, nChars, shared)]);
  }
  return out;
}

function branchLines(b: EBranch, ms: Measure[], c: ECourse, nChars: Map<number, string>, shared: EEvent[]): string[] {
  const inB = (e: EEvent) => e.tick >= b.start && e.tick < b.end;
  const lines = [`#BRANCHSTART ${b.type},${num(b.x)},${num(b.y)}`, '#N'];
  for (const m of ms) lines.push(...measureLines(m, nChars, c.events.filter(inB)));
  for (const [k, p] of [['#E', b.e], ['#M', b.m]] as const) {
    lines.push(k);
    const evs = [...shared.filter(inB), ...p.events];
    const ch = charsOf(p.notes);
    for (const m of ms) lines.push(...measureLines(m, ch, evs));
  }
  if (b.close) lines.push('#BRANCHEND');
  return lines;
}

/** tick → 文字（連打・風船の終わりは 8） */
function charsOf(notes: ENote[]) {
  const chars = new Map<number, string>();
  for (const n of notes) chars.set(n.tick, TYPE_TO_CHAR[n.type]);
  for (const n of notes) if (n.endTick !== undefined && !chars.has(n.endTick)) chars.set(n.endTick, '8');
  return chars;
}

/** 1 小節の行（命令の行と、音符の行） */
function measureLines(m: Measure, chars: Map<number, string>, events: EEvent[]): string[] {
  const lines: string[] = [];
  const mEnd = m.start + m.length;
  const evs = events.filter((e) => e.tick >= m.start && e.tick < mEnd).sort((a, b) => a.tick - b.tick);
  const positions: number[] = [];
  for (const t of chars.keys()) if (t >= m.start && t < mEnd) positions.push(t - m.start);
  for (const e of evs) positions.push(e.tick - m.start);

  let g = m.length;
  for (const p of positions) g = gcd(g, p);
  const div = measureDiv(m.length, positions, Math.round(m.length / g));

  // 音符・命令を、いちばん近い文字（k 文字目）に入れる。読み込むときは k 文字目 = round(k × len ÷ div) の tick（tja.ts の tickOf）
  const slot = (t: number) => Math.min(div - 1, Math.max(0, Math.round(((t - m.start) * div) / m.length)));
  const charAt = new Map<number, string>();
  for (const [t, ch] of chars) if (t >= m.start && t < mEnd) charAt.set(slot(t), ch);
  const evAt = new Map<number, EEvent[]>();
  for (const e of evs) {
    const k = slot(e.tick);
    const l = evAt.get(k);
    if (l) l.push(e);
    else evAt.set(k, [e]);
  }
  let cur = '';
  for (let k = 0; k < div; k++) {
    const here = evAt.get(k);
    if (here) {
      if (cur) { lines.push(cur); cur = ''; }
      for (const e of here) lines.push(eventLine(e));
    }
    cur += charAt.get(k) ?? '0';
  }
  lines.push(cur + ',');
  return lines;
}
