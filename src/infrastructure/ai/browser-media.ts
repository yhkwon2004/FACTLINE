import {keptOf} from '../../domain/ai/chat';
import type {AudioSegment} from '../../presentation/components/AudioTranscript';
/**
 * The text of a file, read on this device. Hangul is stored composed (NFC): a PDF, a scan or a text written on
 * some systems spells 김도하 as separate letters (ㄱ ㅣ ㅁ …), which no rule of the engine reads as a name. The text
 * is composed here, where it enters the case, so that every offset into it stays one offset. `leftOut` says what of a long text is not in it.
 */
export async function readDeviceFile(file:File,progress:(s:string)=>void,speechModel:'tiny'|'small'='tiny'):Promise<{text:string;leftOut?:string;segments?:AudioSegment[]}>{
 const read=await readText(file,progress,speechModel),{text,note:leftOut}=keptOf(read.text.normalize('NFC'));
 return {...read,text,leftOut,...(read.segments?{segments:read.segments.map(s=>({...s,text:s.text.normalize('NFC')}))}:{})};
}
async function readText(file:File,progress:(s:string)=>void,speechModel:'tiny'|'small'):Promise<{text:string;segments?:AudioSegment[]}>{
 if(file.size>20*1024*1024)throw Error('파일은 20MB 이하여야 합니다.');
 if(/\.(txt|csv|json|md|log)$/i.test(file.name)||file.type.startsWith('text/')){const bytes=await file.arrayBuffer();try{return {text:new TextDecoder('utf-8',{fatal:true}).decode(bytes)};}catch{return {text:new TextDecoder('euc-kr').decode(bytes)};}}
 if(/\.docx$/i.test(file.name)){const mammoth=await import('mammoth');return {text:(await mammoth.extractRawText({arrayBuffer:await file.arrayBuffer()})).value};}
 async function ocr(image:string|HTMLCanvasElement){const {createWorker}=await import('tesseract.js');const worker=await createWorker('kor+eng',1,{workerPath:'/ocr/worker.min.js',corePath:'/ocr/core',logger:p=>progress(p.status==='recognizing text'?'기기에서 문자를 읽는 중…':'문자 모델을 준비하는 중…')});try{return (await worker.recognize(image)).data.text;}finally{await worker.terminate();}}
 if(file.type.startsWith('image/')||/\.(png|jpe?g|webp|bmp)$/i.test(file.name)){const url=URL.createObjectURL(file);try{return {text:await ocr(url)};}finally{URL.revokeObjectURL(url);}}
 if(/\.pdf$/i.test(file.name)){const pdf=await import('pdfjs-dist');pdf.GlobalWorkerOptions.workerSrc='/pdf.worker.min.mjs';const doc=await pdf.getDocument({data:await file.arrayBuffer(),isEvalSupported:false}).promise;try{if(doc.numPages>80)throw Error('PDF는 80쪽 이하로 나누어 주세요.');let text='',scans=0;for(let i=1;i<=doc.numPages;i++){progress('기기에서 PDF '+i+'/'+doc.numPages+'쪽 읽는 중…');const page=await doc.getPage(i),content=await page.getTextContent();let body=content.items.map(v=>'str' in v?v.str:'').join(' ');if(body.trim().length<40){if(++scans>12)throw Error('스캔 PDF는 12쪽 이하로 나누어 주세요.');const viewport=page.getViewport({scale:1.5}),canvas=document.createElement('canvas');canvas.width=viewport.width;canvas.height=viewport.height;await page.render({canvas,viewport}).promise;body=await ocr(canvas);canvas.width=canvas.height=0;}text+='\n'+body;if(text.length>60000)break;}return {text};}finally{await doc.destroy();}}
 if(file.type.startsWith('audio/')||/\.(m4a|mp3|wav|webm|aac|ogg|opus|flac|mp4|3gp)$/i.test(file.name)){
  progress('기기에서 녹음을 읽는 중…');const context=new AudioContext();let decoded:AudioBuffer;try{decoded=await context.decodeAudioData(await file.arrayBuffer());}finally{await context.close();}
  if(decoded.duration>1200)throw Error('녹음은 20분 이하로 나누어 주세요.');
  const offline=new OfflineAudioContext(1,Math.ceil(decoded.duration*16000),16000),source=offline.createBufferSource();source.buffer=decoded;source.connect(offline.destination);source.start();const audio=(await offline.startRendering()).getChannelData(0);
  return new Promise((resolve,reject)=>{const worker=new Worker('/device-speech.js',{type:'module'});const timeout=setTimeout(()=>{worker.terminate();reject(Error('이 기기에서 처리 시간이 초과되었습니다. 더 짧은 녹음으로 나누어 주세요.'));},15*60*1000);
  worker.onmessage=e=>{if(e.data.progress){progress('음성 모델 준비·전사 중… 원본은 이 기기에서 처리합니다.');return;}clearTimeout(timeout);worker.terminate();if(e.data.error){reject(Error(e.data.error));return;}const value=e.data.result;const chunks=(value.chunks??[]).map((s:{timestamp:[number,number|null];text:string})=>({start:s.timestamp[0]??0,end:s.timestamp[1]??decoded.duration,text:s.text.trim(),approximate:true}));resolve({text:value.text.trim(),segments:chunks});};worker.onerror=()=>{clearTimeout(timeout);worker.terminate();reject(Error('음성 모델을 실행하지 못했습니다. 브라우저와 여유 메모리를 확인해 주세요.'));};worker.postMessage({audio,model:speechModel},[audio.buffer]);});
 }
 throw Error('지원하지 않는 형식입니다. 텍스트·사진·PDF·DOCX·녹음을 선택해 주세요.');
}
