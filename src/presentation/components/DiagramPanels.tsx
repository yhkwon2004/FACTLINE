"use client";
import { useRef, type ReactNode } from "react";
import Link from "next/link";
import { AlignHorizontalJustifyCenter, AlignHorizontalSpaceAround, AlignVerticalJustifyCenter, AlignVerticalSpaceAround, ArrowUpRight, CircleUserRound, Group, ImagePlus, Link2, StickyNote, Undo2, UserRound, ZoomIn } from "lucide-react";
import { TOLD_AS } from "../../domain/ai/labels";
import { diagramColors, diagramRelations, diagramSilhouettes, isPlaced, type DiagramDocument, type DiagramEdgePatch, type DiagramNodePatch, type DiagramRelation, type DiagramRole } from "../../domain/services/DiagramDocument";
import { boardPalette, inkOf, tintOf, type BoardEdge, type BoardNode } from "../../domain/services/DiagramLayout";
import { noteRoles, personRoles, relationInfo, roleInfo, silhouetteLabels } from "../../domain/services/DiagramRoles";
import type { Route } from "../../domain/services/DiagramRouting";
import type { Writer } from "../../domain/services/RelationshipGraph";
import { AudioTranscript } from "./AudioTranscript";
import { WhoDidIt } from "./WhoDidIt";
import { NumberField, TextField } from "./DiagramFields";
import { WriterChoice } from "./WriterChoice";
import { Silhouette } from "./DiagramSilhouette";
import { Button, Field } from "./UI";

export type Selection = { kind: "node" | "edge" | "group"; ids: string[] } | null;
type Frame = DiagramDocument["groups"][number];
type Stored = Array<{ id: string; name: string }>;
/** The map as the panels beside it see it, and what they can do to it. */
export type Desk = {
  editable: boolean;
  board: { nodes: BoardNode[]; edges: BoardEdge[] };
  document: DiagramDocument;
  /** The line each statement is drawn on. */
  routeOf: Map<string, Route>;
  /** Who did it to whom, as far as the statement says. */
  participants: (edge: BoardEdge) => string;
  /** Selects something from a list, which also brings it into sight. */
  onChoose: (picked: Selection) => void;
  onSource: (evidenceId: string) => void;
  /** The record a card stands for the writer of, whom nobody has named yet, and what to do when the user says who it is. */
  writes: (card: string) => { spoken: boolean; writer?: Writer; tell: (writer: Writer) => void } | null;
};
const FAR = 19000;
const colorNames = { mint: "초록", slate: "회색", blue: "파랑", rose: "빨강", amber: "노랑", violet: "보라", teal: "청록", orange: "주황" };
const quoted = (text: string) => "‘" + text + "’";

function Colors({ value, disabled, onChange }: { value: string; disabled: boolean; onChange: (color: Frame["color"]) => void }) {
  return <div className="diagram-swatches" role="group" aria-label="색상">{diagramColors.map((color) =>
    <button type="button" key={color} title={colorNames[color]} aria-label={colorNames[color] + " 색상"} aria-pressed={value === color} disabled={disabled} style={{ background: boardPalette[color].fill, borderColor: boardPalette[color].stroke }} onClick={() => onChange(color)} />)}</div>;
}

/** Asks who the one is that a record only calls "저". */
function Unnamed({ desk, node }: { desk: Desk; node: BoardNode }) {
  const record = desk.writes(node.id);
  return record && <WriterChoice writer={record.writer} spoken={record.spoken} onChange={record.tell} />;
}

