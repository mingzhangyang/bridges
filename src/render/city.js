import { degrees, remainingGraph } from '../model/graph.js';
import {
  bridgeAction,
  bridgeState,
  candidateFor,
  goalNode,
  nodeAction,
  visibleEdges,
} from '../model/interaction.js';
import { bridgeLabel, nodeLabel } from './labels.js';
import { escape as esc } from './escape.js';
import { SHORE } from './geometry.js';
import { bridgeSurface } from './materials.js';
import { islandProps, islandReflection, islandSeed, propSpots, shorePath } from './scenery.js';
const waters = [
  ['#d4e7e7', '#86b5c2'],
  ['#dae6d8', '#83b3b2'],
  ['#c7d8dd', '#779eac'],
  ['#3d5d74', '#1d3550'],
];
// Chapter light: a soft wash over the water (morning haze, market afternoon, overcast, night).
const skies = [
  ['#fffdf2', 0.55],
  ['#ffe2b0', 0.35],
  ['#f2f6f4', 0.25],
  ['#ffcf7a', 0.12],
];
// A colour mixed toward white paper by k.
const tint = (hex, k) =>
  `#${[1, 3, 5]
    .map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * (1 - k) + 255 * k))
    .map((v) => v.toString(16).padStart(2, '0'))
    .join('')}`;
