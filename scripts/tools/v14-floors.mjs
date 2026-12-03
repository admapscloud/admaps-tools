// scripts/tools/v14-floors.mjs
// ADMaps Tools (Foundry v14 only): floors without core levels — what Levels 6 and Wall Height did in v13.
//
// WHY (02.12.2026). Core v14 levels are separate layers: viewing another one redraws the whole canvas (videos and
// Sequencer effects start over, a loading bar), a token has vision only on the viewed layer, and a wall acts only on
// its own layer (a locked door of the floor above did not stop the eyes of a zombie on the top stair of «Ворота»).
// The user: «походу придётся свою имитацию левелс делать, без использования херни из ф14… спасай положение».
// So every scene is ONE core level (v14-levels.mjs folds them) and the floors are decided here by height, per viewer,
// with no redraw — the rules of Levels 6 (levels/scripts/handlers/*.js) and Wall Height, ported as they were:
//   • the viewer — the controlled token with sight, else the first controlled one (Levels' currentToken; a player
//     keeps the last one, a GM with nothing controlled has none); its eyes — Wall Height's losHeight (compat.tokenLosZ);
//   • the GM's floor — picked on the clock panel's floor row (Levels' UI range), used while no token is controlled;
//     picking it releases the tokens, as Levels did;
//   • tiles — TileHandler.isTileVisible by the viewer's eyes; with the GM's floor — below the floor's top
//     (UIHandler.inUIRangeTile, no roof mode);
//   • tokens — with the GM's floor: those whose eyes are on it (UIHandler.tokenUIWrapperIsVisible); else core
//     (vision, and the surfaces made from Levels' floor tiles between floors);
//   • drawings — elevation ≤ eyes (DrawingHandler); notes and ambient sounds — eyes within [elevation, Levels range
//     top] (NoteHandler, SoundHandler); with the GM's floor — their bottom on the floor (UIHandler.inUIRange);
//   • door icons — eyes within the door's Wall Height (Wall Height isDoorVisible);
//   • a roof fades under the mouse only above the viewer's feet / the GM's floor (Levels' hoverFadeElevation).
// Walls by height — v14-levels.mjs installWallHeights (Wall Height's own rule).

import { isV14, tokenLosZ, losDiff } from "../compat.mjs";

const MODULE_ID = "adm-levels";
// Levels 6 tileHandler.js getFlags defaults (a key present but empty gets these; a missing key stays undefined)
const DEF = { rangeTop: Infinity, rangeBottom: -Infinity, showIfAbove: false, showAboveRange: Infinity, isBasement: false, noFogHide: false, excludeFromChecker: false };

let _viewer = null;   // Levels' currentToken
let _range = null;    // the GM's floor {bottom, top} (Levels' UI range)
let _rangeScene = null;
let _installed = false;

const _num = (v) => ((v === null || v === undefined || v === "") ? null : (Number.isFinite(Number(v)) ? Number(v) : null));

function _pickViewer() {
  const c = canvas?.tokens?.controlled ?? [];
  const t = c.find((x) => x.document?.sight?.enabled) ?? c[0] ?? null;
  if (t) _viewer = t;
  else if (game.user?.isGM) _viewer = null;
}

function _viewerOk() {
  const v = _viewer;
  return (v && !v.destroyed && v.document && (v.document.parent?.id === canvas?.scene?.id)) ? v : null;
}

/** The viewer's feet and eyes, or null (no viewer). */
export function viewerEyes() {
  const v = _viewerOk();
  return v ? { e: Number(v.document.elevation) || 0, los: tokenLosZ(v) } : null;
}

/** The GM's floor while it decides (a GM, nothing controlled, a floor picked on this scene), else null. */
export function gmFloor() {
  if (!game.user?.isGM || _viewerOk() || !_range || (_rangeScene !== canvas?.scene?.id)) return null;
  return _range;
}

