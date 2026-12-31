/**
 * What takes back an account of harm: that it only went round, that whoever said so was mistaken, that it was an accident after all.
 *
 * Each is told by what becomes of the account itself, or of the very thing one was said to have done, and never by a denial that happens to stand
 * nearby: 사과한 적이 없어요 says nothing of whether anyone was hit, 경찰이 다시 확인하고 갔어요 takes back nothing, and 제가 착각했다고 우겨요 is
 * only what whoever is blamed would have.
 */
import { kindOfPredicate, nounWith, sortOf, type Participant } from "./acts";
import { PAST } from "./hangul";
import type { Act } from "./parties";
import { personKind } from "./people";
import { isListedNoun } from "./spacing-lattice";
import type { Eojeol } from "./text";

/** 말을 바꾸었습니다, 착각했다며, 거짓말이었대요, 그런 게 아니었대요: whoever said so takes it back. */
const TAKES_BACK = /말을 (?:바꾸|바꿨)|거짓말이었|지어낸 (?:말|얘기|이야기|거|것)|그런 게 아니었|아니었(?:다고|대|답)|(?:착각|오해)(?:했|하였|였|이었|한 (?:거|것))|다시 기억해 ?[냈내]|기억해 ?[냈내][^.]*(?:아니|다른)/;
/** 다시 물어보니 서로 부딪쳤대요, 혼자 넘어졌다고 했어요, 스스로 보여 줬다고 해요: another account, in which no one did it. */
const ANOTHER_ACCOUNT = /(?:서로|혼자(?:서)?|스스로|자기가|지가|제 ?풀에|실수로)(?: [가-힣]+){0,3} ?(?:부딪|넘어|미끄러|다[쳤친치]|굴[렀러]|걸려|긁[혔히]|떨어|보여 ?(?:줬|주|준))[^.]*(?:대요?$|대요? |다고|답니다|댔|래요?$|라고|던데|더라)/;
/** 제가 착각했다고 우겨요, 혼자 넘어졌다고 변명해요: as whoever is blamed would have it, and not as whoever said so. */
const CLAIMED = /(?:제가|내가|저희가|우리가)[^.]*(?:착각|오해|거짓말|지어)|우[기겨긴겼]|주장|변명|발뺌|잡아[떼뗐]|몰아|핑계|둘러[대댔]/;
/** 소문이 사실이 아니었어요, 헛소문이었대요, 잘못 들은 말이었어요, 제 오해였어요, 누가 그랬는지는 밝혀지지 않았어요. */
const CAME_TO_NOTHING = /사실이 아니(?:었|라|래|더|고|에|야|지)|사실무근|사실과 (?:다르|달랐|다른)|잘못 ?(?:들은|알려진|전해진|안 (?:거|것|일)|알고)|오해(?:였|이었|라|임|로)|헛소문|뜬소문|거짓 ?소문|(?:누가|누구|범인|진범|가해자|사실 ?여부)[^.]*밝혀지지 ?않/;
/** 이전에는, 평소에는: of another time than what is told. */
const AT_OTHER_TIMES = /(?:이전|그전|전|예전|그동안|평소|지난번)(?:까지|에|에는|엔|까지는|은)? (?:[가-힣]+ )?$/;
const NEVER = /(?:그런|이런) ?(?:일|적|행동|짓|사실)(?:은|이|도)? ?(?:(?:전혀|한번도|한 번도|아직|아직까지|결코|절대) ?)*없/;
/** 그런 일은 없었습니다, 그런 적 한 번도 없어요: told as so. Not 그런 적 없다고 했어요, which someone says, or 이전에는 그런 일이 없었어요. */
const NOTHING_SO = new RegExp(`${NEVER.source}(?:었습니다|었어요|었음|었다(?!고|며|는|면)|었고|습니다|어요|음(?!에)|다(?!고|며|는|면))`);
/** 그런 일은 없었대요: as one hears of it. */
const NOTHING_SO_HEARD = new RegExp(`${NEVER.source}(?:었|)(?:대|답|다고)`);
const saysOfThat = (said: string, pattern: RegExp) => { const found = pattern.exec(said); return !!found && !AT_OTHER_TIMES.test(said.slice(0, found.index)); };
/** 때린다는 소문이, 엎었다는 말이, 때렸다는 이야기가: said around, and by no one in particular. */
const GOES_ROUND = /^(?:소문|헛소문|말|이야기|얘기|글|제보|신고)(?:이|가|도|은|는|을|를)?$/;
/** 사실은, 알고 보니: what comes after is what was so. */
export const IN_TRUTH = /^(?:사실은|실은|알고보니|보니|보니까|실제로는|정작|진짜는|진범은)$/;
/** 생각했는데, 때렸다고 했는데, 소문이 돌았지만: set against what comes after it. */
const BUT_THEN = new RegExp(`[${PAST}](?:는데|지만|으나|더니|는데요)$`);
/** 제가 발을 헛디딘 거였어요, 바람에 넘어진 거였어요: how it came about with no one doing it. */
const BY_ITSELF = /넘어[졌진지]|부딪|미끄러|헛디[디뎌뎠딘]|걸려|걸린|굴[렀러]|긁[혔힌히]|떨어[졌진지]|바람에|저절로|실수(?:로|였|인)/;
/** 알고 보니 … 거였어요, 그런데 사실은 … 거더라고요: how it really was. Not 알고 보니 더 세게 때린 거였어요, which BY_ITSELF leaves out. */
const CAME_ABOUT = /^(?:(?:그런데|근데|하지만|그러나|그래서|나중에) )?(?:알고 ?보니(?:까)?|사실은|실은|실제로는|보니(?:까)?) .*(?:[은는던ㄴ진힌린친딘] ?(?:거|것)(?:였|이었|더라|래|이래)|[ㄴ은]거였)/;
/** 사실이 아니었어요, 거짓말이었어요: told of what was said right before. Not 사실이 아니라고 하더라고요, which someone else says. */
const NOT_TRUE = /(?:사실이|진짜가|정말이) 아니(?:었(?!다고|대|답|다며)|에요|예요|야(?=$|[ .])|더라)|거짓(?:말|이)?(?:이)?었(?!다고|대|답|다며)|헛소문(?:이)?었(?!다고|대|답)/;

