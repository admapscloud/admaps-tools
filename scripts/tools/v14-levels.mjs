// scripts/tools/v14-levels.mjs
// ADMaps Tools sub-module (Foundry v14 only): «Scene → v14 levels».
//
// WHY. In Foundry v14 multi-level scenes are core: a scene has Levels (horizontal slices with their own elevation
// range and pictures), and a wall no longer has a height of its own — it belongs to levels and blocks on the whole
// height of each (client/canvas/placeables/token.mjs #testWallCollision: the check goes by the token's level, not
// its elevation). The Levels and Wall Height modules are retired (Levels 7 says so itself). A v13 scene keeps its
// wall heights only as flags ("wall-height".top/bottom) that nothing reads any more → every wall blocks everywhere,
// a stone 15 ft tall can no longer be flown over, a 15 ft cliff stops a token standing on the plateau above it.
//
// ONLY BUILDINGS (02.12.2026, the user: «только многоэтажки должны с загрузками быть… я просто своими регионами меняю
// высоту токена в пространстве, нахрена там слои»). Switching the viewed level redraws the whole canvas in v14
// (Scene#view → Canvas#draw → tearDown: videos and Sequencer effects start over, a loading bar), and a player's token
// has no vision on a level that is not viewed (Token#_isVisionSource). A scene WITHOUT Levels floors (terrain: plateaus,
// stairs, cliffs — the token's elevation comes from ADMaps Tools regions) stays ONE level; its wall heights are the
// Wall Height flags, honoured by the wall check of core below (installWallHeights — Wall Height's own rule from v13).
// Levels are made only for a scene with Levels floors (flags.levels.sceneLevels) — a building, a ship.
//
// WHAT IT DOES (a building). Lays the scene out in levels from the heights it already has:
//   • a level boundary at every height a token can stand at (0, plateau / stairs / water heights of ADMaps Tools
//     regions, Levels floors, floor tiles) and at every end of a wall's height;
//   • a wall goes to every level whose floor (base) it covers: a 0–15 cliff → the ground level only, so a token on
//     the 15 ft plateau walks over it; a 0–29 ship wall → the 0 and the 15 deck;
//   • tiles, tokens, lights and sounds → the level of their elevation (Levels' rangeBottom first);
//   • regions stay on all levels (ADMaps Tools reads their elevation itself);
//   • the level with the scene picture is the one the background stood at (Levels' backgroundElevation, else 0);
//   • visibility: a scene with Levels floors (a building, a ship) — a level sees itself and the levels below;
//     terrain (plateaus, cliffs) — every level sees all the others.
// Heights within 1 ft are one height (a «29» wall top under a 30 ft floor, «14» next to 15).
// A scene that already has more than one level, or no heights at all, is left alone.

import { isV14, delKey, _centreMirroredTiles, levelAtElevation, losDiff } from "../compat.mjs";
import { isV14SceneData, sceneDataToV13 } from "../scene-format.mjs";
import { installFloors, gmFloor } from "./v14-floors.mjs";

const MODULE_ID = "adm-levels";
const FLAG = "v14Levels";
const CHECKED = "v14Checked";   // the scene was looked at for v14 (converted, nothing to do, or «don't ask»)
const EPS = 1;           // ft: heights closer than this are the same height
// Lay buildings out in core levels? No since 02.12.2026 (see analyzeScene): core levels redraw the canvas on every
// switch and keep walls and vision per layer. Our floors — tools/v14-floors.mjs.
const CORE_LEVELS = false;
const I18N = "ADM_LEVELS.v14Levels";

const _t = (k, data) => (data ? game.i18n.format(`${I18N}.${k}`, data) : game.i18n.localize(`${I18N}.${k}`));

/* ───────────────────────── Heights ───────────────────────── */

// ADMaps Tools region heights (main.mjs HEIGHT_OPTIONS / _keyToFt): a named key or a number of feet
const KEY_FT = { veryFar: 120, far: 60, medium: 30, close: 15, "": 0, "-close": -15, "-medium": -30, "-far": -60, "-veryFar": -120 };
function _keyToFt(key) {
  if (key === undefined || key === null) return null;
  const clean = String(key).includes(",") ? String(key).split(",").pop().trim() : String(key).trim();
  if (/^-?\d+(?:\.\d+)?$/.test(clean)) return Number(clean);
  return (clean in KEY_FT) ? KEY_FT[clean] : null;
}
const _num = (v) => ((v === null || v === undefined || v === "") ? null : (Number.isFinite(Number(v)) ? Number(v) : null));

/** Heights → clusters (closer than EPS = one height), represented by a multiple of 5 when the cluster has one. */
function _clusters(values) {
  const sorted = [...new Set(values.filter(Number.isFinite))].sort((a, b) => a - b);
  const out = [];
  let cur = [];
  for (const v of sorted) {
    if (cur.length && (v - cur[cur.length - 1]) > EPS) { out.push(cur); cur = []; }
    cur.push(v);
  }
  if (cur.length) out.push(cur);
  return out.map((c) => ({ values: c, rep: c.find((v) => v % 5 === 0) ?? c[c.length - 1] }));
}
const _snapper = (clusters) => (v) => {
  if (!Number.isFinite(v)) return v;
  const c = clusters.find((cl) => (v >= cl.values[0] - 1e-9) && (v <= cl.values[cl.values.length - 1] + 1e-9));
  return c ? c.rep : v;
};

/* ───────────────────────── Analysis ───────────────────────── */

/** The wall's height span from its Wall Height flags (null bound = unbounded), or null when it has none. */
function _wallSpan(w) {
  const f = w.flags?.["wall-height"];
  if (!f) return null;
  const b = _num(f.bottom), t = _num(f.top);
  if ((b === null) && (t === null)) return null;
  return { b: b ?? -Infinity, t: t ?? Infinity };
}

/**
 * A wall the game itself puts up for a while (Daggerheart's area walls — a ring of fire, a wall spell: flag aoeWall).
 * It carries its own levels and a floor height; the layout leaves it alone, and it never starts a re-layout.
 */
const _isSystemWall = (w) => !!w?.flags?.["adm-daggerheart"]?.aoeWall;

/** Elevation a placeable sits at for the layout: Levels' rangeBottom first, then its own elevation. */
const _placeElev = (doc) => _num(doc.flags?.levels?.rangeBottom) ?? _num(doc.elevation) ?? 0;

/**
 * Plan the levels of a scene without changing anything.
 * @returns {{ok: boolean, reason?: string, levels?: object[], walls?: object, stats?: object, …}}
 */
