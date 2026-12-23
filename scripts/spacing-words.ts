/**
 * The word lists of the spacing model's lattice (src/domain/ai/spacing-lattice.ts), from the two open dictionaries
 * scripts/train-names.ts reads. That script holds the dictionaries and calls this; nothing is read or written here.
 *
 * The lists of words.json answer another question (could this word be a name?), so they keep, of the words of three
 * and four syllables, only those a name could be cut from, and they list every ordinary word of two syllables, the
 * written forms of verbs among them. A reading of a sentence as words needs more than that and less:
 *   nouns3, nouns4      nouns of three and four syllables words.json leaves out (놀이터, 아이디어), and the places and
 *                       everyday words of those lengths (베트남, 스타벅스, 견적서, 층간소음)
 *   long                nouns, places and everyday words of five and six syllables (아르바이트, 인도네시아, 월급명세서)
 *   stems3, stems4      verb and adjective stems of three and four syllables (기다리, 부끄럽)
 *   stemsLong           those of five and six (비아냥거리, 뒤집어씌우)
 *   endings             the endings a verb is written with often (고, 는데, 어요)
 *   rareEndings         those the dictionary counted but rarely (고라, 노라고) and open-korean-text or the list below vouches
 *                       for: a reading may use one at a price
 *   often               the words of two syllables people write often (친구, 학교, 오늘)
 *   seldom, seldomStems the words and the stems of two syllables the dictionary counted and met less often than it met
 *                       those it has no count for (이발, 서장, 이문; 어둡의 어두): dearer to a reading than the rest
 *   oftenStems          the stems of two syllables the dictionary met well more often than those it has no count for (나오, 지내, 만나)
 *   others              adverbs, conjunctions, pronouns, determiners and interjections of two to four syllables
 *   adverbs             those of them that are an adverb or a conjunction before all else (너무, 빨리, 그런데)
 *   notNouns            the words of two syllables the dictionary knows only as a form of a verb or as an ending
 *                       (가져, 갔다, 는걸), and what people write as one that is two words of one syllable or a verb and
 *                       its ending (할때, 두번, 웃는): the lattice reads verbs from their stems, so these head no particle
 *   roots               what is no word alone, and one with 하다, 거리다 or 스럽다 written on to it (흐릿, 뻐근, 시큰둥)
 *
 * Beside the lists it returns `unlisted`, which neither words.json nor the lists above hold: single words of the
 * dictionary for the trainer of the spacing model to write into sentences (ai/data/unlisted-words.json).
 */
import { compose, decompose, stemSyllables } from "../src/domain/ai/hangul";
import { isOneSyllableWord } from "../src/domain/ai/spacing-lattice";

/** `kind` is the class the dictionary puts a proper noun in (인명, 지명); `type` says how it lists the entry (Compound: made of other entries). */
export type DictionaryEntry = { surface: string; tag: string; cost: number; kind?: string; type?: string };
export type SpacingWordsInput = {
  /** mecab-ko-dic: every entry written in one to six Hangul syllables, in the order of the dictionary. */
  entries: readonly DictionaryEntry[];
  /** open-korean-text: its nouns, its verbs and adjectives as stems, and the endings of a verb. */
  nouns: readonly string[];
  stems: readonly string[];
  verbEndings: readonly string[];
  /** open-korean-text: how often it met a word written (0.048 for the rarest, 0.66 for the most frequent). */
  writtenOften: ReadonlyMap<string, number>;
  /** words.json: its stems of two syllables, and its words of two, three and four. */
  stemsOfTwo: readonly string[];
  two: readonly string[];
  three: readonly string[];
  four: readonly string[];
  /** ai/data/places.json: the places written for this project (베트남, 스타벅스, 인도네시아). */
  places: readonly string[];
  /** ai/data/everyday-words.json: the words of now written for this project (단톡방, 견적서, 층간소음). */
  everyday: readonly string[];
  /** The words of two syllables the same file picks out of those mecab-ko-dic took for rare (고소, 학대, 입금). */
  daily: readonly string[];
};

