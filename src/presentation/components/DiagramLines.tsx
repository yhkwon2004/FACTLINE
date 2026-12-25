import { ARROW_BACK, badgeWidth, dashedLength, DASHES, gripsOf, GUESS, indentOf, MIXED, moreText, type Rect, type Route } from "../../domain/services/DiagramRouting";
import type { CardSide } from "../../domain/services/DiagramRoles";
import { diagramColors } from "../../domain/services/DiagramDocument";
import { inkOf, tintOf } from "../../domain/services/DiagramLayout";
import { marksOf } from "../../domain/services/DiagramText";

const HEAD = 17;
const headId = (color: string, open: boolean, scope: string) => "arrow-" + color + (open ? "-open" : "") + "-" + scope;
/** Arrowheads for the lines of one drawing. A line stops short of its tip, so the head carries the point. */
export function Arrowheads({ scope }: { scope: string }) {
  return <>{[...diagramColors, MIXED].flatMap((color) => [false, true].map((open) =>
    <marker key={color + open} id={headId(color, open, scope)} viewBox="0 0 16 16" markerUnits="userSpaceOnUse" markerWidth={HEAD} markerHeight={HEAD} refX={15 - (ARROW_BACK * 16) / HEAD} refY="8" orient="auto">
      {open
        ? <path d="M2 2.4 L14 8 L2 13.6 Z" fill="#ffffff" stroke={inkOf(color)} strokeWidth="1.9" strokeLinejoin="round" />
        : <path d="M1.4 1.4 L15 8 L1.4 14.6 L4.4 8 Z" fill={inkOf(color)} />}
    </marker>))}</>;
}

/** One line of the map: its shape, its arrowhead, and a cross where every statement of it says that it did not happen. */
export function RouteLine({ route, scope, selected, title }: { route: Route; scope: string; selected: boolean; title: string }) {
  const ink = inkOf(route.color), { struck } = route;
  return <g data-edge={route.id} style={{ cursor: "pointer" }}>
    <title>{title}</title>
    <path d={route.path} fill="none" stroke="transparent" strokeWidth="20" data-editor-only="" />
    {selected && <path data-editor-only="" d={route.path} fill="none" stroke={ink} strokeOpacity=".16" strokeWidth="11" strokeLinejoin="round" strokeLinecap="round" />}
    {route.pieces.map(({ path, length, head }, index) => <path key={index} d={path} fill="none" stroke={ink} strokeWidth={route.dashed ? 2.5 : 3.1} strokeLinejoin="round"
      pathLength={route.dashed ? dashedLength(length) : undefined} strokeDasharray={route.dashed ? DASHES : undefined} markerEnd={route.directed && head ? "url(#" + headId(route.color, route.open, scope) + ")" : undefined} />)}
    {struck && <path d={`M${struck.x - 7},${struck.y - 7}l14,14M${struck.x + 7},${struck.y - 7}l-14,14`} fill="none" stroke={ink} strokeWidth="2.6" strokeLinecap="round" />}
    {route.anchor && <line aria-hidden="true" pointerEvents="none" x1={route.anchor.x} y1={route.anchor.y} x2={route.label.x} y2={route.label.y} stroke={ink} strokeWidth="1.3" strokeOpacity=".55" />}
  </g>;
}

/** What a chosen line can be taken hold of by: its stretches, and the corners of a line that is not made of elbows. `size` keeps them the same on a small map. */
export function LineGrips({ route, size }: { route: Route; size: number }) {
  return <g data-editor-only="">{gripsOf(route).map((grip, index) => {
    const elbow = route.shape === "elbow";
    return <g key={index} data-grip={index} transform={`translate(${grip.at.x},${grip.at.y}) scale(${size})`} style={{ cursor: !elbow ? "move" : grip.upright ? "ew-resize" : "ns-resize" }}>
      <circle className="diagram-grab" r="15" fill="transparent" />
      {elbow ? <rect x={grip.upright ? -4 : -11} y={grip.upright ? -11 : -4} width={grip.upright ? 8 : 22} height={grip.upright ? 22 : 8} rx="4" fill="#ffffff" stroke="#195bb6" strokeWidth="2" />
        : <circle r={grip.corner ? 6.5 : 5} fill={grip.corner ? "#195bb6" : "#ffffff"} stroke={grip.corner ? "#ffffff" : "#195bb6"} strokeWidth="2" />}
    </g>;
  })}</g>;
}

