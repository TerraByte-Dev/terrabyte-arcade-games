/**
 * Platform Byte Racing — unified HOME screen (owner feedback #7, #8, #9).
 *
 * One Platform-Racing-2-style hub that replaces the old separate front menu +
 * multiplayer lobby. Layout:
 *   LEFT  — your byte (preview + name), a cosmetic rank, colour swatches, and the
 *           215-pt build sliders (the single shared stat control).
 *   TOP   — two tabs: "Solo time-attack" and "Race Friends".
 *   GRID  — a card per map. Each card shows the medal target times, YOUR best
 *           (time + medal + the build you used) and a live FRIENDS leaderboard.
 *           Solo tab → a ▶ RUN button; Race tab → the 1-4 slot lineup (join /
 *           ready / leave) lifted from the old lobby.
 *   BOTTOM— Level Editor + Options.
 *
 * Renders purely from its callbacks + NetClient state; main.ts owns the actual
 * race/editor launch, the shared `stats` object, the durable best store, and the
 * friends board. (Esc = the Wii overlay; M = the in-race menu — both in main.ts.)
 */

import type { NetClient } from "./net";
import type { Level, Stats } from "./sim";
import { MEDAL_META, type Medal } from "./ghost";
import { mapKey } from "./mapkey";
import { LOOK_COLORS, UNLOCK_COLORS, MAX_PLAYERS } from "../shared/protocol";

export interface SoloTrack {
  name: string;
  gauntlet: boolean; // tag so hazard tracks read as a distinct "Gauntlet" feed
  author: string; // shown as "by <author>" on the card
  make: () => Level;
}
export interface MapOption {
  name: string;
  ascii: string[];
}
type Medals = { author: number; gold: number; silver: number };

/** Your durable best on a map (time in seconds + the build that set it). */
export interface MineRec {
  time: number;
  medal: Medal;
  stats: Stats;
}
/** A friend's best on a map (from the live in-memory board). */
export interface FriendRec {
  name: string;
  color: string;
  time: number;
  stats: Stats;
  you?: boolean;
}

export interface HomeCallbacks {
  onEditor: () => void;
  onOptions: () => void;
  onLook: (name: string, color: string) => void;
  listSolo: () => SoloTrack[];
  getMine: (key: string) => MineRec | null;
  getFriends: (key: string) => FriendRec[];
  getProgress: () => { level: number; into: number; need: number; max: boolean };
  statsEl: HTMLElement;
}

const PER_PAGE = 6; // fixed 2 rows × 3 cols, never scrolls; extra maps paginate

export class Home {
  private net: NetClient;
  private cb: HomeCallbacks;
  private ui: HTMLElement;
  private name: string;
  private color: string;
  private page = 0; // current page of the race grid

  private previewEl!: HTMLElement;
  private nameInput!: HTMLInputElement;
  private swatchEl!: HTMLElement;
  private levelEl!: HTMLElement;
  private connEl!: HTMLElement;
  private gridEl!: HTMLElement;
  private pagerEl!: HTMLElement;
  private medalsByName = new Map<string, Medals | null>();

  constructor(hud: HTMLElement, net: NetClient, cb: HomeCallbacks, init: { name: string; color: string }) {
    this.net = net;
    this.cb = cb;
    this.name = init.name;
    this.color = init.color;
    this.ui = document.createElement("div");
    this.ui.id = "home-ui";
    this.build();
    hud.append(this.ui);
  }

  show(): void {
    document.body.classList.add("homing");
    this.refresh();
  }
  hide(): void {
    document.body.classList.remove("homing");
  }
  private setPage(p: number): void {
    const pages = Math.max(1, Math.ceil(this.net.rooms.length / PER_PAGE));
    this.page = Math.max(0, Math.min(p, pages - 1));
    this.renderGrid();
  }

  /** main pushes the adopted hub name / a swatch change back in. */
  setLook(name: string, color: string): void {
    this.name = name;
    this.color = color;
    if (document.body.classList.contains("homing")) this.refresh();
  }

  private pushLook(): void {
    this.cb.onLook(this.name, this.color);
  }

