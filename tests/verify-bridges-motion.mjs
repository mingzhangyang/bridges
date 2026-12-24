import test from 'node:test';
import assert from 'node:assert/strict';
import { motionController } from '../src/render/motion.js';
test('cancelling a morph owns cleanup of the stage lock across every caller', () => {
  const original = globalThis.cancelAnimationFrame;
  globalThis.cancelAnimationFrame = () => {};
  const classes = new Set(),
    stage = {
      classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c) },
      querySelector: () => ({ classList: { toggle() {} } }),
    };
  try {
    const motion = motionController(
      () => {},
      () => false,
    );
    motion.morph(stage, 'graph');
    assert.equal(classes.has('morphing'), true);
    assert.equal(motion.busy, true);
    motion.cancel();
    assert.equal(classes.has('morphing'), false);
    assert.equal(motion.busy, false);
  } finally {
    globalThis.cancelAnimationFrame = original;
  }
});
test('Completion animations are finite, cancellable and absent with reduced motion', () => {
  const original = globalThis.cancelAnimationFrame;
  globalThis.cancelAnimationFrame = () => {};
  const animations = [];
  const stage = {
    querySelector: () => ({
      animate: (frames, options) => {
        const animation = {
          frames,
          options,
          cancelled: false,
          cancel() {
            this.cancelled = true;
          },
        };
        animations.push(animation);
        return animation;
      },
    }),
  };
  try {
    const reduced = motionController(
      () => {},
      () => true,
    );
    reduced.celebrate(stage);
    assert.equal(animations.length, 0);
    const motion = motionController(
      () => {},
      () => false,
    );
    motion.celebrate(stage);
    assert.equal(animations.length, 2);
    assert.ok(animations.every((a) => a.options.duration <= 1500));
    motion.cancel();
    assert.ok(animations.every((a) => a.cancelled));
    assert.equal(motion.busy, false);
  } finally {
    globalThis.cancelAnimationFrame = original;
  }
});
test('The light follows the messenger from either end, and cancelling leaves the bridge fully lit', () => {
  const saved = ['requestAnimationFrame', 'cancelAnimationFrame'].map((k) => [k, globalThis[k]]);
  let frame = null;
  globalThis.requestAnimationFrame = (callback) => {
    frame = callback;
    return 1;
  };
  globalThis.cancelAnimationFrame = () => {
    frame = null;
  };
  const element = () => {
    const attributes = {},
      styles = {};
    return {
      attributes,
      styles,
      setAttribute: (k, v) => (attributes[k] = v),
      removeAttribute: (k) => delete attributes[k],
      style: { setProperty: (k, v) => (styles[k] = v), removeProperty: (k) => delete styles[k] },
    };
  };
  const A = { x: 0, y: 0 },
    B = { x: 100, y: 0 },
    curve = { a: A, b: B, point: (t) => ({ x: 100 * t, y: 0 }) };
  try {
    for (const [from, to, dashes, firstLamps] of [
      [A, B, (t) => `${t} 1`, [1, 0, 0]],
      [B, A, (t) => `0 ${1 - t} ${t} 1`, [0, 0, 1]],
    ]) {
      const lit = element(),
        halo = element(),
        lamps = [element(), element(), element()],
        messenger = element(),
        bridge = {
          querySelector: (s) => (s === '.bridge-halo' ? halo : lit),
          querySelectorAll: () => lamps,
        },
        motion = motionController(
          () => {},
          () => false,
        );
      motion.walk(messenger, curve, from, to, bridge);
      assert.equal(messenger.attributes.transform, `translate(${from.x},${from.y})`);
      assert.equal(lit.attributes['stroke-dasharray'], dashes(0));
      frame(performance.now() - 20);
      assert.equal(lit.attributes['stroke-dasharray'], dashes(0), 'an early frame stays unlit');
      frame(performance.now() + 330 * 0.3);
      const position = Number(messenger.attributes.transform.match(/translate\(([^,]+)/)[1]),
        walked = Math.abs(position - from.x) / 100,
        drawn = lit.attributes['stroke-dasharray'].split(' ').map(Number);
      assert.ok(walked > 0.25 && walked < 0.4, `about a third of the way: ${walked}`);
      // The lit length is exactly the walked length, measured from the end it left.
      assert.ok(Math.abs((from === A ? drawn[0] : drawn[2]) - walked) < 1e-9);
      assert.deepEqual(
        lamps.map((l) => l.attributes.opacity),
        firstLamps,
      );
      motion.cancel();
      assert.equal(messenger.attributes.transform, `translate(${to.x},${to.y})`);
      assert.deepEqual([lit.attributes, halo.styles], [{}, {}]);
      assert.ok(lamps.every((l) => !('opacity' in l.attributes)));
    }
  } finally {
    for (const [k, value] of saved) globalThis[k] = value;
  }
});
