/**
 * TJAtelier を Expo Go の中で動かすためのアプリ（Expo Snack 用の 1 ファイル）
 *
 * iPhone の Safari（WebKit）は、両手交互で速く叩いて「指が 1 本も触れていない瞬間」に
 * 次の指が触れると、そのタッチをページに届けないことがある。
 * そこでテストプレイ中だけ、Web 版の上に透明な層を重ね、アプリ（React Native）の仕組みで指を受け取って
 * Web 版の window.__nativeHit(x, y, 時刻, 方式, 通し番号) に渡す。エディタを使うときは層を外す。
 *
 * 指は react-native-gesture-handler の手動のジェスチャー（onTouchesDown）で受け取る
 * （React Native の onTouchStart では Safari と同じように取りこぼした）。
 * Expo の版によって gesture-handler が 2 系（Gesture.Manual()）か 3 系（useManualGesture()）なので、どちらでも動くようにする。
 * 叩いた時刻はこちらで受け取った瞬間に Date.now() で測って渡す。Web 版まで届くのに時間がかかっても
 * 判定が遅れない（Web 版は「届くまでの遅れがいちばん少なかったとき」を基準に時刻を直す）。
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, StyleSheet, View, useWindowDimensions } from 'react-native';
import { WebView } from 'react-native-webview';
import { StatusBar } from 'expo-status-bar';
import * as ScreenOrientation from 'expo-screen-orientation';
import * as GH from 'react-native-gesture-handler';
import * as Sharing from 'expo-sharing';
import { Directory, File, Paths } from 'expo-file-system';

const { GestureDetector, GestureHandlerRootView } = GH;

/**
 * 打音はアプリで鳴らす（指に触れた瞬間に。Web 版へ指を渡す時間を待たない）。
 * 音は Web 版が鳴らすのと同じもの（頭の無音を削り、大きさを揃え、打音の音量を掛けた WAV）を Web 版から受け取る。
 * expo-audio が使えないときは、これまでどおり Web 版が鳴らす
 */
let EA = null;
try {
  EA = require('expo-audio');
} catch {
  EA = null;
}
/** 同じ音を重ねて鳴らせるように、1 つの音につき何個の再生器を順に使うか */
/**
 * 打音をアプリで鳴らすか。false: Web 版だけで鳴らす。
 * true でも、Web 版が native: false を送ってきたら鳴らさない（Web 版を公開し直すだけで切り替えられる）
 */
const NATIVE_HIT = true;
/** プレイ中にほぼ無音を鳴らし続けるか（試したが効き目が確かめられていないので使わない） */
const KEEP_ALIVE = false;
const HIT_VOICES = 8;
/** 鳴らした打音が鳴り始めたかを確かめるまでの時間（ms） */
const HIT_CHECK_MS = 80;
/** gesture-handler 3 系の書き方（useManualGesture）が使えるか。なければ 2 系の Gesture.Manual() */
const HAS_V3 = typeof GH.useManualGesture === 'function';
const HAS_V2 = !!(GH.Gesture && typeof GH.Gesture.Manual === 'function');

/** 2 系: Gesture.Manual() */
function ManualV2({ onDown, children }) {
  const gesture = useMemo(
    () => GH.Gesture.Manual().runOnJS(true).onTouchesDown((e) => onDown(e.changedTouches || [])),
    [onDown],
  );
  return <GestureDetector gesture={gesture}>{children}</GestureDetector>;
}

/** 3 系: useManualGesture()（コールバックは JS 側で動かす） */
function ManualV3({ onDown, children }) {
  const gesture = GH.useManualGesture({
    runOnJS: true,
    onTouchesDown: (e) => onDown(e.changedTouches || []),
  });
  return <GestureDetector gesture={gesture}>{children}</GestureDetector>;
}

