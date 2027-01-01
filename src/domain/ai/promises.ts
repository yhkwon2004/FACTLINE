/**
 * What the words someone is told to have said amount to: 자료를 보내겠다고 했어요 is a promise, 사진을 회사에 보내겠다고 했어요 a threat,
 * though both say 보내겠다. What tells them apart is not the verb alone but what is shown to whom, whether it harms, what it hangs
 * on (신고하면 …), how it is said (으름장을 놓다) and the few phrases only a threat uses (가만두지 않겠다). Each of these is a fact
 * for the model that sorts acts; where one of them stands, or none does, the model is not left to guess from how often promises
 * and threats are told of in what it learned from.
 */
import { belittles, formOf, kindOfPredicate, nounWith, sortOf, type Frame } from "./acts";
import { keepsFrom, saidAs, type TellsBy } from "./telling";
import { bothWays } from "./quoted-words";
import type { Eojeol } from "./text";

/** 안 주겠다고, 가만두지 않겠다고, 답이 없다고. Not 못생겼다고, 안내하겠다고. */
const SAID_NOT = /(?:^| )(?:안|못)(?! ?(?:생|나[다고]|난|된|마땅|쓰게|타깝|녕|심|내하)) ?[가-힣]|지(?:도|는|를)? ?(?:않|안|못|말|마)|없/;
/** Where whatever is put is seen by many. */
const SEEN_BY_ALL = /(?:단톡방|단톡|단체방|채팅방|게시판|인터넷|커뮤니티|카페|유튜브|인스타|인스타그램|페이스북|페북|블라인드|에브리타임|에타|에스엔에스|SNS|sns|트위터|블로그|밴드|뉴스|방송|온라인|사이트)$/;
/** What one would not have others see or hear of, and what is done with it: 사진을 올리겠다고, 비밀을 다 말하겠대요. */
const KEPT_TO_ONESELF = /(?:사진|영상|비밀|대화|캡처|캡쳐|녹음|녹취|과거|신상|정보|약점|일기|얼굴|실명|이름|빚|몰카)$/;
const SHOWS = /^(?:올리|보내|알리|말하|이르|일러바치|공개하|넘기|보여주|전달하|전송하|돌리|붙이|게시하|까|까발리|불|털|풀)$/;
/** 퍼뜨리, 폭로하: to show others what one would not have shown, whatever it is. */
const SPREADS = /^(?:퍼뜨리|퍼트리|유포하|폭로하|까발리|소문내|소문나게하|매장하|매장시키|신상털)$/;
const TELLS = /^(?:알리|말하|이르|전화하|연락하|일러바치|불|얘기하|이야기하|떠벌리)$/;
/** 가만 안 두겠다고, 두고 보자고, 망하게 해 주겠다고: what only a threat says. */
const DARES = /밤길 ?조심(?!(?:해서|히) ?(?:오|가|들어|다녀|와|돌아))|가만(?:히)? ?(?:안|못) ?(?:놔 ?)?(?:두|둔|둘|둬|둡|있|놔|놓)|가만(?:히)? ?(?:놔 ?)?(?:두|있)지(?:는|도)? ?(?:않|못|만은)|가만(?:히)? ?(?:놔 ?)?두나 ?(?:봐|보)|두고 ?보(?:자|라|겠|시|래)|각오(?:를 ?)?(?:해(?!서|도|야 ?했)|하라|하세|하십|하시|하고 ?있|하는 ?게)|(?:망하|후회하|못 ?살|잘리|짤리|비참하|고생하|피눈물 ?(?:나|흘리))게 (?:해|만들|될|하)|죽는 꼴|무사하지 ?(?:못|않)|큰코|본때를|쓴맛을|손(?:을)? ?봐 ?주|밤길(?:을)? ?조심(?!(?:해서|히) ?(?:오|가|들어|다녀|와|돌아))|재미없을|뼈도 못|[가-힣]는 ?(?:건|거|것은|게) ?일도 아니|(?:내가|나) ?누군(?:지|줄) ?(?:알아|아냐|아니|알고|모르)/;
/** 신고하, 고소하: what one says one will do by law. */
const BY_LAW = /^(?:신고|고소|고발|소송|기소|제소|압류|청구|항소|공증|법적)(?:하|걸|조치하|대응하|당하게하)?$/, LAW = /^(?:소송|민원|고소장|압류|손해배상|법적|경찰|신고)$/;
/** 월세를 올리겠다고, 시급을 깎겠다고: a loss, told as terms and not as harm. */
const TERMS = /^(?:올리|깎|줄이|떼|인상하)$/;

