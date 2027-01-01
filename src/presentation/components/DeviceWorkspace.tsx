"use client";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type FormEvent,
} from "react";
import {notifyAuthChange} from "./auth-notify";
import {DeleteAccount} from "./DeleteAccount";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  LockKeyhole,
  ShieldCheck,
  Plus,
  Mic,
  MessageCircle,
  FolderOpen,
  Upload,
  Download,
  ArrowRight,
  Send,
  Search,
  Share2,
  Check,
  Cpu,
  Sparkles,
  Copy,
  RefreshCw,
  TriangleAlert,
} from "lucide-react";
import {
  DeviceVault,
  createTransfer,
} from "../../infrastructure/storage/DeviceVault";
import {
  newState,
  newCase,
  fictionalCase,
  validateState,
  answerDoers,
  confirmCandidate,
  knowledgeSources,
  caseScenes,
  isChatRecord,
  isOwnWords,
  turnEvents,
  type DeviceState,
  type DeviceCase,
  type DeviceEvidence,
} from "../../domain/services/DeviceWorkspaceState";
import { confirmedSentences } from "../../domain/services/Sentences";
import { anonymize } from "../../domain/services/PrivateData";
import { LegalReferenceCard } from "./LegalReferenceCard";
import { caseTimeLabel, caseTimeText, consultationRecord, dayOnlyEvent, indexCase, whoAppears, settleDiagrams, type CaseIndex } from "../../domain/services/CaseIndex";
import { CaseIndexInspector } from "./CaseIndexInspector";
import {
  nextDiagram,
  readDiagram,
  storedDiagramSchema,
  type DiagramSnapshot,
} from "../../domain/services/DiagramDocument";
import { mapSheet } from "../../domain/services/DiagramKey";
import { PHONE_PAGE } from "./diagram-camera";
import { mapsLeft, type DiagramDraft } from "./diagram-memory";
import { MapSheet } from "./MapSheet";
import { RelationshipCanvas } from "./RelationshipCanvas";
import { AudioTranscript } from "./AudioTranscript";
import { VoiceRecorder } from "./VoiceRecorder";
import { Button, Card, Input, Textarea, Field } from "./UI";
import { digest, engineStatus, privateStream, type EngineStatus, type Verification } from "../../infrastructure/ai/private-analysis";
import { deviceEngine } from "../../infrastructure/ai/device-engine";
import { readingFor } from "../../infrastructure/ai/device-reading";
import type { CaseBrief } from "../../domain/ai/brief";
import { MOST_OF_TALK } from "../../domain/ai/chat";
import { CaseConversation } from "./CaseConversation";
import { caseKnownNames, eventBacking, eventSixW, eventSupports, pendingAnalysis, readOf, sourceTitle, writerLabel } from "./case-ai";
import { WriterChoice } from "./WriterChoice";
import type { Writer } from "../../domain/services/RelationshipGraph";
import { SixWList } from "./SixWList";
import { TimelineSupports } from "./TimelineSupports";
function download(value: unknown, name: string) {
  const url = URL.createObjectURL(
      new Blob([JSON.stringify(value)], { type: "application/json" }),
    ),
    a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
type Store = {
  userId: string;
  isGuest: boolean;
  vault: DeviceVault;
  state: DeviceState;
  commit: (change: (s: DeviceState) => void) => Promise<void>;
  /** Unsaved edits of the relationship maps, which outlast the page and the lock in the vault itself. */
  readDraft: (caseId: string) => Promise<DiagramDraft | null>;
  keepDraft: (caseId: string, draft: DiagramDraft | null) => void;
  /** Resolves once nothing more is to be written. */
  lock: () => Promise<void>;
  recordingActivity: () => void;
};
const Context = createContext<Store | null>(null);
const useVault = () => {
  const value = useContext(Context);
  if (!value) throw Error("보관함이 잠겨 있습니다.");
  return value;
};
export function DeviceVaultProvider({
  userId,
  isGuest,
  children,
}: {
  userId: string;
  isGuest: boolean;
  children: ReactNode;
}) {
  const [vault, setVault] = useState<DeviceVault | null>(null),
    [state, setState] = useState<DeviceState>(newState),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [clientReady, setClientReady] = useState(false);
  const [existingVault,setExistingVault]=useState<boolean|null>(null);
  useEffect(()=>{let stopped=false;DeviceVault.exists(userId).then(value=>{if(!stopped){setExistingVault(value);setClientReady(true);}}).catch(()=>{if(!stopped)setError('이 브라우저의 기기 보관 기능을 사용할 수 없습니다. 브라우저 설정을 확인해 주세요.');});return()=>{stopped=true;};},[userId]);
  useEffect(() => {
    const auth = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("eumlog-auth-v1");
    const controller = new AbortController();
    function checkOwner(id: string | null) {
      if (id === userId || controller.signal.aborted) return;
      void lock().then(() => { if (id) location.reload(); else location.replace("/login"); });
    }
    if (auth) auth.onmessage = e => checkOwner(e.data.userId);
    // A suspended tab can miss the broadcast during an account switch.
    async function verifyOwner() {
      if (document.hidden) return;
      try {
        const response = await fetch("/api/auth/me", {cache:"no-store", signal:controller.signal});
        if (response.ok) checkOwner((await response.json()).session?.userId ?? null);
      } catch { /* Offline access keeps the encrypted vault's own lock. */ }
    }
    const onRestore = (event: PageTransitionEvent) => { if (event.persisted) void verifyOwner(); };
    document.addEventListener("visibilitychange", verifyOwner);
    window.addEventListener("pageshow", onRestore);
    return () => {
      controller.abort();
      auth?.close();
      document.removeEventListener("visibilitychange", verifyOwner);
      window.removeEventListener("pageshow", onRestore);
    };
  }, [userId]);
  const channel = useRef<BroadcastChannel | null>(null);
  const current = useRef<DeviceVault | null>(null),
    stateRef = useRef(state),
    revision = useRef(0),
    queue = useRef(Promise.resolve()),
    active = useRef(Date.now());
  const drafts = useRef(new Map<string, DiagramDraft | null>()),
    unwritten = useRef(new Set<string>()),
    writing = useRef(Promise.resolve()),
    writeSoon = useRef<ReturnType<typeof setTimeout>>(undefined);
  function writeDrafts(v: DeviceVault): Promise<void> {
    clearTimeout(writeSoon.current);
    const due = [...unwritten.current].map((id) => [id, drafts.current.get(id) ?? null] as const);
    unwritten.current.clear();
    // One after another: an edit that is still being encrypted must not come after the news that it was saved.
    writing.current = writing.current.then(async () => {
      for (const [id, draft] of due) await v.keep("draft:" + id, draft).catch(() => {});
    });
    return writing.current;
  }
  async function readDraft(caseId: string) {
    const v = current.current;
    if (!v) return null;
    if (!drafts.current.has(caseId)) {
      const stored = await v.read<DiagramDraft>("draft:" + caseId).catch(() => null);
      const known = stored && Number.isSafeInteger(stored.revision) && storedDiagramSchema.safeParse(stored.document).success;
      if (known && current.current === v) drafts.current.set(caseId, stored);
    }
    return drafts.current.get(caseId) ?? null;
  }
  function keepDraft(caseId: string, draft: DiagramDraft | null) {
    const v = current.current;
    if (!v || (!draft && !drafts.current.get(caseId))) return;
    drafts.current.set(caseId, draft);
    unwritten.current.add(caseId);
    clearTimeout(writeSoon.current);
    if (!draft) void writeDrafts(v);
    else writeSoon.current = setTimeout(() => void writeDrafts(v), 1000);
  }
  async function lock() {
    const v = current.current;
    current.current = null;
    mapsLeft.clear();
    if (v) {
      for (const [id, draft] of drafts.current) if (draft) unwritten.current.add(id);
      void writeDrafts(v).then(() => v.close());
    }
    drafts.current = new Map();
    setVault(null);
    setState(newState());
    stateRef.current = newState();
    await writing.current;
  }
  useEffect(() => {
    const touch = () => {
        active.current = Date.now();
      },
      timer = setInterval(() => {
        if (current.current && Date.now() - active.current > 10 * 60 * 1000)
          void lock();
      }, 15000);
    // The page may not come back from the background, and closing it does not wait.
    const hide = () => { if (document.hidden && current.current) void writeDrafts(current.current); };
    const leave = (event: BeforeUnloadEvent) => {
      if (!current.current || !unwritten.current.size) return;
      void writeDrafts(current.current);
      event.preventDefault();
    };
    window.addEventListener("pointerdown", touch);
    window.addEventListener("keydown", touch);
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("beforeunload", leave);
    return () => {
      clearInterval(timer);
      window.removeEventListener("pointerdown", touch);
      window.removeEventListener("keydown", touch);
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("beforeunload", leave);
      void lock();
    };
  }, []);
  async function open(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const form = e.currentTarget,
      password = String(new FormData(form).get("password") ?? "");
    try {
      if(existingVault===false&&password!==String(new FormData(form).get('confirmPassword')??''))throw Error('보관함 암호가 일치하지 않습니다.');
      const v = await DeviceVault.open(userId, password),
        record = await v.readVersioned<unknown>("workspace");
      const loaded = record ? settleDiagrams(validateState(record.value)) : newState();
      revision.current = record?.revision ?? 0;
      current.current = v;
      stateRef.current = loaded;
      setState(loaded);
      setVault(v);
      setExistingVault(true);
      active.current = Date.now();
      form.reset();
      void navigator.storage?.persist?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : "보관함을 열지 못했습니다.");
    } finally {
      setBusy(false);
    }
  }
  async function commit(change: (s: DeviceState) => void) {
    const v = current.current;
    if (!v) throw Error("보관함을 다시 열어 주세요.");
    const next = queue.current
      .catch(() => {})
      .then(async () => {
        if (current.current !== v) throw Error("보관함이 잠겼습니다.");
        const copy = structuredClone(stateRef.current);
        change(copy);
        validateState(copy);
        const rev = await v.save("workspace", copy, revision.current);
        revision.current = rev;
        channel.current?.postMessage({ revision: rev });
        if (current.current === v) {
          stateRef.current = copy;
          setState(copy);
        }
      });
    queue.current = next;
    return next;
  }
  useEffect(() => {
    if (!vault || !("BroadcastChannel" in window)) return;
    const updates = new BroadcastChannel("eumlog-revision-" + userId);
    channel.current = updates;
    updates.onmessage = () => {
      const v = current.current;
      if (!v) return;
      void queue.current
        .catch(() => {})
        .then(async () => {
          const record = await v.readVersioned<unknown>("workspace");
          if (
            current.current !== v ||
            !record ||
            record.revision <= revision.current
          )
            return;
          const loaded = settleDiagrams(validateState(record.value));
          revision.current = record.revision;
          stateRef.current = loaded;
          setState(loaded);
        })
        .catch(() =>
          setError("다른 화면의 갱신을 확인하지 못했습니다. 다시 열어 주세요."),
        );
    };
    return () => {
      updates.close();
      channel.current = null;
    };
  }, [vault, userId]);
  if (!vault)
    return (
      <div className="device-unlock">
        <Card>
          <ShieldCheck size={32} />
          <h1>{isGuest ? "게스트 보관함" : "이 기기의 보관함"}</h1>
          <p>{isGuest ? "기록은 이 브라우저에 암호화해 보관해요. 다음에도 게스트로 들어와 같은 암호로 열 수 있어요." : "원본과 실명은 암호화해 이 브라우저에 보관해요."}</p>
          <form onSubmit={open}>
            <Field label={existingVault === false ? "새 보관함 암호" : "보관함 암호"}>
              <Input
                disabled={!clientReady || busy}
                name="password"
                type="password"
                autoComplete="off"
                minLength={10}
                required
                placeholder="10자 이상"
              />
            </Field>
            {existingVault===false&&<Field label="보관함 암호 확인"><Input type="password" name="confirmPassword" required minLength={10} autoComplete="off" disabled={!clientReady||busy}/></Field>}
            <Button disabled={!clientReady || busy}>
              <LockKeyhole size={17} />
              {busy ? "여는 중…" : !clientReady ? "보관함 확인 중…" : existingVault===false?"이 기기에 보관함 만들기":"보관함 열기"}
            </Button>
          </form>
          {error && (
            <p role="alert" className="notice error">
              {error}
            </p>
          )}
          <details>
            <summary>보관 방식과 백업</summary>
            <p>
              처음 입력한 암호로 보관함을 만듭니다. 암호는 서버로 보내지 않으며
              복구할 수 없어요. 브라우저 자료를 지우거나 기기를 잃으면 기록도
              잃을 수 있으니 암호화 백업을 별도로 보관하세요. 다른 기기와 자동
              동기화하지 않습니다.
            </p>
          </details>
          <RestoreVault userId={userId} ready={clientReady} onRestore={() => setExistingVault(true)} />
          <div className="mt-6 flex flex-wrap items-center gap-5">
            {isGuest && <Link className="text-sm text-blue-700" href="/register?next=%2Fvault">회원가입</Link>}
            <SessionExit guest={isGuest} lock={lock}/>
          </div>
        </Card>
      </div>
    );
  return (
    <Context.Provider value={{ userId, isGuest, vault, state, commit, readDraft, keepDraft, lock, recordingActivity: () => {
      if (current.current === vault && !document.hidden) active.current = Date.now();
    } }}>
      <div className="device-status">
        <span>
          <ShieldCheck size={15} />{isGuest ? "게스트 보관함" : "이 기기에 보관 중"}
        </span>
        {isGuest && <Link className="ml-auto text-blue-700" href="/register?next=%2Fvault">회원가입</Link>}
        <button type="button" onClick={() => void lock()}>
          <LockKeyhole size={14} />
          잠그기
        </button>
      </div>
      {children}
    </Context.Provider>
  );
}
function RestoreVault({ userId, ready, onRestore }: { userId: string; ready: boolean; onRestore: () => void }) {
  const [file, setFile] = useState<File | null>(null),
    [status, setStatus] = useState("");
  return (
    <details className="mt-5">
      <summary>백업 복원</summary>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setStatus("복원 중…");
          try {
            if (!file || file.size > 100 * 1024 * 1024)
              throw Error("100MB 이하의 백업을 선택해 주세요.");
            const password = String(
              new FormData(e.currentTarget).get("backupPassword") ?? "",
            );
            await DeviceVault.restore(
              userId,
              JSON.parse(await file.text()),
              password,
            );
            onRestore();
            setStatus("복원했어요. 위에서 백업의 암호로 열어 주세요.");
          } catch (e) {
            setStatus(e instanceof Error ? e.message : "복원 실패");
          }
        }}
      >
        <Input
          disabled={!ready}
          aria-label="암호화 백업 파일"
          type="file"
          accept="application/json,.json"
          required
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
        />
        <Input
          disabled={!ready}
          type="password"
          name="backupPassword"
          aria-label="백업 암호"
          required
          minLength={10}
        />
        <Button disabled={!ready} variant="outline">
          빈 보관함에 복원
        </Button>
      </form>
      <p role="status">{status}</p>
    </details>
  );
}
export function DeviceWorkspace({ path, mobile = false }: { path: string[]; mobile?: boolean }) {
  const store = useVault(),
    { state } = store;
  const router = useRouter();
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  if (path[0] === "settings" || path[0] === "mypage") return <VaultSettings />;
  if (path[0] === "cases" && path[1] === "new")
    return (
      <Card>
        <h1>새 사건</h1>
        <form
          className="device-form"
          onSubmit={async (e) => {
            e.preventDefault();
            setError("");
            try {
              const title = String(
                new FormData(e.currentTarget).get("title") ?? "",
              ).trim();
              if (title.length < 2 || title.length > 120)
                throw Error("2~120자로 입력해 주세요.");
              const c = newCase(title);
              await store.commit((s) => s.cases.unshift(c));
              const conversation = new URLSearchParams(location.search).get("start") === "conversation";
              router.push("/vault/cases/" + c.id + (conversation ? "/conversation" : ""));
            } catch (e) {
              setError(e instanceof Error ? e.message : "저장 실패");
            }
          }}
        >
          <Field label="사건 이름">
            <Input
              name="title"
              required
              minLength={2}
              maxLength={120}
              placeholder="나만 알아보기 쉬운 이름"
            />
          </Field>
          <Button>
            <Plus size={17} />
            만들기
          </Button>
        </form>
        {error && (
          <p role="alert" className="notice error">
            {error}
          </p>
        )}
      </Card>
    );
  if (path[0] === "cases" && path[1]) {
    const c = state.cases.find((c) => c.id === path[1]);
    if (!c)
      return (
        <Card>
          <h1>이 기기에 없는 사건이에요</h1>
          <Link href="/vault/cases">사건 목록</Link>
        </Card>
      );
    if (mobile && !path[2]) return <PhoneCase item={c} />;
    return <DeviceCasePage key={c.id} item={c} tab={path[2] ?? "evidence"} mobile={mobile} />;
  }
  if (path[0] === "life") return <DeviceVoice />;
  if (path[0] === "integrations")
    return (
      <Card>
        <h1>대화 가져오기</h1>
        <p className="muted mt-3">
          내보낸 대화 파일을 기기에서 읽고 익명 처리 후 분석하세요.
        </p>
        <div className="mt-6">
          <Link
            className="primary-link"
            href={
              state.cases[0]
                ? "/vault/cases/" + state.cases[0].id
                : "/vault/cases/new"
            }
          >
            자료 추가로 이동 <ArrowRight size={17} />
          </Link>
        </div>
      </Card>
    );
  if (path[0] === "cases")
    return (
      <>
        <div className="page-heading">
          <div>
            <h1>내 사건</h1>
            <p>{state.cases.length}개 · 이 기기에 보관</p>
          </div>
          <Link href="/vault/cases/new" className="primary-link">
            <Plus size={17} />새 사건
          </Link>
        </div>
        {state.cases.length > 0 && (
          <label className="case-search">
            <Search size={18} aria-hidden="true" />
            <input type="search" value={search} maxLength={200}
              aria-label="이 기기의 사건 검색" placeholder="사건명, 자료, 원문 검색"
              onChange={(event) => setSearch(event.target.value)} />
          </label>
        )}
        <CaseList cases={state.cases} search={search} />
      </>
    );
  if (mobile) return <section className="phone-notebook">
    <p className="phone-date">{new Intl.DateTimeFormat("ko-KR",{month:"long",day:"numeric",weekday:"long"}).format(new Date())}</p>
    <h1>기록 수첩</h1>
    <Link className="phone-record" href={state.cases[0] ? "/vault/cases/"+state.cases[0].id+"/conversation" : "/vault/cases/new?start=conversation"}><MessageCircle/><span>대화로 기록<small>{state.cases[0]?.title ?? "말하면 기록되고, 자료를 연결해요"}</small></span><ArrowRight size={18}/></Link>
    <Link className="phone-record" href="/vault/life"><Mic/><span>오늘 일 기록하기<small>녹음하거나 파일 가져오기</small></span><ArrowRight size={18}/></Link>
    <div className="section-heading"><h2>최근 사건</h2><Link href="/vault/cases">전체 보기</Link></div>
    <CaseList cases={state.cases.slice(0,3)}/><DemoLoader/>
  </section>;
  return (
    <div className="home-page">
      <div className="home-hero">
        <span className="home-date">내 기기 · 나의 기록</span>
        <h1>어떤 기록을 남길까요?</h1>
        <p>
          사건 {state.cases.length} · 보관한 자료{" "}
          {state.cases.reduce((n, c) => n + c.evidence.length, 0)}
        </p>
      </div>
      <div className="home-actions">
        {[
          {
            label: "대화로 기록", hint: state.cases[0]?.title ?? "말하면 기록되고, 자료를 연결해요",
            href: state.cases[0] ? "/vault/cases/"+state.cases[0].id+"/conversation" : "/vault/cases/new?start=conversation",
            Icon: MessageCircle,
          },
          {
            label: "음성 기록",
            hint: "기기에서 녹음 변환",
            href: "/vault/life",
            Icon: Mic,
          },
          {
            label: "자료 추가",
            hint: "원본은 이 기기에",
            href: state.cases[0]
              ? "/vault/cases/" + state.cases[0].id
              : "/vault/cases/new",
            Icon: Upload,
          },
          {
            label: "새 사건",
            hint: "기록을 한곳에",
            href: "/vault/cases/new",
            Icon: Plus,
          },
        ].map((a, i) => (
          <Link
            key={a.label}
            className={"home-action " + (i === 0 ? "blue" : "neutral")}
            href={a.href}
          >
            <span className="home-action-icon">
              <a.Icon size={25} />
            </span>
            <ArrowRight className="home-action-arrow" size={19} />
            <h2>{a.label}</h2>
            <p>{a.hint}</p>
          </Link>
        ))}
      </div>
      <div className="section-heading">
        <h2>최근 사건</h2>
        <Link href="/vault/cases">모두 보기</Link>
      </div>
      <CaseList cases={state.cases.slice(0, 4)} />
      <DemoLoader />
    </div>
  );
}
function PhoneCase({item}:{item:DeviceCase}) {
  const base="/vault/cases/"+item.id;
  return <section className="phone-notebook"><Link className="phone-date" href="/vault/cases">내 사건</Link>
    <h1>{item.title}</h1><p className="device-help">자료 {item.evidence.length} · 확인한 기록 {item.events.length}</p>
    <Link href={base+"/evidence#capture"} className="phone-record"><Mic/><span>자료 기록하기<small>녹음 · 메모 · 파일</small></span><Plus size={20}/></Link>
    <h2>사건 살펴보기</h2><nav className="phone-case-menu" aria-label="사건 살펴보기">
    {([["conversation","대화로 기록","말하면 기록 · 자료 연결"],["review","진술 검토","인물 · 시간 · 사건"],["timeline","타임라인","시간순 기록"],["evidence#relationships","관계 지도","인물과 행위"],["legal-reference","법률 근거","법령 · 판례"],["report","상담 자료","확인한 기록 내보내기"]]).map(([slug,title,hint])=>
      <Link href={base+"/"+slug} key={slug}><span>{title}<small>{hint}</small></span><ArrowRight size={16}/></Link>)}</nav>
  </section>;
}
function CaseList({ cases, search = "" }: { cases: DeviceCase[]; search?: string }) {
  const query = search.trim().normalize("NFC").toLocaleLowerCase("ko-KR");
  const matches = (value: string) => value.normalize("NFC").toLocaleLowerCase("ko-KR").includes(query);
  const visible = query ? cases.filter(c => matches(c.title) ||
    c.evidence.some(e => matches(e.name) || matches(e.text)) ||
    c.events.some(e => matches(e.quote))) : cases;
  if (query && !visible.length) return <p role="status" className="device-help">일치하는 사건이 없어요.</p>;
  return visible.length ? (
    <div className="case-list">
      {visible.map((c) => (
        <Link key={c.id} href={"/vault/cases/" + c.id} className="case-row">
          <span className="case-symbol">
            <FolderOpen size={22} />
          </span>
          <div className="min-w-0">
            <h3>{c.title}</h3>
            <p>
              자료 {c.evidence.length} · 확인한 기록 {c.events.length}
            </p>
          </div>
          <ArrowRight size={18} className="row-arrow" />
        </Link>
      ))}
    </div>
  ) : (
    <Card>
      <p>아직 보관한 사건이 없어요.</p>
      <Link href="/vault/cases/new" className="primary-link mt-5">
        첫 사건 만들기
      </Link>
    </Card>
  );
}
function DeviceVoice() {
  const { state, commit } = useVault(),
    router = useRouter(),
    [error, setError] = useState("");
  return (
    <Card className="voice-journal">
      <div className="flex items-center gap-3">
        <span className="voice-symbol">
          <Mic />
        </span>
        <div>
          <h1>오늘의 음성 기록</h1>
          <p className="muted mt-2">원본을 보내지 않고 기기에서 변환해요.</p>
        </div>
      </div>
      <form
        className="device-form"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            const date = String(new FormData(e.currentTarget).get("date")),
              title = date + " 하루 기록";
            let c = state.cases.find((c) => c.title === title);
            if (!c) {
              c = newCase(title);
              await commit((s) => s.cases.unshift(c!));
            }
            router.push(
              "/vault/cases/" +
                c.id +
                "/evidence?recordingDate=" +
                encodeURIComponent(date),
            );
          } catch (e) {
            setError(e instanceof Error ? e.message : "저장 실패");
          }
        }}
      >
        <Field label="녹음 기준일">
          <Input
            type="date"
            name="date"
            required
            defaultValue={new Date().toLocaleDateString("sv-SE")}
          />
        </Field>
        <Button>
          <Mic size={17} />
          녹음 추가하기
        </Button>
      </form>
      {error && <p role="alert">{error}</p>}
      <p className="device-help">
        첫 사용 시 공개 음성 모델을 내려받습니다. 실제 전사에는 기기의 메모리와
        시간이 필요해요.
      </p>
    </Card>
  );
}
/** The map of a case for the report, as its own screen shows it: with the edits that are not saved yet, and in the places the cards have there. */
function useMapSheet(item: DeviceCase, index: CaseIndex, mobile: boolean, wanted: boolean) {
  const { readDraft } = useVault(), read = useRef(readDraft);
  read.current = readDraft;
  const [kept, setKept] = useState<{ draft: DiagramDraft | null } | null>(null);
  const { id, locked } = item;
  useEffect(() => {
    if (!wanted) return;
    let stopped = false;
    // A closed case is shown as it was saved.
    const left = mapsLeft.get(id), found = locked ? null : left ? left.draft : read.current(id);
    void Promise.resolve(found).then((draft) => { if (!stopped) setKept({ draft }); });
    return () => { stopped = true; };
  }, [id, locked, wanted]);
  return useMemo(() => {
    const sheet = wanted && kept ? mapSheet(index, (kept.draft ?? item.diagram).document, mapsLeft.get(id)?.drawn, mobile ? PHONE_PAGE : undefined) : null;
    return sheet && { sheet, unsaved: !!kept?.draft };
  }, [wanted, kept, index, item.diagram, id, mobile]);
}

