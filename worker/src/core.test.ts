import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RoomCore } from './core';

type Msg = Record<string, unknown>;
function conn() {
  const got: Msg[] = [];
  const bin: ArrayBuffer[] = [];
  return { got, bin, send: (d: string | ArrayBuffer) => (typeof d === 'string' ? got.push(JSON.parse(d)) : bin.push(d)), close() {} };
}
const meta = (title: string, size = 0, hash = '', vsize = 0) => ({ title, subtitle: '', course: 'Oni', level: 8, tja: 'x', size, audioName: 'a.ogg', hash, lib: title, vname: vsize ? 'v.mp4' : '', vsize, vhash: vsize ? 'vh' : '', voff: 0, vfromAudio: false });
const last = (c: ReturnType<typeof conn>, t: string) => [...c.got].reverse().find((m) => m.t === t);

describe('部屋（予約・音源を配る・準備OK・入り直し）', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const setup = () => {
    const room = new RoomCore('R', () => {});
    const ca = conn();
    const cb = conn();
    const A = room.join(ca, { name: 'A', create: true, title: '', pass: '', cid: 'a' });
    const B = room.join(cb, { name: 'B', create: false, title: '', pass: '', cid: 'b' });
    if (typeof A === 'string' || typeof B === 'string') throw new Error('join');
    const send = (p: typeof A, m: Msg) => room.message(p, JSON.stringify(m));
    // 予約の決まりを確かめる部屋（選曲担当ではなく、全員が予約できる）
    send(A, { t: 'settings', s: { pick: 'all', limit: 2 } });
    return { room, ca, cb, A, B, send };
  };

  it('予約すると次の曲になり、音源を持っていない人がいるときだけ、予約した人に送ってもらう', () => {
    const { ca, cb, A, B, send, room } = setup();
    send(B, { t: 'reserve', meta: meta('曲1', 10, 'h1') });
    const next = last(cb, 'next')!.meta as Msg;
    expect(next.title).toBe('曲1');
    // B（予約した人）は持っている。A は持っていない → B に「送って」
    send(B, { t: 'have', key: next.key });
    send(A, { t: 'need', key: next.key });
    expect(last(cb, 'upload')?.key).toBe(next.key);
    room.message(B, new ArrayBuffer(10));
    send(B, { t: 'songEnd', key: next.key });
    expect(ca.bin.length).toBe(1);
    expect(cb.bin.length).toBe(0);
    expect(last(ca, 'songEnd')?.key).toBe(next.key);
  });

  it('みんな持っていれば送らない。全員が準備OK ならカウントダウンして始まる', () => {
    const { ca, cb, A, B, send } = setup();
    send(A, { t: 'reserve', meta: meta('曲1', 10, 'h1') });
    const key = (last(ca, 'next')!.meta as Msg).key;
    send(A, { t: 'have', key });
    send(B, { t: 'have', key });
    expect(last(ca, 'upload')).toBeUndefined();
    send(A, { t: 'ok', on: true });
    send(B, { t: 'course', c: 'Hard' });
    send(B, { t: 'ok', on: true });
    expect(Number(last(cb, 'roster')!.countdown)).toBeGreaterThan(0);
    vi.advanceTimersByTime(3100);
    const st = last(cb, 'start')!;
    expect((st.players as Msg[]).map((p) => p.course)).toEqual(['Oni', 'Hard']);
  });

  it('部屋主だけのときは、ほかの人は予約できない。1 人の予約の数にも上限がある', () => {
    const { cb, A, B, send } = setup();
    send(A, { t: 'settings', s: { pick: 'host', limit: 1 } });
    send(B, { t: 'reserve', meta: meta('x') });
    expect(last(cb, 'err')?.msg).toMatch(/部屋主だけ/);
    send(A, { t: 'settings', s: { pick: 'all' } });
    send(B, { t: 'reserve', meta: meta('x', 10) });
    send(B, { t: 'reserve', meta: meta('y', 10) });
    send(B, { t: 'reserve', meta: meta('z', 10) });
    expect(last(cb, 'err')?.msg).toMatch(/1 曲まで/);
  });

  it('順番に: 予約した人を交代で選ぶ', () => {
    const { ca, A, B, send, room } = setup();
    send(A, { t: 'settings', s: { pick: 'turn', limit: 3 } });
    // 今の曲があるあいだに予約をためる
    send(A, { t: 'reserve', meta: meta('A1', 0) });
    send(A, { t: 'reserve', meta: meta('A2', 0) });
    send(A, { t: 'reserve', meta: meta('A3', 0) });
    send(B, { t: 'reserve', meta: meta('B1', 0) });
    const order: string[] = [(last(ca, 'next')!.meta as Msg).title as string];
    for (let i = 0; i < 3; i++) {
      send(A, { t: 'skip' });
      order.push((last(ca, 'next')!.meta as Msg).title as string);
    }
    expect(order).toEqual(['A1', 'B1', 'A2', 'A3']);
    void room;
  });

  it('切れても 20 秒は席が残り、同じ端末なら同じ席に戻る', () => {
    const { room, cb, B } = setup();
    room.disconnect(B, cb);
    expect((last(cb, 'roster')!.players as Msg[]).length).toBe(2);
    const cb2 = conn();
    const B2 = room.join(cb2, { name: 'B', create: false, title: '', pass: '', cid: 'b' });
    expect(typeof B2 !== 'string' && B2.id).toBe(B.id);
    vi.advanceTimersByTime(25000);
    expect((last(cb2, 'roster')!.players as Msg[]).length).toBe(2);
  });

  it('背景の動画は、欲しい人がいるときだけ、音源を送り終えてから流す（サーバーにはためない）', () => {
    const { ca, cb, A, B, send, room } = setup();
    send(B, { t: 'reserve', meta: meta('動画', 10, 'h', 20) });
    const key = (last(cb, 'next')!.meta as Msg).key;
    send(B, { t: 'have', key });
    send(A, { t: 'need', key });
    send(A, { t: 'vneed', key });
    // 音源を送っている間は、動画はまだ頼まない
    expect(last(cb, 'vupload')).toBeUndefined();
    room.message(B, new ArrayBuffer(10));
    send(B, { t: 'songEnd', key });
    expect(last(cb, 'vupload')?.key).toBe(key);
    room.message(B, new ArrayBuffer(20));
    send(B, { t: 'vend', key });
    expect(ca.bin.map((b) => b.byteLength)).toEqual([10, 20]);
    expect(last(ca, 'vend')?.key).toBe(key);
  });

  it('眠る前に保存した様子から、予約・今の曲・チャット・通算成績を戻せる（譜面の文字は別に保存）', () => {
    const { ca, cb, A, B, send, room } = setup();
    send(A, { t: 'reserve', meta: meta('曲1', 10, 'h1') });
    send(B, { t: 'reserve', meta: meta('曲2', 10, 'h2') });
    send(A, { t: 'chat', x: 'こんにちは' });
    const { state, items } = room.snapshot();
    expect(JSON.stringify(state)).not.toContain('"tja":"x"');
    const tja = new Map(items.map((it) => [it.qid, it.meta.tja]));
    const back = new RoomCore('R', () => {});
    back.restore(JSON.parse(JSON.stringify(state)), (q) => tja.get(q) ?? '', new Map([[A.id, ca], [B.id, cb]]));
    const s2 = back.snapshot();
    expect(s2.state.queue.map((q) => q.meta.title)).toEqual(['曲2']);
    expect(s2.state.current?.item.meta.title).toBe('曲1');
    expect(s2.state.chatLog[0].x).toBe('こんにちは');
    expect(s2.items.every((it) => it.meta.tja === 'x')).toBe(true);
    // 音源のかけらは残っていないので、必要な人がいれば予約した人にもう一度送ってもらう
    const key = s2.state.current!.key;
    back.message(back.player(B.id)!, JSON.stringify({ t: 'need', key }));
    expect(last(ca, 'upload')?.key).toBe(key);
  });

  it('つながりが残っていない人は、戻したときに 20 秒は席を残し、入り直さなければ抜けたことにする', () => {
    const { ca, A, B, room } = setup();
    const back = new RoomCore('R', () => {});
    back.restore(room.snapshot().state, () => '', new Map([[A.id, ca]]));
    expect(back.player(A.id)).toBeTruthy();
    expect(back.player(B.id)?.conn).toBeNull();
    vi.advanceTimersByTime(25000);
    expect(back.snapshot().state.players.length).toBe(1);
  });

  it('サーバーが入れ替わってだれもつながっていなくても、同じ端末なら元の席に戻れる', () => {
    const { A, room } = setup();
    const back = new RoomCore('R', () => {});
    back.restore(room.snapshot().state, () => '', new Map());
    expect(back.empty).toBe(false);
    const A2 = back.join(conn(), { name: 'A', create: false, title: '', pass: '', cid: 'a' });
    expect(typeof A2 !== 'string' && A2.id).toBe(A.id);
  });

  it('プレイ中にサーバーが入れ替わっても、同じプレイを続けて結果を出せる', () => {
    const { ca, cb, A, B, send, room } = setup();
    send(A, { t: 'reserve', meta: meta('曲1') });
    const key = (last(ca, 'next')!.meta as Msg).key;
    for (const x of [A, B]) { send(x, { t: 'have', key }); send(x, { t: 'ok', on: true }); }
    vi.advanceTimersByTime(3100);
    expect(last(ca, 'start')).toBeDefined();
    send(A, { t: 'fin', r: { score: 500 } });
    const { state, items } = room.snapshot();
    const tja = new Map(items.map((it) => [it.qid, it.meta.tja]));
    const back = new RoomCore('R', () => {});
    back.restore(JSON.parse(JSON.stringify(state)), (q) => tja.get(q) ?? '', new Map());
    const cb2 = conn();
    const B2 = back.join(cb2, { name: 'B', create: false, title: '', pass: '', cid: 'b' });
    if (typeof B2 === 'string') throw new Error('join');
    back.message(B2, JSON.stringify({ t: 'fin', r: { score: 300 } }));
    const res = last(cb2, 'results')!;
    expect((res.list as Msg[]).map((r) => r.score)).toEqual([500, 300]);
    void cb;
  });

  it('プレイ中に切れた人は、席を残すあいだは抜けたことにしない（入り直せば続けられる）', () => {
    const { ca, cb, A, B, send, room } = setup();
    send(A, { t: 'reserve', meta: meta('曲1') });
    const key = (last(ca, 'next')!.meta as Msg).key;
    for (const x of [A, B]) { send(x, { t: 'have', key }); send(x, { t: 'ok', on: true }); }
    vi.advanceTimersByTime(3100);
    room.disconnect(B, cb);
    for (let i = 0; i < 6; i++) { vi.advanceTimersByTime(3000); send(A, { t: 'st', s: 1, c: 1, g: 1, j: [] }); }
    expect(ca.got.some((m) => m.t === 'quit')).toBe(false);
    const B2 = room.join(conn(), { name: 'B', create: false, title: '', pass: '', cid: 'b' });
    if (typeof B2 === 'string') throw new Error('join');
    expect(B2.inGame).toBe(true);
  });

  it('最後の人が抜けたら、保存してある様子も消す', () => {
    let saved = 0;
    const room = new RoomCore('R', () => {});
    room.onChange = () => { saved++; };
    const c = conn();
    const A = room.join(c, { name: 'A', create: true, title: '', pass: '', cid: 'a' });
    if (typeof A === 'string') throw new Error('join');
    const before = saved;
    room.leave(A);
    expect(room.empty).toBe(true);
    expect(saved).toBeGreaterThan(before);
  });

  it('音源を送っている人が入り直したら、送りかけを捨てて最初から送り直してもらう', () => {
    const { ca, cb, A, B, send, room } = setup();
    send(B, { t: 'reserve', meta: meta('曲1', 10, 'h1') });
    const key = (last(cb, 'next')!.meta as Msg).key;
    send(B, { t: 'have', key });
    send(A, { t: 'need', key });
    send(B, { t: 'upStart', key });
    room.message(B, new ArrayBuffer(4));
    room.disconnect(B, cb);
    const cb2 = conn();
    const B2 = room.join(cb2, { name: 'B', create: false, title: '', pass: '', cid: 'b' });
    if (typeof B2 === 'string') throw new Error('join');
    // A には「次の曲」がもう一度届き、頼み直すと B にもう一度「送って」が届く
    expect(ca.got.filter((m) => m.t === 'next').length).toBe(2);
    room.message(A, JSON.stringify({ t: 'need', key }));
    expect(last(cb2, 'upload')?.key).toBe(key);
    room.message(B2, JSON.stringify({ t: 'upStart', key }));
    room.message(B2, new ArrayBuffer(10));
    room.message(B2, JSON.stringify({ t: 'songEnd', key }));
    expect(last(cb2, 'err')).toBeUndefined();
    expect(last(ca, 'songEnd')?.key).toBe(key);
  });

  it('受け取っている人が入り直しても、同じかけらを二重に送らない', () => {
    const { ca, cb, A, B, send, room } = setup();
    send(B, { t: 'reserve', meta: meta('曲1', 10, 'h1') });
    const key = (last(cb, 'next')!.meta as Msg).key;
    send(B, { t: 'have', key });
    send(A, { t: 'need', key });
    room.message(B, new ArrayBuffer(4));
    room.disconnect(A, ca);
    const ca2 = conn();
    const A2 = room.join(ca2, { name: 'A', create: false, title: '', pass: '', cid: 'a' });
    if (typeof A2 === 'string') throw new Error('join');
    room.message(B, new ArrayBuffer(3));
    expect(ca2.bin.length).toBe(0);
    room.message(A2, JSON.stringify({ t: 'need', key }));
    room.message(A2, JSON.stringify({ t: 'need', key }));
    room.message(B, new ArrayBuffer(3));
    expect(ca2.bin.map((b) => b.byteLength)).toEqual([4, 3, 3]);
  });

  it('取り消した曲の送りかけのかけらは、次の曲に混ぜない', () => {
    const { ca, cb, A, B, send, room } = setup();
    send(B, { t: 'reserve', meta: meta('曲1', 10, 'h1') });
    send(B, { t: 'reserve', meta: meta('曲2', 6, 'h2') });
    const k1 = (last(cb, 'next')!.meta as Msg).key;
    send(B, { t: 'have', key: k1 });
    send(A, { t: 'need', key: k1 });
    send(B, { t: 'upStart', key: k1 });
    room.message(B, new ArrayBuffer(4));
    send(A, { t: 'skip' });
    const k2 = (last(cb, 'next')!.meta as Msg).key;
    send(A, { t: 'need', key: k2 });
    room.message(B, new ArrayBuffer(4)); // 前の曲の残り
    send(B, { t: 'upStart', key: k2 });
    room.message(B, new ArrayBuffer(6));
    send(B, { t: 'songEnd', key: k2 });
    expect(last(cb, 'err')).toBeUndefined();
    expect(last(ca, 'songEnd')?.key).toBe(k2);
  });

  it('動画を流している途中で欲しいと言った人には、流し終えてからもう一度流す', () => {
    const { ca, cb, A, B, send, room } = setup();
    const cc = conn();
    const C = room.join(cc, { name: 'C', create: false, title: '', pass: '', cid: 'c' });
    if (typeof C === 'string') throw new Error('join');
    send(B, { t: 'reserve', meta: meta('動画', 0, '', 20) });
    const key = (last(cb, 'next')!.meta as Msg).key;
    send(A, { t: 'vneed', key });
    expect(cb.got.filter((m) => m.t === 'vupload').length).toBe(1);
    room.message(B, new ArrayBuffer(10));
    send(C, { t: 'vneed', key });
    room.message(B, new ArrayBuffer(10));
    send(B, { t: 'vend', key });
    expect(cc.bin.length).toBe(0);
    expect(cb.got.filter((m) => m.t === 'vupload').length).toBe(2);
    room.message(B, new ArrayBuffer(20));
    send(B, { t: 'vend', key });
    expect(cc.bin.map((b) => b.byteLength)).toEqual([20]);
    expect(last(cc, 'vend')?.key).toBe(key);
    expect(ca.bin.map((b) => b.byteLength)).toEqual([10, 10]);
  });

  it('ロビーへは、部屋の様子が変わったときだけ知らせる', () => {
    let n = 0;
    const room = new RoomCore('R', () => { n++; });
    const c = conn();
    const A = room.join(c, { name: 'A', create: true, title: '', pass: '', cid: 'a' });
    if (typeof A === 'string') throw new Error('join');
    const before = n;
    room.message(A, JSON.stringify({ t: 'ok', on: true }));
    room.message(A, JSON.stringify({ t: 'ok', on: false }));
    expect(n).toBe(before);
    room.message(A, JSON.stringify({ t: 'reserve', meta: meta('曲1') }));
    expect(n).toBe(before + 1);
    room.heartbeat();
    expect(n).toBe(before + 2);
  });
});

