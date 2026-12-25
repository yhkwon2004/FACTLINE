import assert from "node:assert/strict";
import {casePeople,relationshipGraph,repairRelation,type SourceRelation} from "./RelationshipGraph";
import {adoptDiagram} from "./DiagramAdopt";
import {composeBoard} from "./DiagramLayout";
import {emptyDiagram} from "./DiagramDocument";
import {inspectText} from "../ai/inspect";
const relation:SourceRelation={id:"0",candidateId:"0",actor:"김민수",target:"이서연",actorKind:"person",targetKind:"person",action:"송금했다",kind:"payment",typeLabel:"금전",score:.8,polarity:"reported",directed:true,amount:"5만원",quote:"김민수가 이서연에게 5만원을 송금했다.",sourceSpan:{start:0,end:26},mentions:[],model:"E5 + Ridge"};
const file={id:"f1",name:"record",analysis:{relations:[relation],candidates:[{id:"0",quote:relation.quote,audioRange:{start:2,end:7}}]}};
const result=relationshipGraph([file],[]);
assert.equal(result.nodes.length,2);assert.equal(result.edges[0].audioRange?.start,2);assert.equal(result.edges[0].amount,"5만원");assert.equal(result.edges[0].confirmed,false);
assert.equal(result.nodes.find(n=>n.id===result.edges[0].source)?.label,"김민수");
const denied=relationshipGraph([{...file,analysis:{relations:[{...relation,polarity:"denied"}]}}],[{id:"fact",title:"원문 확인",rawStatement:relation.quote,evidenceIds:["f1"]}]);
assert.equal(denied.edges[0].confirmed,true);assert.equal(denied.edges[0].polarity,"denied");
assert.equal(relationshipGraph([{...file,analysis:{relations:[{...relation,target:"가짜이름"}]}}],[]).edges.length,0);
const ambiguous=relationshipGraph([file,{...file,id:"f2",analysis:{relations:[{...relation,actor:"김씨",quote:"김씨가 이서연에게 5만원을 송금했다.",actorAmbiguous:true}]}}],[]);
assert.equal(ambiguous.nodes.filter(n=>n.label==="이서연").length,1);
console.log("PASS grounded directed relationship map, denial, source/audio provenance");

const datedQuote="2026년 11월 17일 오전 10시 20분 "+relation.quote;
const dated={...file,analysis:{relations:[{...relation,quote:datedQuote}],candidates:[{id:"0",quote:datedQuote,datetime:"2026-11-17T01:20:00Z",dateSource:"explicit",isApproximateTime:false,approximateTimeText:"2026년 11월 17일 오전 10시 20분"}]}};
assert.equal(relationshipGraph([dated],[]).edges[0].when,"2026-11-17 10:20");
dated.analysis.candidates[0].isApproximateTime=true;
dated.analysis.candidates[0].approximateTimeText="11월 17일";
assert.equal(relationshipGraph([dated],[]).edges[0].when,"11월 17일");
dated.analysis.candidates[0].quote="별개의 진술";
assert.equal(relationshipGraph([dated],[]).edges[0].when,undefined);

// Relations stored by an earlier analysis: a name with the start of "라고" still on it, and a thing taken for a person.
{
  const quote="2025년 7월 20일 성윤서라가 성적표를 전달했고 성윤서로부터 해당 사실 전달받아 인지";
  const stored:SourceRelation={...relation,id:"9",actor:"성윤서라",target:"성적표",action:"전달했고 성윤서로부터 해당 사실 전달받아 인지",quote,sourceSpan:{start:0,end:quote.length},mentions:[]};
  assert.deepEqual(repairRelation(stored)&&{actor:repairRelation(stored)!.actor,target:repairRelation(stored)!.target},{actor:"성윤서",target:null});
  const repaired=relationshipGraph([{...file,analysis:{relations:[stored]}}],[]);
  assert.deepEqual(repaired.nodes.filter(node=>node.kind!=="action").map(node=>node.label),["성윤서"]);
  assert.ok(!repaired.nodes.some(node=>node.label==="성적표" || node.label==="성윤서라"));
  assert.equal(repairRelation(relation),relation);
  console.log("PASS names an earlier analysis got wrong are repaired where the map reads them");
}

