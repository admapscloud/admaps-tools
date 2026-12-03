// Foundry v13 ↔ v14 differences in one place (01.12.2026, ADMaps Tools on Foundry 14).
//
// v14 moved a scene's background, foreground, foreground elevation and background colour into its Levels (embedded
// Level documents, scene.levels / initialLevel / firstLevel — common/documents/scene.mjs _LEVELS_PROPERTY_MAP). Reading
// the old scene fields still works through deprecated getters (first level), but WRITING them is silently dropped in
// 14.369: Scene.create with `background` makes a black scene, update({"background.src"}) changes nothing. Tiles and
// rotated rectangles changed their position meaning (anchor point), MeasuredTemplates became Regions — data exported
// by v13 has to go through core migration (Scene.fromImport) before it is created in v14.
// The «-=key» deletion syntax is deprecated in v14 (warns on every update) in favour of the ForcedDeletion operator.

import { isV14SceneData, sceneDataToV13 } from "./scene-format.mjs";

/** Core generation of the running Foundry. */
export const coreGen = () => Number(game.release?.generation) || 13;
export const isV14 = () => coreGen() >= 14;

/** v14 old-scene-key ↔ level-key pairs (empty on v13). */
const _levelMap = () => (isV14() ? (foundry.documents.BaseScene._LEVELS_PROPERTY_MAP ?? []) : []);

/** The level whose background is «the scene's background» (v14): the initial one, else the first. */
export const sceneLevel = (scene) => scene?.initialLevel ?? scene?.firstLevel ?? null;

/** Path of the scene's background picture (v13 — background.src; v14 — its level's background, no deprecated getter). */
export function sceneBgSrc(scene) {
  if (!scene) return "";
  if (!isV14()) return scene.background?.src ?? "";
  return sceneLevel(scene)?.background?.src ?? "";
}

/**
 * Scene data (a JSON export, any core version) → the format of the running core. v14: data without levels (a v13
 * export) goes through core migration — background into a level, tiles and rotated rectangles to anchor positions,
 * templates into regions. v14 data in v14: as is. v13: data saved in v14 → back to the v13 format (scene-format.mjs),
 * v13 data as is. On a migration error the data is returned unchanged.
 */
export async function sceneDataForThisCore(raw) {
  // v13 and data saved in v14: back to the v13 format (scene-format.mjs) — core would refuse it as «newer»
  if (!isV14()) return isV14SceneData(raw) ? sceneDataToV13(raw, { coreVersion: game.version }).data : raw;
  if (!raw || typeof raw !== "object" || Array.isArray(raw.levels)) return raw;
  try {
    const src = foundry.utils.deepClone(raw);
    src.name ??= "Scene";
    const doc = await (CONFIG.Scene.documentClass ?? foundry.documents.Scene).fromImport(src, { strict: false });
    const out = doc.toObject();
    _centreMirroredTiles(out.tiles);
    return out;
  } catch (e) {
    console.warn("[adm-levels] v14: scene data migration failed — used as is", e);
    return raw;
  }
}

/**
 * Mirrored tiles after the v14 migration. v13 drew a mirrored picture (negative texture.scaleX/Y) inside its frame;
 * v14 mirrors it around the anchor point, and the migration gives unrotated tiles anchor 0 (server
 * database/documents/tile.mjs migratePosition) — such a picture lands beside its frame (14.369: frame 1000..1400 →
 * picture 600..1000). Move the anchor of those to the frame's centre (0.5); a tile already at 0.5 is left alone.
 */
