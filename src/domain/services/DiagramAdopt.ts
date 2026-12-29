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

type Taken = NonNullable<DiagramDocument["taken"]>[number];
const photoOf = (patch: DiagramNodePatch) => (patch.portrait ? `${patch.portrait.length}:${patch.portrait.slice(-24)}` : undefined);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/** Where a card can stand that has to make room for another: the nearest place beside it where none stands. */
function beside(at: { x: number; y: number }, others: Array<{ x: number; y: number }>): { x: number; y: number } {
  for (let ring = 1; ring <= 6; ring++) for (const [across, down] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]]) {
    const place = { x: at.x + across * ring * 300, y: at.y + down * ring * 220 };
    if (Math.abs(place.x) <= 20000 && Math.abs(place.y) <= 20000 && !others.some((other) => Math.abs(other.x - place.x) < 220 && Math.abs(other.y - place.y) < 190)) return place;
  }
  return at;
}
/**
 * 부장님 was taken for 김민수 부장, and then a record told of another 부장: what the user had set on the card of 부장님 goes back
 * to it, and 김민수 keeps what was set on 김민수.
 */
function givenBack(document: DiagramDocument, cards: ReadonlySet<string>): DiagramDocument {
  const again = (document.taken ?? []).filter(({ from }) => cards.has(from));
  if (!again.length) return document;
  const next = structuredClone(document);
  for (const { from, to, patch, keys, photo, lines } of again) {
    const now = next.nodes[to] as Record<string, unknown> | undefined, mine: Record<string, unknown> = { ...patch };
    if (now && patch) {
      if (photo && photoOf(now as DiagramNodePatch) === photo) { mine.portrait = now.portrait; delete now.portrait; }
      const place = keys.includes("x") && now.x === patch.x && now.y === patch.y;
      for (const key of keys) if (key !== "x" && key !== "y" && same(now[key], mine[key])) delete now[key];
      // Nothing but its place, which was the other's: it goes where a new card goes.
      if (place && Object.keys(now).every((key) => key === "x" || key === "y")) delete next.nodes[to];
      else if (place) Object.assign(now, beside(patch, Object.entries(next.nodes).filter(([id]) => id !== to && cards.has(id)).map(([, one]) => one)));
    }
    if (patch) next.nodes[from] = joined(next.nodes[from], [mine as DiagramNodePatch]);
    for (const { id, end } of lines ?? []) for (const edge of next.manualEdges) if (edge.id === id && edge[end] === to) edge[end] = from;
  }
  next.manualEdges = next.manualEdges.filter((edge) => edge.source !== edge.target);
  next.taken = next.taken!.filter(({ from }) => !cards.has(from));
  if (!next.taken.length) delete next.taken;
  return next;
}

/** The document with every setting under the id its card or statement has now; the same document if all of them are. */
export function adoptDiagram(graph: RelationshipMap, saved: DiagramDocument): DiagramDocument {
  const cards = new Set([...graph.nodes, ...saved.manualNodes].map(({ id }) => id)), document = givenBack(saved, cards), statements = new Set([...graph.edges, ...document.manualEdges].map(({ id }) => id));
  const cardOf = new Map<string, string>(), statementOf = new Map<string, string>();
  for (const { id, aliases } of graph.nodes) for (const alias of aliases ?? []) if (!cards.has(alias) && !cardOf.has(alias)) cardOf.set(alias, id);
  for (const { id, alias } of graph.edges) if (alias && !statements.has(alias)) statementOf.set(alias, id);
  // "나" drawn by hand before a record of the user's own was there.
  const self = graph.nodes.find((node) => node.self), drawn = self && document.manualNodes.find(({ id }) => document.nodes[id]?.role === "me");
  if (self && drawn) { cardOf.set(drawn.id, self.id); cards.delete(drawn.id); }

  const nodes: Record<string, DiagramNodePatch> = { ...document.nodes }, edges: Record<string, DiagramEdgePatch> = { ...document.edges };
  let changed = document !== saved;
  const settle = <T extends { hidden?: boolean }>(patches: Record<string, T>, now: ReadonlyMap<string, string>, join: (now: T | undefined, before: T[], old: string[], id: string) => T) => {
    const before = new Map<string, string[]>();
    for (const [old, id] of now) if (patches[old]) before.set(id, [...(before.get(id) ?? []), old]);
    for (const [id, old] of before) { const patched = old.map((one) => patches[one]); for (const one of old) delete patches[one]; patches[id] = join(patches[id], patched, old, id); changed = true; }
  };
  const taken = new Map<string, Taken>((document.taken ?? []).map((one) => [one.from, one]));
  /** A number no statement goes by again, and "나" drawn by hand is gone for good. */
  const returns = (id: string) => /^(?:person|organization):/.test(id) && !isNumbered(id);
  settle(nodes, cardOf, (now, before, old, id) => {
    const one = joined(now, before), stands = now ?? before[0];
    // Where a card stands and the frame it stands in go together.
    Object.assign(one, { x: stands.x, y: stands.y });
    if (stands.groupId === undefined) delete one.groupId; else one.groupId = stands.groupId;
    // What it has of each of them from now on, should the records tell them apart later.
    const had = new Set(Object.keys(now ?? {}));
    old.forEach((from, k) => {
      if (!returns(from)) return;
      const { portrait, ...patch } = before[k], keys = Object.keys(before[k]).filter((key) => !had.has(key) && key in one && (stands === before[k] || !["x", "y", "groupId"].includes(key)));
      keys.forEach((key) => had.add(key));
      for (const earlier of taken.values()) if (earlier.to === from) taken.set(earlier.from, { ...earlier, to: id });
      taken.delete(from);
      taken.set(from, { from, to: id, patch, keys: keys.filter((key) => key !== "portrait"), ...(portrait && keys.includes("portrait") ? { photo: photoOf(before[k]) } : {}) });
    });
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
    for (const end of ["source", "target"] as const) {
      const from = edge[end], to = cardOf.get(from);
      if (!to || !returns(from)) continue;
      const one: Taken = taken.get(from) ?? { from, to, keys: [] };
      taken.set(from, { ...one, lines: [...(one.lines ?? []), { id: edge.id, end }] });
    }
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
  if (!changed) return saved;
  const next: DiagramDocument = { ...structuredClone(document), nodes: structuredClone(nodes), edges: structuredClone(edges), manualNodes: structuredClone(manualNodes), manualEdges: structuredClone(manualEdges), ...(lines ? { lines } : {}) };
  if (taken.size) next.taken = structuredClone([...taken.values()].slice(-MOST_KEPT.taken)); else delete next.taken;
  return next;
}
