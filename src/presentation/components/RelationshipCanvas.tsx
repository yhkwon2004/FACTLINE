"use client";
import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type TouchEvent as ReactTouchEvent } from "react";
import { flushSync } from "react-dom";
import { CircleUserRound, Focus, Grid2X2, Group, Hand, Link2, List, Maximize2, Minimize2, MousePointer2, Network, Redo2, Save, Sparkles, StickyNote, Trash2, Undo2, UserRound, X, ZoomIn, ZoomOut } from "lucide-react";
import { particle } from "../../domain/ai/hangul";
import { adoptDiagram } from "../../domain/services/DiagramAdopt";
import { arrangements } from "../../domain/services/DiagramChoice";
import { canonical, carryLines, diagramSchema, emptyDiagram, loosened, rememberingGone, shifted, type DiagramDocument, type DiagramEdgePatch, type DiagramNodePatch, type DiagramRelation, type DiagramRole, type DiagramSnapshot } from "../../domain/services/DiagramDocument";
import { drawioFile, plainXml, READING_NOTE } from "../../domain/services/DiagramDrawio";
import { drawioNotice, mergeDrawio } from "../../domain/services/DiagramDrawioMerge";
import { arrangeDiagram, composeBoard, proposeLayouts, type BoardEdge, type BoardNode, type Point } from "../../domain/services/DiagramLayout";
import { factsOf, hiddenStatements, legendOf } from "../../domain/services/DiagramLegend";
import { placeNewCards } from "../../domain/services/DiagramPlace";
import { meCentredDocument, placeAround, placeBeside, roleInfo, type CardSide } from "../../domain/services/DiagramRoles";
import { bent, boardRoutes, captionBox, cardBox, drawingBounds, gripsOf, routesFrom, type Grip, type Rect, type Route } from "../../domain/services/DiagramRouting";
import { textWidth, wrapDiagramText } from "../../domain/services/DiagramText";
import { aligned, evenly, frameUnder, freeSpot, moveIntoFrame, settleInFrames } from "../../domain/services/DiagramTidy";
import { shownDiagram, type Drawn } from "../../domain/services/DiagramView";
import type { RelationshipMap, Writer } from "../../domain/services/RelationshipGraph";
import { frameAround, isSourceFrame } from "../../domain/services/StructureLayout";
import { brought, EDGES, fitted, held, isClear, leastScale, PHONE_PAGE, pushed, sees, zoomed, type Camera, type Edges, type Size } from "./diagram-camera";
import { mapsLeft, type DiagramDraft, type DiagramHistory } from "./diagram-memory";
import { MapCard, MapFrame } from "./DiagramDrawing";
import { TitleField, TypingContext, type Typing } from "./DiagramFields";
import { anonymous, DiagramFileMenu, DiagramLegend, embedPhotos, holdWidths, legendMarkup, lineWidth, pictureOf, pngOf, saveFile, squarePhoto } from "./DiagramFiles";
import { Arrowheads, CaptionBox, LineGrips, LinkHandles, LinkPreview, RouteLine } from "./DiagramLines";
import { CardFields, FrameFields, LineFields, PartsList, ReadingPanel, SeveralFields, Starter, type Desk, type Selection } from "./DiagramPanels";
import { WhoDidIt } from "./WhoDidIt";
import { Button } from "./UI";

type Tool = "select" | "hand" | "person" | "note" | "connect" | "group";
/** What the app says after an edit, and the button that goes with it. */
type Notice = { text: string; act?: "undo" | "read" };
/** What lies under a pointer. */
type Hit = { node?: string; label?: string; /** Whether it is on one statement of the caption. */ row?: boolean; edge?: string; grip?: number; side?: CardSide; group?: string; resize?: string };
type Gesture = {
  mode: "node" | "label" | "bend" | "link" | "group" | "resize" | "pan" | "marquee" | "frame" | "pinch";
  /** Where it began, on the paper and on the screen. */
  start: Point; screen: Point;
  before: DiagramDocument; camera: Camera; selection: Selection; touch: boolean;
  id?: string; /** The part of a line that is dragged. */ grip?: Grip; /** The handle a new line is drawn from. */ side?: CardSide; distance?: number; moved?: boolean;
  /** What is chosen, or made, if the pointer comes up where it went down. */
  hit?: Hit; make?: "person" | "note";
  /** Shift, Ctrl or Cmd was held: what is pressed or drawn round joins what is chosen, or leaves it. */
  adds?: boolean;
};
const TITLE = "사건 관계도", FRAME_NAME = "관계 묶음", FAR = 19000;
/** What changes the map while it is dragged. */
const CHANGING: ReadonlySet<Gesture["mode"]> = new Set(["node", "label", "bend", "group", "resize"]);
const clone = (document: DiagramDocument) => structuredClone(document);
/** What went wrong in the app's own words. What a browser says of it is in English and tells the user nothing. */
const reasonOf = (error: unknown, otherwise: string) => (error instanceof Error && /[가-힣]/.test(error.message) ? error.message : otherwise);
const snap = (value: number) => Math.round(value / 20) * 20;
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const far = (value: number) => clamp(value, -FAR, FAR);
const toolItems: Array<{ id: Tool; label: string; Icon: typeof Hand; key: string }> = [
  { id: "select", label: "선택", Icon: MousePointer2, key: "V" }, { id: "hand", label: "화면 이동", Icon: Hand, key: "H" }, { id: "person", label: "인물 추가", Icon: UserRound, key: "P" },
  { id: "note", label: "설명 카드", Icon: StickyNote, key: "T" }, { id: "connect", label: "연결선", Icon: Link2, key: "C" }, { id: "group", label: "묶음 영역", Icon: Group, key: "G" },
];
const LAYOUTS = ["나 중심", "구조도", "인물 중심", "세 칸 구성", "균등 격자", "원형 연결", "두 줄 구성", "세로 흐름"];
/** A photo for a card. A tall picture is cut a little above the middle, where a face usually is. */
const portraitFrom = (file: File) => squarePhoto(file, [[160, 0.86], [160, 0.7], [128, 0.7], [96, 0.6]], 0.3);
/** The room a card about to be made at `at` needs. */
const spot = (at: Point): Rect => ({ left: at.x - 112, right: at.x + 112, top: at.y - 92, bottom: at.y + 84 });
/** The letter of a key, whichever script the keyboard is set to. */
const letterOf = ({ key, code }: { key: string; code: string }) => (/^[a-z]$/i.test(key) ? key.toLowerCase() : /^Key[A-Z]$/.test(code) ? code[3].toLowerCase() : "");
/** Whether a press adds to what is chosen. */
const isAdding = (event: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }) => event.shiftKey || event.ctrlKey || event.metaKey;
/** The smallest box round several. */
const around = (boxes: Rect[]): Rect | null => boxes.length ? { left: Math.min(...boxes.map((box) => box.left)), right: Math.max(...boxes.map((box) => box.right)), top: Math.min(...boxes.map((box) => box.top)), bottom: Math.max(...boxes.map((box) => box.bottom)) } : null;
const hitOf = (target: Element | null): Hit => {
  const read = (name: string) => target?.closest("[data-" + name + "]")?.getAttribute("data-" + name) ?? undefined, grip = read("grip");
  return { node: read("node"), label: read("label"), row: !target?.closest("rect[data-label]"), edge: read("edge"), grip: grip === undefined ? undefined : Number(grip), side: read("link") as CardSide | undefined, group: read("group"), resize: read("resize") };
};
/** The part of a selection that is on the map for now. A card that has become one with another is that one. */
function thereOf(chosen: Selection, board: { nodes: BoardNode[]; edges: BoardEdge[] }, document: DiagramDocument, graph: RelationshipMap): Selection {
  if (!chosen) return null;
  const here = new Set((chosen.kind === "node" ? board.nodes : chosen.kind === "edge" ? board.edges : document.groups).map((one) => one.id));
  if (chosen.ids.every((id) => here.has(id))) return chosen;
  const now = chosen.ids.map((id) => (here.has(id) || chosen.kind !== "node" ? id : graph.nodes.find((node) => node.aliases?.includes(id))?.id ?? id)), ids = [...new Set(now)].filter((id) => here.has(id));
  return ids.length ? { ...chosen, ids } : null;
}

