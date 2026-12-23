import { ARROW_BACK, gripsOf, type Route } from "../../domain/services/DiagramRouting";
import { diagramColors } from "../../domain/services/DiagramDocument";
import { boardPalette, lineInk } from "../../domain/services/DiagramLayout";

export const inkOf = (color: string) => lineInk[color as keyof typeof lineInk];

const HEAD = 17;
const headId = (color: string, open: boolean, scope: string) => "arrow-" + color + (open ? "-open" : "") + "-" + scope;
/** Arrowheads for the lines of one drawing. A line stops short of its tip, so the head carries the point. */
export function Arrowheads({ scope }: { scope: string }) {
  return <>{diagramColors.flatMap((color) => [false, true].map((open) =>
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
    <path d={route.path} fill="none" stroke={ink} strokeWidth="2.6" strokeLinejoin="round" strokeLinecap={route.dashed ? "butt" : "round"}
      strokeDasharray={route.dashed ? "8 5" : undefined} markerEnd={route.directed ? "url(#" + headId(route.color, route.open, scope) + ")" : undefined} />
    {struck && <path d={`M${struck.x - 7},${struck.y - 7}l14,14M${struck.x + 7},${struck.y - 7}l-14,14`} fill="none" stroke={ink} strokeWidth="2.6" strokeLinecap="round" />}
  </g>;
}

/** What a chosen line can be taken hold of by: its stretches, and the corners of a line that is not made of elbows. `size` keeps them the same on a small map. */
export function LineGrips({ route, size }: { route: Route; size: number }) {
  return <g data-editor-only="">{gripsOf(route).map((grip, index) => {
    const elbow = route.shape === "elbow";
    return <g key={index} data-grip={index} transform={`translate(${grip.at.x},${grip.at.y}) scale(${size})`} style={{ cursor: !elbow ? "move" : grip.upright ? "ew-resize" : "ns-resize" }}>
      <circle r="15" fill="transparent" />
      {elbow ? <rect x={grip.upright ? -4 : -11} y={grip.upright ? -11 : -4} width={grip.upright ? 8 : 22} height={grip.upright ? 22 : 8} rx="4" fill="#ffffff" stroke="#195bb6" strokeWidth="2" />
        : <circle r={grip.corner ? 6.5 : 5} fill={grip.corner ? "#195bb6" : "#ffffff"} stroke={grip.corner ? "#ffffff" : "#195bb6"} strokeWidth="2" />}
    </g>;
  })}</g>;
}

/** What the statements of a line say. Two or more are listed, each with the colour of its kind. */
export function CaptionBox({ route, selected, movable }: { route: Route; selected?: string; movable: boolean }) {
  const { caption, label } = route, ink = inkOf(route.color), left = label.x - caption.width / 2, top = label.y - caption.height / 2;
  if (!caption.width) return null;
  const listed = caption.rows.length > 1, cursor = movable ? "grab" : "pointer", only = caption.rows[0];
  return <g>
    <rect data-label={route.id} x={left} y={top} width={caption.width} height={caption.height} rx="8" fill="#ffffff" stroke={ink} strokeOpacity=".45" strokeWidth="1.3" style={{ cursor }} />
    {caption.rows.map((row, index) => {
      const chosen = row.edge.id === selected, y = top + row.y, tone = inkOf(row.edge.color);
      const at = listed ? { x: left + 24, anchor: "start" as const } : { x: label.x, anchor: "middle" as const };
      return <g key={row.edge.id} data-label={row.edge.id} style={{ cursor }}>
        <title>{[row.edge.label, row.edge.detail, row.note].filter(Boolean).join(" · ")}</title>
        {listed && index > 0 && <path d={`M${left + 10},${y - 3.5}h${caption.width - 20}`} stroke={ink} strokeOpacity=".16" />}
        {listed && <rect x={left + 3} y={y - 3} width={caption.width - 6} height={row.height + 6} rx="6" fill={chosen ? boardPalette[row.edge.color as keyof typeof boardPalette].fill : "transparent"} />}
        {listed && <circle cx={left + 13} cy={y + 10} r="4" fill={row.edge.polarity === "denied" ? "#ffffff" : tone} stroke={tone} strokeWidth="1.8" />}
        {row.lines.map((line, step) => <text key={step} x={at.x} y={y + (listed ? 15.5 : 16.5) + step * (listed ? 20 : 22)} textAnchor={at.anchor} fill="#1f2937" fontSize={listed ? 15.5 : 17.5} fontWeight="700">{line}</text>)}
        {row.note && <text x={at.x} y={y + row.lines.length * (listed ? 20 : 22) + 12.5} textAnchor={at.anchor} fill={row.edge.detail ? tone : "#475569"} fontSize="13" fontWeight={row.edge.detail ? 650 : 500}>{row.note}</text>}
      </g>;
    })}
    {caption.more > 0 && <text x={left + 24} y={top + caption.height - 8} fill="#475569" fontSize="13" fontWeight="600">외 {caption.more}건</text>}
    {!listed && only.edge.id === selected && <rect data-editor-only="" pointerEvents="none" x={left} y={top} width={caption.width} height={caption.height} rx="8" fill="none" stroke={ink} strokeWidth="2.4" />}
    {listed && caption.rows.some((row) => row.edge.id === selected) && <rect data-editor-only="" pointerEvents="none" x={left} y={top} width={caption.width} height={caption.height} rx="8" fill="none" stroke={ink} strokeWidth="1.8" />}
  </g>;
}
