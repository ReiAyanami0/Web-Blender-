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
 * 4. Interface. Le lanceur écrit ses messages en anglais : on les traduit en français
 *    au fil de l'eau, et on tient à jour les étapes (téléchargement, décompression,
 *    démarrage) et les vérifications (WebGPU, multithread, stockage, ordinateur).
 *    Si un thread de Blender plante pendant le démarrage, Blender attendrait sa réponse
 *    indéfiniment : on affiche l'échec et on propose de recharger la page.
 *
 * 5. Stockage. Blender range ses fichiers dans l'espace privé de la page (OPFS) et ne
 *    survit pas à un refus : le thread qui l'ouvre plante. Les onglets privés sur iPhone
 *    et iPad le refusent. On le demande donc avant de télécharger quoi que ce soit.
 *
 * 0. Téléphones et tablettes. Blender occupe environ 1,3 Go de mémoire : sur iPhone et
 *    iPad (tous les navigateurs y utilisent le moteur de Safari) l'onglet est fermé
 *    avant la fin du chargement. Avant tout téléchargement, on l'explique et on propose
 *    « Essayer quand même » ; le choix est retenu pour la session.
 *
 * Les fonctions de traduction sont pures et publiées sur window.WebBlender, ce qui
 * permet de les tester sans navigateur.
 */
