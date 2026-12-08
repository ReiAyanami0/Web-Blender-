import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', 'web', 'web-bootstrap.js');

/** Runs web-bootstrap.js with no DOM: it only publishes its pure helpers. */
function load() {
  const context = {};
  vm.runInNewContext(readFileSync(SCRIPT, 'utf8'), context);
  return context.WebBlender;
}

const { translate, stepFor, isFatalLog } = load();

test('download progress is shown in French, sizes included', () => {
  assert.equal(
    translate('status', 'Downloading Blender · 12.5 MB / 56 MB'),
    'Téléchargement de Blender : 12,5 Mo sur 56 Mo',
  );
  assert.equal(translate('status', 'Downloading Blender · 980 KB / 1.2 GB'), 'Téléchargement de Blender : 980 Ko sur 1,2 Go');
  assert.equal(translate('status', 'Downloading Blender'), 'Téléchargement de Blender');
});

test('the other launcher messages are shown in French', () => {
  assert.equal(translate('status', 'Decompressing assets'), 'Décompression des ressources');
  assert.equal(translate('status', 'Decompressing Blender'), 'Décompression de Blender');
  assert.equal(translate('status', 'Ready to launch'), 'Prêt à démarrer');
  assert.equal(translate('status', 'Failed to start: boom'), 'Échec du démarrage : boom');
  assert.equal(translate('phase', 'Downloading'), 'Téléchargement');
  assert.equal(translate('phase', 'Decompressing'), 'Décompression');
  assert.equal(translate('phase', 'Ready'), 'Prêt');
  assert.equal(translate('button', 'Starting…'), 'Démarrage…');
  assert.equal(translate('button', 'Launch Blender'), 'Lancer Blender');
});

test('the software-rendering warning is translated and keeps the adapter and flags', () => {
  const fr = translate(
    'gpu',
    'WebGPU is running on a <b>software renderer</b> (<code>google | swiftshader</code>) — Blender will be ' +
      '<b>extremely slow</b>. For real performance, enable hardware GPU acceleration (Chrome: ' +
      '<code>--enable-unsafe-webgpu --enable-features=Vulkan --ignore-gpu-blocklist</code>).',
  );
  assert.match(fr, /rendu logiciel/);
  assert.match(fr, /extrêmement lent/);
  assert.match(fr, /<code>google \| swiftshader<\/code>/);
  assert.match(fr, /<code>--enable-unsafe-webgpu --enable-features=Vulkan --ignore-gpu-blocklist<\/code>/);
});

test('the blocking WebGPU errors are translated', () => {
  assert.match(
    translate(
      'gpu',
      'This browser has no <b>WebGPU</b> support, so Blender cannot start. Use a recent Chromium-based browser ' +
        '(Chrome/Edge 113+) with hardware acceleration enabled.',
    ),
    /ne prend pas en charge <b>WebGPU<\/b>/,
  );
  assert.match(
    translate(
      'gpu',
      'No <b>WebGPU adapter</b> is available, so Blender cannot start. Enable hardware acceleration / GPU ' +
        'access in your browser and reload.',
    ),
    /adaptateur WebGPU/,
  );
  assert.equal(
    translate('gpu', 'WebGPU probe failed (oops). Blender cannot start.'),
    'Le test de WebGPU a échoué (oops). Blender ne peut pas démarrer.',
  );
});

test('an unknown or already French text is left as it is', () => {
  assert.equal(translate('status', 'Something new · 1 MB / 2 MB'), 'Something new · 1 MB / 2 MB');
  assert.equal(translate('status', 'Prêt à démarrer'), 'Prêt à démarrer');
  assert.equal(translate('gpu', 'Unknown <b>warning</b>'), 'Unknown <b>warning</b>');
  assert.equal(translate('phase', ''), '');
});

test('the launch step follows the launcher phase, in English or French', () => {
  assert.equal(stepFor('Downloading'), 'download');
  assert.equal(stepFor('Téléchargement'), 'download');
  assert.equal(stepFor('Decompressing'), 'decompress');
  assert.equal(stepFor('Ready'), 'start');
  assert.equal(stepFor('Préparation'), null);
});

test('a thread of Blender that fails while starting is a fatal log line', () => {
  assert.equal(
    isFatalLog(
      '[log] [err] Pthread 0x050be6a8 sent an error! https://reiayanami0.github.io/Web-Blender-/blender.js:457: ' +
        'UnknownError: The operation failed for an unknown transient reason (e.g. out of memory).',
    ),
    true,
  );
  assert.equal(isFatalLog('[log] [err] worker sent an error! blender.js:12: boom'), true);
  assert.equal(isFatalLog('[log] loading Blender…'), false);
  assert.equal(isFatalLog('[log] [err] unexpected error: NotFoundError'), false);
});