const HANGUL = /^[가-힣]+$/;
/** The cost mecab-ko-dic gives a noun, a verb stem and an adjective stem it has no count for. */
const UNCOUNTED_NOUN = 2788, UNCOUNTED_VERB = 4354, UNCOUNTED_ADJECTIVE = 3945;
/** A long noun open-korean-text alone lists is kept when it met the noun written this often, and one both dictionaries list when half as often. */
const LONG_NOUN_WRITTEN = 0.1, LONG_NOUN_OF_BOTH = 0.05;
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
/**
 * What the dictionary lists as an ending and is none: words of the lines it was counted from (누나, 사고, 문서, 음성),
 * and pieces of an ending and the word after it. Read as endings they make one word of 하나|문서를 and 갔는데|수다.
 */
const NOT_ENDINGS = new Set(
  ("건져 구두 그든 그든요 그리구 그만 꼬마 논고 누나 던지라 데여 문서 밖에 사고 사이다 수다 슈 애 애서 아따 아예 에다가 오만 와라 음성 음직 이란 자녀 쟤 얏 안다 아뇨 간디 으와 자아 " +
    "나이다 하고 지고 이나 이라 으로 에도 에다 가요 로고 서요 으이 외다 니다 러니 을새 어여 거고 거야").split(" "),
);
/**
 * Rare endings open-korean-text does not list, by hand: what was heard (더래, 랬는데, 자구), and those of a letter or a
 * petition (오니, 나마). The dictionary counted 673 rare endings, and 194 of them are a verb with an ending of its own
 * (나고, 좋아, 없는, 지나), which made one word of 소문이|나고 and 기분이|좋아 (이 and an ending, as in 학생이고).
 */
const RARE_ENDINGS_BY_HAND = new Set(
  ("더래 던대 댔다 댔지 랬다 랬는데 랬어 랬지 래서 래서요 래도 자면서 자구 자구나 잔다 잔다고 잖냐 잖은가 여야 여라 야죠 어야제 기나 기야 게든 는거야 는거라 는구 던거야 더라니 던데다가 련다고 면서라도 " +
    "습지 어선지 으니까요 으니깐요 은다 은데두 을거야 지라도 지언정 진대 야만 오니 오니까 오며 나마나 까나 까말까 락말락 고파 게들 는둥 냐며 든대 드니 는이 드래 다더라 다던 다던지 다든 다든가 다느냐 단들 " +
    "라든 란가 구서는 구선 고는 네라 니께 든고 거니 고만 고야 옵나이다").split(" "),
);
/**
 * 소문내, 짜증내, 고집부리, 상처받: a noun and the verb people write on to it. The dictionaries have the ones above all others
 * (화나, 겁내, 혼나, 욕먹) and leave these out.
 */
