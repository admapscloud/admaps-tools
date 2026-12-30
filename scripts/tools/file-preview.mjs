// admaps-file-preview — Preview files on hover in File Picker
// Sounds: play on hover (loop), stop on leave
// Images: show thumbnail preview
// Videos (.webm): show video preview

const SOUND_EXT = new Set(["mp3", "ogg", "wav", "flac", "m4a", "webm"]);
const IMAGE_EXT = new Set(["png", "jpg", "jpeg", "gif", "svg", "webp", "avif", "bmp"]);
const VIDEO_EXT = new Set(["webm", "mp4"]);

let _activeAudio = null;
let _previewEl = null;
let _indicatorEl = null;
let _hoveredFile = null;
let _hoverTimer = null;
const HOVER_DELAY = 500; // ms

function _getExt(filename) {
  const m = String(filename ?? "").match(/\.([a-z0-9]+)$/i);
  return m ? m[1].toLowerCase() : "";
}

// Seconds → "M:SS". NaN/∞ (metadata not loaded yet) → "—".
function _fmtTime(s) {
  if (!Number.isFinite(s) || s < 0) return "—";
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return `${m}:${String(sec).padStart(2, "0")}`;
}

function _getFullPath(li) {
  // Try data-path attribute first
  const path = li.dataset?.path;
  if (path) return path;

  // Build from file picker context
  const picker = li.closest(".filepicker-body")?.closest(".app");
  const input = picker?.querySelector('input[name="target"]') ?? picker?.querySelector(".current-dir input");
  const dir = input?.value ?? "";
  const name = li.querySelector(".entry-name")?.textContent?.trim() ?? "";
  if (!name) return "";
  return dir ? `${dir}/${name}` : name;
}

function _isSound(ext, fullPath) {
  // .webm could be video or audio — check context or treat as video by default
  if (ext === "webm") {
    // In a sounds directory, treat as audio
    return /sounds?\//i.test(fullPath) || /music\//i.test(fullPath) || /audio\//i.test(fullPath) || /sfx\//i.test(fullPath);
  }
  return SOUND_EXT.has(ext) && ext !== "webm";
}

function _isVideo(ext, fullPath) {
  if (ext === "webm" && !_isSound(ext, fullPath)) return true;
  if (ext === "mp4") return true;
  return false;
}

function _isImage(ext) {
  return IMAGE_EXT.has(ext);
}

function _stopAudio() {
  if (_activeAudio) {
    _activeAudio.pause();
    _activeAudio.src = "";
    _activeAudio = null;
  }
  if (_indicatorEl) {
    _indicatorEl.remove();
    _indicatorEl = null;
  }
}

function _removePreview() {
  if (_previewEl) {
    // Stop video if playing
    const video = _previewEl.querySelector("video");
    if (video) { video.pause(); video.src = ""; }
    _previewEl.remove();
    _previewEl = null;
  }
}

function _cleanup() {
  if (_hoverTimer) { clearTimeout(_hoverTimer); _hoverTimer = null; }
  _stopAudio();
  _removePreview();
  _hoveredFile = null;
}

function _playSound(fullPath) {
  _stopAudio();
  const audio = new Audio(fullPath);
  audio.loop = true;
  audio.volume = 0.5;
  audio.play().catch(() => {});
  _activeAudio = audio;

  // Show indicator (current time / duration, updated live)
  const el = document.createElement("div");
  el.className = "admfp-sound-indicator";
  el.innerHTML = `<i class="fas fa-volume-up"></i> <span class="admfp-time-txt">0:00 / —</span>`;
  document.body.appendChild(el);
  _indicatorEl = el;

  const _timeEl = el.querySelector(".admfp-time-txt");
  const _update = () => {
    if (_timeEl) _timeEl.textContent = `${_fmtTime(audio.currentTime)} / ${_fmtTime(audio.duration)}`;
  };
  audio.addEventListener("loadedmetadata", _update);
  audio.addEventListener("timeupdate", _update);
}

function _showImage(fullPath) {
  _removePreview();
  const el = document.createElement("div");
  el.className = "admfp-preview";
  el.innerHTML = `<img src="${foundry.utils.escapeHTML(fullPath)}" />`;
  document.body.appendChild(el);
  _previewEl = el;
}

