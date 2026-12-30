// admaps-update.mjs — the «Updates» window shared by the ADMaps packages: ADMaps Tools, ADMaps Browser, ADMaps Pathfinder
// and the ADM Daggerheart system.
//
// ⚠️ The SAME file ships in each of them (scripts/admaps-update.mjs) — keep the copies identical and raise KIT on every
// change: with several of them installed, the newest copy draws ONE window for all.
//
// Each module registers itself (admapsUpdateRegister); a moment after «ready» the GM gets one window listing every
// registered module that has a newer release: installed → new version, «What's new», a checkbox per module,
// «Don't show these versions again» (kept per module, for that version only), «Update» and «Later».
//
// «Update». Foundry installs packages only from Setup: while a world is open the server refuses installPackage
// (server/views/setup.mjs answers 403 to everything but the shutdown). So the button does what the GM would do by hand,
// in one go: shut the world down (as «Return to Setup»), install each new version from its manifest (as Setup's
// «Update»), launch the same world again and open the login page. The core's «shutdown» socket handler is taken off
// first — it sends the page to the server's home a second later, and the page has to live through the whole run.
// The server's administrator password is asked only when the server refuses without one (local installs mostly have
// none); it goes with the install and launch requests and nowhere else. The world's state is read from /api/status.
// v13 and v14 differ (checked in their server code): the shutdown is {shutdown: true} on v13 and {action:
// "worldShutdown"} on v14 (one body carries both); a refusal is 403 on v13, 401 on v14 (429 after too many tries);
// v14 may have an administrator user name too — the prompt asks for it there.
// On The Forge packages are updated from its own panel — the window says so instead of offering the button.
// The way by hand is in the window too: Setup's Update button, or «manifest URL» — a click copies the manifest (for when
// the Update button does not take), with a «Copied» notice.
//
// The latest version: for a manifest on github.com — the GitHub API (api.github.com/repos/<owner>/<repo>/releases/latest;
// a release download answers with a redirect that carries no CORS header and the page cannot read it, the API sends
// Access-Control-Allow-Origin: *; the repository is the manifest's «url»). Any other manifest (admaps.cloud) is read
// itself. No network, no release yet — silently nothing.
//
// KIT 2 (30.12.2026):
//   • the server answers installPackage when the DOWNLOAD STARTS, the unpacking comes later — the run now waits until the
//     package is really there (_arrived): a system of several megabytes would otherwise be launched half unpacked;
//   • a failed install is tried again: right after the shutdown the packs of a system may still be closing, and Windows
//     does not let their files go;
//   • a system can register too (type: "system"), and name packages that go along with it (extra);
//   • the API answers 60 questions an hour per address, and behind a VPN the address is shared — when it refuses, the
//     version is read from the manifest in the repository, a system's one also from Foundry's own check.

const KIT = 2;
const TIMEOUT_MS = 10000;
const TRIES = 3;                      // installs of one package
const STALL_MS = 60000;               // no sign of life from an install for this long — it is dead
const SETTLE_MS = 3000;               // no progress events: the new manifest has been lying there this long — unpacked

const REG = (globalThis.__admapsUpdate ??= { kit: 0, run: null, entries: new Map(), scheduled: false, shown: false });
if (KIT >= REG.kit) { REG.kit = KIT; REG.run = _run; }

/**
 * Put a package into the shared «Updates» window.
 * @param {object} entry
 * @param {string} entry.id                 the package id
 * @param {"module"|"system"} [entry.type]  «module» when left out
 * @param {() => Promise<object[]>} [entry.extra]  packages that go along with this one: those that are not as the version
 *   on the disk wants them — { type, id, title, current, version, manifest, fits(manifestData) }. Asked twice: at the start
 *   (this package may have been updated by hand, without them) and right after its own new version is installed.
 * @param {() => boolean} [entry.enabled]   its own «Update notice» setting
 * @param {() => string} [entry.getSkip]    the version the GM asked not to be told about again
 * @param {(v: string) => any} [entry.setSkip]
 */
export function admapsUpdateRegister(entry) {
  if (!entry?.id) return;
  REG.entries.set(entry.id, entry);
  if (REG.scheduled) return;
  REG.scheduled = true;
  // a moment after «ready»: every ADMaps module registers by then, whichever loaded first
  const go = () => setTimeout(() => { REG.run?.().catch((e) => console.warn("[ADMaps] updates:", e)); }, 1500);
  if (game.ready) go(); else Hooks.once("ready", go);
}

/* ───────────────────────── texts ───────────────────────── */

