"use client";

import Script from "next/script";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Field, Input } from "./UI";
import { notifyAuthChange } from "./auth-notify";

type Mode = "login" | "register";
type GoogleConfig = { configured: boolean; clientId?: string; nonce?: string };
type GoogleClient = { accounts: { id: {
  initialize(options: { client_id: string; nonce: string; callback(value: { credential: string }): void; auto_select: boolean }): void;
  renderButton(element: HTMLElement, options: Record<string, string | number>): void;
} } };
declare global { interface Window { google?: GoogleClient } }

export function GoogleSignIn({ next = "/dashboard", mode = "login", link = false }: { next?: string; mode?: Mode; link?: boolean }) {
  const container = useRef<HTMLDivElement>(null);
  const password = useRef("");
  const submitting = useRef(false);
  const [passwordLength, setPasswordLength] = useState(0);
  const [config, setConfig] = useState<GoogleConfig | null>(null);
  const [sdkReady, setSdkReady] = useState(false);
  const [buttonReady, setButtonReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [pending, setPending] = useState<{ step: "signup" | "link"; credential: string; nonce: string } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/auth/google/config", { cache: "no-store", signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw Error();
        const value: GoogleConfig = await response.json();
        if (typeof value.configured !== "boolean" || (value.configured && !(value.nonce && value.clientId))) throw Error();
        if (!controller.signal.aborted) setConfig(value);
      })
      .catch(() => { if (!controller.signal.aborted) setError("Google 로그인 설정을 불러오지 못했어요."); });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (buttonReady || error || config?.configured === false) return;
    const timer = window.setTimeout(() => setError("Google 로그인 버튼을 불러오지 못했어요. 연결 상태를 확인해 주세요."), 12000);
    return () => window.clearTimeout(timer);
  }, [buttonReady, error, config?.configured]);

  const submit = useCallback(async (credential: string, intent: Mode, nonce: string, linkPassword?: string) => {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/auth/google", {
        method: "POST",
        headers: { accept: "application/json", "content-type": "application/json" },
        body: JSON.stringify({ credential, nonce, next, mode: intent, link,
          confirmLink: linkPassword !== undefined, password: link ? password.current : linkPassword }),
      });
      const data = await response.json().catch(() => null);
      if (response.status === 409 && (data?.code === "SIGNUP_REQUIRED" || data?.code === "LINK_PASSWORD_REQUIRED")) {
        setPending({step: data.code === "SIGNUP_REQUIRED" ? "signup" : "link", credential, nonce});
        return;
      }
      if (!response.ok || !data?.user?.id) {
        if (data?.code === "CHALLENGE_EXPIRED" || data?.code === "CREDENTIAL_INVALID") setPending(null);
        throw new Error(data?.error || "로그인을 완료하지 못했어요. 잠시 후 다시 시도해 주세요.");
      }
      notifyAuthChange(data.user.id);
      window.location.replace(data.next);
    } catch (cause) {
      setError(cause instanceof TypeError ? "네트워크 연결을 확인한 뒤 다시 시도해 주세요."
        : cause instanceof Error ? cause.message : "로그인을 완료하지 못했어요.");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }, [link, next]);

  useEffect(() => {
    const element = container.current;
    if (!sdkReady || !config?.clientId || !config.nonce || !element) return;
    let active = true;
    try {
      const google = window.google?.accounts?.id;
      if (!google) throw Error();
      const nonce = config.nonce;
      google.initialize({ client_id: config.clientId, nonce, auto_select: false, callback: ({ credential }) => {
        if (active) void submit(credential, mode, nonce);
      } });
      element.replaceChildren();
      google.renderButton(element, { type: "standard", theme: "filled_blue", size: "large", shape: "pill",
        text: link ? "continue_with" : mode === "register" ? "signup_with" : "signin_with", locale: "ko",
        width: Math.min(400, Math.max(200, element.clientWidth)) });
      setButtonReady(true);
      setError("");
    } catch {
      setError("Google 로그인 버튼을 준비하지 못했어요.");
    }
    return () => { active = false; };
  }, [sdkReady, config, submit, mode, link]);

  if (config?.configured === false) return <p role="status" className="text-sm text-slate-600">현재 Google 로그인을 사용할 수 없어요.</p>;
  return <div className={"google-sign-in " + (link ? "is-link " : "") + (busy ? "is-signing" : "")} aria-busy={busy}>
    {config?.configured && <Script src="https://accounts.google.com/gsi/client" strategy="afterInteractive"
      onReady={() => setSdkReady(true)} onError={() => setError("Google 로그인 버튼을 불러오지 못했어요.")} />}
    {link && <Field label="현재 비밀번호"><Input type="password" autoComplete="current-password"
      onChange={e => { password.current = e.target.value; setPasswordLength(e.target.value.length); }} /></Field>}
    <div ref={container} className={"google-button-container " + (buttonReady ? "is-ready" : "")}
      hidden={Boolean(pending)} inert={busy || (link && passwordLength < 8) ? true : undefined} />
    {!buttonReady && !error && <div role="status" aria-label="Google 로그인 준비 중" className="auth-skeleton"><span/><span/><span/></div>}
    {pending?.step === "signup" && <div className="space-y-2">
      <p role="status" className="text-sm text-slate-700">처음 오셨네요. 선택한 Google 계정으로 가입할까요?</p>
      <Button type="button" className="w-full" disabled={busy} onClick={() => void submit(pending.credential, "register", pending.nonce)}>이 Google 계정으로 가입</Button>
    </div>}
    {pending?.step === "link" && <form method="post" className="space-y-3" onSubmit={event => {
      event.preventDefault();
      const value = new FormData(event.currentTarget).get("password");
      if (typeof value === "string") void submit(pending.credential, mode, pending.nonce, value);
    }}>
      <p role="status" className="text-sm text-slate-700">같은 이메일로 가입한 계정이 있어요. 이음로그 비밀번호로 한 번만 확인하면 다음부터 Google로 로그인할 수 있어요.</p>
      <Field label="이음로그 비밀번호"><Input autoFocus required name="password" type="password" autoComplete="current-password" /></Field>
      <Button type="submit" className="w-full" disabled={busy}>Google 연결하고 로그인</Button>
    </form>}
    {busy && <p role="status" className="auth-progress"><span/>계정을 확인하고 있어요.</p>}
    {error && <div role="alert" className="mt-2 text-sm text-slate-700"><p>{error}</p>
      {!pending && <button type="button" className="min-h-11 font-medium text-blue-700" onClick={() => window.location.reload()}>Google 로그인 다시 시작</button>}</div>}
    {pending && <button type="button" disabled={busy} className="min-h-11 text-sm text-blue-700" onClick={() => { setPending(null); setError(""); }}>다른 계정 선택</button>}
  </div>;
}