function DeviceCasePage({ item, tab, mobile }: { item: DeviceCase; tab: string; mobile: boolean }) {
  const { vault, commit, readDraft, keepDraft, recordingActivity } = useVault(),
    [selected, setSelected] = useState<string | null>(null),
    [urls, setUrls] = useState<Record<string, string>>({}),
    [busy, setBusy] = useState(""),
    [error, setError] = useState(""),
    [terms, setTerms] = useState(""),
    [review, setReview] = useState(""),
    [approved, setApproved] = useState(false),
    [result, setResult] = useState<AnalysisResult | null>(null),
    [share, setShare] = useState(false),
    [question, setQuestion] = useState("이 기록에서 확인되는 내용을 정리해 주세요."),
    [engines, setEngines] = useState<EngineStatus | null>(null),
    [brief, setBrief] = useState<CaseBrief | null>(null),
    [copied, setCopied] = useState(false),
    [draft, setDraft] = useState<{
      id: string;
      original: string;
      value: string;
    } | null>(null),
    [speechModel, setSpeechModel] = useState<"tiny" | "small">("tiny"),
    [memoWriter, setMemoWriter] = useState<Writer>({ me: true });
  const current = useRef(item);
  current.current = item;
  const e = item.evidence.find((e) => e.id === selected) ?? item.evidence[0];
  const linked = useMemo(() => e?.analysis && confirmedSentences(turnEvents(item, e.id), e.analysis.candidates), [item, e]);
  // Only a connected analysis PC is sent any text, and that with its names masked.
  const outside = !!engines && engines.generation !== "builtin", source = e?.text;
  const redacted = useMemo(() => (source !== undefined && outside ? anonymize(source, terms.split(/[\n,]/).filter(Boolean)) : null), [source, outside, terms]);
  const mediaIds = JSON.stringify(item.evidence.filter(f=>!f.type.startsWith("audio/") || f.id===e?.id).map(f=>[f.id,f.fileId ?? f.id]));
  useEffect(() => {
    let stopped = false;
    const created: string[] = [];
    Promise.all(
      (JSON.parse(mediaIds) as [string,string][]).map(async ([id,fileId]) => {
        const url = URL.createObjectURL(await vault.file(fileId));
        if (stopped) { URL.revokeObjectURL(url); return [id,""]; }
        created.push(url);
        return [id, url];
      }),
    )
      .then((rows) => {
        if (!stopped) setUrls(Object.fromEntries(rows));
      })
      .catch(() => {
        if (!stopped)
          setError("일부 원본을 읽지 못했습니다. 백업을 확인해 주세요.");
      });
    return () => {
      stopped = true;
      created.forEach(URL.revokeObjectURL);
    };
  }, [vault, mediaIds]);
  const knownNames = useMemo(() => caseKnownNames(item), [item]);
  useEffect(() => {
    setReview("");
    setApproved(false);
    setResult(null);
  }, [e?.id]);
  // Suggest names to mask whenever the text is new: on selection, and when a file finishes being read.
  useEffect(() => {
    let stopped = false;
    setTerms("");
    if (e?.text && outside)
      deviceEngine()
        .then((engine) => engine.suggestNamesInTurns(e.text))
        .then((names) => { if (!stopped) setTerms(names.join("\n")); })
        .catch(() => { /* Masking suggestions are optional; the user can type them. */ });
    return () => { stopped = true; };
  }, [e?.id, e?.text, outside]);
  useEffect(() => {
    let stopped = false;
    engineStatus().then((value) => { if (!stopped) setEngines(value); }).catch(() => { /* The device engine needs no server. */ });
    return () => { stopped = true; };
  }, []);
  /** Reads a record on this device. Whose words it is says whether what it leaves out is told of the user. */
  const inspected = useCallback(async (file: DeviceEvidence) => {
    const engine = await deviceEngine();
    return engine.inspectInTurns(file.text, { referenceDate: file.date, segments: file.segments, knownNames, ...(await readingFor([file.text])), own: isOwnWords(current.current, file), answers: file.answers, ...(file.writer?.me && !file.writer.name ? {} : file.writer ? { self: file.writer.me ? file.writer.name : null } : {}) });
  }, [knownNames]);
  // Records are analysed on this device as soon as they have text. Each version is tried once.
  const attempted = useRef(new Set<string>());
  useEffect(() => {
    const version = (f: DeviceEvidence) => [f.id, f.date, f.text.length, f.writer?.me, f.writer?.name, JSON.stringify(f.answers ?? [])].join(":");
    const pending = pendingAnalysis(item).filter((f) => !attempted.current.has(version(f)));
    if (!pending.length) return;
    let stopped = false;
    void (async () => {
      try {
        for (const file of pending) {
          if (stopped) return;
          attempted.current.add(version(file));
          const analysis = await inspected(file);
          await commit((s) => {
            const owner = s.cases.find((c) => c.id === item.id);
            const target = owner?.evidence.find((v) => v.id === file.id);
            if (!owner || owner.locked || !target || (target.analysis && !pendingAnalysis({ ...owner, evidence: [target] }).length) || target.text !== file.text || version(target) !== version(file)) return;
            target.analysis = analysis;
          });
        }
      } catch {
        if (!stopped) setError("자료를 자동으로 분석하지 못했어요. 자료 화면에서 다시 분석해 주세요.");
      }
    })();
    return () => { stopped = true; };
  }, [item, inspected, commit]);
  useEffect(() => {
    if (redacted) {
      setReview(redacted.text);
      setApproved(false);
    }
  }, [redacted]);
  const writers = {
    of(id: string) {
      const file = item.evidence.find((v) => v.id === id);
      return file && !isChatRecord(item, file) ? { spoken: file.type.startsWith("audio/"), writer: file.writer } : null;
    },
    tell: (id: string, writer: Writer) => void tellWriter(id, writer),
  };
  const index = useMemo(() => indexCase(item), [item]);
  const reviewedRows = useMemo(()=>new Map(index.rows.filter(r=>r.reviewedId).map(r=>[r.reviewedId!,r])),[index]);
  const graph = index.graph;
  const printed = useMapSheet(item, index, mobile, tab === "report");
  const numberOf = useMemo(() => new Map(printed?.sheet.key.map((row) => [row.reviewedId, row.number])), [printed]);
  useEffect(() => {
    if (tab !== "report") return;
    let stopped = false;
    deviceEngine()
      .then((engine) => {
        if (stopped) return;
        setBrief(
          engine.caseBrief({
            title: item.title,
            people: whoAppears(index),
            events: index.timeline.map((v) => ({
              quote: v.quote,
              datetime: v.datetime,
              approximate: v.approximate,
              location: v.location,
              basis: v.basis,
              source: sourceTitle(item, v.evidenceId),
              textOnly: item.evidence.some((f) => f.id === v.evidenceId && isOwnWords(item, f)),
              supports: eventSupports(item, v).map((link) => ({ name: link.name, label: link.label })),
            })),
            documents: item.evidence
              .filter((f) => f.text)
              .map((f) => ({ id: f.id, name: f.name, text: f.text, date: f.date, analysis: f.analysis })),
          }),
        );
      })
      .catch(() => { /* The confirmed record below does not depend on the brief. */ });
    return () => { stopped = true; };
  }, [tab, item, index]);
  async function accept(evidenceId: string, candidateId: string) {
    try {
      const evidence = current.current.evidence.find(
          (e) => e.id === evidenceId,
        ),
        candidate = evidence?.analysis?.candidates.find(
          (c) => c.id === candidateId,
        );
      if (!candidate) throw Error("원문을 다시 확인해 주세요.");
      await commit((s) =>
        confirmCandidate(
          s.cases.find((c) => c.id === item.id)!,
          evidenceId,
          candidate,
        ),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "저장 실패");
    }
  }
  /** Says whose words a record is. It is read again where that changes who does what it leaves out. */
  async function tellWriter(id: string, writer: Writer) {
    setError("");
    const file = current.current.evidence.find((v) => v.id === id);
    if (!file) return;
    try {
      const told = { ...file, writer }, again = !!file.analysis && (isOwnWords(current.current, told) !== isOwnWords(current.current, file) || (!!file.analysis.talk && (writer.me !== file.writer?.me || writer.name !== file.writer?.name)));
      const analysis = again ? await inspected(told) : file.analysis;
      await commit((s) => {
        const c = s.cases.find((c) => c.id === item.id)!, target = c.evidence.find((v) => v.id === id)!;
        if (c.locked) throw Error("잠긴 사건입니다.");
        if (again && (target.text !== file.text || target.date !== file.date)) throw Error("그사이 원문이나 기준일이 바뀌었어요. 다시 골라 주세요.");
        target.writer = writer;
        if (again) target.analysis = analysis;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "누가 쓴 글인지 저장하지 못했어요.");
    }
  }
  /** Keep whom the user names for harm that a sentence tells of without saying who did it, and read its record again with the answer. */
  async function tellDoers(id: string, quote: string, doers: string[]) {
    setError("");
    const file = current.current.evidence.find((v) => v.id === id);
    if (!file) return;
    try {
      const analysis = await inspected({ ...file, answers: [...(file.answers ?? []).filter((one) => one.quote !== quote), ...(doers.length ? [{ quote, doers }] : [])] });
      await commit((s) => {
        const c = s.cases.find((c) => c.id === item.id)!, target = c.evidence.find((v) => v.id === id)!;
        if (target.text !== file.text || target.date !== file.date) throw Error("그사이 원문이나 기준일이 바뀌었어요. 다시 골라 주세요.");
        answerDoers(c, id, [{ quote, doers }], analysis);
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "누가 그랬는지 저장하지 못했어요.");
    }
  }
  async function add(file: File, { archiveOnly = false, writer }: { archiveOnly?: boolean; writer?: Writer } = {}) {
    if (!archiveOnly) setBusy("원본을 기기에 암호화해 보관하는 중…");
    setError("");
    let originalSaved = false;
    try {
      if (item.locked) throw Error("잠긴 사건입니다.");
      const id = crypto.randomUUID();
      if (file.size > 20 * 1024 * 1024)
        throw Error("파일은 20MB 이하여야 합니다.");
      await vault.putFile(id, file);
      const entry: DeviceEvidence = {
        id,
        name: file.name,
        type: file.type,
        hash: await digest(await file.arrayBuffer()),
        size: file.size,
        text: "",
        date:
          new URLSearchParams(location.search).get("recordingDate") ??
          new Date().toLocaleDateString("sv-SE"),
        createdAt: new Date().toISOString(),
        ...(writer ? { writer } : {}),
      };
      await commit(s => {
        const target = s.cases.find(c => c.id === item.id);
        if (!target || target.locked) throw Error("사건이 잠겼거나 삭제되었어요.");
        target.evidence.push(entry);
      });
      originalSaved = true;
      if (archiveOnly) { recordingActivity(); return true; }
      setSelected(id);
      const { readDeviceFile } = await import(
        "../../infrastructure/ai/browser-media"
      );
      const extracted = await readDeviceFile(file, setBusy, speechModel);
      await commit((s) =>
        Object.assign(
          s.cases
            .find((c) => c.id === item.id)!
            .evidence.find((e) => e.id === id)!,
          extracted,
        ),
      );
      return true;
    } catch (e) {
      const detail = e instanceof Error ? e.message : "파일을 읽지 못했습니다.";
      setError(originalSaved ? "원본은 보관함에 저장했습니다. " + detail : detail);
      return originalSaved;
    } finally {
      if (!archiveOnly) setBusy("");
    }
  }
  /** Run the built-in engine on this device. Nothing leaves it, so no review step is needed. */
  async function onDevice(task: "inspect" | "legal" | "ask") {
    setError("");
    if (!e?.text) return;
    setBusy(task === "inspect" ? "기기에서 다시 분석하는 중…" : task === "legal" ? "기기에서 법률 근거를 찾는 중…" : "기기에서 답을 정리하는 중…");
    try {
      const engine = await deviceEngine();
      if (task === "inspect") {
        const analysis = await inspected(e);
        await commit((s) => {
          const target = s.cases.find((c) => c.id === item.id)!;
          if (target.locked) throw Error("잠긴 사건입니다.");
          const original = target.evidence.find((v) => v.id === e.id)!;
          if (original.text !== e.text || original.date !== e.date)
            throw Error("분석 중 원문이나 기준일이 변경되었습니다. 다시 분석해 주세요.");
          original.analysis = analysis;
        });
      } else if (task === "legal") {
        const corpus = await engine.loadLegalCorpus(), text = engine.mattersOf(e);
        setResult({ kind: "legal", engine: "builtin", value: { ...engine.reviewLegal(text, corpus), relatedReferences: await engine.searchLegal(text.slice(0, 4000)) } });
      } else if (engine.isLegalQuestion(question)) {
        const checked = await engine.legalAnswer(question, e.text);
        setResult({ kind: "answer", engine: "builtin", answer: checked.answer, model: checked.model, quotes: [] });
      } else {
        const reply = engine.answerQuestion(question, [{ id: e.id, name: e.name, text: e.text, date: e.date, analysis: e.analysis }], { referenceDate: e.date });
        setResult({ kind: "answer", engine: "builtin", answer: reply.answer, model: reply.model, quotes: reply.evidenceQuotes.map((q) => q.text) });
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "분석 실패");
    } finally {
      setBusy("");
    }
  }
  /** Ask the server-side engine about the anonymised text the user reviewed and approved. */
  async function askExtended() {
    setError("");
    if (!e || !redacted || !approved) return;
    const asked = anonymize(question, terms.split(/[\n,]/));
    const aliases = new Map([...redacted.mappings, ...asked.mappings].map((m) => [m.token, m.original]));
    const restore = (text: string) => text.replace(/인물Q*[A-Z]\d*/g, (token) => aliases.get(token) ?? token);
    // The question shares the record's aliases only when it was masked with the same list.
    const sameAliases = asked.mappings.every((m) => redacted.mappings.some((r) => r.token === m.token && r.original === m.original));
    setBusy("승인한 익명 자료를 연결 PC 분석기로 보내는 중…");
    setResult({ kind: "answer", engine: "worker", answer: "", model: "작성 중…", quotes: [], streaming: true });
    try {
      const data = (await privateStream("chat", review, sameAliases ? asked.text : question, e.date)) as { answer: string; model: string; engine?: string; engineNote?: string; verification?: Verification; evidenceQuotes?: Array<{ text: string }> };
      setResult({
        kind: "answer",
        engine: data.engine ?? "builtin",
        answer: restore(data.answer),
        model: data.model,
        note: data.engineNote,
        quotes: (data.evidenceQuotes ?? []).map((q) => restore(q.text)),
        verification: data.verification && { ...data.verification, issues: data.verification.issues.map((i) => ({ ...i, text: restore(i.text) })) },
      });
    } catch (e) {
      setResult(null);
      setError(e instanceof Error ? e.message : "분석 실패");
    } finally {
      setBusy("");
    }
  }
  async function transport(url: string, init?: RequestInit) {
    if (url.startsWith("blob:")) return fetch(url);
    try {
      const c = current.current;
      if (!url.endsWith("/diagram"))
        throw Error("허용하지 않는 기기 요청입니다.");
      if (init?.method === "PUT") {
        if (c.locked) throw Error("잠긴 사건입니다.");
        const body = JSON.parse(String(init.body)),
          { data: document } = storedDiagramSchema.safeParse(body.document);
        if (!document) throw Error("관계도의 글자 수·요소 수·위치를 확인해 주세요. 편집은 화면에 남아 있어요.");
        let snapshot: DiagramSnapshot | undefined;
        await commit((s) => {
          const target = s.cases.find((v) => v.id === c.id)!;
          if (target.locked) throw Error("잠긴 사건입니다.");
          if (Object.values(document.nodes).some(n => n.portraitEvidenceId && !target.evidence.some(e => e.id === n.portraitEvidenceId)))
            throw Error("이 사건의 사진만 사용할 수 있습니다.");
          target.diagram = snapshot = nextDiagram(target.diagram, body.revision, document);
        });
        return Response.json(snapshot);
      }
      return Response.json({ ...c.diagram, isLocked: c.locked });
    } catch (e) {
      const { name, code } = e as { name?: string; code?: string };
      return Response.json(
        { error: name === "QuotaExceededError" ? "이 기기의 저장 공간이 부족해요. 공간을 비운 뒤 다시 저장해 주세요. 편집은 화면에 남아 있어요." : (e as Error).message },
        { status: code === "DIAGRAM_CONFLICT" ? 409 : 400 },
      );
    }
  }
  const drafts = { read: () => readDraft(item.id), keep: (draft: DiagramDraft | null) => keepDraft(item.id, draft) };
  const base = "/vault/cases/" + item.id;
  return (
    <div className="device-case">
      <div className="page-heading">
        <div className="min-w-0">
          <h1>{item.title}</h1>
          <p>
            {item.isDemo
              ? "합성 시연 자료 · 실제 사건이 아닙니다"
              : "원본과 분석은 모두 이 기기에서 · 외부 AI 서비스로 보내지 않아요"}
          </p>
          <p className="device-engines" aria-label="사용 중인 AI 엔진">
            <span>
              <Cpu size={13} aria-hidden="true" />
              자체 AI · 기기에서 실행
            </span>
            {engines?.generation === "worker" && (
              <span>
                <Sparkles size={13} aria-hidden="true" />
                연결 PC 분석기 · 연결됨
              </span>
            )}
          </p>
        </div>
        <button
          aria-label="개인정보 토큰 전달"
          className="profile-link"
          onClick={() => setShare(true)}
        >
          <Share2 size={20} />
        </button>
      </div>
      <nav className="case-tabs" aria-label="사건 메뉴">
        {[
          ["evidence", "자료·관계도"],
          ["conversation", "대화로 기록"],
          ["review", "기록 검토"],
          ["timeline", "타임라인"],
          ["legal-reference", "법률 검토"],
          ["report", "정리·내보내기"],
        ].map(([id, label]) => (
          <Link
            key={id}
            href={base + "/" + id}
            aria-current={tab === id ? "page" : undefined}
          >
            {label}
          </Link>
        ))}
      </nav>
      {busy && (
        <p role="status" className="notice">
          {busy}
        </p>
      )}
      {error && (
        <p role="alert" className="notice error">
          {error}
        </p>
      )}
      {tab === "conversation" ? <CaseConversation key={item.id} item={item} vault={vault} commit={commit} /> : tab === "review" ? <CaseIndexInspector index={index} urls={urls} onOpenSource={setSelected}/> : tab === "timeline" ? (
        <DeviceTimeline item={item} timeline={index.timeline} reviewedRows={reviewedRows} />
      ) : tab === "report" ? (
        <>
        {brief && (
          <Card className="device-brief">
            <div className="section-heading !mt-0">
              <h2>
                <Cpu size={18} aria-hidden="true" />
                상담 준비 요약
              </h2>
              <button
                type="button"
                className="device-copy"
                onClick={async () => {
                  const { briefText } = await deviceEngine();
                  await navigator.clipboard.writeText(briefText(brief));
                  setCopied(true);
                  setTimeout(() => setCopied(false), 2000);
                }}
              >
                {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
                {copied ? "복사했어요" : "요약 복사"}
              </button>
            </div>
            <p>{brief.overview}</p>
            {brief.timeline.length > 0 && (
              <ol className="device-brief-timeline">
                {brief.timeline.map((row, i) => (
                  <li key={i}>
                    <strong>{row.when}</strong>
                    <span>{row.quote}</span>
                    {row.note && <small>{row.note}</small>}
                  </li>
                ))}
              </ol>
            )}
            {brief.gaps.length > 0 && (
              <>
                <h3>상담 전에 확인할 것</h3>
                <ul>
                  {brief.gaps.map((gap) => (
                    <li key={gap}>{gap}</li>
                  ))}
                </ul>
              </>
            )}
            {brief.legalChecks.length > 0 && (
              <>
                <h3>법률 검토에서 물어볼 것</h3>
                <ul>
                  {brief.legalChecks.map((check) => (
                    <li key={check.issue + check.question}>
                      <small>{check.issue}</small> {check.question}
                    </li>
                  ))}
                </ul>
              </>
            )}
            <p className="device-help">{brief.notice} 기기에서만 만들었어요.</p>
          </Card>
        )}
        <Card>
          <h2>상담 준비 기록</h2>
          <p className="device-help">확인한 원문 {item.events.length}개 · 장면 {new Set(item.events.map(e=>e.sceneId ?? e.id)).size}개</p>
          <div className="my-6 space-y-4">
            {index.timeline.map((v) => (
              <p key={v.id}>
                {caseTimeText({ ...v, dayOnly: reviewedRows.get(v.id)?.dayOnly })}{" "}
                · {v.quote}
                <small className="block text-slate-600">{eventBacking(item, v)}{v.location ? " · "+v.location : ""} · {v.basis ?? "알게 된 경위 미확인"}{numberOf.has(v.id) ? " · 관계도 " + numberOf.get(v.id) + "번" : ""}</small>
                {!!reviewedRows.get(v.id)?.missing.length && <small className="block text-slate-600">상담에서 확인 · {reviewedRows.get(v.id)!.missing.join(", ")}</small>}
              </p>
            ))}
          </div>
        </Card>
        {printed && <MapSheet sheet={printed.sheet} unsaved={printed.unsaved} scope={item.id} editHref={"/vault/cases/" + item.id + "/evidence#relationships"} mediaUrl={(id) => urls[id]}
          backing={(id) => { const event = item.events.find((e) => e.id === id); return event ? eventBacking(item, event) : null; }} />}
        <div className="device-report-actions">
          <Button
            onClick={() =>
              download(
                {
                  format: "EUMLOG-local-report",
                  title: item.title,
                  events: index.timeline,
                  consultation: consultationRecord(index),
                  notice: "사용자가 확인한 기록. 법적 책임 판정이 아닙니다.",
                },
                "이음로그-확인기록.json",
              )
            }
          >
            <Download size={16} />
            확인 기록 저장
          </Button>
          <Button variant="outline" onClick={() => window.print()}>
            PDF 인쇄
          </Button>
        </div>
        </>
      ) : (
        <>
          {tab !== "legal-reference" && (
            <>
              <div className="device-add" id="capture">
                <VoiceRecorder disabled={!!busy || item.locked} onSave={add} onArchive={(file) => add(file, { archiveOnly: true })}/>
                <label className="file-upload-action">
                  <Upload size={17} />
                  자료 추가
                  <input
                    aria-label="기기에서 자료 선택"
                    type="file"
                    className="sr-only"
                    disabled={!!busy || item.locked}
                    accept=".txt,.csv,.json,.md,.log,.pdf,.docx,.png,.jpg,.jpeg,.webp,.bmp,.m4a,.mp3,.wav,.webm,.aac,.ogg,.opus,.flac,.mp4,.3gp"
                    onChange={(ev) => {
                      const file = ev.target.files?.[0];
                      if (file) void add(file);
                      ev.target.value = "";
                    }}
                  />
                </label>
                <details>
                  <summary>메모 추가</summary>
                  <form
                    className="device-form"
                    onSubmit={async (ev) => {
                      ev.preventDefault();
                      const form = ev.currentTarget,
                        data = new FormData(form),
                        text = String(data.get("text") ?? "").trim();
                      if (text) {
                        if (
                          await add(
                            new File(
                              [text],
                              String(data.get("name") || "메모") + ".txt",
                              { type: "text/plain" },
                            ),
                            { writer: memoWriter },
                          )
                        ) {
                          form.reset();
                          setMemoWriter({ me: true });
                        }
                      }
                    }}
                  >
                    <Field label="자료 이름">
                      <Input name="name" required maxLength={120} />
                    </Field>
                    <Field label="원문">
                      <Textarea name="text" required maxLength={MOST_OF_TALK} />
                    </Field>
                    <WriterChoice live writer={memoWriter} disabled={!!busy || item.locked} onChange={setMemoWriter} />
                    <Button disabled={!!busy || item.locked}>
                      기기에 보관
                    </Button>
                  </form>
                </details>
                <details className="device-model-options">
                  <summary>전사 옵션</summary>
                  <select
                    aria-label="기기 음성 변환 품질"
                    value={speechModel}
                    onChange={(ev) =>
                      setSpeechModel(ev.target.value as "tiny" | "small")
                    }
                  >
                    <option value="tiny">빠른 변환 · 모델 약 50MB</option>
                    <option value="small">정밀 변환 · 모델 약 250MB</option>
                  </select>
                  <p className="device-help">
                    최초 모델·실행 파일 다운로드가 필요해요. 정밀 변환은 기기의
                    메모리와 시간을 더 사용합니다.
                  </p>
                </details>
                <span className="device-help">20MB · 녹음 20분 이내</span>
              </div>
              <div id="relationships"><RelationshipCanvas
                graph={graph}
                mobile={mobile}
                browseFirst={mobile}
                caseId={item.id}
                transport={transport}
                drafts={drafts}
                mediaUrl={(id) => urls[id]}
                legalHref={base + "/legal-reference"}
                onSelect={setSelected}
                onAccept={accept}
                syncError=""
                busy={!!busy}
                imageEvidence={item.evidence
                  .filter((e) => e.type.startsWith("image/"))
                  .map((e) => ({ id: e.id, name: e.name }))}
                materials={item.evidence
                  .filter((e) => !isChatRecord(item, e))
                  .map((e) => ({ id: e.id, name: e.name }))}
                writers={writers}
                onDoers={(id, quote, doers) => void tellDoers(id, quote, doers)}
              /></div>
            </>
          )}
          <div className="device-evidence-grid">
            <aside className="device-files">
              <h2>보관한 자료 {item.evidence.length}</h2>
              {item.evidence.map((v) => (
                <button
                  key={v.id}
                  aria-pressed={v.id === e?.id}
                  onClick={() => setSelected(v.id)}
                >
                  <span>{v.name}</span>
                  <small>
                    {v.analysis
                      ? ["분석 완료", readOf(v.analysis), writerLabel(v.writer, v.type.startsWith("audio/"))].filter(Boolean).join(" · ")
                      : v.text
                        ? "기기에서 분석 중"
                        : "원문 읽기 필요"}
                  </small>
                </button>
              ))}
            </aside>
            {e ? (
              <Card className="device-inspection">
                <div className="section-heading !mt-0">
                  <h2>{e.name}</h2>
                  {urls[e.id] && (
                    <a href={urls[e.id]} download={e.name}>
                      원본
                    </a>
                  )}
                </div>
                {e.type.startsWith("audio/") && urls[e.id] && (
                  <AudioTranscript src={urls[e.id]} segments={e.segments} />
                )}
                {e.type.startsWith("audio/") && (
                  <Button
                    variant="outline"
                    className="my-4"
                    disabled={!!busy || item.locked}
                    onClick={async () => {
                      setBusy("원본 녹음을 기기에서 다시 읽는 중…");
                      try {
                        const blob = await vault.file(e.fileId ?? e.id),
                          { readDeviceFile } = await import(
                            "../../infrastructure/ai/browser-media"
                          );
                        const extracted = await readDeviceFile(
                          new File([blob], e.name, { type: e.type }),
                          setBusy,
                          speechModel,
                        );
                        await commit((s) => {
                          const c = s.cases.find((c) => c.id === item.id)!,
                            target = c.evidence.find((v) => v.id === e.id)!;
                          if (c.locked || target.text !== e.text)
                            throw Error(
                              "원문이 변경되었거나 사건이 잠겼습니다.",
                            );
                          if ((target.versions?.length ?? 0) >= 100)
                            throw Error(
                              "수정 이력이 100개입니다. 새 자료로 추가해 주세요.",
                            );
                          target.versions ??= [];
                          target.versions.push({
                            text: target.text,
                            analysis: target.analysis,
                            createdAt: new Date().toISOString(),
                          });
                          Object.assign(target, extracted);
                          delete target.analysis;
                        });
                      } catch (err) {
                        setError(
                          err instanceof Error ? err.message : "다시 읽기 실패",
                        );
                      } finally {
                        setBusy("");
                      }
                    }}
                  >
                    {e.text ? "선택한 품질로 다시 읽기" : "기기에서 구간 전사"}
                  </Button>
                )}
                {e.type.startsWith("image/") && urls[e.id] && (
                  <img
                    src={urls[e.id]}
                    alt="기기에 보관한 원본"
                    className="device-photo"
                  />
                )}
                {e.text && !isChatRecord(item, e) && (
                  <WriterChoice key={e.id} writer={e.writer} talk={e.analysis?.talk} spoken={e.type.startsWith("audio/")} disabled={!!busy || item.locked} onChange={(writer) => void tellWriter(e.id, writer)} />
                )}
                {e.leftOut && <p className="device-help">{e.leftOut} 원본 파일은 그대로 보관했어요.</p>}
                <details>
                  <summary>원문 확인·수정</summary>
                  <form
                    className="device-form"
                    onSubmit={async (ev) => {
                      ev.preventDefault();
                      // Composed Hangul, as files are read (browser-media.ts).
                      const text = String(
                        new FormData(ev.currentTarget).get("text") ?? "",
                      ).normalize("NFC");
                      try {
                        await commit((s) => {
                          const c = s.cases.find((c) => c.id === item.id)!;
                          if (c.locked) throw Error("잠긴 사건입니다.");
                          const target = c.evidence.find((v) => v.id === e.id)!;
                          if (
                            draft?.id === e.id &&
                            target.text !== draft.original
                          )
                            throw Error(
                              "다른 화면에서 원문을 수정했습니다. 작성한 내용을 별도로 복사한 뒤 다시 확인해 주세요.",
                            );
                          if ((target.versions?.length ?? 0) >= 100)
                            throw Error(
                              "수정 이력이 100개입니다. 새 자료로 추가해 주세요.",
                            );
                          target.versions ??= [];
                          target.versions.push({
                            text: target.text,
                            analysis: target.analysis,
                            createdAt: new Date().toISOString(),
                          });
                          target.text = text;
                          delete target.analysis;
                        });
                      } catch (err) {
                        setError(
                          err instanceof Error ? err.message : "저장 실패",
                        );
                      }
                    }}
                  >
                    <Textarea
                      name="text"
                      value={draft?.id === e.id ? draft.value : e.text}
                      onChange={(ev) =>
                        setDraft({
                          id: e.id,
                          original:
                            draft?.id === e.id ? draft.original : e.text,
                          value: ev.target.value,
                        })
                      }
                      maxLength={MOST_OF_TALK}
                      aria-label="기기에 저장한 원문"
                      required
                    />
                    <Field label="사건 해석 기준일">
                      <Input
                        type="date"
                        value={e.date}
                        onChange={(ev) => {
                          const date = ev.target.value;
                          if (!date) return;
                          setApproved(false);
                          void commit((s) => {
                            const c = s.cases.find((c) => c.id === item.id)!;
                            if (c.locked) throw Error("잠긴 사건입니다.");
                            const target = c.evidence.find(
                              (v) => v.id === e.id,
                            )!;
                            target.versions ??= [];
                            if (target.versions.length >= 100)
                              throw Error(
                                "수정 이력이 100개입니다. 새 자료로 추가해 주세요.",
                              );
                            target.versions.push({
                              text: target.text,
                              analysis: target.analysis,
                              createdAt: new Date().toISOString(),
                            });
                            target.date = date;
                            delete target.analysis;
                          }).catch((err) => setError(String(err)));
                        }}
                      />
                    </Field>
                    <Button variant="outline" disabled={item.locked || !!busy}>
                      수정 원문 저장
                    </Button>
                  </form>
                  <p className="device-help">
                    원본 파일과 해시는 바꾸지 않아요. 수정 후 다시 분석해
                    주세요.
                  </p>
                </details>
                {e.text && (
                  <div className="device-tools">
                    <div className="device-engine-line">
                      <Cpu size={15} aria-hidden="true" />
                      <span>
                        {e.analysis
                          ? `기기에서 분석 완료 · ${readOf(e.analysis)} · 관계 ${e.analysis.relations?.length ?? 0}개`
                          : "기기에서 분석하는 중…"}
                      </span>
                      <button type="button" disabled={!!busy || item.locked} onClick={() => void onDevice("inspect")}>
                        <RefreshCw size={13} aria-hidden="true" />
                        다시 분석
                      </button>
                    </div>
                    {!!e.analysis?.talk?.messages && <p className="device-help">
                      긴 대화라 메시지를 모두 훑고, 겁주거나 욕하는 말과 따지고 인정하는 말을 앞뒤 말과 함께 골랐어요.
                      {e.analysis.talk.more ? ` 비슷한 메시지가 ${e.analysis.talk.more.toLocaleString("ko-KR")}개 더 있어요.` : ""} 고르지 않은 메시지에도 중요한 말이 있을 수 있으니 원문도 확인해 주세요.
                    </p>}
                    <p className="device-help">
                      이 자료는 기기 안에서만 분석해요. 어디에도 전송하지 않습니다.
                    </p>
                    <form
                      className="device-ask"
                      onSubmit={(ev) => {
                        ev.preventDefault();
                        void onDevice("ask");
                      }}
                    >
                      <Field label="이 자료에 물어보기">
                        <Input
                          value={question}
                          onChange={(ev) => {
                            setQuestion(ev.target.value);
                            setApproved(false);
                          }}
                          maxLength={1000}
                          placeholder="누가 누구에게 얼마를 보냈나요?"
                        />
                      </Field>
                      <div className="flex flex-wrap gap-2">
                        <Button disabled={!!busy || !question.trim()}>
                          <Send size={16} />
                          기기에서 답 찾기
                        </Button>
                        <Button type="button" variant="outline" disabled={!!busy} onClick={() => void onDevice("legal")}>
                          법률 근거 찾기
                        </Button>
                      </div>
                      <div className="device-chips">
                        {["지금까지의 일을 시간순으로 정리해 주세요", "누가 누구에게 얼마를 보냈나요?", "상담 전에 더 확인할 부분이 있을까요?"].map((text) => (
                          <button key={text} type="button" disabled={!!busy} onClick={() => setQuestion(text)}>
                            {text}
                          </button>
                        ))}
                      </div>
                    </form>
                    {outside && (
                      <details className="privacy-review">
                        <summary>
                          <Sparkles size={15} aria-hidden="true" />
                          연결 PC 분석기로 답 받기 (선택)
                        </summary>
                        <h3>보내기 전, 가릴 정보 확인</h3>
                        <Field label="이름·주소·민감 내용 · 한 줄에 하나">
                          <Textarea
                            value={terms}
                            onChange={(ev) => setTerms(ev.target.value)}
                            rows={3}
                            placeholder="실명, 학교·회사, 주소, 민감한 표현"
                          />
                        </Field>
                        <Field label="전송할 익명 본문">
                          <Textarea
                            value={review}
                            onChange={(ev) => {
                              setReview(ev.target.value);
                              setApproved(false);
                            }}
                            maxLength={20000}
                          />
                        </Field>
                        <p className="device-help">
                          자동 가리기는 누락될 수 있어요. 신원을 추측할 수 있는
                          내용까지 직접 확인하세요. 원본 파일·가린 정보 목록은
                          전송하지 않습니다.
                        </p>
                        <p className="device-help">
                          전송할 질문: {anonymize(question, terms.split(/[\n,]/)).text} · 기준일 {e.date}
                        </p>
                        <label className="device-consent">
                          <input
                            type="checkbox"
                            checked={approved}
                            onChange={(ev) => setApproved(ev.target.checked)}
                          />
                          <span>
                            위 익명 본문과 질문을 운영자가 연결한 PC 분석기로 보내 답변을 받는 데
                            동의합니다.
                          </span>
                        </label>
                        <div className="flex flex-wrap gap-2">
                          <Button disabled={!approved || !!busy || !question.trim() || review.length > 20000} onClick={() => void askExtended()}>
                            <Sparkles size={16} />
                            PC 분석기에 질문하기
                          </Button>
                        </div>
                      </details>
                    )}
                  </div>
                )}
                {e.analysis && (
                  <div className="device-candidates">
                    <h3>타임라인에 연결</h3>
                    <p className="device-help">
                      원문과 시점을 확인한 문장만 선택하세요.
                    </p>
                    {e.analysis.candidates.map((c) => (
                      <div key={c.id} className="device-candidate">
                        <p>{c.quote}</p>
                        <small>
                          {c.datetime ? caseTimeText({ datetime: c.datetime, approximate: c.isApproximateTime }) : "시점 확인 필요"}
                        </small>
                        <Button
                          variant="outline"
                          disabled={item.locked || linked?.has(c.id)}
                          onClick={() => void accept(e.id, c.id)}
                        >
                          <Check size={15} />
                          {linked?.has(c.id) ? "연결됨" : "확인·연결"}
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
                {result !== null && (
                  <div className="device-answer" aria-live="polite">
                    <h3>
                      {result.engine === "builtin" ? <Cpu size={16} aria-hidden="true" /> : <Sparkles size={16} aria-hidden="true" />}
                      {result.kind === "legal" ? "법률 확인 목록" : result.engine === "builtin" ? "기기에서 찾은 답" : "PC 분석기 초안"}
                    </h3>
                    {result.kind === "answer" ? (
                      <>
                        <p>
                          {result.answer || "…"}
                          {result.streaming && <span className="device-caret" aria-hidden="true" />}
                        </p>
                        {result.verification &&
                          (result.verification.grounded ? (
                            <p className="device-verified">
                              <ShieldCheck size={14} aria-hidden="true" />
                              원문 대조 완료 · 확인한 표현 {result.verification.checked}개
                            </p>
                          ) : (
                            <details className="device-unverified">
                              <summary>
                                <TriangleAlert size={14} aria-hidden="true" />
                                원문에서 찾지 못한 표현 {result.verification.issues.length}개
                              </summary>
                              <ul>
                                {result.verification.issues.map((issue, i) => (
                                  <li key={i}>{issue.text}</li>
                                ))}
                              </ul>
                            </details>
                          ))}
                        {result.note && <p className="device-help">{result.note}</p>}
                        {result.quotes.length > 0 && (
                          <details>
                            <summary>근거 문장 {result.quotes.length}개</summary>
                            {result.quotes.map((quote, i) => (
                              <blockquote key={i}>{quote}</blockquote>
                            ))}
                          </details>
                        )}
                        {!result.streaming && <p className="device-help">{result.model}</p>}
                      </>
                    ) : (
                      <LegalResult value={result.value} />
                    )}
                    <p className="device-help">
                      원문과 공식 출처를 대조하세요. 법적 책임을 확정하지
                      않습니다.
                    </p>
                  </div>
                )}
                <details className="mt-5">
                  <summary>파일 무결성</summary>
                  <p className="break-all text-xs mt-3">SHA-256 · {e.hash}</p>
                </details>
              </Card>
            ) : (
              <Card>
                <p>자료를 추가하면 익명 처리와 분석을 시작할 수 있어요.</p>
              </Card>
            )}
          </div>
        </>
      )}
      {share && <TokenTransfer item={item} onClose={() => setShare(false)} />}
    </div>
  );
}
/** A timeline record's sentence laid out by 육하원칙, with how it was stated when the analysis says so. */
function TimelineSixW({ item, event }: { item: DeviceCase; event: DeviceCase["events"][number] }) {
  const { six, tag } = eventSixW(item, event);
  return (
    <>
      {tag && <p className="device-timeline-title">진술 형태 · {tag}</p>}
      <SixWList six={six} confirmed={{ when: six.when || !event.datetime ? "" : caseTimeLabel(event.datetime, dayOnlyEvent(event)), where: event.location }} />
    </>
  );
}

function DeviceTimeline({ item, timeline, reviewedRows }: { item: DeviceCase; timeline: CaseIndex["timeline"]; reviewedRows: Map<string,CaseIndex["rows"][number]> }) {
  const { commit } = useVault(),
    [error, setError] = useState(""),
    [bareOnly, setBareOnly] = useState(false);
  const scenes = caseScenes(item);
  // A record rests on words alone when it is the user's own telling and no file is linked to it.
  const bare = (ev: CaseIndex["timeline"][number]) =>
    !ev.supports?.length && item.evidence.some((f) => f.id === ev.evidenceId && isOwnWords(item, f));
  const bareCount = timeline.filter(bare).length;
  const shown = bareOnly ? timeline.filter(bare) : timeline;
  return (
    <div className="device-timeline">
      {!item.events.length && (
        <Card>
          <p>아직 타임라인에 기록이 없어요. 대화에서 있었던 일을 글 기록으로 남기거나, 자료에서 원문을 확인해 연결해 주세요.</p>
          <Link className="device-timeline-start" href={`/vault/cases/${item.id}/conversation`}><MessageCircle size={16} aria-hidden="true" />대화로 기록 시작하기</Link>
        </Card>
      )}
      {item.events.length > 0 && (
        <div className="device-timeline-bar">
          <p>기록 <b>{timeline.length}</b>개 · 근거 자료 연결 <b>{timeline.filter((ev) => ev.supports?.length).length}</b>개 · 글 기록만 <b>{bareCount}</b>개</p>
          {bareCount > 0 && (
            <button type="button" aria-pressed={bareOnly} onClick={() => setBareOnly(!bareOnly)}>
              {bareOnly ? "전체 보기" : "근거 자료 없는 기록만 보기"}
            </button>
          )}
        </div>
      )}
      {shown.map((ev) => (
        <Card key={ev.id}>
          <p className="device-date">
            {caseTimeText({ ...ev, dayOnly: reviewedRows.get(ev.id)?.dayOnly })}
            {ev.location ? " · " + ev.location : ""}
            {ev.basis ? " · " + ev.basis : ""}
          </p>
          <h2>{ev.quote}</h2>
          <TimelineSixW item={item} event={ev} />
          <TimelineSupports item={item} event={ev} commit={commit} />
          <details>
            <summary>장면과 진술 정보 확인</summary>
            <form
              className="device-form"
              onSubmit={async (e) => {
                e.preventDefault();
                const data = new FormData(e.currentTarget),
                  date = String(data.get("datetime") ?? "");
                try {
                  if (date && !Number.isFinite(Date.parse(date)))
                    throw Error("시점을 확인해 주세요.");
                  await commit((s) => {
                    const c = s.cases.find((c) => c.id === item.id)!;
                    if (c.locked) throw Error("잠긴 사건입니다.");
                    const target = c.events.find((v) => v.id === ev.id)!;
                    target.datetime = date
                      ? new Date(date).toISOString()
                      : null;
                    target.approximate = data.get("approximate") === "on";
                    target.basis = knowledgeSources.find(b=>b===data.get("basis"));
                    const scene = String(data.get("scene") ?? "");
                    if (scene===ev.id || caseScenes(c).has(scene)) target.sceneId = scene;
                    target.location =
                      String(data.get("location") ?? "") || null;
                  });
                } catch (err) {
                  setError(err instanceof Error ? err.message : "저장 실패");
                }
              }}
            >
              <Field label="사건 시점">
                <Input
                  type="datetime-local"
                  name="datetime"
                  defaultValue={
                    ev.datetime
                      ? new Date(
                          new Date(ev.datetime).getTime() -
                            new Date().getTimezoneOffset() * 60000,
                        )
                          .toISOString()
                          .slice(0, 16)
                      : ""
                  }
                />
              </Field>
              <label>
                <input
                  type="checkbox"
                  name="approximate"
                  defaultChecked={ev.approximate}
                />{" "}
                대략적인 시점
              </label>
              <Field label="장소">
                <Input name="location" defaultValue={ev.location ?? ""} />
              </Field>
              <Field label="어떻게 알게 되었나요?">
                <select name="basis" defaultValue={ev.basis ?? ""}><option value="">미확인</option>{knowledgeSources.map(b=><option key={b}>{b}</option>)}</select>
              </Field>
              <Field label="어느 장면의 기록인가요?">
                <select name="scene" defaultValue={ev.sceneId ?? ev.id}>
                  {ev.sceneId && !scenes.has(ev.id) && <option value={ev.id}>이 기록을 별도 장면으로</option>}
                  {[...scenes].map(([id,label],i)=><option key={id} value={id}>{i+1}. {label.slice(0,45)}</option>)}
                </select>
              </Field>
              <Button disabled={item.locked}>기기에 저장</Button>
            </form>
          </details>
        </Card>
      ))}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
function TokenTransfer({
  item,
  onClose,
}: {
  item: DeviceCase;
  onClose: () => void;
}) {
  const [selected, setSelected] = useState<string[]>([]),
    [consent, setConsent] = useState(false),
    [token, setToken] = useState(""),
    [error, setError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      onCancel={onClose}
      className="device-modal"
      aria-labelledby="share-title"
    >
      <Card>
        <div className="section-heading !mt-0">
          <h2 id="share-title">토큰으로 선택 전달</h2>
          <button onClick={onClose} aria-label="전달 창 닫기">
            닫기
          </button>
        </div>
        <p className="device-help">
          선택한 원문만 암호화 파일로 만들어요. 파일과 토큰은 따로 전달하세요.
          서버에는 올리지 않습니다.
        </p>
        {item.evidence.map((e) => (
          <label className="device-consent" key={e.id}>
            <input
              type="checkbox"
              checked={selected.includes(e.id)}
              onChange={(ev) => {
                setSelected((old) =>
                  ev.target.checked
                    ? [...old, e.id]
                    : old.filter((v) => v !== e.id),
                );
                setConsent(false);
              }}
            />
            <span>{e.name} · 원문 텍스트</span>
          </label>
        ))}
        <label className="device-consent">
          <input
            type="checkbox"
            checked={consent}
            onChange={(e) => setConsent(e.target.checked)}
          />
          <span>
            선택한 원문에 포함된 개인정보를 이 토큰의 소지자에게 전달하는 데
            동의합니다.
          </span>
        </label>
        <Button
          disabled={!consent || !selected.length}
          onClick={async () => {
            try {
              const payload = {
                format: "eumlog-selected-v1",
                createdAt: new Date().toISOString(),
                records: item.evidence
                  .filter((e) => selected.includes(e.id))
                  .map((e) => ({ name: e.name, text: e.text })),
              };
              const transfer = await createTransfer(payload);
              setToken(transfer.token);
              download(transfer.file, "이음로그-선택전달.json");
            } catch (e) {
              setError(e instanceof Error ? e.message : "전달 파일 생성 실패");
            }
          }}
        >
          <Share2 size={16} />
          토큰·전달 파일 만들기
        </Button>
        {token && (
          <div className="mt-5">
            <Field label="별도로 전달할 토큰">
              <Input readOnly value={token} />
            </Field>
            <p className="device-help">
              토큰을 가진 사람은 파일을 열 수 있어요. 이미 받은 파일의 회수·열람
              횟수 제한은 지원하지 않습니다.
            </p>
            <Link href="/receive" target="_blank">
              받은 파일 열기 ↗
            </Link>
          </div>
        )}
        {error && <p role="alert">{error}</p>}
      </Card>
    </dialog>
  );
}
function SessionExit({guest, lock}: {guest:boolean; lock:()=>Promise<void>}) {
  const [busy,setBusy] = useState(false), [error,setError] = useState("");
  async function leave() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/auth/logout", {method:"POST",headers:{accept:"application/json"}});
      if (!response.ok || !(await response.json()).ok) throw Error();
      await lock();
      notifyAuthChange(null);
      location.replace("/login");
    } catch {
      setError("로그아웃하지 못했어요. 다시 시도해 주세요.");
      setBusy(false);
    }
  }
  return <div><Button variant="outline" disabled={busy} onClick={leave}>{busy ? "나가는 중…" : guest ? "게스트 나가기" : "로그아웃"}</Button>
    {error && <p role="alert" className="notice error">{error}</p>}</div>;
}
function VaultSettings() {
  const { vault, lock, commit, state, isGuest } = useVault(),
    [status, setStatus] = useState("");
  return (
    <div className="space-y-5">
      <div className="page-heading">
        <h1>보관 및 개인정보</h1>
      </div>
      <Card>
        <h2>이 기기에만 보관</h2>
        <p className="device-help">
          원본·실명 대응표·분석 결과·관계도·타임라인은 암호화한 브라우저
          보관함에 저장합니다. 승인한 익명 본문은 분석 중 서버·연결 분석기의
          메모리에서 처리되며 앱 저장소에 기록하지 않습니다. 계정용 가명
          식별자와 로그인 운영 기록은 별도입니다.
        </p>
        <div className="flex flex-wrap gap-3 mt-6">
          <Button
            onClick={async () => {
              try {
                download(await vault.backup(), "이음로그-암호화백업.json");
                setStatus(
                  "암호화 백업을 저장했어요. 암호를 별도로 보관하세요.",
                );
              } catch {
                setStatus(
                  "백업하지 못했습니다. 기기 저장 상태를 확인해 주세요.",
                );
              }
            }}
          >
            <Download size={17} />
            암호화 백업
          </Button>
          <Button variant="outline" onClick={() => void lock()}>
            지금 잠그기
          </Button>
        </div>
        <p className="device-help">
          10분간 사용하지 않으면 잠겨요. 자동 잠금은 백그라운드 탭의 타이머
          지연이 있을 수 있습니다. 브라우저 자료를 지우기 전에 백업하세요.
        </p>
      </Card>
      <Card>
        <h2>사건 잠금</h2>
        {state.cases.map((c) => (
          <label key={c.id} className="device-consent">
            <input
              type="checkbox"
              checked={c.locked}
              onChange={(e) => {
                const checked = e.target.checked;
                void commit((s) => {
                  s.cases.find((v) => v.id === c.id)!.locked = checked;
                }).catch((err) => setStatus(String(err)));
              }}
            />
            {c.title}
          </label>
        ))}
      </Card>
      {!isGuest && <LegacyMigration />}
      <Card>
        <h2>{isGuest ? "게스트로 사용 중" : "Google 계정"}</h2>
        <Link
          href={isGuest ? "/register?next=%2Fvault" : "/link-google"}
          className="mt-4 inline-flex text-sm text-blue-700"
        >
          {isGuest ? "Google로 회원가입" : "Google 계정 연결"}
        </Link>
        <p className="device-help">
          {isGuest
            ? "회원 보관함은 별도로 열려요. 게스트 기록을 옮기려면 암호화 백업을 받은 뒤 새 회원 보관함을 만들기 전에 ‘백업 복원’을 선택하세요."
            : "기존 이메일 계정에 같은 이메일의 Google 계정을 연결할 수 있어요."}
        </p>
        <SessionExit guest={isGuest} lock={lock}/>
      </Card>
      {!isGuest && <Card><h2>계정 관리</h2><DeleteAccount localMode/></Card>}
      {status && (
        <p role="status" className="notice">
          {status}
        </p>
      )}
    </div>
  );
}
function LegacyMigration() {
  return (
    <Card>
      <h2>이전 서버 자료</h2>
      <p className="device-help">
        이전 버전에 보관한 자료는 자동 삭제하지 않습니다. 기기로 가져오고
        원본·분석·타임라인을 확인한 뒤 서버에서 삭제해야 합니다. 새 자료의 서버
        저장은 차단했습니다.
      </p>
      <LegacyImport />
    </Card>
  );
}
function LegacyImport() {
  const { vault, commit, state } = useVault(),
    [status, setStatus] = useState(""),
    [receipt, setReceipt] = useState(""),
    [confirmed, setConfirmed] = useState(false),
    [busy, setBusy] = useState(false);
  async function migrate() {
    setBusy(true);
    setReceipt("");
    setConfirmed(false);
    setStatus("기존 자료를 기기에 가져오는 중…");
    try {
      const r = await fetch("/api/private/migrate"),
        manifest = await r.json();
      if (!r.ok) throw Error(manifest.error);
      const prefix = "legacy:" + manifest.digest + ":",
        contents = new Map<string, Blob>();
      for (const entry of manifest.files) {
        const response = await fetch(
          "/api/private/migrate?file=" + encodeURIComponent(entry.key),
        );
        if (!response.ok)
          throw Error(
            "이전 원본을 읽지 못했습니다. 서버 사본은 삭제하지 않습니다.",
          );
        const bytes = await response.arrayBuffer();
        if ((await digest(bytes)) !== entry.sha256)
          throw Error("원본 확인에 실패했습니다. 다시 가져와 주세요.");
        const blob = new Blob([bytes]);
        await vault.putFile(prefix + entry.key, blob);
        if (
          (await digest(
            await (await vault.file(prefix + entry.key)).arrayBuffer(),
          )) !== entry.sha256
        )
          throw Error("기기 저장 확인에 실패했습니다.");
        contents.set(entry.key, blob);
      }
      const data = manifest.data;
      const cases: DeviceCase[] = [];
      for (const old of data.cases) {
        const c = newCase(old.title);
        c.id = old.id;
        c.description = old.description ?? "";
        c.createdAt = old.createdAt;
        c.locked = old.isLocked;
        for (const f of data.evidences.filter(
          (e: { caseId: string }) => e.caseId === c.id,
        )) {
          const key = f.fileUrl?.startsWith("local://")
            ? f.fileUrl.slice(8)
            : null;
          if (!key) continue;
          const blob = contents.get(key);
          if (!blob)
            throw Error(
              "이전 원본이 누락되었습니다. 서버 자료는 삭제하지 않습니다.",
            );
          if (
            f.fileHash &&
            (await digest(await blob.arrayBuffer())) !== f.fileHash
          )
            throw Error("원본 해시가 다릅니다.");
          const analysisBlob = contents.get(f.id + ".analysis"),
            a = analysisBlob ? JSON.parse(await analysisBlob.text()) : {};
          c.evidence.push({
            id: f.id,
            fileId: prefix + key,
            name: f.name,
            type: f.type || "application/octet-stream",
            hash: await digest(await blob.arrayBuffer()),
            size: blob.size,
            text: a.analysis?.text ?? a.extraction?.text ?? "",
            analysis: a.analysis ?? undefined,
            segments: a.extraction?.segments,
            date: a.referenceDate ?? String(f.createdAt).slice(0, 10),
            createdAt: f.createdAt,
          });
        }
        c.events = data.events
          .filter((e: { caseId: string }) => e.caseId === c.id)
          .map(
            (v: {
              id: string;
              rawStatement: string;
              datetime: string | null;
              isApproximateTime: boolean;
              actor: string | null;
              location: string | null;
              evidenceIds: string[];
              createdAt: string;
            }) => ({
              id: v.id,
              evidenceId: v.evidenceIds[0] ?? "",
              candidateId: "legacy:" + v.id,
              quote: v.rawStatement,
              datetime: v.datetime ?? null,
              approximate: v.isApproximateTime,
              actor: v.actor ?? null,
              location: v.location ?? null,
              createdAt: v.createdAt,
            }),
          );
        const diagram = contents.get(c.id + ".diagram");
        if (diagram) {
          c.diagram = readDiagram(JSON.parse(await diagram.text()));
        }
        cases.push(c);
      }
      const archiveKey = "legacy-archive:" + manifest.digest;
      if (!(await vault.read(archiveKey)))
        await vault.save(archiveKey, manifest, 0);
      if (
        JSON.stringify(await vault.read(archiveKey)) !==
        JSON.stringify(manifest)
      )
        throw Error("이전 기록 보관 확인에 실패했습니다.");
      await commit((s) => {
        for (const c of cases)
          if (!s.cases.some((v) => v.id === c.id)) s.cases.push(c);
      });
      setReceipt(manifest.digest);
      setStatus(
        cases.length +
          "개 사건과 이전 기록을 암호화 보관했습니다. 암호화 백업을 저장하고 자료를 직접 확인해 주세요.",
      );
    } catch (e) {
      setStatus(e instanceof Error ? e.message : "가져오기 실패");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="mt-5 space-y-4">
      <Button variant="outline" disabled={busy} onClick={() => void migrate()}>
        이전 자료를 기기로 가져오기
      </Button>
      {status && (
        <p role="status" className="device-help">
          {status}
        </p>
      )}
      {receipt && (
        <>
          <Button
            variant="outline"
            onClick={async () =>
              download(
                await vault.backup(),
                "이음로그-이전자료포함-암호화백업.json",
              )
            }
          >
            <Download size={16} />
            이전 자료 포함 백업
          </Button>
          <label className="device-consent">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
            />
            <span>
              백업을 보관했고 원본·이전 기록을 확인했습니다. 서버 사본을 영구
              삭제하겠습니다.
            </span>
          </label>
          <Button
            variant="danger"
            disabled={!confirmed || busy}
            onClick={async () => {
              setBusy(true);
              try {
                const r = await fetch("/api/private/migrate", {
                    method: "DELETE",
                    headers: { "content-type": "application/json" },
                    body: JSON.stringify({
                      confirm: "DELETE_SERVER_COPY",
                      digest: receipt,
                    }),
                  }),
                  d = await r.json();
                if (!r.ok) throw Error(d.error);
                setReceipt("");
                setStatus(
                  "이전 서버 사본을 삭제했습니다. 로그인 계정과 이 기기의 자료는 유지됩니다.",
                );
              } catch (e) {
                setStatus(e instanceof Error ? e.message : "삭제 실패");
              } finally {
                setBusy(false);
              }
            }}
          >
            확인한 서버 사본 영구 삭제
          </Button>
        </>
      )}
    </div>
  );
}

function DemoLoader() {
  const { vault, state, commit } = useVault(),
    router = useRouter(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  return (
    <div className="device-demo">
      <div>
        <h2>처음이라면, 가상 사건부터</h2>
        <p>계약·송금·약속과 서로 다른 진술을 따라가 보세요.</p>
      </div>
      <Button
        variant="outline"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError("");
          try {
            const response = await fetch("/demo/scenario.json"),
              demo = await response.json();
            if (
              !response.ok ||
              demo.format !== "eumlog-fictional-demo-v1" ||
              !Array.isArray(demo.files)
            )
              throw Error("시연 자료를 읽지 못했습니다.");
            if (!state.cases.some((c) => c.id === demo.caseId)) {
              const c = fictionalCase(demo);
              for (const file of demo.files) {
                if ((await digest(file.text)) !== file.sha256)
                  throw Error("시연 원문을 확인하지 못했습니다.");
                await vault.putFile(
                  file.id,
                  new Blob([file.text], { type: "text/plain" }),
                );
              }
              await commit((s) => {
                if (!s.cases.some((v) => v.id === c.id)) s.cases.push(c);
              });
            }
            router.push("/vault/cases/" + demo.caseId);
          } catch (e) {
            setError(
              e instanceof Error
                ? e.message
                : "시연 자료를 불러오지 못했습니다.",
            );
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? "준비하는 중…" : "시연 자료 불러오기"}
        <ArrowRight size={16} />
      </Button>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

type AnalysisResult =
  | { kind: "legal"; engine: string; value: LegalResponse }
  | {
      kind: "answer";
      engine: string;
      answer: string;
      model: string;
      quotes: string[];
      note?: string;
      streaming?: boolean;
      verification?: Verification;
    };
type LegalResponse = {
  issues?: Array<{
    title: string;
    note: string;
    checks: Array<{
      label: string;
      status: string;
      quote: string | null;
      question: string;
    }>;
  }>;
  relatedReferences?: Array<{
    title: string;
    citation: string;
    sourceUrl: string;
    content: string;
  }>;
};
function LegalResult({ value }: { value: LegalResponse }) {
  return (
    <div className="space-y-5">
      {value.issues?.length ? (
        value.issues.map((issue) => (
          <section key={issue.title}>
            <h4 className="font-semibold">{issue.title}</h4>
            <ul className="mt-3 space-y-3">
              {issue.checks.map((c) => (
                <li key={c.label}>
                  <span className="text-xs text-slate-500">
                    {c.status === "mentioned" ? "원문에 언급" : "추가 확인"} ·{" "}
                    {c.label}
                  </span>
                  <p className="text-sm">{c.quote ?? c.question}</p>
                </li>
              ))}
            </ul>
            <p className="device-help">{issue.note}</p>
          </section>
        ))
      ) : (
        <p>
          확인 목록으로 분류하기 어려운 내용입니다. 관련 원문을 직접 대조해
          주세요.
        </p>
      )}
      <details>
        <summary>
          관련 공식 원문 {value.relatedReferences?.length ?? 0}개
        </summary>
        <div className="mt-4 space-y-3">
          {value.relatedReferences?.map((r) => (
            <LegalReferenceCard
              key={r.sourceUrl + r.citation}
              title={r.title}
              citation={r.citation}
              description="의미·형태소로 찾은 참고 원문이며 적용 가능성 판정이 아닙니다."
              content={r.content.slice(0, 250)}
              sourceUrl={r.sourceUrl}
            />
          ))}
        </div>
      </details>
    </div>
  );
}
