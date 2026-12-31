/**
 * Hand-written knowledge base of the engine.
 *
 * The classifiers have no pretrained embedding to lean on, so meaning that
 * must generalise across wording ("송금했다" ≈ "돈을 돌려주었다") is supplied here
 * as concept classes. Entries are dictionary stems; `matchStem` in hangul.ts
 * recognises their conjugated forms. The lists were written from general
 * knowledge of Korean dispute and counselling vocabulary, not fitted to the
 * evaluation split.
 */
import { decompose, hasTenseFinal, matchStem } from "./hangul";
import wordLists from "./models/words.json";

export type Concept =
  | "money" | "repay" | "borrow" | "take" | "coerce"
  | "physical" | "touch" | "injury" | "threat" | "insult" | "rumor"
  | "exclude" | "cyber" | "contact" | "speech"
  | "family" | "work" | "contract"
  | "emotion" | "counsel" | "daily"
  | "unknown" | "evidence" | "repeat" | "witness"
  | "question" | "correction" | "summary";

type Entry = {
  /** Nouns and fixed phrases, matched as substrings of an eojeol (or exactly, when one syllable). */
  n?: string;
  /** Verb and adjective stems, matched at the start of an eojeol in any conjugation. */
  v?: string;
};

const words = (value?: string) => (value ? value.split(/\s+/).filter(Boolean) : []);

