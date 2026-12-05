import { measureAt, measures, TPB, type ECourse } from '../chart/model';
import { esc } from '../ui/esc';
import type { SheetDeps } from './sheetDeps';
import { applyStrobe, strobeInfo, strobeN, strobeValid, type StrobeOpts } from './strobe';

let d: SheetDeps;

export function initStrobeSheet(deps: SheetDeps) {
  d = deps;
}

/** 前に使った設定（種類・fps・付け方・桁数を次も使う） */
let strobeLast: StrobeOpts = { kind: 'bar', fps: 60, from: 0, to: 0, mode: 'linear', digits: 3 };
export let strobeEdit: { start: number; end: number; o: StrobeOpts } | null = null;

/** 範囲 start〜end のストロボのシートの中身を、前に使った設定から作る */
export function setStrobeEdit(start: number, end: number) {
  const { ed } = d;
  const n = strobeN(ed.timing.bpmAt(start), strobeLast.fps > 0 ? strobeLast.fps : 60);
  const v = strobeLast.mode === 'count' ? 1 : n;
  strobeEdit = { start, end, o: { ...strobeLast, from: v, to: v } };
}

export function renderStrobeSheet(body: HTMLElement) {
  const { $, ed, view, toast, updateSelBar, closeSheet, rangeTjaPreview } = d;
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
