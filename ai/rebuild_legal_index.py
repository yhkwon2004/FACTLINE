"""Index the verified official texts listed in data/sources.json.

Statutes are indexed article by article. A source saved one article per line
(layout "article-per-line", written by expand_legal.py) is read line by line:
its entries say whether they are a main article or a supplementary provision
("부칙"), and a supplementary provision is cited with the law that added it,
so it is never taken for the main article with the same number. The older
snapshots are one run of text and are split at every "제N조(제목)".
"""
import json,re,hashlib,pickle
from pathlib import Path
import numpy as np
from kiwipiepy import Kiwi
from sklearn.feature_extraction.text import TfidfVectorizer
from semantic import embed
from legal_review import ISSUES,cited
ROOT=Path(__file__).resolve().parent;DATA=ROOT/'data';MODEL=ROOT/'models'
ARTICLE=r'제\d+조(?:의\d+)?'
TITLED=re.compile(ARTICLE+r'(?:\((?:[^()\n]|\([^()\n]*\))*\))?')
# "제2조부터 제11조까지 생략": the official text leaves these supplementary articles out.
OMITTED=re.compile('(?:'+ARTICLE+r'|부터|까지|및|,|\s)+생략')
# "제35조 삭제 <2019. 1. 15.>": a repealed article keeps its number and states no rule.
REPEALED=re.compile(ARTICLE+r' 삭제\b')

def save(path,text):
    """Write a data file with the line endings it already has. The repository keeps these files byte for byte
    (see .gitattributes) and other records hold their hashes, so the machine that regenerates one must not flip them."""
    path.write_text(text,encoding='utf-8',newline='\r\n' if path.exists() and b'\r\n' in path.read_bytes() else '\n')

def sections_of(source,text):
    """(heading, text, part) of each piece to index."""
    if source['category']!='법령':return [('판결 원문',text,None)]
    if source.get('layout')!='article-per-line':
        headings=list(re.finditer(ARTICLE+r'\s*\([^)\n]{1,100}\)',text))
        return [(m.group(),text[m.start():headings[i+1].start() if i+1<len(headings) else len(text)],None) for i,m in enumerate(headings)] or [('판결 원문',text,None)]
    found=[];block='부칙'
    for line in text.split('\n'):
        if line.startswith('부칙 <'):block=re.match(r'부칙 <[^>]*>',line).group()
        elif line.startswith('부칙 '):
            body=line[3:]
            if OMITTED.fullmatch(body):continue
            heading=TITLED.match(body)
            found.append((block+(' '+heading.group() if heading else ''),line,'supplementary'))
        elif TITLED.match(line) and not REPEALED.match(line):found.append((TITLED.match(line).group(),line,'main'))
        # Chapter and section titles and repealed articles state no rule and are not indexed.
    return found

sources=json.loads((DATA/'sources.json').read_text(encoding='utf-8'))
corpus=[]
for s in sources:
    text=(DATA/(s['id']+'.txt')).read_text(encoding='utf-8')
    assert hashlib.sha256(text.encode()).hexdigest()==s['sha256']
    sections=sections_of(s,text)
    if s.get('layout')=='article-per-line':assert sum(part=='main' for _,_,part in sections)>=10 and any(heading.startswith('제1조(') for heading,_,_ in sections),s['id']
    for n,(heading,body,part) in enumerate(sections):
        for offset in range(0,len(body),1100):
            content=body[max(0,offset-100):offset+1100]
            entry=dict(id=f'{s["id"]}-{n}-{offset}',title=s['title'],category=s['category'],content=content,sourceUrl=s['url'],citation=s['title']+' '+heading+(f' · 원문 구간 {offset//1100+1}' if heading=='판결 원문' or len(body)>1100 else ''),sourceSha256=s['sha256'])
            if part:entry['part']=part
            corpus.append(entry)
assert any('제347조' in c['citation'] and c['title']=='형법' for c in corpus)
# Every article the checklist names must be in the index as the article itself.
for _,_,_,citations,_ in ISSUES:
    for cite in citations:assert cited(corpus,cite) is not None,cite
kiwi=Kiwi(num_workers=1);v=TfidfVectorizer(ngram_range=(1,2),sublinear_tf=True)
matrix=v.fit_transform([' '.join(t.form for t in kiwi.tokenize(c['content']) if t.tag.startswith(('N','V','SL','SN'))) for c in corpus])
with (MODEL/'retrieval.pkl').open('wb') as f:pickle.dump((v,matrix),f)
np.save(MODEL/'corpus_embeddings.npy',embed([c['content'] for c in corpus],prefix='passage: '))
save(DATA/'corpus.json',json.dumps(corpus,ensure_ascii=False,indent=2))
save(DATA/'sources.json',json.dumps(sources,ensure_ascii=False,indent=2))
metrics=json.loads((MODEL/'metrics.json').read_text(encoding='utf-8'));metrics['corpusChunks']=len(corpus)
save(MODEL/'metrics.json',json.dumps(metrics,ensure_ascii=False,indent=2))
print(json.dumps(dict(sources=len(sources),statutes=sum(s['category']=='법령' for s in sources),judgments=sum(s['category']=='판례' for s in sources),chunks=len(corpus)),ensure_ascii=False))
