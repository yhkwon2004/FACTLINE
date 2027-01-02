/**
 * A yes or a no to "기록으로 남겨 둘까요?" and "연결할까요?", and what is said to "함께 볼 자료가 있나요?",
 * in the words people of every age use ("그대로 적어 주세요", "기록 ㄱㄱ", "굳이 안 남겨도 돼요", "카톡이요").
 * A message counts only when it is made up of nothing but such words: any other word in it tells something.
 */

/** Marks and letters that close a chat message: "네ㅎㅎ", "ㅇㅋ!!", "없어요ㅠㅠ". */
const split = (text: string) =>
  text.split(/[\s,.!~…^·]+/).map((word) => (/^(?:[ㅇㄷ]ㅋ)+$/.test(word) ? word : word.replace(/[ㅎㅋㅠㅜ]+$/, ""))).filter(Boolean);
const list = (words: string) => `(?:${words.trim().split(/\s+/).join("|")})`;

const DO = "(?:기록|저장|연결|등록|추가|진행|정리|체크)";
const PLEASE = "(?:요|줘요?|죠|줭|주셈|주삼|주세요|주십시오|주실래요|주시겠어요|주시면|줄래요?|둬요?|두세요|두자|두죠|둘게요?|둘께요?|둘래요?|놔요?|놔줘요?|놔주세요|놓을게요?|놓아주세요|봐요?)";
const WILL = "(?:게요?|께요?|래요?)";
/** The words of a yes: the yes itself, what it says yes to, and how ("꼭", "그대로", "타임라인에"). */
const YES_PART = new RegExp(
  "^(?:" +
    "(?:네|넵|넹|넴|옙|예|응|웅|엉|어)+|ㅇ+|ㅇㅋ(?:ㄷㅋ)?|(?:ㅇㅋ)+|(?:오키|오케)+이?(?:요|도키)?|ok(?:ay)?|yes|yep|그래요?|그럼요?|그러[죠자]|그러세요|그럽시다|좋(?:아요?|습니다|[죠지]|네요)|맞(?:아요?|습니다|음|[죠지]|네요)|물론(?:이[죠지]|이에요|입니다|요)?|당연(?:히|[하]?[죠지]|해요|합니다|하죠)?|콜|고+|ㄱ+" +
    "|" + list("그렇게 그대로 이대로 그걸로 이걸로 그게 이게 이거 그거 이건 그건 이걸 그걸 이것 그것 이것도 그것도 이것은 그것은 이 그 내용 내용은 내용을 내용도 내용으로 문장 문장은 문장을 문장도 일 일은 일도 자료 자료가 자료는 자료를 자료도 파일 파일이 파일은 파일을 파일도 바로 지금 지금은 일단 일단은 우선 먼저 그냥 걍 다 모두 전부 둘 둘다 꼭 꼭이요 빨리 얼른 잘 좀 제발 타임라인 타임라인에 타임라인에도 타임라인에는 타임라인으로 글 글로 글로만 글만 글로요 글로만요 글만요 글이라도 글로라도 이대로요 그대로요") +
    `|${DO}(?:은|는|을|를|이|도|만|으로|으로만|으로도|까지|이라도)?(?:요|이요)?` +
    `|${DO}?(?:해${PLEASE}?|하(?:자|죠|지요|세요|십시오)|합시다|할${WILL}|해도|하게)` +
    `|(?:남겨|적어|올려|넣어|써|놔)(?:${PLEASE}|도)?|(?:남길|남겨둘|넣을|둘|놔둘)${WILL}|(?:남기|넣)(?:자|죠|세요)|${PLEASE}|돼요?|됩니다|되[죠지]|괜찮(?:아요?|습니다)|좋겠(?:어요?|습니다|네요)|하면` +
    "|(?:확실|정확)(?:해요?|합니다|함)|사실(?:이에요|입니다|임)" +
    "|부탁(?:해요?|드려요|드립니다|합니다|할게요|드릴게요|이요|요)?|드려요|드립니다" +
  ")$", "i",
);
/** Words that turn an offer down, alone or beside the words above ("안 남길래요", "기록하지 마세요", "그건 빼 주세요"). */
const NO_PART = new RegExp(
  "^(?:아니(?:요?|야|에요|예요|다|오)?|아뇨|아닙니다|아님|노+|no+|nope|ㄴ+|안|말고요?|말[자죠]|마(?:요|세요|십시오)?|말아(?:요|줘요?|주세요)?|않(?:을게요?|을래요?|아요?|아도|겠습니다|겠어요|습니다)" +
    `|안${DO}?(?:해요?|함|할${WILL}|해도|남겨요?|남겨도|남길${WILL}|적어도|적을${WILL})` +
    `|(?:취소|삭제|패스|스킵)(?:요|해${PLEASE}?|할${WILL}|하[죠자]|함)?|(?:지워|빼|없애)${PLEASE}?|빼고요?|(?:뺄|지울)${WILL}|없던|굳이(?:요|는)?|별로(?:요|예요|에요)?|싫(?:어요?|습니다|은데요?|음|네요)|됐(?:어요?|습니다|음|네요|고요))$`,
  "i",
);
/** Words that only lead up to one of those: "기록하지 …", "남기고 싶지 …", "없던 걸로 …". */
const NO_LEAD = new RegExp(`^(?:${DO}?하(?:지|지는|지도|기|고|기는)|(?:남기|적|넣|쓰)(?:지|지는|지도|기|고|기는)|싶지(?:는|도)?|적을${WILL}|걸로|것으로|일로|거로|요)$`);
/** "그냥 둘게요", "그대로 놔 주세요": left as it is, unless it says how it is kept ("기록으로 둘게요", "남겨 둘게요"). */
const LEAVES = /^(?:둘게요?|둘께요?|둘래요?|둬요?|두세요|두[자죠]|놔(?:둬요?|두세요|둘게요?)?|놔요|놔둘(?:게요?|래요?)|놔줘요?|놔주세요)$/;
const KEPT_BY = /(?:해|남겨|적어|올려|넣어|써|글로|글로만|글로라도|기록으로|기록으로만|내용으로|타임라인에)$/;
/** Thanks beside an answer ("네 감사합니다", "해 주시면 감사하겠습니다") say nothing of the answer itself. */
const THANKS = /^(?:감사(?:해요?|합니다|하겠습니다|하겠어요|드려요|드립니다|욤?)?|고마(?:워요?|웠어요)|고맙(?:습니다|겠습니다|겠어요)|땡큐|ㄱㅅ+|thanks?|수고하세요)$/i;
/** "필요 없어요", "안 해도 될 것 같아요": said in two or three words that mean one. */
const NO_NEED = /필요\s*(?:는|가|까지는?)?\s*없[가-힣]*(?:\s*(?:것|거)\s*같[가-힣]*|\s*듯[가-힣]*)?/g;
const LIKE_SO = /\s*(?:될|할)\s*(?:것|거)\s*같(?:아요?|습니다|네요|은데요?)/g, SEEMS_GOOD = /좋을\s*(?:것|거)\s*같[가-힣]*/g, SEEMS_RIGHT = /맞는\s*(?:것|거)\s*같[가-힣]*/g;

