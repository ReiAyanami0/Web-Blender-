/* Extrait du code de liaison Emscripten d'origine (blender.js) que web-patch.mjs modifie. */
var Module = typeof Module != "undefined" ? Module : {};
var PThread = {
  initMainThread() {
    var pthreadPoolSize = 32;
    // Start loading up the Worker pool, if requested.
    while (pthreadPoolSize--) {
      PThread.allocateUnusedWorker();
    }
  },
};