const NOUN_AND_VERB = (
  "소문내 짜증내 욕심내 생색내 신경질내 용기내 시간내 짜증나 정떨어지 큰일나 사고나 싸움나 난리나 결판나 거덜나 탄로나 웃음나 소름돋 신경쓰 귀기울이 흠집내 결론내 박살내 작살내 아작내 거덜내 혼쭐내 " +
  "소리지르 사기치 바람피우 바람피 담배피우 게으름피우 고집부리 욕심부리 말썽부리 투정부리 심술부리 난동부리 행패부리 꼬리치 나이먹 골탕먹 상처받 도와드리"
).split(" ");
/** A stem of two syllables is written often when mecab-ko-dic counted it this much cheaper than one it has no count for. */
const OFTEN_STEM = 300;
/** Verbs and adjectives of every day among those the dictionary prices above the ones it has no count for. */
const SAID_DAILY = new Set(
  ("가르 가보 갈라 갈리 감싸 거들 건들 겨루 격하 고르 관두 굴러 까맣 까불 깨지 꽃피 꿈꾸 꿈같 꿈틀 끝나 끝내 나대 나서 나오 나가 내걸 내달 내려 내몰 내보 내주 녹스 눈뜨 느껴 능하 다그 다하 닥치 달갑 달구 달라 달래 " +
    "담기 답하 당기 대들 덧붙 데리 데이 도맡 되살 두르 뒤섞 뒤틀 들려 들어 들이 따내 따라 때우 때려 떠보 떠오 떨이 뛰쳐 뜯기 말리 말하 망치 망하 맞기 맞물 맞잡 매달 맥없 머물 멍하 면하 못되 못쓰 묻히 물들 뭉치 뭐하 " +
    "미우 바라 바래 받들 받치 밤새 벌거 별나 병나 봐주 부딪 부릅 부비 불타 비비 비키 비틀 빨갛 빼내 빼놓 사먹 새우 설레 성나 세우 속되 수없 숨쉬 스미 신나 싸돌 아니 안되 앉히 알리 어기 얽매 없다 여리 열받 오가 " +
    "욕하 우기 원하 익히 일하 자르 잘되 잘리 잘살 잘하 잠들 잠자 잡히 재우 저물 정들 줄서 즐거 지르 지치 지켜 질리 짜이 참되 청하 처지 커지 켜지 탓하 태우 튀기 트이 편하 펴보 합하 해먹 해지 허물 험하 혼나 혼내 화나 " +
    "화내 휘감 휩싸 휩쓸 흔들 힘없 힘있 힘드 드나 되풀 담구 접어 시켰").split(" "),
);
/** 주, 두, 버리, 놓: a verb that helps the one before it. The standard writes the two apart (맡겨 주다, 던져 두다), though a dictionary may list them as one. */
const HELPING = new Set("주 두 버리 놓 대 달 드리 있 계시 말 치우".split(" "));
/** 들이닥치다, 휘말리다, 짓밟다, 엿듣다, 되돌리다: what is written on to the front of a verb and is no word there. */
const PREFIXES = "내리 들이 내 늦 덧 되 뒤 드 들 맞 빗 설 엇 엿 짓 처 치 헛 휘 휩".split(" ");
/** 쓰러뜨리다, 기름지다, 방정맞다, 심술궂다, 보람차다, 끄덕이다: what is written after a word to make a verb of it and is no verb there. */
const BOUND = new Set("뜨리 트리 지 맞 궂 차 이".split(" "));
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
/** Adverbs of two syllables people say every day that the dictionary counted as dearer than ADVERB_COST. */
const ADVERBS_BY_HAND = "빨리 어서 괜히 암튼 급히 엄청 힘껏 훌쩍 이따 겨우 애초 워낙 차마 절대 몽땅 부쩍 바싹 결국 곧장 듬뿍 절로 편히 속히 감히 그닥 대빵 재차 어쩜 졸라 존나 두서없이 스스럼없이 어처구니없이 터무니없이 볼품없이 서슴없이 형편없이 유례없이 남김없이 힘없이 말없이 아낌없이 하염없이 꼼짝없이".split(" ");
/** 오랜만에, 어떡해: said whole, and neither dictionary has them (or has them under a tag of a sentence). */
const SAID_WHOLE = "오랜만에 어떡해 어떻해 어뜩해 어쩐대 그러게 그러게요 오냐".split(" ");
/** 가장, 잘못, 비단: adverbs that are as good nouns (우리 집 가장이, 제 잘못이에요). */
const NOUNS_TOO = new Set("가장 잘못 비단 일체 이즘".split(" "));
/** 에 따라, 에 또, 이 라: listed as cries, and pieces of a particle and the word after it. */
const NOT_CRIES = new Set("적어두 한번도 안중에 에따 에또 이라 이바라 이애 이웨 이이 아나 아두 아요 아함 십팔 따다 머지 옳다 맞았어 까짓거 나원 나참 오와".split(" "));
/**
 * 두번, 몇명, 십년; 할때, 할말, 될일; 년전, 일째, 억원; 내몸, 저때, 너랑: written together often enough for open-korean-text to have
 * met them, and two words, or a word and its particle, all the same.
 */