/** Whether a message made up of such words agrees, turns something down or leaves it as it is; null when it holds anything else. */
function read(message: string): { act: "affirm" | "deny" | "leave"; settled: boolean } | null {
  const words = split(message.replace(NO_NEED, " 안해요 ").replace(LIKE_SO, " 돼요 ").replace(SEEMS_GOOD, " 좋아요 ").replace(SEEMS_RIGHT, " 맞아요 ")).filter((word) => !THANKS.test(word));
  if (!words.length || !words.every((word) => YES_PART.test(word) || NO_PART.test(word) || NO_LEAD.test(word))) return null;
  const [before, last] = [words[words.length - 2], words[words.length - 1]];
  // "좋아요, 취소해 주세요" agrees and takes back at once, which is asked again.
  if (words.some((word) => NO_PART.test(word) && !/^됐/.test(word))) return PLEASED.test(words[0]) ? null : { act: "deny", settled: true };
  const left = words.findIndex((word) => LEAVES.test(word));
  if (left >= 0 && !KEPT_BY.test(words[left - 1] ?? "")) return { act: "leave", settled: true };
  // "기록은 됐어요" and "됐어요" turn it down; "기록 됐어요" says that it is done.
  if (/^됐/.test(last)) return !before || /[은는건냥]$/.test(before) ? { act: "deny", settled: true } : null;
  // "기록은 괜찮아요" is a no, "기록해도 괜찮아요" a yes.
  if (/^괜찮/.test(last)) return { act: before && /도$/.test(before) ? "affirm" : "deny", settled: true };
  // "기록하지 …" breaks off before it says which.
  return NO_LEAD.test(last) ? null : { act: "affirm", settled: left >= 0 || words.some((word) => SETTLES.test(word)) };
}
const PLEASED = /^(?:좋|콜|고|ㄱ|ok|yes)/i;
/** A word that settles it: a yes, what to do with the statement, a request. "이거" and "지금" alone do not. */
const SETTLES = new RegExp(`^(?:(?:네|넵|넹|넴|옙|예|응|웅|엉|어)+$|ㅇ|오|ok|ye|그래|그럼|그러|그럽|좋|맞|물론|당연|콜|고|ㄱ|${DO}|해|하|할|남|적어|올려|넣|써|부탁)`, "i");

