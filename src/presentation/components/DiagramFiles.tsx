"use client";
import { useEffect, useRef } from "react";
import { Download, FileDown, FolderInput, Image as ImageIcon, PenTool } from "lucide-react";
import { PORTRAIT_LIMIT } from "../../domain/services/DiagramDocument";
import { PICTURE_BOX } from "../../domain/services/DiagramDrawio";
import { inkOf, tintOf } from "../../domain/services/DiagramLayout";
import { MIXED_LABEL, type Legend, type LineMark } from "../../domain/services/DiagramLegend";
import { MIXED } from "../../domain/services/DiagramRouting";
import { relationInfo, roleInfo } from "../../domain/services/DiagramRoles";
import { textWidth } from "../../domain/services/DiagramText";

/** Saves `content` as a file on this device. */
export function saveFile(content: string | Blob, type: string, name: string) {
  const url = URL.createObjectURL(new Blob([content], { type })), link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * The middle square of a photo as a small JPEG, `high` of the spare height cut from the top.
 * Redrawing drops what the file carried besides the picture (where and when it was taken).
 */
export async function squarePhoto(file: Blob, sizes: ReadonlyArray<readonly [size: number, quality: number]>, high = 0.5): Promise<string> {
  if (!file.type.startsWith("image/")) throw Error("사진 파일을 골라 주세요.");
  if (file.size > 20 * 1024 * 1024) throw Error("사진은 20MB 이하만 올릴 수 있어요.");
  let picture: ImageBitmap;
  try { picture = await createImageBitmap(file); } catch { throw Error("이 사진은 열 수 없어요. JPG나 PNG 사진으로 다시 해 주세요."); }
  try {
    const side = Math.min(picture.width, picture.height);
    for (const [size, quality] of sizes) {
      const canvas = document.createElement("canvas"), context = canvas.getContext("2d");
      canvas.width = canvas.height = size;
      if (!context) break;
      context.drawImage(picture, (picture.width - side) / 2, (picture.height - side) * high, side, side, 0, 0, size, size);
      const url = canvas.toDataURL("image/jpeg", quality);
      if (url.startsWith("data:image/jpeg;base64,") && url.length <= PORTRAIT_LIMIT) return url;
    }
    throw Error("사진을 줄이지 못했어요. 다른 사진으로 해 주세요.");
  } finally { picture.close(); }
}

/** Puts the photos a drawing refers to inside it, small and without what their files say of them. */
export async function embedPhotos(drawing: Element, read: (href: string) => Promise<Response>) {
  for (const image of Array.from(drawing.querySelectorAll("image"))) {
    const href = image.getAttribute("href");
    if (!href || href.startsWith("data:")) continue;
    const response = await read(href);
    if (!response.ok) throw Error("사진 원본을 읽지 못했습니다.");
    image.setAttribute("href", await squarePhoto(await response.blob(), [[320, 0.86], [320, 0.7], [200, 0.7], [120, 0.6]]));
  }
}

/** Keeps the lines of a copied drawing as wide as they are here: a program without these letters would run them out of their boxes. */
export function holdWidths(copy: Element, drawn: Element) {
  const lines = drawn.querySelectorAll("text");
  copy.querySelectorAll("text").forEach((line, index) => {
    const width = lines[index].getComputedTextLength();
    if (width) for (const [name, value] of Object.entries(lineWidth(width))) line.setAttribute(name, value);
  });
}
export const lineWidth = (width: number) => ({ textLength: width.toFixed(1), lengthAdjust: "spacingAndGlyphs" });

/** Takes out of a copied drawing what only the app reads: ids that name a record's people, and the case's own id. */
export function anonymous(drawing: Element, caseId: string) {
  for (const element of [drawing, ...Array.from(drawing.querySelectorAll("*"))]) for (const name of element.getAttributeNames()) {
    const value = element.getAttribute(name)!;
    if (name.startsWith("data-")) element.removeAttribute(name);
    // The bytes of a photo can happen to spell a short id.
    else if (caseId && value.includes(caseId) && !value.startsWith("data:")) element.setAttribute(name, value.replaceAll(caseId, "map"));
  }
  return drawing;
}

/** The picture on a card as an image of its own. */
export async function pictureOf(group: Element, caseId: string, read: (href: string) => Promise<Response>) {
  const copy = anonymous(group.cloneNode(true) as Element, caseId), { x, y, width, height } = PICTURE_BOX;
  await embedPhotos(copy, read);
  const bytes = new TextEncoder().encode(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${width} ${height}" width="${width * 3}" height="${height * 3}">${new XMLSerializer().serializeToString(copy)}</svg>`);
  let binary = "";
  for (let at = 0; at < bytes.length; at += 8192) binary += String.fromCharCode(...bytes.subarray(at, at + 8192));
  return "data:image/svg+xml;base64," + btoa(binary);
}

const asDataUrl = (blob: Blob) => new Promise<string>((done, fail) => {
  const reader = new FileReader();
  reader.onload = () => done(String(reader.result));
  reader.onerror = () => fail(reader.error);
  reader.readAsDataURL(blob);
});
/** The app's own letters, for a picture: an image that is drawn on a canvas cannot fetch them. */
async function lettersFor(drawing: string) {
  try {
    const response = await fetch("/fonts/PretendardVariable.woff2");
    if (!response.ok) return drawing;
    const data = await asDataUrl(await response.blob());
    return drawing.replace(/^<svg[^>]*>/, (open) => `${open}<style>@font-face{font-family:Pretendard;font-weight:100 900;src:url(${data}) format("woff2")}</style>`);
  } catch { return drawing; }
}
/** The drawing as a PNG, twice its size unless that is more than a phone's browser can hold. */
export async function pngOf(drawing: string, width: number, height: number) {
  const scale = Math.min(2, Math.sqrt(16_000_000 / (width * height)), 8000 / Math.max(width, height));
  const url = URL.createObjectURL(new Blob([await lettersFor(drawing)], { type: "image/svg+xml;charset=utf-8" }));
  try {
    const image = new Image();
    image.src = url;
    try { await image.decode(); } catch { throw Error("관계도를 사진으로 바꾸지 못했어요. 그림 파일(SVG)로 저장해 주세요."); }
    const canvas = document.createElement("canvas"), pen = canvas.getContext("2d");
    canvas.width = Math.round(width * scale); canvas.height = Math.round(height * scale);
    if (!pen) throw Error("이 브라우저에서는 사진으로 저장할 수 없어요.");
    // Safari draws an image's own fonts and photos only the second time.
    for (let round = 0; round < 2; round++) {
      if (round) await new Promise((done) => setTimeout(done, 80));
      pen.fillStyle = "#ffffff"; pen.fillRect(0, 0, canvas.width, canvas.height);
      pen.drawImage(image, 0, 0, canvas.width, canvas.height);
    }
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));
    if (!blob) throw Error("이 브라우저에서는 사진으로 저장할 수 없어요.");
    return blob;
  } finally { URL.revokeObjectURL(url); }
}

