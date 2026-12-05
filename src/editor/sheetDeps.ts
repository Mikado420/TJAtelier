import type { AudioEngine } from '../audio/audio';
import type { ECourse } from '../chart/model';
import type { Collab } from '../collab/controller';
import type { AudioFile } from '../io/load';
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

/** 音源の切り貼りのシート（src/audio/cutSheet.ts）が使う、main.ts 側のもの */
export type CutSheetDeps = SheetDeps & {
  audio: AudioEngine;
  collab: Collab;
  setAudio: (file: AudioFile | null, save?: boolean) => Promise<void>;
  stopPlayback: () => void;
  /** 今開いているシート（main.ts の let sheet は値ではなく関数で読む） */
  currentSheet: () => string | null;
  openSheet: (kind: 'cut') => void;
  renderSheet: () => void;
  busy: (msg: string, p?: number) => void;
  busyEnd: () => void;
  safeName: (s: string) => string;
  pickOneFile: (accept: string, use: (f: File) => Promise<void> | void) => void;
};