export function analyzeScene(scene, { ignoreLevels = false } = {}) {
  if (!scene) return { ok: false, reason: "noScene" };
  // ignoreLevels: the layout a scene laid out by us SHOULD have now (syncLayout) — the plan reads only the heights
  if (!ignoreLevels && (scene.levels.size > 1)) return { ok: false, reason: "hasLevels" };

  const floors = (scene.flags?.levels?.sceneLevels ?? []).map((l) => _num(l?.[0])).filter((v) => v !== null);
  const indoor = floors.length > 0;
  // one core level for every scene (02.12.2026, the user: «свою имитацию левелс делать, без использования херни из
  // ф14»): walls by height — installWallHeights, floors — tools/v14-floors.mjs. The layout below is kept for
  // CORE_LEVELS = true only.
  if (!CORE_LEVELS || !indoor) return { ok: false, reason: "noHeights", terrain: !indoor };

  // 1) heights a token stands at
  const stand = [0, ...floors];
  for (const r of scene.regions) {
    const f = r.flags?.[MODULE_ID];
    if (!f || !["plateau", "stairs", "water"].includes(f.type)) continue;
    const e = _keyToFt(f.elevation ?? ""), fl = _keyToFt(f.floor);
    if (e !== null) stand.push(e);
    if ((fl !== null) && (f.floor !== "")) stand.push(fl);
  }
  for (const t of scene.tiles) {
    // only a Levels range says «a floor is here»; a tile's own elevation alone is often a roof. Old data keeps the
    // bottom in `rangeBottom`; Levels 6 moved it into the tile's own elevation and deleted the flag — there a FINITE
    // `rangeTop` marks a floor tile and its elevation is the floor (as Mass Edit 3 reads it, 02.12.2026). Without that
    // a building with no scene levels list (0–10, 10–20) collapsed into one level. Only when the scene has NO levels
    // list: where it has one, it is the authority — decals with a range (a 1 ft rug, a 90 ft sky tile, 25/29 ft rigging
    // on a ship) are not floors, and reading them split the user's laid-out scenes at odd heights.
    const lv = t.flags?.levels;
    const rb = _num(lv?.rangeBottom) ?? ((!indoor && (_num(lv?.rangeTop) !== null)) ? _num(t.elevation) : null);
    if (rb !== null) stand.push(rb);
  }
  const bgElev = _num(scene.flags?.levels?.backgroundElevation) ?? 0;

  // 2) wall height ends
  const spans = new Map();
  const ends = [];
  for (const w of scene.walls) {
    if (_isSystemWall(w)) continue;
    const s = _wallSpan(w);
    if (!s) continue;
    spans.set(w.id, s);
    if (Number.isFinite(s.b)) ends.push(s.b);
    if (Number.isFinite(s.t)) ends.push(s.t);
  }
  const tilesWithLevels = scene.tiles.filter((t) => t.flags?.levels).length;
  if (!spans.size && !floors.length && !tilesWithLevels) return { ok: false, reason: "noHeights" };

  // 3) boundaries → levels. A boundary at every height a token stands at — not at every wall end: a level per odd
  // wall top (a lone 5 ft wall) only multiplies levels; such a wall belongs to the levels whose floor it covers.
  // Plus one «air» level above the tallest wall when it is taller than every place to stand on (stones 15 ft on a
  // flat field) — a token flying above it is not stopped by it, as with Wall Height.
  const clusters = _clusters([...stand, ...ends, bgElev]);
  const snap = _snapper(clusters);
  const standSnapped = [...new Set(stand.map(snap))].sort((a, b) => a - b);
  const low = standSnapped[0];
  const high = standSnapped[standSnapped.length - 1];
  const tops = ends.map(snap).filter((v) => Number.isFinite(v));
  const air = tops.length ? Math.max(...tops) : -Infinity;
  const splits = [...new Set([...standSnapped, ...(air > high ? [air] : [])])].filter((v) => v > low).sort((a, b) => a - b);
  const levels = [{ bottom: (low < 0) ? low : null, top: splits[0] ?? null }];
  for (let i = 0; i < splits.length; i++) levels.push({ bottom: splits[i], top: splits[i + 1] ?? null });
  if (levels.length < 2) return { ok: false, reason: "noHeights" };   // heights that change nothing (unbounded walls)
  for (const L of levels) {
    L.base = Number.isFinite(L.bottom) ? L.bottom : Math.min(L.top ?? Infinity, 0);
    L.lo = L.bottom ?? -Infinity;
    L.hi = L.top ?? Infinity;
  }
  const levelOf = (e) => {
    const v = snap(Number(e) || 0);
    const i = levels.findIndex((L) => (v >= L.lo) && (v < L.hi));
    return (i >= 0) ? i : ((v < levels[0].lo) ? 0 : levels.length - 1);
  };

  // 4) walls → levels whose floor they cover
  const wallLevels = {};
  const stats = { walls: scene.walls.size, wallsWithHeight: spans.size, wallsAll: 0, wallsDegenerate: 0, wallsFloating: 0 };
  for (const w of scene.walls) {
    if (_isSystemWall(w)) continue;                        // keeps its own levels
    const s0 = spans.get(w.id);
    if (!s0) { stats.wallsAll++; continue; }               // no height → every level (empty set)
    const s = { b: Number.isFinite(s0.b) ? snap(s0.b) : s0.b, t: Number.isFinite(s0.t) ? snap(s0.t) : s0.t };
    let idx;
    if (!(s.t > s.b)) {                                    // zero or inverted height: where its bottom is
      idx = [levelOf(Number.isFinite(s.b) ? s.b : 0)];
      stats.wallsDegenerate++;
    } else {
      idx = levels.map((L, i) => ((s.b <= L.base + 1e-9) && (L.base < s.t) ? i : -1)).filter((i) => i >= 0);
      if (!idx.length) {                                   // hangs inside a level without reaching its floor
        idx = levels.map((L, i) => {
          const lo = Math.max(s.b, L.lo), hi = Math.min(s.t, L.hi);
          const band = Math.min(L.hi, 1e6) - Math.max(L.lo, -1e6);
          return ((hi - lo) > band / 2) ? i : -1;
        }).filter((i) => i >= 0);
        stats.wallsFloating++;
        if (!idx.length) idx = [levelOf(Number.isFinite(s.b) ? s.b : s.t)];
      }
    }
    if (idx.length === levels.length) { stats.wallsAll++; continue; }
    wallLevels[w.id] = idx;
  }

  // 5) other placeables
  // A tile is drawn on the levels listed on IT (v14 Tile#includedInLevel — a level's «visibility» counts for tokens
  // only), so the list carries what Levels decided per viewer (levels/scripts/handlers/tileHandler.js isTileVisible):
  // a viewer at or above the tile's bottom sees it on every floor (a floor below is seen from above); a viewer below
  // sees it only as a roof / canopy (no range top) or with «show if above» (within «show above range» ft), and neither
  // from under the background; a basement — inside its range only; a tile at the background's height — from the
  // background up; a tile without Levels flags — everywhere. Its own level always. All levels → an empty set.
  // 02.12.2026: «own level only» (and «show if above» = the levels below) hid the tree canopies of Bridge from the
  // ground, roofs from the floors above them and the ground props from the plateaus.
  const tileLevels = Object.fromEntries(scene.tiles.map((t) => {
    const lv = t.flags?.levels;
    const b = snap(_placeElev(t));
    const own = levelOf(b);
    const pick = (seen) => {
      const idx = levels.map((L, i) => (((i === own) || seen(L)) ? i : -1)).filter((i) => i >= 0);
      return (idx.length === levels.length) ? [] : idx;
    };
    if (Number(t.elevation) === bgElev) return [t.id, pick((L) => L.hi > bgElev)];
    if (!lv) return [t.id, []];
    const rt = _num(lv.rangeTop);                          // null — no range top: a roof / canopy
    const top = (rt === null) ? Infinity : snap(rt);
    if (lv.isBasement) return [t.id, pick((L) => (L.lo < top) && (L.hi > b))];
    const sar = _num(lv.showAboveRange);                   // null — no limit
    return [t.id, pick((L) => {
      if (L.hi > b) return true;                           // the viewer at or above its bottom
      if (lv.showIfAbove) { if ((sar !== null) && !(L.hi > b - sar)) return false; }
      else if (rt !== null) return false;                  // a floor above the viewer
      return !((b > bgElev) && (L.hi <= bgElev));          // not from under the background
    })];
  }));
  const tokenLevels = Object.fromEntries(scene.tokens.map((t) => [t.id, levelOf(t.elevation)]));
  // lights and sounds: a building — on their own level; terrain — everywhere (a torch on the ground lights the plateau)
  const lightLevels = indoor ? Object.fromEntries(scene.lights.map((l) => [l.id, levelOf(_placeElev(l))])) : {};
  const soundLevels = indoor ? Object.fromEntries(scene.sounds.map((s) => [s.id, levelOf(_placeElev(s))])) : {};

  const bgLevel = levelOf(bgElev);
  stats.levels = levels.length;
  stats.indoor = indoor;
  return { ok: true, indoor, levels, bgLevel, groundLevel: levelOf(0), wallLevels, tileLevels, tokenLevels, lightLevels, soundLevels, stats };
}

/* ───────────────────────── Conversion ───────────────────────── */

const _fmt = (v) => (Number.isFinite(v) ? String(Math.round(v * 10) / 10) : (v > 0 ? "∞" : "−∞"));
const _levelName = (L) => _t("levelName", { bottom: _fmt(L.lo), top: _fmt(L.hi) });

