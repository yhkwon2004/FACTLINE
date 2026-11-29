export function notifyAuthChange(userId: string | null) {
  if (typeof BroadcastChannel === "undefined") return;
  try {
    const channel = new BroadcastChannel("eumlog-auth-v1");
    channel.postMessage({ userId });
    channel.close();
  } catch {
    // Storage-restricted browsers can still navigate with the new session cookie.
  }
}
