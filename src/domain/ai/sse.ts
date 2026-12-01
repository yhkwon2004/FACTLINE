/**
 * Server-sent events, both directions, for streaming a reply to the browser.
 *
 * The parser accepts chunks split anywhere (including inside a multi-byte
 * character or between the CR and LF of a line ending) and yields one event
 * per blank-line-terminated block, as the SSE specification requires.
 */
export type ServerEvent = { event: string; data: string };

export function encodeEvent(event: string, data: unknown) {
  const payload = typeof data === "string" ? data : JSON.stringify(data);
  return `event: ${event}\n` + payload.split(/\r?\n/).map((line) => `data: ${line}\n`).join("") + "\n";
}

export function createEventParser(onEvent: (event: ServerEvent) => void) {
  let buffer = "";
  let name = "";
  let data: string[] = [];
  const dispatch = () => {
    if (data.length || name) onEvent({ event: name || "message", data: data.join("\n") });
    name = "";
    data = [];
  };
  const line = (text: string) => {
    if (text === "") return dispatch();
    if (text.startsWith(":")) return;
    const colon = text.indexOf(":");
    const field = colon < 0 ? text : text.slice(0, colon);
    let value = colon < 0 ? "" : text.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    if (field === "event") name = value;
    else if (field === "data") data.push(value);
  };
  return {
    push(chunk: string) {
      buffer += chunk;
      let start = 0;
      for (let i = 0; i < buffer.length; i++) {
        const char = buffer[i];
        if (char !== "\n" && char !== "\r") continue;
        // A lone CR at the very end may be the first half of CRLF; wait for more.
        if (char === "\r" && i === buffer.length - 1) break;
        line(buffer.slice(start, i));
        if (char === "\r" && buffer[i + 1] === "\n") i++;
        start = i + 1;
      }
      buffer = buffer.slice(start);
    },
    end() {
      if (buffer) line(buffer.replace(/\r$/, ""));
      buffer = "";
      dispatch();
    },
  };
}

/** Read an SSE response body to the end, decoding UTF-8 across chunk boundaries. */
export async function readEventStream(body: ReadableStream<Uint8Array>, onEvent: (event: ServerEvent) => void) {
  const parser = createEventParser(onEvent);
  const decoder = new TextDecoder();
  const reader = body.getReader();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      parser.push(decoder.decode(value, { stream: true }));
    }
    parser.push(decoder.decode());
    parser.end();
  } finally {
    reader.releaseLock();
  }
}
