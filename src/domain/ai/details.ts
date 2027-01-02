/**
 * What a short answer to "when", "where" or "how do you know" puts on the record. Nothing is written that the
 * answer does not say: a place that is only turned down is no place, and someone who did not see it is no witness.
 */
import { DAY_WORD, dayText, keepingHour, parseDate, timeLabel } from "./dates";
import { closesInPast } from "./endings";
import { STOP_WORDS } from "./lexicon";
import { isPersonWord } from "./mentions";
import { placeIn, PLACES } from "./places";
import { anchorOf, answeredWhen, bareAnswer, HOUR_ALONE, INSTEAD, ofThatTime, onlyWhen, TIME_LEAD, toldWhen, TURNED_DOWN, writtenOn } from "./when";

/** "Skip this one": an answer to a question about a detail, not a wish to stop. */
export const SKIP =
  /^(?:(?:잘|전혀|진짜|솔직히|그건|그게|지금은?)\s*)*(?:몰라요?|모름|몰?겠어요?|모르겠(?:음|네요?|는데요?|습니다)|몰\s*\??\s*루+|(?:ㅁㄹ)+|패스|스킵|넘어가(?:요|줘요?|주세요|자)?|넘어갈게요?|다음(?:\s*질문)?(?:으로)?(?:이?요)?|(?:기억|생각)\s*(?:(?:이|은)\s*)?(?:(?:잘|전혀)\s*)?안\s*(?:나|남|나네|납니다)요?|기억\s*(?:(?:이|은)\s*)?(?:전혀\s*)?없(?:어요?|음)|기억\s*(?:을\s*)?못\s*(?:해요?|함|하겠어요?)|(?:까먹|잊어\s*버렸|잊어먹)(?:었)?(?:어요?|음|네요?|습니다)?|가물가물(?:해요?|함|하네요?|합니다))[.!?~…\sㄱ-ㅎㅏ-ㅣ]*$/;
/** "비밀이에요", "말 못 해요", "말씀드리기 어려워요": asked where or how one knows, the speaker keeps it to themselves. */
const KEEPS_IT = new RegExp(
  "^(?:(?:그건|지금은|아직은?)\\s*)*(?:비밀(?:이에요|이야|임|요)?|말\\s*못\\s*(?:해요?|하겠어요?)|말할\\s*수\\s*없어요?|안\\s*알려\\s*줄(?:래요?|게요?)|노코멘트" +
    "|(?:(?:말|얘기|이야기)\\s*하기|(?:말씀|알려)\\s*드리기|밝히기)(?:가|는)?\\s*(?:(?:좀|조금|많이|너무)\\s*)?" +
    "(?:그래요|그렇네요|그런데요|싫(?:어요?|습니다)|(?:어려|부담스러)(?:워요?|운데요)|어렵(?:습니다|네요|겠어요)|(?:곤란|불편)(?:해요?|합니다|하네요)|힘들(?:어요?|네요)|힘듭니다))[.!~…\\s]*$",
);
/** "어딘지 모르겠어요", "정확한 날짜는 기억이 잘 안 나요": the speaker cannot say, in a few words. */
const CANNOT_SAY =
  /(?:모르겠|몰라|모릅니다|모름|기억(?:은|이|도)?\s*(?:(?:잘|전혀|하나도)\s*)?(?:안\s*[나남]|없|나지\s*않|못)|생각(?:은|이|도)?\s*(?:(?:잘|전혀)\s*)?(?:안\s*[나남]|나지\s*않)|(?:말|얘기|이야기)하기\s*싫|(?:말|얘기|이야기)하고\s*싶지\s*않)[가-힣]{0,5}[.!~…\sㄱ-ㅎㅏ-ㅣ]*$/;
/** "없어요", "딱히 없어요", "떠오르는 게 없어요", "더 할 말 없어요": asked where or when, nothing comes to mind. */
const NOTHING =
  /^(?:(?:아니요?|아뇨|글쎄요?|음+)[,.\s]*)?(?:(?:딱히|별로|전혀|따로|특별히|더(?:는|\s*이상)?|아무것도|그런\s*(?:거|건)|(?:떠오르는|생각나는|기억나는|아는|특별한)\s*(?:게|건|것은?|거|곳이?)|할\s*(?:말|얘기|이야기)(?:이|은|가|는|도)?)\s*)*없(?:어요?|음|습니다|네요?|는데요?|[죠지]|다)[.!~…\s]*$/;
