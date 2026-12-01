"""Local JSON-lines worker. No inference network calls; weights must be installed first."""
import os
os.environ['HF_HUB_OFFLINE']='1'
os.environ['TRANSFORMERS_OFFLINE']='1'
os.environ['TOKENIZERS_PARALLELISM']='false'
import base64, io, json, math, pickle, re, sys, traceback
from collections import Counter
from pathlib import Path
import numpy as np
from kiwipiepy import Kiwi
from sklearn.metrics.pairwise import cosine_similarity
from audio import decode_audio, AUDIO_SUFFIXES
from relations import extract_relations, mentions as role_mentions

ROOT=Path(__file__).resolve().parent
MODEL=ROOT/'models'
kiwi=Kiwi(num_workers=1)
with (MODEL/'semantic_classifier.pkl').open('rb') as f: classifier=pickle.load(f)
with (MODEL/'retrieval.pkl').open('rb') as f: vectorizer, matrix=pickle.load(f)
corpus=json.loads((ROOT/'data/corpus.json').read_text(encoding='utf-8'))
llm=None; tokenizer=None; reader=None; speech=None; speech_processor=None

def tokens(text):
    return [dict(text=t.form, tag=t.tag, start=t.start, length=t.len) for t in kiwi.tokenize(text[:60000])]

def morph(text):
    return ' '.join(t['text'] for t in tokens(text) if t['tag'].startswith(('N','V','SL','SN')))

def search(query, limit=5):
    q=vectorizer.transform([morph(query)])
    from semantic import embed
    from legal_review import review, supplementary
    dense=embed([query[:3000]])@np.load(MODEL/'corpus_embeddings.npy').T
    scores=0.40*cosine_similarity(q,matrix)[0]+0.60*np.clip((dense[0]-0.65)/0.35,0,1)
    # A supplementary provision ("이 법은 ...부터 시행한다") shares dates and the amended wording with a record
    # without stating the rule; the article itself should rank above it. Same rule as the built-in engine.
    scores=scores*np.array([0.7 if supplementary(item) else 1.0 for item in corpus])
    result=[]; sources=Counter(); seen=set()
    # Articles tied to an issue the wording raises come first, as in the built-in engine: they were chosen by hand, not by overlap.
    for issue in review(query,corpus)['issues']:
        for item in issue['references']:
            if item['id'] in seen or len(result)>=max(2,limit-2): continue
            seen.add(item['id']); sources[item['sourceUrl']]+=1
            result.append(dict(**item,score=1.0,description='‘'+issue['title']+'’ 확인 목록에 연결된 조문 · 적용 여부 판정 아님'))
    for index in np.argsort(scores)[::-1]:
        item=corpus[int(index)]
        if scores[index]<0.025 or len(result)>=limit: break
        if item['id'] in seen or sources[item['sourceUrl']]>=2: continue
        sources[item['sourceUrl']]+=1
        result.append(dict(**item,score=round(float(scores[index]),4),description='다국어 의미·형태소 유사도 · 법률 적용 가능성 점수 아님'))
        if len(result)>=limit: break
    return result

def generate(prompt, context='', limit=320, structured=False):
    if not structured:
        from dialogue import answer
        return answer(prompt,context,limit)
    global llm, tokenizer
    import torch
    from transformers import AutoTokenizer, AutoModelForCausalLM
    from peft import PeftModel
    if llm is None:
        tokenizer=AutoTokenizer.from_pretrained(MODEL/'adapter',local_files_only=True)
        base=AutoModelForCausalLM.from_pretrained('Qwen/Qwen3-0.6B',cache_dir=str(MODEL/'cache'),local_files_only=True,torch_dtype=torch.float16 if torch.cuda.is_available() else torch.float32)
        llm=PeftModel.from_pretrained(base,MODEL/'adapter').to('cuda' if torch.cuda.is_available() else 'cpu').eval()
        torch.set_num_threads(4)
    messages=[dict(role='system',content='제공된 원문만 근거로 사건을 정리한다. 원문에 없는 사실은 null. 출력은 JSON이다. 날짜를 추정하지 않는다.'),dict(role='user',content=prompt[:1800])]
    encoded=tokenizer.apply_chat_template(messages,return_tensors='pt',add_generation_prompt=True,enable_thinking=False).to(llm.device)
    with torch.inference_mode():
        output=llm.generate(encoded,attention_mask=torch.ones_like(encoded),max_new_tokens=limit,do_sample=False,repetition_penalty=1.12,pad_token_id=tokenizer.eos_token_id)
    return tokenizer.decode(output[0][encoded.shape[1]:],skip_special_tokens=True).strip()