/** どちらも無いとき（念のため）: React Native の onTouchStart */
function ManualRN({ onDown, children }) {
  return (
    <View style={StyleSheet.absoluteFill} onStartShouldSetResponder={() => true}
      onTouchStart={(e) => onDown((e.nativeEvent.changedTouches || []).map((t) => ({ absoluteX: t.pageX, absoluteY: t.pageY })))}>
      {children}
    </View>
  );
}

const Manual = HAS_V2 ? ManualV2 : HAS_V3 ? ManualV3 : ManualRN;

/** base64 → バイト列 */
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64I = new Uint8Array(128);
for (let i = 0; i < B64.length; i++) B64I[B64.charCodeAt(i)] = i;
/**
 * ほぼ無音の WAV（1 秒）。プレイ中はこれを繰り返し鳴らし続けて、音の出口を起こしたままにする。
 * 音が途切れると iPhone は音の出口を休ませ、次の音を鳴らすときに起こし直す（その間の打音が遅れる・小さく始まる・鳴らない）
 */
function silentWav() {
  const rate = 44100;
  const n = rate;
  const b = new Uint8Array(44 + n * 2);
  const dv = new DataView(b.buffer);
  const str = (o, t) => { for (let i = 0; i < t.length; i++) b[o + i] = t.charCodeAt(i); };
  str(0, 'RIFF'); dv.setUint32(4, 36 + n * 2, true); str(8, 'WAVE');
  str(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
  dv.setUint32(24, rate, true); dv.setUint32(28, rate * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true);
  str(36, 'data'); dv.setUint32(40, n * 2, true);
  // 完全な 0 だと省かれることがあるので、聞こえないほど小さい値を交互に入れる
  for (let i = 0; i < n; i++) dv.setInt16(44 + i * 2, i % 2 ? 1 : -1, true);
  return b;
}

function fromBase64(s) {
  const len = s.length;
  const pad = s.endsWith('==') ? 2 : s.endsWith('=') ? 1 : 0;
  const out = new Uint8Array((len / 4) * 3 - pad);
  let o = 0;
  for (let i = 0; i < len; i += 4) {
    const n = (B64I[s.charCodeAt(i)] << 18) | (B64I[s.charCodeAt(i + 1)] << 12) | (B64I[s.charCodeAt(i + 2)] << 6) | B64I[s.charCodeAt(i + 3)];
    if (o < out.length) out[o++] = (n >> 16) & 255;
    if (o < out.length) out[o++] = (n >> 8) & 255;
    if (o < out.length) out[o++] = n & 255;
  }
  return out;
}

/**
 * 日本語などの名前は、new File(フォルダ, 名前) で作ると「%E3%82%A2…」（URL の書き方）のままの名前になり、
 * 共有した先（Discord など）にもその名前で届く。英数字だけの仮の名前で作り、書き終えてから rename で付け替える
 */
const plainName = (name) => /^[A-Za-z0-9._()\[\]-]*$/.test(name);
function tempName(name) {
  const ext = /\.[A-Za-z0-9]{1,8}$/.exec(name);
  return `f-${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext ? ext[0] : ''}`;
}
/** 書き終えたファイルに本当の名前を付ける（付けられなければ仮の名前のまま） */
function giveName(file, name) {
  if (plainName(name) || file.name === name) return file;
  try {
    file.rename(name);
  } catch {
    // 仮の名前のまま共有する（% の形の名前よりはよい）
  }
  return file;
}

/** 前に共有した小さいファイルのフォルダ（次に共有するときに消す） */
let lastShareDir = null;
/** Web 版から届いたファイルを保存して、共有シート（「ファイルに保存」など）を開く */
async function saveAndShare(name, mime, b64) {
  const safe = String(name || 'file').replace(/[\\/:*?"<>|]+/g, '_');
  try {
    if (lastShareDir && lastShareDir.exists) lastShareDir.delete();
  } catch {
    // 消せなくてもよい
  }
  lastShareDir = null;
  // 毎回、新しいフォルダに作る（同じ名前のファイルが残っていても付け替えられるように）
  let file;
  try {
    const dir = new Directory(Paths.cache, `share-${Date.now()}`);
    dir.create();
    lastShareDir = dir;
    file = new File(dir, plainName(safe) ? safe : tempName(safe));
  } catch {
    file = new File(Paths.cache, tempName(safe));
  }
  try {
    if (file.exists) file.delete();
  } catch {
    // 消せなくても上書きを試す
  }
  file.create();
  file.write(fromBase64(b64));
  giveName(file, safe);
  await Sharing.shareAsync(file.uri, { mimeType: mime, dialogTitle: safe });
}

/**
 * 大きいファイル（録画した動画など）を、届いた所から順にファイルへ書き足す（全部をメモリにためない）。
 * 書けたら Web 版へ知らせる（Web 版は知らせを待ってから次を送る）
 */
let lastStream = null;
function openStream(name) {
  // 前に共有した大きいファイルを消す（たまらないように）
  try {
    if (lastStream) {
      const d = lastStream.parentDirectory;
      if (d && /\/rec-\d+\/?$/.test(d.uri)) d.delete();
      else if (lastStream.exists) lastStream.delete();
    }
  } catch {
    // 消せなくてもよい
  }
  lastStream = null;
  const safe = String(name || 'file').replace(/[\\/:*?"<>|]+/g, '_');
  // 毎回、新しいフォルダに作る（前のファイルの残りが混ざらないように）
  let file;
  try {
    const dir = new Directory(Paths.cache, `rec-${Date.now()}`);
    dir.create();
    file = new File(dir, plainName(safe) ? safe : tempName(safe));
  } catch {
    file = new File(Paths.cache, tempName(safe));
  }
  file.create();
  // 届いた base64 を JS でバイト列にして、開いたファイルの続きに書き足す（どれも同じやり方で、確実に）
  let handle = null;
  try {
    handle = typeof file.open === 'function' ? file.open() : null;
  } catch {
    handle = null;
  }
  return {
    file,
    safe,
    writeB64(b64) {
      const bytes = fromBase64(b64);
      if (handle) handle.writeBytes(bytes);
      else file.write(bytes, { append: true });
    },
    close() {
      try {
        handle?.close();
      } catch {
        // 閉じられなくても続ける
      }
    },
  };
}

/** アプリ本体の版（Web 版が「古いアプリか」を見分ける。変えたら 1 つ上げる） */
const APP_VERSION = 14;
const INJECT_BEFORE = `window.__nativeApp=${APP_VERSION};true;`;

const URL = 'https://mikado420.github.io/TJAtelier/';

export default function App() {
  const web = useRef(null);
  const seq = useRef(0);
  const [playing, setPlaying] = useState(false);
  const { width, height } = useWindowDimensions();

  useEffect(() => {
    // 曲（Web 版の音）と打音（アプリの音）を一緒に鳴らす。消音スイッチがオンでも鳴らす
    try {
      EA?.setAudioModeAsync?.({ playsInSilentMode: true, interruptionMode: 'mixWithOthers' })?.catch?.(() => {});
    } catch {
      // 設定できない
    }
    ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE).catch(() => {});
    // Expo Go の右下に浮かぶ歯車（開発用のツールボタン）を隠す。使えない環境では何もしない
    try {
      require('expo-dev-menu').setToolsButtonVisible(false);
    } catch {
      // expo-dev-menu が無い
    }
  }, []);

  /** 打音を鳴らす場所（Web 版の太鼓の位置。画面に対する割合）と、今鳴らしてよいか */
  const hitGeo = useRef({ on: false });
  /** 打音の再生器（音ごとに HIT_VOICES 個）と、次に使う番号 */
  const hitPool = useRef({ don: [], ka: [] });
  const hitIdx = useRef({ don: 0, ka: 0 });
  const hitGen = useRef(0);

  /** プレイ中だけ、ほぼ無音を鳴らし続ける（音の出口を起こしたままにして、打音が遅れたり小さく始まったり鳴らなかったりしないように） */
  const keepAlive = useRef(null);
  useEffect(() => {
    if (!KEEP_ALIVE || !NATIVE_HIT || !EA || typeof EA.createAudioPlayer !== 'function') return;
    if (!playing) {
      try { keepAlive.current?.pause(); } catch { /* 止められない */ }
      return;
    }
    try {
      try { EA.setIsAudioActiveAsync?.(true)?.catch?.(() => {}); } catch { /* 無い */ }
      if (!keepAlive.current) {
        const f = new File(Paths.cache, 'keepalive.wav');
        try { if (f.exists) f.delete(); } catch { /* 上書き */ }
        f.create();
        f.write(silentWav());
        const p = EA.createAudioPlayer({ uri: f.uri });
        p.loop = true;
        keepAlive.current = p;
      }
      keepAlive.current.play();
    } catch {
      // 鳴らせない（打音はふつうに鳴らす）
    }
  }, [playing]);

  /** Web 版から届いた打音（base64 の WAV）を、ファイルにして再生器を作り直す */
  const loadHits = useCallback((m) => {
    if (!EA || typeof EA.createAudioPlayer !== 'function') return;
    const gen = ++hitGen.current;
    for (const kind of ['don', 'ka']) {
      if (!m[kind]) continue;
      try {
        const f = new File(Paths.cache, `hit-${kind}-${gen}.wav`);
        try { if (f.exists) f.delete(); } catch { /* 上書き */ }
        f.create();
        f.write(fromBase64(m[kind]));
        const old = hitPool.current[kind];
        const pool = [];
        for (let i = 0; i < HIT_VOICES; i++) {
          const p = EA.createAudioPlayer({ uri: f.uri });
          // ready = 頭にいて、すぐ鳴らせる。at = 最後に鳴らし始めた時刻
          const v = { p, ready: true, at: 0 };
          // 鳴り終わったら頭に戻し、戻り終わってから「すぐ鳴らせる」にする
          // （戻る前に play すると、終わりの位置のまま鳴らずに終わる = 打音が鳴らない原因だった）
          try {
            p.addListener?.('playbackStatusUpdate', (st) => {
              if (!st || !st.didJustFinish) return;
              v.ready = false;
              Promise.resolve()
                .then(() => p.seekTo(0))
                .then(() => { if (!p.playing) v.ready = true; }, () => { v.ready = true; });
            });
          } catch { /* 知らせが無い */ }
          pool.push(v);
        }
        hitPool.current[kind] = pool;
        hitIdx.current[kind] = 0;
        for (const v of old) { try { v.p.remove(); } catch { /* 外せない */ } }
      } catch {
        hitPool.current[kind] = [];
      }
    }
  }, []);

  /** その位置（画面に対する割合）を叩いたときの音（ドン・カッ）。鳴らさない所なら null */
  const kindAt = useCallback((nx, ny) => {
    const g = hitGeo.current;
    if (!g || !g.on || g.native === false) return null;
    for (const b of g.btn || []) if (nx >= b[0] && nx <= b[2] && ny >= b[1] && ny <= b[3]) return null;
    if (g.pause && ny < g.pause.bottom && Math.abs(nx - g.x) < g.pause.half) return null;
    if (g.rest && ny < g.rest) return null;
    const ring = Math.hypot((nx - g.x) / Math.max(1e-4, g.half), (ny - g.y) / Math.max(1e-4, g.ry));
    return ring <= 1 ? 'don' : 'ka';
  }, []);

  /**
   * 鳴らした打音が本当に鳴り始めたかを少し後に確かめる。
   * 端末が重いと（TNDE スキンなど）、再生器が鳴り始めないまま止まっていることがある。
   * 鳴っていなければ Web 版に鳴らしてもらい（少し遅れても鳴らないよりよい）、その再生器は頭に戻して使い直す
   */
  const hitCheck = useRef({ n: 0, miss: 0, off: false });
  const verifyHit = useCallback((v, kind, at) => {
    if (hitCheck.current.off) return;
    setTimeout(() => {
      try {
        if (v.at !== at) return; // もう次の打音に使われた
        const t = v.p.currentTime;
        const ok = v.p.isLoaded !== false && typeof t === 'number' && t > 0.001;
        // 再生位置がいつも 0 のままに見える端末では確かめられないので、確かめるのをやめる（ほとんどが「鳴っていない」になったら）
        const h = hitCheck.current;
        h.n += 1;
        if (!ok) h.miss += 1;
        if (h.n >= 20) {
          if (h.miss / h.n > 0.6) h.off = true;
          h.n = 0;
          h.miss = 0;
        }
        if (ok || h.off) return;
        web.current?.injectJavaScript(`window.__nativeHitMiss&&window.__nativeHitMiss(${JSON.stringify(kind)});true;`);
        v.ready = false;
        try { v.p.pause(); } catch { /* 止められない */ }
        Promise.resolve()
          .then(() => v.p.seekTo(0))
          .then(() => { if (v.at === at) v.ready = true; }, () => { if (v.at === at) v.ready = true; });
      } catch { /* 確かめられない */ }
    }, HIT_CHECK_MS);
  }, []);

  /** 打音を鳴らす（鳴らせたら true。false なら Web 版が鳴らす） */
  const playHit = useCallback((kind) => {
    const pool = hitPool.current[kind];
    if (!pool || !pool.length) return false;
    const n = pool.length;
    const start = hitIdx.current[kind];
    const now = Date.now() + Math.random();
    try {
      // 頭にいて、すぐ鳴らせる再生器を順に探す
      for (let k = 0; k < n; k++) {
        const v = pool[(start + k) % n];
        if (!v.ready || v.p.isLoaded === false) continue;
        hitIdx.current[kind] = (start + k + 1) % n;
        v.ready = false;
        v.at = now;
        v.p.play();
        verifyHit(v, kind, now);
        return true;
      }
      // 鳴り終わった知らせが来ないまま止まっている再生器は、頭に戻して次から使えるようにする
      for (const v of pool) {
        if (v.ready || v.rewinding || now - v.at < 2000 || v.p.playing) continue;
        v.rewinding = true;
        const at = v.at;
        Promise.resolve()
          .then(() => v.p.seekTo(0))
          .then(() => { v.rewinding = false; if (v.at === at) v.ready = true; }, () => { v.rewinding = false; if (v.at === at) v.ready = true; });
      }
      // すぐ鳴らせる再生器が無い（とても速い連打・端末が重い）: Web 版に鳴らしてもらう
      return false;
    } catch {
      return false;
    }
  }, [verifyHit]);

  /** 分けて届くファイル（id ごと） */
  const files = useRef({});
  /** 順に書き足しているファイル（id ごと） */
  const streams = useRef({});
  // 書き終えて、共有シートを開くのを待っているファイル（v12: 録画した動画を先に受け取っておく）
  const ready = useRef({});

  const onMessage = useCallback((e) => {
    try {
      const m = JSON.parse(e.nativeEvent.data);
      // 大きいファイル: 始め → 分けた中身（順に書き足す）→ 終わり（共有シートを開く）
      const ack = (id, part) => {
        web.current?.injectJavaScript(`window.__nativeFileAck&&window.__nativeFileAck(${JSON.stringify(id)},${JSON.stringify(part)});true;`);
        web.current?.postMessage(JSON.stringify({ type: 'fileAck', id, part }));
      };
      const fail = (id, err) => {
        const st = streams.current[id];
        delete streams.current[id];
        st?.close();
        // 書きかけのファイルは、次に受け取るときに消す
        if (st) lastStream = st.file;
        const msg = String((err && err.message) || err);
        Alert.alert('保存できませんでした', msg);
        web.current?.injectJavaScript(`window.__nativeSaveError&&window.__nativeSaveError(${JSON.stringify(msg)});true;`);
      };
      if (m.type === 'fileStart') {
        try {
          if (!streams.current[m.id]) streams.current[m.id] = { ...openStream(m.name), mime: m.mime, size: m.size, next: 0, buf: {} };
          ack(m.id, -1);
        } catch (err) {
          fail(m.id, err);
        }
        return;
      }
      if (m.type === 'filePart') {
        const st = streams.current[m.id];
        if (!st) return;
        try {
          st.buf[m.part] = m.data;
          while (st.buf[st.next] !== undefined) {
            const b64 = st.buf[st.next];
            delete st.buf[st.next];
            st.writeB64(b64);
            ack(m.id, st.next);
            st.next += 1;
          }
        } catch (err) {
          fail(m.id, err);
        }
        return;
      }
      if (m.type === 'fileEnd') {
        const st = streams.current[m.id];
        if (!st) return;
        delete streams.current[m.id];
        st.close();
        // 書けた大きさが送られた大きさと違えば、壊れたファイルなので共有しない
        // 大きさは、新しく開き直して測る（前の情報が残っていることがあるので）
        let got = -1;
        try {
          got = new File(st.file.uri).size;
        } catch {
          got = -1;
        }
        if (typeof st.size === 'number' && got !== st.size) {
          streams.current[m.id] = st;
          fail(m.id, new Error(`書き込めませんでした（${got} / ${st.size}）`));
          return;
        }
        giveName(st.file, st.safe);
        ack(m.id, 'end');
        // 先に受け取っておくだけ（「動画を保存」を押したときに fileShow で開く）
        if (m.defer) {
          ready.current[m.id] = { ...st, mime: m.mime || st.mime };
          return;
        }
        Sharing.shareAsync(st.file.uri, { mimeType: m.mime || st.mime, dialogTitle: st.safe })
          .catch((err) => {
            Alert.alert('保存できませんでした', String((err && err.message) || err));
          })
          .finally(() => {
            // アプリの中の写しは、次に大きいファイルを受け取るときに消す（共有先が後から読むことがあるので、すぐには消さない）
            lastStream = st.file;
          });
        return;
      }
      if (m.type === 'fileShow') {
        const st = ready.current[m.id];
        if (!st) return;
        ack(m.id, 'show');
        Sharing.shareAsync(st.file.uri, { mimeType: st.mime, dialogTitle: st.safe })
          .catch((err) => {
            Alert.alert('保存できませんでした', String((err && err.message) || err));
          })
          .finally(() => {
            // もう一度保存できるように、次に別のファイルを受け取るときまで残す
            lastStream = st.file;
          });
        return;
      }
      if (m.type === 'fileDrop') {
        const st = streams.current[m.id] || ready.current[m.id];
        delete streams.current[m.id];
        delete ready.current[m.id];
        if (st) {
          try {
            st.close?.();
          } catch {
            // 閉じている
          }
          try {
            const d = st.file.parentDirectory;
            if (d && /\/rec-\d+\/?$/.test(d.uri)) d.delete();
            else if (st.file.exists) st.file.delete();
          } catch {
            // 消せなくてもよい（次に受け取るときに消す）
            lastStream = st.file;
          }
        }
        return;
      }
      if (m.type === 'file') {
        if (!files.current[m.id]) {
          const ack = JSON.stringify(m.id);
          web.current?.injectJavaScript(`window.__nativeFileAck&&window.__nativeFileAck(${ack});true;`);
          // 念のためもう一つの道でも知らせる
          web.current?.postMessage(JSON.stringify({ type: 'fileAck', id: m.id }));
        }
        const f = (files.current[m.id] ||= { parts: [], got: 0 });
        if (f.parts[m.part] === undefined) f.got += 1;
        f.parts[m.part] = m.data;
        if (f.got >= m.total) {
          delete files.current[m.id];
          saveAndShare(m.name, m.mime, f.parts.join('')).catch((err) => {
            Alert.alert('保存できませんでした', String((err && err.message) || err));
            web.current?.injectJavaScript(`window.__nativeSaveError&&window.__nativeSaveError(${JSON.stringify(String(err && err.message || err))});true;`);
          });
        }
        return;
      }
      if (m.type === 'orient') {
        // TJA の画面は縦、ほかは横。固定できなかったら、縦のときは固定を外して（端末を回せば縦になる）、結果を Web 版へ知らせる
        const O = ScreenOrientation.OrientationLock;
        (async () => {
          try {
            await ScreenOrientation.lockAsync(m.portrait ? O.PORTRAIT_UP : O.LANDSCAPE);
            return 'ok';
          } catch (err) {
            if (m.portrait) {
              try { await ScreenOrientation.unlockAsync(); } catch { /* 外せない */ }
            }
            return String((err && err.message) || err);
          }
        })().then((r) => {
          web.current?.injectJavaScript(`window.__orientResult&&window.__orientResult(${JSON.stringify(r)},${m.portrait ? 1 : 0});true;`);
        });
        return;
      }
      if (m.type === 'hitsound') {
        if (NATIVE_HIT) loadHits(m);
        return;
      }
      if (m.type === 'hitgeo') {
        hitGeo.current = m;
        return;
      }
      if (m.type === 'play') {
        setPlaying(!!m.active);
        if (m.active) seq.current = 0;
      }
    } catch {
      // 関係ないメッセージ
    }
  }, []);

  /** 指（画面上の位置 px）を Web 版へ渡す */
  const send = useCallback(
    (points, tag) => {
      let js = '';
      for (const p of points) {
        seq.current += 1;
        const ts = Number(p.ts);
        js += `window.__nativeHit&&window.__nativeHit(${(p.x / width).toFixed(4)},${(p.y / height).toFixed(4)},${isFinite(ts) && ts > 0 ? ts : 'undefined'},"${tag}",${seq.current},${p.played ? 1 : 0});`;
      }
      if (js) web.current?.injectJavaScript(js + 'true;');
    },
    [width, height],
  );

  // react-native-gesture-handler で受け取った指
  const onDown = useCallback(
    (touches) => {
      const now = Date.now();
      // （NATIVE_HIT のときは、先に打音を鳴らしてから Web 版へ渡す。そうでなければ Web 版が鳴らす）
      const pts = touches.map((t) => {
        const k = NATIVE_HIT ? kindAt(t.absoluteX / width, t.absoluteY / height) : null;
        return { x: t.absoluteX, y: t.absoluteY, ts: now, played: k ? playHit(k) : false };
      });
      send(pts, 'gh');
    },
    [send, kindAt, playHit, width, height],
  );

  return (
    <GestureHandlerRootView style={styles.root}>
      <StatusBar hidden />
      <WebView
        ref={web}
        source={{ uri: URL }}
        style={styles.web}
        onMessage={onMessage}
        injectedJavaScriptBeforeContentLoaded={INJECT_BEFORE}
        injectedJavaScript={INJECT_BEFORE}
        onLoadStart={() => setPlaying(false)}
        // 読み込みのたびに、アプリの版をもう一度知らせる（読み直した後に知らせが届いていないことがあるため）
        onLoadEnd={() => web.current?.injectJavaScript(INJECT_BEFORE)}
        allowsInlineMediaPlayback
        mediaPlaybackRequiresUserAction={false}
        bounces={false}
        scrollEnabled={false}
        overScrollMode="never"
        contentInsetAdjustmentBehavior="never"
        automaticallyAdjustContentInsets={false}
        allowsBackForwardNavigationGestures={false}
        setSupportMultipleWindows={false}
        // 中身の処理が落ちた（メモリ不足など）ときは、白や色だけの画面のままにせず読み込み直す
        onContentProcessDidTerminate={() => { setPlaying(false); web.current?.reload(); }}
        onRenderProcessGone={() => { setPlaying(false); web.current?.reload(); return true; }}
      />
      {playing && (
        <View style={StyleSheet.absoluteFill} collapsable={false}>
          <Manual onDown={onDown}>
            <View style={StyleSheet.absoluteFill} collapsable={false} />
          </Manual>
        </View>
      )}
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000' },
  web: { flex: 1, backgroundColor: '#000' },
});
