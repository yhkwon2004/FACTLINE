/**
 * Roles, relation kinds and the layout that starts from the user ("나").
 *
 * A role is the user's own description of who a card stands for. The app sets
 * none of them except "나" for the first person of the user's own records, and
 * a role changes how a card looks, not what any record says or who is liable.
 */
import type { DiagramColor, DiagramDocument, DiagramRelation, DiagramRole, DiagramSilhouette } from "./DiagramDocument";
import type { BoardEdge, BoardNode, Point } from "./DiagramLayout";
import { placeCards } from "./StructureLayout";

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
 * it hangs from. Lines are drawn straight, and frames are refitted to their cards.
 */
export function meCentredDocument(board: { nodes: BoardNode[]; edges: BoardEdge[] }, document: DiagramDocument): DiagramDocument {
  const next = structuredClone(document);
  const centre = centreOf(board.nodes, board.edges);
  if (!centre) return next;
  for (const edge of board.edges) {
    const patch = { ...next.edges[edge.id], route: "straight" as const };
    delete patch.labelX; delete patch.labelY; delete patch.viaX; delete patch.viaY;
    next.edges[edge.id] = patch;
  }
  const tied = new Set(board.edges.flatMap((edge) => (edge.source === centre.id ? [edge.target] : edge.target === centre.id ? [edge.source] : [])));
  // A card with a role has a side, most of all when it is tied to the centre; a note sits below with the evidence.
  const side = (node: BoardNode) => node.role && node.role !== "me" ? { angle: roleInfo[node.role].angle, pull: tied.has(node.id) ? 3 : 1.4 }
    : node.kind === "note" && tied.has(node.id) ? { angle: 90, pull: 0.5 } : undefined;
  const at = placeCards(board.nodes, board.edges.map((edge) => ({ ...edge, route: "straight" as const })), next, centre, side);
  for (const node of board.nodes) next.nodes[node.id] = { ...next.nodes[node.id], ...at.get(node.id)! };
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
