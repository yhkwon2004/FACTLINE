import type { CSSProperties } from "react";
import Link from "next/link";
import { Pencil } from "lucide-react";
import { paperOf, type MapSheet as Sheet } from "../../domain/services/DiagramKey";
import { MapCard, MapFrame } from "./DiagramDrawing";
import { DiagramLegend } from "./DiagramFiles";
import { Arrowheads, CaptionBox, RouteLine } from "./DiagramLines";
import { Card } from "./UI";

/** Below this the words of a map are smaller on paper than small print. */
const SMALL = .5;

/** The relationship map of a case and the sentences behind its lines, to be read on paper: the numbers lead from one to the other. */
export function MapSheet({ sheet, scope, unsaved, editHref, mediaUrl, backing }: {
  sheet: Sheet; scope: string; /** The map has edits that are not saved. */ unsaved: boolean; editHref: string;
  mediaUrl: (id: string) => string | undefined;
  /** What stands behind a sentence the user confirmed. */
  backing: (reviewedId: string) => string | null;
}) {
  const { document, nodes, routes, key, bounds, legend, facts, besides } = sheet, ids = "sheet-" + scope, paper = paperOf(bounds);
  const renamed = nodes.some((node) => node.kind === "person" && !node.manual && node.label !== node.originalLabel);
  return <Card className="map-sheet">
    <div className={"map-sheet-page" + (paper.flat ? " is-flat" : "")}>
      <div className="section-heading !mt-0">
        <h2>{document.title}</h2>
        <Link className="map-sheet-edit" href={editHref}><Pencil size={14} aria-hidden="true" />관계도 고치기</Link>
      </div>
      <p className="device-help">{facts.join(" · ")}</p>
      {unsaved && <p className="device-help map-sheet-aside">저장하지 않은 관계도 편집까지 그렸어요.</p>}
      {paper.scale < SMALL && <p className="device-help map-sheet-aside">관계도가 커서 A4 한 장에는 글자가 작게 나와요. 크게 인쇄하려면 관계도의 ‘파일’에서 그림 파일(SVG)로 저장하세요.</p>}
      {/* Drawn no smaller than its words can be read: on a phone the picture is wider than the page, and moves. */}
      <div className="map-sheet-window"><svg className="map-sheet-picture" viewBox={[bounds.x, bounds.y, bounds.width, bounds.height].join(" ")} style={{ maxWidth: bounds.width, "--least": Math.round(bounds.width * .6) + "px" } as CSSProperties} role="img" aria-label={document.title + (key.length ? ". 선의 번호는 아래 문장의 번호와 같아요." : "")}>
        <defs><Arrowheads scope={ids} /></defs>
        <g fontFamily="Pretendard, 'Malgun Gothic', sans-serif">
          {document.groups.map((group) => <MapFrame key={group.id} group={group} />)}
          {routes.map((route) => <RouteLine key={route.id} route={route} scope={ids} selected={false} title={route.edges.map((edge) => edge.label).join("\n")} />)}
          {nodes.map((node, index) => <MapCard key={node.id} node={node} frame={document.groups.find((group) => group.id === node.groupId)?.label} portrait={node.portrait ?? (node.portraitEvidenceId ? mediaUrl(node.portraitEvidenceId) ?? null : null)} clip={ids + "-" + index} />)}
          {routes.map((route) => <CaptionBox key={route.id} route={route} movable={false} />)}
        </g>
      </svg></div>
      <DiagramLegend legend={legend} />
    </div>
    {key.length > 0 && <>
      <h3>관계도의 번호와 원문</h3>
      {renamed && <p className="device-help">관계도에서 바꾼 이름은 아래 문장에 적용되지 않아요. 문장은 기록에 적힌 그대로예요.</p>}
      <ol className="map-sheet-key">
        {key.map((row) => <li key={row.number} value={row.number}>
          <b aria-hidden="true">{row.number}</b>
          <div>
            <p>{row.quote}</p>
            <small>{[row.people.join(", "), row.when, (row.reviewedId && backing(row.reviewedId)) || "근거 · " + row.record, row.reviewedId ? "원문 확인함" : "원문 확인 전"].join(" · ")}</small>
          </div>
        </li>)}
      </ol>
    </>}
    {besides.length > 0 && <>
      <h3>관계도에 없는 문장 {besides.length}개</h3>
      <p className="device-help">선으로 그리지 않은 내용이 있는 문장이에요. 누가 한 일인지 분명하지 않거나 사람 사이의 일이 아닌 문장이 들어 있어요.</p>
      <ul className="map-sheet-besides">
        {besides.map((one) => <li key={one.evidenceId + one.candidateId}>{one.quote}<small>근거 · {one.record}</small></li>)}
      </ul>
    </>}
  </Card>;
}