const SOURCE: Record<Concept, Entry> = {
  money: {
    n: "돈 송금 입금 이체 계좌 통장 대금 비용 현금 금액 환불 반환 변제 차용 대출 이자 보증금 월세 전세 계약금 잔금 수수료 정산 결제 카드값 외상 빚 채무 용돈 급여 월급 임금 수당 퇴직금 합의금 위약금 투자금 원금 대여 물품대금 중도금 관리비 회비 축의금 선금 미수금 체불 지급 지불 납부 영수증 만원 천원 억원 백만원",
    v: "송금하 입금하 이체하 지급하 지불하 결제하 환불하 부치 납부하 정산하 투자하 내 건네 쥐여주",
  },
  repay: {
    n: "상환 반납",
    v: "갚 돌려주 돌려받 되돌려주 변제하 반환하 물어주 배상하 보상하 상환하",
  },
  borrow: { v: "빌리 빌려주 빌려가 꾸 꿔주 대출받 차용하 융통하" },
  take: {
    n: "갈취 절도 강탈 도난",
    v: "빼앗 뺏 가져가 훔치 뜯 갈취하 강탈하 가로채 챙기 들고가 슬쩍하 탈취하",
  },
  coerce: {
    n: "강요 강제로 억지로 심부름 셔틀 강제 협박해서 시켜서 대신",
    v: "시키 강요하 강제하 요구하 내놓 사오 해오 가져오 떠넘기 부려먹",
  },
  physical: {
    n: "폭행 구타 주먹 뺨 따귀 발길질 멱살 폭력 몸싸움 손찌검 발로 팔꿈치 머리채 맞았 맞고 얻어맞",
    v: "때리 치 차 밀 밀치 밀어 비틀 잡아당기 당기 꼬집 할퀴 던지 조르 걷어차 가격하 폭행하 구타하 넘어뜨리 쓰러뜨리 붙잡 움켜쥐 찌르 휘두르 내리치 짓밟 밟 꺾 누르 깨물 패 두들기 후려치 잡아끌 끌고가 내던지 흔들 움켜잡",
  },
  // 만졌어요, 더듬었어요, 껴안았어요: hands on someone's body without a blow. A record tells it as unwanted; a hug from a
  // parent is told the same way, so the classifiers learn which from the rest of the sentence.
  touch: {
    n: "추행 성추행 강제추행 성폭행 성폭력 성범죄 스킨십 신체접촉",
    v: "만지 더듬 껴안 끌어안 쓰다듬 주무르 주물러 주물렀 추행하 성추행하 성폭행하 입맞추 입맞췄 뽀뽀하 핥 덮치",
  },
  injury: {
    n: "상해 상처 부상 진단서 진단 통증 멍 골절 타박상 치료비 입원 응급실 흉터 출혈",
    v: "다치 부러지 찢어지 붓 아프 쓰러지 기절하",
  },
  threat: {
    n: "협박 위협 보복 겁 살해 각오 신상 폭로 흉기 칼 가만두지 가만안두 죽여버 없애버 불지르",
    v: "죽이 협박하 위협하 해치 보복하 겁주 폭로하 을러대 으르 벼르 저주하 다치게",
  },
  insult: {
    n: "욕 욕설 모욕 비하 조롱 폭언 막말 험담 인신공격 성희롱 비난 비방 조리돌림 망신 쌍욕 반말 고함 소리를 시비",
    v: "욕하 모욕하 비하하 조롱하 놀리 비난하 비방하 헐뜯 깎아내리 비웃 무시하 소리지르 윽박지르 면박주 흉보 깔보 얕보",
  },
  rumor: { n: "소문 루머 헛소문 뒷담화 뒷담 뒷말 유언비어 허위사실 거짓말 모함 누명", v: "퍼뜨리 퍼트리 소문내 떠벌리 지어내 꾸며내 모함하 덮어씌우" },
  exclude: {
    n: "따돌림 왕따 은따 제외 배제 무시 소외 나만 혼자만 끼워 투명인간 외면",
    v: "따돌리 제외하 배제하 내보내 빼 피하 외면하 소외시키 끼워주 모른척하 쫓아내 내쫓 강퇴하",
  },
  cyber: {
    n: "단체방 단톡 단톡방 채팅방 게시판 게시글 사진 동영상 영상 온라인 인터넷 에스엔에스 인스타 페이스북 유튜브 댓글 계정 캡처 스크린샷 합성 유포 공유 허락 몰래 불법촬영 디엠 커뮤니티 익명 신상털 도용 사칭 프로필",
    v: "올리 게시하 공유하 유포하 캡처하 퍼나르 도용하 사칭하 촬영하 찍 태그하 박제하",
  },
  contact: {
    n: "전화 문자 메시지 연락 통화 카톡 카카오톡 메일 이메일 답장 메신저 음성메시지 부재중 수신 발신 톡",
    v: "전화하 연락하 통화하 문자하 답장하 차단하 수신하",
  },
  speech: {
    n: "대화 이야기 얘기 설명 통보 상의 논의 면담 회의 말",
    v: "말하 얘기하 이야기하 설명하 알리 전하 묻 물어보 대답하 답하 부르 통보하 상의하 논의하 주고받 털어놓 밝히 언급하 전달하 안내하",
  },
  family: {
    n: "배우자 부부 형제 자매 남매 아버지 어머니 아빠 엄마 부모 자녀 자식 아들 딸 언니 누나 오빠 형 동생 남편 아내 할머니 할아버지 삼촌 이모 고모 숙모 사촌 조카 손자 손녀 친척 가족 시어머니 시아버지 장인 장모 며느리 사위 결혼 이혼 혼인 입양 식구 친정 시댁 처가 외삼촌 친오빠 친언니 친형 친동생 친누나 큰아버지 작은아버지 쌍둥이 의붓",
  },
  work: {
    n: "회사 직장 입사 퇴사 고용 채용 직원 동료 상사 부하 팀장 사장 대표 사업 업무 근무 거래처 가게 매장 운영 알바 아르바이트 근로 출근 퇴근 해고 동업 파트너 소속 부서 인턴 점장 매니저 사원 대리 과장 부장 차장 이사 고용주 근로자 사업주 원장 관리자 동기 선임 후임 수습 프리랜서 하청 원청",
    v: "일하 근무하 입사하 퇴사하 고용하 채용하 해고하 운영하 동업하 출근하 퇴근하 맡",
  },
  contract: { n: "계약 계약서 약정 합의 합의서 각서 서명 날인 도장 조건 위약 해지 파기 갱신", v: "맺 체결하 약속하 합의하 서명하 계약하 해지하 파기하" },
  emotion: {
    n: "불안 우울 스트레스 눈물 걱정 공포 두려움 무기력 불면 악몽 트라우마 자책 죄책감 수치심 분노 짜증 긴장 초조 절망 외로움 상처받 마음 가슴 집중 식욕 잠 한숨",
    v: "불안하 두렵 두려워 무섭 무서워 우울하 힘들 괴롭 슬프 슬퍼 외롭 답답하 울 떨리 지치 속상하 서럽 억울하 화나 겁나 걱정하 어렵 어려워 괴로워 심하 막막하 멍하 죽고싶",
  },
  counsel: {
    n: "상담 상담실 상담사 상담센터 위클래스 보건실 정신과 심리 치료 도움 지원 보호 신고 선생님 담임 경찰 병원 센터 기관 변호사 노무사 상담소 쉼터",
    v: "상담하 상담받 방문하 찾아가 신고하 도움받 털어놓 진료받 치료받 의논하",
  },
  daily: {
    n: "도서관 점심 저녁 아침 축구 숙제 버스 지하철 수업 산책 메모 일정 공부 운동 영화 게임 여행 쇼핑 청소 식사 독서 학원 숙소 날씨 준비 과제 시험 휴식 낮잠 요리 장보기",
    v: "읽 먹 공부하 운동하 놀 쉬 자 일어나 씻 청소하 산책하 메모하 여행하 구경하 배우 걷 달리 타 마시 요리하 정리하",
  },
  unknown: {
    n: "불분명 미확인 모름 불확실 아마 추측 추정 의혹 글쎄",
    v: "모르 몰라 몰랐 기억나지 기억하지 확인되지 알수없 헷갈리 가물가물하 불확실하",
  },
  evidence: {
    n: "증거 자료 캡처 녹음 녹취 사진 영상 문서 계약서 영수증 내역 기록 파일 원본 사본 진단서 스크린샷 로그 이체내역 통화기록 메모장 첨부 서류 진술서 확인서 블랙박스 씨씨티비",
    v: "녹음하 캡처하 저장하 보관하 첨부하 제출하",
  },
  repeat: { n: "반복 계속 매번 자주 여러번 수차례 지속 매일 번번이 또다시 거듭 상습 몇번이나 늘 항상" },
  witness: { n: "목격 목격자 증인 제3자 동석 같이있던 지켜본 옆에있던 현장에", v: "목격하 지켜보 보았 봤" },
  question: {
    n: "누가 누구 언제 어디 어디서 얼마 얼마나 어떻게 왜 무엇 뭐 뭘 무슨 어떤 몇 어느 혹시 궁금 질문 맞나요 인가요 일까요 할까요 될까요 있나요 없나요 되나요 건가요 했나요 했죠 였죠 였지 뭐였 뭐지 인지요 나요 까요 습니까 줄래 주세요 알려",
    v: "알려주 정리해 요약해 설명해 가르쳐 찾아 보여 말해 확인해 추천해 도와",
  },
  correction: {
    n: "정정 수정 아니라 아니고 아니었 사실은 실제로는 다시말하면 잘못말 잘못적 착각 틀렸 오타 바로잡 고칠게 고쳐 취소 번복 헷갈렸 말실수 앞서말한 아까말한 방금말한 정확히는 알고보니",
    v: "정정하 수정하 바로잡 고치 착각하 번복하 취소하",
  },
  summary: { n: "요약 정리 간단히 한문장 한줄 순서대로 시간순 핵심 전체 지금까지 개요 브리핑", v: "요약하 정리하 간추리 훑" },
};

