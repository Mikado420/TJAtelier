/**
 * フレームレートを 60 にする（設定の「フレームレート: 60」）。
 *
 * 描く時刻を 1/60 秒の目盛り（コマ）にそろえ、コマが進んだときだけ描く。
 * - コマの番号は、画面の更新の時刻（performance.now）から数える。音の時計は細かく揺れるので、
 *   そのまま目盛りに丸めると、60Hz の画面でもコマが重なったり飛んだりする（ストロボが揺れる）
 * - 数えたコマが音の時計から 1 コマより離れたら、音の時計に合わせ直す（止まった・飛んだとき）
 * - 120Hz の画面なら 2 回に 1 回、144Hz なら 2〜3 回に 1 回描く（どれも 1 秒に 60 コマ）
 * 判定・音はこれを使わない（描く絵だけ）
 */
export const CAP_FPS = 60;
const FRAME_MS = 1000 / CAP_FPS;

export class FrameCap {
  private baseIdx = NaN;
  private baseWall = 0;
  private lastIdx = NaN;
  private lastWall = 0;

  reset() {
    this.baseIdx = NaN;
    this.lastIdx = NaN;
  }

  /**
   * now: 曲の時刻（秒）、wall: performance.now()（ms）。
   * 描くときは描く時刻（コマの頭の秒）を、描かないときは null を返す
   */
  next(now: number, wall: number): number | null {
    const a = Math.round(now * CAP_FPS);
    let idx = Number.isFinite(this.baseIdx) ? this.baseIdx + Math.floor((wall - this.baseWall) / FRAME_MS + 0.15) : NaN;
    if (!Number.isFinite(idx) || Math.abs(idx - a) > 1) {
      this.baseIdx = a;
      this.baseWall = wall;
      idx = a;
    }
    // コマが進んだら描く。曲の時刻が止まっているときも、1/60 秒ごとには描く（演出が動くように）
    if (idx === this.lastIdx && wall - this.lastWall < FRAME_MS - 1) return null;
    this.lastIdx = idx;
    this.lastWall = wall;
    return idx / CAP_FPS;
  }
}
