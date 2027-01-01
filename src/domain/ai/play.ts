/**
 * What sounds like harm and is none: a game, a scene of a play, an accident.
 *
 * Each is told by the clause itself, by what it stands before or by whoever it is said of, and never by a word standing anywhere in the
 * sentence: 야구방망이로 쳤어요 is no game, 저는 넘어지는 바람에 다쳤어요 says nothing of whoever pushed, and 그 장면이 CCTV에 찍혔어요 is of no play.
 */
import { noHarmDone } from "./harmless";
import { inTurn, kindOfPredicate, nounWith, type Frame, type Participant } from "./acts";
import type { Told } from "./parties";

const wordsOf = (told: Told | undefined) => told?.tokens.map((t) => t.text).join(" ") ?? "";

// ---- games ---------------------------------------------------------------------------------------------------------

const SPORTS = "피구|축구|농구|야구|배구|족구|배드민턴|탁구|테니스|권투|복싱|태권도|유도|검도|주짓수|레슬링|씨름|닭싸움|술래잡기|말뚝박기|윷놀이|눈 ?싸움|물 ?싸움|물총 ?놀이|물총 ?싸움|베개 ?싸움|팔씨름|줄다리기|알까기|운동회";
/** 피구를 하다가, 축구하는데, 태권도 시합 중에, 장기를 두다가: that it was being played. Not 야구방망이로, 축구화로, 태권도 관장이, 장기간, 축구 때문에, 야구 중계를. */
const PLAYING = new RegExp(`(?:^|\\s)[가-힣]{0,2}(?:${SPORTS})(?:을|를|도|만)? ?(?:하(?!고 나|교)|했|한(?!테)|할|해|치다|치는|치며|치면서|뛰|시합|경기|게임|연습|수업|중(?!계)|도중|때(?!문)|처음|배우|가서|갔)|(?:^|\\s)(?:장기|바둑|오목|체스)(?:를|을|도|만)? ?(?:두|둬|뒀|둔|둘)|(?:^|\\s)(?:겨루기|대련|스파링)|(?:^|\\s)(?:연습|친선) ?(?:시합|경기)|(?:^|\\s)(?:경기|시합) ?(?:중(?!계)|도중|하다)`);
/** 축구 경기를 보다가, 야구 중계 때문에: watched, or what it was about, and played by no one here. */
const WATCHED = new RegExp(`(?:${SPORTS}|경기|시합)(?:을|를|도|만)? ?(?:경기|시합|중계|결승|게임)?(?:을|를|도|만)? ?(?:보(?:다|던|는|면서|며|고|러|려)|봤|본|중계|관람|응원|때문)`);
/** 눈싸움을 했어요, 피구를 합니다: that a game had been played, told of in a sentence before. */
const PLAYED = /(?:눈 ?싸움|물 ?싸움|물총 ?(?:놀이|싸움)|베개 ?싸움|피구|축구|농구|야구|배구|족구)(?:을|를|도)? ?(?:하|했|한|할|합|해)/;
/** What goes with a quarrel and not with a game. The names of games that have 싸움 in them are taken out first. */
const QUARREL = /시비|일부러|고의|화[가를] |화나|열받|싸우|싸움|말다툼|욕|멱살|협박|보복|때[렸리려린]|밀[쳤치쳐친]|폭행|끝나고|끝난/;
const quarrels = (said: string) => QUARREL.test(said.replace(/(?:눈|물|물총|베개|닭) ?싸움/g, ""));
/** The things a game is played with, and what is done with them: a snowball in a snowball fight, a ball in a ball game. */
const thrownIn = (game: string) => {
  // 물을, 물총으로, 배구공에: the thing itself. Not 물건을, 공책을, 공장장이.
  const [thing, done] = /눈 ?싸움/.test(game) ? ["눈(?:덩이|뭉치)?", "던|맞|뭉"] : /물 ?(?:싸움|총)/.test(game) ? ["물(?:총|풍선)?", "쏘|쏴|쐈|뿌|던|맞|끼얹"] : /베개/.test(game) ? ["베개", "던|맞|때|치|쳐|쳤"] : ["[가-힣]{0,2}공", "던|맞|차|찼|쳤"];
  return new RegExp(`(?:^|\\s)${thing}(?:을|를|에|이|가|로|으로)?\\s[가-힣 ]*(?:${done})`);
};
function inAGame(text: Told[], s: number, frame: Frame): boolean {
  const said = wordsOf(text[s]), next = wordsOf(text[s + 1]).replace(/^(?:다 )?(?:끝나고|끝난)/, "");
  // 경기 중에 생긴 일이고, 스파링이라 헤드기어를 썼어요: told of right after.
  if (/^(?:경기|시합|게임|운동|연습) ?(?:중|도중)에? (?:생긴|일어난|있었던|난) (?:일|사고)|^(?:스파링|겨루기|대련|시합|경기|연습|운동)(?:이라|이라서|라|라서|이었|였|이었는데|였는데)/.test(next)) return true;
  if (quarrels(said) || quarrels(next) || WATCHED.test(said)) return false;
  // Up to what was done, for a game told of afterwards is another matter: 저를 찼어요. 그러고는 축구하러 갔어요.
  if (PLAYING.test(text[s].tokens.slice(0, frame.predicate.last + 1).map((t) => t.text).join(" "))) return true;
  const before = [s - 1, s - 2].map((k) => wordsOf(text[k])), last = before[0];
  // 피구하다가 공에 맞음. 던진 애가 더 놀람; 태권도장 겨루기 연습. 승찬이 발차기에 맞음: and so is what the next sentence goes on with.
  if (/하다가|하는데|했는데|하던|중에|두는데|두다가|(?:연습|시합|경기|겨루기|대련|스파링)[^가-힣]*$/.test(last) && PLAYING.test(last)) return true;
  // 외가에서 눈싸움을 했어요. 박지훈이 눈덩이를 저한테 던졌어요: what is thrown in it, told of a sentence or two later.
  const game = before.find((one) => PLAYED.test(one));
  return !!game && !quarrels(last) && thrownIn(PLAYED.exec(game)![0]).test(said);
}

