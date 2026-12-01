/**
 * Subword tokenizer (byte-pair encoding), written from scratch.
 *
 * Text is split at spaces; each word starts with "▁" so spaces survive a round
 * trip. Inside a word, runs of letters are merged by learned byte-pair rules,
 * while digits and punctuation always stay single tokens, so a number is
 * copied digit by digit and never guessed as a whole.
 *
 * Anything can be encoded: a Hangul syllable the vocabulary never saw is
 * written as its conjoining jamo (which recompose on decoding), and any other
 * unknown character becomes <unk>. Control tokens, and the hint tokens that
 * tell the model what kind of message it is answering, are added by the caller
 * as ids and can never be produced from text, so a user cannot type one.
 */
export const SPECIALS = ["<bos>", "<usr>", "<bot>", "<ctx>", "<sep>", "<eot>", "<unk>"] as const;
export type Special = (typeof SPECIALS)[number];

const WORD = "▁";
/** Conjoining jamo: 19 initials, 21 vowels, 27 finals. A syllable in NFD is made of exactly these. */
const JAMO = [
  ...Array.from({ length: 19 }, (_, i) => String.fromCharCode(0x1100 + i)),
  ...Array.from({ length: 21 }, (_, i) => String.fromCharCode(0x1161 + i)),
  ...Array.from({ length: 27 }, (_, i) => String.fromCharCode(0x11a8 + i)),
];
const isSyllable = (char: string) => char >= "가" && char <= "힣";
/** Characters that byte-pair rules may join: Hangul, compatibility jamo (ㅋㅋ, ㅠㅠ) and Latin letters. */
const isLetter = (char: string) => isSyllable(char) || (char >= "ㄱ" && char <= "ㆎ") || /[A-Za-z]/.test(char);

export const normalizeText = (text: string) => text.normalize("NFC").replace(/\s+/g, " ").trim();

export type TokenizerData = {
  /** Single characters the vocabulary knows, besides the jamo and the word mark. */
  characters: string;
  /** Learned merges, in order, as pairs of token ids. */
  merges: Array<[number, number]>;
  /** Names of the hint tokens, which follow the control tokens. */
  hints?: string[];
};

export type Tokenizer = {
  size: number;
  /** Ids below this are control and hint tokens, never text. */
  reserved: number;
  special: Record<Special, number>;
  encode: (text: string) => number[];
  decode: (ids: ArrayLike<number>) => string;
  piece: (id: number) => string;
  /** The token of a hint, if the vocabulary has it. */
  hint: (name: string) => number | undefined;
  /** Characters as tokens before any merge. */
  spell: (characters: string[]) => number[];
  data: TokenizerData;
};

/** Cut a word (already prefixed with ▁) into the units byte-pair rules work on. */
function chunks(word: string): string[][] {
  const out: string[][] = [];
  let run: string[] = [];
  for (const char of word) {
    if (char === WORD || isLetter(char)) run.push(char);
    else {
      if (run.length) out.push(run);
      run = [];
      out.push([char]);
    }
  }
  if (run.length) out.push(run);
  return out;
}