function _showVideo(fullPath) {
  _removePreview();
  const el = document.createElement("div");
  el.className = "admfp-preview";
  el.innerHTML = `<video src="${foundry.utils.escapeHTML(fullPath)}" autoplay loop muted></video><div class="admfp-time">0:00 / —</div>`;
  document.body.appendChild(el);
  _previewEl = el;

  // Time: current / duration, updated live.
  const video = el.querySelector("video");
  const timeEl = el.querySelector(".admfp-time");
  if (video && timeEl) {
    const _update = () => { timeEl.textContent = `${_fmtTime(video.currentTime)} / ${_fmtTime(video.duration)}`; };
    video.addEventListener("loadedmetadata", _update);
    video.addEventListener("timeupdate", _update);
  }
}

function _onMouseEnter(ev) {
  const li = ev.target.closest("li.file");
  if (!li) return;

  const fullPath = _getFullPath(li);
  if (!fullPath || fullPath === _hoveredFile) return;

  _cleanup();
  _hoveredFile = fullPath;

  _hoverTimer = setTimeout(() => {
    _hoverTimer = null;
    if (_hoveredFile !== fullPath) return; // cursor moved away during delay
    const ext = _getExt(fullPath);

    if (_isSound(ext, fullPath)) {
      _playSound(fullPath);
    } else if (_isVideo(ext, fullPath)) {
      _showVideo(fullPath);
    } else if (_isImage(ext)) {
      _showImage(fullPath);
    }
  }, HOVER_DELAY);
}

function _onMouseLeave(ev) {
  const li = ev.target.closest("li.file");
  if (!li) return;
  // Check if we're moving to a child element (not actually leaving)
  const related = ev.relatedTarget;
  if (related && li.contains(related)) return;
  _cleanup();
}

// ────────────────────────────────────────────────────────────────────────
// Recursive subfolder search in FilePicker.
// The stock search (input[name=filter]) only filters the current folder. Here we walk all
// subfolders via FilePicker.browse and show the matches as a separate <ul.admfp-deep-list>
// inside section[data-files]. Each result is <li class="file" data-action="pickFile"
// data-path data-name> → the stock click (#onPickFile) and the hover preview work out of the box.
// ⚠️ Our pass runs INSIDE FilePicker#_onSearchFilter, right after the stock one. It used to have its
// own timer, 40 ms ahead of the stock filter, and the stock filter then hid our rows: to it "_" and " "
// are different characters, so "sewers and cellars" never matched "Sewers_and_Cellars".
// ⚠️ Matches are shown while the walk is still going, and folder listings outlive the picker: the next
// one answers at once from what is known and re-reads the folders behind the scenes.
// ────────────────────────────────────────────────────────────────────────

const DEEP_CAP = 600;            // rows shown at once
const DEEP_CONC = 12;            // folders requested at the same time
const DEEP_MAX_FOLDERS = 30000;  // a safeguard against endless symlink loops
const DEEP_MAX_FOLDERS_S3 = 600; // every folder there is a paid remote request
// Program folders at the root of the user data: thousands of subfolders, rarely what is searched for.
// Walked last and listed last.
const DEEP_LAST = /^(modules|systems|worlds)(\/|$)/;

// Folder listings: "source::bucket::folder" → { dirs: [path], files: [{path, dec, n, name}], t }
// ALL files are kept, whatever the picker asks for: the extensions are checked on output, so a sound
// picker and an image picker share the listings.
const _deepDirs = new Map();
// Search state of an open picker: { since, query, rgx, walk }
const _deepState = new WeakMap();
const _collator = new Intl.Collator(undefined, { numeric: true });

// Normalization for comparison: case, diacritics and separators.
// ⚠️ Diacritics are stripped THE SAME WAY as the core's stock SearchFilter (NFD + strip
// U+0300..U+036F). For Cyrillic this folds yo→ye and short-i→i.
// Separators "_", "-" and whitespace are collapsed into a single space: the same name
// is written in libraries both as "Ambient_Forest_Night" and "Ambient Forest Night".
function _norm(str) {
  return String(str ?? "")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[_ \t-]+/g, " ")
    .trim();
}

function _decode(path) {
  try { return decodeURIComponent(path); } catch { return String(path); }
}

// Check the extension against the picker's list (a list like [".ogg",".mp3",...], lowercase+dot).
function _extOk(path, exts) {
  if (!exts || !exts.length) return true;
  const clean = String(path).split("?")[0];
  const dot = clean.lastIndexOf(".");
  if (dot < 0) return false;
  return exts.includes(clean.slice(dot).toLowerCase());
}

