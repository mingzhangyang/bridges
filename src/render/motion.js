// Every step redraws the scene, which would restart each idle loop (sails, ripples of light,
// the messenger's breath) from zero. Tying them to the page clock keeps them turning.
export function keepLoopsTurning(stage) {
  for (const animation of stage.getAnimations?.({ subtree: true }) ?? [])
    if (animation.effect?.getTiming().iterations === Infinity) animation.startTime = 0;
}
// Light a crossed bridge as far as the messenger has walked it: t runs from 0 to 1 in the
// direction of travel. Without t the bridge returns to its fully lit resting state.
function lightBridge(bridge, reverse, t = null) {
  if (!bridge) return;
  const lit = bridge.querySelector('.bridge-deck.lit'),
    halo = bridge.querySelector('.bridge-halo'),
    lamps = [...bridge.querySelectorAll('.lamps circle')];
  if (t === null) {
    lit?.removeAttribute('stroke-dasharray');
    halo?.style.removeProperty('opacity');
    for (const lamp of lamps) lamp.removeAttribute('opacity');
    return;
  }
  lit?.setAttribute('stroke-dasharray', reverse ? `0 ${1 - t} ${t} 1` : `${t} 1`);
  halo?.style.setProperty('opacity', String(0.4 * t));
  lamps.forEach((lamp, i) => {
    const reached = (i + 1) / (lamps.length + 1);
    lamp.setAttribute('opacity', t >= (reverse ? 1 - reached : reached) ? 1 : 0);
  });
}
export function motionController(
  onEnd,
  reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches,
) {
  let frame = 0,
    timer = 0,
    token = 0,
    moving = false,
    buffer = null,
    morphStage = null,
    walking = null;
  const celebrations = new Set();
  const place = (element, p) => element?.setAttribute('transform', `translate(${p.x},${p.y})`);
  const finish = () => {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    morphStage?.classList.remove('morphing');
    morphStage = null;
    walking = null;
    moving = false;
  };
  return {
    get busy() {
      return moving;
    },
    enqueue(id) {
      buffer = id;
    },
    cancel() {
      token++;
      buffer = null;
      for (const animation of celebrations) animation.cancel();
      celebrations.clear();
      // The move is already committed; never leave the messenger, or the light, mid-bridge.
      if (walking) {
        place(walking.element, walking.to);
        lightBridge(walking.bridge);
      }
      finish();
    },
    morph(stage, view) {
      this.cancel();
      morphStage = stage;
      stage.classList.add('morphing');
      moving = true;
      const mine = ++token;
      timer = setTimeout(
        () => {
          if (mine !== token) return;
          finish();
          onEnd(null);
        },
        reduced() ? 0 : 460,
      );
      stage.querySelector('svg')?.classList.toggle('graph-view', view === 'graph');
    },
    // A bridge that cannot be crossed now shivers in place, where the player is looking.
    refuse(bridge) {
      if (reduced() || !bridge?.animate) return;
      const animation = bridge.animate(
        [0, -4, 4, -2, 2, 0].map((x) => ({ transform: `translateX(${x}px)` })),
        { duration: 260, easing: 'ease-out' },
      );
      celebrations.add(animation);
      animation.onfinish = () => celebrations.delete(animation);
    },
    // The camera eases back and the light runs once more along the whole route, in order.
    celebrate(stage, route = []) {
      if (reduced()) return;
      route.forEach((id, i) => {
        const animation = stage
          .querySelector(`[data-bridge="${id}"] .bridge-halo`)
          ?.animate([{ opacity: 0.4 }, { opacity: 1 }, { opacity: 0.4 }], {
            duration: 420,
            delay: 330 + (i * 700) / route.length,
            easing: 'ease-out',
          });
        if (!animation) return;
        celebrations.add(animation);
        animation.onfinish = () => celebrations.delete(animation);
      });
      for (const [selector, frames] of [
        ['.city-world', [{ transform: 'scale(1)' }, { transform: 'scale(.97)' }]],
        ['.reflections', [{ opacity: 0 }, { opacity: 0.24 }]],
      ]) {
        const animation = stage
          .querySelector(selector)
          ?.animate(frames, { duration: 1000, easing: 'ease-out' });
        if (animation) {
          celebrations.add(animation);
          animation.onfinish = () => celebrations.delete(animation);
        }
      }
    },
    walk(element, curve, from, to, bridge = null) {
      this.cancel();
      if (reduced()) {
        place(element, to);
        onEnd(null);
        return;
      }
      moving = true;
      walking = { element, to, bridge };
      const mine = ++token,
        start = performance.now(),
        reverse = Math.hypot(from.x - curve.b.x, from.y - curve.b.y) < 1;
      place(element, from);
      lightBridge(bridge, reverse, 0);
      const tick = (now) => {
        if (mine !== token) return;
        // A frame's timestamp can predate the tap that started the walk.
        const t = Math.min(1, Math.max(0, (now - start) / 330)),
          p = curve.point(reverse ? 1 - t : t);
        place(element, p);
        lightBridge(bridge, reverse, t < 1 ? t : null);
        if (t < 1) frame = requestAnimationFrame(tick);
        else {
          const next = buffer;
          buffer = null;
          finish();
          onEnd(next);
        }
      };
      frame = requestAnimationFrame(tick);
    },
  };
}