describe('選曲担当', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const setup = () => {
    const room = new RoomCore('R', () => {});
    const ca = conn();
    const cb = conn();
    const A = room.join(ca, { name: 'A', create: true, title: '', pass: '', cid: 'a' });
    const B = room.join(cb, { name: 'B', create: false, title: '', pass: '', cid: 'b' });
    if (typeof A === 'string' || typeof B === 'string') throw new Error('join');
    const send = (p: typeof A, m: Msg) => room.message(p, JSON.stringify(m));
    return { room, ca, cb, A, B, send };
  };

  it('はじめは部屋主が選曲担当。選曲担当だけが曲を決められ、決めている間は次を決められない', () => {
    const { ca, cb, A, B, send } = setup();
    expect(last(cb, 'roster')!.picker).toBe(A.id);
    send(B, { t: 'reserve', meta: meta('曲B') });
    expect(last(cb, 'err')).toBeDefined();
    expect(last(cb, 'next')).toBeUndefined();
    send(A, { t: 'reserve', meta: meta('曲A') });
    expect((last(cb, 'next')!.meta as Msg).title).toBe('曲A');
    send(A, { t: 'reserve', meta: meta('曲A2') });
    expect((last(ca, 'roster')!.queue as Msg[]).length).toBe(0);
  });

  it('選曲担当は決めた曲を取り消せる（ほかの人はできない）', () => {
    const { cb, A, B, send } = setup();
    send(A, { t: 'reserve', meta: meta('曲A') });
    send(B, { t: 'cancel' });
    expect(last(cb, 'roster')!.song).not.toBeNull();
    send(A, { t: 'cancel' });
    expect(last(cb, 'roster')!.song).toBeNull();
  });

  it('ランダムで決める・1 曲ごとに交代', () => {
    const { ca, cb, A, B, send } = setup();
    send(A, { t: 'settings', s: { rotate: true } });
    expect((last(cb, 'roster')!.settings as Msg).rotate).toBe(true);
    send(A, { t: 'randPick' });
    expect([A.id, B.id]).toContain(last(cb, 'roster')!.picker);
    // 1 曲遊んだら、今の人以外に交代する
    const p0 = last(cb, 'roster')!.picker as string;
    const P = p0 === A.id ? A : B;
    send(P, { t: 'reserve', meta: meta('曲') });
    const key = (last(ca, 'next')!.meta as Msg).key;
    for (const x of [A, B]) { send(x, { t: 'have', key }); send(x, { t: 'ok', on: true }); }
    vi.advanceTimersByTime(3100);
    for (const x of [A, B]) send(x, { t: 'fin', r: { score: 1 } });
    expect(last(cb, 'roster')!.picker).not.toBe(p0);
  });

  it('8 人まで入れる', () => {
    const room = new RoomCore('R', () => {});
    for (let i = 0; i < 8; i++) expect(typeof room.join(conn(), { name: `P${i}`, create: i === 0, title: '', pass: '', cid: `c${i}` })).not.toBe('string');
    expect(room.join(conn(), { name: 'X', create: false, title: '', pass: '', cid: 'x' })).toBe('満員です');
  });
});
