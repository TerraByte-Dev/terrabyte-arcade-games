/**
 * Platform Byte Racing — level editor (STEP 4, v1).
 *
 * A self-contained grid editor that paints the existing sim tiles (solid / ice /
 * pad / checkpoint / finish / spawn / pit-erase), lets you set spawn + finish,
 * playtests through the LIVE deterministic sim, and saves/loads maps to
 * localStorage. A saved map loads straight into the time-attack.
 *
 * It owns its own DOM (#editor-ui), its own pointer/keyboard listeners, and
 * draws to the shared canvas — main.ts just flips into editor mode and calls
 * render() each frame. The sim core (src/sim) is untouched: maps serialize to
 * the same ASCII the canonical parser already reads, so an authored track
 * replays byte-identically to a built-in one.
 */

import { Tile, TILE, parseAscii, type Level } from "./sim";

type Tool =
  | "solid"
  | "ice"
  | "pad"
  | "checkpoint"
  | "finish"
  | "spike"
  | "saw"
  | "laser"
  | "crusher"
  | "spawn"
  | "erase";

const TOOL_TILE: Record<Exclude<Tool, "spawn" | "erase">, number> = {
  solid: Tile.Solid,
  ice: Tile.Ice,
  pad: Tile.Pad,
  checkpoint: Tile.Checkpoint,
  finish: Tile.Finish,
  spike: Tile.Spike,
  saw: Tile.Saw,
  laser: Tile.Laser,
  crusher: Tile.Crusher
};

const PALETTE: { tool: Tool; label: string; color: string; key: string; hint: string }[] = [
  { tool: "solid", label: "Solid", color: "#3a6cff", key: "1", hint: "ground / walls" },
  { tool: "ice", label: "Ice", color: "#7ad8ff", key: "2", hint: "slippery floor" },
  { tool: "pad", label: "Boost Pad", color: "#ff2bd6", key: "3", hint: "launch up" },
  { tool: "checkpoint", label: "Checkpoint", color: "#40ffa6", key: "4", hint: "respawn here" },
  { tool: "finish", label: "Finish", color: "#9affd0", key: "5", hint: "full column" },
  { tool: "spike", label: "Spikes", color: "#ff6b81", key: "6", hint: "always lethal — jump it" },
  { tool: "saw", label: "Sawblade", color: "#ff9a3d", key: "7", hint: "always lethal — spinning" },
  { tool: "laser", label: "Laser", color: "#ff3b3b", key: "8", hint: "strobes on/off — time it" },
  { tool: "crusher", label: "Thwomp", color: "#b9c6e6", key: "9", hint: "slams down — pass under" },
  { tool: "spawn", label: "Spawn", color: "#ffd23b", key: "0", hint: "start point" },
  { tool: "erase", label: "Erase / Pit", color: "#ff5d7a", key: "e", hint: "clear (carve pits)" }
];

// grid char <-> tile (matches level.ts CHAR_TO_TILE; spawn is recorded separately)
const CHAR_OF: Record<number, string> = {
  [Tile.Empty]: ".",
  [Tile.Solid]: "#",
  [Tile.Ice]: "=",
  [Tile.Checkpoint]: "C",
  [Tile.Finish]: "F",
  [Tile.Pad]: "^",
  [Tile.Spike]: "x",
  [Tile.Saw]: "*",
  [Tile.Laser]: "!",
  [Tile.Crusher]: "T"
};
const TILE_OF: Record<string, number> = {
  ".": Tile.Empty,
  " ": Tile.Empty,
  "#": Tile.Solid,
  "=": Tile.Ice,
  C: Tile.Checkpoint,
  F: Tile.Finish,
  "^": Tile.Pad,
  x: Tile.Spike,
  "*": Tile.Saw,
  "!": Tile.Laser,
  T: Tile.Crusher,
  S: Tile.Empty
};

export interface SavedMap {
  v: 1;
  name: string;
  ascii: string[];
}

const MAPS_KEY = "pbr:maps";
const DRAFT_KEY = "pbr:maps:draft";

function loadMaps(): Record<string, SavedMap> {
  try {
    return JSON.parse(localStorage.getItem(MAPS_KEY) || "{}") || {};
  } catch {
    return {};
  }
}
function storeMaps(m: Record<string, SavedMap>): void {
  try {
    localStorage.setItem(MAPS_KEY, JSON.stringify(m));
  } catch {
    /* storage blocked — nothing persists, no crash */
  }
}

/** Medals are HUD-only metadata; scale a sane author/gold/silver off track length. */
function computeMedals(cols: number) {
  const t = cols / 12; // ~12 tiles/s baseline pace
  const r = (n: number) => Math.round(n * 10) / 10;
  return { author: r(t * 0.85), gold: r(t * 1.15), silver: r(Math.max(t * 1.9, t * 1.15 + 3)) };
}

