/**
 * What reads as harm by its verb and is none: something mended, cooked, cleaned or thrown away (의자를 고쳤어요, 달걀을 깨뜨려서, 이불을 털었어요), a pest,
 * someone treated (간호사가 팔을 잡고 주사를 놓았어요), congratulated (축하한다며 등을 쳤어요) or pulled out of the way (차에 치일 뻔한 저를 당겼어요).
 * Where it says whose the thing was, or whom it was thrown at, nothing is taken back: 제 피아노를 부쉈어요, 저한테 공을 던졌어요.
 */
import { isBodyPart, type Frame } from "./acts";
import { isInUse, meansNoHarm } from "./idioms";
import type { Eojeol } from "./text";

/** 고치다, 닦다, 씻다: what no one does to harm. */
const MENDS = /^(?:고치|수리하|수선하|닦|치우|청소하|정리하|씻|씻기|빨|꿰매|조립하|만들|설치하|교체하|바꾸|칠하|포장하|주문하|빗|빗기|갈아끼우|손보|손질하|세탁하|다리|개|꾸미|심|가꾸)$/;
/** What is done to which things in a kitchen, at work or in play. */
const EVERYDAY: Array<[things: RegExp, does: RegExp]> = [
  [/^(?:못|나사|나사못|압정|말뚝|쐐기|망치질)$/, /^(?:박|치|두드리|두들기|때리|뽑|하)$/],
  [/^(?:달걀|계란|호두|밤|얼음|마늘|생강|조개|땅콩|견과류|코코넛|석류)$/, /^(?:깨|깨뜨리|깨트리|까|부수|찧|빻|다지|으깨|두드리|치)$/],
  // 피자 한 판 때렸어, 낮잠을 때렸어요: had, as one says it among friends.
  [/^(?:치맥|치킨|피자|맥주|소주|소맥|막걸리|술|커피|아아|라면|국밥|삼겹살|떡볶이|밥|점심|저녁|야식|간식|낮잠|잠|멍|사우나|노래방|피시방|영화|게임|한잔|한판)$/, /^(?:때리|조지|땡기|때려넣|때려먹|때려붓)$/],
  [/^(?:장작|땔감|나무토막|참나무|통나무)$/, /^(?:패|쪼개|자르|부수|때리)$/],
  [/^(?:떡|떡메|반죽|밀가루|고기|북어|황태|나물|배추|무|고구마|감자|두부|면)$/, /^(?:치|두드리|두들기|때리|주무르|패대기치|패|으깨|썰|자르|누르|찌르|찢|던지)$/],
  [/^(?:이불|담요|요|카펫|러그|양탄자|먼지|방석|베개|쿠션|매트|걸레|빨래)$/, /^(?:털|두드리|두들기|때리|패|밟|짜|비틀|쥐어짜|널|걷)$/],
  [/^(?:북|장구|피아노|드럼|꽹과리|종|징|건반|박수|손뼉|기타|탬버린|실로폰|타자|자판|벨|초인종|하이파이브|물장구|헤엄|테니스|탁구|배드민턴|골프|당구|볼링|야구)$/, /^(?:치|두드리|두들기|때리|누르|하)$/],
  [/^(?:축구공|탁구공|야구공|농구공|배구공|셔틀콕|제기|공|볼링공)$/, /^(?:차|치|던지|때리|튕기|넣|날리|굴리)$/],
  [/^(?:벌레|모기|파리|바퀴벌레|바퀴|거미|개미|말벌|진드기|지네|나방|해충|날파리|초파리)$/, /^(?:죽이|때려잡|잡|밟|때리|치|퇴치하|쫓|내쫓|태우|뿌리|죽여버리)$/],
  [/^(?:봉투|포장지|포장|비닐|봉지|과자|택배|박스|상자|우편물|테이프|스티커|벽지|영수증)$/, /^(?:찢|뜯|열|자르|벗기|떼|뜯어내|접|구기)$/],
  [/^(?:쓰레기|휴지|폐지|종이컵|캔|페트병|재활용|음식물|깡통|꽁초|낙엽|눈)$/, /^(?:버리|던지|밟|찌그러뜨리|구기|찢|부수|태우|쓸|치우|뭉치|차)$/],
  [/^(?:잡초|풀|가지|나뭇가지|잔디|머리|손톱|발톱|수염)$/, /^(?:베|자르|뽑|깎|다듬|밀|꺾|손질하|묶)$/],
];
const MEDIC = /(?:간호사|간호조무사|의사|한의사|치과의사|물리치료사|치료사|미용사|안마사|약사|구급대원|요양보호사|수의사|트레이너|원장님?|선생님)$/;
const TREATS = /주사|채혈|피를? ?뽑|링거|수액|붕대|소독|깁스|엑스레이|스트레칭|도수|침을 ?(?:놓|놔)|이를? ?뽑|사랑니|발치|봉합|꿰맸|풀어 ?(?:주|줬|드렸)|교정|혈압|체온|맥박|드레싱|마사지|지압|재활|연고|약을 ?(?:바르|발라|발랐)|머리를 ?(?:감|잘라|말려|묶)/;
/** 툭, 톡톡, 살살, 토닥: how what is no blow is done. */
const LIGHTLY = /(?:^| )(?:톡|톡톡|살살|살짝|가볍게|토닥|토닥토닥|부드럽게|조심조심|조심스럽게) /;
const GLADLY = /축하|반갑|반가|응원|기뻐|기쁘|고맙|고마워|수고했|고생했|헹가래|환영/, ON_THE_BACK = /(?:등|어깨|엉덩이|손|품)(?:을|를|에)? /;
/** 차에 치일 뻔한, 물에 빠질 뻔해서, 차가 오는데: what someone is pulled out of. */
const IN_DANGER = /(?:치일|부딪힐|부딪칠|빠질|떨어질|넘어질|깔릴|다칠|데일|휩쓸릴|미끄러질) ?뻔|차가? ?(?:오는|와서|온다고|오길래|오니까|달려오)|위험하다|위험해서|피하라고|피하게/;
const PULLS = /^(?:밀|밀치|당기|잡아당기|끌어당기|끌어내|끌어올리|끌|붙잡|붙들|잡|낚아채|안|껴안|들어올리|잡아끌)$/;

