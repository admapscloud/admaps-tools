// scripts/scene-format.mjs
// ADMaps Tools: scene data of Foundry v14 → the format of Foundry v13 («обратный перевод»).
//
// WHY. A map made (or re-saved) in v14 cannot be opened in v13 at all: core refuses data from a newer core version
// (ClientDocument.fromImport: «Documents from a core version newer than the running version cannot be imported»), and
// even with the version stamp forced the picture is gone (the background lives in a Level), tiles shift by half their
// size (v14 places a tile by its anchor point), wall heights are levels, tokens carry detection modes in another shape.
// v13 has no backward migration, so ADMaps Tools does it before core sees the data.
//
// WHAT IT UNDOES — every v13→v14 data migration of core (server dist/database/documents, 14.349–14.361) and our own
// layout («Разложить по уровням v14», tools/v14-levels.mjs):
//   • levels → the old scene fields (background, offsets, colour, foreground, fog overlay, foregroundElevation);
//     more than one level → Wall Height flags from the walls' levels, Levels floors (sceneLevels), the pictures of the
//     upper levels → tiles with a Levels range; a scene our tool laid out still has its Wall Height / Levels flags —
//     those are kept as they are;
//   • tiles: anchor point → top-left frame (rotation and mirroring included), occlusion «modes» bits → «mode»;
//   • tokens: detection modes object → list; level / depth dropped;
//   • regions: rotated-rectangle anchors, template regions → MeasuredTemplate, cone / line / ring → polygons,
//     teleport «destinations» → «destination»; surfaces made from Levels tiles are dropped (the tile still has its
//     Levels collision); v14-only behaviours (surface, change level, apply effect) and shapes (emanation, token, grid)
//     are dropped and counted in the report;
//   • fog «mode» → «exploration»; `_stats.coreVersion` → the running v13 version (core then imports it as its own).
// PURE: no Foundry globals — the same code runs in v13, in v14 (export «for v13») and in Node tests.

const MODULE_ID = "adm-levels";

// v14 OCCLUSION_MODES bits → v13 OCCLUSION_MODES (v14 migrateOcclusionMode: modes = [1 << (mode - 1)])
const OCCLUSION_BIT_TO_V13 = { 1: 1, 4: 3, 8: 4 };       // FADE, RADIAL, VISION; SURFACE (2) has no v13 twin
const V14_ONLY_BEHAVIORS = new Set(["defineSurface", "changeLevel", "applyActiveEffect"]);
const DEG = Math.PI / 180;

const _clone = (v) => (typeof structuredClone === "function" ? structuredClone(v) : JSON.parse(JSON.stringify(v)));
const _num = (v) => ((v === null || v === undefined || v === "") ? null : (Number.isFinite(Number(v)) ? Number(v) : null));
const _major = (ver) => Number(String(ver ?? "").split(".")[0]) || 0;
const _rot = (dx, dy, deg) => {
  const r = (Number(deg) || 0) * DEG, c = Math.cos(r), s = Math.sin(r);
  return [dx * c - dy * s, dx * s + dy * c];
};
const _round = (v) => Math.round(v * 1000) / 1000;

/** Scene data of v14 (or newer)? Levels are the mark; the version stamp backs it up. */
export function isV14SceneData(data) {
  if (!data || typeof data !== "object") return false;
  return Array.isArray(data.levels) || (_major(data._stats?.coreVersion) >= 14);
}

/**
 * v14 scene data → v13 scene data.
 * @param {object} src                       Export-shaped scene data (scene.toObject() / a JSON file).
 * @param {object} [opts]
 * @param {string} [opts.coreVersion]        The v13 version to stamp (the running game.version).
 * @returns {{data: object, report: object}} report: counters of what was converted and what v13 cannot hold.
 */