/** The statement or the card that is being read, with what the record says of it. */
export function ReadingPanel({ desk, edge, node, group, onZoom }: { desk: Desk; edge: BoardEdge | null; node: BoardNode | null; group: Frame | null; onZoom: (edge: BoardEdge) => void }) {
  const { board, participants, onChoose } = desk, titled = (one: BoardEdge) => participants(one) + (one.label ? " · " + one.label : "");
  // What the user wrote on the map does not stand under the heading of the record.
  const said = edge?.reworded ?? edge;
  return <aside className="relation-reader" aria-label="관계 원문">
    <label>연결 살펴보기<select aria-label="확인할 연결" value={edge?.id ?? ""} onChange={(event) => onChoose({ kind: "edge", ids: [event.target.value] })}>
      <option value="" disabled>연결을 선택하세요</option>
      {board.edges.map((one) => <option key={one.id} value={one.id}>{titled(one)}</option>)}
    </select></label>
    {edge && said ? <div aria-live="polite">
      <p className="relation-kind">{edge.manual ? "직접 작성" : TOLD_AS[edge.polarity]}</p>
      <h3>{participants(edge)}</h3>
      <p className="relation-summary"><strong>{said.label}</strong>{said.detail && <span>{said.detail}</span>}</p>
      {edge.reworded && <p className="relation-reworded"><b>문구 고침</b>{edge.label || edge.detail ? "관계도에는 " + quoted([edge.label, edge.detail].filter(Boolean).join(" · ")) + "라고 고쳐 적었어요." : "관계도에서는 문구를 비웠어요."}</p>}
      {edge.quote && <blockquote>{edge.quote}</blockquote>}
      <div className="relation-actions">
        {edge.evidenceId && <button type="button" onClick={() => desk.onSource(edge.evidenceId!)}>근거 원문 보기 <ArrowUpRight size={15} /></button>}
        <button type="button" onClick={() => onZoom(edge)}><ZoomIn size={15} />설명 확대</button>
      </div>
    </div> : node ? <div aria-live="polite">
      {node.role && <p className="relation-kind">{roleInfo[node.role].label}{node.role === "me" ? "" : " · 내가 고른 역할"}</p>}
      <h3>{node.label}</h3><p>{node.subtitle}</p>
      <Unnamed desk={desk} node={node} />
      {board.edges.filter((one) => one.source === node.id || one.target === node.id).map((one) =>
        <button type="button" key={one.id} className="relation-neighbour" onClick={() => onChoose({ kind: "edge", ids: [one.id] })}>{titled(one)}</button>)}
    </div> : <p>{group ? group.label + " · " : ""}연결선을 선택해 원문을 확인하세요.</p>}
  </aside>;
}