  private build(): void {
    // ---- left: identity + build ----
    const left = document.createElement("div");
    left.className = "panel home-left";
    left.innerHTML =
      `<div class="home-title">PLATFORM<br><span>BYTE RACING</span></div>` +
      `<div class="home-tag">build your byte · pick a map · race your friends (or solo the record)</div>`;

    const youHead = document.createElement("div");
    youHead.className = "home-sub";
    youHead.textContent = "Your Byte";
    left.append(youHead);

    const idRow = document.createElement("div");
    idRow.className = "you-row";
    this.previewEl = document.createElement("div");
    this.previewEl.className = "you-byte";
    this.nameInput = document.createElement("input");
    this.nameInput.className = "lobby-name";
    this.nameInput.maxLength = 14;
    this.nameInput.placeholder = "your name";
    this.nameInput.value = this.name;
    this.nameInput.addEventListener("input", () => {
      this.name = this.nameInput.value;
      this.pushLook();
    });
    idRow.append(this.previewEl, this.nameInput);
    left.append(idRow);

    this.levelEl = document.createElement("div");
    this.levelEl.className = "level-badge";
    left.append(this.levelEl);

    this.swatchEl = document.createElement("div");
    this.swatchEl.className = "swatches";
    // base colours (always) + the cosmetic unlock ladder (gated by level)
    const swatches: { color: string; need: number }[] = [
      ...LOOK_COLORS.map((c) => ({ color: c, need: 0 })),
      ...UNLOCK_COLORS.map((u) => ({ color: u.color, need: u.level }))
    ];
    for (const sw of swatches) {
      const s = document.createElement("button");
      s.className = "swatch";
      s.style.background = sw.color;
      s.dataset.color = sw.color;
      s.dataset.need = String(sw.need);
      s.addEventListener("click", () => {
        const need = Number(s.dataset.need || 0);
        if (need > this.cb.getProgress().level) return; // still locked
        this.color = sw.color;
        this.pushLook();
        this.refresh();
      });
      this.swatchEl.append(s);
    }
    left.append(this.swatchEl);

    const buildTitle = document.createElement("div");
    buildTitle.className = "home-sub";
    buildTitle.textContent = "Build (215 pts)";
    left.append(buildTitle);
    left.append(this.cb.statsEl);

    this.ui.append(left);

    // ---- right: header + fixed 2×3 race grid (paginated) + bottom bar ----
    const right = document.createElement("div");
    right.className = "home-right";

    const head = document.createElement("div");
    head.className = "home-righthead";
    const title = document.createElement("span");
    title.className = "home-rh-title";
    title.textContent = "🏁 RACE FRIENDS";
    this.connEl = document.createElement("span");
    this.connEl.className = "home-conn";
    head.append(title, this.connEl);
    right.append(head);

    this.gridEl = document.createElement("div");
    this.gridEl.className = "map-grid";
    right.append(this.gridEl);

    this.pagerEl = document.createElement("div");
    this.pagerEl.className = "home-pager";
    right.append(this.pagerEl);

    const bottom = document.createElement("div");
    bottom.className = "home-bottom";
    const editBtn = document.createElement("button");
    editBtn.className = "btn primary";
    editBtn.textContent = "✎ Level Editor";
    editBtn.addEventListener("click", () => this.cb.onEditor());
    const optBtn = document.createElement("button");
    optBtn.className = "btn";
    optBtn.textContent = "⚙ Options";
    optBtn.title = "Open the Wii menu (Esc)";
    optBtn.addEventListener("click", () => this.cb.onOptions());
    bottom.append(editBtn, optBtn);
    right.append(bottom);

    this.ui.append(right);
  }

  refresh(): void {
    this.previewEl.style.background = this.color;
    this.previewEl.style.boxShadow = `0 0 12px ${this.color}`;
    if (this.nameInput.value !== this.name) this.nameInput.value = this.name;
    const prog = this.cb.getProgress();
    for (const s of Array.from(this.swatchEl.children) as HTMLElement[]) {
      const need = Number(s.dataset.need || 0);
      const locked = need > prog.level;
      s.classList.toggle("locked", locked);
      s.classList.toggle("on", !locked && s.dataset.color === this.color);
      s.title = locked ? `Unlocks at level ${need}` : s.dataset.color || "";
      s.textContent = locked ? String(need) : "";
    }
    // level badge + XP bar
    const pct = prog.max ? 100 : Math.round((prog.into / Math.max(1, prog.need)) * 100);
    this.levelEl.innerHTML =
      `<div class="lv-row"><span class="lv-lab">LEVEL</span><span class="lv-val">${prog.level}</span>` +
      `<span class="lv-xp">${prog.max ? "MAX" : `${Math.round(prog.into)}/${Math.round(prog.need)} XP`}</span></div>` +
      `<div class="lv-bar"><i style="width:${pct}%"></i></div>`;
    const st = this.net.state;
    this.connEl.textContent =
      st === "open" ? "● online" : st === "connecting" ? "connecting…" : "● offline";
    this.connEl.className = `home-conn ${st}`;
    this.renderGrid();
  }

