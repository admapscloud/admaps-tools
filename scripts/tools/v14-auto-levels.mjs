// scripts/tools/v14-auto-levels.mjs
// ADMaps Tools sub-module (Foundry v14 only): «Уровни по высотам» — the scene's levels follow the heights while the
// map is drawn, the v13 way (01.12.2026, the user: «вынеси как опцию, по умолчанию вкл»).
//
// WHAT IT DOES (the code lives in tools/v14-levels.mjs, next to the converter it reuses — installAutoLevels):
//   • the wall window gets «Высота стены: низ / верх» (the Wall Height flags — the module itself is retired in v14);
//   • a wall drawn over the edge between two floor heights (a plateau edge) becomes a cliff by itself; such walls
//     follow the floors later (plateau 15 → 30), a height set by hand is left alone;
//   • a moment after walls / plateaus / stairs / water change, the scene's levels are laid out again from the heights.
// Off: walls keep the levels v14 gives them (the viewed level), nothing is laid out by itself; the converter
// («Карты Foundry 13 ↔ 14») and its scene menu stay. Scenes with levels made by hand in v14 are never touched.

import { installAutoLevels } from "./v14-levels.mjs";

const MODULE_ID = "adm-levels";
/** Option: a wall drawn over a plateau edge becomes a cliff by itself. OFF by default — the user (01.12.2026): «в
 *  левелс было удобно: стены по умолчанию бесконечные, где нужно — выделил, Mass Edit, низ 15 верх 30». */
export const AUTO_CLIFF_SETTING = "v14AutoCliff";

export const TOOL = {
  id: "v14AutoLevels",
  name: "ADM_LEVELS.settings.v14AutoLevels.name",
  hint: "ADM_LEVELS.settings.v14AutoLevels.hint",

  onInit() {
    game.settings.register(MODULE_ID, AUTO_CLIFF_SETTING, {
      name: "ADM_LEVELS.settings.v14AutoCliff.name",
      hint: "ADM_LEVELS.settings.v14AutoCliff.hint",
      scope: "world", config: Number(game.release?.generation) >= 14, type: Boolean, default: false,   // v14 only
    });
  },

  onReady({ isEnabled }) {
    const autoCliff = () => { try { return !!game.settings.get(MODULE_ID, AUTO_CLIFF_SETTING); } catch (_e) { return false; } };
    installAutoLevels(isEnabled, { autoCliff });
  },
};