type Props = {
  graph: RelationshipMap; caseId: string;
  onSelect: (id: string) => void; onAccept: (evidenceId: string, candidateId: string) => void;
  syncError: string; busy: boolean;
  transport?: (url: string, init?: RequestInit) => Promise<Response>;
  /** Where an edit that is not saved outlasts the page. */
  drafts?: { read: () => Promise<DiagramDraft | null>; keep: (draft: DiagramDraft | null) => void };
  mediaUrl?: (id: string) => string | undefined; legalHref?: string; browseFirst?: boolean; mobile?: boolean;
  imageEvidence?: Array<{ id: string; name: string }>;
  /** Stored files that can be put on the map as evidence cards. */
  materials?: Array<{ id: string; name: string }>;
  /** Records whose writer the user can name, and what is known of each. */
  writers?: { of: (evidenceId: string) => { spoken: boolean; writer?: Writer } | null; tell: (evidenceId: string, writer: Writer) => void };
  /** Keeps whom the user names for harm that a sentence of a record tells of without saying who did it; no one takes it back. */
  onDoers?: (evidenceId: string, quote: string, doers: string[]) => void;
};
export function RelationshipCanvas({ graph, caseId, onSelect, onAccept, syncError, busy, imageEvidence = [], materials = [], writers, onDoers, transport, drafts, mediaUrl, legalHref, browseFirst = false, mobile = false }: Props) {
  const [stored, setStored] = useState<DiagramDocument>(emptyDiagram), [revision, setRevision] = useState(0), [saved, setSaved] = useState(""), [loaded, setLoaded] = useState(false), [readOnly, setReadOnly] = useState(false);
  const [saving, setSaving] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState<Notice | null>(null), [remote, setRemote] = useState(false), [historyTick, setHistoryTick] = useState(0);
  const [tool, setTool] = useState<Tool>("select"), [chosen, setSelection] = useState<Selection>(null), [connectFrom, setConnectFrom] = useState<string | null>(null), [browsing, setBrowsing] = useState(browseFirst);
  const [camera, setCamera] = useState<Camera>({ x: 0, y: 0, scale: 1 }), [size, setSize] = useState<Size>({ width: 800, height: 620 }), [fullscreen, setFullscreen] = useState(false), [listing, setListing] = useState(false), [grid, setGrid] = useState(true);
  const [marquee, setMarquee] = useState<{ a: Point; b: Point } | null>(null), [link, setLink] = useState<{ from: string; to: Point; over: string | null } | null>(null), [guides, setGuides] = useState<{ x?: number; y?: number }>({});
  /** Something is being dragged: the lines are drawn in one quick round then and settle when it is let go. */
  const [dragging, setDragging] = useState(false);
  /** The space bar is held down: the pointer moves the paper. */
  const [spaced, setSpaced] = useState(false);
  const page = mobile ? PHONE_PAGE : undefined;

  // What was set under an earlier id of a person or a statement goes by today's.
  const adopted = useMemo(() => adoptDiagram(graph, stored), [graph, stored]);
  // Only an edit makes the drawing the app starts with part of the document.
  const drawnRef = useRef<Drawn | null>(mapsLeft.get(caseId)?.drawn ?? null);
  const { document, drawn } = useMemo(() => shownDiagram(graph, adopted, drawnRef.current, page), [adopted, graph, page]);
  useEffect(() => { drawnRef.current = drawn; }, [drawn]);
  const board = useMemo(() => composeBoard(graph, document), [graph, document]);
  const linesFrom = useMemo(() => routesFrom(board.nodes, board.edges, document), [board, document]);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `linesFrom` says everything the lines go by.
  const routes = useMemo(() => boardRoutes(board.nodes, board.edges, document, dragging ? 1 : 3), [linesFrom, dragging]);
  const routeOf = useMemo(() => new Map(routes.flatMap((route) => route.edges.map((edge) => [edge.id, route] as const))), [routes]);
  const bounds = useMemo(() => drawingBounds(board.nodes, document.groups, routes), [board, document, routes]);
  const selection = useMemo(() => thereOf(chosen, board, document, graph), [chosen, board, document, graph]);

  const stage = useRef<HTMLDivElement>(null), svg = useRef<SVGSVGElement>(null), world = useRef<SVGGElement>(null), bar = useRef<HTMLDivElement>(null);
  const editor = useRef<HTMLElement>(null), panel = useRef<HTMLElement>(null), heading = useRef<HTMLHeadingElement>(null), note = useRef<HTMLDivElement>(null);
  const storeRef = useRef(stored), docRef = useRef(document), graphRef = useRef(graph), savedRef = useRef(saved), revisionRef = useRef(revision), cameraRef = useRef(camera), loadedRef = useRef(false), saveRef = useRef(false);
  storeRef.current = stored; docRef.current = document; graphRef.current = graph; savedRef.current = saved; revisionRef.current = revision; cameraRef.current = camera;
  const history = useRef<DiagramHistory>({ past: [], future: [] });
  /** What is being changed little by little, until when more of it is the same step to undo, and what the map was before: as it is drawn and as it is stored. */
  const running = useRef<{ name: string; until: number; from: string; stored: DiagramDocument } | null>(null);
  const gesture = useRef<Gesture | null>(null), gestureStart = useRef(stored), gestureBoard = useRef(board), gestureRoutes = useRef(routeOf), pointers = useRef(new Map<number, Point>()), lastTap = useRef<(Point & { at: number }) | null>(null);
  const transportRef = useRef(transport), draftsRef = useRef(drafts);
  transportRef.current = transport; draftsRef.current = drafts;
  const request = (url: string, init?: RequestInit) => (transportRef.current ? transportRef.current(url, init) : fetch(url, init));
  const sourceUrl = (id: string) => (mediaUrl ? mediaUrl(id) : "/api/cases/" + caseId + "/evidence/" + id + "?preview=1");

  const dirty = loaded && JSON.stringify(stored) !== saved, editable = loaded && !readOnly && !browsing;
  const only = selection?.ids.length === 1 ? selection : null;
  const selectedNode = only?.kind === "node" ? board.nodes.find((node) => node.id === only.ids[0]) ?? null : null;
  const selectedEdge = selection?.kind === "edge" ? board.edges.find((edge) => edge.id === selection.ids[0]) ?? null : null;
  const selectedGroup = selection?.kind === "group" ? document.groups.find((group) => group.id === selection.ids[0]) ?? null : null;
  const displayedEdge = selectedEdge ?? (browsing && !selection ? board.edges.find((edge) => edge.kind === "payment") ?? board.edges[0] ?? null : null);
  const meNode = board.nodes.find((node) => node.role === "me");
  const nodeNames = useMemo(() => new Map(board.nodes.map((node) => [node.id, node.label])), [board]);
  const actionIds = useMemo(() => new Set(graph.nodes.filter((node) => node.kind === "action").map((node) => node.id)), [graph]);
  const legend = useMemo(() => legendOf(board.nodes, routes, document), [board, routes, document]);
  const whoMay = useMemo(() => [...new Set(graph.nodes.filter((node) => node.kind !== "action" && node.writes === undefined).map((node) => node.label))], [graph]);
  const offMap = graph.offMap ?? [], told = board.edges.filter((edge) => !edge.manual).length;
  const shownText = told < graph.totalRelations ? "진술 " + graph.totalRelations + "개 중 " + told + "개 표시" : "카드 " + board.nodes.length + "장 · 연결 " + board.edges.length + "개";
  const hiddenCards = graph.nodes.filter((node) => document.nodes[node.id]?.hidden).length, hiddenTold = hiddenStatements(graph, board.edges);
  const inSight = board.nodes.filter((node) => sees(camera, cardBox(node), size)).length;
  /** Who did it to whom. A statement can be the destination itself when no recipient was named. */
  function participants(edge: BoardEdge) {
    const from = nodeNames.get(edge.source) ?? "", to = nodeNames.get(edge.target) ?? "";
    return actionIds.has(edge.target) && to === edge.label ? from : from + (edge.directed ? " → " : " — ") + to;
  }
  const edgeTitle = (edge: BoardEdge) => participants(edge) + (edge.label ? " · " + edge.label : "");

  // ---- The document and its history

  function raw(next: DiagramDocument) { docRef.current = next; storeRef.current = next; setStored(next); }
  function remember(previous: DiagramDocument) {
    history.current = { past: [...history.current.past.slice(-39), clone(previous)], future: [] };
    running.current = null;
    setNotice(null);
    setHistoryTick((tick) => tick + 1);
  }
  /** Makes `next` the map. What is changed under the same name of a `run`, letters that are typed or a card that is nudged, is one step to undo. */
  function apply(next: DiagramDocument, run?: string) {
    const now = canonical(docRef.current);
    if (!editable || canonical(next) === now) return;
    const going = run && running.current?.name === run && Date.now() < running.current.until ? running.current : null, stored = storeRef.current;
    setError("");
    if (going && canonical(next) === going.from) {
      // Typed and taken back again is no step.
      history.current.past.pop();
      running.current = null;
      raw(going.stored);
    } else {
      if (!going) remember(stored);
      running.current = run ? { ...(going ?? { from: now, stored }), name: run, until: run.startsWith("nudge") ? Date.now() + 1000 : Infinity } : null;
      raw(rememberingGone(docRef.current, next));
    }
    setHistoryTick((tick) => tick + 1);
  }
  /** Where the cards were before a step was taken back or made again. */
  const beforeStep = useRef<BoardNode[] | null>(null);
  function travel(from: "past" | "future") {
    if (!editable) return;
    const to = history.current[from].pop();
    if (!to) return;
    history.current[from === "past" ? "future" : "past"].push(clone(storeRef.current));
    running.current = null;
    beforeStep.current = board.nodes;
    raw(adoptDiagram(graph, to));
    setNotice(null);
    setConnectFrom(null);
    setHistoryTick((tick) => tick + 1);
  }
  const undo = () => travel("past"), redo = () => travel("future");
  // A step can move cards that are out of sight: the map goes to them.
  useEffect(() => {
    const was = beforeStep.current;
    if (!was) return;
    beforeStep.current = null;
    const before = new Map(was.map((node) => [node.id, node])), moved = board.nodes.filter((node) => { const old = before.get(node.id); return !old || old.x !== node.x || old.y !== node.y; });
    if (moved.every((node) => sees(cameraRef.current, cardBox(node), size))) return;
    if (moved.length === 1) bring(cardBox(moved[0])); else fit();
  }, [board]);

  /** What is typed and not yet in the map. */
  const pending = useRef(new Set<() => void>());
  const flush = () => { for (const write of [...pending.current]) write(); };
  function settle(json: string) { savedRef.current = json; setSaved(json); }
  /** How many times a map came in from the store. */
  const installs = useRef(0);
  function install(snapshot: DiagramSnapshot, keepUndo = false) {
    installs.current++;
    if (keepUndo) remember(storeRef.current); else history.current = { past: [], future: [] };
    const own = adoptDiagram(graphRef.current, snapshot.document);
    raw(own);
    revisionRef.current = snapshot.revision; setRevision(snapshot.revision);
    settle(JSON.stringify(own));
    loadedRef.current = true; setLoaded(true); setRemote(false); setHistoryTick((tick) => tick + 1);
  }
  /** The first map from the store, and on it what was left unsaved when this screen was last on the page. */
  function begin(snapshot: DiagramSnapshot, kept: DiagramDraft | null) {
    const left = mapsLeft.get(caseId), draft = left?.draft ?? kept;
    install(snapshot);
    if (!draft) { if (left?.revision === snapshot.revision) history.current = left.history; return; }
    const own = adoptDiagram(graphRef.current, draft.document);
    if (JSON.stringify(own) === savedRef.current) return;
    if (left) history.current = left.history;
    else { remember(storeRef.current); setNotice({ text: "저장하지 않은 편집을 되살렸어요. 저장하지 않으려면 실행 취소를 누르세요.", act: "undo" }); }
    raw(own); setBrowsing(false);
    // Another screen has saved the map since: the next look at the store asks which of the two is to stay.
    revisionRef.current = draft.revision; setRevision(draft.revision); setRemote(draft.revision < snapshot.revision);
  }
  const draft = useMemo(() => (dirty ? { revision, document: stored } : null), [dirty, revision, stored]);
  useEffect(() => { if (loaded && !readOnly) draftsRef.current?.keep(draft); }, [loaded, readOnly, draft]);
  useEffect(() => { if (loaded) mapsLeft.set(caseId, { revision, history: history.current, draft: readOnly ? null : draft, drawn }); }, [caseId, loaded, readOnly, draft, revision, drawn]);
  // The way back takes the page away before a pause has taken over what was typed last.
  useEffect(() => () => {
    const typed = storeRef.current, left = mapsLeft.get(caseId);
    flush();
    if (!left) return;
    // What was dragged last got its step to undo after the map had been handed over.
    left.history = history.current;
    if (storeRef.current === typed) return;
    left.draft = { revision: revisionRef.current, document: storeRef.current };
    draftsRef.current?.keep(left.draft);
  }, [caseId]);
  // A record that came in can give a card another id. That alone is no edit to save.
  useEffect(() => {
    const before = storeRef.current;
    if (!loadedRef.current || adopted === before) return;
    raw(adopted);
    if (JSON.stringify(before) === savedRef.current) settle(JSON.stringify(adopted));
  }, [adopted]);
  useEffect(() => {
    let stopped = false, said = "", timer: ReturnType<typeof setTimeout>;
    const controller = new AbortController();
    async function poll() {
      try {
        if (globalThis.document.hidden && loadedRef.current) return;
        const response = await request("/api/cases/" + caseId + "/diagram", { signal: controller.signal, cache: "no-store" }), found = await response.json();
        if (!response.ok) throw Error(found.error || "관계도를 불러오지 못했어요.");
        const kept = loadedRef.current || found.isLocked ? null : await draftsRef.current?.read() ?? null;
        if (stopped) return;
        // What went wrong the last time is over.
        const old = said;
        said = "";
        if (old) setError((error) => (error === old ? "" : error));
        setReadOnly(found.isLocked);
        if (saveRef.current || gesture.current) return;
        if (!loadedRef.current) begin(found, kept);
        else if (found.revision > revisionRef.current) {
          const mine = JSON.stringify(storeRef.current);
          // The same edit saved on another screen is no edit of this one any more.
          if (mine === savedRef.current || mine === JSON.stringify(adoptDiagram(graphRef.current, found.document))) install(found); else setRemote(true);
        }
      } catch (error) {
        if (!stopped) { said = reasonOf(error, "저장된 관계도를 확인하지 못했어요. 잠시 뒤 다시 확인해요."); setError(said); }
      } finally { if (!stopped) timer = setTimeout(poll, 5000); }
    }
    void poll();
    return () => { stopped = true; controller.abort(); clearTimeout(timer); };
  }, [caseId]);
  // Where an edit does not outlast the page, closing it asks first.
  useEffect(() => {
    if (!dirty || drafts) return;
    const unload = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", unload);
    return () => window.removeEventListener("beforeunload", unload);
  }, [dirty, !drafts]);
  /** Whether there was something to save and it is saved now. */
  async function save(): Promise<boolean> {
    flush();
    if (!editable || saveRef.current || JSON.stringify(storeRef.current) === savedRef.current) return false;
    setSaving(true); saveRef.current = true; setError(""); setNotice(null);
    const from = storeRef.current, submitted = clone(docRef.current);
    try {
      const response = await request("/api/cases/" + caseId + "/diagram", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ revision: revisionRef.current, document: submitted }) }), answer = await response.json();
      if (response.status === 409) { setRemote(true); return false; }
      if (!response.ok) throw Error(answer.error);
      revisionRef.current = answer.revision; setRevision(answer.revision); settle(JSON.stringify(submitted));
      // Cards that a new record brought were saved where they stand; without another edit since, that is the map.
      if (storeRef.current === from) raw(submitted);
      setNotice({ text: "관계도를 저장했어요." }); setRemote(false);
      return true;
    } catch (error) {
      setError(reasonOf(error, "저장하지 못했어요. 편집은 화면에 남아 있어요."));
      return false;
    } finally { setSaving(false); saveRef.current = false; }
  }
  async function reload() {
    try {
      const response = await request("/api/cases/" + caseId + "/diagram", { cache: "no-store" }), found = await response.json();
      if (!response.ok) throw Error(found.error);
      install(found, true); setReadOnly(found.isLocked); setError("");
      setNotice({ text: "저장된 버전을 불러왔어요. 이전 편집은 실행 취소로 다시 꺼낼 수 있어요.", act: "undo" });
    } catch (error) { setError(reasonOf(error, "저장된 관계도를 불러오지 못했어요.")); }
  }

  // ---- What the window shows

  /** The view that the map was last fitted to the window with, and whether the user asked for all of it. */
  const lastFit = useRef<{ camera: Camera; all: boolean } | null>(null);
  const look = (next: Camera) => { cameraRef.current = next; setCamera(next); };
  /** The window as it is now: a render can be behind it. */
  const windowSize = (): Size => ({ width: stage.current?.clientWidth || size.width, height: stage.current?.clientHeight || size.height });
  /** Where the zoom buttons stand in the window, without the words that one of them has for as long as cards are out of sight. */
  function buttonsAt(): Rect[] {
    const at = stage.current?.getBoundingClientRect(), buttons = bar.current?.getBoundingClientRect(), wide = bar.current?.querySelector<HTMLElement>(".diagram-overview"), plain = wide?.previousElementSibling as HTMLElement | null | undefined;
    return at && buttons ? [{ left: buttons.left - at.left, right: buttons.right - at.left - (wide && plain ? wide.offsetWidth - plain.offsetWidth : 0), top: buttons.top - at.top, bottom: buttons.bottom - at.top }] : [];
  }
  function fit(box = bounds, nodes = board.nodes, lines = routes, buttons = buttonsAt()) {
    look(fitted(box, windowSize(), [...nodes.map((node) => cardBox(node)), ...lines.filter((route) => route.caption.width).map(captionBox)], buttons));
    lastFit.current = { camera: cameraRef.current, all: false };
  }
  function showAll() { fit(); lastFit.current!.all = true; }
  const phoneEdgeId = mobile && browsing ? displayedEdge?.id : undefined;
  /** What a window starts with: all of the map, or on a phone the line that is read there, unless all of it is hardly smaller. */
  function show() {
    const edge = phoneEdgeId && board.edges.find((one) => one.id === phoneEdgeId), route = edge && routeOf.get(edge.id), room = windowSize();
    const ends = edge ? board.nodes.filter((node) => node.id === edge.source || node.id === edge.target) : [], box = route && drawingBounds(ends, [], [route]);
    if (!box || fitted(bounds, room).scale >= fitted(box, room).scale * 0.8) { fit(); return; }
    // The button that then says how much is out of sight is not there yet.
    fit(box, ends, [route], [...buttonsAt(), { left: room.width - 185, right: room.width - 10, top: room.height - 50, bottom: room.height - 10 }]);
  }
  /** What of the window is taken: the screen ends there, or a notice or the panel lies over it. */
  function taken(): Edges & { over: boolean } {
    const edge = { top: 0, right: 0, bottom: 0, left: 0, over: false }, at = stage.current?.getBoundingClientRect(), sheet = panel.current?.getBoundingClientRect(), said = note.current?.firstElementChild?.getBoundingClientRect();
    if (!at) return edge;
    edge.top = Math.max(0, -at.top, said ? said.bottom - at.top : 0);
    edge.bottom = Math.max(0, at.bottom - innerHeight);
    edge.over = !!sheet?.width && sheet.top < at.bottom && sheet.bottom > at.top && sheet.left < at.right - 1 && sheet.right > at.left + 1;
    if (edge.over && sheet!.width > at.width * 0.7) edge.bottom = Math.max(edge.bottom, at.bottom - sheet!.top);
    else if (edge.over) edge.right = at.right - sheet!.left;
    return edge;
  }
  /** Moves the map just far enough to show something, if it cannot be seen as it is. */
  function bring(box: Rect) {
    const room = windowSize(), edge = taken();
    if (isClear(cameraRef.current, box, room, edge, buttonsAt())) return;
    look(brought(cameraRef.current, box, room, { top: edge.top + EDGES.top, right: edge.right + EDGES.right, bottom: Math.max(edge.bottom + 14, EDGES.bottom), left: EDGES.left }));
  }
  /** Where the map was before the panel came up over it, and where it was moved to for that. */
  const lifted = useRef<{ from: Camera; to: Camera } | null>(null);
  /** Whether what was chosen last comes from a list, so that it can be out of sight. */
  const fromList = useRef(false);
  function choose(picked: Selection) { fromList.current = true; setListing(false); setSelection(picked); }
  const placeOf = (picked: NonNullable<Selection>) => around(picked.kind === "node" ? board.nodes.filter((node) => picked.ids.includes(node.id)).map((node) => cardBox(node))
    : picked.kind === "edge" ? [captionBox(routeOf.get(picked.ids[0])!)]
    : document.groups.filter((group) => picked.ids.includes(group.id)).map((group) => ({ left: group.x, right: group.x + group.width, top: group.y, bottom: group.y + group.height })));
  const recorded = useMemo(() => graph.nodes.map((node) => node.id).join("\n"), [graph]);
  /** What the view was last set for. */
  const viewed = useRef<{ room: Size; browsing: boolean; selection: Selection; line?: string; drawn: Drawn; recorded: string; installs: number } | null>(null);
  // Whoever has not moved the map goes on seeing all of it, in a window of another size and with a new record too; whoever has keeps the place.
  // What is chosen in a list is shown. On a phone the panel also comes up over the lower part of the map, and what was chosen moves out from under it.
  useEffect(() => {
    // Nothing moves under a pointer that is down. When it comes up, this runs again.
    if (!loaded || gesture.current || !(board.nodes.length || document.groups.length)) return;
    const was = viewed.current, now = { room: windowSize(), browsing, selection, line: phoneEdgeId, drawn, recorded, installs: installs.current }, asked = fromList.current;
    viewed.current = now;
    fromList.current = false;
    const lift = lifted.current?.to === cameraRef.current ? lifted.current : null, rest = lift?.from ?? cameraRef.current, picked = was?.selection !== selection;
    const wider = was ? now.room.width - was.room.width : 0, higher = was ? now.room.height - was.room.height : 0;
    const another = !was || was.browsing !== browsing, reads = !!phoneEdgeId && was?.line !== phoneEdgeId, news = !!was && (was.drawn !== drawn || was.recorded !== recorded || was.installs !== now.installs);
    let set = true;
    if (another || (rest === lastFit.current?.camera && (wider || higher || reads || news))) { if (lastFit.current?.all && !another && !reads) showAll(); else show(); }
    else if (wider) look({ ...rest, x: rest.x + wider / 2, y: rest.y + higher / 2 });
    else set = false;
    if (!selection) {
      if (lift && !set) look(rest);
      lifted.current = null;
      return;
    }
    const box = (picked || set) && placeOf(selection);
    if (!box) return;
    const from = set ? cameraRef.current : rest, lost = !sees(cameraRef.current, box, now.room);
    if (browsing) { if ((picked && asked) || lost) bring(box); return; }
    const { over } = taken();
    if (!asked && !over && !(set && lost)) return;
    const at = stage.current!.getBoundingClientRect();
    if (picked && Math.min(at.bottom, innerHeight) - Math.max(at.top, 0) < 200) stage.current!.scrollIntoView({ block: "nearest" });
    bring(box);
    lifted.current = over && !asked ? { from, to: cameraRef.current } : null;
  });
  useEffect(() => {
    if (!stage.current) return;
    const observer = new ResizeObserver(([entry]) => setSize({ width: entry.contentRect.width, height: entry.contentRect.height }));
    observer.observe(stage.current);
    return () => observer.disconnect();
  }, []);
  const zoom = (factor: number, anchor: Point = { x: size.width / 2, y: size.height / 2 }) => look(zoomed(cameraRef.current, factor, anchor, leastScale(bounds, size)));
  function turnWheel(event: WheelEvent) {
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? size.height : 1, dx = event.deltaX * unit, dy = event.deltaY * unit;
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();
      const at = stage.current!.getBoundingClientRect();
      zoom(Math.exp(-clamp(dy, -40, 40) * 0.006), { x: event.clientX - at.left, y: event.clientY - at.top });
      return;
    }
    // Someone who reads the page goes on past the map, and what can no longer be stopped moves the page already.
    if ((browsing && !fullscreen) || !event.cancelable) return;
    const next = event.shiftKey && !dx ? pushed(cameraRef.current, -dy, 0, bounds, size) : pushed(cameraRef.current, -dx, -dy, bounds, size);
    if (next) look(next);
    if (next || fullscreen) event.preventDefault();
  }
  const wheelRef = useRef(turnWheel);
  wheelRef.current = turnWheel;
  useEffect(() => {
    const element = stage.current, turn = (event: WheelEvent) => wheelRef.current(event);
    element?.addEventListener("wheel", turn, { passive: false });
    return () => element?.removeEventListener("wheel", turn);
  }, []);
  /** Where the page stood when the map was laid over it. Without the map in it, it is shorter and stands elsewhere. */
  const pageAt = useRef(0);
  function enlarge(on: boolean) {
    if (on) pageAt.current = globalThis.scrollY;
    setFullscreen(on);
  }
  // Over the whole screen, the page behind neither moves nor is reached.
  useEffect(() => {
    if (!fullscreen) return;
    const page = globalThis.document, parts = [page.documentElement, page.body], was = parts.map((part) => part.style.overflow), behind: HTMLElement[] = [];
    for (const part of parts) part.style.overflow = "hidden";
    for (let own: HTMLElement | null = editor.current; own && own !== page.body; own = own.parentElement)
      for (const other of Array.from(own.parentElement?.children ?? [])) if (other !== own && other instanceof HTMLElement && !other.inert) { other.inert = true; behind.push(other); }
    const leave = (event: KeyboardEvent) => { if (event.key === "Escape" && !event.defaultPrevented) setFullscreen(false); };
    globalThis.addEventListener("keydown", leave);
    return () => {
      globalThis.removeEventListener("keydown", leave);
      for (const other of behind) other.inert = false;
      parts.forEach((part, index) => { part.style.overflow = was[index]; });
      globalThis.scrollTo(0, pageAt.current);
    };
  }, [fullscreen]);
  /** The original lies on the page behind a map that fills the screen. */
  const afterwards = useRef<(() => void) | null>(null);
  function openSource(id: string) {
    if (!fullscreen) { onSelect(id); return; }
    afterwards.current = () => onSelect(id);
    setFullscreen(false);
  }
  useEffect(() => {
    const go = afterwards.current;
    if (fullscreen || !go) return;
    afterwards.current = null;
    go();
  }, [fullscreen]);

  // ---- The focus

  /** Whether the focus is in the editor, or was until the control that had it left the page. */
  const hadFocus = useRef(false);
  // A control can go with what it did. The keys go on working from the heading of the panel, not from the page.
  useEffect(() => {
    const on = globalThis.document.activeElement;
    if (!hadFocus.current || (on && on !== globalThis.document.body && !on.matches(":disabled"))) return;
    heading.current?.focus({ preventScroll: true });
    if (!heading.current || globalThis.document.activeElement !== heading.current) editor.current?.focus({ preventScroll: true });
  });
  /** The field that takes the typing once the panel shows what was just made or pressed twice. */
  const typeInto = useRef<string | null>(null);
  useEffect(() => {
    const name = typeInto.current;
    if (!name) return;
    typeInto.current = null;
    const field = editor.current?.querySelector<HTMLInputElement>('[aria-label="' + name + '"]');
    field?.focus({ preventScroll: !mobile });
    field?.select();
  }, [chosen]);
  /** Selects something and puts the cursor in its name, unless that would open a phone's keyboard over the map unasked. */
  function edit(picked: NonNullable<Selection>, asked = false) {
    if (editable && (asked || !globalThis.matchMedia("(pointer:coarse)").matches)) typeInto.current = { node: "표시 이름", edge: "행위·관계", group: "묶음 이름" }[picked.kind];
    setSelection({ ...picked });
  }
  /** A card drawn out of another one, and the line between the two: once the card has its name, the line gets its words. */
  const followUp = useRef<{ card: string; line: string } | null>(null);
  const typing = useMemo<Typing>(() => ({ pending: pending.current, onLeave: () => { running.current = null; followUp.current = null; }, onDone: (entered) => doneRef.current(entered) }), []);
  function doneTyping(entered: boolean) {
    const next = followUp.current;
    if (entered && next && selection?.ids[0] === next.card && board.edges.some((edge) => edge.id === next.line)) edit({ kind: "edge", ids: [next.line] }, true);
    else heading.current?.focus({ preventScroll: true });
  }
  const doneRef = useRef(doneTyping);
  doneRef.current = doneTyping;

  // ---- Changing the map

  function worldPoint(client: Point): Point {
    const matrix = world.current?.getScreenCTM();
    if (!matrix) return client;
    const { x, y } = new DOMPoint(client.x, client.y).matrixTransform(matrix.inverse());
    return { x, y };
  }
  function viewCentre(): Point { const at = stage.current?.getBoundingClientRect(); return at ? worldPoint({ x: at.left + at.width / 2, y: at.top + at.height / 2 }) : { x: 0, y: 0 }; }
  const placeFree = (at: Point) => freeSpot({ x: snap(at.x), y: snap(at.y) }, board.nodes, routes);
  /** Changes a card's patch freely: a key that is deleted falls back to what its role or kind gives. */
  function reviseNode(id: string, revise: (patch: DiagramNodePatch) => void, run?: string) {
    const node = board.nodes.find((one) => one.id === id);
    if (!node) return;
    const next = clone(docRef.current), patch = { x: node.x, y: node.y, ...next.nodes[id] };
    revise(patch);
    next.nodes[id] = patch;
    apply(next, run && run + ":" + id);
  }
  function reviseEdge(id: string, revise: (patch: DiagramEdgePatch) => void, run?: string) {
    if (!board.edges.some((edge) => edge.id === id)) return;
    const next = clone(docRef.current), patch = { ...next.edges[id] };
    revise(patch);
    if (Object.keys(patch).length) next.edges[id] = patch; else delete next.edges[id];
    apply(next, run && run + ":" + id);
  }
  /** Puts cards somewhere else. A line between two that move alike goes along, and each card belongs to the frame it then lies in. */
  function put(at: Map<string, Point>, run?: string) {
    const next = clone(docRef.current), by = new Map(board.nodes.map((node) => { const to = at.get(node.id); return [node.id, to ? { x: to.x - node.x, y: to.y - node.y } : { x: 0, y: 0 }]; }));
    for (const [id, to] of at) next.nodes[id] = { ...next.nodes[id], x: far(to.x), y: far(to.y) };
    for (const edge of board.edges) {
      const a = by.get(edge.source)!, b = by.get(edge.target)!;
      if (next.edges[edge.id] && (a.x || a.y) && a.x === b.x && a.y === b.y) next.edges[edge.id] = shifted(next.edges[edge.id], a.x, a.y);
    }
    settleInFrames(next, board.nodes.map((node) => ({ ...node, ...at.get(node.id) })), new Set(at.keys()));
    apply(next, run);
  }
  /** Lets the cards that a frame now lies round belong to it, and the ones that it leaves go. */
  function regroup(next: DiagramDocument, id: string, nodes: BoardNode[]) {
    settleInFrames(next, nodes, new Set(nodes.filter((node) => next.nodes[node.id]?.groupId === id || frameUnder(next.groups, node)?.id === id).map((node) => node.id)));
    return next;
  }
  /** Moves a frame with its cards and the lines between them. */
  function moveFrame(next: DiagramDocument, id: string, dx: number, dy: number, from = board) {
    const frame = next.groups.find((group) => group.id === id)!, inside = new Set(from.nodes.filter((node) => node.groupId === id).map((node) => node.id));
    frame.x = far(frame.x + dx); frame.y = far(frame.y + dy);
    for (const node of from.nodes) if (inside.has(node.id)) next.nodes[node.id] = { ...next.nodes[node.id], x: far(node.x + dx), y: far(node.y + dy) };
    for (const edge of from.edges) if (next.edges[edge.id] && inside.has(edge.source) && inside.has(edge.target)) next.edges[edge.id] = shifted(next.edges[edge.id], dx, dy);
  }
  function placeFrame(id: string, key: "x" | "y" | "width" | "height", to: number) {
    const next = clone(docRef.current), frame = next.groups.find((group) => group.id === id);
    if (!frame) return;
    if (key === "x" || key === "y") moveFrame(next, id, key === "x" ? to - frame.x : 0, key === "y" ? to - frame.y : 0);
    else { frame[key] = to; regroup(next, id, board.nodes); }
    apply(next, "frame-" + key + ":" + id);
  }
  function patchGroup(id: string, patch: Partial<DiagramDocument["groups"][number]>, run?: string) {
    const next = clone(docRef.current), group = next.groups.find((one) => one.id === id);
    if (group) { Object.assign(group, patch); apply(next, run && run + ":" + id); }
  }
  /** Bends a line of `next` as if a hand had taken hold of it at `grip` and let go at `to`. */
  function bend(next: DiagramDocument, route: Route, grip: Pick<Grip, "index" | "corner">, to: Point) {
    const { viaX: _x, viaY: _y, points: _p, ...patch } = next.edges[route.id] ?? {}, points = bent(route, grip, { x: far(to.x), y: far(to.y) });
    next.edges[route.id] = points.length ? { ...patch, points } : patch;
    return next;
  }
  /** The shape of a line, for every statement drawn on it. */
  function setShape(id: string, route: "elbow" | "straight") {
    const next = clone(docRef.current);
    for (const edge of routeOf.get(id)!.edges) next.edges[edge.id] = { ...next.edges[edge.id], route };
    apply(next);
  }
  async function choosePhoto(id: string, file?: File) {
    if (!file || !editable) return;
    try {
      const portrait = await portraitFrom(file);
      reviseNode(id, (patch) => { patch.portrait = portrait; patch.portraitEvidenceId = null; });
      setError("");
    } catch (error) { setError(reasonOf(error, "사진을 올리지 못했어요.")); }
  }
  /** Puts a card into a frame, or takes it out of the one it is in, which moves it. */
  function putIntoFrame(id: string, frame: string | null) {
    const next = clone(docRef.current);
    moveIntoFrame(next, board.nodes, id, frame);
    carryLines(board, next);
    apply(next);
    const card = composeBoard(graph, next).nodes.find((node) => node.id === id);
    if (card) bring(cardBox(card));
  }
  const tooMany = () => setError("직접 만드는 카드는 60장, 연결선은 120개까지 둘 수 있어요.");
  /** Puts a card drawn by hand on `next`. It belongs to the frame that it lies in. */
  function drawCard(next: DiagramDocument, card: { id: string; label: string; kind: "person" | "note" }, patch: DiagramNodePatch) {
    next.manualNodes.push(card);
    next.nodes[card.id] = patch;
    settleInFrames(next, composeBoard(graph, next).nodes.filter((node) => node.id === card.id), new Set([card.id]));
  }
  /** `next` with "나" on it, and where: the one of the user's own records, if they have one that is hidden or stands for something else, or a new card. */
  function withMe(next: DiagramDocument): { next: DiagramDocument; id: string; at: Point } | null {
    if (meNode) return { next, id: meNode.id, at: { x: meNode.x, y: meNode.y } };
    const own = graph.nodes.find((node) => node.self), patch = own && next.nodes[own.id];
    if (patch) {
      delete patch.hidden; delete patch.role;
      const again = placeNewCards(graph, next, new Set([own.id])), { x, y } = again.nodes[own.id];
      return { next: again, id: own.id, at: { x, y } };
    }
    if (next.manualNodes.length >= 60) return null;
    const id = "manual:" + crypto.randomUUID(), at = placeFree(board.nodes.length ? viewCentre() : { x: 0, y: 0 });
    drawCard(next, { id, label: "나", kind: "person" }, { x: at.x, y: at.y, role: "me" });
    return { next, id, at };
  }
  function addMe() {
    if (!editable || meNode) return;
    const me = withMe(clone(docRef.current));
    if (!me) { tooMany(); return; }
    apply(me.next); bring(spot(me.at)); setSelection({ kind: "node", ids: [me.id] });
    setNotice({ text: "‘나’ 카드를 놓았어요. 이어질 사람이나 증거를 추가해 보세요." });
  }
  /** A card in `role`, tied to "나" by a line and placed on that role's side of it. */
  function addLinked(role: DiagramRole, label?: string, subtitle?: string) {
    if (!editable) return;
    const me = withMe(clone(docRef.current));
    if (!me || me.next.manualNodes.length >= 60 || me.next.manualEdges.length >= 120) { tooMany(); return; }
    const { next } = me, info = roleInfo[role], id = "manual:" + crypto.randomUUID(), at = placeAround(me.at, role, [...board.nodes.map(({ x, y }) => ({ x, y })), me.at], next.groups);
    drawCard(next, { id, label: (label ?? "새 " + info.label).slice(0, 80), kind: info.card === "note" ? "note" : "person" }, { x: at.x, y: at.y, role, subtitle: subtitle ?? (info.card === "note" ? "내용을 입력하세요." : "") });
    // A map begun from "나" is one of straight lines round it; one that has lines keeps to theirs.
    if (!board.edges.length) next.lines = "straight";
    next.manualEdges.push({ id: "manual:" + crypto.randomUUID(), source: me.id, target: id, label: info.link, directed: false });
    apply(next); bring(spot(at));
    if (label) setSelection({ kind: "node", ids: [id] }); else edit({ kind: "node", ids: [id] });
  }
  function addNode(kind: "person" | "note", at: Point) {
    const next = clone(docRef.current), id = "manual:" + crypto.randomUUID(), x = snap(at.x), y = snap(at.y);
    if (next.manualNodes.length >= 60) { tooMany(); return; }
    drawCard(next, { id, label: kind === "person" ? "새 인물" : "설명 카드", kind }, { x, y, subtitle: kind === "note" ? "내용을 입력하세요." : "" });
    apply(next); bring(spot({ x, y })); setTool("select"); edit({ kind: "node", ids: [id] });
  }
  /** Draws a line between two cards; `at` makes the second one first. */
  function tie(from: string, to: string | null, at?: Point) {
    const next = clone(docRef.current), line = "manual:" + crypto.randomUUID(), target = to ?? "manual:" + crypto.randomUUID();
    if (next.manualEdges.length >= 120 || (!to && next.manualNodes.length >= 60)) { tooMany(); return; }
    if (!to) {
      drawCard(next, { id: target, label: "새 인물", kind: "person" }, { x: snap(at!.x), y: snap(at!.y), subtitle: "" });
      bring(spot(at!));
    }
    // Until the user names it, the line has no words.
    next.manualEdges.push({ id: line, source: from, target, label: "연결", directed: true });
    next.edges[line] = { label: "" };
    apply(next); setTool("select");
    if (to) edit({ kind: "edge", ids: [line] }); else { edit({ kind: "node", ids: [target] }); followUp.current = { card: target, line }; }
  }
  function connect(id: string) {
    // The card it was to begin from can have left the map since.
    if (!connectFrom || !nodeNames.has(connectFrom)) { setConnectFrom(id); setSelection({ kind: "node", ids: [id] }); return; }
    if (connectFrom !== id) tie(connectFrom, id);
    setConnectFrom(null);
  }
  /** Takes what is chosen off the map: what the user drew is gone then, what a record says is only hidden. */
  function removeSelection() {
    if (!selection || !editable) return;
    const next = clone(docRef.current), { kind, ids } = selection, drawnCards = ids.filter((id) => next.manualNodes.some((node) => node.id === id)), drawnLines = ids.filter((id) => next.manualEdges.some((edge) => edge.id === id));
    if (kind === "node") {
      const told = board.edges.filter((edge) => !edge.manual && (ids.includes(edge.source) || ids.includes(edge.target))).length, own = drawnCards.length, hidden = ids.length - own;
      const name = ids.length === 1 ? "‘" + nodeNames.get(ids[0]) + "’ 카드" : (own && hidden ? "기록에서 온 카드 " + hidden : "카드 " + ids.length) + "장";
      next.manualNodes = next.manualNodes.filter((node) => !ids.includes(node.id));
      for (const id of drawnCards) delete next.nodes[id];
      next.manualEdges = next.manualEdges.filter((edge) => !drawnCards.includes(edge.source) && !drawnCards.includes(edge.target));
      for (const node of board.nodes) if (!node.manual && ids.includes(node.id)) next.nodes[node.id] = { x: node.x, y: node.y, ...next.nodes[node.id], hidden: true };
      apply(next);
      setNotice({ text: !hidden ? name + particle(name, "을/를") + " 지웠어요." : (own ? "직접 만든 카드 " + own + "장은 지우고, " : "") + name + (told ? particle(name, "과/와") + " 이어진 진술 " + told + "건을" : particle(name, "을/를")) + " 관계도에서 숨겼어요. 원문은 그대로 있어요.", act: "undo" });
    } else if (kind === "edge") {
      next.manualEdges = next.manualEdges.filter((edge) => !ids.includes(edge.id));
      for (const id of ids) if (drawnLines.includes(id)) delete next.edges[id]; else next.edges[id] = { ...next.edges[id], hidden: true };
      apply(next);
      setNotice({ text: drawnLines.length ? "연결선을 지웠어요." : "진술 1건을 관계도에서 숨겼어요. 원문은 그대로 있어요.", act: "undo" });
    } else {
      next.groups = next.groups.filter((group) => !ids.includes(group.id));
      for (const patch of Object.values(next.nodes)) if (patch.groupId && ids.includes(patch.groupId)) patch.groupId = null;
      apply(next);
      setNotice({ text: "묶음을 풀었어요. 카드는 그대로 있어요.", act: "undo" });
    }
    setSelection(null); setConnectFrom(null);
  }
  /** Draws a frame round the cards that are chosen, or an empty one in the middle of the window. */
  function makeGroup() {
    const next = clone(docRef.current), id = "group:" + crypto.randomUUID(), members = selection?.kind === "node" ? board.nodes.filter((node) => selection.ids.includes(node.id)) : [];
    if (next.groups.length >= 30) { setError("묶음은 30개까지 만들 수 있어요."); return; }
    if (members.length > 1) {
      const inside = new Set(members.map((node) => node.id)), lines = routes.filter(({ caption, edges: [{ source, target }] }) => caption.width && inside.has(source) && inside.has(target));
      const room = frameAround(members.map((node) => cardBox(node)), lines.map(captionBox)), x = Math.floor(room.x), y = Math.floor(room.y);
      next.groups.push({ id, label: FRAME_NAME, x, y, width: Math.ceil(room.x + room.width) - x, height: Math.ceil(room.y + room.height) - y, color: "slate" });
      for (const node of members) next.nodes[node.id] = { x: node.x, y: node.y, ...next.nodes[node.id], groupId: id };
    } else {
      const at = viewCentre();
      next.groups.push({ id, label: FRAME_NAME, x: snap(at.x - 200), y: snap(at.y - 150), width: 400, height: 300, color: "slate" });
      regroup(next, id, board.nodes);
    }
    apply(next); setTool("select"); edit({ kind: "group", ids: [id] });
  }
  function arrangeChosen(way: typeof aligned, axis: "x" | "y") {
    if (selection?.kind !== "node") return;
    const { at, apart } = way(board.nodes, new Set(selection.ids), axis);
    put(at);
    if (apart) setNotice({ text: "카드가 겹치지 않게 사이를 벌렸어요.", act: "undo" });
  }
  /** Shows everything again that was taken off the map. A card whose place somebody else has by now gets another one. */
  function showHidden() {
    const next = clone(document), again = new Set<string>();
    for (const [id, patch] of Object.entries(next.nodes)) if (patch.hidden) { delete patch.hidden; again.add(id); }
    for (const patch of Object.values(next.edges)) delete patch.hidden;
    apply(placeNewCards(graph, next, again));
  }
  function arrange(name?: string) {
    if (!editable) return;
    let next: DiagramDocument;
    const best = name ? null : arrangements(graph, storeRef.current, { page })[0];
    if (best) next = best.document;
    else if (name === "구조도") next = arrangeDiagram(graph, storeRef.current, { page });
    else if (name === "나 중심") next = meCentredDocument(board, clone(document), { page });
    else {
      next = clone(document);
      const frames = new Set(next.groups.map((group) => group.id)), unitOf = new Map(board.nodes.map((node) => [node.id, node.groupId && frames.has(node.groupId) ? node.groupId : node.id])), free = board.nodes.filter((node) => unitOf.get(node.id) === node.id);
      const ties = board.edges.map((edge) => ({ source: unitOf.get(edge.source)!, target: unitOf.get(edge.target)! })).filter((edge) => edge.source !== edge.target);
      const layout = proposeLayouts([...next.groups, ...free].map(({ id }) => ({ id })), ties).find((candidate) => candidate.name === name);
      if (!layout) return;
      const scale = Math.max(1, ...next.groups.map((group) => Math.max((group.width + 90) / 300, (group.height + 90) / 270)));
      for (const group of next.groups) {
        const at = layout.positions[group.id], dx = at.x * scale - group.x - group.width / 2, dy = at.y * scale - group.y - group.height / 2;
        group.x += dx; group.y += dy;
        for (const node of board.nodes) if (node.groupId === group.id) next.nodes[node.id] = { ...next.nodes[node.id], x: node.x + dx, y: node.y + dy };
      }
      for (const node of free) { const at = layout.positions[node.id]; next.nodes[node.id] = { ...next.nodes[node.id], x: at.x * scale, y: at.y * scale }; }
      carryLines(board, next);
    }
    if (!diagramSchema.safeParse(next).success) { setError("지금 묶음 크기로는 이 배치를 쓸 수 없어요."); return; }
    if (canonical(next) === canonical(document)) {
      fit();
      setNotice({ text: best ? "이미 가장 읽기 쉬운 ‘" + best.name + "’ 배치로 놓여 있어요." : "이미 ‘" + name + "’ 배치로 놓여 있어요." });
      return;
    }
    remember(storeRef.current); raw(rememberingGone(docRef.current, next)); fitTo(next);
    // Round "나" a frame can be left with cards of others in it; it is let go then, and the user is told which.
    const loose = document.groups.filter((group) => !isSourceFrame(group) && !next.groups.some((one) => one.id === group.id)).map((group) => "‘" + group.label + "’");
    setNotice({ act: "undo", text: (best ? "여러 배치를 그려 보고 가장 읽기 쉬운 ‘" + best.name + "’ 배치로 정리했어요. 다른 배치는 ‘정렬·버전’에서 고를 수 있어요." : "‘" + name + "’ 배치로 정리했어요.")
      + (loose.length ? " 카드가 떨어져 놓이는 묶음 " + loose.join(", ") + particle(loose[loose.length - 1], "은/는") + " 풀었어요. 실행 취소를 누르면 돌아와요." : "") });
  }
  /** Shows all of a map that is not drawn yet. */
  function fitTo(next: DiagramDocument) {
    const { nodes, edges } = composeBoard(graph, next), lines = boardRoutes(nodes, edges, next);
    if (nodes.length) fit(drawingBounds(nodes, next.groups, lines), nodes, lines);
  }

  // ---- The pointer

  /** What pressing something chooses, or with `add` adds to what is chosen and takes out of it. A line can carry several statements: its caption's rows pick one, the line keeps the one that is being read. */
  function pick(hit: Hit, add = false): Selection {
    const own = selection?.kind === "node" ? selection.ids : [];
    if (hit.node && add && own.length) {
      const ids = own.includes(hit.node) ? own.filter((id) => id !== hit.node) : [...own, hit.node];
      return ids.length ? { kind: "node", ids } : null;
    }
    const line = hit.label ?? hit.edge, route = line ? routeOf.get(line) : undefined, frame = hit.resize ?? hit.group, reading = selection?.kind === "edge" ? selection.ids[0] : undefined;
    const picked: Selection = hit.node ? { kind: "node", ids: [hit.node] }
      : route ? { kind: "edge", ids: [hit.label && hit.row ? hit.label : route.edges.find((edge) => edge.id === reading)?.id ?? line!] }
      : frame ? { kind: "group", ids: [frame] } : null;
    // What is chosen already is not chosen anew, or the map would be moved for it once more.
    return picked && selection?.kind === picked.kind && selection.ids.length === 1 && selection.ids[0] === picked.ids[0] ? selection : picked;
  }
  const isChosen = (hit: Hit) => {
    const line = hit.label ?? hit.edge;
    if (!selection) return false;
    return hit.node ? selection.kind === "node" && selection.ids.includes(hit.node) : line ? selection.kind === "edge" && routeOf.get(selection.ids[0]) === routeOf.get(line) : selection.kind === "group" && selection.ids[0] === (hit.resize ?? hit.group);
  };
  const calm = () => { setDragging(false); setMarquee(null); setLink(null); setGuides({}); };
  /** Puts everything back as it was when the pointer went down. */
  function dropGesture() {
    const going = gesture.current;
    if (!going) return;
    if (going.mode === "pan" || going.mode === "pinch") look(going.camera);
    else if (going.moved && CHANGING.has(going.mode)) raw(gestureStart.current);
    gesture.current = null;
    calm();
  }
  /** Ends a drag. What lies again where it was taken up has not changed. */
  function settleDrag(going: Gesture) {
    if (canonical(docRef.current) === canonical(going.before)) raw(gestureStart.current); else remember(gestureStart.current);
  }
  function startPointer(event: ReactPointerEvent<SVGSVGElement>, hit: Hit) {
    if (!pointers.current.size) { gestureStart.current = storeRef.current; gestureBoard.current = board; gestureRoutes.current = routeOf; }
    const screen = { x: event.clientX, y: event.clientY }, touch = event.pointerType === "touch";
    pointers.current.set(event.pointerId, screen);
    event.currentTarget.setPointerCapture(event.pointerId);
    if (pointers.current.size > 1) {
      const going = gesture.current, [a, b] = [...pointers.current.values()], middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      if (pointers.current.size > 2) return;
      if (going?.moved && CHANGING.has(going.mode)) settleDrag(going);
      calm();
      gesture.current = { mode: "pinch", start: worldPoint(middle), screen: middle, before: docRef.current, camera: cameraRef.current, selection: null, touch, distance: Math.hypot(a.x - b.x, a.y - b.y) };
      return;
    }
    const start = worldPoint(screen), adds = isAdding(event);
    const starts = (rest: Partial<Gesture> & Pick<Gesture, "mode">) => { gesture.current = { start, screen, before: clone(docRef.current), camera: cameraRef.current, selection, touch, hit: touch ? hit : undefined, adds, ...rest }; };
    if (tool === "hand" || event.button === 1 || space.current) { starts({ mode: "pan", hit: undefined }); return; }
    // Someone who reads moves the paper from anywhere. What was pressed is chosen when the pointer comes up where it went down.
    if (!editable) { starts({ mode: "pan", hit }); return; }
    if (hit.side || (hit.node && tool === "connect")) { starts({ mode: "link", id: hit.side ? selection!.ids[0] : hit.node, side: hit.side }); return; }
    if (hit.grip !== undefined) { const route = routeOf.get(selection!.ids[0])!; starts({ mode: "bend", id: route.id, grip: gripsOf(route)[hit.grip] }); return; }
    const line = hit.label ?? hit.edge, frame = hit.resize ?? hit.group, make = (tool === "person" || tool === "note") && !hit.node && !line && !hit.resize ? tool : undefined;
    // A finger takes only what it has chosen before, or a swipe over the map would carry cards along.
    if (touch && tool !== "group" && (make || !(hit.node || line || frame) || !isChosen(hit) || (hit.edge && !hit.label))) { starts({ mode: "pan", hit, make }); return; }
    if (make) { addNode(make, start); return; }
    // Several cards move together, whichever of them is taken hold of. Only when the pointer comes up where it went down is it about that one.
    if (hit.node && isChosen(hit)) { starts({ mode: "node", hit }); return; }
    // Someone who adds to the chosen cards can begin the box round some more of them on a line or in a frame.
    const joins = adds && selection?.kind === "node" && !hit.node;
    if ((hit.node || line || frame) && !joins) {
      const picked = pick(hit, adds);
      setSelection(picked);
      if (hit.node) starts({ mode: "node", selection: picked });
      else if (hit.label) starts({ mode: "label", selection: picked, id: routeOf.get(hit.label)!.id });
      else if (frame && !line) starts({ mode: hit.resize ? "resize" : "group", selection: picked, id: frame });
      return;
    }
    if (!joins || tool !== "select") setSelection(null);
    if (tool === "connect") { setConnectFrom(null); return; }
    starts({ mode: tool === "group" ? "frame" : "marquee", hit: undefined });
    setMarquee({ a: start, b: start });
  }
  const startRef = useRef(startPointer);
  startRef.current = startPointer;
  /** What was typed is on the map before anything there is taken hold of. */
  function press(event: ReactPointerEvent<SVGSVGElement>) {
    if (event.button !== 0 && event.button !== 1) return;
    const hit = hitOf(event.target as Element);
    flushSync(() => { setNotice((said) => (said?.act ? said : null)); editor.current?.focus({ preventScroll: true }); });
    startRef.current(event, hit);
  }
  function movePointer(event: ReactPointerEvent<SVGSVGElement>) {
    if (!pointers.current.has(event.pointerId)) return;
    const screen = { x: event.clientX, y: event.clientY }, going = gesture.current;
    pointers.current.set(event.pointerId, screen);
    if (!going) return;
    if (going.mode === "pinch") {
      if (pointers.current.size < 2) return;
      const [a, b] = [...pointers.current.values()], at = stage.current!.getBoundingClientRect(), scale = clamp((going.camera.scale * Math.hypot(a.x - b.x, a.y - b.y)) / Math.max(1, going.distance!), Math.min(leastScale(bounds, size), going.camera.scale), 2.5);
      look(held({ scale, x: (a.x + b.x) / 2 - at.left - going.start.x * scale, y: (a.y + b.y) / 2 - at.top - going.start.y * scale }, bounds, size));
      return;
    }
    if (!going.moved) {
      // A finger is never quite still.
      if (Math.hypot(screen.x - going.screen.x, screen.y - going.screen.y) < (going.touch ? 8 : 3)) return;
      going.moved = true;
      if (going.mode === "pan") going.screen = screen;
    }
    if (going.mode === "pan") { look(held({ ...going.camera, x: going.camera.x + screen.x - going.screen.x, y: going.camera.y + screen.y - going.screen.y }, bounds, size)); return; }
    const at = worldPoint(screen), dx = at.x - going.start.x, dy = at.y - going.start.y;
    if (going.mode === "marquee" || going.mode === "frame") { setMarquee({ a: going.start, b: at }); return; }
    if (going.mode === "link") {
      const over = board.nodes.find((node) => { const box = cardBox(node); return node.id !== going.id && at.x > box.left - 6 && at.x < box.right + 6 && at.y > box.top - 6 && at.y < box.bottom + 6; });
      setLink({ from: going.id!, to: at, over: over?.id ?? null });
      return;
    }
    if (!editable) return;
    setDragging(true);
    const next = clone(going.before), before = gestureBoard.current, exact = !grid || event.altKey, delta = { x: exact ? dx : snap(dx), y: exact ? dy : snap(dy) };
    let lines: { x?: number; y?: number } = {};
    const ids = going.mode === "node" ? going.selection?.ids ?? [] : [], moving = before.nodes.filter((node) => ids.includes(node.id));
    if (moving.length === 1 && !event.altKey) {
      // One card goes into line with another that it comes near.
      const [card] = moving, others = before.nodes.filter((node) => node !== card), x = others.find((node) => Math.abs(node.x - card.x - dx) < 8)?.x, y = others.find((node) => Math.abs(node.y - card.y - dy) < 8)?.y;
      if (x !== undefined) delta.x = x - card.x;
      if (y !== undefined) delta.y = y - card.y;
      lines = { x, y };
    }
    // Where it was taken up, nothing has changed, and nothing counts as put there by hand.
    if (!delta.x && !delta.y) { setGuides(lines); raw(next); return; }
    if (going.mode === "node") {
      const now = moving.map((node) => ({ ...node, x: far(node.x + delta.x), y: far(node.y + delta.y) }));
      for (const { id, x, y } of now) next.nodes[id] = { ...next.nodes[id], x, y };
      for (const edge of before.edges) if (next.edges[edge.id] && ids.includes(edge.source) && ids.includes(edge.target)) next.edges[edge.id] = shifted(next.edges[edge.id], delta.x, delta.y);
      settleInFrames(next, now, new Set(ids));
    } else if (going.mode === "group") moveFrame(next, going.id!, delta.x, delta.y, before);
    else if (going.mode === "resize") {
      const frame = next.groups.find((group) => group.id === going.id)!;
      frame.width = clamp(frame.width + delta.x, 180, 10000); frame.height = clamp(frame.height + delta.y, 150, 10000);
      regroup(next, frame.id, before.nodes);
    } else {
      const route = gestureRoutes.current.get(going.id!)!;
      if (going.mode === "label") next.edges[route.id] = { ...next.edges[route.id], labelX: far(route.label.x + delta.x), labelY: far(route.label.y + delta.y) };
      else bend(next, route, going.grip!, { x: going.grip!.at.x + delta.x, y: going.grip!.at.y + delta.y });
    }
    setGuides(lines);
    raw(next);
  }
  /** A press that did not move chooses what lies there. A finger that does it twice opens the name. */
  function tap({ hit = {}, make, start, touch, adds }: Gesture, screen: Point) {
    const last = lastTap.current, again = touch && !!last && performance.now() - last.at < 350 && Math.hypot(last.x - screen.x, last.y - screen.y) < 30, picked = pick(hit, adds);
    lastTap.current = again || !touch ? null : { ...screen, at: performance.now() };
    setListing(false);
    if (make) { addNode(make, start); return; }
    if (tool === "connect") setConnectFrom(null);
    if (again && editable && picked) edit(picked, true); else setSelection(picked);
  }
  /** The second tap of a finger can land in the panel that the first one has brought up there. */
  function tapAgain(event: ReactTouchEvent) {
    const last = lastTap.current, finger = event.changedTouches[0];
    if (!last || !editable || !selection || performance.now() - last.at >= 350 || Math.hypot(last.x - finger.clientX, last.y - finger.clientY) >= 30) return;
    lastTap.current = null;
    event.preventDefault();
    edit(selection, true);
  }
  function endPointer(event: ReactPointerEvent<SVGSVGElement>, cancelled = false) {
    const going = gesture.current, screen = { x: event.clientX, y: event.clientY };
    pointers.current.delete(event.pointerId);
    if (!going) return;
    if (going.mode === "pinch") {
      const [rest] = pointers.current.values();
      gesture.current = rest && !cancelled ? { ...going, mode: "pan", hit: undefined, screen: rest, camera: cameraRef.current, moved: true } : null;
      return;
    }
    // The page took the finger over to scroll, or something else came between.
    if (cancelled) { dropGesture(); return; }
    if (going.mode === "link") endLink(going, screen);
    else if (going.mode === "marquee" && marquee && going.moved) {
      const [left, right] = [marquee.a.x, marquee.b.x].sort((a, b) => a - b), [top, bottom] = [marquee.a.y, marquee.b.y].sort((a, b) => a - b), ids = board.nodes.filter((node) => node.x >= left && node.x <= right && node.y >= top && node.y <= bottom).map((node) => node.id);
      const own = going.adds && selection?.kind === "node" ? selection.ids : [], all = [...new Set([...own, ...ids])];
      setSelection(all.length ? { kind: "node", ids: all } : null);
    } else if (going.mode === "frame") {
      if (marquee && going.moved && editable) {
        const next = clone(going.before), id = "group:" + crypto.randomUUID();
        if (next.groups.length < 30) {
          next.groups.push({ id, label: FRAME_NAME, x: Math.min(marquee.a.x, marquee.b.x), y: Math.min(marquee.a.y, marquee.b.y), width: Math.max(180, Math.abs(marquee.b.x - marquee.a.x)), height: Math.max(150, Math.abs(marquee.b.y - marquee.a.y)), color: "slate" });
          apply(regroup(next, id, board.nodes)); edit({ kind: "group", ids: [id] });
        } else setError("묶음은 30개까지 만들 수 있어요.");
      }
      setTool("select");
    } else if (!going.moved) { if (going.hit) tap(going, screen); }
    else if (CHANGING.has(going.mode)) settleDrag(going);
    gesture.current = null;
    calm();
  }
  function endLink(going: Gesture, screen: Point) {
    const card = board.nodes.find((node) => node.id === going.id);
    // The map can have changed under the pointer.
    if (!card) return;
    if (going.touch && going.side && Math.hypot(screen.x - going.screen.x, screen.y - going.screen.y) < 24) {
      // A finger that only touched the arrow wanted what lies under it.
      const under = globalThis.document.elementsFromPoint(screen.x, screen.y).filter((element) => svg.current?.contains(element) && !element.closest("[data-link]")).map(hitOf).find((hit) => hit.label || hit.edge || (hit.node && hit.node !== card.id));
      if (under) setSelection(pick(under));
      else setNotice({ text: "화살표를 다른 카드까지 끌면 선으로 이어져요. 아래의 ‘다른 카드와 잇기’에서 고를 수도 있어요." });
    } else if (going.moved && link) {
      // Let go on the card it came from, a line is not wanted after all.
      const box = cardBox(card), home = link.to.x > box.left - 30 && link.to.x < box.right + 30 && link.to.y > box.top - 30 && link.to.y < box.bottom + 30;
      if (link.over || !home) tie(card.id, link.over, link.to);
    } else if (going.side) tie(card.id, null, placeBeside(card, going.side, board.nodes, routes));
    else connect(card.id);
  }
  /** A double click opens the name of what lies under it. The pointer is captured by the drawing, so the event itself does not tell. */
  function doubleClick(event: ReactMouseEvent) {
    if (!editable || tool !== "select" || isAdding(event)) return;
    const picked = pick(hitOf(globalThis.document.elementFromPoint(event.clientX, event.clientY)));
    if (picked?.ids.length === 1) edit(picked, true);
  }

  // ---- The keys

  /** The field of the panel that something was typed into since it got the focus. */
  const typed = useRef<EventTarget | null>(null);
  /** Whether the space bar is held down over the map. */
  const space = useRef(false);
  function holdSpace(on: boolean) { if (space.current !== on) { space.current = on; setSpaced(on); } }
  function keyDown(event: ReactKeyboardEvent) {
    const target = event.target as HTMLElement, command = event.ctrlKey || event.metaKey, letter = letterOf(event), field = target.closest("input,textarea,select,[contenteditable=true]");
    const only = (act: () => void) => { event.preventDefault(); act(); };
    if (command && letter === "s") { only(() => void save()); return; }
    if (event.nativeEvent.isComposing) return;
    // Letters are taken back by the field they were typed into; where there are none, a step of the map is.
    if (command && !event.altKey && !gesture.current && (letter === "z" || letter === "y") && !(field && typed.current === target && !target.matches("select,[type=checkbox]"))) { only(letter === "y" || event.shiftKey ? redo : undo); return; }
    if (field) return;
    // Until the pointer is let go, the only key that counts is the one that takes everything back.
    if (gesture.current) { if (event.key === "Escape") only(dropGesture); else if (event.key !== "Tab" && event.key !== "Shift" && event.key !== "Alt") event.preventDefault(); return; }
    if (event.key === "Escape") {
      if (editor.current?.querySelector(".diagram-files[open]")) return;
      if (selection || connectFrom || listing || tool !== "select") only(() => { setSelection(null); setConnectFrom(null); setListing(false); setTool("select"); });
      else if (fullscreen) only(() => setFullscreen(false));
      return;
    }
    if (command && !event.altKey) {
      if (letter === "a" && !browsing) only(() => setSelection(board.nodes.length ? { kind: "node", ids: board.nodes.map((node) => node.id) } : null));
      return;
    }
    // Every other combination belongs to the browser.
    if (command || event.altKey) return;
    // On a button the space bar presses it, and on a page that is read it goes on.
    if (event.key === " " && target === editor.current && !browsing) { only(() => holdSpace(true)); return; }
    if (event.key === "Delete" || event.key === "Backspace") {
      // On a control of the panel it is a slip of the hand.
      if (editable && selection && (target === heading.current || !panel.current?.contains(target))) only(removeSelection);
      return;
    }
    if (event.key === "F2" && selection?.ids.length === 1 && editable) { only(() => edit(selection, true)); return; }
    if (selection?.kind === "node" && editable && ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) {
      const by = (event.shiftKey ? 20 : 1) * (event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 1), level = event.key === "ArrowLeft" || event.key === "ArrowRight";
      only(() => put(new Map(board.nodes.filter((node) => selection.ids.includes(node.id)).map((node) => [node.id, { x: node.x + (level ? by : 0), y: node.y + (level ? 0 : by) }])), "nudge:" + selection.ids.join()));
      return;
    }
    if (event.key === "0") { only(showAll); return; }
    const wanted = browsing ? undefined : toolItems.find(({ key }) => key.toLowerCase() === letter);
    if (wanted && (editable || wanted.id === "select" || wanted.id === "hand")) { setTool(wanted.id); setConnectFrom(null); }
  }
  /** Takes a tool. Pressed with a key it does its work at once: there is no pointer to show the place with. */
  function takeTool(id: Tool, byKey: boolean) {
    setConnectFrom(null);
    if (byKey && (id === "person" || id === "note")) addNode(id, placeFree(viewCentre()));
    else if (byKey && id === "group") makeGroup();
    else setTool(id);
  }

  // ---- Files

  const readPhoto = (href: string) => (href.startsWith("blob:") ? fetch(href) : request(href));
  const fileName = () => document.title.replace(/[\\/:*?"<>|]+/g, " ").trim() || "관계도";
  /** The map as a drawing of its own, with its title and legend. */
  async function drawing() {
    const copy = svg.current!.cloneNode(true) as SVGSVGElement;
    holdWidths(copy, svg.current!);
    copy.querySelectorAll("[data-editor-only]").forEach((element) => element.remove());
    copy.removeAttribute("role"); copy.removeAttribute("class");
    const group = copy.querySelector("[data-world]")!;
    group.removeAttribute("transform");
    await embedPhotos(copy, readPhoto);
    anonymous(copy, caseId);
    // The words stand in line with the outermost cards, which `bounds` has 30 pixels round.
    const width = Math.max(520, bounds.width), room = width - 60, foot = bounds.y + bounds.height + 4;
    const titles = wrapDiagramText(document.title, Math.floor(room / 24), 8), facts = wrapDiagramText(factsOf(graph, board.edges).join(" · "), Math.floor(room / 14), 4);
    const key = legendMarkup(legend, bounds.x + 30, foot, room);
    const head = 24 + 30 * titles.length + 21 * facts.length, top = bounds.y - head, height = foot + key.height + 46 - top;
    copy.setAttribute("viewBox", [bounds.x, top, width, height].join(" "));
    copy.setAttribute("width", String(width)); copy.setAttribute("height", String(height));
    const make = (name: string, attributes: Record<string, string | number>) => {
      const element = globalThis.document.createElementNS("http://www.w3.org/2000/svg", name);
      for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value));
      return element;
    };
    group.prepend(make("rect", { x: bounds.x, y: top, width, height, fill: "#fff" }));
    const name = make("title", {});
    name.textContent = document.title;
    copy.prepend(name);
    const caption = (text: string, y: number, size: number, weight: number, fill: string) => {
      const line = make("text", { x: bounds.x + 30, y, "font-size": size, "font-weight": weight, fill, ...lineWidth(textWidth(text, size, weight)) });
      line.textContent = text;
      group.append(line);
    };
    titles.forEach((line, i) => caption(line, top + 49 + 30 * i, 24, 700, "#182435"));
    facts.forEach((line, i) => caption(line, top + 45 + 30 * titles.length + 21 * i, 14, 500, "#475569"));
    group.insertAdjacentHTML("beforeend", key.markup);
    caption(READING_NOTE, foot + key.height + 16, 14, 400, "#475569");
    return { markup: plainXml(new XMLSerializer().serializeToString(copy)), width, height };
  }
  async function exportPicture(kind: "png" | "svg") {
    if (!svg.current) return;
    setError("");
    try {
      const { markup, width, height } = await drawing();
      if (kind === "svg") saveFile(markup, "image/svg+xml;charset=utf-8", fileName() + ".svg");
      else saveFile(await pngOf(markup, width, height), "image/png", fileName() + ".png");
      setNotice({ text: kind === "svg" ? "관계도를 그림 파일(SVG)로 저장했어요." : "관계도를 사진(PNG)으로 저장했어요." });
    } catch (error) { setError(reasonOf(error, "파일로 저장하지 못했어요. 다시 시도해 주세요.")); }
  }
  async function exportDrawio() {
    if (!svg.current) return;
    setError("");
    try {
      const pictures = new Map<string, string>();
      for (const group of Array.from(svg.current.querySelectorAll("[data-picture]"))) pictures.set(group.getAttribute("data-picture")!, await pictureOf(group, caseId, readPhoto));
      saveFile(await drawioFile({ caseId, nodes: board.nodes, routes, document, pictures, facts: factsOf(graph, board.edges) }), "application/xml", fileName() + ".drawio");
      setNotice({ text: "draw.io 파일로 저장했어요. draw.io에서 고친 뒤 ‘파일’에서 다시 가져오면 이 관계도에 반영돼요." });
    } catch (error) { setError(reasonOf(error, "파일로 저장하지 못했어요. 다시 시도해 주세요.")); }
  }
  async function importDrawio(file: File) {
    setError("");
    try {
      if (file.size > 20 * 1024 * 1024) throw Error("파일이 너무 커요. 10MB 이하의 draw.io 파일을 골라 주세요.");
      const { document: next, changes } = await mergeDrawio(await file.text(), { caseId, nodes: board.nodes, edges: board.edges, routes, document });
      if (docRef.current !== document) throw Error("파일을 읽는 사이에 관계도가 바뀌었어요. 다시 골라 주세요.");
      const changed = JSON.stringify(next) !== JSON.stringify(document);
      apply(next); setSelection(null); fitTo(next);
      setNotice({ text: drawioNotice(changes) + (changed ? " 저장해야 남아요. 실행 취소로 되돌릴 수 있어요." : ""), act: changed ? "undo" : undefined });
    } catch (error) { setError(reasonOf(error, "파일을 가져오지 못했어요.")); }
    editor.current?.focus({ preventScroll: true });
  }

  // ---- The page

  function startReading() { setBrowsing(true); setTool("select"); setSelection(null); setConnectFrom(null); setListing(false); setNotice(null); }
  function switchMode() {
    if (browsing) { setBrowsing(false); setTool("select"); setSelection(null); setConnectFrom(null); }
    else if (JSON.stringify(storeRef.current) !== savedRef.current) setNotice({ text: "편집을 저장해야 읽기 화면으로 갈 수 있어요.", act: "read" });
    else startReading();
  }
  const writes: Desk["writes"] = (card) => {
    const node = graph.nodes.find(({ id }) => id === card), evidenceId = node?.writes === undefined ? undefined : node.evidenceIds[0], record = evidenceId === undefined || readOnly ? null : writers?.of(evidenceId);
    return record ? { ...record, tell: (writer) => {
      writers!.tell(evidenceId!, writer);
      if (writer.me || writer.name) setNotice({ text: "‘" + node!.writes + "’ 자료를 " + (writer.me ? "내가 " + (record.spoken ? "한 말" : "쓴 글") : "‘" + writer.name + "’의 " + (record.spoken ? "말" : "글")) + "로 표시했어요. 관계도 아래 ‘보관한 자료’에서 다시 고를 수 있어요." });
    } } : null;
  };
  const desk: Desk = { editable, board, document, routeOf, participants, onChoose: choose, onSource: openSource, writes };
  const starter = <Starter editable={editable} me={!!meNode} cards={board.nodes.length} materials={materials} onMe={addMe} onLinked={addLinked} onArrange={() => arrange("나 중심")} />;
  const toolHint = readOnly ? "잠긴 사건 · 관계도 읽기 전용" : !editable ? "" : tool === "connect" ? (connectFrom ? "도착할 카드를 누르세요." : "카드에서 카드로 끌거나, 출발할 카드와 도착할 카드를 차례로 누르세요.") : tool === "group" ? "배경을 끌어서 묶음 영역을 그리세요." : tool === "person" || tool === "note" ? "놓을 자리를 누르세요."
    : link ? "이을 카드 위에서 놓으세요. 빈 곳에 놓으면 새 인물이 생겨요." : selectedNode ? "카드 옆 화살표를 끌면 다른 카드와 이어져요." : selectedEdge ? "선의 손잡이를 끌면 그 부분이 옮겨져요." : mobile ? "카드를 눌러 고르고, 고른 카드는 끌어서 옮기세요." : "끌어서 배치하고, 두 번 눌러 이름을 고치세요. Shift를 누른 채 누르면 여러 장을 골라요.";
  // What the button that takes the chosen things away does with them.
  const cards = selection?.kind === "node" ? board.nodes.filter((node) => selection.ids.includes(node.id)) : [], ownCards = cards.filter((node) => node.manual).length, mixed = ownCards > 0 && ownCards < cards.length;
  const removal = selectedGroup ? "묶음 풀기" : mixed ? "관계도에서 빼기" : selectedEdge ? (selectedEdge.manual ? "연결선 지우기" : "관계도에서 숨기기") : ownCards ? "카드 지우기" : "관계도에서 숨기기";
  const overview = loaded && lastFit.current && inSight < board.nodes.length ? "화면 밖 " + (board.nodes.length - inSight) + "장 · 전체 보기" : "";
  // The frames that take in the card that is being dragged.
  const into = new Set(dragging && gesture.current?.mode === "node" ? board.nodes.filter((node) => gesture.current!.selection?.ids.includes(node.id)).map((node) => node.groupId) : []);
  const handles = 1 / clamp(camera.scale, 0.35, 1), linkFrom = link && board.nodes.find((node) => node.id === link.from), linkOver = link?.over && board.nodes.find((node) => node.id === link.over);
  return <TypingContext.Provider value={typing}><section ref={editor} tabIndex={-1} onKeyDown={keyDown} onKeyUp={(event) => { if (event.key === " ") holdSpace(false); }} onInput={(event: FormEvent) => { typed.current = event.target; }}
    onFocus={() => { hadFocus.current = true; typed.current = null; }} onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) { hadFocus.current = false; holdSpace(false); } }}
    className={"diagram-editor" + (browsing ? " is-reading" : "") + (fullscreen ? " is-fullscreen" : "") + (tool === "select" ? "" : " is-armed") + (selection && !connectFrom ? " has-choice" : "") + (listing ? " is-listing" : "")} aria-label="관계도 편집기" data-history={historyTick}>
    <header className="diagram-header">
      <div className="min-w-0">
        {browsing ? <h2>{document.title}</h2> : <TitleField value={document.title} placeholder={TITLE} disabled={!editable} onWrite={(text) => { const next = clone(docRef.current); next.title = text.trim() ? text : TITLE; apply(next, "title"); }} />}
        <span className="diagram-save-status" role="status">{!loaded ? "불러오는 중" : saving ? "저장 중" : dirty ? "저장하지 않은 변경" : revision ? "저장됨 · v" + revision : "새 관계도"}{syncError ? " · 연결 확인 중" : ""}</span>
      </div>
      <div className="diagram-header-actions">
        {browseFirst && <button type="button" className="diagram-mode" disabled={!loaded} onClick={switchMode}>{browsing ? "관계도 편집" : "읽기 화면"}</button>}
        <DiagramFileMenu disabled={!loaded || !board.nodes.length} onPicture={(kind) => void exportPicture(kind)} onDrawio={() => void exportDrawio()} onImport={editable ? (file) => void importDrawio(file) : undefined} />
        <button type="button" onClick={() => enlarge(!fullscreen)} title={fullscreen ? "전체 화면 닫기 (Esc)" : "넓게 보기"} aria-label={fullscreen ? "전체 화면 닫기" : "전체 화면 편집"}>{fullscreen ? <Minimize2 size={18} /> : <Maximize2 size={18} />}</button>
        <Button aria-label="저장" onClick={() => void save()} disabled={!editable || !dirty || saving}><Save size={16} /><span>저장</span></Button>
      </div>
    </header>
    <div className="diagram-toolbar" role="group" aria-label="관계도 도구">
      <div className="diagram-toolset">{toolItems.map(({ id, label, Icon, key }) =>
        <button type="button" key={id} aria-label={label} title={label + " (" + key + ")"} aria-pressed={tool === id} disabled={!loaded || (!editable && !["select", "hand"].includes(id))} onClick={(event) => takeTool(id, event.detail === 0)}><Icon size={19} /><span>{label}</span></button>)}</div>
      <div className="diagram-toolset">
        <button type="button" className="diagram-list" aria-label="목록" title="카드와 연결 목록" aria-pressed={listing} onClick={() => { setListing((on) => !on); setSelection(null); }}><List size={18} /><span>목록</span></button>
        <button type="button" aria-label="실행 취소" title="실행 취소 (Ctrl+Z)" disabled={!editable || !history.current.past.length} onClick={undo}><Undo2 size={18} /></button>
        <button type="button" aria-label="다시 실행" title="다시 실행 (Ctrl+Shift+Z)" disabled={!editable || !history.current.future.length} onClick={redo}><Redo2 size={18} /></button>
        <button type="button" className="diagram-ai" disabled={!editable || !board.nodes.length} onClick={() => arrange()}><Sparkles size={16} /><span>AI 정렬</span></button>
        <button type="button" className="diagram-ai" disabled={!editable || !board.nodes.length} title={meNode ? "‘나’를 가운데 두고 역할별로 둘러 놓아요" : "연결이 가장 많은 인물을 가운데 두고 둘러 놓아요"} onClick={() => arrange("나 중심")}><CircleUserRound size={16} /><span>나 중심</span></button>
      </div>
    </div>
    {remote && <div className="diagram-banner" role="alert"><span>다른 화면에서 새 버전을 저장했어요. 여기에서 한 편집은 그대로 있어요.</span><button type="button" onClick={() => void reload()}>저장된 버전 불러오기</button></div>}
    {error && <div className="diagram-banner" role="alert"><span>{error}</span><button type="button" aria-label="오류 알림 닫기" onClick={() => setError("")}><X size={14} /></button></div>}
    <div className="diagram-body">
      <div className="diagram-stage-wrap">
        {toolHint && <p className="diagram-hint">{toolHint}</p>}
        <div className="diagram-stage" ref={stage}>
          {/* It lies over the map: a band above it would move the map each time it comes and goes. */}
          <div className="diagram-notice" role="status" ref={note}>{notice && <div className="diagram-banner is-notice"><span>{notice.text}</span><div>
            {notice.act === "undo" && editable && <button type="button" onClick={undo}>실행 취소</button>}
            {notice.act === "read" && <button type="button" disabled={saving} onClick={() => void save().then((done) => { if (done) startReading(); })}>저장하고 보기</button>}
            <button type="button" aria-label="알림 닫기" onClick={() => setNotice(null)}><X size={14} /></button></div></div>}</div>
          <svg ref={svg} width="100%" height="100%" viewBox={"0 0 " + size.width + " " + size.height} aria-label="관계도 캔버스" className={"tool-" + (spaced ? "hand" : tool)} role="application"
            onPointerDown={press} onMouseDown={(event) => { /* The browser would take the focus out of the name of a card that was just put here. */ event.preventDefault(); }} onPointerMove={movePointer} onPointerUp={(event) => endPointer(event)} onPointerCancel={(event) => endPointer(event, true)} onTouchEnd={(event) => { /* The click that would follow could land in the panel that has just come up there. */ if (event.cancelable) event.preventDefault(); }}
            onDoubleClick={doubleClick} onContextMenu={(event) => event.preventDefault()}>
            <defs>
              <Arrowheads scope={caseId} />
              <pattern data-editor-only="" id={"dots-" + caseId} width={20 * camera.scale} height={20 * camera.scale} patternUnits="userSpaceOnUse" x={camera.x} y={camera.y}><circle cx="1" cy="1" r=".7" fill="#c9d2df" /></pattern>
            </defs>
            <rect data-editor-only="grid" width="100%" height="100%" fill={!browsing && grid ? "url(#dots-" + caseId + ")" : "#ffffff"} />
            <g ref={world} data-world="" transform={"translate(" + camera.x + "," + camera.y + ") scale(" + camera.scale + ")"} fontFamily="Pretendard, 'Malgun Gothic', sans-serif">
              {document.groups.map((group) => <MapFrame key={group.id} group={group}>
                {into.has(group.id) && <rect data-editor-only="" x={group.x} y={group.y} width={group.width} height={group.height} rx="14" fill="#195bb6" fillOpacity=".07" stroke="#195bb6" strokeWidth="3" />}
                {selectedGroup === group && editable && <g data-editor-only="">
                  <rect x={group.x} y={group.y} width={group.width} height={group.height} rx="14" fill="none" stroke="#195bb6" strokeWidth="2" />
                  <g data-resize={group.id} transform={"translate(" + (group.x + group.width) + "," + (group.y + group.height) + ") scale(" + handles + ")"} style={{ cursor: "nwse-resize" }}><circle r="22" fill="transparent" /><rect x="-9" y="-9" width="18" height="18" fill="#fff" stroke="#195bb6" strokeWidth="2" rx="3" /></g>
                </g>}
              </MapFrame>)}
              {routes.map((route) => <RouteLine key={route.id} route={route} scope={caseId} selected={!!displayedEdge && routeOf.get(displayedEdge.id) === route} title={route.edges.map(edgeTitle).join("\n")} />)}
              {board.nodes.map((node, index) => <MapCard key={node.id} node={node} frame={document.groups.find((group) => group.id === node.groupId)?.label} portrait={node.portrait ?? (node.portraitEvidenceId ? sourceUrl(node.portraitEvidenceId) ?? null : null)}
                clip={"portrait-" + caseId + "-" + index} cursor={tool === "connect" ? "crosshair" : editable ? "grab" : "pointer"} picked={(selection?.kind === "node" && selection.ids.includes(node.id)) || connectFrom === node.id} />)}
              {routes.map((route) => <CaptionBox key={route.id} route={route} selected={displayedEdge?.id} movable={editable} />)}
              {editable && tool === "select" && selectedNode && !dragging && !link && <LinkHandles box={cardBox(selectedNode)} size={handles} taken={[...board.nodes.filter((node) => node !== selectedNode).map(cardBox), ...routes.filter((route) => route.caption.width).map(captionBox)]} />}
              {link && linkFrom && <LinkPreview from={cardBox(linkFrom)} to={link.to} over={linkOver ? cardBox(linkOver) : null} />}
              {editable && selectedEdge && <LineGrips route={routeOf.get(selectedEdge.id)!} size={handles} />}
              {(guides.x !== undefined || guides.y !== undefined) && <g data-editor-only="" pointerEvents="none" stroke="#59aa91" strokeWidth="1" strokeDasharray="4 4">{guides.x !== undefined && <line x1={guides.x} x2={guides.x} y1="-20000" y2="20000" />}{guides.y !== undefined && <line x1="-20000" x2="20000" y1={guides.y} y2={guides.y} />}</g>}
              {marquee && <rect data-editor-only="" x={Math.min(marquee.a.x, marquee.b.x)} y={Math.min(marquee.a.y, marquee.b.y)} width={Math.abs(marquee.a.x - marquee.b.x)} height={Math.abs(marquee.a.y - marquee.b.y)} fill="#cce9df" fillOpacity=".4" stroke="#2d8c74" strokeDasharray="5 4" />}
            </g>
          </svg>
          {!board.nodes.length && !document.groups.length && <div className="diagram-empty"><Network size={35} /><h3>사람과 사건을 한눈에</h3><p>자료에서 추출한 관계가 여기에 나타나요.<br />인물과 설명 카드를 직접 추가할 수도 있어요.</p>
            {editable && <p className="diagram-empty-actions"><button type="button" className="is-primary" onClick={addMe}>‘나’부터 시작하기</button><button type="button" onClick={() => addNode("person", viewCentre())}>첫 인물 추가</button></p>}</div>}
          {/* On a phone the zoom buttons of the reading screen stand below the map, and only this lies over it. */}
          {browsing && overview && <button type="button" className="diagram-outside" onClick={showAll}><Focus size={15} />{overview}</button>}
          <div className="diagram-camera" ref={bar} role="group" aria-label="확대와 이동">
            <button type="button" aria-label="축소" onClick={() => zoom(1 / 1.2)}><ZoomOut size={17} /></button><span>{Math.round(camera.scale * 100)}%</span><button type="button" aria-label="확대" onClick={() => zoom(1.2)}><ZoomIn size={17} /></button>
            <button type="button" className={overview ? "diagram-overview" : undefined} aria-label={overview ? undefined : "전체 맞춤"} title="전체 맞춤 (0)" onClick={showAll}><Focus size={17} />{overview && <b>{overview}</b>}</button>
            {!browsing && <button type="button" className="diagram-snap" aria-label="격자 맞춤" title="격자에 맞추기" aria-pressed={grid} onClick={() => setGrid((on) => !on)}><Grid2X2 size={16} /></button>}
          </div>
        </div>
        <DiagramLegend legend={legend} />
        {(hiddenCards > 0 || hiddenTold > 0) && <p className="diagram-hidden"><span>숨긴 {[hiddenCards ? "카드 " + hiddenCards + "장" : "", hiddenTold ? "진술 " + hiddenTold + "개" : ""].filter(Boolean).join(" · ")}</span>{editable && <button type="button" onClick={showHidden}>다시 표시</button>}</p>}
        {offMap.length > 0 && <details className="diagram-offmap"><summary>관계도에 없는 문장 {offMap.length}개</summary>
          <p>선으로 그리지 않은 내용이 있는 문장이에요. 누가 한 일인지 분명하지 않거나 사람 사이의 일이 아닌 문장이 들어 있어요. 누르면 원문이 열려요.</p>
          <ul>{offMap.map((one) => <li key={one.evidenceId + one.candidateId}><button type="button" className="diagram-offmap-quote" onClick={() => openSource(one.evidenceId)}>{one.quote}</button>
            {one.asks && onDoers && !readOnly && <WhoDidIt quote={one.quote} people={whoMay} disabled={busy} onAnswer={(doers) => onDoers(one.evidenceId, one.quote, doers)} />}</li>)}</ul></details>}
        <footer className="diagram-stage-footer"><span>{toolHint}</span><span>{shownText}</span></footer>
      </div>
      {browsing ? <ReadingPanel desk={desk} edge={displayedEdge} node={selectedNode} group={selectedGroup} onZoom={(edge) => {
        const at = routeOf.get(edge.id)!.label, scale = Math.max(camera.scale, 1.2);
        look({ scale, x: size.width / 2 - at.x * scale, y: size.height / 2 - at.y * scale });
        stage.current?.scrollIntoView({ block: "nearest" });
      }} /> : <aside className="diagram-inspector" aria-label="관계도 속성" ref={panel} onTouchEnd={tapAgain}>
        <div className="diagram-inspector-title">
          <h3 ref={heading} tabIndex={-1}>{selectedNode ? "카드 편집 · " + selectedNode.label : selectedEdge ? "연결 편집" : selectedGroup ? "묶음 편집" : cards.length ? "카드 " + cards.length + "장 선택" : "카드와 연결"}</h3>
          {(selection || listing) && <button type="button" aria-label={selection ? "선택 해제" : "목록 닫기"} onClick={() => { setSelection(null); setListing(false); }}><X size={16} /></button>}
        </div>
        {selectedNode ? <CardFields key={selectedNode.id} desk={desk} node={selectedNode} hasMe={!!meNode && meNode !== selectedNode} images={imageEvidence} act={{
          onPatch: (patch, run) => reviseNode(selectedNode.id, (own) => { Object.assign(own, patch); }, run),
          onRevise: (revise, run) => reviseNode(selectedNode.id, revise, run),
          onMove: (axis, to) => put(new Map([[selectedNode.id, { x: selectedNode.x, y: selectedNode.y, [axis]: to }]]), "place-" + axis + ":" + selectedNode.id),
          // Choosing a role gives the card that role's colour and silhouette; both can be changed afterwards.
          onRole: (role) => reviseNode(selectedNode.id, (patch) => { if (role) patch.role = role; else delete patch.role; delete patch.color; delete patch.silhouette; }),
          onPhoto: (file) => void choosePhoto(selectedNode.id, file), onTie: (to) => tie(selectedNode.id, to), onFrame: (frame) => putIntoFrame(selectedNode.id, frame),
        }}>{selectedNode.role === "me" && starter}</CardFields>
        : selectedEdge ? <LineFields key={selectedEdge.id} desk={desk} edge={selectedEdge} waiting={busy} dirty={dirty} legalHref={legalHref ?? "/cases/" + caseId + "/legal-reference"} recording={(selectedEdge.evidenceId && sourceUrl(selectedEdge.evidenceId)) || ""} act={{
          onPatch: (patch, run) => reviseEdge(selectedEdge.id, (own) => { Object.assign(own, patch); }, run),
          onRevise: (revise, run) => reviseEdge(selectedEdge.id, revise, run),
          // Choosing a kind gives the line that kind's colour.
          onRelation: (relation: DiagramRelation) => reviseEdge(selectedEdge.id, (patch) => { patch.relation = relation; delete patch.color; }),
          onShape: (route) => setShape(selectedEdge.id, route),
          onLabel: (axis, to) => { const route = routeOf.get(selectedEdge.id)!; reviseEdge(route.id, (patch) => { if (axis === "x") patch.labelX = to; else patch.labelY = to; }, "label-" + axis); },
          onStretch: (index, axis, to) => { const route = routeOf.get(selectedEdge.id)!, { a, b } = route.segments[index]; apply(bend(clone(docRef.current), route, { index, corner: false }, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, [axis]: to }), "stretch:" + route.id); },
          onLoosen: () => { const { id } = routeOf.get(selectedEdge.id)!, next = clone(docRef.current); next.edges[id] = loosened(next.edges[id]); apply(next); },
          onAccept: () => onAccept(selectedEdge.evidenceId!, selectedEdge.candidateId!),
          ...(onDoers && !readOnly && selectedEdge.evidenceId && (selectedEdge.sourceTold || selectedEdge.sourceImplied) && /^(?:violence|threat)$/.test(selectedEdge.kind) ? { people: whoMay, onDoers: (doers: string[]) => onDoers(selectedEdge.evidenceId!, selectedEdge.quote, doers) } : {}),
        }} />
        : selectedGroup ? <FrameFields key={selectedGroup.id} desk={desk} group={selectedGroup} onPatch={(patch, run) => patchGroup(selectedGroup.id, patch, run && "frame-" + run)} onPlace={(key, to) => placeFrame(selectedGroup.id, key, to)} />
        : selection ? <SeveralFields count={cards.length} disabled={!editable} onGroup={makeGroup} onAlign={(axis) => arrangeChosen(aligned, axis)} onSpread={(axis) => arrangeChosen(evenly, axis)} />
        : <>{!listing && starter}<PartsList desk={desk} onCard={(id) => { if (tool === "connect") connect(id); else choose({ kind: "node", ids: [id] }); }} />{listing && starter}</>}
        {selection && <button type="button" disabled={!editable} className="diagram-delete" onClick={removeSelection}><Trash2 size={15} />{removal}</button>}
        {mixed && <p className="diagram-note">직접 만든 카드 {ownCards}장은 지우고, 기록에서 온 카드 {cards.length - ownCards}장은 숨겨요.</p>}
        <details className="diagram-options"><summary>정렬·버전</summary>
          <label>배치 방식<select aria-label="배치 방식" value="" disabled={!editable} onChange={(event) => { if (event.target.value) arrange(event.target.value); }}><option value="">배치 선택</option>{LAYOUTS.map((name) => <option key={name}>{name}</option>)}</select></label>
          <button type="button" disabled={!editable || ![...Object.values(document.nodes), ...Object.values(document.edges)].some((patch) => patch.hidden)} onClick={showHidden}>숨긴 카드와 진술 다시 표시</button>
          <p>‘AI 정렬’은 여러 배치를 그려 보고 겹침·교차·간격을 견주어 골라요. 새 자료가 들어와도 저장한 자리는 그대로예요.</p>
          <button type="button" onClick={() => void reload()} disabled={!loaded}>저장된 버전 불러오기</button>
          <p>여기서 고치거나 더한 것은 원본 자료와 기록을 바꾸지 않아요.</p>
        </details>
        <div className="diagram-sheet-legend"><DiagramLegend legend={legend} /></div>
      </aside>}
    </div>
  </section></TypingContext.Provider>;
}
