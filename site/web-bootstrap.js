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
 *    Blender, on clique sur « Launch Blender » à la place de l'utilisateur, puis on
 *    donne le focus au canvas pour que les raccourcis clavier marchent tout de suite.
 *    Exception : si WebGPU tourne en rendu logiciel, la case d'avertissement reste à
 *    cocher par l'utilisateur (Blender sera très lent, c'est à lui de choisir).
 */
(function () {
  'use strict';

  var script = document.currentScript;
  var APP_ENTRY = script && script.getAttribute('data-app');
  var RELOAD_KEY = 'web-blender:coi-reload';

  function session(op, value) {
    try {
      if (op === 'get') return sessionStorage.getItem(RELOAD_KEY);
      if (op === 'set') sessionStorage.setItem(RELOAD_KEY, value);
      if (op === 'del') sessionStorage.removeItem(RELOAD_KEY);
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

  function fail(message) {
    console.error('[web-blender] ' + message);
    whenDomReady(function () {
      var status = document.getElementById('splash-status');
      if (status) status.textContent = 'Failed to start: ' + message;
      var phase = document.getElementById('progress-phase');
      if (phase) phase.textContent = 'Error';
      var btn = document.getElementById('start-btn');
      if (btn) btn.disabled = true;
    });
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
      var canvas = document.getElementById('canvas');
      if (canvas) canvas.focus();
    }

    function tryLaunch() {
      if (launched) return;
      var btn = document.getElementById('start-btn');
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
    session('del');
    if (!APP_ENTRY) {
      fail('web-bootstrap.js is missing its data-app attribute.');
      return;
    }
    whenDomReady(function () {
      var mod = document.createElement('script');
      mod.type = 'module';
      mod.crossOrigin = 'anonymous';
      mod.src = APP_ENTRY;
      document.head.appendChild(mod);
      autoLaunch();
    });
  }

  // --- 1. Isolation cross-origin --------------------------------------------------
  if (self.crossOriginIsolated) {
    startApp();
    return;
  }
  if (!window.isSecureContext || !('serviceWorker' in navigator)) {
    fail(
      'this page needs cross-origin isolation (SharedArrayBuffer). Open it over HTTPS ' +
        '(or http://localhost) in a recent Chrome or Edge, outside private browsing.',
    );
    return;
  }
  if (session('get')) {
    session('del');
    fail(
      'cross-origin isolation could not be enabled even after reloading. ' +
        'Try a normal reload (not Shift+Reload), or serve the site with the COOP/COEP headers.',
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
      session('set', '1');
      location.reload();
    })
    .catch(function (err) {
      fail('could not install the isolation service worker: ' + (err && err.message ? err.message : err));
    });
})();
