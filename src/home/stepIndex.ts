/** 曲えらびの 1 曲送り: 今の位置 i（選んでいなければ負）から d だけ送った位置。端では先頭・末尾へつながる。選んでいなければ先頭 */
export function stepIndex(i: number, d: number, n: number) {
  return i < 0 ? 0 : (((i + d) % n) + n) % n;
}
