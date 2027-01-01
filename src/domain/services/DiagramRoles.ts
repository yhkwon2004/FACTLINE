/**
 * Roles, relation kinds and the layout that starts from the user ("나").
 *
 * A role is the user's own description of who a card stands for. The app sets
 * none of them except "나" for the first person of the user's own records, and
 * a role changes how a card looks, not what any record says or who is liable.
 */
import { isPlaced, loosened, withLines, type DiagramColor, type DiagramDocument, type DiagramRelation, type DiagramRole, type DiagramSilhouette } from "./DiagramDocument";
import type { BoardEdge, BoardNode, Point } from "./DiagramLayout";
import { captionBox, cardBox, inside, type Route } from "./DiagramRouting";
import { frameAround, isSourceFrame, placeCards, unstretched, type Wish } from "./StructureLayout";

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
  violence: { label: "신체·물건 피해", color: "rose" },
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
 * Lay the map out from "나": the centre card in the middle, the cards tied to it around it on the side of their role
 * (가해자 to the right, 피해자 to the left, 증인 above, 증거 and 사건 below), and everything further out near the card
 * it hangs from. Lines are drawn straight, and frames are refitted to their cards. Cards that the reader has seen
 * keep to the sides of each other they were on, where that reads well enough.
 */
export function meCentredDocument(drawn: { nodes: BoardNode[]; edges: BoardEdge[] }, document: DiagramDocument, wish?: Wish): DiagramDocument {
  const board = unstretched(drawn), next = withLines(document, "straight");
  const centre = centreOf(board.nodes, board.edges);
  if (!centre) return next;
  for (const { id } of board.edges) if (isPlaced(next.edges[id])) next.edges[id] = loosened(next.edges[id]);
  const tied = new Set(board.edges.flatMap((edge) => (edge.source === centre.id ? [edge.target] : edge.target === centre.id ? [edge.source] : [])));
  // A card with a role has a side, most of all when it is tied to the centre; a note sits below with the evidence.
  const side = (node: BoardNode) => node.role && node.role !== "me" ? { angle: roleInfo[node.role].angle, pull: tied.has(node.id) ? 3 : 1.4 }
    : node.kind === "note" && tied.has(node.id) ? { angle: 90, pull: 0.5 } : undefined;
  const at = placeCards(board.nodes, board.edges.map((edge) => ({ ...edge, route: "straight" as const })), next, centre, side, wish);
  for (const node of board.nodes) next.nodes[node.id] = { ...next.nodes[node.id], ...at.get(node.id)! };
  // A frame keeps its cards; one whose cards now lie far apart would cover the whole map, so it lets them go.
  const boxes = new Map(board.nodes.map((node) => [node.id, cardBox({ ...node, ...at.get(node.id)! })]));
  next.groups = next.groups.filter((group) => {
    const members = board.nodes.filter((node) => next.nodes[node.id]?.groupId === group.id);
    if (!members.length) return true;
    const frame = frameAround(members.map((node) => boxes.get(node.id)!));
    // The structure chart frames what one file says; round one person those frames only stand in the way.
    const own = isSourceFrame(group) && !members.some((node) => node.manual), others = board.nodes.some((node) => {
      const box = boxes.get(node.id)!;
      return next.nodes[node.id]?.groupId !== group.id && box.right > frame.x && box.left < frame.x + frame.width && box.bottom > frame.y && box.top < frame.y + frame.height;
    });
    if (own || others || frame.width > 10000 || frame.height > 10000) {
      for (const patch of Object.values(next.nodes)) if (patch.groupId === group.id) {
        // Cards of a frame made for the structure chart can be framed by it again.
        if (own) delete patch.groupId;
        else patch.groupId = null;
      }
      return false;
    }
    Object.assign(group, { ...frame, width: Math.max(180, frame.width), height: Math.max(150, frame.height) });
    return true;
  });
  // A frame without cards would seem to hold those that are laid out anew over it: it goes below the map.
  const holds = (group: { id: string }) => board.nodes.some((node) => next.nodes[node.id]?.groupId === group.id);
  const drawnOver = [...[...boxes.values()].map(({ left, bottom }) => ({ left, bottom })), ...next.groups.filter(holds).map((group) => ({ left: group.x, bottom: group.y + group.height }))];
  let left = Math.min(...drawnOver.map((one) => one.left));
  const under = Math.max(...drawnOver.map((one) => one.bottom)) + 60;
  for (const group of next.groups) if (!holds(group)) { Object.assign(group, { x: Math.round(left), y: Math.round(under) }); left += group.width + 40; }
  return next;
}

export type CardSide = "left" | "right" | "top" | "bottom";
/** A free place for a new card on one side of another: straight out from it, else a little to either side of that. It keeps off the lines and captions that are there, unless there is no room but on them. */
export function placeBeside(card: Point, side: CardSide, taken: Point[], routes: Route[] = []): Point {
  const level = side === "left" || side === "right", out = side === "left" || side === "top" ? -1 : 1;
  const spots = [1, 2, 3, 4, 5, 6].flatMap((step) => [0, 1, -1, 2, -2, 3, -3].map((across) => {
    const far = (level ? 360 : 240) * step * out, by = (level ? 200 : 240) * across;
    return level ? { x: card.x + far, y: card.y + by } : { x: card.x + by, y: card.y + far };
  })).filter((point) => !taken.some((other) => Math.abs(other.x - point.x) < CARD.width - 30 && Math.abs(other.y - point.y) < CARD.height - 35));
  const clear = spots.find((point) => {
    const box = { left: point.x - 100, right: point.x + 100, top: point.y - 76, bottom: point.y + 62 };
    return !routes.some((route) => {
      const said = captionBox(route);
      return route.segments.some(({ a, b }) => inside(a, b, box) > 0) || (route.caption.width > 0 && said.left < box.right && said.right > box.left && said.top < box.bottom && said.bottom > box.top);
    });
  });
  return clear ?? spots[0] ?? { x: card.x + (level ? out * 360 : 0), y: card.y + (level ? 0 : out * 240) };
}

/** A free place for a new card in `role` around the centre card: its role's side first, then round the ring. It keeps out of the frames, which nobody has put it in. */
export function placeAround(centre: Point, role: DiagramRole, taken: Point[], frames: DiagramDocument["groups"] = []): Point {
  const free = (point: Point) => !taken.some((other) => Math.abs(other.x - point.x) < CARD.width - 30 && Math.abs(other.y - point.y) < CARD.height - 15);
  const outside = (point: Point) => !frames.some((frame) => point.x + 100 > frame.x && point.x - 100 < frame.x + frame.width && point.y + 70 > frame.y && point.y - 76 < frame.y + frame.height);
  const spots = [1, 2, 3, 4].flatMap((ring) => [0, 30, -30, 60, -60, 90, -90, 120, -120, 150, -150, 180].map((offset) => {
    const angle = radians(roleInfo[role].angle + offset);
    return { x: Math.round((centre.x + Math.cos(angle) * RING * ring) / 20) * 20, y: Math.round((centre.y + Math.sin(angle) * RING * ring * 0.82) / 20) * 20 };
  })).filter(free);
  return spots.find(outside) ?? spots[0] ?? { x: centre.x + RING, y: centre.y + RING };
}