export type CardActions = {
  /** `run` names what is changed little by little, which is one step to undo. */
  onPatch: (patch: Partial<DiagramNodePatch>, run?: string) => void;
  /** Changes the patch freely: a key that is deleted falls back to what the role or the kind of the card gives. */
  onRevise: (revise: (patch: DiagramNodePatch) => void, run?: string) => void;
  onMove: (axis: "x" | "y", to: number) => void;
  onRole: (role?: DiagramRole) => void;
  onPhoto: (file?: File) => void;
  onTie: (to: string) => void;
  /** Puts the card into a frame, or takes it out of the one it is in. */
  onFrame: (frame: string | null) => void;
};
/** What can be changed of a card. */
export function CardFields({ desk, node, hasMe, images, act, children }: { desk: Desk; node: BoardNode; /** Whether another card is "나". */ hasMe: boolean; images: Stored; act: CardActions; children?: ReactNode }) {
  const photo = useRef<HTMLInputElement>(null), { editable, board, document } = desk, pictured = !!(node.portrait || node.portraitEvidenceId);
  const roles = node.kind === "note" ? noteRoles : node.kind === "organization" ? personRoles.filter((role) => role !== "me") : personRoles;
  return <div className="diagram-fields">{children}
    <Unnamed desk={desk} node={node} />
    <TextField label="표시 이름" value={node.label} placeholder={node.originalLabel} maxLength={80} disabled={!editable} onWrite={(text) => act.onRevise((patch) => { if (text.trim() && text !== node.originalLabel) patch.label = text; else delete patch.label; }, "name")} />
    <TextField label="설명" name="카드 설명" long value={node.subtitle} maxLength={240} disabled={!editable} onWrite={(text) => act.onRevise((patch) => { if (text !== node.originalSubtitle) patch.subtitle = text; else delete patch.subtitle; }, "said")} />
    {board.nodes.length > 1 && <Field label="다른 카드와 잇기"><select aria-label="다른 카드와 잇기" value="" disabled={!editable} onChange={(event) => act.onTie(event.target.value)}>
      <option value="" disabled>이을 카드를 고르세요</option>
      {board.nodes.filter((one) => one.id !== node.id).map((one) => <option key={one.id} value={one.id}>{one.label}</option>)}
    </select></Field>}
    <Field label="모양"><select aria-label="모양" value={node.kind} disabled={!editable} onChange={(event) => act.onPatch({ shape: event.target.value as BoardNode["kind"] })}><option value="person">인물 카드</option><option value="organization">기관 카드</option><option value="note">설명 카드</option></select></Field>
    <Colors value={node.color} disabled={!editable} onChange={(color) => act.onPatch({ color })} />
    <div className="diagram-choice"><p>역할</p><div className="diagram-roles" role="group" aria-label="역할">{roles.map((role) =>
      <button type="button" key={role} aria-pressed={node.role === role} disabled={!editable || (role === "me" && hasMe)} title={role === "me" && hasMe ? "‘나’ 카드는 하나만 둘 수 있어요" : undefined}
        style={{ borderColor: inkOf(roleInfo[role].color), background: node.role === role ? tintOf(roleInfo[role].color) : undefined }} onClick={() => act.onRole(node.role === role ? undefined : role)}>{roleInfo[role].label}</button>)}</div></div>
    {node.kind === "person" && <>
      <div className="diagram-choice"><p>실루엣</p><div className="diagram-silhouettes" role="group" aria-label="실루엣">{diagramSilhouettes.map((kind) =>
        <button type="button" key={kind} aria-label={silhouetteLabels[kind] + " 실루엣"} title={silhouetteLabels[kind]} aria-pressed={node.silhouette === kind} disabled={!editable} onClick={() => act.onPatch({ silhouette: kind })}>
          <svg viewBox="-26 -26 52 52" width="38" height="38" aria-hidden="true"><circle r="26" fill={tintOf(node.color)} /><Silhouette kind={kind} ink={inkOf(node.color)} /></svg></button>)}</div></div>
      <div className="diagram-choice"><p>인물 사진</p>
        <div className="diagram-photo"><input ref={photo} type="file" accept="image/*" hidden aria-label="인물 사진 파일" onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; act.onPhoto(file); }} />
          <button type="button" disabled={!editable} onClick={() => photo.current?.click()}><ImagePlus size={15} />{pictured ? "다른 사진 올리기" : "사진 올리기"}</button>
          {pictured && <button type="button" disabled={!editable} onClick={() => act.onRevise((patch) => { patch.portrait = null; patch.portraitEvidenceId = null; })}>실루엣으로 되돌리기</button>}</div>
        {images.length > 0 && <select aria-label="보관한 사진에서 고르기" value={node.portraitEvidenceId ?? ""} disabled={!editable} onChange={(event) => act.onRevise((patch) => { patch.portraitEvidenceId = event.target.value || null; patch.portrait = null; })}>
          <option value="">보관한 사진에서 고르기</option>{images.map((image) => <option key={image.id} value={image.id}>{image.name}</option>)}</select>}
        <p className="diagram-note">올린 사진은 작게 줄여 이 관계도에만 저장해요. 증거 자료로 등록되지 않아요.</p></div>
    </>}
    <Field label="소속 묶음"><select aria-label="소속 묶음" value={node.groupId ?? ""} disabled={!editable} onChange={(event) => act.onFrame(event.target.value || null)}><option value="">묶음 없음</option>{document.groups.map((group) => <option key={group.id} value={group.id}>{group.label}</option>)}</select></Field>
    <div className="diagram-position">{(["x", "y"] as const).map((axis) => <NumberField key={axis} label={axis.toUpperCase()} name={axis.toUpperCase() + " 좌표"} value={node[axis]} min={-FAR} max={FAR} disabled={!editable} onWrite={(to) => act.onMove(axis, to)} />)}</div>
    <p className="diagram-note">{node.manual ? "직접 만든 카드예요. 기록에서 확인한 사실과 구분해 주세요." : "기록에 나온 이름: " + node.originalLabel + ". 표시 이름을 바꿔도 기록은 그대로예요."}{" 역할·실루엣·사진은 내가 고른 표시이며, 기록의 내용이나 책임을 판단하지 않아요."}</p>
  </div>;
}