// ---- plays ---------------------------------------------------------------------------------------------------------

const PLAY = "연극|뮤지컬|드라마|영화|웹툰|소설|만화|역할극|상황극|촌극|대본";
/** 때리는 장면, 밀치는 연기, 때리는 시늉의 대사: what is acted, right after what is done in it. */
const SCENE = /^(?:장면|연기|대사|씬|놀이|게임|역할|배역|역(?:을|이|으로|할))(?!기)/;
/** CCTV에 찍혔어요, 영상으로 봤어요: a scene of what was done, and of no play. */
const RECORDED = /CCTV|씨씨티비|시시티비|블랙박스|캠|영상|찍[히혔힌혀]|찍었|녹화|증거|목격/i;
/** 연극 연습에서 …하는 장면, 드라마 촬영 중에 …하는 연기를 했어요, 연극에서 악당 역을 맡았어요. */
const ACTING = new RegExp(`(?:${PLAY}) ?(?:연습|촬영|리허설|공연|수업|동아리)?(?:에서|에|중에?|때|도중|을|를|의|이|가)?(?= )[^.!?]*(?:장면|대사|배역|(?:^|\\s)역(?:을|으로|이|할을?) ?(?:맡|했|하|연기)|연기(?:를|도)? ?(?:하|했|한|해|연습))`);
/** 대사를 틀렸다고, 장면을 망쳤다며: what someone was blamed for, and nothing they acted. */
const BLAMED_FOR = /(?:대사|장면|연기|동선|역할?)(?:을|를|이|가|도)? (?:[가-힣]+ ){0,2}(?:틀[리려렸린]|못|잊|까먹|망[치쳤친]|실수|엉망|이상하|마음에)/;
/** 장난감 칼로, 풍선 막대로, 물총을 쏴서: with what harms no one. Not 물총을 안 사 줬다고, 장난감 망치를 밟았다고. */
const TOY = /(?:장난감|풍선) ?(?:칼|총|검|망치|막대)(?:로|으로)(?= |$)|(?:^|\s)물총(?:으로(?= |$)|을 (?:[가-힣]+ ){0,2}(?:쏘|쏴|쐈))/, HIGH_FIVE = /하이파이브/;
/** 뒤통수를 쳤어, 말하자면 그렇다는 거지: only a way of speaking. */
const SO_TO_SPEAK = /말하자면|비유하자면|비유적으로|말이 그렇다는|그런 셈이/;
/** 어제 본 영화에서, 드라마 주인공이, 꿈속에서: told of what is only in it. Not 영화를 보다가. */
const IN_A_STORY = /(?:^|\s)(?:영화|드라마|웹툰|만화|애니|애니메이션|소설|뮤지컬|연극|동화|미드|사극|꿈)(?: ?속)?(?:에서|에서는|에선|속에서|속에선)(?= )|(?:^|\s)(?:영화|드라마|웹툰|만화|애니|소설|뮤지컬|동화|게임)(?:에|속)? ?(?:나오는|나온|주인공|등장인물|악당|빌런|캐릭터)/;
/** 게임에서 저를 죽였어요: what one does to another in a game on a screen. Not 게임에서 졌다고 저를 때렸어요, 게임에서 저한테 욕했어요. */
const ON_SCREEN = /(?:^|\s)(?:게임|롤|배그|오버워치|서든|메이플|마크)(?: ?안| ?속)?(?:에서|에서는|에선) (?!졌|져|진|지[고는자]|이[겼긴기]|만[났난나]|알게|탈퇴|강퇴)/, KILLS = /^(?:죽이|죽|때리|패|쏘|공격하|베|찌르|잡|털|밀|따)$/;
/** 부수래서, 때리랬어요, 밀라길래: what one was told to do, by the verb of harm itself. Not 그랬어요, 조합장이라던데. */
const toldToDo = ({ predicate: { form: { stem } } }: Frame, word: string) => word.startsWith(stem) && /^으?(?:래서|랬어|랬는데|랬다|랬음|래요|라길래|라던데|라고요)/.test(word.slice(stem.length)) && !/^(?:그러|이러|저러|아니|이|알|놀|살)$/.test(stem);
/** 가만 안 둔다고 농담했어요, 혼난다고 장난쳤어요: said in jest. Not 장난이라며 때렸어요, 가만 안 둔다고 했어요. */
const IN_JEST = /^(?:농담|장난)(?:하|했|한|할|해|치|쳤|친|칠|쳐|이었|이에|예|처럼|조로|삼아|으로)/;
const MENACE = /가만|혼[나내난낸날낼]|죽|각오|두고 ?보|쫓아|[자잘][르라른릴를]|때[리린려릴]|맞[는을]|묻어|끝장/;
/** Whether what is done is only acted, played at with a toy or said as a way of speaking. */
export function onlyActed(text: Told[], s: number, frame: Frame): boolean {
  const said = wordsOf(text[s]), before = wordsOf(text[s - 1]), { predicate } = frame, { tokens } = text[s];
  // 또 늦으면 혼난다고 이모가 장난쳤어요: what it was is said by the verb itself. 그 집 떡볶이가 사람을 죽여요: as one says of what is good, of a thing.
  if (/^(?:장난치|장난하|농담하)$/.test(predicate.form.stem)) return true;
  if (/^(?:죽이|잡)$/.test(predicate.form.stem) && tokens.some((t, k) => k < predicate.first && /^사람(?:을|도)?$/.test(t.text)) && tokens.some((t, k) => k < predicate.first && t.role === "subject" && !frame.people.some((p) => p.mention && p.from <= k && k <= p.at))) return true;
  // 저를 욕하는 소설을 썼어요, 드라마에서 저를 놀렸어요: and not where it is done to the one who writes.
  const upTo = `${tokens.slice(0, predicate.first).map((t) => t.text).join(" ")} `;
  if (IN_A_STORY.test(upTo) && !frame.people.some((p) => p.speaker && !/^(?:subject|topic)$/.test(p.part))) return true;
  if (ON_SCREEN.test(upTo) && KILLS.test(predicate.form.stem) && predicate.quote === undefined) return true;
  if (predicate.quote === undefined && !frame.hearsay && toldToDo(frame, tokens[predicate.last].text)) return true;
  if (predicate.quote !== undefined && MENACE.test(tokens.slice(Math.max(0, predicate.first - 3), predicate.quote + 1).map((t) => t.text).join(" ")) && (tokens.slice(predicate.quote + 1, predicate.last + 1).some((t) => IN_JEST.test(t.text)) || IN_JEST.test(tokens[predicate.last].text))) return true;
  if (TOY.test(text[s].tokens.slice(0, frame.predicate.last + 1).map((t) => t.text).join(" ")) || SO_TO_SPEAK.test(said) || HIGH_FIVE.test(said)) return true;
  if (RECORDED.test(said) || BLAMED_FOR.test(said)) return false;
  const after = text[s].tokens[frame.predicate.last + 1]?.text ?? "", modifies = /[는던]$/.test(text[s].tokens[frame.predicate.last].text);
  if (modifies && SCENE.test(after) && (new RegExp(PLAY).test(said) || new RegExp(PLAY).test(before) || /^(?:연기|대사|놀이|게임)/.test(after))) return true;
  // 연극에서 심술쟁이 역을 맡았어요. 친구를 밀치는 장면을 연습해요: told of a play by the sentence before.
  return ACTING.test(said) || (/(?:장면|대사|연기)/.test(said) && !/담배 ?연기|연기[가를] ?(?:뿜|나|차|마시)/.test(said) && ACTING.test(`${before} `));
}

