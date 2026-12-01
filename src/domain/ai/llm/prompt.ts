/**
 * How a conversation is laid out for the model.
 *
 *   <bos> ( <usr> earlier message <bot> earlier reply <eot> )*
 *         [ <ctx> passage ( <sep> passage )* ]
 *         <usr> message [ hint ] <bot> reply <eot>
 *
 * The hint is one token naming what the router made of the message: a
 * knowledge question, or a kind of conversation.
 *
 * Training data and the running app both build prompts here, so the model
 * always reads the layout it was trained on. Earlier replies are shortened to
 * their first sentence: the model needs the thread, not its own wording back.
 */
import type { Tokenizer } from "./tokenizer";

export type Exchange = { user: string; reply: string };
export type Prompt = {
  history: Exchange[];
  /** Passages the reply may quote, each a list of sentences. */
  passages: string[][];
  user: string;
  /** What the router made of the message (see ./router.ts). */
  hint?: string;
};

export const LIMITS = { user: 200, historyUser: 80, historyReply: 60, exchanges: 3 };

const clip = (text: string, limit: number) => {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > limit ? clean.slice(0, limit).trimEnd() + "…" : clean;
};

/** An earlier reply as the prompt shows it: its first sentence, clipped. */
export function historyReply(reply: string) {
  const first = /^.*?[.?!](?=\s|$)/.exec(reply.replace(/\s+/g, " ").trim())?.[0] ?? reply;
  return clip(first, LIMITS.historyReply);
}

export type Encoded = {
  tokens: number[];
  /** What each token is part of; used to weight the training loss. */
  roles: Array<"control" | "history" | "context" | "user" | "reply">;
};

/**
 * Token ids up to and including <bot>. When the prompt would not leave `room`
 * tokens for the reply within `context`, the oldest exchanges go first and
 * then all passages but the first.
 */
export function encodePrompt(tokenizer: Tokenizer, prompt: Prompt, context: number, room = 128): Encoded {
  const s = tokenizer.special;
  const build = (history: Exchange[], passages: string[][]): Encoded => {
    const tokens: number[] = [s["<bos>"]];
    const roles: Encoded["roles"] = ["control"];
    const push = (ids: number[], role: Encoded["roles"][number]) => {
      for (const id of ids) {
        tokens.push(id);
        roles.push(role);
      }
    };
    for (const exchange of history) {
      push([s["<usr>"]], "control");
      push(tokenizer.encode(clip(exchange.user, LIMITS.historyUser)), "history");
      push([s["<bot>"]], "control");
      push(tokenizer.encode(historyReply(exchange.reply)), "history");
      push([s["<eot>"]], "control");
    }
    passages.forEach((sentences, index) => {
      push([index ? s["<sep>"] : s["<ctx>"]], "control");
      push(tokenizer.encode(sentences.join(" ")), "context");
    });
    push([s["<usr>"]], "control");
    push(tokenizer.encode(clip(prompt.user, LIMITS.user)), "user");
    const hint = prompt.hint ? tokenizer.hint(prompt.hint) : undefined;
    if (hint !== undefined) push([hint], "control");
    push([s["<bot>"]], "control");
    return { tokens, roles };
  };
  let history = prompt.history.slice(-LIMITS.exchanges);
  let passages = prompt.passages;
  let encoded = build(history, passages);
  while (encoded.tokens.length > context - room && (history.length || passages.length > 1)) {
    if (history.length) history = history.slice(1);
    else passages = passages.slice(0, 1);
    encoded = build(history, passages);
  }
  return encoded;
}