/**
 * Coarse groups above the concepts. A classifier can only weight a concept it
 * met during training; the group lets wording from an unseen sibling concept
 * (a rumour, when only insults were seen) still count as the same kind of act.
 */
export const CONCEPT_GROUP: Record<Concept, string | null> = {
  money: "property", repay: "property", borrow: "property", take: "property", coerce: "property",
  physical: "body", touch: "body", injury: "body",
  threat: "verbal", insult: "verbal", rumor: "verbal",
  exclude: "social", cyber: "social",
  contact: "communication", speech: "communication",
  family: "kinship", work: "occupation", contract: "occupation",
  emotion: "wellbeing", counsel: "wellbeing",
  daily: "routine", unknown: "uncertainty",
  evidence: "material", repeat: null, witness: "material",
  question: "inquiry", correction: "revision", summary: "inquiry",
};

type Compiled = { concept: Concept; nouns: string[]; verbs: string[]; anywhere: boolean };
const COMPILED: Compiled[] = (Object.entries(SOURCE) as [Concept, Entry][]).map(
  ([concept, entry]) => ({ concept, nouns: words(entry.n), verbs: words(entry.v), anywhere: concept === "question" || concept === "correction" }),
);

/** Syllables that can open a verbal ending after a stem. */
const ENDING_HEADS = new Set(
  Array.from("다요고며면서지죠네나니냐자게던든는은을기음어아여었았였겠시세셨습러려도더거으라래대데줘야"),
);
/** Endings that are unambiguous even on a one-syllable stem without a tense marker. */
const SAFE_SHORT_TAILS = /^(?:고|며|면|서|지|려(?:고|면|는|다|던|나|니)|자|기|다(?:가|고|는|며|면)?$|다$)/;
/**
 * Endings a closed one-syllable stem takes through a linking vowel (받았다, 받으면, 받아서, 맞을까), the 음 a chat
 * message ends on (뺏음, 갚음, 밟음), and 가다, 오다, 버리다, 놓다 or 두다 written onto its 아/어 (뺏어갔어, 밟아버렸어).
 */
const CLOSED_SHORT_TAILS = /^(?:[았었]|으(?:면|니|려|며|러)|[아어](?:서|도|요|야)|습니|는(?:다|데)|던|더니|을(?:까|지|게|래)|음$|[아어](?=가|갔|감|간|갈|와|왔|옴|온|올|버리|버려|버렸|버림|버린|놓|놨|놔|둬|뒀|두))/;

/**
 * 챙겨줬어요, 감싸줬어요, 때려버렸어요, 숨겨놨어요, 훔쳐갔어요, 뺏어감: 주다, 드리다, 버리다, 놓다, 두다, and 가다 or 오다
 * of taking a thing off or bringing it, written onto the 아/어 of a verb.
 */