/** A yes or a no to an offer, when the whole message is one; null when it holds anything else. */
export function offerReply(message: string): "affirm" | "deny" | null {
  const said = read(message);
  return !said?.settled ? null : said.act === "affirm" ? "affirm" : "deny";
}
/** Asks for the statement to be taken away, which is more than a no to the question asked. */
export const takesAway = (message: string) => /취소|지워|지울|삭제|없애|빼|뺄|없던/.test(message);

/** What the statement just filed shall stay as: "글로만 남길게요", "자료 없이 기록할게요", "그대로 적어 주세요". */
const WITHOUT = /자료(?:는|가|도|를)?\s*없이(?:요)?|(?:자료(?:는|가)?\s*)?없어도/g;
export function keptAsText(message: string) {
  const text = message.replace(WITHOUT, " 글로 ");
  const act = read(text)?.act;
  return act === "leave" || (act === "affirm" && /글|기록|저장|남[겨길기]|적어|이대로|그대로/.test(text) && !/연결|올려|추가/.test(text));
}

const THING =
  "(?:자료|증거|기록|파일|캡처|캡쳐|캡춰|스샷|스크린샷|녹음|녹취록?|녹화|사진|문서|서류|계약서|영수증|내역서?|명세서|영상|동영상|비디오|문자|카톡|카카오톡|톡|메시지|메세지|디엠|DM|메일|이메일|진단서|소견서|처방전|편지|쪽지|메모|일기|통장|CCTV|씨씨티비|블랙박스|대화|대화방|채팅|단톡방|화면|음성|통화|이체|입금|송금|계좌|거래|병원|진료|상처|멍|현장|목소리|출퇴근|근무|근로|급여|월급|차용증|각서|확인서|장부)";
const THINGS = new RegExp(
  `^(?:${THING}+(?:본|록|방|것|거|들)?(?:이랑|랑|하고|과|와|은|는|이|가|도|만|밖에|정도|뿐|의|에|에서|으로|로)?(?:요|이요|이에요|예요|에요|입니다|임|있어요|있음|있습니다|정도요|뿐이에요|뿐이요)?)$`, "i",
);
/** What may stand beside the thing named: that there is some, how much, and whose it is. */
const KEEPS =
  /^(?:있(?:어요?|습니다|음|슴|[죠지]|는데요?|네요|긴|기는|긴해요|긴한데요?|을걸요?|는것|는거)|해요?|한데요?|합니다|함|하나|둘|몇|개|장|몇개|몇장|조금|좀|많이|많아요|여러|다|모두|전부|정도|정도요|밖에|뿐이에요|뿐이요|그리고|이랑|랑|하고|및|제가|저한테|저는|그때|그날|찍은|보낸|받은|주고받은|나눈|남은|모은|적은|쓴|저장한|캡처한|녹음한|거|것|게|거요|것도|네|넵|예|응|음|일단|우선|지금|지금은|아마|몇개요|하나요|개요|장요)$/;
