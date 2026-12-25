import assert from "node:assert/strict";
import {test} from "node:test";
import {arrangeDiagram,composeBoard} from "./DiagramLayout";
import {diagramSchema,emptyDiagram} from "./DiagramDocument";
import type {RelationshipMap} from "./RelationshipGraph";
import {arrangeBlocks,type Block,type Tie} from "./DiagramArrange";
import {cardBox} from "./DiagramRouting";
import {structureDocument,structureOrder} from "./StructureLayout";
import run from "../../../ai/training/structure-order-run.json";

test("the browser evaluates the trained layer order model with Python parity",()=>{
  const {nodes,edges,scores}=run.parity;
  const actual=structureOrder(nodes,edges as [number,number][]).scores;
  scores.forEach((score,i)=>assert.ok(Math.abs(actual[i]-score)<1e-8));
});

const pairs=[["a","b","f1"],["a","c","f1"],["c","d","f2"],["d","e","f3"],["a","b","f1"]];
const graph:RelationshipMap={
  nodes:["a","b","c","d","e","solo"].map(id=>({id,label:id,kind:"person",evidenceIds:[]})),
  edges:pairs.map(([source,target,evidenceId],i)=>({id:"r"+i,source,target,evidenceId,
    action:"연락했다",kind:"communication",amount:null,polarity:"reported",directed:true,
    confirmed:false,quote:source+"는 "+target+"에게 연락했다",candidateId:String(i),score:.8})),
  totalRelations:pairs.length,shownRelations:pairs.length,
};

test("shared evidence gets editable non-overlapping frames and keeps isolated people ungrouped",()=>{
  const document=emptyDiagram();
  const next=arrangeDiagram(graph,document);
  assert.equal(document.groups.length,0);
  assert.equal(next.groups.length,2);
  assert.equal(next.nodes.a.groupId,next.nodes.b.groupId);
  assert.equal(next.nodes.a.groupId,next.nodes.c.groupId);
  assert.equal(next.nodes.d.groupId,next.nodes.e.groupId);
  assert.notEqual(next.nodes.a.groupId,next.nodes.d.groupId);
  assert.equal(next.nodes.solo.groupId,undefined);
  // A frame the app made stays behind its cards; only the user gives one a colour.
  assert.deepEqual(next.groups.map(g=>g.color),["slate","slate"]);
  const [a,b]=next.groups;
  assert(a.x+a.width<=b.x || b.x+b.width<=a.x || a.y+a.height<=b.y || b.y+b.height<=a.y);
  assert.deepEqual(arrangeDiagram(graph,next),next);
  assert(diagramSchema.safeParse(next).success);
  const board=composeBoard(graph,next);
  for (const n of board.nodes) {
    const g=next.groups.find(f=>f.id===n.groupId);
    const card=cardBox(n);
    if (g) assert(card.left-16>=g.x && card.right+16<=g.x+g.width && card.top>=g.y+48 && card.bottom+16<=g.y+g.height);
  }
  assert.equal(board.edges.length,pairs.length);
  assert.deepEqual(board.edges.map(e=>e.quote),graph.edges.map(e=>e.quote));
});

test("arrange preserves hand-drawn frame size, offsets, explicit ungrouping and custom ink",()=>{
  const original=emptyDiagram();
  original.nodes.a={x:75,y:95,groupId:"group:own",subtitle:"직접 적은 설명"};
  original.nodes.b={x:425,y:135,groupId:"group:own"};
  original.nodes.d={x:400,y:410,groupId:null};
  original.groups.push({id:"group:own",label:"확인할 자료",color:"rose",x:10,y:20,width:580,height:280});
  original.edges.r0={labelX:180,labelY:140,viaX:200,dashed:false,label:"직접 작성"};
  original.edges.r2={points:[{x:500,y:300}],color:"rose"};
  const next=arrangeDiagram(graph,original);
  const g=next.groups.find(frame=>frame.id==="group:own")!;
  assert.deepEqual([g.label,g.color,g.width,g.height],["확인할 자료","rose",580,280]);
  assert.deepEqual([next.nodes.a.x-g.x,next.nodes.a.y-g.y,next.nodes.b.x-g.x,next.nodes.b.y-g.y],[65,75,415,115]);
  assert.equal(next.nodes.d.groupId,null);
  assert.equal(next.nodes.a.subtitle,"직접 적은 설명");
  // What was put in its place by hand goes along with its cards; a line whose cards part finds its own way again.
  const [dx,dy]=[next.nodes.a.x-75,next.nodes.a.y-95];
  assert.deepEqual(next.edges,{r0:{...original.edges.r0,labelX:180+dx,labelY:140+dy,viaX:200+dx},r2:{color:"rose"}});
  assert.equal(composeBoard(graph,original).nodes[0].x,75);
});

test("a frame with multiple displayed action types has a neutral caption",()=>{
  const mixed=structuredClone(graph);
  mixed.edges.push({...mixed.edges[0],id:"payment:1",kind:"payment",evidenceId:"separate-receipt"});
  const next=arrangeDiagram(mixed,emptyDiagram());
  assert.equal(next.groups.find(g=>g.id===next.nodes.a.groupId)?.label,"함께 언급된 항목");
});

test("cards that start between two pixels are put on whole ones, those of a column exactly below each other",()=>{
  const loose={...graph,edges:graph.edges.map(edge=>({...edge,evidenceId:undefined}))} as unknown as RelationshipMap, document=emptyDiagram();
  graph.nodes.forEach(({id},i)=>{document.nodes[id]={x:301.1*i+i/3,y:97.3*(i%3)+i/7};});
  const next=structureDocument(composeBoard(loose,document),document);
  const cards=composeBoard(loose,next).nodes;
  assert.ok(cards.every(({x,y})=>Number.isInteger(x)&&Number.isInteger(y)),JSON.stringify(cards.map(({x,y})=>[x,y])));
  const across=[...new Set(cards.map(({x})=>x))].sort((a,b)=>a-b);
  assert.ok(across.every((x,i)=>!i||x-across[i-1]>20),JSON.stringify(across));
});

test("a pair that no tie joins to the rest lies flat below it on a square page and stands beside it on a wide one",()=>{
  const blocks=Array.from({length:5},():Block=>({width:150,height:110})), tie=(a:number,b:number,lines=1):Tie=>({a,b,weight:(lines+1)/2,lines,width:170,height:44*lines});
  const row=(all:Block[])=>[all.map((_,i)=>({x:i,y:0}))], draw=(page:number)=>arrangeBlocks(blocks,[tie(0,1,3),tie(1,2),tie(3,4)],row,undefined,page);
  const square=draw(1), wide=draw(2), rest=[0,1,2];
  assert.equal(square[3].y,square[4].y);
  assert.ok(rest.every(i=>square[i].y<square[3].y));
  assert.equal(wide[3].x,wide[4].x);
  assert.ok(rest.every(i=>wide[i].x<wide[3].x));
  // Many pairs take no larger a page than when all of them stand alike, and none lies on another.
  const pairs=Array.from({length:60},():Block=>({width:150,height:96})), at=arrangeBlocks(pairs,Array.from({length:30},(_,i)=>tie(2*i,2*i+1)),row);
  const across=Math.max(...at.map(p=>p.x))+75, down=Math.max(...at.map(p=>p.y))+48;
  assert.ok(Math.max(across/1.5,down)<1510,across+" x "+down);
  assert.ok(at.every((p,i)=>at.every((q,k)=>k<=i || Math.abs(p.x-q.x)>=150 || Math.abs(p.y-q.y)>=96)));
});
