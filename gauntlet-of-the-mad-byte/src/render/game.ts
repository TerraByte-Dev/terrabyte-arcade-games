/**
 * Gauntlet of the Mad Byte — world renderer (RotMG camera + right-side panel).
 *
 * Draws the frame through the follow/rotate/zoom Camera: zone ground, nexus
 * props (realm portal / vault / box), loot bags, monsters, players, player shots
 * and danmaku (additive glow). On the right: a docked panel with the minimap,
 * HP/MP/XP, and the inventory (equip + backpack + the bag you're standing on).
 * Exposes the inventory slot rects so main can hit-test clicks → moveItem.
 */

import {
  ELEMENT_ACCENT,
  HUB_RETURN_PORTAL,
  INVENTORY_PAGE,
  LOOT_BAG_SLOTS,
  LOOT_PICKUP_RANGE,
  NEXUS_CHAR_NPC,
  NEXUS_HUB_PORTAL,
  NEXUS_MERCHANT,
  NEXUS_MYSTERY_BOX,
  NEXUS_REALM_PORTAL,
  NEXUS_SHRINE,
  NEXUS_VAULT,
  SELL_PRICE,
  PLAYER_HITBOX_RADIUS,
  PLAYER_SPRITE_SIZE,
  ZONE_SIZE
} from "../sim/constants";
import type { ElementId } from "../sim/types";
import { TILE } from "../sim/dungeon-map";
import { DUNGEON_DEFS, dungeonGloryCost, hubPortalLayout } from "../sim/dungeons";
import { ITEM_DEFS, formatMods, itemMods, nextRarity, RARITY_ORDER } from "../sim/items";
import { formatEnch } from "../sim/enchants";
import { CLASS_DEFS } from "../sim/classes";
import { CLASS_IDS, STAT_KEYS, VAULT_SLOTS_MAX, vaultSlotCost, type Account, type ClassId } from "../../shared/account";

const STAT_LABEL: Record<string, string> = { hp: "HP", mp: "MP", att: "ATT", def: "DEF", spd: "SPD", dex: "DEX", vit: "VIT", wis: "WIS" };
import type { Frame } from "../net/client";
import type { ItemLoc, ItemSnap, TradeSnap } from "../../shared/protocol";

/** A char-select hit-rect main.ts maps to selectCharacter/createCharacter. */
export interface CharSelectRect {
  action: "select" | "create";
  index: number;
  classId?: ClassId;
  x: number;
  y: number;
  w: number;
  h: number;
}
import { Camera } from "./camera";
import { drawGlowBullet } from "./glow";
import { SLOT_COLORS, SPRITES } from "./sprite-manifest";
import { loadSprites, type Sprite } from "./sprites";

const SHOT_COLORS: Record<string, string> = { shot: "#66f0ff", spell: "#ffd23b" };
/**
 * RENDER-ONLY multiplier on monster draw size (player feedback: enemies should
 * be bigger / easier to see). The drawn sprite, telegraph ring and hp-bar all
 * scale together; the SIM collision radius (m.radius) is untouched, so hit math
 * and the golden replay are unaffected — monsters just read a touch larger than
 * their hitbox, the standard RotMG convention.
 */
const MONSTER_RENDER_SCALE = 1.6;
/** Status-effect HUD chips (mirror the enemy-bullet effect colors). `icon` is the
 *  1-char glyph for the floating pips above a player's head (no emojis — letters). */
const EFFECT_HUD: Record<string, { label: string; color: string; icon: string }> = {
  paralyze: { label: "PARALYZED", color: "#ffe24d", icon: "P" },
  slow: { label: "SLOWED", color: "#49d6ff", icon: "S" },
  armorBreak: { label: "ARMOR BROKEN", color: "#ffb000", icon: "A" },
  bleed: { label: "BLEEDING", color: "#ff5277", icon: "B" },
  sick: { label: "SICK", color: "#7dff5a", icon: "K" },
  weakness: { label: "WEAKENED", color: "#c98bff", icon: "W" },
  dazed: { label: "DAZED", color: "#ffd24d", icon: "D" },
  blindness: { label: "BLINDED", color: "#9fb0d0", icon: "N" }
};
const RARITY: Record<string, string> = { common: "#8a93b0", uncommon: "#5fe07a", rare: "#66e0ff", epic: "#b066ff", legendary: "#ffd23b" };
/** Per-class minimap tint (matches the body-sprite hues) so a crowd reads by class. */
const CLASS_COLORS: Record<string, string> = { wizard: "#8b97e8", knight: "#cdd6ec", archer: "#7dff9e", priest: "#ffd23b" };
/** Dark per-element floor base (the fill UNDER the tile — reads themed before art lands). */
const ELEMENT_BASE: Record<ElementId, string> = {
  circuit: "#0a141c",
  lava: "#1a0a06",
  water: "#06101f",
  ice: "#0a141a",
  toxic: "#0a160a",
  void: "#100818",
  storm: "#120e1c"
};
const EQUIP_ORDER = ["weapon", "ability", "armor", "ring"] as const;

/** M-menu tabs. */
export type MenuTab = "chars" | "controls" | "stats" | "settings" | "logbook";
/** An M-menu clickable region; `id` encodes the action (e.g. "tab:stats", "play:0",
 *  "create:1:wizard", "toggle:shake", "mm:in", "close"). Parsed by main. */
export interface MenuButton {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A clicked-player context-menu hit-rect (main maps it to teleport / whisper). */
export interface PlayerHitRect {
  slot: number;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
}
/** An open in-canvas player context menu (set by main). */
export interface ContextMenu {
  slot: number;
  name: string;
  /** anchor (device px) where the menu opens. */
  x: number;
  y: number;
}
/** A context-menu button hit-rect (main maps action → teleport / whisper / trade / cancel). */
export interface ContextButton {
  action: "teleport" | "whisper" | "trade" | "cancel";
  slot: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface SlotRect {
  loc: ItemLoc;
  x: number;
  y: number;
  w: number;
  h: number;
  item: ItemSnap | null;
}

export class WorldRenderer {
  private readonly sprites: Map<string, Sprite>;
  /** Hit-test rects from the last frame (for inventory clicks). */
  slots: SlotRect[] = [];
  /** UI scale for this frame (panel + HUD multiply by it; world does not). */
  private u = 1;
  /** Docked panel width this frame (so overlays can size against the world view). */
  private panelW = 0;
  /** Vault contents (set by main, rebuilt from the durable account blob). */
  vault: (ItemSnap | null)[] = [];
  /** Hit-rect for the vault "buy slot" affordance (null when not shown). */
  buyVaultRect: { x: number; y: number; w: number; h: number } | null = null;
  /** Mystery-box reroll buttons (one per rerollable rarity) when standing at the box. Each
   *  carries the 5 backpack indices it would consume (non-enchanted first → keep god-rolls). */
  mysteryRerollRects: { x: number; y: number; w: number; h: number; indices: number[]; rarity: string; next: string }[] = [];
  /** Merchant "sell N [rarity]" buttons (one per rarity you hold non-enchanted gear of) when
   *  standing at the Nexus merchant. Each carries the backpack indices it would sell. */
  merchantSellRects: { x: number; y: number; w: number; h: number; indices: number[]; rarity: string; glory: number }[] = [];
  /** The durable account (chars + currency) for the char-select NPC panel. */
  durable: Account | null = null;
  /** Active character index (from SelfSnap.charIndex). */
  activeChar = 0;
  /** Char-select hit-rects from the last frame (main maps clicks → select/create). */
  charSelectRects: CharSelectRect[] = [];
  /** The carried item while dragging an inventory slot (drawn at the cursor). */
  dragGhost: { key: string; x: number; y: number } | null = null;
  /** Other-player hit-rects on the MINIMAP this frame (main → context menu). */
  minimapPlayerRects: PlayerHitRect[] = [];
  /** Other-player hit-rects in the WORLD this frame (Nexus only; main → context menu). */
  worldPlayerRects: PlayerHitRect[] = [];
  /** The open player context menu (set by main), or null. */
  contextMenu: ContextMenu | null = null;
  /** Context-menu button hit-rects this frame (main → teleport / whisper / cancel). */
  contextButtons: ContextButton[] = [];
  /** Live "alive glory" Hall-of-Fame (top players), set by main from the server's hof push. */
  hof: { name: string; glory: number; level: number; classId: string }[] = [];
  /** The death leaderboard (top glory-deaths), set by main from the gossiped board. */
  deathBoard: { name: string; glory: number; level: number; classId?: string }[] = [];
  /** Active trade-window state (set by main), or null. */
  trade: TradeSnap | null = null;
  /** Whether a trade can be initiated here (Nexus) — gates the menu's Trade option. */
  canTrade = false;
  /** Trade-overlay button hit-rects this frame (main → confirm / cancel). */
  tradeButtons: { action: "confirm" | "cancel"; x: number; y: number; w: number; h: number }[] = [];
  /** Your-offer item hit-rects this frame (main → pull a backpack index back out of the offer). */
  tradeOfferRects: { index: number; x: number; y: number; w: number; h: number }[] = [];
  /** Which backpack page (0 = regular bag, 1 = extension) the panel shows. Set by main. */
  backpackPage = 0;
  /** Minimap zoom (1 = whole zone; higher = zoomed into the player). Set by main. */
  minimapZoom = 3;
  /** UI button hit-rects from the last frame (minimap +/-, stats, …) for main to click. */
  uiButtons: { id: string; x: number; y: number; w: number; h: number }[] = [];
  /** The "stats" button rect (hover → the 8-stat popup). */
  private statsBtnRect: { x: number; y: number; w: number; h: number } | null = null;
  /** Account ledger for the Nexus stats panel (set by main from localStorage). */
  account: { fame: number; bestLife: number; highestLevel: number; graveyard: unknown[] } | null = null;
  /** Cursor position (device px) for the item-stat hover tooltip, or null. */
  hoverPoint: { x: number; y: number } | null = null;
  /** Cursor position (device px) to draw the neon aim crosshair at, or null (hide it).
   *  Set by main only over the world viewport in a combat zone (canvas cursor:none there). */
  crosshair: { x: number; y: number } | null = null;
  /** M-menu (Nexus-only in-game menu) state, set by main each frame. */
  menuOpen = false;
  menuTab: MenuTab = "chars";
  menuSettings: { shake: boolean } = { shake: true };
  /** M-menu button hit-rects this frame (main hit-tests; the id encodes the action). */
  menuButtons: MenuButton[] = [];
  /** Kill-pop particles (world-space expanding rings on monster death). */
  private pops: { x: number; y: number; bornMs: number; color: string }[] = [];
  /** Last frame's monster world positions, for death detection → pops. */
  private lastMon = new Map<number, { x: number; y: number }>();
  private lastZone = "";

  constructor() {
    this.sprites = loadSprites(SPRITES);
  }

  render(ctx: CanvasRenderingContext2D, w: number, h: number, frame: Frame, cam: Camera): void {
    this.u = cam.uiScale;
    this.panelW = cam.panelW;
    this.detectKills(frame);
    this.worldPlayerRects = [];
    this.tradeButtons = [];
    this.tradeOfferRects = [];
    const viewW = w - cam.panelW;
    ctx.fillStyle = "#04050b";
    ctx.fillRect(0, 0, w, h);

    // --- world (clipped to the view region) ---
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, viewW, h);
    ctx.clip();
    this.drawGround(ctx, w, h, frame, cam);
    if (frame.zoneKind === "dungeon") this.drawWalls(ctx, w, h, frame, cam);
    if (frame.zoneKind === "nexus") this.drawNexusProps(ctx, w, h, frame, cam);
    else if (frame.zoneKind === "hub") this.drawHubPortals(ctx, w, h, frame, cam);
    else this.drawZonePortals(ctx, w, h, frame, cam);
    this.drawLoot(ctx, w, h, frame, cam);
    this.drawMonsters(ctx, w, h, frame, cam);
    this.drawPlayers(ctx, w, h, frame, cam);
    this.drawGlow(ctx, w, h, frame, cam);
    this.drawFx(ctx, w, h, frame, cam);
    ctx.restore();

    // --- BLINDNESS: a heavy vignette over the playfield (panel stays readable) ---
    this.drawBlindness(ctx, viewW, h, frame);

    // --- right panel ---
    this.drawPanel(ctx, w, h, frame, cam);
    // --- top-center boss bar (only while a boss is in the zone) ---
    this.drawBossBar(ctx, w, frame, cam);
    // --- off-screen boss arrow (point players toward the biome god) ---
    this.drawBossIndicator(ctx, w, h, frame, cam);
    // --- mystery-box reroll panel (Nexus, standing at the box) ---
    this.drawMysteryBox(ctx, w, h, frame);
    // --- merchant sell panel (Nexus, standing at the merchant) ---
    this.drawMerchant(ctx, w, h, frame);
    // --- item-stat tooltip (hover any inventory/vault/bag slot) ---
    this.drawTooltip(ctx, h);
    // --- 8-stat popup (hover the stats button) ---
    this.drawStatsPopup(ctx, frame);
    // --- trade overlay (your offer vs theirs + confirm/cancel) ---
    if (this.trade) this.drawTradeOverlay(ctx, w, h, frame);
    // --- drag-and-drop ghost (carried item at the cursor) ---
    if (this.dragGhost) {
      const sp = this.sprites.get(this.dragGhost.key);
      if (sp) sp.draw(ctx, this.dragGhost.x, this.dragGhost.y, Math.round(40 * this.u), 0, 0.85);
    }
    // --- player context menu (teleport / whisper / trade), topmost ---
    this.drawContextMenu(ctx, w, h);
    // --- neon aim crosshair at the cursor (combat zones; canvas cursor:none) ---
    this.drawCrosshair(ctx, frame);
    // --- M menu (Nexus-only in-game menu), above everything ---
    this.drawMenu(ctx, w, h, frame, cam);
  }

