"use client";
import {useEffect, useRef, useState} from "react";
import {Mic, Square} from "lucide-react";
import {Button} from "./UI";
import { captureAudio } from "../../infrastructure/ai/capture-audio";

type Props = {disabled:boolean; onSave:(file:File)=>Promise<boolean>; onArchive:(file:File)=>Promise<boolean>};

export function VoiceRecorder({disabled,onSave,onArchive}:Props) {
  const recording=useRef<AbortController|null>(null), mounted=useRef(true);
  const [session,setSession]=useState(false),[phase,setPhase]=useState<"idle"|"request"|"recording"|"saving">("idle");
  const [file,setFile]=useState<File|null>(null),[status,setStatus]=useState(""),[parts,setParts]=useState(0);
  useEffect(()=>{
    mounted.current=true;
    const stop=()=>recording.current?.abort();
    const hide=()=>{if(document.hidden) stop();};
    document.addEventListener("visibilitychange",hide);
    window.addEventListener("pagehide",stop);
    return ()=>{mounted.current=false;stop();document.removeEventListener("visibilitychange",hide);window.removeEventListener("pagehide",stop);};
  },[]);
  useEffect(()=>{if(disabled)recording.current?.abort();},[disabled]);

  async function start(){
    if(recording.current || disabled)return;
    const controller = new AbortController();
    recording.current=controller;setStatus("");setParts(0);setPhase("request");
    let stream:MediaStream|undefined;
    try {
      if(!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder==="undefined") throw Error("녹음 파일을 선택해 주세요. 이 브라우저는 직접 녹음을 지원하지 않아요.");
      stream=await navigator.mediaDevices.getUserMedia({audio:true});
      let n=0;
      while(!controller.signal.aborted && stream.getAudioTracks().some(t=>t.readyState==="live")){
        setPhase("recording");
        const clip=await captureAudio(stream,controller,session?180000:1200000);
        if(!session){if(mounted.current)setFile(clip);break;}
        if(mounted.current)setPhase("saving");
        let saved=false;
        try {saved=await onArchive(clip);}
        finally {if(!saved && mounted.current)setFile(clip);}
        if(!saved)throw Error("마지막 구간을 저장하지 못했어요. 원본을 내려받으세요.");
        n+=1;
        if(mounted.current)setParts(n);
      }
      if(mounted.current && n)setStatus(n+"개 구간을 기기에 보관했어요.");
    }catch(error){
      if(mounted.current)setStatus(error instanceof Error && error.name!=="NotAllowedError"?error.message:"마이크 권한을 허용하거나 녹음 파일을 선택해 주세요.");
    }finally{
      stream?.getTracks().forEach(t=>t.stop()); recording.current=null;
      if(mounted.current)setPhase("idle");
    }
  }
  if(file)return <div className="record-capture"><Button disabled={disabled||phase==="saving"} onClick={async()=>{setPhase("saving");try{if(await onSave(file))setFile(null);}finally{if(mounted.current)setPhase("idle");}}}>녹음 저장·전사</Button><button disabled={phase==="saving"} onClick={()=>setFile(null)}>다시 녹음</button>
    <button type="button" onClick={()=>{const url=URL.createObjectURL(file);const a=document.createElement("a");a.href=url;a.download=file.name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1500);}}>원본 다운로드</button><span role="status">{status}</span></div>;
  const active=phase!=="idle";
  return <div className="record-capture">
    <label><input type="checkbox" disabled={active||disabled} checked={session} onChange={e=>setSession(e.target.checked)}/> 세션 녹음</label>
    {session && <small>참여 중인 대화에서 녹음 사실을 알리고 시작하세요. 3분씩 기기에 저장하며 화면을 벗어나면 중단합니다.</small>}
    <Button type="button" disabled={!active&&disabled} variant="outline" onClick={()=>active?recording.current?.abort():void start()}>
      {active?<Square size={16}/>:<Mic size={17}/>} {active?"녹음 중단":session?"세션 녹음 시작":"직접 녹음"}</Button>
    <span role="status">{phase==="recording"?"● 녹음 중"+(session?" · 저장한 구간 "+parts+"개":""):phase==="saving"?"구간 저장 중…":phase==="request"?"마이크 연결 중…":status}</span>
  </div>;
}