const DEFAULT_COLS = 180; // 2× wider canvas (feedback — room for bigger UGC maps)
const DEFAULT_ROWS = 40; // 2× taller
const C = { ink: "#cfe9ff", cyan: "#1fe0ff", bg: "#070912", frame: "#04060e" };

// The map draws inside an inset FRAME (feedback #4b) so the palette / toolbar /
// saved-maps panels live in the margins and never hover over your work. These
// reserve the rails the panels occupy (panel widths + a gutter).
const ED_LEFT = 224; // left rail (palette)
const ED_RIGHT = 238; // right rail (saved maps)
const ED_TOP = 72; // top bar (toolbar)
const ED_BOTTOM = 66; // bottom bar (status)

interface EditorCallbacks {
  onPlaytest: (level: Level) => void;
  onExit: () => void;
}

export class LevelEditor {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private hud: HTMLElement;
  private cb: EditorCallbacks;

  private cols = DEFAULT_COLS;
  private rows = DEFAULT_ROWS;
  private tiles = new Uint8Array(DEFAULT_COLS * DEFAULT_ROWS);
  private spawnCol = 3;
  private spawnRow = DEFAULT_ROWS - 3;
  private name = "My Track";

  private tool: Tool = "solid";
  private camX = 0;
  private camY = 0;
  private zoom = 1;

  private active = false;
  private painting: 0 | 1 | 2 = 0; // 0 none, 1 paint, 2 pan
  private panFromX = 0;
  private panFromY = 0;
  private panCamX = 0;
  private panCamY = 0;
  private lastCell: { col: number; row: number } | null = null;
  private hover: { col: number; row: number } | null = null;
  private spaceHeld = false;
  private panKeys = new Set<string>();

  private ui!: HTMLElement;
  private statusEl!: HTMLElement;
  private nameInput!: HTMLInputElement;
  private mapsList!: HTMLElement;
  private paletteEls = new Map<Tool, HTMLElement>();

  // bound listeners (so we can remove them on close)
  private onDown = (e: PointerEvent) => this.pointerDown(e);
  private onMove = (e: PointerEvent) => this.pointerMove(e);
  private onUp = (e: PointerEvent) => this.pointerUp(e);
  private onWheel = (e: WheelEvent) => this.wheel(e);
  private onCtx = (e: Event) => e.preventDefault();
  private onKey = (e: KeyboardEvent) => this.keyDown(e);
  private onKeyUp = (e: KeyboardEvent) => this.keyUp(e);

  constructor(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D, hud: HTMLElement, cb: EditorCallbacks) {
    this.canvas = canvas;
    this.ctx = ctx;
    this.hud = hud;
    this.cb = cb;
    this.newMap();
    this.buildUI();
  }

  // ---------------------------------------------------------------- map model
  private idx(col: number, row: number): number {
    return row * this.cols + col;
  }

  private newMap(cols = DEFAULT_COLS, rows = DEFAULT_ROWS): void {
    this.cols = cols;
    this.rows = rows;
    this.tiles = new Uint8Array(cols * rows);
    // a 2-tile solid floor the whole way (carve pits with Erase)
    for (let r = rows - 2; r < rows; r++) for (let c = 0; c < cols; c++) this.tiles[this.idx(c, r)] = Tile.Solid;
    // spawn standing on the floor near the left
    this.spawnCol = 3;
    this.spawnRow = rows - 3;
    // a SINGLE finish block on the floor near the left as a movable starter (NOT a
    // full-height default column anymore — that was the "default map behind it"). Move
    // it / stack more / place several; every finish block counts (feedback).
    this.tiles[this.idx(12, rows - 3)] = Tile.Finish;
  }

  private toAscii(): string[] {
    const out: string[] = [];
    for (let r = 0; r < this.rows; r++) {
      let line = "";
      for (let c = 0; c < this.cols; c++) {
        line += r === this.spawnRow && c === this.spawnCol ? "S" : CHAR_OF[this.tiles[this.idx(c, r)]] ?? ".";
      }
      out.push(line);
    }
    return out;
  }

  private fromAscii(ascii: string[]): void {
    this.rows = ascii.length;
    this.cols = Math.max(...ascii.map((s) => s.length));
    this.tiles = new Uint8Array(this.cols * this.rows);
    this.spawnCol = 3;
    this.spawnRow = this.rows - 3;
    for (let r = 0; r < this.rows; r++) {
      const line = ascii[r];
      for (let c = 0; c < this.cols; c++) {
        const ch = c < line.length ? line[c] : ".";
        if (ch === "S") {
          this.spawnCol = c;
          this.spawnRow = r;
          this.tiles[this.idx(c, r)] = Tile.Empty;
        } else {
          this.tiles[this.idx(c, r)] = TILE_OF[ch] ?? Tile.Empty;
        }
      }
    }
  }

