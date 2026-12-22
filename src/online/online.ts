/**
 * オンライン対戦の画面（ロビー → 部屋 → 予約した曲を順に → 同時スタート → 順位）。
 * サーバーとのやりとりは net.ts、プレイは PlayMode.startOnline。
 *
 * 部屋の中:
 * - 上: 戻る（退出）・部屋の名前・成績・部屋設定・ルーム ID
 * - 左: プレイヤーの一覧（番号の札・ホストは札の上に王冠・状態）とチャット
 * - 右: 曲の札（タップで、ふだんの「むずかしさをえらぶ」）・予約（窓で一覧）・すぐ始める・準備OK
 * - 曲をえらぶ・予約するときは、ふだんの曲えらびに移る（左下は部屋の帯）
 * - 部屋設定（部屋主）: 曲を選べる人・1 人の予約の数・自動スタート・1 曲ごとに交代
 */
import type { AudioEngine } from '../audio/audio';
import { toPlayable, type EChart } from '../chart/model';
import { parseTJA } from '../chart/tja';
import { writeTJA } from '../chart/tjaWrite';
import { Game } from '../engine/game';
import { saveBest, type Crown, type HomePickRoom } from '../home/home';
import { entryOf, listSongs, loadSongAudio, loadSongData, loadSongVideo, type SongEntry } from '../io/library';
import type { PlayMode } from '../play/playmode';
import type { Opponent } from '../render/renderer';
import { getCachedAudio, getCachedVideo, putCachedAudio, putCachedVideo } from './cache';
import {
  audioHash, listRooms, newRoomId, OnlineClient,
  type ChatMsg, type HistoryRow, type ResultRow, type RoomInfo, type RoomSettings, type Roster, type SongMeta, type WatchPlayer,
} from './net';
import { esc } from '../ui/esc';

export interface OnlineHost {
  audio: AudioEngine;
  play: PlayMode;
  toast(msg: string): void;
  /** 背景の動画を流す設定か（流さないなら動画は受け取らない） */
  videoOn(): boolean;
  /** オンラインの画面を閉じた（曲選択へ戻る） */
  closed(): void;
  /** 曲を予約する: ふだんの曲えらびを出す */
  pickSong(room: HomePickRoom): void;
  /** 曲えらびを閉じる（プレイが始まった・部屋を出たとき） */
  endPick(): void;
  /** 今の曲の難易度をえらぶ: ふだんの「むずかしさをえらぶ」を parent の上に出す */
  openCourses(s: SongEntry, o: { course: string; picks: Record<string, string[]>; parent: HTMLElement; decide(course: string): void }): void;
  /** 開いている難易度えらびの、だれがどの難易度を選んだかを書き換える */
  setCoursePicks(picks: Record<string, string[]>): void;
  /** 部屋から開いた難易度えらびを閉じる */
  closeCourses(): void;
}

const COURSE: Record<string, [string, string]> = {
  Easy: ['かんたん', 'var(--c-easy)'],
  Normal: ['ふつう', 'var(--c-normal)'],
  Hard: ['むずかしい', 'var(--c-hard)'],
  Oni: ['おに', 'var(--c-oni)'],
  Edit: ['うら', 'var(--c-edit)'],
};
const courseChip = (name: string, level?: number) => {
  const [label, color] = COURSE[name] ?? [name, 'var(--btn)'];
  return `<span class="ol-course" style="--cc:${color}">${esc(label)}${level !== undefined ? `<b>★${level}</b>` : ''}</span>`;
};
/** プレイヤーの番号の色（1P 赤・2P 青・3P 黄・4P 緑 …。プレイ画面の番号と同じ） */
const PNO = ['#f0503c', '#4aa3dc', '#f0b93a', '#4cc27a', '#b07ae0', '#f07ab0', '#7ad0d0', '#a0a8b0'];
const CROWN = '<svg class="olr-crown" viewBox="0 0 30 22" aria-label="ホスト"><path d="M2 21 L4 5 L10 11 L15 1 L20 11 L26 5 L28 21 Z"/></svg>';
const NOTE = '<svg class="olr-note" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/></svg>';
/** 番号の札（ホストは上に王冠） */
const pnoTag = (i: number, host: boolean) => `<span class="olr-no" style="--pc:${i >= 0 ? PNO[i % PNO.length] : '#8a949a'}">${host ? CROWN : ''}<b>${i >= 0 ? `${i + 1}P` : '-'}</b></span>`;
/** 精度（良 = 1、可 = 0.5） */
const accuracy = (r: { good: number; ok: number; bad: number }) => {
  const n = r.good + r.ok + r.bad;
  return n ? `${((r.good + r.ok / 2) / n * 100).toFixed(1)}%` : '-';
};
const PICK_LABEL: Record<RoomSettings['pick'], string> = { picker: '選曲担当', host: '部屋主だけ', all: '全員', turn: '全員（順番に）', random: '全員（ランダム）' };
const NAME_KEY = 'malody-web:onlineName';
/** 順位（同じ値は同じ順位。list は値の大きい順に並んでいること） */
const ranks = (vals: number[]) => vals.map((v) => 1 + vals.filter((x) => x > v).length);

type View = 'lobby' | 'room';
type Modal = '' | 'create' | { join: RoomInfo } | { who: string } | 'settings' | 'standings' | 'queue' | 'results';

export class OnlineScreen {
  private root: HTMLElement;
  private body: HTMLElement;
  private view: View = 'lobby';
  private client: OnlineClient | null = null;
  private rooms: RoomInfo[] = [];
  private roomsErr = '';
  private poll = 0;
  private roster: Roster | null = null;
  /** 今の曲（受け取って遊べる状態のもの） */
  private song: { meta: SongMeta; chart: EChart } | null = null;
  /** 今の曲（受け取り中のものも。難易度を選ぶのに使う） */
  private nextSong: { meta: SongMeta; chart: EChart; by: string } | null = null;
  /** 自分が遊ぶ難易度（今の曲の中から） */
  private myCourse = '';
  /** 受け取り中・送り中の割合（null = していない） */
  private transfer: { label: string; ratio: number } | null = null;
  /** 背景の動画の受け取り・送りの割合 */
  private vtransfer: { label: string; ratio: number } | null = null;
  /** 今の曲の背景の動画（受け取ったもの。プレイで流す） */
  private video: { key: string; data: ArrayBuffer; name: string; off: number } | null = null;
  /** 曲を予約するために、ふだんの曲えらびに移っている */
  private inPick = false;
  private results: ResultRow[] | null = null;
  private history: HistoryRow[] = [];
  /** 自分がプレイを終えて、ほかの人を待っている */
  private waiting = false;
  private playingNow = false;
  private opponents = new Map<string, Opponent>();
  /** チャットの記録（新しいものが下） */
  private chatLog: ChatMsg[] = [];
  private modal: Modal = '';
  /** 通信が切れて入り直しているところ */
  private reconnecting = false;
  private cdTimer = 0;
  /** ルーム ID を見せているか */
  private showId = false;