const TEXT = {
  en: {
    title: "ADMaps: updates available", intro: "New versions are out:", notes: "What's new",
    restart: "To update automatically, you will be returned to the Setup screen. You may need to enter the administrator password to access it.",
    manual: "You can also update manually with the Update button in the Add-on Modules tab on the Setup screen, or by using the {manifest}.",
    manifestLink: "manifest URL", copied: "Copied",
    installFailed: "Foundry could not install it — try again later or update by hand. The details are in Foundry's log.",
    players: "Players connected right now: {n}. They will be disconnected for the update.",
    forge: "On The Forge, modules are updated from its own panel (The Bazaar).",
    noRights: "Only a Gamemaster can update modules: the Foundry Setup menu → Add-on Modules → Update.",
    skip: "Don't show these versions again", update: "Update", later: "Later", ok: "OK",
    progressTitle: "Updating ADMaps modules", stepShutdown: "Shutting the world down…",
    stepInstall: "Installing {title} {version}…", stepLaunch: "Launching the world…", done: "Done. Opening the login page…",
    password: "Foundry asks for the server administrator password:", passwordWrong: "The password did not match.",
    username: "Administrator name (if the server has one)", tooMany: "Too many attempts — wait a minute and try again.",
    continue: "Continue", toSetup: "Open the Foundry menu", enter: "Enter the world", reload: "Reload the page",
    launchFailed: "The world did not start. Launch it from the Foundry menu.", timeout: "The server did not answer in time.",
    cancelled: "Cancelled.",
    manualSystem: "You can also update manually with the Update button in the Game Systems tab on the Setup screen, or by using the {manifest}.",
    progressAny: "Updating",
  },
  ru: {
    title: "ADMaps: доступны обновления", intro: "Вышли новые версии:", notes: "Что нового",
    restart: "Для автоматического обновления будет произведен выход из мира. От вас может потребоваться пароль входа в главное меню.",
    manual: "Вы можете обновиться самостоятельно через кнопку Обновить на панели модулей в главном меню или используя {manifest}.",
    manifestLink: "манифест", copied: "Скопировано",
    installFailed: "Foundry не смог установить модуль — попробуйте позже или обновитесь самостоятельно. Подробности в журнале Foundry.",
    players: "Сейчас в мире игроков: {n}. На время обновления их отключит.",
    forge: "На The Forge модули обновляются через его панель (The Bazaar).",
    noRights: "Обновить модули может только ГМ: меню установки Foundry → модули → «Обновить».",
    skip: "Не показывать эти версии", update: "Обновить", later: "Позже", ok: "ОК",
    progressTitle: "Обновление модулей ADMaps", stepShutdown: "Выключаю мир…",
    stepInstall: "Ставлю {title} {version}…", stepLaunch: "Запускаю мир…", done: "Готово. Открываю вход в мир…",
    password: "Foundry просит пароль администратора сервера:", passwordWrong: "Пароль не подошёл.",
    username: "Имя администратора (если задано на сервере)", tooMany: "Слишком много попыток — подождите минуту и попробуйте снова.",
    continue: "Продолжить", toSetup: "Открыть меню Foundry", enter: "Войти в мир", reload: "Перезагрузить страницу",
    launchFailed: "Мир не запустился. Запустите его из меню Foundry.", timeout: "Сервер не ответил вовремя.",
    cancelled: "Отменено.",
    manualSystem: "Вы можете обновиться самостоятельно через кнопку Обновить на панели систем в главном меню или используя {manifest}.",
    progressAny: "Обновление",
  },
  uk: {
    title: "ADMaps: доступні оновлення", intro: "Вийшли нові версії:", notes: "Що нового",
    restart: "Для автоматичного оновлення буде виконано вихід зі світу. Від вас може знадобитися пароль входу в головне меню.",
    manual: "Ви можете оновитися самостійно через кнопку Оновити на панелі модулів у головному меню або використавши {manifest}.",
    manifestLink: "маніфест", copied: "Скопійовано",
    installFailed: "Foundry не зміг встановити модуль — спробуйте пізніше або оновіться самостійно. Подробиці в журналі Foundry.",
    players: "Зараз у світі гравців: {n}. На час оновлення їх від'єднає.",
    forge: "На The Forge модулі оновлюються через його панель (The Bazaar).",
    noRights: "Оновити модулі може лише ГМ: меню встановлення Foundry → модулі → «Оновити».",
    skip: "Не показувати ці версії", update: "Оновити", later: "Пізніше", ok: "ОК",
    progressTitle: "Оновлення модулів ADMaps", stepShutdown: "Вимикаю світ…",
    stepInstall: "Встановлюю {title} {version}…", stepLaunch: "Запускаю світ…", done: "Готово. Відкриваю вхід у світ…",
    password: "Foundry просить пароль адміністратора сервера:", passwordWrong: "Пароль не підійшов.",
    username: "Ім'я адміністратора (якщо задане на сервері)", tooMany: "Забагато спроб — зачекайте хвилину й спробуйте знову.",
    continue: "Продовжити", toSetup: "Відкрити меню Foundry", enter: "Увійти у світ", reload: "Перезавантажити сторінку",
    launchFailed: "Світ не запустився. Запустіть його з меню Foundry.", timeout: "Сервер не відповів вчасно.",
    cancelled: "Скасовано.",
  },
  de: {
    title: "ADMaps: Updates verfügbar", intro: "Neue Versionen sind erschienen:", notes: "Was ist neu",
    restart: "Für das automatische Update wird die Welt verlassen. Eventuell musst du das Passwort für das Hauptmenü eingeben.",
    manual: "Du kannst auch selbst aktualisieren – mit der Schaltfläche „Aktualisieren“ im Modul-Reiter des Hauptmenüs oder über die {manifest}.",
    manifestLink: "Manifest-URL", copied: "Kopiert",
    installFailed: "Foundry konnte das Modul nicht installieren – versuche es später erneut oder aktualisiere selbst. Details stehen im Foundry-Protokoll.",
    players: "Gerade verbundene Spieler: {n}. Sie werden für das Update getrennt.",
    forge: "Auf The Forge werden Module über dessen eigenes Panel (The Bazaar) aktualisiert.",
    noRights: "Nur ein Spielleiter kann Module aktualisieren: Foundry-Setup-Menü → Module → Aktualisieren.",
    skip: "Diese Versionen nicht mehr anzeigen", update: "Aktualisieren", later: "Später", ok: "OK",
    progressTitle: "ADMaps-Module werden aktualisiert", stepShutdown: "Welt wird heruntergefahren…",
    stepInstall: "Installiere {title} {version}…", stepLaunch: "Welt wird gestartet…", done: "Fertig. Die Anmeldeseite wird geöffnet…",
    password: "Foundry fragt nach dem Administratorpasswort des Servers:", passwordWrong: "Das Passwort passt nicht.",
    username: "Administratorname (falls der Server einen hat)", tooMany: "Zu viele Versuche — warte eine Minute und versuche es erneut.",
    continue: "Weiter", toSetup: "Foundry-Menü öffnen", enter: "Welt betreten", reload: "Seite neu laden",
    launchFailed: "Die Welt ist nicht gestartet. Starte sie im Foundry-Menü.", timeout: "Der Server hat nicht rechtzeitig geantwortet.",
    cancelled: "Abgebrochen.",
  },
  fr: {
    title: "ADMaps : mises à jour disponibles", intro: "De nouvelles versions sont sorties :", notes: "Nouveautés",
    restart: "Pour la mise à jour automatique, vous allez quitter le monde. Le mot de passe d'accès au menu principal peut vous être demandé.",
    manual: "Vous pouvez aussi mettre à jour vous-même avec le bouton « Mettre à jour » de l'onglet des modules du menu principal, ou avec l'{manifest}.",
    manifestLink: "URL du manifeste", copied: "Copié",
    installFailed: "Foundry n'a pas pu installer le module — réessayez plus tard ou mettez à jour vous-même. Les détails sont dans le journal de Foundry.",
    players: "Joueurs connectés en ce moment : {n}. Ils seront déconnectés pendant la mise à jour.",
    forge: "Sur The Forge, les modules se mettent à jour depuis son propre panneau (The Bazaar).",
    noRights: "Seul un MJ peut mettre à jour les modules : menu de configuration de Foundry → Modules → Mettre à jour.",
    skip: "Ne plus afficher ces versions", update: "Mettre à jour", later: "Plus tard", ok: "OK",
    progressTitle: "Mise à jour des modules ADMaps", stepShutdown: "Arrêt du monde…",
    stepInstall: "Installation de {title} {version}…", stepLaunch: "Lancement du monde…", done: "Terminé. Ouverture de la page de connexion…",
    password: "Foundry demande le mot de passe administrateur du serveur :", passwordWrong: "Le mot de passe ne correspond pas.",
    username: "Nom de l'administrateur (si le serveur en a un)", tooMany: "Trop de tentatives — attendez une minute et réessayez.",
    continue: "Continuer", toSetup: "Ouvrir le menu de Foundry", enter: "Entrer dans le monde", reload: "Recharger la page",
    launchFailed: "Le monde n'a pas démarré. Lancez-le depuis le menu de Foundry.", timeout: "Le serveur n'a pas répondu à temps.",
    cancelled: "Annulé.",
  },
  es: {
    title: "ADMaps: actualizaciones disponibles", intro: "Han salido nuevas versiones:", notes: "Novedades",
    restart: "Para la actualización automática se saldrá del mundo. Puede que se te pida la contraseña de acceso al menú principal.",
    manual: "También puedes actualizar tú mismo con el botón «Actualizar» en la pestaña de módulos del menú principal o usando la {manifest}.",
    manifestLink: "URL del manifiesto", copied: "Copiado",
    installFailed: "Foundry no pudo instalar el módulo: inténtalo más tarde o actualiza tú mismo. Los detalles están en el registro de Foundry.",
    players: "Jugadores conectados ahora: {n}. Se desconectarán durante la actualización.",
    forge: "En The Forge los módulos se actualizan desde su propio panel (The Bazaar).",
    noRights: "Solo un DJ puede actualizar módulos: menú de configuración de Foundry → Módulos → Actualizar.",
    skip: "No volver a mostrar estas versiones", update: "Actualizar", later: "Más tarde", ok: "Aceptar",
    progressTitle: "Actualizando módulos de ADMaps", stepShutdown: "Apagando el mundo…",
    stepInstall: "Instalando {title} {version}…", stepLaunch: "Iniciando el mundo…", done: "Listo. Abriendo la página de acceso…",
    password: "Foundry pide la contraseña de administrador del servidor:", passwordWrong: "La contraseña no coincide.",
    username: "Nombre del administrador (si el servidor tiene uno)", tooMany: "Demasiados intentos: espera un minuto y vuelve a intentarlo.",
    continue: "Continuar", toSetup: "Abrir el menú de Foundry", enter: "Entrar al mundo", reload: "Recargar la página",
    launchFailed: "El mundo no se inició. Inícialo desde el menú de Foundry.", timeout: "El servidor no respondió a tiempo.",
    cancelled: "Cancelado.",
  },
  it: {
    title: "ADMaps: aggiornamenti disponibili", intro: "Sono uscite nuove versioni:", notes: "Novità",
    restart: "Per l'aggiornamento automatico verrà effettuata l'uscita dal mondo. Potrebbe esserti chiesta la password di accesso al menu principale.",
    manual: "Puoi anche aggiornare da solo con il pulsante «Aggiorna» nella scheda dei moduli del menu principale oppure usando l'{manifest}.",
    manifestLink: "URL del manifest", copied: "Copiato",
    installFailed: "Foundry non è riuscito a installare il modulo: riprova più tardi o aggiorna da solo. I dettagli sono nel registro di Foundry.",
    players: "Giocatori connessi ora: {n}. Verranno disconnessi durante l'aggiornamento.",
    forge: "Su The Forge i moduli si aggiornano dal suo pannello (The Bazaar).",
    noRights: "Solo un GM può aggiornare i moduli: menu di configurazione di Foundry → Moduli → Aggiorna.",
    skip: "Non mostrare più queste versioni", update: "Aggiorna", later: "Più tardi", ok: "OK",
    progressTitle: "Aggiornamento dei moduli ADMaps", stepShutdown: "Spegnimento del mondo…",
    stepInstall: "Installazione di {title} {version}…", stepLaunch: "Avvio del mondo…", done: "Fatto. Apertura della pagina di accesso…",
    password: "Foundry chiede la password di amministratore del server:", passwordWrong: "La password non corrisponde.",
    username: "Nome dell'amministratore (se il server ne ha uno)", tooMany: "Troppi tentativi: attendi un minuto e riprova.",
    continue: "Continua", toSetup: "Apri il menu di Foundry", enter: "Entra nel mondo", reload: "Ricarica la pagina",
    launchFailed: "Il mondo non si è avviato. Avvialo dal menu di Foundry.", timeout: "Il server non ha risposto in tempo.",
    cancelled: "Annullato.",
  },
  pl: {
    title: "ADMaps: dostępne aktualizacje", intro: "Wyszły nowe wersje:", notes: "Co nowego",
    restart: "Na potrzeby automatycznej aktualizacji nastąpi wyjście ze świata. Może być potrzebne hasło do menu głównego.",
    manual: "Możesz też zaktualizować samodzielnie przyciskiem „Aktualizuj” w zakładce modułów w menu głównym lub używając {manifest}.",
    manifestLink: "adresu manifestu", copied: "Skopiowano",
    installFailed: "Foundry nie zdołał zainstalować modułu — spróbuj później lub zaktualizuj samodzielnie. Szczegóły są w dzienniku Foundry.",
    players: "Gracze połączeni w tej chwili: {n}. Na czas aktualizacji zostaną rozłączeni.",
    forge: "Na The Forge moduły aktualizuje się z jego własnego panelu (The Bazaar).",
    noRights: "Moduły może zaktualizować tylko MG: menu konfiguracji Foundry → Moduły → Aktualizuj.",
    skip: "Nie pokazuj więcej tych wersji", update: "Aktualizuj", later: "Później", ok: "OK",
    progressTitle: "Aktualizacja modułów ADMaps", stepShutdown: "Wyłączam świat…",
    stepInstall: "Instaluję {title} {version}…", stepLaunch: "Uruchamiam świat…", done: "Gotowe. Otwieram stronę logowania…",
    password: "Foundry prosi o hasło administratora serwera:", passwordWrong: "Hasło się nie zgadza.",
    username: "Nazwa administratora (jeśli serwer ją ma)", tooMany: "Za dużo prób — odczekaj minutę i spróbuj ponownie.",
    continue: "Dalej", toSetup: "Otwórz menu Foundry", enter: "Wejdź do świata", reload: "Odśwież stronę",
    launchFailed: "Świat się nie uruchomił. Uruchom go z menu Foundry.", timeout: "Serwer nie odpowiedział na czas.",
    cancelled: "Anulowano.",
  },
  "pt-BR": {
    title: "ADMaps: atualizações disponíveis", intro: "Saíram novas versões:", notes: "Novidades",
    restart: "Para a atualização automática, será feita a saída do mundo. Pode ser pedida a senha de acesso ao menu principal.",
    manual: "Você também pode atualizar por conta própria com o botão “Atualizar” na aba de módulos do menu principal ou usando a {manifest}.",
    manifestLink: "URL do manifesto", copied: "Copiado",
    installFailed: "O Foundry não conseguiu instalar o módulo — tente mais tarde ou atualize por conta própria. Os detalhes estão no registro do Foundry.",
    players: "Jogadores conectados agora: {n}. Eles serão desconectados durante a atualização.",
    forge: "No The Forge, os módulos são atualizados pelo próprio painel dele (The Bazaar).",
    noRights: "Só um Mestre pode atualizar módulos: menu de configuração do Foundry → Módulos → Atualizar.",
    skip: "Não mostrar mais estas versões", update: "Atualizar", later: "Depois", ok: "OK",
    progressTitle: "Atualizando módulos ADMaps", stepShutdown: "Desligando o mundo…",
    stepInstall: "Instalando {title} {version}…", stepLaunch: "Iniciando o mundo…", done: "Pronto. Abrindo a página de entrada…",
    password: "O Foundry pede a senha de administrador do servidor:", passwordWrong: "A senha não confere.",
    username: "Nome do administrador (se o servidor tiver um)", tooMany: "Tentativas demais — espere um minuto e tente de novo.",
    continue: "Continuar", toSetup: "Abrir o menu do Foundry", enter: "Entrar no mundo", reload: "Recarregar a página",
    launchFailed: "O mundo não iniciou. Inicie-o pelo menu do Foundry.", timeout: "O servidor não respondeu a tempo.",
    cancelled: "Cancelado.",
  },
  ja: {
    title: "ADMaps：アップデートがあります", intro: "新しいバージョンが出ています：", notes: "更新内容",
    restart: "自動更新のため、ワールドから退出します。メインメニューのパスワードを求められる場合があります。",
    manual: "メインメニューのモジュールタブにある「更新」ボタン、または{manifest}を使って自分で更新することもできます。",
    manifestLink: "マニフェストURL", copied: "コピーしました",
    installFailed: "Foundry がモジュールをインストールできませんでした。後でもう一度試すか、自分で更新してください。詳細は Foundry のログにあります。",
    players: "現在接続中のプレイヤー：{n}人。アップデート中は切断されます。",
    forge: "The Forge では、モジュールは専用のパネル（The Bazaar）から更新します。",
    noRights: "モジュールを更新できるのはGMだけです：Foundry のセットアップメニュー → モジュール → 更新。",
    skip: "これらのバージョンを今後表示しない", update: "更新", later: "後で", ok: "OK",
    progressTitle: "ADMaps モジュールを更新中", stepShutdown: "ワールドを停止しています…",
    stepInstall: "{title} {version} をインストールしています…", stepLaunch: "ワールドを起動しています…", done: "完了しました。ログインページを開きます…",
    password: "Foundry がサーバー管理者パスワードを求めています：", passwordWrong: "パスワードが一致しません。",
    username: "管理者名（サーバーに設定されている場合）", tooMany: "試行回数が多すぎます。1分待ってからもう一度お試しください。",
    continue: "続ける", toSetup: "Foundry のメニューを開く", enter: "ワールドに入る", reload: "ページを再読み込み",
    launchFailed: "ワールドが起動しませんでした。Foundry のメニューから起動してください。", timeout: "サーバーが時間内に応答しませんでした。",
    cancelled: "キャンセルしました。",
  },
  ko: {
    title: "ADMaps: 업데이트가 있습니다", intro: "새 버전이 나왔습니다:", notes: "새로운 내용",
    restart: "자동 업데이트를 위해 월드에서 나가게 됩니다. 메인 메뉴 비밀번호를 입력해야 할 수도 있습니다.",
    manual: "메인 메뉴의 모듈 탭에 있는 '업데이트' 버튼이나 {manifest}로 직접 업데이트할 수도 있습니다.",
    manifestLink: "매니페스트 URL", copied: "복사되었습니다",
    installFailed: "Foundry가 모듈을 설치하지 못했습니다. 나중에 다시 시도하거나 직접 업데이트하세요. 자세한 내용은 Foundry 로그에 있습니다.",
    players: "지금 접속한 플레이어: {n}명. 업데이트 동안 연결이 끊깁니다.",
    forge: "The Forge에서는 모듈을 자체 패널(The Bazaar)에서 업데이트합니다.",
    noRights: "모듈은 GM만 업데이트할 수 있습니다: Foundry 설정 메뉴 → 모듈 → 업데이트.",
    skip: "이 버전들을 다시 표시하지 않기", update: "업데이트", later: "나중에", ok: "확인",
    progressTitle: "ADMaps 모듈 업데이트 중", stepShutdown: "월드를 종료하는 중…",
    stepInstall: "{title} {version} 설치 중…", stepLaunch: "월드를 시작하는 중…", done: "완료되었습니다. 로그인 페이지를 엽니다…",
    password: "Foundry가 서버 관리자 비밀번호를 요청합니다:", passwordWrong: "비밀번호가 맞지 않습니다.",
    username: "관리자 이름(서버에 설정된 경우)", tooMany: "시도 횟수가 너무 많습니다. 1분 후 다시 시도하세요.",
    continue: "계속", toSetup: "Foundry 메뉴 열기", enter: "월드에 입장", reload: "페이지 새로고침",
    launchFailed: "월드가 시작되지 않았습니다. Foundry 메뉴에서 시작하세요.", timeout: "서버가 제시간에 응답하지 않았습니다.",
    cancelled: "취소되었습니다.",
  },
  cn: {
    title: "ADMaps：有可用更新", intro: "已发布新版本：", notes: "更新内容",
    restart: "自动更新将退出当前世界。可能需要输入主菜单的登录密码。",
    manual: "你也可以在主菜单的模组面板中点击“更新”按钮，或使用{manifest}自行更新。",
    manifestLink: "清单链接", copied: "已复制",
    installFailed: "Foundry 未能安装该模组——请稍后再试或自行更新。详细信息见 Foundry 日志。",
    players: "当前在线玩家：{n} 名。更新期间他们会被断开连接。",
    forge: "在 The Forge 上，模组通过其自带面板（The Bazaar）更新。",
    noRights: "只有主持人可以更新模组：Foundry 设置菜单 → 模组 → 更新。",
    skip: "不再显示这些版本", update: "更新", later: "稍后", ok: "确定",
    progressTitle: "正在更新 ADMaps 模组", stepShutdown: "正在关闭世界…",
    stepInstall: "正在安装 {title} {version}…", stepLaunch: "正在启动世界…", done: "完成。正在打开登录页面…",
    password: "Foundry 需要服务器管理员密码：", passwordWrong: "密码不正确。",
    username: "管理员名称（如果服务器设置了）", tooMany: "尝试次数过多——请等待一分钟后再试。",
    continue: "继续", toSetup: "打开 Foundry 菜单", enter: "进入世界", reload: "重新加载页面",
    launchFailed: "世界没有启动。请从 Foundry 菜单启动它。", timeout: "服务器没有及时响应。",
    cancelled: "已取消。",
  },
};

