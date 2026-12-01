/**
 * A small pattern language for writing many sentences as one line.
 *
 *   {a|b|c}      one of the alternatives, chosen at random; may be nested, and
 *                an empty alternative makes the part optional: {정말 |}
 *   {은|는}      a particle pair is not a choice: the form that agrees with the
 *                final sound of the word before it is used
 *   $name        replaced by a named value, or by a random one from a named list
 *
 * The same expander writes training questions and the replies they are answered
 * with, so every sentence the model learns from is one a person specified.
 */
import { hasFinal } from "../hangul";

/** closed-syllable form | open-syllable form */
const PARTICLES = new Set([
  "은|는", "이|가", "을|를", "과|와", "으로|로", "이에요|예요", "이야|야", "아|야", "이랑|랑", "이라고|라고",
  "이나|나", "이란|란", "이라서|라서", "이면|면", "이었|였", "이요|요", "이라는|라는", "이네요|네요", "이군요|군요", "이라|라", "이고|고", "이죠|죠",
]);

const MARK = "\u0001";

/** Does the text end in a sound that takes the closed form of a particle? */
function closedEnding(text: string, pair: string) {
  const last = text.replace(/[\s"'’”)\]]+$/, "").slice(-1);
  if (/[가-힣]/.test(last)) {
    // (으)로 takes "로" after ㄹ as well as after a vowel.
    if (pair === "으로|로" && (last.charCodeAt(0) - 0xac00) % 28 === 8) return false;
    return hasFinal(last);
  }
  // Digits and Latin letters by how they are read aloud.
  if (pair === "으로|로") return /[036]|[mnMN]$/.test(last);
  return /[013678]|[lmnrLMNR]$/.test(last);
}

function expandOnce(pattern: string, random: () => number, values: Record<string, string | readonly string[]>): string {
  let out = "";
  for (let i = 0; i < pattern.length; i++) {
    const char = pattern[i];
    if (char === "{") {
      // Find the matching brace and split the group at its top-level bars.
      let depth = 1;
      let j = i + 1;
      const parts: string[] = [];
      let start = j;
      for (; j < pattern.length && depth > 0; j++) {
        if (pattern[j] === "{") depth++;
        else if (pattern[j] === "}") depth--;
        else if (pattern[j] === "|" && depth === 1) {
          parts.push(pattern.slice(start, j));
          start = j + 1;
        }
      }
      if (depth !== 0) throw new Error("unbalanced braces in pattern: " + pattern);
      parts.push(pattern.slice(start, j - 1));
      const group = parts.join("|");
      if (PARTICLES.has(group)) out += MARK + group + MARK;
      else out += expandOnce(parts[Math.floor(random() * parts.length)], random, values);
      i = j - 1;
    } else if (char === "$") {
      const name = /^[A-Za-z_]+/.exec(pattern.slice(i + 1))?.[0];
      const value = name ? values[name] : undefined;
      if (!name || value === undefined) throw new Error("unknown value in pattern: " + pattern.slice(i, i + 20));
      const chosen = typeof value === "string" ? value : value[Math.floor(random() * value.length)];
      // A value may itself be a pattern.
      out += expandOnce(chosen, random, values);
      i += name.length;
    } else out += char;
  }
  return out;
}

/** Choose the particle forms now that the words before them are known. */
function agree(text: string) {
  let out = "";
  for (const [index, piece] of text.split(MARK).entries()) {
    if (index % 2 === 0) out += piece;
    else {
      const [closed, open] = piece.split("|");
      out += closedEnding(out, piece) ? closed : open;
    }
  }
  return out;
}

export type Values = Record<string, string | readonly string[]>;

/** One sentence from a pattern. */
export function expand(pattern: string, random: () => number, values: Values = {}) {
  return agree(expandOnce(pattern, random, values)).replace(/ {2,}/g, " ").trim();
}

/** Every sentence a pattern can produce, up to `limit`; for patterns without $values. */
export function expandAll(pattern: string, limit = 2000): string[] {
  const results = new Set<string>();
  const walk = (rest: string, built: string) => {
    if (results.size >= limit) return;
    const open = rest.indexOf("{");
    if (open < 0) {
      results.add(agree(built + rest).replace(/ {2,}/g, " ").trim());
      return;
    }
    let depth = 1;
    let j = open + 1;
    const parts: string[] = [];
    let start = j;
    for (; j < rest.length && depth > 0; j++) {
      if (rest[j] === "{") depth++;
      else if (rest[j] === "}") depth--;
      else if (rest[j] === "|" && depth === 1) {
        parts.push(rest.slice(start, j));
        start = j + 1;
      }
    }
    if (depth !== 0) throw new Error("unbalanced braces in pattern: " + rest);
    parts.push(rest.slice(start, j - 1));
    const head = built + rest.slice(0, open);
    const tail = rest.slice(j);
    const group = parts.join("|");
    if (PARTICLES.has(group)) walk(tail, head + MARK + group + MARK);
    else for (const part of parts) walk(part + tail, head);
  };
  walk(pattern, "");
  return [...results];
}