/** Lay the scene out in v14 levels (see the header). Returns the analysis with `done: true`, or `{ok:false}`. */
export async function convertScene(scene, { dryRun = false } = {}) {
  if (!isV14()) return { ok: false, reason: "notV14" };
  if (!game.user?.isGM) return { ok: false, reason: "gmOnly" };
  const plan = analyzeScene(scene);
  if (dryRun) return plan;
  await _fixMirroredTiles(scene);
  if (!plan.ok) {
    // no heights to lay out — the Levels roof tiles still need their surfaces (one level is enough for them)
    let surf = null;
    if (plan.reason === "noHeights") {
      await _openBelowGround(scene);
      surf = await surfacesFromTiles(scene);
    }
    await _markChecked(scene);
    if (surf?.created) return { ok: true, done: true, surfacesOnly: true, surfaces: surf, levels: [...scene.levels] };
    return plan;
  }

  const { levels } = plan;
  // ids: the existing (picture-bearing) level stays where the background stood; the others are new
  const existing = scene.levels.contents[0];
  // core keeps the v13 foregroundElevation as the top of this level (migrateLevels) — reshaping the level loses it,
  // and the way back to v13 (scene-format.mjs) needs it
  const foregroundElevation = _num(existing._source?.elevation?.top);
  const ids = levels.map((_L, i) => ((i === plan.bgLevel) ? existing.id : foundry.utils.randomID()));
  const others = (i) => ids.filter((_id, j) => j !== i);
  const below = (i) => ids.filter((_id, j) => j < i);
  const visibilityOf = (i) => (plan.indoor ? below(i) : others(i));

  // 1) levels: reshape the existing one, create the rest (all at once, then the visibility that refers to them)
  await scene.updateEmbeddedDocuments("Level", [{
    _id: existing.id, name: _levelName(levels[plan.bgLevel]), sort: plan.bgLevel,
    elevation: { bottom: levels[plan.bgLevel].bottom, top: levels[plan.bgLevel].top },
  }]);
  const create = levels.map((L, i) => ((i === plan.bgLevel) ? null : {
    _id: ids[i], name: _levelName(L), sort: i, elevation: { bottom: L.bottom, top: L.top },
  })).filter(Boolean);
  if (create.length) await scene.createEmbeddedDocuments("Level", create, { keepId: true });
  await scene.updateEmbeddedDocuments("Level", ids.map((id, i) => ({ _id: id, visibility: { levels: visibilityOf(i) } })));

  // 2) placeables
  const set = (map) => Object.entries(map).map(([id, idx]) => ({ _id: id, levels: (Array.isArray(idx) ? idx : [idx]).map((i) => ids[i]) }));
  const apply = async (type, updates) => {
    if (!updates.length) return;
    try { await scene.updateEmbeddedDocuments(type, updates, { ignoreLinks: true }); }
    catch (e) { console.error(`[${MODULE_ID}] v14 levels: ${type} update failed`, e); plan.stats[`fail${type}`] = String(e?.message ?? e); }
  };
  await apply("Wall", set(plan.wallLevels));
  await apply("Tile", set(plan.tileLevels));
  await apply("AmbientLight", set(plan.lightLevels));
  await apply("AmbientSound", set(plan.soundLevels));
  await apply("Token", Object.entries(plan.tokenLevels).map(([id, i]) => ({ _id: id, level: ids[i] })));

  // 3) the scene starts on the ground level; the layout is remembered (re-running is refused while it is set)
  await scene.update({
    initialLevel: ids[plan.groundLevel],
    [`flags.${MODULE_ID}.${FLAG}`]: {
      version: 1, at: Date.now(), indoor: plan.indoor, foregroundElevation,
      levels: levels.map((L, i) => ({ id: ids[i], bottom: L.bottom, top: L.top })),
    },
    [`flags.${MODULE_ID}.${CHECKED}`]: 1,
  });
  plan.surfaces = await surfacesFromTiles(scene);
  plan.done = true;
  plan.ids = ids;
  return plan;
}

/**
 * Lay a converted scene out again — after walls / plateaus were drawn on it (Dungeon Draw writes Wall Height flags on
 * the new walls, the converted scene does not know them: a wall without levels stands on all of them, full height).
 * Everything the layout comes from stays in the data (Wall Height flags, ADMaps Tools regions, Levels floors), so
 * the scene is folded back into the one picture-bearing level and laid out from scratch. Surfaces made from tiles
 * stay (they belong to their tiles). Only scenes this tool laid out (its flag), so a hand-made v14 scene is never
 * flattened.
 */
export async function relayoutScene(scene) {
  if (!isV14()) return { ok: false, reason: "notV14" };
  if (!game.user?.isGM) return { ok: false, reason: "gmOnly" };
  if (!scene?.flags?.[MODULE_ID]?.[FLAG]) return { ok: false, reason: "notOurs" };
  const savedFg = _num(scene.flags[MODULE_ID][FLAG].foregroundElevation);
  const keep =scene.levels.find((L) => !!L.background?.src) ?? scene.levels.get(scene._source.initialLevel) ?? scene.levels.contents[0];
  const others = scene.levels.filter((L) => L.id !== keep.id).map((L) => L.id);
  // 1) everything back onto every level / the kept level
  const flat = (coll) => coll.filter((d) => d.levels?.size).map((d) => ({ _id: d.id, levels: [] }));
  const upd = async (type, list) => { if (list.length) await scene.updateEmbeddedDocuments(type, list, { ignoreLinks: true }); };
  await upd("Wall", flat(scene.walls));
  await upd("Tile", flat(scene.tiles));
  await upd("AmbientLight", flat(scene.lights));
  await upd("AmbientSound", flat(scene.sounds));
  await upd("Token", scene.tokens.filter((t) => t.level !== keep.id).map((t) => ({ _id: t.id, level: keep.id })));
  // regions (surfaces, Daggerheart's areas — a wall restriction needs exactly one level), drawings and notes that name
  // a level about to go → the kept one
  const remap = (coll) => coll.filter((d) => d.levels?.size && [...d.levels].some((id) => others.includes(id)))
    .map((d) => ({ _id: d.id, levels: [...new Set([...d.levels].map((id) => (others.includes(id) ? keep.id : id)))] }));
  await upd("Region", remap(scene.regions));
  await upd("Drawing", remap(scene.drawings));
  await upd("Note", remap(scene.notes));
  // 2) one level again, open both ways
  await scene.update({ initialLevel: keep.id, ...Object.fromEntries([delKey(`flags.${MODULE_ID}.${FLAG}`)]) });
  if (others.length) await scene.deleteEmbeddedDocuments("Level", others);
  // the top back to the old foregroundElevation — convertScene saves it again from there
  await scene.updateEmbeddedDocuments("Level", [{ _id: keep.id, elevation: { bottom: null, top: savedFg }, visibility: { levels: [] } }]);
  // 3) and the layout from scratch
  return convertScene(scene);
}

/** A one-level v13 scene whose Levels background stood below 0 (and its level still has a floor). */
const _belowGround = (scene) => ((_num(scene?.flags?.levels?.backgroundElevation) ?? 0) < 0)
  && (scene.levels.size === 1) && Number.isFinite(scene.levels.contents[0]?._source?.elevation?.bottom ?? -Infinity);

/**
 * The user (01.12.2026): «высота заднего фона −15 и регион −15 — игроки начинали на 0, но могли спуститься; не упадут
 * в черноту?» They did: v14 draws a level's background at the level's BOTTOM — 0 after core migration (Levels'
 * backgroundElevation is not carried over) — and a token at −15 went under the picture. The level is opened downward
 * (bottom −∞): the picture lies under everything again; its base stays min(top, 0) = 0, so tokens are dropped at 0.
 */
async function _openBelowGround(scene) {
  if (!_belowGround(scene)) return false;
  const L = scene.levels.contents[0];
  await scene.updateEmbeddedDocuments("Level", [{ _id: L.id, elevation: { bottom: null, top: L._source.elevation?.top ?? null } }]);
  return true;
}

/** Remember that the scene was looked at (converted, nothing to convert, or «don't ask») — no more offers for it. */
async function _markChecked(scene) {
  if (scene?.flags?.[MODULE_ID]?.[CHECKED]) return;
  try { await scene.update({ [`flags.${MODULE_ID}.${CHECKED}`]: 1 }); } catch (_e) { /* not the GM's scene to write */ }
}

/**
 * What a v13 scene still needs in v14 (null — nothing): its heights laid out into levels, Levels roof tiles turned
 * into surfaces, mirrored tiles put back into their frames. Cheap — no canvas needed.
 */
export function v14Needs(scene) {
  if (!scene || scene.flags?.[MODULE_ID]?.[CHECKED] || scene.flags?.[MODULE_ID]?.[FLAG]) return null;
  const plan = analyzeScene(scene);
  const have = new Set(scene.regions.map((r) => r.flags?.[MODULE_ID]?.v14SurfaceOf).filter(Boolean));
  const roofs = scene.tiles.filter((t) => !have.has(t.id) && _needsSurface(scene, t)).length;
  const mirrored = scene.tiles.filter((t) => ((t.texture.scaleX < 0) || (t.texture.scaleY < 0))
    && !((t.texture.anchorX === 0.5) && (t.texture.anchorY === 0.5))).length;
  const below = !plan.ok && _belowGround(scene);
  if (!plan.ok && !roofs && !mirrored && !below) return null;
  return { plan, roofs, mirrored, below };
}

/* ───────────────────────── Surfaces from Levels tiles ───────────────────────── */

/** Tiles Levels treated as a ceiling/floor that blocks seeing and moving through it (the «collision» of a tile). */
const _isLevelsBlockingTile = (t) => (t.flags?.levels?.noCollision === false) || (t.flags?.levels?.blockSightMovement === true);

