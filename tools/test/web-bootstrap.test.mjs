import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { spawnSync } from 'node:child_process';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', 'web', 'web-bootstrap.js');

/** Runs web-bootstrap.js with no DOM: it only publishes its pure helpers. */
function load() {
  const context = {};
  vm.runInNewContext(readFileSync(SCRIPT, 'utf8'), context);
  return context.WebBlender;
}

const { stepFor, isFatalLog } = load();

test('the launch step follows the launcher phase', () => {
  assert.equal(stepFor('Downloading'), 'download');
  assert.equal(stepFor('Decompressing'), 'decompress');
  assert.equal(stepFor('Ready'), 'start');
  assert.equal(stepFor('Preparing'), null);
  assert.equal(stepFor('Error'), null);
});

test('the launcher messages are shown as the launcher writes them, in English', () => {
  assert.equal(load().translate, undefined);
});

test('nothing the script writes on the page is in French', () => {
  // Comments stay in French; only the code is checked.
  const code = readFileSync(SCRIPT, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|\s)\/\/ .*$/gm, '');
  assert.doesNotMatch(code, /[àâçéèêëîïôûùœÀÂÇÉÈÊ’«»]/);
  for (const word of ['Lancer', 'Recharger', 'Stockage', 'Ordinateur', 'Téléphone', 'Échec', 'Préparation']) {
    assert.ok(!code.includes(word), word);
  }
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
    'Last time, the page was closed during decompression: the device probably ran out of memory.',
  );
  assert.match(closedDuring('download'), /closed during the download:/);
  assert.match(closedDuring('start'), /closed while Blender was starting:/);
  assert.match(closedDuring('running'), /closed while Blender was running:/);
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
  assert.deepEqual([...phone.args].slice(0, 2), ['--threads', '2']);
  assert.equal(phone.pool, 6);
});

