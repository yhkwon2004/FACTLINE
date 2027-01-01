/**
 * Full analysis of one source text: timeline candidates, relations, category,
 * keywords and co-occurrence. Runs anywhere JavaScript runs, including the
 * user's browser, so a record can be analysed without leaving the device.
 */
import type { Candidate, Inspection, LocalReference } from "../../infrastructure/ai/local-worker";
import { chatLine, DAY_LINE, isSavedTalk, MOST_KEPT, MOST_OF_TALK } from "./chat";
import { classifyEvent } from "./classifiers";
import { parseDate, type ParsedDate } from "./dates";
import { LOCATION_SUFFIX, PRONOUNS } from "./lexicon";
import { findMentions, looksLikeName, namingText } from "./mentions";
import { mainRelations, workedOut } from "./labels";
import { namesFrom } from "./names-seen";
import { extracting, MOST_SENTENCES, MOST_SHOWN, readingLongTalk, type DoerState } from "./relations";
import { atOnce, inTurns, type Steps } from "./steps";
import type { Talk } from "./talk";
import { characterMix, sentenceLanguage, splitSentences, tokenize, type Sentence } from "./text";
import type { SentenceVectors } from "./understanding";
import type { WholeTexts } from "./whole-text";
import { isVerbalWord } from "./vocabulary";

export const ENGINE_NAME = "이음 엔진 v2";
export const ENGINE_MODEL = ENGINE_NAME + " · 자체 개발 한국어 분석기(기기 실행)";
/** Shown when the classifications also used the precise understanding model, or the relations the model that reads whole texts. */
export const engineModel = (precise: boolean, whole: boolean) =>
  precise || whole ? `${ENGINE_NAME} + ${[whole && "이야기 읽기 모델", precise && "정밀 이해 모델"].filter(Boolean).join(" + ")} · 오픈소스 인코더와 자체 학습(기기 실행)` : ENGINE_MODEL;
export const ENGINE_NOTICE =
  "분류 점수는 내부 상대 점수입니다. 사건의 진위·법적 책임을 판정하지 않습니다.";

export type AudioSegment = { start: number; end: number; text: string };
export type InspectOptions = {
  referenceDate?: string | null;
  segments?: AudioSegment[] | null;
  references?: LocalReference[];
  /** Names already confirmed in this case, e.g. from reviewed records. */
  knownNames?: Iterable<string>;
  /**
   * Vectors of this text's sentences from the precise understanding model, by the exact sentence. With them the
   * classifications combine that model with the built-in one; without them the built-in engine answers alone.
   */
  vectors?: SentenceVectors | null;
  /**
   * This text as an encoder has read the whole of it, by the exact text (whole-text.ts). With it, whoever a clause leaves out
   * is worked out by what makes sense in the whole of it too; without it the built-in reader answers alone.
   */
  whole?: WholeTexts | null;
  /**
   * Whether the one who writes tells of themselves, as in a conversation (the default). A file added to a case may be
   * someone else's record: unless it says 저 or 나 somewhere, no one is read as "me" in it.
   */
  own?: boolean;
  /**
   * Who did the harm that a sentence tells of without saying whose it was, as the one who wrote it said when asked. Each is for
   * the sentence of exactly these words, and for what it leaves out: nothing it says is changed.
   */
  answers?: readonly DoerAnswer[];
  /**
   * Whoever the user says they are in a saved conversation, as it calls them, and null where they say they are not in it; without it, whoever the
   * conversation itself marks as its keeper (talk.ts).
   */
  self?: string | null;
};
export type DoerAnswer = { quote: string; doers: readonly string[] };

/** How many sentences of a text an encoder of sentences reads for the classifiers. */
const MOST_ENCODED = 90;

function audioRange(text: string, at: number, length: number, segments: AudioSegment[]) {
  let range: { start: number; end: number; approximate: boolean } | undefined;
  let cursor = 0;
  for (const segment of segments) {
    const begin = text.indexOf(segment.text, cursor);
    if (begin < 0) continue;
    const end = begin + segment.text.length;
    cursor = end;
    if ((begin <= at && at < end) || (at <= begin && begin < at + length))
      range = { start: range?.start ?? segment.start, end: segment.end, approximate: true };
  }
  return range;
}

const TIME_WORD = /^(?:오전|오후|어제|오늘|내일|그제|모레|지난주|이번|다음|그날|당시|그때|아침|저녁|점심|새벽|밤)$/;
const FUNCTION_WORD = /^(?:그래서|그런데|그리고|하지만|그러나|그러면|그래도|그러다|그러니까|아직|아직도|조금|많이|정말|진짜|너무|매우|아주|다시|계속|자주|가끔|항상|매번|거의|전혀|별로|그냥|일단|우선|결국|갑자기|같이|함께|따로|직접|먼저|이미|이제|지금|아까|나중|바로|모두|서로|혹시|아마|역시|특히|또한|또는|혹은|만약|그런|이런|저런|어떤|무슨|이렇게|그렇게|저렇게|어떻게)$/;
const NOUN_PARTICLE = /^(?:은|는|이|가|을|를|에|의|와|과|도|만|에게|한테|께|께서|에서|으로|로|부터|까지)/;