export type LineActions = {
  onPatch: (patch: Partial<DiagramEdgePatch>, run?: string) => void;
  onRevise: (revise: (patch: DiagramEdgePatch) => void, run?: string) => void;
  onRelation: (relation: DiagramRelation) => void;
  onShape: (route: "elbow" | "straight") => void;
  /** Puts the caption of the drawn line somewhere else. */
  onLabel: (axis: "x" | "y", to: number) => void;
  /** Moves the longest stretch of an elbow line. */
  onStretch: (index: number, axis: "x" | "y", to: number) => void;
  onLoosen: () => void;
  onAccept: () => void;
  /** Who did it, where the sentence of the line does not say: whom the user may name, and what becomes of the answer. */
  people?: string[];
  onDoers?: (doers: string[]) => void;
};
/** What can be changed of a line, and the record it goes back to. */
export function LineFields({ desk, edge, waiting, dirty, legalHref, recording, act }: { desk: Desk; edge: BoardEdge; waiting: boolean; dirty: boolean; legalHref: string; recording: string; act: LineActions }) {
  const { editable, document } = desk, route = desk.routeOf.get(edge.id)!, patch = document.edges[edge.id], drawn = document.edges[route.id];
  const lengths = route.segments.map(({ a, b }) => Math.hypot(a.x - b.x, a.y - b.y)), longest = lengths.indexOf(Math.max(...lengths)), { a, b } = route.segments[longest], along = a.x === b.x ? "x" as const : "y" as const;
  // A statement whose words are taken away, or typed back, shows the words of its record.
  const told = edge.reworded ?? edge, word = (key: "label" | "detail") => (text: string) => act.onRevise((next) => { if (edge.manual || (text.trim() && text !== told[key])) next[key] = text; else delete next[key]; }, key);
  return <div className="diagram-fields">
    <p className="diagram-connection-names">{desk.participants(edge)}</p>
    <TextField label="행위·관계" value={edge.label} placeholder={edge.reworded?.label || "예: 돈을 빌려줌"} maxLength={120} disabled={!editable} onWrite={word("label")} />
    <TextField label="금액·부연 설명" value={edge.detail} placeholder={edge.reworded?.detail} maxLength={160} disabled={!editable} onWrite={word("detail")} />
    {edge.reworded && <button type="button" className="diagram-loosen" disabled={!editable} onClick={() => act.onRevise((next) => { delete next.label; delete next.detail; })}><Undo2 size={14} />원래 문구로</button>}
    <Field label="관계 종류"><select aria-label="관계 종류" value={edge.relation} disabled={!editable} onChange={(event) => act.onRelation(event.target.value as DiagramRelation)}>{diagramRelations.map((kind) => <option key={kind} value={kind}>{relationInfo[kind].label}</option>)}</select></Field>
    <Colors value={edge.color} disabled={!editable} onChange={(color) => act.onPatch({ color })} />
    <Field label="연결선 모양"><select aria-label="연결선 모양" value={edge.route} disabled={!editable} onChange={(event) => act.onShape(event.target.value as "elbow" | "straight")}><option value="elbow">꺾은선</option><option value="straight">직선</option></select></Field>
    {(patch?.apart || route.edges.length > 1) && <label className="diagram-check"><input type="checkbox" checked={!!patch?.apart} disabled={!editable} onChange={(event) => act.onPatch({ apart: event.target.checked })} />이 진술만 다른 선으로 그리기</label>}
    <p className="diagram-note">선에 보이는 손잡이를 끌면 그 부분이 옮겨지고, 문구는 끌어서 놓은 자리에 남아요.</p>
    {isPlaced(drawn) && <button type="button" className="diagram-loosen" disabled={!editable} onClick={act.onLoosen}><Undo2 size={14} />선과 문구를 자동 위치로</button>}
    <details className="diagram-options"><summary>문구·꺾임 위치</summary><div className="diagram-position">
      {(["x", "y"] as const).map((axis) => <NumberField key={axis} label={"문구 " + axis.toUpperCase()} name={"문구 " + axis.toUpperCase() + " 좌표"} value={(axis === "x" ? drawn?.labelX : drawn?.labelY) ?? route.label[axis]} min={-FAR} max={FAR} disabled={!editable} onWrite={(to) => act.onLabel(axis, to)} />)}
      {edge.route === "elbow" && <NumberField key={"stretch-" + along} label={"긴 구간 " + along.toUpperCase()} name={"긴 구간 " + along.toUpperCase() + " 좌표"} value={a[along]} min={-FAR} max={FAR} disabled={!editable} onWrite={(to) => act.onStretch(longest, along, to)} />}
    </div></details>
    <div className="diagram-source"><strong>{edge.manual ? "직접 작성 · 근거 미연결" : TOLD_AS[edge.polarity] + " · " + (edge.confirmed ? "사용자 확인" : "자동 추출")}</strong>
      {edge.quote ? <><blockquote>{edge.quote}</blockquote><p>문구와 색을 바꿔도 원문과 확인 상태는 그대로예요.</p></> : <p>직접 그은 선은 원문에서 확인한 사실로 다루지 않아요.</p>}
      {act.onDoers && <div className="diagram-doer"><p>{edge.sourceTold ? "누가 했는지는 문장에 없고, 내가 알려 준 사람이에요." : "누가 했는지는 문장에 없어서 앞뒤 말로 이었어요(추정)."}</p>
        <WhoDidIt key={edge.id} quote={edge.quote} people={act.people ?? []} prompt={edge.sourceTold ? "다른 사람으로" : "다른 사람이면"} disabled={waiting} onAnswer={act.onDoers} />
        {edge.sourceTold && <button type="button" className="diagram-loosen" disabled={waiting} onClick={() => act.onDoers!([])}><Undo2 size={14} />알려 준 내용 지우기</button>}</div>}
      {edge.evidenceId && <button type="button" className="diagram-source-open" onClick={() => desk.onSource(edge.evidenceId!)}>근거 원문 보기 <ArrowUpRight size={13} /></button>}
      {edge.evidenceId && edge.candidateId && !edge.confirmed && <><Button disabled={waiting || dirty} onClick={act.onAccept}>원문 확인·반영</Button>{dirty && <p>관계도 편집을 저장하면 누를 수 있어요.</p>}</>}
      {edge.audioRange && edge.evidenceId && <AudioTranscript src={recording} segments={[{ ...edge.audioRange, text: "근거 녹음 재생" }]} />}
    </div>
    <Link href={legalHref} className="diagram-legal">법령·판례 보기 <ArrowUpRight size={14} /></Link>
  </div>;
}

