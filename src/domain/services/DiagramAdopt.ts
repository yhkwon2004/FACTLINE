/**
 * Fits a saved map to the records as they are read now. A map keeps what the user set under the id of a card or of a
 * statement, and ids change: a person gets one name for the whole case, a statement was numbered before it was known by
 * its words, the "나" drawn by hand turns up in the user's own records. What was set moves to today's id, once and in one
 * place, so that everything after it (the screen, a picture, a file for draw.io) finds it there.
 */
import { MOST_KEPT, type DiagramDocument, type DiagramEdgePatch, type DiagramNodePatch } from "./DiagramDocument";
import type { RelationshipMap } from "./RelationshipGraph";

/** A statement or its card by the number of the statement in its record, as maps used to know them. */
const NUMBERED = /^(?:action:)?(.+):r\d+(?:\.\d+)?$/;
export const isNumbered = (id: string) => NUMBERED.test(id);

/** One setting made of several: `now` says what it says, the earlier ones fill in what it leaves open. */
function joined<T extends { hidden?: boolean }>(now: T | undefined, before: T[]): T {
  const one = Object.assign({}, ...[...(now ? [now] : []), ...before].reverse()) as T;
  // Hidden under one of two names, somebody the user still sees under the other stays on the map.
  if (now ? !now.hidden : !before.every((patch) => patch.hidden)) delete one.hidden;
  return one;
}
/** Settings nothing on the map goes by, beyond the room there is for them: those that were made first. */
function beyond(patches: Record<string, unknown>, known: ReadonlySet<string>, most: number): string[] {
  const idle = Object.keys(patches).filter((id) => !known.has(id));
  return idle.slice(0, Math.max(0, idle.length - Math.max(0, most - known.size)));
}

/** The document with every setting under the id its card or statement has now; the same document if all of them are. */
export function adoptDiagram(graph: RelationshipMap, document: DiagramDocument): DiagramDocument {
  const cards = new Set([...graph.nodes, ...document.manualNodes].map(({ id }) => id)), statements = new Set([...graph.edges, ...document.manualEdges].map(({ id }) => id));
  const cardOf = new Map<string, string>(), statementOf = new Map<string, string>();
  for (const { id, aliases } of graph.nodes) for (const alias of aliases ?? []) if (!cards.has(alias) && !cardOf.has(alias)) cardOf.set(alias, id);
  for (const { id, alias } of graph.edges) if (alias && !statements.has(alias)) statementOf.set(alias, id);
  // "나" drawn by hand before a record of the user's own was there.
  const self = graph.nodes.find((node) => node.self), drawn = self && document.manualNodes.find(({ id }) => document.nodes[id]?.role === "me");
  if (self && drawn) { cardOf.set(drawn.id, self.id); cards.delete(drawn.id); }

  const nodes: Record<string, DiagramNodePatch> = { ...document.nodes }, edges: Record<string, DiagramEdgePatch> = { ...document.edges };
  let changed = false;
  const settle = <T extends { hidden?: boolean }>(patches: Record<string, T>, now: ReadonlyMap<string, string>, join: (now: T | undefined, before: T[]) => T) => {
    const before = new Map<string, T[]>();
    for (const [old, id] of now) if (patches[old]) { before.set(id, [...(before.get(id) ?? []), patches[old]]); delete patches[old]; }
    for (const [id, old] of before) { patches[id] = join(patches[id], old); changed = true; }
  };
  settle(nodes, cardOf, (now, before) => {
    const one = joined(now, before), stands = now ?? before[0];
    // Where a card stands and the frame it stands in go together.
    Object.assign(one, { x: stands.x, y: stands.y });
    if (stands.groupId === undefined) delete one.groupId; else one.groupId = stands.groupId;
    return one;
  });
  settle(edges, statementOf, joined);
  if (self && drawn) {
    const patch = nodes[self.id];
    if (patch.role === "me") delete patch.role;
    if (patch.label === undefined && drawn.label !== "나") patch.label = drawn.label;
  }
  const manualNodes = self && drawn ? document.manualNodes.filter((node) => node !== drawn) : document.manualNodes;
  const manualEdges = document.manualEdges.flatMap((edge) => {
    const source = cardOf.get(edge.source) ?? edge.source, target = cardOf.get(edge.target) ?? edge.target;
    if (source === edge.source && target === edge.target) return [edge];
    changed = true;
    if (source !== target) return [{ ...edge, source, target }];
    // Two cards that are one now need no line.
    delete edges[edge.id];
    statements.delete(edge.id);
    return [];
  });

  // A number no statement of its record goes by any more could only ever be taken for that of another one.
  const read = new Set(graph.shownRelations === graph.totalRelations ? graph.edges.map(({ evidenceId }) => evidenceId) : []);
  for (const patches of [nodes, edges]) for (const id of Object.keys(patches)) {
    const record = NUMBERED.exec(id)?.[1];
    if (record !== undefined && read.has(record) && !cards.has(id) && !statements.has(id)) { delete patches[id]; changed = true; }
  }
  for (const [patches, known, most] of [[nodes, cards, MOST_KEPT.nodes], [edges, statements, MOST_KEPT.edges]] as const) for (const id of beyond(patches, known, most)) { delete patches[id]; changed = true; }

  // A map laid out round one card used to say of each of its lines that it runs straight; one told later did not know.
  let { lines } = document;
  if (!lines && graph.edges.filter(({ id }) => edges[id]?.route === "straight").length > graph.edges.length / 2) {
    lines = "straight"; changed = true;
    for (const { id } of manualEdges) if (!edges[id]?.route) edges[id] = { ...edges[id], route: "elbow" };
    for (const [id, { route, ...patch }] of Object.entries(edges)) if (route === lines) { if (Object.keys(patch).length) edges[id] = patch; else delete edges[id]; }
  }
  return changed ? { ...structuredClone(document), nodes: structuredClone(nodes), edges: structuredClone(edges), manualNodes: structuredClone(manualNodes), manualEdges: structuredClone(manualEdges), ...(lines ? { lines } : {}) } : document;
}