/** 잘못, 말, 금액, 성격 of 내 잘못 맞음, 네 말이 맞아요, 금액이 안 맞아요, 둘이 성격이 잘 맞아요: what is right or fits. */
const CAN_BE_RIGHT = /^(?:잘못|장난|사실|진짜|정말|거짓말|말|말씀|얘기|이야기|소리|사기|횡령|범죄|불법|정답|답|답안|계산|금액|숫자|시간|시각|날짜|요일|주소|번호|이름|사이즈|치수|크기|핏|성격|궁합|취향|입맛|수평|균형|박자|호흡|뜻|의견|손발|조건|순서|비율|온도|간|색|색깔|시재|정산|재고|재고표|띠|열쇠|비밀번호|거|것|게|건|그거|이거|저거|그게|이게|저게|그건|이건|그|이)$/;
/** 벽에 맞고 깨졌어요, 아 맞다: what hits a wall, and what comes back to one. */
const HITS_NO_ONE = /(?:벽|바닥|천장|기둥|문|문짝|유리|땅|나무|칠판|책상|의자)에 (?:세게 |쾅 |그냥 )?맞/, COMES_BACK = /^(?:아|어|참|앗|아아|헐)?[\s,!.~]*맞다(?:$|[^는고면])/, BY_SOMEONE = /(?:한테|에게|께|주먹|손|발|막대기|몽둥이|매|회초리)(?:서|로|으로|에|를)? |(?:한|두|세|네|몇|여러|\d+) ?(?:대|번|방|차례)/;
/** 네 맞아요, 제가 맞습니다: all that is said, and said of now. Not 저 매일 맞아요, 말리다가 맞음, 공에 맞아 다쳤어요. */
const SAID_OF_NOW = /^(?:\S+ ){0,2}맞(?:아요?|다|네요?|습니다|습니까|죠|지요?|는데요?|나요|냐고?|잖아요?|거든요?|구나|군요)[\s.,!?~…ㅎㅋㅠㅜ]*$/, AGAIN_AND_AGAIN = /(?:^| )(?:자주|매일|계속|또|항상|맨날|늘|아직도|요즘|번번이|\S+마다|\S*에) /;
/** 맞다, where it says that something is right or fits, or that a thing hit another. */
const isRight = (said: string, things: string[], before: string | undefined, sentence: string) =>
  COMES_BACK.test(sentence) || HITS_NO_ONE.test(said) || (!BY_SOMEONE.test(said) && !said.split(" ").some((word) => isBodyPart(word.replace(/(?:에만|에|을|를|이|가|은|는)$/, ""))) && ([...things.filter((thing) => thing !== "사실"), before ?? ""].some((thing) => CAN_BE_RIGHT.test(thing)) || /(?:^| )(?:잘|딱|꼭) 맞/.test(said) || (SAID_OF_NOW.test(sentence) && !AGAIN_AND_AGAIN.test(sentence))));