export function sceneDataToV13(src, { coreVersion = "13.351" } = {}) {
  const report = { levels: 0, wallsHeight: 0, levelPictures: 0, tiles: 0, templates: 0, polygons: 0, dropped: {} };
  const drop = (k, n = 1) => { report.dropped[k] = (report.dropped[k] || 0) + n; };
  if (!isV14SceneData(src)) return { data: src, report };
  const s = _clone(src);
  const ours = s.flags?.[MODULE_ID]?.v14Levels ?? null;          // laid out by our tool: v13 flags are still there

  // ── 1) levels → the old scene fields ──
  const levels = (Array.isArray(s.levels) ? s.levels : []).slice().sort((a, b) => (_num(a?.elevation?.bottom) ?? -Infinity) - (_num(b?.elevation?.bottom) ?? -Infinity));
  report.levels = levels.length;
  const byId = new Map(levels.map((L) => [L._id, L]));
  const bgLevel = levels.find((L) => (L._id === s.initialLevel) && L.background?.src)
    ?? levels.find((L) => L.background?.src)
    ?? byId.get(s.initialLevel) ?? levels[0] ?? null;
  if (bgLevel) {
    const tx = bgLevel.textures ?? {};
    s.background = {
      src: bgLevel.background?.src ?? null,
      tint: bgLevel.background?.tint ?? "#ffffff",
      alphaThreshold: bgLevel.background?.alphaThreshold ?? 0,
      // v13 stretches the background over the scene rectangle and ignores its anchor (PrimaryCanvasGroup
      // #drawSceneMesh); core's migration does not carry it either — the v13 default (TextureData: 0)
      anchorX: 0, anchorY: 0,
      fit: tx.fit ?? "fill",
      scaleX: tx.scaleX ?? 1, scaleY: tx.scaleY ?? 1,
      rotation: tx.rotation ?? 0,
      offsetX: (Number(s.shiftX) || 0) + (Number(tx.offsetX) || 0),
      offsetY: (Number(s.shiftY) || 0) + (Number(tx.offsetY) || 0),
    };
    s.backgroundColor = bgLevel.background?.color ?? s.backgroundColor ?? "#999999";
    s.foreground = bgLevel.foreground?.src ?? null;
    s.fog = { ...(s.fog ?? {}), overlay: bgLevel.fog?.src ?? null };
    // v14 keeps foregroundElevation as the top of the single level; our layout reshapes that top and saves the old one
    s.foregroundElevation = (ours && ("foregroundElevation" in ours)) ? ours.foregroundElevation
      : ((levels.length === 1) ? _num(bgLevel.elevation?.top) : null);
  }

  // ── 2) more than one level, made in v14 itself → Wall Height + Levels ──
  const span = (ids) => {
    const Ls = (ids ?? []).map((id) => byId.get(id)).filter(Boolean);
    if (!Ls.length) return null;
    const b = Math.min(...Ls.map((L) => _num(L.elevation?.bottom) ?? -Infinity));
    const t = Math.max(...Ls.map((L) => _num(L.elevation?.top) ?? Infinity));
    return { b, t };
  };
  const multi = levels.length > 1;
  if (multi && !ours) {
    s.flags ??= {};
    s.flags.levels ??= {};
    if (!Array.isArray(s.flags.levels.sceneLevels) || !s.flags.levels.sceneLevels.length) {
      s.flags.levels.sceneLevels = levels.map((L) => {
        const b = _num(L.elevation?.bottom), t = _num(L.elevation?.top);
        return [String(b ?? 0), String(t ?? Math.max(b ?? 0, 0) + 1000), String(L.name ?? "")];
      });
    }
    const bgB = _num(bgLevel?.elevation?.bottom);
    if (bgB !== null && bgB !== 0 && s.flags.levels.backgroundElevation === undefined) s.flags.levels.backgroundElevation = bgB;
    for (const w of s.walls ?? []) {
      const sp = span(w.levels);
      if (!sp || (w.flags?.["wall-height"] && ((w.flags["wall-height"].top != null) || (w.flags["wall-height"].bottom != null)))) continue;
      if (!Number.isFinite(sp.b) && !Number.isFinite(sp.t)) continue;
      w.flags ??= {};
      w.flags["wall-height"] = { bottom: Number.isFinite(sp.b) ? sp.b : null, top: Number.isFinite(sp.t) ? sp.t : null };
      report.wallsHeight++;
    }
    // the picture of every other level → a tile on that level's floor, shown on that floor (Levels range)
    const dims = _sceneRect(s);
    for (const L of levels) {
      if (L === bgLevel || !L.background?.src) continue;
      const b = _num(L.elevation?.bottom) ?? 0, t = _num(L.elevation?.top);
      s.tiles ??= [];
      s.tiles.push({
        // written in v14 terms (anchor 0 = x, y is the top-left corner): step 3 turns every tile into v13 alike
        _id: _id16(L._id, "t"), texture: { src: L.background.src, tint: L.background.tint ?? "#ffffff", anchorX: 0, anchorY: 0, scaleX: 1, scaleY: 1, fit: "fill" },
        x: dims.x, y: dims.y, width: dims.w, height: dims.h, elevation: b, rotation: 0, alpha: 1, hidden: false, locked: true,
        sort: -1000, occlusion: { mode: 0, alpha: 0 }, restrictions: { light: false, weather: false },
        flags: { levels: { rangeTop: t, showIfAbove: false, noCollision: false } },
      });
      report.levelPictures++;
    }
    const range = (doc) => {
      const sp = span(doc.levels);
      if (!sp || doc.flags?.levels?.rangeTop !== undefined) return;
      doc.flags ??= {};
      doc.flags.levels = { ...(doc.flags.levels ?? {}), rangeTop: Number.isFinite(sp.t) ? sp.t : null };
      if ((doc.elevation === undefined || doc.elevation === null || doc.elevation === 0) && Number.isFinite(sp.b)) doc.elevation = sp.b;
    };
    for (const t of s.tiles ?? []) range(t);
    for (const l of s.lights ?? []) range(l);
    for (const so of s.sounds ?? []) range(so);
  }
  delete s.levels; delete s.initialLevel; delete s.shiftX; delete s.shiftY;

  // ── 3) placeables ──
  for (const t of s.tiles ?? []) {
    _tileToV13(t);
    report.tiles++;
  }
  for (const tok of s.tokens ?? []) _tokenToV13(tok);
  for (const c of ["walls", "lights", "sounds", "notes", "drawings"]) for (const d of (s[c] ?? [])) delete d.levels;

  // ── 4) regions ──
  const keep = [];
  s.templates = Array.isArray(s.templates) ? s.templates : [];
  const gridPx = (Number(s.grid?.size) || 100) / (Number(s.grid?.distance) || 5);
  for (const r of s.regions ?? []) {
    if (r.flags?.[MODULE_ID]?.v14SurfaceOf) { drop("ourSurfaces"); continue; }   // the Levels tile still collides
    if (r.flags?.core?.MeasuredTemplate) {
      const tpl = _regionToTemplate(r, gridPx);
      if (tpl) { s.templates.push(tpl); report.templates++; continue; }
    }
    const shapes = [];
    for (const sh of r.shapes ?? []) {
      const out = _shapeToV13(sh);
      if (!out) { drop(`shape:${sh?.type}`); continue; }
      if (out.length && out[0].type === "polygon" && sh.type !== "polygon") report.polygons++;
      shapes.push(...out);
    }
    if (!shapes.length) { drop("regionsWithoutShape"); continue; }
    r.shapes = shapes;
    if (r.elevation) delete r.elevation.topInclusive;
    // REGION_VISIBILITY: v14 added LAYER_UNLOCKED (4) and OBSERVER (3); v13 knows LAYER 0, GAMEMASTER 1, ALWAYS 2
    if (Number(r.visibility) === 4) r.visibility = 0;
    else if (Number(r.visibility) === 3) r.visibility = 1;
    r.behaviors = (r.behaviors ?? []).filter((b) => {
      if (V14_ONLY_BEHAVIORS.has(b?.type)) { drop(`behavior:${b.type}`); return false; }
      // REGION_EVENTS: «regionAnimation» is v14-only — a v13 behaviour with it fails validation
      if (Array.isArray(b?.system?.events)) b.system.events = b.system.events.filter((e) => e !== "regionAnimation");
      if (b?.type === "teleportToken" && b.system) {
        const dests = Array.isArray(b.system.destinations) ? b.system.destinations : [];
        if (b.system.destination === undefined) {
          // v14 keeps a same-scene target relative («..R2»); v13 wants a full UUID
          const chain = [["Scene", s._id], ["Region", r._id], ["RegionBehavior", b._id]];
          b.system.destination = dests.length ? _absUuid(dests[0], chain) : null;
          if (dests.length > 1) drop("teleportExtraDestinations", dests.length - 1);
        }
        delete b.system.destinations;
      }
      delete b._stats;
      return true;
    });
    for (const k of ["levels", "attachment", "restriction", "hidden", "highlightMode", "displayMeasurements"]) delete r[k];
    delete r._stats;
    keep.push(r);
  }
  s.regions = keep;

  // ── 5) the scene itself ──
  if (s.fog && ("mode" in s.fog)) { s.fog.exploration = Number(s.fog.mode) !== 0; delete s.fog.mode; }
  if (s.flags?.[MODULE_ID]) {
    delete s.flags[MODULE_ID].v14Levels;
    delete s.flags[MODULE_ID].v14Checked;
  }
  s._stats = { ...(s._stats ?? {}), coreVersion };
  return { data: s, report };
}

