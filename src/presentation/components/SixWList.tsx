import { TOLD_BY_WRITER } from "../../domain/ai/labels";
import { SIX_W_LABELS, type SixW } from "../../domain/ai/sixw";
import styles from "./SixWList.module.css";

type Props = {
  six: SixW;
  /** The time and place settled outside the sentence (a follow-up answer, an edit on the timeline). */
  confirmed?: { when?: string | null; where?: string | null };
};

/**
 * 육하원칙 of one sentence. Each value is the sentence's own wording; a row the sentence does not fill says so. The
 * time and the place may come from outside the sentence, and whoever it leaves out from what is told around it or from
 * the one who wrote it; all are marked as such.
 */
export function SixWList({ six, confirmed = {} }: Props) {
  const rows = SIX_W_LABELS.filter(([key]) => key !== "whom" || six.whom || six.implied?.whom).map(([key, label]) => {
    const stated = key === "what" ? six.what.join(", ") : six[key];
    const outside = key === "when" ? confirmed.when : key === "where" ? confirmed.where : null;
    if (stated) return { key, label, value: stated, note: key === "when" && outside ? `기록 날짜 ${outside}` : "", empty: false };
    if (outside) return { key, label, value: outside, note: "문장 밖에서 확인", empty: false };
    const guess = key === "who" || key === "whom" ? six.implied?.[key] : undefined;
    if (guess) return { key, label, value: guess, note: `${key === "who" && six.implied?.told ? TOLD_BY_WRITER : "추정"} · 문장에는 적혀 있지 않음`, empty: false };
    return { key, label, value: key === "when" || key === "where" ? "미확인" : "문장에 없음", note: "", empty: true };
  });
  return (
    <dl className={styles.six} aria-label="육하원칙 정리">
      {rows.map((row) => (
        <div key={row.key}>
          <dt>{row.label}</dt>
          <dd data-empty={row.empty || undefined}>
            {row.value}
            {row.note && <small>{row.note}</small>}
          </dd>
        </div>
      ))}
    </dl>
  );
}