/** The scene's floors from Levels' list (flags.levels.sceneLevels: [bottom, top, name]), bottom first. */
export function floorsOf(scene = canvas?.scene) {
  const list = scene?.flags?.levels?.sceneLevels;
  if (!Array.isArray(list)) return [];
  return list.map((l) => ({ bottom: parseFloat(l?.[0]), top: parseFloat(l?.[1]), name: String(l?.[2] ?? "") }))
    .filter((l) => Number.isFinite(l.bottom) && Number.isFinite(l.top))
    .sort((a, b) => a.bottom - b.bottom);
}

function _levelsFlags(doc) {
  const f = {};
  for (const [k, v] of Object.entries(doc.flags?.levels ?? {})) f[k] = v ?? DEF[k];
  f.rangeBottom = doc.elevation;
  return f;
}

/** Levels 6 TileHandler.isTileVisible (the viewer's eyes), or the GM's floor (UIHandler.inUIRangeTile). */
function _tileVisible(tile) {
  const doc = tile.document;
  const r = gmFloor();
  if (r) return (Number(doc.elevation) || 0) < r.top;
  const v = viewerEyes();
  if (!v) return true;
  const bg = _num(canvas.scene?.flags?.levels?.backgroundElevation) ?? 0;
  const { los, e } = v;
  if (doc.elevation === bg) return los >= bg;
  if (!doc.flags?.levels) return true;
  const { rangeTop, rangeBottom, showIfAbove, showAboveRange, isBasement } = _levelsFlags(doc);
  if ((rangeTop === Infinity) && (rangeBottom === -Infinity)) return los >= bg;
  const inRange = (los < rangeTop) && (los >= rangeBottom);
  if (!inRange && isBasement) return false;
  if ((los < rangeBottom) && !showIfAbove && (rangeTop !== Infinity)) return false;
  if ((los < rangeBottom) && showIfAbove && (Math.abs(e - rangeBottom) > showAboveRange)) return false;
  if ((showIfAbove || (rangeTop === Infinity)) && (rangeBottom > bg) && (los < bg)) return false;
  return true;
}

/** [elevation, Levels range top] of a drawing / note / sound (Levels helpers.getRangeForDocument). */
function _docRange(doc) {
  return { b: _num(doc.elevation) ?? -Infinity, t: _num(doc.flags?.levels?.rangeTop) ?? Infinity };
}

/** A door of the viewer's floor (Wall Height isDoorVisible): the viewer's eyes — or the GM's floor bottom — within its
 *  height; no height, no viewer — yes. */
function _doorOnViewerFloor(doc) {
  const wh = doc?.flags?.["wall-height"];
  if (!wh) return true;
  const bottom = _num(wh.bottom) ?? -Infinity, top = _num(wh.top) ?? Infinity;
  const r = gmFloor();
  if (r) return (r.bottom >= bottom) && (r.bottom < top);
  const v = viewerEyes();
  return v ? ((v.los >= bottom) && (v.los <= top)) : true;
}

/** The top of a door's floor: its Wall Height top, else the top of the Levels floor its bottom stands on (a door on
 *  the 0–15 / 15–30 seam belongs to the upper one); null — unknown (door-mesh-elevation.mjs _floorTop). */
function _doorFloorTop(doc) {
  const wh = doc?.flags?.["wall-height"] ?? {};
  const top = _num(wh.top);
  if (top !== null) return top;
  const bottom = _num(wh.bottom);
  if (bottom === null) return null;
  for (const f of floorsOf(doc.parent)) if ((bottom >= f.bottom) && (bottom < f.top)) return f.top;
  return null;
}

/** UIHandler.inUIRange: the bottom on the GM's floor. */
const _onFloor = (b, r) => (b >= r.bottom) && (b < r.top);

