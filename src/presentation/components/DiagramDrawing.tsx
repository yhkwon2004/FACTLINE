import type { ReactNode } from "react";
import { Building2, FileText, Flag, Layers, Paperclip, UserRound } from "lucide-react";
import type { DiagramDocument } from "../../domain/services/DiagramDocument";
import { frameLook, inkOf, rimOf, tintOf, type BoardNode } from "../../domain/services/DiagramLayout";
import { cardText } from "../../domain/services/DiagramRouting";
import { roleInfo } from "../../domain/services/DiagramRoles";
import { wrapDiagramText } from "../../domain/services/DiagramText";
import { Silhouette } from "./DiagramSilhouette";

/** A frame round cards that belong together. */
export function MapFrame({ group, children }: { group: DiagramDocument["groups"][number]; children?: ReactNode }) {
  const { ink, rim, fill } = frameLook(group.color);
  return <g data-group={group.id}>
    <rect x={group.x} y={group.y} width={group.width} height={group.height} rx="14" fill={fill} stroke={rim} strokeWidth="1.4" />
    <path d={`M${group.x + 16},${group.y + 48}h${group.width - 32}`} fill="none" stroke={rim} strokeOpacity=".7" />
    <Layers x={group.x + 18} y={group.y + 13} width={21} height={21} stroke={ink} strokeWidth={2.2} />
    <text x={group.x + 49} y={group.y + 32} fill={ink} fontSize="20" fontWeight="750">
      {wrapDiagramText(group.label, Math.max(4, Math.floor((group.width - 64) / 20)), 1)[0]}
    </text>
    {children}
  </g>;
}

/** The card of a person, an institution or a note. `clip` is an id of its own for the round cut of its picture. */
export function MapCard({ node, frame, portrait, clip, cursor, picked = false }: { node: BoardNode; /** The name of the frame it is in. */ frame?: string; portrait: string | null; clip: string; cursor?: string; picked?: boolean }) {
  const ink = inkOf(node.color), rim = rimOf(node.color), fill = tintOf(node.color);
  const role = node.role ? roleInfo[node.role] : null, badge = role ? role.label : "", badgeWidth = 16 + badge.length * 12.5;
  const Icon = node.kind === "person" ? UserRound : node.kind === "organization" ? Building2 : node.role === "evidence" ? Paperclip : node.role === "incident" ? Flag : FileText;
  // A card that stands taller for its lines keeps what it shows in its middle.
  const text = cardText(node), above = (node.spare ?? 0) / 2, top = -66 - above, height = 66 + text.bottom + 2 * above;
  return <g data-node={node.id} data-role={node.role} transform={"translate(" + node.x + "," + node.y + ")"} className="diagram-node" style={cursor ? { cursor } : undefined}>
    <title>{[node.label, badge, node.subtitle, frame].filter(Boolean).join(" · ")}</title>
    {node.role === "me" && <rect x="-96" y={top - 6} width="192" height={height + 12} rx="19" fill={fill} stroke={ink} strokeOpacity=".35" strokeWidth="1.5" />}
    <rect x="-90" y={top} width="180" height={height} rx={node.kind === "note" ? 8 : 14} fill={node.role === "me" ? fill : "#ffffff"} stroke={rim} strokeWidth={node.role === "me" ? 2.6 : 1.7} />
    <g data-picture={node.id}>
      {node.kind === "person" ? <circle cy="-30" r="26" fill={node.role === "me" ? "#ffffff" : fill} stroke={rim} strokeWidth="1.5" />
        : <rect x="-24" y="-54" width="48" height="48" rx={node.kind === "organization" ? 10 : 6} fill={fill} />}
      {node.kind === "person" ? <>
        <clipPath id={clip}><circle cy="-30" r="24.8" /></clipPath>
        {portrait ? <image href={portrait} x="-25" y="-55" width="50" height="50" preserveAspectRatio="xMidYMid slice" clipPath={"url(#" + clip + ")"} />
          : <g clipPath={"url(#" + clip + ")"}><g transform="translate(0,-30)"><Silhouette kind={node.silhouette} ink={ink} /></g></g>}
      </> : <Icon x={-17} y={-47} width={34} height={34} stroke={ink} strokeWidth={1.9} />}
    </g>
    {badge && <g transform={"translate(-84," + (top + 6) + ")"}><rect width={badgeWidth} height="21" rx="10.5" fill={ink} /><text x={badgeWidth / 2} y="15" textAnchor="middle" fill="#ffffff" fontSize="12.5" fontWeight="700">{badge}</text></g>}
    {text.names.map((line, i) => <text key={i} textAnchor="middle" y={text.nameY + i * text.step} fill="#182435" fontSize={text.size} fontWeight="750">{line}</text>)}
    {text.info.map((line, i) => <text key={i} textAnchor="middle" y={text.infoY + i * 17} fill="#475569" fontSize="14">{line}</text>)}
    {picked && <rect data-editor-only="" pointerEvents="none" x="-94" y={top - 4} width="188" height={height + 8} rx="17" fill="none" stroke="#195bb6" strokeWidth="2.5" strokeDasharray="7 4" />}
  </g>;
}