const SIDES: Array<{ side: CardSide; name: string; turn: number }> = [{ side: "right", name: "오른쪽", turn: 0 }, { side: "bottom", name: "아래쪽", turn: 90 }, { side: "left", name: "왼쪽", turn: 180 }, { side: "top", name: "위쪽", turn: 270 }];
/** Where the handle on one side of a card stands. */
const besideCard = (box: Rect, side: CardSide, out: number) => ({
  x: side === "left" ? box.left - out : side === "right" ? box.right + out : (box.left + box.right) / 2,
  y: side === "top" ? box.top - out : side === "bottom" ? box.bottom + out : (box.top + box.bottom) / 2,
});
/** An arrow on each side of a chosen card: dragged to another card it ties the two, let go elsewhere or only pressed it makes a new card there. A side has none where it would lie on something else that can be pressed. */
export function LinkHandles({ box, size, taken }: { box: Rect; size: number; taken: Rect[] }) {
  return <g data-editor-only="">{SIDES.map(({ side, name, turn }) => {
    const at = besideCard(box, side, 10 + 13 * size), reach = 17 * size;
    if (taken.some((one) => Math.hypot(Math.max(one.left - at.x, 0, at.x - one.right), Math.max(one.top - at.y, 0, at.y - one.bottom)) < reach)) return null;
    return <g key={side} data-link={side} transform={`translate(${at.x},${at.y}) scale(${size})`} style={{ cursor: "crosshair" }}>
      <title>{name + "으로 끌어 다른 카드에 이으세요. 누르면 새 인물이 이어져요."}</title>
      <circle className="diagram-grab" r="17" fill="transparent" />
      <circle r="10" fill="#ffffff" stroke="#195bb6" strokeWidth="1.8" />
      <path d="M-4.2 0H3.6M.4 -3.6L4 0L.4 3.6" transform={`rotate(${turn})`} fill="none" stroke="#195bb6" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
    </g>;
  })}</g>;
}

/** A line while it is drawn from a card to the pointer, with an outline round the card it would be tied to. */
export function LinkPreview({ from, to, over }: { from: Rect; to: { x: number; y: number }; over: Rect | null }) {
  const middle = (box: Rect) => ({ x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 });
  /** Where the way from the middle of a card to `goal` leaves the card. */
  const edge = (box: Rect, goal: { x: number; y: number }) => {
    const { x, y } = middle(box), dx = goal.x - x, dy = goal.y - y;
    const t = Math.min(1, dx ? (box.right - x + 4) / Math.abs(dx) : Infinity, dy ? (box.bottom - y + 4) / Math.abs(dy) : Infinity);
    return { x: x + dx * t, y: y + dy * t };
  };
  const goal = over ? middle(over) : to, a = edge(from, goal), b = over ? edge(over, middle(from)) : to, angle = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
  return <g data-editor-only="" pointerEvents="none">
    {over && <rect x={over.left - 5} y={over.top - 5} width={over.right - over.left + 10} height={over.bottom - over.top + 10} rx="18" fill="#195bb6" fillOpacity=".08" stroke="#195bb6" strokeWidth="2.5" />}
    <path d={`M${a.x},${a.y}L${b.x},${b.y}`} stroke="#195bb6" strokeWidth="2.6" strokeDasharray="7 5" />
    <path d="M-13 -6.5L1 0L-13 6.5L-10 0Z" transform={`translate(${b.x},${b.y}) rotate(${angle})`} fill="#195bb6" />
    {!over && <rect x={to.x - 90} y={to.y - 66} width="180" height="108" rx="14" fill="#ffffff" fillOpacity=".5" stroke="#195bb6" strokeOpacity=".45" strokeDasharray="6 5" />}
  </g>;
}