const AUXILIARY = /^(?:주|줘|줬|준|줄|줌|줍|드리|드려|드렸|드린|드릴|드림|버리|버려|버렸|버린|버릴|버림|놓|놔|놨|둬|뒀|두|가|갔|감|간|갈|와|왔|옴|온|올)/;
const auxiliaryAfter = (last: string, rest: string) => {
  const jamo = decompose(last);
  return !!jamo && !jamo.final && "ㅏㅓㅕㅐㅘㅝㅙ".includes(jamo.vowel) && AUXILIARY.test(rest);
};

/**
 * Conjugation-tolerant verb match. One-syllable stems collide with nouns
 * (차 "car", 치료, 주말), so they need a tense marker or an unambiguous ending.
 */
export function matchVerb(eojeol: string, stem: string) {
  const consumed = matchStem(eojeol, stem);
  if (!consumed) return false;
  const rest = eojeol.slice(consumed);
  const last = eojeol[consumed - 1];
  if (stem.length >= 2)
    return !rest || ENDING_HEADS.has(rest[0]) || hasTenseFinal(last) || auxiliaryAfter(last, rest);
  if (hasTenseFinal(last)) return !rest || ENDING_HEADS.has(rest[0]);
  const jamo = decompose(last);
  const stemJamo = decompose(stem);
  // A fused adnominal (찬, 칠) or a bare stem is as likely a noun as a verb.
  if (!jamo || !stemJamo || jamo.final !== stemJamo.final) return false;
  if (SAFE_SHORT_TAILS.test(rest)) return true;
  return stemJamo.final !== "" && CLOSED_SHORT_TAILS.test(rest);
}

const WORDS = wordLists as unknown as { two: Record<string, string>; three: string; stems: Record<string, string>; stem: string };
/** Words of the bundled dictionaries: every two-syllable one, and three-syllable ones such as 주차장 and 제삿날. */
const THREE_SYLLABLES = new Set(Array.from({ length: WORDS.three.length / 3 }, (_, i) => WORDS.three.slice(i * 3, i * 3 + 3)));
const isTwoSyllableWord = (word: string) => word.length === 2 && !!WORDS.two[word[0]]?.includes(word[1]);
const isDictionaryNoun = (word: string) => (word.length === 2 ? isTwoSyllableWord(word) : word.length === 3 && THREE_SYLLABLES.has(word));
/** 까불(다), 알(다): the stem of a verb of one or two syllables. */
const isShortVerbStem = (word: string) => (word.length === 1 ? WORDS.stem.includes(word) : word.length === 2 && !!WORDS.stems[word[0]]?.includes(word[1]));
/** 시어머니, 헛소문, 대청소, 본부장, 남동생: one syllable that makes a noun of another kind of what follows it. */
const NOUN_PREFIX = new Set("시 친 외 양 의 남 여 새 총 본 부 전 현 구 신 재 반 비 무 불 초 최 고 저 막 맨 생 왕 큰 쌍 헛 대 학 수 원 정".split(" "));
/** The case particles a noun's last syllable may be mistaken for: 상처 + 가 is no 처가. */
const CASE_PARTICLE = /^(?:가|이|의|를|을|는|은|와|과|에|도|로|만|랑)$/;
/**
 * 대화했어, 기록하지, 회의실에, 동업자예(요): what follows a noun in the same word, as a verb made of it, or a syllable
 * of a longer noun and a particle or the copula.
 */
const RUNS_ON = /^(?:[하되했됐해돼시당받스적들님네이에의였]|.[에의을를이가은는도만로와과예였야지고요죠네냐니다라래인임])/;

/**
 * A noun of the lexicon inside a word: 학교폭력, 근로계약서, 시어머니, 김대리님, 5만원. Not where its letters only fall
 * together across other words: 상처가 is 상처 + 가 (not 처가), 알아내 a verb (not 아내), 주차장 and 준비하면 begin with
 * other words (주차, 준비), and 이모티콘 runs on into what is no word (not 이모). The questions and corrections of the
 * lexicon are endings and phrases (까요, 틀렸), matched anywhere.
 */
function matchNoun(stem: string, eojeol: string, noun: string, anywhere: boolean) {
  if (noun.length === 1) return stem === noun || eojeol === noun;
  for (let at = eojeol.indexOf(noun); at >= 0; at = eojeol.indexOf(noun, at + 1))
    if (anywhere || nounAt(stem, eojeol, noun, at)) return true;
  return false;
}