// noCollision:false is merely Levels' default, so most «blocking» tiles are decoration. Levels tested the pixel under
// the sight line (alpha ≥ 0.99), so moving pictures (birds, fire, chains) practically never blocked — skip them.
const _VIDEO_EXT = /\.(webm|mp4|m4v|ogv|ogg|mov)(\?.*)?$/i;
// An SVG tile is a map marker (a ladder, an arrow), not a floor; its pixels can't be traced either.
const _SVG_EXT = /\.svg(\?.*)?$/i;

/**
 * Does this blocking tile need a v14 surface? Not a video; not lying on the ground — Levels already cut every sight
 * line at the background plane, and a core surface there separates nothing (core skips a surface at the lower end of
 * a ray) — unless the scene goes below ground (cellar tiles), where the ground tile is the cellar's ceiling.
 */
function _needsSurface(scene, t) {
  if (!_isLevelsBlockingTile(t) || t.hidden) return false;
  const src = String(t.texture?.src ?? "");
  if (_VIDEO_EXT.test(src) || _SVG_EXT.test(src)) return false;
  const ground = _num(scene.flags?.levels?.backgroundElevation) ?? 0;
  const z = _num(t.elevation) ?? 0;
  if (z > ground) return true;
  if (z < ground) return true;
  return scene.tiles.some((o) => (_num(o.elevation) ?? 0) < ground);
}

/**
 * Mirrored tiles of a world scene: the server migration gave them anchor 0, and v14 mirrors around the anchor — the
 * picture lies beside its frame. Same fix as for imported scenes (compat _centreMirroredTiles). Returns the count.
 */
async function _fixMirroredTiles(scene) {
  const plain = scene.tiles
    .filter((t) => ((t.texture.scaleX < 0) || (t.texture.scaleY < 0)) && !((t.texture.anchorX === 0.5) && (t.texture.anchorY === 0.5)))
    .map((t) => t.toObject());
  if (!plain.length) return 0;
  _centreMirroredTiles(plain);
  // The picture does not move — only its anchor. ⚠️ Mass Edit links (S_LINK) would drag the linked walls and regions
  // by the x/y change (01.12.2026: a building's 96 walls slid by half a tile) → ignoreLinks.
  await scene.updateEmbeddedDocuments("Tile", plain.map((t) => ({
    _id: t._id, x: t.x, y: t.y, "texture.anchorX": t.texture.anchorX, "texture.anchorY": t.texture.anchorY,
  })), { ignoreLinks: true });
  return plain.length;
}

/**
 * Wait until the canvas is not drawing (≤ 15 s). Creating levels on the viewed scene redraws it, and Scene#view while
 * the canvas is loading only warns and returns — tiles were traced mid-redraw (no picture → a box) and the view did
 * not come back after «convert all» (01.12.2026).
 */
async function _canvasIdle() {
  await new Promise((r) => setTimeout(r, 50));
  for (let i = 0; (i < 150) && canvas?.loading; i++) await new Promise((r) => setTimeout(r, 100));
}