  constructor(private readonly host: OnlineHost) {
    const root = document.createElement('div');
    root.id = 'online';
    root.className = 'ol hidden';
    root.innerHTML = `
      <header class="ol-head">
        <button class="ol-back" data-ol="back" aria-label="戻る"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m14 6-6 6 6 6"/></svg></button>
        <h2 class="ol-title">オンライン</h2>
        <span class="ol-sub"></span>
      </header>
      <div class="ol-body"></div>`;
    // #root の中に置く（横画面の回転・PC の拡大をいっしょに受ける）
    (document.getElementById('root') ?? document.body).appendChild(root);
    this.root = root;
    this.body = root.querySelector('.ol-body')!;
    root.addEventListener('click', (e) => void this.onClick(e));
    root.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.target as HTMLElement).matches('.ol-modal input')) {
        e.preventDefault();
        root.querySelector<HTMLButtonElement>('.ol-modal [data-ol="ok"]')?.click();
      }
    });
  }

  get isOpen() {
    return !this.root.classList.contains('hidden');
  }

  open() {
    // プレイ中のはずなのにプレイが動いていない（止まった）ときは、やめた扱いにして部屋に戻す
    if (this.playingNow && !this.host.play.isActive) {
      this.playingNow = false;
      this.client?.send({ t: 'quit' });
    }
    this.root.classList.remove('hidden');
    if (!this.client) {
      this.view = 'lobby';
      this.render();
      void this.refresh();
      this.startPoll();
    } else this.render();
  }

  private hide() {
    this.root.classList.add('hidden');
  }

  private get name() {
    try { return localStorage.getItem(NAME_KEY) ?? ''; } catch { return ''; }
  }
  private set name(v: string) {
    try { localStorage.setItem(NAME_KEY, v); } catch { /* 保存できない */ }
  }

  private get me() {
    return this.client?.me ?? '';
  }

  private get amHost() {
    return !!this.roster && this.roster.host === this.me;
  }

  private startPoll() {
    clearInterval(this.poll);
    this.poll = window.setInterval(() => {
      if (this.view === 'lobby' && this.isOpen && !document.hidden) void this.refresh();
    }, 15000);
  }

  private async refresh() {
    try {
      this.rooms = await listRooms();
      this.roomsErr = '';
    } catch {
      this.roomsErr = 'サーバーにつながりません';
    }
    if (this.view === 'lobby') this.renderLobbyList();
  }

  // ---------- 表示 ----------

  private render() {
    const sub = this.root.querySelector('.ol-sub')!;
    this.root.classList.toggle('in-room', this.view === 'room');
    if (this.view === 'lobby') {
      this.root.querySelector('.ol-title')!.textContent = 'オンライン';
      sub.textContent = '';
      this.body.innerHTML = `
        <div class="ol-lobby">
          <aside class="ol-side">
            <label class="ol-field"><span>名前</span><input id="olName" maxlength="12" placeholder="" value="${esc(this.name)}" autocomplete="off"></label>
            <button class="ol-btn primary" data-ol="create">部屋を作る</button>
            <button class="ol-btn" data-ol="refresh">一覧を更新</button>
          </aside>
          <section class="ol-rooms" id="olRooms"></section>
        </div>
        ${this.modalHtml()}`;
      this.renderLobbyList();
      const nm = this.body.querySelector<HTMLInputElement>('#olName')!;
      nm.addEventListener('change', () => { this.name = nm.value.trim().slice(0, 12); });
      return;
    }
    // 部屋
    const c = this.client!;
    this.root.querySelector('.ol-title')!.textContent = c.room.title;
    this.renderSub();
    // 入力中のメッセージは書き直しても残す
    const draft = this.body.querySelector<HTMLInputElement>('#olMsg')?.value ?? '';
    this.body.innerHTML = `
      <div class="olr">
        <section class="olr-box olr-pl"><div class="olr-list" id="olPlayers"></div></section>
        <section class="olr-box olr-chat"><div class="ol-log" id="olLog" aria-live="polite"></div>
          <form class="olr-say" id="olSay"><input id="olMsg" maxlength="80" autocomplete="off" enterkeyhint="send"><button class="olr-b red" type="submit">送信</button></form>
        </section>
        <section class="olr-box olr-side" id="olSong"></section>
      </div>
      <div id="olModal">${this.modalHtml()}</div>`;
    this.body.querySelector<HTMLInputElement>('#olMsg')!.value = draft;
    this.renderPlayers();
    this.renderSong();
    this.renderLog();
    const form = this.body.querySelector<HTMLFormElement>('#olSay')!;
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const inp = form.querySelector<HTMLInputElement>('#olMsg')!;
      const x = inp.value.trim().slice(0, 80);
      if (!x || !this.client) return;
      this.client.send({ t: 'chat', x });
      inp.value = '';
    });
  }

  private renderSub() {
    const c = this.client;
    if (!c) return;
    const sub = this.root.querySelector('.ol-sub')!;
    sub.innerHTML = `${this.reconnecting ? '<em class="ol-recon">つなぎ直しています…</em>' : ''}<button class="olr-b" data-ol="standings">成績</button><button class="olr-b" data-ol="settings">部屋設定</button>`
      + `<span class="olr-id"><button class="olr-b" data-ol="showid">ID <b>${this.showId ? `${c.room.locked ? '🔒 ' : ''}${esc(c.room.id)}` : '••••••'}</b></button>`
      + '<button class="olr-b" data-ol="copyid" aria-label="ID をコピー"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="12"/><path d="M16 8V4H4v12h4"/></svg></button></span>';
  }

  /** モーダルだけ描き直す */
  private renderModal() {
    const el = this.body.querySelector('#olModal');
    if (el) el.innerHTML = this.modalHtml();
    else this.render();
  }

  /** チャットの記録を描く（いちばん下までスクロール） */
  private renderLog() {
    const el = this.body.querySelector<HTMLElement>('#olLog');
    if (!el) return;
    el.innerHTML = this.chatLog.length
      ? this.chatLog.map((c) => `<p class="${c.p === this.me ? 'me' : ''}"><b>${esc(c.name)}</b><span>${esc(c.x)}</span></p>`).join('')
      : '';
    el.scrollTop = el.scrollHeight;
  }

  private renderLobbyList() {
    const el = this.body.querySelector('#olRooms');
    if (!el) return;
    if (this.roomsErr) {
      el.innerHTML = `<p class="ol-empty">${esc(this.roomsErr)}</p>`;
      return;
    }
    if (!this.rooms.length) {
      el.innerHTML = '<p class="ol-empty">いま開いている部屋はありません</p>';
      return;
    }
    el.innerHTML = this.rooms
      .map((r) => {
        const full = r.players >= r.max;
        return `<button class="ol-roomcard${full ? ' full' : ''}" data-join="${esc(r.id)}">
          <span class="ol-rt">${r.locked ? '<i class="ol-lock" title="あいことば">🔒</i>' : ''}${esc(r.title)}</span>
          <span class="ol-rs">${r.song ? `♪ ${esc(r.song)}` : '曲はまだ'}</span>
          <span class="ol-rm"><span>${esc(r.host)}</span><b>${r.players}/${r.max}</b><em class="${r.playing ? 'play' : ''}">${r.playing ? 'プレイ中' : full ? '満員' : '待機中'}</em></span>
        </button>`;
      })
      .join('');
  }

  private modalHtml() {
    const m = this.modal;
    if (m && typeof m === 'object' && 'who' in m) {
      const o = this.roster?.players.find((p) => p.p === m.who);
      if (!o) return '';
      return `<div class="ol-modal"><div class="ol-mbox olr-pmenu">
        <h3>${esc(o.name)}</h3>
        <button class="olr-b" data-host="${esc(o.p)}">ホストにする</button>
        <button class="olr-b red" data-kick="${esc(o.p)}">退出させる</button>
        <button class="olr-b" data-ol="close">閉じる</button>
      </div></div>`;
    }
    if (m === 'create') {
      return `<div class="ol-modal"><div class="ol-mbox">
        <h3>部屋を作る</h3>
        <label class="ol-field"><span>部屋の名前</span><input id="olTitle" maxlength="24" placeholder="${esc(this.name || 'ななし')} の部屋"></label>
        <label class="ol-field"><span>あいことば</span><input id="olPass" maxlength="16" placeholder="なし" autocomplete="off"></label>
        <div class="ol-mbtn"><button class="ol-btn" data-ol="cancel">やめる</button><button class="ol-btn primary" data-ol="ok">作る</button></div>
      </div></div>`;
    }
    if (m && typeof m === 'object' && 'join' in m) {
      return `<div class="ol-modal"><div class="ol-mbox">
        <h3>${esc(m.join.title)}</h3>
        <label class="ol-field"><span>あいことば</span><input id="olPass" maxlength="16" autocomplete="off"></label>
        <div class="ol-mbtn"><button class="ol-btn" data-ol="cancel">やめる</button><button class="ol-btn primary" data-ol="ok">入る</button></div>
      </div></div>`;
    }
    if (m === 'settings' && this.roster) {
      const s = this.roster.settings;
      const host = this.amHost;
      return `<div class="ol-modal"><div class="ol-mbox ol-set">
        <h3>部屋設定</h3>
        <div class="ol-field"><span>曲を選べる人</span>
          <div class="ol-seg">${(Object.keys(PICK_LABEL) as RoomSettings['pick'][]).map((k) => `<button data-set-pick="${k}" class="${s.pick === k ? 'on' : ''}" ${host ? '' : 'disabled'}>${PICK_LABEL[k]}</button>`).join('')}</div>
        </div>
        <div class="ol-field"><span>1 人の予約</span>
          <div class="ol-step"><button data-set-limit="-1" ${host && s.limit > 1 ? '' : 'disabled'} aria-label="減らす">−</button><b>${s.limit} 曲まで</b><button data-set-limit="1" ${host && s.limit < 5 ? '' : 'disabled'} aria-label="増やす">＋</button></div>
        </div>
        <div class="ol-field"><span>自動スタート</span>
          <div class="ol-seg"><button data-set-auto="1" class="${s.auto ? 'on' : ''}" ${host ? '' : 'disabled'}>ON</button><button data-set-auto="0" class="${s.auto ? '' : 'on'}" ${host ? '' : 'disabled'}>OFF</button></div>
        </div>
        ${s.pick === 'picker' ? `<div class="ol-field"><span>1 曲ごとに交代</span>
          <div class="ol-seg"><button data-set-rotate="1" class="${s.rotate ? 'on' : ''}" ${host || this.roster.picker === this.me ? '' : 'disabled'}>ON</button><button data-set-rotate="0" class="${s.rotate ? '' : 'on'}" ${host || this.roster.picker === this.me ? '' : 'disabled'}>OFF</button></div>
        </div>` : ''}
        <div class="ol-mbtn"><button class="ol-btn primary" data-ol="close">閉じる</button></div>
      </div></div>`;
    }
    if (m === 'standings' && this.roster) return this.standingsHtml();
    if (m === 'results' && this.results) return this.resultsHtml();
    if (m === 'queue' && this.roster) return this.queueHtml();
    return '';
  }

  private renderPlayers() {
    const el = this.body.querySelector('#olPlayers');
    const R = this.roster;
    if (!el || !R) return;
    const max = R.max ?? 4;
    const me = this.me;
    const amHost = this.amHost;
    const songOn = !!R.song;
    const rows = R.players.map((p, i) => {
      const st = p.away ? '接続待ち'
        : p.inGame ? 'プレイ中'
        : !songOn ? '待機中'
        : !p.ready ? '受信中'
        : p.ok ? '準備OK' : '準備中';
      return `<div class="olr-row${p.p === me ? ' me' : ''}"${amHost && p.p !== me ? ` data-ol="pmenu" data-who="${esc(p.p)}"` : ''}>
        ${pnoTag(i, p.p === R.host)}<span class="olr-name">${esc(p.name)}</span><span class="olr-st${p.ok && songOn ? ' ok' : ''}">${st}</span></div>`;
    });
    if (R.players.length < max) rows.push(`<div class="olr-row empty"><span class="olr-no"></span><span class="olr-name">空き ${max - R.players.length}</span></div>`);
    el.innerHTML = rows.join('');
  }

  /** 番号の色（部屋に入った順） */
  private pnoColor(p: string) {
    const i = this.roster?.players.findIndex((x) => x.p === p) ?? -1;
    return i >= 0 ? PNO[i % PNO.length] : '#8a949a';
  }

  /** 難易度ごとの、選んだ人の番号の色 */
  private coursePicks() {
    const out: Record<string, string[]> = {};
    for (const p of this.roster?.players ?? []) if (p.course) (out[p.course] ??= []).push(this.pnoColor(p.p));
    return out;
  }

  /** 右: 曲の札・予約・すぐ始める・準備OK */
  private renderSong() {
    const el = this.body.querySelector('#olSong');
    const R = this.roster;
    if (!el || !R) return;
    const me = this.me;
    const amHost = this.amHost;
    const s = R.song;
    const tr = this.transfer;
    const myP = R.players.find((p) => p.p === me);
    const pickerMode = R.settings.pick === 'picker';
    const isPicker = R.picker === me;
    const wait = R.phase === 'wait';
    const myQ = R.queue.filter((q) => q.by === me).length;
    const canPick = wait && (pickerMode ? isPicker && !s && !R.queue.length : (R.settings.pick !== 'host' || amHost) && myQ < R.settings.limit);
    // 自分の難易度（今の曲にある難易度から）
    const chart = s && this.nextSong?.meta.key === s.key ? this.nextSong.chart : null;
    const mine = chart?.courses.find((c) => c.name === this.myCourse);
    const cd = R.countdown ? Math.max(0, Math.ceil((this.client!.toPerf(R.countdown) - performance.now()) / 1000)) : 0;
    const prog = (t: { label: string; ratio: number } | null, cls = '') => (t ? `<span class="ol-prog${cls}"><span>${esc(t.label)} ${Math.round(t.ratio * 100)}%</span><i style="width:${(t.ratio * 100).toFixed(1)}%"></i></span>` : '');
    let card: string;
    if (s) {
      const [label, color] = mine ? COURSE[mine.name] ?? [mine.name, 'var(--btn)'] : ['', ''];
      const meter = mine ? Array.from({ length: 10 }, (_, k) => `<i class="${k < mine.level ? 'on' : ''}"></i>`).join('') : '';
      card = `<button class="olr-card" data-ol="courses" ${wait && chart ? '' : 'disabled'}>
          <span class="olr-ct"><span class="olr-tt">${esc(s.title)}</span><small>${esc(s.byName)} の予約</small></span>${wait && chart ? '<i class="olr-chev" aria-hidden="true"></i>' : ''}
          ${mine ? `<span class="olr-dr" style="--cc:${color}"><span>${esc(label)}</span><b>★${mine.level}</b><em class="olr-mt">${meter}</em></span>` : ''}
          ${prog(tr)}${prog(this.vtransfer, ' ol-vprog')}</button>`;
    } else if (canPick) {
      card = `<button class="olr-card pick" data-ol="pick">${NOTE}<span>曲をえらぶ</span><i class="olr-chev" aria-hidden="true"></i></button>`;
    } else {
      const pickerName = R.players.find((p) => p.p === R.picker)?.name ?? '';
      card = `<div class="olr-card wait">${NOTE}<span>${pickerMode && wait ? `${esc(pickerName)} が選曲中` : wait ? '予約がありません' : 'プレイ中'}</span></div>`;
    }
    // 予約（窓で一覧）・ランダム・取り消す・飛ばす・もう一回・すぐ始める
    const subs: string[] = [];
    if (!pickerMode) subs.push(`<button class="olr-b" data-ol="queue">予約<span class="olr-badge">${R.queue.length}</span></button>`);
    if (wait) {
      if (pickerMode && !s && (isPicker || amHost)) subs.push('<button class="olr-b" data-ol="randpick">ランダム</button>');
      if (pickerMode && s && s.by === me) subs.push('<button class="olr-b" data-ol="cancelsong">取り消す</button>');
      else if (pickerMode && s && amHost) subs.push('<button class="olr-b" data-ol="skip">この曲を飛ばす</button>');
      if (!s && R.last && (amHost || R.last.by === me)) subs.push('<button class="olr-b" data-ol="again">もう一回</button>');
      if (s && amHost && !cd) subs.push(`<button class="olr-b" data-ol="start" ${R.players.every((p) => p.ready || p.away) ? '' : 'disabled'}>すぐ始める</button>`);
    }
    const go = this.waiting ? '<p class="olr-wait">ほかの人が終わるのを待っています…</p>'
      : !wait ? (this.song ? '<button class="ol-btn primary big olr-go" data-ol="watch">観戦する</button>' : '<p class="olr-wait">プレイ中です</p>')
      : cd ? `<p class="ol-cd">あと <b>${cd}</b></p><button class="ol-btn big olr-go" data-ol="ok">準備OKを取り消す</button>`
      : `<button class="ol-btn ${myP?.ok ? '' : 'primary'} big olr-go" data-ol="ok" ${this.song ? '' : 'disabled'}>${myP?.ok ? '準備OKを取り消す' : '準備OK'}</button>`;
    el.innerHTML = `${card}<div class="olr-subs">${subs.join('')}</div>${go}`;
    // カウントダウン中は描き直す
    clearInterval(this.cdTimer);
    if (cd) this.cdTimer = window.setInterval(() => { if (this.view === 'room' && !this.playingNow) this.renderSong(); }, 250);
  }

  /** 予約の窓（一覧・飛ばす・曲を予約） */
  private queueHtml() {
    const R = this.roster!;
    const me = this.me;
    const amHost = this.amHost;
    const myQ = R.queue.filter((q) => q.by === me).length;
    const canReserve = R.phase === 'wait' && (R.settings.pick !== 'host' || amHost) && myQ < R.settings.limit;
    const q = R.queue
      .map((x, i) => `<div class="ol-q${x.by === me ? ' me' : ''}"><i>${i + 1}</i><span class="ol-qt"><b>${esc(x.title)}</b><small>${esc(x.byName)}</small></span>${courseChip(x.course, x.level)}
        ${amHost ? `<button class="ol-qb" data-move="${x.qid}" data-d="-1" ${i ? '' : 'disabled'} aria-label="上へ">↑</button><button class="ol-qb" data-move="${x.qid}" data-d="1" ${i < R.queue.length - 1 ? '' : 'disabled'} aria-label="下へ">↓</button>` : ''}
        ${amHost || x.by === me ? `<button class="ol-qb" data-unq="${x.qid}" aria-label="予約を取り消す">×</button>` : ''}</div>`)
      .join('');
    return `<div class="ol-modal"><div class="ol-mbox ol-qbox">
      <h3>予約</h3>
      <div class="ol-queue">${q || '<p class="ol-empty">予約がありません</p>'}</div>
      <div class="ol-mbtn">${amHost && R.song && R.phase === 'wait' ? '<button class="ol-btn" data-ol="skip">この曲を飛ばす</button>' : ''}<button class="ol-btn" data-ol="close">閉じる</button>${canReserve ? '<button class="ol-btn primary" data-ol="pick">＋ 曲を予約</button>' : ''}</div>
    </div></div>`;
  }

  private standingsHtml() {
    const R = this.roster!;
    const rk = ranks(R.standings.map((s) => s.total));
    const rows = R.standings.map((s, i) => `<tr><td class="rk">${rk[i]}</td><td class="nm">${esc(s.name)}</td><td class="sc">${s.total.toLocaleString()}</td><td>${s.wins}</td><td>${s.plays}</td></tr>`).join('');
    const hist = this.history.map((h) => `<details class="ol-hist"><summary><b>${esc(h.title)}</b>${courseChip(h.course, h.level)}<small>${esc(h.list[0]?.name ?? '')}</small></summary>
      <table>${h.list.map((r, i, a) => `<tr><td class="rk">${ranks(a.map((x) => x.score))[i]}</td><td class="nm">${esc(r.name)}</td><td>${courseChip(r.course)}</td><td class="sc">${r.score.toLocaleString()}</td></tr>`).join('')}</table></details>`).join('');
    return `<div class="ol-modal"><div class="ol-mbox ol-res">
      <h3>この部屋の成績</h3>
      <table><thead><tr><th></th><th>名前</th><th>合計スコア</th><th>1位</th><th>曲数</th></tr></thead><tbody>${rows || '<tr><td colspan="5">まだありません</td></tr>'}</tbody></table>
      ${hist ? `<h3>遊んだ曲</h3>${hist}` : ''}
      <div class="ol-mbtn"><button class="ol-btn primary" data-ol="close">閉じる</button></div>
    </div></div>`;
  }

  private resultsHtml() {
    const me = this.me;
    const R = this.roster;
    const again = R && R.phase === 'wait' && R.last && (this.amHost || R.last.by === me);
    const list = this.results ?? [];
    const rk = ranks(list.map((r) => r.score));
    const rows = list
      .map((r, i) => {
        const n = R?.players.findIndex((x) => x.p === r.p) ?? -1;
        return `<div class="olr-res-row${r.p === me ? ' me' : ''}"><b class="rk">${rk[i]}</b>${pnoTag(n, !!R && r.p === R.host)}<span class="nm">${esc(r.name)}</span><span class="cs">${esc(COURSE[r.course]?.[0] ?? r.course)}</span><b class="sc">${r.score.toLocaleString()}</b><span class="ac">${accuracy(r)}</span></div>`;
      })
      .join('');
    return `<div class="ol-modal"><div class="ol-mbox ol-res olr-res">
      <h3>${esc(R?.last?.title ?? '結果')}</h3>
      <div class="olr-res-list">${rows || '<p class="ol-empty">記録がありません</p>'}</div>
      <div class="ol-mbtn"><button class="ol-btn" data-ol="standings">成績</button>${again ? '<button class="ol-btn" data-ol="again">もう一回</button>' : ''}<button class="ol-btn primary" data-ol="close">OK</button></div>
    </div></div>`;
  }

  // ---------- 操作 ----------

  private async onClick(e: Event) {
    const t = e.target as HTMLElement;
    const b = t.closest<HTMLElement>('[data-ol],[data-join],[data-kick],[data-host],[data-move],[data-unq],[data-set-pick],[data-set-limit],[data-set-auto],[data-set-rotate]');
    if (!b) return;
    const a = b.dataset.ol;
    const c = this.client;
    if (a === 'back') return this.back();
    if (a === 'refresh') return void this.refresh();
    if (a === 'create') {
      if (!this.ensureName()) return;
      this.modal = 'create';
      this.render();
      this.body.querySelector<HTMLInputElement>('#olTitle')?.focus();
      return;
    }
    if (a === 'cancel' || a === 'close') {
      this.modal = '';
      if (this.view === 'room') this.renderModal();
      else this.render();
      return;
    }
    if (a === 'ok' && this.view === 'lobby') {
      const pass = this.body.querySelector<HTMLInputElement>('#olPass')?.value.trim() ?? '';
      if (this.modal === 'create') {
        const title = this.body.querySelector<HTMLInputElement>('#olTitle')?.value.trim() ?? '';
        this.modal = '';
        await this.enter(await newRoomId().catch(() => ''), { create: true, title, pass });
      } else if (this.modal && typeof this.modal === 'object' && 'join' in this.modal) {
        const id = this.modal.join.id;
        this.modal = '';
        await this.enter(id, { pass });
      }
      return;
    }
    if (b.dataset.join) {
      if (!this.ensureName()) return;
      const r = this.rooms.find((x) => x.id === b.dataset.join);
      if (!r) return;
      if (r.players >= r.max) { this.host.toast('満員です'); return; }
      if (r.locked) { this.modal = { join: r }; this.render(); this.body.querySelector<HTMLInputElement>('#olPass')?.focus(); return; }
      await this.enter(r.id, {});
      return;
    }
    if (!c || !this.roster) return;
    if (a === 'showid') { this.showId = !this.showId; this.renderSub(); return; }
    if (a === 'copyid') {
      try { await navigator.clipboard.writeText(c.room.id); this.host.toast('コピーしました'); } catch { this.host.toast(c.room.id); }
      return;
    }
    if (a === 'pmenu') { this.modal = { who: b.dataset.who! }; this.renderModal(); return; }
    if (a === 'randpick') { c.send({ t: 'randPick' }); return; }
    if (a === 'cancelsong') { c.send({ t: 'cancel' }); return; }
    if (b.dataset.kick) {
      const name = this.roster.players.find((p) => p.p === b.dataset.kick)?.name ?? '';
      if (confirm(`${name} を部屋から退出させますか？`)) c.send({ t: 'kick', p: b.dataset.kick });
      this.modal = '';
      this.renderModal();
      return;
    }
    if (b.dataset.host) {
      const name = this.roster.players.find((p) => p.p === b.dataset.host)?.name ?? '';
      if (confirm(`${name} を部屋主にしますか？`)) c.send({ t: 'host', p: b.dataset.host });
      this.modal = '';
      this.renderModal();
      return;
    }
    if (b.dataset.move) { c.send({ t: 'move', qid: b.dataset.move, d: Number(b.dataset.d) }); return; }
    if (b.dataset.unq) { c.send({ t: 'unreserve', qid: b.dataset.unq }); return; }
    if (b.dataset.setPick) { c.send({ t: 'settings', s: { pick: b.dataset.setPick } }); return; }
    if (b.dataset.setLimit) { c.send({ t: 'settings', s: { limit: this.roster.settings.limit + Number(b.dataset.setLimit) } }); return; }
    if (b.dataset.setAuto) { c.send({ t: 'settings', s: { auto: b.dataset.setAuto === '1' } }); return; }
    if (b.dataset.setRotate) { c.send({ t: 'settings', s: { rotate: b.dataset.setRotate === '1' } }); return; }
    if (a === 'pick') { this.modal = ''; this.renderModal(); this.openPick(); return; }
    if (a === 'queue') { this.modal = 'queue'; this.renderModal(); return; }
    if (a === 'courses') { await this.openCourses(); return; }
    if (a === 'settings') { this.modal = 'settings'; this.renderModal(); return; }
    if (a === 'standings') { this.modal = 'standings'; this.renderModal(); return; }
    if (a === 'ok' || a === 'start') {
      // タップしたときに音を出せる状態にしておく（iPhone はタップの中でないと音を出し直せない。始まりが遅れないように）
      void this.host.audio.resume().catch(() => {});
    }
    if (a === 'ok') {
      const mine = this.roster.players.find((p) => p.p === this.me);
      c.send({ t: 'ok', on: !mine?.ok });
      return;
    }
    if (a === 'start') { c.send({ t: 'start' }); return; }
    if (a === 'skip') {
      if (confirm('この曲を飛ばしますか？')) c.send({ t: 'skip' });
      if (this.modal === 'queue') { this.modal = ''; this.renderModal(); }
      return;
    }
    if (a === 'again') { c.send({ t: 'again' }); this.modal = ''; this.renderModal(); return; }
    if (a === 'watch') { c.send({ t: 'watch' }); return; }
  }

  private ensureName() {
    const v = this.body.querySelector<HTMLInputElement>('#olName')?.value.trim().slice(0, 12) ?? this.name;
    if (!v) {
      this.host.toast('名前を入れてください');
      this.body.querySelector<HTMLInputElement>('#olName')?.focus();
      return false;
    }
    this.name = v;
    return true;
  }

  private back() {
    if (this.view === 'room') {
      if (!confirm('部屋から出ますか？')) return;
      this.leaveRoom();
      return;
    }
    clearInterval(this.poll);
    this.hide();
    this.host.closed();
  }

  private leaveRoom(msg?: string) {
    this.client?.close();
    this.client = null;
    this.roster = null;
    this.song = null;
    this.nextSong = null;
    this.transfer = null;
    this.closePick();
    this.host.closeCourses();
    this.results = null;
    this.history = [];
    this.waiting = false;
    this.chatLog = [];
    this.modal = '';
    this.reconnecting = false;
    this.vtransfer = null;
    this.video = null;
    this.opponents.clear();
    this.host.play.setVideo(null);
    clearInterval(this.cdTimer);
    this.view = 'lobby';
    if (this.playingNow) {
      this.playingNow = false;
      this.host.play.quitOnline();
    }
    if (msg) this.host.toast(msg);
    this.open();
    void this.refresh();
  }

  /** 部屋に入る（作る） */
  private async enter(id: string, q: { create?: boolean; title?: string; pass?: string }) {
    if (!id) { this.host.toast('サーバーにつながりません'); return; }
    let c = new OnlineClient();
    this.bind(c);
    try {
      // 作るとき: 部屋の番号がたまたまほかの部屋と同じなら、番号を取り直す
      for (let n = 0; ; n++) {
        try {
          await c.connect(id, { name: this.name, ...q });
          break;
        } catch (err) {
          if (!q.create || n >= 3 || (err as Error).message !== '同じ部屋がすでにあります') throw err;
          id = await newRoomId();
          c = new OnlineClient();
          this.bind(c);
        }
      }
    } catch (err) {
      this.host.toast((err as Error).message || '入れませんでした');
      this.render();
      void this.refresh();
      return;
    }
    this.client = c;
    this.view = 'room';
    this.song = null;
    this.results = null;
    this.modal = '';
    this.render();
  }

  private bind(c: OnlineClient) {
    c.on = {
      roster: (r) => {
        const prevKey = this.roster?.song?.key;
        this.roster = r;
        if (!r.song) { this.song = null; this.transfer = null; this.vtransfer = null; }
        if (r.song?.key !== prevKey || r.phase !== 'wait') this.host.closeCourses();
        else this.host.setCoursePicks(this.coursePicks());
        // プレイ中に抜けた人
        for (const [p, o] of this.opponents) if (!r.players.some((x) => x.p === p) && !o.status) o.status = 'lost';
        if (this.view !== 'room' || this.playingNow) return;
        if (this.body.querySelector('#olPlayers')) {
          this.renderPlayers();
          this.renderSong();
          if (this.modal === 'settings' || this.modal === 'standings' || this.modal === 'results') this.renderModal();
        } else this.render();
      },
      next: (meta, by) => void this.prepare(meta, by),
      upload: (key, lib) => void this.upload(key, lib),
      songProgress: (ratio) => {
        if (!this.transfer) return;
        this.transfer.ratio = ratio;
        this.paintProgress();
      },
      songReady: (meta, bytes) => void this.received(meta, bytes),
      vupload: (key, lib) => void this.vupload(key, lib),
      videoProgress: (ratio) => {
        if (!this.vtransfer) return;
        this.vtransfer.ratio = ratio;
        this.paintVProgress();
      },
      videoReady: (meta, bytes) => {
        const ab = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? (bytes.buffer as ArrayBuffer) : (bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
        this.vtransfer = null;
        void putCachedVideo(meta.vhash, ab);
        this.setVideo(meta, ab);
        if (this.view === 'room' && !this.playingNow) this.renderSong();
      },
      start: (zero, key, players) => void this.startGame(zero, key, players),
      watch: (zero, key, players) => void this.startGame(zero, key, players, true),
      state: (s) => {
        const o = this.opponents.get(s.p);
        if (!o) return;
        o.score = Number(s.s) || 0;
        o.combo = Number(s.c) || 0;
        o.gauge = Number(s.g) || 0;
        // 判定・入力は、その時刻になったら画面に出す（相手のレーンは自分と同じ時刻で描き、届いたものから当てる）
        const q = (o.queue ??= []);
        for (const e of s.j) {
          const [i, j, tms] = e as [number, number, number?];
          if (!(i >= 0 && i < o.marks.length) || j < 0 || j > 2) continue;
          q.push({ i, j, t: typeof tms === 'number' ? tms / 1000 : undefined });
        }
        if (Array.isArray(s.h)) {
          const taps = (o.taps ??= []);
          for (const [tms, k] of s.h) if (Number.isFinite(tms) && k >= 0 && k <= 3) taps.push({ t: tms / 1000, k });
          if (taps.length > 48) taps.splice(0, taps.length - 48);
        }
      },
      fin: (p) => { const o = this.opponents.get(p); if (o) o.status = 'fin'; },
      quit: (p) => { const o = this.opponents.get(p); if (o) o.status = 'quit'; },
      results: (list, history) => {
        this.results = list;
        this.history = history;
        this.waiting = false;
        this.modal = 'results';
        if (!this.playingNow && this.view === 'room') this.render();
      },
      history: (list) => { this.history = list; },
      chat: (m) => {
        this.chatLog.push(m);
        if (this.chatLog.length > 100) this.chatLog.shift();
        // プレイ中は画面の上に小さく出す
        if (this.playingNow && m.p !== c.me) this.host.toast(`${m.name}: ${m.x}`);
        if (this.view === 'room') this.renderLog();
      },
      chatlog: (list) => {
        this.chatLog = list.slice(-100);
        if (this.view === 'room') this.renderLog();
      },
      reconnect: (st) => {
        this.reconnecting = st === 'trying';
        if (st === 'ok') this.host.toast('つなぎ直しました');
        if (this.view === 'room') this.renderSub();
      },
      error: (msg) => this.host.toast(msg),
      closed: (reason) => {
        if (this.client !== c) return;
        this.leaveRoom(reason);
      },
    };
  }

  private paintProgress() {
    const tr = this.transfer;
    if (!tr || this.view !== 'room' || this.playingNow) return;
    const el = this.body.querySelector<HTMLElement>('.ol-prog');
    if (el) {
      el.querySelector('span')!.textContent = `${tr.label} ${Math.round(tr.ratio * 100)}%`;
      el.querySelector<HTMLElement>('i')!.style.width = `${(tr.ratio * 100).toFixed(1)}%`;
    } else this.renderSong();
  }

  /** 曲を予約する: ふだんの曲えらびに移る（決めたら予約して部屋へ戻る） */
  private openPick() {
    const R = this.roster;
    const c = this.client;
    if (!R || !c || this.inPick) return;
    this.inPick = true;
    this.host.closeCourses();
    this.hide();
    this.host.pickSong({
      title: c.room.title,
      players: R.players.map((p, i) => ({ color: PNO[i % PNO.length], host: p.p === R.host })),
      done: (id, course) => {
        this.closePick();
        void this.reserve(id, course);
      },
      cancel: () => this.closePick(false),
    });
  }

  /** 曲えらびから部屋に戻る（notify: 曲えらびも閉じる） */
  private closePick(notify = true) {
    if (!this.inPick) return;
    this.inPick = false;
    if (notify) this.host.endPick();
    if (this.client) {
      this.root.classList.remove('hidden');
      if (this.view === 'room' && !this.playingNow) this.render();
    }
  }

  /** 今の曲の難易度をえらぶ（ふだんの「むずかしさをえらぶ」を部屋の上に出す） */
  private async openCourses() {
    const R = this.roster;
    const ns = this.nextSong;
    const s = R?.song;
    if (!R || !s || !ns || ns.meta.key !== s.key || R.phase !== 'wait') return;
    // 一覧に同じ曲があれば、ジャケット・自己ベストを出す（予約した人の端末、または同じ曲名の曲が 1 つだけ）
    const songs = await listSongs().catch(() => [] as SongEntry[]);
    let lib = songs.find((x) => x.id === ns.meta.lib);
    if (!lib) {
      const same = songs.filter((x) => x.title === ns.meta.title && (x.subtitle ?? '') === ns.meta.subtitle);
      if (same.length === 1) lib = same[0];
    }
    const entry = entryOf(lib?.id ?? '', ns.chart, lib ?? {}, lib?.length ?? 0);
    if (this.roster?.song?.key !== s.key) return;
    this.host.openCourses(entry, {
      course: this.myCourse,
      picks: this.coursePicks(),
      parent: this.root,
      decide: (course) => {
        this.myCourse = course;
        this.client?.send({ t: 'course', c: course });
        this.renderSong();
      },
    });
  }

  /** 曲を予約する（譜面は TJA にして送る。音源は、ほかの人が持っていないときだけ後で送る） */
  private async reserve(id: string, courseName: string) {
    const c = this.client;
    if (!c) return;
    const data = await loadSongData(id);
    if (!data?.chart) { this.host.toast('譜面を読み込めませんでした'); return; }
    const a = await loadSongAudio(id);
    const tja = writeTJA(data.chart);
    const chart = parseTJA(tja);
    const course = chart.courses.find((x) => x.name === courseName);
    if (!course) { this.host.toast('その難易度がありません'); return; }
    c.send({
      t: 'reserve',
      meta: {
        title: chart.title || '（無題）',
        subtitle: chart.subtitle ?? '',
        course: courseName,
        level: course.level,
        tja,
        size: a?.data.byteLength ?? 0,
        audioName: a?.name ?? '',
        hash: a ? await audioHash(a.data) : '',
        lib: id,
        ...(await this.videoMeta(id)),
      },
    });
    if (this.roster?.settings.pick !== 'picker') this.host.toast(`「${chart.title || '（無題）'}」を予約しました`);
  }

  /** 予約する曲の背景の動画の情報（動画が無ければ空） */
  private async videoMeta(id: string) {
    const v = await loadSongVideo(id).catch(() => null);
    if (!v) return { vname: '', vsize: 0, vhash: '', voff: 0, vfromAudio: false };
    const e = (await listSongs()).find((x) => x.id === id);
    return { vname: v.name, vsize: v.fromAudio ? 0 : v.data.byteLength, vhash: v.fromAudio ? '' : await audioHash(v.data), voff: e?.videoOffset ?? 0, vfromAudio: v.fromAudio };
  }

  /** 背景の動画を決める（プレイで流す） */
  private setVideo(meta: SongMeta, data: ArrayBuffer) {
    if (this.nextSong?.meta.key !== meta.key) return;
    this.video = { key: meta.key, data, name: meta.vname, off: meta.voff };
    if (!this.playingNow) this.applyVideo();
  }

  /** 今の曲の動画をプレイ画面に渡す（無ければ外す） */
  private applyVideo() {
    const v = this.video && this.video.key === this.song?.meta.key ? this.video : null;
    const type = v && /\.mov$/i.test(v.name) ? 'video/quicktime' : 'video/mp4';
    this.host.play.setVideo(v ? new Blob([v.data], { type }) : null, v?.off ?? 0);
  }

  /** 背景の動画: 持っていればそれを、なければ（流す設定なら）受け取る。音源と同じファイルなら音源を使う */
  private async prepareVideo(meta: SongMeta, by: string, audio: ArrayBuffer | null) {
    const c = this.client;
    if (!c || !meta.vname) return;
    if (meta.vfromAudio) {
      if (audio) this.setVideo(meta, audio);
      return;
    }
    if (!meta.vsize) return;
    let v: ArrayBuffer | null = null;
    if (by === c.me) v = (await loadSongVideo(meta.lib).catch(() => null))?.data ?? null;
    if (!v) v = await getCachedVideo(meta.vhash);
    if (v) { this.setVideo(meta, v); return; }
    // 動画を流さない設定なら受け取らない（通信を節約）
    if (!this.host.videoOn()) return;
    this.vtransfer = { label: '動画を受け取っています', ratio: 0 };
    c.vneed(meta);
    if (this.view === 'room' && !this.playingNow) this.renderSong();
  }

  /** 予約した人: 今の曲の背景の動画を送る */
  private async vupload(key: string, lib: string) {
    const c = this.client;
    if (!c) return;
    const v = await loadSongVideo(lib).catch(() => null);
    if (!v || v.fromAudio) return;
    this.vtransfer = { label: '動画を送っています', ratio: 0 };
    this.paintVProgress();
    try {
      await c.sendAudio(key, v.data, (r) => {
        if (!this.vtransfer) return;
        this.vtransfer.ratio = r;
        this.paintVProgress();
      }, 'vend');
    } catch (err) {
      this.host.toast((err as Error).message);
    }
    this.vtransfer = null;
    if (this.view === 'room' && !this.playingNow) this.renderSong();
  }

  private paintVProgress() {
    const tr = this.vtransfer;
    if (!tr || this.view !== 'room' || this.playingNow) return;
    const el = this.body.querySelector<HTMLElement>('.ol-vprog');
    if (el) {
      el.querySelector('span')!.textContent = `${tr.label} ${Math.round(tr.ratio * 100)}%`;
      el.querySelector<HTMLElement>('i')!.style.width = `${(tr.ratio * 100).toFixed(1)}%`;
    } else this.renderSong();
  }

  /** 次の曲が決まった: 音源を持っていればすぐ読み込み、なければ受け取る */
  private async prepare(meta: SongMeta, by: string) {
    const c = this.client;
    if (!c) return;
    let chart: EChart;
    try {
      chart = parseTJA(meta.tja);
    } catch {
      this.host.toast('譜面を読み込めませんでした');
      return;
    }
    this.nextSong = { meta, chart, by };
    // プレイ中は、終わってから準備する（遊んでいる曲の音源を差し替えないように）
    if (this.playingNow) return;
    this.song = null;
    this.transfer = null;
    this.vtransfer = null;
    this.video = null;
    this.host.play.setVideo(null);
    // 難易度: 前と同じ難易度があればそれ、なければ予約した人の難易度
    if (!chart.courses.some((x) => x.name === this.myCourse)) this.myCourse = meta.course;
    if (this.myCourse !== meta.course) c.send({ t: 'course', c: this.myCourse });
    let audio: ArrayBuffer | null = null;
    if (meta.size > 0) {
      if (by === c.me) audio = (await loadSongAudio(meta.lib))?.data.slice(0) ?? null;
      if (!audio) audio = await getCachedAudio(meta.hash);
      if (!audio) {
        this.transfer = { label: '曲を受け取っています', ratio: 0 };
        c.need(meta);
        // 音源と別の動画は、音源のあとに受け取る（サーバーは音源を送り終えてから流す）
        if (!meta.vfromAudio) void this.prepareVideo(meta, by, null);
        if (this.view === 'room') this.renderSong();
        return;
      }
    }
    await this.load(meta, chart, audio);
    void this.prepareVideo(meta, by, audio);
  }

  /** 音源を全部受け取った */
  private async received(meta: SongMeta, bytes: Uint8Array) {
    const ab = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? (bytes.buffer as ArrayBuffer) : (bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
    void putCachedAudio(meta.hash, ab.slice(0));
    const chart = this.nextSong?.meta.key === meta.key ? this.nextSong.chart : parseTJA(meta.tja);
    await this.load(meta, chart, ab);
    // 動画が音源と同じファイルなら、受け取った音源を動画にも使う
    if (meta.vfromAudio) this.setVideo(meta, ab);
  }

  /** 今の曲を読み込んで、遊べる状態にする */
  private async load(meta: SongMeta, chart: EChart, audio: ArrayBuffer | null) {
    const c = this.client;
    if (!c || this.nextSong?.meta.key !== meta.key) return;
    this.transfer = null;
    try {
      await this.host.audio.loadMusic(audio);
      this.song = { meta, chart };
      this.applyVideo();
      c.send({ t: 'have', key: meta.key });
    } catch {
      this.host.toast('届いた曲を読み込めませんでした');
      this.song = null;
    }
    if (this.view === 'room' && !this.playingNow) this.renderSong();
  }

  /** 予約した人: 今の曲の音源を送る */
  private async upload(key: string, lib: string) {
    const c = this.client;
    if (!c) return;
    const a = await loadSongAudio(lib);
    if (!a) { this.host.toast('音源を読み込めませんでした'); return; }
    this.transfer = { label: '曲を送っています', ratio: 0 };
    this.paintProgress();
    try {
      await c.sendAudio(key, a.data, (r) => {
        if (!this.transfer) return;
        this.transfer.ratio = r;
        this.paintProgress();
      });
    } catch (err) {
      this.host.toast((err as Error).message);
    }
    this.transfer = null;
    if (this.view === 'room' && !this.playingNow) this.renderSong();
  }

  /** オンラインで遊んだ記録を、自分の曲の一覧の同じ曲に残す（予約した人は選んだ曲、ほかの人は同じ曲名の曲があれば） */
  private async record(meta: SongMeta, course: string, score: number, crown: Crown) {
    try {
      const songs = await listSongs();
      let s = songs.find((x) => x.id === meta.lib && x.courses.some((c) => c.name === course));
      if (!s) {
        const same = songs.filter((x) => x.title === meta.title && (x.subtitle ?? '') === meta.subtitle && x.courses.some((c) => c.name === course));
        if (same.length === 1) s = same[0];
      }
      if (s) saveBest(s.id, course, score, crown);
    } catch { /* 残せない */ }
  }

  /** 全員同時にスタート（相手がほかの難易度なら、その難易度のレーンを出す） */
  private async startGame(zero: number, key: string, players: (Partial<WatchPlayer> & { p: string; name: string; course?: string })[], spectate = false) {
    const c = this.client;
    if (!c || !this.song || this.song.meta.key !== key) {
      this.host.toast(spectate ? '曲を受け取ってから観戦できます' : '曲が届いていないので、今回は見学です');
      // 遊べないことをサーバーに伝える（ほかの人がいつまでも待たないように）
      if (!spectate) c?.send({ t: 'quit' });
      return;
    }
    // 曲えらび・難易度えらびを開いていたら閉じる
    this.closePick();
    this.host.closeCourses();
    const { meta, chart } = this.song;
    const courseOf = (name?: string) => chart.courses.find((x) => x.name === name) ?? chart.courses.find((x) => x.name === meta.course) ?? chart.courses[0];
    const ec = courseOf(spectate ? meta.course : this.myCourse);
    const course = toPlayable(chart, ec);
    this.results = null;
    this.waiting = false;
    this.modal = '';
    this.opponents.clear();
    const opps: Opponent[] = [];
    for (const p of players) {
      if (p.p === c.me) continue;
      const pe = courseOf(p.course);
      let lane: Opponent['lane'];
      if (pe !== ec) {
        const pc = toPlayable(chart, pe);
        lane = { game: new Game(pc.notes, { name: pc.name, level: pc.level }), course: pc, vis: [], bars: [] };
      }
      const n = lane ? lane.course.notes.length : course.notes.length;
      const o: Opponent = { id: p.p, name: p.name, score: p.s ?? 0, combo: p.c ?? 0, gauge: p.g ?? 0, good: 0, ok: 0, bad: 0, marks: new Uint8Array(n), fx: null, status: p.status ?? '', lane, course: pe.name };
      // 観戦: ここまでの判定を入れておく
      for (const [i, j] of p.j ?? []) {
        if (!(i >= 0 && i < o.marks.length) || j < 0 || j > 2 || o.marks[i]) continue;
        o.marks[i] = j + 1;
        if (j === 0) o.good++;
        else if (j === 1) o.ok++;
        else o.bad++;
      }
      this.opponents.set(p.p, o);
      opps.push(o);
    }
    if (spectate && !opps.length) { this.host.toast('観戦できる人がいません'); return; }
    this.playingNow = true;
    // 最後に時計を測ってから時間がたっていれば、始まる前に測り直す（始まるまで 4.5 秒あるので、その中で）
    await c.resync();
    if (this.client !== c) return;
    clearInterval(this.cdTimer);
    this.hide();
    try {
      await this.host.play.startOnline(course, { title: meta.title, course: ec.name, level: ec.level }, c.toPerf(zero), {
        send: (m) => { if (!spectate) c.send(m); },
        opponents: opps,
        spectate,
        onFinish: (stats) => {
          this.playingNow = false;
          if (!spectate) {
            const { crown, ...r } = stats;
            c.send({ t: 'fin', r });
            if (crown) void this.record(meta, ec.name, r.score, crown);
          }
          this.waiting = !this.results && (!spectate || this.roster?.phase === 'play');
          if (this.results) this.modal = 'results';
          this.open();
          this.afterPlay(meta.key);
        },
        onQuit: () => {
          this.playingNow = false;
          if (!spectate) c.send({ t: 'quit' });
          this.waiting = false;
          this.open();
          this.afterPlay(meta.key);
        },
      });
    } catch (err) {
      // 始められなかった: プレイ画面を閉じて部屋に戻る
      console.error(err);
      this.host.toast(`始められませんでした: ${(err as Error)?.message ?? err}`);
      if (this.playingNow) {
        this.playingNow = false;
        this.host.play.quitOnline();
      }
      this.open();
    }
  }

  /** プレイが終わった: そのあいだに決まった次の曲の準備をする */
  private afterPlay(playedKey: string) {
    const n = this.nextSong;
    if (n && n.meta.key !== playedKey && !this.song) void this.prepare(n.meta, n.by);
  }
}