export function _centreMirroredTiles(tiles) {
  for (const t of tiles ?? []) {
    const tex = t?.texture;
    if (!tex || !((tex.scaleX < 0) || (tex.scaleY < 0))) continue;
    const ax = Number(tex.anchorX) || 0, ay = Number(tex.anchorY) || 0;
    if ((ax === 0.5) && (ay === 0.5)) continue;
    const w = Number(t.width) || 0, h = Number(t.height) || 0;
    const r = ((Number(t.rotation) || 0) * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
    const lx = (0.5 - ax) * w, ly = (0.5 - ay) * h;
    t.x = Math.round((Number(t.x) || 0) + lx * c - ly * s);
    t.y = Math.round((Number(t.y) || 0) + lx * s + ly * c);
    tex.anchorX = 0.5; tex.anchorY = 0.5;
  }
}

/**
 * v14 scene data (with levels) → a COPY that also has the OLD top-level fields (background{…, offsetX, offsetY},
 * foreground, foregroundElevation, backgroundColor, fog.overlay) taken from its initial level, for code written for
 * v13 scenes. A copy: v14 data carries read-only shim getters for exactly these keys (a write throws). v13 / no
 * levels: `data` itself.
 */
export function withSceneFields(data) {
  if (!isV14() || !data || !Array.isArray(data.levels) || !data.levels.length) return data;
  const out = { ...data };                                    // own enumerable keys only — the shim getters stay out
  if (out.fog && typeof out.fog === "object") out.fog = { ...out.fog };
  const lvl = out.levels.find((l) => l?._id === out.initialLevel) ?? out.levels[0];
  for (const [oldKey, newKey] of _levelMap()) {
    const v = foundry.utils.getProperty(lvl, newKey);
    if (v !== undefined) foundry.utils.setProperty(out, oldKey, v);
  }
  out.background ??= {};
  out.background.offsetX = out.shiftX ?? 0;
  out.background.offsetY = out.shiftY ?? 0;
  return out;
}

/**
 * scene.update that understands the OLD background keys (background.*, foreground, foregroundElevation,
 * backgroundColor, fog.overlay; flat or nested). v13: a plain update. v14: those keys go to an update of the scene's
 * level (sceneLevel), background.offsetX/Y → shiftX/Y, the rest — a scene update.
 */
export async function updateSceneCompat(scene, changes, options = {}) {
  if (!isV14()) return scene.update(changes, options);
  const exp = foundry.utils.expandObject(foundry.utils.deepClone(changes ?? {}));
  const delta = {};
  for (const [oldKey, newKey] of _levelMap()) {
    const v = foundry.utils.getProperty(exp, oldKey);
    if (v !== undefined) foundry.utils.setProperty(delta, newKey, v);
  }
  const bg = exp.background;
  if (bg && typeof bg === "object") {
    if ("offsetX" in bg) exp.shiftX = bg.offsetX;
    if ("offsetY" in bg) exp.shiftY = bg.offsetY;
  }
  for (const k of ["background", "foreground", "foregroundElevation", "backgroundColor"]) delete exp[k];
  if (exp.fog && typeof exp.fog === "object") { delete exp.fog.overlay; if (!Object.keys(exp.fog).length) delete exp.fog; }
  const lvl = sceneLevel(scene);
  // ⚠️ separate option objects: updateEmbeddedDocuments writes `parent` into the one it gets, and a scene update with
  // it then fails («Scene is not a valid embedded Document within the Scene»)
  if (lvl && Object.keys(delta).length) await scene.updateEmbeddedDocuments("Level", [{ _id: lvl.id, ...delta }], { ...options });
  if (Object.keys(exp).length) return scene.update(exp, { ...options });
  return scene;
}

/**
 * A key deletion for an update: ["path", value]. v13 — "parent.-=key": null; v14 — "path": _del (ForcedDeletion; the
 * «-=» form is deprecated there and warns on every update). Use: doc.update(Object.fromEntries([delKey("flags.x.k")])).
 */
export function delKey(path) {
  const DEL = isV14() ? globalThis._del : undefined;
  if (DEL) return [path, DEL];
  const i = String(path).lastIndexOf(".");
  return [`${path.slice(0, i)}.-=${path.slice(i + 1)}`, null];
}

/*
 * Teleport behaviour destinations. v13: system.destination — one absolute Region UUID. v14: system.destinations — a
 * set, the UUIDs may be RELATIVE to the behaviour («..<regionId>» for a region of the same scene); the old
 * `destination` is a deprecated getter of the first one (client/data/region-behaviors/teleport-token.mjs:45, :367).
 */
/** The behaviour's destination UUIDs as stored. */
export function teleportDests(behavior) {
  const sys = behavior?.system;
  if (!sys) return [];
  const list = (sys.destinations != null) ? [...sys.destinations] : (sys.destination ? [sys.destination] : []);
  return list.map((u) => String(u ?? "").trim()).filter(Boolean);
}
/** A destination UUID → absolute «Scene.<id>.Region.<id>» (relative ones resolved against the behaviour), or "". */
export function teleportDestAbs(behavior, uuid) {
  const u = String(uuid ?? "");
  if (!u.startsWith(".")) return u;
  try { return foundry.utils.parseUuid(u, { relative: behavior })?.uuid ?? ""; } catch { return ""; }
}
/** A destination UUID → the region document, or null. */
export function teleportDestDoc(behavior, uuid) {
  try { return fromUuidSync(uuid, { relative: behavior }) ?? null; } catch { return null; }
}
/** System data of a teleport to `uuid` (creation). */
export const teleportDestSystem = (uuid) => (isV14() ? { destinations: [uuid] } : { destination: uuid });
/** Update data that sets the destination list (v13 keeps only the first). */
export const teleportDestUpdate = (list) => (isV14() ? { "system.destinations": [...list] } : { "system.destination": list[0] ?? null });

/**
 * A region's highlight mesh (the hatched fill): v13 — a child of the Region placeable; v14 — in the layer's shared
 * `_highlights` container, pointing back with `.region` (client/canvas/placeables/region.mjs _draw).
 */
export function regionFillMesh(region) {
  const RegionMesh = foundry?.canvas?.placeables?.regions?.RegionMesh;
  const isMesh = (c) => (RegionMesh ? c instanceof RegionMesh : c?.constructor?.name === "RegionMesh");
  return region?.children?.find?.(isMesh)
    ?? region?.layer?._highlights?.children?.find?.((m) => isMesh(m) && m.region === region)
    ?? null;
}

/**
 * Region rectangle → its 4 corners [x0,y0, …] on the scene. v13: x,y = top-left, rotation around the centre. v14: the
 * shape has anchorX/anchorY — x,y is that anchor point and the rectangle turns around it (common/data/data.mjs; v13
 * rotated rectangles were migrated to their centre with anchor 0.5, unrotated ones to anchor 0 — the same spot).
 */
export function rectCorners(shape) {
  const x = Number(shape?.x) || 0, y = Number(shape?.y) || 0, w = Number(shape?.width) || 0, h = Number(shape?.height) || 0;
  const r = ((Number(shape?.rotation) || 0) * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
  let px, py, lx0, ly0;
  if ((shape?.anchorX != null) || (shape?.anchorY != null)) {
    const ax = Number(shape.anchorX) || 0, ay = Number(shape.anchorY) || 0;
    px = x; py = y; lx0 = -ax * w; ly0 = -ay * h;
  } else {
    px = x + w / 2; py = y + h / 2; lx0 = -w / 2; ly0 = -h / 2;
  }
  const out = [];
  for (const [lx, ly] of [[lx0, ly0], [lx0 + w, ly0], [lx0 + w, ly0 + h], [lx0, ly0 + h]]) out.push(px + lx * c - ly * s, py + lx * s + ly * c);
  return out;
}
/** The top-left of a region rectangle BEFORE its rotation (v14: x,y minus the anchor share; v13: x,y). */
export function rectTopLeft(shape) {
  const x = Number(shape?.x) || 0, y = Number(shape?.y) || 0;
  if ((shape?.anchorX == null) && (shape?.anchorY == null)) return { x, y };
  return { x: x - (Number(shape.anchorX) || 0) * (Number(shape.width) || 0), y: y - (Number(shape.anchorY) || 0) * (Number(shape.height) || 0) };
}

/**
 * Is the point inside a tile's box? v13: x..x+width × y..y+height (rotation ignored — as the module always did there).
 * v14: x,y is the anchor point (texture.anchorX/Y; new tiles 0.5 — the centre, migrated unrotated ones 0) and the box
 * turns around it (client/documents/tile.mjs prepareDerivedData → shape).
 */
export function tileBoxHas(doc, x, y) {
  if (!doc) return false;
  const w = Number(doc.width) || 0, h = Number(doc.height) || 0;
  if (!isV14()) return x >= doc.x && x <= doc.x + w && y >= doc.y && y <= doc.y + h;
  const ax = Number(doc.texture?.anchorX) || 0, ay = Number(doc.texture?.anchorY) || 0;
  const r = -((Number(doc.rotation) || 0) * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
  const dx = x - doc.x, dy = y - doc.y;
  const lx = dx * c - dy * s + ax * w, ly = dx * s + dy * c + ay * h;   // into the box's own frame, 0..w × 0..h
  return lx >= 0 && lx <= w && ly >= 0 && ly <= h;
}

/**
 * v14: the level a point at `elevation` belongs to. The current level while the point stays inside its range (core
 * levels may overlap — the token's own choice wins), else the scene level whose range holds it (the lowest bottom
 * first), else the nearest end. null on v13 and on a one-level scene — nothing to choose.
 * Core does not switch a token's level by elevation itself (a token flown to 20 ft stays on the 0–15 level and is
 * stopped by its walls: walls block on the whole height of their level, Token#_getMovementCollisionTestConfiguration).
 */
export function levelAtElevation(scene, elevation, currentId = null) {
  if (!isV14() || !scene?.levels || (scene.levels.size < 2)) return null;
  const e = Number(elevation);
  if (!Number.isFinite(e)) return null;
  const lo = (L) => L.elevation?.bottom ?? -Infinity, hi = (L) => L.elevation?.top ?? Infinity;
  const inside = (L) => (e >= lo(L)) && (e < hi(L));
  const cur = currentId ? scene.levels.get(currentId) : null;
  if (cur && inside(cur)) return cur.id;
  const sorted = [...scene.levels.contents].sort((a, b) => lo(a) - lo(b));
  const hit = sorted.find(inside);
  if (hit) return hit.id;
  return (e < lo(sorted[0])) ? sorted[0].id : sorted[sorted.length - 1].id;
}

/**
 * A wall's vertical extent, ft: {b, t}. v14 with several scene levels (a building laid out in floors) — the levels it
 * stands on (core: a wall blocks on the whole height of each of its levels; none listed = every level). A one-level
 * scene (terrain — every map without Levels floors since 02.12.2026) and v13 — the Wall Height flags (an empty bound =
 * endless): on v14 they are honoured by tools/v14-levels.mjs (the wall check of core, as Wall Height did in v13).
 */
export function wallZSpan(doc) {
  const levels = doc?.parent?.levels;
  if (isV14() && levels && (levels.size > 1)) {
    const own = doc.levels?.size ? [...doc.levels].map((id) => levels.get(id)).filter(Boolean) : levels.contents;
    if (!own.length) return { b: -Infinity, t: Infinity };
    return {
      b: Math.min(...own.map((L) => L.elevation?.bottom ?? -Infinity)),
      t: Math.max(...own.map((L) => L.elevation?.top ?? Infinity)),
    };
  }
  const f = doc?.flags?.["wall-height"] ?? {};
  const num = (v, inf) => ((v === null || v === undefined || v === "" || !Number.isFinite(Number(v))) ? inf : Number(v));
  return { b: num(f.bottom, -Infinity), t: num(f.top, Infinity) };
}

/**
 * A token's eye height above its elevation, ft — Wall Height's rule with the user's v13 settings (autoLOSHeight on,
 * losHeightMulti 0.89): its own `flags.wall-height.tokenHeight`, else 0.89 × scene distance × its size × its scale.
 */
export function losDiff(doc) {
  const own = Number(doc?.flags?.["wall-height"]?.tokenHeight);
  if (Number.isFinite(own) && own > 0) return own;
  const dist = Number(doc?.parent?.grid?.distance) || 5;
  const size = Math.max(Number(doc?.width) || 1, Number(doc?.height) || 1);
  const scale = (Math.abs(Number(doc?.texture?.scaleX ?? 1) || 1) + Math.abs(Number(doc?.texture?.scaleY ?? 1) || 1)) / 2;
  return 0.89 * dist * size * scale;
}

/** A token's eye height, ft: Wall Height's `losHeight` where the module runs (v13), else elevation + losDiff (v14). */
export function tokenLosZ(token) {
  const h = Number(token?.losHeight);
  if (Number.isFinite(h)) return h;
  const doc = token?.document ?? token;
  return (Number(doc?.elevation) || 0) + losDiff(doc);
}

/** Wall sense / direction constants (v14 renamed them EDGE_*; the old names are deprecated proxies there). */
export const SENSE = () => CONST.EDGE_SENSE_TYPES ?? CONST.WALL_SENSE_TYPES;
export const DIRECTIONS = () => CONST.EDGE_DIRECTIONS ?? CONST.WALL_DIRECTIONS;

/** Core «Cancel» label: v14 moved the key to COMMON.Cancel (the bare «Cancel» showed in English, 02.12.2026). */
export const cancelLabel = () => game.i18n.localize(game.i18n.has("COMMON.Cancel") ? "COMMON.Cancel" : "Cancel");
