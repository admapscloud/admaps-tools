// scripts/tools/levels-fast-roof-fade.mjs
// ADMaps Tools sub-module: «Roofs fade fast».
//
// PROBLEM. Walking into a building takes almost a second for the roof to disappear. That is not
// the roof module nor Levels — it is core: CONFIG.Canvas.hoverFade = { delay: 250, duration: 750 }
// (delay before the start + duration of the animation itself, see
// canvas/primary/primary-occludable-object.mjs #updateHoverFadeState).
//
// SOLUTION. We set our own values. Core reads them on every frame, so the change
// applies immediately and nothing needs to be redrawn. Untick the checkbox — back to
// the factory 250/750.

// v14 (02.12.2026, the user on «Ворота»: «не могу заглянуть под крышу, чтобы дверь увидеть»): core lets a roof fade
// under the mouse only where the mouse point is visible to the controlled token or explored (canvas/groups/primary.mjs
// #updateHoveredObjects «Only visible or explored mouse positions can trigger hovering»); v13 faded it anywhere. With a
// token on the stairs outside, the door under the roof is out of its sight → the roof never faded. Here — as in v13: a
// mouse-move handler right after core's (core registered its own once, in PrimaryCanvasGroup's constructor, so a wrapper
// of the method would never be called) runs the same hover pass with the point counted as visible.

// ⛔ NOT a whole-roof fade: while a token with vision is controlled, core puts the hover into the VISION channel
// (the roof opens where that token sees), and «Partial fade» (tile-partial-fade.mjs) cuts the roof at the doors and
// windows through that very channel — in v13 the user sees the door cut out of the roof (02.12.2026, «Ворота»).

const DEF_DELAY = 0;      // no delay
const DEF_DURATION = 120; // nearly instant, but without a jolt

let _orig = null;
let _on = false;
let _hoverAnywhere = false;

function _installHoverAnywhere() {
  if (_hoverAnywhere || (Number(game.release?.generation) || 13) < 14 || !canvas?.registerMouseMoveHandler) return;
  _hoverAnywhere = true;
  const P = foundry.canvas.Canvas?.MOUSE_MOVE_HANDLER_PRIORITIES ?? { LOW: 25 };
  canvas.registerMouseMoveHandler(function (currentPos, hasMouseMoved) {
    if (!_on || !canvas.ready || canvas.mousePositionVisible || canvas.mousePositionExplored) return;
    canvas._mousePositionVisible = true;
    try { canvas.primary?._onMouseMove?.(currentPos, hasMouseMoved); }
    catch (e) { console.warn("[adm-levels] roof hover", e); }
    finally { canvas._mousePositionVisible = false; }
  }, (P.LOW ?? 25) - 1, canvas);
}

export const TOOL = {
  id: "levelsFastRoofFade",
  name: "ADM_LEVELS.settings.levelsFastRoofFade.name",
  hint: "ADM_LEVELS.settings.levelsFastRoofFade.hint",
  settingScope: "client",   // visual speed is a personal matter

  onReady({ isEnabled }) {
    const cfg = CONFIG?.Canvas?.hoverFade;
    if (!cfg) return;
    if (!_orig) _orig = { delay: cfg.delay, duration: cfg.duration };

    const apply = () => {
      const on = isEnabled();
      _on = on;
      // Custom values can be overridden from the console until relogin:
      //   __ADM_ROOF_FADE = { delay: 0, duration: 0 }
      const custom = globalThis.__ADM_ROOF_FADE ?? {};
      CONFIG.Canvas.hoverFade.delay = on ? (custom.delay ?? DEF_DELAY) : _orig.delay;
      CONFIG.Canvas.hoverFade.duration = on ? (custom.duration ?? DEF_DURATION) : _orig.duration;
    };

    apply();
    _installHoverAnywhere();
    // Toggling the checkbox without relogin, and entering another scene.
    Hooks.on("canvasReady", apply);
    globalThis.__admApplyRoofFade = apply;
  },
};
