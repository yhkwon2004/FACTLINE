/** What the models the user turned on make of some texts, for the engine to use along with its own reading; nothing where none is on. */
import { vectorsFor } from "./understanding-model";
import { wholeTextsFor } from "./whole-text-model";

export async function readingFor(texts: Array<string | null | undefined>) {
  const [vectors, whole] = await Promise.all([vectorsFor(texts), wholeTextsFor(texts)]);
  return { vectors, whole };
}