(function (root) {
  'use strict';

  // --- 4a. Traductions (fonctions pures) ----------------------------------------
  var UNITS = { B: 'o', KB: 'Ko', MB: 'Mo', GB: 'Go' };

  var MESSAGES = {
    'Downloading Blender': 'Téléchargement de Blender',
    'Decompressing assets': 'Décompression des ressources',
    'Decompressing Blender': 'Décompression de Blender',
    'Ready to launch': 'Prêt à démarrer',
  };

  var PHASES = {
    Preparing: 'Préparation',
    Downloading: 'Téléchargement',
    Decompressing: 'Décompression',
    Ready: 'Prêt',
    Error: 'Erreur',
  };

  var BUTTONS = {
    'Launch Blender': 'Lancer Blender',
    'Starting…': 'Démarrage…',
  };

  var GPU_MESSAGES = [
    [
      /^This browser has no <b>WebGPU<\/b> support, so Blender cannot start\./,
      function () {
        return (
          'Ce navigateur ne prend pas en charge <b>WebGPU</b> : Blender ne peut pas démarrer. ' +
          "Utilisez un Chrome ou un Edge récent (version 113 ou plus) avec l'accélération matérielle activée."
        );
      },
    ],
    [
      /^No <b>WebGPU adapter<\/b> is available, so Blender cannot start\./,
      function () {
        return (
          "Aucun <b>adaptateur WebGPU</b> n'est disponible : Blender ne peut pas démarrer. " +
          "Activez l'accélération matérielle (accès au GPU) dans votre navigateur, puis rechargez la page."
        );
      },
    ],
    [
      /^WebGPU is running on a <b>software renderer<\/b>(.*?) — Blender will be <b>extremely slow<\/b>\. For real performance, enable hardware GPU acceleration \(Chrome: (.*)\)\.$/,
      function (m) {
        return (
          'WebGPU fonctionne avec un <b>rendu logiciel</b>' + m[1] + ' : Blender sera <b>extrêmement lent</b>. ' +
          "Pour de vraies performances, activez l'accélération GPU matérielle (Chrome : " + m[2] + ').'
        );
      },
    ],
    [
      /^WebGPU probe failed \((.*)\)\. Blender cannot start\.$/,
      function (m) {
        return 'Le test de WebGPU a échoué (' + m[1] + '). Blender ne peut pas démarrer.';
      },
    ],
  ];

  function frSize(value, unit) {
    return value.replace('.', ',') + ' ' + UNITS[unit];
  }

  function translateStatus(text) {
    if (MESSAGES[text]) return MESSAGES[text];
    var failed = /^Failed to start: ([\s\S]*)$/.exec(text);
    if (failed) return 'Échec du démarrage : ' + failed[1];
    var sized = /^(.*) · ([\d.]+) (B|KB|MB|GB) \/ ([\d.]+) (B|KB|MB|GB)$/.exec(text);
    if (sized && MESSAGES[sized[1]]) {
      return MESSAGES[sized[1]] + ' : ' + frSize(sized[2], sized[3]) + ' sur ' + frSize(sized[4], sized[5]);
    }
    return text;
  }

  function translateGpu(html) {
    for (var i = 0; i < GPU_MESSAGES.length; i++) {
      var m = GPU_MESSAGES[i][0].exec(html);
      if (m) return GPU_MESSAGES[i][1](m);
    }
    return html;
  }

  /** French text for what the launcher wrote; unknown text comes back unchanged. */
  function translate(kind, text) {
    if (kind === 'status') return translateStatus(text);
    if (kind === 'phase') return PHASES[text] || text;
    if (kind === 'button') return BUTTONS[text] || text;
    if (kind === 'gpu') return translateGpu(text);
    return text;
  }

  var STEPS = ['download', 'decompress', 'start'];

  /** The launch step a phase label (English or French) belongs to, or null. */
  function stepFor(phase) {
    if (phase === 'Downloading' || phase === 'Téléchargement') return 'download';
    if (phase === 'Decompressing' || phase === 'Décompression') return 'decompress';
    if (phase === 'Ready' || phase === 'Prêt') return 'start';
    return null;
  }

  /** True for a console line saying that a thread of Blender died (Emscripten's wording). */
  function isFatalLog(line) {
    return /\bsent an error!/.test(line);
  }

  root.WebBlender = { translate: translate, stepFor: stepFor, isFatalLog: isFatalLog };
  if (typeof document === 'undefined') return; // tests sous Node

  var script = document.currentScript;
  var APP_ENTRY = script && script.getAttribute('data-app');
  var RELOAD_KEY = 'web-blender:coi-reload';
  var PHONE_OK_KEY = 'web-blender:phone-ok';
  var STARTING = 'Démarrage de Blender, cela peut prendre une minute…';
  var NO_THREADS = ['check-threads', 'Multithread indisponible'];
  var NO_STORAGE = ['check-storage', 'Stockage refusé'];
  var CRASHED =
    'Blender s’est arrêté pendant le démarrage. Le journal ci-dessous indique pourquoi ; ' +
    'rechargez la page pour réessayer.';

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
    whenDomReady(function () {
      setText(byId('splash-status'), 'Échec du démarrage : ' + message);
      setText(byId('progress-phase'), 'Erreur');
      var btn = byId('start-btn');
      if (btn) btn.disabled = true;
      if (check) setCheck(check[0], 'bad', check[1]);
    });
  }

  // --- 4b. Interface : traduction, étapes, vérifications --------------------------
  function syncInterface() {
    var status = byId('splash-status');
    var phase = byId('progress-phase');
    var btn = byId('start-btn');
    var card = byId('stage-card');
    var gpuText = byId('gpu-warning-text');

    if (status) setText(status, translate('status', status.textContent));
    if (btn) setText(btn, translate('button', btn.textContent));
    if (gpuText) {
      var html = translate('gpu', gpuText.innerHTML);
      if (html !== gpuText.innerHTML) gpuText.innerHTML = html;
    }

    var launching = !!card && card.getAttribute('data-phase') === 'console';
    var step = launching ? 'start' : stepFor(phase ? phase.textContent : '');
    if (phase) setText(phase, translate('phase', phase.textContent));
    if (step && !crashed) {
      var at = STEPS.indexOf(step);
      var items = document.querySelectorAll('.steps li[data-step]');
      for (var i = 0; i < items.length; i++) {
        var index = STEPS.indexOf(items[i].getAttribute('data-step'));
        setAttr(items[i], 'data-state', index < at ? 'done' : index === at ? 'active' : 'todo');
      }
    }

    // Une fois le bouton cliqué, le lanceur ne dit plus rien jusqu'à l'affichage de Blender.
    if (launching && !crashed && status && status.textContent === MESSAGES['Ready to launch']) {
      setText(status, STARTING);
    }
    // Échec du lanceur lui-même : le journal dit pourquoi, on l'ouvre.
    var log = byId('startup-log');
    var output = byId('console-output');
    if (status && /^Échec du démarrage/.test(status.textContent) && log && output && output.childElementCount) {
      log.open = true;
    }
  }

  // Un thread de Blender a planté : rien ne viendra plus, on le dit et on propose de recharger.
  function showCrash() {
    var splash = byId('splash');
    if (!splash || splash.classList.contains('done')) return; // Blender tourne déjà
    setText(byId('splash-status'), 'Échec du démarrage : ' + CRASHED);
    setAttr(document.querySelector('.steps li[data-step="start"]'), 'data-state', 'error');
    var log = byId('startup-log');
    if (log) log.open = true;
    var btn = byId('start-btn');
    if (btn) {
      setText(btn, 'Recharger la page');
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
      attributeFilter: ['data-phase', 'hidden'],
    });
    syncInterface();
  }

  function probeGpu() {
    if (!navigator.gpu) {
      setCheck('check-webgpu', 'bad', 'WebGPU absent');
      return;
    }
    navigator.gpu
      .requestAdapter()
      .then(function (adapter) {
        if (!adapter) {
          setCheck('check-webgpu', 'bad', 'WebGPU absent');
          return;
        }
        var info = adapter.info || {};
        var desc = [info.vendor, info.architecture, info.device, info.description].filter(Boolean).join(' | ');
        // Même règle que le lanceur pour reconnaître un rendu logiciel.
        var software =
          adapter.isFallbackAdapter || /swiftshader|software|llvmpipe|lavapipe|basic|warp|microsoft basic/i.test(desc);
        if (software) setCheck('check-webgpu', 'warn', 'WebGPU logiciel');
        else setCheck('check-webgpu', 'ok', 'WebGPU');
      })
      .catch(function () {
        setCheck('check-webgpu', 'bad', 'WebGPU absent');
      });
  }

  // --- 5. Stockage ---------------------------------------------------------------
  var storageProbe = null;

  /** Resolves to null when the page may use its file storage, else to the reason why not. */
  function probeStorage() {
    if (!storageProbe) {
      if (!navigator.storage || typeof navigator.storage.getDirectory !== 'function') {
        storageProbe = Promise.resolve(
          'ce navigateur ne permet pas à la page d’enregistrer des fichiers, ce dont Blender a ' +
            'besoin. Utilisez un Chrome ou un Edge récent.',
        );
      } else {
        // L'appel même que fait Blender au démarrage (voir 5 en tête de fichier).
        storageProbe = navigator.storage.getDirectory().then(
          function () {
            return null;
          },
          function () {
            return (
              'ce navigateur refuse à la page l’espace de fichiers dont Blender a besoin. C’est le ' +
              'cas de la navigation privée sur iPhone et iPad : ouvrez la page dans un onglet normal.'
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
      btn.click();
      // Le lanceur définit window.Module de façon synchrone avant d'injecter blender.js.
      if (typeof window.Module === 'undefined') return;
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
      fail("il manque l'attribut data-app de web-bootstrap.js.");
      return;
    }
    whenDomReady(function () {
      setCheck('check-threads', 'ok', 'Multithread');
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
        'cette page doit être ouverte en HTTPS (ou sur http://localhost), dans un Chrome ou un Edge ' +
          "récent et hors navigation privée : Blender a besoin de l'isolation entre origines " +
          '(SharedArrayBuffer).',
        NO_THREADS,
      );
      return;
    }
    if (session('get', RELOAD_KEY)) {
      session('del', RELOAD_KEY);
      fail(
        "l'isolation entre origines n'a pas pu être activée, même après rechargement. Rechargez " +
          'la page normalement (sans Maj), ou servez le site avec les en-têtes COOP et COEP.',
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
          "le service worker d'isolation n'a pas pu être installé : " + (err && err.message ? err.message : err),
          NO_THREADS,
        );
      });
  }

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
      if (!card || !warning || !text || !btn) return proceed();
      text.textContent =
        "Blender a besoin d'un ordinateur. Sur un téléphone ou une tablette, il demande plus " +
        "de mémoire (environ 1,3 Go) que le navigateur n'en accorde à une page : l'onglet " +
        'risque de se fermer avant la fin du chargement, qui pèse aussi environ 60 Mo. ' +
        'Ouvrez plutôt cette page dans Chrome ou Edge sur un ordinateur.';
      warning.hidden = false;
      // Rien ne se charge : la carte ne montre ni étapes ni progression (voir launcher.css).
      card.setAttribute('data-notice', 'phone');
      setText(status, 'Appareil mobile détecté : rien n’a été téléchargé.');
      btn.textContent = 'Essayer quand même';
      btn.disabled = false;
      btn.onclick = function () {
        // Le lanceur posera son propre onclick quand Blender sera prêt : c'est ce que
        // le lancement automatique attend, il ne faut donc pas laisser celui-ci.
        btn.onclick = null;
        btn.textContent = 'Lancer Blender';
        btn.disabled = true;
        warning.hidden = true;
        card.removeAttribute('data-notice');
        setText(status, 'Préparation…');
        session('set', PHONE_OK_KEY, '1');
        proceed();
      };
    });
  }

  var onPhone = isPhoneOrTablet();
  whenDomReady(function () {
    watchInterface();
    probeGpu();
    probeStorage().then(function (problem) {
      if (problem) setCheck(NO_STORAGE[0], 'bad', NO_STORAGE[1]);
      else setCheck('check-storage', 'ok', 'Stockage');
    });
    if (onPhone) setCheck('check-device', 'warn', 'Téléphone ou tablette');
    else setCheck('check-device', 'ok', 'Ordinateur');
  });

  if (onPhone && !session('get', PHONE_OK_KEY)) {
    askOnPhone(isolateThenStart);
  } else {
    isolateThenStart();
  }
})(this);
