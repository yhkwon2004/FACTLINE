import {oldSpellings,oneOfTheirs,oneThroughout,ownless,postOf,spelled} from "./PersonWords";
import { relationLabel } from "../ai/labels";
import { findMentions, participantName, personIdentity, vouchedGivenNames } from "../ai/mentions";
import { PRONOUNS, ROLE_NOUNS } from "../ai/lexicon";
import { wordClass } from "../ai/names";
import { tokenize } from "../ai/text";
import { isCommonWord } from "../ai/vocabulary";
import { personKind } from "../ai/people";
import { predicatesOf } from "../ai/acts";
import { chatLine } from "../ai/chat";
import { finalOf } from "../ai/hangul";
import { sentenceNames } from "./Sentences";
export type SourceRelation={id:string;candidateId:string;actor:string;target:string|null;actorKind:"person"|"organization";targetKind?:"person"|"organization"|null;actorAmbiguous?:boolean;targetAmbiguous?:boolean;
 /** Not written in the sentence: worked out from the clauses around the act (때려서 신고했어요: who hit is the one told of before, who was hit the writer). */actorImplied?:boolean;targetImplied?:boolean;
 /** Whom the word of the sentence points at among the people the record told of before it (걔 → 채율, 오빠 → 둘째 오빠): worked out, too. */actorIs?:string;targetIs?:string;
 /** Where `action` stands in `quote`, and the clauses of the quote that tell it. An analysis made before several acts of a sentence were read has neither. */actionAt?:number;clause?:{start:number;end:number};
 /** The sentence has whom it was done to for its subject (남편한테 맞았어요, 민수가 저한테 빌려 갔어요). */turned?:boolean;
 /** 최유나 of 저랑 최유나를 때렸어요, beside 저: others who did it or had it done, each told of by a relation of their own. */beside?:string[];
 action:string;kind:string;typeLabel:string;score:number;polarity:"reported"|"denied"|"uncertain"|"planned";directed:boolean;amount:string|null;quote:string;sourceSpan:{start:number;end:number};mentions:Array<{text:string;kind:string;ambiguous:boolean;tentative?:boolean}>;model:string};
/** Whose words a record is: the user's own, or somebody else's, by name where the user gives it. */
export type Writer={me:boolean;name?:string};
export type RelationshipNode={id:string;label:string;kind:"person"|"organization"|"action";evidenceIds:string[];ambiguous?:boolean;quote?:string;/** The user: the first person of records the user wrote. */self?:boolean;
 /** The one a record is the words of, when nobody has said who that is; and what the record is called. */writes?:string;
 /** Read as a name only as a guess, in every sentence that gives it. */tentative?:boolean;
 /** Ids this card had before: a person's from when the case did not give one name for them (김도하 대리, 도하), an act's from when statements were numbered. A saved map is taken over from them (DiagramAdopt). */aliases?:string[]};
export type RelationshipEdge={/** The record and the words of its sentence, so that what the user sets on a statement stays with it when the record is edited. */id:string;/** The id it had when statements were numbered. */alias?:string;source:string;target:string;action:string;/** Short display form of `action`; the verbatim wording stays in `action` and `quote`. */label?:string;kind:string;amount:string|null;when?:string;polarity:SourceRelation["polarity"];directed:boolean;confirmed:boolean;
 /** Its sentence does not say who, or points at them with a word such as 걔: worked out from what is told around it. */sourceImplied?:boolean;targetImplied?:boolean;
 quote:string;evidenceId:string|null;candidateId:string|null;score:number;audioRange?:{start:number;end:number}};