// ---- accidents -----------------------------------------------------------------------------------------------------

/** 실수로, 부주의로, 일부러 그런 건 아니에요: not meant. */
const HANDS_SLIP = /(?:손|발)이 미끄러|미끄러|헛디[디뎌뎠딘]|균형을 잃|걸려 ?넘어|넘어지는 바람|넘어진 거|지나가?다가/;
const NOT_MEANT = /실수(?:로|였|예요|이에요|입니다|라서|인데|임)|부주의(?:로|였)|일부러 (?:그런|한) (?:건|게|거|거는|것은|것이|것도) ?(?:아니|아닌|아닙|아님)|고의(?:는|가|성은)? ?(?:아니|없)|(?:모르고|못 ?보고|못 ?봐서|몰라서) (?:그런|그랬|한) ?(?:거|것|일|게|건|다|어|대)/g;
/** 손이 미끄러져서, 균형을 잃고, 발을 헛디뎌, 컵을 엎는 바람에: how it came about that whoever did it did. */
const CAME_OF = /(?:넘어진|미끄러진|걸린|부딪힌|부딪친|놓친|헛디딘) (?:거|것)(?:라|예|였|임|이|입)/g, SLIPPED = /(?:손|발)이 미끄러|미끄러(?:지는 바람|져서|진 (?:것|거|게))|헛디[디뎌뎠딘]|균형을 잃|걸려 ?넘어|넘어지는 바람|넘어진 거(?:라|예|였)|부딪(?:쳐|혀)서|놓(?:쳐서|치는 바람)|(?:엎|쏟|넘어뜨리|떨어뜨리|놓치|밟|깨뜨리|깨|건드리)는 바람에|지나가?다가 (?:[가-힣]+ )?(?:건드|스[쳐치쳤친]|부딪)/g;
/** 구해 주신 것이었습니다: told of right after, of what looked like harm. Not 구해 주지 않았어요. */
const RESCUED = /구해 ?(?:주[시신셨려]|준|줬)|붙잡아 준 거|잡아 ?준 (?:거|것)|(?:살|구)려고 (?:그런|한) (?:거|것)/g;
/** 실수였다고 해요, 일부러 그런 게 아니라며: as someone else says, which excuses no one here. */
const EXCUSE = /(?:실수(?!로 [가-힣]+에|로 [가-힣]+[을를]|였는데|였고|인데)|미끄러|일부러|고의|모르고 그|못 ?보고 그|못 ?봐서 그|몰라서 그)(?:(?!는데|지만|거든|거라 |거여서 | [가-힣]+(?:이|가|은|는) )[^.!?])*(?:다고|라고|대요|래요|래$|대$|답니다|라며|다며|라면서|다면서|라는|다는|라지만|라던데|다던데|우기|주장|변명|핑계)/;
/** Where each match begins, by the token it is in. */
function placesOf({ tokens }: Told, pattern: RegExp): number[] {
  const said = tokens.map((t) => t.text).join(" "), out: number[] = [];
  for (const { index } of said.matchAll(pattern)) out.push(said.slice(0, index).split(" ").length - 1);
  return out;
}
const peopleOf = ({ frames }: Told): Participant[] => [...new Set(frames.flatMap((frame) => frame.people))];
/** Whoever stands last before a word as the one the words are of. */
const saidOf = (told: Told, at: number): Participant | undefined =>
  peopleOf(told).filter((p) => p.at < at && !p.onlyOf && (/^(?:subject|topic)$/.test(p.part) || (p.part === "loose" && !p.particle))).sort((a, b) => b.at - a.at)[0];