/** Show / hide what depends on the viewer, now. */
export function refreshFloors() {
  if (!canvas?.ready) return;
  for (const layer of [canvas.tiles, canvas.drawings, canvas.notes, canvas.tokens]) {
    for (const p of layer?.placeables ?? []) p.renderFlags?.set({ refreshVisibility: true, refreshState: true });
  }
  for (const d of canvas.controls?.doors?.children ?? []) { try { d.visible = d.isVisible; } catch (_e) {} }
  for (const w of canvas.walls?.placeables ?? []) {
    for (const m of w.doorMeshes ?? []) { try { m.refresh(); } catch (_e) {} }
  }
  canvas.perception?.update({ refreshOcclusion: true, refreshSounds: true, refreshVision: true });
}

/** Pick the GM's floor ({bottom, top}; null — none, everything shows). Releases the tokens, as Levels did. */
export function setGmFloor(range) {
  if (!game.user?.isGM) return;
  _range = range ? { bottom: Number(range.bottom), top: Number.isFinite(Number(range.top)) ? Number(range.top) : Infinity } : null;
  _rangeScene = canvas?.scene?.id ?? null;
  try { if (_range) canvas.tokens?.releaseAll?.(); } catch (_e) {}
  _viewer = null;
  refreshFloors();
  Hooks.callAll("levelsUiChangeLevel");
}

