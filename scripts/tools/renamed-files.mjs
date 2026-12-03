// scripts/tools/renamed-files.mjs
// ADMaps Tools sub-module: «Renamed map files».
//
// WHY (02.12.2026). Foundry 14 on Windows refuses every path with «~» (core/utils.mjs, forbidden characters: the
// server answers 400, the picture silently stays empty), and the ADMaps maps named their versions
// «Name--Theme-tags~mark». The releases are renamed to «Name--Theme-tags__mark». A world whose scenes still name the
// old files would keep them — on v13 they work, on v14 for Windows they do not.
//
// HOW. The active GM reads every scene of the world once on ready and every scene created or imported later: a string
// that is a path whose file name carries «~mark» gets the «__mark» name — only when that file is in Data (a folder
// listing; it shows «~» files too, even where they are not given out). The scene itself (background, foreground,
// flags — the variations of ADMaps Tools among them) and its levels, tiles, tokens, sounds, notes, drawings and
// regions. Nothing is renamed on disk: core gives a module no way to rename or delete a file.
// A «~» file with no new twin is reported to the GM when this Foundry does not give it out (its HEAD is not a 200).

const MODULE_ID = "adm-levels";
const NAME_RE = /^([A-Za-z0-9_]+--[A-Za-z0-9_-]+?)~([A-Za-z0-9_]+)(\.[A-Za-z0-9]+)$/;
const EMBEDDED = ["levels", "tiles", "tokens", "sounds", "notes", "drawings", "regions"];
const COLLECTION = { levels: "Level", tiles: "Tile", tokens: "Token", sounds: "AmbientSound", notes: "Note", drawings: "Drawing", regions: "Region" };

const FP = () => foundry.applications?.apps?.FilePicker?.implementation ?? globalThis.FilePicker;
const safeDecode = (s) => { try { return decodeURIComponent(s); } catch (_e) { return s; } };