const MARK = "#475569";
/** A sample of a line mark, 30 wide and 12 high. An empty arrowhead and a cross stand on the dashes most lines have. */
const markPath = (kind: LineMark["kind"] | "mixed") => ({
  mixed: `<path d="M1 6H29" stroke="${inkOf(MIXED)}" stroke-width="3" stroke-dasharray="6 5"/>`,
  solid: `<path d="M1 6H29" stroke="${MARK}" stroke-width="3"/>`,
  dashed: `<path d="M1 6H29" stroke="${MARK}" stroke-width="2.4" stroke-dasharray="6 5"/>`,
  open: `<path d="M1 6H18" stroke="${MARK}" stroke-width="2.4" stroke-dasharray="6 5"/><path d="M18 1.2L28.5 6L18 10.8Z" fill="#fff" stroke="${MARK}" stroke-width="1.6" stroke-linejoin="round"/>`,
  struck: `<path d="M1 6H29" stroke="${MARK}" stroke-width="2.4" stroke-dasharray="6 5"/><path d="M10.5 1.5l9 9M19.5 1.5l-9 9" stroke="${MARK}" stroke-width="2.2" fill="none"/>`,
  guess: `<path d="M15 1.6V10.4M11.2 3.8L18.8 8.2M18.8 3.8L11.2 8.2" stroke="${MARK}" stroke-width="1.7" stroke-linecap="round"/>`,
})[kind];

/** The legend under a drawing that leaves the app, laid out in rows no wider than `width`. */
export function legendMarkup(legend: Legend, x: number, y: number, width: number) {
  const items = [
    ...legend.kinds.map((kind) => ({ label: relationInfo[kind].label, sample: `<rect y="3.8" width="22" height="4.4" rx="2.2" fill="${inkOf(relationInfo[kind].color)}"/>`, room: 22 })),
    ...(legend.mixed ? [{ label: MIXED_LABEL, sample: `<rect y="3.8" width="22" height="4.4" rx="2.2" fill="${inkOf(MIXED)}"/>`, room: 22 }] : []),
    ...legend.roles.map((role) => ({ label: roleInfo[role].label, sample: `<circle cx="6" cy="6" r="5.4" fill="${tintOf(roleInfo[role].color)}" stroke="${inkOf(roleInfo[role].color)}" stroke-width="1.5"/>`, room: 12 })),
    ...legend.marks.map((mark, index) => ({ label: mark.label, sample: markPath(mark.kind), room: 30, first: !index })),
  ];
  let across = 0, row = 0;
  const markup = items.map(({ label, sample, room, ...rest }) => {
    const wide = room + 7 + textWidth(label, 14, 500);
    // What the marks say starts on a row of its own, under what the colours say.
    if (across && (across + wide > width || ("first" in rest && rest.first))) { across = 0; row++; }
    const at = across;
    across += wide + 22;
    return `<g transform="translate(${x + at},${y + row * 24})">${sample}<text x="${room + 7}" y="11" font-size="14" font-weight="500" fill="#475569" textLength="${(wide - room - 7).toFixed(1)}" lengthAdjust="spacingAndGlyphs">${label}</text></g>`;
  }).join("");
  return { markup, height: items.length ? (row + 1) * 24 : 0 };
}