/** "네, 기억나요", "알아요", "있어요": that there is an answer, without the answer. */
export const HAS_ONE =
  /^(?:(?:네|넵|예|응)[,.!~\s]*)?(?:(?:잘|다|조금|좀|대충|어느\s*정도)\s*)?(?:기억(?:은|이|도)?\s*(?:나(?:요|네요|죠)?|납니다|남|있어요|해요)|떠올라요|생각나요|알아요|알죠|있(?:어요?|습니다|음|죠)|말할게요|(?:말씀|알려)\s*드릴게요)[.!~…\s]*$/;

/** Words an answer starts with that are no part of it ("음 학교요", "네 회사에서요", "걍 집", "아직 학교에서요"). "아니" counts where the rest is an answer by itself. */
const FILLER = /^(?:(?:음+|어+|아|그게(?!\s*아니)|글쎄요?|네네?|넵|예|응|그냥|걍|아마도?|아직도?|아니요?|아뇨|(?:근데|그런데)요?|제\s*기억(?:으로는?|에는?|엔|상)|제가\s*(?:알기로는?|기억하기로는?))[,.!~\s]+)+/;
/** "잘 모르겠는데 작년 여름쯤이요", "정확히는 기억 안 나는데 학교 근처였어요": what follows is the answer. */
const HEDGE =
  /^(?:(?:정확(?:히는?|하게는?)|정확한\s*(?:날짜|시간|장소|때|곳)(?:는|은)|(?:날짜|시간|장소)(?:는|은|까지는)|확실히는|잘|저도|저는)\s*)*(?:모르겠(?:는데요?|지만|고요?|구)|모르(?:는데요?|지만|고)|(?:기억|생각)(?:은|이|도)?\s*(?:잘\s*)?(?:안\s*나(?:는데요?|지만|고요?)|나지(?:는|도)?\s*않(?:는데요?|지만|고요?)|없(?:는데요?|지만))|확실(?:하지|친|하진|하지는)\s*않(?:은데요?|지만))[,.\s]+/;
/** An answer without what stands before it: filler, a hedge, and the part it puts itself in place of ("회사 말고 …"). */
export const answerProper = (message: string) => message.trim().replace(FILLER, "").replace(HEDGE, "").replace(FILLER, "").replace(INSTEAD, "").replace(FILLER, "");
/** "회사가 아니라 집이었어요": what is turned down for what follows ("회사"); null when nothing is. */
export const turnedDownFor = (message: string) => INSTEAD.exec(message.trim().replace(FILLER, "").replace(HEDGE, ""))?.[1].trim() ?? null;
/** An answer that sets another one right. */
export const setsRight = (message: string) => turnedDownFor(message) !== null;

/** A day that is turned down and not replaced ("어제는 아니에요", "오늘은 안 그랬어요"). */
const NOT_THEN = /(?:은|는|이|가)?\s*(?:아니(?:에요|예요|야|었어요|고요?)|아닙니다|(?<!동)안\s*그랬)[가-힣]*[.!~\s]*$/;
/** "12/3", "12.3" in answer to "when": a month and a day. Elsewhere such figures may be a share or a score. */
const MONTH_AND_DAY = /^(1[0-2]|0?[1-9])\s*[/.\-]\s*(3[01]|[12]\d|0?[1-9])(?![\d./\-])일?/;
/** "아까요", "방금 전에요": earlier today, when it is the whole answer. */
const JUST_NOW = /^(?:아까(?:\s*전)?|방금(?:\s*전)?|(?:조금|좀)\s*전|금방)(?:에)?(?:\s*(아침|점심|저녁|낮|오전|오후|새벽)(?:에)?)?$/;

/** A day that leaves open which year, month or week it is of: "12월 3일", "3일", "금요일". */
const DAY_OF = /^(?:(?:1[0-2]|[1-9])월\s*\d{1,2}일|\d{1,2}일(?!\s*(?:전|동안|내내|뒤|후))|[월화수목금토일]요일)/;

