/**
 * The word lists of the spacing model's lattice (src/domain/ai/spacing-lattice.ts), from the two open dictionaries
 * scripts/train-names.ts reads. That script holds the dictionaries and calls this; nothing is read or written here.
 *
 * The lists of words.json answer another question (could this word be a name?), so they keep, of the words of three
 * and four syllables, only those a name could be cut from, and they list every ordinary word of two syllables, the
 * written forms of verbs among them. A reading of a sentence as words needs more than that and less:
 *   nouns3, nouns4      nouns of three and four syllables words.json leaves out (놀이터, 아이디어), and the places
 *                       of those lengths (베트남, 스타벅스)
 *   long                nouns and places of five and six syllables (아르바이트, 인도네시아, 우즈베키스탄)
 *   stems3, stems4      verb and adjective stems of three and four syllables (기다리, 부끄럽)
 *   endings             the endings a verb is written with often (고, 는데, 어요)
 *   rareEndings         those the dictionary counted but rarely (고라, 노라고): a reading may use one at a price
 *   often               the words of two syllables people write often (친구, 학교, 오늘)
 *   others              adverbs, conjunctions, pronouns, determiners and interjections of two to four syllables
 *   notNouns            the words of two syllables the dictionary knows only as a form of a verb or as an ending
 *                       (가져, 갔다, 는걸): the lattice reads verbs from their stems, so these head no particle
 *
 * Beside the lists it returns `unlisted`, which no list holds and the lattice never sees: single words of the
 * dictionary for the trainer of the spacing model to write into sentences (ai/data/unlisted-words.json).
 */
/** `kind` is the class the dictionary puts a proper noun in (인명, 지명); `type` says how it lists the entry (Compound: made of other entries). */
export type DictionaryEntry = { surface: string; tag: string; cost: number; kind?: string; type?: string };
export type SpacingWordsInput = {
  /** mecab-ko-dic: every entry written in one to six Hangul syllables, in the order of the dictionary. */
  entries: readonly DictionaryEntry[];
  /** open-korean-text: its nouns, and its verbs and adjectives as stems. */
  nouns: readonly string[];
  stems: readonly string[];
  /** open-korean-text: how often it met a word written (0.048 for the rarest, 0.66 for the most frequent). */
  writtenOften: ReadonlyMap<string, number>;
  /** words.json: its words of two, three and four syllables. */
  two: readonly string[];
  three: readonly string[];
  four: readonly string[];
  /** ai/data/places.json: the places written for this project (베트남, 스타벅스, 인도네시아). */
  places: readonly string[];
};

const HANGUL = /^[가-힣]+$/;
/** The cost mecab-ko-dic gives a noun, a verb stem and an adjective stem it has no count for. */
const UNCOUNTED_NOUN = 2788, UNCOUNTED_VERB = 3945, UNCOUNTED_ADJECTIVE = 4354;
/** A long noun open-korean-text alone lists is kept when it met the noun written this often. */
const LONG_NOUN_WRITTEN = 0.1;
/** A word of two syllables is written often when open-korean-text met it this often, or mecab-ko-dic counted it this cheap. */
const OFTEN_WRITTEN = 0.3, OFTEN_COST = 1500;
/** 자고, 가면, 하자: a noun this dear that is also a stem and its ending is written as the verb, not the noun. */
const RARE_NOUN_COST = 3500;
/** The dearest adverb and the dearest adnominal ending that count as written often. */
const ADVERB_COST = 3175, ADNOMINAL_COST = 1179;
/** Endings the dictionary lists only inside longer entries, or under another tag. */
const ENDINGS_BY_HAND = [
  "기", "음", "은", "는", "을", "던", "예요", "대요", "래요", "재요", "냬요", "대", "래", "재", "라니까", "으라니까", "다니까", "자니까", "냐니까", "지", "죠", "네", "요", "세요", "으세요", "거든", "거든요",
  "잖아", "잖아요", "더라", "구나", "군요", "네요", "고요", "나요", "까요", "을까", "을게", "을래", "을게요", "을래요", "던데", "던데요", "는데요", "자", "냐", "니", "나", "라", "어라", "아라", "으니", "으면", "으며",
  "으나", "으러", "러", "며", "면", "서", "다", "아", "어", "아요", "어요", "습니다", "습니까",
];
/** 이, 히, 리, 기, 우, 구, 추: what makes a verb the verb done to someone (쫓기, 잡히) or the verb someone is made to do (먹이, 태우). */
const VOICE = new Set(Array.from("이히리기우구추"));
/**
 * Of the words no list holds that the dictionary has no count for, one in this many is kept, by the syllables of the
 * word: about 1,400 of three and of four syllables, 300 of five and 140 of six.
 */