function nounAt(stem: string, eojeol: string, noun: string, at: number) {
  const end = at + noun.length;
  const particle = eojeol.startsWith(stem) ? eojeol.slice(stem.length) : "";
  // 상처가, 캡처가, 이상의: from inside the word into its particle. 구둣발로 is the lexicon's own 발로.
  if (at > 0 && CASE_PARTICLE.test(particle) && at < stem.length && end > stem.length && !/[로에]$/.test(noun)) return false;
  if (!isDictionaryNoun(noun)) return true;
  if (at > 0) {
    const before = eojeol.slice(0, at), last = before.at(-1)!;
    // 5만원, 오천원: a number before the unit.
    if (!/[가-힣]/.test(last) || (/^[만천백억]원/.test(noun) && /[일이삼사오육칠팔구십백천만억몇]/.test(last))) return true;
    // 제삿날인: a word of three syllables that begins before the noun and ends inside it.
    if (before.length >= 2) return !THREE_SYLLABLES.has(before.slice(-2) + noun[0]);
    if (NOUN_PREFIX.has(before)) return true;
    // 주차장, 준비하면, 택시비, 까불면, 첫날인데: the syllable before and the noun's first make a word; 알아내, 깎아내:
    // a verb and its ending 아.
    const joined = before + noun[0];
    return !isTwoSyllableWord(joined) && !isShortVerbStem(joined) && !(isShortVerbStem(before) && /^[아어여]/.test(noun));
  }
  // 이모티콘: the noun opens a word whose rest is no word, no verb made of it and no particle.
  if (stem.startsWith(noun) && stem.length === noun.length + 2) {
    const rest = stem.slice(noun.length);
    return !/^[가-힣]{2}$/.test(rest) || isTwoSyllableWord(rest) || RUNS_ON.test(rest);
  }
  return true;
}

/** Concept counts for a tokenised sentence. `stems[i]` is `eojeols[i]` without its particle. */
export function conceptCounts(eojeols: string[], stems: string[]) {
  const counts = new Map<Concept, number>();
  for (let i = 0; i < eojeols.length; i++) {
    const eojeol = eojeols[i];
    const stem = stems[i] ?? eojeol;
    for (const entry of COMPILED) {
      const hit =
        entry.nouns.some((noun) => matchNoun(stem, eojeol, noun, entry.anywhere)) ||
        entry.verbs.some((verb) => matchVerb(eojeol, verb));
      if (hit) counts.set(entry.concept, (counts.get(entry.concept) ?? 0) + 1);
    }
  }
  return counts;
}

const KNOWN_NOUNS = new Set(COMPILED.flatMap((entry) => entry.nouns));
/** A word the lexicon lists as a noun, e.g. 배우자, 송금, 동료. */
export const isKnownNoun = (word: string) => KNOWN_NOUNS.has(word);

/** The longest lexicon stem an eojeol is a conjugated form of, or null. */
export function knownVerbStem(eojeol: string) {
  let best: string | null = null;
  for (const entry of COMPILED)
    for (const verb of entry.verbs)
      if ((!best || verb.length > best.length) && matchVerb(eojeol, verb)) best = verb;
  return best;
}

/** The concepts one of whose verbs an eojeol is a conjugated form of: 때렸어요 → physical. Their nouns do not count. */
export function verbConcepts(eojeol: string): Concept[] {
  return COMPILED.filter((entry) => entry.verbs.some((verb) => matchVerb(eojeol, verb))).map((entry) => entry.concept);
}

/** True when an eojeol is a conjugated form of any verb the lexicon knows. */
export const isKnownVerb = (eojeol: string) => knownVerbStem(eojeol) !== null;

// ---------------------------------------------------------------------------
// People, roles and organisations
// ---------------------------------------------------------------------------

export const SURNAMES = new Set(
  Array.from(
    "김이박최정강조윤장임한오서신권황안송류전홍고문양손배백허유남심노하곽성차주우구민진지엄채원천방공현함변염여추도소석선설마길연위표명기반왕금옥육인맹제모탁국어은편용예경봉사부가복태목형두감",
  ),
);

/**
 * 빈, 탄, 견, 팽, 피, 음: surnames few people bear, and most of them words or parts of words. Only before a given name people are listed with
 * (빈준호, 팽서준); 나 too, which is also the one who writes (나현택).
 */
export const RARE_SURNAMES = new Set(Array.from("계간갈견단당대동범빈빙상섭순승시온옹음종좌창초탄탕판팽평포피필형호화담묵영운라림나"));

/** Every other syllable that is anyone's surname. By itself it says nothing; before a given name the sentence tells of as someone it does. */
export const ANY_SURNAME = new Set([...SURNAMES, ...RARE_SURNAMES, ...Array.from("궁궉난낭뇌누독돈두려뢰매묘애염엽완요점즙증춘풍후흥")]);

/** Two-syllable surnames. Only with one of these is a four-syllable word read as a full name. */
export const COMPOUND_SURNAMES = new Set("남궁 황보 제갈 선우 독고 사공 서문 동방 어금 망절 소봉 장곡".split(" "));

/** Syllables common in Korean given names; used only for two-syllable bare names. */
export const NAME_SYLLABLES = new Set(
  Array.from(
    "민수지훈서연유진도윤하늘은준현우영호성재석경미정혜선희아예주승태동상기원철용건규나다라린솔빈슬람별결온율채소세시인일종창한형효환혁찬완범병봉순숙옥자춘필학명문복근광국길남대덕만균진욱엽혁산담단비송안양연열운웅익임장전제조중창천탁표해홍화후휘흠희강겸관교권금노루리림모보봄새설섭솜수식신실심애언엘여오요월위은",
  ),
);