function readWhen(answer: string, referenceDate: string, told?: string | null) {
  // "작년에 알게 된 사람이에요" tells of someone.
  if (NOT_THEN.test(answer) || /알게\s*된\s+(?!건|거|것|때)/.test(answer)) return null;
  const now = JUST_NOW.exec(bareAnswer(answer));
  const day = now ? "오늘 " + (now[1] ?? "") : answer.replace(MONTH_AND_DAY, "$1월 $2일");
  const anchor = DAY_OF.test(day) ? anchorOf(told) : undefined;
  const anchored = anchor ? parseDate(`${anchor} ${day}`, writtenOn(told) ?? referenceDate) : null;
  const parsed = anchored?.datetime ? anchored : parseDate(day, referenceDate);
  if (parsed.datetime) {
    // "저녁 8시쯤" that was told before its day goes with it.
    const datetime = keepingHour(parsed.datetime, told ? parseDate(`${dayText(parsed.datetime)} ${told}`).datetime : null);
    return { datetime, approximate: parsed.isApproximateTime, label: timeLabel({ ...parsed, datetime }) };
  }
  // No day, but the question asked for no more than what comes to mind: the words are kept as they are.
  // Of a whole sentence ("작년 봄에 빌려갔어요", "두 달 전에 시작됐어요") the time alone is kept.
  // "작년에도 그랬어요" says that it was so once more, not when it was.
  const timeText = /(?:에|작년)도\s/.test(answer) ? null : answeredWhen(answer, referenceDate) ?? (ofThatTime(answer) ? null : toldWhen(answer, referenceDate));
  return timeText ? { timeText, label: timeText } : null;
}

/** When it was, said before where ("어제 퇴근하고 회사 앞에서 맞았어요"). */
const SCENE_LEAD = new RegExp(
  `^(?:(?:${DAY_WORD}|그때|그날|당시|아침|점심|저녁|밤|새벽|낮|오전|오후)(?:에는|에|쯤에|쯤|은|는)?\\s+|(?:(?:[가-힣]{1,8}\\s+)?[가-힣]*(?:[하나치먹타]고|다가|면서))\\s+)+`,
);
/** Said instead of a place: "진짜요", "거기요" (which points back), "있음", "자료에서요", "지금 집이에요" (where the speaker is now). */
const NO_PLACE =
  /^(?:지금(?:은)?\s.+|진짜|정말|거짓말|글쎄|그냥|여기|거기|저기|그곳|그\s*자리|아무\s*데(?:나|도)?|어딘가|있음|없음|맞음|ㅇ+|ㄴ+|자료|증거|캡처|캡쳐|스크린샷|녹음|녹취|사진|영상|동영상|CCTV|블랙박스|(?:통장\s*|이체\s*|거래\s*)?내역|기록|서류|문서|통장|진단서|뉴스|기사)$/i;
/** A place that takes more than three words to say still ends in a word for one ("우리 동네 슈퍼 앞"). */
const PLACE_END = new RegExp(`(?:${PLACES}|앞|뒤|옆|(?<![제동불보치미편방])안|밖|사이|쪽|층|(?<![고모수편])집|(?<![가처])방|(?<![번통무병현면])역)$`, "i");
/** A place by its last word alone, with no "에서" to say so: "학교", "우리 집", "집 앞", "회사 3층". "가방" is none. */
const PLACE_ALONE = new RegExp(`(?:(?:${PLACES}|(?<![가-힣])(?:집|방|길)|[가-힣]{2,4}역)\\s*(?:앞|뒤|옆|안|밖|쪽|근처|\\d\\s*층)?|(?<=\\s)(?:앞|뒤|옆|안|밖)|\\d\\s*층)$`, "i");

/** Said online, which is a place here although the words name a means. */
const ONLINE = /(?:전화|문자|메시지|메세지|메일|카톡|카카오톡|톡|채팅|디엠|DM|인스타|온라인)$/i;
/**
 * Who, what, how often or why, said where a place was asked: "엄마요", "혼자요", "세 번이요", "주먹으로요",
 * "무서워서요". What ends in a word for a place ("엄마 집", "강남역") is one whatever stands before it.
 */
