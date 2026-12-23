import type { DiagramDocument } from "../../domain/services/DiagramDocument";
import type { Drawn } from "../../domain/services/DiagramView";

/** An edit of a map that is not saved, and the version of the map it was made on. */
export type DiagramDraft = { revision: number; document: DiagramDocument };
export type DiagramHistory = { past: DiagramDocument[]; future: DiagramDocument[] };

/**
 * What the screen of a map leaves behind for the next one: another tab or the way back takes the screen off the page,
 * but not what was done on it. By the id of the case. It holds what the records say in the open, so it is in memory
 * alone, and the vault empties it when it is locked.
 */
export const mapsLeft = new Map<string, { revision: number; history: DiagramHistory; draft: DiagramDraft | null; drawn: Drawn }>();
