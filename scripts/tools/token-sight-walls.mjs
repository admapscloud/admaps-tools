// modules/adm-levels/scripts/tools/token-sight-walls.mjs
// ADMaps Tools — «Tokens are not seen through slanted walls».
//
// Symptom: a token stands behind a slanted wall, its middle is on the far side, yet it is visible (and can be
// targeted) from this side.
//
// Mechanism: a token is visible when ANY of its test points is. Core tests the center and eight points around it,
// Levels — the center and the four CORNERS of the token's square (4 px from the edge). A slanted wall crosses the
// square, so a corner sticks out on the observer's side while the token itself is behind the wall.
//
// Fix: a test point that a sight-blocking wall separates from the token's center does not count. The token is
// where its center is. The wall check is the core one, so open doors, windows, wall heights (wall-height) and one-way walls
// behave as they do for vision.
//
// Left alone:
//   • tokens larger than one cell — a giant may really stand on both sides of a wall;
//   • a wall right through the center (CENTER_TOLERANCE) — there is no telling which side the token is on.

const MODULE_ID = "adm-levels";
const TOOL_ID = "tokenSightWalls";
const CENTER_TOLERANCE = 4;   // px

// Token → { key, points: Map<"x,y", boolean> }. Lives for ONE vision refresh (dropped on "sightRefresh"): within it the
// same token is asked about more than once, and each point comes twice (Levels: at the eyes and at the feet). Do not
// keep it longer — the edges can change without a wall document changing, and the answer went stale (23.12.2026).
let _cache = new WeakMap();
const _dropCache = () => { _cache = new WeakMap(); };

/** Whether a sight-blocking wall stands between the test point and the token's center (as seen from the point). */
function _cutOff(point, center, losHeight) {
  const dx = center.x - point.x, dy = center.y - point.y;
  const dist = Math.hypot(dx, dy);
  if (dist <= CENTER_TOLERANCE * 2) return false;
  const k = (dist - CENTER_TOLERANCE) / dist;
  return CONFIG.Canvas.polygonBackends.sight.testCollision(
    // b/t — wall-height reads the elevation span from here
    { x: point.x, y: point.y, elevation: losHeight, b: losHeight, t: losHeight },
    { x: point.x + dx * k, y: point.y + dy * k, elevation: losHeight },
    {
      type: "sight",
      mode: "any",
      edgeTypes: { wall: { mode: 1, priority: 0 } },         // walls only, no darkness or scene bounds
      // ⚠️ While visibility is being tested, Levels swaps the check for its own 3D one, from source.elevation to the
      // token's eyes. Without the elevation it gets NaN and the answer differs from the one outside of a refresh.
      source: { object: {}, elevation: losHeight },
    },
  );
}

function _filterTests(token, tests) {
  const doc = token.document;
  if (!(doc.width <= 1 && doc.height <= 1) || tests.length < 2) return;
  const center = token.center;
  const los = Number(token.losHeight ?? doc.elevation) || 0;
  const key = `${center.x},${center.y},${token.w},${token.h},${los}`;
  let entry = _cache.get(token);
  if (entry?.key !== key) {
    // No wall touches the token's square (most tokens) — nothing can be cut off
    const near = canvas.edges.getEdges(token.bounds, { includeInnerBounds: false, includeOuterBounds: false });
    _cache.set(token, (entry = { key, points: near.size ? new Map() : null }));
  }
  if (!entry.points) return;

  for (let i = tests.length - 1; i >= 0; i--) {
    const p = tests[i].point;
    const pk = `${p.x},${p.y}`;
    let cut = entry.points.get(pk);
    if (cut === undefined) entry.points.set(pk, (cut = _cutOff(p, center, los)));
    if (cut) tests.splice(i, 1);   // in place: Levels keeps its mark on this very array
  }
}

export const TOOL = {
  id: TOOL_ID,
  name: "ADM_LEVELS.settings.tokenSightWalls.name",
  hint: "ADM_LEVELS.settings.tokenSightWalls.hint",

  onReady({ isEnabled }) {
    if (!globalThis.libWrapper?.register) {
      console.warn("[adm-levels] token-sight-walls: libWrapper missing — not installed.");
      return;
    }
    // The checkbox is read once: settings.get is too slow for a call made per token per vision refresh
    let on = isEnabled();
    Hooks.on("updateSetting", (setting) => {
      if (setting.key !== `${MODULE_ID}.tool.${TOOL_ID}`) return;
      on = isEnabled();
      canvas.perception?.update({ refreshVision: true });
    });
    for (const h of ["sightRefresh", "updateWall", "canvasReady", "controlToken"]) Hooks.on(h, _dropCache);

    try {
      libWrapper.register(
        MODULE_ID,
        "CONFIG.Canvas.groups.visibility.groupClass.prototype._createVisibilityTestConfig",
        function (wrapped, point, options = {}, ...rest) {
          const config = wrapped(point, options, ...rest);
          if (on && options?.object instanceof foundry.canvas.placeables.Token) {
            try { _filterTests(options.object, config.tests); } catch (e) { /* the stock points stay */ }
          }
          return config;
        },
        "WRAPPER",
      );
    } catch (e) { console.warn("[adm-levels] token-sight-walls: wrapper failed", e); }
  },
};