const UNLISTED_SHARE: Record<number, number> = { 3: 5, 4: 6, 5: 7, 6: 7 };
/**
 * FNV-1a over the UTF-16 units of a word, then mixed: which of the uncounted words are kept does not change from run
 * to run. The mix is what makes the share a share of every kind of word. The code of a syllable is 28 times its first
 * sound and vowel plus its final consonant, so the lowest bits of the plain hash follow the final consonants alone,
 * and one word in four chosen by them left out every word of four open syllables (the shape of most loan words).
 */
const hashOfWord = (word: string) => {
  let hash = 0x811c9dc5;
  for (let i = 0; i < word.length; i++) hash = Math.imul(hash ^ word.charCodeAt(i), 0x01000193);
  hash ^= hash >>> 15;
  hash = Math.imul(hash, 0x2c1b3c6d);
  hash ^= hash >>> 12;
  return hash >>> 0;
};
/** A first syllable needs this many places before their costs say anything about the syllable. */
const MANY_PLACES = 20;
/**
 * Which places the dictionary has a count for. It gives every place it has none for one cost (the one most places
 * share: 42,433 of 48,133), and a lower cost means the corpus it was trained on spoke of the place. Not where the
 * cost comes from the first syllable: every one of the 263 places that begin with 내 (내가면, 내간리, 내원리) sits
 * far below the shared cost whether anyone wrote of it or not, where of the next syllable's places one in seven does.
 */
export function countedPlaces(entries: readonly DictionaryEntry[]) {
  const places = entries.filter((entry) => entry.tag === "NNP" && entry.kind === "지명");
  const costs = new Map<number, number>();
  for (const { cost } of places) costs.set(cost, (costs.get(cost) ?? 0) + 1);
  const uncounted = [...costs].sort((a, b) => b[1] - a[1])[0]?.[0] ?? -Infinity;
  const tallies = new Map<string, { all: number; below: number }>();
  for (const { surface, cost } of places) {
    const tally = tallies.get(surface[0]) ?? { all: 0, below: 0 };
    tally.all++;
    if (cost < uncounted) tally.below++;
    tallies.set(surface[0], tally);
  }
  const costOfSyllable = new Set([...tallies].filter(([, { all, below }]) => all >= MANY_PLACES && 2 * below > all).map(([first]) => first));
  return { uncounted, costOfSyllable, isCounted: (surface: string, cost: number) => cost < uncounted && !costOfSyllable.has(surface[0]) };
}
/** Tags of a word that is a noun, an adverb, a pronoun or a root, alone or first in a contracted entry (NP+JX: 그건). */
const NOT_A_NOUN = /^(?:VV|VA|VX|VCP|VCN|XSV|XSA|EC|EF|EP|ETM|ETN)/;
/** The tags under which a word of two syllables stands on its own. */
const STANDING = ["NNG", "MAG", "NP", "MM", "MAJ", "IC", "NNB", "NNBC", "NR"];

const byFirst = (words: readonly string[]) => {
  const table: Record<string, string> = {};
  for (const word of [...words].sort()) table[word[0]] = (table[word[0]] ?? "") + word[1];
  return table;
};

