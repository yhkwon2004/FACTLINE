import assert from "node:assert/strict";
import {diagramSchema,emptyDiagram,nextDiagram,readDiagram,storedDiagramSchema} from "./DiagramDocument";
import {composeBoard,layoutFeatures,proposeLayouts,rankLayout,boardBounds} from "./DiagramLayout";
import {boardRoutes,cardBox} from "./DiagramRouting";
import {wrapDiagramText} from "./DiagramText";
import parity from "../../../ai/training/layout-parity.json";
import generator from "../../../ai/training/layout-generator-run.json";
import {predictCoordinates} from "./DiagramLayout";
const network=predictCoordinates(generator.parity.nodes,generator.parity.edges as [number,number][])[0];
assert(Math.abs(network.x-generator.parity.firstCoordinate[0])<1e-8 && Math.abs(network.y-generator.parity.firstCoordinate[1])<1e-8,"Browser coordinate network matches trained Python model");
import type {RelationshipMap} from "./RelationshipGraph";
const actual=layoutFeatures(parity.points.map(([x,y])=>({x,y})),parity.edges as [number,number][]);
actual.forEach((v,i)=>assert.ok(Math.abs(v-parity.features[i])<1e-10,"Python/browser feature parity: "+i));
assert.ok(Number.isFinite(rankLayout(actual)));
const graph:RelationshipMap={nodes:[{id:"person:a",label:"김민수",kind:"person",evidenceIds:["source"]},{id:"person:b",label:"이서연",kind:"person",evidenceIds:["source"]}],edges:[{id:"source:r",source:"person:a",target:"person:b",action:"송금했다",kind:"payment",amount:"5만원",polarity:"denied",directed:true,confirmed:false,quote:"김민수가 이서연에게 송금하지 않았다고 했다.",evidenceId:"source",candidateId:"0",score:.7}],totalRelations:1,shownRelations:1};
const document=emptyDiagram();document.nodes["person:a"]={x:100,y:200,label:"표시 이름",color:"rose"};document.edges["source:r"]={label:"지급 여부",detail:"금액 확인 필요",route:"elbow"};
document.manualNodes.push({id:"manual:n",label:"직접 작성",kind:"note"});document.nodes["manual:n"]={x:750,y:500};document.manualEdges.push({id:"manual:e",source:"person:a",target:"manual:n",label:"메모 연결",directed:true});
const board=composeBoard(graph,document);assert.equal(board.nodes[0].x,100);assert.equal(board.nodes[0].originalLabel,"김민수");assert.equal(board.edges[0].action,"송금했다");assert.equal(board.edges[0].label,"지급 여부");assert.equal(board.edges[0].polarity,"denied");assert.equal(board.edges[0].quote,graph.edges[0].quote);assert.equal(board.edges[1].confirmed,false);assert.equal(board.edges[1].evidenceId,null);assert.equal(board.edges[1].manual,true);
assert.equal(graph.nodes[0].label,"김민수");assert.equal(graph.edges[0].action,"송금했다");
for(const route of boardRoutes(board.nodes,board.edges,document)){assert.ok(!route.path.includes("NaN"));route.points.slice(1).forEach((p,i)=>assert.ok(p.x===route.points[i].x||p.y===route.points[i].y,"Orthogonal route"));}
const hidden=structuredClone(document);hidden.nodes["person:b"]={x:0,y:0,hidden:true};assert.equal(composeBoard(graph,hidden).edges.length,1);delete hidden.nodes["person:b"].hidden;assert.equal(composeBoard(graph,hidden).edges.length,2);
assert.equal(diagramSchema.safeParse(document).success,true);
// What the screen sends besides never gets stored; what another version stored stays with the map.
{
  const odd={...document,unexpected:"script",nodes:{a:{x:1,y:2,onload:"script"}}};
  assert.deepEqual(diagramSchema.parse(odd),{...document,nodes:{a:{x:1,y:2}}});
  assert.deepEqual(storedDiagramSchema.parse(odd),odd);
}
assert.equal(diagramSchema.safeParse({...document,nodes:{a:{x:Infinity,y:0}}}).success,false);
assert.equal(diagramSchema.safeParse({...document,nodes:{a:{x:0,y:0,portraitEvidenceId:"https://evil.test/image"}}}).success,false);
assert.equal(diagramSchema.safeParse({...document,manualNodes:[document.manualNodes[0],document.manualNodes[0]]}).success,false);
assert.equal(diagramSchema.safeParse({...document,manualEdges:[{id:"manual:loop",source:"a",target:"a",label:"loop",directed:true}]}).success,false);
const snapshot={revision:1,updatedAt:null,document:emptyDiagram()};assert.equal(nextDiagram(snapshot,1,document).revision,2);assert.throws(()=>nextDiagram(snapshot,0,document),/다른 화면/);assert.equal(snapshot.revision,1);
for(const proposal of proposeLayouts(board.nodes,board.edges)){assert.ok(Number.isFinite(proposal.score));assert.equal(Object.keys(proposal.positions).length,3);}
assert.ok(boardBounds(board.nodes).width>0);assert.deepEqual(wrapDiagramText("abcdefghijklmnop",4,2),["abcd","efg…"]);
console.log("PASS trained layout parity, immutable source facts, manual provenance, routing, validation and version conflicts");