/** Noun-like words of a sentence, for keywords and co-occurrence. */
function keywordStems(sentence: string) {
  const out: string[] = [];
  for (const token of tokenize(sentence)) {
    const marked = token.josa && NOUN_PARTICLE.test(token.josa);
    const word = marked ? token.stem : token.text;
    if (word.length < 2 || !/^[가-힣A-Za-z][가-힣A-Za-z0-9]*$/.test(word)) continue;
    if (PRONOUNS.has(word) || TIME_WORD.test(word) || FUNCTION_WORD.test(word) || isVerbalWord(word)) continue;
    if (!marked && (token.josa || isVerbalWord(token.text) || /다$/.test(word))) continue;
    // 서연이 → 서연: the linking vowel after a given name is not part of it.
    out.push(word.length === 3 && word.endsWith("이") && looksLikeName(word.slice(0, 2)) ? word.slice(0, 2) : word);
  }
  return out;
}

/** A text as it is inspected, by which what an encoder read of it is looked up in `whole`: anything beyond the most that is read is left out. */
export const textToInspect = (source: string) => source.slice(0, source.length > MOST_KEPT && isSavedTalk(source) ? MOST_OF_TALK : MOST_KEPT);
/** What of a record there is to sum up or to look laws up for: all of it, or of a long conversation the messages that were picked out. */
export const mattersOf = ({ text, analysis }: { text: string; analysis?: Pick<Inspection, "candidates" | "talk"> | null }) => (analysis?.talk?.messages ? analysis.candidates.map((candidate) => candidate.quote).join("\n") : text);
/** The part of it whose sentences are analysed, which is all of it an encoder has to read. */
export function partToRead(text: string): string {
  const last = splitSentences(text)[MOST_SENTENCES - 1];
  return last ? text.slice(0, last.end) : text;
}
/** The sentences an inspection of `source` classifies, exactly as it will look them up in `vectors`. */
export function sentencesToEncode(source: string): string[] {
  const sentences = splitSentences(textToInspect(source));
  // Which messages of a long conversation are read is not known before they are.
  return sentences.length > MOST_SHOWN && isSavedTalk(source) ? [] : sentences.slice(0, MOST_ENCODED).map((sentence) => sentence.text);
}

/**
 * When a line of a saved conversation was sent: its own stamp, or the day the conversation is on and the time on
 * the line. Not a day its message speaks of (내일 학교 오면): that is what was said, not when.
 */
function sentAt(text: string, day: string | null, reference: string | null | undefined, year: number | null): ParsedDate | null {
  const line = chatLine(text);
  if (!line || line.typed || !line.time) return null;
  const own = parseDate(line.time.text, reference, year);
  if (own.datetime || !day) return own;
  const dated = parseDate(`${day} ${line.time.text}`, reference, year);
  return dated.datetime ? { ...dated, approximateTimeText: own.approximateTimeText ?? line.time.text } : own;
}

