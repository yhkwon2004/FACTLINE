import { ArrowUpRight, ChevronDown, LockKeyhole } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { currentSession } from "../../app/api/_utils";
import { AuthNavigationPolicy } from "../../application/services/AuthNavigationPolicy";
import { localPrivacy } from "../../infrastructure/security/AccountPrivacy";
import { googleConfigured, passwordLoginEnabled } from "../../infrastructure/security/GoogleIdentity";
import { LoginForm, RegisterForm } from "./AuthForm";
import { GoogleSignIn } from "./GoogleSignIn";
import { GuestEntryButton } from "./GuestEntryButton";
import styles from "./AccountEntry.module.css";

type Query = { next?: string | string[]; reason?: string | string[] };
export type EntrySearchParams = Promise<Query>;

const copy = {
  welcome: { title: "이음로그 시작하기", detail: "녹음과 메시지를 모아 사건의 흐름을 정리하세요." },
  login: { title: "로그인", detail: "내 계정으로 보관함을 열고 기록을 이어가세요." },
  register: { title: "회원가입", detail: "자주 쓰는 계정으로 내 보관함을 만드세요." },
};

export async function AccountEntry({ mode, params }: { mode: keyof typeof copy; params: Query }) {
  const session = await currentSession();
  const next = new AuthNavigationPolicy().normalizeReturnPath(params.next);
  if (session && (!session.isGuest || mode === "welcome")) redirect(next);

  const joining = mode === "register";
  const google = googleConfigured();
  const deviceMode = localPrivacy();
  const title = copy[mode].title;
  const emailForm = joining ? <RegisterForm next={next} /> : <LoginForm next={next} />;
  const nextLink = (joining ? "/login" : "/register") + "?next=" + encodeURIComponent(next);

  return (
    <main className={styles.screen}>
      <header className={styles.header}>
        <Link href="/" aria-label="이음로그 처음으로" className={styles.wordmark}>
          EUMLOG<span>.</span>
        </Link>
        <Link href="/demo" className={styles.demoLink}>가상 사건 둘러보기 <ArrowUpRight size={16} aria-hidden /></Link>
      </header>

      <section className={styles.panel} aria-labelledby="entry-title">
        <div className={styles.intro}>
          <div className={styles.mark} aria-hidden="true"><i /><i /><i /></div>
          <h1 id="entry-title">{title}</h1>
          <p>{session?.isGuest
            ? "회원 보관함과 지금 쓰는 게스트 보관함은 따로 열려요."
            : mode === "login" && params.reason === "auth-required"
              ? "요청한 화면을 열려면 먼저 로그인해 주세요."
              : copy[mode].detail}</p>
        </div>

        <div className={styles.actions}>
          {/* On the first screen the way in that needs no sign-up comes first, and it opens a conversation. */}
          {deviceMode && mode === "welcome" && <>
            <GuestEntryButton next={typeof params.next === "string" && params.next ? next : "/vault/cases/start"} returning={false} primary />
            <p className={styles.guestNote}>가입 없이 바로 시작해요. 기록은 이 기기에만 보관돼요.</p>
            <p className={styles.or}><span>계정이 있다면</span></p>
          </>}
          {google && <GoogleSignIn next={next} mode={joining ? "register" : "login"} />}
          {!google && passwordLoginEnabled() && emailForm}
          {deviceMode && mode !== "welcome" && <GuestEntryButton next={next} returning={Boolean(session?.isGuest)} />}
          <p className={styles.switchAccount}>
            {joining ? "이미 계정이 있나요?" : "계정이 없나요?"}
            <Link href={nextLink}>{joining ? "로그인" : "회원가입"}</Link>
          </p>
          {google && passwordLoginEnabled() && (
            <details className={styles.email}>
              <summary>{joining ? "이메일로 가입하기" : "이메일로 로그인"} <ChevronDown size={16} aria-hidden /></summary>
              {emailForm}
            </details>
          )}
        </div>
      </section>

      <footer className={styles.footer}>
        {deviceMode && <span><LockKeyhole size={14} aria-hidden /> 원본 기록은 이 기기에 보관해요.</span>}
        <Link href="/privacy">개인정보 처리방침</Link>
      </footer>
    </main>
  );
}