/** A sentence of a record that the map has no line for. */
export type OffMap={evidenceId:string;candidateId:string;quote:string};
export type RelationshipMap={nodes:RelationshipNode[];edges:RelationshipEdge[];totalRelations:number;shownRelations:number;/** What the records tell besides. */offMap?:OffMap[]};
type GraphCandidate={id:string;quote:string;actor?:string|null;datetime?:string|null;dateSource?:string;approximateTimeText?:string|null;isApproximateTime?:boolean;reviewedTime?:string;audioRange?:{start:number;end:number}};
type Input=Source&{name:string;analysis?:{relations?:SourceRelation[];candidates?:GraphCandidate[]} |null};
/** Where a word for a person stands: whose words the record is says who its "저" and "나" are. */
type Source={id:string;name?:string;/** The user's own account, such as a text record from the conversation. */own?:boolean;writer?:Writer;/** A recording: its words were said, not written. */spoken?:boolean};
/** The one card every first-person word of the user's own records points to. */
export const SELF_ID="person:나";
const FIRST_PERSON=/^(?:나|저|제|내|우리|저희|본인)$/;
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
export function repairRelation<T extends Pick<SourceRelation,"actor"|"target"|"actorKind"|"targetKind"|"quote">&Partial<Pick<SourceRelation,"mentions"|"actorImplied"|"targetImplied"|"clause">>>(relation:T,vouched?:ReadonlySet<string>):T|null {
 const actor=relation.actorImplied?leftOut(relation.actor,vouched):settle(relation.quote,relation.actor,relation.actorKind,vouched,!!relation.clause);
 if(!actor.name || (!relation.actorImplied && !FIRST_PERSON.test(actor.name) && !relation.quote.includes(actor.name)))return null;
 const target=!relation.target?{name:null}:relation.targetImplied?leftOut(relation.target,vouched):settle(relation.quote,relation.target,relation.targetKind??"person",vouched,!!relation.clause);
 // A target that is not in the quote is left as it is: the reader rejects the whole relation for it.
 const kept=target.name && target.name!==actor.name?target.name:null;
 const settled=new Map<string,Settled>(relation.actorImplied?[]:[[relation.actor,actor]]);
 if(relation.target&&!relation.targetImplied&&relation.targetKind!=="organization")settled.set(relation.target,target);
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
function settle(quote:string,label:string,kind:"person"|"organization",vouched?:ReadonlySet<string>,byClause=false):Settled{
 const name=participantName(label,kind,vouched);
 if(kind!=="person")return {name};
 // 저, 선생님: a word for a person is one, whoever it turns out to be.
 if(name&&(PRONOUNS.has(name)||ROLE_NOUNS.has(name)||!wordToo(name)))return {name};
 const bare=label.normalize("NFC").trim();
 // 아이, 사람들, 이사님: a noun that means someone is one, too, where the reading of the clause it stands in took it for one.
 if(byClause&&meansSomeone(bare))return {name:bare};
 const reading=readAgain(quote,bare,vouched);
 return reading?{name:bare,reading}:{name:null};
}
/** 걔, 그 사람, 둘, 누군가: who is meant is not said, but someone is. */
const SOMEONE=/^(?:걔|쟤|얘|이|그|저|둘|셋|넷|한|두|세|네|몇|어떤|다른|누군가|누가|자기|본인|서로|귀하|상대|상대방)(?:네|들)?(?:\s|$)/;
const meansSomeone=(word:string)=>SOMEONE.test(word)||personKind(word.split(" ").at(-1)!)!==null;
/** Someone the sentence leaves out: the writer, or whoever the record tells of around it. A name that is a word, too, needs the case to vouch for it. */
function leftOut(label:string,vouched?:ReadonlySet<string>):Settled{
 const name=label.normalize("NFC").trim();
 return {name:FIRST_PERSON.test(name)||vouched?.has(name)||meansSomeone(name)||ROLE_NOUNS.has(name)||!wordToo(name)?name:null};
}
/**
 * Whether its record gives what a relation says: the act in its sentence, and whoever did it and had it done in the
 * sentence or, where that leaves them out, elsewhere in the record. The one who writes is in all of it.
 */
export function isGrounded(relation:Pick<SourceRelation,"actor"|"target"|"action"|"quote"|"actorImplied"|"targetImplied">,record:string){
 const given=(name:string,implied?:boolean)=>FIRST_PERSON.test(name)||(implied?record:relation.quote).includes(name);
 return !!relation.actor&&!!relation.action&&relation.quote.includes(relation.action)&&given(relation.actor,relation.actorImplied)&&(!relation.target||given(relation.target,relation.targetImplied));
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
export type CasePeople={vouched:ReadonlySet<string>;identity:(label:string)=>string;/** 남편 → 김민수, 박부장 → 박성호: whom the user's own records call by a word in one place and by name in another. */called?:ReadonlyMap<string,string>};
type PersonRelation=Pick<SourceRelation,"actor"|"target"|"actorKind"|"targetKind"|"quote">&Partial<Pick<SourceRelation,"actorAmbiguous"|"targetAmbiguous"|"mentions"|"actorImplied"|"targetImplied"|"clause">>;
export function casePeople(relations:Iterable<PersonRelation>,named:Iterable<string>=[],/** Those the user names as the writers of records. */writers:Iterable<string>=[],/** What the user's own records tell. */own:Iterable<PersonRelation>=[]):CasePeople{
 const list=[...relations];
 const people=(r:PersonRelation)=>(r.mentions??[]).filter(m=>m.kind==="person"&&!m.ambiguous&&!m.tentative).map(m=>m.text.normalize("NFC").trim());
 const given=vouchedGivenNames(list.flatMap(people));
 const wrote=[...writers].flatMap(name=>{const who=calledBy(name);return who.kind==="person"&&!who.ambiguous&&!FIRST_PERSON.test(who.text)?[who.text]:[];});
 for(const name of [...named,...wrote,...vouchedGivenNames(wrote)])if(name.trim())given.add(name.normalize("NFC").trim());
 const vouched=new Set(given);
 for(const r of list)for(const name of people(r))
  if(!vouched.has(name)&&wordToo(name)&&readAgain(r.quote,name,given)==="sure")vouched.add(name);
 const labels:string[]=[...wrote];
 for(const stored of list){
  const r=repairRelation(stored,vouched);
  if(!r)continue;
  if(r.actorKind==="person"&&!r.actorAmbiguous)labels.push(r.actor);
  if(r.target&&(r.targetKind??"person")==="person"&&!r.targetAmbiguous)labels.push(r.target);
 }
 const identity=personIdentity(labels);
 return {vouched,identity,called:introductions([...own].flatMap(r=>repairRelation(r,vouched)??[]),identity)};
}
/** 남편 김민수가, 남편인 김민수; 김민수는 제 남편이에요. */
const COPULA="(?:이에요|예요|입니다|이고|인데|이며|이야|야|임|이었|였|이라|라서|이자)",literal=(text:string)=>text.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
/**
 * Whom the user calls by a word in one record and by name in another: 남편 where one sentence says 남편 김민수, 박 부장 and 부장님 where
 * one says 박성호 부장. Only where one name goes by the word and nobody else does; two 부장 stay as they are written.
 */
function introductions(own:PersonRelation[],identity:(label:string)=>string):Map<string,string>{
 const names=new Map<string,Set<string>>(),holders=new Map<string,Set<string>>(),unnamed=new Set<string>(),read=new Set<string>();
 const add=(to:Map<string,Set<string>>,word:string,name:string)=>to.set(word,(to.get(word)??new Set()).add(name));
 for(const r of own){
  const people=[...(r.mentions??[]).filter(m=>m.kind==="person"&&!m.tentative),...(r.actorKind==="person"?[{text:r.actor,ambiguous:!!r.actorAmbiguous}]:[]),...(r.target&&r.targetKind!=="organization"?[{text:r.target,ambiguous:!!r.targetAmbiguous}]:[])];
  for(const {text,ambiguous} of people){
   const word=text.normalize("NFC").trim(),key=r.quote+"\n"+word;
   if(read.has(key))continue;
   read.add(key);
   if(ambiguous){unnamed.add(word);continue;}
   const name=identity(word),bare=literal(word.split(" ")[0]),held=postOf(word)??postOf(new RegExp(`${bare}\\s[가-힣]+`).exec(r.quote)?.[0].replace(/(?:이|가|은|는|을|를|께|한테|에게)?(?:서|서는)?$/,"")??"");
   if(held?.name)add(holders,held.post,name);
   for(const m of r.quote.matchAll(new RegExp(`(?:^|[\\s,(])((?:(?:제|내|우리|저희|전|새|큰|작은)\\s)*[가-힣]{1,6}?)(?:인|이자|이었던|였던)?\\s${bare}`,"g")))if(oneOfTheirs(m[1]))add(names,spelled(m[1]),name);
   for(const m of r.quote.matchAll(new RegExp(`${bare}(?:이?(?:는|가)|은|이)?\\s((?:제|내|우리|저희)\\s(?:전\\s)?[가-힣]{1,6}?)${COPULA}`,"g")))if(oneOfTheirs(m[1]))add(names,spelled(m[1]),name);
  }
 }
 const called=new Map<string,string>(),sole=(among:Iterable<string>)=>{const [one,...more]=new Set(among);return more.length?undefined:one;};
 for(const [word,by] of names){const name=sole(by);if(name)called.set(word,name);}
 for(const word of unnamed){
  const held=postOf(word);
  if(!held||held.name)continue;
  const by=[...holders.get(held.post)??[]],name=sole(held.surname?by.filter(one=>one.startsWith(held.surname)):by);
  // 부장님, where 이 부장 or 옆 부서 부장님 is told of as well, may be either.
  const others=held.surname?false:[...unnamed].some(one=>one!==word&&(postOf(one)?.post===held.post?!!postOf(one)!.surname&&!name?.startsWith(postOf(one)!.surname):new RegExp(`\\s${held.post}님?$`).test(one)));
  if(name&&!others)called.set(spelled(word),name);
 }
 return called;
}
/**
 * Whether the relation read `label` only as a guess: 노아는 못 봤다고 했어요. A sentence that leaves someone out says
 * nothing of how their name was read.
 */
export const guessed=(relation:Partial<Pick<SourceRelation,"mentions"|"actor"|"target"|"actorImplied"|"targetImplied">>,label:string):boolean|undefined=>
 (relation.actorImplied&&label===relation.actor)||(relation.targetImplied&&label===relation.target)?undefined
 :!!relation.mentions?.some(m=>m.kind==="person"&&m.tentative&&m.text===label)&&!relation.mentions.some(m=>m.kind==="person"&&!m.tentative&&m.text===label);
export const participantId=(label:string,kind:"person"|"organization",fileId:string,ambiguous=false)=>
 kind+":"+label.normalize("NFC").trim()+(ambiguous?":"+fileId:"");
export type Card={id:string;label:string;kind:"person"|"organization";self?:true;/** What the record is called whose writer nobody has named. */writes?:string;/** Not known by name: told of only by a word for someone. */unnamed:boolean;/** Ids it had before one card stood for all the ways the case names its person. */aliases:string[]};
/**
 * The card a participant stands on: one for the user, one for each name of the case, and one for whoever a word means in
 * one record or, in the records the user wrote, in all of them (남편 of two messages is one husband).
 */
export function cardOf(label:string,kind:"person"|"organization",file:Source,ambiguous:boolean,people:Pick<CasePeople,"identity"|"called">):Card{
 const word=label.normalize("NFC").trim(),alias=participantId(word,kind,file.id,ambiguous),card=(id:string,label:string,unnamed:boolean,...before:string[]):Card=>({id,label,kind,unnamed,aliases:before.filter(one=>one!==id)});
 if(kind==="person"&&FIRST_PERSON.test(word)){
  // "저를 밀쳤어요", "제가 말했어요", "저희 집에 찾아왔어요": one person, the user in the user's own record and the writer in another.
  // Until the user says whose words a record is, its writer has a card of their own.
  const {writer}=file,writes=participantId("나",kind,file.id,true),name=writer?.me?undefined:writer?.name?.normalize("NFC").trim();
  // 우리, 저희: a card of its own in maps from before.
  if(file.own||writer?.me)return {...card(SELF_ID,"나",false,...(writer?.me?[writes,alias]:/^(?:우리|저희)$/.test(word)?[alias]:[])),self:true};
  if(!name||FIRST_PERSON.test(name))return {...card(writes,file.spoken?"말한 사람":"글쓴이",true,alias),writes:file.name??""};
  // 김민수, 남편: whoever that word means in the user's own records.
  const who=calledBy(name),one=cardOf(who.text,who.kind,{id:file.id,own:true},who.ambiguous,people);
  return {...one,label:one.unnamed?name:one.label,aliases:[...new Set([...one.aliases,writes,alias])]};
 }
 // 학교, 회사: one place in all the user wrote, though its name is not told.
 const own=!!(file.own||file.writer?.me);
 if(kind==="organization"){
  // 한빛상사, ㈜한빛상사, 주식회사 한빛상사: one firm.
  const firm=firmName(word);
  return card(own?participantId(firm,kind,file.id):participantId(firm,kind,file.id,ambiguous),word,ambiguous,alias,...(own?[participantId(word,kind,file.id)]:[]));
 }
 // 김도하 대리, 김도하 씨, 도하: one card for one person of the case.
 if(!ambiguous){const name=people.identity(label);return card(participantId(name,kind,file.id),/\s/.test(name)?word:name,false,alias);}
 // 채율이 엄마, 이서연 어머니: by whose she is, called as the record calls her. 이모 씨 is no 이모.
 const whose=people.identity(word),one=/\s/.test(whose)?whose:word,throughout=own&&oneThroughout(word),before=throughout?oldSpellings(word).map(old=>participantId(old,kind,"나",true)):[];
 // 남편, where another record says 남편 김민수.
 const name=own?people.called?.get(spelled(word)):undefined;
 if(name)return card(participantId(name,kind,file.id),name,false,alias,participantId(spelled(word),kind,"나",true),...before);
 return card(participantId(spelled(one),kind,throughout?"나":file.id,true),own?ownless(word):word,true,alias,...before);
}
/**
 * Whom the user means by a word for the writer of a record: read as in a sentence of the user's own (남편한테 들었어요),
 * and, where that gives only a part of it (한빛초등학교, 중고나라 판매자), the word as it is.
 */
export function calledBy(name:string):{text:string;kind:"person"|"organization";ambiguous:boolean}{
 const word=name.normalize("NFC").trim().replace(/\s+/g," ");
 let who=CALLED.get(word);
 if(!who){
  if(COMPANY.test(word))return {text:word,kind:"organization",ambiguous:false};
  const bare=withoutTitle(word),sentence=word+"한테 들었어요.",heard=findMentions(sentence,tokenize(sentence),{}).filter(m=>[word,bare].includes(m.text)||word===m.text+"이"||word.endsWith(" "+m.text)&&!m.ambiguous);
  who=heard.length===1?{text:heard[0].text,kind:heard[0].kind,ambiguous:heard[0].ambiguous}
   :{text:bare,kind:personKind(word.split(" ").at(-1)!)==="office"?"organization":"person",ambiguous:bare===word&&(ROLE_NOUNS.has(word)||meansSomeone(word))};
  if(CALLED.size>=200)CALLED.clear();
  CALLED.set(word,who);
 }
 return who;
}
/** 한빛상사 for ㈜한빛상사, (주) 한빛상사 and 주식회사 한빛상사. */
const firmName=(word:string)=>word.replace(/^(?:주식회사|유한회사|\(주\)|㈜)\s*|\s*(?:주식회사|유한회사|\(주\)|㈜)$/g,"")||word;
const CALLED=new Map<string,ReturnType<typeof calledBy>>(),withoutTitle=personIdentity([]),COMPANY=/^(?:주식회사|유한회사|\(주\)|㈜|[가-힣]{2}법인\s)|(?:주식회사|\(주\)|㈜)$/;
/** The people a record gives by name. */
export const namesIn=(relations:Iterable<Partial<Pick<SourceRelation,"mentions">>>)=>
 new Set([...relations].flatMap(r=>(r.mentions??[]).filter(m=>m.kind==="person"&&!m.ambiguous).map(m=>m.text)));
/** 어떻게 해야 할까요?, 알려 주세요, 돌려받고 싶어요: asks or wishes instead of telling. */
const ASKING=/[?？]\s*$|(?:나요|[은는인던]가요|주세요|주십시오|싶(?:어요?|습니다|다|네요?|은데요?|음))[\s.!~…ㅠㅜㅋㅎ]*$/, WONDERING=/([가-힣])까요?[\s.!~…ㅠㅜㅋㅎ]*$/;
/** 무섭다, 너무 힘들어요: how one feels and nothing else. */
const FEELING=/^(?:(?:너무|정말|진짜|많이|아주|계속|그냥|요즘|지금|아직도?|매일|저는|나는|전|난|마음이|기분이)\s*)*(?:무섭|무서|힘들|힘듭|슬프|슬퍼|괴롭|괴로|우울|불안|답답|억울|속상|서럽|서러|외롭|외로|두렵|두려|막막|지쳤|지치|미치겠|죽겠|짜증|화가\s*[나났]|눈물이?\s*[나났])\S*[\s.!~…ㅠㅜㅋㅎ]*$/;
const told=new Map<string,boolean>();
/** Whether a sentence tells something that a reader of the map would miss: no question, no wish, no bare feeling and no line of a saved conversation. */
export function tellsSomething(quote:string){
 let known=told.get(quote);
 if(known===undefined){
  // 어떻게 할까요, but not 제가 봤으니까요.
  const wonders=WONDERING.exec(quote);
  known=!ASKING.test(quote)&&!(wonders&&finalOf(wonders[1])==="ㄹ")&&!FEELING.test(quote)&&!chatLine(quote)&&predicatesOf(tokenize(quote)).length>0;
  if(told.size>4000)told.clear();
  told.set(quote,known);
 }
 return known;
}
/** A map holds no more statements than can be read. */
const MOST_EDGES=120;
type Told={file:Input;relation:SourceRelation;/** Its sentence and which statement of it. */name:string;record:string;byName:ReadonlySet<string>;confirmed:boolean};
/** The statements that are drawn when there are too many: one of every record before a second of any, then what the user confirmed, then the newest. */
function drawnOf(told:Told[],files:Input[]):Told[]{
 if(told.length<=MOST_EDGES)return told;
 const first=new Map<string,Told>(),at=new Map(files.map((file,index)=>[file.id,index]));
 for(const one of told){const held=first.get(one.file.id);if(!held||one.confirmed&&!held.confirmed)first.set(one.file.id,one);}
 const rank=(one:Told)=>first.get(one.file.id)===one?0:one.confirmed?1:2;
 const drawn=new Set(told.map((one,index)=>({one,index})).sort((a,b)=>rank(a.one)-rank(b.one)||at.get(b.one.file.id)!-at.get(a.one.file.id)!||a.index-b.index).slice(0,MOST_EDGES).map(({one})=>one));
 return told.filter(one=>drawn.has(one));
}
/** The map of what the records tell; `files` are given from the oldest to the newest. */
export function relationshipGraph(files:Input[],facts:Fact[],people:CasePeople=casePeople(files.flatMap(file=>file.analysis?.relations??[]),[],[],files.filter(file=>file.own||file.writer?.me).flatMap(file=>file.analysis?.relations??[]))):RelationshipMap {
 const nodes=new Map<string,RelationshipNode>(),edges:RelationshipEdge[]=[],read=new Set<string>();
 function entity(label:string,kind:"person"|"organization",file:Source,ambiguous=false,tentative?:boolean){
  const card=cardOf(label,kind,file,ambiguous,people),existing=nodes.get(card.id);
  if(existing){
   if(!existing.evidenceIds.includes(file.id))existing.evidenceIds.push(file.id);
   if(existing.tentative&&tentative===false)delete existing.tentative;
   if(existing.ambiguous&&!card.unnamed)existing.ambiguous=false;
   for(const alias of card.aliases)if(!existing.aliases?.includes(alias))(existing.aliases??=[]).push(alias);
  }
  else nodes.set(card.id,{id:card.id,label:card.label,kind:card.kind,evidenceIds:[file.id],...(card.self?{self:true}:{ambiguous:card.unnamed}),...(card.writes!==undefined?{writes:card.writes}:{}),...(tentative?{tentative}:{}),...(card.aliases.length?{aliases:card.aliases}:{})});
  return card.id;}
 const factsOf=new Map<string,Fact[]>(),keyOf=(evidenceId:string,quote:string)=>evidenceId+"\n"+quote;
 for(const fact of facts)for(const id of fact.evidenceIds){const key=keyOf(id,fact.rawStatement),same=factsOf.get(key);if(same)same.push(fact);else factsOf.set(key,[fact]);}
 const sure=(relation:SourceRelation,file:Input)=>(factsOf.get(keyOf(file.id,relation.quote))??[]).filter(f=>f.candidateId===undefined||f.candidateId===relation.candidateId);
 const told:Told[]=[];
 for(const file of files) {
  const relations=file.analysis?.relations??[],candidates=file.analysis?.candidates??[],record=[...candidates,...relations].map(x=>x.quote).join("\n");
  const byName=namesIn(relations),nameOf=sentenceNames([...candidates,...relations.map(({candidateId:id,quote})=>({id,quote}))]),order=new Map<string,number>();
  for(const stored of relations) {
   // r3 is the first statement of its sentence, r3.1 the next.
   const before=order.get(stored.candidateId)??0,which=Number(/\.(\d+)$/.exec(stored.id)?.[1]??before);order.set(stored.candidateId,before+1);
   const relation=repairRelation(stored,people.vouched);
   if(relation&&isGrounded(relation,record))told.push({file,relation,name:nameOf({id:relation.candidateId,quote:relation.quote})+(which?"."+which:""),record,byName,confirmed:sure(relation,file).length>0});
  }
 }
 const drawn=drawnOf(told,files),cut=told.length-drawn.length,shown=new Set(drawn),settled=new Set<Fact>();
 for(const one of told)if(!shown.has(one)){read.add(keyOf(one.file.id,one.relation.quote));for(const fact of sure(one.relation,one.file))settled.add(fact);}
 for(const {file,relation,name,record,byName,confirmed} of drawn) {
  // 걔가 때렸어요: on the card of whom the record told of before, as long as it does.
  const stands=(label:string,kind:"person"|"organization",ambiguous:boolean|undefined,is:string|undefined)=>is&&record.includes(is)?entity(is,"person",file,!byName.has(is)):entity(label,kind,file,ambiguous,guessed(relation,label));
  const source=stands(relation.actor,relation.actorKind,relation.actorAmbiguous,relation.actorIs);
  const target=relation.target?stands(relation.target,relation.targetKind??"person",relation.targetAmbiguous,relation.targetIs):"action:"+file.id+":"+name;
  const label=relationLabel(relation);
  if(!relation.target)nodes.set(target,{id:target,label,kind:"action",evidenceIds:[file.id],quote:relation.quote,aliases:["action:"+file.id+":"+relation.id]});
  if(source===target)continue;
  const candidate=file.analysis?.candidates?.find(x=>x.id===relation.candidateId && x.quote===relation.quote);
  const workedOut={...(relation.actorImplied||relation.actorIs?{sourceImplied:true}:{}),...(relation.target&&(relation.targetImplied||relation.targetIs)?{targetImplied:true}:{})};
  edges.push({id:file.id+":"+name,alias:file.id+":"+relation.id,source,target,action:relation.action,label,kind:relation.kind,amount:relation.amount,when:statementTime(candidate),polarity:relation.polarity,directed:relation.target?relation.directed:true,confirmed,...workedOut,quote:relation.quote,evidenceId:file.id,candidateId:relation.candidateId,score:relation.score,audioRange:candidate?.audioRange});
  for(const fact of sure(relation,file))settled.add(fact);
 }
 // Older approved records remain visible; they do not acquire a guessed recipient or relationship.
 const loose=facts.filter(fact=>!settled.has(fact)&&fact.actor&&fact.rawStatement.includes(fact.actor)),room=Math.max(0,MOST_EDGES-edges.length);
 for(const fact of loose.slice(0,room)) {
  const source=entity(fact.actor!,"person",files.find(f=>f.id===fact.evidenceIds[0])??{id:fact.evidenceIds[0]??"manual"}),target="action:approved:"+fact.id;
  nodes.set(target,{id:target,label:fact.title,kind:"action",evidenceIds:fact.evidenceIds,quote:fact.rawStatement});
  edges.push({id:"approved:"+fact.id,source,target,action:"확인한 원문",kind:"other",amount:null,polarity:"reported",directed:true,confirmed:true,quote:fact.rawStatement,evidenceId:fact.evidenceIds[0]??null,candidateId:null,score:0});
 }
 for(const edge of edges)read.add(keyOf(edge.evidenceId??"",edge.quote));
 for(const fact of loose.slice(room))for(const id of fact.evidenceIds)read.add(keyOf(id,fact.rawStatement));
 const offMap:OffMap[]=[];
 for(const file of files)for(const {id,quote} of file.analysis?.candidates??[])if(!read.has(keyOf(file.id,quote))&&tellsSomething(quote))offMap.push({evidenceId:file.id,candidateId:id,quote});
 return {nodes:[...nodes.values()],edges,totalRelations:edges.length+cut+Math.max(0,loose.length-room),shownRelations:edges.length,...(offMap.length?{offMap}:{})};
}