/** A paper made out for the speaker: "진단서를 끊었어요", "병원에서 소견서 받았어요". */
const PAPER = /(?:진단서|소견서|확인서|증명서|처방전|서류)(?:은|는|을|를|도)?\s*(?:끊|떼|뗐|발급\s*받|받)(?:었|았)?(?:어요?|습니다|음|죠|지|는데요?)$/;
export const hasPaper = (message: string) => PAPER.test(answerOf(message));
/** What the speaker did to have it: "캡처해 뒀어요", "녹음했어요", "사진 찍어 놨어요", "갖고 있어요". */
const PUT_BY =
  /(?:찍어|캡처해|캡쳐해|녹음해|녹화해|저장해|모아|남겨|보관해|받아|적어|챙겨|뽑아|떼어?|갖고|가지고)\s*(?:뒀|놨|놓았|두었|있)[가-힣]{0,4}$|(?:녹음|녹화|캡처|캡쳐|저장|보관)(?:은|을|도|본)?\s*(?:했(?:어요?|습니다|음|죠|지|는데요?)|함|중(?:이에요|입니다)?|하고\s*있(?:어요?|습니다))$|(?:사진|영상|동영상|상처|멍)(?:은|을|도|든\s*(?:곳|데))?\s*찍었(?:어요?|습니다|음|죠|지|는데요?)$/;
/** "카톡밖에 없어요", "녹음은 없고 문자는 있어요": there is something, whatever is missing beside it. */
const SOME_LEFT = /밖에\s*(?:없|안\s*남)|(?:있|남았|갖고\s*있)(?:는데|고|지만|긴|으나)|없(?:고|지만|는데|어도)\s.*있|뿐(?:이에요|이요|입니다|임|이야)/;
/** "찾아보면 있을 거예요", "있을 것 같아요": it has to be looked for first. */
const MAY_HAVE = new RegExp(`^(?:.*(?:찾|뒤지|확인하|물어)\\S*\\s+)?(?:\\S+\\s+)?(?:${THING}\\S*|아마|어딘가에?|집에|회사에|폰에|휴대폰에|핸드폰에|컴퓨터에)?\\s*(?:아직\\s*|아마\\s*)?(?:남아\\s*)?있을\\s*(?:거|것|걸|듯|지도|수도)\\S*(?:\\s*(?:같|몰|있|없)\\S*)?$`, "i");
/** There may be some, to be looked for first; told apart from "걔가 또 집 앞에 있을 거예요" by what is named. */
export const mayHave = (message: string) => MAY_HAVE.test(message.replace(/[.!~…ㅎㅋㅠㅜ\s]+$/, ""));
/** The answer without what leads up to it and what closes it: "네 근데 …", "일단 …", "…ㅠㅠ". */
const answerOf = (text: string) => text.replace(/[.!~…ㅎㅋㅠㅜ\s]+$/, "").replace(/^(?:(?:네네?|넵|예|음+|아|그게|그건|근데|그런데|일단은?|우선은?)[,.!~\s]+)+/, "");
/** What can be got hold of later. A wage or a contract not handed over yet is a matter of its own. */
const TO_GET =
  "(?:자료|증거|파일|캡처|캡쳐|스샷|녹음|녹취록?|녹화|사진|영상|동영상|CCTV|씨씨티비|블랙박스|진단서|소견서|처방전|(?:병원|진료|의료|통화|이체|거래)\\s*(?:기록|내역))(?:본|파일|영상)?";
const IT = `(?:${TO_GET}(?:은|는|이|가|을|를|도)?\\s+)?`, AS_FOR_IT = `(?:${TO_GET}(?:은|는|도)?\\s+)?`;
const AT_PRESENT = "(?:(?:아직(?:은|도|까지(?:는|도)?)?|지금(?:은|당장은?)?|당장은?|오늘은|여기서는?|여기선)\\s+)";
/** "회사라서", "차단당해서", "밖이라": why it cannot be done now. */
const BECAUSE = "(?:(?:\\S+\\s+){0,3}\\S*(?:라서?|[아어여해워와려가나돼]서|니까|는데)\\s+)";
const TO_WHOM = "(?:\\S+(?:에|에다|에서|한테|에게|께)\\s+)?";
/** Those who keep what was handed in. */
const KEEPERS = "(?:경찰서?|형사님?|수사관님?|검찰|변호사님?|노무사님?|법원|노동청|노동부|상담소|상담사님?|공단|교육청|학교|선생님|병원|보험사|회사|본사|인사팀)";
/** Where it lies out of reach: at home, at work, on someone else's phone. */
const ELSEWHERE =
  "(?:(?:동생|친구|언니|오빠|누나|형|엄마|아빠|남편|아내|와이프|부모님|가족|예전|옛날)\\s*(?:폰|휴대폰|핸드폰|전화기?|컴퓨터|노트북|집)|집|본가|회사|사무실|학교|직장|병원|경찰서?|차|서랍)";
