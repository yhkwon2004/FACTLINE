/**
 * What sounds like harm and is none: a game, a scene of a play, an accident.
 *
 * Each is told by the clause itself, by what it stands before or by whoever it is said of, and never by a word standing anywhere in the
 * sentence: 야구방망이로 쳤어요 is no game, 저는 넘어지는 바람에 다쳤어요 says nothing of whoever pushed, and 그 장면이 CCTV에 찍혔어요 is of no play.
 */
import { inTurn, kindOfPredicate, nounWith, type Frame, type Participant } from "./acts";
import type { Told } from "./parties";

const wordsOf = (told: Told | undefined) => told?.tokens.map((t) => t.text).join(" ") ?? "";

// ---- games ---------------------------------------------------------------------------------------------------------

const SPORTS = "피구|축구|농구|야구|배구|족구|배드민턴|탁구|테니스|권투|복싱|태권도|유도|검도|주짓수|레슬링|씨름|닭싸움|술래잡기|말뚝박기|윷놀이|눈 ?싸움|물 ?싸움|물총 ?놀이|물총 ?싸움|베개 ?싸움|팔씨름|줄다리기|알까기|체스|오목|바둑|운동회";
/** 피구를 하다가, 축구하는데, 태권도 시합 중에, 장기를 두다가: that it was being played. Not 야구방망이로, 축구화로, 태권도 관장이, 장기간. */
const PLAYING = new RegExp(`(?:^|\\s)[가-힣]{0,2}(?:${SPORTS})(?:을|를|도|만)? ?(?:하(?!고 나|교)|했|한(?!테)|할|해|치다|치는|치며|치면서|뛰|두|둬|뒀|시합|경기|게임|연습|수업|중|도중|때|처음|배우|가서|갔)|(?:^|\\s)장기(?:를|도|만)? ?(?:두|둬|뒀|둔|둘)|(?:^|\\s)(?:겨루기|대련|스파링)|(?:^|\\s)(?:연습|친선) ?(?:시합|경기)|(?:^|\\s)(?:경기|시합) ?(?:중|도중|하다)`);
/** 눈싸움을 했어요, 피구를 합니다: that a game had been played, told of in a sentence before. */
const PLAYED = /(?:눈 ?싸움|물 ?싸움|물총 ?(?:놀이|싸움)|베개 ?싸움|피구|축구|농구|야구|배구|족구)(?:을|를|도)? ?(?:하|했|한|할|합|해)/;
/** What goes with a quarrel and not with a game. The names of games that have 싸움 in them are taken out first. */
const QUARREL = /시비|일부러|고의|화[가를] |화나|열받|싸우|싸움|말다툼|욕|멱살|협박|보복|때[렸리려린]|밀[쳤치쳐친]|폭행|끝나고|끝난/;
const quarrels = (said: string) => QUARREL.test(said.replace(/(?:눈|물|물총|베개|닭) ?싸움/g, ""));
/** The things a game is played with, and what is done with them: a snowball in a snowball fight, a ball in a ball game. */
const thrownIn = (game: string) => /눈 ?싸움/.test(game) ? /눈(?:덩이|뭉치|을|)?[가-힣 ]*(?:던|맞|뭉)/ : /물 ?(?:싸움|총)/.test(game) ? /물(?:을|총|풍선|)?[가-힣 ]*(?:쏘|쏴|쐈|뿌|던|맞|끼얹)/ : /베개/.test(game) ? /베개[가-힣 ]*(?:던|맞|때|치|쳐|쳤)/ : /공(?:을|에|이)?[가-힣 ]*(?:던|맞|차|찼|쳤)/;
function inAGame(text: Told[], s: number, frame: Frame): boolean {
  const said = wordsOf(text[s]), next = wordsOf(text[s + 1]).replace(/^(?:다 )?(?:끝나고|끝난)/, "");
  // 경기 중에 생긴 일이고, 스파링이라 헤드기어를 썼어요: told of right after.
  if (/^(?:경기|시합|게임|운동|연습) ?(?:중|도중)에? (?:생긴|일어난|있었던|난) (?:일|사고)|^(?:스파링|겨루기|대련|시합|경기|연습|운동)(?:이라|이라서|라|라서|이었|였|이었는데|였는데)/.test(next)) return true;
  if (quarrels(said) || quarrels(next)) return false;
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
const SCENE = /^(?:장면|연기|대사|씬|놀이|게임)(?!기)/;
/** CCTV에 찍혔어요, 영상으로 봤어요: a scene of what was done, and of no play. */
const RECORDED = /CCTV|씨씨티비|시시티비|블랙박스|캠|영상|찍[히혔힌혀]|찍었|녹화|증거|목격/i;
/** 연극 연습에서 …하는 장면, 드라마 촬영 중에 …하는 연기를 했어요, 연극에서 악당 역을 맡았어요. */
const ACTING = new RegExp(`(?:${PLAY}) ?(?:연습|촬영|리허설|공연|수업|동아리)?(?:에서|에|중에?|때|도중|을|를|의|이|가)?(?= )[^.!?]*(?:장면|대사|배역|(?:^|\\s)역(?:을|으로|이|할을?) ?(?:맡|했|하|연기)|연기(?:를|도)? ?(?:하|했|한|해|연습))`);
/** 장난감 칼로, 풍선으로, 물총으로: with what harms no one. */
const TOY = /(?:장난감|풍선) ?(?:칼|총|검|망치|막대)|(?:^|\s)물총|하이파이브/;
/** 뒤통수를 쳤어, 말하자면 그렇다는 거지: only a way of speaking. */
const SO_TO_SPEAK = /말하자면|비유하자면|비유적으로|말이 그렇다는|그런 셈이/;
/** Whether what is done is only acted, played at with a toy or said as a way of speaking. */
export function onlyActed(text: Told[], s: number, frame: Frame): boolean {
  const said = wordsOf(text[s]), before = wordsOf(text[s - 1]);
  if (TOY.test(said) || SO_TO_SPEAK.test(said)) return true;
  if (RECORDED.test(said)) return false;
  const after = text[s].tokens[frame.predicate.last + 1]?.text ?? "", modifies = /[는던]$/.test(text[s].tokens[frame.predicate.last].text);
  if (modifies && SCENE.test(after) && (new RegExp(PLAY).test(said) || new RegExp(PLAY).test(before) || /^(?:연기|대사|놀이|게임)/.test(after))) return true;
  // 연극에서 심술쟁이 역을 맡았어요. 친구를 밀치는 장면을 연습해요: told of a play by the sentence before.
  return ACTING.test(said) || (/(?:장면|대사|연기)/.test(said) && !/담배 ?연기|연기[가를] ?(?:뿜|나|차|마시)/.test(said) && ACTING.test(`${before} `));
}

// ---- accidents -----------------------------------------------------------------------------------------------------

/** 실수로, 부주의로, 일부러 그런 건 아니에요: not meant. */
const NOT_MEANT = /실수(?:로|였|예요|이에요|입니다|라서|인데|임)|부주의(?:로|였)|일부러 (?:그런|한) (?:건|게|거|거는|것은|것이|것도) ?(?:아니|아닌|아닙|아님)|고의(?:는|가|성은)? ?(?:아니|없)|모르고 (?:그런|한) (?:거|것|일)/g;
/** 손이 미끄러져서, 균형을 잃고, 발을 헛디뎌, 컵을 엎는 바람에: how it came about that whoever did it did. */
const CAME_OF = /(?:넘어진|미끄러진|걸린|부딪힌|부딪친|놓친|헛디딘) (?:거|것)(?:라|예|였|임|이|입)/g, SLIPPED = /(?:손|발)이 미끄러|미끄러(?:지는 바람|져서|진 (?:것|거|게))|헛디[디뎌뎠딘]|균형을 잃|걸려 ?넘어|넘어지는 바람|넘어진 거(?:라|예|였)|부딪(?:쳐|혀)서|놓(?:쳐서|치는 바람)|(?:엎|쏟|넘어뜨리|떨어뜨리|놓치|밟|깨뜨리|깨|건드리)는 바람에|지나가?다가 (?:[가-힣]+ )?(?:건드|스[쳐치쳤친]|부딪)/g;
/** 구해 주신 것이었습니다: told of right after, of what looked like harm. */
const RESCUED = /구해 ?(?:주|준|줬)|붙잡아 준 거|잡아 ?준 (?:거|것)|(?:살|구)려고 (?:그런|한) (?:거|것)/;
/** 실수였다고 해요, 일부러 그런 게 아니라며: as someone else says, which excuses no one here. */
const EXCUSE = /(?:실수(?!로 [가-힣]+에|로 [가-힣]+[을를]|였는데|였고|인데)|미끄러|일부러|고의)(?:(?!는데|지만|거든|거라 |거여서 | [가-힣]+(?:이|가|은|는) )[^.!?])*(?:다고|라고|대요|래요|래$|대$|답니다|라며|다며|라면서|다면서|라는|다는|라지만|라던데|다던데|우기|주장|변명|핑계)/;
/** Where each match begins, by the token it is in. */
function placesOf({ tokens }: Told, pattern: RegExp): number[] {
  const said = tokens.map((t) => t.text).join(" "), out: number[] = [];
  for (const { index } of said.matchAll(pattern)) out.push(said.slice(0, index).split(" ").length - 1);
  return out;
}
/** Whoever stands last before a word as the one the words are of. */
const saidOf = ({ frames }: Told, at: number): Participant | undefined =>
  [...new Set(frames.flatMap((frame) => frame.people))].filter((p) => p.at < at && !p.onlyOf && (/^(?:subject|topic)$/.test(p.part) || (p.part === "loose" && !p.particle))).sort((a, b) => b.at - a.at)[0];
const isUndergone = ({ predicate: { form }, noun, objects }: Frame) => { const does = kindOfPredicate(form.stem, noun ?? nounWith(form.stem, objects)); return !!form.undergone || (!!does?.includes("hasB") && !does.includes("onlyA")); };
function byAccident(text: Told[], s: number, frame: Frame, isDoer: (p: Participant) => boolean): boolean {
  const here = text[s], next = text[s + 1], said = wordsOf(here), after = wordsOf(next), first = inTurn(here.frames)[0];
  if (RESCUED.test(after) || RESCUED.test(said)) return true;
  if (!EXCUSE.test(said)) for (const at of [...placesOf(here, NOT_MEANT), ...placesOf(here, CAME_OF), ...placesOf(here, SLIPPED).filter((k) => k <= frame.predicate.last)]) {
    const of = saidOf(here, at);
    // 제가 실수로 컵을 깼는데 박지훈이 저를 때렸어요: of whoever slipped, and not of the one who hit.
    if (of ? isDoer(of) : !isUndergone(frame) && (at > frame.predicate.last || !here.frames.some((other) => other !== frame && other.predicate.first > at && other.predicate.last < frame.predicate.first && other !== first))) return true;
  }
  // 팔꿈치로 제 얼굴을 쳤어요. 실수였어요, 일부러 그런 건 아니에요. Not 저는 실수로 휴대폰을 떨어뜨렸어요.
  return !!next && !EXCUSE.test(after) && placesOf(next, NOT_MEANT).some((at) => { const of = saidOf(next, at); return of ? isDoer(of) : /실수(?:였|예요|이에요|입니다|임)|실수로 (?:그런|그랬|한 (?:거|것|일)|벌어진)|아니|아닌|아닙|아님|없/.test(next.tokens.slice(at, at + 5).map((t) => t.text).join(" ")); });
}

/** Whether what a clause tells of is no harm: done in a game, acted, or not meant. `isDoer` tells whoever is read to have done it. */
export const noHarmMeant = (text: Told[], s: number, frame: Frame, isDoer: (p: Participant) => boolean): boolean =>
  onlyActed(text, s, frame) || inAGame(text, s, frame) || byAccident(text, s, frame, isDoer);