export type Cue = "insults" | "dares" | "shows" | "harms" | "names" | "keeps" | "law" | "comes" | "tells" | "spoils" | "if" | "voice";
export type Said = {
  /** How it is said to be: will, coming, bids, lets, asks, wants, did, does, is or so (telling.ts). */
  how: string;
  not: boolean;
  harm: "h" | "g" | "n" | "?";
  sort: string;
  /** 고쳐 주겠다고: done for someone. */
  gives: boolean;
  /** Whom it is to be done to, or before. */
  to: Set<string>;
  /** What makes a threat of it, apart from its verb. */
  cues: Cue[];
  /** 안 보내면, 돈 안 갚으면: whether it hangs on what whoever hears it does not do. */
  unless: boolean;
  /** 전화한다고, 연락한다고: no more than a call. */
  calls?: boolean;
  facts: string[];
};

/** 이년아, 병신 같은 놈, 꺼져: said to someone's face, between quotation marks. */
export const INSULT = /(?:^| |[이저그])(?:년|놈|새끼)(?:아|들아|이|야|들)?(?= |$)|개새끼|씨발|시발|병신|등신|멍청|찌질|꺼져|닥쳐|미친(?! ?듯)|(?<!재활용 |음식물 |생활 |일반 )쓰레기(?! ?(?:봉투|통|장|수거|분리|버리|차|는|를|좀|도|더미|냄새))|거지 ?같|바보(?!처럼 (?:살|지냈|있|굴었))|모자란|무능|쓸모없|너 같은|돼지(?! ?(?:고기|갈비|저금통|국밥|껍데기))|뚱땡|뚱보|못생긴|못생겼|찐따|호구(?! ?조사)|싸가지|싹수|버러지|돌대가리|또라이|양아치|기생충 ?같|인간쓰레기|개념 ?(?:도 ?)?없|한심|머저리|얼간이|꼴값|못 ?배[웠운]|못 ?배워 ?먹|근본(?:도|이)? ?없|가정 ?교육|배운 ?게 ?없|재수 ?없|텅 ?빈/;
/** 밤길 조심해라, 야 이 병신아, 죽을 줄 알아: what frightens or insults whoever hears it, by its words alone. */
export const isThreatening = (said: string) => DARES.test(said) || INSULT.test(said) || /(?:죽인|죽는|뒤진|뒈진|패버린|묻어버린)다(?!고 (?:생각|느|했던))/.test(said) || /(?:죽|패|때려|때리|부수|부숴|뿌리|퍼뜨리|엎어|묻어)[가-힣 ]*(?:겠|버린|줄 알|테니|ㄹ게|을 거)/.test(said);
/** The words of the tokens without the marks around them. */
const bare = (tokens: Eojeol[]) => bothWays(tokens)[0].map((word) => word.replace(/["'“”‘’「」『』]/g, ""));
const either = (tokens: Eojeol[], pattern: RegExp) => bothWays(tokens).some((words) => pattern.test(words.join(" ").replace(/["'“”‘’「」『』]/g, "")));
/** Where the words end that close at `to` began, by their marks. */
function openedAt(tokens: Eojeol[], to: number, first: number): number {
  if (!tokens[to]?.closesQuote) return first;
  for (let k = to; k >= 0; k--) if (tokens[k].opensQuote) return Math.min(k, first);
  return first;
}
/** What the words that a clause gives as someone's come to, or null where it gives none. `held` is how they are said where a noun holds them (죽이겠다는 말). */
export function wordsSaid(frame: Frame, tokens: Eojeol[], ending: TellsBy, held?: string): Said | null {
  const { quote, first, last, form } = frame.predicate;
  // “내일 봐요”라며 전화를 끊었어요: said along with what else is done, and said all the same.
  const along = quote === undefined && !!tokens[last].closesQuote && /[다라자냐](?:며|면서)[^가-힣]*$/.test(tokens[last].text);
  if (quote === undefined && !held && !along && ending !== "speaks" && ending !== "said") return null;
  const to = quote ?? last, start = openedAt(tokens, to, first), quoted = tokens.slice(first, to + 1).map((token) => token.text).join(" ").replace(/[ㅋㅎㅠㅜ~.!?]+$/, ""), facts: string[] = [];
  for (let k = to + 1; k <= last; k++) {
    const says = formOf(tokens[k].text), noun = says?.noun ?? (k - 1 > to ? tokens[k - 1].stem : undefined);
    if (says) { facts.push(`y:${says.stem}`, ...(noun ? [`yn:${noun}+${says.stem}`] : []), `ys:${sortOf(says.stem, noun ? [noun] : []) ?? "?"}`); break; }
  }
  const nouns = [...(frame.noun ? [frame.noun] : []), ...frame.objects], how = held ?? saidAs(quoted, !!form.copula), not = SAID_NOT.test(quoted), kept = keepsFrom(start < first ? bare(tokens.slice(start, to + 1)) : quoted.split(" "));
  const does = kindOfPredicate(form.stem, frame.noun ?? nounWith(form.stem, frame.objects)), harm = (kept ? "h" : does?.find((k) => /^[hgn]$/.test(k)) ?? "?") as Said["harm"], sort = sortOf(form.stem, nouns) ?? "?";
  // Not 일 못 하게 해 주겠다, which is no favour.
  const gives = !kept && /(?:^| |[가-힣])(?:주|주시|드리)겠|(?:^| |[가-힣])(?:줄|주실|드릴) ?[거것]|(?:^| |[가-힣])(?:준|주신|드린)(?:다|대)/.test(quoted);
  const whom = new Set<string>(frame.people.filter((p) => /^(?:dative|place)$/.test(p.part) && (!frame.nested.has(p) || (start < first && p.from >= start && p.at <= to))).map((p) => (p.speaker ? "me" : p.office ? "office" : "person")));
  if (tokens.slice(frame.from, first).some((t) => /^에(?:다|다가)?$/.test(t.josa ?? "") && SEEN_BY_ALL.test(t.stem))) whom.add("all");
  const others = whom.has("office") || whom.has("person") || whom.has("all") || tokens.slice(start, first).some((t) => /^(?:한테|에게|께)$/.test(t.josa ?? "") && !t.said), will = !gives && !not, clause = tokens.slice(Math.max(0, Math.min(frame.from, first - 2, start)), to + 1);
  const has: Record<Cue, boolean> = {
    insults: start < first || !!tokens[to]?.closesQuote ? either(tokens.slice(start, to + 1), INSULT) : false,
    shows: !gives && (others || !whom.has("me")) && (SPREADS.test(form.stem) || (/^(?:뿌리|터뜨리|터트리)$/.test(form.stem) ? !nouns.length || nouns.some((n) => KEPT_TO_ONESELF.test(n)) : SHOWS.test(form.stem) && nouns.some((n) => KEPT_TO_ONESELF.test(n)))),
    // 내가 버려 줄게: thrown away for someone.
    harms: harm === "h" && !not && !(gives && /^(?:버리|치우|자르|깎|깨우)$/.test(form.stem)) && !(sort === "payment" && TERMS.test(form.stem)),
    dares: either(clause, DARES), names: sort === "threat", keeps: kept,
    law: will && (BY_LAW.test(form.stem) || nouns.some((n) => LAW.test(n))),
    comes: /^(?:찾아|쫓아|따라)(?:가|오|다니)$/.test(form.stem),
    tells: will && others && TELLS.test(form.stem),
    spoils: !gives && /[아어여해워와려겨켜춰애내매래대개배새깨빼] ?버(?:리겠|릴)/.test(quoted),
    // 안 주면 찾아가겠다고. Not 월급 들어오면 부치겠다고.
    if: !gives && !(sort === "payment" && !not) && tokens.slice(frame.from, first).some((t) => /[가-힣]면$/.test(t.text) && !!formOf(t.text)),
    voice: facts.includes("ys:threat"),
  };
  const cues = (Object.keys(has) as Cue[]).filter((cue) => has[cue]);
  // Not that it was said to me, which is so of nearly all one writes of, and tells nothing of what it was: 회의는 세 시라고 저한테 말했어요.
  facts.push(`q:${how}`, ...[...whom].filter((someone) => someone !== "me").map((someone) => `qt:${how}/${someone}`), ...(gives ? ["qg", `qg:${how}`] : []), ...(belittles(form.stem, nouns) ? ["q!", `q!${how}`] : []));
  if (/^(?:will|coming|does)$/.test(how)) facts.push(...cues.flatMap((cue) => [`qm:${cue}`, `qm:${cue}/${how}`]), cues.length ? `qm+:${how}` : `qm-:${how}`, ...(cues.length ? [] : [`qm-:${how}/${gives ? "gives" : harm}`]));
  else {
    const sign = not ? "-" : "+", mine = harm === "h" && frame.people.some((p) => p.speaker && /^(?:object|dative|genitive)$/.test(p.part)) ? "me" : "";
    facts.push(`q:${how}${sign}`, `qd:${how}${harm}`, `qd:${how}${sign}${harm}`, `qd:${how}${sign}${harm}${mine}`, `qs:${how}/${sort}`, `qs:${how}${sign}/${sort}`);
  }
  const unless = tokens.slice(Math.min(frame.from, start), first).some((t, k, all) => /[가-힣]면$/.test(t.text) && (/^(?:안|못)$/.test(all[k - 1]?.text ?? "") || /않으면$/.test(t.text)));
  return { how, not, harm, sort, gives, to: whom, cues, unless, facts, calls: /^(?:전화하|연락하|문자하|연락드리|전화드리)$/.test(form.stem) };
}

/** 협박, 욕설, 폭언: words named for the harm in them. */
const NAMED_HARM = /^(?:협박|욕|욕설|폭언|막말|구박|조롱|비난|으름장|엄포|꾸중|핀잔)$/;
/**
 * What it is to say, or to hear, the words a clause hands on: 죽이겠다는 말을 들었어요 a threat, 무능하다는 소리를 들었어요 an insult, 만나자는 문자를
 * 받았어요 and 이모가 돈을 훔쳤다는 얘기를 들었어요 only something told. Null where the model has to tell.
 */
export function kindOfWords({ noun, carries }: Frame, tokens: Eojeol[]): "threat" | "communication" | null {
  const { of, how: { how } } = carries!, said = wordsSaid(of, tokens, "speaks", how);
  if ((noun && NAMED_HARM.test(noun)) || (said && threatens(said, false)) || belittles(of.predicate.form.stem, [...(of.noun ? [of.noun] : []), ...(of.predicate.form.noun ? [of.predicate.form.noun] : []), ...of.objects])) return "threat";
  // 이모부한테 죽여 버린다는 말을 들었어요: with no one it is told of. Not 형이 동생을 때린다는 말을 들었어요.
  if (how === "does" && said?.cues.includes("harms") && DEADLY.test(of.words.join("")) && !of.people.some((p) => /^(?:subject|topic|object)$/.test(p.part) && !p.speaker)) return "threat";
  return /^(?:is|so|asks)$/.test(how) ? null : "communication";
}
/** 죽여 버린다, 묻어 버린다, 다 뿌린다: what no one says goes on, and someone says they will do. */
const DEADLY = /(?:죽여|죽인|때려죽|밟아|묻어|묻는|없애|조진|조져|담근|담가|패버|팬다|박살|찢어|갈아|뿌린|퍼뜨린|퍼트린|까발|매장)/;
/** 욕설 문자를 받았어요, 협박 전화가 왔어요, 악성 댓글을 달았어요: a message named for the harm in it. */
const HARMFUL_NOTE = /^(?:협박|협박성|욕|욕설|폭언|막말|조롱|비난|비방|모욕|악성|음란|성희롱|위협|저주|혐오|인신공격)$/, NOTE = /^(?:문자|카톡|톡|메시지|메세지|쪽지|전화|댓글|글|메일|이메일|편지|디엠|음성|영상통화|게시글|리뷰)$/;
export function namedForHarm({ predicate: { first, quote } }: Frame, tokens: Eojeol[]): boolean {
  if (quote !== undefined) return false;
  const at = NOTE.test(tokens[first]?.stem ?? "") ? first : first - 1, before = tokens[at - 1];
  return !!before && NOTE.test(tokens[at]?.stem ?? "") && !before.josa && HARMFUL_NOTE.test(before.stem);
}
/** Whether what was said is a threat (true), is none (false), or is for the model to tell: 때린대요 may as well be what goes on. */
export function threatens(said: Said, byWriter: boolean): boolean | null {
  const { how, cues } = said, will = how === "will" || how === "coming";
  // 제가 신고하겠다고 했어요, 제가 엄마한테 말하겠다고 했어요: whoever tells it says what they will do, and frightens no one by it. 제가 먼저
  // 죽이겠다고 했어요 is told as what it was.
  if (will && byWriter && !cues.some((cue) => !/^(?:law|if|comes|tells)$/.test(cue))) return false;
  if (cues.includes("dares") || cues.includes("insults")) return true;
  // 비웃지 않는다고, 때리지 않겠다고 했어요: that they do no harm, or will do none.
  if (said.not && said.harm === "h" && !cues.includes("keeps") && /^(?:does|will|coming|did)$/.test(how)) return false;
  // 일 못 하게 만들겠다고: to keep someone from what they live on.
  if (will && cues.includes("keeps") && !byWriter) return true;
  if (how === "will") return cues.some((cue) => cue !== "if") ? true : cues.length ? null : false;
  // 네 사진 다 뿌린다는 말을 들었어요.
  // 안 보내면 남편한테 다 말한다고: what they will do unless one gives in. Not 도착하면 전화한다고.
  // Not 연락이 안 되면 전화한다고, which only the model tells from 안 갚으면 남편한테 전화한다고.
  if (how === "does" && said.unless && said.calls && cues.every((cue) => cue === "tells" || cue === "if")) return null;
  if (how === "does" && said.unless && cues.some((cue) => /^(?:shows|harms|names|spoils|keeps|law|tells|comes)$/.test(cue))) return true;
  if (how === "coming" && cues.some((cue) => /^(?:shows|harms|names|spoils|keeps|law)$/.test(cue))) return true;
  return null;
}
