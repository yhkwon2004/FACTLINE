/** What the colours and the marks on the map mean: only the ones that are on it. */
import { diagramRelations, type DiagramDocument, type DiagramRelation, type DiagramRole } from "./DiagramDocument";
import type { BoardEdge, BoardNode } from "./DiagramLayout";
import { noteRoles, personRoles, relationInfo } from "./DiagramRoles";
import { MIXED, type Route } from "./DiagramRouting";
import type { RelationshipMap } from "./RelationshipGraph";

export type LineMark = { kind: "solid" | "dashed" | "open" | "struck" | "guess"; label: string };
export type Legend = { kinds: DiagramRelation[]; /** A line that carries statements of several kinds. */ mixed: boolean; roles: DiagramRole[]; marks: LineMark[] };
/** What the legend calls a line of several kinds. */
export const MIXED_LABEL = "여러 종류를 묶은 선";

export function legendOf(nodes: BoardNode[], routes: Route[], document: DiagramDocument): Legend {
  const edges = routes.flatMap((route) => route.edges);
  // A line whose colour was picked by hand, or that takes the colour of the role it ties to "나", is not listed as a kind.
  const kinds = diagramRelations.filter((kind) => edges.some((edge) => edge.relation === kind && edge.color === relationInfo[kind].color && document.edges[edge.id]?.color === undefined));
  const roles = [...personRoles, ...noteRoles].filter((role) => nodes.some((node) => node.role === role));
  const marks: LineMark[] = [], unchecked = edges.some((edge) => edge.dashed && !edge.manual), drawn = edges.some((edge) => edge.manual);
  if (routes.some((route) => !route.dashed)) marks.push({ kind: "solid", label: "원문을 확인한 연결" });
  if (routes.some((route) => route.dashed)) marks.push({ kind: "dashed", label: unchecked && drawn ? "확인 전이거나 직접 그린 연결" : drawn ? "직접 그린 연결" : "원문 확인 전인 연결" });
  if (routes.some((route) => route.open && route.directed)) marks.push({ kind: "open", label: "전해 들은 말" });
  if (routes.some((route) => route.struck)) marks.push({ kind: "struck", label: "하지 않았다는 진술" });
  if (routes.some((route) => route.caption.rows.some((row) => row.guess))) marks.push({ kind: "guess", label: "문장에 없는 사람을 앞뒤 말로 이음(추정)" });
  return { kinds, mixed: routes.some((route) => route.color === MIXED), roles, marks };
}

/** How many statements of the records the user took off the map, with a card or alone. */
export const hiddenStatements = (graph: RelationshipMap, edges: BoardEdge[]) => graph.edges.length - edges.filter((edge) => !edge.manual).length;
/**
 * What a copy of the map says of itself under its title, since whoever gets it sees neither the records nor the app: when
 * it was made, how many of its statements were checked, and what is not on it.
 */
export function factsOf(graph: RelationshipMap, edges: BoardEdge[], made = new Date()): string[] {
  const told = edges.filter((edge) => !edge.manual), checked = told.filter((edge) => edge.confirmed).length, hidden = hiddenStatements(graph, edges), left = graph.totalRelations - graph.shownRelations;
  return [
    new Intl.DateTimeFormat("ko-KR", { dateStyle: "long", timeZone: "Asia/Seoul" }).format(made) + "에 만듦",
    ...(told.length ? [checked === 0 || checked === told.length ? `진술 ${told.length}개 모두 원문 확인${checked ? "" : " 전"}` : `진술 ${told.length}개 중 ${checked}개 원문 확인`] : []),
    ...(hidden > 0 ? [`숨긴 진술 ${hidden}개`] : []),
    ...(left > 0 ? [`다 그리지 못한 진술 ${left}개`] : []),
    ...(graph.offMap?.length ? [`관계도에 없는 문장 ${graph.offMap.length}개`] : []),
  ];
}