  private toLevel(): Level {
    return parseAscii(this.name || "My Track", this.toAscii(), computeMedals(this.cols));
  }

  private lint(): { ok: boolean; errors: string[]; warnings: string[] } {
    const errors: string[] = [];
    const warnings: string[] = [];
    let hasFinish = false;
    let hasCheckpoint = false;
    for (let i = 0; i < this.tiles.length; i++) {
      if (this.tiles[i] === Tile.Finish) hasFinish = true;
      else if (this.tiles[i] === Tile.Checkpoint) hasCheckpoint = true;
    }
    if (!hasFinish) errors.push("No Finish — place a Finish column (5).");
    // spawn must have solid ground somewhere below it in its column, else the
    // player falls past the kill-floor and respawns at spawn → an endless fall
    // loop on an uncompletable map. Block playtest on this.
    let groundBelowSpawn = false;
    for (let r = this.spawnRow + 1; r < this.rows; r++) {
      const tb = this.tiles[this.idx(this.spawnCol, r)];
      if (tb === Tile.Solid || tb === Tile.Ice) {
        groundBelowSpawn = true;
        break;
      }
    }
    if (!groundBelowSpawn) errors.push("Spawn has no ground beneath it — it would fall forever. Put Spawn (6) over a floor.");
    const st = this.tiles[this.idx(this.spawnCol, this.spawnRow)];
    if (st === Tile.Solid || st === Tile.Ice) warnings.push("Spawn sits inside a solid block.");
    if (st === Tile.Spike || st === Tile.Saw || st === Tile.Laser || st === Tile.Crusher)
      errors.push("Spawn is inside a lethal trap — you'd die on a loop. Move Spawn (0).");
    if (!hasCheckpoint) warnings.push("No checkpoints — a fall sends you back to spawn.");
    return { ok: errors.length === 0, errors, warnings };
  }

