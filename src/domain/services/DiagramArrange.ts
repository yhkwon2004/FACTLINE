/**
 * Where the cards of the relationship map go.
 *
 * Cards sit on a grid whose columns and rows are as far apart as the captions between them need. The search takes
 * several starting drawings, moves and swaps cards while the ties get shorter, straighter and less tangled, and keeps
 * the best of a few shaken restarts. It reads no clock and no random source, so one map is always drawn one way.
 */
import type { Point } from "./DiagramLayout";

/**
 * A card, or a frame with its cards. `side` is the direction from the centre it belongs in, in degrees clockwise from
 * the right; `was` is where its middle lay in the drawing that the reader has seen, on that drawing's own page.
 */
export type Block = { width: number; height: number; side?: { angle: number; pull: number }; was?: Point };
/** What joins two blocks: how many lines, and the room their captions need side by side across a gap or stacked down one. */
export type Tie = { a: number; b: number; weight: number; lines: number; width: number; height: number };
export type Cell = Point;

/** A step to the next column covers more of the page than a step to the next row. */
const WIDE = 1.35;
const COST = { slant: 0.3, tall: 0.0045, upright: 0.3, over: 5, cross: 2.6, narrow: 1.3, area: 0.1, shape: 0.8, balance: 0.3, stray: 0.3, /** A card that changes sides with all the others the reader has seen. */ turned: 3 };
/** How far to each side of its middle a card fills its cell. */
const HALF = { x: 0.27, y: 0.3 };

/** Whether the line from a to b passes over a card in cell p. */
function passes(ax: number, ay: number, bx: number, by: number, px: number, py: number) {
  const dx = bx - ax, dy = by - ay, left = px - HALF.x - ax, right = px + HALF.x - ax, top = py - HALF.y - ay, bottom = py + HALF.y - ay;
  let from = 0, to = 1;
  if (dx === 0) { if (left >= 0 || right <= 0) return false; }
  else { const p = left / dx, q = right / dx; from = Math.max(from, Math.min(p, q)); to = Math.min(to, Math.max(p, q)); }
  if (dy === 0) { if (top >= 0 || bottom <= 0) return false; }
  else { const p = top / dy, q = bottom / dy; from = Math.max(from, Math.min(p, q)); to = Math.min(to, Math.max(p, q)); }
  return from < to;
}

/** Which column or row each value of the seen drawing was in. */
function ranksOf(values: number[]): number[] {
  const lines: number[] = [];
  for (const value of [...values].sort((p, q) => p - q)) if (!lines.length || value - lines[lines.length - 1] > 40) lines.push(value);
  return values.map((value) => lines.filter((line) => line <= value).length - 1);
}

/** The cells of the drawing the reader has seen, with every new block in the free cell nearest to a block it is tied to. */
function cellsSeen(blocks: Block[], ties: Tie[]): Cell[] | null {
  const seen = blocks.flatMap((block, i) => (block.was ? [i] : []));
  if (seen.length < 2) return null;
  const cols = ranksOf(seen.map((i) => blocks[i].was!.x)), rows = ranksOf(seen.map((i) => blocks[i].was!.y)), cells = Array<Cell | undefined>(blocks.length), taken = new Set<string>();
  const free = (from: Cell) => {
    for (let ring = 0; ; ring++) for (let dy = -ring; dy <= ring; dy++) for (let dx = -ring; dx <= ring; dx++) {
      const cell = { x: from.x + dx, y: from.y + dy };
      if (Math.max(Math.abs(dx), Math.abs(dy)) === ring && !taken.has(cell.x + "," + cell.y)) return cell;
    }
  };
  const put = (i: number, from: Cell) => { const cell = free(from); cells[i] = cell; taken.add(cell.x + "," + cell.y); };
  seen.forEach((i, k) => put(i, { x: cols[k], y: rows[k] }));
  for (let left = blocks.length - seen.length; left > 0; left--) {
    const tie = ties.find(({ a, b }) => !cells[a] !== !cells[b]), i = tie ? (cells[tie.a] ? tie.b : tie.a) : cells.findIndex((cell) => !cell);
    put(i, tie ? cells[tie.a] ?? cells[tie.b]! : { x: 0, y: Math.max(...rows) + 1 });
  }
  return cells as Cell[];
}