const portNodes=board.nodes.map((n,i)=>({...n,x:i===2?400:i*400,y:i===2?700:100}));const portEdges=[{...board.edges[0],id:"in:one",source:portNodes[0].id,target:portNodes[2].id},{...board.edges[0],id:"in:two",source:portNodes[1].id,target:portNodes[2].id}];const portRoutes=boardRoutes(portNodes,portEdges,emptyDiagram());assert.notDeepEqual(portRoutes[0].points.at(-1),portRoutes[1].points.at(-1),"Incoming arrows need separate connection ports");

// Moving the graph horizontally must not change the y lanes of a vertical edge.
const axisNodes=board.nodes.map((n,i)=>({...n,x:[0,500,250][i],y:[3000,4000,3500][i]}));
const axisRoute=boardRoutes(axisNodes,[board.edges[0]],emptyDiagram())[0];
const shiftedRoute=boardRoutes(axisNodes.map(n=>({...n,x:n.x+10000})),[board.edges[0]],emptyDiagram())[0];
assert.deepEqual(shiftedRoute.points.map(p=>({...p,x:p.x-10000})),axisRoute.points,"Vertical routing must use y coordinates for outer lanes");

assert.deepEqual(wrapDiagramText("가나다라 마바사아 자차카타",8,3),["가나다라","마바사아","자차카타"]);
assert(!wrapDiagramText("가족 👨‍👩‍👧‍👦 기록입니다",5,3).some(s=>s.endsWith("\u200d")));

// The two reporters exchange three records across a third person's card.
const newsroomNodes=[[0,0],[800,0],[400,0],[0,440],[400,440],[800,440]].map(([x,y],i)=>({...board.nodes[0],id:"n"+i,x,y}));
const newsroomEdges=[[0,1],[1,0],[0,1],[0,4],[2,5],[3,1],[4,2],[5,0]].map(([a,b],i)=>({
  ...board.edges[0], id:"r"+i, source:"n"+a,target:"n"+b,label:i===2?"자료를 다시 제출해 달라고 요청했다":"문서를 전달했다",
}));
const newsroomDoc=emptyDiagram();
newsroomDoc.groups.push({id:"group:test",label:"확인한 기록",x:170,y:220,width:460,height:500,color:"blue"});
const newsroom=boardRoutes(newsroomNodes,newsroomEdges,newsroomDoc);
const boxes=newsroomNodes.map(cardBox);
// The heading is as wide as its words: beside them a line may pass.
boxes.push({left:170,right:170+58+5.68*19,top:220,bottom:268});
assert.deepEqual(newsroom.map(r=>r.edges.map(e=>e.id)),[["r0","r2"],["r1"],["r3"],["r4"],["r5"],["r6"],["r7"]],"Two records of one direction share a line");
for(const [i,r] of newsroom.entries()){
  for(const {a,b} of r.segments) for(const box of boxes){
    assert(!(Math.max(a.x,b.x)>box.left && Math.min(a.x,b.x)<box.right &&
             Math.max(a.y,b.y)>box.top && Math.min(a.y,b.y)<box.bottom),"Arrow cannot pass through a card or group heading: "+r.id);
  }
  const {width,height}=r.caption, caption={left:r.label.x-width/2,right:r.label.x+width/2,top:r.label.y-height/2,bottom:r.label.y+height/2};
  for(const box of boxes)assert(caption.left>=box.right || caption.right<=box.left ||
    caption.top>=box.bottom || caption.bottom<=box.top,"Caption cannot hide a card or group heading");
  for(const other of newsroom.slice(0,i))assert(Math.abs(r.label.x-other.label.x)>=(width+other.caption.width)/2 ||
    Math.abs(r.label.y-other.label.y)>=(height+other.caption.height)/2,"Distinguish nearby captions");
  const {anchor}=r;
  if(anchor)assert(r.segments.some(({a,b})=>anchor.x>=Math.min(a.x,b.x)&&anchor.x<=Math.max(a.x,b.x)&&
    anchor.y>=Math.min(a.y,b.y)&&anchor.y<=Math.max(a.y,b.y)),"Caption leader attaches to its own connector");
}
assert.notDeepEqual(newsroom[0].points[0],newsroom[1].points.at(-1),"Reciprocal arrows use distinct tips on the shared side");
newsroomDoc.edges.r0={labelX:211,labelY:-231,viaX:360,viaY:-160};
const pinned=boardRoutes(newsroomNodes,newsroomEdges,newsroomDoc)[0];
assert.deepEqual(pinned.label,{x:211,y:-231});assert.deepEqual(pinned.handle,{x:360,y:-160});
assert(pinned.segments.some(({a,b})=>a.y===-160&&b.y===-160&&360>=Math.min(a.x,b.x)&&360<=Math.max(a.x,b.x)),"A dragged detour stays on the requested rail");
console.log("PASS card and group-title clearance, distinct reciprocal arrow ports, compact captions and pinned detours");