/**
 * Pronouns and role nouns that name a participant without identifying them.
 * They become participants scoped to one source so that "엄마" in two files is
 * never merged into one person.
 */
export const PRONOUNS = new Set(
  "나 내 저 제 너 네 그 그녀 걔 쟤 얘 본인 우리 저희 상대 상대방 당신 자기 그분 이분 저분 그사람 그쪽 이쪽 그애 그놈 그년 그자".split(" "),
);
export const FIRST_PERSON = new Set("나 내 저 제 우리 저희 본인".split(" "));

export const ROLE_NOUNS = new Set(
  (
    "엄마 아빠 어머니 아버지 어머님 아버님 부모님 할머니 할아버지 형 누나 언니 오빠 동생 남동생 여동생 아들 딸 남편 아내 와이프 신랑 배우자 삼촌 이모 고모 숙모 사촌 조카 장인 장모 시어머니 시아버지 며느리 사위 " +
    "친구 남자친구 여자친구 남친 여친 애인 전남친 전여친 전남편 전처 선배 후배 동기 동료 룸메이트 이웃 옆집 윗집 아랫집 " +
    "선생님 선생 쌤 담임 담임선생님 교사 교수 교수님 교감 교장 강사 코치 감독 원장 원장님 조교 " +
    "팀장 팀장님 사장 사장님 대표 대표님 부장 부장님 과장 과장님 차장 대리 대리님 주임 사원 이사 이사님 상사 상무 전무 실장 실장님 점장 점장님 매니저 관리자 직원 알바생 인턴 선임 후임 사수 부사수 동업자 거래처 " +
    "집주인 세입자 임대인 임차인 건물주 중개인 중개사 판매자 구매자 손님 고객 업주 기사 기사님 택배기사 의사 간호사 변호사 경찰 경찰관 형사 검사 판사 상담사 노무사 " +
    "가해자 피해자 가해학생 피해학생 목격자 증인 상대측 채무자 채권자 피고 원고 피의자 고소인 피고소인 신고자 보호자 학부모 학생 반장 회장 부회장 총무 관리인 경비원 경비" +
    // More kinds of people a record names without a name: kin, posts, trades and passers-by.
    " 계부 계모 양아버지 양어머니 새아버지 새어머니 시누이 올케 처남 처제 매형 매제 형부 형수 제부 사돈 손자 손녀 외삼촌 외숙모 이모부 고모부 큰아버지 작은아버지 외할머니 외할아버지 " +
    "장인어른 장모님 시동생 약혼자 동거인 전남자친구 전여자친구 전애인 동창 급우 짝꿍 동급생 상급생 하급생 신입생 훈련생 수련생 선임병 후임병 교관 조장 관장 사범 부원장 교직원 " +
    "선수 가수 고용주 점주 팀원 본부장 센터장 지점장 공장장 소장 현장소장 담당자 책임자 관계자 당사자 대리인 임직원 종업원 점원 판매원 배달원 아르바이트생 알바 " +
    "승객 취객 운전자 행인 주민 입주민 세대주 사채업자 중개업자 간병인 요양보호사 보호사 환자 가해자측 피해자측 상급자 하급자 " +
    // People of a church or a temple, who are called by these after their name too: 다엘 형제, 라희 집사님.
    "목사 목사님 전도사 전도사님 집사 집사님 권사 권사님 장로 장로님 성도 형제 자매 신부 신부님 수녀 수녀님 스님 " +
    // As people chat: 룸메가, 새엄마가, 남사친이, 직장 상사가.
    "룸메 친오빠 친언니 친형 친누나 사촌동생 사촌형 사촌언니 사촌오빠 사촌누나 새엄마 새아빠 시엄마 시아빠 시누 남사친 여사친 썸남 썸녀 직장상사 부하직원 선배님 후배님 " +
    // A close friend: 베프가, 절친이, 찐친한테.
    "절친 베프 찐친 단짝 소꿉친구 불알친구 짝지 " +
    // Who runs a group chat or a club: 방장이 로하 강퇴시킴, 부방장한테.
    "방장 부방장 동아리장 " +
    // What chat calls a kind of person, which a list of names may have as well: 관종이 또 글 올림, 잼민이들이 몰려옴.
    "관종 잼민 잼민이 틀딱 페미 메갈 한녀 짭새 싸패 소패 " +
    // In-laws as they are called: 제수씨는, 아주버님이, 동서가.
    "제수 제수씨 계수 계수씨 형수님 동서 아주버님 아주버니 시아주버니 도련님 서방님 처형 매부 자형 형님 누님 오라버니 시숙 사돈어른 " +
    // Who a kindergarten, an academy, a school or a company has, and who has no home: 원생들을, 수강생한테, 임원진이, 노숙자가.
    "원생 원아 수강생 교육생 실습생 연습생 재학생 졸업생 전학생 유치원생 초등학생 중학생 고등학생 대학생 대학원생 임원 임원진 노숙자 노숙인 " +
    // Who did it, who helped, who was owed, and words for kinds of people that look like given names: 범인이, 치한이,
    // 부하가, 셰프가, 보스가, 해커가.
    "범인 진범 주범 종범 공범 용의자 치한 은인 부하 하인 졸병 졸개 아재 노인 일진 꼰대 빌런 찐따 양아치 교주 사모님 여사님 선장 군수 계장 " +
    "오너 셰프 보스 래퍼 해커 스탭 스태프 유튜버 스트리머 인플루언서 크리에이터 " +
    // Who did a kind of crime, which a surname and a given name also spell (사 + 기범, 위 + 조범): 사기범이, 위조범한테.
    "사기범 절도범 강도범 살인범 폭행범 방화범 납치범 유괴범 마약범 강간범 협박범 횡령범 현행범 공갈범 폭력범 도박범 밀수범 탈옥범 " +
    "강력범 경제범 정치범 확신범 모방범 연쇄범 흉악범 상습범 위조범 사칭범 도주범 성범죄자 성폭행범 성추행범 테러범 해킹범 " +
    // Kin as families call them, and the household upstairs or next door: 집사람이, 큰형이, 작은아빠가, 위층에서, 뒷집이.
    "집사람 안사람 바깥양반 애아빠 애엄마 큰형 작은형 큰누나 작은누나 큰언니 작은언니 큰오빠 작은오빠 큰아빠 큰엄마 작은아빠 작은엄마 " +
    "큰이모 작은이모 막내이모 큰고모 작은고모 막내 막내동생 친할머니 친할아버지 친정엄마 친정아빠 친정어머니 친정아버지 친정오빠 친정언니 친정동생 " +
    "시부모 시부모님 예비신랑 예비신부 전부인 상간녀 상간남 내연녀 내연남 앞집 뒷집 위층 아래층 윗층 아랫층 " +
    // Whom one deals with: 지인이, 견주가, 딜러가, 업자한테, 운영자가, 배달기사가, 설계사가, 학주한테.
    "지인 견주 딜러 업자 운영자 통장님 이장님 배달기사 택시기사 버스기사 대리기사 퀵기사 설치기사 수리기사 영업사원 보험설계사 설계사 브로커 " +
    "학주 남자애 여자애 남자애들 여자애들 " +
    // A teacher as chat writes it, of a subject or of an academy: 담임쌤이, 학원샘한테, 수학쌤이, 과외선생님께, 부담임이.
    "담임쌤 담임샘 부담임 학원쌤 학원샘 과외쌤 과외샘 수학쌤 영어쌤 국어쌤 과학쌤 사회쌤 체육쌤 음악쌤 미술쌤 보건쌤 상담쌤 " +
    "학원선생님 과외선생님 수학선생님 영어선생님 국어선생님 과학선생님 체육선생님 보건선생님 상담선생님"
  ).split(/\s+/),
);