export const inspectText = (source: string, options: InspectOptions = {}): Inspection => atOnce(inspecting(source, options));
/** The same, a little at a time: a conversation of thousands of messages takes a phone some seconds. */
export const inspectInTurns = (source: string, options: InspectOptions = {}): Promise<Inspection> => inTurns(inspecting(source, options));
function* inspecting(source: string, options: InspectOptions): Steps<Inspection> {
  if (!source.trim()) throw new Error("분석할 본문이 없습니다.");
  const text = textToInspect(source);
  const sentences = splitSentences(text);
  const given = { knownNames: new Set(options.knownNames ?? []) }, long = sentences.length > MOST_SHOWN ? yield* readingLongTalk(text, sentences, given, { self: options.self, own: options.own }) : null;
  const numbers = long?.shown ?? sentences.slice(0, MOST_SENTENCES).map((_, nth) => nth), analysed = numbers.map((nth) => sentences[nth]);
  // A name the text gives once with good reason (김도하가, 도하 씨가) is read wherever else it stands (도하는).
  const whole = options.whole?.get(text), seen = namesFrom(analysed, whole);
  const context = long?.context ?? { knownNames: yield* namingText(analysed.map((sentence) => sentence.text), { knownNames: new Set([...(options.knownNames ?? []), ...seen.names]), seen: seen.places }), seen: seen.places };
  // Harm told in a sentence that does not make clear whose it was: no one is named for it, and the sentence is listed as such.
  const open = new Set<string>(), doers = new Map<string, DoerState>(), answers = new Map((options.answers ?? []).flatMap(({ quote, doers: names }) => { const nth = analysed.findIndex((sentence) => sentence.text === quote); return nth >= 0 && names.length ? [[nth, names] as const] : []; }));
  let talk: Inspection["talk"], notices: ReadonlySet<number> = new Set();
  const onTalk = (found: Talk) => { notices = new Set(found.notices); talk = { speakers: found.speakers.map(({ label }) => label), me: found.me?.label ?? null, ...(long ? { messages: found.messages.length, shown: numbers.length, more: long.more } : {}) }; };
  if (long) onTalk(long.talk);
  const relations = long?.relations ?? (yield* extracting(text, analysed, context, { onTalk, vectors: options.vectors, own: options.own, whole, answers, open, doers, self: options.self }));
  const bySentence = mainRelations(relations);

  let contextYear: number | null = null;
  let chatDay: string | null = null;
  let last = -1;
  const candidateOf = (sentence: Sentence, k: number): Candidate => {
    const index = numbers[k];
    // The day a message was sent is on a line of its own before it, which may not be one of those shown.
    for (let nth = last + 1; nth < index; nth++) chatDay = DAY_LINE.exec(sentences[nth].text)?.[1] ?? chatDay;
    last = index;
    const parsed = sentAt(sentence.text, chatDay, options.referenceDate, contextYear) ?? parseDate(sentence.text, options.referenceDate, contextYear);
    if (parsed.dateSource === "explicit") contextYear = parsed.year ?? contextYear;
    chatDay = DAY_LINE.exec(sentence.text)?.[1] ?? chatDay;
    const relation = bySentence.get(String(index));
    // Who the sentence itself gives as the one who acted. Whoever it leaves out is in the relation, marked as worked out.
    const actor = relation
      ? workedOut(relation.actorImplied, relation.actorInTalk) ? null : relation.actor
      : findMentions(sentence.text, undefined, context).find((m) => m.role === "subject")?.text ?? null;
    return {
      id: String(index),
      quote: sentence.text,
      sourceSpan: { start: sentence.start, end: sentence.end },
      title: sentence.text.slice(0, 45),
      datetime: parsed.datetime,
      isApproximateTime: parsed.isApproximateTime,
      dateSource: parsed.dateSource,
      approximateTimeText: parsed.approximateTimeText,
      location: LOCATION_SUFFIX.exec(sentence.text)?.[1].trim() ?? null,
      actor,
      action: relation?.action ?? sentence.text,
      damage: null,
      ...(open.has(String(index)) ? { leftOpen: true as const } : {}), ...(doers.has(String(index)) ? { doer: doers.get(String(index)) } : {}),
      audioRange: options.segments?.length
        ? audioRange(text, sentence.start, sentence.text.length, options.segments)
        : undefined,
    };
  }, candidates: Candidate[] = [];
  for (const [k, sentence] of analysed.entries()) { candidates.push(candidateOf(sentence, k)); yield; }

  // Keywords and pointwise mutual information between words that share a sentence.
  const perSentence = analysed.map((s) => keywordStems(s.text));
  const counts = new Map<string, number>();
  for (const stems of perSentence) for (const stem of stems) counts.set(stem, (counts.get(stem) ?? 0) + 1);
  const sentenceCounts = new Map<string, number>();
  const pairs = new Map<string, number>();
  for (const stems of perSentence) {
    const terms = [...new Set(stems.filter((s) => (counts.get(s) ?? 0) >= 2))].sort().slice(0, 30);
    for (const term of terms) sentenceCounts.set(term, (sentenceCounts.get(term) ?? 0) + 1);
    for (let i = 0; i < terms.length; i++)
      for (let j = i + 1; j < terms.length; j++) {
        const key = terms[i] + "\u0000" + terms[j];
        pairs.set(key, (pairs.get(key) ?? 0) + 1);
      }
  }
  const total = Math.max(1, analysed.length);
  const associations = [...pairs]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 18)
    .map(([key, count]) => {
      const [a, b] = key.split("\u0000");
      const pmi = Math.log2((count * total) / (sentenceCounts.get(a)! * sentenceCounts.get(b)!));
      return { source: a, target: b, count, pmi: Math.round(pmi * 1000) / 1000 };
    });

  const classification = classifyEvent(analysed.map((s) => s.text), options.vectors);
  return {
    schemaVersion: 2,
    text,
    detectedLanguages: sentences.slice(0, 45).map((s) => ({ text: s.text, ...sentenceLanguage(s.text) })),
    tokens: sentences
      .slice(0, 40)
      .flatMap((s) => tokenize(s.text, s.start))
      .slice(0, 600)
      .map((t) => ({ text: t.text, tag: t.role ?? (t.josa ? "particle" : "word"), start: t.start, length: t.end - t.start })),
    keywords: [...counts]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 16)
      .map(([word, count]) => ({ text: word, count })),
    languages: characterMix(text),
    classification,
    uncertain: (classification[0]?.score ?? 0) < 0.55,
    // 저장한 날짜, …님이 들어왔습니다: nothing anyone said or did, though the day counts for what follows it.
    candidates: notices.size ? candidates.filter((candidate) => !notices.has(Number(candidate.id))) : candidates,
    relations,
    ...(talk ? { talk } : {}), ...(!long && sentences.length > analysed.length ? { unread: sentences.length - analysed.length } : {}),
    associations,
    references: options.references ?? [],
    model: engineModel(analysed.some((s) => options.vectors?.has(s.text)), !!whole),
    notice: ENGINE_NOTICE,
  };
}
