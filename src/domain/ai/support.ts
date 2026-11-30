/**
 * How a file linked to a record compared with it, in the words shown to the
 * user. Kept apart from the comparison itself so screens can label a link
 * without loading the engine.
 */
export const SUPPORT_LABEL = {
  supports: "내용 일치",
  partial: "일부 일치",
  conflict: "다른 부분 있음",
  attached: "연결됨 · 내용 미대조",
} as const;