/* ───────────────────────── helpers ───────────────────────── */

/**
 * A relative UUID of v14 → a full one (core helpers.mjs _resolveRelativeUuid): k leading dots climb k−1 parents from
 * the origin; «Type.id» pairs hang under that document, a lone id is a sibling of its type. `chain` — the origin's
 * path from the root, [[type, id], …]. A full UUID (or an unresolvable one) is returned as is.
 */
function _absUuid(uuid, chain) {
  if (typeof uuid !== "string" || !uuid.startsWith(".")) return uuid ?? null;
  if (chain.some(([, id]) => !id)) return null;
  let k = 0;
  while (uuid[k] === ".") k++;
  const rest = uuid.slice(k);
  const at = chain.length - 1 - (k - 1);
  if (at < 0) return null;
  const path = chain.slice(0, at + 1).flat();
  if (!rest) return path.join(".");
  const parts = rest.split(".");
  if (parts.length % 2 === 0) return [...path, ...parts].join(".");
  return [...chain.slice(0, at).flat(), chain[at][0], ...parts].join(".");
}

/** A stable 16-char id derived from another (for the tiles made from level pictures). */
function _id16(base, salt) {
  const s = `${salt}${base ?? ""}xxxxxxxxxxxxxxxx`.replace(/[^A-Za-z0-9]/g, "x");
  return s.slice(0, 16);
}