function noPlace(bare: string, people: Iterable<string>) {
  if (PLACE_END.test(bare) || ONLINE.test(bare)) return false;
  const last = (bare.split(/\s+/).at(-1) ?? "").replace(/(?<=..)들$/, "");
  return (
    isPersonWord(last, { knownNames: new Set(people) }) || /(?:사람|친구|애)$/.test(last) || (STOP_WORDS.has(last) && !/^(?:자동차|차|길|거리|주변|주위)$/.test(last)) ||
    /(?:(?:이?랑|하고)(?:\s*(?:같|함께|둘이))?|한테|에게|께|까지|부터|으로)$/.test(bare) || /(?:[워해아어여려져겨와]서|[하시먹가오치]고)$/.test(bare) ||
    /(?:\d|(?<![가-힣])(?:한|두|세|네|몇|여러|첫|다섯|여섯|일곱|여덟|아홉|열))\s*(?:번째?|명|분|원|만\s*원|회|차례|살|개|시쯤?|분쯤?)$/.test(bare) ||
    /^(?:이름|날짜|시간|시각|금액|번호|이유|내용)(?:은|는|이|가)\s/.test(bare) ||
    /^(?:언제|매일|맨날|날마다|매주|매달|몰래|짜증\s*나|화\s*나|맞아|싫어|좋아|아파|무서워|힘들어|제\s*(?:잘못|탓|얘기|이야기|일))$/.test(bare)
  );
}
/** "김민수가 집에서 때렸어요": who did it is no part of the place, unless the place is told by it ("김민수가 다니는 학원"). */
const withoutDoer = (place: string) => (/[가-힣](?:는|은|던|한|운|된)\s/.test(place) ? place : place.replace(/^(?!어린이\s)(?:제|내|걔|쟤|[가-힣]{2,5})(?:이|가)\s+(?=\S)/, ""));
function readWhere(answer: string, people: Iterable<string> = []) {
  if (TURNED_DOWN.test(answer) || readSource(answer)) return null;
  const named = /에서|에\s*있/.test(answer) ? placeIn(answer) : null;
  const bare = bareAnswer(answer)
    .replace(/에서(?:\s*있었던\s*일)?$/, "").replace(/에$/, "").replace(/에\s*(?:있을|있었을|갔을)\s*때$/, "")
    .replace(/(카톡|카카오톡|전화|문자|이메일|메일|메신저|채팅|인스타|디엠|DM|온라인)(?:으로|로)$/i, "$1").trim();
  if (!(bare + " ").replace(SCENE_LEAD, "") || NO_PLACE.test(bare)) return null;
  // "집에 가다가 맞았어요", "집에 가는 길이었어요": on the way there, which is not the place itself.
  const way = /(?:^|\s)((?!(?:앞|뒤|옆|쪽|밖|안|위|아래)(?:에|으로|로))[가-힣A-Za-z0-9]{1,12}(?:에|으로|로))\s*(?:걸어\s*|돌아\s*)?(가|오)(?:다가|는\s*(?:길|도중|중)|던\s*(?:길|도중|중))/.exec(answer);
  // "회사 주차장에서 그랬어요": the place stands before the act. When it was ("어제", "퇴근하고") is no part of it.
  const before = closesInPast(answer)
    ? withoutDoer(/^(.{1,30}?)에서(?:는|도)?\s+\S/.exec(answer)?.[1].replace(SCENE_LEAD, "").trim() ?? "") || undefined
    : undefined;
  // A short answer is the place itself ("회사 사무실에서요"); a longer one is searched for a place word.
  // A request or a clause ("정리해줘", "지갑을 잃어버렸어요", "이거 회사로 가요") is not itself a place.
  const verbal = /(?:으로|로|에|한테|에게|[을를])\s+[가-힣]*[가와돼져워해여려봐]$/.test(bare) || /(?:줘|주세|할래|할게|싶어|[가-힣]{2}해|합니다|하자|봐|볼래)요?$/.test(bare) || /(?:없|있|않|[^이]였|이었)(?:어요?|습니다|다)?$/.test(bare) || closesInPast(bare + "요");
  const words = bare.split(/\s+/).length;
  // An answer that ends in "…에서요", or in a word for a place, is a place by its form, also when it takes a
  // few more words to say ("김민수가 다니는 학원 앞에서요", "우리 동네 슈퍼 앞").
  const placed = (/에서(?:요|였어요|였습니다)?[.!~\s]*$/.test(answer) || PLACE_END.test(bare)) && words <= 6 && bare.length <= 30;
  const location = !verbal && !noPlace(bare, people) && (bare.length >= 2 || /^[집길역차밖산방강밭논절섬]$/.test(bare)) && ((bare.length <= 24 && words <= 3) || placed) ? bare : (way ? `${way[1]} ${way[2]}는 길` : before || named || null);
  return location ? { location, label: location } : null;
}

/** "직접 본 건 아니에요", "저는 못 봤어요", "제가 그 자리에 없었어요": not seen or gone through by the speaker. */
const NOT_FIRSTHAND =
  /(?:본|겪은|당한|목격한)\s*(?:건|것은|거는|게|것이|거|적은|적이|적도|일은)\s*(?:아니|없)|(?:보|겪|목격하|당하)(?:지|진|지는|지도)\s*(?:못|않|안)|(?<![가-힣])(?:못|안)\s*(?:봤|보았|봄|겪|당했)|직접(?:은|적으로는?)?\s*아니|(?:자리|현장|거기|그곳|곳|옆)(?:에|에는|엔)?\s*(?:(?:제가|저는|전)\s*)?(?:없었|안\s*(?:있|계))|^(?:저는|제가|전|나는|내가|난)\s*(?:그때\s*)?(?:거기\s*)?없었/;
