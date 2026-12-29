import {z} from "zod";
const id=z.string().min(1).max(300).refine(v=>!/[<>\x00-\x1f]/.test(v)&&!["__proto__","constructor","prototype"].includes(v));
const coordinate=z.number().finite().min(-20000).max(20000);
export const diagramColors=["mint","slate","blue","rose","amber","violet","teal","orange"] as const;
const color=z.enum(diagramColors),measure=z.number().finite();
/** Who a card stands for in the user's own account of the case. Chosen by the user; the app assigns none but "나". */
export const diagramRoles=["me","victim","perpetrator","witness","helper","related","evidence","incident"] as const;
export const diagramSilhouettes=["plain","short","long","hood","suit","student"] as const;
/** What kind of tie a line shows; it decides the line's colour. */
export const diagramRelations=["payment","violence","threat","communication","family","work","witness","evidence","other"] as const;
/** A photo put on a card: re-encoded small on the device and kept inside the diagram, so it never becomes case evidence. */
export const PORTRAIT_LIMIT=64000;
const portrait=z.string().max(PORTRAIT_LIMIT).regex(/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/);
/** The most corners a line drawn by hand can have. */
export const LINE_CORNERS=16;
/** The most cards and statements a map remembers something of: more than it can show at once, since what is not on it for now is kept, too. */
export const MOST_KEPT={nodes:400,edges:600,/** Hand-drawn elements taken off it. */dropped:200,/** Cards that another took over. */taken:60,/** Draw.io files, the cells of each and the length of their ids. */drawings:6,cells:600,cellId:120};
/** The shape of a map, made of objects that drop a field they do not know or, with `object` changed, keep it. */
function schemaWith(object:<T extends z.ZodRawShape>(shape:T)=>z.ZodObject<T,z.core.$strip>){
 const nodePatch=object({x:coordinate,y:coordinate,label:z.string().max(80).optional(),subtitle:z.string().max(240).optional(),color:color.optional(),shape:z.enum(["person","organization","note"]).optional(),groupId:id.nullable().optional(),portraitEvidenceId:z.string().uuid().nullable().optional(),portrait:portrait.nullable().optional(),role:z.enum(diagramRoles).optional(),silhouette:z.enum(diagramSilhouettes).optional(),hidden:z.boolean().optional()});
 const edgePatch=object({label:z.string().max(120).optional(),detail:z.string().max(160).optional(),color:color.optional(),dashed:z.boolean().optional(),/** Only where the line is drawn another way than the map's others. */route:z.enum(["elbow","straight"]).optional(),labelX:coordinate.optional(),labelY:coordinate.optional(),viaX:coordinate.optional(),viaY:coordinate.optional(),/** The corners a hand gave the line, from its first card to its second. */points:z.array(object({x:coordinate,y:coordinate})).min(1).max(LINE_CORNERS).optional(),relation:z.enum(diagramRelations).optional(),/** Drawn on a line of its own, not with the other statements between the same two. */apart:z.boolean().optional(),hidden:z.boolean().optional()});
 return object({schemaVersion:z.literal(1),title:z.string().min(1).max(120),/** How lines are drawn that say nothing else: round the cards when missing. */lines:z.enum(["elbow","straight"]).optional(),nodes:z.record(id,nodePatch).refine(v=>Object.keys(v).length<=MOST_KEPT.nodes),edges:z.record(id,edgePatch).refine(v=>Object.keys(v).length<=MOST_KEPT.edges),manualNodes:z.array(object({id:id.refine(v=>v.startsWith("manual:")),label:z.string().min(1).max(80),kind:z.enum(["person","organization","note"])})).max(60),manualEdges:z.array(object({id:id.refine(v=>v.startsWith("manual:")),source:id,target:id,label:z.string().min(1).max(120),directed:z.boolean()})).max(120),groups:z.array(object({id:id.refine(v=>v.startsWith("group:")),label:z.string().min(1).max(80),x:coordinate,y:coordinate,width:z.number().finite().min(180).max(10000),height:z.number().finite().min(150).max(10000),color:color})).max(30),/** Hand-drawn elements taken off the map: a draw.io file from before does not bring them back. */dropped:z.array(id).max(MOST_KEPT.dropped).optional(),/** What a card took over from one that was read for the same person (부장님 for 김민수 부장): given back once the records tell the two apart. */taken:z.array(object({from:id,to:id,/** What was set on it, its photo aside. */patch:nodePatch.optional(),/** What of it the other card had not been given itself. */keys:z.array(z.string().max(40)).max(40),/** The photo it took over, by its length and its end. */photo:z.string().max(60).optional(),lines:z.array(object({id,end:z.enum(["source","target"])})).max(120).optional()})).max(MOST_KEPT.taken).optional(),/** What draw.io files said when they were last read, the latest last: read again, a file adds only what is new in it. */drawings:z.array(object({key:z.string().max(200),at:z.tuple([measure,measure]),/** How far a drawing from elsewhere was spread to make room for the cards. */spread:z.number().min(1).max(4).optional(),cells:z.array(object({id:z.string().max(MOST_KEPT.cellId),/** The element that was made of it. */of:id.optional(),gone:z.literal(true).optional(),box:z.array(measure).length(4).optional(),words:z.array(z.string().max(20)).max(80).optional(),look:z.array(z.string().max(60)).max(5).optional(),points:z.array(measure).max(400).optional(),ends:z.tuple([z.string().max(200),z.string().max(200)]).optional(),frame:z.string().max(200).optional(),says:z.array(z.string().max(40)).max(40).optional()})).max(MOST_KEPT.cells)})).max(MOST_KEPT.drawings).optional()}).superRefine((d,ctx)=>{
  for(const values of [d.manualNodes,d.manualEdges,d.groups])if(new Set(values.map(x=>x.id)).size!==values.length)ctx.addIssue({code:z.ZodIssueCode.custom,message:"중복된 요소 ID입니다."});
  if(d.manualEdges.some(e=>e.source===e.target))ctx.addIssue({code:z.ZodIssueCode.custom,message:"다른 인물이나 요소를 연결해 주세요."});
  if(Object.values(d.nodes).filter(n=>n.portrait).length>24)ctx.addIssue({code:z.ZodIssueCode.custom,message:"직접 올린 사진은 24장까지 쓸 수 있어요."});
 });
}
/** A map as the screen sends it: what is not known here is not taken over. */
export const diagramSchema=schemaWith(shape=>z.object(shape));
/** A map as it is stored: another version of the app may have written fields that this one does not know, and they stay. */
export const storedDiagramSchema=schemaWith(shape=>z.object(shape).loose() as never);
export type DiagramDocument=z.infer<typeof diagramSchema>;
export type DiagramNodePatch=DiagramDocument["nodes"][string];
export type DiagramEdgePatch=DiagramDocument["edges"][string];
export type DiagramColor=(typeof diagramColors)[number];
export type DiagramRole=(typeof diagramRoles)[number];
export type DiagramSilhouette=(typeof diagramSilhouettes)[number];
export type DiagramRelation=(typeof diagramRelations)[number];
export type DiagramSnapshot={revision:number;updatedAt:string|null;document:DiagramDocument;/** The map that is stored, where this version cannot read it: kept for the one that can. */unread?:unknown};
export const emptyDiagram=():DiagramDocument=>({schemaVersion:1,title:"사건 관계도",nodes:{},edges:{},manualNodes:[],manualEdges:[],groups:[]});
const snapshotSchema=z.object({revision:z.number().int().nonnegative(),updatedAt:z.string().nullable(),document:storedDiagramSchema});
const isEmpty=(d:DiagramDocument)=>![d.nodes,d.edges,d.manualNodes,d.manualEdges,d.groups].some(part=>Object.keys(part).length);
/** A stored map as this version can read it. One that it cannot does not close the case: an empty map stands in for it, and it is kept as it is. */
export function readDiagram(stored:unknown):DiagramSnapshot{
 const known=snapshotSchema.safeParse(stored).success?stored as DiagramSnapshot:null,aside=known?known.unread:stored;
 // Written by a newer version and set aside by an older one, a map comes back once it can be read, unless another was drawn since.
 if(aside!==undefined&&(!known||isEmpty(known.document))&&snapshotSchema.safeParse(aside).success){const {document}=aside as DiagramSnapshot;return {revision:known?.revision??0,updatedAt:known?.updatedAt??null,document};}
 return known??{revision:0,updatedAt:null,document:emptyDiagram(),...(stored===undefined||stored===null?{}:{unread:stored})};
}
/** The map with its lines drawn another way. What the user chose for one line stays as long as the way of the map does. */
export function withLines(document:DiagramDocument,lines:"elbow"|"straight"):DiagramDocument{
 const next=structuredClone(document);
 if((document.lines??"elbow")===lines)return next;
 if(lines==="straight")next.lines=lines;else delete next.lines;
 for(const [id,patch] of Object.entries(next.edges)){delete patch.route;if(!Object.keys(patch).length)delete next.edges[id];}
 return next;
}
/** Whether a hand put the line's caption or its corners where they are. */
export const isPlaced=(patch?:DiagramEdgePatch)=>!!patch&&(patch.points!==undefined||[patch.labelX,patch.labelY,patch.viaX,patch.viaY].some(value=>value!==undefined));
/** The line with its way and its caption left to the app again. */
export function loosened(patch:DiagramEdgePatch|undefined):DiagramEdgePatch{const {labelX:_x,labelY:_y,viaX:_a,viaY:_b,points:_p,...rest}=patch??{};return rest;}
/** The line with what a hand put in its place moved along with its cards. */
export function shifted(patch:DiagramEdgePatch,dx:number,dy:number):DiagramEdgePatch{
 const x=(value:number)=>Math.max(-20000,Math.min(20000,value+dx)),y=(value:number)=>Math.max(-20000,Math.min(20000,value+dy)),next={...patch};
 if(next.labelX!==undefined)next.labelX=x(next.labelX);if(next.labelY!==undefined)next.labelY=y(next.labelY);
 if(next.viaX!==undefined)next.viaX=x(next.viaX);if(next.viaY!==undefined)next.viaY=y(next.viaY);
 if(next.points)next.points=next.points.map(p=>({x:x(p.x),y:y(p.y)}));
 return next;
}
/** What a map says, whichever order its settings were made in. */
export const canonical=(document:DiagramDocument)=>JSON.stringify(document,(_,value)=>value&&typeof value==="object"&&!Array.isArray(value)?Object.fromEntries(Object.entries(value).sort(([a],[b])=>a<b?-1:1)):value);
/** Moves what a hand put on a line along with the line's two cards; when they no longer lie as they did on `board`, the line finds its own way again. */
export function carryLines(board:{nodes:Array<{id:string;x:number;y:number}>;edges:Array<{id:string;source:string;target:string}>},next:DiagramDocument,settled?:ReadonlySet<string>){
 const before=new Map(board.nodes.map(n=>[n.id,n]));
 for(const {id,source,target} of board.edges){
  const patch=next.edges[id];if(!isPlaced(patch)||settled?.has(id))continue;
  const [a,b]=[source,target].map(card=>{const old=before.get(card),at=next.nodes[card];return old&&at?{x:at.x-old.x,y:at.y-old.y}:null;});
  if(!a||!b||!(a.x||a.y||b.x||b.y))continue;
  next.edges[id]=Math.abs(a.x-b.x)<=1&&Math.abs(a.y-b.y)<=1?shifted(patch,a.x,a.y):loosened(patch);
 }
}
/** Keeps in mind which elements drawn by hand a change takes off the map. */
export function rememberingGone(before:DiagramDocument,after:DiagramDocument):DiagramDocument{
 const made=(d:DiagramDocument)=>[...d.manualNodes,...d.manualEdges,...d.groups].map(x=>x.id),here=new Set(made(after)),gone=made(before).filter(one=>!here.has(one));
 return gone.length?{...after,dropped:[...new Set([...(after.dropped??[]),...gone])].slice(-MOST_KEPT.dropped)}:after;
}
export function nextDiagram(current:DiagramSnapshot,revision:number,document:DiagramDocument):DiagramSnapshot{
 if(current.revision!==revision)throw Object.assign(new Error("다른 화면에서 저장한 변경이 있어요. 새 버전을 불러온 뒤 다시 편집해 주세요."),{code:"DIAGRAM_CONFLICT"});
 return {revision:current.revision+1,updatedAt:new Date().toISOString(),document,...(current.unread===undefined?{}:{unread:current.unread})};
}