// Icon/preview for a result — mirrors the FilePicker._prepareContext logic.
function _deepFileImg(path) {
  const p = String(path).toLowerCase().split("?")[0];
  if (/\.webm$/.test(p) && /(sound|music|audio|sfx)s?\//.test(p)) return "icons/svg/sound.svg";
  if (/\.(webm|mp4|m4v|ogv|mov)$/.test(p)) return "icons/svg/video.svg";
  if (/\.(mp3|ogg|wav|flac|m4a|opus|aac)$/.test(p)) return "icons/svg/sound.svg";
  if (/\.(png|jpe?g|gif|svg|webp|avif|bmp)$/.test(p)) return path;
  return "icons/svg/book.svg";
}

function _deepHintLi(text) {
  const li = document.createElement("li");
  li.className = "admfp-deep-hint";
  li.dataset.name = "";   // ⚠️ the stock filter reads it from every row and throws when there is none
  li.textContent = text;
  return li;
}

// List display mode class (as in core body.hbs): list→details, thumbs/tiles/images as is.
function _modeClass(app) {
  const m = String(app?.displayMode ?? "list");
  return (m === "thumbs" || m === "tiles" || m === "images") ? m : "details";
}

// Find-or-create our <ul> inside section[data-files].
function _deepEnsureUl(app) {
  const section = app?.element?.querySelector?.("section[data-files]");
  if (!section) return null;
  let ul = section.querySelector("ul.admfp-deep-list");
  if (!ul) {
    ul = document.createElement("ul");
    ul.style.display = "none";
    section.appendChild(ul);
  }
  // Class — matches the picker's CURRENT displayMode (list/thumbs/tiles/images), so our list
  // looks like the stock one. On a mode change the picker re-renders its body → the list is new.
  ul.className = `directory files-list ${_modeClass(app)} admfp-deep-list`;
  return ul;
}

// Where the search starts: the folder the picker is in.
function _deepPlace(app) {
  const source = app.activeSource ?? "data";
  const bucket = source === "s3" ? String(app.source?.bucket ?? "") : "";
  const root = String(app.result?.target ?? "").replace(/\/+$/, "").replace(/^\.$/, "");
  return { source, bucket, root, prefix: `${source}::${bucket}::` };
}

// Read one folder into _deepDirs. A folder that cannot be read counts as empty.
async function _deepReadDir(app, place, dir) {
  const options = { wildcard: false };
  if (place.bucket) options.bucket = place.bucket;
  let r = null;
  try { r = await app.constructor.browse(place.source, dir, options); } catch { /* no access, or gone */ }
  const entry = { dirs: [], files: [], t: performance.now() };
  for (const d of (r?.dirs ?? [])) {
    const p = typeof d === "string" ? d : d?.path;
    if (p) entry.dirs.push(p);
  }
  for (const f of (r?.files ?? [])) {
    const path = typeof f === "string" ? f : (f?.url ?? f?.path);
    if (!path) continue;
    const dec = _decode(path);
    const n = _norm(dec);
    entry.files.push({ path, dec, n, name: n.slice(n.lastIndexOf("/") + 1).trim() });
  }
  _deepDirs.set(place.prefix + dir, entry);
  return entry;
}

// Walk the subfolders, re-reading everything not read since this picker was opened.
function _deepWalk(app, st, place) {
  const walk = st.walk = { key: place.prefix + place.root, done: false };
  const main = [place.root], last = [];
  const seen = new Set(main);
  const max = place.source === "s3" ? DEEP_MAX_FOLDERS_S3 : DEEP_MAX_FOLDERS;
  let active = 0, scanned = 0, timer = null;

  const add = (entry) => {
    for (const d of entry.dirs) {
      if (seen.has(d)) continue;
      seen.add(d);
      (place.source === "data" && !place.root && DEEP_LAST.test(d) ? last : main).push(d);
    }
  };
  const pump = () => {
    if (st.walk !== walk) return;   // the picker was closed or went to another folder
    while (active < DEEP_CONC && scanned < max && (main.length || last.length)) {
      const dir = main.length ? main.shift() : last.shift();
      scanned++;
      const known = _deepDirs.get(place.prefix + dir);
      if (known && known.t >= st.since) { add(known); continue; }
      active++;
      _deepReadDir(app, place, dir).then((entry) => {
        active--;
        add(entry);
        // Show what is found so far, a few times a second
        if (st.walk === walk) timer ??= setTimeout(() => { timer = null; if (!walk.done) _deepShow(app); }, 250);
        pump();
      });
    }
    if (!active) {
      walk.done = true;
      _deepShow(app);
    }
  };
  pump();
}

// Matches among the folders known by now, best first.
function _deepFind(app, st, place) {
  const phrase = _norm(st.query);
  const words = phrase.split(" ").filter(Boolean);
  const exts = Array.isArray(app.extensions) ? app.extensions : null;
  const testQuery = foundry.applications.ux.SearchFilter.testQuery;
  const cut = place.root ? _decode(place.root).length + 1 : 0;             // the path is shown from the current folder…
  const cutN = place.root ? _norm(`${_decode(place.root)}/`).length : 0;   // …and compared from it
  const found = [];
  const queue = [place.root], seen = new Set(queue);
  for (let i = 0; i < queue.length; i++) {
    const entry = _deepDirs.get(place.prefix + queue[i]);
    if (!entry) continue;
    for (const d of entry.dirs) if (!seen.has(d)) { seen.add(d); queue.push(d); }
    for (const f of entry.files) {
      const n = cutN ? f.n.slice(cutN) : f.n;
      if (!words.every((w) => n.includes(w))) continue;
      if (!_extOk(f.path, exts)) continue;
      const rel = f.dec.slice(cut);
      // A file of the current folder that the stock list already shows
      if (!i && st.rgx && testQuery(st.rgx, rel)) continue;
      const score = f.name.includes(phrase) ? 0 : n.includes(phrase) ? 1 : words.every((w) => f.name.includes(w)) ? 2 : 3;
      const last = !place.root && place.source === "data" && DEEP_LAST.test(f.path) ? 10 : 0;
      found.push({ path: f.path, rel, n, score: score + last });
    }
  }
  // The plain comparison is for speed (there may be tens of thousands); only what is shown gets «Vol 2» before «Vol 10»
  found.sort((a, b) => (a.score - b.score) || (a.n < b.n ? -1 : a.n > b.n ? 1 : 0));
  const top = found.slice(0, DEEP_CAP).sort((a, b) => (a.score - b.score) || _collator.compare(a.n, b.n));
  return { top, total: found.length };
}

// One result row — markup as in core body.hbs for the given display mode.
function _deepRow(m, mode) {
  const li = document.createElement("li");
  // core's thumbs mode is flexrow (icon+name in a row); the others are just "file".
  li.className = mode === "thumbs" ? "file flexrow admfp-deep" : "file admfp-deep";
  li.setAttribute("data-file", "");
  li.setAttribute("data-action", "pickFile");
  li.dataset.path = m.path;
  li.dataset.name = m.rel;
  li.title = m.rel;
  const img = document.createElement("img");
  img.loading = "lazy";
  img.src = _deepFileImg(m.path);
  if (mode === "thumbs") { img.width = 48; img.height = 48; }
  if (mode === "tiles" || mode === "images") img.alt = m.rel;
  li.appendChild(img);
  // Caption: list = icon+name; thumbs/images = span.filename; tiles = no caption.
  if (mode === "list") {
    const ic = document.createElement("i");
    ic.className = "fa-solid fa-file fa-fw";
    ic.setAttribute("inert", "");
    li.appendChild(ic);
    li.appendChild(document.createTextNode(" " + m.rel));
  } else if (mode === "thumbs" || mode === "images") {
    const span = document.createElement("span");
    span.className = "filename";
    span.textContent = m.rel;
    li.appendChild(span);
  }
  return li;
}

// Draw the matches of the current query.
function _deepShow(app) {
  const st = _deepState.get(app);
  if (!st?.query) return;
  const ul = _deepEnsureUl(app);
  if (!ul) return;
  const { top, total } = _deepFind(app, st, _deepPlace(app));
  const mode = String(app.displayMode ?? "list");

  // Rows already on screen are reused: while the walk goes on, neither the pick nor the thumbnails blink.
  const old = new Map();
  for (const li of ul.children) if (li.dataset.path) old.set(li.dataset.path, li);
  const rows = top.map((m) => {
    const li = old.get(m.path);
    if (li?.dataset.name !== m.rel) return _deepRow(m, mode);
    li.style.display = "";   // the stock filter may have hidden it
    return li;
  });

  const t = (key, data) => game.i18n.format(`ADM_LEVELS.filePreview.${key}`, data ?? {});
  if (!st.walk?.done) rows.unshift(_deepHintLi(t("indexing")));
  else if (!total) {
    const stock = [...ul.parentElement.querySelectorAll("ul.directory > li")]
      .some((li) => li.parentElement !== ul && li.style.display !== "none");
    if (!stock) rows.push(_deepHintLi(game.i18n.localize("FILES.NoResults")));
  }
  if (total > DEEP_CAP) rows.push(_deepHintLi(t("shown", { n: DEEP_CAP, more: "" })));

  if (rows.length !== ul.children.length || rows.some((li, i) => li !== ul.children[i])) ul.replaceChildren(...rows);
  const display = rows.length ? "" : "none";
  if (ul.style.display !== display) ul.style.display = display;
  app.setPosition({ height: "auto" });
}

// The search field changed, or the picker re-rendered (the core re-applies the filter then).
function _deepSearch(app, rgx) {
  if (game.user?.can?.("FILES_BROWSE") === false) return;
  const query = String(app.element?.querySelector?.('input[name="filter"]')?.value ?? "").trim();
  let st = _deepState.get(app);
  if (!st) _deepState.set(app, st = { since: performance.now(), query: "", rgx: null, walk: null });
  st.query = app.type === "folder" ? "" : query;   // a folder is picked there, not a file
  st.rgx = rgx;
  if (!st.query) {
    const ul = app.element?.querySelector?.("section[data-files] ul.admfp-deep-list");
    if (ul) { ul.replaceChildren(); ul.style.display = "none"; }
    return;
  }
  const place = _deepPlace(app);
  // The picker has read its folder anew (an upload, a new folder, navigation): read it anew as well.
  if (st.result !== app.result) {
    st.result = app.result;
    const known = _deepDirs.get(place.prefix + place.root);
    if (known) known.t = -1;
    st.walk = null;
  }
  if (st.walk?.key !== place.prefix + place.root) _deepWalk(app, st, place);
  _deepShow(app);
}

function _wrapSearchFilter(isEnabled) {
  const after = (app, rgx) => {
    try { if (isEnabled()) _deepSearch(app, rgx); }
    catch (e) { console.warn("[adm-levels] file search failed", e); }
  };
  const target = "foundry.applications.apps.FilePicker.prototype._onSearchFilter";
  if (globalThis.libWrapper) {
    libWrapper.register("adm-levels", target, function (wrapped, event, query, rgx, ...rest) {
      const r = wrapped(event, query, rgx, ...rest);
      after(this, rgx);
      return r;
    }, "WRAPPER");
    return;
  }
  const proto = foundry.applications?.apps?.FilePicker?.prototype;
  const orig = proto?._onSearchFilter;
  if (!orig) return;
  proto._onSearchFilter = function (event, query, rgx, ...rest) {
    const r = orig.call(this, event, query, rgx, ...rest);
    after(this, rgx);
    return r;
  };
}

/* ───────── Poster frame instead of the icon for videos ─────────
   Foundry draws .webm/.mp4 in the file picker with a generic icon — you can't tell
   which video it is. We replace it with a <video> with a time anchor: the browser renders
   a frame and stops, playing nothing.
   ⚠️ Only modes with previews (thumbs/tiles/images): in list mode the icon slot
   is 16px, a frame couldn't be made out there anyway.
   ⚠️ Loaded LAZILY via IntersectionObserver: otherwise a folder of two hundred videos
   would fire two hundred metadata requests at once. */

const VIDEO_THUMB_EXT = new Set(["webm", "mp4", "m4v", "ogv"]);
const POSTER_TIME = 0.1;   // not 0: at frame zero Chromium often leaves it black
let _thumbIO = null;
let _thumbMO = null;

function _thumbObserver() {
  if (_thumbIO) return _thumbIO;
  try {
    _thumbIO = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        _thumbIO.unobserve(e.target);
        _loadPosterFrame(e.target);
      }
    }, { rootMargin: "200px" });
  } catch (_e) { _thumbIO = null; }
  return _thumbIO;
}