def ocr_image(image):
    global reader
    import easyocr
    if reader is None: reader=easyocr.Reader(['ko','en'],gpu=False,model_storage_directory=str(MODEL/'ocr'),download_enabled=False,verbose=False)
    return reader.readtext(np.array(image.convert('RGB')),detail=1)

def transcribe(blob):
    global speech,speech_processor
    import torch
    from transformers import WhisperProcessor,WhisperForConditionalGeneration
    audio=decode_audio(blob)
    if speech is None:
        speech_processor=WhisperProcessor.from_pretrained('openai/whisper-small',cache_dir=str(MODEL/'cache'),local_files_only=True)
        speech=WhisperForConditionalGeneration.from_pretrained('openai/whisper-small',cache_dir=str(MODEL/'cache'),local_files_only=True).to('cuda' if torch.cuda.is_available() else 'cpu').eval()
    segments=[]
    for start in range(0,len(audio),30*16000):
        chunk=audio[start:start+30*16000]
        if len(chunk)<1600 or float(np.max(np.abs(chunk)))<0.003: continue
        inputs=speech_processor(chunk,sampling_rate=16000,return_tensors='pt',return_attention_mask=True)
        features=inputs.input_features.to(speech.device)
        with torch.inference_mode(): ids=speech.generate(features,attention_mask=inputs.attention_mask.to(speech.device),task='transcribe',return_timestamps=True,max_new_tokens=320)
        decoded=speech_processor.tokenizer.decode(ids[0],skip_special_tokens=True,output_offsets=True)
        offsets=decoded.get('offsets',[]) if isinstance(decoded,dict) else []
        if not offsets: offsets=[dict(text=decoded.get('text','') if isinstance(decoded,dict) else decoded,timestamp=(0,len(chunk)/16000))]
        for part in offsets:
            transcript=part['text'].strip()
            if not transcript: continue
            left,right=part['timestamp']; left=max(0,min(float(left or 0),len(chunk)/16000)); right=max(left,min(float(right if right is not None else len(chunk)/16000),len(chunk)/16000))
            segments.append(dict(start=round(start/16000+left,2),end=round(start/16000+right,2),text=transcript,approximate=True))
    if not segments: raise ValueError('인식할 수 있는 음성이 없습니다. 원본의 음량과 구간을 확인해 주세요.')
    return dict(text='\n'.join(s['text'] for s in segments),method='Whisper small · local',segments=segments,duration=round(len(audio)/16000,2),warnings=['음성 인식은 오인식할 수 있습니다. 원본 녹음과 대조해 주세요.','구간 시간은 녹음 안의 위치이며 실제 사건 발생 시각이 아닙니다.','화자를 자동 식별하지 않습니다.'])