export function spacingWords({ entries, nouns, stems, writtenOften, two, three, four, places }: SpacingWordsInput) {
  // ---- nouns and stems of three and four syllables ---------------------------------------------------------------
  const costsOf = (tags: readonly string[]) => {
    const table = new Map<string, number[]>();
    for (const entry of entries) {
      if (!tags.includes(entry.tag)) continue;
      const costs = table.get(entry.surface);
      if (costs) costs.push(entry.cost);
      else table.set(entry.surface, [entry.cost]);
    }
    return table;
  };
  const nounCosts = costsOf(["NNG"]), stemCosts = costsOf(["VV", "VA"]);
  const listedNouns = new Set(nouns.filter((word) => HANGUL.test(word)));
  const listedStems = new Set(stems.filter((word) => HANGUL.test(word)));
  const twoSet = new Set(two), threeSet = new Set(three), fourSet = new Set(four);
  // A noun the dictionary has a count for, on either side of the cost it gives the ones it has none for, or one
  // open-korean-text lists and met written. The 2,100 it prices above that cost and nothing else vouches for stay:
  // some lie across two ordinary words (도금액 in 양도 금액, 전화통 in 전화 통화), and run together those two then
  // stay one word. But most are words (자동화, 증가율, 가공식품, 모더니즘): without them one sentence in 28 that writes
  // such a word whole has it cut, against one in 1,400 with them, and run together a word starts inside one in
  // three, against one in 45.
  const longNouns = (size: number, have: ReadonlySet<string>) =>
    [
      ...new Set([
        ...[...nounCosts].filter(([word, costs]) => word.length === size && costs.some((cost) => cost !== UNCOUNTED_NOUN)).map(([word]) => word),
        ...[...listedNouns].filter((word) => word.length === size && (writtenOften.get(word) ?? 0) >= LONG_NOUN_WRITTEN),
      ]),
    ]
      .filter((word) => !have.has(word))
      .sort();
  // Places: the ones written for this project and the ones the corpus of the dictionary speaks of (포르투갈, 우즈베키스탄).
  // The lists of words.json keep a place only where a name could be cut from it, so the lattice read 베트남 as 베 and
  // 트남, and 인도네시아 as 인도네 and 시아. A place a person is named after, or named after a person, is a place all the
  // same (포르투갈, 요코하마, 핀란드, 시드니 are in the dictionary's list of people too).
  const people = new Set<string>();
  for (const entry of entries) if (entry.tag === "NNP" && entry.kind === "인명") people.add(entry.surface);
  const { isCounted } = countedPlaces(entries);
  const placeNames = new Set<string>(places.filter((word) => HANGUL.test(word)));
  for (const entry of entries) if (entry.tag === "NNP" && entry.kind === "지명" && isCounted(entry.surface, entry.cost)) placeNames.add(entry.surface);
  const placesOf = (size: number) => [...placeNames].filter((word) => word.length === size);
  const withPlaces = (size: number, have: ReadonlySet<string>) => [...new Set([...longNouns(size, have), ...placesOf(size).filter((word) => !have.has(word))])].sort();
  const nouns3 = withPlaces(3, threeSet), nouns4 = withPlaces(4, fourSet);
  const none: ReadonlySet<string> = new Set();
  const long = [...withPlaces(5, none), ...withPlaces(6, none)];
  const nouns3Set = new Set(nouns3);
  // 사과하, 걱정되, 무시당하: a noun with 하다 written on to it is read as the noun and the verb, not looked up.
  const onANoun = (stem: string) => {
    const noun = stem.replace(/(?:하|되|시키|당하)$/, "");
    return noun !== stem && (twoSet.has(noun) || threeSet.has(noun) || nouns3Set.has(noun));
  };
  // 내쫓기, 내맡기, 뒤덮이, 따라잡히: a verb the dictionary lists without a count is kept where it cannot be two words
  // written together. No verb follows 내 as a word of its own (the 내 that is a word stands before a noun), and a verb
  // either dictionary lists with 이, 히, 리, 기, 우, 구 or 추 after it is that verb as what is done to someone or what
  // someone is made to do. Without them the lattice read 내쫓겼어요 as 내 and 쫓겼어요.
  const isStem = (stem: string) => stemCosts.has(stem) || listedStems.has(stem);
  const oneWord = (stem: string) => stem[0] === "내" || (VOICE.has(stem[stem.length - 1]) && isStem(stem.slice(0, -1)));
  const longStems = (size: number) =>
    [...stemCosts]
      .filter(
        ([stem, costs]) =>
          stem.length === size && (costs.some((cost) => cost !== UNCOUNTED_VERB && cost !== UNCOUNTED_ADJECTIVE) || listedStems.has(stem) || oneWord(stem)) && !onANoun(stem),
      )
      .map(([stem]) => stem)
      .sort();
  const stems3 = longStems(3), stems4 = longStems(4);

  // ---- what the dictionary counted ----------------------------------------------------------------------------------
  /** tag → word → the lowest cost the dictionary gives the word under the tag. */
  const byTag = new Map<string, Map<string, number>>();
  for (const entry of entries) {
    let table = byTag.get(entry.tag);
    if (!table) byTag.set(entry.tag, (table = new Map()));
    table.set(entry.surface, Math.min(table.get(entry.surface) ?? Infinity, entry.cost));
  }
  const uncountedCosts = new Map<string, number>();
  /** The cost the dictionary gives an entry of the tag that it has no count for: the one most entries share. */
  const uncounted = (tag: string) => {
    let cost = uncountedCosts.get(tag);
    if (cost === undefined) {
      const counts = new Map<number, number>();
      for (const value of byTag.get(tag)?.values() ?? []) counts.set(value, (counts.get(value) ?? 0) + 1);
      cost = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? Infinity;
      uncountedCosts.set(tag, cost);
    }
    return cost;
  };
  /** The entries of the tag the dictionary counted, cheaper than `max` and of `sizes` syllables. */
  const counted = (tag: string, max = Infinity, sizes: readonly [number, number] = [1, 5]) => {
    const base = uncounted(tag);
    return [...(byTag.get(tag)?.entries() ?? [])].filter(([word, cost]) => Math.abs(cost - base) > 2 && cost < max && word.length >= sizes[0] && word.length <= sizes[1]).map(([word]) => word);
  };

  // ---- endings ------------------------------------------------------------------------------------------------------
  // An ending the dictionary counted more often than the ones it has no count for is written often (고, 는데, 어요); the
  // others it counted are rare (고라, 노라고). A rare ending of one syllable is as often an error of the count (내, 맨,
  // 새) and would make a word of any syllable, so only the longer ones are kept.
  const cheaper = (tag: string) => counted(tag, uncounted(tag));
  const oftenEndings = new Set([...cheaper("EC"), ...cheaper("EF"), ...counted("ETM", ADNOMINAL_COST), ...ENDINGS_BY_HAND]);
  const endings = [...oftenEndings].sort();
  const rareEndings = [...new Set([...counted("EC"), ...counted("EF")])].filter((ending) => !oftenEndings.has(ending) && ending.length >= 2).sort();

  // ---- words of two syllables ----------------------------------------------------------------------------------------
  const lowestCosts = new Map<string, number>();
  /** The lowest cost the dictionary counted for the word under a tag it stands alone with. */
  const lowest = (word: string) => {
    let cost = lowestCosts.get(word);
    if (cost === undefined) {
      cost = Infinity;
      for (const tag of STANDING) {
        const value = byTag.get(tag)?.get(word);
        if (value !== undefined && Math.abs(value - uncounted(tag)) > 2 && value < cost) cost = value;
      }
      lowestCosts.set(word, cost);
    }
    return cost;
  };
  const oneSyllableStems = new Set(["VV", "VA", "VX"].flatMap((tag) => counted(tag, Infinity, [1, 1])));
  /** 자고, 가면, 보기, 하자: a stem of one syllable and an ending written often. */
  const verbForm = (word: string) => oneSyllableStems.has(word[0]) && oftenEndings.has(word[1]);
  // A word people write often, unless it is the form of a verb that the dictionary counted as a rare noun: 자고 and
  // 하자 are written often as verbs, not as the nouns the lists hold.
  const often = two.filter((word) => ((writtenOften.get(word) ?? 0) >= OFTEN_WRITTEN && !(verbForm(word) && lowest(word) !== Infinity && lowest(word) >= RARE_NOUN_COST)) || lowest(word) < OFTEN_COST);
  const others = [...new Set(["MAG", "MAJ", "NP", "MM", "IC"].flatMap((tag) => counted(tag, tag === "MAG" ? ADVERB_COST : Infinity, [2, 4])))].sort();
  const tagsOf = new Map<string, string[]>();
  for (const entry of entries) {
    if (entry.surface.length !== 2) continue;
    const tags = tagsOf.get(entry.surface);
    if (tags) tags.push(entry.tag);
    else tagsOf.set(entry.surface, [entry.tag]);
  }
  const notNouns = two.filter((word) => tagsOf.get(word)?.every((tag) => NOT_A_NOUN.test(tag)) ?? false);

  // ---- single words no list holds -----------------------------------------------------------------------------------
  // Nouns the dictionary lists whole (알고리즘, 디프테리아, 포메라니안: not as a compound of its entries) but has no count
  // for, of three to six syllables, that neither words.json nor the lists above hold. They stand in for the loan words,
  // brands and places people write that no list ever will hold: the lattice reads each as shorter words (디프테 리아가),
  // and the model has to learn that such a reading is not to be trusted. No entry of the list of people is among
  // them. A share of the many there are is kept; the ones the dictionary counted are all in the lists above.
  const listedLong = new Set<string>([...three, ...four, ...nouns3, ...nouns4, ...long, ...others]);
  const unlistedSet = new Set<string>();
  for (const { surface, tag, type } of entries) {
    const share = UNLISTED_SHARE[surface.length];
    if (!share || tag !== "NNG" || type !== "*" || listedLong.has(surface) || people.has(surface) || hashOfWord(surface) % share !== 0) continue;
    unlistedSet.add(surface);
  }
  const unlisted = [...unlistedSet].sort();

  return {
    unlisted,
    lists: {
      nouns3: nouns3.join(""), nouns4: nouns4.join(""), long: long.join(" "), stems3: stems3.join(""), stems4: stems4.join(""),
      endings: endings.join(" "), rareEndings: rareEndings.join(" "), often: byFirst(often), others: others.join(" "), notNouns: byFirst(notNouns),
    },
    counts: {
      nouns3: nouns3.length, nouns4: nouns4.length, long: long.length, places: [3, 4, 5, 6].reduce((sum, size) => sum + placesOf(size).length, 0),
      stems3: stems3.length, stems4: stems4.length,
      endings: endings.length, rareEndings: rareEndings.length, often: often.length, others: others.length, notNouns: notNouns.length,
    },
    unlistedCounts: { words: unlisted.length, keptOneIn: UNLISTED_SHARE },
  };
}
