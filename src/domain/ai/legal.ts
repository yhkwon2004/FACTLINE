/**
 * Legal reference search and a source-coverage checklist.
 *
 * Neither function decides whether a legal element is satisfied. The search
 * returns official text that shares vocabulary with the record; the checklist
 * says which facts a counsellor would look for and whether the record mentions
 * them.
 */
import type { LocalReference } from "../../infrastructure/ai/local-worker";
import { buildIndex, searchIndex, type Bm25Index } from "./bm25";
import { conceptCounts, type Concept } from "./lexicon";
import { retrievalTokens, tokenize } from "./text";

export type LegalEntry = {
  id: string;
  title: string;
  category: string;
  content: string;
  sourceUrl: string;
  citation: string;
  /** Set for statutes indexed one article per line: the article itself, or a supplementary provision (부칙). */
  part?: "main" | "supplementary";
};

export const LEGAL_SEARCH_DESCRIPTION = "BM25 어휘 유사도와 개념 확장으로 찾은 참고 원문 · 법률 적용 가능성 점수 아님";

/**
 * Everyday wording rarely appears in statutes ("돈을 안 갚았다" vs "편취", "채무").
 * Each concept found in the query adds the legal vocabulary under which the
 * matching provisions are written.
 */
const LEGAL_TERMS: Partial<Record<Concept, string>> = {
  money: "금전 재물 재산상 이익 교부 지급 채무 손해배상",
  borrow: "차용 금전 대여 변제 채무 기망 편취",
  repay: "변제 반환 채무 이행 지체 손해배상",
  take: "절취 재물 강취 갈취 공갈 점유",
  coerce: "강요 의무 없는 일 협박 폭행 권리행사 방해",
  physical: "폭행 상해 신체 가해",
  touch: "추행 강제추행 성폭력 성희롱 신체 접촉 성적 수치심",
  injury: "상해 치료 손해배상 불법행위",
  threat: "협박 해악 고지 공포심",
  insult: "모욕 공연히 명예 폭언",
  rumor: "명예훼손 사실 적시 허위 공연히 비방",
  exclude: "따돌림 학교폭력 피해학생 가해학생 조치 심의위원회",
  cyber: "정보통신망 유포 명예훼손 비방 개인정보 촬영물 반포",
  contact: "접근 연락 정보통신망 도달 반복 스토킹",
  work: "직장 괴롭힘 근로자 사용자 지위 우위 업무상 적정범위 근무환경 근로계약",
  contract: "계약 채무불이행 해제 해지 손해배상 약정",
  repeat: "지속적 반복적 스토킹행위",
  evidence: "녹음 통신비밀 대화 청취 공개 증거",
  emotion: "정신적 피해 위자료 보호조치 상담",
  counsel: "보호조치 상담 치료 신고 접수",
};

// Wording that marks a supplementary provision in the snapshots that do not say so themselves.
const SUPPLEMENTARY = /적용례|경과조치|시행일|부칙|다른 법률의 개정|유효기간|에 관한 특례\)|한한다\)|포함한다\)/;
const isSupplementary = (entry: LegalEntry) => (entry.part ? entry.part === "supplementary" : SUPPLEMENTARY.test(entry.citation));

let corpusPromise: Promise<LegalEntry[]> | null = null;
let indexPromise: Promise<Bm25Index<LegalEntry>> | null = null;

/** The bundled snapshot of official statutes and decisions. Loaded on first use. */
export function loadLegalCorpus(): Promise<LegalEntry[]> {
  corpusPromise ??= import("../../../ai/data/corpus.json").then(
    (module) => ((module as { default?: unknown }).default ?? module) as LegalEntry[],
  );
  return corpusPromise;
}

function legalIndex() {
  indexPromise ??= loadLegalCorpus().then((corpus) =>
    buildIndex(corpus, (entry) => entry.title + " " + entry.citation + "\n" + entry.content),
  );
  return indexPromise;
}