  /**
   * A big neon aim reticle drawn at the cursor over the world (HUD space, device
   * px). Replaces the old self hitbox-dot + facing line. 4 ticks with a center
   * gap + a thin ring + a center dot, party/class-accent color, additive glow.
   * main sets `crosshair` only when the cursor is over the world in a combat zone
   * (and sets the canvas `cursor:none` there), so we just draw when it's present.
   */
  private drawCrosshair(ctx: CanvasRenderingContext2D, frame: Frame): void {
    const c = this.crosshair;
    if (!c) return;
    const color = CLASS_COLORS[frame.self.classId] ?? "#66f0ff";
    const R = Math.round(18 * this.u); // outer reach
    const gap = Math.round(6 * this.u); // center gap (so the aimed pixel stays visible)
    const pulse = 0.5 + 0.5 * Math.sin(performance.now() / 320);
    ctx.save();
    ctx.translate(c.x, c.y);
    ctx.globalCompositeOperation = "lighter";
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    // 4 ticks (N/S/E/W) with a center gap
    ctx.lineWidth = Math.max(1.5, 2 * this.u);
    ctx.globalAlpha = 0.95;
    ctx.beginPath();
    ctx.moveTo(0, -gap); ctx.lineTo(0, -R);
    ctx.moveTo(0, gap); ctx.lineTo(0, R);
    ctx.moveTo(-gap, 0); ctx.lineTo(-R, 0);
    ctx.moveTo(gap, 0); ctx.lineTo(R, 0);
    ctx.stroke();
    // thin ring
    ctx.globalAlpha = 0.35 + 0.3 * pulse;
    ctx.lineWidth = Math.max(1, 1.3 * this.u);
    ctx.beginPath();
    ctx.arc(0, 0, R * 0.62, 0, Math.PI * 2);
    ctx.stroke();
    // center dot
    ctx.globalAlpha = 0.9;
    ctx.beginPath();
    ctx.arc(0, 0, Math.max(1, 1.6 * this.u), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  /**
   * The Nexus-only in-game menu (M). Esc stays the global Arcade HOME overlay;
   * this is the game's own hub for switching characters, controls, a stat sheet,
   * and settings. Renders from data the renderer already holds (durable account +
   * frame.self) and registers hit-rects in menuButtons for main to act on.
   */
  private drawMenu(ctx: CanvasRenderingContext2D, w: number, h: number, frame: Frame, cam: Camera): void {
    void cam;
    this.menuButtons = [];
    if (!this.menuOpen) return;
    const u = this.u;
    ctx.fillStyle = "rgba(4,5,11,0.74)";
    ctx.fillRect(0, 0, w, h);
    const pw = Math.min(w - Math.round(80 * u), Math.round(720 * u));
    const ph = Math.min(h - Math.round(80 * u), Math.round(540 * u));
    const px = Math.round((w - pw) / 2);
    const py = Math.round((h - ph) / 2);
    ctx.fillStyle = "#0b1326";
    ctx.fillRect(px, py, pw, ph);
    ctx.strokeStyle = "#2a3a63";
    ctx.lineWidth = 2;
    ctx.strokeRect(px + 1, py + 1, pw - 2, ph - 2);
    ctx.fillStyle = "#cdd6ec";
    ctx.font = `bold ${Math.round(19 * u)}px monospace`;
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.fillText("GAUNTLET — MENU", px + 20 * u, py + 32 * u);
    // close button
    const cs = Math.round(28 * u);
    const cbx = px + pw - cs - Math.round(14 * u);
    const cby = py + Math.round(12 * u);
    ctx.fillStyle = "#3a1320";
    ctx.fillRect(cbx, cby, cs, cs);
    ctx.strokeStyle = "#ff6b6b";
    ctx.lineWidth = 1;
    ctx.strokeRect(cbx + 0.5, cby + 0.5, cs - 1, cs - 1);
    ctx.fillStyle = "#ff9aa8";
    ctx.font = `bold ${Math.round(16 * u)}px monospace`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("✕", cbx + cs / 2, cby + cs / 2 + 1);
    this.menuButtons.push({ id: "close", x: cbx, y: cby, w: cs, h: cs });
    ctx.textBaseline = "alphabetic";
    // tab row
    const tabs: [MenuTab, string][] = [["chars", "Characters"], ["controls", "Controls"], ["stats", "Stats"], ["logbook", "Logbook"], ["settings", "Settings"]];
    const tabY = py + Math.round(50 * u);
    const tabH = Math.round(30 * u);
    let tx = px + Math.round(18 * u);
    ctx.font = `bold ${Math.round(12 * u)}px monospace`;
    for (const [id, label] of tabs) {
      const tw = Math.round(ctx.measureText(label).width + 24 * u);
      const active = this.menuTab === id;
      ctx.fillStyle = active ? "#1d2c52" : "#0e1830";
      ctx.fillRect(tx, tabY, tw, tabH);
      ctx.strokeStyle = active ? "#5b8cff" : "#26365e";
      ctx.lineWidth = 1;
      ctx.strokeRect(tx + 0.5, tabY + 0.5, tw - 1, tabH - 1);
      ctx.fillStyle = active ? "#dce8ff" : "#8a97c0";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(label, tx + tw / 2, tabY + tabH / 2 + 1);
      this.menuButtons.push({ id: `tab:${id}`, x: tx, y: tabY, w: tw, h: tabH });
      tx += tw + Math.round(8 * u);
    }
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    const cax = px + Math.round(22 * u);
    const cay = tabY + tabH + Math.round(26 * u);
    const caw = pw - Math.round(44 * u);
    if (this.menuTab === "chars") this.drawMenuChars(ctx, cax, cay, caw, u);
    else if (this.menuTab === "controls") this.drawMenuControls(ctx, cax, cay, u);
    else if (this.menuTab === "stats") this.drawMenuStats(ctx, cax, cay, caw, frame, u);
    else if (this.menuTab === "logbook") this.drawMenuLogbook(ctx, cax, cay, caw, py + ph, u);
    else this.drawMenuSettings(ctx, cax, cay, u);
  }

  private drawMenuChars(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, u: number): void {
    ctx.font = `${Math.round(13 * u)}px monospace`;
    ctx.fillStyle = "#9fb0d0";
    ctx.textAlign = "left";
    ctx.fillText("Switch between your two characters, or roll a new one:", x, y);
    let cy = y + Math.round(22 * u);
    const rowH = Math.round(66 * u);
    for (let i = 0; i < 2; i += 1) {
      const ch = this.durable?.characters?.[i] ?? null;
      ctx.fillStyle = "#0e1830";
      ctx.fillRect(x, cy, w, rowH);
      ctx.strokeStyle = "#26365e";
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 0.5, cy + 0.5, w - 1, rowH - 1);
      if (ch) {
        const active = i === this.activeChar;
        ctx.fillStyle = CLASS_COLORS[ch.classId] ?? "#cdd6ec";
        ctx.font = `bold ${Math.round(15 * u)}px monospace`;
        ctx.textAlign = "left";
        ctx.fillText(`${CLASS_DEFS[ch.classId]?.name ?? ch.classId}  ·  L${ch.level}`, x + 14 * u, cy + 26 * u);
        ctx.fillStyle = "#8a97c0";
        ctx.font = `${Math.round(11 * u)}px monospace`;
        ctx.fillText(`glory ${Math.round(ch.glory ?? 0)}`, x + 14 * u, cy + 46 * u);
        const bw = Math.round(110 * u);
        const bh = Math.round(34 * u);
        const bx = x + w - bw - Math.round(14 * u);
        const by = cy + (rowH - bh) / 2;
        if (active) {
          ctx.fillStyle = "#163a22";
          ctx.fillRect(bx, by, bw, bh);
          ctx.strokeStyle = "#7dff9e";
          ctx.strokeRect(bx + 0.5, by + 0.5, bw - 1, bh - 1);
          ctx.fillStyle = "#7dff9e";
          ctx.font = `bold ${Math.round(12 * u)}px monospace`;
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText("ACTIVE", bx + bw / 2, by + bh / 2 + 1);
        } else {
          ctx.fillStyle = "#1d2c52";
          ctx.fillRect(bx, by, bw, bh);
          ctx.strokeStyle = "#5b8cff";
          ctx.strokeRect(bx + 0.5, by + 0.5, bw - 1, bh - 1);
          ctx.fillStyle = "#dce8ff";
          ctx.font = `bold ${Math.round(12 * u)}px monospace`;
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText("PLAY", bx + bw / 2, by + bh / 2 + 1);
          this.menuButtons.push({ id: `play:${i}`, x: bx, y: by, w: bw, h: bh });
        }
        ctx.textAlign = "left";
        ctx.textBaseline = "alphabetic";
      } else {
        ctx.fillStyle = "#8a97c0";
        ctx.font = `${Math.round(12 * u)}px monospace`;
        ctx.textAlign = "left";
        ctx.fillText("Empty slot — roll a class:", x + 14 * u, cy + 22 * u);
        const bw = Math.round(74 * u);
        const bh = Math.round(26 * u);
        const gap = Math.round(8 * u);
        let bx = x + 14 * u;
        const by = cy + Math.round(34 * u);
        for (const cid of CLASS_IDS) {
          ctx.fillStyle = "#102043";
          ctx.fillRect(bx, by, bw, bh);
          ctx.strokeStyle = CLASS_COLORS[cid] ?? "#5b8cff";
          ctx.strokeRect(bx + 0.5, by + 0.5, bw - 1, bh - 1);
          ctx.fillStyle = CLASS_COLORS[cid] ?? "#dce8ff";
          ctx.font = `bold ${Math.round(11 * u)}px monospace`;
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText(CLASS_DEFS[cid]?.name ?? cid, bx + bw / 2, by + bh / 2 + 1);
          this.menuButtons.push({ id: `create:${i}:${cid}`, x: bx, y: by, w: bw, h: bh });
          bx += bw + gap;
        }
        ctx.textAlign = "left";
        ctx.textBaseline = "alphabetic";
      }
      cy += rowH + Math.round(12 * u);
    }
  }

  private drawMenuControls(ctx: CanvasRenderingContext2D, x: number, y: number, u: number): void {
    const lines: [string, string][] = [
      ["WASD / Arrows", "move"],
      ["Mouse", "aim · hold left-click to fire"],
      ["Right-click / Space", "class ability"],
      ["O / P", "zoom out / in"],
      ["Q / E", "rotate the view"],
      ["R", "return to the Nexus"],
      ["Click an item", "equip · drink · take from a bag"],
      ["Drag item → world", "drop it on the ground (others can grab it)"],
      ["Right-click a player", "teleport · whisper · trade"],
      ["M", "this menu (Nexus only)"],
      ["Esc", "Arcade HOME overlay"]
    ];
    ctx.font = `${Math.round(13 * u)}px monospace`;
    ctx.textBaseline = "alphabetic";
    let cy = y;
    for (const [k, v] of lines) {
      ctx.textAlign = "left";
      ctx.fillStyle = "#7dd3ff";
      ctx.fillText(k, x, cy);
      ctx.fillStyle = "#cdd6ec";
      ctx.fillText(v, x + Math.round(190 * u), cy);
      cy += Math.round(25 * u);
    }
  }

  private drawMenuStats(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, frame: Frame, u: number): void {
    const s = frame.self;
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.font = `bold ${Math.round(15 * u)}px monospace`;
    ctx.fillStyle = CLASS_COLORS[s.classId] ?? "#cdd6ec";
    ctx.fillText(`${CLASS_DEFS[s.classId]?.name ?? s.classId} · Level ${s.level}`, x, y);
    let cy = y + Math.round(26 * u);
    ctx.font = `${Math.round(13 * u)}px monospace`;
    const rows: [string, string][] = [
      ["HP", `${Math.ceil(s.hp)} / ${s.maxHp}`],
      ["MP", `${Math.ceil(s.mp)} / ${s.maxMp}`],
      ["XP", s.level >= 20 ? "MAX LEVEL" : `${Math.floor(s.xp)} / ${s.xpNext}`],
      ["Glory (life)", `${Math.round(s.glory)}`],
      ["Glory ◈ (bank)", `${Math.round(s.gloryCurrency)}`]
    ];
    for (const [k, v] of rows) {
      ctx.fillStyle = "#8a97c0";
      ctx.fillText(k, x, cy);
      ctx.fillStyle = "#e8edf6";
      ctx.fillText(v, x + Math.round(170 * u), cy);
      cy += Math.round(21 * u);
    }
    cy += Math.round(8 * u);
    ctx.fillStyle = "#7a86a8";
    ctx.fillText("STATS  (current / cap)", x, cy);
    cy += Math.round(20 * u);
    const caps = CLASS_DEFS[s.classId]?.caps;
    const colW = Math.round(w / 2);
    let idx = 0;
    for (const k of STAT_KEYS) {
      const col = idx % 2;
      const rowI = Math.floor(idx / 2);
      const sx = x + col * colW;
      const sy = cy + rowI * Math.round(21 * u);
      ctx.fillStyle = "#8a97c0";
      ctx.fillText(STAT_LABEL[k] ?? k, sx, sy);
      ctx.fillStyle = "#e8edf6";
      ctx.fillText(`${s.total[k]}${caps ? " / " + caps[k] : ""}`, sx + Math.round(62 * u), sy);
      idx += 1;
    }
    cy += Math.ceil(STAT_KEYS.length / 2) * Math.round(21 * u) + Math.round(12 * u);
    if (this.durable) {
      ctx.fillStyle = "#8a97c0";
      ctx.fillText(`Vault: ${this.durable.vaultSlots} slots    Deepest: L${this.durable.deepestLevel}    Fame: ${Math.round(this.durable.fame)}`, x, cy);
    }
  }

  /**
   * Collection logbook ("pokedex"): an icon grid of every gear item, greyed until
   * discovered, with a ×count badge + rarity border. Reads `discovered` straight
   * off the durable account blob the client already holds (no snap growth). Hovering
   * a cell shows its name + count + where it dropped.
   */
  private drawMenuLogbook(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, panelBottom: number, u: number): void {
    const discovered = this.durable?.discovered ?? {};
    const gear = ITEM_DEFS.filter((d) => d.kind === "gear");
    const got = gear.filter((d) => (discovered[d.key]?.count ?? 0) > 0).length;
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.font = `${Math.round(13 * u)}px monospace`;
    ctx.fillStyle = "#9fb0d0";
    ctx.fillText(`Gear discovered: ${got} / ${gear.length}   ·   drops log themselves as you collect`, x, y);
    const cell = Math.round(46 * u);
    const gap = Math.round(8 * u);
    const cols = Math.max(1, Math.floor((w + gap) / (cell + gap)));
    const gridTop = y + Math.round(16 * u);
    let hovered: (typeof gear)[number] | null = null;
    const pt = this.hoverPoint;
    for (let i = 0; i < gear.length; i += 1) {
      const d = gear[i];
      const cx = x + (i % cols) * (cell + gap);
      const cyc = gridTop + Math.floor(i / cols) * (cell + gap);
      const entry = discovered[d.key];
      const known = (entry?.count ?? 0) > 0;
      const hit = !!pt && pt.x >= cx && pt.x <= cx + cell && pt.y >= cyc && pt.y <= cyc + cell;
      if (hit && known) hovered = d;
      ctx.fillStyle = known ? "#10182e" : "#0a0e1a";
      ctx.fillRect(cx, cyc, cell, cell);
      ctx.strokeStyle = known ? RARITY[d.rarity] ?? "#2a3a63" : "#1c2742";
      ctx.lineWidth = known ? 2 : 1;
      ctx.strokeRect(cx + 0.5, cyc + 0.5, cell - 1, cell - 1);
      if (known) {
        const sp = this.sprites.get(d.key);
        if (sp) sp.draw(ctx, cx + cell / 2, cyc + cell / 2, Math.round(cell * 0.7));
        const c = entry?.count ?? 0;
        ctx.fillStyle = "#cdd6ec";
        ctx.font = `bold ${Math.round(10 * u)}px monospace`;
        ctx.textAlign = "right";
        ctx.fillText(`×${c > 99 ? "99+" : c}`, cx + cell - 3, cyc + cell - 4);
      } else {
        ctx.fillStyle = "#46557e";
        ctx.font = `bold ${Math.round(18 * u)}px monospace`;
        ctx.textAlign = "center";
        ctx.fillText("?", cx + cell / 2, cyc + cell / 2 + Math.round(6 * u));
      }
    }
    // hovered detail line near the bottom of the menu panel
    if (hovered) {
      const e = discovered[hovered.key];
      const srcLabel = (e?.sources ?? []).map((s) => DUNGEON_DEFS[s]?.name ?? s.toUpperCase()).join(", ") || "—";
      ctx.textAlign = "left";
      ctx.fillStyle = RARITY[hovered.rarity] ?? "#cdd6ec";
      ctx.font = `bold ${Math.round(13 * u)}px monospace`;
      ctx.fillText(`${hovered.name}  ×${e?.count ?? 0}`, x, panelBottom - Math.round(34 * u));
      ctx.fillStyle = "#8a97c0";
      ctx.font = `${Math.round(11 * u)}px monospace`;
      ctx.fillText(`from: ${srcLabel}`, x, panelBottom - Math.round(18 * u));
    }
  }

  private drawMenuSettings(ctx: CanvasRenderingContext2D, x: number, y: number, u: number): void {
    ctx.font = `${Math.round(13 * u)}px monospace`;
    ctx.textBaseline = "alphabetic";
    let cy = y + Math.round(4 * u);
    // screen-shake toggle
    ctx.textAlign = "left";
    ctx.fillStyle = "#cdd6ec";
    ctx.fillText("Screen shake", x, cy);
    const on = this.menuSettings.shake;
    const tgW = Math.round(72 * u);
    const tgH = Math.round(26 * u);
    const tgx = x + Math.round(210 * u);
    const tgy = cy - Math.round(18 * u);
    ctx.fillStyle = on ? "#163a22" : "#3a1320";
    ctx.fillRect(tgx, tgy, tgW, tgH);
    ctx.strokeStyle = on ? "#7dff9e" : "#ff6b6b";
    ctx.lineWidth = 1;
    ctx.strokeRect(tgx + 0.5, tgy + 0.5, tgW - 1, tgH - 1);
    ctx.fillStyle = on ? "#7dff9e" : "#ff9aa8";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(on ? "ON" : "OFF", tgx + tgW / 2, tgy + tgH / 2 + 1);
    this.menuButtons.push({ id: "toggle:shake", x: tgx, y: tgy, w: tgW, h: tgH });
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    cy += Math.round(40 * u);
    // minimap zoom −/+
    ctx.fillStyle = "#cdd6ec";
    ctx.fillText("Minimap zoom", x, cy);
    const bw = Math.round(30 * u);
    const bh = Math.round(26 * u);
    const by = cy - Math.round(18 * u);
    const mox = x + Math.round(210 * u);
    const plx = mox + bw + Math.round(46 * u);
    for (const [bx, lbl, id] of [[mox, "−", "mm:out"], [plx, "+", "mm:in"]] as [number, string, string][]) {
      ctx.fillStyle = "#102043";
      ctx.fillRect(bx, by, bw, bh);
      ctx.strokeStyle = "#5b8cff";
      ctx.strokeRect(bx + 0.5, by + 0.5, bw - 1, bh - 1);
      ctx.fillStyle = "#dce8ff";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(lbl, bx + bw / 2, by + bh / 2 + 1);
      this.menuButtons.push({ id, x: bx, y: by, w: bw, h: bh });
    }
    ctx.fillStyle = "#e8edf6";
    ctx.fillText(`${this.minimapZoom}`, mox + bw + Math.round(22 * u), by + bh / 2 + 1);
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    cy += Math.round(42 * u);
    // placeholders (room for future settings, per the spec)
    ctx.fillStyle = "#5e6a8c";
    ctx.fillText("Sound FX            — coming soon", x, cy);
    cy += Math.round(24 * u);
    ctx.fillText("Music               — coming soon", x, cy);
  }

  /** The trade window: your offer vs the partner's, confirm latches, confirm/cancel. */
  private drawTradeOverlay(ctx: CanvasRenderingContext2D, w: number, h: number, frame: Frame): void {
    const t = this.trade;
    if (!t) return;
    const u = this.u;
    const viewW = w - this.panelW;
    const boxW = Math.min(Math.round(460 * u), viewW - Math.round(20 * u));
    const boxH = Math.round(300 * u);
    const bx = Math.round((viewW - boxW) / 2);
    const by = Math.round(h * 0.16);
    ctx.fillStyle = "rgba(8,12,24,0.97)";
    ctx.fillRect(bx, by, boxW, boxH);
    ctx.strokeStyle = "#b066ff";
    ctx.lineWidth = 2;
    ctx.strokeRect(bx + 0.5, by + 0.5, boxW - 1, boxH - 1);
    ctx.textAlign = "center";
    ctx.fillStyle = "#cbb3ff";
    ctx.font = `bold ${Math.round(16 * u)}px monospace`;
    ctx.fillText(`⇄ TRADE — ${t.partnerName.slice(0, 14)}`, bx + boxW / 2, by + Math.round(22 * u));

    const colW = Math.round((boxW - 36 * u) / 2);
    const slotSz = Math.round(40 * u);
    const gap = Math.round(6 * u);
    const gridY = by + Math.round(56 * u);
    const colLX = bx + Math.round(12 * u);
    const colRX = bx + boxW - Math.round(12 * u) - colW;
    ctx.font = `${Math.round(11 * u)}px monospace`;
    ctx.textAlign = "left";
    ctx.fillStyle = t.yourConfirmed ? "#7dff9e" : "#9fb0d0";
    ctx.fillText(`YOU OFFER ${t.yourConfirmed ? "✓" : ""}`, colLX, gridY - Math.round(8 * u));
    ctx.fillStyle = t.partnerConfirmed ? "#7dff9e" : "#9fb0d0";
    ctx.fillText(`THEY OFFER ${t.partnerConfirmed ? "✓" : ""}`, colRX, gridY - Math.round(8 * u));

    // your offer (resolve indices against your backpack) — click an item to pull it back
    const mine = t.yourOffer.map((i) => frame.self.inv.backpack[i] ?? null);
    for (let i = 0; i < 8; i += 1) {
      const x = colLX + (i % 4) * (slotSz + gap);
      const yy = gridY + Math.floor(i / 4) * (slotSz + gap);
      const item = mine[i] ?? null;
      this.drawSlot(ctx, x, yy, slotSz, item, "");
      if (item) this.tradeOfferRects.push({ index: t.yourOffer[i], x, y: yy, w: slotSz, h: slotSz });
    }
    // their offer (read-only display)
    for (let i = 0; i < 8; i += 1) {
      const x = colRX + (i % 4) * (slotSz + gap);
      const yy = gridY + Math.floor(i / 4) * (slotSz + gap);
      this.drawSlot(ctx, x, yy, slotSz, t.partnerOffer[i] ?? null, "");
    }

    // hint + confirm/cancel buttons
    ctx.textAlign = "center";
    ctx.fillStyle = "#7a86a8";
    ctx.font = `${Math.round(10 * u)}px monospace`;
    ctx.fillText("click a BACKPACK item to add/remove · changing an offer clears both ✓", bx + boxW / 2, by + boxH - Math.round(54 * u));
    const btnW = Math.round(150 * u);
    const btnH = Math.round(30 * u);
    const btnY = by + boxH - Math.round(42 * u);
    const confirmX = bx + boxW / 2 - btnW - Math.round(8 * u);
    const cancelX = bx + boxW / 2 + Math.round(8 * u);
    this.tradeBtn(ctx, "confirm", confirmX, btnY, btnW, btnH, t.yourConfirmed ? "✓ CONFIRMED" : "CONFIRM", t.yourConfirmed ? "#1c5c34" : "#2a6e44", "#7dff9e");
    this.tradeBtn(ctx, "cancel", cancelX, btnY, btnW, btnH, "CANCEL", "#5a2230", "#ff8b9d");
    ctx.textAlign = "left";
  }

  private tradeBtn(ctx: CanvasRenderingContext2D, action: "confirm" | "cancel", x: number, y: number, w: number, h: number, label: string, fill: string, edge: string): void {
    const u = this.u;
    const pt = this.hoverPoint;
    const hot = !!pt && pt.x >= x && pt.x <= x + w && pt.y >= y && pt.y <= y + h;
    ctx.fillStyle = hot ? edge : fill;
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = edge;
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
    ctx.fillStyle = hot ? "#0a0e1c" : "#e8edf6";
    ctx.font = `bold ${Math.round(12 * u)}px monospace`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, x + w / 2, y + h / 2);
    ctx.textBaseline = "alphabetic";
    this.tradeButtons.push({ action, x, y, w, h });
  }