/** "직접 보진 못했는데 친구한테 들었어요": what follows such a clause says how the speaker knows. */
const AFTER_DENIAL = /^.{0,30}?(?:못\s?|않|없|아니|안\s?[가-힣])[가-힣]{0,4}(?:고|구|는데|은데|ㄴ데|지만|데)요?[,.\s]+(?=\S)/;
const HEARD =
  /전해|소문|(?:한테|에게|께|께서|로부터)(?:서)?\s*(?:직접\s*)?들|(?:한테|에게|께)(?:서)?$|라고\s*하더|(?:말해|얘기해|이야기해|알려|가르쳐|일러)\s*(?:줬|주었|주셨|줘서|주셔서|줌|주더)|[았었했봤랬렸졌쳤]대(?:요|서)?$|다른\s*사람(?:한테|에게|이\s*(?:직접\s*)?(?:말|얘기|이야기|알려|봤|본|봄|보았)|$)|들은\s*(?:거|것|건|얘기|이야기|말)/;
/** What the speaker heard with their own ears: "소리만 들었어요", "욕을 들었어요". */
const HEARD_IT = /(?:소리|비명|고함|목소리|욕|욕설|막말|폭언|협박|놀림|반말)(?:를|을|만|도|는|은)?\s*(?:직접\s*)?(?:듣|들었|들음|들은)/;
const MATERIAL =
  "(?:자료|캡처|캡쳐|스크린샷|문자|메시지|메세지|카톡|카카오톡|톡|디엠|DM|메일|이메일|편지|녹음|녹취|사진|영상|동영상|CCTV|씨씨티비|시시티비|블랙박스|내역|기록|서류|문서|통장|진단서|뉴스|기사|인터넷|SNS|인스타|페북|유튜브|단톡방)";
/** "CCTV로 봤어요", "카톡 보고 알았어요", "문자요". "사진도 찍었어요" and "기록했어요" say something else. */
const SEEN_IN = new RegExp(
  `${MATERIAL}(?:\\s*(?:메시지|내역|파일|기록|화면|내용))?(?:(?:에서|에|으로|로|을|를|이|가|은|는)?\\s*(?:직접\\s*)?(?:보고|봤|본|보니|보면|보았|통해|통해서|확인|알았|알게|나와|나왔|남아|찍혀|들었|듣고|들어\\s*보)|(?:에서|으로|로)?$)`, "i",
);
/** The speaker was there: "저도 그 자리에 있었어요", "바로 옆에 있었어요", "같이 있었어요". */
const WAS_THERE =
  /^(?:(?:저도|제가|저는|전|나도|내가|나는|그때|그날|같이|함께|직접)\s*)*(?:(?:그|같은|바로)\s*)?(?:(?:자리|현장|옆|곳|거기|그곳)에?\s*(?:(?:같이|함께|직접)\s*)?|(?:같이|함께)\s*)있었/;
const I_SAW = /(?:제가|내가|저도|나도|저는|나는|전|난)\s*(?:다\s*)?(?:봤|본|봄|보고|보았|겪|당|맞(?:았|은|음)|들었)/;
const FIRSTHAND = new RegExp(
  I_SAW.source + "|직접|눈으로|겪(?:었|은|음|어)|당(?:했|한|함)|봤|보았|목격|당사자|본인|피해자|^(?:저|나|제가|내가)(?:예요?|에요?|야)?$|^(?:제|내)\\s*(?:일|얘기|이야기|경험)$",
);

/** "엄마가 봤어요", "동생이 당했어요": who else saw it or went through it, which does not say how the speaker knows. */
const OTHER_SAW =
  /(?:^|(?<!(?:^|\s)[저나](?:랑|와|하고))\s)(?!(?:제|내|저희|우리|둘|같)(?:가|이)\s)[가-힣]{1,8}(?:이|가|께서)\s+(?:(?:직접|다|같이|옆에서|먼저|그걸|그거|이걸|그\s*장면을)\s+)*(?:봤|보았|보셨|겪었|겪으셨|(?:목격|당)(?:했|하셨))/;