def extract(text, filename='', mime=''):
    if not filename: return dict(text=text[:60000],method='text',warnings=[])
    blob=base64.b64decode(text,validate=True)
    suffix=Path(filename).suffix.lower()
    if suffix in AUDIO_SUFFIXES or mime.startswith('audio/'): return transcribe(blob)
    warnings=[]
    if suffix in ('.txt','.csv','.json','.md','.log') or mime.startswith('text/'):
        for enc in ('utf-8-sig','utf-16','cp949'):
            try: return dict(text=blob.decode(enc)[:60000],method=f'text/{enc}',warnings=[])
            except UnicodeError: pass
        raise ValueError('문자 인코딩을 읽을 수 없습니다. UTF-8 텍스트로 저장해 주세요.')
    if suffix=='.docx':
        from docx import Document
        doc=Document(io.BytesIO(blob))
        return dict(text='\n'.join(p.text for p in doc.paragraphs)[:60000],method='docx',warnings=[])
    if suffix=='.pdf':
        from pypdf import PdfReader
        pdf=PdfReader(io.BytesIO(blob))
        if len(pdf.pages)>80: raise ValueError('PDF는 80쪽 이하로 나누어 올려 주세요.')
        content='\n'.join(f'[쪽 {i+1}]\n{p.extract_text() or ""}' for i,p in enumerate(pdf.pages))
        page_texts=[p.extract_text() or '' for p in pdf.pages]
        scan_pages=[i for i,t in enumerate(page_texts) if len(t.strip())<40]
        if scan_pages:
            import pypdfium2 as pdfium
            if len(scan_pages)>12: raise ValueError('스캔 PDF OCR은 12쪽 이하로 나누어 주세요.')
            document=pdfium.PdfDocument(blob)
            try:
                for i in scan_pages:
                    page=document[i]
                    width,height=page.get_size()
                    bitmap=page.render(scale=min(1.7,3000/max(width,height)))
                    try:
                        lines=ocr_image(bitmap.to_pil())
                        page_texts[i]='\n'.join(x[1] for x in lines)
                    finally:
                        bitmap.close();page.close()
            finally: document.close()
            warnings.append('이미지 페이지를 OCR로 읽었습니다. 원본 페이지와 대조해 주세요.')
        content='\n'.join(f'[쪽 {i+1}]\n{t}' for i,t in enumerate(page_texts))
        return dict(text=content[:60000],method='pdf',warnings=warnings)
    if suffix in ('.png','.jpg','.jpeg','.webp','.bmp'):
        global reader
        from PIL import Image, ImageOps
        image=ImageOps.exif_transpose(Image.open(io.BytesIO(blob)))
        if image.width*image.height>30000000: raise ValueError('이미지는 3천만 픽셀 이하여야 합니다.')
        lines=ocr_image(image)
        return dict(text='\n'.join(item[1] for item in lines)[:60000],method='EasyOCR ko/en',warnings=['OCR 내용은 원본 이미지와 대조해 주세요.'],ocr=[dict(text=line[1],confidence=round(float(line[2]),3)) for line in lines])
    raise ValueError('지원 형식: TXT, CSV, JSON, PDF, DOCX, PNG, JPG, WEBP. 녹음은 WAV, MP3, FLAC, OGG를 지원합니다.')