const palettes = [
  ['#bfd6cb', '#72947c', '#b98462'],
  ['#d9d0aa', '#aaa26d', '#ac6750'],
  ['#c7cfb8', '#8e9c76', '#a47755'],
  ['#6f8c8f', '#3f5c66', '#bd8968'],
];
// Each scene owns its paint servers and masks: several scenes (stage, replay, atlas, postcard)
// can share a document, and an id resolves to the first element that claims it.
let sceneSerial = 0;
// Candidate name positions around the quay: [dx, box-centre dy, anchor, preference cost].
// South of the island reads first; wider rings are the fallback for crowded harbours.
const LABEL_SPOTS = [
  [80, 70, 0],
  [100, 86, 3],
  [122, 104, 6],
].flatMap(([rx, ry, extra]) =>
  Array.from({ length: 16 }, (_, k) => {
    const angle = Math.PI / 2 + (k * Math.PI) / 8,
      cos = Math.cos(angle),
      sin = Math.sin(angle),
      side = Math.abs(cos) > 0.35;
    const natural = side ? (cos > 0 ? 'start' : 'end') : 'middle',
      cost = (1 - sin) * 2.5 + (side ? 1.5 : 0) + extra;
    // A name may also hang off to either side of its spot, as near the edge of the map.
    return ['middle', 'start', 'end'].map((anchor) => [
      cos * rx,
      sin * ry,
      anchor,
      cost + (anchor === natural ? 0 : 1.5),
    ]);
  }).flat(),
);
function rectDistance(p, r) {
  const dx = Math.max(r.x0 - p.x, 0, p.x - r.x1),
    dy = Math.max(r.y0 - p.y, 0, p.y - r.y1);
  return Math.hypot(dx, dy);
}
// Put each island's name on the side of its quay that no bridge, island or other name uses.
// The portrait map is drawn about half size on a phone, so its names are set larger.
export const nameSize = (geo) => (geo.w === 720 ? 28 : 20);
// Where an island's landmark stands depends only on its level and layout, and names, frames
// and reflections all ask: search for the spot once.
const placedProps = new WeakMap();
function landmarkSpots(level, geo, nodeId, i) {
  const known = placedProps.get(level) ?? new Map(),
    key = `${geo.w}|${nodeId}`;
  placedProps.set(level, known);
  if (!known.has(key)) known.set(key, propSpots(nodeId, i, geo));
  return known.get(key);
}
// Placement depends only on the level, the layout, the language and the count badges, and it
// is the costliest part of a scene, so each answer is kept rather than recomputed every step.
const placements = new WeakMap();
export function placeNames(level, geo, lang, counts) {
  const key = `${geo.w}|${lang}|${counts}`,
    known = placements.get(level) ?? new Map();
  placements.set(level, known);
  if (!known.has(key)) known.set(key, placeNamesFresh(level, geo, lang, counts));
  return known.get(key);
}
// A name in a crowded corner may step down in size rather than touch a bridge or neighbour.
export const NAME_STEPS = [1, 0.9, 0.8, 0.7];
function placeNamesFresh(level, geo, lang, counts) {
  const placed = {},
    // With bridge counts on, each island's count badge sits above it; names keep clear of it.
    // Names reserve every scaled landmark silhouette, including the one on their own
    // island. Use the same prop geometry as the renderer so art and labels cannot drift.
    boxes = [
      ...level.nodes.flatMap((n, i) => {
        const { x, y } = geo.nodes[n.id];
        return landmarkSpots(level, geo, n.id, i).map(({ box }) => ({
          x0: x + box.x0 - 4,
          x1: x + box.x1 + 4,
          y0: y + box.y0 - 4,
          y1: y + box.y1 + 4,
        }));
      }),
      ...(counts
        ? level.nodes.map((n) => {
            const { x, y } = geo.nodes[n.id];
            return { x0: x - 28, x1: x + 28, y0: y - 80, y1: y - 51 };
          })
        : []),
    ],
    samples = Object.values(geo.curves).flatMap((c) => c.samples);
  for (const node of level.nodes) {
    // The largest size that stands clear wins; where none does, the clearest spot of any size.
    let best = null;
    for (const step of NAME_STEPS) {
      const fit = bestSpot(level, geo, node, lang, nameSize(geo) * step, boxes, samples);
      if (fit.clear >= 0) {
        best = fit;
        break;
      }
      if (!best || fit.clear > best.clear) best = fit;
    }
    boxes.push(best.box);
    placed[node.id] = best;
  }
  return placed;
}
function bestSpot(level, geo, node, lang, size, boxes, samples) {
  const o = geo.nodes[node.id],
    text = node.name[lang === 'zh' ? 0 : 1],
    em = size * (lang === 'zh' ? 1.07 : 0.6),
    // A two-word name may also be set on two lines when one line has no room.
    layouts = [[text], ...(text.includes(' ') ? [text.split(' ')] : [])];
  let best = null;
  for (const [i, lines] of layouts.entries())
    for (const [dx, dy, anchor, cost] of LABEL_SPOTS) {
      const width = Math.max(...lines.map((line) => [...line].length)) * em,
        lead = size * 1.15 * (lines.length - 1),
        x = o.x + dx,
        // The first baseline; a wrapped name is centred on its spot as a block.
        y = o.y + dy + size * 0.32 - lead / 2,
        x0 = anchor === 'start' ? x : anchor === 'end' ? x - width : x - width / 2,
        box = { x0, x1: x0 + width, y0: y - size * 0.93, y1: y + lead + size * 0.29 };
      // This is the costliest search in a scene: 144 spots against every bridge point. The
      // cheap penalties come first, and a spot is dropped as soon as it cannot beat the best.
      const handicap = (cost + i * 3) * 2.5;
      let penalty = 0;
      if (box.x0 < 6 || box.x1 > geo.w - 6 || box.y0 < 6 || box.y1 > geo.h - 6) penalty += 100;
      for (const other of level.nodes) {
        if (other.id === node.id) continue;
        const q = geo.nodes[other.id],
          cx = Math.max(box.x0, Math.min(q.x, box.x1)),
          cy = Math.max(box.y0, Math.min(q.y, box.y1));
        if (((cx - q.x) / 80) ** 2 + ((cy - q.y) / 58) ** 2 < 1) penalty += 50;
      }
      if (boxes.some((b) => b.x0 < box.x1 && box.x0 < b.x1 && b.y0 < box.y1 && box.y0 < b.y1))
        penalty += 50;
      // The clearance below which this spot surely loses; a near tie is left to the comparison.
      const enough = best ? best.score + penalty + handicap - 1e-6 : -Infinity;
      let room = 24;
      // Only bridge points near the box can lower its (capped) clearance.
      for (const p of samples) {
        if (room <= enough) break;
        if (p.x > box.x0 - 36 && p.x < box.x1 + 36 && p.y > box.y0 - 36 && p.y < box.y1 + 36)
          room = Math.min(room, rectDistance(p, box) - 12);
      }
      if (room <= enough) continue;
      const clear = room - penalty,
        score = clear - handicap;
      if (!best || score > best.score)
        best = { score, clear, x, y, anchor, box, lines, size, lead: size * 1.15 };
    }
  return best;
}
const boxGap = (a, b) =>
  Math.hypot(Math.max(a.x0 - b.x1, 0, b.x0 - a.x1), Math.max(a.y0 - b.y1, 0, b.y0 - a.y1));