function _loadPosterFrame(video) {
  const src = video.dataset?.admSrc;
  if (!src || video.src) return;
  video.src = `${src}#t=${POSTER_TIME}`;
}

function _applyVideoThumbs(rootEl, app) {
  const mode = String(app?.displayMode ?? "list");
  if (mode !== "thumbs" && mode !== "tiles" && mode !== "images") return;

  for (const li of rootEl.querySelectorAll("li[data-path], li[data-file]")) {
    if (li.dataset.admVideoThumb) continue;
    const path = _getFullPath(li);
    if (!VIDEO_THUMB_EXT.has(_getExt(path))) continue;

    // What we replace: the preview image (there is none anyway) or the file icon.
    const slot = li.querySelector("img") ?? li.querySelector("i.fa-solid, i.fas, i[class*='fa-']");
    if (!slot) continue;
    li.dataset.admVideoThumb = "1";

    const v = document.createElement("video");
    v.className = slot.className || "";
    v.dataset.admSrc = path;
    v.preload = "metadata";
    v.muted = true;
    v.playsInline = true;
    v.tabIndex = -1;
    // inert — so a click on the frame reaches the li and file selection works.
    v.style.pointerEvents = "none";
    if (slot.tagName === "IMG") {
      if (slot.width) v.width = slot.width;
      if (slot.height) v.height = slot.height;
    } else {
      v.style.width = "48px";
      v.style.height = "48px";
      v.style.objectFit = "cover";
    }
    // The frame failed to render (codec/corrupt file) — restore the original icon.
    v.addEventListener("error", () => { try { v.replaceWith(slot); } catch (_e) {} }, { once: true });

    slot.replaceWith(v);
    const io = _thumbObserver();
    if (io) io.observe(v); else _loadPosterFrame(v);
  }
}