  /** The in-canvas player context menu (Teleport / Whisper / Cancel) + hit-rects. */
  private drawContextMenu(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    const m = this.contextMenu;
    if (!m) return;
    const u = this.u;
    const bw = Math.round(154 * u);
    const rowH = Math.round(26 * u);
    const headH = Math.round(24 * u);
    // Trade is only offered in the Nexus (where trading is allowed).
    const actions: ContextButton["action"][] = this.canTrade ? ["teleport", "whisper", "trade", "cancel"] : ["teleport", "whisper", "cancel"];
    const bh = headH + actions.length * rowH + Math.round(6 * u);
    const bx = Math.max(6, Math.min(w - bw - 6, m.x));
    const by = Math.max(6, Math.min(h - bh - 6, m.y));
    ctx.fillStyle = "rgba(10,14,28,0.98)";
    ctx.fillRect(bx, by, bw, bh);
    ctx.strokeStyle = "#5a6ea0";
    ctx.lineWidth = 1;
    ctx.strokeRect(bx + 0.5, by + 0.5, bw - 1, bh - 1);
    ctx.fillStyle = "#cbd5ec";
    ctx.font = `bold ${Math.round(11 * u)}px monospace`;
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.fillText(m.name.slice(0, 16), bx + Math.round(9 * u), by + Math.round(16 * u));
    const labels: Record<ContextButton["action"], string> = { teleport: "▸ Teleport", whisper: "✎ Whisper", trade: "⇄ Trade", cancel: "✕ Cancel" };
    const pt = this.hoverPoint;
    let ry = by + headH;
    for (const action of actions) {
      const ix = bx + Math.round(4 * u);
      const iw = bw - Math.round(8 * u);
      const ih = rowH - Math.round(3 * u);
      const hot = !!pt && pt.x >= ix && pt.x <= ix + iw && pt.y >= ry && pt.y <= ry + ih;
      ctx.fillStyle = hot ? "rgba(120,160,255,0.3)" : "rgba(30,40,64,0.6)";
      ctx.fillRect(ix, ry, iw, ih);
      ctx.fillStyle = action === "cancel" ? "#9fb0d0" : "#e8edf6";
      ctx.font = `${Math.round(12 * u)}px monospace`;
      ctx.textBaseline = "middle";
      ctx.fillText(labels[action], ix + Math.round(10 * u), ry + ih / 2);
      ctx.textBaseline = "alphabetic";
      this.contextButtons.push({ action, slot: m.slot, x: ix, y: ry, w: iw, h: ih });
      ry += rowH;
    }
  }

  /** Top-center boss bar: segmented HP + combo notches that flare on stagger. */
  /**
   * Player feedback: "a small indicator pointing towards the quest/dungeon boss."
   * Draws an arrow clamped to the view edge pointing at the NEAREST boss whenever
   * it's off-screen (when it's on-screen the sprite + boss bar are enough).
   */
  private drawBossIndicator(ctx: CanvasRenderingContext2D, w: number, h: number, frame: Frame, cam: Camera): void {
    const bosses = frame.monsters.filter((m) => m.boss);
    if (bosses.length === 0) return;
    let boss = bosses[0];
    let best = Infinity;
    for (const b of bosses) {
      const d = Math.hypot(b.x - frame.selfX, b.y - frame.selfY);
      if (d < best) {
        best = d;
        boss = b;
      }
    }
    const u = this.u;
    const viewW = w - cam.panelW;
    const { cx, cy } = cam.center(w, h);
    const sp = this.w2s(cam, frame, boss.x, boss.y, w, h);
    const margin = Math.round(42 * u);
    if (sp.x >= margin && sp.x <= viewW - margin && sp.y >= margin && sp.y <= h - margin) return; // on-screen
    const ang = Math.atan2(sp.y - cy, sp.x - cx);
    const halfW = viewW / 2 - margin;
    const halfH = h / 2 - margin;
    const tc = Math.abs(Math.cos(ang)) < 1e-4 ? Infinity : Math.abs(halfW / Math.cos(ang));
    const ts = Math.abs(Math.sin(ang)) < 1e-4 ? Infinity : Math.abs(halfH / Math.sin(ang));
    const t = Math.min(tc, ts);
    const mx = cx + Math.cos(ang) * t;
    const my = cy + Math.sin(ang) * t;
    ctx.save();
    ctx.translate(mx, my);
    ctx.rotate(ang);
    ctx.globalAlpha = 0.9;
    ctx.fillStyle = "#ff5bd0";
    const s = Math.round(13 * u);
    ctx.beginPath();
    ctx.moveTo(s, 0);
    ctx.lineTo(-s, -s * 0.72);
    ctx.lineTo(-s, s * 0.72);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    const label = boss.type === "k3rn3l" ? "K3RN3L" : "CHKDSK";
    ctx.globalAlpha = 1;
    ctx.fillStyle = "#ffd6f5";
    ctx.font = `bold ${Math.round(10 * u)}px monospace`;
    ctx.textAlign = "center";
    ctx.fillText(label, cx + Math.cos(ang) * (t - Math.round(24 * u)), cy + Math.sin(ang) * (t - Math.round(24 * u)));
    ctx.textAlign = "left";
  }

