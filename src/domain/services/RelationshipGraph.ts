import { relationLabel } from "../ai/labels";
import { participantName } from "../ai/mentions";
export type SourceRelation={id:string;candidateId:string;actor:string;target:string|null;actorKind:"person"|"organization";targetKind?:"person"|"organization"|null;actorAmbiguous?:boolean;targetAmbiguous?:boolean;action:string;kind:string;typeLabel:string;score:number;polarity:"reported"|"denied"|"uncertain"|"planned";directed:boolean;amount:string|null;quote:string;sourceSpan:{start:number;end:number};mentions:Array<{text:string;kind:string;ambiguous:boolean;tentative?:boolean}>;model:string};
export type RelationshipNode={id:string;label:string;kind:"person"|"organization"|"action";evidenceIds:string[];ambiguous?:boolean;quote?:string;/** The user: the first person of records the user wrote. */self?:boolean};
export type RelationshipEdge={id:string;source:string;target:string;action:string;/** Short display form of `action`; the verbatim wording stays in `action` and `quote`. */label?:string;kind:string;amount:string|null;when?:string;polarity:SourceRelation["polarity"];directed:boolean;confirmed:boolean;quote:string;evidenceId:string|null;candidateId:string|null;score:number;audioRange?:{start:number;end:number}};
export type RelationshipMap={nodes:RelationshipNode[];edges:RelationshipEdge[];totalRelations:number;shownRelations:number};
type GraphCandidate={id:string;quote:string;actor?:string|null;datetime?:string|null;dateSource?:string;approximateTimeText?:string|null;isApproximateTime?:boolean;reviewedTime?:string;audioRange?:{start:number;end:number}};
type Input={id:string;name:string;/** The user's own account (a text record from the conversation), so its "저" and "나" are the user. */own?:boolean;analysis?:{relations?:SourceRelation[];candidates?:GraphCandidate[]} |null};
/** The one card every first-person word of the user's own records points to. */
export const SELF_ID="person:나";
const FIRST_PERSON=/^(?:나|저|제|내|본인)$/;
type Fact={id:string;title:string;rawStatement:string;actor?:string|null;evidenceIds:string[];candidateId?:string};
const koreanTime = new Intl.DateTimeFormat("sv-SE", {timeZone:"Asia/Seoul", dateStyle:"short", timeStyle:"short"});
function statementTime(candidate?: GraphCandidate) {
 if (!candidate) return;
 if (candidate.reviewedTime !== undefined) return candidate.reviewedTime || undefined;
 const wording = candidate.approximateTimeText?.split(" · ")[0].trim();
 if (candidate.dateSource === "explicit" && candidate.datetime && candidate.isApproximateTime === false) {
   const timestamp = Date.parse(candidate.datetime);
   if (Number.isFinite(timestamp)) return koreanTime.format(timestamp);
 }
 // For a partial date or an estimated time keep the source wording, including relative days.
 if (wording && candidate.quote.includes(wording)) return wording;
}
/**
 * A stored relation as it should be read now. An earlier analysis may have kept the start of "라고" on a name
 * (성윤서라) or taken a thing for a person (성적표); the name is repaired, a thing is no participant, and a
 * relation left without an actor is dropped.
 */
export function repairRelation<T extends Pick<SourceRelation,"actor"|"target"|"actorKind"|"targetKind"|"quote">>(relation:T):T|null {
 const actor=participantName(relation.actor,relation.actorKind);
 if(!actor || !relation.quote.includes(actor))return null;
 const target=relation.target?participantName(relation.target,relation.targetKind??"person"):null;
 // A target that is not in the quote is left as it is: the reader rejects the whole relation for it.
 const kept=target && target!==actor?target:null;
 return actor===relation.actor && kept===relation.target?relation:{...relation,actor,target:kept,...(kept?{}:{targetKind:null,targetAmbiguous:false,directed:false})};
}
export const participantId=(label:string,kind:"person"|"organization",fileId:string,ambiguous=false)=>
 kind+":"+label.normalize("NFC").trim()+(ambiguous?":"+fileId:"");