/** What the colours and marks on the map mean. */
export function DiagramLegend({ legend }: { legend: Legend }) {
  if (!legend.kinds.length && !legend.mixed && !legend.roles.length && !legend.marks.length) return null;
  return <div className="diagram-legend" role="group" aria-label="범례">
    {(legend.kinds.length > 0 || legend.mixed) && <p><span>연결선</span>{legend.kinds.map((kind) => <em key={kind}><i style={{ background: inkOf(relationInfo[kind].color) }} />{relationInfo[kind].label}</em>)}{legend.mixed && <em><i style={{ background: inkOf(MIXED) }} />{MIXED_LABEL}</em>}</p>}
    {legend.roles.length > 0 && <p><span>내가 고른 역할</span>{legend.roles.map((role) => <em key={role}><b style={{ background: tintOf(roleInfo[role].color), borderColor: inkOf(roleInfo[role].color) }} />{roleInfo[role].label}</em>)}</p>}
    {legend.marks.length > 0 && <p>{legend.marks.map((mark) => <em key={mark.kind}><svg viewBox="0 0 30 12" width="30" height="12" aria-hidden="true" dangerouslySetInnerHTML={{ __html: markPath(mark.kind) }} />{mark.label}</em>)}</p>}
  </div>;
}

/** Saving the map as a picture or a draw.io file. */
export function DiagramFileMenu({ disabled, onPicture, onDrawio, onImport }: { disabled: boolean; onPicture: (kind: "png" | "svg") => void; onDrawio: () => void; onImport?: (file: File) => void }) {
  const menu = useRef<HTMLDetailsElement>(null), input = useRef<HTMLInputElement>(null);
  /** The focus goes back to where the menu was opened, not away with its buttons. */
  const shut = () => { menu.current!.open = false; menu.current!.querySelector("summary")!.focus(); };
  useEffect(() => {
    const close = (event: Event) => {
      if (!menu.current?.open) return;
      if (event instanceof KeyboardEvent) { if (event.key === "Escape") { event.preventDefault(); shut(); } }
      else if (!menu.current.contains(event.target as Node)) menu.current.open = false;
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", close); };
  }, []);
  const choose = (act: () => void) => () => { shut(); act(); };
  return <details className="diagram-files" ref={menu}>
    <summary aria-label="관계도 파일" title="파일로 저장하기"><Download size={17} /><span>파일</span></summary>
    <div>
      <button type="button" disabled={disabled} onClick={choose(() => onPicture("png"))} data-file="png"><ImageIcon size={17} /><span><strong>사진으로 저장</strong><small>PNG · 메신저로 보내거나 문서에 붙일 때</small></span></button>
      <button type="button" disabled={disabled} onClick={choose(() => onPicture("svg"))} data-file="svg"><PenTool size={17} /><span><strong>그림 파일로 저장</strong><small>SVG · 크게 인쇄할 때</small></span></button>
      <button type="button" disabled={disabled} onClick={choose(onDrawio)} data-file="drawio"><FileDown size={17} /><span><strong>draw.io 파일로 저장</strong><small>카드와 화살표를 draw.io에서 옮기고 고칠 때</small></span></button>
      {onImport && <button type="button" onClick={choose(() => input.current?.click())} data-file="import"><FolderInput size={17} /><span><strong>draw.io에서 고친 파일 가져오기</strong><small>옮긴 자리와 새로 그린 것을 이 관계도에 반영해요</small></span></button>}
      <p>파일은 이 기기에서 만들고 어디에도 올리지 않아요. 파일에는 카드의 이름과 화살표의 문구가 그대로 들어 있어요.</p>
    </div>
    {onImport && <input ref={input} type="file" accept=".drawio,.xml,.svg" hidden aria-label="draw.io 파일" onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) onImport(file); }} />}
  </details>;
}