def inspect(text,reference_date=None,segments=None):
    if not text.strip(): raise ValueError('분석할 본문이 없습니다.')
    probabilities=classifier.predict_proba([text[:60000]])[0]
    scores=sorted([dict(label=str(c),score=round(float(p),3)) for c,p in zip(classifier.classes_,probabilities)],key=lambda x:-x['score'])
    ts=tokens(text)
    sentence_records=[s for s in kiwi.split_into_sents(text[:60000]) if s.text.strip()]
    sentences=[s.text for s in sentence_records]
    from timeline import parse_date
    context_year=None
    candidates=[]
    relations=extract_relations(text,kiwi)
    by_sentence={r["candidateId"]:r for r in relations}
    for i,sentence in enumerate(sentences[:90]):
        parsed=parse_date(sentence,reference_date,context_year)
        if parsed.get('dateSource')=='explicit':context_year=parsed.get('year')
        location=re.search(r'([가-힣A-Za-z0-9]{0,12}(?:교실|복도|운동장|급식실|단체방|대화방|회사|카페|집|학교|학원|공원))에서',sentence)
        relation=by_sentence.get(str(i)); found_names,_=role_mentions(sentence,kiwi)
        subject=next((x['text'] for x in found_names if x['particle'] in {'은','는','이','가','께서'}),None)
        audio_range=None;cursor=0
        source_at=getattr(sentence_records[i],'start',text.find(sentence))
        for segment in segments or []:
            begin=text.find(segment['text'],cursor)
            if begin<0:continue
            end=begin+len(segment['text']);cursor=end
            if begin<=source_at<end or source_at<=begin<source_at+len(sentence):
                audio_range=dict(start=segment['start'],end=segment['end'],approximate=True) if audio_range is None else dict(start=audio_range['start'],end=segment['end'],approximate=True)
        start_utf16=len(text[:source_at].encode('utf-16-le'))//2
        candidates.append(dict(id=str(i),quote=sentence,sourceSpan=dict(start=start_utf16,end=start_utf16+len(sentence.encode('utf-16-le'))//2),title=sentence[:45],datetime=parsed['datetime'],isApproximateTime=parsed['isApproximateTime'],dateSource=parsed['dateSource'],approximateTimeText=parsed['approximateTimeText'],location=location.group(1).strip() if location else None,actor=relation['actor'] if relation else subject,action=relation['action'] if relation else sentence,damage=None,audioRange=audio_range))
    from langdetect import detect_langs,DetectorFactory
    DetectorFactory.seed=0
    identified=[]
    for sentence in sentences[:45]:
        try:
            detected=detect_langs(sentence)[0]
            identified.append(dict(text=sentence,language=detected.lang,score=round(detected.prob,3)))
        except Exception:
            identified.append(dict(text=sentence,language='unknown',score=0))
    words=[t['text'] for t in ts if t['tag'].startswith(('NN','VV','VA','SL')) and len(t['text'])>1]
    counts=Counter(words)
    co=Counter(); sentence_counts=Counter()
    for sentence in sentences:
        terms=sorted(set(t['text'] for t in tokens(sentence) if t['text'] in counts and counts[t['text']]>=2))[:30]
        sentence_counts.update(terms)
        for i,a in enumerate(terms):
            for b in terms[i+1:]: co[(a,b)]+=1
    associations=[dict(source=a,target=b,count=n,pmi=round(math.log2(n*max(1,len(sentences))/(sentence_counts[a]*sentence_counts[b])),3)) for (a,b),n in co.most_common(18)]
    langs=Counter('ko' if re.match('[가-힣]',c) else 'en' if re.match('[A-Za-z]',c) else 'number' if c.isdigit() else 'other' for c in text if not c.isspace())
    return dict(schemaVersion=2,text=text,detectedLanguages=identified,tokens=ts[:600],keywords=[dict(text=w,count=n) for w,n in counts.most_common(16)],languages=dict(langs),classification=scores,uncertain=scores[0]['score']<0.55,candidates=candidates,relations=relations,associations=associations,references=search(text[:4000]),model='Kiwi + 다국어 E5 + 학습 분류기',notice='분류 점수는 내부 상대 점수입니다. 사건의 진위·법적 책임을 판정하지 않습니다.')

def is_legal_question(question):
    return re.search(r'(?<!방)(?<!문)법|판례|규정|신고|형사|민사|무죄|유죄|범죄|죄가|죄로|사기죄|책임|승소|패소|처벌|고소|고발|기소|소송|재판|벌금|형량|손해배상|criminal|lawsuit|liable|legal',question, re.I)

def legal_reply(question,context,selected):
    from legal_review import review
    coverage=review(context,corpus)
    questions=[c['question'] for issue in coverage['issues'] for c in issue['checks'] if c['status']=='missing'][:4]
    answer='이 기록만으로 법적 책임을 단정할 수 없습니다.'
    if questions:answer+='\n\n확인할 내용:\n'+'\n'.join('· '+q for q in questions)
    else:answer+=' 원문과 사건 당시 적용 법령을 먼저 대조해 주세요.'
    return dict(answer=answer,evidenceQuotes=selected,references=search(question+' '+context[:2000]),coverage=coverage,model='E5 retrieval + source-linked legal checklist',method='legal-checklist',notice='요건 충족이나 책임을 판정하지 않는 원문 확인 목록입니다.')

def run(task,p):
    if task=='interview':
        from interview import respond
        return respond(p, inspect, is_legal_question, legal_reply)
    if task=='history':
        from semantic import embed
        docs=p.get('documents',[])[:30]
        if not docs:return []
        scores=(embed([p['query'][:3000]])@embed([d['text'][:3000] for d in docs],prefix='passage: ').T)[0]
        return [dict(id=docs[int(i)]['id'],title=docs[int(i)]['name'],quote=docs[int(i)]['text'][:350],score=round(float(scores[i]),3)) for i in np.argsort(scores)[::-1][:5] if scores[i]>.68]
    if task=='legal':
        from legal_review import review
        result=review(p['text'][:60000],corpus)
        result['relatedReferences']=search(p['text'][:4000])
        return result
    if task=='compare':
        docs=p.get('documents',[])
        if len(docs)<2: return dict(matches=[],inspection=inspect(docs[0]['text']) if docs else None)
        texts=[morph(d['text']) for d in docs]
        from sklearn.feature_extraction.text import TfidfVectorizer
        vec=TfidfVectorizer(ngram_range=(1,2),sublinear_tf=True)
        from semantic import embed
        similarities=0.4*cosine_similarity(vec.fit_transform(texts))+0.6*np.clip((embed([d['text'][:3000] for d in docs])@embed([d['text'][:3000] for d in docs]).T-0.65)/0.35,0,1)
        matches=[]
        for i in range(len(docs)):
            for j in range(i+1,len(docs)):
                score=float(similarities[i,j])
                if score<0.06: continue
                shared=sorted(set(texts[i].split())&set(texts[j].split()),key=len,reverse=True)[:8]
                matches.append(dict(source=docs[i]['id'],target=docs[j]['id'],sourceName=docs[i]['name'],targetName=docs[j]['name'],score=round(score,3),shared=shared))
        return dict(matches=sorted(matches,key=lambda x:-x['score'])[:25],inspection=inspect('\n'.join(d['text'] for d in docs)[:60000]))
    if task=='status':
        import torch
        return dict(ready=(MODEL/'adapter/adapter_config.json').exists(),device='CUDA · '+torch.cuda.get_device_name(0) if torch.cuda.is_available() else 'CPU',metrics=json.loads((MODEL/'metrics.json').read_text(encoding='utf-8')),sources=json.loads((ROOT/'data/sources.json').read_text(encoding='utf-8')),offline=True,relationMetrics=json.loads((MODEL/'relation-metrics.json').read_text(encoding='utf-8')) if (MODEL/'relation-metrics.json').exists() else None,trainingRun=json.loads((MODEL/'training-run.json').read_text(encoding='utf-8')) if (MODEL/'training-run.json').exists() else None)
    if task=='extract': return extract(p['content'],p.get('name',''),p.get('type',''))
    if task=='inspect': return inspect(p['text'],p.get('referenceDate'),p.get('segments'))
    if task=='search': return search(p['query'])
    if task=='structure':
        text=p['answer']; found=inspect(text); item=found['candidates'][0]
        proposal=generate(text,limit=384,structured=True)
        try:
            proposed=json.loads(proposal[proposal.index('{'):proposal.rindex('}')+1])
            for field in ('title','actor','location'):
                value=proposed.get(field)
                if isinstance(value,str) and value and value in text:
                    if field=='actor' and (item.get('actor') or value not in {x['text'] for x in role_mentions(text,kiwi)[0]}):continue
                    item[field]=value
        except (ValueError,TypeError,AttributeError): pass
        # Only source spans survive validation; generated dates and legal conclusions are never persisted.
        return dict(title=item['title'],cleanedStatement=text,datetime=item['datetime'],isApproximateTime=item['isApproximateTime'],approximateTimeText=item['approximateTimeText'],location=item['location'],actor=item['actor'],action=text,damage=None,followUpQuestions=['관련 원본 자료나 목격자가 있나요?'])
    if task=='chat':
        from semantic import embed
        chunks=[]
        for doc in p.get('documents',[])[:60]:
            for start in range(0,min(len(doc['text']),12000),700):
                chunks.append(dict(name=doc['name'],text=doc['text'][start:start+850],start=start))
        selected=[]
        if chunks:
            scores=(embed([p['question']])@embed([x['text'] for x in chunks],prefix='passage: ').T)[0]
            selected=[chunks[int(i)] for i in np.argsort(scores)[::-1][:4]]
        context=p.get('context','')
        if selected: context+='\n\n업로드 자료의 관련 구간:\n'+'\n'.join(x['name']+': '+x['text'] for x in selected)
        if is_legal_question(p['question']):
            return legal_reply(p['question'],context,selected)
        return dict(answer=generate(p['question'],context),evidenceQuotes=selected,references=search(p['question']),model='Qwen3-1.7B · Korean dialogue LoRA / local RAG',notice='로컬 생성 초안 · 인용 원문을 확인해 주세요.')
    if task=='draft': return generate('사용자가 확인한 사실을 시간 순서대로 진술서 초안으로 정리하라. 추측과 법적 판단을 추가하지 말라.',json.dumps(p,ensure_ascii=False),640)
    raise ValueError('지원하지 않는 작업')

if __name__=='__main__':
    for line in sys.stdin:
        try:
            request=json.loads(line); result=run(request['task'],request.get('payload',{}))
            print(json.dumps(dict(id=request['id'],result=result),ensure_ascii=False),flush=True)
        except Exception as e:
            traceback.print_exc(file=sys.stderr)
            print(json.dumps(dict(id=request.get('id'),error=str(e)),ensure_ascii=False),flush=True)