/** The number of a statement in the list that is printed with the map, `room` wide with the space round it. */
function Badge({ number, x, y, room, color }: { number: number; x: number; y: number; room: number; color: string }) {
  const width = badgeWidth(number), left = x + (room - width) / 2;
  return <g><rect x={left} y={y} width={width} height="20" rx="10" fill={color} /><text x={left + width / 2} y={y + 14.6} textAnchor="middle" fill="#ffffff" fontSize="13" fontWeight="700">{number}</text></g>;
}

/** What the statements of a line say. Two or more are listed, each with the colour of its kind. */
export function CaptionBox({ route, selected, movable }: { route: Route; selected?: string; movable: boolean }) {
  const { caption, label } = route, ink = inkOf(route.color), left = label.x - caption.width / 2, top = label.y - caption.height / 2;
  if (!caption.width) return null;
  const listed = caption.rows.length > 1, indent = indentOf(caption), cursor = movable ? "grab" : "pointer", only = caption.rows[0], guessed = <tspan fill="#64748b" fontWeight="600">{GUESS}</tspan>;
  return <g>
    <rect data-label={route.id} x={left} y={top} width={caption.width} height={caption.height} rx="8" fill="#ffffff" stroke={ink} strokeOpacity=".45" strokeWidth="1.3" style={{ cursor }} />
    {caption.rows.map((row, index) => {
      const chosen = row.edge.id === selected, y = top + row.y, tone = inkOf(row.edge.color);
      const at = listed ? { x: left + indent, anchor: "start" as const } : { x: label.x + (indent - 12) / 2, anchor: "middle" as const };
      return <g key={row.edge.id} data-label={row.edge.id} style={{ cursor }}>
        <title>{[row.edge.label, row.edge.detail, ...marksOf(row.edge), row.guess ? "문장에 없는 사람을 앞뒤 말로 이음(추정)" : ""].filter(Boolean).join(" · ")}</title>
        {listed && index > 0 && <path d={`M${left + 10},${y - 3.5}h${caption.width - 20}`} stroke={ink} strokeOpacity=".16" />}
        {listed && <rect data-editor-only="" x={left + 3} y={y - 3} width={caption.width - 6} height={row.height + 6} rx="6" fill={chosen ? tintOf(row.edge.color) : "transparent"} />}
        {row.edge.number ? <Badge number={row.edge.number} x={left + (listed ? 8 : caption.width > caption.tab + 14 ? 10 : 7)} y={caption.width > caption.tab + 14 ? y : top + 6} room={caption.tab} color={tone} /> : listed && <circle cx={left + 13} cy={y + 10} r="4.4" fill={tone} />}
        {row.lines.map((line, step) => <text key={step} x={at.x} y={y + (listed ? 15.5 : 16.5) + step * (listed ? 20 : 22)} textAnchor={at.anchor} fill="#1f2937" fontSize={listed ? 15.5 : 17.5} fontWeight="700">{line}{row.guess && step === row.lines.length - 1 && guessed}</text>)}
        {row.note && <text x={at.x} y={y + row.lines.length * (listed ? 20 : 22) + 14.5} textAnchor={at.anchor} fill={row.edge.detail ? tone : "#475569"} fontSize="15" fontWeight={row.edge.detail ? 650 : 550}>{row.note}{row.guess && !row.lines.length && guessed}</text>}
      </g>;
    })}
    {caption.more > 0 && <text x={left + indent} y={top + caption.height - 7} fill="#475569" fontSize="14.5" fontWeight="600">{moreText(route.edges, caption.rows.length)}</text>}
    {!listed && only.edge.id === selected && <rect data-editor-only="" pointerEvents="none" x={left} y={top} width={caption.width} height={caption.height} rx="8" fill="none" stroke={ink} strokeWidth="2.4" />}
    {listed && caption.rows.some((row) => row.edge.id === selected) && <rect data-editor-only="" pointerEvents="none" x={left} y={top} width={caption.width} height={caption.height} rx="8" fill="none" stroke={ink} strokeWidth="1.8" />}
  </g>;
}