export function relationshipGraph(files:Input[],facts:Fact[]):RelationshipMap {
 const nodes=new Map<string,RelationshipNode>(),edges:RelationshipEdge[]=[];let total=0;
 function entity(label:string,kind:"person"|"organization",fileId:string,ambiguous=false,own=false){
  // "저를 밀쳤어요", "제가 말했어요", "나는 들었다": in the user's own record these are one person, the user.
  if(own&&kind==="person"&&FIRST_PERSON.test(label.trim())){const existing=nodes.get(SELF_ID);if(existing){if(!existing.evidenceIds.includes(fileId))existing.evidenceIds.push(fileId);}else nodes.set(SELF_ID,{id:SELF_ID,label:"나",kind:"person",evidenceIds:[fileId],self:true});return SELF_ID;}
  const id=participantId(label,kind,fileId,ambiguous);const existing=nodes.get(id);if(existing){if(!existing.evidenceIds.includes(fileId))existing.evidenceIds.push(fileId);}else nodes.set(id,{id,label,kind,evidenceIds:[fileId],ambiguous});return id;}
 for(const file of files.slice(0,12)) {
  for(const stored of file.analysis?.relations??[]) {
   const relation=repairRelation(stored);
   if(!relation)continue;
   if(!relation.actor || !relation.quote.includes(relation.actor) || (relation.target && !relation.quote.includes(relation.target)) || !relation.quote.includes(relation.action))continue;
   total++;if(edges.length>=36)continue;
   const source=entity(relation.actor,relation.actorKind,file.id,relation.actorAmbiguous,file.own);
   const target=relation.target?entity(relation.target,relation.targetKind??"person",file.id,relation.targetAmbiguous,file.own):"action:"+file.id+":"+relation.id;
   const label=relationLabel(relation);
   if(!relation.target)nodes.set(target,{id:target,label,kind:"action",evidenceIds:[file.id],quote:relation.quote});
   if(source===target)continue;
   const confirmed=facts.some(f=>f.evidenceIds.includes(file.id)&&f.rawStatement===relation.quote&&(f.candidateId===undefined||f.candidateId===relation.candidateId));
   const candidate=file.analysis?.candidates?.find(x=>x.id===relation.candidateId && x.quote===relation.quote);
   edges.push({id:file.id+":"+relation.id,source,target,action:relation.action,label,kind:relation.kind,amount:relation.amount,when:statementTime(candidate),polarity:relation.polarity,directed:relation.target?relation.directed:true,confirmed,quote:relation.quote,evidenceId:file.id,candidateId:relation.candidateId,score:relation.score,audioRange:candidate?.audioRange});
  }
 }
 // Older approved records remain visible; they do not acquire a guessed recipient or relationship.
 for(const fact of facts.filter(f=>!edges.some(e=>e.quote===f.rawStatement&&e.confirmed&&e.evidenceId&&f.evidenceIds.includes(e.evidenceId)&&(f.candidateId===undefined||f.candidateId===e.candidateId))).slice(0,Math.max(0,36-edges.length))) {
  if(!fact.actor || !fact.rawStatement.includes(fact.actor))continue;
  const source=entity(fact.actor,"person",fact.evidenceIds[0]??"manual"),target="action:approved:"+fact.id;
  nodes.set(target,{id:target,label:fact.title,kind:"action",evidenceIds:fact.evidenceIds,quote:fact.rawStatement});
  edges.push({id:"approved:"+fact.id,source,target,action:"확인한 원문",kind:"other",amount:null,polarity:"reported",directed:true,confirmed:true,quote:fact.rawStatement,evidenceId:fact.evidenceIds[0]??null,candidateId:null,score:0});
 }
 return {nodes:[...nodes.values()],edges,totalRelations:Math.max(total,edges.length),shownRelations:edges.length};
}