/** "들었어요" of what is not heard: "멍이 들었어요", "돈이 많이 들었어요", "칼을 들었어요", "힘들었어요". */
const NOT_HEARD =
  /(?:힘|멍|[가-힣]비|비용|값|돈|원|도둑|강도|잠|정|철|병|감기|칼|흉기|가위|몽둥이|막대기|방망이|가방|짐|손|보험|적금|겁|의심|생각|느낌|기분|마음에|눈에)(?:이|가|을|를|은|는|도|만)?\s*(?:(?:안|많이|꽤|조금|좀|더|자꾸)\s*)*들(?:었|음|은)/;

function readBasis(answer: string) {
  const said = AFTER_DENIAL.test(answer) ? answer.replace(AFTER_DENIAL, "") : answer;
  if (NOT_FIRSTHAND.test(said)) return null;
  const bare = bareAnswer(said);
  const basis =
    SEEN_IN.test(bare) && !/(?:한테|에게|께)(?:서)?\s/.test(bare) ? ("자료에서 확인" as const)
    : HEARD_IT.test(bare) && !HEARD.test(bare) ? ("직접 경험" as const)
    : HEARD.test(bare) || (/들었|들음|들은/.test(bare) && !FIRSTHAND.test(bare) && !NOT_HEARD.test(bare)) ? ("전해 들음" as const)
    : (FIRSTHAND.test(bare) || WAS_THERE.test(bare)) && (I_SAW.test(bare) || !OTHER_SAW.test(bare)) ? ("직접 경험" as const) : null;
  return basis ? { basis, label: basis } : null;
}
const SELF = "(?:(?:제가|저는|저도|전|내가|나는|나도|난)\\s*)?", ONLY_I = "(?:(?:제가|저는|전|내가|나는|난)\\s*)?";
const THAT = "(?:(?:그건|그거|그게|그\\s*일은|이건|이거)\\s*)?", IS = "(?:예요|에요|이에요|이예요|이야|야|입니다|임|이죠|죠|이고요|요)?";
const ONLY_SOURCE = new RegExp(
  [
    // "제가 직접 겪었어요", "봤어요". "저도 당했어요" tells that it happened to the speaker as well.
    `${THAT}(?:${SELF}(?:(?:직접|제\\s*눈으로|바로\\s*옆에서)\\s*)?(?:봤|보았|목격했)|${ONLY_I}(?:직접\\s*)?(?:겪었|경험했|당했))[가-힣]*`,
    `${THAT}${SELF}(?:직접\\s*)?(?:겪은|경험한|당한|본|목격한)\\s*(?:거|것|일|얘기|이야기)${IS}`,
    `${THAT}(?:${SELF}(?:본인|당사자|피해자|목격자)|(?:제|내)\\s*(?:일|얘기|이야기|경험))${IS}`,
    `${SELF}(?:(?:그때|그날)\\s*)?(?:(?:(?:그|같은|바로)\\s*)?(?:자리|현장|옆|거기)에?\\s*(?:(?:저도|제가|같이|함께|직접)\\s*)?|(?:같이|함께)\\s*)있었[가-힣]*`,
    // "친구한테 들었어요", "전해 들은 얘기예요", "엄마가 말해 줬어요"
    `${THAT}${SELF}(?:[가-힣]{1,8}\\s?[가-힣]{0,4}(?:한테|에게|께)(?:서)?\\s*)?(?:(?:직접|전해)\\s*)?(?:들었[가-힣]*|들은\\s*(?:거|것|일|얘기|이야기|말)${IS})`,
    `(?:[가-힣]{1,6}\\s)?[가-힣]{1,8}(?:이|가|께서)\\s*(?:(?:저한테|저에게|제게|나한테|내게)\\s*)?(?:말해|얘기해|이야기해|알려)\\s*(?:줬|주었|주셨|줌)[가-힣]*`,
    // "CCTV로 봤어요", "자료에서 확인했어요", "카톡 보고 알았어요"
    `${MATERIAL}(?:\\s*(?:메시지|내역|파일|기록|화면))?(?:으로|로|에서|에|을|를)?\\s*(?:보고\\s*)?(?:직접\\s*)?(?:봤|보았|들었|확인했|알았|나왔|나와\\s*있)[가-힣]*`,
  ].map((part) => `^${part}[.!~…\\s]*$`).join("|"), "i",
);
const readSource = (sentence: string) => (ONLY_SOURCE.test(answerProper(sentence)) ? (readBasis(answerProper(sentence))?.basis ?? null) : null);