const union = (boxes) => ({
  x0: Math.min(...boxes.map((b) => b.x0)),
  x1: Math.max(...boxes.map((b) => b.x1)),
  y0: Math.min(...boxes.map((b) => b.y0)),
  y1: Math.max(...boxes.map((b) => b.y1)),
});
// Everything a level's harbour can draw, in logical coordinates: islands with their shadows,
// count badges, props and the messenger standing on them, every built and planned bridge
// with its halo and shadow, and every name in either language, with or without counts.
const harbours = new WeakMap();
function harbourBounds(level, geo) {
  const known = harbours.get(level) ?? new Map();
  harbours.set(level, known);
  if (known.has(geo.w)) return known.get(geo.w);
  const boxes = [];
  for (const [i, node] of level.nodes.entries()) {
    const { x, y } = geo.nodes[node.id];
    boxes.push({ x0: x - 86, x1: x + 86, y0: y - 82, y1: y + 68 });
    for (const { box } of landmarkSpots(level, geo, node.id, i))
      boxes.push({ x0: x + box.x0, x1: x + box.x1, y0: y + box.y0, y1: y + box.y1 });
  }
  for (const curve of Object.values(geo.curves))
    for (const p of curve.samples)
      boxes.push({ x0: p.x - 20, x1: p.x + 23, y0: p.y - 20, y1: p.y + 27 });
  for (const lang of ['zh', 'en'])
    for (const counts of [false, true])
      for (const { box } of Object.values(placeNames(level, geo, lang, counts))) boxes.push(box);
  known.set(geo.w, union(boxes));
  return known.get(geo.w);
}
// Before a start is chosen the messenger waits offshore in a ferry, in the open water nearest
// the harbour that keeps clear of every island, bridge (built or planned) and name in either
// language, so the berth stays put through counts, language and blueprint edits. It prefers
// water inside the harbour's own bounds, so it never widens the frame for nothing.
const berths = new WeakMap();
// The ferry with its passenger, relative to the berth: hull below, the messenger's hat above.
export const FERRY_BOX = { x0: -36, x1: 36, y0: -50, y1: 32 };
// The wake trails a little further out on either side.
const FERRY_WAKE = 60;
export function ferryBerth(level, geo) {
  const known = berths.get(level) ?? new Map();
  berths.set(level, known);
  if (known.has(geo.w)) return known.get(geo.w);
  const samples = Object.values(geo.curves).flatMap((c) => c.samples),
    names = ['zh', 'en'].flatMap((lang) =>
      Object.values(placeNames(level, geo, lang, false)).map((n) => n.box),
    ),
    islands = Object.values(geo.nodes),
    harbour = harbourBounds(level, geo);
  let best = null;
  for (let x = 50; x <= geo.w - 50; x += 15)
    for (let y = 62; y <= geo.h - 44; y += 15) {
      const box = {
        x0: x + FERRY_BOX.x0,
        x1: x + FERRY_BOX.x1,
        y0: y + FERRY_BOX.y0,
        y1: y + FERRY_BOX.y1,
      };
      const near = Math.min(...islands.map((o) => Math.hypot(x - o.x, y - o.y))),
        outside =
          Math.max(0, harbour.x0 - (x - FERRY_WAKE)) +
          Math.max(0, x + FERRY_WAKE - harbour.x1) +
          Math.max(0, harbour.y0 - box.y0) +
          Math.max(0, box.y1 - harbour.y1),
        rate = (clear) => Math.min(clear, 24) - near * 0.04 + (y / geo.h) * 4 - outside * 0.15;
      // Thousands of berths against every bridge point: drop one once it surely loses.
      const loses = (clear) => best && rate(clear) < best.score - 1e-6;
      if (loses(24)) continue;
      // Islands keep their terrain, landmarks and count badges; decks keep a margin of water.
      let clear = Infinity;
      for (const o of islands) clear = Math.min(clear, rectDistance(o, box) - 95);
      for (const name of names) clear = Math.min(clear, boxGap(name, box) - 6);
      if (loses(clear)) continue;
      for (const p of samples) clear = Math.min(clear, rectDistance(p, box) - 12);
      const score = rate(clear);
      if (!best || score > best.score) best = { x, y, score };
    }
  known.set(geo.w, { x: best.x, y: best.y });
  return known.get(geo.w);
}
// The part of the logical harbour a scene frames: everything it can draw, with a margin of
// water. Logical coordinates stay as they are (input, layouts and names use them); a sparse
// harbour just frames less empty water, so it is drawn larger. The frame is fixed per level
// and layout, so it never shifts as the walk, blueprint, language or counts change.
const frames = new WeakMap();
export const FRAME_PAD = 24;
export function sceneView(level, geo) {
  const known = frames.get(level) ?? new Map();
  frames.set(level, known);
  if (known.has(geo.w)) return known.get(geo.w);
  const boxes = [harbourBounds(level, geo)];
  if (!level.fixedStart) {
    const b = ferryBerth(level, geo);
    boxes.push({
      x0: b.x - FERRY_WAKE,
      x1: b.x + FERRY_WAKE,
      y0: b.y + FERRY_BOX.y0,
      y1: b.y + FERRY_BOX.y1,
    });
  }
  const all = union(boxes),
    view = { x: Math.round(all.x0 - FRAME_PAD), y: Math.round(all.y0 - FRAME_PAD) };
  view.w = Math.round(all.x1 + FRAME_PAD) - view.x;
  view.h = Math.round(all.y1 + FRAME_PAD) - view.y;
  known.set(geo.w, view);
  return view;
}
const FERRY = `<path class="ferry-wake" d="M-58 30q10 -5 20 0M42 31q9 -4 18 0"/><path class="ferry-hull" d="M-36 14H36L27 28Q0 33 -27 28Z"/><path class="ferry-rim" d="M-36 14H36"/>`;
const segmentCross = (p, q, r, s) => {
  const d = (q.x - p.x) * (s.y - r.y) - (q.y - p.y) * (s.x - r.x);
  if (!d) return null;
  const u = ((r.x - p.x) * (s.y - r.y) - (r.y - p.y) * (s.x - r.x)) / d,
    v = ((r.x - p.x) * (q.y - p.y) - (r.y - p.y) * (q.x - p.x)) / d;
  return u >= 0 && u <= 1 && v >= 0 && v <= 1 ? [u, v] : null;
};
const bounds = (points) => ({
  x0: Math.min(...points.map((p) => p.x)),
  x1: Math.max(...points.map((p) => p.x)),
  y0: Math.min(...points.map((p) => p.y)),
  y1: Math.max(...points.map((p) => p.y)),
});
// Where two bridge curves cross, as [t on the first, t on the second]. Pure geometry, so each
// pair is solved once per level and layout, however many steps the walk takes.
const crossings = new WeakMap();
function pairCrossings(level, geo, first, second) {
  const byLevel = crossings.get(level) ?? new Map(),
    key = `${geo.w}|${first}|${second}`;
  crossings.set(level, byLevel);
  if (byLevel.has(key)) return byLevel.get(key);
  const s = geo.curves[first].samples,
    r = geo.curves[second].samples,
    a = bounds(s),
    b = bounds(r),
    hits = [];
  if (a.x0 <= b.x1 && b.x0 <= a.x1 && a.y0 <= b.y1 && b.y0 <= a.y1)
    for (let k = 1; k < s.length; k++)
      for (let m = 1; m < r.length; m++) {
        const hit = segmentCross(s[k - 1], s[k], r[m - 1], r[m]);
        if (hit) hits.push([(k - 1 + hit[0]) / 64, (m - 1 + hit[1]) / 64]);
      }
  byLevel.set(key, hits);
  return hits;
}
// Where one bridge passes over another, the upper one (drawn later, and the one a click there
// reaches) casts a short, darker shadow on the deck below so the crossing reads as an
// overpass rather than a junction.
function crossingShadows(level, edges, geo, isGhost) {
  const shadows = {},
    spans = edges.map((edge) => {
      const curve = geo.curves[edge.id],
        [from, to] = curve.ends;
      return { edge, curve, from: from.t, to: to.t, ghost: isGhost(edge) };
    });
  for (const [j, upper] of spans.entries()) {
    if (upper.ghost) continue;
    const s = upper.curve.samples,
      seen = [];
    let length = 0;
    for (let k = 1; k < s.length; k++)
      length += Math.hypot(s[k].x - s[k - 1].x, s[k].y - s[k - 1].y);
    const half = 30 / length;
    for (const lower of spans.slice(0, j))
      for (const [t, tl] of pairCrossings(level, geo, upper.edge.id, lower.edge.id)) {
        // Only crossings over open water: never at the shared island of two bridges.
        if (t <= upper.from || t >= upper.to || tl <= lower.from || tl >= lower.to) continue;
        if (seen.some((prev) => Math.abs(prev - t) < half)) continue;
        seen.push(t);
        shadows[upper.edge.id] =
          (shadows[upper.edge.id] ?? '') +
          `<path class="crossing-shadow" d="${subPath(upper.curve, Math.max(upper.from, t - half), Math.min(upper.to, t + half))}" transform="translate(3,9)"/>`;
      }
  }
  return shadows;
}
// The piece of a quadratic bridge curve between t0 and t1, as a path.
function subPath({ a, b, c }, t0, t1) {
  const blossom = (u, v) => ({
      x: (1 - u) * (1 - v) * a.x + ((1 - u) * v + u * (1 - v)) * c.x + u * v * b.x,
      y: (1 - u) * (1 - v) * a.y + ((1 - u) * v + u * (1 - v)) * c.y + u * v * b.y,
    }),
    p = blossom(t0, t0),
    q = blossom(t0, t1),
    r = blossom(t1, t1),
    f = (z) => `${z.x.toFixed(1)},${z.y.toFixed(1)}`;
  return `M${f(p)} Q${f(q)} ${f(r)}`;
}
// A short stone pier across the deck where it lands on the quay.
function abutments(curve) {
  return curve.ends
    .map(({ x, y, angle }) => {
      const nx = -Math.sin(angle) * 12.5,
        ny = Math.cos(angle) * 12.5,
        d = `M${(x - nx).toFixed(1)},${(y - ny).toFixed(1)}L${(x + nx).toFixed(1)},${(y + ny).toFixed(1)}`;
      return `<path class="abutment" d="${d}"/><path class="abutment-cap" d="${d}"/>`;
    })
    .join('');
}
// Blueprint marks: what each bridge can become, readable without colour. A bridge outside the
// works carries none.
const MARKS = {
  canAdd: '<path d="M-6 0H6M0 -6V6"/>',
  plannedAdd: '<path d="M-6 0L-2 4.5L6 -4.5"/>',
  canRemove: '<path d="M-6 0H6"/>',
  plannedRemove: '<path d="M-4.5 -4.5L4.5 4.5M4.5 -4.5L-4.5 4.5"/>',
  protected:
    '<rect class="solid" x="-5" y="-1" width="10" height="7" rx="1.5"/><path d="M-3 -1V-3.5a3 3 0 0 1 6 0V-1"/>',
};
// Each mark sits on its own bridge, as near the middle as keeps it off the other decks and
// marks, so two bridges that cross at their middles stay two separate choices.
export function markSpots(geo, edges, size = 1) {
  const placed = {},
    decks = edges.map((edge) => {
      const curve = geo.curves[edge.id],
        [from, to] = curve.ends;
      return {
        id: edge.id,
        points: curve.samples.filter((_, k) => k / 64 >= from.t && k / 64 <= to.t),
      };
    });
  for (const edge of edges) {
    const curve = geo.curves[edge.id],
      [from, to] = curve.ends;
    let best = null;
    for (const k of [0.5, 0.42, 0.58, 0.34, 0.66, 0.26, 0.74]) {
      const p = curve.point(from.t + (to.t - from.t) * k),
        gap = (list) => Math.min(Infinity, ...list.map((q) => Math.hypot(p.x - q.x, p.y - q.y))),
        clear = Math.min(
          gap(decks.filter((d) => d.id !== edge.id).flatMap((d) => d.points)) - 22 * size,
          gap(Object.values(placed)) - 30 * size,
        );
      if (!best || clear > best.clear) best = { ...p, clear };
      if (clear >= 0) break;
    }
    placed[edge.id] = { x: best.x, y: best.y };
  }
  return placed;
}
// A pennant on the square of the island the walk must end on. It stands inside the space every
// island already keeps free for the messenger, so it can never touch a landmark or a name.
const GOAL_FLAG = `<path class="flag-pole" d="M-9 -12V-47"/><path class="flag-cloth" d="M-9 -47L15 -40L-9 -33Z"/><circle class="flag-tip" cx="-9" cy="-47" r="2"/>`;
export function citySVG(
  level,
  graph,
  run,
  geo,
  {
    lang = 'zh',
    view = 'city',
    counts = false,
    hintIds = [],
    riskId = null,
    interactive = true,
    arrivedFrom = null,
  } = {},
) {
  const palette = palettes[level.chapter - 1] ?? palettes[0],
    water = waters[level.chapter - 1] ?? waters[0],
    sky = skies[level.chapter - 1] ?? skies[0],
    uid = ++sceneSerial,
    d = degrees(run.phase === 'discovery' ? graph : remainingGraph(graph, run.walkedEdgeIds)),
    used = run.walkedEdgeIds;
  const planning = run.phase === 'planning',
    visible = visibleEdges(level, graph, run),
    built = run.draftEdits,
    names = placeNames(level, geo, lang, counts),
    portrait = geo.w === 720,
    goal = goalNode(level, run),
    // The portrait map is drawn about half size on a phone, so its marks are set larger.
    markSize = portrait ? 1.45 : 1.1,
    marks = planning ? markSpots(geo, visible, markSize) : {};
  // Only elements whose handler can act in this phase are buttons in the tab order. The rest
  // stay announced: bridges as disabled buttons so their state is heard, islands as labels.
  let terrain = '',
    props = '',
    quays = '',
    land = '',
    streets = '',
    bridges = '',
    labels = '',
    reflections = '';
  for (const [i, node] of level.nodes.entries()) {
    const { x, y } = geo.nodes[node.id];
    const selected = run.discoveryNodes?.includes(node.id),
      current = node.id === run.currentNode,
      spots = landmarkSpots(level, geo, node.id, i),
      landmark = islandProps(node.id, spots, palette);
    if (run.phase === 'complete')
      reflections += islandReflection(
        node.id,
        spots,
        geo,
        palette,
        Object.values(names).map((n) => n.box),
      );
    const seed = islandSeed(node.id),
      top = shorePath(x, y, 72, 47, seed),
      shadow = (dx, dy, rx, ry, k) =>
        `<path d="${shorePath(x + dx, y + dy, rx, ry, k)}" fill="#223f51" opacity=".1"/>`;
    // Cut paper: a soft two-step shadow on the water, the sheet's edge, the island sheet with
    // a light cut line, and a smaller, paler terrace laid on its north side with its own shadow.
    terrain += `<g class="land"><path class="wake" d="M${x - 82} ${y + 22}q82 52 164 0"/>${shadow(7, 17, 77, 51, seed)}${shadow(3, 12, 74, 49, seed)}<path d="${shorePath(x, y + 9, 72, 47, seed)}" fill="${palette[1]}"/><path class="land-top" d="${top}" fill="${palette[0]}" stroke="#f6f2df" stroke-width="2"/>${shadow(1, -5, 52, 30, seed + 11)}<path class="land-sheet" d="${shorePath(x - 2, y - 9, 52, 30, seed + 11)}" fill="${tint(palette[0], 0.22)}"/><circle class="plaza-glow" cx="${x}" cy="${y}" r="58" fill="url(#lamplight-${uid})"/></g>`;
    props += `<g class="props" transform="translate(${x},${y})">${landmark}</g>`;
    quays += `<ellipse cx="${x}" cy="${y}" rx="${SHORE.rx}" ry="${SHORE.ry}" fill="#000"/>`;
    land += `<path d="${top}"/>`;
    const action = interactive ? nodeAction(level, run, node.id) : null,
      label = nodeLabel(level, run, node.id, lang, counts ? d[node.id] : null),
      name = names[node.id],
      a11y = !interactive
        ? ''
        : action
          ? ` role="button" tabindex="0"${action === 'toggle' ? ` aria-pressed="${Boolean(selected)}"` : ''} aria-label="${esc(label)}"`
          : ` role="img" aria-label="${esc(label)}"`;
    labels += `<g class="node ${current ? 'current' : ''} ${selected ? 'selected' : ''} ${action ? 'actionable' : ''} ${action === 'start' && !run.currentNode ? 'startable' : ''}"${interactive ? ` data-node="${node.id}"` : ''}${a11y}><circle class="node-dot" cx="${x}" cy="${y}" r="22"/><circle class="node-hit" cx="${x}" cy="${y}" r="43" fill="transparent"/><text x="${x}" y="${y + (portrait ? 7 : 6)}" text-anchor="middle" class="node-letter">${node.id}</text><text x="${name.x}" y="${name.y}" text-anchor="${name.anchor}" class="land-name"${name.size === nameSize(geo) ? '' : ` style="font-size:${name.size.toFixed(1)}px"`}>${name.lines.map((line, k) => (k ? `<tspan x="${name.x}" dy="${name.lead}">${esc(line)}</tspan>` : esc(line))).join('')}</text>${node.id === goal ? `<g class="goal-flag" transform="translate(${x},${y})" aria-hidden="true">${GOAL_FLAG}</g>` : ''}${counts ? `<g class="degree"><rect x="${x - 28}" y="${y - 80}" width="56" height="29" rx="14"/><text x="${x}" y="${y - 60}" text-anchor="middle">${'Ⅱ'.repeat(Math.floor(d[node.id] / 2))}${d[node.id] % 2 ? ' •' : ''} ${d[node.id]}</text></g>` : ''}</g>`;
  }
  const shadows = crossingShadows(level, visible, geo, (edge) => {
    const edit = planning && candidateFor(level, edge.id);
    return edit?.kind === 'add' && !built.includes(edit.id);
  });
  for (const edge of visible) {
    const curve = geo.curves[edge.id],
      edit = candidateFor(level, edge.id);
    const removed = edit?.kind === 'remove' && built.includes(edit.id),
      ghost = planning && edit?.kind === 'add' && !built.includes(edit.id);
    const walked = used.includes(edge.id),
      action = interactive ? bridgeAction(level, graph, run, edge.id) : null,
      hinted = hintIds.includes(edge.id);
    const planned = planning && edit?.kind === 'add' && !ghost,
      mark = planning ? bridgeState(level, graph, run, edge.id) : null,
      color =
        edge.material === 'iron' ? '#789297' : edge.material === 'stone' ? '#d4ccb6' : '#b79b74';
    const a11y = !interactive
      ? ''
      : ` role="button" tabindex="${action ? 0 : -1}"${action ? '' : ' aria-disabled="true"'} aria-label="${esc(bridgeLabel(level, graph, run, edge, lang, hinted))}"`;
    const [from, to] = curve.ends,
      lamps = walked
        ? [0.25, 0.5, 0.75]
            .map((k) => curve.point(from.t + (to.t - from.t) * k))
            .map((p) => `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="4.5"/>`)
            .join('')
        : '';
    if (!ghost)
      streets += `<path class="street ${walked ? 'walked' : ''} ${removed ? 'removed' : ''}" d="${curve.path}"/>`;
    bridges += `<g class="bridge ${walked ? 'walked' : ''} ${action === 'walk' ? 'available' : ''} ${action ? 'actionable' : ''} ${ghost ? 'ghost' : ''} ${removed ? 'removed' : ''} ${planned ? 'planned' : ''} ${hinted ? 'hinted' : ''} ${riskId === edge.id ? 'risk' : ''}"${interactive ? ` data-bridge="${edge.id}"` : ''}${a11y}><g class="span" mask="url(#quay-${uid})"><path class="bridge-halo" d="${curve.path}"/><path class="bridge-shadow" d="${curve.path}" transform="translate(3,9)"/>${shadows[edge.id] ?? ''}<path class="bridge-rail" d="${curve.path}"/><path class="bridge-deck" d="${curve.path}" stroke="${color}"/>${walked ? `<path class="bridge-deck lit" d="${curve.path}" pathLength="1" stroke="#f2bd71"/>` : ''}${bridgeSurface(curve, edge.material)}</g><g class="abutments">${abutments(curve)}</g>${lamps ? `<g class="lamps">${lamps}</g>` : ''}${MARKS[mark] ? `<g class="work-mark ${mark}" transform="translate(${marks[edge.id].x.toFixed(1)},${marks[edge.id].y.toFixed(1)}) scale(${markSize})"><circle r="12"/>${MARKS[mark]}</g>` : ''}<path class="bridge-hit" d="${curve.path}" style="stroke-width:${geo.w === 720 ? 88 : 48}"/></g>`;
  }
  // Static illustrations without a start (the pairing diagram) leave the messenger out.
  const waiting = interactive && !geo.nodes[run.currentNode],
    pos = geo.nodes[run.currentNode] ?? (waiting ? ferryBerth(level, geo) : { x: -100, y: -100 }),
    // The step ashore from the ferry, played once on the render that follows choosing a start.
    hop = arrivedFrom
      ? ` traveler-hop" style="--hop-x:${(arrivedFrom.x - pos.x).toFixed(1)}px;--hop-y:${(arrivedFrom.y - pos.y).toFixed(1)}px`
      : '',
    berth = arrivedFrom && ferryBerth(level, geo),
    // Landing from the ferry leaves it to drift at its berth for a moment.
    ferry =
      arrivedFrom && arrivedFrom.x === berth.x && arrivedFrom.y === berth.y
        ? `<g transform="translate(${berth.x},${berth.y})" aria-hidden="true"><g class="ferry-leaving">${FERRY}</g></g>`
        : '',
    { w, h } = geo,
    frame = sceneView(level, geo),
    bleed = `x="${-w}" y="${-h}" width="${3 * w}" height="${3 * h}"`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${frame.x} ${frame.y} ${frame.w} ${frame.h}" style="--view-w:${frame.w};--view-h:${frame.h}" class="city-scene atmosphere-${level.chapter} ${portrait ? 'portrait' : ''} ${view === 'graph' ? 'graph-view' : ''} ${planning ? 'blueprint' : ''} ${run.phase === 'complete' ? 'journey-complete' : ''}" aria-label="${interactive ? (lang === 'zh' ? '河港地图，点击相邻桥行走' : 'Harbour map. Click adjacent bridges to walk.') : lang === 'zh' ? '河港路线示意图' : 'Harbour route illustration.'}" role="${interactive ? 'group' : 'img'}"><defs><linearGradient id="water-${uid}" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="${w * 0.6}" y2="${h}"><stop class="water-a" stop-color="${water[0]}"/><stop class="water-b" offset="1" stop-color="${water[1]}"/></linearGradient><radialGradient id="sky-${uid}" gradientUnits="userSpaceOnUse" cx="${w * 0.15}" cy="${-h * 0.1}" r="${w * 0.9}"><stop stop-color="${sky[0]}" stop-opacity="${sky[1]}"/><stop offset="1" stop-color="${sky[0]}" stop-opacity="0"/></radialGradient><radialGradient id="lamplight-${uid}"><stop stop-color="#ffd27a" stop-opacity=".55"/><stop offset="1" stop-color="#ffd27a" stop-opacity="0"/></radialGradient><pattern id="ripples-${uid}" width="100" height="66" patternUnits="userSpaceOnUse"><path d="M10 22q16 -5 32 0M62 51q10 -4 20 0" stroke="#fff" opacity=".22" fill="none"/></pattern><pattern id="swell-${uid}" width="164" height="106" patternUnits="userSpaceOnUse" patternTransform="translate(37,19)"><path d="M20 30q22 -7 44 0M104 78q14 -5 28 0M66 96q9 -3 18 0" stroke="#fff" stroke-width="1.3" opacity=".14" fill="none"/></pattern><mask id="quay-${uid}" maskUnits="userSpaceOnUse" ${bleed}><rect ${bleed} fill="#fff"/>${quays}</mask><clipPath id="land-${uid}">${land}</clipPath></defs><rect class="water" ${bleed} fill="url(#water-${uid})"/><rect class="water-texture" ${bleed} fill="url(#ripples-${uid})"/><rect class="water-texture" ${bleed} fill="url(#swell-${uid})"/><rect class="sky" ${bleed} fill="url(#sky-${uid})"/><g class="city-world"><g class="reflections" aria-hidden="true">${reflections}</g><g class="terrain">${terrain}</g><g class="streets" clip-path="url(#land-${uid})">${streets}</g><g class="bridges">${bridges}</g><g class="terrain-props">${props}</g><g class="nodes">${labels}</g>${ferry}<g class="traveler${waiting ? ' waiting' : ''}" transform="translate(${pos.x},${pos.y})" aria-hidden="true"><g class="traveler-step${hop}"><ellipse class="traveler-ring" cy="14" rx="27" ry="12"/><g class="traveler-bob"><g transform="translate(0,-5) scale(1.45)"><ellipse cy="17" rx="14" ry="5" fill="#213b49" opacity=".2"/><path d="M-9 12l3 -23h12l5 23Z" fill="#d38a45" stroke="#7a4a22" stroke-width=".8"/><circle cy="-18" r="8" fill="#f2dbb7" stroke="#8a6a4a" stroke-width=".6"/><path d="M-10 -20l4 -8h12l5 8Z" fill="#394e58"/><path d="M9 -4l8 4 -3 12 -8 -3Z" fill="#f7ecd2" stroke="#9b8a6a" stroke-width=".6"/><path d="M-3 12v6M6 12v6" stroke="#435661" stroke-width="4"/></g>${waiting ? FERRY : ''}</g></g></g></g></svg>`;
}
