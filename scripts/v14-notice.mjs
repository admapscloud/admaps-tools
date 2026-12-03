// scripts/v14-notice.mjs
// «ADMaps Tools on Foundry v14» window (01.12.2026, the author's text): the module was built for v13, v14 changed the
// core a lot — the GM is asked to check everything before a live game. Shown to a GM on load on Foundry v14+, until
// «Don't show again» is ticked (saved the moment it is ticked — closing the window with the cross keeps it). Not a
// sub-module: no checkbox in the settings, it must reach everyone who installs the module on v14.

import { isV14 } from "./compat.mjs";

const MODULE_ID = "adm-levels";
const SKIP = "v14NoticeSkip";   // user setting: true — never show again

export function registerV14Notice() {
  game.settings.register(MODULE_ID, SKIP, { scope: "user", config: false, type: Boolean, default: false });
  Hooks.once("ready", () => {
    if (!isV14() || !game.user?.isGM) return;
    if (game.settings.get(MODULE_ID, SKIP)) return;
    _show().catch(() => {});
  });
}

async function _show() {
  const esc = foundry.utils.escapeHTML;
  const t = (k) => game.i18n.localize(`ADM_LEVELS.${k}`);
  const content = ["p1", "p2", "p3", "p4"].map((k) => `<p>${esc(t(`v14Notice.${k}`))}</p>`).join("")
    + `<div class="form-group" style="margin-top:.8em;">
        <label class="checkbox" style="display:flex;align-items:center;gap:.4em;">
          <input type="checkbox" name="skip"> ${esc(t("updateNotice.skip"))}
        </label>
      </div>`;
  await foundry.applications.api.DialogV2.wait({
    window: { title: t("v14Notice.title"), icon: "fa-solid fa-triangle-exclamation" },
    position: { width: 460 },
    content,
    buttons: [{ action: "ok", label: t("updateNotice.ok"), icon: "fa-solid fa-check", default: true }],
    rejectClose: false,
    render: (_event, dialog) => {
      const box = dialog.element?.querySelector?.('input[name="skip"]');
      box?.addEventListener("change", () => { game.settings.set(MODULE_ID, SKIP, !!box.checked).catch(() => {}); });
    },
  }).catch(() => null);
}