/** The scene rectangle inside the padding (core Scene#getDimensions: padding rounded up to whole grid cells). */
function _sceneRect(s) {
  const size = Number(s.grid?.size) || 100;
  const w = Number(s.width) || 0, h = Number(s.height) || 0, p = Number(s.padding) || 0;
  const px = Math.ceil((w * p) / size) * size, py = Math.ceil((h * p) / size) * size;
  return { x: px, y: py, w, h };
}

/**
 * A v14 tile → v13. v14 places the picture by its anchor point (x, y) and turns / mirrors it around that point; v13 has
 * a frame (x, y = top-left) turned around its centre, the picture mirrored inside it. The picture centre in v14 is
 * (x, y) + R(rot)·((0.5 − ax)·w·sign(sx), (0.5 − ay)·h·sign(sy)) — the v13 frame is centred there.
 */
function _tileToV13(t) {
  const tex = t.texture ?? (t.texture = {});
  const ax = Number(tex.anchorX ?? 0.5), ay = Number(tex.anchorY ?? 0.5);
  const w = Number(t.width) || 0, h = Number(t.height) || 0;
  const sx = (Number(tex.scaleX ?? 1) < 0) ? -1 : 1, sy = (Number(tex.scaleY ?? 1) < 0) ? -1 : 1;
  const [dx, dy] = _rot((0.5 - ax) * w * sx, (0.5 - ay) * h * sy, t.rotation);
  t.x = Math.round((Number(t.x) || 0) + dx - w / 2);
  t.y = Math.round((Number(t.y) || 0) + dy - h / 2);
  tex.anchorX = 0.5; tex.anchorY = 0.5;
  if (t.occlusion && Array.isArray(t.occlusion.modes)) {
    const bits = t.occlusion.modes.map(Number);
    const bit = [1, 4, 8].find((b) => bits.includes(b));
    t.occlusion.mode = bit ? OCCLUSION_BIT_TO_V13[bit] : 0;
    delete t.occlusion.modes;
  }
  delete t.levels;
}

/** A v14 token → v13: detection modes back to a list, no level / depth. */
function _tokenToV13(tok) {
  const dm = tok.detectionModes;
  if (dm && !Array.isArray(dm) && typeof dm === "object") tok.detectionModes = Object.entries(dm).map(([id, v]) => ({ id, ...(v ?? {}) }));
  delete tok.level; delete tok.depth;
  if (Array.isArray(tok._movementHistory)) {
    for (const m of tok._movementHistory) { delete m.level; delete m.depth; delete m.subpathId; }
  }
  const proto = tok.delta;
  if (proto && typeof proto === "object") delete proto._stats;
}

