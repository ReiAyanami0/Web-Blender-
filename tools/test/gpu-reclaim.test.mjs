import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', 'web', 'gpu-reclaim.js');

/** Runs gpu-reclaim.js as the glue does: a plain script that declares one function. */
function reclaimer() {
  const context = {};
  vm.runInNewContext(readFileSync(SCRIPT, 'utf8') + '\nthis.make = webBlenderGpuReclaimer;', context);
  return context.make((o) => o.kind === 'buffer' || o.kind === 'texture');
}

/** A WebGPU object as the glue sees it: destroy() is counted. */
function gpu(kind) {
  return { kind, mapState: 'unmapped', destroyed: 0, destroy() { this.destroyed++; } };
}

function submits(gpuReclaimer, n) {
  for (let i = 0; i < n; i++) gpuReclaimer.submitted([]);
}

test('a buffer or texture Blender lets go of is destroyed at the next submit', () => {
  const r = reclaimer();
  const buffer = gpu('buffer');
  const texture = gpu('texture');
  r.release(buffer);
  r.release(texture);
  assert.equal(buffer.destroyed + texture.destroyed, 0);
  r.submitted([]);
  assert.equal(buffer.destroyed, 1);
  assert.equal(texture.destroyed, 1);
  submits(r, 3);
  assert.equal(buffer.destroyed + texture.destroyed, 2, 'destroyed once');
});

test('it waits until the commands being recorded when Blender let go of it are submitted', () => {
  const r = reclaimer();
  const before = gpu('encoder');
  const commands = gpu('commands');
  const other = gpu('commands');
  const after = gpu('encoder');
  const buffer = gpu('buffer');
  r.encoder(before);
  r.release(buffer);
  r.encoder(after); // opened later: it cannot use the buffer
  r.finished(before, commands);
  r.release(before); // its commands are still to be submitted
  submits(r, 30);
  r.submitted([other]);
  assert.equal(buffer.destroyed, 0);
  r.submitted([commands]);
  assert.equal(buffer.destroyed, 1, 'even though the later encoder is still open');
});

test('commands dropped without being submitted hold nothing back', () => {
  const r = reclaimer();
  const encoder = gpu('encoder');
  const buffer = gpu('buffer');
  r.encoder(encoder);
  r.release(buffer);
  r.release(encoder); // never finished
  r.submitted([]);
  assert.equal(buffer.destroyed, 1);

  const second = gpu('encoder');
  const commands = gpu('commands');
  const texture = gpu('texture');
  r.encoder(second);
  r.finished(second, commands);
  r.release(texture);
  r.release(second);
  r.submitted([]);
  assert.equal(texture.destroyed, 0, 'the commands may still be submitted');
  r.release(commands);
  r.submitted([]);
  assert.equal(texture.destroyed, 1);
});

test('other objects are left to the garbage collector', () => {
  const r = reclaimer();
  const sampler = gpu('sampler');
  r.release(sampler);
  r.release(undefined);
  submits(r, 3);
  assert.equal(sampler.destroyed, 0);
});

test('a texture waits until no view of it is left', () => {
  const r = reclaimer();
  const texture = gpu('texture');
  const view = gpu('view');
  r.view(view, texture);
  r.release(texture);
  submits(r, 3);
  assert.equal(texture.destroyed, 0);
  r.release(view);
  r.submitted([]);
  assert.equal(texture.destroyed, 1);
});

test('the buffers and textures of a bind group wait until the bind group is let go of', () => {
  const r = reclaimer();
  const buffer = gpu('buffer');
  const texture = gpu('texture');
  const view = gpu('view');
  const group = gpu('group');
  r.view(view, texture);
  r.hold(group, [buffer, view, gpu('sampler'), buffer]);
  r.release(buffer);
  r.release(view);
  r.release(texture);
  submits(r, 3);
  assert.equal(buffer.destroyed + texture.destroyed, 0);
  r.release(group);
  r.submitted([]);
  assert.equal(buffer.destroyed, 1);
  assert.equal(texture.destroyed, 1);
});

test('a buffer that is still held is not destroyed when its holder goes first', () => {
  const r = reclaimer();
  const buffer = gpu('buffer');
  const group = gpu('group');
  r.hold(group, [buffer]);
  r.release(group);
  submits(r, 3);
  assert.equal(buffer.destroyed, 0, 'Blender still has it');
  r.release(buffer);
  r.submitted([]);
  assert.equal(buffer.destroyed, 1);
});

test('a buffer being mapped is destroyed once the mapping is over', () => {
  const r = reclaimer();
  const buffer = gpu('buffer');
  buffer.mapState = 'pending';
  r.release(buffer);
  submits(r, 3);
  assert.equal(buffer.destroyed, 0);
  buffer.mapState = 'mapped';
  r.submitted([]);
  assert.equal(buffer.destroyed, 1);
});

test('the texture of the canvas is never destroyed', () => {
  const r = reclaimer();
  const current = gpu('texture');
  r.keep(current);
  r.release(current);
  submits(r, 3);
  assert.equal(current.destroyed, 0);
});

test('an object whose destroy() throws does not stop the others', () => {
  const r = reclaimer();
  const broken = gpu('buffer');
  broken.destroy = () => { throw new Error('lost device'); };
  const buffer = gpu('buffer');
  r.release(broken);
  r.release(buffer);
  r.submitted([]);
  assert.equal(buffer.destroyed, 1);
});
