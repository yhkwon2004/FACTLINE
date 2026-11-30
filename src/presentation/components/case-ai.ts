import type { DeviceCase, DeviceEvidence } from "../../domain/services/DeviceWorkspaceState";

/**
 * Names this case already established: people in analysed records and in
 * terms the user chose to mask. The engine accepts them without further
 * evidence, so a name it could not recognise once is recognised afterwards.
 */
export function caseKnownNames(item: Pick<DeviceCase, "evidence" | "conversation" | "events">) {
  const names = new Set<string>();
  const add = (value?: string | null) => {
    const name = value?.trim();
    if (name && /^(?:[가-힣]{2,4}|[A-Za-z][A-Za-z0-9]{1,24})$/.test(name)) names.add(name);
  };
  const fromRelations = (relations?: Array<{ mentions: Array<{ text: string; kind: string; ambiguous: boolean }> }>) => {
    for (const relation of relations ?? [])
      for (const mention of relation.mentions) if (mention.kind === "person" && !mention.ambiguous) add(mention.text);
  };
  for (const evidence of item.evidence) fromRelations(evidence.analysis?.relations);
  for (const turn of item.conversation ?? []) {
    fromRelations(turn.reply?.inspection.relations);
    for (const term of turn.hiddenTerms ?? []) add(term);
  }
  return [...names].slice(0, 200);
}

/** Records that have text but no analysis yet, in the order they were added. */
export function pendingAnalysis(item: Pick<DeviceCase, "evidence" | "locked">): DeviceEvidence[] {
  return item.locked ? [] : item.evidence.filter((e) => e.text.trim() && !e.analysis);
}