/** What can be changed of a frame. */
export function FrameFields({ desk, group, onPatch, onPlace }: { desk: Desk; group: Frame; onPatch: (patch: Partial<Frame>, run?: string) => void; onPlace: (key: "x" | "y" | "width" | "height", to: number) => void }) {
  const names = { x: "X", y: "Y", width: "너비", height: "높이" }, spoken = { x: "묶음 X 좌표", y: "묶음 Y 좌표", width: "묶음 너비", height: "묶음 높이" }, least = { x: -FAR, y: -FAR, width: 180, height: 150 }, most = { x: FAR, y: FAR, width: 10000, height: 10000 };
  return <div className="diagram-fields">
    <TextField label="묶음 이름" value={group.label} placeholder="관계 묶음" maxLength={80} disabled={!desk.editable} onWrite={(text) => onPatch({ label: text.trim() ? text : "관계 묶음" }, "name")} />
    <Colors value={group.color} disabled={!desk.editable} onChange={(color) => onPatch({ color })} />
    <details className="diagram-options"><summary>크기·위치</summary><div className="diagram-position">{(["x", "y", "width", "height"] as const).map((key) =>
      <NumberField key={key} label={names[key]} name={spoken[key]} value={group[key]} min={least[key]} max={most[key]} disabled={!desk.editable} onWrite={(to) => onPlace(key, to)} />)}</div></details>
    <p className="diagram-note">묶음을 옮기면 그 안의 카드가 함께 움직여요. 카드를 끌어 넣거나 밖으로 꺼낼 수 있고, 오른쪽 아래 손잡이로 크기를 바꿔요.</p>
  </div>;
}

