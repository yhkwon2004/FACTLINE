import { relationLabel } from "../ai/labels";
import { findMentions, participantName, personIdentity, vouchedGivenNames } from "../ai/mentions";
import { PRONOUNS, ROLE_NOUNS } from "../ai/lexicon";
import { wordClass } from "../ai/names";
import { tokenize } from "../ai/text";
import { isCommonWord } from "../ai/vocabulary";
export type SourceRelation={id:string;candidateId:string;actor:string;target:string|null;actorKind:"person"|"organization";targetKind?:"person"|"organization"|null;actorAmbiguous?:boolean;targetAmbiguous?:boolean;action:string;kind:string;typeLabel:string;score:number;polarity:"reported"|"denied"|"uncertain"|"planned";directed:boolean;amount:string|null;quote:string;sourceSpan:{start:number;end:number};mentions:Array<{text:string;kind:string;ambiguous:boolean;tentative?:boolean}>;model:string};
export type RelationshipNode={id:string;label:string;kind:"person"|"organization"|"action";evidenceIds:string[];ambiguous?:boolean;quote?:string;/** The user: the first person of records the user wrote. */self?:boolean;
 /** Read as a name only as a guess, in every sentence that gives it. */tentative?:boolean;
 /** Ids this person had before the case gave one name for it (김도하 대리, 도하): a saved diagram keeps its card. */aliases?:string[]};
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
 * (성윤서라) or taken a thing for a person (성적표, 하늘이 흐려서); the name is repaired, a thing is no participant,
 * and a relation left without an actor is dropped. A name that is also a word is read again from its sentence: where
 * the engine now reads it only as a guess, its mention says so. The relation itself is returned when nothing changes.
 */
export function repairRelation<T extends Pick<SourceRelation,"actor"|"target"|"actorKind"|"targetKind"|"quote">&Partial<Pick<SourceRelation,"mentions">>>(relation:T,vouched?:ReadonlySet<string>):T|null {
 const actor=settle(relation.quote,relation.actor,relation.actorKind,vouched);
 if(!actor.name || !relation.quote.includes(actor.name))return null;
 const target=relation.target?settle(relation.quote,relation.target,relation.targetKind??"person",vouched):{name:null};
 // A target that is not in the quote is left as it is: the reader rejects the whole relation for it.
 const kept=target.name && target.name!==actor.name?target.name:null;
 const settled=new Map<string,Settled>([[relation.actor,actor]]);
 if(relation.target&&relation.targetKind!=="organization")settled.set(relation.target,target);
 let marks=false;
 const mentions=relation.mentions?.flatMap(m=>{
  if(m.kind!=="person"||m.ambiguous)return [m];
  let read=settled.get(m.text);
  if(!read)settled.set(m.text,read=settle(relation.quote,m.text,"person",vouched));
  if(!read.name){marks=true;return [];}
  const tentative=read.reading?read.reading==="guess":!!m.tentative;
  if(read.name===m.text&&tentative===!!m.tentative)return [m];
  marks=true;
  const {tentative:_,...rest}=m;
  return [{...rest,text:read.name,...(tentative?{tentative:true}:{})}];
 });
 if(actor.name===relation.actor && kept===relation.target && !marks)return relation;
 return {...relation,actor:actor.name,target:kept,...(kept?{}:{targetKind:null,targetAmbiguous:false,directed:false}),...(marks?{mentions}:{})};
}
type Settled={name:string|null;reading?:"sure"|"guess"};
/**
 * A participant as the engine reads it now. 하늘, 지원, 여름, 원청: a name that is also a word is a person only where
 * its sentence, read again with the names the case vouches for, shows one (여름이가 저를 밀쳤어요, not 하늘이 흐려서
 * 우산을 챙겼어요; 하루는 저를 또 불렀어요 where 김하루 is in the case, not 하루 종일 일했어요).
 */
function settle(quote:string,label:string,kind:"person"|"organization",vouched?:ReadonlySet<string>):Settled{
 const name=participantName(label,kind,vouched);
 if(kind!=="person")return {name};
 // 저, 선생님: a word for a person is one, whoever it turns out to be.
 if(name&&(PRONOUNS.has(name)||ROLE_NOUNS.has(name)||!wordToo(name)))return {name};
 const bare=label.normalize("NFC").trim();
 const reading=readAgain(quote,bare,vouched);
 return reading?{name:bare,reading}:{name:null};
}
/** A name that is also a word of the dictionary or of every day (wordClass in names.ts). */
const wordToo=(name:string)=>isCommonWord(name)||(name.length===2&&["wordlike","everyday","dictionary","shared"].includes(wordClass(name)));
const READ_AGAIN=new Map<string,"sure"|"guess"|null>();
function readAgain(quote:string,name:string,vouched?:ReadonlySet<string>){
 if(!name)return null;
 const sentence=quote.normalize("NFC");
 const known=[...vouched??[]].filter(v=>sentence.includes(v)).sort();
 const key=[sentence,name,...known].join("\u0000");
 let read=READ_AGAIN.get(key);
 if(read===undefined){
  const found=findMentions(sentence,tokenize(sentence),{knownNames:new Set(known)}).filter(m=>m.kind==="person"&&!m.ambiguous&&m.text===name);
  read=found.some(m=>!m.tentative)?"sure":found.length?"guess":null;
  if(READ_AGAIN.size>=2000)READ_AGAIN.clear();
  READ_AGAIN.set(key,read);
 }
 return read;
}
/**
 * What a case says of its people: the names it vouches for, and one name for each person. A full name vouches for its
 * given name (김하루 → 하루), a name the user masked is a name, and a name one sentence shows, read again now, vouches
 * for it in the others (노아가 저를 밀쳤어요 → 노아는 그때 웃었어요).
 */