export function installFloors() {
  if (_installed || !isV14() || !globalThis.libWrapper?.register) return;
  _installed = true;
  const reg = (target, fn, type = "WRAPPER") => {
    try { libWrapper.register(MODULE_ID, target, fn, type); }
    catch (e) { console.error(`[${MODULE_ID}] v14 floors: ${target}`, e); }
  };
  reg("CONFIG.Tile.objectClass.prototype.isVisible", function (wrapped, ...args) {
    const res = wrapped(...args);
    if (!res || this.isPreview) return res;
    try { return _tileVisible(this); } catch (_e) { return res; }
  });
  reg("CONFIG.Drawing.objectClass.prototype.isVisible", function (wrapped, ...args) {
    const res = wrapped(...args);
    if (!res || this.isPreview) return res;
    const { b } = _docRange(this.document);
    const r = gmFloor();
    if (r) return _onFloor(b, r);
    const v = viewerEyes();
    return v ? (b <= v.los) : res;
  });
  reg("CONFIG.Note.objectClass.prototype.isVisible", function (wrapped, ...args) {
    const res = wrapped(...args);
    if (!res || this.isPreview) return res;
    const { b, t } = _docRange(this.document);
    const r = gmFloor();
    if (r) return _onFloor(b, r);
    const v = viewerEyes();
    return v ? ((v.los >= b) && (v.los <= t)) : res;
  });
  reg("CONFIG.Token.objectClass.prototype.isVisible", function (wrapped, ...args) {
    const res = wrapped(...args);
    const r = gmFloor();
    if (!res || !r || this.isPreview) return res;
    return _onFloor(tokenLosZ(this), r);
  });
  reg("CONFIG.AmbientSound.objectClass.prototype.isAudible", function (wrapped, ...args) {
    const res = wrapped(...args);
    if (!res) return res;
    const r = gmFloor();
    const v = viewerEyes();
    const e = r ? r.bottom : v?.los;
    if (e === undefined || e === null) return res;
    const { b, t } = _docRange(this.document);
    return (e >= b) && (e <= t);
  });
  reg("foundry.canvas.containers.DoorControl.prototype.isVisible", function (wrapped, ...args) {
    const res = wrapped(...args);
    return res ? _doorOnViewerFloor(this.wall?.document) : res;
  });
  // The door leaf (a texture set on the door): core draws it at the foreground's height
  // (door-mesh.mjs _getClosedPosition: canvas.primary.foreground.elevation) — above every roof, a door of the floor
  // under a roof showed on top of it (02.12.2026, «Ворота»: «почему двери над крышей?»). As «Door leaf below the
  // roof» did in v13 (door-mesh-elevation.mjs): at the TOP of its floor — on a tie the roof wins by sort layer (tiles
  // above the scene layer of the leaf); a leaf of another floor is hidden, as Wall Height hid it (isDoorVisible).
  reg("foundry.canvas.containers.DoorMesh.prototype._getClosedPosition", function (wrapped, ...args) {
    const pos = wrapped(...args);
    try {
      const doc = this.object?.document;
      if (pos && doc && (doc.flags?.core?.elevation == null)) {
        const top = _doorFloorTop(doc);
        // Above the scene background, not «above 0» (03.12.2026, Multi Level Ship: «двери поверх всего» — the lower
        // deck's doors, floor −15…0, have top 0 and stayed at the foreground's ∞ over every deck). The leaf has
        // sort −1 and the background sort 0: level with the background it would go under it — so the background's
        // own elevation is the bar (−∞ on a scene open below ground, 0 on an ordinary one).
        const bg = Number(canvas?.primary?.background?.elevation);
        if ((top !== null) && (top > (Number.isNaN(bg) ? 0 : bg))) pos.elevation = top;
      }
    } catch (_e) { /* core's position */ }
    return pos;
  });
  reg("foundry.canvas.containers.DoorMesh.prototype._getRenderState", function (wrapped, ...args) {
    const st = wrapped(...args);
    try { if (st && !_doorOnViewerFloor(this.object?.document)) st.alpha = 0; } catch (_e) { /* shown */ }
    return st;
  });

  // A line of sight / light / sound meets a surface made from a Levels floor tile (v14-levels.mjs surfacesFromTiles)
  // only where the tile's own pixel is solid — as Levels cut it (sightHandler.js testCollision: alpha ≥ 0.99 for sight,
  // 0.1 otherwise). The surfaces are traced cell by cell: a cell the bridge's art only partly covers counts whole, and a
  // ray down from the bridge of «Ворота» hit that edge where the v13 pixel test let it pass (02.12.2026, the same tokens
  // compared: from the bridge at 15 v13 saw Корвус and Лилит in the yard, v14 did not). Movement keeps core's shapes.
  reg("foundry.documents.Scene.prototype.testSurfaceCollision", function (wrapped, origin, destination, config = {}) {
    const type = config?.type ?? "move";
    if ((type === "move") || !canvas?.ready || (this !== canvas.scene)) return wrapped(origin, destination, config);
    const mode = config?.mode ?? "any";
    const all = wrapped(origin, destination, { ...config, mode: "all" });
    if (!Array.isArray(all) || !all.length) return (mode === "any") ? false : ((mode === "all") ? [] : null);
    const alpha = (type === "sight") ? 0.99 : 0.1;
    const surfaces = this.getSurfaces({ type, level: config.level });
    const solid = (p) => {
      let ours = false;
      for (const { region, elevation } of surfaces) {
        if ((elevation !== p.elevation) || !region.polygonTree.testPoint(p, 0.75)) continue;
        const tileId = region.flags?.[MODULE_ID]?.v14SurfaceOf;
        const mesh = tileId ? canvas.tiles?.get(tileId)?.mesh : null;
        if (!mesh) return true;                         // not ours, or its tile is not drawn: core's answer
        ours = true;
        if (mesh.containsCanvasPoint(p, alpha)) return true;
      }
      return !ours;
    };
    // Levels counted a plane only strictly between the two ends (z0 < bottom < z1): a token standing ON the bridge is
    // seen from the yard below (its feet are on the plane), a light set on a floor lights it
    const lo = Math.min(Number(origin?.elevation), Number(destination?.elevation));
    const hi = Math.max(Number(origin?.elevation), Number(destination?.elevation));
    const kept = all.filter((p) => (p.elevation > lo + 1e-6) && (p.elevation < hi - 1e-6) && solid(p));
    if (mode === "any") return kept.length > 0;
    if (mode === "all") return kept;
    return kept[0] ?? null;                             // "closest": the list starts at the origin's side
  });

  // A token is seen at its feet, as Levels tested it (sightHandler.js getTestPoints: the corners at the token's
  // elevation; core puts every test point at feet + half its depth): Корвус in the yard of «Ворота» did not see the
  // zombie standing on the bridge at 15 — the ray to 17.5 crossed the bridge's floor right under the zombie; to its feet
  // the floor is the ray's end, which does not count (above). The same test in v13: seen (02.12.2026).
  // Levels tested the centre at half the token's height AND the feet; seen if any point is: both sets here.
  reg("foundry.documents.TokenDocument.prototype.getVisibilityTestPoints", function (wrapped, data = {}, ...rest) {
    const pts = wrapped(data, ...rest);
    try {
      const feet = Number(data?.elevation ?? this.elevation);
      if (!Array.isArray(pts) || !Number.isFinite(feet)) return pts;
      const mid = feet + (losDiff(this) / 2);
      for (const p of pts) p.elevation = mid;
      return pts.concat(pts.map((p) => ({ ...p, elevation: feet })));
    } catch (_e) { return pts; }
  });

  // Which tokens fade a roof — v13's rule (canvas/layers/tokens.mjs: GM — controlled, hovered, highlighted; player — own).
  // v14 adds every VISIBLE token: a lever standing at 15 under the gatehouse roof of «Ворота» faded it for the GM
  // watching from the yard, and Better Roofs, which shows a roof through the fog only while it is NOT faded, left a
  // black hole there; a player would see into every house a visible enemy stands in (02.12.2026, compared with v13).
  Hooks.on("canvasReady", () => {
    try {
      const M = CONST.TOKEN_OCCLUSION_MODES;
      canvas.tokens.occlusionMode = game.user?.isGM ? (M.CONTROLLED | M.HOVERED | M.HIGHLIGHTED) : M.OWNED;
    } catch (_e) { /* core's mode */ }
  });
  if (canvas?.ready) { try { const M = CONST.TOKEN_OCCLUSION_MODES; canvas.tokens.occlusionMode = game.user?.isGM ? (M.CONTROLLED | M.HOVERED | M.HIGHLIGHTED) : M.OWNED; } catch (_e) {} }

  // a roof fades under the mouse only above the viewer's feet / the GM's floor (Levels' hoverFadeElevation): standing
  // on the 15 ft floor, the floor itself must not vanish under the mouse. Core takes the viewed level's base (one
  // level: the ground) — after its hover pass (and the «hover anywhere» one of levels-fast-roof-fade.mjs) the tiles at
  // or below that height are un-hovered.
  const P = foundry.canvas.Canvas?.MOUSE_MOVE_HANDLER_PRIORITIES ?? { LOW: 25 };
  canvas.registerMouseMoveHandler(function () {
    const r = gmFloor();
    const v = r ? null : viewerEyes();
    const floor = r ? r.bottom : v?.e;
    if ((floor === undefined) || (floor === null)) return;
    for (const t of canvas.tiles?.placeables ?? []) {
      const m = t.mesh;
      const st = m?._hoverFadeState;
      if (!st?.hovered || !((Number(m.elevation) || 0) <= floor)) continue;
      st.hovered = false;
      st.hoveredTime = canvas.app.ticker.lastTime;
    }
  }, (P.LOW ?? 25) - 2, canvas);

  Hooks.on("controlToken", () => { _pickViewer(); refreshFloors(); });
  Hooks.on("updateToken", (doc, changed) => {
    if (!("elevation" in changed) || (doc.object !== _viewerOk())) return;
    refreshFloors();
  });
  Hooks.on("canvasReady", (cnv) => {
    _pickViewer();
    if (_rangeScene !== cnv?.scene?.id) { _range = null; _rangeScene = cnv?.scene?.id ?? null; }
    refreshFloors();
  });
  try { const mod = game.modules.get(MODULE_ID); if (mod) (mod.api ??= {}).floors = {
    list: floorsOf, get range() { return gmFloor(); }, set: setGmFloor, viewerEyes, refresh: refreshFloors,
  }; } catch (_e) { /* no api */ }
}