// The first person of the user's own record is one card, "나"; in someone else's text it stays an unidentified name.
{
  const said=(id:string,actor:string,target:string|null,quote:string,action:string):SourceRelation=>({...relation,id,candidateId:id,actor,target,actorAmbiguous:/^(?:저|제|나)$/.test(actor),targetAmbiguous:!!target&&/^(?:저|제|나)$/.test(target),action,kind:"other",amount:null,quote});
  const relations=[
    said("0","박지훈","저","박지훈이 집 앞에서 저를 밀쳤어요.","밀쳤어요"),
    said("1","제","이서연","제가 이서연한테 그 일을 말했어요.","말했어요"),
    said("2","나","김민수","나는 김민수에게 30만 원을 빌려줬다.","빌려줬다"),
  ];
  const own=relationshipGraph([{id:"own",name:"글 기록",own:true,analysis:{relations}}],[]);
  const me=own.nodes.filter(node=>node.self);
  assert.deepEqual(me.map(node=>[node.id,node.label]),[["person:나","나"]]);
  assert.equal(own.nodes.length,4);
  assert.equal(own.edges.filter(edge=>edge.source==="person:나"||edge.target==="person:나").length,3);
  const other=relationshipGraph([{id:"chat",name:"대화 내보내기",analysis:{relations}}],[]);
  assert.equal(other.nodes.some(node=>node.self),false);
  const writer=other.nodes.filter(node=>["저","제","나","글쓴이"].includes(node.label));
  assert.deepEqual(writer.map(node=>[node.id,node.label,node.ambiguous,node.writes]),[["person:나:chat","글쓴이",true,"대화 내보내기"]]);
  assert.deepEqual([...writer[0].aliases??[]].sort(),["person:저:chat","person:제:chat"]);
  console.log("PASS the user's own first person is one card; another writer's is not taken for the user");
}

// Whoever a sentence leaves out is drawn from what is told around it, and says so; the act stands with the one who did it.
{
  const read=(id:string,text:string,own=true)=>({id,name:id,own,analysis:{relations:inspectText(text,{referenceDate:"2026-12-07"}).relations as SourceRelation[]}});
  const lines=(map:ReturnType<typeof relationshipGraph>)=>{const label=new Map(map.nodes.map(node=>[node.id,node.label]));return map.edges.map(edge=>[label.get(edge.source),label.get(edge.target),edge.action,!!edge.sourceImplied,!!edge.targetImplied]);};
  // The user is asleep and the husband hits: not an act of the user's.
  assert.deepEqual(lines(relationshipGraph([read("r1","제가 자고 있는데 남편이 저를 때렸어요.")],[])),[["남편","나","때렸어요",false,false]]);
  assert.deepEqual(lines(relationshipGraph([read("r2","남편이 술을 마시고 들어왔어요. 저한테 욕을 했어요.")],[])).at(-1),["남편","나","욕을 했어요",true,false]);
  // 남편 of two messages of the user is one husband; 친구 of two messages may be two.
  const both=relationshipGraph([read("r3","남편이 저를 밀쳤어요."),read("r4","남편이 제 휴대폰을 던졌어요."),read("r5","친구가 저를 도와줬어요."),read("r6","친구가 저를 욕했어요.")],[]);
  assert.deepEqual(both.nodes.filter(node=>node.kind==="person").map(node=>node.label).sort(),["나","남편","친구","친구"]);
  assert.deepEqual([...both.nodes.find(node=>node.label==="남편")!.aliases??[]].sort(),["person:남편:r3","person:남편:r4"]);
  // In records others wrote, each writer may have a husband of their own.
  assert.equal(relationshipGraph([read("o1","남편이 저를 밀쳤어요.",false),read("o2","남편이 저를 밀쳤어요.",false)],[]).nodes.filter(node=>node.label==="남편").length,2);
  console.log("PASS people a sentence leaves out are worked out and marked; one card for whom one writer means");
}

// One person of a case is one card, whatever post or form of the name a sentence uses; a name read only as a guess says so.
{
  const read=(id:string,text:string,knownNames:string[]=[],own=false)=>({id,name:id,own,analysis:{relations:inspectText(text,{referenceDate:"2026-12-07",knownNames}).relations as SourceRelation[]}});
  const people=(map:ReturnType<typeof relationshipGraph>)=>map.nodes.filter(node=>node.kind==="person"&&!node.ambiguous&&!node.self);
  const files=[read("f1","김도하 대리가 저를 불렀어요."),read("f2","김도하씨가 제 가방을 던졌어요."),read("f3","도하는 사과도 안 했어요.",["김도하"])];
  const one=people(relationshipGraph(files,[]));
  assert.deepEqual(one.map(node=>node.label),["김도하"]);
  assert.deepEqual([...one[0].aliases??[]].sort(),["person:김도하 대리","person:도하"]);
  assert.deepEqual([...one[0].evidenceIds].sort(),["f1","f2","f3"]);
  // Two full names with the given name 도하: a bare 도하 could be either, and stays apart.
  const two=people(relationshipGraph([...files,read("f4","박도하가 저를 밀쳤어요.")],[]));
  assert.deepEqual(two.map(node=>node.label).sort(),["김도하","도하","박도하"]);
  // 채율이 엄마 is someone else than 채율.
  const kin=people(relationshipGraph([read("k1","채율이 엄마가 저를 때렸어요."),read("k2","채율이가 저를 밀쳤어요.")],[]));
  assert.deepEqual(kin.map(node=>node.label).sort(),["채율","채율이 엄마"]);
  // A guess stays marked until a sentence gives reason enough.
  const guess=people(relationshipGraph([read("g1","노아는 못 봤다고 했어요.")],[]));
  assert.deepEqual(guess.map(node=>[node.label,node.tentative]),[["노아",true]]);
  const sure=people(relationshipGraph([read("g1","노아는 못 봤다고 했어요."),read("g2","노아가 저를 밀쳤어요.")],[]));
  assert.deepEqual(sure.map(node=>[node.label,node.tentative]),[["노아",undefined]]);
  console.log("PASS one card for one person of the case; a guessed name is marked as one");
}