export function createTokenizer(data: TokenizerData): Tokenizer {
  const hints = data.hints ?? [];
  /** Ids below this are never text: the control tokens and the hints. */
  const reserved = SPECIALS.length + hints.length;
  const pieces: string[] = [...SPECIALS, ...hints.map((name) => `<${name}>`), WORD, ...JAMO, ...data.characters];
  const ids = new Map<string, number>();
  pieces.forEach((piece, id) => ids.set(piece, id));
  const rank = new Map<string, number>();
  data.merges.forEach(([left, right], index) => {
    rank.set(left + "," + right, index);
    pieces.push(pieces[left] + pieces[right]);
  });
  const first = pieces.length - data.merges.length;
  const special = Object.fromEntries(SPECIALS.map((name, id) => [name, id])) as Record<Special, number>;
  const unknown = special["<unk>"];

  const base = (char: string): number[] => {
    const id = ids.get(char);
    if (id !== undefined && id >= reserved) return [id];
    // An unseen syllable is spelled with its jamo; anything else is unknown.
    if (isSyllable(char)) return [...char.normalize("NFD")].map((jamo) => ids.get(jamo) ?? unknown);
    return [unknown];
  };

  const cache = new Map<string, number[]>();
  const encodeWord = (word: string): number[] => {
    const cached = cache.get(word);
    if (cached) return cached;
    const out: number[] = [];
    for (const chunk of chunks(word)) {
      let tokens = chunk.flatMap(base);
      // Apply the earliest-learned merge that fits, until none does.
      while (tokens.length > 1) {
        let best = Infinity;
        let at = -1;
        for (let i = 0; i < tokens.length - 1; i++) {
          const r = rank.get(tokens[i] + "," + tokens[i + 1]);
          if (r !== undefined && r < best) {
            best = r;
            at = i;
          }
        }
        if (at < 0) break;
        const merged = first + best;
        const next: number[] = [];
        for (let i = 0; i < tokens.length; i++) {
          if (i < tokens.length - 1 && rank.get(tokens[i] + "," + tokens[i + 1]) === best) {
            next.push(merged);
            i++;
          } else next.push(tokens[i]);
        }
        tokens = next;
      }
      out.push(...tokens);
    }
    if (cache.size < 50_000) cache.set(word, out);
    return out;
  };

  return {
    size: pieces.length,
    reserved,
    special,
    data,
    spell: (characters) => characters.flatMap(base),
    piece: (id) => pieces[id] ?? "",
    hint: (name) => {
      const at = hints.indexOf(name);
      return at < 0 ? undefined : SPECIALS.length + at;
    },
    encode(text) {
      const clean = normalizeText(text);
      if (!clean) return [];
      return clean.split(" ").flatMap((word) => encodeWord(WORD + word));
    },
    decode(tokens) {
      let text = "";
      for (let i = 0; i < tokens.length; i++) {
        const id = tokens[i];
        text += id < reserved ? (id === unknown ? "□" : "") : pieces[id];
      }
      return text.split(WORD).join(" ").normalize("NFC").trim();
    },
  };
}

/**
 * Learn byte-pair merges from text. Characters seen fewer than `minCount`
 * times are left out of the vocabulary (they are then spelled with jamo or
 * become <unk>), so the model meets those tokens during training too.
 */
export function trainTokenizer(texts: Iterable<string>, vocabularySize: number, minCount = 3, hints: string[] = []): TokenizerData {
  const words = new Map<string, number>();
  const characterCounts = new Map<string, number>();
  for (const text of texts)
    for (const word of normalizeText(text).split(" ")) {
      if (!word) continue;
      words.set(word, (words.get(word) ?? 0) + 1);
      for (const char of word) characterCounts.set(char, (characterCounts.get(char) ?? 0) + 1);
    }
  const characters = [...characterCounts]
    .filter(([char, count]) => count >= minCount && char !== WORD && !JAMO.includes(char))
    .map(([char]) => char)
    .sort()
    .join("");
  const tokenizer = createTokenizer({ characters, merges: [], hints });
  const baseSize = tokenizer.size;

  // Each distinct chunk of letters, as token ids, with how often it occurs.
  const sequences: Array<{ tokens: number[]; count: number }> = [];
  const seen = new Map<string, number>();
  for (const [word, count] of words)
    for (const chunk of chunks(WORD + word)) {
      if (chunk.length < 2) continue;
      const key = chunk.join("");
      const index = seen.get(key);
      if (index !== undefined) sequences[index].count += count;
      else {
        seen.set(key, sequences.length);
        // Tokens of the chunk before any merge: known characters, jamo for unseen syllables.
        sequences.push({ tokens: tokenizer.spell(chunk), count });
      }
    }

  const merges: Array<[number, number]> = [];
  while (baseSize + merges.length < vocabularySize) {
    const pairs = new Map<number, number>();
    for (const { tokens, count } of sequences)
      for (let i = 0; i < tokens.length - 1; i++) {
        const key = tokens[i] * 65536 + tokens[i + 1];
        pairs.set(key, (pairs.get(key) ?? 0) + count);
      }
    let bestKey = -1;
    let bestCount = 1;
    for (const [key, count] of pairs) if (count > bestCount || (count === bestCount && bestKey >= 0 && key < bestKey)) {
      bestKey = key;
      bestCount = count;
    }
    if (bestKey < 0) break;
    const left = Math.floor(bestKey / 65536);
    const right = bestKey % 65536;
    const merged = baseSize + merges.length;
    merges.push([left, right]);
    for (const sequence of sequences) {
      const { tokens } = sequence;
      if (tokens.length < 2) continue;
      let changed = false;
      const next: number[] = [];
      for (let i = 0; i < tokens.length; i++) {
        if (i < tokens.length - 1 && tokens[i] === left && tokens[i + 1] === right) {
          next.push(merged);
          i++;
          changed = true;
        } else next.push(tokens[i]);
      }
      if (changed) sequence.tokens = next;
    }
  }
  return { characters, merges, hints };
}
