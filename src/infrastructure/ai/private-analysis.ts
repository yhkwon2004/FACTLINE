import { consentPayload, residualIdentifiers } from "../../domain/services/PrivateData";

export const digest = async (input: string | ArrayBuffer) =>
  Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",
    typeof input === "string" ? new TextEncoder().encode(input) : input)),
    byte => byte.toString(16).padStart(2, "0")).join("");

export async function privateAnalysis(task: "inspect" | "chat" | "legal" | "interview",
  text: string, question: string | undefined, date: string) {
  if (residualIdentifiers(text).length || residualIdentifiers(question ?? "").length)
    throw Error("연락처 등 식별 정보를 먼저 가려 주세요.");
  const response = await fetch("/api/private/analyze", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ task, anonymousText: text, question, referenceDate: date, consent: true,
      digest: await digest(consentPayload(task, text, question, date)) }),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.result) throw Error(data?.error || "분석기에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.");
  return data.result;
}