/** What can be done with several cards at once. */
export function SeveralFields({ count, disabled, onGroup, onAlign, onSpread }: { count: number; disabled: boolean; onGroup: () => void; onAlign: (axis: "x" | "y") => void; onSpread: (axis: "x" | "y") => void }) {
  return <div className="diagram-fields"><p>한꺼번에 옮기거나 줄을 맞출 수 있어요. Shift를 누른 채 누르면 더 고르거나 빼요.</p>
    <Button disabled={disabled} variant="outline" onClick={onGroup}><Group size={16} />묶음 만들기</Button>
    <div className="diagram-align">
      <button type="button" disabled={disabled} onClick={() => onAlign("x")}><AlignHorizontalJustifyCenter size={16} />세로 정렬</button>
      <button type="button" disabled={disabled} onClick={() => onAlign("y")}><AlignVerticalJustifyCenter size={16} />가로 정렬</button>
      {count > 2 && <><button type="button" disabled={disabled} onClick={() => onSpread("x")}><AlignHorizontalSpaceAround size={16} />가로 간격 맞춤</button>
        <button type="button" disabled={disabled} onClick={() => onSpread("y")}><AlignVerticalSpaceAround size={16} />세로 간격 맞춤</button></>}
    </div>
  </div>;
}

const STARTER_ROLES: DiagramRole[] = ["perpetrator", "victim", "witness", "helper", "related", "evidence", "incident"];
/** Drawing a map that starts from "나". */
export function Starter({ editable, me, cards, materials, onMe, onLinked, onArrange }: { editable: boolean; me: boolean; cards: number; materials: Stored; onMe: () => void; onLinked: (role: DiagramRole, label?: string, subtitle?: string) => void; onArrange: () => void }) {
  return <div className="diagram-starter"><h4><CircleUserRound size={15} />나와 연결해 그리기</h4>
    {me ? <p>‘나’와 이어질 카드를 고르면 선으로 이어서 놓아요.</p> : <button type="button" className="diagram-starter-me" disabled={!editable} onClick={onMe}>‘나’ 카드 놓기</button>}
    <div className="diagram-starter-roles" role="group" aria-label="나와 연결할 카드 추가">{STARTER_ROLES.map((role) => <button type="button" key={role} disabled={!editable} onClick={() => onLinked(role)}><i style={{ background: inkOf(roleInfo[role].color) }} />{roleInfo[role].label}</button>)}</div>
    {materials.length > 0 && <select aria-label="보관한 자료를 증거 카드로 추가" value="" disabled={!editable} onChange={(event) => { const file = materials.find((one) => one.id === event.target.value); if (file) onLinked("evidence", file.name, "보관한 자료"); }}><option value="">보관한 자료를 증거 카드로…</option>{materials.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}</select>}
    <button type="button" className="diagram-starter-arrange" disabled={!editable || cards < 2} onClick={onArrange}>{me ? "‘나’ 중심으로 정리" : "가운데 인물 중심으로 정리"}</button>
    <small>역할은 내가 직접 고른 표시예요. 기록의 내용이나 책임을 판단하지 않아요.</small></div>;
}

/** Everything that is on the map, to choose from without a pointer on it. */
export function PartsList({ desk, onCard }: { desk: Desk; onCard: (id: string) => void }) {
  const { board, document, participants, onChoose } = desk;
  return <div className="diagram-layers">
    <p className="sr-only">카드와 연결선을 골라 편집하세요. 관계도에서 Shift를 누른 채 누르거나 빈 곳을 끌면 카드 여러 장을 고를 수 있어요.</p>
    {document.groups.map((group) => <button type="button" key={group.id} onClick={() => onChoose({ kind: "group", ids: [group.id] })}><Group size={14} /><span>{group.label}</span></button>)}
    {board.nodes.map((node) => <button type="button" key={node.id} onClick={() => onCard(node.id)}>{node.kind === "person" ? <UserRound size={14} /> : <StickyNote size={14} />}<span>{node.label}</span></button>)}
    {board.edges.map((edge) => <button type="button" key={edge.id} onClick={() => onChoose({ kind: "edge", ids: [edge.id] })}><Link2 size={14} /><span>{edge.label || "문구 없는 연결"}<small>{participants(edge)}</small></span></button>)}
  </div>;
}