/** Titles that follow a name or surname: "김 팀장", "박민수 대리", "이서연 씨". */
export const HONORIFICS = [
  "선생님", "교수님", "팀장님", "사장님", "대표님", "부장님", "과장님", "대리님", "실장님", "원장님", "점장님", "이사님", "기사님",
  "팀장", "사장", "대표", "부장", "과장", "차장", "대리", "주임", "실장", "원장", "점장", "이사", "상무", "전무", "교수", "선생", "변호사", "의사", "기자", "형사", "간호사",
  "목사님", "전도사님", "집사님", "권사님", "장로님", "목사", "전도사", "집사", "권사", "장로",
  "씨", "님", "군", "양", "옹", "쌤",
];

export const ORGANIZATION_SUFFIX =
  /(?:회사|학교|센터|법인|팀|기관|은행|병원|의원|학원|대학|대학교|초등학교|중학교|고등학교|유치원|어린이집|경찰서|지구대|파출소|법원|검찰청|구청|시청|주민센터|노동청|교육청|위원회|협회|재단|조합|공사|공단|마트|편의점|카페|식당|부동산|사무소|사무실|관리사무소|본사|지점|업체|상회|상사|주식회사)$/;

/** Words that take a subject or object particle but never name a participant. */
const STOP_SOURCE =
  "사건 자료 기록 대화 내용 정보 인물 이름 날짜 시간 오늘 어제 그제 내일 모레 이번 지난 다음 요즘 최근 당시 그때 이때 지금 아까 나중 이후 이전 처음 마지막 " +
  "문제 상황 이유 결과 원인 방법 경우 정도 부분 사실 사람 사람들 아이 아이들 애들 친구들 모두 서로 각자 누구 무엇 어디 여기 저기 거기 이것 그것 저것 이거 그거 저거 하나 둘이 여럿 일부 전부 전체 대부분 " +
  "마음 기분 생각 느낌 감정 몸 얼굴 머리 손 발 팔 다리 눈 귀 입 목 어깨 허리 가슴 등 손목 발목 무릎 " +
  "돈 금액 현금 계좌 통장 카드 지갑 가방 휴대폰 핸드폰 전화기 컴퓨터 노트북 차 자동차 물건 물품 옷 신발 운동화 책 숙제 사진 영상 동영상 문자 메시지 전화 연락 답장 통화 메일 편지 " +
  "약속 계약 합의 거래 송금 입금 이체 결제 환불 대금 비용 월급 급여 임금 보증금 월세 이자 빚 " +
  "소리 목소리 말 이야기 얘기 소문 욕 욕설 거짓말 사과 변명 대답 질문 요청 부탁 요구 제안 지시 명령 경고 협박 위협 폭행 폭력 괴롭힘 따돌림 " +
  "집 방 교실 복도 운동장 화장실 급식실 사무실 회의실 가게 매장 식당 카페 병원 학교 회사 학원 공원 길 거리 골목 주차장 현장 장소 근처 앞 뒤 옆 안 밖 위 아래 " +
  "아침 점심 저녁 밤 새벽 오전 오후 주말 평일 월요일 화요일 수요일 목요일 금요일 토요일 일요일 하루 며칠 한참 잠시 순간 " +
  "일 것 수 때 곳 점 쪽 번 건 줄 듯 뿐 만큼 대로 채 척 " +
  "날씨 분위기 상태 조건 기준 규정 규칙 법 법률 판례 신고 고소 고발 소송 재판 처벌 책임 손해 피해 보상 배상 증거 증인 진술 확인 조사 수사 상담 치료 진단 " +
  "회의 수업 시험 과제 업무 근무 출근 퇴근 야근 휴가 퇴사 입사 해고 승진 평가 실적 프로젝트 보고 보고서 서류 문서 계약서 영수증 " +
  "자기 자신 스스로 혼자 같이 함께 따로 직접 먼저 나중에 다시 계속 자주 가끔 항상 매번 정말 진짜 너무 매우 아주 조금 많이 거의 전혀 별로 그냥 일단 우선 결국 갑자기 " +
  "그래서 그리고 그런데 하지만 그러나 그러면 그래도 그러다 그러니까 왜냐하면 또한 또는 혹은 만약 비록 " +
  "이번주 지난주 다음주 이번달 지난달 다음달 올해 작년 내년 주변 주위 관계 사이 입장 의견 주장 태도 행동 행위 말투 표정 " +
  "유리 이상 이하 이내 이외 이미 이제 이후에 정리 정말로 한번 한편 한동안 한때 전달 전화번호 주소 주민번호 공개 공유 유포 게시 삭제 차단 " +
  "성적 성격 성별 고의 고통 고민 구체 권리 권유 노력 도움 도착 출발 방문 반복 반환 변제 서명 설명 소개 안내 연기 연장 위로 은혜 인사 인정 장난 조치 주의 지원 지적 진행 " +
  "피고 원고 가해 피해자들 학생들 직원들 사람이 누군가 아무 아무도 모든 여러 각 해당 본 이 그 저 여성 남성 여성분 남성분 " +
  "천원 만원 억원 원 개 명 번째 시 분 초 년 월 주 달";