export type CasePeople={vouched:ReadonlySet<string>;identity:(label:string)=>string};
type PersonRelation=Pick<SourceRelation,"actor"|"target"|"actorKind"|"targetKind"|"quote">&Partial<Pick<SourceRelation,"actorAmbiguous"|"targetAmbiguous"|"mentions">>;
export function casePeople(relations:Iterable<PersonRelation>,named:Iterable<string>=[]):CasePeople{
 const list=[...relations];
 const people=(r:PersonRelation)=>(r.mentions??[]).filter(m=>m.kind==="person"&&!m.ambiguous&&!m.tentative).map(m=>m.text.normalize("NFC").trim());
 const given=vouchedGivenNames(list.flatMap(people));
 for(const name of named)if(name.trim())given.add(name.normalize("NFC").trim());
 const vouched=new Set(given);
 for(const r of list)for(const name of people(r))
  if(!vouched.has(name)&&wordToo(name)&&readAgain(r.quote,name,given)==="sure")vouched.add(name);
 const labels:string[]=[];
 for(const stored of list){
  const r=repairRelation(stored,vouched);
  if(!r)continue;
  if(r.actorKind==="person"&&!r.actorAmbiguous)labels.push(r.actor);
  if(r.target&&(r.targetKind??"person")==="person"&&!r.targetAmbiguous)labels.push(r.target);
 }
 return {vouched,identity:personIdentity(labels)};
}
/** Whether the relation read `label` only as a guess: 노아는 못 봤다고 했어요. */
const guessed=(relation:Partial<Pick<SourceRelation,"mentions">>,label:string)=>
 !!relation.mentions?.some(m=>m.kind==="person"&&m.tentative&&m.text===label)&&!relation.mentions.some(m=>m.kind==="person"&&!m.tentative&&m.text===label);
export const participantId=(label:string,kind:"person"|"organization",fileId:string,ambiguous=false)=>
 kind+":"+label.normalize("NFC").trim()+(ambiguous?":"+fileId:"");
export function relationshipGraph(files:Input[],facts:Fact[],people:CasePeople=casePeople(files.slice(0,12).flatMap(file=>file.analysis?.relations??[]))):RelationshipMap {
 const nodes=new Map<string,RelationshipNode>(),edges:RelationshipEdge[]=[];let total=0;
 function entity(label:string,kind:"person"|"organization",fileId:string,ambiguous=false,own=false,tentative=false){
  // "저를 밀쳤어요", "제가 말했어요", "나는 들었다": in the user's own record these are one person, the user.
  if(own&&kind==="person"&&FIRST_PERSON.test(label.trim())){const existing=nodes.get(SELF_ID);if(existing){if(!existing.evidenceIds.includes(fileId))existing.evidenceIds.push(fileId);}else nodes.set(SELF_ID,{id:SELF_ID,label:"나",kind:"person",evidenceIds:[fileId],self:true});return SELF_ID;}
  // 김도하 대리, 김도하 씨, 도하: one card for one person of the case.
  const name=kind==="person"&&!ambiguous?people.identity(label):label.normalize("NFC").trim();
  const id=participantId(name,kind,fileId,ambiguous),alias=participantId(label,kind,fileId,ambiguous);const existing=nodes.get(id);
  if(existing){if(!existing.evidenceIds.includes(fileId))existing.evidenceIds.push(fileId);if(existing.tentative&&!tentative)delete existing.tentative;if(alias!==id&&!existing.aliases?.includes(alias))(existing.aliases??=[]).push(alias);}
  else nodes.set(id,{id,label:name,kind,evidenceIds:[fileId],ambiguous,...(tentative?{tentative}:{}),...(alias!==id?{aliases:[alias]}:{})});
  return id;}
 for(const file of files.slice(0,12)) {
  for(const stored of file.analysis?.relations??[]) {
   const relation=repairRelation(stored,people.vouched);
   if(!relation)continue;
   if(!relation.actor || !relation.quote.includes(relation.actor) || (relation.target && !relation.quote.includes(relation.target)) || !relation.quote.includes(relation.action))continue;
   total++;if(edges.length>=36)continue;
   const source=entity(relation.actor,relation.actorKind,file.id,relation.actorAmbiguous,file.own,guessed(relation,relation.actor));
   const target=relation.target?entity(relation.target,relation.targetKind??"person",file.id,relation.targetAmbiguous,file.own,guessed(relation,relation.target)):"action:"+file.id+":"+relation.id;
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