// A name that is also an everyday word stays a person where the engine reads one now, or where a full name of the case vouches for it.
{
  const read=(id:string,text:string,knownNames:string[]=[])=>({id,name:id,analysis:{relations:inspectText(text,{referenceDate:"2026-12-07",knownNames}).relations as SourceRelation[]}});
  const labels=(map:ReturnType<typeof relationshipGraph>)=>map.nodes.filter(node=>node.kind==="person"&&!node.ambiguous).map(node=>node.label).sort();
  assert.deepEqual(labels(relationshipGraph([read("s1","여름이가 저를 밀쳤어요.")],[])),["여름"]);
  const stored:SourceRelation={...relation,id:"7",actor:"하늘",target:null,targetKind:null,action:"챙겼어요",quote:"하늘이 흐려서 우산을 챙겼어요.",sourceSpan:{start:0,end:17},mentions:[{text:"하늘",kind:"person",ambiguous:false}]};
  assert.equal(repairRelation(stored),null);
  const vouched=relationshipGraph([read("v1","김하루 씨가 저를 불렀어요."),read("v2","하루는 그날 저를 또 불렀어요.",["김하루"])],[]);
  assert.deepEqual(labels(vouched),["김하루"]);
  assert.equal(vouched.edges.length,2);
  // A sentence that shows 노아 vouches for the name where another sentence alone would leave it a guess.
  const alone=[read("n2","노아는 그때 웃었어요.",["노아"])];
  const tentative=(map:ReturnType<typeof relationshipGraph>)=>map.nodes.filter(node=>node.kind==="person"&&!node.ambiguous).map(node=>[node.label,!!node.tentative]);
  assert.notDeepEqual(tentative(relationshipGraph(alone,[])),[["노아",false]]);
  assert.deepEqual(tentative(relationshipGraph([read("n1","노아가 저를 밀쳤어요."),...alone],[])),[["노아",false]]);
  // A name the user masked is a name in every record of the case.
  const masked=[read("m1","기쁨은 그날 제 휴대폰을 가져갔어요.",["기쁨"])];
  assert.deepEqual(labels(relationshipGraph(masked,[])),[]);
  assert.deepEqual(labels(relationshipGraph(masked,[],casePeople(masked.flatMap(file=>file.analysis.relations),["기쁨"]))),["기쁨"]);
  console.log("PASS everyday words the engine reads as names are kept, things are not");
}

// A card saved under the name a sentence used (김도하 대리) keeps its place and role once the case gives it one name.
{
  const read=(id:string,text:string,knownNames:string[]=[])=>({id,name:id,analysis:{relations:inspectText(text,{referenceDate:"2026-12-07",knownNames}).relations as SourceRelation[]}});
  const graph=relationshipGraph([read("f1","김도하 대리가 저를 불렀어요."),read("f2","김도하씨가 제 가방을 던졌어요.")],[]);
  const document={...emptyDiagram(),nodes:{"person:김도하 대리":{x:640,y:480,role:"perpetrator" as const}}};
  const card=composeBoard(graph,adoptDiagram(graph,document)).nodes.find(node=>node.label==="김도하")!;
  assert.deepEqual([card.x,card.y,card.role],[640,480,"perpetrator"]);
  const guessed=composeBoard(relationshipGraph([read("g1","노아는 못 봤다고 했어요.")],[]),emptyDiagram()).nodes.find(node=>node.label==="노아")!;
  assert.equal(guessed.subtitle,"이름 추정 · 확인 필요");
  console.log("PASS saved cards follow the person; a guessed name is shown as a guess");
}
