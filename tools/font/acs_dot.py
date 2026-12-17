# アトリエ用に ACS の「.」を詰める（点の左右に「:」と同じ 45 の余白だけを取り、幅 194 にする。上の端の小さな迷子の点は消す）
# 使い方: python3 tools/font/acs_dot.py public/fonts/ACSFONT00000001.otf public/fonts/ACSFONT00000001-At.otf 194（pip install fonttools）
import sys
from fontTools.ttLib import TTFont
from fontTools.pens.t2CharStringPen import T2CharStringPen
from fontTools.pens.recordingPen import RecordingPen
src, out, adv = sys.argv[1], sys.argv[2], int(sys.argv[3])
f = TTFont(src)
gs = f.getGlyphSet()
rec = RecordingPen(); gs['uni002E'].draw(rec)
# 点の四角だけ残す（上の端にある小さな迷子の点は消す）
contours, cur = [], []
for op, args in rec.value:
    cur.append((op, args))
    if op == 'closePath': contours.append(cur); cur = []
def bbox(cn):
    xs = [p[0] for op, a in cn for p in a]; ys = [p[1] for op, a in cn for p in a]
    return min(xs), min(ys), max(xs), max(ys)
keep = [cn for cn in contours if (lambda b: (b[2]-b[0]) > 20)(bbox(cn))]
x0 = min(bbox(cn)[0] for cn in keep); x1 = max(bbox(cn)[2] for cn in keep)
dx = round((adv - (x1 - x0)) / 2 - x0)
pen = T2CharStringPen(adv, gs)
for cn in keep:
    for op, args in cn:
        getattr(pen, op)(*[(x + dx, y) for x, y in args])
cff = f['CFF '].cff; top = cff.topDictIndex[0]
cs = pen.getCharString(private=top.Private, globalSubrs=cff.GlobalSubrs)
top.CharStrings['uni002E'] = cs
f['hmtx']['uni002E'] = (adv, x0 + dx)
f.save(out)
print(out, adv, 'dot', x0 + dx, x1 + dx)
