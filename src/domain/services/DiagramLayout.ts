import model from "./layout-ranker.json";
import coordinates from "./layout-generator.json";
import {structureDocument} from "./StructureLayout";
import type {DiagramDocument,DiagramRelation,DiagramRole,DiagramSilhouette} from "./DiagramDocument";
import {relationInfo,relationOf,roleInfo} from "./DiagramRoles";
import type {RelationshipMap,RelationshipEdge} from "./RelationshipGraph";
export type Point={x:number;y:number};
export type BoardNode=Point&{id:string;label:string;subtitle:string;kind:"person"|"organization"|"note";color:string;manual:boolean;originalLabel:string;portraitEvidenceId?:string|null;/** A photo the user put on the card. */portrait?:string|null;role?:DiagramRole;silhouette:DiagramSilhouette;groupId?:string|null};
export type BoardEdge=RelationshipEdge&{label:string;detail:string;color:string;manual:boolean;dashed:boolean;route:"elbow"|"straight";/** What kind of tie the line shows; its colour follows from it. */relation:DiagramRelation};
export const boardPalette={mint:{fill:"#eaf3ef",stroke:"#3d7d69"},slate:{fill:"#f0f1f3",stroke:"#718095"},blue:{fill:"#edf2fb",stroke:"#5379a7"},rose:{fill:"#fbefed",stroke:"#b95c58"},amber:{fill:"#fff7df",stroke:"#bb8b45"},violet:{fill:"#f2eef8",stroke:"#8974ac"},teal:{fill:"#e6f4f5",stroke:"#3c8791"},orange:{fill:"#fdeee2",stroke:"#c2703a"}};
/** The dark ink of every diagram colour: lines, outlines and coloured text. */
export const lineInk={mint:"#226653",slate:"#465d77",blue:"#325e98",rose:"#9c4650",amber:"#845724",violet:"#695186",teal:"#1f6f7a",orange:"#a4521f"};
const distance=(a:Point,b:Point)=>Math.hypot(a.x-b.x,a.y-b.y);
function orientation(a:Point,b:Point,c:Point){return (b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);}
export function layoutFeatures(points:Point[],edges:Array<[number,number]>):number[]{
 if(!points.length)return Array(8).fill(0);
 let overlap=0,cross=0,label=0;const n=points.length;
 for(let i=0;i<n;i++)for(let j=i+1;j<n;j++)if(Math.abs(points[i].x-points[j].x)<190&&Math.abs(points[i].y-points[j].y)<200)overlap++;
 for(let i=0;i<edges.length;i++)for(let j=i+1;j<edges.length;j++){const [a,b]=edges[i],[c,d]=edges[j];if(new Set([a,b,c,d]).size===4&&orientation(points[a],points[b],points[c])*orientation(points[a],points[b],points[d])<0&&orientation(points[c],points[d],points[a])*orientation(points[c],points[d],points[b])<0)cross++;}
 const mids=edges.map(([a,b])=>({x:(points[a].x+points[b].x)/2,y:(points[a].y+points[b].y)/2}));
 for(let i=0;i<mids.length;i++)for(let j=i+1;j<mids.length;j++)if(Math.abs(mids[i].x-mids[j].x)<150&&Math.abs(mids[i].y-mids[j].y)<65)label++;
 const lengths=edges.map(([a,b])=>distance(points[a],points[b])/350),mean=lengths.reduce((a,b)=>a+b,0)/Math.max(1,lengths.length),variation=lengths.reduce((a,b)=>a+(b-mean)**2,0)/Math.max(1,lengths.length);
 const w=Math.max(...points.map(p=>p.x))-Math.min(...points.map(p=>p.x))+190,h=Math.max(...points.map(p=>p.y))-Math.min(...points.map(p=>p.y))+200;
 return [overlap/Math.max(1,n*(n-1)/2),cross/Math.max(1,edges.length*(edges.length-1)/2),label/Math.max(1,edges.length*(edges.length-1)/2),mean,variation,w*h/(n*350*350),Math.abs(Math.log(w/h)),edges.length/Math.max(1,n)];
}
export function rankLayout(features:number[]){return model.bias+features.reduce((sum,v,i)=>sum+(v-model.mean[i])/model.scale[i]*model.weights[i],0);}
export function predictCoordinates(n:number,links:Array<[number,number]>):Point[]{
 const seed=Array.from({length:n},(_,i)=>{const radius=Math.sqrt((i+1)/n),angle=i*2.399963229728653;return {x:Math.cos(angle)*radius,y:Math.sin(angle)*radius};});
 const adjacent=seed.map(()=>new Set<number>());
 for(const [a,b] of links)if(a!==b){adjacent[a].add(b);adjacent[b].add(a);}
 const aggregate=(points:Point[])=>adjacent.map(near=>{
   let x=0,y=0;for(const other of near){x+=points[other].x;y+=points[other].y;}
   return {x:x/Math.max(1,near.size),y:y/Math.max(1,near.size)};
 });
 const neighbors=aggregate(seed),second=aggregate(neighbors);
 return seed.map((p,i)=>{
   let v=[p.x,p.y,neighbors[i].x,neighbors[i].y,second[i].x,second[i].y,adjacent[i].size/n,n/14];
   for(const [layer,weights] of coordinates.weights.entries()){
     const out=coordinates.biases[layer].slice();
     for(let j=0;j<out.length;j++){for(let k=0;k<v.length;k++)out[j]+=v[k]*weights[k][j];}
     v=layer===coordinates.weights.length-1?out:out.map(x=>Math.max(0,x));
   }
   return {x:v[0],y:v[1]};
 });
}
export function proposeLayouts(nodes:Array<{id:string}>,edges:Array<{source:string;target:string}>){
 if(!nodes.length)return [];
 const indexes=new Map(nodes.map((n,i)=>[n.id,i])),links=edges.filter(e=>indexes.has(e.source)&&indexes.has(e.target)).map(e=>[indexes.get(e.source)!,indexes.get(e.target)!] as [number,number]),degree=Array(nodes.length).fill(0);
 for(const [a,b] of links){degree[a]++;degree[b]++;}
 const order=nodes.map((_,i)=>i).sort((a,b)=>degree[b]-degree[a]||a-b),cols=Math.max(2,Math.ceil(Math.sqrt(nodes.length))),names=["인물 중심","사건 흐름","균등 격자","원형 연결","두 줄 구성","가로 흐름"];
 const layouts=names.map((name,mode)=>{const points:Point[]=Array(nodes.length);order.forEach((i,rank)=>{let x:number,y:number;
 if(mode===0){x=rank===0?650:230+((rank-1)%3)*360;y=rank===0?160:470+Math.floor((rank-1)/3)*330;}
 else if(mode===1){x=210+(rank%3)*380;y=180+Math.floor(rank/3)*310;}
 else if(mode===2){x=180+(rank%cols)*330;y=180+Math.floor(rank/cols)*300;}
 else if(mode===3){const angle=rank/Math.max(1,nodes.length)*Math.PI*2,r=Math.max(360,nodes.length*48);x=r+200+Math.cos(angle)*r;y=r+200+Math.sin(angle)*r;}
 else if(mode===4){x=200+(rank%2)*420;y=180+Math.floor(rank/2)*280;}
 else{x=210+Math.floor(rank/3)*380;y=180+(rank%3)*310;}points[i]={x,y};});
 const features=layoutFeatures(points,links);return {name,positions:Object.fromEntries(nodes.map((n,i)=>[n.id,points[i]])),score:rankLayout(features),features};});
 // Training covers 3–14 elements; larger boards retain the geometric layouts.
 if(nodes.length>=3&&nodes.length<=14){
   const predicted=predictCoordinates(nodes.length,links);
   let scale=260*Math.sqrt(nodes.length);
   for(let i=0;i<predicted.length;i++)for(let j=i+1;j<predicted.length;j++){
     const dx=Math.abs(predicted[i].x-predicted[j].x),dy=Math.abs(predicted[i].y-predicted[j].y);
     scale=Math.max(scale,Math.min(245/Math.max(dx,.001),245/Math.max(dy,.001)));
   }
   if(scale<4000){
     const left=Math.min(...predicted.map(p=>p.x)),top=Math.min(...predicted.map(p=>p.y));
     const points=predicted.map(p=>({x:160+Math.round((p.x-left)*scale),y:140+Math.round((p.y-top)*scale)}));
     const features=layoutFeatures(points,links);
     layouts.push({name:"학습 좌표",positions:Object.fromEntries(nodes.map((n,i)=>[n.id,points[i]])),score:rankLayout(features),features});
   }
 }
 return layouts.sort((a,b)=>Number(a.features[0]>0)-Number(b.features[0]>0)||b.score-a.score);
}
/** What the user set on a card. One saved before the case gave its person one name (김도하 대리 → 김도하) keeps it. */
export const patchOf=(document:DiagramDocument,n:{id:string;aliases?:string[]})=>document.nodes[n.id]??n.aliases?.map(alias=>document.nodes[alias]).find(Boolean);
export function composeBoard(graph:RelationshipMap,document:DiagramDocument){
 const rawNodes=[...graph.nodes.map(n=>({id:n.id,label:n.label,kind:n.kind==="action"?"note" as const:n.kind,ambiguous:n.ambiguous,tentative:n.tentative,aliases:n.aliases,self:n.self,manual:false})),...document.manualNodes.map(n=>({...n,ambiguous:false,tentative:false,aliases:undefined,self:false,manual:true}))];
 const known=(n:{id:string;aliases?:string[]})=>patchOf(document,n);
 const rawEdges=[...graph.edges,...document.manualEdges.map(e=>({id:e.id,source:e.source,target:e.target,action:e.label,kind:"manual",amount:null,polarity:"reported" as const,directed:e.directed,confirmed:false,quote:"",evidenceId:null,candidateId:null,score:0}))];
 const visible=rawNodes.filter(n=>!known(n)?.hidden),visibleIds=new Set(visible.map(n=>n.id)),rawLinks=rawEdges.filter(e=>visibleIds.has(e.source)&&visibleIds.has(e.target)&&!document.edges[e.id]?.hidden);
 const suggested=visible.some(n=>!known(n))?proposeLayouts(visible,rawLinks)[0]?.positions??{}:{};
 const nodes:BoardNode[]=visible.map(n=>{const patch=known(n),kind=patch?.shape??n.kind;
  // The first person of the user's own records is "나"; every other role is the user's to choose.
  const role=patch?.role??(n.self?"me" as const:undefined),info=role?roleInfo[role]:undefined;
  return {id:n.id,label:patch?.label??n.label,originalLabel:n.label,subtitle:patch?.subtitle??(n.ambiguous?"별칭 · 신원 미확인":n.tentative?"이름 추정 · 확인 필요":""),kind,color:patch?.color??info?.color??(n.kind==="organization"?"blue":n.kind==="note"?"amber":"mint"),manual:n.manual,portraitEvidenceId:patch?.portraitEvidenceId,portrait:patch?.portrait,role,silhouette:patch?.silhouette??info?.silhouette??"plain",groupId:patch?.groupId,x:patch?.x??suggested[n.id]?.x??200,y:patch?.y??suggested[n.id]?.y??200};});
 // Keep saved positions fixed while new evidence nodes find an unoccupied nearby slot.
 const saved=new Set(visible.filter(n=>known(n)).map(n=>n.id));
 const placed=nodes.filter(n=>saved.has(n.id));for(const n of nodes.filter(n=>!saved.has(n.id))){let tries=0;while(placed.some(p=>Math.abs(p.x-n.x)<210&&Math.abs(p.y-n.y)<230)&&tries++<180){n.x+=260;if(tries%4===0){n.x-=1040;n.y+=260;}}placed.push(n);}
 const roles=new Map(nodes.map(n=>[n.id,n.role]));
 const edges:BoardEdge[]=rawLinks.map(e=>{const p=document.edges[e.id],manual=e.kind==="manual";
  // A line drawn by hand from "나" to a card with a role takes that role's colour until a kind is chosen for it.
  const from=roles.get(e.source),to=roles.get(e.target),tied=manual&&!p?.relation?(from==="me"?to:to==="me"?from:undefined):undefined;
  const relation=p?.relation??(manual?"other":relationOf(e.kind));
  return {...e,label:p?.label??("label" in e&&e.label?e.label:e.action),detail:p?.detail??[e.amount,"when" in e?e.when:undefined].filter(Boolean).join(" · "),relation,color:p?.color??(tied&&tied!=="me"?roleInfo[tied].color:relationInfo[relation].color),manual,dashed:p?.dashed??(!e.confirmed||e.polarity!=="reported"),route:p?.route??"elbow"};});
 return {nodes,edges};
}
export function arrangeDiagram(graph:RelationshipMap, document:DiagramDocument):DiagramDocument {
 return structureDocument(composeBoard(graph,document),document);
}
export function boardBounds(nodes:Point[],groups:Array<{x:number;y:number;width:number;height:number}>=[]){
 if(!nodes.length&&!groups.length)return {x:0,y:0,width:1100,height:720};
 const left=[...nodes.map(n=>n.x-120),...groups.map(g=>g.x)],top=[...nodes.map(n=>n.y-120),...groups.map(g=>g.y)],right=[...nodes.map(n=>n.x+120),...groups.map(g=>g.x+g.width)],bottom=[...nodes.map(n=>n.y+145),...groups.map(g=>g.y+g.height)];
 const x=Math.min(...left)-55,y=Math.min(...top)-55;return {x,y,width:Math.max(400,Math.max(...right)-x+55),height:Math.max(350,Math.max(...bottom)-y+55)};
}