// Roles, silhouettes, photos and relation kinds are the user's own display choices.
{
  const {roleInfo,relationInfo,meCentredDocument,placeAround}=await import("./DiagramRoles");
  const people=(labels:string[]):RelationshipMap["nodes"]=>labels.map(label=>({id:"person:"+label,label,kind:"person" as const,evidenceIds:["f"]}));
  const tie=(id:string,source:string,target:string,kind:string):RelationshipMap["edges"][number]=>({id,source:"person:"+source,target:"person:"+target,action:"말했다",kind,amount:null,polarity:"reported",directed:true,confirmed:true,quote:source+"가 "+target+"에게 말했다.",evidenceId:"f",candidateId:id,score:.9});
  const map:RelationshipMap={nodes:[{id:"person:나",label:"나",kind:"person",evidenceIds:["f"],self:true},...people(["박지훈","이서연","최유나","김민수"])],
    edges:[tie("e1","박지훈","나","violence"),tie("e2","나","이서연","communication"),tie("e3","최유나","나","other"),tie("e4","김민수","박지훈","payment"),tie("e5","나","김민수","threat")],totalRelations:5,shownRelations:5};
  const doc=emptyDiagram();
  // Only "나" is set by the app; the rest are what the user chose.
  let drawn=composeBoard(map,doc);
  assert.deepEqual(drawn.nodes.map(node=>node.role),["me",undefined,undefined,undefined,undefined]);
  assert.equal(drawn.nodes[0].color,roleInfo.me.color);
  // A line is coloured by the kind of tie its sentence shows.
  assert.deepEqual(drawn.edges.map(edge=>[edge.relation,edge.color]),[["violence","rose"],["communication","blue"],["other","slate"],["payment","amber"],["threat","orange"]]);
  for(const kind of Object.keys(relationInfo))assert.ok(relationInfo[kind as keyof typeof relationInfo].label);
  doc.nodes["person:박지훈"]={x:0,y:0,role:"perpetrator"};
  doc.nodes["person:이서연"]={x:0,y:0,role:"victim",silhouette:"student"};
  doc.nodes["person:최유나"]={x:0,y:0,role:"witness",color:"amber"};
  doc.edges["e3"]={relation:"witness"};
  drawn=composeBoard(map,doc);
  const card=(label:string)=>drawn.nodes.find(node=>node.label===label)!;
  assert.deepEqual([card("박지훈").color,card("박지훈").silhouette],["rose","hood"]);
  assert.deepEqual([card("이서연").color,card("이서연").silhouette],["mint","student"]);
  assert.equal(card("최유나").color,"amber");
  assert.deepEqual([drawn.edges[2].relation,drawn.edges[2].color],["witness","teal"]);
  // A line drawn by hand from "나" takes the colour of the role it ties to, until a kind is chosen for it.
  doc.manualNodes.push({id:"manual:proof",label:"이체내역",kind:"note"});doc.nodes["manual:proof"]={x:0,y:0,role:"evidence"};
  doc.manualEdges.push({id:"manual:tie",source:"person:나",target:"manual:proof",label:"증거",directed:false});
  drawn=composeBoard(map,doc);
  assert.equal(drawn.edges.at(-1)!.color,roleInfo.evidence.color);
  doc.edges["manual:tie"]={relation:"payment"};
  assert.equal(composeBoard(map,doc).edges.at(-1)!.color,"amber");
  delete doc.edges["manual:tie"];
  assert.equal(diagramSchema.safeParse(doc).success,true);

  // The map starts from "나": the user in the middle, 가해자 to the right, 피해자 to the left, 증인 above, 증거 below.
  const arranged=meCentredDocument(composeBoard(map,doc),doc);
  assert.equal(diagramSchema.safeParse(arranged).success,true);
  const at=(id:string)=>arranged.nodes[id];
  assert.deepEqual([at("person:나").x,at("person:나").y],[0,0]);
  assert.ok(at("person:박지훈").x>250 && Math.abs(at("person:박지훈").y)<220,"가해자 to the right");
  assert.ok(at("person:이서연").x<-250 && Math.abs(at("person:이서연").y)<220,"피해자 to the left");
  assert.ok(at("person:최유나").y<-220,"증인 above");
  assert.ok(at("manual:proof").y>220,"증거 below");
  const placed=Object.values(arranged.nodes);
  for(let i=0;i<placed.length;i++)for(let j=i+1;j<placed.length;j++)
    assert.ok(Math.abs(placed[i].x-placed[j].x)>=190||Math.abs(placed[i].y-placed[j].y)>=160,"cards do not overlap");
  assert.ok(arranged.lines==="straight"&&Object.values(arranged.edges).every(edge=>edge.route===undefined&&edge.labelX===undefined));
  assert.ok(composeBoard(map,arranged).edges.every(edge=>edge.route==="straight"));
  for(const route of boardRoutes(composeBoard(map,arranged).nodes,composeBoard(map,arranged).edges,arranged))assert.ok(!route.path.includes("NaN"));
  // Cards without a role prefer the same side; they still keep apart, as do cards sharing a role.
  for(const roles of [[undefined,undefined,undefined,undefined],["perpetrator","perpetrator","perpetrator","victim","victim"],["witness",undefined,"witness","evidence","evidence","evidence"]] as const){
    const some:RelationshipMap={nodes:[map.nodes[0],...people(roles.map((_,i)=>"사람"+i))],edges:roles.map((_,i)=>tie("s"+i,"나","사람"+i,"other")),totalRelations:roles.length,shownRelations:roles.length};
    const chosen=emptyDiagram();roles.forEach((role,i)=>{if(role)chosen.nodes["person:사람"+i]={x:0,y:0,role};});
    const cards=Object.values(meCentredDocument(composeBoard(some,chosen),chosen).nodes);
    assert.equal(cards.length,roles.length+1);
    for(let i=0;i<cards.length;i++)for(let j=i+1;j<cards.length;j++)
      assert.ok(Math.abs(cards[i].x-cards[j].x)>=190||Math.abs(cards[i].y-cards[j].y)>=160,"cards of one side keep apart: "+roles.join(","));
  }
  // Many cards on one ring still keep apart.
  const crowd:RelationshipMap={nodes:[map.nodes[0],...people(Array.from({length:14},(_,i)=>"인물"+i))],edges:Array.from({length:14},(_,i)=>tie("c"+i,"나","인물"+i,"other")),totalRelations:14,shownRelations:14};
  const ring=Object.values(meCentredDocument(composeBoard(crowd,emptyDiagram()),emptyDiagram()).nodes);
  for(let i=0;i<ring.length;i++)for(let j=i+1;j<ring.length;j++)
    assert.ok(Math.abs(ring[i].x-ring[j].x)>=190||Math.abs(ring[i].y-ring[j].y)>=160,"a full ring does not overlap");
  // A new card finds a free place on its role's side of "나".
  const spot=placeAround({x:0,y:0},"perpetrator",[{x:0,y:0},{x:400,y:0}]);
  assert.ok(spot.x>0 && !(Math.abs(spot.x-400)<220 && Math.abs(spot.y)<200));

  // A photo is a small picture kept inside the diagram: nothing else is accepted in its place.
  const photo="data:image/jpeg;base64,"+"A".repeat(400);
  const withPhoto=(portrait:unknown)=>diagramSchema.safeParse({...emptyDiagram(),nodes:{"person:a":{x:0,y:0,portrait}}}).success;
  assert.equal(withPhoto(photo),true);
  assert.equal(withPhoto(null),true);
  assert.equal(withPhoto("https://example.test/a.jpg"),false);
  assert.equal(withPhoto("data:text/html;base64,PHNjcmlwdD4="),false);
  assert.equal(withPhoto("data:image/svg+xml;base64,PHN2Zz4="),false);
  assert.equal(withPhoto("data:image/jpeg;base64,"+"A".repeat(70000)),false);
  assert.equal(diagramSchema.safeParse({...emptyDiagram(),nodes:{"person:a":{x:0,y:0,role:"judge"}}}).success,false);
  assert.equal(diagramSchema.safeParse({...emptyDiagram(),edges:{e:{relation:"guilt"}}}).success,false);
  console.log("PASS roles, relation colours, the map starting from 나, and photos kept inside the diagram");
}