/** 아니, 정정할게요, 잘못 말했어요, 제가 착각했어요: what comes after it sets right what came before. */
const CORRECTS = /^(?:아 )?아니(?:다|요|에요|예요|야)?(?: |$)|정정(?:할|합|하)|잘못 ?(?:말했|적었|썼|봤|알았)|(?:^|제가 |내가 )착각(?:했|이)|다시 ?(?:말할|말씀드릴|적을|쓸)/;
/** 김민수였어요, 김민수가 맞아요: who it was. */
const IT_WAS = /(?:이었|였|이에|예|입니)(?:어요|습니다|다|음|요)[^가-힣]*$|(?:이|가) 맞(?:아요|습니다|다|음)/;
/** 오해했어요, 착각했습니다; 생각했는데, 알았는데 … 아니었어요. */
const MISTAKEN = /^(?:오해|착각)(?:를|을)? ?(?:했|하였|한)/, TOOK_IT_SO = /^(?:생각|알|의심|여겼|믿|짐작|추측)/, WAS_NOT = /^(?:그게 |그건 |그런 게 |전혀 |사실은 |실제로는 )*아니(?:었|더라|에요|예요)/;

const nounOf = ({ frame: { noun, objects }, predicate: { form } }: Act) => noun ?? nounWith(form.stem, objects);
const wordOf = (act: Act) => (act.predicate.form.stem.startsWith(act.frame.noun ?? "-") ? act.predicate.form.stem : `${act.frame.noun ?? ""}${act.predicate.form.stem}`);
const isAgainst = (act: Act) => !!kindOfPredicate(act.predicate.form.stem, nounOf(act))?.includes("h");
/** 가져가지 않았다 of 훔쳤다고, 때린 적 없어요 of 때렸다고, 아무 짓도 안 했어요: whether what one did not do is what one was said to have done. */
function isOfThat(one: Act, denied: Act, said: string): boolean {
  const { stem } = denied.predicate.form, sort = (act: Act) => sortOf(act.predicate.form.stem, [...(act.frame.noun ? [act.frame.noun] : []), ...act.frame.objects]);
  if (stem === one.predicate.form.stem || wordOf(one) === wordOf(denied)) return true;
  // 아무 짓도 안 했어요, 아무것도 가져가지 않았다: nothing at all of the kind. Not 아무것도 말하지 않았어요, 아무 말도 안 했어요.
  if (/아무 ?(?:것도|짓도|일도|데도)/.test(said) && /^(?:하|저지르|가져가|훔치|건드리|건들|만지|손대|망가뜨리)$/.test(stem) && !/^(?:말|대답|답|연락|사과|보상)$/.test(denied.frame.noun ?? "")) return true;
  if (/^(?:하|그러|이러)$/.test(stem)) return !denied.frame.noun || (/^(?:짓|일|적|것|거|행동)$/.test(denied.frame.noun) && /(?:그런|이런) ?(?:짓|일|적|것|거|행동)/.test(said));
  return isAgainst(denied) && (sort(one) === sort(denied) || !/^(?:violence|threat)$/.test(`${sort(one)}`));
}

