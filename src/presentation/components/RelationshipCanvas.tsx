"use client";
import {useEffect,useMemo,useRef,useState,type PointerEvent as ReactPointerEvent,type KeyboardEvent as ReactKeyboardEvent,type MouseEvent as ReactMouseEvent} from "react";
import Link from "next/link";
import {ArrowUpRight,MousePointer2,Hand,UserRound,StickyNote,Link2,Group,Undo2,Redo2,Maximize2,Minimize2,Save,Sparkles,ZoomIn,ZoomOut,Focus,Trash2,X,AlignHorizontalJustifyCenter,AlignVerticalJustifyCenter,AlignHorizontalSpaceAround,AlignVerticalSpaceAround,Grid2X2,Network,Building2,FileText,Layers,CircleUserRound,ImagePlus,Paperclip,Flag} from "lucide-react";
import {carryLines,emptyDiagram,diagramColors,diagramRelations,diagramSchema,diagramSilhouettes,isPlaced,loosened,rememberingGone,shifted,type DiagramDocument,type DiagramRelation,type DiagramRole,type DiagramSnapshot} from "../../domain/services/DiagramDocument";
import {boardBounds,boardPalette,arrangeDiagram,composeBoard,frameLook,inkOf,proposeLayouts,rimOf,tintOf,type Point,type BoardNode,type BoardEdge} from "../../domain/services/DiagramLayout";
import {bent,boardRoutes,cardBox,cardText,drawingBounds,gripsOf,type Grip,type Route} from "../../domain/services/DiagramRouting";
import {arrangements} from "../../domain/services/DiagramChoice";
import {placeNewCards} from "../../domain/services/DiagramPlace";
import {shownDiagram,type Drawn} from "../../domain/services/DiagramView";
import {adoptDiagram} from "../../domain/services/DiagramAdopt";
import {isSourceFrame} from "../../domain/services/StructureLayout";
import {drawioFile,plainXml,READING_NOTE} from "../../domain/services/DiagramDrawio";
import {drawioNotice,mergeDrawio} from "../../domain/services/DiagramDrawioMerge";
import {factsOf,legendOf} from "../../domain/services/DiagramLegend";
import {wrapDiagramText} from "../../domain/services/DiagramText";
import {TOLD_AS} from "../../domain/ai/labels";
import {meCentredDocument,noteRoles,personRoles,placeAround,placeBeside,relationInfo,roleInfo,silhouetteLabels,type CardSide} from "../../domain/services/DiagramRoles";
import type {RelationshipMap} from "../../domain/services/RelationshipGraph";
import {AudioTranscript} from "./AudioTranscript";
import {Arrowheads,CaptionBox,LineGrips,LinkHandles,LinkPreview,RouteLine} from "./DiagramLines";
import {anonymous,DiagramFileMenu,DiagramLegend,embedPhotos,legendMarkup,pictureOf,pngOf,saveFile,squarePhoto} from "./DiagramFiles";
import {Silhouette} from "./DiagramSilhouette";
import {mapsLeft,type DiagramDraft,type DiagramHistory} from "./diagram-memory";
import {Button,Field,Input,Textarea} from "./UI";

