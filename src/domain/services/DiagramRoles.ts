/**
 * Roles, relation kinds and the layout that starts from the user ("나").
 *
 * A role is the user's own description of who a card stands for. The app sets
 * none of them except "나" for the first person of the user's own records, and
 * a role changes how a card looks, not what any record says or who is liable.
 */
import type { DiagramColor, DiagramDocument, DiagramRelation, DiagramRole, DiagramSilhouette } from "./DiagramDocument";
import type { BoardEdge, BoardNode, Point } from "./DiagramLayout";

type RoleInfo = {
  label: string;
  color: DiagramColor;
  silhouette: DiagramSilhouette;
  /** Which kind of card the role is offered for. */
  card: "person" | "note";
  /** Default wording of the line that ties a card added in this role to "나". */
  link: string;
  /** Where the role sits around "나", in degrees clockwise from the right. */
  angle: number;
};

export const roleInfo: Record<DiagramRole, RoleInfo> = {
  me: { label: "나", color: "blue", silhouette: "plain", card: "person", link: "", angle: 0 },
  perpetrator: { label: "가해자", color: "rose", silhouette: "hood", card: "person", link: "상대방", angle: 0 },
  victim: { label: "피해자", color: "mint", silhouette: "long", card: "person", link: "피해", angle: 180 },
  witness: { label: "증인", color: "violet", silhouette: "short", card: "person", link: "목격", angle: 270 },
  helper: { label: "조력자", color: "teal", silhouette: "suit", card: "person", link: "도움", angle: 225 },
  related: { label: "관련자", color: "slate", silhouette: "plain", card: "person", link: "관련", angle: 315 },
  evidence: { label: "증거", color: "amber", silhouette: "plain", card: "note", link: "증거", angle: 90 },
  incident: { label: "사건", color: "orange", silhouette: "plain", card: "note", link: "사건", angle: 135 },
};
export const personRoles = (Object.keys(roleInfo) as DiagramRole[]).filter((role) => roleInfo[role].card === "person");
export const noteRoles = (Object.keys(roleInfo) as DiagramRole[]).filter((role) => roleInfo[role].card === "note");

export const silhouetteLabels: Record<DiagramSilhouette, string> = {
  plain: "기본", short: "짧은 머리", long: "긴 머리", hood: "후드", suit: "정장", student: "학생",
};

export const relationInfo: Record<DiagramRelation, { label: string; color: DiagramColor }> = {
  payment: { label: "금전", color: "amber" },
  violence: { label: "신체·폭력", color: "rose" },
  threat: { label: "위협·폭언", color: "orange" },
  communication: { label: "연락·전달", color: "blue" },
  family: { label: "가족·친분", color: "violet" },
  work: { label: "업무·계약", color: "mint" },
  witness: { label: "목격·증언", color: "teal" },
  evidence: { label: "증거 연결", color: "slate" },
  other: { label: "그 밖의 관계", color: "slate" },
};

/** The relation kind of a line, from the kind the engine read in the sentence. */
export const relationOf = (kind: string): DiagramRelation => (kind in relationInfo ? (kind as DiagramRelation) : "other");

/** The relation kind a line to a card in this role starts with. */
export const roleRelation = (role: DiagramRole): DiagramRelation =>
  role === "witness" ? "witness" : role === "evidence" ? "evidence" : "other";

const RING = 400;
const CARD = { width: 250, height: 215 };
const radians = (degrees: number) => (degrees * Math.PI) / 180;
const turn = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);

/**
 * Angles for the cards of one ring. Each card sits as near as it can to the angle it prefers while `gap` degrees
 * stay between neighbours; a ring too full for that is spread evenly instead.
 */