/** 발로, 확, 일부러, 몰래: how no one handles a thing that is only in use. */
const ROUGHLY = /(?:^| )(?:발로|주먹으로|세게|확|쾅|냅다|홧김에|일부러|고의로|보란|마구|집어|화나서|화가|무단으로|몰래|마음대로|맘대로|멋대로|함부로|허락) /;
const A_TIME = /^(?:어제|오늘|그제|아침|점심|저녁|밤|새벽|낮|작년|올해|방학|명절|설|추석|[\d월화수목금토일].*)$|(?:요일|시|날|때|전|후|뒤|중|주|달|년|말|초)$/;
/** 발로, 발길질로, 걷어: how something is kicked. */
const BY_FOOT = /(?:^| )(?:맨발로|발로|발길질|발끝으로|구둣발로|걷어|세게|냅다) ?/;
/** 던지다, 뿌리다, 쏟다: what may come down on someone, or on what is theirs, as 에 or 로 tells. */
const FLIES = /^(?:던지|뿌리|쏟|엎|엎지르|쏘|차|튕기|날리|버리)/;
/** Whether a clause that reads as harm tells of none. `to`: whether it writes whom it was done to, or whose the thing was. */
export function noHarmDone(tokens: Eojeol[], frame: Frame): boolean {
  const { from, noun, objects, people, nested, out, predicate: { form: { stem, undergone }, first, last } } = frame;
  if (undergone) return false;
  const things = [...(noun ? [noun] : []), ...objects], own = people.filter((p) => !nested.has(p) && !out.has(p)), sentence = tokens.map((t) => t.text).join(" ");
  // 분위기 깬다고 소리를 질렀어요, 당장 고치라고 다그쳤어요: what is said is another matter than what it is said of.
  if (frame.predicate.quote !== undefined) return false;
  if (MENDS.test(stem) || /^(?:장난치|장난하|농담하)$/.test(stem)) return true;
  // 이모가 저한테 욕심을 부렸어요, 막내가 사고를 쳤어요: by what the two words mean together, of the thing that stands next to the verb. Not
  // 줄을 서 있던 할아버지가 제 손을 쳤어요.
  const before_ = tokens.slice(from, first).filter((t) => t.role === "object" || (!t.josa && (things.includes(t.text) || t === tokens[first - 1]))).at(-1), count_ = before_ ? tokens.indexOf(before_) : -1;
  // 피자 한 판을 때렸어요: what is counted, and not how many of it.
  const counted_ = count_ >= 2 && /^(?:판|잔|병|캔|그릇|줄|개|조각|마리|장|통|봉지|박스|대|곡|편)$/.test(before_!.stem) && /^(?:한|두|세|네|다섯|몇|\d+)$/.test(tokens[count_ - 1].text) ? tokens[count_ - 2].stem : undefined;
  const said_ = counted_ ? [counted_] : before_ ? [before_.role === "object" ? before_.stem : before_.text] : noun ? [noun] : [];
  // 손목에 시계를 찼어요, and not 시계를 발로 찼어요.
  if (said_.some((thing) => meansNoHarm(thing, stem)) && !(stem === "차" && BY_FOOT.test(sentence))) return true;
  const atSomeone = own.some((p) => /^(?:object|dative|genitive)$/.test(p.part));
  const clause = tokens.slice(from, first).map((t) => t.text).join(" ") + " ";
  if (!atSomeone && !ROUGHLY.test(clause) && !(FLIES.test(stem) && tokens.slice(from, first).some((t) => /^(?:에|에다|에다가|로|으로|쪽으로)$/.test(t.josa) && !A_TIME.test(t.stem))) && said_.some((thing) => isInUse(thing, stem) || EVERYDAY.some(([which, does]) => which.test(thing) && does.test(stem)))) return true;
  if (stem === "맞" && isRight(tokens.slice(from, last + 1).map((t) => t.text).join(" "), things, tokens[first - 1]?.stem, sentence)) return true;
  const said = tokens.slice(Math.max(0, from - 1), last + 1).map((t) => t.text).join(" "), before = tokens.slice(0, first).map((t) => t.text).join(" ");
  if (TREATS.test(sentence) && own.concat(people).some((p) => /^(?:subject|topic)$/.test(p.part) && !p.speaker && MEDIC.test(p.text))) return true;
  if (/헹가래/.test(sentence)) return true;
  if (LIGHTLY.test(`${said} `) && /^(?:치|두드리|때리|만지|누르|건드리)$/.test(stem)) return true;
  if (GLADLY.test(before) && ((ON_THE_BACK.test(said) && /^(?:치|두드리|두들기|때리|잡)$/.test(stem)) || /^(?:껴안|안|끌어안|얼싸안|들어올리)$/.test(stem))) return true;
  return IN_DANGER.test(before) && PULLS.test(stem);
}
