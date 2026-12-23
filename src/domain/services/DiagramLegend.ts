/** What the colours and the marks on the map mean: only the ones that are on it. */
import { diagramRelations, type DiagramDocument, type DiagramRelation, type DiagramRole } from "./DiagramDocument";
import type { BoardNode } from "./DiagramLayout";
import { noteRoles, personRoles, relationInfo } from "./DiagramRoles";
import type { Route } from "./DiagramRouting";

export type LineMark = { kind: "solid" | "dashed" | "open" | "struck"; label: string };

export function legendOf(nodes: BoardNode[], routes: Route[], document: DiagramDocument): { kinds: DiagramRelation[]; roles: DiagramRole[]; marks: LineMark[] } {
  const edges = routes.flatMap((route) => route.edges);
  // A line whose colour was picked by hand, or that takes the colour of the role it ties to "나", is not listed as a kind.
  const kinds = diagramRelations.filter((kind) => edges.some((edge) => edge.relation === kind && edge.color === relationInfo[kind].color && document.edges[edge.id]?.color === undefined));
  const roles = [...personRoles, ...noteRoles].filter((role) => nodes.some((node) => node.role === role));
  const marks: LineMark[] = [];
  if (routes.some((route) => !route.dashed)) marks.push({ kind: "solid", label: "원문을 확인한 연결" });
  if (routes.some((route) => route.dashed)) marks.push({ kind: "dashed", label: "확인 전이거나 직접 그린 연결" });
  if (routes.some((route) => route.open && route.directed)) marks.push({ kind: "open", label: "전해 들은 말이나 예정" });
  if (routes.some((route) => route.struck)) marks.push({ kind: "struck", label: "하지 않았다는 진술" });
  return { kinds, roles, marks };
}