  private drawBossBar(ctx: CanvasRenderingContext2D, w: number, frame: Frame, cam: Camera): void {
    const boss = frame.boss;
    if (!boss) return;
    const u = this.u;
    const viewW = w - cam.panelW;
    const bw = Math.min(viewW * 0.62, 560 * u);
    const bx = (viewW - bw) / 2;
    const by = Math.round(20 * u);
    const bh = Math.round(20 * u);

    ctx.textAlign = "center";
    ctx.fillStyle = boss.staggered ? "#ffd23b" : "#ff8b9d";
    ctx.font = `bold ${Math.round(15 * u)}px monospace`;
    ctx.fillText(`${boss.name}${boss.staggered ? "  ▸ STAGGERED ◂" : ""}`, bx + bw / 2, by - 5 * u);

    ctx.fillStyle = "rgba(0,0,0,0.62)";
    ctx.fillRect(bx, by, bw, bh);
    const frac = boss.maxHp ? Math.max(0, boss.hp / boss.maxHp) : 0;
    ctx.fillStyle = boss.staggered ? "#ffe27a" : "#ff4d6d";
    ctx.fillRect(bx, by, bw * frac, bh);
    // phase dividers
    ctx.strokeStyle = "rgba(255,255,255,0.22)";
    ctx.lineWidth = 1;
    for (let i = 1; i < boss.phases; i += 1) {
      const x = bx + bw * (i / boss.phases);
      ctx.beginPath();
      ctx.moveTo(x, by);
      ctx.lineTo(x, by + bh);
      ctx.stroke();
    }
    ctx.strokeStyle = boss.staggered ? "#ffd23b" : "rgba(255,140,160,0.7)";
    ctx.lineWidth = 2;
    ctx.strokeRect(bx + 0.5, by + 0.5, bw - 1, bh - 1);
    ctx.fillStyle = "rgba(255,255,255,0.9)";
    ctx.font = `${Math.round(11 * u)}px monospace`;
    ctx.fillText(`${Math.ceil(boss.hp)} / ${boss.maxHp}   ·   phase ${boss.phase + 1}/${boss.phases}`, bx + bw / 2, by + bh / 2 + 4 * u);

    // combo notches — fill as the combo lands, all flare during stagger
    const total = Math.max(1, boss.notchesTotal);
    const notchW = Math.round(16 * u);
    const gap = Math.round(6 * u);
    const totW = total * notchW + (total - 1) * gap;
    let nx = bx + bw / 2 - totW / 2;
    const ny = by + bh + Math.round(6 * u);
    for (let i = 0; i < total; i += 1) {
      const done = i < boss.notchesDone;
      ctx.fillStyle = boss.staggered ? "#ffd23b" : done ? "#ff9f43" : "rgba(120,140,200,0.3)";
      ctx.fillRect(nx, ny, notchW, Math.round(5 * u));
      nx += notchW + gap;
    }
  }

  private w2s(cam: Camera, frame: Frame, x: number, y: number, w: number, h: number) {
    return cam.worldToScreen(x, y, frame.selfX, frame.selfY, w, h);
  }

  private drawGround(ctx: CanvasRenderingContext2D, w: number, h: number, frame: Frame, cam: Camera): void {
    const size = frame.zoneSize;
    const elem = (frame.element ?? "circuit") as ElementId;
    // zone floor base color (also the fallback before tile art loads). A dungeon
    // room tints by its ELEMENT so a lava room reads orange-dark vs water blue-dark.
    ctx.fillStyle =
      frame.zoneKind === "nexus" || frame.zoneKind === "hub"
        ? "#0c1326"
        : frame.zoneKind === "dungeon"
        ? ELEMENT_BASE[elem] ?? "#120a18"
        : "#0a0f1d";
    ctx.fillRect(0, 0, w, h);
    // seamless floor TILE (camera-transformed pattern), inside the zone bounds.
    // A dungeon room keys its tile off the room ELEMENT (tile-dgn-<element>).
    const tileKey =
      frame.zoneKind === "nexus" || frame.zoneKind === "hub"
        ? "tile-nexus"
        : frame.zoneKind === "dungeon"
        ? `tile-dgn-${elem}`
        : "tile-realm";
    const tile = this.sprites.get(tileKey);
    if (tile && tile.real) {
      const { cx, cy } = cam.center(w, h);
      const ppw = cam.ppw(h);
      const pat = ctx.createPattern(tile.source(), "repeat");
      if (pat) {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(-cam.angle);
        ctx.scale(ppw, ppw);
        ctx.translate(-frame.selfX, -frame.selfY);
        ctx.imageSmoothingEnabled = false;
        ctx.fillStyle = pat;
        ctx.fillRect(0, 0, size.w, size.h); // clipped to the view region by render()
        ctx.restore();
      }
    }
    // rotating grid (draw lines at world-grid intervals near the player)
    ctx.strokeStyle = "rgba(80,110,180,0.08)";
    ctx.lineWidth = 1;
    const step = 100;
    const x0 = Math.floor((frame.selfX - 1600) / step) * step;
    const y0 = Math.floor((frame.selfY - 1600) / step) * step;
    ctx.beginPath();
    for (let gx = x0; gx < frame.selfX + 1600; gx += step) {
      const a = this.w2s(cam, frame, gx, frame.selfY - 1600, w, h);
      const b = this.w2s(cam, frame, gx, frame.selfY + 1600, w, h);
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
    }
    for (let gy = y0; gy < frame.selfY + 1600; gy += step) {
      const a = this.w2s(cam, frame, frame.selfX - 1600, gy, w, h);
      const b = this.w2s(cam, frame, frame.selfX + 1600, gy, w, h);
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
    }
    ctx.stroke();
    // world border
    ctx.strokeStyle = "#2a3a5c";
    ctx.lineWidth = 3;
    const tl = this.w2s(cam, frame, 0, 0, w, h);
    const tr = this.w2s(cam, frame, size.w, 0, w, h);
    const br = this.w2s(cam, frame, size.w, size.h, w, h);
    const bl = this.w2s(cam, frame, 0, size.h, w, h);
    ctx.beginPath();
    ctx.moveTo(tl.x, tl.y);
    ctx.lineTo(tr.x, tr.y);
    ctx.lineTo(br.x, br.y);
    ctx.lineTo(bl.x, bl.y);
    ctx.closePath();
    ctx.stroke();
  }

  /**
   * Dungeon WALLS — the room's collision + shot-occlusion grid (re-derived on the
   * client from the snap descriptor, carried in `frame.walls`). Drawn just above the
   * floor and below the entities (the RotMG map convention): a solid slate body, a
   * dark base shade for depth, and a lit element-accent top face so a room reads as
   * real corridors + cover. Camera-transformed exactly like the floor pattern.
   */
  private drawWalls(ctx: CanvasRenderingContext2D, w: number, h: number, frame: Frame, cam: Camera): void {
    const g = frame.walls;
    if (!g) return;
    const accent = ELEMENT_ACCENT[(frame.element ?? "circuit") as ElementId] ?? "#3fd0ff";
    const { cx, cy } = cam.center(w, h);
    const ppw = cam.ppw(h);
    const t = g.tile;
    const cell = (cxc: number, cyc: number): boolean => cxc >= 0 && cyc >= 0 && cxc < g.cols && cyc < g.rows && g.cells[cyc * g.cols + cxc] === 1;
    // VISIBLE-CELL CULL: the maps are large (up to ~100×80 cells); only iterate the cells
    // inside a generous circle around the player (covers the rotated/zoomed view) so cost
    // is bounded by the viewport, not the map size.
    const viewW = w - cam.panelW;
    const reach = 0.5 * Math.hypot(viewW, h) / ppw + t * 2;
    const pcx = Math.floor(frame.selfX / t);
    const pcy = Math.floor(frame.selfY / t);
    const mc = Math.ceil(reach / t);
    const x0 = Math.max(0, pcx - mc);
    const x1 = Math.min(g.cols - 1, pcx + mc);
    const y0 = Math.max(0, pcy - mc);
    const y1 = Math.min(g.rows - 1, pcy + mc);
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(-cam.angle);
    ctx.scale(ppw, ppw);
    ctx.translate(-frame.selfX, -frame.selfY);
    ctx.imageSmoothingEnabled = false;
    // wall body (+0.5 overscan kills seams between adjacent cells when scaled)
    ctx.fillStyle = "#1a2133";
    for (let cyc = y0; cyc <= y1; cyc += 1) for (let cxc = x0; cxc <= x1; cxc += 1) if (cell(cxc, cyc)) ctx.fillRect(cxc * t, cyc * t, t + 0.5, t + 0.5);
    // dark base shade on blocks with floor below (a little fake depth)
    ctx.fillStyle = "rgba(0,0,0,0.34)";
    for (let cyc = y0; cyc <= y1; cyc += 1) for (let cxc = x0; cxc <= x1; cxc += 1) if (cell(cxc, cyc) && !cell(cxc, cyc + 1)) ctx.fillRect(cxc * t, cyc * t + t * 0.72, t + 0.5, t * 0.3);
    // lit element-accent cap on exposed top faces (cell with floor above)
    ctx.globalAlpha = 0.8;
    ctx.fillStyle = accent;
    for (let cyc = y0; cyc <= y1; cyc += 1) for (let cxc = x0; cxc <= x1; cxc += 1) if (cell(cxc, cyc) && !cell(cxc, cyc - 1)) ctx.fillRect(cxc * t, cyc * t, t + 0.5, Math.max(2, t * 0.16));
    // HAZARD floor decals — a pulsing element-accent overlay marking the danger tiles
    const pulse = 0.5 + 0.5 * Math.sin(performance.now() / 360);
    ctx.globalAlpha = 0.16 + 0.16 * pulse;
    ctx.fillStyle = accent;
    for (let cyc = y0; cyc <= y1; cyc += 1) for (let cxc = x0; cxc <= x1; cxc += 1) if (g.cells[cyc * g.cols + cxc] === TILE.HAZARD) ctx.fillRect(cxc * t, cyc * t, t + 0.5, t + 0.5);
    ctx.restore();
  }

  /**
   * BLINDNESS — a heavy vision-obstructing vignette over the playfield only (clipped to
   * viewW so the inventory panel + HP/quick-slots stay readable while blind). A tiny clear
   * center bubble crushing to near-opaque at the edges. Render-only; the server owns the status.
   */
  private drawBlindness(ctx: CanvasRenderingContext2D, viewW: number, h: number, frame: Frame): void {
    if (!frame.self.effects?.includes("blindness")) return;
    const cx = viewW / 2;
    const cy = h / 2;
    const inner = Math.min(viewW, h) * 0.1;
    const outer = Math.max(viewW, h) * 0.62;
    const g = ctx.createRadialGradient(cx, cy, inner, cx, cy, outer);
    g.addColorStop(0, "rgba(2,3,8,0)");
    g.addColorStop(0.45, "rgba(2,3,8,0.6)");
    g.addColorStop(1, "rgba(2,3,8,0.98)");
    ctx.save();
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, viewW, h);
    ctx.restore();
  }