export const STOP_WORDS = new Set(STOP_SOURCE.split(/\s+/).filter(Boolean));

/** Words a place is named with. */
const PLACE_WORDS =
  "교실|복도|운동장|급식실|화장실|체육관|도서관|단체방|단톡방|대화방|채팅방|회사|사무실|회의실|카페|식당|집|학교|학원|공원|병원" +
  "|가게|매장|편의점|주차장|지하철역|버스정류장|역|골목|현관|엘리베이터|계단|옥상|기숙사|숙소|차 안|차안|온라인|게시판" +
  "|창고|주방|부엌|거실|놀이터|공터|구석|뒤쪽|앞쪽|옆쪽|탈의실|보건실|교무실|상담실|강당|매점|정문|후문|교문|노래방|피시방|PC방|독서실" +
  "|수영장|헬스장|아파트|빌라|오피스텔|마트|백화점|영화관|정류장|터미널|공항|분식집|찜질방";
export const LOCATION_SUFFIX = new RegExp(
  "([가-힣A-Za-z0-9]{0,12}(?:" + PLACE_WORDS + "))(?:에서|에서는|에서도|으로|에)(?:요|였어요|이었어요)?(?=[\\s,.!?]|$)",
);
/** "민수가 다니는 학원", "3층 복도": the phrase ends by naming a place. */
export const ENDS_IN_PLACE = new RegExp("(?:" + PLACE_WORDS + ")$");
