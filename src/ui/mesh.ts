/**
 * 背景の三角メッシュ: 少しずらした格子の点を結んだ三角形の網。ところどころの三角形をうっすら塗り、点を明るくする。
 * 曲えらび・リザルト（gridBg）とプレイ画面（renderer）で同じ模様を使う
 */
export function paintMesh(
  g: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  w: number,
  h: number,
  /** 1 マスの大きさ（描く先の座標） */
  cell: number,
  /** 画面の 1px が描く先の座標でいくつか（線の太さ・点の大きさに使う） */
  px = 1,
) {
  let seed = 9;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const cols = Math.ceil(w / cell) + 2;
  const rows = Math.ceil(h / cell) + 2;
  const P: [number, number][][] = [];
  for (let j = 0; j <= rows; j++) {
    const row: [number, number][] = [];
    for (let i = 0; i <= cols; i++) row.push([x0 + (i - 1 + rnd() * 0.8) * cell, y0 + (j - 1 + rnd() * 0.8) * cell]);
    P.push(row);
  }
  const A = (a: number) => `rgba(77,159,190,${a})`;
  // ところどころの三角形を塗る
  g.fillStyle = A(0.06);
  g.beginPath();
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const p = P[j][i], r = P[j][i + 1], d = P[j + 1][i], dr = P[j + 1][i + 1];
      if (rnd() < 0.12) {
        g.moveTo(p[0], p[1]);
        g.lineTo(r[0], r[1]);
        g.lineTo(dr[0], dr[1]);
        g.closePath();
      }
      if (rnd() < 0.12) {
        g.moveTo(p[0], p[1]);
        g.lineTo(dr[0], dr[1]);
        g.lineTo(d[0], d[1]);
        g.closePath();
      }
    }
  }
  g.fill();
  // 辺（右・下・右下）
  g.strokeStyle = A(0.12);
  g.lineWidth = px;
  g.beginPath();
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i <= cols; i++) {
      const p = P[j][i];
      for (const q of [P[j][i + 1], P[j + 1]?.[i], P[j + 1]?.[i + 1]]) {
        if (!q) continue;
        g.moveTo(p[0], p[1]);
        g.lineTo(q[0], q[1]);
      }
    }
  }
  g.stroke();
  // 点
  g.fillStyle = A(0.35);
  for (const row of P) for (const [x, y] of row) g.fillRect(x - px, y - px, px * 2, px * 2);
}