/** There may be some, but none to attach now. Each of these is the whole answer. */
const NOT_YET = [
  // It cannot be done here and now: "지금은 못 올려요", "회사라 안 돼요", "차단당해서 못 봐요".
  `${IT}(?:${BECAUSE}${AT_PRESENT}?|${AT_PRESENT})${IT}(?:못\\s*(?:올리|올려|올릴|보내|첨부|하|해|찾|봐|보(?:겠|여)|열|꺼내)|안\\s*(?:돼|되|됩|열)|(?:올리|첨부하|보내|찾)기(?:가|는)?\\s*(?:어려|힘들|좀)|(?:올릴|첨부할|보낼|찾을)\\s*수(?:가|는)?\\s*없)\\S*`,
  // It is not there yet: "아직 못 구했어요", "CCTV는 아직 확인 못 했어요", "진단서는 아직 못 받았어요".
  `${IT}${AT_PRESENT}${IT}(?:(?:확인|준비|정리|캡처|캡쳐|녹음|첨부)(?:을|를|은|는|이|가|도)?\\s*)?(?:안|못)\\s*(?:봤|구했|찾았|찍었|했|됐|모았|뽑았|뗐|끊었|챙겼|나왔)\\S*`,
  `${TO_GET}(?:은|는|이|가|을|를|도)?\\s+${AT_PRESENT}?(?:안|못)\\s*받(?:았|아)\\S*`,
  // It has to be looked for or asked for: "찾아봐야 할 것 같아요", "찾는 중이에요", "병원에 요청해 놨어요", "진단서는 내일 뗄 거예요".
  `${TO_WHOM}${IT}(?:(?:좀|다시|한번|한\\s*번)\\s+)*(?:찾아|확인(?:해|을)?|물어|알아|뒤져)\\s*(?:봐야|보고\\s*(?:있|나서|올|말)|보는\\s*중|볼\\s*(?:거|예정|생각))\\S*(?:\\s*(?:해|돼|되|알|할|될|것|거|같)\\S*)*`,
  `${IT}(?:(?:찾|알아보|확인하|모으|준비하|정리하)(?:는\\s*중|고\\s*있)|준비\\s*중)\\S*`,
  `${TO_WHOM}${IT}(?:발급\\s*)?(?:신청|요청|부탁|의뢰|문의)(?:을|를)?\\s*(?:했|해\\s*(?:뒀|놨|놓|두|보|봐|볼)|하려|할\\s*(?:거|예정|생각)|할게|중|드렸)\\S*`,
  `${TO_WHOM}${TO_GET}(?:은|는|을|를|도)?\\s+(?:\\S+\\s+){0,2}(?:(?:끊|받|찾)(?:으려|으러|을\\s*(?:거|예정|생각|게))|(?:떼|뽑|구하|모으|챙기)(?:려|러)|(?:뗄|뽑을|구할|모을|챙길)\\s*(?:거|예정|생각|게))\\S*(?:\\s*(?:해|가|갈|거)\\S*)*`,
  // Someone else has it, or it lies somewhere else: "사진은 경찰에 냈어요", "동생이 갖고 있어요", "집에 두고 왔어요".
  `${AS_FOR_IT}${KEEPERS}(?:에다?|한테|에게|께)\\s+(?:(?:이미|벌써|다|전부)\\s+)*(?:냈|제출했|넘겼|맡겼|보냈|줬|드렸)\\S*`,
  `${AS_FOR_IT}(?!(?:제|내)가)[가-힣]{1,6}(?:이|가|에서|께서)\\s+(?:(?:아직|다|지금)\\s+)*(?:갖|가지|보관하|들)고\\s*(?:있|계)\\S*`,
  `${IT}${AT_PRESENT}?${ELSEWHERE}에\\s*(?:있|두고\\s*왔|놓고\\s*왔|놔두고\\s*왔)\\S*`,
].map((answer) => new RegExp(`^${answer}$`, "i"));
export const notYet = (message: string) => NOT_YET.some((answer) => answer.test(answerOf(message)));

/**
 * Says what the material is by who made it or sent it: "김민수가 보낸 문자예요", "엄마가 찍어 준 사진이요",
 * "병원에서 받은 진단서예요". One that is gone ("지운 문자예요") is none to attach.
 */
