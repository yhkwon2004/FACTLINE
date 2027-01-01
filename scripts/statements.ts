/**
 * Statements whose every act was marked by hand: who did it, to whom, how it is told and what sort of act it is.
 *
 * ai/data/statement-supervision.json and ai/data/statement-eval.json hold one statement to a line:
 *
 *   {"by":"W1","text":"남편이 생활비를 석 달째 안 줘요.","event":"금품·강요","acts":["안 줘요|남편 > 나°|payment fact neg"],"times":["석 달째|0|span"],"places":[]}
 *
 * An act is its predicate as written, who and whom, and its sort, the way it is told and "neg" where it is denied.
 * `>` runs from the subject to the other one, `<` the other way (맞았어요), `=` both ways (싸웠어요); ° marks whom the
 * clause leaves out, `-` a subject that is no one (비가 왔어요) and `?` one the statement does not tell. A time is its
 * words, the act it belongs to and what it says of it, with the date and the clock where they can be worked out from
 * 2026-12-20, the day every statement was written; a place is its words and its act. "asides", where a line has them, are
 * the acts told inside another clause (남편이 때린 걸 엄마가 봤어요), marked the same way.
 */
import { readFileSync } from "node:fs";
import type { Direction } from "../src/domain/ai/parties";

export type MarkedAct = { say: string; subj: string; subjHere: boolean; other: string | null; otherHere: boolean; dir: Direction | null; neg: boolean; as: string; kind: string };
export type MarkedTime = { say: string; act: number; role: string; date: string | null; clock: string | null };
/** `names`: in ai/data/harm-stories.json, the names people go by in the text; its acts are only those whose verb looks harmful, harm or not, and `*` marks a subject no two agreed on. */
export type MarkedText = { by: string; text: string; event: string; acts: MarkedAct[]; asides?: MarkedAct[]; names?: string[]; times: MarkedTime[]; places: Array<{ say: string; act: number }> };
type Line = { by: string; text: string; event: string; acts: string[]; asides?: string[]; names?: string[]; times: string[]; places: string[] };

/** The day the statements were written, which 어제 and 지난주 are counted from. */
export const WRITTEN_ON = "2026-12-20";

const someone = (word: string) => ({ name: word.replace(/°$/, ""), here: !word.endsWith("°") });
function actOf(line: string): MarkedAct {
  const [say, who, how] = line.split("|"), [kind, as, neg] = how.split(" ");
  const pair = /^(.+?) ([<>=]) (.+)$/.exec(who), subject = someone(pair?.[1] ?? who), other = pair ? someone(pair[3]) : null;
  return { say, subj: subject.name, subjHere: subject.here, other: other?.name ?? null, otherHere: !!other?.here, dir: (pair?.[2] as Direction | undefined) ?? null, neg: neg === "neg", as, kind };
}

export const parseStatements = (json: string): MarkedText[] =>
  (JSON.parse(json) as Line[]).map(({ asides, ...line }) => ({
    ...line,
    acts: line.acts.map(actOf),
    ...(asides ? { asides: asides.map(actOf) } : {}),
    times: line.times.map((time) => { const [say, act, role, date, clock] = time.split("|"); return { say, act: Number(act), role, date: date || null, clock: clock || null }; }),
    places: line.places.map((place) => { const [say, act] = place.split("|"); return { say, act: Number(act) }; }),
  }));
export const readStatements = (file: string) => parseStatements(readFileSync(file, "utf8"));

const written = (name: string, here: boolean) => name + (here ? "" : "°");
const lineOf = (a: MarkedAct) => `${a.say}|${written(a.subj, a.subjHere)}${a.other === null ? "" : ` ${a.dir} ${written(a.other, a.otherHere)}`}|${a.kind} ${a.as}${a.neg ? " neg" : ""}`;
export const formatStatements = (texts: readonly MarkedText[]) =>
  "[\n" + texts.map(({ by, text, event, acts, asides, times, places }) => JSON.stringify({
    by, text, event,
    acts: acts.map(lineOf), ...(asides ? { asides: asides.map(lineOf) } : {}),
    times: times.map((t) => [t.say, t.act, t.role, ...(t.date || t.clock ? [t.date ?? "", t.clock ?? ""] : [])].join("|").replace(/\|$/, "")),
    places: places.map((p) => `${p.say}|${p.act}`),
  } satisfies Line)).join(",\n") + "\n]\n";
