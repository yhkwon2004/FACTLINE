/**
 * Whom an answer to "누가 그랬는지 알려 주실래요?" names.
 *
 * A record that tells of harm and not of who did it is asked about. What the user says is kept beside the record and never written into
 * its words, so it is taken only where it is an answer: not where they only suppose it (최유나 같아요), cannot say (얼굴을 못 봤어요), or
 * go on to tell of something else (최유나가 제 돈을 가져갔어요), which is a statement of its own.
 */
import type { MentionContext } from "./mentions";
import { peopleNamed } from "./relations";
import { tokenize } from "./text";
import { isVerbalWord } from "./vocabulary";

/** 누군지 몰라요, 얼굴을 못 봤어요, 처음 보는 사람이요. */
const CANNOT_SAY = /모르(?:겠|는|고|지|나|던)|모릅|몰라|몰랐|(?:못|안) ?(?:봤|보았|보여|보였|봐서|알아)|기억(?:이|은|도|에)? ?(?:안|없|나지|나질)|처음 ?보는|낯선|글쎄|누군(?:지|가)|누구인지|아무도/;
/** 최유나 같아요, 아마 최유나일 거예요, 최유나가 의심돼요. */
const ONLY_SUPPOSED = /같(?:아|은(?:데|걸)|다|습|애|았|네)|아마|듯|[가-힣] ?거(?:예요|에요|야|라고)[\s.!~]*$|의심|짐작|추측|추정|혹시|확실(?:하지|치|하진|한 ?건|친)|지도|않을까|아닐까|일까/, WILL_BE = /[일할갈날을] ?거(?:예요|에요|야|라고)/;
/** What leads an answer in: 네, 그건, 범인은, 때린 사람은. */
const LEADS_IN = /^(?:(?:네|예|응|음|아|어|그게|그건|그거|바로|당연히|또|역시|이번에도|그때도|그때는?|사실은?|(?:범인|가해자|그 ?(?:사람|애|분|놈|남자|여자)|(?:때린|그런|욕한|밀친|그렇게 한|던진|부순) ?(?:사람|애|분|건|게))(?:은|는|이)?)(?:[\s,.]+|$))+(?!그랬|그런|그러)/;
/** What an answer that only names them ends in: 최유나요, 반 친구였어요. */
const ENDS_IN = /(?:이에요|예요|이었어요|였어요|입니다|이었습니다|였습니다|이었죠|였죠|이죠|죠|이요|요|이야|야|이었음|였음|임|이었어|였어|인데요?|이거든요?|거든요?)?[\s.,!~…ㅎㅋㅠㅜ]*$/;
/** 최유나가 그랬어요, 최유나가 저를 때렸어요: that they did it, and no more. */
const DID_IT = /^(.+?)(?:이가|께서|이|가)\s*(?:(?:또|다|먼저|혼자|같이|함께|둘이서?|셋이서?|저를|나를|절|날|저한테|나한테|저에게|나에게|그걸|그거를?)\s*)*(?:그랬|그러셨|그러더|그런 ?(?:거|것|건)|그렇게|했(?:어|습|다|음|죠|지|대)|하셨|한 ?(?:거|것|일|짓|건)|저지|때렸|때리셨|때린 ?(?:거|것)|밀쳤|밀었|욕했|욕을 했|부쉈|던졌|괴롭혔)/;
/** 남편이 술 마시고 그랬어요: so too, whatever of it they add, as 그랬다 tells of nothing new. */
const DID_SO = /^(.+?)(?:이가|께서|이|가)\s+(?:\S+\s+){1,4}(?:그랬|그러셨)/;
/** 최유나한테요, 최유나한테 맞았어요: from whom it came. */
const FROM_THEM = /^(.+?)(?:한테서|에게서|한테|에게|께)(?:\s*(?:맞|당했|당한|들었|들은|욕|혼났|그랬|그런)[가-힣\s]*|이?요|였어요|이었어요)?[\s.,!~]*$/;
/** 그 사람, 걔: someone told of before. */
export const POINTS = /^(?:(?:그|저|이) ?(?:사람|분|애|아이|놈|년|녀석|여자|남자|학생|친구|아저씨|아줌마)|걔|쟤|얘|그분|그놈)(?:네|들)?$/;
const MOST = 4, LONGEST = 30;

/** Whom it names; "unknown" where they cannot say; "supposed" where they only think so; null where it is no answer to who. `around` is whom the scene has told of. */
export type DoerReading = { doers: string[] } | "unknown" | "supposed" | null;
export function readDoers(message: string, around: readonly string[] = [], context: MentionContext = {}): DoerReading {
  const [first] = message.trim().split(/(?<=[.!?~])\s+|\n/), said = first.replace(LEADS_IN, "").trim();
  if (!said) return null;
  const done = DID_IT.exec(said) ?? DID_SO.exec(said) ?? FROM_THEM.exec(said), named_ = (done?.[1] ?? said.replace(ENDS_IN, "")).trim().replace(/,\s*$/, "");
  // 민수가요, 엄마가요.
  const bare = !done && /(?:가|께서)$/.test(named_) && !peopleNamed(named_, context).length ? named_.replace(/(?:가|께서)$/, "") : named_;
  if (/지도 ?모[르른를릅]|지도 ?몰/.test(said) || (!CANNOT_SAY.test(said) && (ONLY_SUPPOSED.test(done && DID_IT.test(said) ? said.replace(DID_IT, "") : said) || WILL_BE.test(said)))) return "supposed";
  if (CANNOT_SAY.test(said)) return "unknown";
  if (!bare || bare.length > LONGEST * 2) return null;
  // 둘 다요: both whom it has told of.
  const all = /^(둘|셋|넷)(?:이|이서)? ?(?:다|모두)?$/.exec(bare);
  if (all) return around.length === { 둘: 2, 셋: 3, 넷: 4 }[all[1]] ? { doers: [...around] } : null;
  // 최유나가 제 돈을 가져갔어요, 회사에서 그랬어요: what tells of something done, or of where, is no name.
  const words = tokenize(bare), last = words.at(-1);
  if (!done && (!last || words.some((word) => /^[을를]$/.test(word.josa ?? "")) || (isVerbalWord(last.text) && !/^[나저제내]$/.test(last.text) && !peopleNamed(last.text, context).length))) return null;
  const found = /^(?:나|저|제|내|본인)$/.test(bare) ? ["나"] : peopleNamed(bare, context);
  // 하나가 그랬어요: a word of every day, and someone for being the answer to who.
  const named = !found.length && DID_IT.test(said) && /^[가-힣]{2,4}$/.test(bare) ? [bare] : found;
  const doers = named.flatMap((name) => (POINTS.test(name) ? (around.length === 1 ? [...around] : []) : [name])).slice(0, MOST).map((name) => name.slice(0, LONGEST));
  return doers.length && doers.length === Math.min(named.length, MOST) ? { doers: [...new Set(doers)] } : null;
}
