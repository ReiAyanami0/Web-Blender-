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
 *
 * 0. Téléphones et tablettes. Blender occupe environ 1,3 Go de mémoire : sur iPhone et
 *    iPad (tous les navigateurs y utilisent le moteur de Safari) l'onglet est fermé
 *    avant la fin du chargement. Avant tout téléchargement, on l'explique et on propose
 *    « Essayer quand même » ; le choix est retenu pour la session.
 */
(function () {
  'use strict';

  var script = document.currentScript;
  var APP_ENTRY = script && script.getAttribute('data-app');
  var RELOAD_KEY = 'web-blender:coi-reload';
  var PHONE_OK_KEY = 'web-blender:phone-ok';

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
    session('del', RELOAD_KEY);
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
  function isolateThenStart() {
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
    if (session('get', RELOAD_KEY)) {
      session('del', RELOAD_KEY);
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
        session('set', RELOAD_KEY, '1');
        location.reload();
      })
      .catch(function (err) {
        fail('could not install the isolation service worker: ' + (err && err.message ? err.message : err));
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
      var card = document.getElementById('stage-card');
      var warning = document.getElementById('gpu-warning');
      var text = document.getElementById('gpu-warning-text');
      var btn = document.getElementById('start-btn');
      var status = document.getElementById('splash-status');
      if (!card || !warning || !text || !btn) return proceed();
      text.textContent =
        "Blender a besoin d'un ordinateur. Sur un téléphone ou une tablette, il demande plus " +
        "de mémoire (environ 1,3 Go) que le navigateur n'en accorde à une page : l'onglet " +
        "risque de se fermer avant la fin du chargement, qui pèse aussi environ 60 Mo. " +
        'Ouvrez plutôt cette page dans Chrome ou Edge sur un ordinateur.';
      warning.hidden = false;
      if (status) status.textContent = 'Appareil mobile détecté : rien n’a été téléchargé.';
      card.setAttribute('data-phase', 'ready');
      btn.textContent = 'Essayer quand même';
      btn.disabled = false;
      btn.onclick = function () {
        // Le lanceur posera son propre onclick quand Blender sera prêt : c'est ce que
        // le lancement automatique attend, il ne faut donc pas laisser celui-ci.
        btn.onclick = null;
        btn.textContent = 'Launch Blender';
        warning.hidden = true;
        card.setAttribute('data-phase', 'loading');
        if (status) status.textContent = 'Preparing Blender…';
        session('set', PHONE_OK_KEY, '1');
        proceed();
      };
    });
  }

  if (isPhoneOrTablet() && !session('get', PHONE_OK_KEY)) {
    askOnPhone(isolateThenStart);
  } else {
    isolateThenStart();
  }
})();