/** Right after a scene or level is drawn a tile's picture may still be loading — wait for it (≤ 3 s). */
async function _tileTextureReady(obj) {
  for (let i = 0; i < 30; i++) {
    const res = obj?.texture?.baseTexture?.resource;
    const src = res?.source ?? res?.bitmap;
    if (Number(src?.naturalWidth ?? src?.videoWidth ?? src?.width) > 0) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return false;
}

/** The tile's box as a v14 region rectangle (x,y = the anchor point, turned around it). */
function _tileRectShape(t) {
  return {
    type: "rectangle", x: Number(t.x) || 0, y: Number(t.y) || 0,
    width: Number(t.width) || 0, height: Number(t.height) || 0,
    anchorX: Number(t.texture?.anchorX) || 0, anchorY: Number(t.texture?.anchorY) || 0,
    rotation: Number(t.rotation) || 0,
  };
}

/**
 * Levels tiles that blocked sight through them (roofs, canopies, decks) → core surfaces: a region at the tile's
 * elevation with «Define Surface» stopping SIGHT, light and sound across it — in v14 a tile is only a picture, the
 * Levels tile collision is retired (Levels 7: «use Regions and the Define Surface behavior instead»). Movement is
 * NOT stopped: walking up a ramp onto a roof would hit the surface from below (ADMaps Tools moves walkers itself).
 * Shape: the opaque part of the picture (tileOpacityShapes) when the scene is the viewed one, else the tile's box.
 * v14 draws only the viewed level's tiles, so the levels holding pending tiles are viewed in turn and the view comes
 * back to where it was. Skips tiles that already have their surface; see _needsSurface for which tiles count.
 * Returns {created, traced, boxes, skipped}.
 */
export async function surfacesFromTiles(scene) {
  if (!isV14() || !game.user?.isGM || !scene) return { created: 0, traced: 0, boxes: 0, skipped: 0 };
  const have = new Set(scene.regions.map((r) => r.flags?.[MODULE_ID]?.v14SurfaceOf).filter(Boolean));
  const pending = scene.tiles.filter((t) => !have.has(t.id) && _needsSurface(scene, t));
  if (!pending.length) return { created: 0, traced: 0, boxes: 0, skipped: 0 };
  let traceFn = null;
  try { traceFn = (await import("./region-from-tile.mjs")).tileOpacityShapes; } catch (_e) { traceFn = null; }

  const SKIP = "skip";
  const traceOf = new Map();          // tile id → shapes | SKIP
  await _canvasIdle();
  if (traceFn && (scene.id === canvas?.scene?.id)) {
    const back = canvas.level?.id ?? null;
    const others = new Set();
    for (const t of pending) for (const id of (t.levels ?? [])) if (id !== back) others.add(id);
    for (const levelId of [back, ...others]) {
      if (levelId && (levelId !== canvas.level?.id)) { await scene.view({ level: levelId }); await _canvasIdle(); }
      for (const t of pending) {
        const obj = t.object;
        if (traceOf.has(t.id) || !obj) continue;
        let r = null;
        try { r = traceFn(obj); } catch (_e) { r = null; }
        if (r?.error === "noImage" && await _tileTextureReady(obj)) {
          try { r = traceFn(obj); } catch (_e) { r = null; }
        }
        if (r?.shapes?.length) traceOf.set(t.id, r.shapes);
        // nothing solid in the picture (a shadow, a haze) — Levels never blocked through it either
        else if (r?.error === "noOpaque") traceOf.set(t.id, SKIP);
      }
    }
    if (back && (canvas.level?.id !== back)) { await scene.view({ level: back }); await _canvasIdle(); }
  }

  const data = [];
  let traced = 0, boxes = 0, skipped = 0;
  for (const t of pending) {
    let shapes = traceOf.get(t.id) ?? null;
    if (shapes === SKIP) { skipped++; continue; }
    if (shapes) traced++;
    else { shapes = [_tileRectShape(t)]; boxes++; }
    const z = _num(t.elevation) ?? 0;
    data.push({
      name: _t("surfaceName", { ft: _fmt(z) }),
      color: "#7c8db0",
      shapes,
      elevation: { bottom: z, top: z },
      visibility: CONST.REGION_VISIBILITY?.LAYER ?? 0,
      behaviors: [{
        type: "defineSurface", name: _t("surfaceName", { ft: _fmt(z) }),
        system: { placement: "bottom", light: true, move: false, sight: true, sound: true, occlusion: false, exposure: false, culling: false },
      }],
      flags: { [MODULE_ID]: { v14SurfaceOf: t.id } },
    });
  }
  if (data.length) await scene.createEmbeddedDocuments("Region", data);
  return { created: data.length, traced, boxes, skipped };
}

/* ───────────────────────── UI ───────────────────────── */

function _report(scene, plan) {
  const s = plan.stats;
  const rows = plan.levels.map((L, i) => {
    const walls = Object.values(plan.wallLevels).filter((idx) => idx.includes(i)).length + s.wallsAll;
    const tiles = Object.values(plan.tileLevels).filter((v) => (v === i) || (Array.isArray(v) && (!v.length || v.includes(i)))).length;
    const mark = (i === plan.bgLevel) ? " 🖼" : "";
    return `<li>${_levelName(L)}${mark} — ${_t("rowCounts", { walls, tiles })}</li>`;
  }).join("");
  const warn = [];
  if (s.wallsFloating) warn.push(_t("warnFloating", { n: s.wallsFloating }));
  if (s.wallsDegenerate) warn.push(_t("warnDegenerate", { n: s.wallsDegenerate }));
  return `<p>${_t(plan.indoor ? "kindIndoor" : "kindTerrain")}</p><ul>${rows}</ul>`
    + (warn.length ? `<p class="notification warning">${warn.join("<br>")}</p>` : "")
    + `<p>${_t("backupHint")}</p>`;
}

async function _convertWithDialog(scene) {
  const plan = analyzeScene(scene);
  if (!plan.ok) {
    // one level is enough, but the Levels roof tiles still get their surfaces
    if ((plan.reason === "noHeights") && scene.tiles.some((t) => _needsSurface(scene, t))) {
      const res = await convertScene(scene);
      if (res?.surfacesOnly) { ui.notifications.info(_t("doneSurfaces", { scene: scene.name, n: res.surfaces.created })); return; }
    }
    ui.notifications.info(_t(`reason.${plan.reason}`));
    return;
  }
  const ok = await foundry.applications.api.DialogV2.confirm({
    window: { title: _t("title", { scene: scene.name }) },
    content: _report(scene, plan),
    yes: { label: _t("convert") },
  });
  if (!ok) return;
  const res = await convertScene(scene);
  if (res?.done) ui.notifications.info(_t("done", { scene: scene.name, n: res.levels.length }));
  else ui.notifications.warn(_t(`reason.${res?.reason ?? "noHeights"}`));
}

/* ── v13 map opened in v14: offer the conversion ── */

const _offered = new Set();     // «not now» — not again this session
let _bulk = false;              // the «all scenes» run views scenes itself — no offers meanwhile

async function _offerOnOpen(scene) {
  if (_bulk || !scene || _offered.has(scene.id) || !game.user?.isGM) return;
  const needs = v14Needs(scene);
  if (!needs) return;
  _offered.add(scene.id);
  const others = game.scenes.filter((s) => (s.id !== scene.id) && v14Needs(s)).length;
  const buttons = [{ action: "one", label: _t("offerConvert"), default: true }];
  if (others) buttons.push({ action: "all", label: _t("offerAll", { n: others + 1 }) });
  buttons.push({ action: "later", label: _t("offerLater") }, { action: "never", label: _t("offerNever") });
  // One plain line and the buttons — no list of what is inside the map, no levels report, no backup warning (03.12.2026,
  // the owner: «Имя карты создана для Фаундри 13, для правильной работы требуется конвертация. Ниже кнопки — без всей
  // этой технической лабуды»).
  const choice = await foundry.applications.api.DialogV2.wait({
    window: { title: _t("offerTitle") },
    content: `<p>${_t("offerText", { scene: `<b>${foundry.utils.escapeHTML(scene.name)}</b>` })}</p>`,
    buttons, rejectClose: false,
  }).catch(() => null);
  if (choice === "never") return _markChecked(scene);
  if (choice === "one") {
    const res = await convertScene(scene);
    ui.notifications.info(res?.done && !res.surfacesOnly ? _t("done", { scene: scene.name, n: res.levels.length }) : _t("offerDoneOne", { scene: scene.name }));
  }
  if (choice === "all") await convertAllScenes();
}

/**
 * Every scene of the world that still needs v14 → converted. Each is viewed while it is converted (roof outlines are
 * traced from the drawn pictures), then the view comes back.
 */
export async function convertAllScenes() {
  if (!isV14() || !game.user?.isGM || _bulk) return 0;
  const todo = game.scenes.filter((s) => v14Needs(s));
  if (!todo.length) return 0;
  _bulk = true;
  const back = canvas?.scene ?? null;
  let n = 0;
  try {
    for (const s of todo) {
      ui.notifications.info(_t("allProgress", { i: n + 1, n: todo.length, scene: s.name }));
      try {
        await _canvasIdle();
        if (canvas?.scene?.id !== s.id) { await s.view(); await _canvasIdle(); }
        await convertScene(s);
        n++;
      } catch (e) { console.error(`[${MODULE_ID}] v14: converting «${s.name}» failed`, e); }
    }
  } finally {
    await _canvasIdle();
    if (back && (canvas?.scene?.id !== back.id)) await back.view();
    _bulk = false;
  }
  ui.notifications.info(_t("allDone", { n }));
  return n;
}

/* ── v14: the levels follow the heights while the map is drawn ── */
//
// WHY (01.12.2026, the user): «делай чтобы уровни сам ставил по плато» — in v14 a wall has no height of its own, it
// stands on scene levels; by hand that is «make levels first, draw the cliff while viewing the ground level». The map
// keeps being drawn the v13 way instead: a wall gets a height (the Wall Height flags, «Высота стены» in its window —
// a cliff drawn over an existing plateau edge gets it by itself), plateaus / stairs / water get theirs from ADMaps
// Tools, and the scene's levels are laid out again from those heights a moment after an edit. Scenes whose levels
// were made by hand in v14 (no layout flag of ours) are never touched.

const SYNC_DELAY = 1500;
const _syncTimers = new Map();
let _syncing = false;
const _HEIGHT_TYPES = ["plateau", "stairs", "water"];
const _isHeightRegion = (r) => _HEIGHT_TYPES.includes(r?.flags?.[MODULE_ID]?.type);
/** The one client that keeps the layout: the active GM. */
const _isSyncer = () => !!game.user?.isGM && ((game.users?.activeGM?.id ?? game.user.id) === game.user.id);

function _queueSync(scene) {
  if (!scene || _bulk || _syncing || !_isSyncer()) return;
  clearTimeout(_syncTimers.get(scene.id));
  _syncTimers.set(scene.id, setTimeout(() => {
    _syncTimers.delete(scene.id);
    syncLayout(scene).catch((e) => console.error(`[${MODULE_ID}] v14 levels: sync «${scene.name}» failed`, e));
  }, SYNC_DELAY));
}

const _sameIds = (a, b) => {
  const x = [...(a ?? [])].sort(), y = [...(b ?? [])].sort();
  return (x.length === y.length) && x.every((v, i) => v === y[i]);
};

/**
 * Bring a scene's levels in line with its heights. A flat scene that got heights → laid out; a scene laid out by us →
 * the same level bands: only the placeables whose level changed are updated, other bands: laid out again
 * (relayoutScene; no heights left → one level). Hand-made v14 levels → nothing. Returns what was done.
 */
export async function syncLayout(scene) {
  if (!isV14() || !scene || !game.scenes.has(scene.id) || !game.user?.isGM) return null;
  const ours = scene.flags?.[MODULE_ID]?.[FLAG];
  if ((scene.levels.size > 1) && !ours) return null;
  if (_syncing) return null;
  _syncing = true;
  try {
    await _refreshAutoHeights(scene);
    if (!ours) {
      const plan = analyzeScene(scene);
      return plan.ok ? { action: "convert", res: await convertScene(scene) } : null;
    }
    const plan = analyzeScene(scene, { ignoreLevels: true });
    const cur = ours.levels ?? [];
    const sameBands = plan.ok && (plan.levels.length === cur.length) && cur.every((c) => scene.levels.has(c.id))
      && plan.levels.every((L, i) => ((L.bottom ?? null) === (cur[i].bottom ?? null)) && ((L.top ?? null) === (cur[i].top ?? null)));
    if (!sameBands) return { action: "relayout", res: await relayoutScene(scene) };

    const ids = cur.map((c) => c.id);
    const want = (map, id, all = []) => (id in map) ? (Array.isArray(map[id]) ? map[id] : [map[id]]).map((i) => ids[i]) : all;
    const upd = { Wall: [], Tile: [], AmbientLight: [], AmbientSound: [], Token: [] };
    for (const w of scene.walls) {
      if (_isSystemWall(w)) continue;
      const v = want(plan.wallLevels, w.id);
      if (!_sameIds(w.levels, v)) upd.Wall.push({ _id: w.id, levels: v });
    }
    for (const t of scene.tiles) { const v = want(plan.tileLevels, t.id); if (!_sameIds(t.levels, v)) upd.Tile.push({ _id: t.id, levels: v }); }
    for (const l of scene.lights) { const v = want(plan.lightLevels, l.id); if (!_sameIds(l.levels, v)) upd.AmbientLight.push({ _id: l.id, levels: v }); }
    for (const s of scene.sounds) { const v = want(plan.soundLevels, s.id); if (!_sameIds(s.levels, v)) upd.AmbientSound.push({ _id: s.id, levels: v }); }
    for (const t of scene.tokens) { const i = plan.tokenLevels[t.id]; if ((i !== undefined) && (t.level !== ids[i])) upd.Token.push({ _id: t.id, level: ids[i] }); }
    let n = 0;
    for (const [type, list] of Object.entries(upd)) {
      if (!list.length) continue;
      await scene.updateEmbeddedDocuments(type, list, { ignoreLinks: true });
      n += list.length;
    }
    return { action: "update", n };
  } finally { _syncing = false; }
}

/**
 * A wall drawn over the edge between two floor heights (a plateau edge, the top of stairs) without a height of its
 * own → a cliff: from the lower floor to the upper one (ADMaps Tools surfaces, a moment either side of the wall's
 * middle). null — the same floor on both sides (a wall of a house: full height, as without Wall Height).
 */
function _cliffSpan(scene, c) {
  const fn = globalThis.__admLevelsElevAtXY;
  if (typeof fn !== "function" || !Array.isArray(c) || c.length < 4) return null;
  const [ax, ay, bx, by] = c.map(Number);
  const len = Math.hypot(bx - ax, by - ay);
  if (!(len > 0)) return null;
  const off = (Number(scene?.grid?.size) || 100) * 0.3;
  const nx = -(by - ay) / len, ny = (bx - ax) / len;
  const mx = (ax + bx) / 2, my = (ay + by) / 2;
  const ground = _num(scene?.flags?.levels?.backgroundElevation) ?? 0;
  const floor = (x, y) => { let v = null; try { v = fn(x, y, 1e6); } catch (_e) { v = null; } return Number.isFinite(Number(v)) && (v !== null) ? Number(v) : ground; };
  const a = floor(mx + nx * off, my + ny * off), b = floor(mx - nx * off, my - ny * off);
  if (Math.abs(a - b) < EPS) return null;
  return { bottom: Math.min(a, b), top: Math.max(a, b) };
}

/**
 * Walls whose height the module gave (flag autoHeight) follow the floors around them: the plateau raised from 15 to
 * 30 → its edge walls become 0–30; no step left → full height again. A height set by hand is never touched.
 */
async function _refreshAutoHeights(scene) {
  const upd = [];
  for (const w of scene.walls) {
    if (!w.flags?.[MODULE_ID]?.autoHeight || _isSystemWall(w)) continue;
    const span = _cliffSpan(scene, w.c);
    const f = w.flags?.["wall-height"] ?? {};
    const b = span?.bottom ?? null, t = span?.top ?? null;
    if (((f.bottom ?? null) === b) && ((f.top ?? null) === t)) continue;
    upd.push({ _id: w.id, "flags.wall-height.bottom": b, "flags.wall-height.top": t });
  }
  if (upd.length) await scene.updateEmbeddedDocuments("Wall", upd, { ignoreLinks: true, admAutoHeight: true });
  return upd.length;
}

/**
 * Where a token dropped at (x, y) — its centre — should stand (v14). Core puts it on the VIEWED level's base: viewing
 * the 30 ft rim of a «well» drawn with plateaus, a token dropped into the well's middle hung at 30 (the user,
 * 01.12.2026). Here: the highest ADMaps Tools surface (plateau / stairs / water) at the point below the viewed level's
 * top; none — terrain laid out by us: the ground (0); a building (its floors are tiles, not regions) or anything else
 * — null (keep core's). Returns {elevation, level} or null.
 */
export function dropFloorAt(scene, x, y) {
  if (!isV14() || !scene || (scene.id !== canvas?.scene?.id)) return null;
  const fn = globalThis.__admLevelsElevAtXY;
  if (typeof fn !== "function") return null;
  const viewed = canvas.level;
  const multi = scene.levels.size > 1;
  const top = multi ? (_num(viewed?.elevation?.top) ?? Infinity) : Infinity;
  let floor = null;
  try { floor = fn(x, y, Number.isFinite(top) ? top - 0.01 : 1e6); } catch (_e) { floor = null; }
  if ((floor === null) || !Number.isFinite(Number(floor))) {
    // the GM's floor (tools/v14-floors.mjs) — its bottom, as Levels put a new token on the UI range's bottom
    const g = gmFloor();
    if (g && Number.isFinite(g.bottom)) return { elevation: g.bottom, level: viewed?.id };
    const ours = scene.flags?.[MODULE_ID]?.[FLAG];
    if (!multi || !ours || ours.indoor) return null;
    floor = 0;
  }
  const e = Number(floor);
  const level = multi ? (levelAtElevation(scene, e, viewed?.id) ?? viewed?.id) : viewed?.id;
  return { elevation: e, level };
}

/** «Высота стены» in the wall window (v14 without the Wall Height module): the same flags Wall Height kept. */
function _wallHeightField(app, element) {
  const root = element instanceof HTMLElement ? element : (element?.[0] ?? null);
  if (!root || root.querySelector("[data-adm-wall-height]") || game.modules.get("wall-height")?.active) return;
  const doc = app?.document;
  if (!doc) return;
  const f = doc.flags?.["wall-height"] ?? {};
  const val = (v) => (Number.isFinite(Number(v)) && (v !== null) && (v !== "")) ? String(Number(v)) : "";
  const group = document.createElement("div");
  group.className = "form-group";
  group.dataset.admWallHeight = "1";
  group.innerHTML = `<label>${_t("wallHeight")}</label>
    <div class="form-fields">
      <label style="flex:0 0 auto">${_t("wallHeightBottom")}</label>
      <input type="number" step="any" name="flags.wall-height.bottom" value="${val(f.bottom)}" placeholder="−∞">
      <label style="flex:0 0 auto">${_t("wallHeightTop")}</label>
      <input type="number" step="any" name="flags.wall-height.top" value="${val(f.top)}" placeholder="∞">
    </div>
    <p class="hint">${_t("wallHeightHint")}</p>`;
  const levelsGroup = root.querySelector('[name="levels"]')?.closest(".form-group");
  if (levelsGroup) levelsGroup.after(group);
  else root.querySelector(".standard-form, form")?.prepend(group);
}

/* ── v14 map imported into v13: back to the v13 format before core sees it ── */

/**
 * Scene.fromImport wrapper (v13): core refuses data from a newer core, and importFromJSON (core «Import Data»,
 * ADMaps Tools folder import) as well as ADMaps Browser all come through here — scene-format.mjs turns the data into
 * v13 first. The report goes to the GM: what v13 has no place for.
 */
function _installV13Import(isEnabled) {
  const convert = (source) => {
    if (!isEnabled() || !isV14SceneData(source)) return source;
    const { data, report } = sceneDataToV13(source, { coreVersion: game.version });
    // One plain line for the GM, as the v14 offer window has (03.12.2026, the owner: «без технической лабуды»; «для
    // конверта из 14 пишем, что карта для 14-ой»). What v13 has no place for goes to the console only.
    ui.notifications.info(_t("fromV14", { scene: data.name ?? "" }));
    const dropped = Object.entries(report.dropped).map(([k, v]) => `${k}: ${v}`).join(", ");
    if (dropped) console.info(`[${MODULE_ID}] «${data.name ?? ""}» from Foundry 14 — not carried over to 13: ${dropped}`);
    return data;
  };
  const cls = CONFIG.Scene.documentClass;
  if (globalThis.libWrapper?.register) {
    try {
      libWrapper.register(MODULE_ID, "CONFIG.Scene.documentClass.fromImport", function (wrapped, source, ...rest) {
        return wrapped(convert(source), ...rest);
      }, "WRAPPER");
      return;
    } catch (e) { console.warn(`[${MODULE_ID}] v13 import: libWrapper failed, direct patch`, e); }
  }
  const orig = cls?.fromImport;
  if (typeof orig !== "function" || orig.__admV13Import) return;
  const patched = function (source, ...rest) { return orig.call(this, convert(source), ...rest); };
  patched.__admV13Import = true;
  cls.fromImport = patched;
}

/* ── v14: wall heights on a one-level scene — Wall Height's rule from v13 ── */

// Wall Height (v13, scripts/patches.js _testEdgeInclusion + setSourceElevation) let a wall into a polygon only when
// the source's height range [b, t] lies inside the wall's [bottom, top]: a token sees and walks from its «eyes»
// (elevation + 0.89 × its size in grid units, or its own tokenHeight), walks from its feet to its eyes; a probe may pass
// {b, t} on its origin or in its options (ADMaps Pathfinder, Daggerheart). An ambient light or sound — from its
// elevation to its Levels range top (Wall Height's «advanced lighting», global in the user's v13 world); a check with no
// source and no {b, t} — every wall, at any height (Wall Height let those through untouched). A building laid out in levels
// keeps core's rule (a wall blocks the whole height of its levels).

/** Wall Height's eye height above a token's elevation (compat.losDiff — the user's v13 Wall Height settings). */
const _losDiff = (doc) => losDiff(doc);

/**
 * The height range a polygon is computed for (cached on the polygon until it is initialized again); `none` — nothing
 * to go by (no source, no {b, t}): the wall blocks at every height, as with Wall Height («no object → as core»).
 */
function _sourceSpan(poly) {
  if (poly._admWH) return poly._admWH;
  const cfg = poly.config ?? {};
  const b = _num(cfg.b), t = _num(cfg.t);
  let span = null;
  if ((b !== null) || (t !== null)) span = { b: b ?? t, t: t ?? b };
  else {
    const doc = cfg.source?.object?.document;
    if (doc?.documentName === "Token") {
      const d = _losDiff(doc);
      // movement: core tests from the token's centre (TokenDocument#getMovementOrigin: feet + half its depth); Wall Height
      // counted from the feet — back to them
      if (cfg.type === "move") {
        const half = (Number(doc.depth) || 1) * (Number(doc.parent?.grid?.distance) || 5) / 2;
        const o = _num(poly.origin?.elevation);
        const e = (o === null) ? (_num(doc.elevation) ?? 0) : (o - half);
        span = { b: e, t: e + d };
      }
      else { const e = (_num(doc.elevation) ?? 0) + d; span = { b: e, t: e }; }
    }
    // an ambient light / sound: Wall Height's «advanced lighting» (the user had it global in v13) — from its
    // elevation up to its Levels range top (getLevelsBounds); no elevation — only walls without a height block it
    else if (doc) {
      const e = _num(doc.elevation);
      span = (e === null) ? { b: -Infinity, t: Infinity } : { b: e, t: _num(doc.flags?.levels?.rangeTop) ?? e };
    }
  }
  return (poly._admWH = span ?? { none: true });
}

let _wallHeightsOn = false;
function installWallHeights() {
  if (_wallHeightsOn || !isV14() || !globalThis.libWrapper?.register) return;
  _wallHeightsOn = true;
  // Token#losHeight — Wall Height defined it (wall-height.js: Token.prototype.losHeight = elevation + the token's
  // height) and everything that reads token heights asks it: ADMaps Pathfinder (a step's span [floor, floor + height]),
  // «Partial fade», Better Roofs. Without the module it was undefined → height 0 → a step on the 15 ft bridge of
  // «Ворота» spanned 15–15 and a wall −∞…15 under it blocked the path (02.12.2026: «почему зомби не может пройти по
  // мостику на высоте 15»). The same getter, the user's v13 settings (compat.losDiff).
  try {
    const TP = foundry.canvas.placeables.Token.prototype;
    if (!Object.getOwnPropertyDescriptor(TP, "losHeight") && !game.modules.get("wall-height")?.active) {
      Object.defineProperty(TP, "losHeight", {
        get() { const d = this.document; return (Number(d?.elevation) || 0) + losDiff(d); },
        configurable: true,
      });
    }
  } catch (e) { console.warn(`[${MODULE_ID}] v14: Token#losHeight`, e); }
  // The eyes (and the token's own light) at that height too, as Wall Height put them (patches.js _getVisionSourceData:
  // data.elevation = losHeight). Core puts them at feet + half the token's depth (TokenDocument#getMovementOrigin): a
  // zombie standing on the 15 ft bridge of «Ворота» looked from 17.5 instead of 21.7, the ray down to the tokens in the
  // yard crossed the bridge's own surface right under it and they stayed unseen (02.12.2026, «зомби не видит кучу
  // токенов с моста»). Movement keeps core's origin (walls by height read its feet — _sourceSpan).
  if (!game.modules.get("wall-height")?.active) {
    const eyes = function (wrapped, data = {}, ...rest) {
      const o = wrapped(data, ...rest);
      try { if (o) o.elevation = (Number(data?.elevation ?? this.elevation) || 0) + losDiff(this); } catch (_e) { /* core's */ }
      return o;
    };
    for (const m of ["getVisionOrigin", "getLightOrigin"]) {
      try { libWrapper.register(MODULE_ID, `foundry.documents.TokenDocument.prototype.${m}`, eyes, "WRAPPER"); }
      catch (e) { console.warn(`[${MODULE_ID}] v14: TokenDocument#${m}`, e); }
    }
  }
  const P = "foundry.canvas.geometry.ClockwiseSweepPolygon.prototype";
  try {
    // a probe's height on its origin ({x, y, b, t} — v14 rebuilds the origin as {x, y, elevation}) → its options
    libWrapper.register(MODULE_ID, `${P}.initialize`, function (wrapped, origin, config, ...rest) {
      this._admWH = null;
      if (config && origin && ((origin.b !== undefined) || (origin.t !== undefined))) {
        config.b ??= origin.b;
        config.t ??= origin.t;
      }
      return wrapped(origin, config, ...rest);
    }, "WRAPPER");
    libWrapper.register(MODULE_ID, `${P}._testEdgeInclusion`, function (wrapped, edge, ...rest) {
      const res = wrapped(edge, ...rest);
      if (!res) return res;
      const o = edge?.object;
      const doc = (o?.documentName === "Wall") ? o : o?.document;   // v14: the edge's object is the WallDocument
      const wh = doc?.flags?.["wall-height"];
      if (!wh) return res;
      const bottom = _num(wh.bottom) ?? -Infinity, top = _num(wh.top) ?? Infinity;
      if ((bottom === -Infinity) && (top === Infinity)) return res;
      if ((this.config?.level?.parent?.levels?.size ?? 1) > 1) return res;   // a building: core's levels
      const s = _sourceSpan(this);
      if (s.none) return res;
      return (s.b >= bottom) && (s.t <= top);
    }, "WRAPPER");
  } catch (e) { console.error(`[${MODULE_ID}] v14 wall heights`, e); }
}

/**
 * A scene laid out in levels before 02.12.2026 that has no Levels floors → one level again (relayoutScene folds it and
 * convertScene leaves terrain as one level). The GM runs it once; returns what was folded.
 */
export async function flattenTerrainScenes(scenes = game.scenes?.contents ?? []) {
  if (!isV14() || !game.user?.isGM) return { n: 0 };
  const todo = scenes.filter((s) => s.flags?.[MODULE_ID]?.[FLAG] && (s.levels.size > 1)
    && (!CORE_LEVELS || !(s.flags?.levels?.sceneLevels ?? []).length));
  const failed = [];
  let n = 0;
  _bulk = true;
  try {
    for (const s of todo) {
      try { await relayoutScene(s); n++; } catch (e) { failed.push(s.name); console.error(`[${MODULE_ID}] v14: flatten «${s.name}»`, e); }
    }
  } finally { _bulk = false; }
  return { n, failed, scenes: todo.map((s) => s.name) };
}

/**
 * A building: the token a user controls (alone) went to another level by its elevation (stairs, a floor) → that user's
 * view follows it. Core switches the view only when a token is SELECTED, and a token on a level that is not viewed has
 * no vision (Token#_isVisionSource) — a player walking upstairs was left blind until they clicked their token.
 */
function _installViewFollow() {
  Hooks.on("updateToken", (doc, changed) => {
    try {
      if (!("level" in changed) || !changed.level || (doc.parent?.id !== canvas?.scene?.id) || (doc.parent.levels.size < 2)) return;
      if (canvas.loading || !doc.object?.controlled || (canvas.tokens.controlled.length !== 1)) return;
      if (changed.level === canvas.level?.id) return;
      doc.parent.view({ level: changed.level, controlledTokens: [doc.id] });
    } catch (e) { console.warn(`[${MODULE_ID}] v14: view follows the token`, e); }
  });
}

export const TOOL = {
  id: "v14Levels",
  name: "ADM_LEVELS.settings.v14Levels.name",
  hint: "ADM_LEVELS.settings.v14Levels.hint",

  onReady({ isEnabled, moduleId }) {
    const api = {
      analyze: analyzeScene, convert: convertScene, surfaces: surfacesFromTiles, relayout: relayoutScene,
      needs: v14Needs, convertAll: convertAllScenes, toV13: sceneDataToV13, isV14Data: isV14SceneData,
      sync: syncLayout, flatten: flattenTerrainScenes,
    };
    try { const mod = game.modules.get(moduleId); if (mod) (mod.api ??= {}).v14Levels = api; } catch (_e) { /* no api */ }
    if (!isV14()) { _installV13Import(isEnabled); return; }
    // the heights of the maps themselves — not a choice of this checkbox: a cliff must hold with it off as well
    installWallHeights();
    installFloors();
    _installViewFollow();
    // terrain laid out in levels before 02.12.2026 → one level, once, by the active GM (no canvas needed: 75 scenes in
    // 4 s on the stand); a scene opened later would fold on its own anyway (syncLayout on canvasReady)
    if (isEnabled() && _isSyncer()) {
      flattenTerrainScenes()
        .then((r) => { if (r?.n) console.info(`[${MODULE_ID}] v14: ${r.n} terrain scene(s) folded into one level`, r.scenes, r.failed); })
        .catch((e) => console.error(`[${MODULE_ID}] v14: folding terrain scenes`, e));
    }
    // a v13 map opened in v14 → offer the conversion (GM)
    Hooks.on("canvasReady", (cnv) => { if (isEnabled()) _offerOnOpen(cnv?.scene); });
    if (canvas?.ready && isEnabled()) _offerOnOpen(canvas.scene);
    _installSceneMenu(isEnabled);
    // the levels following the heights while the map is drawn — its own checkbox: tools/v14-auto-levels.mjs
  },
};

/**
 * v14: the levels follow the heights while the map is drawn (see «v14: the levels follow the heights»). Installed by
 * the sub-module «Уровни по высотам» (tools/v14-auto-levels.mjs) with ITS checkbox.
 */
export function installAutoLevels(isEnabled, { autoCliff = () => false } = {}) {
  if (!isV14()) return;
  {
    // a new wall over a plateau edge → a cliff (option, off by default: walls are full height unless given one)
    Hooks.on("preCreateWall", (doc, _data, options, userId) => {
      if (!isEnabled() || !autoCliff() || (userId !== game.user?.id) || options?.admNoAutoHeight || _isSystemWall(doc)) return;
      const f = doc.flags?.["wall-height"];
      if (f && ((f.top ?? null) !== null || (f.bottom ?? null) !== null)) return;
      const span = _cliffSpan(doc.parent, doc.c);
      if (span) doc.updateSource({ flags: { "wall-height": { bottom: span.bottom, top: span.top }, [MODULE_ID]: { autoHeight: true } } });
    });
    // a height set by hand (the wall window, Mass Edit…) — the module stops deriving it from the floors
    Hooks.on("preUpdateWall", (doc, changed, options) => {
      if (!isEnabled() || options?.admAutoHeight || !doc.flags?.[MODULE_ID]?.autoHeight) return;
      if (changed.flags?.["wall-height"] !== undefined) foundry.utils.setProperty(changed, `flags.${MODULE_ID}.autoHeight`, false);
    });
    const wallHeightChanged = (changed) => ("c" in changed) || (changed.flags && ("wall-height" in changed.flags));
    Hooks.on("createWall", (doc) => { if (isEnabled() && !_isSystemWall(doc)) _queueSync(doc.parent); });
    Hooks.on("updateWall", (doc, changed) => { if (isEnabled() && !_isSystemWall(doc) && wallHeightChanged(changed)) _queueSync(doc.parent); });
    Hooks.on("deleteWall", (doc) => { if (isEnabled() && !_isSystemWall(doc)) _queueSync(doc.parent); });
    Hooks.on("createRegion", (doc) => { if (isEnabled() && _isHeightRegion(doc)) _queueSync(doc.parent); });
    Hooks.on("updateRegion", (doc, changed) => { if (isEnabled() && (_isHeightRegion(doc) || changed.flags?.[MODULE_ID])) _queueSync(doc.parent); });
    Hooks.on("deleteRegion", (doc) => { if (isEnabled() && _isHeightRegion(doc)) _queueSync(doc.parent); });
    // A scene laid out under older rules heals when the GM opens it — the same per-placeable sync as after an edit
    // (02.12.2026: 15 of 86 scenes kept their roofs «show if above» on their own level only — invisible from the
    // ground — they were laid out before that rule). Only scenes laid out by us: a flat v13 map gets the offer window.
    // On the opened scene: the cliff heights of autoHeight walls are read from the viewed canvas.
    Hooks.on("canvasReady", (cnv) => { const s = cnv?.scene; if (isEnabled() && s?.flags?.[MODULE_ID]?.[FLAG]) _queueSync(s); });
    Hooks.on("renderWallConfig", (app, element) => { if (isEnabled()) _wallHeightField(app, element); });

    // Mass Edit 3 (v14) turns a preset's Wall Height data into ITS OWN scene levels on spawn (the preset browser with
    // «Levels Migration» on, the brush always): on a scene laid out by us its levels landed over ours (it matches bounds
    // only exactly) — the preset's walls sat off the tokens' level and tokens walked through them — and it deletes the
    // wall-height flags our layout is built from. 24 of the user's 74 presets have such walls (statues, stone circle,
    // ruins, trees, houses, bridges; 02.12.2026). When WE lay the scene out — ours, or a flat scene our sync converts —
    // the preset is marked as already migrated: Mass Edit skips its level migration (metadata.levels set →
    // migrationLevels.js migrateData returns) and its level merge does nothing for an empty list (spawner.js
    // _mergeCreateLevels); the walls keep their heights and createWall → our sync lays them out. Hand-made v14 levels
    // (not ours) — Mass Edit as is. ⚠️ Relies on Mass Edit 3.3 internals — recheck after its updates.
    Hooks.on("MassEdit.spawnPreset", (preset) => {
      try {
        if (!isEnabled() || !preset || preset.metadata?.levels) return;
        const scene = canvas?.scene;   // presets spawn on the viewed scene
        if (!scene || (!scene.flags?.[MODULE_ID]?.[FLAG] && (scene.levels.size > 1))) return;
        const walls = [
          ...((preset.documentName === "Wall") ? (Array.isArray(preset.data) ? preset.data : [preset.data]) : []),
          ...(preset.attached ?? []).filter((a) => a?.documentName === "Wall").map((a) => a.data),
        ];
        if (!walls.some((w) => w?.flags?.["wall-height"]?.top || w?.flags?.["wall-height"]?.bottom)) return;
        preset.metadata = { ...(preset.metadata ?? {}), levels: [] };
      } catch (e) { console.warn(`[${MODULE_ID}] v14 levels: Mass Edit preset`, e); }
    });

    // an actor dropped from the sidebar stands on the floor under the cursor, not on the viewed level's base
    const dropWrap = function (wrapped, token, point, opts) {
      const pos = wrapped(token, point, opts);
      try {
        if (!isEnabled() || (point?.elevation !== undefined) || !pos) return pos;
        const c = token?.getCenterPoint?.(pos) ?? { x: point.x, y: point.y };
        const f = dropFloorAt(canvas?.scene, c.x, c.y);
        if (f) { pos.elevation = f.elevation; if (f.level) pos.level = f.level; }
      } catch (e) { console.warn(`[${MODULE_ID}] v14 drop floor`, e); }
      return pos;
    };
    try {
      if (globalThis.libWrapper?.register) libWrapper.register(MODULE_ID, "foundry.canvas.placeables.Token._getDropActorPosition", dropWrap, "WRAPPER");
    } catch (e) { console.warn(`[${MODULE_ID}] v14 drop floor: wrapper`, e); }
  }
}

/** Scene directory menu: «Lay out in v14 levels» and «Lay out v14 levels again» (GM). */
function _installSceneMenu(isEnabled) {
  {
    Hooks.on("getSceneContextOptions", (_app, items) => {
      if (!isEnabled() || !game.user?.isGM) return;
      items.push({
        label: `${I18N}.menu`,
        icon: '<i class="fa-solid fa-layer-group"></i>',
        visible: (li) => {
          const el = li?.dataset ? li : li?.[0];
          const scene = game.scenes.get(el?.dataset?.sceneId ?? el?.dataset?.entryId ?? el?.dataset?.documentId);
          return !!scene && (scene.levels.size <= 1);
        },
        onClick: (_ev, li) => {
          const el = li?.dataset ? li : li?.[0];
          const scene = game.scenes.get(el?.dataset?.sceneId ?? el?.dataset?.entryId ?? el?.dataset?.documentId);
          if (scene) _convertWithDialog(scene);
        },
      });
      // a scene this tool laid out: lay it out again (new walls / plateaus drawn after the conversion)
      items.push({
        label: `${I18N}.menuRelayout`,
        icon: '<i class="fa-solid fa-arrows-rotate"></i>',
        visible: (li) => {
          const el = li?.dataset ? li : li?.[0];
          const scene = game.scenes.get(el?.dataset?.sceneId ?? el?.dataset?.entryId ?? el?.dataset?.documentId);
          return !!scene?.flags?.[MODULE_ID]?.[FLAG];
        },
        onClick: async (_ev, li) => {
          const el = li?.dataset ? li : li?.[0];
          const scene = game.scenes.get(el?.dataset?.sceneId ?? el?.dataset?.entryId ?? el?.dataset?.documentId);
          if (!scene) return;
          const ok = await foundry.applications.api.DialogV2.confirm({
            window: { title: _t("title", { scene: scene.name }) },
            content: `<p>${_t("relayoutHint")}</p><p>${_t("backupHint")}</p>`,
            yes: { label: _t("menuRelayout") },
          });
          if (!ok) return;
          const res = await relayoutScene(scene);
          if (res?.done) ui.notifications.info(_t("done", { scene: scene.name, n: res.levels.length }));
          else ui.notifications.warn(_t(`reason.${res?.reason ?? "noHeights"}`));
        },
      });
    });
  }
}