/** What a message points back with before it says when or where: "그 일은", "그게", "날짜는", "장소를", "제가 맞은 건", "때린 곳은". */
const POINTING = new RegExp(
  "^(?:(?:(?:그|이)\\s?(?:일|거|건|게|것)(?:은|는|이|도)?|그때|그날)\\s+|(?:(?:이|그|방금)?\\s*기록(?:의|한|된)?\\s+)?(날짜|시점|시기|시간|시각|때|장소|곳|위치)(?:는|은|가|이|를|을)?\\s+" +
    "|(?:(?:제|내|저희|[가-힣]{2,5})(?:이|가)\\s+)?(?:(?:처음|먼저)\\s+)?[가-힣]{0,4}(?:은|는|던|[한린친운된난진간온본])\\s*(?:건|거는|것은|게|것이|(?:곳|날|일)(?:은|이)|(?:데|때)(?:는|가))\\s+)+",
);
/** "회사에서 그랬어요", "어제 있었던 일이에요": that it was so, after when and where. */
const IT_WAS = /\s+(?:(?:그랬|그런|일어났|벌어졌|생겼|있었|겪었|당했|시작(?:됐|되었|했))(?:어요?|습니다|음|죠|지요?|네요?|는데요?|거예요|거에요|다)?)[.!~…\s]*$/;
/** "장소를 학교로 바꿔 주세요", "8시로 고쳐 주세요": what stands before it is to be on the record instead. */
const CHANGE_TO = /(?:으로|로)\s*(?:고쳐|바꿔|수정해|정정해|변경해)\s*(?:주세요|주실래요|주십시오|줘요?)[.!~…\s]*$/;
const THE_MATTER = /(?:\s+(?:(?:있었던|생긴|벌어진|일어난|겪은|당한|그런)\s*)?|(?<=어제|그제|저께|오늘|작년|지난주|지난달))(?:일|거|것)$/;
export type Scene = {
  /** The words for when, as they were written ("어제 저녁에"). */
  when?: string;
  where?: string;
  /** Told of something already spoken of ("회사에서 그랬어요", "작년이었어요"), not ahead of it. */
  back: boolean;
  /** Told under its own name ("장소는 학교예요"), or to be changed to ("학교로 바꿔 주세요"). */
  labelled: boolean;
};
/** "어제 갔던 카페", "작년에 살던 집": the time is when the place was gone to, not when the matter was. */
const WENT_THERE = /^(?:[가-힣]+\s+)?(?:[가-힣]+던|간|온|산|만난|들른|이사한|이사\s*온|묵은)\s/;
/** A time that lies behind by its own words. Asked for material, "저녁에요" and "주말에요" may put the answer off. */
const liesBehind = (when: string) => !HOUR_ALONE.test(when) && !/^(?:오늘|이번|올해|금년|주말|평일|[월화수목금토일]요일|새해|연말|연초)/.test(when);
/** What each sentence of a message says of when, where and how the speaker knows; null when one of them says anything else. */
function factsOf(message: string, asked?: string) {
  const sentences = answerProper(message).split(/(?<=[.!~…])\s+|\n+/).filter((part) => part.trim());
  const facts = (sentences.length > 1 ? sentences : [message]).map((part) => ({ scene: sceneIn(part, asked), basis: readSource(part) }));
  return facts.every((f) => f.scene || f.basis) ? facts : null;
}
/** How the speaker knows, from a message that tells nothing else ("제가 당한 거예요", "친구한테 들었어요"): no event of its own. */
export const sourceOf = (message: string) => factsOf(message)?.find((f) => f.basis)?.basis ?? null;
/**
 * When and where, from a message that tells nothing else: "어제요", "작년 여름이었어요", "어제였어요. 회사에서요." Null for
 * every other message. `asked` is the question it was sent to ("record", "link", "evidence" or the topic of a
 * detail): a place without "에서" ("학교요") counts while a statement is offered or a detail is asked, asked for
 * material or how one knows "카톡에서요" names the material, and asked when it was "퇴근하는 길이었어요" says when.
 */
