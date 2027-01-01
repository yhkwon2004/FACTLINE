/**
 * Short display labels for actions: 송금했다 → 송금, 때렸다 → 때림,
 * 밀치지 않았다고 말했다 → 밀치지 않았다 주장.
 *
 * The verbatim action stays in the record; a label is only how it is shown on
 * a diagram edge or a card. Labels are produced by undoing Korean conjugation
 * (contracted vowels, fused past markers, irregular stems) and re-attaching a
 * nominal ending, the terse register Korean reports are written in.
 */
import { compose, decompose, hasFinal, isHangulSyllable } from "./hangul";
import { isKnownNoun, knownVerbStem, ROLE_NOUNS } from "./lexicon";

export type LabelContext = {
  polarity?: "reported" | "denied" | "uncertain" | "planned";
  kind?: string;
};

const TRAILING = /[\s.!?…"'”’」』]+$/;

/** Sentence endings that may follow a predicate stem or a past marker. */
const TAIL =
  /^(?:다|어요|아요|어|아|습니다|읍니다|죠|지요|네요|군요|거든요|는데요|더라고요|던데요|대요|답니다|으며|고|음|다는|다고)?$/;

/** Stems ending in 이 whose past form (-였다) would otherwise read as a noun plus copula. */
const I_STEMS = new Set(
  "보이 속이 먹이 죽이 줄이 높이 붙이 끓이 녹이 숙이 들이 기울이 망설이 움직이 끄덕이 덧붙이 받아들이 들이밀 끼이 쌓이 놓이 섞이 꺾이 묶이 깎이 낚이".split(" "),
);
/** ㅂ-final stems that keep the ㅂ (잡다 → 잡음); the rest are ㅂ-irregular (무섭다 → 무서움). */
const REGULAR_B = new Set(Array.from("잡입좁뽑씹접업집꼽굽"));
/** Fused past syllables whose stem cannot be derived from the vowel alone. */
const FUSED_EXCEPTIONS: Record<string, string> = {
  켰: "켬", 폈: "폄", 놨: "놓음", 썼: "씀", 껐: "끔", 컸: "큼", 떴: "뜸", 텄: "틈",
  빴: "쁨", 뻤: "쁨", 팠: "픔", 펐: "픔", 랬: "럼",
};

/** Nominal form of an open syllable: 보내 → 보냄, 하 → 함. */
const withM = (syllable: string) => {
  const jamo = decompose(syllable);
  return jamo && !jamo.final ? compose(jamo.initial, jamo.vowel, "ㅁ") : syllable;
};

/** Stem → nominal: closed stems take 음, open stems take ㅁ, ㄹ stems take ㄻ (밀다 → 밂). */
function nominal(stem: string) {
  if (!stem) return "";
  const last = stem.slice(-1);
  if (!isHangulSyllable(last)) return stem;
  const jamo = decompose(last)!;
  if (!jamo.final) return stem.slice(0, -1) + withM(last);
  // ㅂ-irregular: 무섭다 → 무서움, 어렵다 → 어려움. Regular ㅂ stems keep it: 잡다 → 잡음.
  if (jamo.final === "ㅂ" && !REGULAR_B.has(last)) return stem.slice(0, -1) + compose(jamo.initial, jamo.vowel, "") + "움";
  // 들었다 and 물었다 are far more often 듣다 and 묻다 (들음, 물음) than 들다 and 물다.
  if (jamo.final === "ㄹ" && !/[들물]$/.test(stem)) return stem.slice(0, -1) + compose(jamo.initial, jamo.vowel, "ㄻ");
  return stem + "음";
}

/** Undo the 어/아 contraction of an open syllable: 려 → 리, 봐 → 보, 줘 → 주, 해 → 하, 돼 → 되. */
function uncontract(syllable: string) {
  const jamo = decompose(syllable);
  if (!jamo) return syllable;
  const vowel = ({ ㅕ: "ㅣ", ㅘ: "ㅗ", ㅝ: "ㅜ", ㅙ: "ㅚ" } as Record<string, string>)[jamo.vowel] ?? jamo.vowel;
  if (jamo.initial === "ㅎ" && jamo.vowel === "ㅐ") return "하";
  return compose(jamo.initial, vowel, "");
}

/** Nominal of a stem written before a fused past marker, e.g. the 렸 of 때렸다. */
function fromFused(before: string, fused: string) {
  if (FUSED_EXCEPTIONS[fused]) return before + FUSED_EXCEPTIONS[fused];
  const jamo = decompose(fused)!;
  // X웠다: 싸우다 → 싸움 and 무섭다 → 무서움 share the same nominal.
  if (fused === "웠") return before + "움";
  if (fused === "랐" || fused === "렀") {
    if (before === "놀" && fused === "랐") return "놀람";
    const previous = decompose(before.slice(-1));
    // 르-irregular: 부르다 → 불렀다 → 부름, 모르다 → 몰랐다 → 모름.
    if (previous?.final === "ㄹ") return before.slice(0, -1) + compose(previous.initial, previous.vowel, "") + "름";
    return before + "름";
  }
  if (jamo.initial === "ㅇ" && jamo.vowel === "ㅕ") {
    // 보였다 → 보임, 속였다 → 속임; after a noun it is the past copula: 친구였다 → 친구.
    return I_STEMS.has(before + "이") || before.length <= 1 ? before + "임" : before;
  }
  return before + withM(uncontract(compose(jamo.initial, jamo.vowel, "")));
}

/** A noun that takes 하다 (송금, 전화) as opposed to an adjectival 좋아-, 무서워-. */
const takesHada = (word: string) => word.length >= 2 && !/[아어워해]$/.test(word) && !/^(?:못|안|잘못|잘)$/.test(word);

function nominalizeWord(word: string): string | null {
  const text = word.replace(TRAILING, "");
  if (!text || !isHangulSyllable(text.slice(-1))) return null;

  // Negation and existence keep their own short forms.
  let m = /^(.*지)\s*(않|못하|못했|못)[가-힣]*$/.exec(text);
  if (m) return `${m[1]} ${m[2].startsWith("못") ? "못함" : "않음"}`;
  m = /^(.*?)(없|있|같|아니|많|적|싫|좋)(?:었|았)?(?:다|어요|아요|습니다|어|아|죠|네요|음|고|으며|ㅂ니다)?$/.exec(text);
  if (m && m[2] !== "아니") return m[1] + m[2] + "음";
  if (/^(.*?)(?:아니다|아닙니다|아니에요|아니었다|아니야)$/.test(text)) return text.replace(/(?:아니다|아닙니다|아니에요|아니었다|아니야)$/, "아님");

  // 하다 verbs: the noun alone says it (송금했다 → 송금).
  m = /^(.*?)(?:했|하였)(.*)$/.exec(text);
  if (m && TAIL.test(m[2])) return !m[1] ? "함" : takesHada(m[1]) ? m[1] : m[1] + "함";
  m = /^(.*?)(?:합니다|해요|한다|하다|함|하고|하며|하는)$/.exec(text);
  if (m) return !m[1] ? "함" : takesHada(m[1]) ? m[1] : m[1] + "함";
  m = /^(.*?)(?:됐|되었)(.*)$/.exec(text);
  if (m && TAIL.test(m[2])) return m[1] + "됨";

  // Copula: 부부다, 직원이다, 직원입니다 → the noun.
  m = /^(.{2,}?)(?:이다|입니다|이에요|이야|이었다|이었어요|이었습니다)$/.exec(text);
  if (m) return m[1];
  m = /^(.{2,}?)(?:예요|였어요|였습니다)$/.exec(text);
  if (m && !hasFinal(m[1])) return m[1];

  // A past marker fused into the stem's last syllable, or standing on its own.
  for (let i = text.length - 1; i >= 0; i--) {
    const jamo = decompose(text[i]);
    if (jamo?.final !== "ㅆ") continue;
    const rest = text.slice(i + 1);
    if (!TAIL.test(rest)) break;
    const before = text.slice(0, i);
    if (text[i] === "았" || text[i] === "었") return before ? nominal(before) : null;
    if (text[i] === "겠") return before ? before + "겠음" : null;
    if (text[i] === "있") return before + "있음";
    return fromFused(before, text[i]);
  }

  // A noun predicate with a bare 다 (배우자다) must not be read as a verb (배우다).
  m = /^(.{2,})다$/.exec(text);
  if (m && (isKnownNoun(m[1]) || ROLE_NOUNS.has(m[1]))) return m[1];

  // A verb the lexicon knows: its stem is certain, whatever the ending.
  const known = knownVerbStem(text);
  if (known && known.length >= 2) {
    if (known.endsWith("하")) return takesHada(known.slice(0, -1)) ? known.slice(0, -1) : known.slice(0, -1) + "함";
    return nominal(known);
  }

  // Present and polite forms.
  m = /^(.+)습니다$/.exec(text);
  if (m) return nominal(m[1]);
  m = /^(.+)는다$/.exec(text);
  if (m && hasFinal(m[1])) return nominal(m[1]);
  const lastTwo = text.slice(-2);
  const head = decompose(text.slice(-2, -1));
  if (text.length >= 2 && head) {
    // 간다, 보낸다 (ㄴ다) and 갑니다, 보냅니다 (ㅂ니다).
    if (lastTwo.endsWith("다") && head.final === "ㄴ" && text.length >= 2)
      return text.slice(0, -2) + compose(head.initial, head.vowel, "ㅁ");
    if (text.endsWith("니다") && decompose(text.slice(-3, -2))?.final === "ㅂ") {
      const stem = decompose(text.slice(-3, -2))!;
      return text.slice(0, -3) + compose(stem.initial, stem.vowel, "ㅁ");
    }
    // ㅂ다 adjectives and verbs: 무섭다 → 무서움, 잡다 → 잡음.
    if (lastTwo.endsWith("다") && head.final === "ㅂ") {
      const syllable = text.slice(-2, -1);
      if (REGULAR_B.has(syllable)) return text.slice(0, -1) + "음";
      return text.slice(0, -2) + compose(head.initial, head.vowel, "") + "움";
    }
  }
  m = /^(.+)(?:어요|아요)$/.exec(text);
  if (m && hasFinal(m[1])) return nominal(m[1]);
  m = /^(.+)요$/.exec(text);
  if (m && !hasFinal(m[1]) && /[ㅏㅓㅕㅘㅝㅙㅐㅔ]/.test(decompose(m[1].slice(-1))?.vowel ?? ""))
    return m[1].slice(0, -1) + withM(uncontract(m[1].slice(-1)));

  // A noun predicate written with a bare 다: 부부다, 형제다.
  m = /^(.{2,})다$/.exec(text);
  if (m && !hasFinal(m[1]) && !/[하되이]$/.test(m[1])) return m[1];
  return null;
}

const SPEECH_NOUN: Array<[RegExp, string]> = [
  [/^주장/, "주장"], [/^약속/, "약속"], [/^협박/, "협박"], [/^위협|^겁을?\s*주/, "위협"],
  [/^요구/, "요구"], [/^요청/, "요청"], [/^부탁/, "부탁"], [/^제안/, "제안"],
  [/^(?:묻|물었|물어)/, "질문"], [/^(?:답|대답)/, "답변"], [/^밝혔|^밝히/, "주장"], [/^전했|^전하/, "전달"],
  [/^소리(?:를)?\s*(?:쳤|질렀|지르)/, "고함"],
];

/**
 * Reported speech: "X다고 말했다" is shown as the reported clause plus what
 * kind of speech act it was.
 */
function quotative(text: string, context: LabelContext) {
  const hearsay = /^(.*?[다라])(?:는|고 하는)\s*(?:이야기|얘기|말|소식|소문)(?:를|을)?\s*들[었은으][가-힣]*$/.exec(text) ?? /^(.*?[다라])고\s*들었[가-힣]*$/.exec(text);
  if (hearsay) return compact(hearsay[1]) + " 전해 들음";
  const m = /^(.*?)(다|라|자|냐)고\s*([가-힣\s]+)$/.exec(text);
  if (!m) return null;
  const [, body, ending, verb] = m;
  const clause = compact(body + ending);
  const named = SPEECH_NOUN.find(([pattern]) => pattern.test(verb))?.[1];
  if (named) return `${clause} ${named}`;
  if (!/^(?:말|했|하였|해|함|한|얘기|이야기)/.test(verb)) return null;
  if (ending === "자") return clause + " 제안";
  if (ending === "냐") return clause + " 질문";
  if (ending === "라") return clause + (/달라$/.test(clause) ? " 요청" : /이라$/.test(clause) ? " 주장" : " 요구");
  if (/겠다$/.test(clause)) return clause + (context.kind === "threat" ? " 위협" : " 약속");
  if (context.polarity === "denied" || /[았었였했]다$/.test(clause) || /않다$|없다$|아니다$/.test(clause)) return clause + " 주장";
  return clause + "고 말함";
}

/**
 * 계약을 → 계약: an object particle inside a label only adds length. The
 * particle has to agree with the sound before it, which keeps 가을 and 마을 whole.
 */
function bare(word: string) {
  if (word.length < 2 || !/[을를]$/.test(word)) return word;
  const stem = word.slice(0, -1);
  const closed = isHangulSyllable(stem.slice(-1)) ? hasFinal(stem) : word.endsWith("을");
  return closed === word.endsWith("을") ? stem : word;
}

/** Drop object particles from every word of a phrase but the last. */
function compact(phrase: string) {
  const words = phrase.trim().split(/\s+/);
  return words.map((word, index) => (index < words.length - 1 ? bare(word) : word)).join(" ");
}

const LIGHT_VERB = /^(?:했|하였|해|합|한다|함|하다)/;

export function actionLabel(action: string, context: LabelContext = {}): string {
  const text = action.replace(TRAILING, "").trim();
  if (!text) return action;
  const speech = quotative(text, context);
  if (speech) return speech.slice(0, 40);

  const words = text.split(/\s+/);
  const last = words[words.length - 1];
  const before = words.slice(0, -1);
  // 욕설을 했다 → 욕설: a light verb adds nothing to its object.
  if (before.length && LIGHT_VERB.test(last) && /[을를]$/.test(before[before.length - 1])) {
    const object = before[before.length - 1].slice(0, -1);
    return [...before.slice(0, -1).map(bare), object].join(" ").slice(0, 40);
  }
  // "돌려주지 않았습니다": the negation spans two words.
  const negated = /^(.*지)\s+(않|못)[가-힣]*$/.exec(words.slice(-2).join(" "));
  if (negated && words.length >= 2) {
    const head = words.slice(0, -2).map(bare);
    return [...head, `${negated[1]} ${negated[2] === "못" ? "못함" : "않음"}`].join(" ").slice(0, 40);
  }
  const noun = nominalizeWord(last);
  if (!noun) return text.slice(0, 40);
  return [...before.map(bare), noun].join(" ").slice(0, 40);
}

/**
 * The short wording of a relation, with the thing acted on when the verbatim
 * action is a bare verb: "욕설 문자를 보냈어요" is filed as 보냈어요, but
 * "보냄" alone does not say what was sent.
 */
export function relationLabel(relation: {
  action: string;
  quote: string;
  polarity?: LabelContext["polarity"];
  kind?: string;
  actor?: string | null;
  target?: string | null;
  amount?: string | null;
}): string {
  const context = { polarity: relation.polarity, kind: relation.kind };
  const action = relation.action.trim();
  const at = relation.quote.indexOf(action);
  // A negated verb is still one verb: "월급을 안 줬어요" is 월급 안 줌, "돈을 갚지 않았어요" is 돈 갚지 않음.
  const verb = action.replace(/^(?:안|못)\s+(?=\S+$)/, "").replace(/^(\S+지)\s+(?=(?:않|못)\S*$)/, "$1");
  if (at <= 0 || /\s/.test(verb)) return actionLabel(action, context);
  const before = relation.quote.slice(0, at).trim().split(/\s+/);
  const object = before[before.length - 1] ?? "";
  // Only a plain object: not the person acted on, and not the amount, which cards show separately.
  const noun = object.slice(0, -1);
  // A one-letter name (제, 내, A) is the object only when it is the whole word: 제품을 is not 제.
  // A name of several words is the object when its last word is (우리 엄마 → 엄마를).
  const taken = [relation.actor, relation.target].some(
    (name) => name && (name.length > 1 ? noun.includes(name) || name.split(/\s+/).at(-1) === noun : noun === name),
  );
  // A one-syllable object is usually a pronoun (저를, 그를); keep it only when it is a known thing (돈을).
  const plain = /^[가-힣]{2,}[을를]$/.test(object) || (/^[가-힣][을를]$/.test(object) && isKnownNoun(noun));
  if (!plain || taken || (relation.amount && relation.amount.replace(/\s/g, "").endsWith(noun)))
    return actionLabel(action, context);
  const modifier = before[before.length - 2];
  const phrase = modifier && isKnownNoun(modifier) ? modifier + " " + object : object;
  return actionLabel(phrase + " " + action, context);
}