type Tool="select"|"hand"|"person"|"note"|"connect"|"group";
type Selection={kind:"node"|"edge"|"group";ids:string[]}|null;
type Camera={x:number;y:number;scale:number};
type Gesture={mode:"node"|"label"|"bend"|"link"|"group"|"resize"|"pan"|"marquee"|"frame"|"pinch";start:Point;screen:Point;before:DiagramDocument;camera:Camera;selection:Selection;id?:string;/** The part of a line that is dragged. */grip?:Grip;/** The handle a new line is drawn from. */side?:CardSide;distance?:number;anchor?:Point;moved?:boolean};
const clone=(d:DiagramDocument)=>structuredClone(d);
/** What went wrong in the app's own words. What a browser says of it is in English and tells the user nothing. */
const reasonOf=(e:unknown,otherwise:string)=>e instanceof Error&&/[가-힣]/.test(e.message)?e.message:otherwise;
const snap=(v:number)=>Math.round(v/20)*20;
const clamp=(v:number,min:number,max:number)=>Math.min(max,Math.max(min,v));
const colorNames={mint:"초록",slate:"회색",blue:"파랑",rose:"빨강",amber:"노랑",violet:"보라",teal:"청록",orange:"주황"};
const STARTER_ROLES:DiagramRole[]=["perpetrator","victim","witness","helper","related","evidence","incident"];
const toolItems:Array<{id:Tool;label:string;Icon:typeof Hand;key:string}>=[
 {id:"select",label:"선택",Icon:MousePointer2,key:"V"},{id:"hand",label:"화면 이동",Icon:Hand,key:"H"},{id:"person",label:"인물 추가",Icon:UserRound,key:"P"},{id:"note",label:"설명 카드",Icon:StickyNote,key:"T"},{id:"connect",label:"연결선",Icon:Link2,key:"C"},{id:"group",label:"묶음 영역",Icon:Group,key:"G"}
];
/** A photo for a card. A tall picture is cut a little above the middle, where a face usually is. */
const portraitFrom=(file:File)=>squarePhoto(file,[[160,.86],[160,.7],[128,.7],[96,.6]],.3);
export function RelationshipCanvas({graph,caseId,onSelect,onAccept,syncError,busy,imageEvidence=[],materials=[],transport,drafts,mediaUrl,legalHref,browseFirst=false,mobile=false}:{graph:RelationshipMap;caseId:string;onSelect:(id:string)=>void;onAccept:(evidenceId:string,candidateId:string)=>void;syncError:string;busy:boolean;transport?:(url:string,init?:RequestInit)=>Promise<Response>;/** Where an edit that is not saved outlasts the page. */drafts?:{read:()=>Promise<DiagramDraft|null>;keep:(draft:DiagramDraft|null)=>void};mediaUrl?:(id:string)=>string|undefined;legalHref?:string;browseFirst?:boolean;mobile?:boolean;imageEvidence?:Array<{id:string;name:string}>;/** Stored files that can be put on the map as evidence cards. */materials?:Array<{id:string;name:string}>}){
 const [stored,setDocument]=useState<DiagramDocument>(emptyDiagram),[revision,setRevision]=useState(0),[saved,setSaved]=useState(""),[loaded,setLoaded]=useState(false),[readOnly,setReadOnly]=useState(false),[saving,setSaving]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState(""),[remote,setRemote]=useState(false),[tool,setTool]=useState<Tool>("select"),[selection,setSelection]=useState<Selection>(null),[camera,setCamera]=useState<Camera>({x:0,y:0,scale:1}),[size,setSize]=useState({width:800,height:620}),[fullscreen,setFullscreen]=useState(false),[grid,setGrid]=useState(true),[connectFrom,setConnectFrom]=useState<string|null>(null),[marquee,setMarquee]=useState<{a:Point;b:Point}|null>(null),[link,setLink]=useState<{from:string;to:Point;over:string|null}|null>(null),[guides,setGuides]=useState<{x?:number;y?:number}>({}),[historyTick,setHistoryTick]=useState(0);
 // What was set under an earlier id of a person or a statement goes by today's.
 const adopted = useMemo(() => adoptDiagram(graph, stored), [graph, stored]);
 // Only an edit makes the drawing the app starts with part of the document.
 const drawnRef = useRef<Drawn|null>(mapsLeft.get(caseId)?.drawn ?? null);
 const {document, drawn} = useMemo(() => shownDiagram(graph, adopted, drawnRef.current), [adopted, graph]);
 useEffect(() => { drawnRef.current = drawn; }, [drawn]);
 const storeRef = useRef(stored), gestureStart = useRef(stored), graphRef = useRef(graph);
 storeRef.current = stored; graphRef.current = graph;
 const stage=useRef<HTMLDivElement>(null),svg=useRef<SVGSVGElement>(null),world=useRef<SVGGElement>(null),docRef=useRef(document),savedRef=useRef(saved),revisionRef=useRef(revision),loadedRef=useRef(false),gesture=useRef<Gesture|null>(null),pointers=useRef(new Map<number,Point>()),history=useRef<DiagramHistory>({past:[],future:[]}),fitted=useRef(false),saveRef=useRef(false),editor=useRef<HTMLElement>(null),photoInput=useRef<HTMLInputElement>(null);
 docRef.current=document;savedRef.current=saved;revisionRef.current=revision;
 const dirty=loaded&&JSON.stringify(stored)!==saved;
 const board = useMemo(() => composeBoard(graph, document), [graph, document]);
 // One quick round while something is being dragged; the lines settle when it is let go.
 const [dragging,setDragging]=useState(false);
 const routes = useMemo(() => boardRoutes(board.nodes,board.edges,document,dragging?1:3), [board,document,dragging]);
 /** The line each statement is drawn on. */
 const routeOf = useMemo(() => new Map(routes.flatMap(route=>route.edges.map(edge=>[edge.id,route] as const))), [routes]);
 const gestureBoard=useRef(board), gestureRoutes=useRef(routeOf);
 const bounds = useMemo(() => drawingBounds(board.nodes,document.groups,routes), [board,document,routes]);
 const selectedNode=selection?.kind==="node"&&selection.ids.length===1?board.nodes.find(n=>n.id===selection.ids[0]):null,selectedEdge=selection?.kind==="edge"?board.edges.find(e=>e.id===selection.ids[0]):null,selectedGroup=selection?.kind==="group"?document.groups.find(g=>g.id===selection.ids[0]):null;
 const transportRef=useRef(transport);transportRef.current=transport;
 const draftsRef=useRef(drafts);draftsRef.current=drafts;
 const request=(url:string,init?:RequestInit)=>transportRef.current?transportRef.current(url,init):fetch(url,init);
 const sourceUrl=(id:string)=>mediaUrl?mediaUrl(id):"/api/cases/"+caseId+"/evidence/"+id+"?preview=1";
 const [browsing,setBrowsing]=useState(browseFirst);
 const editable=loaded&&!readOnly&&!browsing;
 const displayedEdge=selectedEdge??(browsing&&!selection?(board.edges.find(edge=>edge.kind==="payment")??board.edges[0]):null);
 const nodeNames=useMemo(()=>new Map(board.nodes.map(node=>[node.id,node.label])),[board]);
 const actionIds=useMemo(()=>new Set(graph.nodes.filter(node=>node.kind==="action").map(node=>node.id)),[graph]);
 const displayName=(id:string)=>nodeNames.get(id)??"";
 const legend=useMemo(()=>legendOf(board.nodes,routes,document),[board,routes,document]);
 const offMap=graph.offMap??[],told=board.edges.filter(edge=>!edge.manual).length;
 const shownText=told<graph.totalRelations?"진술 "+graph.totalRelations+"개 중 "+told+"개 표시":"카드 "+board.nodes.length+"장 · 연결 "+board.edges.length+"개";
 // A statement can be the destination itself when no recipient was named.
 function participants(edge:BoardEdge) {
   if(actionIds.has(edge.target)&&displayName(edge.target)===edge.label) return displayName(edge.source);
   return displayName(edge.source)+(edge.directed?" → ":" — ")+displayName(edge.target);
 }
 function edgeTitle(edge:BoardEdge) {return participants(edge)+(edge.label?" · "+edge.label:"");}
 function raw(next:DiagramDocument){docRef.current=next;storeRef.current=next;setDocument(next);}
 function remember(previous:DiagramDocument){history.current.past=[...history.current.past.slice(-39),clone(previous)];history.current.future=[];setHistoryTick(v=>v+1);}
 function apply(next:DiagramDocument){if(!editable||JSON.stringify(next)===JSON.stringify(docRef.current))return;remember(storeRef.current);raw(rememberingGone(docRef.current,next));setError("");}
 function undo(){if(!editable)return;const previous=history.current.past.pop();if(!previous)return;setNotice("");history.current.future.push(clone(storeRef.current));raw(adoptDiagram(graph,previous));setSelection(null);setConnectFrom(null);setHistoryTick(v=>v+1);}
 function redo(){if(!editable)return;const next=history.current.future.pop();if(!next)return;setNotice("");history.current.past.push(clone(storeRef.current));raw(adoptDiagram(graph,next));setSelection(null);setConnectFrom(null);setHistoryTick(v=>v+1);}
 function settle(json:string){savedRef.current=json;setSaved(json);}
 function install(snapshot:DiagramSnapshot,keepUndo=false){if(keepUndo)remember(storeRef.current);else history.current={past:[],future:[]};const own=adoptDiagram(graphRef.current,snapshot.document);raw(own);revisionRef.current=snapshot.revision;setRevision(snapshot.revision);settle(JSON.stringify(own));loadedRef.current=true;setLoaded(true);setRemote(false);setHistoryTick(v=>v+1);}
 /** The first map from the store, and on it what was left unsaved when this screen was last on the page. */
 function begin(snapshot:DiagramSnapshot,kept:DiagramDraft|null){
   const left=mapsLeft.get(caseId),draft=left?.draft??kept;
   install(snapshot);
   if(!draft){if(left?.revision===snapshot.revision)history.current=left.history;return;}
   const own=adoptDiagram(graphRef.current,draft.document);
   if(JSON.stringify(own)===savedRef.current)return;
   if(left)history.current=left.history;else{remember(storeRef.current);setNotice("저장하지 않은 편집을 되살렸어요. 저장하지 않으려면 실행 취소를 누르세요.");}
   raw(own);setBrowsing(false);
   // Another screen has saved the map since: the next look at the store asks which of the two is to stay.
   revisionRef.current=draft.revision;setRevision(draft.revision);setRemote(draft.revision<snapshot.revision);
 }
 const draft=useMemo(()=>dirty?{revision,document:stored}:null,[dirty,revision,stored]);
 useEffect(()=>{if(loaded&&!readOnly)draftsRef.current?.keep(draft);},[loaded,readOnly,draft]);
 useEffect(()=>{if(loaded)mapsLeft.set(caseId,{revision,history:history.current,draft:readOnly?null:draft,drawn});},[caseId,loaded,readOnly,draft,revision,drawn]);
 // A record that came in can give a card another id. That alone is no edit to save.
 useEffect(()=>{const before=storeRef.current;if(!loadedRef.current||adopted===before)return;raw(adopted);if(JSON.stringify(before)===savedRef.current)settle(JSON.stringify(adopted));},[adopted]);
 useEffect(()=>{let stopped=false,said="",timer:ReturnType<typeof setTimeout>;const controller=new AbortController();
 async function poll(){try{if(!globalThis.document.hidden||!loadedRef.current){
   const r=await request("/api/cases/"+caseId+"/diagram",{signal:controller.signal,cache:"no-store"}),d=await r.json();
   if(!r.ok)throw Error(d.error||"관계도를 불러오지 못했습니다.");
   const kept=loadedRef.current||d.isLocked?null:await draftsRef.current?.read()??null;
   if(stopped)return;
   // What went wrong the last time is over.
   const old=said;said="";if(old)setError(error=>error===old?"":error);
   setReadOnly(d.isLocked);
   if(!saveRef.current&&!gesture.current){
     if(!loadedRef.current)begin(d,kept);
     else if(d.revision>revisionRef.current){
       const mine=JSON.stringify(storeRef.current);
       // The same edit saved on another screen is no edit of this one any more.
       if(mine===savedRef.current||mine===JSON.stringify(adoptDiagram(graphRef.current,d.document)))install(d);else setRemote(true);
     }
   }
 }}catch(e){if(!stopped){said=reasonOf(e,"저장된 관계도를 확인하지 못했어요. 잠시 뒤 다시 확인해요.");setError(said);}}finally{if(!stopped)timer=setTimeout(poll,5000);}}
 void poll();return()=>{stopped=true;controller.abort();clearTimeout(timer);};},[caseId]);
 useEffect(()=>{if(!stage.current)return;const observer=new ResizeObserver(entries=>{const r=entries[0].contentRect;setSize({width:r.width,height:r.height});});observer.observe(stage.current);return()=>observer.disconnect();},[]);
 function fit(box=bounds){const bounds=box,width=stage.current?.clientWidth||size.width,height=stage.current?.clientHeight||size.height,padding=width<500?20:48,scale=clamp(Math.min((width-padding)/bounds.width,(height-padding)/bounds.height),.005,1.4);setCamera({scale,x:width/2-(bounds.x+bounds.width/2)*scale,y:height/2-(bounds.y+bounds.height/2)*scale});fitted.current=true;}
 /** Moves the map just far enough to show a new card, clear of the zoom buttons below. */
 function bring(at:Point){const width=stage.current?.clientWidth||size.width,height=stage.current?.clientHeight||size.height;setCamera(c=>{
   const step=(low:number,high:number,start:number,end:number)=>high-low>end-start?(start+end-low-high)/2:low<start?start-low:high>end?end-high:0;
   const dx=step((at.x-112)*c.scale+c.x,(at.x+112)*c.scale+c.x,14,width-14),dy=step((at.y-92)*c.scale+c.y,(at.y+84)*c.scale+c.y,14,height-70);
   return dx||dy?{...c,x:c.x+dx,y:c.y+dy}:c;});}
 const phoneEdgeId=mobile&&browsing?displayedEdge?.id:undefined;
 useEffect(()=>{
   if(!loaded || !(fullscreen||browsing))return;
   const edge=phoneEdgeId&&board.edges.find(e=>e.id===phoneEdgeId);
   const route=edge&&routeOf.get(edge.id);
   if(edge&&route) {
     const ends=board.nodes.filter(n=>n.id===edge.source||n.id===edge.target);
     fit(drawingBounds(ends,[],[route]));
   } else fit();
 },[loaded,fullscreen,browsing,size.width,size.height,phoneEdgeId]);
 useEffect(()=>{if(loaded&&!fitted.current&&(board.nodes.length||document.groups.length))fit();},[loaded,board.nodes.length,size.width]);
 useEffect(()=>{if(!fullscreen)return;const previous=globalThis.document.body.style.overflow;globalThis.document.body.style.overflow="hidden";return()=>{globalThis.document.body.style.overflow=previous;};},[fullscreen]);
 // Where an edit does not outlast the page, closing it asks first.
 useEffect(()=>{if(!dirty||drafts)return;const unload=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue="";};window.addEventListener("beforeunload",unload);return()=>window.removeEventListener("beforeunload",unload);},[dirty,!drafts]);
 function zoom(factor:number,anchor?:Point){setCamera(c=>{const p=anchor??{x:size.width/2,y:size.height/2},scale=clamp(c.scale*factor,.005,2.5);return {scale,x:p.x-(p.x-c.x)/c.scale*scale,y:p.y-(p.y-c.y)/c.scale*scale};});}
 useEffect(()=>{const element=stage.current;if(!element)return;const wheel=(e:WheelEvent)=>{e.preventDefault();if(e.ctrlKey||e.metaKey){const r=element.getBoundingClientRect();zoom(Math.exp(-e.deltaY*.006),{x:e.clientX-r.left,y:e.clientY-r.top});}else setCamera(c=>({...c,x:c.x-e.deltaX,y:c.y-e.deltaY}));};element.addEventListener("wheel",wheel,{passive:false});return()=>element.removeEventListener("wheel",wheel);},[size.width,size.height]);
 async function save(){
   if(!editable||saveRef.current||!dirty)return;
   setSaving(true);saveRef.current=true;setError("");setNotice("");
   const from=storeRef.current,submitted=clone(docRef.current);
   try{
     const r=await request("/api/cases/"+caseId+"/diagram",{method:"PUT",headers:{"content-type":"application/json"},body:JSON.stringify({revision:revisionRef.current,document:submitted})}),d=await r.json();
     if(r.status===409){setRemote(true);return;}
     if(!r.ok)throw Error(d.error);
     revisionRef.current=d.revision;setRevision(d.revision);settle(JSON.stringify(submitted));
     // Cards that a new record brought were saved where they stand; without another edit since, that is the map.
     if(storeRef.current===from)raw(submitted);
     setNotice("관계도를 저장했어요.");setRemote(false);
   }catch(e){setError(reasonOf(e,"저장하지 못했어요. 편집은 화면에 남아 있어요."));}finally{setSaving(false);saveRef.current=false;}
 }
 async function reload(){try{const r=await request("/api/cases/"+caseId+"/diagram",{cache:"no-store"}),d=await r.json();if(!r.ok)throw Error(d.error);install(d,true);setReadOnly(d.isLocked);setError("");setNotice("저장된 버전을 불러왔어요. 이전 편집은 실행 취소로 다시 꺼낼 수 있어요.");}catch(e){setError(reasonOf(e,"저장된 관계도를 불러오지 못했어요."));}}
 function worldPoint(client:Point):Point{const matrix=world.current?.getScreenCTM();if(!matrix)return client;const p=new DOMPoint(client.x,client.y).matrixTransform(matrix.inverse());return {x:p.x,y:p.y};}
 function patchNode(id:string,patch:Partial<DiagramDocument["nodes"][string]>){const n=board.nodes.find(n=>n.id===id);if(!n)return;const next=clone(docRef.current);next.nodes[id]={x:n.x,y:n.y,...next.nodes[id],...patch};apply(next);}
 function patchEdge(id:string,patch:Partial<DiagramDocument["edges"][string]>){const next=clone(docRef.current);next.edges[id]={...next.edges[id],...patch};apply(next);}
 /** Bends a line of `next` as if a hand had taken hold of it at `grip` and let go at `to`. */
 function bend(next:DiagramDocument,route:Route,grip:Pick<Grip,"index"|"corner">,to:Point){const {viaX:_x,viaY:_y,points:_p,...patch}=next.edges[route.id]??{},points=bent(route,grip,{x:clamp(to.x,-19000,19000),y:clamp(to.y,-19000,19000)});next.edges[route.id]=points.length?{...patch,points}:patch;return next;}
 /** The shape of a line, for every statement drawn on it. */
 function setShape(id:string,route:"elbow"|"straight"){const next=clone(docRef.current);for(const edge of routeOf.get(id)!.edges)next.edges[edge.id]={...next.edges[edge.id],route};apply(next);}
 /** Change a card's patch freely: a key that is deleted falls back to what its role or kind gives. */
 function reviseNode(id:string,revise:(patch:DiagramDocument["nodes"][string])=>void){const n=board.nodes.find(n=>n.id===id);if(!n)return;const next=clone(docRef.current),patch={x:n.x,y:n.y,...next.nodes[id]};revise(patch);next.nodes[id]=patch;apply(next);}
 // Choosing a role gives the card that role's colour and silhouette; both can be changed afterwards.
 function setRole(id:string,role?:DiagramRole){reviseNode(id,patch=>{if(role)patch.role=role;else delete patch.role;delete patch.color;delete patch.silhouette;});}
 // Choosing a kind gives the line that kind's colour.
 function setRelation(id:string,relation:DiagramRelation){const next=clone(docRef.current),patch={...next.edges[id],relation};delete patch.color;next.edges[id]=patch;apply(next);}
 async function choosePhoto(id:string,file?:File){if(!file||!editable)return;try{const portrait=await portraitFrom(file);reviseNode(id,patch=>{patch.portrait=portrait;patch.portraitEvidenceId=null;});setError("");}catch(e){setError(reasonOf(e,"사진을 올리지 못했어요."));}}
 const meNode=board.nodes.find(node=>node.role==="me");
 function viewCentre():Point{const r=stage.current?.getBoundingClientRect();return r?worldPoint({x:r.left+r.width/2,y:r.top+r.height/2}):{x:0,y:0};}
 /** Add "나" if the map has no such card yet; returns the document and the card's id and place. */
 function withMe(next:DiagramDocument){
  if(meNode)return {id:meNode.id,at:{x:meNode.x,y:meNode.y}};
  if(next.manualNodes.length>=60)return null;
  const id="manual:"+crypto.randomUUID(),centre=board.nodes.length?viewCentre():{x:0,y:0},at=placeFree({x:snap(centre.x),y:snap(centre.y)});
  next.manualNodes.push({id,label:"나",kind:"person"});next.nodes[id]={x:at.x,y:at.y,role:"me"};
  return {id,at};
 }
 function placeFree(p:Point){let at=p,tries=0;while(board.nodes.some(n=>Math.abs(n.x-at.x)<210&&Math.abs(n.y-at.y)<190)&&tries++<40)at={x:at.x+240,y:at.y+(tries%5===0?220:0)};return at;}
 function addMe(){if(!editable||meNode)return;const next=clone(docRef.current),me=withMe(next);if(!me){setError("직접 추가하는 요소는 60개까지 사용할 수 있어요.");return;}apply(next);bring(me.at);setSelection({kind:"node",ids:[me.id]});setNotice("‘나’ 카드를 놓았어요. 이어질 사람이나 증거를 추가해 보세요.");}
 /** A card in `role`, tied to "나" by a line and placed on that role's side of it. */
 function addLinked(role:DiagramRole,label?:string,subtitle?:string){
  if(!editable)return;
  const next=clone(docRef.current),me=withMe(next);
  if(!me||next.manualNodes.length>=60||next.manualEdges.length>=120){setError("직접 추가하는 요소는 60개, 연결선은 120개까지 사용할 수 있어요.");return;}
  const info=roleInfo[role],id="manual:"+crypto.randomUUID(),taken=[...board.nodes.map(n=>({x:n.x,y:n.y})),me.at];
  const at=placeAround(me.at,role,taken);
  next.manualNodes.push({id,label:(label??("새 "+info.label)).slice(0,80),kind:info.card==="note"?"note":"person"});
  next.nodes[id]={x:at.x,y:at.y,role,subtitle:subtitle??(info.card==="note"?"내용을 입력하세요.":"")};
  const edgeId="manual:"+crypto.randomUUID();
  // A map begun from "나" is one of straight lines round it; one that has lines keeps to theirs.
  if(!board.edges.length)next.lines="straight";
  next.manualEdges.push({id:edgeId,source:me.id,target:id,label:info.link,directed:false});
  apply(next);bring(at);if(label)setSelection({kind:"node",ids:[id]});else edit({kind:"node",ids:[id]});
 }
 function patchGroup(id:string,key:"x"|"y"|"width"|"height",value:number){const next=clone(docRef.current),g=next.groups.find(g=>g.id===id);if(!g)return;const previous=g[key];g[key]=key==="width"?clamp(value,180,10000):key==="height"?clamp(value,150,10000):clamp(value,-19000,19000);if(key==="x"||key==="y")for(const n of Object.values(next.nodes))if(n.groupId===id)n[key]=clamp(n[key]+g[key]-previous,-19000,19000);apply(next);}
 function addNode(kind:"person"|"note",p:Point){const next=clone(docRef.current),id="manual:"+crypto.randomUUID();if(next.manualNodes.length>=60){setError("직접 추가하는 요소는 60개까지 사용할 수 있어요.");return;}next.manualNodes.push({id,label:kind==="person"?"새 인물":"설명 카드",kind});next.nodes[id]={x:snap(p.x),y:snap(p.y),subtitle:kind==="note"?"내용을 입력하세요.":""};apply(next);bring(p);setTool("select");edit({kind:"node",ids:[id]});}
 function connect(id:string){if(!connectFrom){setConnectFrom(id);setSelection({kind:"node",ids:[id]});return;}if(connectFrom!==id)tie(connectFrom,id);setConnectFrom(null);}
 /** The field that takes the typing once the panel shows what was just made or double-clicked. */
 const typeInto=useRef<string|null>(null);
 useEffect(()=>{const name=typeInto.current;if(!name)return;typeInto.current=null;const field=editor.current?.querySelector<HTMLInputElement>('[aria-label="'+name+'"]');field?.focus({preventScroll:!mobile});field?.select();},[selection]);
 /** Selects something and puts the cursor in its name, unless that would open a phone's keyboard over the map. */
 function edit(picked:NonNullable<Selection>){if(editable&&!globalThis.matchMedia("(pointer:coarse)").matches)typeInto.current={node:"표시 이름",edge:"행위·관계",group:"묶음 이름"}[picked.kind];setSelection(picked);}
 /** Draws a line between two cards; `at` makes the second one first. */
 function tie(from:string,to:string|null,at?:Point){
  const next=clone(docRef.current),edgeId="manual:"+crypto.randomUUID();
  if(next.manualEdges.length>=120||!to&&next.manualNodes.length>=60){setError("직접 추가하는 요소는 60개, 연결선은 120개까지 사용할 수 있어요.");return;}
  const target=to??"manual:"+crypto.randomUUID();
  if(!to){next.manualNodes.push({id:target,label:"새 인물",kind:"person"});next.nodes[target]={x:snap(at!.x),y:snap(at!.y),subtitle:""};bring(at!);}
  // Until the user names it, the line has no words.
  next.manualEdges.push({id:edgeId,source:from,target,label:"연결",directed:true});next.edges[edgeId]={label:""};
  apply(next);setTool("select");edit(to?{kind:"edge",ids:[edgeId]}:{kind:"node",ids:[target]});
 }
 function removeSelection(){if(!selection||!editable)return;const next=clone(docRef.current);for(const id of selection.ids){if(selection.kind==="node"){if(next.manualNodes.some(n=>n.id===id)){next.manualNodes=next.manualNodes.filter(n=>n.id!==id);next.manualEdges=next.manualEdges.filter(e=>e.source!==id&&e.target!==id);delete next.nodes[id];}else{const n=board.nodes.find(n=>n.id===id);if(n)next.nodes[id]={x:n.x,y:n.y,...next.nodes[id],hidden:true};}}else if(selection.kind==="edge"){if(next.manualEdges.some(e=>e.id===id)){next.manualEdges=next.manualEdges.filter(e=>e.id!==id);delete next.edges[id];}else next.edges[id]={...next.edges[id],hidden:true};}else{next.groups=next.groups.filter(g=>g.id!==id);for(const patch of Object.values(next.nodes))if(patch.groupId===id)patch.groupId=null;}}apply(next);setSelection(null);}
 function makeGroup(){if(selection?.kind!=="node"||selection.ids.length<2)return;const members=board.nodes.filter(n=>selection.ids.includes(n.id)),bounds=boardBounds(members),next=clone(docRef.current),id="group:"+crypto.randomUUID();if(next.groups.length>=30)return;next.groups.push({id,label:"관계 묶음",x:bounds.x+25,y:bounds.y+15,width:bounds.width-50,height:bounds.height-30,color:"slate"});for(const n of members)next.nodes[n.id]={x:n.x,y:n.y,...next.nodes[n.id],groupId:id};apply(next);setSelection({kind:"group",ids:[id]});}
 function align(axis:"x"|"y"){if(selection?.kind!=="node"||selection.ids.length<2)return;const members=board.nodes.filter(n=>selection.ids.includes(n.id)),target=members.reduce((sum,n)=>sum+n[axis],0)/members.length,next=clone(docRef.current);for(const n of members)next.nodes[n.id]={x:n.x,y:n.y,...next.nodes[n.id],[axis]:snap(target)};carryLines(board,next);apply(next);}
 /** Puts the chosen cards at even distances between the two outermost. */
 function spread(axis:"x"|"y"){if(selection?.kind!=="node"||selection.ids.length<3)return;const members=board.nodes.filter(n=>selection.ids.includes(n.id)).sort((a,b)=>a[axis]-b[axis]),first=members[0][axis],gap=(members[members.length-1][axis]-first)/(members.length-1),next=clone(docRef.current);members.forEach((n,i)=>{next.nodes[n.id]={x:n.x,y:n.y,...next.nodes[n.id],[axis]:Math.round(first+gap*i)};});carryLines(board,next);apply(next);}
 /** Shows everything again that was taken off the map. A card whose place somebody else has by now gets another one. */
 function showHidden(){const next=clone(document),again=new Set<string>();for(const [id,p] of Object.entries(next.nodes))if(p.hidden){delete p.hidden;again.add(id);}for(const p of Object.values(next.edges))delete p.hidden;apply(placeNewCards(graph,next,again));}
 function arrange(name?:string) {
   if (!editable) return;
   let next: DiagramDocument;
   const best=name?null:arrangements(graph,storeRef.current)[0];
   if (best) {
     next=best.document;
   } else if (name === "구조도") {
     next=arrangeDiagram(graph, storeRef.current);
   } else if (name === "나 중심") {
     next=meCentredDocument(board, clone(document));
   } else {
     next=clone(document);
     const groupIds=new Set(next.groups.map(g=>g.id));
     const membership=new Map(board.nodes.map(n=>[n.id,n.groupId&&groupIds.has(n.groupId)?n.groupId:n.id]));
     const free=board.nodes.filter(n=>membership.get(n.id)===n.id);
     const units=[...next.groups,...free].map(n=>({id:n.id}));
     const links=board.edges.map(e=>({source:membership.get(e.source)!,target:membership.get(e.target)!})).filter(e=>e.source!==e.target);
     const layout=proposeLayouts(units,links).find(candidate=>candidate.name===name);
     if (!layout) return;
     const scale=Math.max(1,...next.groups.map(g=>Math.max((g.width+90)/300,(g.height+90)/270)));
     for (const group of next.groups) {
       const at=layout.positions[group.id];
       const dx=at.x*scale-group.x-group.width/2, dy=at.y*scale-group.y-group.height/2;
       group.x+=dx;group.y+=dy;
       for (const n of board.nodes.filter(n=>n.groupId===group.id)) next.nodes[n.id]={...next.nodes[n.id],x:n.x+dx,y:n.y+dy};
     }
     for (const n of free) {
       const at=layout.positions[n.id];
       next.nodes[n.id]={...next.nodes[n.id],x:at.x*scale,y:at.y*scale};
     }
     carryLines(board,next);
   }
   if (!diagramSchema.safeParse(next).success) {setError("현재 묶음 크기로는 이 배치를 적용할 수 없습니다.");return;}
   if (JSON.stringify(next)!==JSON.stringify(storeRef.current)) {remember(storeRef.current);raw(rememberingGone(docRef.current,next));}
   const updated=composeBoard(graph,next);
   fit(drawingBounds(updated.nodes,next.groups,boardRoutes(updated.nodes,updated.edges,next)));
   // Round "나" a frame can be left with cards of others in it; it is let go then, and the user is told which.
   const loose=document.groups.filter(group=>!isSourceFrame(group)&&!next.groups.some(one=>one.id===group.id)).map(group=>"‘"+group.label+"’");
   setNotice((best?"여러 배치를 그려 보고 가장 읽기 쉬운 ‘"+best.name+"’ 배치로 정리했어요. 다른 배치는 ‘정렬·버전’에서 고를 수 있어요.":name+" 배치를 적용했어요.")
     +(loose.length?" 카드가 떨어져 놓이는 묶음 "+loose.join(", ")+"은 풀었어요. 실행 취소를 누르면 돌아와요.":""));
 }
 function startPointer(e:ReactPointerEvent<SVGSVGElement>){if(e.button!==0&&e.button!==1)return;editor.current?.focus({preventScroll:true});if(!pointers.current.size){gestureStart.current=storeRef.current;gestureBoard.current=board;gestureRoutes.current=routeOf;}const client={x:e.clientX,y:e.clientY};pointers.current.set(e.pointerId,client);e.currentTarget.setPointerCapture(e.pointerId);
 if(pointers.current.size===2){if(gesture.current?.moved)remember(gestureStart.current);const [a,b]=[...pointers.current.values()],mid={x:(a.x+b.x)/2,y:(a.y+b.y)/2};gesture.current={mode:"pinch",start:worldPoint(mid),screen:mid,before:clone(docRef.current),camera,distance:Math.hypot(a.x-b.x,a.y-b.y),selection:null};return;}
 const p=worldPoint(client),target=e.target as Element,nodeId=target.closest("[data-node]")?.getAttribute("data-node"),labelId=target.closest("[data-label]")?.getAttribute("data-label"),grip=target.closest("[data-grip]")?.getAttribute("data-grip"),groupId=target.closest("[data-group]")?.getAttribute("data-group"),resizeId=target.closest("[data-resize]")?.getAttribute("data-resize"),edgeId=target.closest("[data-edge]")?.getAttribute("data-edge");
 if(tool==="hand"||e.button===1){gesture.current={mode:"pan",start:p,screen:client,before:clone(docRef.current),camera,selection:null};return;}
 const side=target.closest("[data-link]")?.getAttribute("data-link") as CardSide|undefined;
 if(editable&&(side||nodeId&&tool==="connect")){gesture.current={mode:"link",start:p,screen:client,before:clone(docRef.current),camera,selection,id:side?selection!.ids[0]:nodeId!,side};return;}
 if(nodeId){let picked:Selection={kind:"node",ids:[nodeId]};if(e.shiftKey&&selection?.kind==="node")picked={kind:"node",ids:selection.ids.includes(nodeId)?selection.ids.filter(id=>id!==nodeId):[...selection.ids,nodeId]};else if(selection?.kind==="node"&&selection.ids.includes(nodeId))picked=selection;setSelection(picked);if(editable)gesture.current={mode:"node",start:p,screen:client,before:clone(docRef.current),camera,selection:picked};return;}
 if(grip&&editable){
   const route=routeOf.get(selection!.ids[0])!;
   gesture.current={mode:"bend",start:p,screen:client,before:clone(docRef.current),camera,selection,id:route.id,grip:gripsOf(route)[Number(grip)]};
   return;
 }
 if(labelId||edgeId){
   // A line can carry several statements: its caption's rows pick one, the line keeps the one being read.
   const route=routeOf.get(labelId??edgeId!);if(!route)return;
   const reading=selection?.kind==="edge"?selection.ids[0]:undefined;
   const id=labelId&&target.closest("rect[data-label]")===null?labelId:route.edges.find(edge=>edge.id===reading)?.id??labelId??route.edges[0].id,picked:Selection={kind:"edge",ids:[id]};
   setSelection(picked);
   if(editable&&labelId)gesture.current={mode:"label",start:p,screen:client,before:clone(docRef.current),camera,selection:picked,id:route.id};
   return;
 }
 if(resizeId||groupId){const id=resizeId??groupId!;setSelection({kind:"group",ids:[id]});if(editable)gesture.current={mode:resizeId?"resize":"group",start:p,screen:client,before:clone(docRef.current),camera,selection:{kind:"group",ids:[id]},id};return;}
 if(editable&&(tool==="person"||tool==="note")){addNode(tool,p);return;}
 setSelection(null);if(tool==="connect"){setConnectFrom(null);return;}
 const mode=tool==="group"&&editable?"frame":e.pointerType==="touch"?"pan":"marquee";gesture.current={mode,start:p,screen:client,before:clone(docRef.current),camera,selection:null};if(mode==="marquee"||mode==="frame")setMarquee({a:p,b:p});
 }
 function movePointer(e:ReactPointerEvent<SVGSVGElement>){if(!pointers.current.has(e.pointerId))return;pointers.current.set(e.pointerId,{x:e.clientX,y:e.clientY});const g=gesture.current;if(!g)return;
 if(g.mode==="pinch"){if(pointers.current.size<2)return;const [a,b]=[...pointers.current.values()],mid={x:(a.x+b.x)/2,y:(a.y+b.y)/2},r=stage.current!.getBoundingClientRect(),scale=clamp(g.camera.scale*Math.hypot(a.x-b.x,a.y-b.y)/Math.max(1,g.distance!),.005,2.5);setCamera({scale,x:mid.x-r.left-g.start.x*scale,y:mid.y-r.top-g.start.y*scale});return;}
 if(g.mode==="pan"){setCamera({...g.camera,x:g.camera.x+e.clientX-g.screen.x,y:g.camera.y+e.clientY-g.screen.y});return;}
 const p=worldPoint({x:e.clientX,y:e.clientY}),dx=p.x-g.start.x,dy=p.y-g.start.y;if(Math.hypot(e.clientX-g.screen.x,e.clientY-g.screen.y)<3&&!g.moved)return;g.moved=true;
 if(g.mode==="marquee"||g.mode==="frame"){setMarquee({a:g.start,b:p});return;}
 if(g.mode==="link"){setLink({from:g.id!,to:p,over:board.nodes.find(n=>{const box=cardBox(n);return n.id!==g.id&&p.x>box.left-6&&p.x<box.right+6&&p.y>box.top-6&&p.y<box.bottom+6;})?.id??null});return;}
 if(!editable)return;setDragging(true);const next=clone(g.before),before=gestureBoard.current;let delta={x:grid&&!e.altKey?snap(dx):dx,y:grid&&!e.altKey?snap(dy):dy};setGuides({});
 if(g.mode==="node"||g.mode==="group"){const ids=g.mode==="group"?before.nodes.filter(n=>n.groupId===g.id).map(n=>n.id):g.selection?.ids??[],moving=before.nodes.filter(n=>ids.includes(n.id));
 if(moving.length===1&&!e.altKey){const n=moving[0],other=before.nodes.filter(v=>!ids.includes(v.id)),x=other.find(v=>Math.abs(v.x-n.x-dx)<8),y=other.find(v=>Math.abs(v.y-n.y-dy)<8);if(x)delta.x=x.x-n.x;if(y)delta.y=y.y-n.y;setGuides({x:x?.x,y:y?.y});}
 for(const n of moving)next.nodes[n.id]={x:n.x+delta.x,y:n.y+delta.y,...next.nodes[n.id]};for(const n of moving){next.nodes[n.id].x=clamp(n.x+delta.x,-19000,19000);next.nodes[n.id].y=clamp(n.y+delta.y,-19000,19000);}
 if(g.mode==="group"){const frame=next.groups.find(v=>v.id===g.id)!;frame.x+=delta.x;frame.y+=delta.y;}
 for(const edge of before.edges)if(ids.includes(edge.source)&&ids.includes(edge.target)){if(next.edges[edge.id])next.edges[edge.id]=shifted(next.edges[edge.id],delta.x,delta.y);}
 }else if(g.mode==="resize"){const frame=next.groups.find(v=>v.id===g.id)!;frame.width=clamp(frame.width+delta.x,180,10000);frame.height=clamp(frame.height+delta.y,150,10000);
 }else{const route=gestureRoutes.current.get(g.id!)!;next.edges[g.id!]={...next.edges[g.id!]};if(g.mode==="label"){next.edges[g.id!].labelX=clamp(route.label.x+delta.x,-19000,19000);next.edges[g.id!].labelY=clamp(route.label.y+delta.y,-19000,19000);}else bend(next,route,g.grip!,{x:g.grip!.at.x+delta.x,y:g.grip!.at.y+delta.y});}
 raw(next);
 }
 function endPointer(e:ReactPointerEvent<SVGSVGElement>,cancelled=false){pointers.current.delete(e.pointerId);const g=gesture.current;if(!g)return;if(g.mode==="pinch"){if(pointers.current.size===1){const p=[...pointers.current.values()][0];gesture.current={...g,mode:"pan",screen:p,camera};}else gesture.current=null;return;}
 if(cancelled){if(g.moved&&g.mode!=="link")raw(gestureStart.current);}else if(g.mode==="link"){
   const card=board.nodes.find(n=>n.id===g.id);
   // Let go on the card it came from, a line is not wanted after all.
   if(!card){/* The map changed under the pointer. */}else if(g.moved&&link){const box=cardBox(card),home=link.to.x>box.left-30&&link.to.x<box.right+30&&link.to.y>box.top-30&&link.to.y<box.bottom+30;if(link.over||!home)tie(card.id,link.over,link.to);}
   else if(g.side)tie(card.id,null,placeBeside(card,g.side,board.nodes));else connect(card.id);
 }else if(g.mode==="marquee"&&marquee){const left=Math.min(marquee.a.x,marquee.b.x),right=Math.max(marquee.a.x,marquee.b.x),top=Math.min(marquee.a.y,marquee.b.y),bottom=Math.max(marquee.a.y,marquee.b.y);const ids=board.nodes.filter(n=>n.x>=left&&n.x<=right&&n.y>=top&&n.y<=bottom).map(n=>n.id);setSelection(ids.length?{kind:"node",ids}:null);
 }else if(g.mode==="frame"&&marquee&&g.moved&&editable){const next=clone(g.before),id="group:"+crypto.randomUUID(),x=Math.min(marquee.a.x,marquee.b.x),y=Math.min(marquee.a.y,marquee.b.y),width=Math.max(180,Math.abs(marquee.b.x-marquee.a.x)),height=Math.max(150,Math.abs(marquee.b.y-marquee.a.y));if(next.groups.length<30){next.groups.push({id,label:"관계 묶음",x,y,width,height,color:"slate"});for(const n of board.nodes.filter(n=>n.x>x&&n.x<x+width&&n.y>y&&n.y<y+height))next.nodes[n.id]={x:n.x,y:n.y,...next.nodes[n.id],groupId:id};apply(next);setSelection({kind:"group",ids:[id]});}setTool("select");
 }else if(g.moved&&!["pan","pinch"].includes(g.mode)&&JSON.stringify(docRef.current)!==JSON.stringify(g.before))remember(gestureStart.current);
 gesture.current=null;setDragging(false);setMarquee(null);setLink(null);setGuides({});
 }
 /** A double click opens the name of what lies under it. The pointer is captured by the drawing, so the event itself does not tell. */
 function doubleClick(e:ReactMouseEvent){if(!editable||tool!=="select")return;const at=globalThis.document.elementFromPoint(e.clientX,e.clientY),read=(name:string)=>at?.closest("[data-"+name+"]")?.getAttribute("data-"+name);
  const node=read("node"),line=read("label")??read("edge"),group=read("group");
  if(node)edit({kind:"node",ids:[node]});else if(line&&selection?.kind==="edge")edit({kind:"edge",ids:[...selection.ids]});else if(group)edit({kind:"group",ids:[group]});
 }
 function keyDown(e:ReactKeyboardEvent){const typing=(e.target as HTMLElement).closest("input,textarea,select,[contenteditable=true]");if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="s"){e.preventDefault();void save();return;}if(typing)return;if(e.key==="Escape"){setSelection(null);setConnectFrom(null);setTool("select");if(fullscreen)setFullscreen(false);return;}
 if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="z"){e.preventDefault();if(e.shiftKey)redo();else undo();return;}if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="a"){e.preventDefault();setSelection({kind:"node",ids:board.nodes.map(n=>n.id)});return;}
 if(e.key==="Delete"||e.key==="Backspace"){e.preventDefault();removeSelection();return;}
 if(e.key==="F2"&&selection?.ids.length===1){e.preventDefault();edit({...selection});return;}
 if(selection?.kind==="node"&&["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(e.key)&&editable){e.preventDefault();const next=clone(docRef.current),amount=(e.shiftKey?20:1)*(["ArrowLeft","ArrowUp"].includes(e.key)?-1:1),dx=e.key==="ArrowLeft"||e.key==="ArrowRight"?amount:0,dy=dx?0:amount;for(const n of board.nodes.filter(n=>selection.ids.includes(n.id)))next.nodes[n.id]={...next.nodes[n.id],x:clamp(n.x+dx,-19000,19000),y:clamp(n.y+dy,-19000,19000)};for(const edge of board.edges)if(next.edges[edge.id]&&selection.ids.includes(edge.source)&&selection.ids.includes(edge.target))next.edges[edge.id]=shifted(next.edges[edge.id],dx,dy);apply(next);return;}
 const t=toolItems.find(t=>t.key.toLowerCase()===e.key.toLowerCase());if(t){setTool(t.id);setConnectFrom(null);}if(e.key==="0"){e.preventDefault();fit();}}
 const readPhoto=(href:string)=>href.startsWith("blob:")?fetch(href):request(href);
 const fileName=()=>(document.title.replace(/[\\/:*?"<>|]+/g," ").trim()||"관계도");
 /** The map as a drawing of its own, with its title and legend. */
 async function drawing(){
   const copy=svg.current!.cloneNode(true) as SVGSVGElement;
   copy.querySelectorAll("[data-editor-only]").forEach(element=>element.remove());
   copy.removeAttribute("role");copy.removeAttribute("class");
   const group=copy.querySelector("[data-world]")!;
   group.removeAttribute("transform");
   await embedPhotos(copy,readPhoto);
   anonymous(copy,caseId);
   // The words stand in line with the outermost cards, which `bounds` has 30 pixels round.
   const width=Math.max(520,bounds.width), room=width-60, foot=bounds.y+bounds.height+4;
   const titles=wrapDiagramText(document.title,Math.floor(room/24),8), facts=wrapDiagramText(factsOf(graph,board.edges).join(" · "),Math.floor(room/14),4);
   const key=legendMarkup(legend,bounds.x+30,foot,room);
   const head=24+30*titles.length+21*facts.length, top=bounds.y-head, height=foot+key.height+46-top;
   copy.setAttribute("viewBox",[bounds.x,top,width,height].join(" "));
   copy.setAttribute("width",String(width));copy.setAttribute("height",String(height));
   const ns="http://www.w3.org/2000/svg";
   const paper=globalThis.document.createElementNS(ns,"rect");paper.setAttribute("x",String(bounds.x));paper.setAttribute("y",String(top));paper.setAttribute("width",String(width));paper.setAttribute("height",String(height));paper.setAttribute("fill","#fff");group.prepend(paper);
   const heading=globalThis.document.createElementNS(ns,"title");heading.textContent=document.title;copy.prepend(heading);
   function caption(text:string,y:number,size:number,weight:string,color:string){
     const line=globalThis.document.createElementNS(ns,"text");line.setAttribute("x",String(bounds.x+30));line.setAttribute("y",String(y));line.setAttribute("font-size",String(size));line.setAttribute("font-weight",weight);line.setAttribute("fill",color);line.textContent=text;group.append(line);
   }
   titles.forEach((line,i)=>caption(line,top+49+30*i,24,"700","#182435"));
   facts.forEach((line,i)=>caption(line,top+45+30*titles.length+21*i,14,"500","#475569"));
   group.insertAdjacentHTML("beforeend",key.markup);
   caption(READING_NOTE,foot+key.height+16,14,"400","#475569");
   return {markup:plainXml(new XMLSerializer().serializeToString(copy)),width,height};
 }
 async function exportPicture(kind:"png"|"svg"){if(!svg.current)return;setError("");try{
   const {markup,width,height}=await drawing();
   if(kind==="svg")saveFile(markup,"image/svg+xml;charset=utf-8",fileName()+".svg");
   else saveFile(await pngOf(markup,width,height),"image/png",fileName()+".png");
   setNotice(kind==="svg"?"관계도를 그림 파일(SVG)로 저장했어요.":"관계도를 사진(PNG)으로 저장했어요.");
 }catch(e){setError(reasonOf(e,"파일로 저장하지 못했어요. 다시 시도해 주세요."));}}
 async function exportDrawio(){if(!svg.current)return;setError("");try{
   const pictures=new Map<string,string>();
   for(const group of Array.from(svg.current.querySelectorAll("[data-picture]")))pictures.set(group.getAttribute("data-picture")!,await pictureOf(group,caseId,readPhoto));
   saveFile(await drawioFile({caseId,nodes:board.nodes,routes,document,pictures,facts:factsOf(graph,board.edges)}),"application/xml",fileName()+".drawio");
   setNotice("draw.io 파일로 저장했어요. draw.io에서 고친 뒤 ‘파일’에서 다시 가져오면 이 관계도에 반영돼요.");
 }catch(e){setError(reasonOf(e,"파일로 저장하지 못했어요. 다시 시도해 주세요."));}}
 async function importDrawio(file:File){setError("");try{
   if(file.size>20*1024*1024)throw Error("파일이 너무 커요. 10MB 이하의 draw.io 파일을 골라 주세요.");
   const {document:next,changes}=await mergeDrawio(await file.text(),{caseId,nodes:board.nodes,edges:board.edges,routes,document});
   if(docRef.current!==document)throw Error("파일을 읽는 사이에 관계도가 바뀌었어요. 다시 골라 주세요.");
   apply(next);setSelection(null);
   const updated=composeBoard(graph,next);
   if(updated.nodes.length)fit(drawingBounds(updated.nodes,next.groups,boardRoutes(updated.nodes,updated.edges,next)));
   setNotice(drawioNotice(changes)+(JSON.stringify(next)===JSON.stringify(document)?"":" 저장해야 남아요. 실행 취소로 되돌릴 수 있어요."));
 }catch(e){setError(reasonOf(e,"파일을 가져오지 못했어요."));}}
 const starter=<div className="diagram-starter"><h4><CircleUserRound size={15}/>나와 연결해 그리기</h4>
   {meNode?<p>‘나’와 이어질 카드를 고르면 선으로 이어서 놓아요.</p>:<button type="button" className="diagram-starter-me" disabled={!editable} onClick={addMe}>‘나’ 카드 놓기</button>}
   <div className="diagram-starter-roles" role="group" aria-label="나와 연결할 카드 추가">{STARTER_ROLES.map(role=><button type="button" key={role} disabled={!editable} onClick={()=>addLinked(role)}><i style={{background:inkOf(roleInfo[role].color)}}/>{roleInfo[role].label}</button>)}</div>
   {materials.length>0&&<select aria-label="보관한 자료를 증거 카드로 추가" value="" disabled={!editable} onChange={e=>{const file=materials.find(m=>m.id===e.target.value);if(file)addLinked("evidence",file.name,"보관한 자료");}}><option value="">보관한 자료를 증거 카드로…</option>{materials.map(m=><option key={m.id} value={m.id}>{m.name}</option>)}</select>}
   <button type="button" className="diagram-starter-arrange" disabled={!editable||board.nodes.length<2} onClick={()=>arrange("나 중심")}>{meNode?"‘나’ 중심으로 정리":"가운데 인물 중심으로 정리"}</button>
   <small>역할은 내가 직접 고른 표시예요. 기록의 내용이나 책임을 판단하지 않아요.</small></div>;
 const toolHint=readOnly?"잠긴 사건 · 관계도 읽기 전용":tool==="connect"?(connectFrom?"도착할 인물을 선택하세요.":"카드에서 카드로 끌거나, 출발할 인물 → 도착할 인물 순서로 누르세요."):tool==="group"?"배경을 드래그해 묶음 영역을 그려 주세요.":tool==="person"||tool==="note"?"캔버스를 눌러 추가하세요.":!editable?"":link?"이을 카드 위에서 놓으세요. 빈 곳에 놓으면 새 인물이 생겨요.":selectedNode?"카드 옆 화살표를 끌면 다른 카드와 이어져요.":selectedEdge?"선의 손잡이를 끌면 그 부분이 옮겨져요.":"끌어서 배치하고, 두 번 눌러 이름을 고치세요.";
 const colorControls=(value:string,onChange:(value:string)=>void)=><div className="diagram-swatches" aria-label="색상">{diagramColors.map(c=><button type="button" key={c} title={colorNames[c]} aria-label={colorNames[c]+" 색상"} aria-pressed={value===c} disabled={!editable} style={{background:boardPalette[c].fill,borderColor:boardPalette[c].stroke}} onClick={()=>onChange(c)}/>)}</div>;
 return <section ref={editor} tabIndex={-1} onKeyDown={keyDown} className={"diagram-editor"+(browsing?" is-reading":"")+(fullscreen?" is-fullscreen":"")} aria-label="관계도 편집기" data-history={historyTick}>
 <header className="diagram-header"><div className="min-w-0">{browsing?<h2>{document.title}</h2>:<input aria-label="관계도 제목" value={document.title} disabled={!editable} maxLength={120} onChange={e=>{const next=clone(document);next.title=e.target.value||"사건 관계도";apply(next);}}/>}<span className="diagram-save-status" role="status">{!loaded?"불러오는 중":saving?"저장 중":dirty?"저장하지 않은 변경":revision?"저장됨 · v"+revision:"새 관계도"}{syncError?" · 연결 확인 중":""}</span></div><div className="diagram-header-actions">{browseFirst&&<button className="diagram-mode" disabled={!loaded||dirty} title={dirty?"편집을 저장하면 관계를 읽을 수 있어요.":undefined} onClick={()=>{setBrowsing(!browsing);setTool("select");setSelection(null);}}>{browsing?"관계도 편집":"읽기 화면"}</button>}<DiagramFileMenu disabled={!loaded||!board.nodes.length} onPicture={kind=>void exportPicture(kind)} onDrawio={()=>void exportDrawio()} onImport={editable&&loaded?file=>void importDrawio(file):undefined}/><button type="button" onClick={()=>setFullscreen(v=>!v)} title="넓게 편집" aria-label={fullscreen?"전체 화면 닫기":"전체 화면 편집"}>{fullscreen?<Minimize2 size={18}/>:<Maximize2 size={18}/>}</button><Button onClick={()=>void save()} disabled={!editable||!dirty||saving}><Save size={16}/><span>저장</span></Button></div></header>
 <div className="diagram-toolbar" aria-label="관계도 도구"><div className="diagram-toolset">{toolItems.map(({id,label,Icon,key})=><button type="button" key={id} aria-label={label} title={label+" ("+key+")"} aria-pressed={tool===id} disabled={!loaded||(!editable&&!["select","hand"].includes(id))} onClick={()=>{setTool(id);setConnectFrom(null);}}><Icon size={19}/><span>{label}</span></button>)}</div><div className="diagram-toolset"><button type="button" aria-label="실행 취소" title="실행 취소 (Ctrl+Z)" disabled={!editable||!history.current.past.length} onClick={undo}><Undo2 size={18}/></button><button type="button" aria-label="다시 실행" title="다시 실행 (Ctrl+Shift+Z)" disabled={!editable||!history.current.future.length} onClick={redo}><Redo2 size={18}/></button><button type="button" className="diagram-ai" disabled={!editable||!board.nodes.length} onClick={()=>arrange()}><Sparkles size={16}/><span>AI 정렬</span></button><button type="button" className="diagram-ai" disabled={!editable||!board.nodes.length} title={meNode?"‘나’를 가운데 두고 역할별로 둘러 놓아요":"연결이 가장 많은 인물을 가운데 두고 둘러 놓아요"} onClick={()=>arrange("나 중심")}><CircleUserRound size={16}/><span>나 중심</span></button></div></div>
 {remote&&<div className="diagram-banner" role="alert"><span>다른 화면에서 새 버전을 저장했어요. 여기에서 한 편집은 그대로 있어요.</span><button type="button" onClick={()=>void reload()}>저장된 버전 불러오기</button></div>}
 {error&&<div className="diagram-banner" role="alert"><span>{error}</span><button type="button" aria-label="오류 알림 닫기" onClick={()=>setError("")}><X size={14}/></button></div>}
 {notice&&<div className="diagram-banner is-notice" role="status"><span>{notice}</span><button type="button" aria-label="알림 닫기" onClick={()=>setNotice("")}><X size={14}/></button></div>}
 <div className="diagram-body"><div className="diagram-stage-wrap"><div className="diagram-stage" ref={stage}>
 <svg ref={svg} width="100%" height="100%" viewBox={"0 0 "+size.width+" "+size.height} aria-label="관계도 캔버스" className={"tool-"+tool} onPointerDown={startPointer} onPointerMove={movePointer} onPointerUp={e=>endPointer(e)} onPointerCancel={e=>endPointer(e,true)} onDoubleClick={doubleClick} onContextMenu={e=>e.preventDefault()} role="application">
 <defs>
   <Arrowheads scope={caseId}/>
   <pattern id={"dots-"+caseId} width={20*camera.scale} height={20*camera.scale} patternUnits="userSpaceOnUse" x={camera.x} y={camera.y}><circle cx="1" cy="1" r=".7" fill="#c9d2df"/></pattern>
 </defs>
 <rect data-editor-only="grid" width="100%" height="100%" fill={!browsing&&grid?"url(#dots-"+caseId+")":"#ffffff"}/>
 <g ref={world} data-world="" transform={"translate("+camera.x+","+camera.y+") scale("+camera.scale+")"} fontFamily="Pretendard, 'Malgun Gothic', sans-serif">
 {document.groups.map(group=>{
   const {ink,rim,fill}=frameLook(group.color), active=selection?.kind==="group"&&selection.ids[0]===group.id;
   return <g key={group.id} data-group={group.id}>
     <rect x={group.x} y={group.y} width={group.width} height={group.height} rx="14" fill={fill} stroke={rim} strokeWidth="1.4"/>
     <path d={`M${group.x+16},${group.y+48}h${group.width-32}`} fill="none" stroke={rim} strokeOpacity=".7"/>
     <Layers x={group.x+18} y={group.y+13} width={21} height={21} stroke={ink} strokeWidth={2.2}/>
     <text x={group.x+49} y={group.y+32} fill={ink} fontSize="20" fontWeight="750">
       {wrapDiagramText(group.label,Math.max(4,Math.floor((group.width-64)/20)),1)[0]}
     </text>
     {active&&editable&&<g data-editor-only=""><rect x={group.x} y={group.y} width={group.width} height={group.height} rx="14" fill="none" stroke="#195bb6" strokeWidth="2"/><rect data-resize={group.id} x={group.x+group.width-9} y={group.y+group.height-9} width="18" height="18" fill="#fff" stroke="#195bb6" strokeWidth="2" rx="3" style={{cursor:"nwse-resize"}}/></g>}
   </g>;
 })}
 {routes.map(route=>{
   const selected=!!displayedEdge&&routeOf.get(displayedEdge.id)===route;
   return <g key={route.id}>
     <RouteLine route={route} scope={caseId} selected={selected} title={route.edges.map(edgeTitle).join("\n")}/>
     {route.anchor&&<line aria-hidden="true" pointerEvents="none" x1={route.anchor.x} y1={route.anchor.y} x2={route.label.x} y2={route.label.y} stroke={inkOf(route.color)} strokeWidth="1.3" strokeOpacity=".55"/>}
   </g>;
 })}
 {board.nodes.map((node,index)=>{
   const group=document.groups.find(g=>g.id===node.groupId);
   const ink=inkOf(node.color), rim=rimOf(node.color), fill=tintOf(node.color);
   const picked=selection?.kind==="node"&&selection.ids.includes(node.id);
   const portrait=node.portrait??(node.portraitEvidenceId?sourceUrl(node.portraitEvidenceId):null);
   const role=node.role?roleInfo[node.role]:null, badge=role?role.label:"", badgeWidth=16+badge.length*12.5;
   const clipId="portrait-"+caseId+"-"+index, Icon=node.kind==="person"?UserRound:node.kind==="organization"?Building2:node.role==="evidence"?Paperclip:node.role==="incident"?Flag:FileText;
   // A card that stands taller for its lines keeps what it shows in its middle.
   const text=cardText(node), above=(node.spare??0)/2, top=-66-above, height=66+text.bottom+2*above;
   return <g key={node.id} data-node={node.id} data-role={node.role} transform={"translate("+node.x+","+node.y+")"} className="diagram-node" style={{cursor:tool==="connect"?"crosshair":editable?"grab":"pointer"}}>
     <title>{[node.label,badge,node.subtitle,group?.label].filter(Boolean).join(" · ")}</title>
     {node.role==="me"&&<rect x="-96" y={top-6} width="192" height={height+12} rx="19" fill={fill} stroke={ink} strokeOpacity=".35" strokeWidth="1.5"/>}
     <rect x="-90" y={top} width="180" height={height} rx={node.kind==="note"?8:14} fill={node.role==="me"?fill:"#ffffff"} stroke={rim} strokeWidth={node.role==="me"?2.6:1.7}/>
     <g data-picture={node.id}>
     {node.kind==="person"?<circle cy="-30" r="26" fill={node.role==="me"?"#ffffff":fill} stroke={rim} strokeWidth="1.5"/>:
       <rect x="-24" y="-54" width="48" height="48" rx={node.kind==="organization"?10:6} fill={fill}/>}
     {node.kind==="person"?<>
       <clipPath id={clipId}><circle cy="-30" r="24.8"/></clipPath>
       {portrait?<image href={portrait} x="-25" y="-55" width="50" height="50" preserveAspectRatio="xMidYMid slice" clipPath={"url(#"+clipId+")"}/>
         :<g clipPath={"url(#"+clipId+")"}><g transform="translate(0,-30)"><Silhouette kind={node.silhouette} ink={ink}/></g></g>}
     </>:<Icon x={-17} y={-47} width={34} height={34} stroke={ink} strokeWidth={1.9}/>}
     </g>
     {badge&&<g transform={"translate(-84,"+(top+6)+")"}><rect width={badgeWidth} height="21" rx="10.5" fill={ink}/><text x={badgeWidth/2} y="15" textAnchor="middle" fill="#ffffff" fontSize="12.5" fontWeight="700">{badge}</text></g>}
     {text.names.map((line,i)=><text key={i} textAnchor="middle" y={text.nameY+i*text.step} fill="#182435" fontSize={text.size} fontWeight="750">{line}</text>)}
     {text.info.map((line,i)=><text key={i} textAnchor="middle" y={text.infoY+i*17} fill="#475569" fontSize="14">{line}</text>)}
     {(picked||connectFrom===node.id)&&<rect data-editor-only="" pointerEvents="none" x="-94" y={top-4} width="188" height={height+8} rx="17" fill="none" stroke="#195bb6" strokeWidth="2.5" strokeDasharray="7 4"/>}
   </g>;
 })}
 {routes.map(route=><CaptionBox key={route.id} route={route} selected={displayedEdge?.id} movable={editable}/>)}
 {editable&&tool==="select"&&selectedNode&&!dragging&&!link&&<LinkHandles box={cardBox(selectedNode)} size={1/clamp(camera.scale,.35,1)}/>}
 {link&&board.nodes.some(n=>n.id===link.from)&&<LinkPreview from={cardBox(board.nodes.find(n=>n.id===link.from)!)} to={link.to} over={link.over&&board.nodes.some(n=>n.id===link.over)?cardBox(board.nodes.find(n=>n.id===link.over)!):null}/>}
 {editable&&selectedEdge&&<LineGrips route={routeOf.get(selectedEdge.id)!} size={1/clamp(camera.scale,.35,1)}/>}
 {(guides.x!==undefined||guides.y!==undefined)&&<g data-editor-only="" pointerEvents="none" stroke="#59aa91" strokeWidth="1" strokeDasharray="4 4">{guides.x!==undefined&&<line x1={guides.x} x2={guides.x} y1="-20000" y2="20000"/>}{guides.y!==undefined&&<line x1="-20000" x2="20000" y1={guides.y} y2={guides.y}/>}</g>}
 {marquee&&<rect data-editor-only="" x={Math.min(marquee.a.x,marquee.b.x)} y={Math.min(marquee.a.y,marquee.b.y)} width={Math.abs(marquee.a.x-marquee.b.x)} height={Math.abs(marquee.a.y-marquee.b.y)} fill="#cce9df" fillOpacity=".4" stroke="#2d8c74" strokeDasharray="5 4"/>}
 </g></svg>
 {!board.nodes.length&&!document.groups.length&&<div className="diagram-empty"><Network size={35}/><h3>사람과 사건을 한눈에</h3><p>자료에서 추출한 관계가 여기에 나타나요.<br/>인물과 설명 카드를 직접 추가할 수도 있어요.</p>{editable&&<p className="diagram-empty-actions"><button type="button" className="is-primary" onClick={addMe}>‘나’부터 시작하기</button><button type="button" onClick={()=>addNode("person",worldPoint({x:stage.current!.getBoundingClientRect().left+size.width/2,y:stage.current!.getBoundingClientRect().top+size.height/2}))}>첫 인물 추가</button></p>}</div>}
<div className="diagram-camera" aria-label="확대와 이동"><button type="button" aria-label="축소" onClick={()=>zoom(1/1.2)}><ZoomOut size={17}/></button><span>{Math.round(camera.scale*100)}%</span><button type="button" aria-label="확대" onClick={()=>zoom(1.2)}><ZoomIn size={17}/></button><button type="button" className={mobile&&browsing?"diagram-overview":undefined} aria-label={mobile&&browsing?"전체 보기":"전체 맞춤"} title="전체 맞춤 (0)" onClick={()=>fit()}><Focus size={17}/>{mobile&&browsing&&"전체 보기"}</button>{!browsing&&<button type="button" aria-label="격자 맞춤" aria-pressed={grid} onClick={()=>setGrid(v=>!v)}><Grid2X2 size={16}/></button>}</div>
 </div><DiagramLegend legend={legend}/>{offMap.length>0&&<details className="diagram-offmap"><summary>관계도에 없는 문장 {offMap.length}개</summary>
   <p>누가 누구에게 한 일인지 문장만으로 알 수 없어 선으로 그리지 않은 문장이에요. 누르면 원문이 열려요.</p>
   <ul>{offMap.map(one=><li key={one.evidenceId+one.candidateId}><button type="button" onClick={()=>onSelect(one.evidenceId)}>{one.quote}</button></li>)}</ul></details>}
 <footer className="diagram-stage-footer"><span>{toolHint}</span><span>{shownText}</span></footer></div>
 {browsing?<aside className="relation-reader" aria-label="관계 원문">
   <label>연결 살펴보기<select aria-label="확인할 연결" value={displayedEdge?.id??""} onChange={e=>setSelection({kind:"edge",ids:[e.target.value]})}>
     <option value="" disabled>연결을 선택하세요</option>
     {board.edges.map(edge=><option key={edge.id} value={edge.id}>{edgeTitle(edge)}</option>)}
   </select></label>
   {displayedEdge?<div aria-live="polite">
     <p className="relation-kind">{displayedEdge.manual?"직접 작성":TOLD_AS[displayedEdge.polarity]}</p>
     <h3>{participants(displayedEdge)}</h3>
     <p className="relation-summary"><strong>{displayedEdge.label}</strong>{displayedEdge.detail&&<span>{displayedEdge.detail}</span>}</p>
     {displayedEdge.quote&&<blockquote>{displayedEdge.quote}</blockquote>}
     <div className="relation-actions">
       {displayedEdge.evidenceId&&<button onClick={()=>onSelect(displayedEdge.evidenceId!)}>근거 원문 보기 <ArrowUpRight size={15}/></button>}
       <button onClick={()=>{
         const at=routeOf.get(displayedEdge.id)!.label, scale=Math.max(camera.scale,1.2);
         setCamera({scale,x:size.width/2-at.x*scale,y:size.height/2-at.y*scale});
         stage.current?.scrollIntoView({block:"nearest"});
       }}><ZoomIn size={15}/>설명 확대</button>
     </div>
   </div>:selectedNode?<div aria-live="polite">
     {selectedNode.role&&<p className="relation-kind">{roleInfo[selectedNode.role].label}{selectedNode.role==="me"?"":" · 내가 고른 역할"}</p>}
     <h3>{selectedNode.label}</h3><p>{selectedNode.subtitle}</p>
     {board.edges.filter(edge=>edge.source===selectedNode.id||edge.target===selectedNode.id).map(edge=>
       <button key={edge.id} className="relation-neighbour" onClick={()=>setSelection({kind:"edge",ids:[edge.id]})}>
         {edgeTitle(edge)}
       </button>)}
   </div>:<p>{selectedGroup?.label} · 연결선을 선택해 원문을 확인하세요.</p>}
 </aside>:<aside className="diagram-inspector" aria-label="관계도 속성"><div className="diagram-inspector-title"><h3>{selectedNode?"요소 편집":selectedEdge?"연결 편집":selectedGroup?"묶음 편집":selection?.ids.length?"선택한 요소":"구성 요소"}</h3>{selection&&<button type="button" aria-label="선택 해제" onClick={()=>setSelection(null)}><X size={16}/></button>}</div>
 {selectedNode?<div className="diagram-fields">{selectedNode.role==="me"&&starter}<Field label="표시 이름"><Input aria-label="표시 이름" value={selectedNode.label} maxLength={80} disabled={!editable} onChange={e=>patchNode(selectedNode.id,{label:e.target.value})}/></Field><Field label="설명"><Textarea aria-label="요소 설명" value={selectedNode.subtitle} maxLength={240} disabled={!editable} onChange={e=>patchNode(selectedNode.id,{subtitle:e.target.value})}/></Field><Field label="모양"><select value={selectedNode.kind} disabled={!editable} onChange={e=>patchNode(selectedNode.id,{shape:e.target.value as BoardNode["kind"]})}><option value="person">인물 카드</option><option value="organization">기관 카드</option><option value="note">설명 카드</option></select></Field>{colorControls(selectedNode.color,color=>patchNode(selectedNode.id,{color:color as DiagramDocument["nodes"][string]["color"]}))}
 <div className="diagram-choice"><p>역할</p><div className="diagram-roles" role="group" aria-label="역할">{(selectedNode.kind==="note"?noteRoles:selectedNode.kind==="organization"?personRoles.filter(role=>role!=="me"):personRoles).map(role=><button type="button" key={role} aria-pressed={selectedNode.role===role} disabled={!editable||(role==="me"&&!!meNode&&meNode.id!==selectedNode.id)} title={role==="me"&&meNode&&meNode.id!==selectedNode.id?"‘나’ 카드는 하나만 둘 수 있어요":undefined} style={{borderColor:inkOf(roleInfo[role].color),background:selectedNode.role===role?tintOf(roleInfo[role].color):undefined}} onClick={()=>setRole(selectedNode.id,selectedNode.role===role?undefined:role)}>{roleInfo[role].label}</button>)}</div></div>
 {selectedNode.kind==="person"&&<><div className="diagram-choice"><p>실루엣</p><div className="diagram-silhouettes" role="group" aria-label="실루엣">{diagramSilhouettes.map(kind=><button type="button" key={kind} aria-label={silhouetteLabels[kind]+" 실루엣"} title={silhouetteLabels[kind]} aria-pressed={selectedNode.silhouette===kind} disabled={!editable} onClick={()=>patchNode(selectedNode.id,{silhouette:kind})}><svg viewBox="-26 -26 52 52" width="38" height="38" aria-hidden="true"><circle r="26" fill={tintOf(selectedNode.color)}/><Silhouette kind={kind} ink={inkOf(selectedNode.color)}/></svg></button>)}</div></div>
 <div className="diagram-choice"><p>인물 사진</p><div className="diagram-photo"><input ref={photoInput} type="file" accept="image/*" hidden aria-label="인물 사진 파일" onChange={e=>{const file=e.target.files?.[0];e.target.value="";void choosePhoto(selectedNode.id,file);}}/><button type="button" disabled={!editable} onClick={()=>photoInput.current?.click()}><ImagePlus size={15}/>{selectedNode.portrait||selectedNode.portraitEvidenceId?"다른 사진 올리기":"사진 올리기"}</button>{(selectedNode.portrait||selectedNode.portraitEvidenceId)&&<button type="button" disabled={!editable} onClick={()=>reviseNode(selectedNode.id,patch=>{patch.portrait=null;patch.portraitEvidenceId=null;})}>실루엣으로 되돌리기</button>}</div>
 {imageEvidence.length>0&&<select aria-label="보관한 사진에서 고르기" value={selectedNode.portraitEvidenceId??""} disabled={!editable} onChange={e=>reviseNode(selectedNode.id,patch=>{patch.portraitEvidenceId=e.target.value||null;patch.portrait=null;})}><option value="">보관한 사진에서 고르기</option>{imageEvidence.map(image=><option key={image.id} value={image.id}>{image.name}</option>)}</select>}
 <p className="diagram-note">올린 사진은 작게 줄여 이 관계도에만 저장해요. 증거 자료로 등록되지 않아요.</p></div></>}
 <Field label="소속 묶음"><select aria-label="소속 묶음" value={selectedNode.groupId??""} disabled={!editable} onChange={e=>patchNode(selectedNode.id,{groupId:e.target.value||null})}><option value="">묶음 없음</option>{document.groups.map(g=><option key={g.id} value={g.id}>{g.label}</option>)}</select></Field>
 <div className="diagram-position">{(["x","y"] as const).map(axis=><Field key={axis} label={axis.toUpperCase()}><Input type="number" aria-label={axis.toUpperCase()+" 좌표"} value={Math.round(selectedNode[axis])} min={-19000} max={19000} disabled={!editable} onChange={e=>patchNode(selectedNode.id,{[axis]:clamp(Number(e.target.value),-19000,19000)})}/></Field>)}</div><p className="diagram-note">{selectedNode.manual?"직접 추가한 설명 요소입니다. 사실 확인과 구분해 주세요.":"원문 이름: "+selectedNode.originalLabel+". 표시 이름을 바꿔도 원본 사실은 유지됩니다."}{" 역할·실루엣·사진은 내가 고른 표시이며, 기록의 내용이나 책임을 판단하지 않아요."}</p></div>
 :selectedEdge?<div className="diagram-fields"><p className="diagram-connection-names">{board.nodes.find(n=>n.id===selectedEdge.source)?.label} → {board.nodes.find(n=>n.id===selectedEdge.target)?.label}</p><Field label="행위·관계"><Input aria-label="행위·관계" placeholder="예: 돈을 빌려줌" value={selectedEdge.label} maxLength={120} disabled={!editable} onChange={e=>patchEdge(selectedEdge.id,{label:e.target.value})}/></Field><Field label="금액·부연 설명"><Input aria-label="금액·부연 설명" value={selectedEdge.detail} maxLength={160} disabled={!editable} onChange={e=>patchEdge(selectedEdge.id,{detail:e.target.value})}/></Field><Field label="관계 종류"><select aria-label="관계 종류" value={selectedEdge.relation} disabled={!editable} onChange={e=>setRelation(selectedEdge.id,e.target.value as DiagramRelation)}>{diagramRelations.map(kind=><option key={kind} value={kind}>{relationInfo[kind].label}</option>)}</select></Field>{colorControls(selectedEdge.color,color=>patchEdge(selectedEdge.id,{color:color as DiagramDocument["edges"][string]["color"]}))}<Field label="연결선 모양"><select aria-label="연결선 모양" value={selectedEdge.route} disabled={!editable} onChange={e=>setShape(selectedEdge.id,e.target.value as "elbow"|"straight")}><option value="elbow">꺾은선</option><option value="straight">직선</option></select></Field>
 {(document.edges[selectedEdge.id]?.apart||routeOf.get(selectedEdge.id)!.edges.length>1)&&<label className="diagram-check"><input type="checkbox" checked={!!document.edges[selectedEdge.id]?.apart} disabled={!editable} onChange={e=>patchEdge(selectedEdge.id,{apart:e.target.checked})}/>이 진술만 다른 선으로 그리기</label>}
 <p className="diagram-note">선에 보이는 손잡이를 끌면 그 부분이 옮겨지고, 문구는 끌어서 놓은 자리에 남아요.</p>{isPlaced(document.edges[routeOf.get(selectedEdge.id)!.id])&&<button type="button" className="diagram-loosen" disabled={!editable} onClick={()=>{const {id}=routeOf.get(selectedEdge.id)!,next=clone(docRef.current);next.edges[id]=loosened(next.edges[id]);apply(next);}}><Undo2 size={14}/>선과 문구를 자동 위치로</button>}
 <details className="diagram-options"><summary>라벨·꺾임 위치</summary><div className="diagram-position">{(["labelX","labelY"] as const).map(key=>{const route=routeOf.get(selectedEdge.id)!;return <Field key={key} label={key==="labelX"?"라벨 X":"라벨 Y"}><Input type="number" aria-label={key+" 좌표"} value={Math.round(document.edges[route.id]?.[key]??(key==="labelX"?route.label.x:route.label.y))} disabled={!editable} onChange={e=>patchEdge(route.id,{[key]:clamp(Number(e.target.value),-19000,19000)})}/></Field>;})}
 {selectedEdge.route==="elbow"&&(()=>{const route=routeOf.get(selectedEdge.id)!,lengths=route.segments.map(({a,b})=>Math.hypot(a.x-b.x,a.y-b.y)),index=lengths.indexOf(Math.max(...lengths)),{a,b}=route.segments[index],axis=a.x===b.x?"x" as const:"y" as const;return <Field key="bend" label={axis==="x"?"긴 구간 X":"긴 구간 Y"}><Input type="number" aria-label={"긴 구간 "+axis.toUpperCase()+" 좌표"} value={Math.round(a[axis])} disabled={!editable} onChange={e=>apply(bend(clone(docRef.current),route,{index,corner:false},{x:(a.x+b.x)/2,y:(a.y+b.y)/2,[axis]:Number(e.target.value)}))}/></Field>;})()}</div></details><div className="diagram-source"><strong>{selectedEdge.manual?"직접 작성 · 근거 미연결":TOLD_AS[selectedEdge.polarity]+" · "+(selectedEdge.confirmed?"사용자 확인":"자동 추출")}</strong>{selectedEdge.quote?<><blockquote>{selectedEdge.quote}</blockquote><p>표시 문구와 색은 원문이나 확인 상태를 변경하지 않습니다.</p></>:<p>직접 연결한 선은 원문에서 확인된 사실로 처리되지 않습니다.</p>}{selectedEdge.evidenceId&&<button type="button" onClick={()=>onSelect(selectedEdge.evidenceId!)}>근거 원본 선택 <ArrowUpRight size={13}/></button>}{selectedEdge.evidenceId&&selectedEdge.candidateId&&!selectedEdge.confirmed&&<Button disabled={busy||dirty} title={dirty?"관계도 편집을 먼저 저장해 주세요.":undefined} onClick={()=>onAccept(selectedEdge.evidenceId!,selectedEdge.candidateId!)}>원문 확인·반영</Button>}{selectedEdge.audioRange&&selectedEdge.evidenceId&&<AudioTranscript src={sourceUrl(selectedEdge.evidenceId)??""} segments={[{...selectedEdge.audioRange,text:"근거 녹음 재생"}]}/>}</div><Link href={legalHref??"/cases/"+caseId+"/legal-reference"} className="diagram-legal">법령·판례 보기 <ArrowUpRight size={14}/></Link></div>
 :selectedGroup?<div className="diagram-fields"><Field label="묶음 이름"><Input value={selectedGroup.label} aria-label="묶음 이름" maxLength={80} disabled={!editable} onChange={e=>{const next=clone(document);next.groups.find(g=>g.id===selectedGroup.id)!.label=e.target.value||"관계 묶음";apply(next);}}/></Field>{colorControls(selectedGroup.color,color=>{const next=clone(document);next.groups.find(g=>g.id===selectedGroup.id)!.color=color as typeof selectedGroup.color;apply(next);})}<details className="diagram-options"><summary>크기·위치</summary><div className="diagram-position">{(["x","y","width","height"] as const).map(key=><Field key={key} label={{x:"X",y:"Y",width:"너비",height:"높이"}[key]}><Input type="number" aria-label={"묶음 "+key} value={Math.round(selectedGroup[key])} disabled={!editable} onChange={e=>patchGroup(selectedGroup.id,key,Number(e.target.value))}/></Field>)}</div></details><p className="diagram-note">배경을 옮기면 묶음에 속한 요소가 함께 이동합니다. 오른쪽 아래 손잡이로 크기를 조절하세요.</p></div>
 :selection?.kind==="node"&&selection.ids.length>1?<div className="diagram-fields"><p>{selection.ids.length}개 요소 선택</p><Button disabled={!editable} variant="outline" onClick={makeGroup}><Group size={16}/>묶음 만들기</Button><div className="diagram-align"><button type="button" disabled={!editable} onClick={()=>align("x")}><AlignHorizontalJustifyCenter size={16}/>세로 정렬</button><button type="button" disabled={!editable} onClick={()=>align("y")}><AlignVerticalJustifyCenter size={16}/>가로 정렬</button>{selection.ids.length>2&&<><button type="button" disabled={!editable} onClick={()=>spread("x")}><AlignHorizontalSpaceAround size={16}/>가로 간격 맞춤</button><button type="button" disabled={!editable} onClick={()=>spread("y")}><AlignVerticalSpaceAround size={16}/>세로 간격 맞춤</button></>}</div></div>
 :<>{starter}
 <div className="diagram-layers"><p className="sr-only">카드와 연결선을 선택해 편집하세요. 여러 요소는 Shift+클릭 또는 배경 드래그로 선택합니다.</p>{document.groups.map(g=><button type="button" key={g.id} onClick={()=>setSelection({kind:"group",ids:[g.id]})}><Group size={14}/><span>{g.label}</span></button>)}{board.nodes.map(n=><button type="button" key={n.id} onClick={()=>setSelection({kind:"node",ids:[n.id]})}>{n.kind==="person"?<UserRound size={14}/>:<StickyNote size={14}/>}<span>{n.label}</span></button>)}{board.edges.map(e=><button type="button" key={e.id} onClick={()=>setSelection({kind:"edge",ids:[e.id]})}><Link2 size={14}/><span>{e.label||participants(e)}</span></button>)}</div></>}
 {selection&&<button type="button" disabled={!editable} className="diagram-delete" onClick={removeSelection}><Trash2 size={15}/>{selectedGroup?"묶음 해제":selectedNode&&!selectedNode.manual||selectedEdge&&!selectedEdge.manual?"관계도에서 숨기기":"선택 요소 삭제"}</button>}
 <details className="diagram-options"><summary>정렬·버전</summary><label>배치 방식<select aria-label="배치 방식" defaultValue="" disabled={!editable} onChange={e=>{if(e.target.value)arrange(e.target.value);e.target.value="";}}><option value="">배치 선택</option>{["나 중심","구조도","인물 중심","세 칸 구성","균등 격자","원형 연결","두 줄 구성","세로 흐름"].map(v=><option key={v}>{v}</option>)}</select></label><button type="button" disabled={!editable||![...Object.values(document.nodes),...Object.values(document.edges)].some(p=>p.hidden)} onClick={showHidden}>숨긴 원본 요소 다시 표시</button><p>내장 학습 랭커가 겹침·교차·간격을 비교합니다. 새 자료가 들어와도 저장한 위치는 유지됩니다.</p><button type="button" onClick={()=>void reload()} disabled={!loaded}>저장된 버전 불러오기</button><p>직접 작성·표시 편집은 원본 증거나 AI의 근거 판단을 바꾸지 않습니다.</p></details>
 </aside>}</div>
 </section>;
}
