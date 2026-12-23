import {z} from "zod";
const id=z.string().min(1).max(300).refine(v=>!/[<>\x00-\x1f]/.test(v)&&!["__proto__","constructor","prototype"].includes(v));
const coordinate=z.number().finite().min(-20000).max(20000);
export const diagramColors=["mint","slate","blue","rose","amber","violet","teal","orange"] as const;
const color=z.enum(diagramColors);
/** Who a card stands for in the user's own account of the case. Chosen by the user; the app assigns none but "나". */
export const diagramRoles=["me","victim","perpetrator","witness","helper","related","evidence","incident"] as const;
export const diagramSilhouettes=["plain","short","long","hood","suit","student"] as const;
/** What kind of tie a line shows; it decides the line's colour. */
export const diagramRelations=["payment","violence","threat","communication","family","work","witness","evidence","other"] as const;
/** A photo put on a card: re-encoded small on the device and kept inside the diagram, so it never becomes case evidence. */
export const PORTRAIT_LIMIT=64000;
const portrait=z.string().max(PORTRAIT_LIMIT).regex(/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/);
const nodePatch=z.object({x:coordinate,y:coordinate,label:z.string().max(80).optional(),subtitle:z.string().max(240).optional(),color:color.optional(),shape:z.enum(["person","organization","note"]).optional(),groupId:id.nullable().optional(),portraitEvidenceId:z.string().uuid().nullable().optional(),portrait:portrait.nullable().optional(),role:z.enum(diagramRoles).optional(),silhouette:z.enum(diagramSilhouettes).optional(),hidden:z.boolean().optional()}).strict();
const edgePatch=z.object({label:z.string().max(120).optional(),detail:z.string().max(160).optional(),color:color.optional(),dashed:z.boolean().optional(),route:z.enum(["elbow","straight"]).optional(),labelX:coordinate.optional(),labelY:coordinate.optional(),viaX:coordinate.optional(),viaY:coordinate.optional(),relation:z.enum(diagramRelations).optional(),/** Drawn on a line of its own, not with the other statements between the same two. */apart:z.boolean().optional(),hidden:z.boolean().optional()}).strict();
export const diagramSchema=z.object({schemaVersion:z.literal(1),title:z.string().min(1).max(120),nodes:z.record(id,nodePatch).refine(v=>Object.keys(v).length<=180),edges:z.record(id,edgePatch).refine(v=>Object.keys(v).length<=240),manualNodes:z.array(z.object({id:id.refine(v=>v.startsWith("manual:")),label:z.string().min(1).max(80),kind:z.enum(["person","organization","note"])}).strict()).max(60),manualEdges:z.array(z.object({id:id.refine(v=>v.startsWith("manual:")),source:id,target:id,label:z.string().min(1).max(120),directed:z.boolean()}).strict()).max(120),groups:z.array(z.object({id:id.refine(v=>v.startsWith("group:")),label:z.string().min(1).max(80),x:coordinate,y:coordinate,width:z.number().finite().min(180).max(10000),height:z.number().finite().min(150).max(10000),color:color}).strict()).max(30)}).strict().superRefine((d,ctx)=>{
 for(const values of [d.manualNodes,d.manualEdges,d.groups])if(new Set(values.map(x=>x.id)).size!==values.length)ctx.addIssue({code:z.ZodIssueCode.custom,message:"중복된 요소 ID입니다."});
 if(d.manualEdges.some(e=>e.source===e.target))ctx.addIssue({code:z.ZodIssueCode.custom,message:"다른 인물이나 요소를 연결해 주세요."});
 if(Object.values(d.nodes).filter(n=>n.portrait).length>24)ctx.addIssue({code:z.ZodIssueCode.custom,message:"직접 올린 사진은 24장까지 쓸 수 있어요."});
});
export type DiagramDocument=z.infer<typeof diagramSchema>;
export type DiagramNodePatch=DiagramDocument["nodes"][string];
export type DiagramEdgePatch=DiagramDocument["edges"][string];
export type DiagramColor=(typeof diagramColors)[number];
export type DiagramRole=(typeof diagramRoles)[number];
export type DiagramSilhouette=(typeof diagramSilhouettes)[number];
export type DiagramRelation=(typeof diagramRelations)[number];
export type DiagramSnapshot={revision:number;updatedAt:string|null;document:DiagramDocument};
export const emptyDiagram=():DiagramDocument=>({schemaVersion:1,title:"사건 관계도",nodes:{},edges:{},manualNodes:[],manualEdges:[],groups:[]});
export function nextDiagram(current:DiagramSnapshot,revision:number,document:DiagramDocument):DiagramSnapshot{
 if(current.revision!==revision)throw Object.assign(new Error("다른 화면에서 저장한 변경이 있습니다. 새 버전을 불러온 뒤 다시 편집해 주세요."),{code:"DIAGRAM_CONFLICT"});
 return {revision:current.revision+1,updatedAt:new Date().toISOString(),document};
}