export function sceneOf(message: string, asked?: string): Scene | null {
  const scenes = (factsOf(message, asked) ?? []).flatMap((f) => f.scene ?? []);
  if (!scenes.length) return null;
  const when = scenes.find((s) => s.when)?.when, where = scenes.find((s) => s.where)?.where;
  return { ...(when ? { when } : {}), ...(where ? { where } : {}), back: scenes.some((s) => s.back), labelled: scenes.some((s) => s.labelled) };
}
function sceneIn(message: string, asked?: string): Scene | null {
  const ofMaterial = asked === "evidence" || asked === "link";
  const scene = readScene(message, !!asked && !ofMaterial);
  if (asked === "시점" && !scene?.when && /[는던]\s*길$/.test(scene?.where ?? "")) return null;
  if ((ofMaterial || asked === "알게 된 경위") && scene?.where && new RegExp(MATERIAL, "i").test(scene.where)) return null;
  return scene && !(ofMaterial && scene.when && !scene.back && !liesBehind(scene.when)) ? scene : null;
}
/** The time told ahead of a place: "어제 저녁에 …", or what was going on then ("점심시간에 …", "학원 끝나고 …", "퇴근길에 …"). */
function timeBefore(words: string) {
  const first = TIME_LEAD.exec(words)?.[0] ?? "", parts = words.slice(first.length).split(/\s+/);
  for (let n = Math.min(parts.length - 1, 4); n > 0; n--) {
    const during = parts.slice(0, n).join(" ").replace(/에(?:는)?$/, "");
    if (onlyWhen(during) || /^(?:[퇴출]근길|[하등][교굣]길)$/.test(during)) return first + parts.slice(0, n).join(" ") + " ";
  }
  return first;
}
function readScene(message: string, named: boolean): Scene | null {
  if (/[?？]/.test(message) || TURNED_DOWN.test(message)) return null;
  const answer = answerProper(message), pointing = POINTING.exec(answer), change = CHANGE_TO.exec(answer);
  const plain = answer.slice(pointing?.[0].length ?? 0, change?.index);
  const was = plain.replace(IT_WAS, ""), closed = bareAnswer(was), words = closed.replace(THE_MATTER, "").trim();
  const back = was !== plain || /(?:이었|였)[가-힣\s]{1,12}[.!~…\s]*$/.test(plain);
  if (!words || NOT_THEN.test(answer)) return null;
  const labelled = !!pointing?.[1] || !!change;
  if (onlyWhen(words) || JUST_NOW.test(words)) return { when: words, back, labelled };
  const first = timeBefore(words), lead = WENT_THERE.test(words.slice(first.length)) ? "" : first;
  const rest = withoutDoer(words.slice(lead.length).trim());
  // "학교였어요" says where by itself, "좋은 학교였어요" says what it was like.
  const bare = named || labelled || setsRight(message) || (back && !/[은는던한운든픈쁜큰난된]\s/.test(rest));
  const at = /^(.{1,24}?)에서$/.exec(rest)?.[1].trim() ?? (bare && words === closed && PLACE_ALONE.test(rest) ? rest : "");
  // "김민수를 만나고 회사" and "밥 먹다가 집" begin a sentence.
  if (!at || at.split(/\s+/).length > 4 || /[가-힣](?:[을를]|고|면서|다가|한테|에게|랑|하고)\s/.test(at)) return null;
  const where = readWhere(at + "에서요")?.location;
  return where ? { ...(lead.trim() ? { when: lead.replace(/(?:(?<=\S)에(?:는)?)?[\s,.]+$/, "") } : {}), where, back, labelled } : null;
}
/** The speaker says only that they did not see it themselves; how they know is still open. */
export const notFirsthand = (message: string) => NOT_FIRSTHAND.test(message) && !readBasis(answerProper(message));

/** The answer names only who else saw it ("엄마가 봤어요"). */
export const seenByOther = (message: string) => OTHER_SAW.test(message) && !readBasis(answerProper(message));

/** The speaker does not know, has nothing to add or keeps it to themselves: the detail stays empty. */
export const leavesOpen = (answer: string) => SKIP.test(answer) || KEEPS_IT.test(answer) || NOTHING.test(answer) || CANNOT_SAY.test(answer);

/**
 * What a short answer to "when / where / how do you know" puts on the record. `told` is the time the statement
 * tells itself: a day without a year is a day of that year. `people` are those it names: none of them is a place.
 */
export function readDetail(
  topic: string, message: string, referenceDate: string, told?: string | null, people?: Iterable<string>,
): { label: string; datetime?: string; approximate?: boolean; timeText?: string; location?: string; basis?: "직접 경험" | "전해 들음" | "자료에서 확인" } | null {
  const answer = answerProper(message);
  if (/^(?:네네?|넵|예|응|아니요?|아뇨|음+|글쎄요?)[.!~\s]*$/.test(answer) || HAS_ONE.test(answer) || leavesOpen(answer)) return null;
  // "제가 맞은 건 학교예요", "그 일은 작년 봄이에요": what points back at the matter is no part of the answer.
  const said = answer.replace(POINTING, "");
  return topic === "시점" ? readWhen(said, referenceDate, told) : topic === "장소" ? readWhere(said, people) : topic === "알게 된 경위" ? readBasis(answer) : null;
}
