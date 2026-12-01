/**
 * Sentences the conversation model may put around a knowledge answer.
 *
 * A knowledge answer is the sentences of a passage as they were written. The
 * model may open with one of these, close with one of these, and nothing else:
 * the decoder allows no other sentence in a grounded reply (see ./chat.ts).
 */
export type PassageKind = "do" | "evidence" | "help" | "concept" | "guide" | "tool";

export const OPENERS: Record<PassageKind, string[]> = {
  do: ["많이 당황스러우셨겠어요.", "걱정이 크시겠어요.", "차근차근 해 볼 수 있는 일이 있어요.", "우선 이렇게 해 보세요."],
  evidence: ["이런 자료를 모아 두면 좋아요.", "자료는 이렇게 챙겨 보세요."],
  help: ["도움받을 수 있는 곳이 있어요.", "이런 곳에 문의해 보세요."],
  concept: ["쉽게 말씀드릴게요."],
  guide: ["이렇게 해 보세요.", "몇 가지만 기억하시면 돼요."],
  tool: [],
};

/** Said after the last sentence of an answer. */
export const CLOSERS = [
  "더 궁금한 점이 있으면 물어보세요.",
  "있었던 일을 말씀해 주시면 기록으로 정리해 드릴게요.",
  "정확한 내용은 상담에서 꼭 확인해 보세요.",
];

/** Offered when the same situation has more to tell ("모을 자료", "도움받을 곳"). */
export const MORE_OFFER = "더 자세히 알고 싶으면 말씀해 주세요.";

/** The whole reply when the user asks for more and nothing is left to say. */
export const EXHAUSTED = [
  "제가 아는 내용은 여기까지예요. 구체적인 상황은 상담에서 확인해 보세요.",
  "더 알려 드릴 내용은 없어요. 궁금한 점을 구체적으로 물어봐 주시면 찾아볼게요.",
];

/** Said when a free reply could not be written or did not pass its checks. */
export const FALLBACK = [
  "제가 잘 이해하지 못했어요. 조금 다르게 말씀해 주시겠어요?",
  "그 말씀에는 어떻게 답해야 할지 모르겠어요. 있었던 일이나 궁금한 점을 한 문장으로 적어 주세요.",
];

/** Numbers a free reply may mention without having read them in the conversation. */
export const KNOWN_NUMBERS = new Set(["112", "119", "109", "1366", "117", "1388", "1350", "132", "1332", "1372", "118", "182", "1331", "1577-0199"]);