/** The accounts of harm in a text that may yet be taken back, each as what is said of who did it. */
export class Accounts {
  /** 때린다는 소문이 돌았어요, 저를 따돌린다고 글을 썼어요: only said to have been done, by no one who saw it. */
  private readonly rumours: Act[] = [];
  /** 처음에는 길도하가 때렸다고 했습니다, 때렸다고 신고했어요: what someone said at first. */
  private readonly firstSaid: Act[] = [];
  /** 피지훈은 다솔이가 봉투를 뒤졌다고 말했다: what someone only says another did. */
  private readonly accused: Act[] = [];
  /** The harm told by what someone says in the sentence before. */
  private justSaid: Act[] = [];
  /** 제가 착각했어요: the harm told last, once the one who writes says that they were mistaken. */
  private mistaken?: Act;
  /** 저를 때렸다고요?: what the sentence before asked back. */
  private askedBack: Act[] = [];
  constructor(private readonly setRight: (act: Act) => void) {}

  /** What a sentence makes of the accounts before it. `keys` are those whom it names itself, and `done` the harm told of so far. */
  takeBack(said: string, acts: Act[], done: Act[], keys: Set<string>): void {
    const { setRight } = this;
    // 처음에는 길도하가 때렸다고 했습니다. … 다시 물어보니 서로 부딪쳤대요; 착각했다며 사과했습니다. Not by whoever was said to have done it.
    if ((TAKES_BACK.test(said) || ANOTHER_ACCOUNT.test(said)) && !CLAIMED.test(said)) for (const one of this.firstSaid) if (!keys.has(one.subject!.key)) setRight(one);
    for (const act of acts) {
      if (!act.denied.is || !act.subject || act.frame.aside) continue;
      // 다솔이는 아무것도 가져가지 않았다, 주원이는 하진이를 때린 적이 없습니다: as the one who writes knows it, whatever was said of them.
      if (act.telling.label === "fact" && !act.subject.speaker) {
        const flatly = act.predicate.quote === undefined && (/^(?:아무|한 번도|결코|전혀)/.test(said.slice(said.indexOf(" ") + 1)) || /(?:적|일)(?:이|은|도)? ?없|아무(?:것도|도|에게도|한테도) [^.]*(?:않|안|못|없)/.test(said));
        for (const one of flatly ? [...this.accused, ...done] : done)
          if (one.subject?.key === act.subject.key && isOfThat(one, act, said) && !/^(?:if|plan)$/.test(one.telling.label) && (one.telling.label !== "fact" || (flatly && (one.predicate.quote !== undefined || one.frame.hearsay)))) setRight(one);
      }
      // 찬이는 자기가 안 밀었다고 여러 번 말했대요, 때린 적은 한 번도 없었답니다: nor what only went round, with nothing more to go by.
      for (const one of this.rumours) if ((one.subject?.key === act.subject.key || !act.subject.here) && isOfThat(one, act, said)) setRight(one);
    }
    // 잘못 들은 말이었다고 해명했어요, 제 오해였어요, 그런 일은 없었대요: what went round went round for nothing.
    if (CAME_TO_NOTHING.test(said) || saysOfThat(said, NOTHING_SO) || saysOfThat(said, NOTHING_SO_HEARD)) this.rumours.forEach(setRight);
    // 박 부장님이 소리를 지르실까 걱정됩니다. 지금까지 그런 일은 없었습니다: what was only feared or said has not been.
    if (saysOfThat(said, NOTHING_SO)) for (const one of done.slice(-3)) if (/^(?:heard|maybe|if)$/.test(one.telling.label) && isAgainst(one)) setRight(one);
    // 박지훈이 저를 때렸어요. 아니, 김민수가 때렸어요; 제가 착각했어요. 김민수였어요: someone else, as the one who said so sets it right.
    // Not 아니 팀장이 아니라 과장이요, which names them both and is put right as it is read (settleCorrections in parties.ts).
    // 박지훈이 저를 때렸어요. 아니 이서연도 저를 때렸어요, 아니 근데 다음 날엔, 아니 왜 다들 그러는지: more of it, and nothing taken back.
    const more = /^(?:아 )?아니(?:요)? (?:근데|글쎄|진짜|왜|어떻게|무슨|뭐|정말|심지어|또|그리고|게다가)/.test(said) || (/^(?:아 )?아니/.test(said) && /(?:^| )(?:또|심지어|글쎄|그리고|이번에는?|이번엔|다음 ?날[가-힣]*|며칠|그날) /.test(said)) ||
      acts.some((act) => act.subject?.here && /^(?:도|까지|까지도|마저|역시|조차)$/.test(act.subject.particle ?? ""));
    const corrects = CORRECTS.test(said) && !more && !/[이가] 아니(?:라|고)/.test(said), wrong = this.mistaken ?? (corrects ? done.at(-1) : undefined), who = wrong?.subject?.key;
    const named = IT_WAS.test(said) && acts.some(({ predicate: { form } }) => form.copula && !!form.noun && form.noun.length > 1 && form.noun !== who && (!isListedNoun(form.noun) || personKind(form.noun) === "person"));
    const right = !!wrong && who !== undefined && !keys.has(who) && (named || acts.some((act) => act.subject?.here && !act.subject.speaker && !act.denied.is && act.predicate.form.stem === wrong.predicate.form.stem) || (keys.size === 1 && IT_WAS.test(said)));
    if (right) setRight(wrong);
    this.mistaken = corrects && !right ? done.at(-1) : undefined;
    // 고모부가 저를 때렸어요. 꿈이었어요; 고모부가 저를 때렸다고요? 아니에요; 고모부가 저를 밀었어요. 아니, 제가 혼자 넘어졌어요: none of it was so.
    if (/^(?:다 |그게 |전부 |그냥 |알고 보니 )?꿈이었/.test(said)) for (const one of done.slice(-2)) if (isAgainst(one)) setRight(one);
    if (this.askedBack.length && /^(?:아니(?:에요|예요|요|야|오|거든요?|었어요)?(?:[^가-힣]|$)|아닙니다|아뇨|그런 (?:적|일)(?:은|이)? ?없|전혀|절대|결코|말도 안|사실(?:이|은)? ?아)/.test(said)) this.askedBack.forEach(setRight);
    this.askedBack = [];
    if (/^(?:아 )?아니/.test(said) && BY_ITSELF.test(said) && !/[가-힣](?:이|가) (?:저를|나를|제|내|날) /.test(said) && !acts.some((act) => isAgainst(act) && act.subject?.here && !act.subject.speaker)) { const one = done.at(-1); if (one && isAgainst(one)) setRight(one); }
    // 언니한테 고모가 때렸다고 했어요. 그런데 사실이 아니었어요: nor what was said right before. Not where it names whoever did it again.
    // 저는 처음에 민수가 때렸다고 했어요. 알고 보니 부딪친 거였어요: and it came about by itself after all.
    if (NOT_TRUE.test(said) || (CAME_ABOUT.test(said) && BY_ITSELF.test(said) && !CLAIMED.test(said))) for (const one of this.justSaid) if (!keys.has(one.subject!.key)) setRight(one);
  }