test('on a phone, a file saved in Material Preview or Rendered opens in Solid view', () => {
  // EEVEE alone asks for more than 1 GB of graphics memory: the page would be closed.
  const args = [...launchOptions(true).args];
  const py = args[args.indexOf('--python-expr') + 1];
  assert.ok(args.includes('--python-expr'));
  assert.match(py, /bpy\.app\.handlers\.load_post\.append\(/);
  assert.match(py, /@persistent/);
  assert.match(py, /\{'MATERIAL', 'RENDERED'\}/);
  assert.match(py, /\.shading\.type = 'SOLID'/);
  assert.match(py, /bpy\.data\.screens/, 'every workspace, the Shading one included');
});

test('on a computer, Blender starts as it always did', () => {
  assert.equal(launchOptions(false), null);
  assert.equal(launchOptions(false, false), null);
});

// --- WebGPU sans les formats de texture d'EEVEE ------------------------------------

const { lacksEeveeFormats } = load();

test('a WebGPU without the texture formats of tiers 1 and 2 cannot run EEVEE', () => {
  // EEVEE writes rg16unorm, rg11b10ufloat... (tier 1) and reads and writes rgba16float
  // (tier 2) in its shaders: without them, Material Preview froze the whole page.
  const both = new Set(['float32-filterable', 'texture-formats-tier1', 'texture-formats-tier2']);
  assert.equal(lacksEeveeFormats(both), false);
  assert.equal(lacksEeveeFormats(new Set(['texture-formats-tier1'])), true);
  assert.equal(lacksEeveeFormats(new Set(['float32-filterable'])), true, 'software WebGPU');
});

const limitedScript = (options) => {
  const args = [...options.args];
  return args[args.lastIndexOf('--python-expr') + 1];
};

test('where EEVEE cannot run, Blender starts with Workbench and leaves Material Preview', () => {
  const options = launchOptions(false, true);
  assert.equal(options.pool, undefined, 'the worker pool stays as Blender sets it');
  assert.deepEqual([...options.args].slice(0, 1), ['--python-expr']);
  const py = limitedScript(options);
  assert.match(py, /for scene in bpy\.data\.scenes:/);
  assert.match(py, /scene\.render\.engine = 'BLENDER_WORKBENCH'/);
  assert.match(py, /space\.shading\.type == 'MATERIAL'/);
  assert.match(py, /bpy\.data\.screens/, 'every workspace, the Shading one included');
  assert.match(py, /@persistent/);
  assert.match(py, /bpy\.app\.handlers\.load_post\.append\(/, 'and in every file opened');
});

test('where EEVEE cannot run, choosing it by hand is turned back, and the reason shown', () => {
  const py = limitedScript(launchOptions(false, true));
  assert.match(py, /\(bpy\.types\.RenderSettings, 'engine'\)/);
  assert.match(py, /\(bpy\.types\.View3DShading, 'type'\)/);
  assert.match(py, /bpy\.msgbus\.subscribe_rna\(/);
  assert.match(py, /popup_menu\(/);
  assert.match(py, /Chrome or Edge 142/);
});

test('on a phone where EEVEE cannot run, Blender gets both', () => {
  const options = launchOptions(true, true);
  const args = [...options.args];
  assert.deepEqual(args.slice(0, 3), ['--threads', '2', '--python-expr']);
  assert.equal(args.filter((a) => a === '--python-expr').length, 2);
  assert.equal(options.pool, 6);
});

const python = spawnSync('python3', ['--version']).status === 0;

test('the Python that Blender runs at start compiles', { skip: !python && 'no python3' }, () => {
  for (const [phone, limited] of [[true, false], [false, true], [true, true]]) {
    const args = [...launchOptions(phone, limited).args];
    args.forEach((arg, i) => {
      if (args[i - 1] !== '--python-expr') return;
      const check = spawnSync('python3', ['-c', 'import sys; compile(sys.stdin.read(), "expr", "exec")'], { input: arg });
      assert.equal(check.status, 0, check.stderr.toString());
    });
  }
});

// --- Fichiers choisis sur l'appareil (pas de sélecteur de dossier) ------------------

const { pickedFolder, blendToOpen, pickedMount } = load();
/** A picked file as the page gets it (File): a name, a size and its bytes. */
const picked = (name, text) => ({ name, size: text.length, arrayBuffer: async () => new TextEncoder().encode(text).buffer });

test('picked files become a folder that Blender can list and read', async () => {
  const folder = pickedFolder([picked('scene.blend', 'BLENDER'), picked('wood.png', 'PNG')]);
  assert.deepEqual({ ...folder.stat('') }, { size: 0, isDir: true });
  assert.deepEqual({ ...folder.stat('/scene.blend') }, { size: 7, isDir: false });
  assert.equal(folder.stat('missing.blend'), null);
  assert.deepEqual([...folder.readdir('')], ['scene.blend', 'wood.png']);
  assert.deepEqual([...folder.readdir('/')], ['scene.blend', 'wood.png']);
  assert.throws(() => folder.readdir('scene.blend'));
  assert.equal(new TextDecoder().decode(await folder.readFile('wood.png')), 'PNG');
  await assert.rejects(folder.readFile('missing.png'));
});

test('of two picked files with the same name, the last one counts', async () => {
  const folder = pickedFolder([picked('a.blend', 'old'), picked('a.blend', 'newer')]);
  assert.deepEqual([...folder.readdir('')], ['a.blend']);
  assert.equal(new TextDecoder().decode(await folder.readFile('a.blend')), 'newer');
});

test('File → Open selects the first .blend picked, not a backup or an image', () => {
  assert.equal(blendToOpen(['wood.png', 'old.blend1', 'Scene.BLEND', 'b.blend']), 'Scene.BLEND');
  assert.equal(blendToOpen(['model.obj']), null);
  assert.equal(blendToOpen([]), null);
});

test('each pick of files gets a folder of its own', () => {
  assert.equal(pickedMount(1), '/mnt/Picked files');
  assert.equal(pickedMount(2), '/mnt/Picked files 2');
});

// --- Application iPhone et iPad : rien à télécharger -------------------------------
const { phoneNotice } = load();

test('on a phone, the notice speaks of the download on the web, not in the app', () => {
  const web = phoneNotice(false);
  assert.match(web.text, /about 60 MB to download/);
  assert.match(web.text, /the tab may close/);
  assert.equal(web.status, 'Mobile device: nothing has been downloaded yet.');

  const app = phoneNotice(true);
  assert.doesNotMatch(app.text, /download|\btab\b/i);
  assert.match(app.text, /the app may close/);
  assert.match(app.text, /easier to use in landscape/);
  assert.equal(app.status, 'Blender has not started yet.');
});