  // ---------------------------------------------------------------- persistence
  private saveDraft(): void {
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify({ v: 1, name: this.name, ascii: this.toAscii() } as SavedMap));
    } catch {
      /* ignore */
    }
  }
  private loadDraft(): boolean {
    try {
      const raw = localStorage.getItem(DRAFT_KEY);
      if (!raw) return false;
      const d = JSON.parse(raw) as SavedMap;
      if (d && Array.isArray(d.ascii)) {
        this.name = d.name || "My Track";
        this.fromAscii(d.ascii);
        return true;
      }
    } catch {
      /* ignore */
    }
    return false;
  }

  private saveNamed(): void {
    const nm = (this.name || "").trim();
    if (!nm) {
      this.setStatus("Name the track before saving.", "err");
      return;
    }
    const maps = loadMaps();
    maps[nm] = { v: 1, name: nm, ascii: this.toAscii() };
    storeMaps(maps);
    this.saveDraft();
    this.refreshMapsList();
    this.setStatus(`Saved "${nm}".`, "ok");
    window.__arcadeHome?.unlockAchievement?.("platform-make-map");
  }

  private loadNamed(nm: string): void {
    const maps = loadMaps();
    const m = maps[nm];
    if (!m) return;
    this.name = m.name;
    this.fromAscii(m.ascii);
    this.nameInput.value = this.name;
    this.fitView();
    this.saveDraft();
    this.refreshPalette();
    this.setStatus(`Loaded "${nm}".`, "ok");
  }

  private deleteNamed(nm: string): void {
    const maps = loadMaps();
    delete maps[nm];
    storeMaps(maps);
    this.refreshMapsList();
    this.setStatus(`Deleted "${nm}".`, "ok");
  }

  // ---------------------------------------------------------------- lifecycle
  open(): void {
    if (this.active) return;
    this.active = true;
    if (!this.loadDraft()) this.newMap();
    this.nameInput.value = this.name;
    document.body.classList.add("editing");
    this.fitView();
    this.refreshPalette();
    this.refreshMapsList();
    this.runLint();
    this.canvas.addEventListener("pointerdown", this.onDown);
    window.addEventListener("pointermove", this.onMove);
    window.addEventListener("pointerup", this.onUp);
    this.canvas.addEventListener("wheel", this.onWheel, { passive: false });
    this.canvas.addEventListener("contextmenu", this.onCtx);
    window.addEventListener("keydown", this.onKey);
    window.addEventListener("keyup", this.onKeyUp);
  }

  close(): void {
    if (!this.active) return;
    this.active = false;
    this.saveDraft();
    document.body.classList.remove("editing");
    this.painting = 0;
    this.panKeys.clear();
    this.spaceHeld = false; // don't carry pan-drag mode into the next session
    this.hover = null;
    this.lastCell = null;
    this.canvas.removeEventListener("pointerdown", this.onDown);
    window.removeEventListener("pointermove", this.onMove);
    window.removeEventListener("pointerup", this.onUp);
    this.canvas.removeEventListener("wheel", this.onWheel);
    this.canvas.removeEventListener("contextmenu", this.onCtx);
    window.removeEventListener("keydown", this.onKey);
    window.removeEventListener("keyup", this.onKeyUp);
  }

  isActive(): boolean {
    return this.active;
  }

  private fitView(): void {
    // fit the map width into the inset frame (clamped zoom). LEFT-align so opening
    // a (now 2× wider) map shows the START — spawn + your first tiles — not the
    // empty middle. clampCam re-centres a small map that fully fits.
    const vp = this.viewport();
    const worldW = this.cols * TILE;
    this.zoom = Math.max(0.4, Math.min(1.4, vp.w / worldW));
    this.camX = -8;
    this.camY = -16;
    this.clampCam();
  }

  private clampCam(): void {
    const vp = this.viewport();
    const worldW = this.cols * TILE;
    const worldH = this.rows * TILE;
    const viewW = vp.w / this.zoom;
    const viewH = vp.h / this.zoom;
    if (worldW <= viewW) this.camX = (worldW - viewW) / 2;
    else this.camX = Math.max(-40, Math.min(this.camX, worldW - viewW + 40));
    if (worldH <= viewH) this.camY = (worldH - viewH) / 2;
    else this.camY = Math.max(-40, Math.min(this.camY, worldH - viewH + 40));
  }

  // The inset drawing frame (screen px). The map renders + receives pointers here.
  private viewport(): { x: number; y: number; w: number; h: number } {
    const W = window.innerWidth;
    const H = window.innerHeight;
    return {
      x: ED_LEFT,
      y: ED_TOP,
      w: Math.max(220, W - ED_LEFT - ED_RIGHT),
      h: Math.max(160, H - ED_TOP - ED_BOTTOM)
    };
  }

  // ---------------------------------------------------------------- input
  private screenToCell(clientX: number, clientY: number): { col: number; row: number } {
    const vp = this.viewport();
    const wx = (clientX - vp.x) / this.zoom + this.camX;
    const wy = (clientY - vp.y) / this.zoom + this.camY;
    return { col: Math.floor(wx / TILE), row: Math.floor(wy / TILE) };
  }

  private pointerDown(e: PointerEvent): void {
    e.preventDefault();
    const pan = e.button === 1 || (e.button === 0 && this.spaceHeld);
    if (pan) {
      this.painting = 2;
      this.panFromX = e.clientX;
      this.panFromY = e.clientY;
      this.panCamX = this.camX;
      this.panCamY = this.camY;
      return;
    }
    this.painting = 1;
    const erase = e.button === 2;
    this.lastCell = null;
    this.paintAt(e.clientX, e.clientY, erase);
  }

  private pointerMove(e: PointerEvent): void {
    const cell = this.screenToCell(e.clientX, e.clientY);
    this.hover = cell;
    if (this.painting === 2) {
      this.camX = this.panCamX - (e.clientX - this.panFromX) / this.zoom;
      this.camY = this.panCamY - (e.clientY - this.panFromY) / this.zoom;
      this.clampCam();
    } else if (this.painting === 1) {
      this.paintAt(e.clientX, e.clientY, e.buttons === 2);
    }
  }

  private pointerUp(_e: PointerEvent): void {
    if (this.painting === 1) {
      this.saveDraft();
      this.runLint();
    }
    this.painting = 0;
    this.lastCell = null;
  }

  private wheel(e: WheelEvent): void {
    e.preventDefault();
    const vp = this.viewport();
    const beforeWX = (e.clientX - vp.x) / this.zoom + this.camX;
    const beforeWY = (e.clientY - vp.y) / this.zoom + this.camY;
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    this.zoom = Math.max(0.35, Math.min(2.2, this.zoom * factor));
    // keep the world point under the cursor stationary
    this.camX = beforeWX - (e.clientX - vp.x) / this.zoom;
    this.camY = beforeWY - (e.clientY - vp.y) / this.zoom;
    this.clampCam();
  }

  private keyDown(e: KeyboardEvent): void {
    if (e.target instanceof HTMLInputElement) return;
    if (e.code === "Space") {
      this.spaceHeld = true;
      e.preventDefault();
      return;
    }
    const palette = PALETTE.find((p) => p.key === e.key.toLowerCase());
    if (palette) {
      this.selectTool(palette.tool);
      return;
    }
    if (e.key === "p" || e.key === "P") {
      this.playtest();
      return;
    }
    if (["KeyW", "KeyA", "KeyS", "KeyD", "ArrowUp", "ArrowLeft", "ArrowDown", "ArrowRight"].includes(e.code)) {
      this.panKeys.add(e.code);
      e.preventDefault();
    }
  }
  private keyUp(e: KeyboardEvent): void {
    if (e.code === "Space") this.spaceHeld = false;
    this.panKeys.delete(e.code);
  }

  private paintAt(clientX: number, clientY: number, erase: boolean): void {
    const cell = this.screenToCell(clientX, clientY);
    if (this.lastCell) this.lineCells(this.lastCell, cell, erase);
    else this.applyCell(cell.col, cell.row, erase);
    this.lastCell = cell;
  }

  private lineCells(a: { col: number; row: number }, b: { col: number; row: number }, erase: boolean): void {
    // integer line so a fast drag doesn't skip cells
    let x0 = a.col;
    let y0 = a.row;
    const x1 = b.col;
    const y1 = b.row;
    const dx = Math.abs(x1 - x0);
    const dy = -Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1;
    const sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    for (;;) {
      this.applyCell(x0, y0, erase);
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) {
        err += dy;
        x0 += sx;
      }
      if (e2 <= dx) {
        err += dx;
        y0 += sy;
      }
    }
  }

  private applyCell(col: number, row: number, erase: boolean): void {
    if (col < 0 || row < 0 || col >= this.cols || row >= this.rows) return;
    if (!erase && this.tool === "spawn") {
      this.tiles[this.idx(col, row)] = Tile.Empty;
      this.spawnCol = col;
      this.spawnRow = row;
      return;
    }
    const tile = erase || this.tool === "erase" ? Tile.Empty : TOOL_TILE[this.tool as Exclude<Tool, "spawn" | "erase">];
    this.tiles[this.idx(col, row)] = tile;
    // checkpoints are 2 tiles tall (feedback) — also paint the cell above. Erasing
    // either cell clears it; the gate's BASE (lower cell) is where you respawn.
    if (!erase && this.tool === "checkpoint" && row - 1 >= 0) this.tiles[this.idx(col, row - 1)] = Tile.Checkpoint;
  }

  // ---------------------------------------------------------------- actions
  private selectTool(t: Tool): void {
    this.tool = t;
    this.refreshPalette();
  }

  private playtest(): void {
    const res = this.lint();
    if (!res.ok) {
      this.setStatus(res.errors.join("  "), "err");
      return;
    }
    this.saveDraft();
    this.cb.onPlaytest(this.toLevel());
  }

  private runLint(): void {
    const res = this.lint();
    if (res.errors.length) this.setStatus(res.errors.join("  "), "err");
    else if (res.warnings.length) this.setStatus(res.warnings.join("  "), "warn");
    else this.setStatus("Ready — ▶ Playtest (P) to race it.", "ok");
  }

  private setStatus(msg: string, kind: "ok" | "warn" | "err"): void {
    this.statusEl.textContent = msg;
    this.statusEl.className = `ed-status ${kind}`;
  }

  // ---------------------------------------------------------------- DOM
  private buildUI(): void {
    const ui = document.createElement("div");
    ui.id = "editor-ui";

    // palette (left)
    const pal = document.createElement("div");
    pal.className = "panel ed-panel ed-palette";
    pal.innerHTML = `<h2>Tiles</h2>`;
    for (const p of PALETTE) {
      const b = document.createElement("button");
      b.className = "ed-tool";
      b.innerHTML = `<i style="background:${p.color}"></i><span class="t">${p.label}</span><span class="k">${p.key}</span>`;
      b.title = p.hint;
      b.addEventListener("click", () => this.selectTool(p.tool));
      this.paletteEls.set(p.tool, b);
      pal.append(b);
    }
    const help = document.createElement("div");
    help.className = "ed-help";
    help.innerHTML =
      `<div><b>drag</b> paint · <b>right-drag</b> erase</div>` +
      `<div><b>space-drag</b> / middle-drag pan · <b>wheel</b> zoom</div>` +
      `<div><b>WASD</b>/arrows pan · <b>1–9</b> tiles · <b>0</b> spawn · <b>E</b> erase · <b>P</b> playtest</div>`;
    pal.append(help);
    ui.append(pal);

    // toolbar (top)
    const bar = document.createElement("div");
    bar.className = "panel ed-panel ed-bar";
    const name = document.createElement("input");
    name.className = "ed-name";
    name.type = "text";
    name.placeholder = "Track name";
    name.value = this.name;
    name.addEventListener("input", () => {
      this.name = name.value;
      this.saveDraft();
    });
    this.nameInput = name;

    const mkBtn = (label: string, fn: () => void, cls = "") => {
      const b = document.createElement("button");
      b.className = `btn ${cls}`;
      b.textContent = label;
      b.addEventListener("click", fn);
      return b;
    };
    const playBtn = mkBtn("▶ Playtest", () => this.playtest(), "primary");
    const saveBtn = mkBtn("⤓ Save", () => this.saveNamed());
    const newBtn = mkBtn("✦ New", () => {
      if (confirm("Start a new blank track? Unsaved changes are kept in the draft only.")) {
        this.name = "My Track";
        name.value = this.name;
        this.newMap();
        this.fitView();
        this.saveDraft();
        this.refreshPalette();
        this.runLint();
      }
    });
    const exitBtn = mkBtn("✕ Exit", () => this.cb.onExit(), "ghost");
    bar.append(name, playBtn, saveBtn, newBtn, exitBtn);
    ui.append(bar);

    // saved maps (right)
    const maps = document.createElement("div");
    maps.className = "panel ed-panel ed-maps";
    maps.innerHTML = `<h2>Saved Maps</h2>`;
    const list = document.createElement("div");
    list.className = "ed-maplist";
    this.mapsList = list;
    maps.append(list);
    ui.append(maps);

    // status (bottom)
    const status = document.createElement("div");
    status.className = "ed-status ok";
    status.textContent = "Ready.";
    this.statusEl = status;
    ui.append(status);

    this.hud.append(ui);
    this.ui = ui;
  }

  private refreshPalette(): void {
    for (const [tool, el] of this.paletteEls) el.classList.toggle("on", tool === this.tool);
  }

  private refreshMapsList(): void {
    const maps = loadMaps();
    const names = Object.keys(maps).sort();
    this.mapsList.innerHTML = "";
    if (names.length === 0) {
      const empty = document.createElement("div");
      empty.className = "ed-empty";
      empty.textContent = "No saved maps yet. Build one and Save.";
      this.mapsList.append(empty);
      return;
    }
    for (const nm of names) {
      const row = document.createElement("div");
      row.className = "ed-maprow";
      const load = document.createElement("button");
      load.className = "ed-mapname";
      load.textContent = nm;
      load.title = "Load into the editor";
      load.addEventListener("click", () => this.loadNamed(nm));
      const play = document.createElement("button");
      play.className = "ed-mapbtn";
      play.textContent = "▶";
      play.title = "Play in time-attack";
      play.addEventListener("click", () => {
        const m = loadMaps()[nm];
        if (m) this.cb.onPlaytest(parseAscii(m.name, m.ascii, computeMedals(Math.max(...m.ascii.map((s) => s.length)))));
      });
      const del = document.createElement("button");
      del.className = "ed-mapbtn del";
      del.textContent = "🗑";
      del.title = "Delete";
      del.addEventListener("click", () => {
        if (confirm(`Delete "${nm}"?`)) this.deleteNamed(nm);
      });
      row.append(load, play, del);
      this.mapsList.append(row);
    }
  }

  // ---------------------------------------------------------------- render
  render(dt: number, cssW: number, cssH: number): void {
    if (!this.active) return;
    // pan from held keys
    if (this.panKeys.size) {
      const sp = 700 * dt;
      if (this.panKeys.has("KeyA") || this.panKeys.has("ArrowLeft")) this.camX -= sp / this.zoom;
      if (this.panKeys.has("KeyD") || this.panKeys.has("ArrowRight")) this.camX += sp / this.zoom;
      if (this.panKeys.has("KeyW") || this.panKeys.has("ArrowUp")) this.camY -= sp / this.zoom;
      if (this.panKeys.has("KeyS") || this.panKeys.has("ArrowDown")) this.camY += sp / this.zoom;
      this.clampCam();
    }

    const ctx = this.ctx;
    const z = this.zoom;
    const vp = this.viewport();
    ctx.globalAlpha = 1;

    // everything OUTSIDE the frame = the margins where the panels live (feedback #4b)
    ctx.fillStyle = C.frame;
    ctx.fillRect(0, 0, cssW, cssH);

    const sx = (wx: number) => (wx - this.camX) * z + vp.x;
    const sy = (wy: number) => (wy - this.camY) * z + vp.y;
    const ts = TILE * z;

    // visible cell range (within the frame)
    const c0 = Math.max(0, Math.floor(this.camX / TILE));
    const c1 = Math.min(this.cols - 1, Math.ceil((this.camX + vp.w / z) / TILE));
    const r0 = Math.max(0, Math.floor(this.camY / TILE));
    const r1 = Math.min(this.rows - 1, Math.ceil((this.camY + vp.h / z) / TILE));

    // clip ALL map drawing to the frame so nothing spills under the panels
    ctx.save();
    ctx.beginPath();
    ctx.rect(vp.x, vp.y, vp.w, vp.h);
    ctx.clip();
    ctx.fillStyle = C.bg;
    ctx.fillRect(vp.x, vp.y, vp.w, vp.h);

    // out-of-bounds shading (the level rect)
    ctx.fillStyle = "rgba(255,255,255,0.015)";
    ctx.fillRect(sx(0), sy(0), this.cols * ts, this.rows * ts);

    // grid lines
    ctx.strokeStyle = "rgba(120,170,255,0.10)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let c = c0; c <= c1 + 1; c++) {
      ctx.moveTo(Math.round(sx(c * TILE)) + 0.5, sy(0));
      ctx.lineTo(Math.round(sx(c * TILE)) + 0.5, sy(this.rows * TILE));
    }
    for (let r = r0; r <= r1 + 1; r++) {
      ctx.moveTo(sx(0), Math.round(sy(r * TILE)) + 0.5);
      ctx.lineTo(sx(this.cols * TILE), Math.round(sy(r * TILE)) + 0.5);
    }
    ctx.stroke();

    // tiles
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const t = this.tiles[this.idx(c, r)];
        if (t === Tile.Empty) continue;
        this.drawTile(ctx, t, sx(c * TILE), sy(r * TILE), ts, c, r);
      }
    }

    // spawn marker
    const spx = sx(this.spawnCol * TILE);
    const spy = sy(this.spawnRow * TILE);
    ctx.fillStyle = "rgba(255,210,59,0.18)";
    ctx.fillRect(spx, spy, ts, ts);
    ctx.strokeStyle = "#ffd23b";
    ctx.lineWidth = 2;
    ctx.strokeRect(spx + 1, spy + 1, ts - 2, ts - 2);
    ctx.fillStyle = "#ffd23b";
    ctx.font = `700 ${Math.max(8, ts * 0.34)}px ui-monospace, monospace`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("S", spx + ts / 2, spy + ts / 2);

    // map border
    ctx.strokeStyle = "rgba(31,224,255,0.35)";
    ctx.lineWidth = 2;
    ctx.strokeRect(sx(0), sy(0), this.cols * ts, this.rows * ts);

    // hover highlight
    if (this.hover && this.hover.col >= 0 && this.hover.col < this.cols && this.hover.row >= 0 && this.hover.row < this.rows) {
      const meta = PALETTE.find((p) => p.tool === this.tool)!;
      ctx.globalAlpha = 0.5;
      ctx.fillStyle = meta.color;
      ctx.fillRect(sx(this.hover.col * TILE), sy(this.hover.row * TILE), ts, ts);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = "#eafbff";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(sx(this.hover.col * TILE) + 0.5, sy(this.hover.row * TILE) + 0.5, ts - 1, ts - 1);
    }

    ctx.restore(); // drop the frame clip

    // the neon FRAME around the unobstructed drawing area
    ctx.strokeStyle = "rgba(31,224,255,0.5)";
    ctx.lineWidth = 2;
    ctx.strokeRect(vp.x - 1, vp.y - 1, vp.w + 2, vp.h + 2);
    ctx.fillStyle = "rgba(31,224,255,0.4)";
    ctx.font = "700 10px ui-monospace, monospace";
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.fillText("EDITOR CANVAS", vp.x + 4, vp.y - 6);
  }

  private tileIs(col: number, row: number, t: number): boolean {
    if (col < 0 || row < 0 || col >= this.cols || row >= this.rows) return false;
    return this.tiles[this.idx(col, row)] === t;
  }

  private drawTile(ctx: CanvasRenderingContext2D, t: number, x: number, y: number, ts: number, col: number, row: number): void {
    if (t === Tile.Solid) {
      ctx.fillStyle = "#16234d";
      ctx.fillRect(x, y, ts, ts);
      ctx.fillStyle = "rgba(58,108,255,0.7)";
      ctx.fillRect(x, y, ts, Math.max(2, ts * 0.08));
    } else if (t === Tile.Ice) {
      ctx.fillStyle = "rgba(122,216,255,0.25)";
      ctx.fillRect(x, y, ts, ts);
      ctx.fillStyle = "rgba(200,245,255,0.8)";
      ctx.fillRect(x, y, ts, Math.max(2, ts * 0.08));
    } else if (t === Tile.Pad) {
      ctx.fillStyle = "rgba(255,43,214,0.22)";
      ctx.fillRect(x, y, ts, ts);
      ctx.fillStyle = "#ff2bd6";
      ctx.beginPath();
      ctx.moveTo(x + ts * 0.5, y + ts * 0.2);
      ctx.lineTo(x + ts * 0.8, y + ts * 0.62);
      ctx.lineTo(x + ts * 0.2, y + ts * 0.62);
      ctx.closePath();
      ctx.fill();
    } else if (t === Tile.Checkpoint) {
      // ONE cohesive flag (mirrors the live render): faint cell wash + a
      // continuous pole in every cell, a footing on the bottom cell, a pennant
      // on the top cell — so a 2-tall stack reads as a single planted flag.
      const isTop = !this.tileIs(col, row - 1, Tile.Checkpoint);
      const isBottom = !this.tileIs(col, row + 1, Tile.Checkpoint);
      const poleX = x + ts * 0.26;
      const poleW = ts * 0.12;
      ctx.fillStyle = "rgba(64,255,166,0.14)";
      ctx.fillRect(x, y, ts, ts);
      ctx.fillStyle = "#40ffa6";
      ctx.fillRect(poleX, y, poleW, ts); // continuous pole
      if (isBottom) {
        ctx.fillRect(x + ts * 0.12, y + ts - Math.max(2, ts * 0.12), ts * 0.76, Math.max(2, ts * 0.12));
      }
      if (isTop) {
        ctx.beginPath();
        ctx.moveTo(poleX + poleW, y + ts * 0.08);
        ctx.lineTo(x + ts * 0.84, y + ts * 0.26);
        ctx.lineTo(poleX + poleW, y + ts * 0.46);
        ctx.closePath();
        ctx.fill();
      }
    } else if (t === Tile.Finish) {
      // a single FINISH BLOCK (checkered) — place/stack as many as you like
      const n = 4;
      const cell = ts / n;
      for (let r2 = 0; r2 < n; r2++)
        for (let c2 = 0; c2 < n; c2++) {
          ctx.fillStyle = (r2 + c2) % 2 === 0 ? "#9affd0" : "#0a2419";
          ctx.fillRect(x + c2 * cell, y + r2 * cell, cell, cell);
        }
      ctx.strokeStyle = "rgba(154,255,208,0.6)";
      ctx.strokeRect(x + 0.5, y + 0.5, ts - 1, ts - 1);
    } else if (t === Tile.Spike) {
      ctx.fillStyle = "rgba(255,107,129,0.16)";
      ctx.fillRect(x, y, ts, ts);
      ctx.fillStyle = "#ff6b81";
      const teeth = 3;
      const w = ts / teeth;
      for (let i = 0; i < teeth; i++) {
        ctx.beginPath();
        ctx.moveTo(x + i * w, y + ts);
        ctx.lineTo(x + i * w + w / 2, y + ts * 0.18);
        ctx.lineTo(x + (i + 1) * w, y + ts);
        ctx.closePath();
        ctx.fill();
      }
    } else if (t === Tile.Saw) {
      ctx.fillStyle = "rgba(255,154,61,0.14)";
      ctx.fillRect(x, y, ts, ts);
      const cx = x + ts / 2;
      const cy = y + ts / 2;
      ctx.fillStyle = "#ff9a3d";
      const teeth = 8;
      ctx.beginPath();
      for (let i = 0; i < teeth * 2; i++) {
        const a = (Math.PI * i) / teeth;
        const rad = i % 2 === 0 ? ts * 0.46 : ts * 0.3;
        const px = cx + Math.cos(a) * rad;
        const py = cy + Math.sin(a) * rad;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = "#1a1206";
      ctx.beginPath();
      ctx.arc(cx, cy, ts * 0.1, 0, Math.PI * 2);
      ctx.fill();
    } else if (t === Tile.Laser) {
      // a continuous beam: drag the tool to make any length. Beam runs along the
      // axis it's connected on; emitter caps only at the run ENDS.
      const up = this.tileIs(col, row - 1, Tile.Laser);
      const down = this.tileIs(col, row + 1, Tile.Laser);
      const left = this.tileIs(col - 1, row, Tile.Laser);
      const right = this.tileIs(col + 1, row, Tile.Laser);
      const horizontal = left || right;
      const vertical = up || down || !horizontal; // isolated → vertical node
      ctx.fillStyle = "rgba(255,59,59,0.1)";
      ctx.fillRect(x, y, ts, ts);
      ctx.fillStyle = "#ff3b3b";
      if (vertical) ctx.fillRect(x + ts * 0.42, y, ts * 0.16, ts);
      if (horizontal) ctx.fillRect(x, y + ts * 0.42, ts, ts * 0.16);
      ctx.fillStyle = "#ff7a7a";
      const cap = ts * 0.16;
      if (vertical && !up) ctx.fillRect(x + ts * 0.2, y, ts * 0.6, cap);
      if (vertical && !down) ctx.fillRect(x + ts * 0.2, y + ts - cap, ts * 0.6, cap);
      if (horizontal && !left) ctx.fillRect(x, y + ts * 0.2, cap, ts * 0.6);
      if (horizontal && !right) ctx.fillRect(x + ts - cap, y + ts * 0.2, cap, ts * 0.6);
    } else if (t === Tile.Crusher) {
      ctx.fillStyle = "#7e8db0";
      ctx.fillRect(x + ts * 0.08, y + ts * 0.08, ts * 0.84, ts * 0.62);
      ctx.fillStyle = "#b9c6e6";
      ctx.fillRect(x + ts * 0.08, y + ts * 0.08, ts * 0.84, ts * 0.14);
      ctx.fillStyle = "#e6ecf8";
      ctx.beginPath(); // downward arrow = it slams DOWN
      ctx.moveTo(x + ts * 0.3, y + ts * 0.4);
      ctx.lineTo(x + ts * 0.7, y + ts * 0.4);
      ctx.lineTo(x + ts * 0.5, y + ts * 0.66);
      ctx.closePath();
      ctx.fill();
    }
  }
}