  /** 때렸다고 했는데 알고 보니 부딪친 거였어요, 훔쳤다는 소문이 돌았지만 사실이 아니었어요: taken back in one breath with it. */
  within(tokens: Eojeol[], acts: Act[], keyOf: (p: Participant) => string): void {
    acts.forEach((act, k) => {
      // 월급을 줬다고 하는데 안 줬어요, 때린 적이 없다고 하는데 분명히 때렸어요: as they would have it, against what the one who writes tells right after.
      const told = acts[k + 1];
      if (told && act.predicate.quote !== undefined && /^(?:하|했|말하|말했|우기|우겼|주장하|주장했)[가-힣]*(?:는데|지만|던데|는데요|면서도?)$/.test(act.frame.words.at(-1)!) && told.predicate.quote === undefined && told.predicate.form.stem === act.predicate.form.stem && told.denied.is !== act.denied.is) act.telling = { label: "heard", sure: 1 };
      if (act.denied.is || !act.subject || act.predicate.quote === undefined && !act.frame.teller && !/다는$/.test(tokens[act.predicate.last].text)) return;
      // 저를 밀었다고 오해했어요, 제가 착각했어요: so taken by mistake. Not 제가 훔쳤다고 오해했어요, which is of the one who writes.
      const thought = act.frame.words.slice(1).join(" ");
      if (!act.subject.speaker && MISTAKEN.test(thought) && !act.frame.people.some((p) => p.speaker && act.frame.nested.has(p) && /^(?:subject|topic)$/.test(p.part))) return this.setRight(act);
      const turns = tokens.findIndex((t, at) => at >= act.predicate.first && BUT_THEN.test(t.text)), next = acts.find((other, j) => j > k && other.predicate.first > turns);
      if (turns < 0 || (next && acts.indexOf(next) > k + 2)) return;
      const rest = tokens.slice(turns + 1).map((t) => t.text), named = next?.frame.people.filter((p) => !next.frame.nested.has(p) && !p.speaker && /^(?:subject|topic)$/.test(p.part)).map(keyOf) ?? [];
      const truth = rest.some((word) => IN_TRUTH.test(word)), after = rest.join(" ");
      // 박지훈이 밀었다고 했는데 잘못 말했어요, 욕했다고 적었는데 정정합니다: and so taken back.
      if (/^(?:제가 |내가 |그건 |그건 제가 )?(?:잘못 ?(?:말했|말씀드렸|적었|썼|봤|알았)|정정(?:합|할|하)|착각)/.test(after) || NOT_TRUE.test(after) || (TOOK_IT_SO.test(thought) && WAS_NOT.test(after)) || CAME_TO_NOTHING.test(after) && !CLAIMED.test(after) || (truth && !named.includes(act.subject.key) && (named.length > 0 || BY_ITSELF.test(after)))) this.setRight(act);
    });
  }