function T(key, data = {}) {
  const lang = String(game.i18n?.lang ?? "en");
  const s = TEXT[lang]?.[key] ?? TEXT.en[key] ?? key;
  return s.replace(/\{(\w+)\}/g, (_m, k) => String(data[k] ?? ""));
}
// Foundry 12 has no foundry.utils.escapeHTML
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Text to the clipboard — the core's helper (it falls back to execCommand where the Clipboard API is off). */
async function _copy(text) {
  if (!text) return false;
  try {
    if (game.clipboard?.copyPlainText) await game.clipboard.copyPlainText(text);
    else await navigator.clipboard.writeText(text);
    return true;
  } catch (e) {
    console.warn("[ADMaps] updates: copying the manifest failed", e);
    return false;
  }
}

/* ───────────────────────── the latest release ───────────────────────── */

async function _json(url, headers = {}) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { headers, cache: "no-store", signal: ctl.signal });
    return res.ok ? await res.json() : null;
  } catch (_e) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** { version, notes, manifest } of the newest release of the package, or null. */
async function _latest(mod, type) {
  const manifest = String(mod?.manifest ?? "");
  if (!/^https?:\/\//i.test(manifest)) return null;
  if (/^https:\/\/github\.com\//i.test(manifest)) {
    const repo = String(mod?.url ?? "").match(/github\.com\/([^/]+\/[^/#?]+)/i)?.[1]?.replace(/\.git$/i, "");
    if (!repo) return null;
    const d = await _json(`https://api.github.com/repos/${repo}/releases/latest`, { Accept: "application/vnd.github+json" });
    const tag = d?.tag_name || (await _json(`https://raw.githubusercontent.com/${repo}/HEAD/${type}.json`))?.version
      || (type === "system" && game.data.systemUpdate?.version);
    const version = String(tag || "").trim().replace(/^v/i, "");
    return version ? { version, notes: String(d?.html_url ?? `https://github.com/${repo}/releases/latest`), manifest } : null;
  }
  const d = await _json(manifest);
  const version = String(d?.version ?? "").trim();
  return version ? { version, notes: String(d?.changelog ?? ""), manifest } : null;
}

/* ───────────────────────── the window ───────────────────────── */

async function _run() {
  if (REG.shown || !game.user?.isGM) return;
  const list = [];
  await Promise.all([...REG.entries.values()].map(async (entry) => {
    try {
      if (entry.enabled && !entry.enabled()) return;
      const type = entry.type ?? "module";
      const pkg = type === "system" ? game.system : game.modules.get(entry.id);
      if (!pkg || ((type === "module") && !pkg.active)) return;
      const current = String(pkg.version ?? ""), skip = String(entry.getSkip?.() ?? "");
      const latest = await _latest(pkg, type);
      if (current && latest && foundry.utils.isNewerVersion(latest.version, current)) {
        if (skip !== latest.version) list.push({ entry, type, id: entry.id, title: String(pkg.title ?? entry.id), current, skip: latest.version, ...latest });
        return;
      }
      // the package itself is up to date, but it was updated by hand — without the ones that go along with it
      if (skip !== current) for (const it of (await entry.extra?.()) ?? []) list.push({ entry, skip: current, notes: "", along: true, ...it });
    } catch (e) {
      console.warn(`[ADMaps] updates: ${entry.id}`, e);
    }
  }));
  if (!list.length || REG.shown) return;
  REG.shown = true;
  list.sort((a, b) => a.title.localeCompare(b.title));

  const forge = !!globalThis.ForgeVTT?.usingTheForge;
  // the server shuts a world down for a Gamemaster (an Assistant is turned away)
  const canInstall = !forge && !!game.user.hasRole?.("GAMEMASTER");
  const others = game.users.filter((u) => u.active && !u.isSelf).length;
  // «manifest URL» copies the module's manifest on a click — for when Setup's own Update button does not take. In the
  // text when there is one module; with several, each row has its own.
  const manifestLink = (it) => `<a data-admaps-manifest="${esc(it.manifest)}" title="${esc(it.manifest)}"
    style="cursor:pointer;text-decoration:underline;">${esc(T("manifestLink"))}</a>`;
  const rows = list.map((it) => `
    <label style="display:flex;align-items:center;gap:.5em;margin:.3em 0;">
      ${canInstall ? `<input type="checkbox" name="admapsPick" value="${esc(it.id)}" checked>` : ""}
      <span><b>${esc(it.title)}</b> ${it.current && (it.current !== it.version) ? `${esc(it.current)} → ` : ""}<b>${esc(it.version)}</b></span>
      <span style="margin-left:auto;display:flex;gap:.8em;">
        ${/^https:\/\//i.test(it.notes) ? `<a href="${esc(it.notes)}" target="_blank" rel="noopener">${esc(T("notes"))}</a>` : ""}
        ${list.length > 1 ? manifestLink(it) : ""}
      </span>
    </label>`).join("");
  const MARK = "\u0001";
  const [mBefore, mAfter = ""] = T(list.every((it) => it.type === "system") ? "manualSystem" : "manual", { manifest: MARK }).split(MARK);
  const manual = `${esc(mBefore)}${list.length === 1 ? manifestLink(list[0]) : esc(T("manifestLink"))}${esc(mAfter)}`;
  const notes = forge ? `<p style="opacity:.85;">${esc(T("forge"))}</p>`
    : (canInstall
      ? `<p style="opacity:.85;">${esc(T("restart"))}${others ? ` ${esc(T("players", { n: others }))}` : ""}</p>
         <p style="opacity:.85;">${manual}</p>`
      : `<p style="opacity:.85;">${esc(T("noRights"))}</p>`);
  const content = `<p style="margin-top:0;">${esc(T("intro"))}</p>
    ${rows}
    ${notes}
    <label style="display:flex;align-items:center;gap:.4em;margin-top:.6em;">
      <input type="checkbox" name="admapsSkip"> ${esc(T("skip"))}
    </label>`;

  const picked = (button) => {
    const root = button?.form ?? button?.closest?.("form") ?? button?.closest?.(".application, .window-app");
    return [...(root?.querySelectorAll?.('input[name="admapsPick"]:checked') ?? [])].map((i) => i.value);
  };
  const buttons = canInstall
    ? [
      { action: "update", label: T("update"), icon: "fa-solid fa-download", default: true, callback: (_ev, button) => picked(button) },
      { action: "later", label: T("later"), icon: "fa-solid fa-clock" },
    ]
    : [{ action: "ok", label: T("ok"), icon: "fa-solid fa-check", default: true }];

  const res = await foundry.applications.api.DialogV2.wait({
    window: { title: T("title"), icon: "fa-solid fa-circle-up" },
    position: { width: 480 },
    content,
    buttons,
    rejectClose: false,
    render: (_event, dialog) => {
      const root = dialog?.element ?? dialog;
      const box = root?.querySelector?.('input[name="admapsSkip"]');
      // saved the moment it is ticked — closing the window with the cross keeps it
      box?.addEventListener("change", () => {
        for (const it of list) { try { it.entry.setSkip?.(box.checked ? it.skip : ""); } catch (_e) { /* ignore */ } }
      });
      for (const a of root?.querySelectorAll?.("[data-admaps-manifest]") ?? []) {
        a.addEventListener("click", async (ev) => {
          ev.preventDefault();   // inside a row's <label> — the click must not tick its checkbox
          ev.stopPropagation();
          if (await _copy(a.dataset.admapsManifest)) ui.notifications?.info?.(T("copied"));
        });
      }
    },
  }).catch(() => null);
  if (Array.isArray(res) && res.length) await _install(list.filter((it) => res.includes(it.id)));
}

/* ───────────────────────── the run: shut down → install → launch ───────────────────────── */

/** A plain overlay on top of everything (the Foundry interface goes stale once the world is down). */
function _overlay() {
  document.getElementById("admaps-update-run")?.remove();
  const wrap = document.createElement("div");
  wrap.id = "admaps-update-run";
  wrap.style.cssText = "position:fixed;inset:0;z-index:2147483000;background:rgba(0,0,0,.65);display:flex;align-items:center;justify-content:center;";
  wrap.innerHTML = `<div style="min-width:380px;max-width:560px;padding:16px 20px;border-radius:8px;background:#1f1c26;color:#eee;
      font:14px/1.5 var(--font-body, var(--font-primary, sans-serif));box-shadow:0 10px 40px rgba(0,0,0,.6);">
    <div data-title style="font-size:16px;font-weight:bold;margin-bottom:.6em;"></div>
    <div data-steps></div>
    <div data-tail style="margin-top:.8em;display:flex;flex-direction:column;gap:.5em;"></div>
  </div>`;
  document.body.appendChild(wrap);
  const $ = (sel) => wrap.querySelector(sel);
  const btn = (label, onClick) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.style.cssText = "padding:4px 12px;cursor:pointer;";
    b.addEventListener("click", onClick);
    return b;
  };
  return {
    title(t) { $("[data-title]").textContent = t; },
    step(text) {
      const row = document.createElement("div");
      row.innerHTML = `<span data-i style="display:inline-block;width:1.4em;">⏳</span><span data-t></span> <span data-p style="opacity:.7;"></span><div data-e style="color:#ff8f8f;margin-left:1.4em;"></div>`;
      row.querySelector("[data-t]").textContent = text;
      $("[data-steps]").appendChild(row);
      return {
        percent(n) { row.querySelector("[data-p]").textContent = Number.isFinite(n) ? `${n}%` : ""; },
        ok() { this.percent(); row.querySelector("[data-i]").textContent = "✔"; },
        fail(err) { row.querySelector("[data-i]").textContent = "✖"; row.querySelector("[data-e]").textContent = String(err ?? ""); },
      };
    },
    message(text) {
      const p = document.createElement("div");
      p.textContent = text;
      $("[data-tail]").replaceChildren(p);
    },
    /**
     * The server's administrator credentials: { password, username } (the name only on v14, which may have one), or
     * null when the GM gives up. why: "" | "wrong" | "tooMany".
     */
    askPassword(why) {
      return new Promise((resolve) => {
        const tail = $("[data-tail]");
        tail.replaceChildren();
        const p = document.createElement("div");
        p.textContent = why === "tooMany" ? `${T("tooMany")} ${T("password")}`
          : (why === "wrong" ? `${T("passwordWrong")} ${T("password")}` : T("password"));
        const field = (type, placeholder) => {
          const input = document.createElement("input");
          input.type = type;
          input.placeholder = placeholder;
          input.autocomplete = type === "password" ? "current-password" : "username";
          input.style.cssText = "width:100%;";
          return input;
        };
        const user = (Number(game.release?.generation) >= 14) ? field("text", T("username")) : null;
        const pass = field("password", "");
        const row = document.createElement("div");
        row.style.cssText = "display:flex;gap:.5em;justify-content:flex-end;";
        const done = (v) => { tail.replaceChildren(); resolve(v); };
        const ok = () => done({ password: pass.value, username: user?.value?.trim() ?? "" });
        row.append(btn(T("continue"), ok), btn(T("toSetup"), () => done(null)));
        for (const input of [user, pass]) input?.addEventListener("keydown", (ev) => { if (ev.key === "Enter") ok(); });
        tail.append(...[p, user, pass, row].filter(Boolean));
        pass.focus();
      });
    },
    /** The end: a way on — into the world, or the Foundry menu when the world is not up. */
    end(where) {
      const tail = $("[data-tail]");
      const row = document.createElement("div");
      row.style.cssText = "display:flex;gap:.5em;justify-content:flex-end;";
      const go = (route) => () => { window.location.href = foundry.utils.getRoute(route); };
      if (where === "join") row.append(btn(T("enter"), go("join")));
      else if (where === "reload") row.append(btn(T("reload"), () => window.location.reload()));
      else row.append(btn(T("toSetup"), go("/")));
      tail.append(row);
    },
  };
}

/**
 * The server's error as words. A failed install answers with a bare key — «PACKAGE.InstallFailed» (03.12.2026: the
 * module's folder was held open by another process, EBUSY in Foundry's log) — that no language has: our own text then.
 */
function _errorText(err) {
  const s = String(err ?? "").trim();
  if (/^[A-Z][A-Z0-9_]*\.[A-Za-z0-9_.]+$/.test(s)) return game.i18n?.has?.(s) ? game.i18n.localize(s) : T("installFailed");
  return s || T("installFailed");
}

/** Poll /api/status until pred(status) holds; false on time out. */
async function _waitStatus(pred, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      const res = await fetch(foundry.utils.getRoute("api/status"), { cache: "no-store" });
      if (res.ok && pred(await res.json())) return true;
    } catch (_e) { /* the server is busy — try again */ }
    await sleep(500);
  }
  return false;
}

/**
 * The server's own account of its installs — the «progress» events: v13 sends them to every page, v14 to administrators
 * only. The page's socket is off by now, this one just listens. { last: Map(manifest → { at, step, pct, error }), close }
 */
function _news() {
  const last = new Map();
  let socket = null;
  try {
    socket = globalThis.io?.connect?.({
      path: foundry.utils.getRoute("socket.io"), transports: ["websocket"], upgrade: false, forceNew: true, cookie: false,
      query: { session: game.sessionId },
    });
    socket?.on("progress", (d) => {
      if (d?.action === "installPackage") last.set(d.id, { at: Date.now(), step: d.step, pct: d.pct, error: d.error });
    });
  } catch (e) {
    console.warn("[ADMaps] updates: no news of the install", e);
  }
  return { last, close: () => { try { socket?.disconnect?.(); } catch (_e) { /* ignore */ } } };
}

/**
 * Wait until the package is really installed: installPackage is answered when its download starts. Told by the server's
 * events; where there are none — by the package's manifest on the disk: the new one is there and nothing has happened
 * for a while (⚠️ in our archives of a system the manifest is the LAST file). Returns the error, "" when all is well.
 */
async function _arrived(it, news, onPercent) {
  const type = it.type ?? "module";
  const file = foundry.utils.getRoute(`${type}s/${it.id}/${type}.json`);
  const fits = it.fits ?? ((m) => String(m.version ?? "") === it.version);
  let alive = Date.now(), there = 0;
  for (;;) {
    const n = news.last.get(it.manifest);
    if (n?.step === "complete") return "";
    if (n?.step === "error") return n.error || "PACKAGE.InstallFailed";
    if (n) onPercent(n.pct);
    const m = await _json(file);   // null while the old folder is gone and the new one is not written yet
    there = m && fits(m) ? there || Date.now() : 0;
    alive = Math.max(alive, there, n?.at ?? 0);
    if (there && (Date.now() - alive > SETTLE_MS)) return "";
    if (Date.now() - alive > STALL_MS) return T("timeout");
    await sleep(400);
  }
}

async function _install(items) {
  const o = _overlay();
  o.title(T(items.some((it) => it.type === "system") ? "progressAny" : "progressTitle"));
  const worldId = game.world?.id;
  let cred = null;   // { password, username } once asked
  const post = (payload) => fetch(foundry.utils.getRoute("setup"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    redirect: "manual",
    cache: "no-store",
  });
  // An administrator's request: the credentials go along once asked; a refusal (403 on v13, 401 / 429 on v14) asks
  // (again) — null when the GM gives up.
  const asAdmin = async (payload) => {
    for (;;) {
      const body = !cred ? payload
        : { ...payload, adminPassword: cred.password, ...(cred.username ? { adminUsername: cred.username } : {}) };
      const res = await post(body);
      if (![401, 403, 429].includes(res.status)) return res;
      const c = await o.askPassword(res.status === 429 ? "tooMany" : (cred ? "wrong" : ""));
      if (c === null) return null;
      cred = c;
    }
  };

  // 1. Shut the world down. The core's handler would send this page to the server's home — taken off first.
  const s1 = o.step(T("stepShutdown"));
  try { game.socket?.off?.("shutdown"); } catch (_e) { /* ignore */ }
  try {
    await post({ shutdown: true, action: "worldShutdown" });   // v13 reads «shutdown», v14 the action
  } catch (e) {
    s1.fail(e?.message ?? e);
    return o.end("reload");
  }
  if (!(await _waitStatus((st) => !st.active, 30000))) { s1.fail(T("timeout")); return o.end("reload"); }
  try { game.socket?.io?.reconnection?.(false); game.socket?.disconnect?.(); } catch (_e) { /* ignore */ }
  const news = _news();
  await sleep(1000);   // the server closes the world's databases (and the packs of its system) after it says «inactive»
  s1.ok();

  // 2. Install each new version from its manifest — as Setup's «Update» does. A system goes last, right after it — the
  // packages that go along with it: which ones, says the new version itself.
  let failed = 0;
  const queue = [...items].sort((a, b) => (a.type === "system") - (b.type === "system"));
  for (let i = 0; i < queue.length; i++) {
    const it = queue[i];
    const st = o.step(T("stepInstall", { title: it.title, version: it.version }));
    let error = "";
    for (let n = 1; n <= TRIES; n++) {
      if (n > 1) await sleep(2000);
      news.last.delete(it.manifest);
      try {
        const res = await asAdmin({ action: "installPackage", type: it.type ?? "module", id: it.id, manifest: it.manifest });
        if (!res) { st.fail(T("cancelled")); news.close(); return o.end("setup"); }
        const data = await res.json().catch(() => ({}));
        error = data?.error || await _arrived(it, news, st.percent);
      } catch (e) {
        error = e?.message ?? String(e);
      }
      if (!error) break;
      console.warn(`[ADMaps] updates: ${it.id}, try ${n}:`, error);
    }
    if (error) { failed++; st.fail(_errorText(error)); continue; }
    st.ok();
    if (it.along || !it.entry?.extra) continue;
    try {
      for (const x of await it.entry.extra()) {
        if (!queue.some((q) => (q.id === x.id) && ((q.type ?? "module") === x.type))) queue.push({ ...x, along: true });
      }
    } catch (e) {
      console.warn(`[ADMaps] updates: what goes along with ${it.id}`, e);
    }
  }
  news.close();

  // 3. The same world again.
  const s3 = o.step(T("stepLaunch"));
  try {
    const res = await asAdmin({ action: "launchWorld", world: worldId });
    if (!res) { s3.fail(T("cancelled")); return o.end("setup"); }
  } catch (e) {
    s3.fail(e?.message ?? e);
    return o.end("setup");
  }
  if (!(await _waitStatus((st) => st.active && (st.world === worldId), 120000))) { s3.fail(T("launchFailed")); return o.end("setup"); }
  s3.ok();

  // 4. The login page — a full page load, the new code comes with it. A failed module stays on screen until clicked.
  if (failed) return o.end("join");
  o.message(T("done"));
  setTimeout(() => { window.location.href = foundry.utils.getRoute("join"); }, 1200);
}