const MADE_BY = new RegExp(
  "^(?!.*(?:(?:^|\\s)(?:못|안)\\s|지운|지워|삭제|없|잃어버|(?:무슨|어떤|뭔|어느)\\s+\\S+$))(?:\\S+\\s+){1,6}(?:" +
    "(?:자료|증거|파일|캡처|캡쳐|스샷|스크린샷|녹음|녹취록?|녹화|사진|문서|서류|계약서|영수증|내역서?|명세서|영상|동영상|비디오|문자|카톡|카카오톡|톡|메시지|메세지|디엠|DM|메일|이메일|진단서|소견서|처방전|편지|쪽지|메모|일기|CCTV|씨씨티비|블랙박스|차용증|각서|확인서|장부)+(?:본|파일|내용|내역|들)?" +
    "|(?:보낸|찍은|쓴|적은|녹음한|녹화한|캡처한|캡쳐한|받은|저장한|(?:보내|찍어|써|적어)\\s*준)\\s*(?:거|것)(?:들)?" +
  ")(?:이에요|예요|에요|입니다|이요|요|임|이야|야|인데요?|이고요?)$", "i",
);
export const describesMaterial = (message: string) => MADE_BY.test(answerOf(message));

/** "영수증도 돼요?", "이런 것도 증거가 돼요?", "어떤 게 자료예요?": asks what may be attached. */
const WHAT_COUNTS = new RegExp(
  "^(?:(?:혹시|그럼|그러면|근데)\\s+)*(?:" +
    `(?:(?:이런|그런|저런)\\s*(?:거|것|게|건)|이거|그거|이것|그것|손글씨|(?:${THING}|이체|입금)+(?:\\s*(?:${THING})+)?)(?:도|는|은|이|가)?\\s*(?:(?:자료|증거)(?:로|가|도)?\\s*)?` +
    "(?:(?:자료|증거)?(?:예요|에요|인가요)|(?:(?:올려도|첨부해도|보내도|써도)\\s*)?(?:돼|되|괜찮|가능|(?:쓸|올릴|첨부할)\\s*수\\s*있)\\S*)" +
    "|(?:어떤|무슨|뭐)\\s*(?:게|것이|거가|가)?\\s*(?:자료|증거)(?:예요|에요|인가요|가\\s*(?:돼|되)\\S*)" +
  ")[\\s?？.!~]*$", "i",
);
export const asksWhatCounts = (message: string) => WHAT_COUNTS.test(message.trim()) && /(?:[?？]|나요|까요|돼요|가능해요|괜찮아요)[\s.!~]*$/.test(message);
/** "올릴 줄 몰라요", "파일이 안 올라가요", "첨부가 안 돼요": how to attach has to be told. */
const CANNOT_ATTACH =
  /(?:올릴|첨부할|보낼)\s*줄(?:을|도)?\s*(?:몰라|모르|모름)|(?:올리|첨부하|보내)는\s*(?:법|방법|거|것|지|데)?(?:을|를|도|이)?\s*(?:잘\s*)?(?:몰라|모르|모름|어려)|(?:파일|사진|자료|녹음|영상|동영상|문서|캡처|용량)[가-힣]*\s(?:\S+\s){0,2}(?:안\s*올라[가감]|올라가[지질]\s*않)|(?:첨부|업로드)(?:가|는|도|이)?\s*(?:안\s*(?:돼|되|됨|됩)|실패)/;
export const cannotAttach = (message: string) => message.length <= 40 && CANNOT_ATTACH.test(message);
const MISSING = /없(?:음|슴|[죠지]|다|는\s*(?:듯|것\s*같|거\s*같|걸로|상태)|을\s*(?:거|것|걸|듯))|업(?:어요?|음|슴|네요)|없(?:구요|고요)$/;

/** What a short answer says of material to attach; null when it names none. */
export function materialReply(message: string): "have" | "lack" | "defer" | null {
  const text = message.replace(/[.!~…ㅎㅋㅠㅜ\s]+$/, "");
  if (mayHave(text) || notYet(text)) return "defer";
  if (SOME_LEFT.test(text) && new RegExp(THING, "i").test(text)) return "have";
  if (MISSING.test(text)) return "lack";
  if (PUT_BY.test(text) || PAPER.test(text)) return "have";
  const words = split(text);
  return words.length && words.every((word) => THINGS.test(word) || KEEPS.test(word)) && words.some((word) => THINGS.test(word) || /^있/.test(word)) ? "have" : null;
}