const PIECES = [/^[한두세네몇열십일][번개명분달년살시장권끼컷푼눈손탕켠리]$/, /^[할될갈살쓸딸][때말일거수]$/, /^[년월일억][전째뒤들정달원도]$/, /^[내저이그][몸옆곁캐눈때말밤안]$/, /^(?:너[두랑]|는[분거]|된거|날들|개들|분[들께]|일들|지들|물안|눈밑|시쯤|님들|님도)$/];
/**
 * 좀해, 이써, 열수: written together often enough, or listed by mistake, and no word: two words (좀 해, 그 일), the way 있어 is written in
 * a chat, or a word so rare next to what people mean by the syllables (열 수, 살 수). None is read as a word.
 */
const NOT_WORDS = new Set(
  ("좀해 잘안 안와 나좀 와토 어그 지한 그일 이일 저일 이써 이씽 이짤 와준 가가 가질 가실 가물 나기 도름 제친 기것 간만 이토 에비 용이 열수 살수 갈수 할수 될수 볼수 올수 쓸수 알수 줄수 풀수 팔수 놀수 들수 울수 " +
    "신어머니 신아버지 남은돈 타고집 한마음 도하기 가가방").split(" "),
);
/**
 * 친구가|발로, 끌고|가서, 와서|장을, 이상한|글을: nouns whose two syllables are, in what people write here, far more often a particle or an ending and
 * the start of the next word. The dictionary counted them in newspapers; the lattice reads them as seldom written.
 */
const OFTEN_TWO_WORDS = "가발 고가 서장 서문 한글".split(" ");
/** Tags of a word that is a noun, an adverb, a pronoun or a root, alone or first in a contracted entry (NP+JX: 그건). */
const NOT_A_NOUN = /^(?:VV|VA|VX|VCP|VCN|XSV|XSA|EC|EF|EP|ETM|ETN)/;
/** The tags under which a word of two syllables stands on its own. */
const STANDING = ["NNG", "MAG", "NP", "MM", "MAJ", "IC", "NNB", "NNBC", "NR"];

const byFirst = (words: readonly string[]) => {
  const table: Record<string, string> = {};
  for (const word of [...words].sort()) table[word[0]] = (table[word[0]] ?? "") + word[1];
  return table;
};

