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

function _emwgpuDelete(ptr) {
  ptr >>>= 0;
  delete WebGPU.Internals.jsObjects[ptr];
}

var _wgpuDeviceCreateBindGroup = function(devicePtr, descriptor) {
  var device = WebGPU.getJsObject(devicePtr);
  var ptr = _emwgpuCreateBindGroup(0);
  WebGPU.Internals.jsObjectInsert(ptr, device.createBindGroup(desc));
  return ptr;
};

var _wgpuQueueSubmit = function(queuePtr, commandCount, commands) {
  var queue = WebGPU.getJsObject(queuePtr);
  queue.submit(cmds);
};

function _wgpuSurfaceGetCurrentTexture(surfacePtr, surfaceTexturePtr) {
  var context = WebGPU.getJsObject(surfacePtr);
  try {
    var texturePtr = _emwgpuCreateTexture(0);
    WebGPU.Internals.jsObjectInsert(texturePtr, context.getCurrentTexture());
  } catch (ex) {}
}

function _wgpuTextureCreateView(texturePtr, descriptor) {
  var texture = WebGPU.getJsObject(texturePtr);
  var ptr = _emwgpuCreateTextureView(0);
  WebGPU.Internals.jsObjectInsert(ptr, texture.createView(desc));
  return ptr;
}

function _wgpuCommandEncoderFinish(encoderPtr, descriptor) {
  var commandEncoder = WebGPU.getJsObject(encoderPtr);
  var ptr = _emwgpuCreateCommandBuffer(0);
  WebGPU.Internals.jsObjectInsert(ptr, commandEncoder.finish());
  return ptr;
}

function _wgpuDeviceCreateCommandEncoder(devicePtr, descriptor) {
  var device = WebGPU.getJsObject(devicePtr);
  var ptr = _emwgpuCreateCommandEncoder(0);
  WebGPU.Internals.jsObjectInsert(ptr, device.createCommandEncoder(desc));
  return ptr;
}
