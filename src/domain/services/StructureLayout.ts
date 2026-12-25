import orderModel from "./structure-order.json";
import {carryLines, diagramSchema, type DiagramDocument} from "./DiagramDocument";
import {arrangeBlocks, type Block, type Tie} from "./DiagramArrange";
import type {BoardEdge, BoardNode, Point} from "./DiagramLayout";
import {boardRoutes, boardTies, cardBox, type Rect} from "./DiagramRouting";

type Link = [number, number];
const sum = (values:number[]) => values.reduce((a,b) => a+b, 0);

function inference(features:number[]) {
  let values = features;
  for (const [layer, weights] of orderModel.weights.entries()) {
    values = orderModel.biases[layer].map((bias,j) => {
      let x = bias;
      for (let i=0; i<values.length; i++) x += values[i]*weights[i][j];
      return layer === orderModel.weights.length-1 ? x : Math.max(0,x);
    });
  }
  return values[0];
}

function orderCost(rows:number[][], links:Link[]) {
  const points:Point[] = [];
  rows.forEach((row,y) => row.forEach((node,x) => {points[node] = {x:x-(row.length-1)/2,y};}));
  const side = (a:Point,b:Point,c:Point) => (b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
  let crossings=0, hits=0, length=0;
  links.forEach(([u,v],i) => {
    const a=points[u], b=points[v], dx=b.x-a.x, dy=b.y-a.y, squared=dx*dx+dy*dy;
    length += Math.sqrt(squared);
    for (const p of points) {
      const x=p.x-a.x, y=p.y-a.y, t=(x*dx+y*dy)/squared;
      if (t>0 && t<1 && Math.max(Math.abs(x-t*dx),Math.abs(y-t*dy))<.25) hits++;
    }
    for (let j=0; j<i; j++) {
      const c=points[links[j][0]], d=points[links[j][1]];
      if (side(a,b,c)*side(a,b,d)<0 && side(c,d,a)*side(c,d,b)<0) crossings++;
    }
  });
  return 4*hits+crossings+.12*length;
}

export function structureOrder(n:number, edges:Link[]) {
  const adjacent=Array.from({length:n},()=>new Set<number>()), links:Link[]=[];
  for (const [a,b] of edges) {
    if (a===b || !adjacent[a] || !adjacent[b] || adjacent[a].has(b)) continue;
    adjacent[a].add(b); adjacent[b].add(a); links.push([a,b]);
  }
  const depth=Array<number>(n).fill(-1);
  const roots=adjacent.map((_,i)=>i).sort((a,b)=>adjacent[b].size-adjacent[a].size || a-b);
  for (const root of roots) {
    if (depth[root]>=0) continue;
    depth[root]=0;
    const queue=[root];
    for (const node of queue) for (const neighbor of adjacent[node]) {
      if (depth[neighbor]>=0) continue;
      depth[neighbor]=depth[node]+1;
      queue.push(neighbor);
    }
  }
  const rows:number[][]=[];
  depth.forEach((d,i)=>(rows[d]??=[]).push(i));
  const ranks=Array<number>(n);
  rows.forEach(row=>row.forEach((node,k)=>{ranks[node]=(2*k-row.length+1)/Math.max(1,row.length-1);}));
  const meanNeighbor=(values:number[],i:number,direction?:number)=>{
    const near=[...adjacent[i]].filter(j=>direction===undefined || Math.sign(depth[j]-depth[i])===direction);
    return near.length ? sum(near.map(j=>values[j]))/near.length : ranks[i];
  };
  const near=ranks.map((_,i)=>meanNeighbor(ranks,i));
  // ponytail: the model's measured range is 3–14 units. Larger layers use one barycentric sweep.
  const scores=n>=3 && n<=14 ? ranks.map((rank,i)=>inference([
    rank,near[i],meanNeighbor(near,i),meanNeighbor(ranks,i,-1),meanNeighbor(ranks,i,0),
    meanNeighbor(ranks,i,1),adjacent[i].size/n,depth[i]/Math.max(1,rows.length-1),rows[depth[i]].length/n,
  ])) : near;
  const candidate=rows.map(row=>row.slice().sort((a,b)=>scores[a]-scores[b] || a-b));
  const accept=links.length>0 && orderCost(candidate,links)<orderCost(rows,links)-1e-8;
  return {rows:accept?candidate:rows,scores};
}

const categories:Record<string,string>={
  payment:"금전 기록", communication:"연락 기록", family:"가족 관련 기록", work:"업무 기록",
  violence:"신체 관련 진술", threat:"위협 관련 진술",
};
type Frame=DiagramDocument["groups"][number];
const MIXED="함께 언급된 항목", OWN="group:source-";
/** Whether the app made a frame and nobody has renamed it since. */
export const isSourceFrame=(frame:Frame)=>frame.id.startsWith(OWN) && [MIXED,...Object.values(categories)].includes(frame.label);
/** Only group participants joined by an actual source sentence in the same evidence file. */
function addSourceFrames(doc:DiagramDocument, nodes:BoardNode[], edges:BoardEdge[]) {
  const byEvidence=new Map<string, BoardEdge[]>();
  for (const edge of edges) {
    if (!edge.evidenceId || edge.manual) continue;
    const existing=byEvidence.get(edge.evidenceId);
    if (existing) existing.push(edge); else byEvidence.set(edge.evidenceId,[edge]);
  }
  const available=new Set(nodes.filter(node=>!node.manual && doc.nodes[node.id]?.groupId===undefined).map(n=>n.id));
  const positions=new Map(nodes.map(n=>[n.id,n]));
  const generated=new Set<string>();
  for (const [,statements] of [...byEvidence].sort(([a,ae],[b,be])=>be.length-ae.length || (a<b?-1:a>b?1:0))) {
    const neighbors=new Map<string,Set<string>>();
    for (const {source,target} of statements) {
      if (!available.has(source) || !available.has(target)) continue;
      if (!neighbors.has(source)) neighbors.set(source,new Set());
      if (!neighbors.has(target)) neighbors.set(target,new Set());
      neighbors.get(source)!.add(target); neighbors.get(target)!.add(source);
    }
    const seen=new Set<string>();
    for (const first of neighbors.keys()) {
      if (seen.has(first)) continue;
      const members=[first]; seen.add(first);
      for (const member of members) for (const other of neighbors.get(member)!) {
        if (!seen.has(other)) {seen.add(other); members.push(other);}
      }
      if (members.length<2 || members.length>6 || members.length===nodes.length || doc.groups.length>=30) continue;
      const kinds=new Set(edges.filter(e=>members.includes(e.source)&&members.includes(e.target)).map(e=>e.kind));
      const label=kinds.size===1?categories[[...kinds][0]]:undefined;
      let serial=doc.groups.length+1;
      while(doc.groups.some(g=>g.id===OWN+serial)) serial++;
      const id=OWN+serial;
      doc.groups.push({id,label:label??MIXED,color:"slate",x:0,y:0,width:200,height:200});
      generated.add(id);
      for (const member of members) {
        const n=positions.get(member)!;
        doc.nodes[member]={x:n.x,y:n.y,...doc.nodes[member],groupId:id}; available.delete(member);
      }
    }
  }
  return generated;
}

/** The room between a frame made here and its cards, and that round the captions of the lines among them; the heading takes 48 pixels of the top. */
const FRAME={side:46,top:88,bottom:40}, CAPTION={side:16,top:62,bottom:16};

/** A frame with its cards, and the captions of their lines, inside it. */
export function frameAround(cards:Rect[], captions:Rect[]=[]) {
  const all=[...cards.map(box=>({box,room:FRAME})),...captions.map(box=>({box,room:CAPTION}))];
  const x=Math.min(...all.map(({box,room})=>box.left-room.side)), y=Math.min(...all.map(({box,room})=>box.top-room.top));
  return {x,y,width:Math.max(...all.map(({box,room})=>box.right+room.side))-x,height:Math.max(...all.map(({box,room})=>box.bottom+room.bottom))-y};
}

/** The searches start from the learned layer order and, for comparison, a plain square of the blocks. */
function startsOf(blocks:Block[], ties:Tie[]):Point[][] {
  const rows=structureOrder(blocks.length,ties.map(tie=>[tie.a,tie.b])).rows, widest=Math.max(1,...rows.map(row=>row.length));
  const layered=Array<Point>(blocks.length), across=Math.ceil(Math.sqrt(blocks.length));
  rows.forEach((row,y)=>row.forEach((i,k)=>{layered[i]={x:k+Math.floor((widest-row.length)/2),y};}));
  return [layered,blocks.map((_,i)=>({x:i%across,y:Math.floor(i/across)}))];
}

/** The board as it is arranged: rows leave room for the captions stacked in them, so no card counts as taller than what it shows. */
export const unstretched=<T extends {nodes:BoardNode[]}>(board:T):T=>({...board,nodes:board.nodes.map(({spare:_,...node})=>node)});

/** What a new drawing goes by besides the map itself. */
export type Wish={/** Where the cards were in the drawing that the reader has seen, by id: they keep to the same sides of each other where they can. */seen?:ReadonlyMap<string,Point>;/** How many times as wide as high the page is; a sheet on its side when missing. */page?:number};

/** Where each card goes when the ties between them decide, with `centre` as the origin if there is one. */
export function placeCards(nodes:BoardNode[], edges:BoardEdge[], document:DiagramDocument, centre?:BoardNode, side?:(node:BoardNode)=>Block["side"], {seen,page}:Wish={}) {
  const index=new Map(nodes.map((node,i)=>[node.id,i])), boxes=nodes.map(cardBox);
  const blocks=nodes.map((node,i):Block=>{
    const {left,right,top,bottom}=boxes[i], was=seen?.get(node.id);
    return {width:right-left,height:bottom-top,side:side?.(node),was:was&&{x:was.x,y:was.y+(top+bottom)/2-node.y}};
  });
  const ties=boardTies(nodes,edges,document).map((tie):Tie=>({...tie,a:index.get(tie.a)!,b:index.get(tie.b)!}));
  const middles=arrangeBlocks(blocks,ties,startsOf,centre?index.get(centre.id):undefined,page);
  // A card is held by the middle of its portrait, not by the middle of its outline.
  const at=nodes.map((node,i)=>({x:middles[i].x,y:middles[i].y+node.y-(boxes[i].top+boxes[i].bottom)/2})), origin=centre?at[index.get(centre.id)!]:{x:0,y:0};
  return new Map(nodes.map((node,i)=>[node.id,{x:Math.round(at[i].x-origin.x),y:Math.round(at[i].y-origin.y)}]));
}

/** Cards closer than this inside one frame are laid out again. */
const CROWDED=24;
const crowded=(cards:Rect[])=>cards.some((a,i)=>cards.some((b,k)=>k>i && a.left<b.right+CROWDED && b.left<a.right+CROWDED && a.top<b.bottom+CROWDED && b.top<a.bottom+CROWDED));
const middle=(cards:Rect[])=>({x:(Math.min(...cards.map(c=>c.left))+Math.max(...cards.map(c=>c.right)))/2,y:(Math.min(...cards.map(c=>c.top))+Math.max(...cards.map(c=>c.bottom)))/2});

export function structureDocument(drawn:{nodes:BoardNode[];edges:BoardEdge[]}, document:DiagramDocument, wish:Wish={}):DiagramDocument {
  const board=unstretched(drawn), next=structuredClone(document), {seen}=wish;
  const generated=addSourceFrames(next,board.nodes,board.edges);
  const frameIds=new Set(next.groups.map(g=>g.id));
  const unitFor=(id:string)=>{const group=next.nodes[id]?.groupId;return group && frameIds.has(group)?group:id;};
  const free=board.nodes.filter(n=>unitFor(n.id)===n.id);
  const units=[...next.groups.map(g=>g.id),...free.map(n=>n.id)];
  const boxes:Block[]=[], origins:Point[]=[];
  for (const g of next.groups) {
    const members=board.nodes.filter(n=>unitFor(n.id)===g.id), ids=new Set(members.map(n=>n.id));
    const outline=()=>members.map(n=>cardBox({...n,...next.nodes[n.id]}));
    if (generated.has(g.id) || crowded(outline())) {
      const inside=board.edges.filter(e=>ids.has(e.source)&&ids.has(e.target)), at=placeCards(members,inside,next,undefined,undefined,wish);
      for (const n of members) Object.assign(next.nodes[n.id],at.get(n.id));
      const captions=boardRoutes(members.map(n=>({...n,...at.get(n.id)!})),inside,{...next,groups:[]}).map(({label:{x,y},caption:{width,height}})=>({left:x-width/2,top:y-height/2,right:x+width/2,bottom:y+height/2}));
      Object.assign(g,frameAround(outline(),captions));
    }
    // Members can have been manually dragged across a frame edge; reserve space for both.
    const cards=outline();
    const left=Math.min(g.x,...cards.map(c=>c.left-18)), top=Math.min(g.y,...cards.map(c=>c.top-12));
    const right=Math.max(g.x+g.width,...cards.map(c=>c.right+18)), bottom=Math.max(g.y+g.height,...cards.map(c=>c.bottom+18));
    const before=members.flatMap(n=>{const was=seen?.get(n.id);return was?[cardBox({...n,...was})]:[];});
    origins.push({x:left,y:top}); boxes.push({width:right-left,height:bottom-top,was:before.length?middle(before):undefined});
  }
  const unitIndex=new Map(units.map((id,i)=>[id,i])), cards=free.map(cardBox);
  free.forEach((n,i)=>{const card=cards[i], was=seen?.get(n.id); boxes.push({width:card.right-card.left,height:card.bottom-card.top,was:was&&middle([cardBox({...n,...was})])});});
  const ties=boardTies(board.nodes,board.edges,next).map(tie=>({...tie,a:unitIndex.get(unitFor(tie.a))!,b:unitIndex.get(unitFor(tie.b))!})).filter(tie=>tie.a!==tie.b);
  const joined=new Map<string,Tie>();
  for (const tie of ties) {
    const key=Math.min(tie.a,tie.b)+","+Math.max(tie.a,tie.b), one=joined.get(key);
    if (!one) joined.set(key,tie);
    else Object.assign(one,{weight:one.weight+tie.weight/3,lines:one.lines+tie.lines,width:Math.max(one.width,tie.width),height:one.height+tie.height+8});
  }
  const middles=arrangeBlocks(boxes,[...joined.values()],startsOf,undefined,wish.page).map(({x,y})=>({x:64+x,y:80+y}));
  next.groups.forEach((g,i)=>{
    const dx=Math.round(middles[i].x-boxes[i].width/2-origins[i].x), dy=Math.round(middles[i].y-boxes[i].height/2-origins[i].y);
    g.x+=dx; g.y+=dy;
    for(const n of board.nodes.filter(n=>unitFor(n.id)===g.id)) {
      next.nodes[n.id].x+=dx; next.nodes[n.id].y+=dy;
    }
  });
  // Cards of one column stand on whole pixels exactly below each other, however wide each of them is.
  free.forEach((n,i)=>{
    const {x,y}=middles[next.groups.length+i], own=middle([cards[i]]);
    next.nodes[n.id]={...next.nodes[n.id],x:Math.round(x+n.x-own.x),y:Math.round(y+n.y-own.y)};
  });
  carryLines(board,next);
  // Do not replace a valid hand-edited board if large pre-existing frames exceed editor limits.
  return diagramSchema.safeParse(next).success ? next : structuredClone(document);
}