  private drawNexusProps(ctx: CanvasRenderingContext2D, w: number, h: number, frame: Frame, cam: Camera): void {
    const ppw = cam.ppw(h);
    // realm portal (glowing ring + pulse)
    const p = this.w2s(cam, frame, NEXUS_REALM_PORTAL.x, NEXUS_REALM_PORTAL.y, w, h);
    const pr = NEXUS_REALM_PORTAL.r * ppw;
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    const pulse = 0.5 + 0.5 * Math.sin(performance.now() / 300);
    ctx.fillStyle = `rgba(120,80,255,${0.18 + 0.18 * pulse})`;
    ctx.beginPath();
    ctx.arc(p.x, p.y, pr, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    const portalSprite = this.sprites.get("prop-portal");
    if (portalSprite?.real) portalSprite.draw(ctx, p.x, p.y, pr * 1.7);
    ctx.strokeStyle = "#b066ff";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(p.x, p.y, pr, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = "#cbb3ff";
    ctx.font = `bold ${Math.round(13 * this.u)}px monospace`;
    ctx.textAlign = "center";
    ctx.fillText("THE REALM", p.x, p.y - pr - 8);
    ctx.font = `${Math.round(11 * this.u)}px monospace`;
    ctx.fillText("(walk in)", p.x, p.y - pr + 6);
    // dungeon-hub portal (→ the glory-gated hub of all dungeon portals)
    const hp = this.w2s(cam, frame, NEXUS_HUB_PORTAL.x, NEXUS_HUB_PORTAL.y, w, h);
    this.drawPortalRing(ctx, hp, NEXUS_HUB_PORTAL.r * ppw, "#ffd23b", "⌑ DUNGEON HUB", "(walk in)", "prop-hub-portal");
    // vault + mystery box + character-select NPC
    this.drawProp(ctx, this.w2s(cam, frame, NEXUS_VAULT.x, NEXUS_VAULT.y, w, h), NEXUS_VAULT.r * ppw, "#3fd0ff", "VAULT", "prop-vault");
    this.drawProp(ctx, this.w2s(cam, frame, NEXUS_MYSTERY_BOX.x, NEXUS_MYSTERY_BOX.y, w, h), NEXUS_MYSTERY_BOX.r * ppw, "#ffd23b", "BOX", "prop-box");
    this.drawProp(ctx, this.w2s(cam, frame, NEXUS_CHAR_NPC.x, NEXUS_CHAR_NPC.y, w, h), NEXUS_CHAR_NPC.r * ppw, "#b066ff", "CLASSES", "prop-charsel");
    this.drawProp(ctx, this.w2s(cam, frame, NEXUS_SHRINE.x, NEXUS_SHRINE.y, w, h), NEXUS_SHRINE.r * ppw, "#ffd23b", "HALL OF FAME", "prop-statue");
    this.drawProp(ctx, this.w2s(cam, frame, NEXUS_MERCHANT.x, NEXUS_MERCHANT.y, w, h), NEXUS_MERCHANT.r * ppw, "#7dff9e", "MERCHANT", "prop-merchant");
  }
  private drawProp(ctx: CanvasRenderingContext2D, p: { x: number; y: number }, r: number, color: string, label: string, spriteKey: string): void {
    const sp = this.sprites.get(spriteKey);
    if (sp?.real) {
      sp.draw(ctx, p.x, p.y, r * 2.2);
    } else {
      ctx.fillStyle = "rgba(20,26,44,0.9)";
      ctx.fillRect(p.x - r, p.y - r, r * 2, r * 2);
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.strokeRect(p.x - r, p.y - r, r * 2, r * 2);
    }
    ctx.fillStyle = color;
    ctx.font = `${Math.round(11 * this.u)}px monospace`;
    ctx.textAlign = "center";
    ctx.fillText(label, p.x, p.y - r - 4);
  }

  /**
   * Realm rift (→ dungeon entry), the always-open BACK portal (bottom → parent room,
   * or out to the realm at the entry), and this room's gated forward DOORS (up/left/
   * right → deeper rooms). Doors tint by the room element and read open ("→ DEEPER")
   * or locked ("SEALED — CLEAR THE ROOM"). All positions come from the snap.
   */
  private drawZonePortals(ctx: CanvasRenderingContext2D, w: number, h: number, frame: Frame, cam: Camera): void {
    const ppw = cam.ppw(h);
    if (frame.zoneKind === "realm" && frame.rift) {
      const p = this.w2s(cam, frame, frame.rift.x, frame.rift.y, w, h);
      this.drawPortalRing(ctx, p, frame.rift.r * ppw, "#ff6b9d", "⌖ A RIFT", "(walk in)", "portal-rift");
    } else if (frame.zoneKind === "dungeon") {
      // the EXIT portal in the start room → back to the realm (the way out you came in)
      if (frame.exit) {
        const ep = this.w2s(cam, frame, frame.exit.x, frame.exit.y, w, h);
        this.drawPortalRing(ctx, ep, frame.exit.r * ppw, "#3fd0ff", "EXIT", "(out → realm · R = Nexus)", "portal-exit");
      }
      // a SECOND exit that appears AT the boss on kill (#18) — the "end of dungeon" door
      if (frame.bossExit) {
        const bp = this.w2s(cam, frame, frame.bossExit.x, frame.bossExit.y, w, h);
        this.drawPortalRing(ctx, bp, frame.bossExit.r * ppw, "#ffd23b", "EXIT", "(boss cleared → realm)", "portal-exit");
      }
    }
  }

  /**
   * The dungeon HUB: a return portal (→ Nexus) plus one glory-gated portal per
   * dungeon, laid out from the SAME shared `hubPortalLayout` the server walks. Each
   * portal tints by its boss-room element, shows its name + glory cost, and dims +
   * locks when you can't afford it (server re-validates the debit either way).
   */
  private drawHubPortals(ctx: CanvasRenderingContext2D, w: number, h: number, frame: Frame, cam: Camera): void {
    const ppw = cam.ppw(h);
    // return → nexus
    const rp = this.w2s(cam, frame, HUB_RETURN_PORTAL.x, HUB_RETURN_PORTAL.y, w, h);
    this.drawPortalRing(ctx, rp, HUB_RETURN_PORTAL.r * ppw, "#b066ff", "↩ NEXUS", "(walk out)", "prop-portal");
    const glory = frame.self.gloryCurrency ?? 0;
    for (const portal of hubPortalLayout(ZONE_SIZE.hub)) {
      const def = DUNGEON_DEFS[portal.defKey];
      if (!def) continue;
      const price = dungeonGloryCost(def); // honors the global testing discount
      const afford = glory >= price;
      const accent = afford ? ELEMENT_ACCENT[def.elements[0]] ?? "#3fd0ff" : "#5a6480";
      const sp = this.w2s(cam, frame, portal.x, portal.y, w, h);
      const cost = price >= 1000 ? `${Math.round(price / 1000)}k` : `${price}`;
      this.drawPortalRing(ctx, sp, portal.r * ppw, accent, `${afford ? "" : "🔒 "}${def.name}`, `T${def.tier} · ${cost} glory`, "portal-rift");
    }
  }

  private drawPortalRing(ctx: CanvasRenderingContext2D, p: { x: number; y: number }, pr: number, color: string, label: string, sub: string, spriteKey?: string): void {
    const pulse = 0.5 + 0.5 * Math.sin(performance.now() / 300);
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.globalAlpha = 0.18 + 0.2 * pulse;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, pr, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    // a real portal sprite replaces the ring; otherwise the procedural ring
    const sp = spriteKey ? this.sprites.get(spriteKey) : undefined;
    if (sp && sp.real) {
      sp.draw(ctx, p.x, p.y, pr * 2.4);
    } else {
      ctx.strokeStyle = color;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(p.x, p.y, pr, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.fillStyle = color;
    ctx.font = `bold ${Math.round(13 * this.u)}px monospace`;
    ctx.textAlign = "center";
    ctx.fillText(label, p.x, p.y - pr - 8);
    ctx.font = `${Math.round(11 * this.u)}px monospace`;
    ctx.fillText(sub, p.x, p.y - pr + 6);
  }

  private drawLoot(ctx: CanvasRenderingContext2D, w: number, h: number, frame: Frame, cam: Camera): void {
    const ppw = cam.ppw(h);
    for (const bag of frame.loot) {
      const s = this.w2s(cam, frame, bag.x, bag.y, w, h);
      const white = bag.tier === "white";
      const col = white ? "#ffffff" : bag.tier === "cyan" ? "#66e0ff" : bag.tier === "purple" ? "#c08bff" : "#caa06a";
      const r = (white ? 9 : 7) * ppw;
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.moveTo(s.x, s.y - r);
      ctx.lineTo(s.x + r, s.y);
      ctx.lineTo(s.x, s.y + r);
      ctx.lineTo(s.x - r, s.y);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }

  private drawMonsters(ctx: CanvasRenderingContext2D, w: number, h: number, frame: Frame, cam: Camera): void {
    const ppw = cam.ppw(h);
    for (const m of frame.monsters) {
      const s = this.w2s(cam, frame, m.x, m.y, w, h);
      const size = m.radius * 2 * ppw * MONSTER_RENDER_SCALE;
      // melee wind-up telegraph: a pulsing red warning ring (about to lunge)
      if (m.tel) {
        const pulse = 0.5 + 0.5 * Math.sin(performance.now() / 90);
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        ctx.strokeStyle = `rgba(255,70,90,${0.45 + 0.4 * pulse})`;
        ctx.lineWidth = 2 + 1.5 * pulse;
        ctx.beginPath();
        ctx.arc(s.x, s.y, size * (0.7 + 0.5 * pulse), 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
      const sprite = this.sprites.get(m.type);
      if (sprite) sprite.draw(ctx, s.x, s.y, size);
      if (m.hp < m.maxHp) {
        const bw = size;
        ctx.fillStyle = "rgba(0,0,0,0.5)";
        ctx.fillRect(s.x - bw / 2, s.y - size * 0.7 - 4, bw, 3);
        ctx.fillStyle = "#ff6b6b";
        ctx.fillRect(s.x - bw / 2, s.y - size * 0.7 - 4, bw * Math.max(0, m.hp / m.maxHp), 3);
      }
    }
  }

  /** Detect monsters that vanished since last frame → spawn a kill-pop. */
  private detectKills(frame: Frame): void {
    if (frame.zone !== this.lastZone) {
      this.lastMon.clear();
      this.lastZone = frame.zone;
    } else {
      const now = performance.now();
      const present = new Set<number>();
      for (const m of frame.monsters) present.add(m.id);
      for (const [id, p] of this.lastMon) {
        if (!present.has(id)) this.pops.push({ x: p.x, y: p.y, bornMs: now, color: "#ffd27d" });
      }
    }
    this.lastMon.clear();
    for (const m of frame.monsters) this.lastMon.set(m.id, { x: m.x, y: m.y });
    if (this.pops.length > 80) this.pops.splice(0, this.pops.length - 80);
  }

  /** Expanding fading rings for kill-pops (additive), drawn in world space. */
  private drawFx(ctx: CanvasRenderingContext2D, w: number, h: number, frame: Frame, cam: Camera): void {
    if (this.pops.length === 0) return;
    const ppw = cam.ppw(h);
    const now = performance.now();
    const life = 420;
    this.pops = this.pops.filter((p) => now - p.bornMs < life);
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (const p of this.pops) {
      const age = (now - p.bornMs) / life;
      const s = this.w2s(cam, frame, p.x, p.y, w, h);
      const r = (8 + age * 22) * ppw;
      ctx.strokeStyle = p.color;
      ctx.globalAlpha = Math.max(0, 1 - age);
      ctx.lineWidth = 2 * ppw * (1 - age) + 0.5;
      ctx.beginPath();
      ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawPlayers(ctx: CanvasRenderingContext2D, w: number, h: number, frame: Frame, cam: Camera): void {
    const fallback = this.sprites.get("wizard")!;
    const ppw = cam.ppw(h);
    const size = PLAYER_SPRITE_SIZE * ppw;
    for (const p of frame.players) {
      const s = this.w2s(cam, frame, p.x, p.y, w, h);
      const color = SLOT_COLORS[p.slot % SLOT_COLORS.length];
      const alpha = p.ghosted ? 0.35 : 1;
      const body = this.sprites.get(p.classId) ?? fallback; // class body (knight/archer/priest/wizard)
      body.draw(ctx, s.x, s.y, size, 0, alpha);
      if (!p.isSelf) {
        // world hit-rect for the player context menu (main uses it in the Nexus)
        const hr = Math.max(16, size * 0.85);
        this.worldPlayerRects.push({ slot: p.slot, name: p.name, x: s.x - hr, y: s.y - hr, w: hr * 2, h: hr * 2 });
      }
      // (the self hitbox dot + per-player facing line are gone — a neon crosshair
      //  reticle is drawn at the cursor instead; see drawCrosshair)
      // nameplate + hp
      const bw = Math.max(26, size * 1.2);
      const by = s.y + size * 0.72;
      ctx.fillStyle = "rgba(0,0,0,0.5)";
      ctx.fillRect(s.x - bw / 2, by, bw, 3);
      ctx.fillStyle = p.hp / p.maxHp > 0.35 ? "#7dff9e" : "#ff6b6b";
      ctx.fillRect(s.x - bw / 2, by, bw * Math.max(0, p.hp / p.maxHp), 3);
      ctx.fillStyle = color;
      ctx.font = `${Math.round(11 * this.u)}px monospace`;
      ctx.textAlign = "center";
      ctx.textBaseline = "bottom";
      ctx.fillText(`${p.isSelf ? "you" : p.name} L${p.level}`, s.x, by - 3);
      ctx.textBaseline = "alphabetic";
      // floating status-effect icons above the head (RotMG-style; shown for ALL
      // players from the snapshot's per-player `effects`).
      if (p.effects && p.effects.length) this.drawStatusIcons(ctx, s.x, s.y - size * 0.95, p.effects);
    }
  }

  /** Small colored letter-chips for active debuffs, centered above (cx, topY). */
  private drawStatusIcons(ctx: CanvasRenderingContext2D, cx: number, topY: number, effects: string[]): void {
    const chips = effects.filter((e) => EFFECT_HUD[e]);
    if (!chips.length) return;
    const sz = Math.max(9, 11 * this.u); // chip side
    const gap = Math.max(2, 2 * this.u);
    const totalW = chips.length * sz + (chips.length - 1) * gap;
    let x = cx - totalW / 2;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `bold ${Math.round(sz * 0.72)}px monospace`;
    for (const e of chips) {
      const hud = EFFECT_HUD[e];
      ctx.fillStyle = "rgba(0,0,0,0.6)";
      ctx.fillRect(x - 1, topY - 1, sz + 2, sz + 2); // dark outline
      ctx.fillStyle = hud.color;
      ctx.fillRect(x, topY, sz, sz);
      ctx.fillStyle = "#10131c";
      ctx.fillText(hud.icon, x + sz / 2, topY + sz / 2 + 0.5);
      x += sz + gap;
    }
    ctx.textBaseline = "alphabetic";
  }

  private drawGlow(ctx: CanvasRenderingContext2D, w: number, h: number, frame: Frame, cam: Camera): void {
    const ppw = cam.ppw(h);
    ctx.globalCompositeOperation = "lighter";
    for (const s of frame.shots) {
      const p = this.w2s(cam, frame, s.x, s.y, w, h);
      drawGlowBullet(ctx, p.x, p.y, SHOT_COLORS[s.weapon] ?? "#66f0ff", Math.max(2.5, s.radius * ppw));
    }
    for (const b of frame.bullets) {
      const p = this.w2s(cam, frame, b.x, b.y, w, h);
      drawGlowBullet(ctx, p.x, p.y, b.color, Math.max(3, b.radius * ppw));
    }
    ctx.globalCompositeOperation = "source-over";
  }

  // --- right panel: minimap + inventory ---
  private drawPanel(ctx: CanvasRenderingContext2D, w: number, h: number, frame: Frame, cam: Camera): void {
    const savedU = this.u;
    const px = w - cam.panelW;
    // panel background (full width — drawn before the per-frame content fit)
    ctx.fillStyle = "rgba(8,12,24,0.94)";
    ctx.fillRect(px, 0, cam.panelW, h);
    ctx.strokeStyle = "rgba(120,140,200,0.2)";
    ctx.strokeRect(px + 0.5, 0.5, cam.panelW - 1, h - 1);

    // reset per-frame hit-rects
    this.slots = [];
    this.buyVaultRect = null;
    this.charSelectRects = [];
    this.uiButtons = [];
    this.statsBtnRect = null;
    this.minimapPlayerRects = [];
    this.contextButtons = [];

    // --- compact minimap (top-left) — FIXED small size, independent of the UI scale ---
    const zsize = frame.zoneSize;
    const mmS = Math.round(Math.min(Math.max(h * 0.12, 110), 190)); // fixed small square (does NOT scale with the UI)
    // PRECISE per-frame HEIGHT FIT: measure the content that WILL render this frame
    // (incl. debuff chips + whichever Nexus prop section you're standing at) and
    // shrink the panel's UI scale just enough that the WHOLE stack fits `h`. This
    // guarantees nothing (loot-bag / vault / HoF rows) is ever clipped off the
    // bottom — the fixed resize-time cap only models the common stack. Never upscales.
    this.u = Math.max(0.55, Math.min(savedU, (h - mmS - 16) / this.panelContentUnits(frame)));
    const u = this.u;
    const pad = Math.round(12 * u);
    const mmX = px + pad;
    const mmW = cam.panelW - 2 * pad; // panel CONTENT width (bars / labels span this)
    // Slot sizing + a CENTERED grid origin so the inventory grids sit with equal
    // left/right padding (no more dead space dumped on the right). Bars/labels that
    // span the full width keep using mmX; the slot grids use gridX.
    const slotSz = Math.round(44 * u);
    const gap = Math.round(7 * u);
    const gridW = 4 * slotSz + 3 * gap;
    const gridX = mmX + Math.max(0, Math.round((mmW - gridW) / 2));
    const mmY = pad;
    const dot = Math.max(2, Math.round(mmS * 0.022));
    ctx.fillStyle = "#05070f";
    ctx.fillRect(mmX, mmY, mmS, mmS);
    ctx.strokeStyle = "#2a3a5c";
    ctx.strokeRect(mmX + 0.5, mmY + 0.5, mmS - 1, mmS - 1);
    const span = Math.max(zsize.w, zsize.h) / Math.max(1, this.minimapZoom);
    const ox = frame.selfX - span / 2;
    const oy = frame.selfY - span / 2;
    const mscale = mmS / span;
    const mmAt = (wx: number, wy: number) => ({ x: mmX + (wx - ox) * mscale, y: mmY + (wy - oy) * mscale });
    ctx.save();
    ctx.beginPath();
    ctx.rect(mmX, mmY, mmS, mmS);
    ctx.clip();
    const zb0 = mmAt(0, 0);
    const zb1 = mmAt(zsize.w, zsize.h);
    ctx.strokeStyle = "rgba(80,110,180,0.4)";
    ctx.strokeRect(zb0.x, zb0.y, zb1.x - zb0.x, zb1.y - zb0.y);
    // monsters: minions are small red dots; a boss is an orange DIAMOND
    for (const m of frame.monsters) {
      const q = mmAt(m.x, m.y);
      if (m.boss) {
        this.mmDiamond(ctx, q.x, q.y, dot * 2.3, "#ffb43b", "#fff0c4");
      } else {
        ctx.fillStyle = "#ff6b6b";
        ctx.fillRect(q.x - dot / 2, q.y - dot / 2, dot, dot);
      }
    }
    // portal / rift glyph (a diamond you can navigate toward)
    if (frame.zoneKind === "nexus") {
      const q = mmAt(NEXUS_REALM_PORTAL.x, NEXUS_REALM_PORTAL.y);
      this.mmDiamond(ctx, q.x, q.y, dot * 1.7, "#b066ff", "#d8c2ff");
      const hq = mmAt(NEXUS_HUB_PORTAL.x, NEXUS_HUB_PORTAL.y);
      this.mmDiamond(ctx, hq.x, hq.y, dot * 1.7, "#ffd23b", "#fff0c4");
    } else if (frame.zoneKind === "hub") {
      const rq = mmAt(HUB_RETURN_PORTAL.x, HUB_RETURN_PORTAL.y);
      this.mmDiamond(ctx, rq.x, rq.y, dot * 1.5, "#b066ff", "#d8c2ff");
      const glory = frame.self.gloryCurrency ?? 0;
      for (const portal of hubPortalLayout(ZONE_SIZE.hub)) {
        const def = DUNGEON_DEFS[portal.defKey];
        const q = mmAt(portal.x, portal.y);
        const col = def && glory >= dungeonGloryCost(def) ? ELEMENT_ACCENT[def.elements[0]] ?? "#ffd23b" : "#5a6480";
        this.mmDiamond(ctx, q.x, q.y, dot * 1.6, col, "#ffffff");
      }
    } else if (frame.zoneKind === "realm" && frame.rift) {
      const q = mmAt(frame.rift.x, frame.rift.y);
      this.mmDiamond(ctx, q.x, q.y, dot * 1.7, "#ff6b9d", "#ffc2d8");
    } else if (frame.zoneKind === "dungeon") {
      // wall layout (faint) so the room reads as a map you can navigate, under the glyphs.
      // Cull to the cells inside the visible minimap window (maps are large).
      if (frame.walls) {
        const g = frame.walls;
        const cs = Math.max(1, g.tile * mscale) + 0.5;
        ctx.fillStyle = "rgba(120,140,195,0.5)";
        const cx0 = Math.max(0, Math.floor(ox / g.tile));
        const cy0 = Math.max(0, Math.floor(oy / g.tile));
        const cx1 = Math.min(g.cols - 1, Math.ceil((ox + span) / g.tile));
        const cy1 = Math.min(g.rows - 1, Math.ceil((oy + span) / g.tile));
        for (let cyc = cy0; cyc <= cy1; cyc += 1) {
          for (let cxc = cx0; cxc <= cx1; cxc += 1) {
            if (g.cells[cyc * g.cols + cxc] !== 1) continue;
            const q = mmAt(cxc * g.tile, cyc * g.tile);
            ctx.fillRect(q.x, q.y, cs, cs);
          }
        }
      }
      // the EXIT portal back to the realm (the whole map's walls are already overlaid above)
      if (frame.exit) {
        const eq = mmAt(frame.exit.x, frame.exit.y);
        this.mmDiamond(ctx, eq.x, eq.y, dot * 1.6, "#3fd0ff", "#c2f0ff");
      }
      // the boss-kill exit (#18) — gold so it reads as the "cleared" way out
      if (frame.bossExit) {
        const bq = mmAt(frame.bossExit.x, frame.bossExit.y);
        this.mmDiamond(ctx, bq.x, bq.y, dot * 1.8, "#ffd23b", "#fff0bf");
      }
    }
    // players: class-colored TRIANGLES; self gets a ring; others register a hit-rect
    for (const pl of frame.players) {
      const q = mmAt(pl.x, pl.y);
      const r = dot * 1.5;
      const col = pl.isSelf ? "#ffffff" : CLASS_COLORS[pl.classId] ?? "#9fb0d0";
      this.mmTriangle(ctx, q.x, q.y, r, col);
      if (pl.isSelf) {
        ctx.strokeStyle = "rgba(255,255,255,0.9)";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(q.x, q.y, r * 1.8, 0, Math.PI * 2);
        ctx.stroke();
      } else if (q.x >= mmX && q.x <= mmX + mmS && q.y >= mmY && q.y <= mmY + mmS) {
        // ONLY register a click-rect for a marker actually inside the minimap box —
        // the glyphs are clip-masked, so an off-window teammate must not leave an
        // invisible hit-rect over the inventory panel / buttons below it.
        this.minimapPlayerRects.push({ slot: pl.slot, name: pl.name, x: q.x - r * 1.6, y: q.y - r * 1.6, w: r * 3.2, h: r * 3.2 });
      }
    }
    ctx.restore();
    ctx.fillStyle = "#9fb0d0";
    ctx.font = `${Math.round(mmS * 0.085)}px monospace`;
    ctx.textAlign = "left";
    ctx.fillText(frame.zoneKind === "nexus" ? "NEXUS" : frame.zoneKind === "dungeon" ? "DUNGEON" : "REALM", mmX + Math.round(mmS * 0.03), mmY + mmS - Math.round(mmS * 0.045));

    // --- compact button row to the right of the minimap (map zoom + stats), vertically centered ---
    const btn = Math.round(20 * u);
    const colX = mmX + mmS + Math.round(14 * u);
    const btnY = mmY + Math.round((mmS - btn) / 2);
    ctx.fillStyle = "#7a86a8";
    ctx.font = `${Math.round(10 * u)}px monospace`;
    ctx.fillText("MAP", colX, btnY - Math.round(5 * u));
    this.uiButton(ctx, "mm-out", colX, btnY, btn, btn, "−");
    this.uiButton(ctx, "mm-in", colX + btn + Math.round(4 * u), btnY, btn, btn, "+");
    const infoX = colX + 2 * (btn + Math.round(4 * u)) + Math.round(14 * u);
    ctx.fillText("STATS", infoX, btnY - Math.round(5 * u));
    this.statsBtnRect = this.uiButton(ctx, "stats", infoX, btnY, btn, btn, "▦"); // hover → 8-stat popup

    // --- character header + glory (aligned to the centered content column) ---
    let y = mmY + mmS + Math.round(16 * u);
    ctx.fillStyle = "#cbd5ec";
    ctx.font = `bold ${Math.round(13 * u)}px monospace`;
    ctx.textAlign = "left";
    ctx.fillText(`${CLASS_DEFS[frame.self.classId].name}  L${frame.self.level}`, gridX, y);
    ctx.fillStyle = "#ffd23b";
    ctx.font = `${Math.round(11 * u)}px monospace`;
    ctx.textAlign = "right";
    ctx.fillText(`◈ ${frame.self.gloryCurrency}`, gridX + gridW, y);
    ctx.textAlign = "left";
    y += Math.round(12 * u);

    // --- HP / MP / XP bars (now in the panel) ---
    const self = frame.self;
    const barH = Math.round(15 * u);
    const barGap = Math.round(20 * u);
    this.bar(ctx, gridX, y, gridW, barH, "#ff4d4d", self.hp / self.maxHp, `HP ${Math.ceil(self.hp)}/${self.maxHp}`);
    this.bar(ctx, gridX, y + barGap, gridW, barH, "#3fa9ff", self.maxMp ? self.mp / self.maxMp : 0, `MP ${Math.ceil(self.mp)}/${self.maxMp}`);
    this.bar(ctx, gridX, y + 2 * barGap, gridW, barH, "#ffd23b", self.xpNext ? self.xp / self.xpNext : 1, self.level >= 20 ? "MAX LEVEL" : `XP ${Math.floor(self.xp)}/${self.xpNext}`);
    y += 3 * barGap + Math.round(2 * u);
    // --- active debuff chips (status effects) — read WHY you can't move / are bleeding ---
    const fx = self.effects;
    if (fx && fx.length) {
      const chipH = Math.round(15 * u);
      let cx = gridX;
      ctx.font = `bold ${Math.round(10 * u)}px monospace`;
      ctx.textBaseline = "middle";
      for (const e of fx) {
        const hud = EFFECT_HUD[e] ?? { label: e.toUpperCase(), color: "#ff6b6b" };
        const tw = ctx.measureText(hud.label).width + Math.round(10 * u);
        if (cx + tw > gridX + gridW) {
          cx = gridX;
          y += chipH + Math.round(3 * u);
        }
        ctx.globalAlpha = 0.22;
        ctx.fillStyle = hud.color;
        ctx.fillRect(cx, y, tw, chipH);
        ctx.globalAlpha = 1;
        ctx.strokeStyle = hud.color;
        ctx.lineWidth = 1;
        ctx.strokeRect(cx + 0.5, y + 0.5, tw - 1, chipH - 1);
        ctx.fillStyle = hud.color;
        ctx.textAlign = "left";
        ctx.fillText(hud.label, cx + Math.round(5 * u), y + chipH / 2 + 1);
        cx += tw + Math.round(5 * u);
      }
      ctx.textBaseline = "alphabetic";
      y += chipH + Math.round(6 * u);
    }
    // this-life glory (banks to the leaderboard + mints into ◈ currency on death)
    ctx.fillStyle = "#e8edf6";
    ctx.font = `bold ${Math.round(12 * u)}px monospace`;
    ctx.textAlign = "left";
    ctx.fillText(`GLORY ${Math.round(self.glory)}`, gridX, y);
    y += Math.round(16 * u);

    // --- consumable quick-slots (key-bound F / V; drag a potion here, click/press to use) ---
    ctx.fillStyle = "#7a86a8";
    ctx.font = `${Math.round(11 * u)}px monospace`;
    ctx.textAlign = "left";
    ctx.fillText("QUICK  (F / V)", gridX, y);
    y += Math.round(7 * u);
    const qSz = Math.round(40 * u);
    const qGap = Math.round(10 * u);
    const qKeys = ["F", "V"];
    const quick = frame.self.quick ?? [];
    for (let i = 0; i < 2; i += 1) {
      const qx = gridX + i * (qSz + qGap);
      const q = quick[i] ?? null;
      ctx.fillStyle = "#0b1426";
      ctx.fillRect(qx, y, qSz, qSz);
      ctx.strokeStyle = "#2a3a63";
      ctx.lineWidth = 1;
      ctx.strokeRect(qx + 0.5, y + 0.5, qSz - 1, qSz - 1);
      if (q) {
        const sp = this.sprites.get(q.key);
        if (sp) sp.draw(ctx, qx + qSz / 2, y + qSz / 2, Math.round(qSz * 0.72));
        ctx.fillStyle = "#e8edf6";
        ctx.font = `bold ${Math.round(12 * u)}px monospace`;
        ctx.textAlign = "right";
        ctx.fillText(`${q.count}`, qx + qSz - Math.round(3 * u), y + qSz - Math.round(4 * u));
      }
      ctx.fillStyle = "#7dd3ff";
      ctx.font = `bold ${Math.round(10 * u)}px monospace`;
      ctx.textAlign = "left";
      ctx.fillText(qKeys[i], qx + Math.round(3 * u), y + Math.round(11 * u));
      this.slots.push({ loc: { kind: "quick", index: i }, x: qx, y, w: qSz, h: qSz, item: null });
    }
    y += qSz + Math.round(14 * u);

    // --- equipment ---
    ctx.fillStyle = "#7a86a8";
    ctx.font = `${Math.round(11 * u)}px monospace`;
    ctx.fillText("EQUIPMENT", gridX, y);
    y += Math.round(14 * u);
    for (let i = 0; i < EQUIP_ORDER.length; i += 1) {
      const slot = EQUIP_ORDER[i];
      const x = gridX + i * (slotSz + gap);
      const item = frame.self.inv.equip[slot] ?? null;
      this.drawSlot(ctx, x, y, slotSz, item, slot[0].toUpperCase());
      this.slots.push({ loc: { kind: "equip", slot }, x, y, w: slotSz, h: slotSz, item });
    }
    y += slotSz + Math.round(16 * u);
    ctx.fillStyle = "#7a86a8";
    ctx.font = `${Math.round(11 * u)}px monospace`;
    ctx.textAlign = "left"; // drawSlot left textAlign="center" — without this, "BACKPACK" centered on gridX and bled into the playfield
    ctx.fillText("BACKPACK", gridX, y);
    // page tabs (regular bag = 1, extension = 2, …) — toggle which 8-slot page shows.
    const pages = Math.max(1, Math.ceil(frame.self.inv.backpack.length / INVENTORY_PAGE));
    const page = Math.min(this.backpackPage, pages - 1);
    if (pages > 1) {
      const tb = Math.round(17 * u);
      const tgap = Math.round(4 * u);
      let tx = gridX + gridW - pages * (tb + tgap) + tgap;
      const ty = y - Math.round(13 * u);
      for (let pg = 0; pg < pages; pg += 1) {
        const active = pg === page;
        ctx.fillStyle = active ? "rgba(120,160,255,0.32)" : "rgba(40,52,84,0.7)";
        ctx.fillRect(tx, ty, tb, tb);
        ctx.strokeStyle = active ? "#8fb0ff" : "#5a6ea0";
        ctx.lineWidth = 1;
        ctx.strokeRect(tx + 0.5, ty + 0.5, tb - 1, tb - 1);
        ctx.fillStyle = active ? "#dce8ff" : "#9fb0d0";
        ctx.font = `bold ${Math.round(10 * u)}px monospace`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(`${pg + 1}`, tx + tb / 2, ty + tb / 2 + 1);
        ctx.textBaseline = "alphabetic";
        ctx.textAlign = "left";
        this.uiButtons.push({ id: `bp:${pg}`, x: tx, y: ty, w: tb, h: tb });
        tx += tb + tgap;
      }
    }
    y += Math.round(7 * u);
    // render only the active page's 8 slots (loc index = page*8 + slot)
    for (let s = 0; s < INVENTORY_PAGE; s += 1) {
      const i = page * INVENTORY_PAGE + s;
      const col = s % 4;
      const row = Math.floor(s / 4);
      const x = gridX + col * (slotSz + gap);
      const yy = y + row * (slotSz + gap);
      const item = frame.self.inv.backpack[i] ?? null;
      this.drawSlot(ctx, x, yy, slotSz, item, "");
      this.slots.push({ loc: { kind: "backpack", index: i }, x, y: yy, w: slotSz, h: slotSz, item });
    }
    y += 2 * (slotSz + gap) + Math.round(12 * u);

    // bag (the soulbound bag you're standing on)
    const nearBag = frame.loot.find((b) => Math.hypot(b.x - frame.selfX, b.y - frame.selfY) <= LOOT_PICKUP_RANGE + 8);
    if (nearBag) {
      ctx.fillStyle = "#ffd23b";
      ctx.font = `bold ${Math.round(12 * u)}px monospace`;
      ctx.fillText("LOOT BAG (click to take)", gridX, y);
      y += Math.round(7 * u);
      // 4-col grid (max 2 rows = LOOT_BAG_SLOTS) so a full bag never runs off the panel.
      const shown = Math.min(nearBag.items.length, LOOT_BAG_SLOTS);
      for (let i = 0; i < shown; i += 1) {
        const col = i % 4;
        const row = Math.floor(i / 4);
        const x = gridX + col * (slotSz + gap);
        const yy = y + row * (slotSz + gap);
        const item = nearBag.items[i] ?? null;
        this.drawSlot(ctx, x, yy, slotSz, item, "");
        this.slots.push({ loc: { kind: "bag", bagId: nearBag.id, index: i }, x, y: yy, w: slotSz, h: slotSz, item });
      }
    }

    // vault (Nexus stash — lives in the durable account; shown at the VAULT prop).
    if (frame.zoneKind === "nexus") {
      const nearVault = Math.hypot(frame.selfX - NEXUS_VAULT.x, frame.selfY - NEXUS_VAULT.y) <= NEXUS_VAULT.r + PLAYER_HITBOX_RADIUS + 16;
      if (nearVault) {
        y += Math.round(12 * u);
        ctx.fillStyle = "#3fd0ff";
        ctx.font = `bold ${Math.round(12 * u)}px monospace`;
        ctx.textAlign = "left";
        ctx.fillText(`VAULT · ◈ ${frame.self.gloryCurrency} glory`, gridX, y);
        y += Math.round(7 * u);
        const n = this.vault.length;
        for (let i = 0; i < n; i += 1) {
          const col = i % 4;
          const row = Math.floor(i / 4);
          const x = gridX + col * (slotSz + gap);
          const yy = y + row * (slotSz + gap);
          const item = this.vault[i] ?? null;
          this.drawSlot(ctx, x, yy, slotSz, item, "");
          this.slots.push({ loc: { kind: "vault", index: i }, x, y: yy, w: slotSz, h: slotSz, item });
        }
        // buy-slot affordance (next grid cell), spendable from glory currency
        if (n < VAULT_SLOTS_MAX) {
          const col = n % 4;
          const row = Math.floor(n / 4);
          const x = gridX + col * (slotSz + gap);
          const yy = y + row * (slotSz + gap);
          const cost = vaultSlotCost(n);
          const afford = frame.self.gloryCurrency >= cost;
          ctx.fillStyle = afford ? "rgba(63,208,255,0.18)" : "rgba(40,48,72,0.7)";
          ctx.fillRect(x, yy, slotSz, slotSz);
          ctx.strokeStyle = afford ? "#3fd0ff" : "#5a6ea0";
          ctx.lineWidth = 1;
          ctx.setLineDash([3 * u, 3 * u]);
          ctx.strokeRect(x + 0.5, yy + 0.5, slotSz - 1, slotSz - 1);
          ctx.setLineDash([]);
          ctx.fillStyle = afford ? "#3fd0ff" : "#8a93b0";
          ctx.textAlign = "center";
          ctx.font = `bold ${Math.round(18 * u)}px monospace`;
          ctx.fillText("+", x + slotSz / 2, yy + slotSz / 2 + 2 * u);
          ctx.font = `${Math.round(9 * u)}px monospace`;
          ctx.fillText(`◈${cost}`, x + slotSz / 2, yy + slotSz - 5 * u);
          ctx.textAlign = "left";
          this.buyVaultRect = { x, y: yy, w: slotSz, h: slotSz };
        }
      }
    }

    // character-select NPC panel (near the CLASSES prop): pick / create one of 2 slots
    if (frame.zoneKind === "nexus" && this.durable) {
      const nearNpc = Math.hypot(frame.selfX - NEXUS_CHAR_NPC.x, frame.selfY - NEXUS_CHAR_NPC.y) <= NEXUS_CHAR_NPC.r + PLAYER_HITBOX_RADIUS + 16;
      if (nearNpc) {
        y += Math.round(14 * u);
        ctx.fillStyle = "#b066ff";
        ctx.font = `bold ${Math.round(12 * u)}px monospace`;
        ctx.textAlign = "left";
        ctx.fillText("CHARACTERS — pick / create", mmX, y);
        y += Math.round(8 * u);
        const rowH = Math.round(18 * u);
        const btnW = Math.round(26 * u);
        for (let i = 0; i < 2; i += 1) {
          const c = this.durable.characters[i] ?? null;
          ctx.font = `${Math.round(11 * u)}px monospace`;
          if (c) {
            const isActive = i === this.activeChar;
            ctx.fillStyle = isActive ? "#7dff9e" : "#cbd5ec";
            ctx.fillText(`${i + 1}. ${CLASS_DEFS[c.classId].name} L${c.level}${isActive ? "  ◂ playing" : ""}`, mmX, y);
            y += Math.round(5 * u);
            if (!isActive) {
              const bw2 = Math.round(56 * u);
              ctx.fillStyle = "rgba(125,255,158,0.18)";
              ctx.fillRect(mmX, y, bw2, rowH);
              ctx.strokeStyle = "#7dff9e";
              ctx.lineWidth = 1;
              ctx.strokeRect(mmX + 0.5, y + 0.5, bw2 - 1, rowH - 1);
              ctx.fillStyle = "#7dff9e";
              ctx.textAlign = "center";
              ctx.fillText("PLAY", mmX + bw2 / 2, y + rowH - Math.round(5 * u));
              ctx.textAlign = "left";
              this.charSelectRects.push({ action: "select", index: i, x: mmX, y, w: bw2, h: rowH });
              y += rowH;
            }
            y += Math.round(8 * u);
          } else {
            ctx.fillStyle = "#7a86a8";
            ctx.fillText(`${i + 1}. empty — new:`, mmX, y);
            y += Math.round(5 * u);
            for (let ci = 0; ci < CLASS_IDS.length; ci += 1) {
              const cid = CLASS_IDS[ci];
              const bx = mmX + ci * (btnW + Math.round(4 * u));
              ctx.fillStyle = "rgba(176,102,255,0.18)";
              ctx.fillRect(bx, y, btnW, rowH);
              ctx.strokeStyle = "#b066ff";
              ctx.lineWidth = 1;
              ctx.strokeRect(bx + 0.5, y + 0.5, btnW - 1, rowH - 1);
              ctx.fillStyle = "#cbb3ff";
              ctx.textAlign = "center";
              ctx.fillText(CLASS_DEFS[cid].name.slice(0, 3), bx + btnW / 2, y + rowH - Math.round(5 * u));
              ctx.textAlign = "left";
              this.charSelectRects.push({ action: "create", index: i, classId: cid, x: bx, y, w: btnW, h: rowH });
            }
            y += rowH + Math.round(8 * u);
          }
        }
      }
    }

    // Hall-of-Fame shrine panel (near the SHRINE prop): live glory + glory-deaths.
    if (frame.zoneKind === "nexus") {
      const nearShrine = Math.hypot(frame.selfX - NEXUS_SHRINE.x, frame.selfY - NEXUS_SHRINE.y) <= NEXUS_SHRINE.r + PLAYER_HITBOX_RADIUS + 16;
      if (nearShrine) {
        y += Math.round(14 * u);
        ctx.textAlign = "left";
        ctx.fillStyle = "#ffd23b";
        ctx.font = `bold ${Math.round(12 * u)}px monospace`;
        ctx.fillText("✦ HALL OF FAME", mmX, y);
        y += Math.round(15 * u);
        const line = Math.round(13 * u);
        const row = (i: number, name: string, level: number, glory: number, classId: string | undefined, color: string) => {
          ctx.textAlign = "left";
          ctx.fillStyle = classId ? CLASS_COLORS[classId] ?? color : color;
          ctx.font = `${Math.round(11 * u)}px monospace`;
          ctx.fillText(`${i + 1}. ${name} L${level}`.slice(0, 22), mmX, y);
          ctx.textAlign = "right";
          ctx.fillStyle = "#e8edf6";
          ctx.fillText(`${glory}`, mmX + mmW, y);
          y += line;
        };
        ctx.fillStyle = "#7dff9e";
        ctx.font = `${Math.round(10 * u)}px monospace`;
        ctx.textAlign = "left";
        ctx.fillText("LIVING — top glory", mmX, y);
        y += line;
        const aliveTop = this.hof.slice(0, 5);
        if (aliveTop.length === 0) {
          ctx.fillStyle = "#7a86a8";
          ctx.fillText("  (no heroes afield)", mmX, y);
          y += line;
        }
        for (let i = 0; i < aliveTop.length; i += 1) row(i, aliveTop[i].name, aliveTop[i].level, aliveTop[i].glory, aliveTop[i].classId, "#cbd5ec");
        y += Math.round(6 * u);
        ctx.fillStyle = "#ff8b9d";
        ctx.font = `${Math.round(10 * u)}px monospace`;
        ctx.textAlign = "left";
        ctx.fillText("FALLEN — top glory-deaths", mmX, y);
        y += line;
        const deadTop = this.deathBoard.slice(0, 5);
        if (deadTop.length === 0) {
          ctx.fillStyle = "#7a86a8";
          ctx.fillText("  (no legends yet)", mmX, y);
          y += line;
        }
        for (let i = 0; i < deadTop.length; i += 1) row(i, deadTop[i].name, deadTop[i].level, deadTop[i].glory, deadTop[i].classId, "#cbd5ec");
        ctx.textAlign = "left";
      }
    }
    this.u = savedU; // restore the global UI scale for the HUD layers drawn after the panel
  }

  /**
   * Sum of the right-panel stack's per-UI-scale vertical advances for THIS frame's
   * content — the divisor for drawPanel's height fit. Mirrors the section heights so
   * the panel shrinks exactly enough that nothing clips: base (minimap→backpack) +
   * debuff chips + whichever trailing section shows (a reserved loot-bag row in
   * combat zones; the vault / char-select / Hall-of-Fame block at the Nexus props).
   */
  private panelContentUnits(frame: Frame): number {
    let c = 28 + 12 + 62 + 16 + 61 + 74 + 121; // pad+minimap-gap, char, bars, glory, quick, equip, backpack = 374
    if ((frame.self.effects?.length ?? 0) > 0) c += 2 * 18 + 6; // up to 2 debuff-chip rows
    if (frame.zoneKind === "nexus") {
      const near = (q: { x: number; y: number; r: number }) =>
        Math.hypot(frame.selfX - q.x, frame.selfY - q.y) <= q.r + PLAYER_HITBOX_RADIUS + 16;
      if (near(NEXUS_VAULT)) c += 19 + Math.ceil((this.vault.length + 1) / 4) * 51;
      if (this.durable && near(NEXUS_CHAR_NPC)) c += 22 + 2 * 40;
      if (near(NEXUS_SHRINE)) c += 29 + 14 * 13;
    } else {
      c += 7 + 2 * 51; // reserve the loot-bag label + 2 rows (a full 4×2 bag) so it never clips
    }
    return c;
  }

  private drawSlot(ctx: CanvasRenderingContext2D, x: number, y: number, sz: number, item: ItemSnap | null, ghost: string): void {
    const u = this.u;
    ctx.fillStyle = "rgba(20,26,44,0.9)";
    ctx.fillRect(x, y, sz, sz);
    ctx.strokeStyle = item ? RARITY[item.rarity] ?? "#8a93b0" : "rgba(90,110,160,0.4)";
    ctx.lineWidth = item ? 2 : 1;
    ctx.strokeRect(x + 0.5, y + 0.5, sz - 1, sz - 1);
    if (item) {
      const sp = this.sprites.get(item.key);
      if (sp && sp.real) {
        sp.draw(ctx, x + sz / 2, y + sz / 2, sz * 0.74);
      } else {
        ctx.fillStyle = RARITY[item.rarity] ?? "#8a93b0";
        ctx.font = `${Math.round(9 * u)}px monospace`;
        ctx.textAlign = "center";
        ctx.fillText(item.name.slice(0, 7), x + sz / 2, y + sz / 2 - 3 * u);
        ctx.fillText(item.name.length > 7 ? item.name.slice(7, 14) : "", x + sz / 2, y + sz / 2 + 8 * u);
      }
    } else if (ghost) {
      ctx.fillStyle = "rgba(120,140,200,0.35)";
      ctx.font = `bold ${Math.round(18 * u)}px monospace`;
      ctx.textAlign = "center";
      ctx.fillText(ghost, x + sz / 2, y + sz / 2 + 6 * u);
    }
  }

  private bar(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, hgt: number, color: string, frac: number, label: string): void {
    const u = this.u;
    const f = Math.max(0, Math.min(1, frac || 0));
    ctx.fillStyle = "rgba(0,0,0,0.5)";
    ctx.fillRect(x, y, w, hgt);
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w * f, hgt);
    ctx.fillStyle = "rgba(255,255,255,0.92)";
    ctx.font = `${Math.round(12 * u)}px monospace`;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(label, x + 6 * u, y + hgt / 2);
    ctx.textBaseline = "alphabetic";
  }

  /** A filled diamond glyph (minimap boss / portal markers). */
  private mmDiamond(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, fill: string, stroke: string): void {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.moveTo(x, y - r);
    ctx.lineTo(x + r, y);
    ctx.lineTo(x, y + r);
    ctx.lineTo(x - r, y);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  /** An upward filled triangle glyph (minimap player markers). */
  private mmTriangle(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, fill: string): void {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.moveTo(x, y - r);
    ctx.lineTo(x + r * 0.86, y + r * 0.7);
    ctx.lineTo(x - r * 0.86, y + r * 0.7);
    ctx.closePath();
    ctx.fill();
  }

  /** Draw a small UI button (highlight on hover) + register its hit-rect. */
  private uiButton(ctx: CanvasRenderingContext2D, id: string, x: number, y: number, w: number, h: number, glyph: string): { x: number; y: number; w: number; h: number } {
    const u = this.u;
    const pt = this.hoverPoint;
    const hot = !!pt && pt.x >= x && pt.x <= x + w && pt.y >= y && pt.y <= y + h;
    ctx.fillStyle = hot ? "rgba(120,160,255,0.3)" : "rgba(40,52,84,0.7)";
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = hot ? "#8fb0ff" : "#5a6ea0";
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
    ctx.fillStyle = "#cbd5ec";
    ctx.font = `${Math.round(13 * u)}px monospace`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(glyph, x + w / 2, y + h / 2 + u);
    ctx.textBaseline = "alphabetic";
    ctx.textAlign = "left";
    const rect = { x, y, w, h };
    this.uiButtons.push({ id, ...rect });
    return rect;
  }

  /** The 8-stat popup, shown while hovering the "stats" button. */
  private drawStatsPopup(ctx: CanvasRenderingContext2D, frame: Frame): void {
    const pt = this.hoverPoint;
    const r = this.statsBtnRect;
    if (!pt || !r) return;
    if (!(pt.x >= r.x && pt.x <= r.x + r.w && pt.y >= r.y && pt.y <= r.y + r.h)) return;
    const u = this.u;
    const caps = CLASS_DEFS[frame.self.classId].caps;
    const padX = Math.round(10 * u);
    const padY = Math.round(8 * u);
    const lineH = Math.round(15 * u);
    const colW = Math.round(92 * u);
    const boxW = colW * 2 + padX * 2;
    const boxH = 4 * lineH + padY * 2 + Math.round(18 * u);
    let bx = r.x - boxW - Math.round(8 * u); // to the LEFT (panel is at the right edge)
    if (bx < Math.round(6 * u)) bx = Math.round(6 * u);
    const by = r.y;
    ctx.fillStyle = "rgba(10,14,28,0.97)";
    ctx.fillRect(bx, by, boxW, boxH);
    ctx.strokeStyle = "#3a4a6c";
    ctx.lineWidth = 1;
    ctx.strokeRect(bx + 0.5, by + 0.5, boxW - 1, boxH - 1);
    ctx.fillStyle = "#9fb0d0";
    ctx.font = `bold ${Math.round(11 * u)}px monospace`;
    ctx.textAlign = "left";
    ctx.fillText("STATS  ·  cur / cap (8/8)", bx + padX, by + padY + Math.round(10 * u));
    ctx.font = `${Math.round(11 * u)}px monospace`;
    const y0 = by + padY + Math.round(22 * u);
    for (let i = 0; i < STAT_KEYS.length; i += 1) {
      const k = STAT_KEYS[i];
      const cx = bx + padX + (i % 2) * colW;
      const cy = y0 + Math.floor(i / 2) * lineH;
      const cur = frame.self.stats[k];
      const cap = caps[k];
      ctx.fillStyle = "#7a86a8";
      ctx.fillText(STAT_LABEL[k], cx, cy);
      ctx.fillStyle = cur >= cap ? "#7dff9e" : "#cbd5ec";
      ctx.fillText(`${cur}/${cap}`, cx + Math.round(34 * u), cy);
    }
  }

  /** Hit-test an inventory slot at a screen point (for clicks). */
  slotAt(sx: number, sy: number): SlotRect | null {
    for (const r of this.slots) if (sx >= r.x && sx <= r.x + r.w && sy >= r.y && sy <= r.y + r.h) return r;
    return null;
  }

  /** Right-side inventory panel width (device px), so main can tell a world-release
   *  (drag item out → drop on the ground) from a release over the panel. */
  get panelWidth(): number {
    return this.panelW;
  }

  /**
   * RotMG-style item tooltip: hover any equip/backpack/bag/vault slot with an
   * item to read its name, rarity, slot, and stat bonuses. Stats come from the
   * shared ITEM_DEFS (looked up by key) — the snapshot only carries lean fields,
   * so there's no protocol cost.
   */
  /**
   * Mystery-box reroll panel (feedback #11): when standing at the Nexus box, a small panel
   * lists one button per rarity you hold >=5 GEAR of. Clicking sends those 5 backpack indices
   * (non-enchanted first → a stray god-roll is spared) and the server mints 1 of the next tier.
   */
  private drawMysteryBox(ctx: CanvasRenderingContext2D, w: number, h: number, frame: Frame): void {
    this.mysteryRerollRects = [];
    if (frame.zoneKind !== "nexus") return;
    const box = NEXUS_MYSTERY_BOX;
    if (Math.hypot(frame.selfX - box.x, frame.selfY - box.y) > box.r + 60) return; // not at the box
    const bp = frame.self.inv.backpack;
    const GEAR_SLOTS = new Set(["weapon", "armor", "ring"]);
    const byRarity = new Map<string, number[]>();
    bp.forEach((it, i) => {
      if (!it || !GEAR_SLOTS.has(it.slot)) return;
      const arr = byRarity.get(it.rarity) ?? [];
      arr.push(i);
      byRarity.set(it.rarity, arr);
    });
    // order each rarity's indices: NON-enchanted first, so the auto-picked 5 spare god-rolls
    for (const idxs of byRarity.values()) idxs.sort((a, b) => (bp[a]!.ench ? 1 : 0) - (bp[b]!.ench ? 1 : 0));
    const rerollable = RARITY_ORDER.filter((r) => r !== "legendary" && (byRarity.get(r)?.length ?? 0) >= 5);

    const u = this.u;
    const padX = Math.round(12 * u);
    const padY = Math.round(10 * u);
    const titleF = Math.round(12 * u);
    const lineF = Math.round(11 * u);
    const btnH = Math.round(26 * u);
    const btnGap = Math.round(6 * u);
    const boxW = Math.round(232 * u);
    const bodyH = rerollable.length ? rerollable.length * (btnH + btnGap) - btnGap : Math.round(18 * u);
    const boxH = padY * 2 + titleF + Math.round(8 * u) + bodyH;
    const bx = Math.round(14 * u);
    const by = h - boxH - Math.round(64 * u); // above the bottom hint pill

    ctx.fillStyle = "rgba(10,14,26,0.95)";
    ctx.fillRect(bx, by, boxW, boxH);
    ctx.strokeStyle = "#b066ff";
    ctx.lineWidth = 2;
    ctx.strokeRect(bx + 0.5, by + 0.5, boxW - 1, boxH - 1);
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = "#d9c2ff";
    ctx.font = `bold ${titleF}px monospace`;
    ctx.fillText("MYSTERY BOX", bx + padX, by + padY + titleF);
    let yy = by + padY + titleF + Math.round(8 * u);
    if (!rerollable.length) {
      ctx.fillStyle = "#7a86a8";
      ctx.font = `${lineF}px monospace`;
      ctx.fillText("collect 5 gear of one rarity", bx + padX, yy + lineF);
      return;
    }
    for (const r of rerollable) {
      const indices = byRarity.get(r)!.slice(0, 5);
      const next = nextRarity(r) ?? r;
      const rx = bx + padX;
      const rw = boxW - padX * 2;
      ctx.fillStyle = "rgba(176,102,255,0.18)";
      ctx.fillRect(rx, yy, rw, btnH);
      ctx.strokeStyle = RARITY[next] ?? "#b066ff";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(rx + 0.5, yy + 0.5, rw - 1, btnH - 1);
      ctx.font = `bold ${lineF}px monospace`;
      ctx.textBaseline = "middle";
      ctx.fillStyle = RARITY[r] ?? "#fff";
      ctx.fillText(`5x ${r}`, rx + Math.round(8 * u), yy + btnH / 2);
      ctx.textAlign = "right";
      ctx.fillStyle = RARITY[next] ?? "#fff";
      ctx.fillText(`-> ${next}`, rx + rw - Math.round(8 * u), yy + btnH / 2);
      ctx.textAlign = "left";
      this.mysteryRerollRects.push({ x: rx, y: yy, w: rw, h: btnH, indices, rarity: r, next });
      yy += btnH + btnGap;
    }
    ctx.textBaseline = "alphabetic";
  }

  /**
   * Glory merchant panel (sell unwanted gear). When standing at the Nexus merchant, lists one
   * "Sell N [rarity]" button per rarity you hold NON-ENCHANTED gear of (enchanted god-rolls are
   * spared from the bulk sell — keep/trade those). Clicking sends those indices; the server
   * prices each item authoritatively and credits glory currency.
   */
  private drawMerchant(ctx: CanvasRenderingContext2D, w: number, h: number, frame: Frame): void {
    this.merchantSellRects = [];
    if (frame.zoneKind !== "nexus") return;
    const m = NEXUS_MERCHANT;
    if (Math.hypot(frame.selfX - m.x, frame.selfY - m.y) > m.r + 60) return; // not at the merchant
    const bp = frame.self.inv.backpack;
    const GEAR_SLOTS = new Set(["weapon", "armor", "ring"]);
    const byRarity = new Map<string, number[]>();
    bp.forEach((it, i) => {
      if (!it || !GEAR_SLOTS.has(it.slot) || (it.ench && it.ench.length)) return; // spare enchanted keepers
      const arr = byRarity.get(it.rarity) ?? [];
      arr.push(i);
      byRarity.set(it.rarity, arr);
    });
    const sellable = RARITY_ORDER.filter((r) => (byRarity.get(r)?.length ?? 0) >= 1);

    const u = this.u;
    const padX = Math.round(12 * u);
    const padY = Math.round(10 * u);
    const titleF = Math.round(12 * u);
    const lineF = Math.round(11 * u);
    const btnH = Math.round(26 * u);
    const btnGap = Math.round(6 * u);
    const boxW = Math.round(244 * u);
    const bodyH = sellable.length ? sellable.length * (btnH + btnGap) - btnGap : Math.round(18 * u);
    const boxH = padY * 2 + titleF + Math.round(8 * u) + bodyH;
    const bx = Math.round(14 * u);
    const by = h - boxH - Math.round(64 * u);

    ctx.fillStyle = "rgba(10,14,26,0.95)";
    ctx.fillRect(bx, by, boxW, boxH);
    ctx.strokeStyle = "#7dff9e";
    ctx.lineWidth = 2;
    ctx.strokeRect(bx + 0.5, by + 0.5, boxW - 1, boxH - 1);
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = "#bfeccf";
    ctx.font = `bold ${titleF}px monospace`;
    ctx.fillText("MERCHANT — sell unwanted gear", bx + padX, by + padY + titleF);
    let yy = by + padY + titleF + Math.round(8 * u);
    if (!sellable.length) {
      ctx.fillStyle = "#7a86a8";
      ctx.font = `${lineF}px monospace`;
      ctx.fillText("no spare (un-enchanted) gear to sell", bx + padX, yy + lineF);
      return;
    }
    for (const r of sellable) {
      const indices = byRarity.get(r)!;
      const glory = indices.length * (SELL_PRICE[r] ?? 0);
      const rx = bx + padX;
      const rw = boxW - padX * 2;
      ctx.fillStyle = "rgba(125,255,158,0.16)";
      ctx.fillRect(rx, yy, rw, btnH);
      ctx.strokeStyle = RARITY[r] ?? "#7dff9e";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(rx + 0.5, yy + 0.5, rw - 1, btnH - 1);
      ctx.font = `bold ${lineF}px monospace`;
      ctx.textBaseline = "middle";
      ctx.fillStyle = RARITY[r] ?? "#fff";
      ctx.fillText(`Sell ${indices.length}x ${r}`, rx + Math.round(8 * u), yy + btnH / 2);
      ctx.textAlign = "right";
      ctx.fillStyle = "#ffd23b";
      ctx.fillText(`+${glory} glory`, rx + rw - Math.round(8 * u), yy + btnH / 2);
      ctx.textAlign = "left";
      this.merchantSellRects.push({ x: rx, y: yy, w: rw, h: btnH, indices, rarity: r, glory });
      yy += btnH + btnGap;
    }
    ctx.textBaseline = "alphabetic";
  }

  private drawTooltip(ctx: CanvasRenderingContext2D, h: number): void {
    const pt = this.hoverPoint;
    if (!pt) return;
    const r = this.slotAt(pt.x, pt.y);
    if (!r || !r.item) return;
    const item = r.item;
    const u = this.u;
    const rarityColor = RARITY[item.rarity] ?? "#8a93b0";
    const sub = `${item.rarity.toUpperCase()} · ${item.slot.toUpperCase()}`;
    const mods = itemMods(item.key);
    const statLines = mods ? formatMods(mods) : [];
    // ENCHANT suffixes (feedback #1: god-roll visibility) — shown below the stat lines.
    const enchLines = formatEnch(item.ench);
    const body = statLines.length || enchLines.length ? [...statLines, ...enchLines] : ["no stat bonuses"];
    // RotMG-style: append the first enchant suffix to the displayed name ("Quantum Wand of Fury").
    const title = enchLines.length ? `${item.name} ${enchLines[0]}` : item.name;

    const titleF = Math.round(13 * u);
    const subF = Math.round(10 * u);
    const lineF = Math.round(11 * u);
    const lineH = Math.round(lineF * 1.5);
    const padX = Math.round(11 * u);
    const padY = Math.round(9 * u);
    const g1 = Math.round(7 * u);
    const g2 = Math.round(9 * u);

    // width = widest of title / sub / body lines
    ctx.textAlign = "left";
    ctx.font = `bold ${titleF}px monospace`;
    let maxW = ctx.measureText(title).width;
    ctx.font = `${subF}px monospace`;
    maxW = Math.max(maxW, ctx.measureText(sub).width);
    ctx.font = `${lineF}px monospace`;
    for (const l of body) maxW = Math.max(maxW, ctx.measureText(l).width);

    const boxW = Math.ceil(maxW) + padX * 2;
    const boxH = padY * 2 + titleF + g1 + subF + g2 + body.length * lineH;

    // Prefer to the LEFT of the cursor (panel hugs the right edge); clamp on-screen.
    let bx = pt.x - boxW - Math.round(14 * u);
    if (bx < 6) bx = pt.x + Math.round(18 * u);
    const by = Math.max(6, Math.min(h - boxH - 6, pt.y - boxH / 2));

    ctx.fillStyle = "rgba(10,14,26,0.97)";
    ctx.fillRect(bx, by, boxW, boxH);
    ctx.strokeStyle = rarityColor;
    ctx.lineWidth = 2;
    ctx.strokeRect(bx + 0.5, by + 0.5, boxW - 1, boxH - 1);

    let ty = by + padY + titleF;
    ctx.fillStyle = rarityColor;
    ctx.font = `bold ${titleF}px monospace`;
    ctx.fillText(title, bx + padX, ty);
    ty += g1 + subF;
    ctx.fillStyle = "#9fb0d0";
    ctx.font = `${subF}px monospace`;
    ctx.fillText(sub, bx + padX, ty);
    ty += g2;
    ctx.font = `${lineF}px monospace`;
    for (const l of body) {
      ty += lineH;
      const isEnch = enchLines.includes(l);
      ctx.fillStyle = isEnch ? "#ffd23b" : statLines.length === 0 ? "#7a86a8" : l.startsWith("+") ? "#7dff9e" : "#ff8b8b";
      ctx.fillText(l, bx + padX, ty - Math.round(3 * u));
    }
  }
}
