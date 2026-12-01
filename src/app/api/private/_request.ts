import { createHash } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { consentPayload, residualIdentifiers } from "../../../domain/services/PrivateData";
import type { TaskInput } from "../../../infrastructure/ai/engine-service";
import { parseRequestBody, requireSession } from "../_utils";

const schema = z
  .object({
    task: z.enum(["inspect", "chat", "legal", "interview"]),
    anonymousText: z.string().min(1).max(20000),
    question: z.string().max(1000).optional(),
    consent: z.literal(true),
    digest: z.string().regex(/^[a-f0-9]{64}$/),
    referenceDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
    // Which of the project's own engines answers. It is not part of the consent digest: it does
    // not change what is sent, and the review screen states where the approved text goes.
    engine: z.enum(["auto", "builtin", "worker"]).optional(),
  })
  .strict()
  .refine(
    (data) =>
      data.task !== "interview" ||
      (data.anonymousText.length <= 8000 && Boolean(data.question?.trim()) && z.iso.date().safeParse(data.referenceDate).success),
    "대화에 보낼 본문, 메시지와 기준일을 확인해 주세요.",
  );

/**
 * Authenticates and validates a request to analyse approved anonymous text.
 * The digest binds the request to exactly what the user reviewed on their device.
 */
export async function parsePrivateRequest(request: NextRequest): Promise<{ input: TaskInput; userId: string; clientAddress?: string }> {
  const session = await requireSession({ allowGuest: true });
  const input = schema.parse(await parseRequestBody(request));
  const expected = createHash("sha256")
    .update(consentPayload(input.task, input.anonymousText, input.question, input.referenceDate))
    .digest("hex");
  if (expected !== input.digest) throw Error("검토한 본문이 변경되었습니다. 다시 확인해 주세요.");
  if (residualIdentifiers(input.anonymousText + (input.question ?? "")).length)
    throw Error("연락처 등 식별 정보가 남아 있습니다. 기기에서 다시 가려 주세요.");
  return {
    userId: session.userId,
    // Set by the hosting platform's proxy; absent when the server is reached directly.
    clientAddress: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || undefined,
    input: {
      task: input.task,
      text: input.anonymousText,
      question: input.question,
      referenceDate: input.referenceDate,
      engine: input.engine ?? "auto",
    },
  };
}
