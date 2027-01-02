/** How a Korean sentence closes: what stands after its last word, and whether its predicate is in the past. */
import { finalOf } from "./hangul";

/** Marks and "ㅠㅠ", "ㅋㅋ" after the last word. */
export const bare = (sentence: string) => sentence.replace(/[.!?~…ㅠㅜㅋㅎ\s]+$/, "");
/** What closes a predicate after its tense: "넘어졌|어요", "받았|는데요", "당했|음". */
export const CLOSE = "(?:어요?|습니다|다|음|네요?|는데요?|거든요?|죠|지요?|고요?|더라고요?|던데요?|단\\s*말이에요)?$";
const CLOSED = new RegExp("^" + CLOSE);
/** The sentence up to the past tense its predicate closes with ("어제 넘어졌|어요"), or null when it closes otherwise. */
export function pastStem(sentence: string) {
  const text = bare(sentence);
  for (let i = text.length - 1; i >= 0 && i >= text.length - 7; i--)
    if (finalOf(text[i]) === "ㅆ" && !"있겠".includes(text[i])) return CLOSED.test(text.slice(i + 1)) ? text.slice(0, i + 1) : null;
  return null;
}
/** Does a sentence close in the past, whatever it says ("길에서 그랬어요", "회사에 있었어요")? */
export const closesInPast = (sentence: string) => pastStem(sentence) !== null;
