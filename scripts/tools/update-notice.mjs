// scripts/tools/update-notice.mjs
// ADMaps Tools sub-module: «Update notice».
//
// When a newer ADMaps Tools release is out, the GM gets a window on load (25.09.2026: «on every update show people a
// window, so they know they need to update; a "Don't show again" checkbox at the bottom»). Since 03.12.2026 it is the
// window shared by the ADMaps modules (../admaps-update.mjs — the same file in ADMaps Browser and ADMaps Pathfinder):
// one window for all of them, with an «Update» button that installs the new versions right from the world (the world
// restarts for it — Foundry installs packages only from Setup). «Don't show these versions again» hides it for THAT
// version only; the next release shows it again.

import { admapsUpdateRegister } from "../admaps-update.mjs";

const MODULE_ID = "adm-levels";
const SKIP = "updateNoticeSkip";               // user setting: the version the user asked not to be told about again

export const TOOL = {
  id: "updateNotice",
  name: "ADM_LEVELS.settings.updateNotice.name",
  hint: "ADM_LEVELS.settings.updateNotice.hint",

  onInit() {
    game.settings.register(MODULE_ID, SKIP, { scope: "user", config: false, type: String, default: "" });
  },

  onReady({ isEnabled }) {
    // Only a GM can update modules — the shared window checks that itself.
    admapsUpdateRegister({
      id: MODULE_ID,
      enabled: isEnabled,
      getSkip: () => { try { return game.settings.get(MODULE_ID, SKIP); } catch (_e) { return ""; } },
      setSkip: (v) => game.settings.set(MODULE_ID, SKIP, v).catch(() => {}),
    });
  },
};