  // ---- medals (cached per map name; cheap level rebuild on first use) ----
  private medalsFor(name: string, make: () => Level): Medals | null {
    if (this.medalsByName.has(name)) return this.medalsByName.get(name) ?? null;
    let m: Medals | null = null;
    try {
      m = make().medals;
    } catch {
      m = null;
    }
    this.medalsByName.set(name, m);
    return m;
  }

  private renderGrid(): void {
    this.gridEl.innerHTML = "";
    this.pagerEl.innerHTML = "";
    if (this.net.state !== "open") {
      const e = document.createElement("div");
      e.className = "home-empty";
      e.textContent = "Reaching the race server… your records are saved; racing resumes when it's back.";
      this.gridEl.append(e);
      return;
    }
    const rooms = this.net.rooms;
    const pages = Math.max(1, Math.ceil(rooms.length / PER_PAGE));
    if (this.page >= pages) this.page = pages - 1; // clamp if the room list shrank
    // a name → make() map so cards can resolve medal targets for their map
    const makes = new Map<string, () => Level>();
    for (const t of this.cb.listSolo()) makes.set(t.name, t.make);
    const start = this.page * PER_PAGE;
    for (const room of rooms.slice(start, start + PER_PAGE)) {
      this.gridEl.append(this.raceCard(room, makes.get(room.name)));
    }
    if (pages > 1) {
      const prev = document.createElement("button");
      prev.className = "btn pager-btn";
      prev.textContent = "‹ Prev";
      prev.disabled = this.page === 0;
      prev.addEventListener("click", () => this.setPage(this.page - 1));
      const lab = document.createElement("span");
      lab.className = "pager-lab";
      lab.textContent = `Page ${this.page + 1} / ${pages}`;
      const next = document.createElement("button");
      next.className = "btn pager-btn";
      next.textContent = "Next ›";
      next.disabled = this.page >= pages - 1;
      next.addEventListener("click", () => this.setPage(this.page + 1));
      this.pagerEl.append(prev, lab, next);
    }
  }

  // ---- shared card pieces ----
  private headEl(name: string, plays: number, phaseTag: string): HTMLElement {
    const head = document.createElement("div");
    head.className = "mc-head";
    const nm = document.createElement("span");
    nm.className = "mc-name";
    nm.textContent = name;
    head.append(nm);
    if (phaseTag) {
      const t = document.createElement("span");
      t.className = "mc-phase";
      t.textContent = phaseTag;
      head.append(t);
    }
    const badge = document.createElement("span");
    badge.className = "mc-plays";
    badge.title = `${plays} play${plays === 1 ? "" : "s"}`;
    badge.textContent = `▸ ${plays}`;
    head.append(badge);
    return head;
  }

  private targetsEl(m: Medals | null): HTMLElement | null {
    if (!m) return null;
    const row = document.createElement("div");
    row.className = "mc-targets";
    const cell = (k: Medal, t: number) => {
      const mm = MEDAL_META[k];
      const s = document.createElement("span");
      s.innerHTML = `<i style="color:${mm.color}">${mm.icon}</i> ${t.toFixed(1)}`;
      return s;
    };
    row.append(cell("author", m.author), cell("gold", m.gold), cell("silver", m.silver));
    return row;
  }

  private chip(stats: Stats): string {
    return `<span class="mc-chip">${stats.speed}·${stats.accel}·${stats.jump}</span>`;
  }

  private mineEl(key: string): HTMLElement {
    const wrap = document.createElement("div");
    wrap.className = "mc-mine";
    const mine = this.cb.getMine(key);
    if (mine) {
      const mm = MEDAL_META[mine.medal];
      wrap.innerHTML =
        `<span class="mc-lab">YOUR BEST</span>` +
        `<span class="mc-best"><b>${mine.time.toFixed(2)}s</b> <i style="color:${mm.color}">${mm.icon}</i> ${this.chip(mine.stats)}</span>`;
    } else {
      wrap.innerHTML = `<span class="mc-lab">YOUR BEST</span><span class="mc-none">— no time yet —</span>`;
    }
    return wrap;
  }

