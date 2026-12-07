import assert from "node:assert/strict";
import {relationshipGraph,repairRelation,type SourceRelation} from "./RelationshipGraph";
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
  assert.equal(other.nodes.filter(node=>["저","제","나"].includes(node.label)).length,3);
  console.log("PASS the user's own first person is one card; another writer's is not taken for the user");
}