function spread(preferred: number[], gap: number) {
  const count = preferred.length;
  if (!count) return [];
  const order = preferred
    .map((angle, index) => ({ angle: ((angle % 360) + 360) % 360, index }))
    .sort((a, b) => a.angle - b.angle || a.index - b.index);
  const angles = Array<number>(count);
  const evenly = () => {
    const step = 360 / count;
    let start = 0, least = Infinity;
    for (let candidate = 0; candidate < 360; candidate += 5) {
      let cost = 0;
      for (let k = 0; k < count; k++) cost += turn(candidate + k * step, order[k].angle) ** 2;
      if (cost < least) { least = cost; start = candidate; }
    }
    order.forEach((card, k) => { angles[card.index] = (start + k * step) % 360; });
    return angles;
  };
  if (count * gap >= 360) return evenly();
  // Cut the circle at its widest empty arc, so the cards form a line of rising angles.
  let cut = 0, widest = -1;
  for (let k = 0; k < count; k++) {
    // The last card's arc runs round to the first one: a whole turn when every card prefers the same angle.
    const arc = k + 1 < count ? order[k + 1].angle - order[k].angle : order[0].angle + 360 - order[k].angle;
    if (arc > widest) { widest = arc; cut = (k + 1) % count; }
  }
  const line = order.map((_, k) => {
    const card = order[(cut + k) % count];
    return { index: card.index, angle: card.angle + (cut + k >= count ? 360 : 0) };
  });
  // Least total move that keeps the gap: pool neighbours that would touch and place each pool around its mean.
  const pools: Array<{ sum: number; size: number }> = [];
  line.forEach((card, k) => {
    pools.push({ sum: card.angle - k * gap, size: 1 });
    while (pools.length > 1 && pools[pools.length - 2].sum / pools[pools.length - 2].size > pools[pools.length - 1].sum / pools[pools.length - 1].size) {
      const last = pools.pop()!;
      pools[pools.length - 1].sum += last.sum;
      pools[pools.length - 1].size += last.size;
    }
  });
  const placed: number[] = [];
  for (const pool of pools) for (let i = 0; i < pool.size; i++) placed.push(pool.sum / pool.size + placed.length * gap);
  if (placed[count - 1] - placed[0] > 360 - gap) return evenly();
  line.forEach((card, k) => { angles[card.index] = ((placed[k] % 360) + 360) % 360; });
  return angles;
}

/**
 * An angle for every card of a ring: the side a card prefers, and for a card with no preference the middle of the
 * widest arc still empty, so such cards fill the ring instead of crowding one side.
 */
function roomFor(sides: Array<number | undefined>) {
  const taken = sides.filter((side): side is number => side !== undefined).map((side) => ((side % 360) + 360) % 360);
  const free = sides.filter((side) => side === undefined).length;
  if (!taken.length) {
    let next = 0;
    return sides.map(() => (360 / sides.length) * next++);
  }
  const chosen: number[] = [];
  for (let k = 0; k < free; k++) {
    const sorted = [...taken].sort((a, b) => a - b);
    let from = sorted[sorted.length - 1], widest = sorted[0] + 360 - from;
    for (let i = 0; i + 1 < sorted.length; i++) if (sorted[i + 1] - sorted[i] > widest) { from = sorted[i]; widest = sorted[i + 1] - sorted[i]; }
    const middle = (from + widest / 2) % 360;
    taken.push(middle);
    chosen.push(middle);
  }
  let next = 0;
  return sides.map((side) => side ?? chosen[next++]);
}

/** The card the map starts from: "나" if there is one, else the person with the most lines. */
export function centreOf(nodes: BoardNode[], edges: Array<Pick<BoardEdge, "source" | "target">>) {
  const me = nodes.find((node) => node.role === "me");
  if (me) return me;
  const degree = new Map<string, number>();
  for (const edge of edges) for (const id of [edge.source, edge.target]) degree.set(id, (degree.get(id) ?? 0) + 1);
  return [...nodes].sort((a, b) =>
    Number(b.kind === "person") - Number(a.kind === "person") || (degree.get(b.id) ?? 0) - (degree.get(a.id) ?? 0))[0];
}

/**
 * Lay the map out from "나": the centre card in the middle, the cards tied to it on a ring around it grouped by
 * role (가해자 to the right, 피해자 to the left, 증인 above, 증거 and 사건 below), and everything further out on
 * the next rings near the card it hangs from. Lines are drawn straight, and frames are refitted to their cards.
 */