  private friendsEl(key: string): HTMLElement {
    const wrap = document.createElement("div");
    wrap.className = "mc-friends";
    const head = document.createElement("div");
    head.className = "mc-lab";
    head.textContent = "FRIENDS";
    wrap.append(head);
    const list = this.cb.getFriends(key);
    if (this.net.state !== "open") {
      const e = document.createElement("div");
      e.className = "mc-none";
      e.textContent = "connect to compare";
      wrap.append(e);
      return wrap;
    }
    if (list.length === 0) {
      const e = document.createElement("div");
      e.className = "mc-none";
      e.textContent = "be the first to set a time";
      wrap.append(e);
      return wrap;
    }
    list.slice(0, 3).forEach((f, i) => {
      const row = document.createElement("div");
      row.className = "mc-frow" + (f.you ? " you" : "");
      const who = document.createElement("span");
      who.className = "mc-who";
      who.innerHTML = `<i class="dot" style="background:${f.color};color:${f.color}"></i>`;
      who.append(document.createTextNode(`${i + 1} ${f.name}${f.you ? " (you)" : ""}`));
      const t = document.createElement("span");
      t.className = "mc-ftime";
      t.innerHTML = `${f.time.toFixed(2)}s ${this.chip(f.stats)}`;
      row.append(who, t);
      wrap.append(row);
    });
    return wrap;
  }

  private raceCard(room: import("../shared/protocol").RoomView, make?: () => Level): HTMLElement {
    const key = mapKey(room.name);
    const myRoom = this.net.youRoom;
    const card = document.createElement("div");
    card.className = "map-card race" + (room.id === myRoom ? " mine" : "") + (room.custom ? " custom" : "");
    if (room.phase !== "lobby") card.classList.add("busy");
    const phaseTag = room.phase === "racing" ? "racing…" : room.phase === "results" ? "results" : "";
    card.append(this.headEl(room.name, room.plays ?? 0, phaseTag));
    const tgt = this.targetsEl(make ? this.medalsFor(room.name, make) : null);
    if (tgt) card.append(tgt);
    card.append(this.mineEl(key), this.friendsEl(key));

    // the live 1-4 slot lineup (who's seated right now — join + ready to race)
    // compact one-row seat strip (who's in the lineup right now) — keeps the card
    // inside its fixed 2×3 cell. Full name + state on hover; colour = ready/racing.
    const lineupLab = document.createElement("div");
    lineupLab.className = "mc-lab";
    const seated = room.players.length;
    lineupLab.textContent = `LINEUP · ${seated}/${MAX_PLAYERS}`;
    const lineup = document.createElement("div");
    lineup.className = "mc-lineup";
    for (let i = 0; i < MAX_PLAYERS; i++) {
      const p = room.players.find((pl) => pl.slot === i);
      const seat = document.createElement("span");
      seat.className = "mc-seat" + (p ? "" : " open");
      if (p) {
        const ready = room.phase === "lobby" && p.ready;
        const you = p.slot === this.net.slot && room.id === myRoom;
        if (ready) seat.classList.add("ready");
        if (p.finished) seat.classList.add("done");
        seat.style.color = p.color;
        seat.title =
          p.name + (you ? " (you)" : "") +
          (p.finished ? ` — ${(p.finishTick / 60).toFixed(2)}s` : room.phase !== "lobby" ? " — racing" : ready ? " — ready" : " — not ready");
        seat.textContent = (p.name.trim()[0] || "?").toUpperCase();
      } else {
        seat.textContent = "·";
      }
      lineup.append(seat);
    }
    card.append(lineupLab, lineup);

    const foot = document.createElement("div");
    foot.className = "tile-foot";
    if (room.id === myRoom) {
      const self = this.net.self;
      const ready = !!(self && self.ready);
      const readyBtn = document.createElement("button");
      readyBtn.className = "btn primary tile-ready" + (ready ? " on" : "");
      readyBtn.disabled = room.phase !== "lobby";
      readyBtn.textContent = room.phase !== "lobby" ? "racing…" : ready ? "✓ READY" : "READY UP";
      readyBtn.addEventListener("click", () => this.net.sendReady(!ready));
      const leaveBtn = document.createElement("button");
      leaveBtn.className = "btn";
      leaveBtn.textContent = "Leave";
      leaveBtn.disabled = room.phase !== "lobby";
      leaveBtn.addEventListener("click", () => this.net.leaveMap());
      foot.append(readyBtn, leaveBtn);
    } else {
      const joinBtn = document.createElement("button");
      joinBtn.className = "btn";
      const full = room.players.length >= MAX_PLAYERS;
      joinBtn.disabled = room.phase !== "lobby" || full || !!myRoom;
      joinBtn.textContent = room.phase !== "lobby" ? "in progress" : full ? "full" : myRoom ? "join" : "Join";
      joinBtn.addEventListener("click", () => this.net.joinMap(room.id));
      foot.append(joinBtn);
    }
    card.append(foot);
    return card;
  }
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] || c);
}
// browsers report style.background as "rgb(...)"; compare loosely against our hex
function hexToRgb(hex: string): string {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) return hex;
  return `rgb(${parseInt(m[1], 16)}, ${parseInt(m[2], 16)}, ${parseInt(m[3], 16)})`;
}
