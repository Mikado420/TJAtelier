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
