import { paintMesh } from './mesh';

/**
 * 曲えらび・リザルトの背景: 暗い地に、薄い水色の三角メッシュと、右上のぼんやりした光。
 * canvas に一度だけ描く（大きさが変わったときだけ描き直す）
 */
const CELL = 70;

export function mountGridBg(host: HTMLElement) {
  const c = document.createElement('canvas');
  c.className = 'grid-bg';
  c.setAttribute('aria-hidden', 'true');
  host.prepend(c);
  const g = c.getContext('2d')!;

  const resize = () => {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = host.clientWidth;
    const H = host.clientHeight;
    if (!W || !H) return;
    c.width = Math.round(W * dpr);
    c.height = Math.round(H * dpr);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#16191c';
    g.fillRect(0, 0, W, H);
    paintMesh(g, 0, 0, W, H, CELL);
    const rg = g.createRadialGradient(W * 0.72, H * 0.28, 10, W * 0.72, H * 0.28, Math.max(W, H) * 0.65);
    rg.addColorStop(0, 'rgba(77,159,190,0.16)');
    rg.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = rg;
    g.fillRect(0, 0, W, H);
  };
  new ResizeObserver(resize).observe(host);
}