/** A path's new spelling (file name «…~mark.ext» → «…__mark.ext»), or null when it is not an old version name. */
function renamed(path) {
  if (typeof path !== "string" || !path.includes("~")) return null;
  const q = path.search(/[?#]/);
  const bare = q >= 0 ? path.slice(0, q) : path;
  const cut = bare.lastIndexOf("/");
  const m = NAME_RE.exec(safeDecode(bare.slice(cut + 1)));
  if (!m) return null;
  return { dir: bare.slice(0, cut), next: `${bare.slice(0, cut + 1)}${m[1]}__${m[2]}${m[3]}${q >= 0 ? path.slice(q) : ""}`, file: `${m[1]}__${m[2]}${m[3]}` };
}

/** What a folder holds: lower-cased decoded file name → the name as it is, one listing per folder per pass. */
function lister() {
  const cache = new Map();
  return async (dir) => {
    const key = safeDecode(dir);
    if (!cache.has(key)) {
      cache.set(key, FP().browse("data", key).then((r) => new Map((r?.files ?? []).map((f) => {
        const n = safeDecode(String(f)).split("/").pop();
        return [n.toLowerCase(), n];
      }))).catch(() => new Map()));
    }
    return cache.get(key);
  };
}

/** A deep copy of `value` with every renamable path whose new file is there rewritten; `stats` counts. A scene may
 *  spell the name in another case than the file (Deep_crypt / Deep_Crypt — Windows serves either): the file's own
 *  spelling is taken then, so the path also holds where case matters. */
async function rewrite(value, has, stats) {
  if (typeof value === "string") {
    const r = renamed(value);
    if (!r) return value;
    const actual = (await has(r.dir)).get(r.file.toLowerCase());
    if (actual) {
      stats.changed++;
      if (actual === r.file) return r.next;
      const cut = r.next.lastIndexOf(r.file);
      return `${r.next.slice(0, cut)}${actual}${r.next.slice(cut + r.file.length)}`;
    }
    stats.missing.add(safeDecode(value));
    return value;
  }
  if (Array.isArray(value)) {
    const out = [];
    for (const v of value) out.push(await rewrite(v, has, stats));
    return out;
  }
  if (value && (typeof value === "object")) {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = await rewrite(v, has, stats);
    return out;
  }
  return value;
}

/** The top-level keys of `src` (embedded collections left out) whose rewritten value differs → an update object. */
async function diffOf(src, has, stats, skip = []) {
  const upd = {};
  for (const [k, v] of Object.entries(src)) {
    if (skip.includes(k) || (k === "_id") || (k === "_stats")) continue;
    if (!JSON.stringify(v ?? null).includes("~")) continue;
    const before = stats.changed;
    const next = await rewrite(v, has, stats);
    if (stats.changed !== before) upd[k] = next;
  }
  return upd;
}

/** One scene: its own fields and its placeables. Returns how many paths moved; `missing` gathers the old ones left. */
async function fixScene(scene, has, missing) {
  const stats = { changed: 0, missing };
  const src = scene.toObject();
  const own = await diffOf(src, has, stats, EMBEDDED);
  if (Object.keys(own).length) await scene.update(own, { admRenamedFiles: true });
  for (const key of EMBEDDED) {
    const docs = Array.isArray(src[key]) ? src[key] : [];
    const updates = [];
    for (const d of docs) {
      if (!JSON.stringify(d).includes("~")) continue;
      // their own embedded collections (a region's behaviors, a token's actor delta) are not rewritten through the parent
      const upd = await diffOf(d, has, stats, ["behaviors", "delta"]);
      if (Object.keys(upd).length) updates.push({ _id: d._id, ...upd });
    }
    if (updates.length) await scene.updateEmbeddedDocuments(COLLECTION[key], updates, { admRenamedFiles: true, ignoreLinks: true });
  }
  return stats.changed;
}

const _isKeeper = () => !!game.user?.isGM && ((game.users?.activeGM?.id ?? game.user.id) === game.user.id);

/** Every given scene (default: the world's); tells the GM what moved and what cannot be opened here. */
export async function fixRenamedFiles(scenes = game.scenes?.contents ?? [], { quiet = false } = {}) {
  if (!_isKeeper()) return { scenes: 0, paths: 0 };
  const has = lister();
  const missing = new Set();
  let nScenes = 0, nPaths = 0;
  for (const scene of scenes) {
    if (!JSON.stringify(scene._source).includes("~")) continue;
    try {
      const n = await fixScene(scene, has, missing);
      if (n) { nScenes++; nPaths += n; }
    } catch (e) { console.warn(`[${MODULE_ID}] renamed files: «${scene.name}»`, e); }
  }
  if (nPaths && !quiet) ui.notifications.info(game.i18n.format("ADM_LEVELS.renamedFiles.fixed", { scenes: nScenes, paths: nPaths }));
  if (missing.size) {
    // Only where this Foundry does not give the old files out (v14 on Windows): elsewhere they still open.
    const sample = [...missing].slice(0, 20);
    const refused = (await Promise.all(sample.map(async (p) => {
      try { const r = await fetch(foundry.utils.getRoute(p.split("/").map(encodeURIComponent).join("/")), { method: "HEAD", cache: "no-store" }); return !r.ok; }
      catch (_e) { return true; }
    }))).some(Boolean);
    if (refused) {
      console.warn(`[${MODULE_ID}] renamed files: these old map files have no new twin in Data and are not given out here:`, [...missing]);
      ui.notifications.warn(game.i18n.format("ADM_LEVELS.renamedFiles.missing", { n: missing.size }), { permanent: true });
    }
  }
  return { scenes: nScenes, paths: nPaths, missing: [...missing] };
}

export const TOOL = {
  id: "renamedFiles",
  name: "ADM_LEVELS.settings.renamedFiles.name",
  hint: "ADM_LEVELS.settings.renamedFiles.hint",

  onReady({ isEnabled, moduleId }) {
    try { const mod = game.modules.get(moduleId); if (mod) (mod.api ??= {}).renamedFiles = fixRenamedFiles; } catch (_e) { /* no api */ }
    if (isEnabled()) fixRenamedFiles().catch((e) => console.warn(`[${MODULE_ID}] renamed files`, e));
    // a scene imported or created later (a map file from before the rename, a compendium)
    Hooks.on("createScene", (scene) => {
      if (!isEnabled()) return;
      setTimeout(() => fixRenamedFiles([scene], { quiet: true }).catch(() => {}), 1000);
    });
  },
};