export function meCentredDocument(board: { nodes: BoardNode[]; edges: BoardEdge[] }, document: DiagramDocument): DiagramDocument {
  const next = structuredClone(document);
  const centre = centreOf(board.nodes, board.edges);
  if (!centre) return next;
  const adjacent = new Map<string, Set<string>>(board.nodes.map((node) => [node.id, new Set<string>()]));
  for (const edge of board.edges) {
    adjacent.get(edge.source)?.add(edge.target);
    adjacent.get(edge.target)?.add(edge.source);
  }
  const depth = new Map<string, number>([[centre.id, 0]]), parent = new Map<string, string>();
  const queue = [centre.id];
  for (const id of queue) for (const other of adjacent.get(id) ?? []) {
    if (depth.has(other)) continue;
    depth.set(other, depth.get(id)! + 1);
    parent.set(other, id);
    queue.push(other);
  }
  const deepest = Math.max(0, ...depth.values());
  const at = new Map<string, Point>([[centre.id, { x: 0, y: 0 }]]), angleOf = new Map<string, number>();
  // A card with a role has a side; a note sits below with the evidence; a person without a role goes where there is room.
  const prefers = (node: BoardNode) => (node.role ? roleInfo[node.role].angle : node.kind === "note" ? 90 : undefined);
  let radius = 0;
  // Cards with no path to the centre go on one more ring outside the rest.
  for (let ring = 1; ring <= deepest + 1; ring++) {
    const members = board.nodes.filter((node) => (depth.get(node.id) ?? deepest + 1) === ring);
    if (!members.length) continue;
    const sides = members.map((node) => (ring === 1 || !parent.has(node.id) ? prefers(node) : angleOf.get(parent.get(node.id)!)!));
    radius = Math.max(radius + RING, (members.length * (CARD.width + 30)) / (2 * Math.PI));
    const angles = spread(roomFor(sides), Math.min(60, (((CARD.width + 60) / radius) * 180) / Math.PI));
    members.forEach((node, index) => {
      angleOf.set(node.id, angles[index]);
      at.set(node.id, { x: Math.round(Math.cos(radians(angles[index])) * radius), y: Math.round(Math.sin(radians(angles[index])) * radius * 0.82) });
    });
  }
  for (const node of board.nodes) {
    const point = at.get(node.id)!;
    next.nodes[node.id] = { ...next.nodes[node.id], x: point.x, y: point.y };
  }
  for (const edge of board.edges) {
    const patch = { ...next.edges[edge.id], route: "straight" as const };
    delete patch.labelX; delete patch.labelY; delete patch.viaX; delete patch.viaY;
    next.edges[edge.id] = patch;
  }
  // A frame keeps its cards; one whose cards now lie far apart would cover the whole map, so it lets them go.
  next.groups = next.groups.filter((group) => {
    const members = board.nodes.filter((node) => next.nodes[node.id]?.groupId === group.id).map((node) => at.get(node.id)!);
    if (!members.length) return true;
    const left = Math.min(...members.map((p) => p.x)) - 130, right = Math.max(...members.map((p) => p.x)) + 130;
    const top = Math.min(...members.map((p) => p.y)) - 130, bottom = Math.max(...members.map((p) => p.y)) + 120;
    const others = board.nodes.some((node) => next.nodes[node.id]?.groupId !== group.id &&
      at.get(node.id)!.x > left && at.get(node.id)!.x < right && at.get(node.id)!.y > top && at.get(node.id)!.y < bottom);
    if (others || right - left > 10000 || bottom - top > 10000) {
      for (const patch of Object.values(next.nodes)) if (patch.groupId === group.id) patch.groupId = null;
      return false;
    }
    Object.assign(group, { x: left, y: top, width: Math.max(180, right - left), height: Math.max(150, bottom - top) });
    return true;
  });
  return next;
}

/** A free place for a new card in `role` around the centre card: its role's side first, then round the ring. */
export function placeAround(centre: Point, role: DiagramRole, taken: Point[]): Point {
  for (let ring = 1; ring <= 4; ring++) {
    for (const offset of [0, 30, -30, 60, -60, 90, -90, 120, -120, 150, -150, 180]) {
      const angle = radians(roleInfo[role].angle + offset);
      const point = { x: Math.round((centre.x + Math.cos(angle) * RING * ring) / 20) * 20, y: Math.round((centre.y + Math.sin(angle) * RING * ring * 0.82) / 20) * 20 };
      if (!taken.some((other) => Math.abs(other.x - point.x) < CARD.width - 30 && Math.abs(other.y - point.y) < CARD.height - 15)) return point;
    }
  }
  return { x: centre.x + RING, y: centre.y + RING };
}
