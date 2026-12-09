/*
 * Démarrage web de Blender (remplace iwa-bootstrap.js du paquet ChromeOS).
 *
 * 1. Isolation cross-origin. Blender a besoin de SharedArrayBuffer, donc d'une page
 *    servie avec COOP/COEP. Si le serveur ne les envoie pas (GitHub Pages), on
 *    installe coi-sw.js qui les ajoute, puis on recharge la page UNE fois pour
 *    qu'elle passe sous son contrôle. Une clé de session empêche toute boucle.
 *
 * 2. Lanceur. Le module de l'application (attribut data-app) n'est chargé qu'une
 *    fois l'isolation acquise : il télécharge ~60 Mo dès son chargement, inutile
 *    de le faire deux fois.
 *
 * 3. Lancement automatique. Dès que le lanceur a fini de télécharger et décompresser
 *    Blender, on clique sur « Lancer Blender » à la place de l'utilisateur, puis on
 *    donne le focus au canvas pour que les raccourcis clavier marchent tout de suite.
 *    Exception : si WebGPU tourne en rendu logiciel, la case d'avertissement reste à
 *    cocher par l'utilisateur (Blender sera très lent, c'est à lui de choisir).
 *
 * 4. Interface. D'après les messages du lanceur (affichés tels quels, en anglais comme
 *    le reste de la page), on tient à jour les étapes (téléchargement, décompression,
 *    démarrage) et les vérifications (WebGPU, multithread, stockage, ordinateur).
 *    Si un thread de Blender plante pendant le démarrage, Blender attendrait sa réponse
 *    indéfiniment : on affiche l'échec et on propose de recharger la page.
 *
 * 5. Stockage. Blender range ses fichiers dans l'espace privé de la page (OPFS) et ne
 *    survit pas à un refus : le thread qui l'ouvre plante. Les onglets privés sur iPhone
 *    et iPad le refusent. On le demande donc avant de télécharger quoi que ce soit.
 *
 * 0. Téléphones et tablettes. Blender y est à l'étroit : beaucoup de mémoire (le navigateur
 *    ferme l'onglet qui en prend trop), ~60 Mo à télécharger, un petit écran. Avant tout
 *    téléchargement, on le dit, on montre les gestes (6) et on attend « Lancer Blender » ;
 *    le choix est retenu pour la session, sauf si l'onglet s'est fermé entre-temps (7).
 *
 * 6. Écran tactile. Blender n'écoute que la souris et la molette : les gestes sont
 *    traduits en événements de souris envoyés au canvas (voir createTouchMouse).
 *
 * 7. Onglet fermé par le navigateur. iOS ferme sans prévenir l'onglet qui manque de
 *    mémoire. La page note l'étape en cours et, à la visite suivante, dit où l'essai
 *    précédent s'est arrêté.
 *
 * 8. Fichiers de l'appareil. Sans sélecteur de dossier (iPhone, iPad, Android, Firefox),
 *    « File → Open » ne proposait que de glisser-déposer un dossier. On y ajoute le choix
 *    de fichiers de l'appareil (l'app Fichiers sur iPhone), que Blender lit comme un
 *    dossier en lecture seule (voir pickedFolder).
 *
 * Les fonctions pures (étapes, gestes, messages) sont publiées sur window.WebBlender, ce
 * qui permet de les tester sans navigateur.
 */
