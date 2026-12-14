# アトリエ用に Makinas 4 Flat の字の形を太らせる（かな・記号は字の大きさの 4.1%、漢字は 2.2% の太さの線で外側に広げる）
# 使い方: python3 tools/font/thicken_makinas.py public/fonts/Makinas-4-Flat.woff public/fonts/Makinas-4-Flat-At.woff（pip install fonttools skia-pathops）
import sys,time,pathops
from fontTools.ttLib import TTFont
from fontTools.pens.t2CharStringPen import T2CharStringPen
f=TTFont(sys.argv[1])
cmap=f.getBestCmap()
rev={}
for u,g in cmap.items(): rev.setdefault(g,u)
def kanji(u): return u is not None and (0x4E00<=u<=0x9FFF or 0x3400<=u<=0x4DBF or 0xF900<=u<=0xFAFF or u in (0x3005,0x3006,0x3007))
gs=f.getGlyphSet()
cff=f['CFF '].cff;top=cff[cff.fontNames[0]]
cs=top.CharStrings
hm=f['hmtx'].metrics
t=time.time();n=0
for name in f.getGlyphOrder():
    u=rev.get(name)
    w=22 if kanji(u) else 41
    p=pathops.Path();pen=p.getPen()
    gs[name].draw(pen)
    if p.area==0 and len(list(p.segments))==0: continue
    s=pathops.Path(p);s.stroke(w,pathops.LineCap.ROUND_CAP,pathops.LineJoin.ROUND_JOIN,4);s.convertConicsToQuads(0.25)
    r=pathops.op(p,s,pathops.PathOp.UNION,fix_winding=True)
    tp=T2CharStringPen(hm[name][0],None,CFF2=False)
    r.draw(tp)
    c=tp.getCharString(private=cs[name].private,globalSubrs=cs[name].globalSubrs)
    cs[name].bytecode=None;cs[name].program=c.program
    n+=1
print('glyphs',n,time.time()-t)
f['name'].setName('Atelier Makinas',1,3,1,0x409);f['name'].setName('Atelier Makinas',4,3,1,0x409)
f.flavor='woff';f.save(sys.argv[2])