/** A region shape of v14 → v13 shapes (array), or null when v13 has nothing like it. */
function _shapeToV13(sh) {
  if (!sh || typeof sh !== "object") return null;
  const base = { hole: !!sh.hole };
  switch (sh.type) {
    case "polygon": return [{ type: "polygon", points: sh.points ?? [], ...base }];
    case "circle": return [{ type: "circle", x: sh.x, y: sh.y, radius: sh.radius, ...base }];
    case "ellipse": return [{ type: "ellipse", x: sh.x, y: sh.y, radiusX: sh.radiusX, radiusY: sh.radiusY, rotation: sh.rotation ?? 0, ...base }];
    case "rectangle": {
      // v14: x, y = the anchor point, turned around it; v13: top-left, turned around the centre (migrateRotatedRectangles)
      const w = Number(sh.width) || 0, h = Number(sh.height) || 0;
      const [dx, dy] = _rot((0.5 - Number(sh.anchorX ?? 0)) * w, (0.5 - Number(sh.anchorY ?? 0)) * h, sh.rotation);
      return [{ type: "rectangle", x: _round(sh.x + dx - w / 2), y: _round(sh.y + dy - h / 2), width: w, height: h, rotation: sh.rotation ?? 0, ...base }];
    }
    case "cone": {
      const pts = [sh.x, sh.y];
      const a0 = (Number(sh.rotation) || 0) - (Number(sh.angle) || 0) / 2, a1 = a0 + (Number(sh.angle) || 0);
      if (sh.curvature === "flat") {
        for (const a of [a0, a1]) pts.push(_round(sh.x + Math.cos(a * DEG) * sh.radius), _round(sh.y + Math.sin(a * DEG) * sh.radius));
      } else {
        const n = Math.max(4, Math.ceil((a1 - a0) / 6));
        for (let i = 0; i <= n; i++) { const a = (a0 + ((a1 - a0) * i) / n) * DEG; pts.push(_round(sh.x + Math.cos(a) * sh.radius), _round(sh.y + Math.sin(a) * sh.radius)); }
      }
      return [{ type: "polygon", points: pts, ...base }];
    }
    case "line": {
      const L = Number(sh.length) || 0, W = (Number(sh.width) || 0) / 2;
      const corners = [[0, -W], [L, -W], [L, W], [0, W]].map(([lx, ly]) => _rot(lx, ly, sh.rotation));
      return [{ type: "polygon", points: corners.flatMap(([px, py]) => [_round(sh.x + px), _round(sh.y + py)]), ...base }];
    }
    case "ring": {
      const outer = (Number(sh.radius) || 0) + (Number(sh.outerWidth) || 0);
      const inner = Math.max(0, (Number(sh.radius) || 0) - (Number(sh.innerWidth) || 0));
      const out = [{ type: "circle", x: sh.x, y: sh.y, radius: outer, hole: !!sh.hole }];
      if (inner > 0) out.push({ type: "circle", x: sh.x, y: sh.y, radius: inner, hole: !sh.hole });
      return out;
    }
    default: return null;                                        // emanation, token, grid — no v13 twin
  }
}

/** A region core made from a MeasuredTemplate (flags.core.MeasuredTemplate) → that template again. */
function _regionToTemplate(r, gridPx) {
  const sh = r.shapes?.[0];
  if (!sh || !gridPx) return null;
  const flags = _clone(r.flags ?? {});
  if (flags.core) { delete flags.core.MeasuredTemplate; if (!Object.keys(flags.core).length) delete flags.core; }
  const owner = Object.entries(r.ownership ?? {}).find(([k, v]) => (k !== "default") && (v === 3))?.[0] ?? null;
  const tpl = {
    _id: r._id, author: owner, x: sh.x, y: sh.y, elevation: _num(r.elevation?.bottom) ?? 0,
    fillColor: r.color ?? "#ff0000", borderColor: "#000000", hidden: (Number(r.visibility) || 0) !== 2,
    direction: 0, angle: 0, width: 0, distance: 0, flags,
  };
  switch (sh.type) {
    case "circle": Object.assign(tpl, { t: "circle", distance: sh.radius / gridPx }); break;
    case "cone": Object.assign(tpl, { t: "cone", distance: sh.radius / gridPx, angle: sh.angle, direction: sh.rotation ?? 0 }); break;
    case "line": Object.assign(tpl, { t: "ray", distance: sh.length / gridPx, width: sh.width / gridPx, direction: sh.rotation ?? 0 }); break;
    case "rectangle": {
      const [dx, dy] = _rot(sh.width, sh.height, sh.rotation);
      Object.assign(tpl, { t: "rect", distance: Math.hypot(dx, dy) / gridPx, direction: Math.atan2(dy, dx) / DEG });
      break;
    }
    default: return null;
  }
  return tpl;
}