function arrangeCells(blocks: Block[], ties: Tie[], starts: Cell[][], centre = -1): Cell[] {
  const n = blocks.length, m = ties.length;
  if (n < 2) return blocks.map(() => ({ x: 0, y: 0 }));
  const seen = blocks.flatMap((block, i) => (block.was ? [i] : [])), before = cellsSeen(blocks, ties), turned = COST.turned / Math.max(1, seen.length - 1);
  const x = new Float64Array(n), y = new Float64Array(n), of: number[][] = blocks.map(() => []);
  const a = Int32Array.from(ties, (tie) => tie.a), b = Int32Array.from(ties, (tie) => tie.b);
  ties.forEach((tie, index) => { of[tie.a].push(index); of[tie.b].push(index); });

  const single = (t: number) => {
    const dx = Math.abs(x[a[t]] - x[b[t]]), dy = Math.abs(y[a[t]] - y[b[t]]);
    // Captions of several lines stack best between two cards side by side.
    let cost = ties[t].weight * Math.sqrt(dx * dx * WIDE * WIDE + dy * dy) + (dx && dy ? COST.slant + COST.tall * ties[t].height : dy ? COST.upright * (ties[t].lines - 1) : 0);
    if (dx > 1 || dy > 1) for (let k = 0; k < n; k++) if (k !== a[t] && k !== b[t] && passes(x[a[t]], y[a[t]], x[b[t]], y[b[t]], x[k], y[k])) cost += COST.over;
    return cost;
  };
  const pair = (t: number, u: number) => {
    const p = a[t], q = b[t], r = a[u], s = b[u];
    const shared = p === r || p === s ? p : q === r || q === s ? q : -1;
    if (shared >= 0) {
      // Two lines that leave a card almost together are hard to tell apart.
      const one = p === shared ? q : p, two = r === shared ? s : r;
      const ox = (x[one] - x[shared]) * WIDE, oy = y[one] - y[shared], tx = (x[two] - x[shared]) * WIDE, ty = y[two] - y[shared];
      return ox * tx + oy * ty > 0.955 * Math.sqrt((ox * ox + oy * oy) * (tx * tx + ty * ty)) ? COST.narrow : 0;
    }
    const side = (i: number, j: number, k: number) => (x[j] - x[i]) * (y[k] - y[i]) - (y[j] - y[i]) * (x[k] - x[i]);
    return side(p, q, r) * side(p, q, s) < 0 && side(r, s, p) * side(r, s, q) < 0 ? COST.cross : 0;
  };
  const alone = (i: number) => {
    const { side } = blocks[i];
    if (i === centre) return 0;
    const cx = centre < 0 ? 0 : x[centre], cy = centre < 0 ? 0 : y[centre], dx = (x[i] - cx) * WIDE, dy = y[i] - cy, far = Math.sqrt(dx * dx + dy * dy);
    let cost = of[i].length ? 0 : far * COST.stray;
    if (side && far) cost += side.pull * (1 - (dx * Math.cos((side.angle * Math.PI) / 180) + dy * Math.sin((side.angle * Math.PI) / 180)) / far);
    return cost;
  };
  /** How far block i stands on another side of the cards it was seen with. */
  const turns = (i: number) => {
    if (!before || !blocks[i].was) return 0;
    let count = 0;
    for (const j of seen) if (j !== i) count += Math.abs(Math.sign(x[i] - x[j]) - Math.sign(before[i].x - before[j].x)) + Math.abs(Math.sign(y[i] - y[j]) - Math.sign(before[i].y - before[j].y));
    return (count / 2) * turned;
  };
  const page = () => {
    let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
    for (let i = 0; i < n; i++) { left = Math.min(left, x[i]); right = Math.max(right, x[i]); top = Math.min(top, y[i]); bottom = Math.max(bottom, y[i]); }
    const width = (right - left + 1) * WIDE, height = bottom - top + 1;
    return width * height * COST.area + Math.abs(Math.log(width / height / 1.5)) * COST.shape +
      (centre < 0 ? 0 : (Math.abs(left + right - 2 * x[centre]) * WIDE + Math.abs(top + bottom - 2 * y[centre])) * COST.balance);
  };
  /** Everything that depends on where block i is. */
  const local = (i: number) => {
    let cost = alone(i) + turns(i) + page();
    for (const t of of[i]) {
      cost += single(t);
      for (let u = 0; u < m; u++) if (u !== t && (u < t || (a[u] !== i && b[u] !== i))) cost += pair(t, u);
    }
    for (let u = 0; u < m; u++) if (a[u] !== i && b[u] !== i && passes(x[a[u]], y[a[u]], x[b[u]], y[b[u]], x[i], y[i])) cost += COST.over;
    return cost;
  };
  const whole = () => {
    let cost = page();
    for (let i = 0; i < n; i++) cost += alone(i) + turns(i) / 2;
    for (let t = 0; t < m; t++) { cost += single(t); for (let u = 0; u < t; u++) cost += pair(t, u); }
    return cost;
  };

  const order = blocks.map((_, i) => i).filter((i) => i !== centre).sort((i, j) => of[j].length - of[i].length || i - j);
  const near = blocks.map((_, i) => [i, ...new Set(of[i].map((t) => (a[t] === i ? b[t] : a[t])))]);
  const key = (cx: number, cy: number) => (cy + 500) * 1000 + cx + 500;
  /** The cells worth trying for block i: all of them on a small map, those round its neighbours on a large one. */
  const cellsFor = (i: number) => {
    const cells = new Map<number, [number, number]>();
    const add = (left: number, top: number, right: number, bottom: number) => {
      for (let cy = top; cy <= bottom; cy++) for (let cx = left; cx <= right; cx++) cells.set(key(cx, cy), [cx, cy]);
    };
    if (n <= 14) {
      let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
      for (let k = 0; k < n; k++) { left = Math.min(left, x[k]); right = Math.max(right, x[k]); top = Math.min(top, y[k]); bottom = Math.max(bottom, y[k]); }
      add(left - 1, top - 1, right + 1, bottom + 1);
    } else for (const k of near[i]) add(x[k] - 1, y[k] - 1, x[k] + 1, y[k] + 1);
    return cells;
  };
  const swap = (i: number, j: number) => { const sx = x[i], sy = y[i]; x[i] = x[j]; y[i] = y[j]; x[j] = sx; y[j] = sy; };
  const improve = () => {
    for (let sweep = 0; sweep < 10; sweep++) {
      let moved = false;
      for (const i of order) {
        const cells = cellsFor(i), ox = x[i], oy = y[i];
        for (let k = 0; k < n; k++) cells.delete(key(x[k], y[k]));
        let least = local(i) - 1e-6, bx = ox, by = oy;
        for (const [cx, cy] of cells.values()) {
          x[i] = cx; y[i] = cy;
          const cost = local(i);
          if (cost < least) { least = cost - 1e-6; bx = cx; by = cy; }
        }
        x[i] = bx; y[i] = by;
        if (bx !== ox || by !== oy) moved = true;
      }
      let current = whole();
      for (let p = 0; p < order.length; p++) for (let q = p + 1; q < order.length; q++) {
        const i = order[p], j = order[q];
        if (!of[i].length && !of[j].length) continue;
        if (n > 14) {
          // On a large map only cards near each other or near each other's neighbours change places, and only when that looks better.
          if (!near[i].some((k) => Math.abs(x[k] - x[j]) < 2 && Math.abs(y[k] - y[j]) < 2) && !near[j].some((k) => Math.abs(x[k] - x[i]) < 2 && Math.abs(y[k] - y[i]) < 2)) continue;
          const was = local(i) + local(j);
          swap(i, j);
          if (local(i) + local(j) >= was - 1e-6) { swap(i, j); continue; }
        } else swap(i, j);
        const cost = whole();
        if (cost < current - 1e-6) { current = cost; moved = true; } else swap(i, j);
      }
      if (!moved) break;
    }
    return whole();
  };

  let best: Cell[] = [], least = Infinity;
  const keep = (cost: number) => {
    if (cost >= least - 1e-6) return;
    least = cost;
    best = blocks.map((_, i) => ({ x: x[i], y: y[i] }));
  };
  for (const start of before ? [before, ...starts] : starts) {
    start.forEach((cell, i) => { x[i] = cell.x; y[i] = cell.y; });
    keep(improve());
  }
  // Shake the best drawing and let it settle again.
  let seed = 41;
  const pick = (count: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % count;
  const rounds = n <= 9 ? 14 : n <= 18 ? 8 : n <= 40 ? 2 : 0;
  for (let round = 0; round < rounds; round++) {
    best.forEach((cell, i) => { x[i] = cell.x; y[i] = cell.y; });
    for (let k = 0; k < 2 + (round % 3); k++) {
      swap(order[pick(order.length)], order[pick(order.length)]);
    }
    keep(improve());
  }
  return best;
}

/** What it costs to set a part of the map down somewhere else than it was, for every pixel. */
const STAY = 0.6;
const GAP = { x: 104, y: 92 };
/** The line that shows on each side of a caption between two cards. */
const ARM = { x: 46, y: 36 };

/** The middle of every block, with columns and rows as far apart as the captions between neighbours need. */
function placeCells(blocks: Block[], ties: Tie[], cells: Cell[]): Point[] {
  const xs = [...new Set(cells.map((cell) => cell.x))].sort((p, q) => p - q), ys = [...new Set(cells.map((cell) => cell.y))].sort((p, q) => p - q);
  const col = cells.map((cell) => xs.indexOf(cell.x)), row = cells.map((cell) => ys.indexOf(cell.y));
  const widths = xs.map((_, c) => Math.max(...blocks.filter((_, i) => col[i] === c).map((block) => block.width)));
  const heights = ys.map((_, r) => Math.max(...blocks.filter((_, i) => row[i] === r).map((block) => block.height)));
  // Captions stacked between two cards side by side can stand taller than the cards.
  for (const { a, b, lines, height } of ties) if (lines > 1 && row[a] === row[b] && Math.abs(col[a] - col[b]) === 1) heights[row[a]] = Math.max(heights[row[a]], height + 10);
  const gapX = xs.slice(1).map(() => GAP.x), gapY = ys.slice(1).map(() => GAP.y);
  for (const { a, b, width, height } of ties) {
    if (!width) continue;
    const [left, right] = col[a] < col[b] ? [a, b] : [b, a], [upper, lower] = row[a] < row[b] ? [a, b] : [b, a];
    const across = col[right] - col[left], down = row[lower] - row[upper];
    // Room the two blocks leave in their own column or row counts too.
    const slackX = (widths[col[a]] - blocks[a].width + widths[col[b]] - blocks[b].width) / 2, slackY = (heights[row[a]] - blocks[a].height + heights[row[b]] - blocks[b].height) / 2;
    if (across === 1 && down === 0) gapX[col[left]] = Math.max(gapX[col[left]], width + 2 * ARM.x - slackX);
    else if (down === 1 && across === 0) gapY[row[upper]] = Math.max(gapY[row[upper]], height + 2 * ARM.y - slackY);
    else if (down === 1) gapY[row[upper]] = Math.max(gapY[row[upper]], height + 28);
  }
  const middles = (sizes: number[], gaps: number[]) => {
    let at = 0;
    return sizes.map((size, index) => {
      const middle = at + size / 2;
      at += size + (gaps[index] ?? 0);
      return middle;
    });
  };
  const atX = middles(widths, gapX), atY = middles(heights, gapY);
  return cells.map((_, i) => ({ x: atX[col[i]], y: atY[row[i]] }));
}

/** The blocks that ties join, however far apart; blocks with a side belong with the centre. */
function parts(blocks: Block[], ties: Tie[], centre: number): number[][] {
  const part = blocks.map((_, i) => i);
  const root = (i: number): number => (part[i] === i ? i : (part[i] = root(part[i])));
  for (const { a, b } of ties) part[root(a)] = root(b);
  if (centre >= 0) blocks.forEach((block, i) => { if (block.side) part[root(i)] = root(centre); });
  const members = new Map<number, number[]>();
  blocks.forEach((_, i) => members.set(root(i), [...(members.get(root(i)) ?? []), i]));
  return [...members.values()];
}

/**
 * The middle of every block. Blocks that no tie joins to the rest are arranged on their own and set beside or below
 * the others, wherever the page stays closest to a sheet on its side.
 */
export function arrangeBlocks(blocks: Block[], ties: Tie[], startsOf: (blocks: Block[], ties: Tie[]) => Cell[][], centre = -1): Point[] {
  const middles = Array<Point>(blocks.length);
  const drawn = parts(blocks, ties, centre).map((members) => {
    const at = new Map(members.map((i, k) => [i, k])), own = members.map((i) => blocks[i]), first = at.get(centre) ?? -1;
    const between = ties.filter((tie) => at.has(tie.a)).map((tie) => ({ ...tie, a: at.get(tie.a)!, b: at.get(tie.b)! }));
    const points = placeCells(own, between, arrangeCells(own, between, startsOf(own, between), first));
    const left = Math.min(...points.map((p, k) => p.x - own[k].width / 2)), top = Math.min(...points.map((p, k) => p.y - own[k].height / 2));
    const width = Math.max(...points.map((p, k) => p.x + own[k].width / 2)) - left, height = Math.max(...points.map((p, k) => p.y + own[k].height / 2)) - top;
    // How far the part has to be moved from its own corner for its cards to be where the reader has seen them.
    const away = own.flatMap(({ was }, k) => (was ? [{ x: was.x - points[k].x + left, y: was.y - points[k].y + top }] : []));
    const back = away.length ? { x: away.reduce((sum, p) => sum + p.x, 0) / away.length, y: away.reduce((sum, p) => sum + p.y, 0) / away.length } : null;
    return { members, points: points.map((p) => ({ x: p.x - left, y: p.y - top })), width, height, x: 0, y: 0, first: first >= 0, back };
  });
  drawn.sort((p, q) => Number(q.first) - Number(p.first) || Number(!!q.back) - Number(!!p.back) || q.width * q.height - p.width * p.height || p.members[0] - q.members[0]);
  const APART = 84, origin = drawn[0]?.back;
  drawn.forEach((part, index) => {
    const set = drawn.slice(0, index), xs = [0, ...set.map((other) => other.x + other.width + APART)], ys = [0, ...set.map((other) => other.y + other.height + APART)];
    let least = Infinity, best: Point = { x: 0, y: 0 };
    for (const y of ys) for (const x of xs) {
      if (set.some((other) => x < other.x + other.width + APART - 1 && other.x < x + part.width + APART - 1 && y < other.y + other.height + APART - 1 && other.y < y + part.height + APART - 1)) continue;
      const width = Math.max(x + part.width, ...set.map((other) => other.x + other.width)), height = Math.max(y + part.height, ...set.map((other) => other.y + other.height));
      const cost = Math.max(width / 1.5, height) + Math.min(width / 1.5, height) * 0.2 + (x + y) * 0.001 +
        (origin && part.back ? STAY * Math.hypot(part.back.x - origin.x - x, part.back.y - origin.y - y) : 0);
      if (cost < least) { least = cost; best = { x, y }; }
    }
    Object.assign(part, best);
    // Rows and columns that almost meet those already drawn are made to meet them.
    const near = (own: number[], others: number[]) => own.flatMap((value) => others.map((other) => other - value)).filter((away) => Math.abs(away) <= 40).sort((p, q) => Math.abs(p) - Math.abs(q));
    const placed = set.flatMap((other) => other.members.map((i) => middles[i])), clear = (x: number, y: number) => !set.some((other) => x < other.x + other.width + APART / 2 && other.x < x + part.width + APART / 2 && y < other.y + other.height + APART / 2 && other.y < y + part.height + APART / 2);
    const across = near(part.points.map((p) => p.x + part.x), placed.map((p) => p.x)).find((away) => clear(part.x + away, part.y));
    if (across) part.x += across;
    const down = near(part.points.map((p) => p.y + part.y), placed.map((p) => p.y)).find((away) => clear(part.x, part.y + away));
    if (down) part.y += down;
    part.members.forEach((i, k) => { middles[i] = { x: part.points[k].x + part.x, y: part.points[k].y + part.y }; });
  });
  return middles;
}
