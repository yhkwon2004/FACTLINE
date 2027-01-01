/**
 * 이음 엔진 — the in-house analysis engine.
 *
 * Pure TypeScript with no runtime dependencies: it runs unchanged in a
 * browser, in a server function and in tests. The entry points below are the
 * supported surface; everything else is an implementation detail.
 */
export { inspectText, inspectInTurns, mattersOf, partToRead, sentencesToEncode, textToInspect, ENGINE_NAME, ENGINE_MODEL, type InspectOptions } from "./inspect";
export { ENCODER, similarity, type SentenceVectors } from "./understanding";
export {
  interviewTurn, attachmentTurn, parseInterviewContext, detectIntent, followUpOptions, recordable, readDetail, INTENTS, CHIPS,
  type InterviewInput, type InterviewReply, type Intent, type Pending, type TurnAction,
} from "./interview";
export { answerQuestion, questionKind, timeLabel, coreOf, type AnswerDocument, type GroundedAnswer, type EvidenceQuote, type RecordStatus } from "./answer";
export { corroborate, SUPPORT_LABEL, type Corroboration, type Material, type SupportStatus } from "./corroborate";
export { relationLabel } from "./labels";
export { sixW, SIX_W_LABELS, type SixW } from "./sixw";
export { searchLegal, reviewLegal, legalAnswer, isLegalQuestion, loadLegalCorpus, type LegalReview } from "./legal";
export { caseBrief, briefText, type CaseBrief, type BriefEvent } from "./brief";
export { summarize, rankSentences } from "./textrank";
export { guardAnswer, verifyGrounding, removeLegalConclusions, type GroundingReport } from "./grounding";
export { suggestNames, suggestNamesInTurns, findMentions } from "./mentions";
export { parseDate } from "./dates";
export { splitSentences } from "./text";
export { classifyEvent, classifyIntent, classifyRelation } from "./classifiers";
export { realize } from "./nn/generator";