const isUndergone = ({ predicate: { form }, noun, objects }: Frame) => { const does = kindOfPredicate(form.stem, noun ?? nounWith(form.stem, objects)); return !!form.undergone || (!!does?.includes("hasB") && !does.includes("onlyA")); };
/** 화분을 옮기다가 깨뜨렸어요, 설거지하다 깼어요: a thing that breaks in the handling. Not 싸우다가 깼어요. */
const HANDLING = /(?:^| )(?:옮기|나르|들|들고 가|꺼내|닦|씻|설거지하|청소하|정리하|치우|요리하|따르|건네|받|빼|끼우|조립하|고치|놀|뛰|뛰어놀|걷|걸어가|지나가|서두르|졸|춤추|구경하|만지|연습하)다가?(?= )/, BREAKS = /^(?:깨|깨뜨리|깨트리|깨먹|부수|부러뜨리|부러트리|엎|엎지르|쏟|떨어뜨리|떨어트리|찢|찢어먹|망가뜨리|망가트리|긁)$/;
/** 넘어지면서 저를 밀었어요, 비틀거리다가 쳤어요: what one does in falling. */
const FALLING = /(?:^| )(?:뒤로 |앞으로 |옆으로 )?(?:넘어지|미끄러지|휘청거리|휘청하|비틀거리|쓰러지|주저앉)(?:면서|며|다가|다) /, ON_PURPOSE = /일부러|고의|홧김|화나|화가|화를|보란|싸우|다투|욕하|술/;
function byAccident(text: Told[], s: number, frame: Frame, isDoer: (p: Participant) => boolean): boolean {
  const led = `${text[s].tokens.slice(0, frame.predicate.first).map((t) => t.text).join(" ")} `, { stem } = frame.predicate.form;
  if (!ON_PURPOSE.test(wordsOf(text[s])) && ((BREAKS.test(stem) && HANDLING.test(led)) || (FALLING.test(led) && /^(?:밀|밀치|치|부딪치|잡|붙잡|잡아당기|밟|깔|덮치|누르|차)$/.test(stem)))) return true;
  const here = text[s], next = text[s + 1], said = wordsOf(here), after = wordsOf(next);
  // 저를 밀쳤어요. 구해 주신 것이었습니다. Not 이모가 구해 주셨어요, someone else, or 원룸을 구해 줬어요.
  for (const told of [here, next]) if (told) for (const at of placesOf(told, RESCUED)) { const of = saidOf(told, at); if ((!of || isDoer(of)) && !/^(?:아무도|누구도)$/.test(told.tokens[0].text) && !(told.tokens[at - 1]?.role === "object" && !peopleOf(told).some((p) => p.at === at - 1))) return true; }
  if (!EXCUSE.test(said)) for (const at of [...placesOf(here, NOT_MEANT), ...placesOf(here, CAME_OF), ...placesOf(here, SLIPPED).filter((k) => k <= frame.predicate.last)]) {
    // 제 실수로: of whose slip it was.
    const of = peopleOf(here).find((p) => p.at === at - 1 && p.part === "genitive") ?? saidOf(here, at);
    // 제가 실수로 컵을 깼는데 박지훈이 저를 때렸어요: of whoever slipped, and not of the one who hit.
    if (of) { if (isDoer(of)) return true; continue; }
    if (isUndergone(frame)) continue;
    // 실수로 커피를 쏟았는데 상사가 저를 밀쳤어요, 접시를 떨어뜨리는 바람에 사장님이 저를 때렸어요: and so where someone else comes after it. Not 실수로 박지훈이 제 얼굴을
    // 쳤어요, 손이 미끄러져서 박지훈이 제 얼굴을 쳤어요.
    const own = inTurn(here.frames).find((other) => other.predicate.last >= at), cause = here.tokens.findIndex((t, k) => k >= at && k < frame.predicate.first && /(?:바람에|탓에)$/.test(t.text)), ended = own && own !== frame ? own.predicate.last : cause >= 0 ? cause : own ? own.predicate.last : at;
    const newcomer = peopleOf(here).some((p) => p.at > ended && p.at < frame.predicate.first && p.part === "subject" && !p.speaker), turns = /(?:더니|자|니까|길래)$/.test(here.tokens[ended]?.text ?? "");
    if (at <= frame.predicate.last && ended < frame.predicate.first && !HANDS_SLIP.test(here.tokens.slice(Math.max(0, at - 1), ended + 1).map((t) => t.text).join(" ")) && (newcomer || turns)) continue;
    return true;
  }
  // 팔꿈치로 제 얼굴을 쳤어요. 실수였어요, 일부러 그런 건 아니에요. Not 저는 실수로 휴대폰을 떨어뜨렸어요.
  return !!next && !EXCUSE.test(after) && placesOf(next, NOT_MEANT).some((at) => { const of = saidOf(next, at); return of ? isDoer(of) : /실수(?:였|예요|이에요|입니다|임)|실수로 (?:그런|그랬|한 (?:거|것|일)|벌어진)|아니|아닌|아닙|아님|없/.test(next.tokens.slice(at, at + 5).map((t) => t.text).join(" ")); });
}

/** Whether what a clause tells of is no harm: done in a game, acted, or not meant. `isDoer` tells whoever is read to have done it. */
export const noHarmMeant = (text: Told[], s: number, frame: Frame, isDoer: (p: Participant) => boolean): boolean =>
  noHarmDone(text[s].tokens, frame) || onlyActed(text, s, frame) || inAGame(text, s, frame) || byAccident(text, s, frame, isDoer);