export function expandLegalQuery(query: string): Array<[string, number]> {
  const terms: Array<[string, number]> = retrievalTokens(query.slice(0, 4000)).map((t) => [t, 1]);
  const tokens = tokenize(query.slice(0, 4000));
  const concepts = conceptCounts(
    tokens.map((t) => t.text),
    tokens.map((t) => (t.josa ? t.stem : t.text)),
  );
  for (const [concept, count] of concepts) {
    const expansion = LEGAL_TERMS[concept];
    if (!expansion) continue;
    const weight = 1.5 + Math.min(1.5, Math.log(1 + count));
    for (const token of retrievalTokens(expansion)) terms.push([token, token.startsWith("#") ? weight * 0.5 : weight]);
  }
  return terms;
}

export async function searchLegal(query: string, limit = 5): Promise<LocalReference[]> {
  if (!query.trim()) return [];
  const [index, corpus] = await Promise.all([legalIndex(), loadLegalCorpus()]);
  const out: LocalReference[] = [];
  const seen = new Set<string>();
  // Articles tied to an issue the wording raises come first: they were chosen by hand, not by overlap.
  for (const issue of reviewLegal(query, corpus).issues)
    for (const entry of issue.references) {
      if (seen.has(entry.id) || out.length >= Math.max(2, limit - 2)) continue;
      seen.add(entry.id);
      out.push({ ...entry, score: 1, description: `‘${issue.title}’ 확인 목록에 연결된 조문 · 적용 여부 판정 아님` });
    }
  // Supplementary provisions (적용례, 경과조치) repeat the vocabulary of the article they
  // amend without stating the rule, so the article itself should rank above them.
  const hits = searchIndex(index, expandLegalQuery(query), 80)
    .map((hit) => (isSupplementary(hit.document) ? { ...hit, coverage: hit.coverage * 0.7 } : hit))
    .sort((a, b) => b.coverage - a.coverage);
  const perSource = new Map<string, number>();
  for (const entry of out) perSource.set(entry.sourceUrl, (perSource.get(entry.sourceUrl) ?? 0) + 1);
  for (const hit of hits) {
    if (out.length >= limit || hit.coverage < 0.02) break;
    if (seen.has(hit.document.id)) continue;
    const count = perSource.get(hit.document.sourceUrl) ?? 0;
    if (count >= 2) continue;
    perSource.set(hit.document.sourceUrl, count + 1);
    seen.add(hit.document.id);
    out.push({ ...hit.document, score: Math.round(hit.coverage * 10000) / 10000, description: LEGAL_SEARCH_DESCRIPTION });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Source coverage checklist
// ---------------------------------------------------------------------------

type Check = [label: string, pattern: string, question: string];
type Issue = [title: string, trigger: string, checks: Check[], citations: string[], note: string];

const ISSUES: Issue[] = [
  ["직장·임금", "임금|급여|월급|퇴직|직장.{0,60}괴롭|부당.{0,60}해고|해고|체불|야근\\s*수당|갑질|(?:팀장|상사|부장|과장|사장|대표|선임|사수).{0,60}(?:폭언|욕|소리|괴롭|모욕|무시|따돌)", [
    ["근로 관계", "근로계약|고용|입사|직원|채용|근무", "계약서와 실제 근무 형태를 확인하세요."],
    ["지급과 근무 내역", "급여|임금|월급|입금|출근|근무", "약정한 지급일·금액과 근무·입금 원본을 대조하세요."],
    ["구체적 경위", "반복|지시|폭언|불이익|소리|욕", "일시·행위자·반복 여부와 주변 자료를 확인하세요."],
  ], ["근로기준법 제43조", "근로기준법 제76조의2"], "근로자성·사업장 규모·행위 맥락 등 적용 조건을 별도로 확인해야 합니다."],
  ["온라인 표현", "유포|명예훼손|모욕|게시글|단체방|단톡|댓글|소문|허위", [
    ["표현 원문", "게시|욕설|발언|메시지|올렸|댓글|글", "앞뒤 맥락을 포함한 정확한 표현을 보관하세요."],
    ["전달 범위", "공개|단체|수신|공유|단톡|여러", "누가 보았는지, 전파 범위와 대상을 확인하세요."],
    ["근거와 성격", "사실|의견|근거|허위|거짓", "표현의 근거·목적과 사실 주장인지 의견인지 확인하세요."],
  ], ["형법 제307조", "형법 제311조", "정보통신망이용촉진및정보보호등에관한법률 제70조"], "불쾌한 표현만으로 법적 책임을 단정하지 않습니다."],
  ["반복 접촉", "스토킹|반복.{0,60}연락|반복.{0,60}전화|원치.{0,60}방문|따라다니|찾아와|계속.{0,60}연락|계속.{0,60}전화", [
    ["반복과 의사", "반복|거부|원치|차단|계속|그만", "접촉 횟수·시점과 거부 의사에 관한 원본을 확인하세요."],
    ["접촉 경위", "전화|문자|방문|접근|찾아", "장소·방법과 앞뒤 사정을 분리해 기록하세요."],
  ], ["스토킹범죄의처벌등에관한법률 제2조", "스토킹범죄의처벌등에관한법률 제18조"], "정의와 사건 당시 적용 법령·보호조치의 범위를 확인하세요."],
  ["녹음·개인정보", "녹음|녹취|주민등록|개인정보|전화번호|주소.{0,60}공개|신상", [
    ["수집과 대화 참여", "동의|참여|녹음|대화|녹취", "취득 경위와 대화 참여 여부를 확인하세요."],
    ["제공 범위", "공유|제공|전달|공개|유포", "전달할 항목·상대방·목적과 필요한 범위를 확인하세요."],
  ], ["통신비밀보호법 제3조"], "녹음·보관·전달은 서로 다른 행위입니다. 취득 적법성과 이용 범위를 별도로 검토해야 합니다."],
  ["금전·차용", "돈|만\\s*원|천\\s*원|억\\s*원|송금|차용|빌려|빌린|투자|계좌|보증금|대금|갚", [
    ["재산 이전", "송금|입금|지급|보냈|교부|이체|건넸|줬", "계좌 원본과 금액·수취인을 확인하세요."],
    ["거래 당시 설명", "거짓|속였|기망|약속|설명|하겠다|주겠다|갚겠다", "돈을 보내기 전에 들은 구체적 설명과 원문이 필요합니다."],
    ["설명과 지급의 연결", "믿고|때문에|그래서", "그 설명을 믿고 지급했는지 당시 자료를 확인하세요."],
    ["당시 사정", "변제|갚을|능력|의사|사정", "거래 당시 의사·능력과 단순 미변제를 구분해야 합니다."],
  ], ["형법 제347조", "민법 제750조"], "단순 송금이나 미변제만으로 사기를 판단할 수 없습니다."],
  ["신체 행위", "때렸|때리|맞았|폭행|밀쳤|밀치|상해|다쳤|찼다|던졌", [
    ["구체적 행위", "때렸|때리|맞았|밀쳤|밀치|잡아|발로|주먹|던졌|찼", "행위자·상대방과 구체적 행동을 대조하세요."],
    ["피해와 경위", "진단|상처|다쳤|치료|통증|멍", "진료 기록, 사진, 발생 경위를 함께 확인하세요."],
    ["다른 근거", "목격|영상|녹음|사진|메시지|봤", "독립된 원본과 진술 간 일치·차이를 확인하세요."],
  ], ["형법 제260조", "형법 제257조", "민법 제750조"], "형사·민사·학교 조치의 요건과 증명 기준은 다릅니다."],
  ["위협 표현", "협박|죽이|해치|가만두지|가만\\s*안|보복", [
    ["표현 원문", "죽이|해치|가만두지|가만\\s*안|협박|보복", "앞뒤 대화와 정확한 표현을 보관하세요."],
    ["전달과 맥락", "문자|메시지|전화|직접|대화", "누가 누구에게 어떤 상황에서 전달했는지 확인하세요."],
  ], ["형법 제283조"], "표현의 맥락·전달 경위와 사건 당시 법령을 확인해야 합니다."],
  ["학교 내 사안", "학교폭력|따돌|왕따|가해\\s*학생|피해\\s*학생|학폭|담임|교실", [
    ["행위와 반복", "반복|계속|여러|매번|때렸|욕|따돌|무시|빼앗", "행위의 내용·횟수와 관련 학생을 구체적으로 확인하세요."],
    ["학교에 알린 경위", "신고|담임|선생님|상담|학교에", "학교에 알린 시점과 받은 안내·조치를 기록하세요."],
  ], ["학교폭력예방및대책에관한법률 제2조", "학교폭력예방및대책에관한법률 제17조"], "학교 조치와 형사·민사 절차는 요건과 절차가 서로 다릅니다."],
];

export type LegalCheck = { label: string; status: "mentioned" | "missing"; quote: string | null; question: string };
export type LegalIssue = { title: string; checks: LegalCheck[]; references: LegalEntry[]; note: string };
export type LegalReview = { issues: LegalIssue[]; notice: string; relatedReferences?: LocalReference[] };

export const LEGAL_REVIEW_NOTICE =
  "언급 여부를 찾는 확인 목록입니다. 사실 인정·법률 요건 충족·승소 확률을 계산하지 않습니다.";

const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The sentence that contains a match, found by scanning outward from it once. */
function sentenceAround(text: string, match: RegExpExecArray | null) {
  if (!match) return null;
  let start = match.index;
  while (start > 0 && !"\n.!?".includes(text[start - 1]) && match.index - start < 300) start--;
  let end = match.index + match[0].length;
  while (end < text.length && !"\n.!?".includes(text[end]) && end - start < 300) end++;
  return text.slice(start, end).trim();
}

export function reviewLegal(text: string, corpus: LegalEntry[] = []): LegalReview {
  const issues: LegalIssue[] = [];
  for (const [title, trigger, checks, citations, note] of ISSUES) {
    if (!new RegExp(trigger).test(text)) continue;
    const rows = checks.map(([label, pattern, question]) => {
      const quote = sentenceAround(text, new RegExp(pattern).exec(text));
      return { label, status: quote ? ("mentioned" as const) : ("missing" as const), quote, question };
    });
    const references: LegalEntry[] = [];
    for (const citation of citations) {
      const [law, article] = citation.split(" ");
      const pattern = new RegExp("(?<!\\d)" + escape(article) + "\\s*\\(");
      // A supplementary provision that happens to share the article number is not the article.
      const entry = corpus.find((c) => c.title === law && pattern.test(c.citation) && !isSupplementary(c));
      if (entry) references.push(entry);
    }
    issues.push({ title, checks: rows, references, note });
  }
  return { issues, notice: LEGAL_REVIEW_NOTICE };
}

export const LEGAL_QUESTION =
  /(?<!방)(?<!문)법|판례|규정|신고|형사|민사|무죄|유죄|범죄|죄가|죄로|사기죄|책임|승소|패소|처벌|고소|고발|기소|소송|재판|벌금|형량|손해배상|위법|불법|합법|criminal|lawsuit|liable|legal/i;

export const isLegalQuestion = (question: string) => LEGAL_QUESTION.test(question);

export const LEGAL_CAUTION = "이 기록만으로 법적 책임을 단정할 수 없습니다.";

/** A reply to a legal question: what the record would need, never a conclusion. */
export async function legalAnswer(question: string, context: string) {
  const corpus = await loadLegalCorpus();
  const coverage = reviewLegal(context, corpus);
  const missing = coverage.issues.flatMap((issue) => issue.checks.filter((c) => c.status === "missing").map((c) => c.question)).slice(0, 4);
  let answer = LEGAL_CAUTION;
  if (missing.length) answer += "\n\n확인할 내용:\n" + missing.map((q) => "· " + q).join("\n");
  else answer += " 원문과 사건 당시 적용 법령을 먼저 대조해 주세요.";
  return {
    answer,
    coverage,
    references: await searchLegal(question + " " + context.slice(0, 2000)),
    method: "legal-checklist" as const,
    model: "이음 엔진 v2 · 원문 연결 법률 확인 목록",
    notice: "요건 충족이나 책임을 판정하지 않는 원문 확인 목록입니다.",
  };
}