(function (root) {
  'use strict';

  // --- 4a. Étapes du lancement (fonctions pures) ---------------------------------
  var STEPS = ['download', 'decompress', 'start'];

  /** The launch step a launcher phase label belongs to, or null. */
  function stepFor(phase) {
    if (phase === 'Downloading') return 'download';
    if (phase === 'Decompressing') return 'decompress';
    if (phase === 'Ready') return 'start';
    return null;
  }

  /** True for a console line saying that a thread of Blender died (Emscripten's wording). */
  function isFatalLog(line) {
    return /\bsent an error!/.test(line);
  }

  // --- 6a. Écran tactile : gestes → souris (logique pure) --------------------------
  // Blender n'écoute que la souris et la molette. Un doigt qui glisse doit donc devenir un
  // glisser-déposer au bouton gauche, deux doigts le bouton du milieu (tourner la vue), un
  // pincement la molette (zoom), un appui long ou une tape à deux doigts le clic droit.
  var SLOP = 8; // px qu'un doigt peut bouger en restant une « tape »
  var PINCH_STEP = 40; // px d'écartement des doigts par cran de molette
  var BUTTONS_HELD = { 0: 1, 1: 4, 2: 2 }; // MouseEvent.button → MouseEvent.buttons

  function centre(points) {
    var x = 0;
    var y = 0;
    for (var i = 0; i < points.length; i++) {
      x += points[i].x;
      y += points[i].y;
    }
    return { x: Math.round(x / points.length), y: Math.round(y / points.length) };
  }

  function spread(points) {
    return Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y);
  }

  /**
   * Turns touches into the mouse and wheel events Blender understands. Each method takes the
   * fingers still on the screen ({id, x, y}, page coordinates) and returns the events to send:
   * {type: 'mousemove' | 'mousedown' | 'mouseup' | 'wheel', x, y, button, buttons, movementX,
   * movementY, deltaY}.
   */
  function createTouchMouse() {
    // idle → one (doigt posé) → left (glisser) ; one → two (deux doigts) → orbit | pinch ;
    // spent : geste terminé, on attend que tous les doigts soient levés.
    var mode = 'idle';
    var origin = null;
    var last = null;
    var held = null; // bouton enfoncé
    var startSpread = 0;
    var pinchFrom = 0;

    function mouse(type, p, button) {
      var buttons = held === null ? 0 : BUTTONS_HELD[held];
      var event = { type: type, x: p.x, y: p.y, button: button || 0, buttons: buttons, movementX: 0, movementY: 0 };
      if (type === 'mousemove' && last) {
        event.movementX = p.x - last.x;
        event.movementY = p.y - last.y;
      }
      last = p;
      return event;
    }

    function press(p, button) {
      var moveTo = mouse('mousemove', p);
      held = button;
      return [moveTo, mouse('mousedown', p, button)];
    }

    function release() {
      if (held === null) return [];
      var button = held;
      var up = mouse('mouseup', last, button);
      held = null;
      up.buttons = 0;
      return [up];
    }

    function click(p, button) {
      var events = press(p, button);
      return events.concat(release());
    }

    function far(a, b) {
      return Math.abs(a.x - b.x) > SLOP || Math.abs(a.y - b.y) > SLOP;
    }

    return {
      start: function (points) {
        if (mode === 'idle' && points.length === 1) {
          mode = 'one';
          origin = points[0];
          last = null;
        } else if ((mode === 'idle' || mode === 'one') && points.length === 2) {
          mode = 'two';
          origin = centre(points);
          startSpread = spread(points);
          last = null;
        } else if (mode === 'idle' || mode === 'one' || mode === 'two') {
          mode = 'spent'; // trois doigts ou plus : rien
        }
        return [];
      },

      move: function (points) {
        if (mode === 'one' && points.length === 1 && far(points[0], origin)) {
          mode = 'left';
          return press(origin, 0).concat(mouse('mousemove', points[0]));
        }
        if (mode === 'left') {
          var finger = points[0];
          for (var i = 0; i < points.length; i++) if (points[i].id === origin.id) finger = points[i];
          return [mouse('mousemove', { x: finger.x, y: finger.y })];
        }
        if (mode === 'two' && points.length === 2) {
          var c = centre(points);
          var grow = Math.abs(spread(points) - startSpread);
          var slide = Math.max(Math.abs(c.x - origin.x), Math.abs(c.y - origin.y));
          if (grow <= SLOP && slide <= SLOP) return [];
          if (grow > slide) {
            // Le curseur d'abord : Blender zoome sous le curseur.
            mode = 'pinch';
            pinchFrom = startSpread;
            return [mouse('mousemove', c)].concat(this.move(points));
          } else {
            mode = 'orbit';
            return press(origin, 1).concat(mouse('mousemove', c));
          }
        }
        if (mode === 'orbit' && points.length === 2) return [mouse('mousemove', centre(points))];
        if (mode === 'pinch' && points.length === 2) {
          var at = centre(points);
          var events = [];
          var now = spread(points);
          while (Math.abs(now - pinchFrom) >= PINCH_STEP) {
            var apart = now > pinchFrom;
            pinchFrom += apart ? PINCH_STEP : -PINCH_STEP;
            // Doigts qui s'écartent : on zoome, comme la molette vers le haut.
            events.push({ type: 'wheel', x: at.x, y: at.y, deltaY: apart ? -100 : 100 });
          }
          return events;
        }
        return [];
      },

      end: function (points) {
        var events = [];
        if (mode === 'one' && points.length === 0) events = click(origin, 0);
        else if (mode === 'two') events = click(origin, 2);
        else if (mode === 'left' || mode === 'orbit') events = release();
        mode = points.length === 0 ? 'idle' : 'spent';
        return events;
      },

      longPress: function () {
        if (mode !== 'one') return [];
        mode = 'spent';
        return click(origin, 2);
      },

      cancel: function () {
        var events = release();
        mode = 'idle';
        return events;
      },
    };
  }

  /**
   * When to send each event (ms, on the clock of `now`), `last` being when the previous one
   * goes. Blender misses a click whose press and release arrive together: a press or a
   * release goes at least `gap` after the event before it. Order is always kept.
   */
  function pace(events, last, now, gap) {
    var times = [];
    for (var i = 0; i < events.length; i++) {
      var at = last === null ? now : Math.max(now, last);
      var type = events[i].type;
      if (last !== null && (type === 'mousedown' || type === 'mouseup')) at = Math.max(at, last + gap);
      times.push(at);
      last = at;
    }
    return times;
  }

  // --- 0a. Téléphones : moins de threads ------------------------------------------
  // Chaque thread de Blender est un Web Worker avec sa propre copie du code de liaison et sa
  // propre instance de Blender. Mesuré dans Chromium, Blender affiché : 1 309 Mo avec les
  // 32 workers préparés d'avance, 1 112 Mo avec 8, 1 050 Mo avec en plus « --threads 2 »
  // (6 threads tournent alors ; un thread de plus reçoit un worker créé à la demande).
  //
  // Material Preview et Rendered lancent EEVEE, qui réserve à lui seul plus de 1 Go de
  // mémoire graphique (atlas d'ombres de 512 Mo, trois atlas de reflets de 180 Mo...) : un
  // fichier enregistré ainsi fermait la page quelques secondes après son ouverture. Sur
  // téléphone, les vues 3D passent donc en Solid à chaque ouverture de fichier, et dès le
  // démarrage pour l'espace de travail Shading.
  var PHONE_SOLID_VIEW = [
    'import bpy',
    'from bpy.app.handlers import persistent',
    '@persistent',
    'def web_blender_solid_view(*_):',
    '    for screen in bpy.data.screens:',
    '        for area in screen.areas:',
    '            for space in area.spaces:',
    "                if space.type == 'VIEW_3D' and space.shading.type in {'MATERIAL', 'RENDERED'}:",
    "                    space.shading.type = 'SOLID'",
    'bpy.app.handlers.load_post.append(web_blender_solid_view)',
    'web_blender_solid_view()',
  ].join('\n');
  var PHONE_LAUNCH = { args: ['--threads', '2', '--python-expr', PHONE_SOLID_VIEW], pool: 6 };

  // --- 0c. WebGPU sans les formats de texture d'EEVEE -------------------------------
  // Les shaders d'EEVEE écrivent des textures rg16unorm, rg11b10ufloat, r16float...
  // (fonction « texture-formats-tier1 ») et lisent et écrivent des rgba16float
  // (« texture-formats-tier2 »). Chrome et Edge les ont depuis la version 142, avec une
  // carte graphique ; le WebGPU logiciel (SwiftShader), un Chrome plus ancien ou Firefox
  // ne les ont pas. Material Preview, la vue Rendered ou F12 avec EEVEE y figeaient alors
  // toute la page. Blender y démarre donc avec Workbench, à chaque fichier ouvert, et
  // revient à Workbench, en disant pourquoi, si l'on choisit EEVEE ou Material Preview.
  var EEVEE_FORMATS = ['texture-formats-tier1', 'texture-formats-tier2'];

  /** True when a WebGPU adapter with these features cannot run EEVEE's shaders. */
  function lacksEeveeFormats(features) {
    return EEVEE_FORMATS.some(function (name) {
      return !features.has(name);
    });
  }

  var WORKBENCH_ONLY = [
    'import bpy',
    'from bpy.app.handlers import persistent',
    "WEB_BLENDER_EEVEE = {'BLENDER_EEVEE', 'BLENDER_EEVEE_NEXT'}",
    'web_blender_owner = object()',
    'def web_blender_tell():',
    "    print('web-blender: EEVEE is not available, back to Workbench', flush=True)",
    '    def draw(menu, _context):',
    '        menu.layout.label(text="This browser\'s WebGPU lacks texture formats EEVEE needs: Blender renders with Workbench here.")',
    "        menu.layout.label(text='Material Preview and EEVEE need Chrome or Edge 142+ with a graphics card.')",
    '    try:',
    "        bpy.context.window_manager.popup_menu(draw, title='EEVEE is not available', icon='INFO')",
    '    except Exception:',
    '        pass',
    'def web_blender_workbench(tell=False):',
    '    changed = False',
    '    for scene in bpy.data.scenes:',
    '        if scene.render.engine in WEB_BLENDER_EEVEE:',
    "            scene.render.engine = 'BLENDER_WORKBENCH'",
    '            changed = True',
    '    for screen in bpy.data.screens:',
    '        for area in screen.areas:',
    '            for space in area.spaces:',
    "                if space.type == 'VIEW_3D' and space.shading.type == 'MATERIAL':",
    "                    space.shading.type = 'SOLID'",
    '                    changed = True',
    '    if changed and tell:',
    '        web_blender_tell()',
    'def web_blender_watch():',
    '    bpy.msgbus.clear_by_owner(web_blender_owner)',
    "    for key in ((bpy.types.RenderSettings, 'engine'), (bpy.types.View3DShading, 'type')):",
    '        bpy.msgbus.subscribe_rna(key=key, owner=web_blender_owner, args=(),',
    '                                 notify=lambda: web_blender_workbench(tell=True))',
    '@persistent',
    'def web_blender_workbench_only(*_):',
    '    web_blender_workbench()',
    '    web_blender_watch()',
    'bpy.app.handlers.load_post.append(web_blender_workbench_only)',
    'web_blender_workbench_only()',
    "print('web-blender: limited GPU, Blender renders with Workbench', flush=True)",
  ].join('\n');

  /**
   * Command-line arguments and worker pool (pool: undefined keeps Blender's) for a phone
   * and for a WebGPU that cannot run EEVEE, or null to start Blender as it is.
   */
  function launchOptions(phone, limitedGpu) {
    if (!limitedGpu) return phone ? PHONE_LAUNCH : null;
    var args = ['--python-expr', WORKBENCH_ONLY];
    return phone
      ? { args: PHONE_LAUNCH.args.concat(args), pool: PHONE_LAUNCH.pool }
      : { args: args, pool: undefined };
  }

  // --- 8a. Fichiers de l'appareil (logique pure) ------------------------------------
  // Blender lit les dossiers montés par la page à travers un « fournisseur »
  // (Module.geckoProviders) : stat, readdir, readFile. Celui-ci ne contient que les
  // fichiers choisis, à plat, et ne les lit qu'au moment où Blender en a besoin.
  var PICKED = '/mnt/Picked files';

  function relative(path) {
    return String(path).split('/').filter(Boolean).join('/');
  }

  /** A read-only folder of the picked files (File objects), as Blender's providers are. */
  function pickedFolder(files) {
    var byName = new Map();
    for (var i = 0; i < files.length; i++) byName.set(files[i].name, files[i]);
    return {
      stat: function (path) {
        var name = relative(path);
        if (name === '') return { size: 0, isDir: true };
        var file = byName.get(name);
        return file ? { size: file.size, isDir: false } : null;
      },
      readdir: function (path) {
        if (relative(path) !== '') throw new Error('picked files: no such directory ' + path);
        return Array.from(byName.keys());
      },
      readFile: function (path) {
        var file = byName.get(relative(path));
        if (!file) return Promise.reject(new Error('picked files: no such file ' + path));
        return file.arrayBuffer().then(function (bytes) {
          return new Uint8Array(bytes);
        });
      },
    };
  }

  /** The .blend among the picked file names that File → Open selects, or null. */
  function blendToOpen(names) {
    for (var i = 0; i < names.length; i++) if (/\.blend$/i.test(names[i])) return names[i];
    return null;
  }

  /** Where the n-th pick of files (1, 2, …) appears in Blender. */
  function pickedMount(n) {
    return n === 1 ? PICKED : PICKED + ' ' + n;
  }

  // --- 7a. Onglet fermé par le navigateur ------------------------------------------
  var DURING = {
    download: 'during the download',
    decompress: 'during decompression',
    start: 'while Blender was starting',
    running: 'while Blender was running',
  };

  /** What to tell a visitor whose last visit ended, without warning, at `step`; else null. */
  function closedDuring(step) {
    if (!Object.prototype.hasOwnProperty.call(DURING, step)) return null;
    return 'Last time, the page was closed ' + DURING[step] + ': the device probably ran out of memory.';
  }

  // --- 0b. Téléphones : l'avertissement ------------------------------------------
  // Dans l'application iPhone et iPad (ios/), le site est déjà dans l'application : rien à
  // télécharger, et c'est l'application, pas un onglet, qui se ferme faute de mémoire.

  /** The notice shown on a phone before Blender starts: in the iOS app when `inApp`. */
  function phoneNotice(inApp) {
    if (inApp) {
      return {
        text:
          'Blender runs on a recent phone or tablet, but it is a tight fit: it needs a lot of ' +
          'memory (on an older device, the app may close), and it is easier to use in landscape.',
        status: 'Blender has not started yet.',
      };
    }
    return {
      text:
        'Blender runs on a recent phone or tablet, but it is a tight fit: it needs a lot of ' +
        'memory (on an older device, the tab may close), about 60 MB to download (Wi-Fi is ' +
        'best), and it is easier to use in landscape.',
      status: 'Mobile device: nothing has been downloaded yet.',
    };
  }

  root.WebBlender = {
    phoneNotice: phoneNotice,
    stepFor: stepFor,
    isFatalLog: isFatalLog,
    createTouchMouse: createTouchMouse,
    pace: pace,
    launchOptions: launchOptions,
    lacksEeveeFormats: lacksEeveeFormats,
    pickedFolder: pickedFolder,
    blendToOpen: blendToOpen,
    pickedMount: pickedMount,
    closedDuring: closedDuring,
  };
  if (typeof document === 'undefined') return; // tests sous Node

  var script = document.currentScript;
  var APP_ENTRY = script && script.getAttribute('data-app');
  var RELOAD_KEY = 'web-blender:coi-reload';
  var PHONE_OK_KEY = 'web-blender:phone-ok';
  var STARTING = 'Starting Blender, this can take a minute…';
  var FAILED = 'Failed to start: '; // the launcher's own wording
  var NO_THREADS = ['check-threads', 'No multithreading'];
  var NO_STORAGE = ['check-storage', 'Storage refused'];
  var CRASHED = 'Blender stopped while starting. The log below says why; reload the page to try again.';

  function byId(id) {
    return document.getElementById(id);
  }

  function session(op, key, value) {
    try {
      if (op === 'get') return sessionStorage.getItem(key);
      if (op === 'set') sessionStorage.setItem(key, value);
      if (op === 'del') sessionStorage.removeItem(key);
    } catch (e) {
      /* stockage indisponible (navigation privée stricte) : on fait sans */
    }
    return null;
  }

  function local(op, key, value) {
    try {
      if (op === 'get') return localStorage.getItem(key);
      if (op === 'set') localStorage.setItem(key, value);
      if (op === 'del') localStorage.removeItem(key);
    } catch (e) {
      /* stockage indisponible : on fait sans */
    }
    return null;
  }

  // --- 7b. Onglet fermé par le navigateur : où en était-on ? ------------------------
  // iOS ferme sans prévenir l'onglet qui dépasse sa mémoire : aucun « pagehide ». On note
  // donc l'étape en cours, effacée quand la page se ferme normalement ou affiche un échec.
  // Une étape encore notée au chargement suivant dit où l'essai précédent s'est arrêté.
  var STEP_KEY = 'web-blender:step';
  var lastClosed = closedDuring(local('get', STEP_KEY));
  var notedStep = null;
  local('del', STEP_KEY);
  if (lastClosed) console.warn('[web-blender] ' + lastClosed);

  // Seulement quand la page est à l'écran : en arrière-plan, iOS ferme aussi les onglets
  // pour faire de la place à d'autres applications, ce qui n'est pas la faute de Blender.
  function writeStep() {
    if (notedStep && document.visibilityState !== 'hidden') local('set', STEP_KEY, notedStep);
    else local('del', STEP_KEY);
  }
  function noteStep(step) {
    if (step === notedStep) return;
    notedStep = step;
    writeStep();
  }
  window.addEventListener('pagehide', function () {
    local('del', STEP_KEY);
  });
  window.addEventListener('pageshow', writeStep);
  document.addEventListener('visibilitychange', writeStep);

  function whenDomReady(fn) {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', fn, { once: true });
    } else {
      fn();
    }
  }

  // Écrire seulement ce qui change : l'observateur de l'interface ne se relance pas.
  function setText(el, text) {
    if (el && el.textContent !== text) el.textContent = text;
  }

  function setAttr(el, name, value) {
    if (el && el.getAttribute(name) !== value) el.setAttribute(name, value);
  }

  /** Vérifications : state ∈ pending | ok | warn | bad. */
  function setCheck(id, state, label) {
    var el = byId(id);
    setAttr(el, 'data-state', state);
    if (label) setText(el, label);
  }

  function fail(message, check) {
    console.error('[web-blender] ' + message);
    noteStep(null);
    whenDomReady(function () {
      setText(byId('splash-status'), FAILED + message);
      setText(byId('progress-phase'), 'Error');
      var btn = byId('start-btn');
      if (btn) btn.disabled = true;
      if (check) setCheck(check[0], 'bad', check[1]);
    });
  }

  // --- 4b. Interface : étapes, vérifications ----------------------------------------
  function failedToStart(status) {
    return !!status && status.textContent.indexOf(FAILED) === 0;
  }

  function syncInterface() {
    var status = byId('splash-status');
    var phase = byId('progress-phase');
    var card = byId('stage-card');

    var launching = !!card && card.getAttribute('data-phase') === 'console';
    var step = launching ? 'start' : stepFor(phase ? phase.textContent : '');
    var splash = byId('splash');
    var failed = crashed || failedToStart(status);
    if (failed) noteStep(null);
    else if (splash && splash.classList.contains('done')) noteStep('running');
    else if (step) noteStep(step);
    if (step && !crashed) {
      var at = STEPS.indexOf(step);
      var items = document.querySelectorAll('.steps li[data-step]');
      for (var i = 0; i < items.length; i++) {
        var index = STEPS.indexOf(items[i].getAttribute('data-step'));
        setAttr(items[i], 'data-state', index < at ? 'done' : index === at ? 'active' : 'todo');
      }
    }

    // Une fois le bouton cliqué, le lanceur ne dit plus rien jusqu'à l'affichage de Blender.
    if (launching && !crashed && status && status.textContent === 'Ready to launch') {
      setText(status, STARTING);
    }
    // Échec du lanceur lui-même : le journal dit pourquoi, on l'ouvre.
    var log = byId('startup-log');
    var output = byId('console-output');
    if (failedToStart(status) && log && output && output.childElementCount) {
      log.open = true;
    }
  }

  // Un thread de Blender a planté : rien ne viendra plus, on le dit et on propose de recharger.
  function showCrash() {
    var splash = byId('splash');
    if (!splash || splash.classList.contains('done')) return; // Blender tourne déjà
    setText(byId('splash-status'), FAILED + CRASHED);
    setAttr(document.querySelector('.steps li[data-step="start"]'), 'data-state', 'error');
    var log = byId('startup-log');
    if (log) log.open = true;
    var btn = byId('start-btn');
    if (btn) {
      setText(btn, 'Reload the page');
      btn.disabled = false;
      btn.onclick = function () {
        location.reload();
      };
    }
  }

  var crashed = false;

  // Every change written here is a mutation too: write only what changes, and show the
  // crash once, or the observer would keep calling itself and freeze the page.
  function onInterfaceChange(records) {
    var crashedBefore = crashed;
    for (var i = 0; i < records.length && !crashed; i++) {
      var added = records[i].addedNodes;
      for (var j = 0; j < added.length; j++) {
        if (added[j].nodeType === 1 && isFatalLog(added[j].textContent)) {
          crashed = true;
          break;
        }
      }
    }
    syncInterface();
    if (crashed && !crashedBefore) showCrash();
  }

  function watchInterface() {
    var splash = byId('splash');
    if (!splash) return;
    new MutationObserver(onInterfaceChange).observe(splash, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      // class : #splash reçoit « done » quand Blender a dessiné son interface.
      attributeFilter: ['data-phase', 'hidden', 'class'],
    });
    syncInterface();
  }

  // null tant que la sonde n'a pas répondu ; le lancement automatique l'attend (voir 0c).
  var limitedGpu = null;
  var NO_EEVEE_HINT =
    "This browser's WebGPU lacks texture formats EEVEE needs: Blender renders with Workbench, " +
    'without Material Preview. Chrome or Edge 142+ with a graphics card has them.';

  function probeGpu() {
    function noGpu() {
      limitedGpu = false; // Blender ne démarrera pas : le lanceur le dit
      setCheck('check-webgpu', 'bad', 'No WebGPU');
    }
    if (!navigator.gpu) {
      noGpu();
      return;
    }
    navigator.gpu
      .requestAdapter()
      .then(function (adapter) {
        if (!adapter) {
          noGpu();
          return;
        }
        var info = adapter.info || {};
        var desc = [info.vendor, info.architecture, info.device, info.description].filter(Boolean).join(' | ');
        // Même règle que le lanceur pour reconnaître un rendu logiciel.
        var software =
          adapter.isFallbackAdapter || /swiftshader|software|llvmpipe|lavapipe|basic|warp|microsoft basic/i.test(desc);
        limitedGpu = lacksEeveeFormats(adapter.features);
        var label = software ? 'Software WebGPU' : 'WebGPU';
        if (limitedGpu) {
          setCheck('check-webgpu', 'warn', label + ', no EEVEE');
          setAttr(byId('check-webgpu'), 'title', NO_EEVEE_HINT);
        } else {
          setCheck('check-webgpu', software ? 'warn' : 'ok', label);
        }
      })
      .catch(noGpu);
  }

  // --- 5. Stockage ---------------------------------------------------------------
  var storageProbe = null;

  /** Resolves to null when the page may use its file storage, else to the reason why not. */
  function probeStorage() {
    if (!storageProbe) {
      if (!navigator.storage || typeof navigator.storage.getDirectory !== 'function') {
        storageProbe = Promise.resolve(
          'this browser does not let the page store files, which Blender needs. Use a recent ' +
            'Chrome or Edge.',
        );
      } else {
        // L'appel même que fait Blender au démarrage (voir 5 en tête de fichier).
        storageProbe = navigator.storage.getDirectory().then(
          function () {
            return null;
          },
          function () {
            return (
              'this browser refuses the page the file storage Blender needs. Private browsing on ' +
              'iPhone and iPad does this: open the page in a normal tab.'
            );
          },
        );
      }
    }
    return storageProbe;
  }

  // --- 3. Lancement automatique ------------------------------------------------
  function autoLaunch() {
    var launched = false;
    var timer = null;
    var observer = null;

    function stop() {
      if (timer !== null) clearInterval(timer);
      if (observer !== null) observer.disconnect();
      timer = observer = null;
    }

    function focusCanvas() {
      var canvas = byId('canvas');
      if (canvas) canvas.focus();
    }

    function tryLaunch() {
      if (launched) return;
      var btn = byId('start-btn');
      // Le lanceur n'attache onclick qu'une fois Blender téléchargé et décompressé.
      if (!btn || typeof btn.onclick !== 'function' || btn.disabled) return;
      if (limitedGpu === null) return; // la sonde WebGPU n'a pas encore répondu
      var options = launchOptions(onPhone, limitedGpu);
      // Lu par le lanceur au clic : il l'ajoute à la ligne de commande de Blender.
      if (options) window.__BARGS = options.args.slice();
      btn.click();
      // Le lanceur définit window.Module de façon synchrone avant d'injecter blender.js.
      if (typeof window.Module === 'undefined') return;
      // Lu par blender.js quand il se charge, juste après (voir tools/web-patch.mjs).
      if (options && options.pool) window.Module.pthreadPoolSize = options.pool;
      launched = true;
      stop();
      setTimeout(focusCanvas, 500);
      setTimeout(focusCanvas, 2000);
    }

    observer = new MutationObserver(tryLaunch);
    observer.observe(document.documentElement, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['disabled', 'hidden', 'data-phase'],
    });
    timer = setInterval(tryLaunch, 200);
    tryLaunch();
  }

  // --- 2. Lanceur -----------------------------------------------------------------
  function startApp() {
    session('del', RELOAD_KEY);
    if (!APP_ENTRY) {
      fail('web-bootstrap.js has no data-app attribute.');
      return;
    }
    whenDomReady(function () {
      setCheck('check-threads', 'ok', 'Multithreading');
      probeStorage().then(function (problem) {
        if (problem) {
          fail(problem, NO_STORAGE);
          return;
        }
        var mod = document.createElement('script');
        mod.type = 'module';
        mod.crossOrigin = 'anonymous';
        mod.src = APP_ENTRY;
        document.head.appendChild(mod);
        autoLaunch();
      });
    });
  }

  // --- 1. Isolation cross-origin --------------------------------------------------
  function isolateThenStart() {
    if (self.crossOriginIsolated) {
      startApp();
      return;
    }
    if (!window.isSecureContext || !('serviceWorker' in navigator)) {
      fail(
        'this page must be opened over HTTPS (or on http://localhost), in a recent Chrome or Edge ' +
          'and outside private browsing: Blender needs cross-origin isolation (SharedArrayBuffer).',
        NO_THREADS,
      );
      return;
    }
    if (session('get', RELOAD_KEY)) {
      session('del', RELOAD_KEY);
      fail(
        'cross-origin isolation could not be turned on, even after a reload. Reload the page ' +
          'normally (without Shift), or serve the site with the COOP and COEP headers.',
        NO_THREADS,
      );
      return;
    }

    var swUrl = new URL('coi-sw.js', script ? script.src : location.href).href;
    navigator.serviceWorker
      .register(swUrl)
      .then(function () {
        return navigator.serviceWorker.ready;
      })
      .then(function () {
        session('set', RELOAD_KEY, '1');
        location.reload();
      })
      .catch(function (err) {
        fail(
          'the cross-origin isolation service worker could not be installed: ' + (err && err.message ? err.message : err),
          NO_THREADS,
        );
      });
  }

  // --- 6b. Écran tactile : branchement sur le canvas -------------------------------
  var LONG_PRESS_MS = 500;
  var PRESS_GAP_MS = 80; // voir pace()

  function sendToBlender(canvas, a) {
    var init = { bubbles: true, cancelable: true, view: window, clientX: a.x, clientY: a.y, screenX: a.x, screenY: a.y };
    var event;
    if (a.type === 'wheel') {
      init.deltaY = a.deltaY;
      init.deltaMode = 0;
      event = new WheelEvent('wheel', init);
    } else {
      init.button = a.button;
      init.buttons = a.buttons;
      init.movementX = a.movementX;
      init.movementY = a.movementY;
      event = new MouseEvent(a.type, init);
    }
    canvas.dispatchEvent(event);
  }

  function enableTouch() {
    var canvas = byId('canvas');
    if (!canvas) return;
    var gestures = createTouchMouse();
    var timer = null;
    var lastSent = null;

    function fingers(list) {
      var out = [];
      for (var i = 0; i < list.length; i++) {
        out.push({ id: list[i].identifier, x: Math.round(list[i].clientX), y: Math.round(list[i].clientY) });
      }
      return out;
    }
    function send(events) {
      var now = performance.now();
      var times = pace(events, lastSent, now, PRESS_GAP_MS);
      events.forEach(function (event, i) {
        if (times[i] <= now) sendToBlender(canvas, event);
        else setTimeout(sendToBlender, times[i] - now, canvas, event);
      });
      if (times.length) lastSent = times[times.length - 1];
    }
    function stopTimer() {
      if (timer !== null) clearTimeout(timer);
      timer = null;
    }
    // preventDefault : ni défilement, ni zoom de la page, ni les clics de souris que le
    // navigateur simule après une tape (Blender les recevrait en double).
    function on(type, handler) {
      canvas.addEventListener(
        type,
        function (e) {
          e.preventDefault();
          handler(e);
        },
        { passive: false },
      );
    }

    on('touchstart', function (e) {
      canvas.focus({ preventScroll: true });
      stopTimer();
      send(gestures.start(fingers(e.touches)));
      if (e.touches.length === 1) {
        timer = setTimeout(function () {
          timer = null;
          send(gestures.longPress());
        }, LONG_PRESS_MS);
      }
    });
    on('touchmove', function (e) {
      var events = gestures.move(fingers(e.touches));
      if (events.length) stopTimer();
      send(events);
    });
    on('touchend', function (e) {
      stopTimer();
      send(gestures.end(fingers(e.touches)));
    });
    on('touchcancel', function () {
      stopTimer();
      send(gestures.cancel());
    });
  }

  // --- 8b. Fichiers de l'appareil : le dialogue de « File → Open » --------------------
  // Le lanceur ouvre ce dialogue quand le navigateur n'a pas de sélecteur de dossier, et
  // appelle offerFiles (voir tools/web-patch.mjs) avec le dialogue, sa ligne d'état et sa
  // fermeture. Le bouton est un <label> qui contient le champ de fichiers : le toucher ouvre
  // le sélecteur de l'appareil directement, ce que Safari n'accepte que d'un vrai geste.
  var PROVIDER_IDS = 16; // 0 : ressources de Blender, 1 : dossier glissé-déposé
  var picks = 0;

  function mountPicked(files) {
    var module = window.Module;
    module.geckoProviders = module.geckoProviders || {};
    for (var attempt = 0; attempt < 20; attempt++) {
      picks += 1;
      var id = PROVIDER_IDS + picks;
      var folder = pickedMount(picks);
      module.geckoProviders[id] = pickedFolder(files);
      var rc = module.ccall('blender_web_mount_provider', 'number', ['number', 'string'], [id, folder]);
      if (rc === 0) return folder;
      delete module.geckoProviders[id];
      if (rc !== -20) break; // -20 : un dossier de ce nom existe déjà, on prend le suivant
    }
    throw new Error('Blender could not open the files');
  }

  function offerFiles(box, status, close) {
    var cancel = box && box.querySelector('#dz-cancel');
    if (!cancel || !window.Module) return;
    var title = box.children[0];
    var text = box.children[1];
    if (title) title.textContent = 'Open a file';
    if (text) {
      text.innerHTML = onPhone
        ? 'Choose the .blend file to open, with the images or other files it uses.'
        : 'Choose the .blend file to open, with the images or other files it uses.<br>' +
          'Or <b>drag &amp; drop a folder here</b>.';
    }

    var choose = document.createElement('label');
    choose.id = 'dz-choose';
    choose.textContent = 'Choose files';
    choose.style.cssText =
      'display:inline-block;vertical-align:top;margin:16px 8px 0 0;padding:6px 16px;border-radius:5px;' +
      'background:#e87d0d;color:#1d1d1d;font:600 13px/1.3 system-ui,sans-serif;cursor:pointer;' +
      'position:relative;overflow:hidden';
    cancel.style.verticalAlign = 'top';
    cancel.style.font = '13px/1.3 system-ui,sans-serif';
    var input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.id = 'dz-files';
    // Invisible mais présent : un champ masqué (display: none) ne s'ouvre pas partout.
    input.style.cssText = 'position:absolute;inset:0;opacity:0;width:1px;height:1px';
    choose.appendChild(input);
    box.insertBefore(choose, cancel);

    input.addEventListener('change', function () {
      var files = Array.prototype.slice.call(input.files || []);
      if (!files.length) return;
      try {
        var folder = mountPicked(files);
        var blend = blendToOpen(
          files.map(function (f) {
            return f.name;
          }),
        );
        close(null);
        // Le navigateur de fichiers de Blender s'ouvre sur ces fichiers, le .blend déjà choisi.
        window.Module.ccall('blender_web_file_open_at', null, ['string'], [folder + '/' + (blend || '')]);
      } catch (e) {
        status.textContent = 'Failed: ' + (e && e.message ? e.message : e);
      }
    });
  }
  root.WebBlender.offerFiles = offerFiles;

  // --- 0. Téléphones et tablettes -------------------------------------------------
  function isPhoneOrTablet() {
    var ua = navigator.userAgent || '';
    if (/iPhone|iPad|iPod|Android|Mobi/i.test(ua)) return true;
    // iPadOS se présente comme un Mac : on le reconnaît à son écran tactile.
    return /Macintosh/.test(ua) && navigator.maxTouchPoints > 1;
  }

  function askOnPhone(proceed) {
    whenDomReady(function () {
      var card = byId('stage-card');
      var warning = byId('gpu-warning');
      var text = byId('gpu-warning-text');
      var btn = byId('start-btn');
      var status = byId('splash-status');
      var help = byId('touch-help');
      if (!card || !warning || !text || !btn) return proceed();
      var notice = phoneNotice(root.webBlenderApp === 'ios');
      text.textContent = (lastClosed ? lastClosed + ' Close your other tabs and apps, then try again. ' : '') + notice.text;
      warning.hidden = false;
      if (help) help.hidden = false;
      // Rien ne se charge : la carte ne montre ni étapes ni progression (voir launcher.css).
      card.setAttribute('data-notice', 'phone');
      setText(status, notice.status);
      btn.textContent = 'Launch Blender';
      btn.disabled = false;
      btn.onclick = function () {
        // Le lanceur posera son propre onclick quand Blender sera prêt : c'est ce que
        // le lancement automatique attend, il ne faut donc pas laisser celui-ci.
        btn.onclick = null;
        btn.disabled = true;
        warning.hidden = true;
        if (help) help.hidden = true;
        card.removeAttribute('data-notice');
        setText(status, 'Preparing…');
        session('set', PHONE_OK_KEY, '1');
        proceed();
      };
    });
  }

  var onPhone = isPhoneOrTablet();
  whenDomReady(function () {
    watchInterface();
    enableTouch();
    probeGpu();
    probeStorage().then(function (problem) {
      if (problem) setCheck(NO_STORAGE[0], 'bad', NO_STORAGE[1]);
      else setCheck('check-storage', 'ok', 'Storage');
    });
    if (onPhone) setCheck('check-device', 'warn', 'Phone or tablet');
    else setCheck('check-device', 'ok', 'Computer');
  });

  // Après un onglet fermé faute de mémoire, on prévient de nouveau, même si l'on avait déjà
  // choisi de lancer Blender : sinon la page recommencerait aussitôt, et se refermerait.
  if (onPhone && (!session('get', PHONE_OK_KEY) || lastClosed)) {
    askOnPhone(isolateThenStart);
  } else {
    isolateThenStart();
  }
})(this);