/** The picker re-renders the list on its own (navigation, mode change, our deep search) —
 *  we catch that with an observer rather than a single pass on render. */
function _watchVideoThumbs(rootEl, app) {
  _applyVideoThumbs(rootEl, app);
  try {
    _thumbMO?.disconnect?.();
    let queued = false;
    _thumbMO = new MutationObserver(() => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => { queued = false; _applyVideoThumbs(rootEl, app); });
    });
    _thumbMO.observe(rootEl, { childList: true, subtree: true });
  } catch (_e) {}
}

function _cleanupVideoThumbs() {
  try { _thumbMO?.disconnect?.(); } catch (_e) {}
  try { _thumbIO?.disconnect?.(); } catch (_e) {}
  _thumbMO = null;
  _thumbIO = null;
}

/* ───────── ADMaps Tools sub-module descriptor ───────── */

export const TOOL = {
  id: "filePreview",
  name: "ADM_LEVELS.settings.filePreview.name",
  hint: "ADM_LEVELS.settings.filePreview.hint",
  replaces: ["admaps-file-preview"],

  onReady({ isEnabled }) {
    // The namespaced class: the global `FilePicker` is a deprecated alias in v13–v14 (a warning whenever ANY v1
    // window renders — 02.12.2026) and is gone in v15 (it would throw there).
    const isFP = (app) => {
      const C = foundry.applications?.apps?.FilePicker;
      return !!C && (app instanceof C);
    };
    try { _wrapSearchFilter(isEnabled); }
    catch (e) { console.warn("[adm-levels] file-preview: search wrapper failed", e); }

    // File Picker (v1): hover preview.
    Hooks.on("renderApplication", (app, html) => {
      if (!isEnabled()) return;
      if (!isFP(app)) return;
      const el = html instanceof jQuery ? html[0] : html;
      if (!el) return;
      el.addEventListener("mouseenter", _onMouseEnter, true);
      el.addEventListener("mouseleave", _onMouseLeave, true);
      _watchVideoThumbs(el, app);
    });

    // File Picker (ApplicationV2, v13): hover preview.
    Hooks.on("renderApplicationV2", (app, html) => {
      if (!isEnabled()) return;
      const _fpClass = foundry.applications?.api?.FilePicker;
      const _name = app?.constructor?.name ?? "";
      const isFilePicker = _name === "FilePicker"
        || _name.includes("FilePicker")
        || (_fpClass && app instanceof _fpClass)
        || app?.element?.classList?.contains("filepicker");
      if (!isFilePicker) return;
      const el = html instanceof jQuery ? html[0] : (html ?? app.element);
      if (!el) return;
      el.addEventListener("mouseenter", _onMouseEnter, true);
      el.addEventListener("mouseleave", _onMouseLeave, true);
      _watchVideoThumbs(el, app);
    });

    // Cleanup when the picker closes.
    Hooks.on("closeApplication", (app) => {
      if (isFP(app)) { _cleanup(); _cleanupVideoThumbs(); }
    });
    Hooks.on("closeApplicationV2", (app) => {
      const _name = app?.constructor?.name ?? "";
      if (_name === "FilePicker" || _name.includes("FilePicker")) {
        _cleanup();
        _cleanupVideoThumbs();
        // Stop the walk; the next picker re-reads the folders (files may have changed)
        const st = _deepState.get(app);
        if (st) { st.walk = null; st.query = ""; _deepState.delete(app); }
      }
    });
  },
};
