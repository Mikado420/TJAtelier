import type { AudioEngine } from '../audio/audio';
import type { ECourse } from '../chart/model';
import type { Editor } from './editor';
import type { EditorView } from './view';

/** main.ts から切り出したシートが使う、main.ts 側のもの（main.ts を import すると循環するので、初期化のときに渡す） */
export type SheetDeps = {
  $: <T extends HTMLElement = HTMLElement>(id: string) => T;
  ed: Editor;
  view: EditorView;
  toast: (msg: string) => void;
  updateSelBar: () => void;
  closeSheet: () => void;
  rangeTjaPreview: (c: ECourse, start: number, end: number) => string;
};

/** BPM・OFFSET の自動測定のシート（src/audio/tempoSheet.ts）が使う、main.ts 側のもの */
export type TempoSheetDeps = SheetDeps & {
  audio: AudioEngine;
  stopPlayback: () => void;
  /** 今開いているシート（main.ts の let sheet は値ではなく関数で読む） */
  currentSheet: () => string | null;
  openSheet: (kind: 'tempo') => void;
  renderSheet: () => void;
};
