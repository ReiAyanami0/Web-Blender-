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

// --- Écran tactile : gestes traduits en souris pour Blender ----------------------

const { createTouchMouse } = load();
const at = (x, y, id = 0) => ({ id, x, y });
/** Short form of the mouse events a gesture produces, e.g. "move 10,10 | down 0 10,10". */
function brief(actions) {
  return actions
    .map((a) => {
      if (a.type === 'wheel') return `wheel ${a.deltaY > 0 ? '+' : '-'} ${a.x},${a.y}`;
      const name = a.type.replace('mouse', '');
      return name === 'move' ? `move ${a.x},${a.y}` : `${name} ${a.button} ${a.x},${a.y}`;
    })
    .join(' | ');
}

test('a tap is a left click where the finger was', () => {
  const touch = createTouchMouse();
  assert.equal(brief(touch.start([at(10, 20)])), '');
  assert.equal(brief(touch.end([])), 'move 10,20 | down 0 10,20 | up 0 10,20');
});

test('a finger that slides drags with the left button, from where it landed', () => {
  const touch = createTouchMouse();
  touch.start([at(10, 20)]);
  assert.equal(brief(touch.move([at(12, 21)])), '', 'a tiny slide is still a tap');
  assert.equal(brief(touch.move([at(30, 20)])), 'move 10,20 | down 0 10,20 | move 30,20');
  const drag = touch.move([at(40, 25)]);
  assert.equal(brief(drag), 'move 40,25');
  assert.equal(drag[0].buttons, 1);
  assert.equal(drag[0].movementX, 10);
  assert.equal(drag[0].movementY, 5);
  assert.equal(brief(touch.end([])), 'up 0 40,25');
});

test('a long press is a right click, and nothing more until the finger lifts', () => {
  const touch = createTouchMouse();
  touch.start([at(50, 60)]);
  assert.equal(brief(touch.longPress()), 'move 50,60 | down 2 50,60 | up 2 50,60');
  assert.equal(brief(touch.move([at(90, 60)])), '');
  assert.equal(brief(touch.end([])), '');
  assert.equal(brief(touch.longPress()), '', 'no finger down: no right click');
});

test('a long press after the finger moved does nothing', () => {
  const touch = createTouchMouse();
  touch.start([at(10, 10)]);
  touch.move([at(40, 10)]);
  assert.equal(brief(touch.longPress()), '');
});

test('two fingers that slide together turn the view with the middle button', () => {
  const touch = createTouchMouse();
  touch.start([at(100, 100, 1)]);
  assert.equal(brief(touch.start([at(100, 100, 1), at(200, 100, 2)])), '');
  assert.equal(
    brief(touch.move([at(100, 130, 1), at(200, 130, 2)])),
    'move 150,100 | down 1 150,100 | move 150,130',
  );
  const turn = touch.move([at(110, 140, 1), at(210, 140, 2)]);
  assert.equal(brief(turn), 'move 160,140');
  assert.equal(turn[0].buttons, 4);
  assert.equal(brief(touch.end([at(210, 140, 2)])), 'up 1 160,140');
  assert.equal(brief(touch.move([at(250, 140, 2)])), '', 'the finger left behind does nothing');
  assert.equal(brief(touch.end([])), '');
});

test('two fingers that spread or pinch zoom with the wheel', () => {
  const touch = createTouchMouse();
  touch.start([at(100, 100, 1), at(200, 100, 2)]);
  const spread = touch.move([at(60, 100, 1), at(240, 100, 2)]);
  assert.match(brief(spread), /^move 150,100( \| wheel - 150,100)+$/, 'spreading zooms in (wheel up), over the fingers');
  const pinch = touch.move([at(100, 100, 1), at(200, 100, 2)]);
  assert.match(brief(pinch), /^(wheel \+ 150,100( \| )?)+$/, 'pinching zooms out (wheel down)');
  assert.equal(brief(touch.end([])), '');
});

test('a two-finger tap is a right click between the fingers', () => {
  const touch = createTouchMouse();
  touch.start([at(100, 100, 1), at(140, 100, 2)]);
  assert.equal(brief(touch.end([at(140, 100, 2)])), 'move 120,100 | down 2 120,100 | up 2 120,100');
  assert.equal(brief(touch.end([])), '');
});

test('a second finger during a left drag is ignored', () => {
  const touch = createTouchMouse();
  touch.start([at(10, 10, 1)]);
  touch.move([at(50, 10, 1)]);
  assert.equal(brief(touch.start([at(50, 10, 1), at(90, 90, 2)])), '');
  assert.equal(brief(touch.move([at(60, 10, 1), at(90, 90, 2)])), 'move 60,10');
  assert.equal(brief(touch.end([at(90, 90, 2)])), 'up 0 60,10');
  assert.equal(brief(touch.end([])), '');
});

test('a cancelled touch releases the button it held', () => {
  const touch = createTouchMouse();
  touch.start([at(10, 10)]);
  touch.move([at(50, 10)]);
  assert.equal(brief(touch.cancel()), 'up 0 50,10');
  assert.equal(brief(touch.cancel()), '');
  touch.start([at(5, 5)]);
  assert.equal(brief(touch.end([])), 'move 5,5 | down 0 5,5 | up 0 5,5', 'the next tap works');
});

// --- Onglet fermé par le navigateur (mémoire) : on le dit à la visite suivante ----

const { closedDuring } = load();

test('a tab closed during a launch step is explained at the next visit', () => {
  assert.equal(
    closedDuring('decompress'),
    'Au dernier essai, la page s’est fermée pendant la décompression : l’appareil a sans doute manqué de mémoire.',
  );
  assert.match(closedDuring('download'), /pendant le téléchargement/);
  assert.match(closedDuring('start'), /pendant le démarrage de Blender/);
  assert.match(closedDuring('running'), /pendant que Blender tournait/);
  assert.equal(closedDuring(null), null);
  assert.equal(closedDuring('something else'), null);
});

const { pace: paceIn } = load();
// Arrays made in the script's own context: copy them before comparing.
const pace = (...args) => [...paceIn(...args)];

test('a press and a release reach Blender apart, or it misses the click', () => {
  const tap = [{ type: 'mousemove' }, { type: 'mousedown' }, { type: 'mouseup' }];
  assert.deepEqual(pace(tap, null, 1000, 80), [1000, 1080, 1160]);
  assert.deepEqual(pace(tap, 500, 1000, 80), [1000, 1080, 1160], 'the last event was long ago');
});

test('moves and wheel turns go at once, but never ahead of a pending press', () => {
  const moves = [{ type: 'mousemove' }, { type: 'wheel' }, { type: 'mousemove' }];
  assert.deepEqual(pace(moves, null, 1000, 80), [1000, 1000, 1000]);
  assert.deepEqual(pace(moves, 1080, 1010, 80), [1080, 1080, 1080], 'after the press still to come');
  assert.deepEqual(pace([{ type: 'mouseup' }], 1000, 1010, 80), [1080]);
});

// --- Téléphones : Blender démarré avec moins de threads ---------------------------

const { launchOptions } = load();

test('on a phone, Blender starts with fewer threads, prepared in advance', () => {
  const phone = launchOptions(true);
  assert.deepEqual([...phone.args], ['--threads', '2']);
  assert.equal(phone.pool, 6);
});

test('on a computer, Blender starts as it always did', () => {
  assert.equal(launchOptions(false), null);
});