  /** Keeps what a clause tells, where it may be taken back later. */
  keep(tokens: Eojeol[], act: Act, harm: boolean): void {
    if (!act.subject || act.denied.is) return;
    const { predicate, frame, telling } = act, words = frame.words.join(" "), wide = tokens.slice(predicate.last + 1, predicate.last + 5).map((t) => t.text).join(" "), round = tokens[predicate.last + 1]?.text ?? "";
    const wentRound = (/다는$/.test(tokens[predicate.last].text) && GOES_ROUND.test(round) && /(?:돌|퍼[지졌]|있|나[돌왔]|들[리렸었])/.test(wide)) || /(?:다|라)는 (?:말|소문|이야기|얘기|것)(?:이|가)? ?(?:돌|퍼[지졌]|있|나[돌왔]|들[리렸었]|이었)/.test(`${words} ${wide}`) || /다고 (?:글|소문)/.test(`${words} ${wide}`);
    if (harm && wentRound) this.rumours.push(act);
    if (act.subject.speaker) return;
    const heard = telling.label === "heard" || !!frame.hearsay;
    if (harm && (heard || predicate.quote !== undefined) && (tokens.slice(0, predicate.first).some((t) => /^(?:처음에|처음에는|처음엔|처음)$/.test(t.text)) || /(?:신고|연락|고소)/.test(frame.words.slice(1).join(" ") + wide))) this.firstSaid.push(act);
    if ((heard || frame.held === "heard") && kindOfPredicate(predicate.form.stem, nounOf(act))?.some((k) => k === "h" || k === "hasA")) this.accused.push(act);
  }
  /** Goes on to the next sentence, with the harm this one tells by what someone says. */
  next(acts: Act[], tokens: Eojeol[] = []): void {
    // 고모부가 저를 때렸다고요?: asked back, and neither told nor denied yet.
    this.askedBack = acts.filter((act) => isAgainst(act) && /다(?:고|구)요?[^가-힣]*$/.test(tokens[act.predicate.last]?.text ?? "") && !!tokens[act.predicate.last]?.asks && !/(?:^| )(?:안|못) |지 ?(?:않|못)|(?:적|일)(?:이|은|도)? ?없/.test(act.frame.words.join(" ")));
    for (const act of this.askedBack) act.telling = { label: "heard", sure: 1 };
    this.justSaid = acts.filter((act) => !!act.subject && !act.subject.speaker && /^(?:violence|threat)$/.test(act.kind.label) && (act.predicate.quote !== undefined || !!act.frame.teller || act.frame.hearsay || /^(?:heard|maybe)$/.test(act.telling.label)));
  }
}