export function spacingWords({ entries, nouns, stems, verbEndings, writtenOften, stemsOfTwo, two, three, four, places, everyday, daily }: SpacingWordsInput) {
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
        ...[...nounCosts].filter(([word, costs]) => word.length === size && (costs.some((cost) => cost !== UNCOUNTED_NOUN) || (writtenOften.get(word) ?? 0) >= LONG_NOUN_OF_BOTH)).map(([word]) => word),
        ...[...listedNouns].filter((word) => word.length === size && (writtenOften.get(word) ?? 0) >= LONG_NOUN_WRITTEN),
      ]),
    ]
      .filter((word) => !have.has(word) && !NOT_WORDS.has(word))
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
  // 문자기록, 이혼소송, 계좌번호: two words of two syllables or more run together are read as the two, which is how they are
  // written as often as not. What is kept is what the lattice has no such reading of (견적서, 단톡방, 층간소음).
  const everydaySet = new Set(everyday);
  const inTheLists = (word: string) => everydaySet.has(word) || (word.length === 2 ? twoSet.has(word) && nounCosts.has(word) : threeSet.has(word) || (nounCosts.has(word) && word.length === 3) || listedNouns.has(word));
  const madeOfWords = (word: string): boolean =>
    [2, 3].some((size) => word.length >= size + 2 && inTheLists(word.slice(0, size)) && (inTheLists(word.slice(size)) || madeOfWords(word.slice(size))));
  const written = everyday.filter((word) => HANGUL.test(word) && !madeOfWords(word));
  const withPlaces = (size: number, have: ReadonlySet<string>) =>
    [...new Set([...longNouns(size, have), ...[...placesOf(size), ...written.filter((word) => word.length === size)].filter((word) => !have.has(word))])].sort();
  const nouns3 = withPlaces(3, threeSet), nouns4 = withPlaces(4, fourSet);
  const none: ReadonlySet<string> = new Set();
  const long = [...withPlaces(5, none), ...withPlaces(6, none)];
  const nouns3Set = new Set(nouns3), nouns4Set = new Set(nouns4);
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
  // 새) and would make a word of any syllable, so only the longer ones are kept, and of those the ones a second list
  // of endings has as well: seven in ten of the rare ones are errors of the count too.
  const cheaper = (tag: string) => counted(tag, uncounted(tag));
  const oftenEndings = new Set([...cheaper("EC"), ...cheaper("EF"), ...counted("ETM", ADNOMINAL_COST), ...ENDINGS_BY_HAND].filter((ending) => !NOT_ENDINGS.has(ending)));
  const endings = [...oftenEndings].sort();
  const vouchedFor = new Set([...verbEndings, ...RARE_ENDINGS_BY_HAND]);
  const rareEndings = [...new Set([...counted("EC"), ...counted("EF")])]
    .filter((ending) => !oftenEndings.has(ending) && ending.length >= 2 && vouchedFor.has(ending) && !NOT_ENDINGS.has(ending))
    .sort();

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
  const often = two.filter((word) => !OFTEN_TWO_WORDS.includes(word) && (((writtenOften.get(word) ?? 0) >= OFTEN_WRITTEN && !(verbForm(word) && lowest(word) !== Infinity && lowest(word) >= RARE_NOUN_COST)) || lowest(word) < OFTEN_COST));
  // 이발, 서장, 가집: what the dictionary counted as the word and met less often than an entry it has no count for, under
  // every tag the word stands alone with. Many lie across the particle of one word and the next (학생이|발로, 가서|장을).
  const metLess = (word: string, tags: readonly string[]) => {
    const costs = tags.flatMap((tag) => { const cost = byTag.get(tag)?.get(word); return cost === undefined ? [] : [cost - uncounted(tag)]; });
    return costs.length > 0 && costs.every((over) => over > 2);
  };
  // An adverb of three syllables or more is an adverb however seldom the dictionary met it (슬그머니, 섣불리). The ones made with 히,
  // 스레 and 적으로, and those said twice (확실히, 걱정스레, 노골적으로, 힐끔힐끔), the lattice makes itself.
  const longAdverbs = counted("MAG", uncounted("MAG"), [3, 5]).filter((word) => !/(?:히|스레|적으로|없이|[하롭되]게)$/.test(word) && !(word.length === 4 && word.slice(0, 2) === word.slice(2)));
  const others = [...new Set([...["MAG", "MAJ", "NP", "MM", "IC"].flatMap((tag) => counted(tag, tag === "MAG" ? ADVERB_COST : Infinity, [2, 4])), ...longAdverbs, ...ADVERBS_BY_HAND, ...SAID_WHOLE])].filter((word) => !NOT_CRIES.has(word) && word !== "간만에").sort();
  const tagsOf = new Map<string, string[]>();
  for (const entry of entries) {
    if (entry.surface.length > 4) continue;
    const tags = tagsOf.get(entry.surface);
    if (tags) tags.push(entry.tag);
    else tagsOf.set(entry.surface, [entry.tag]);
  }
  /** The lowest cost of the word under the tags, or Infinity. */
  const cheapestAs = (word: string, tags: readonly string[]) => Math.min(...tags.map((tag) => byTag.get(tag)?.get(word) ?? Infinity));
  // 너무 is also listed as a noun and 다시 as a stem, each far dearer: what the dictionary met as an adverb first of all is one.
  const adverbs = others.filter((word) => {
    const adverb = cheapestAs(word, ["MAG", "MAJ"]), other = cheapestAs(word, ["NNG", "NNB", "NP", "NR", "MM", "IC"]);
    return adverb < Infinity && !NOUNS_TOO.has(word) && (word === "이제" || ADVERBS_BY_HAND.includes(word) || (other >= UNCOUNTED_NOUN ? adverb < other : adverb + 1000 <= other));
  });
  /** No dictionary entry, nobody wrote it down for this project, and it reads as two words or as a verb and its ending. */
  const isPiece = (word: string) => !tagsOf.has(word) && !everydaySet.has(word) && (verbForm(word) || PIECES.some((piece) => piece.test(word)));
  const notNouns = two.filter((word) => NOT_WORDS.has(word) || isPiece(word) || (tagsOf.get(word)?.every((tag) => NOT_A_NOUN.test(tag)) ?? false));

  const notNounSet = new Set(notNouns);
  const known = new Set([...everyday, ...daily]);
  const seldom = two.filter((word) => !notNounSet.has(word) && (OFTEN_TWO_WORDS.includes(word) || (!known.has(word) && metLess(word, STANDING))));
  const seldomStems = stemsOfTwo.filter((stem) => !SAID_DAILY.has(stem) && metLess(stem, ["VV", "VA", "VX"]));

  const oftenStems = stemsOfTwo.filter((stem) => ["VV", "VA", "VX"].some((tag) => (byTag.get(tag)?.get(stem) ?? Infinity) < uncounted(tag) - OFTEN_STEM));

  // ---- stems of three syllables and more ----------------------------------------------------------------------------
  // 사과하, 걱정되, 무시당하, 고통스럽: a noun with 하다 or 스럽다 written on to it is read as the noun and the verb, not looked up.
  const nounOf = (word: string) => twoSet.has(word) || threeSet.has(word) || nouns3Set.has(word) || fourSet.has(word) || nouns4Set.has(word);
  const onANoun = (stem: string) => {
    const noun = stem.replace(/(?:하|되|시키|당하|스럽|롭)$/, "");
    return noun !== stem && nounOf(noun);
  };
  const isStem = (stem: string) => stemCosts.has(stem) || listedStems.has(stem);
  /** 돌려, 맞받아, 뒤집어, 몰라: the form a verb the dictionaries list takes before another verb. */
  const isOpenForm = (word: string) => {
    const last = word[word.length - 1], head = word.slice(0, -1), jamo = decompose(last), before = head ? decompose(head[head.length - 1]) : undefined;
    if (!jamo || jamo.final) return false;
    const bent = (final: string) => head.slice(0, -1) + compose(before!.initial, before!.vowel, final);
    if (before && (last === "어" || last === "아") && (isStem(head) || (before.final === "ㄹ" && isStem(bent("ㄷ"))) || (before.final === "" && isStem(bent("ㅅ"))))) return true;
    if (before && (last === "워" || last === "와") && before.final === "" && isStem(bent("ㅂ"))) return true;
    if (before && (last === "라" || last === "러") && before.final === "ㄹ" && isStem(bent("") + "르")) return true;
    return stemSyllables(last).some((stem) => (stem === last ? "ㅏㅓㅐㅔㅕ".includes(jamo.vowel) && isStem(word) : isStem(head + stem)));
  };
  const standingWords = new Set(others), longSet = new Set(long);
  /** Can the syllables stand before a verb as a word of their own: a noun, an adverb, or a verb with an ending? */
  const standsAlone = (word: string) =>
    (word.length === 1 ? isOneSyllableWord(word) : nounOf(word) || longSet.has(word) || standingWords.has(word)) ||
    isOpenForm(word) || [1, 2].some((size) => word.length > size && oftenEndings.has(word.slice(-size)) && isStem(word.slice(0, -size)));
  // Verbs the dictionary lists without a count (휘말리, 집적거리, 돌려받, 비아냥거리: eight in ten of its stems this long) are
  // kept where they cannot be, or are not written as, two words. Without them the lattice read each as shorter words, and
  // of 387 verbs people testify with one in nine was cut in a sentence written without spaces (휘 말렸어요, 집적 거렸어요,
  // 못 돌려 받았어요, 들이 닥쳤어요). They are:
  //  - 들이닥치, 휘말리, 짓밟히, 내쫓기: a verb with a prefix. (The 내 that is a word stands before a noun, never a verb.)
  //  - 쓰러뜨리, 기름지, 방정맞, 끄덕이: a word and what makes a verb of it.
  //  - 뒤덮이, 따라잡히: a verb with 이, 히, 리, 기, 우, 구 or 추 after it is that verb as what is done to someone or what
  //    someone is made to do.
  //  - 집적거리, 빈정거리, 집적대: 거리다 is no verb alone, nor is the 대다 that takes its place.
  //  - 돌려받, 깎아내리, 뒤집어씌우, 째려보: a verb in its 어 form and another that does not merely help it.
  //  - 업신여기, 윽박지르, 접질리: cut anywhere, what is left is not two words. Most syllables are a word to the
  //    dictionary (윽, 접); here a word of one syllable is one the lattice has.
  const oneWord = (stem: string) => {
    if (PREFIXES.some((prefix) => stem.startsWith(prefix) && isStem(stem.slice(prefix.length)))) return true;
    if (VOICE.has(stem[stem.length - 1]) && isStem(stem.slice(0, -1))) return true;
    if (stem.endsWith("거리") || (stem.endsWith("대") && isStem(stem.slice(0, -1) + "거리"))) return true;
    let two = false;
    for (let at = 1; at < stem.length; at++) {
      const head = stem.slice(0, at), tail = stem.slice(at);
      if (BOUND.has(tail) || !isStem(tail)) continue;
      if (!HELPING.has(tail) && isOpenForm(head)) return true;
      if (standsAlone(head)) two = true;
    }
    return !two;
  };
  const longStems = (size: number) => [...new Set([...listedLongStems(size), ...NOUN_AND_VERB.filter((stem) => stem.length === size)])].sort();
  const listedLongStems = (size: number) =>
    [...stemCosts]
      .filter(
        ([stem, costs]) =>
          stem.length === size && (costs.some((cost) => cost !== UNCOUNTED_VERB && cost !== UNCOUNTED_ADJECTIVE) || listedStems.has(stem) || oneWord(stem)) && !onANoun(stem),
      )
      .map(([stem]) => stem);
  const stems3 = longStems(3), stems4 = longStems(4), stemsLong = [...longStems(5), ...longStems(6)];

  // ---- roots --------------------------------------------------------------------------------------------------------
  // 흐릿, 뻐근, 시큰둥: no word alone, so neither a noun of words.json nor one of the lists above. Without them the lattice read
  // 흐릿한데 as 흐릿 and 한데, and 허리가뻐근해서 as 허리, 가뻐 and 근해서.
  const roots = [...(byTag.get("XR")?.keys() ?? [])].filter((word) => word.length >= 2 && word.length <= 5 && !(word.length === 2 ? twoSet.has(word) && !notNounSet.has(word) : nounOf(word))).sort();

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
      nouns3: nouns3.join(""), nouns4: nouns4.join(""), long: long.join(" "), stems3: stems3.join(""), stems4: stems4.join(""), stemsLong: stemsLong.join(" "),
      endings: endings.join(" "), rareEndings: rareEndings.join(" "), often: byFirst(often), seldom: byFirst(seldom), seldomStems: byFirst(seldomStems), oftenStems: byFirst(oftenStems), others: others.join(" "), adverbs: adverbs.join(" "), notNouns: byFirst(notNouns), roots: roots.join(" "),
    },
    counts: {
      nouns3: nouns3.length, nouns4: nouns4.length, long: long.length, everyday: written.length, places: [3, 4, 5, 6].reduce((sum, size) => sum + placesOf(size).length, 0),
      stems3: stems3.length, stems4: stems4.length, stemsLong: stemsLong.length,
      endings: endings.length, rareEndings: rareEndings.length, often: often.length, seldom: seldom.length, seldomStems: seldomStems.length, oftenStems: oftenStems.length, others: others.length, adverbs: adverbs.length, notNouns: notNouns.length, roots: roots.length,
    },
    unlistedCounts: { words: unlisted.length, keptOneIn: UNLISTED_SHARE },
  };
}
