"""Acquire curated official originals with version dates and hashes, not commercial summaries.

    python ai/expand_legal.py                 every statute and judgment below
    python ai/expand_legal.py labor-law ...   only the named sources

A statute is written one article per line, as 국가법령정보센터 lays it out:

    제1장 총칙
    제1조(목적) 이 법은 ...
    제2조(정의) ① ...
    부칙 <법률 제8372호, 2007. 4. 11.>
    부칙 제1조(시행일) 이 법은 ...

The page puts the heading of a main article in a <label> (it labels the
article's checkbox) and the heading of a supplementary provision in a plain
<span>. An earlier version of this script removed every <label> with the form
controls, so the main articles were saved without their headings and only the
supplementary provisions could be indexed. Headings are now kept, and each
supplementary article is marked "부칙" so it cannot be mistaken for the main
article with the same number. rebuild_legal_index.py reads this layout.
"""
import hashlib,json,os,re,sys,time
from datetime import datetime,timezone
from pathlib import Path
from urllib.parse import quote
import requests
from bs4 import BeautifulSoup
ROOT=Path(__file__).resolve().parent;DATA=ROOT/'data'
STATUTES=[('labor-law','근로기준법'),('retirement-law','근로자퇴직급여보장법'),('stalking-law','스토킹범죄의처벌등에관한법률'),('network-law','정보통신망이용촉진및정보보호등에관한법률'),('communications-law','통신비밀보호법'),('sexual-violence-law','성폭력범죄의처벌등에관한특례법')]
JUDGMENTS=['144855','214439','226627']
LAYOUT='article-per-line'
ARTICLE=re.compile(r'제\d+조(?:의\d+)?')

def save(path,text):
    """Write a data file with the line endings it already has. The repository keeps these files byte for byte
    (see .gitattributes) and other records hold their hashes, so the machine that regenerates one must not flip them."""
    path.write_text(text,encoding='utf-8',newline='\r\n' if path.exists() and b'\r\n' in path.read_bytes() else '\n')

# Optional directory of pages already fetched (EUMLOG_LEGAL_PAGES): a run the site interrupts continues from it.
PAGES=Path(os.environ['EUMLOG_LEGAL_PAGES']) if os.environ.get('EUMLOG_LEGAL_PAGES') else None

def get(url):
    """The site drops connections now and then; wait and ask again rather than fail the whole run."""
    saved=PAGES/(hashlib.sha256(url.encode()).hexdigest()[:24]+'.html') if PAGES else None
    if saved and saved.exists():return BeautifulSoup(saved.read_text(encoding='utf-8'),'html.parser')
    for attempt in range(12):
        try:
            r=requests.get(url,timeout=90,headers={'User-Agent':'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36'})
            r.raise_for_status();r.encoding='utf-8';time.sleep(2)
            if saved:saved.parent.mkdir(parents=True,exist_ok=True);saved.write_text(r.text,encoding='utf-8')
            return BeautifulSoup(r.text,'html.parser')
        except requests.RequestException as error:
            print('RETRY',attempt+1,type(error).__name__,flush=True);time.sleep(min(120,20*(attempt+1)))
    raise RuntimeError('No answer from '+url)

def words(node):
    """Text of a node without the spaces that tag boundaries would add ("헌법 에 따라")."""
    return re.sub(r'\s+',' ',node.get_text('')).strip()

def statute_lines(body):
    """One line per chapter title, main article and supplementary article."""
    lines=[]
    for group in body.select('#conScroll .pgroup'):
        for tag in group.select('script,style,button,input,select,ul.lawico01'):tag.decompose()
        paragraphs=[p for p in group.find_all('p') if words(p)]
        if not paragraphs:continue
        if group.select_one('p.pty3'):
            # A block of supplementary provisions: its title, then its articles.
            lines.append(re.sub(r'^부\s*칙','부칙',words(paragraphs[0])))
            for p in paragraphs[1:]:
                # An article of the block starts at a first-level paragraph; deeper ones (pty3_dep2) continue it,
                # also when they quote an article of the amended law ("제105조 본문 중 ...").
                text=words(p);starts='pty3_dep1' in (p.get('class') or []) and ARTICLE.match(text)
                heading=re.match(r'(제\d+조(?:의\d+)?)\s*(\([^)]*\))',text) if starts else None
                if heading:lines.append('부칙 '+heading.group(1)+heading.group(2)+text[heading.end():])
                elif starts or lines[-1].startswith('부칙 <'):lines.append('부칙 '+text)
                else:lines[-1]+=' '+text
        else:
            lines.append(' '.join(words(p) for p in paragraphs))
    return lines

def collect_statute(sid,title):
    canonical='https://www.law.go.kr/법령/'+quote(title);shell=get(canonical)
    values={e.get('name'):e.get('value') for e in shell.select('input[name]')};seq=values.get('lsiSeq');date=values.get('efYd')
    if not seq or not re.fullmatch(r'\d{8}',date or ''):raise ValueError('Missing official version: '+title)
    url='https://www.law.go.kr/LSW/lsInfoR.do?lsiSeq='+seq+'&efYd='+date+'&ancYnChk=0&chrClsCd=010202'
    lines=statute_lines(get(url));text='\n'.join(lines)
    articles=[line for line in lines if ARTICLE.match(line)]
    # The main text must be there with its headings, not only the supplementary provisions.
    assert lines and any(line.startswith('제1조(') for line in lines) and len(articles)>=10 and len(text)>1000,title
    save(DATA/(sid+'.txt'),text)
    print('STATUTE',sid,len(text),date,'articles',len(articles),'supplementary',sum(line.startswith('부칙 제') for line in lines),flush=True)
    return dict(id=sid,title=title,category='법령',url=url,canonicalUrl=canonical,effectiveDate=date,lsiSeq=seq,sha256=hashlib.sha256(text.encode()).hexdigest(),characters=len(text),rights='대한민국 저작권법 제7조 법령 원문. 사이트 UI 제외.',retrievedAt=datetime.now(timezone.utc).isoformat(),selector='#conScroll .pgroup',layout=LAYOUT)

def collect_judgment(seq):
    sid='precedent-'+seq;url='https://www.law.go.kr/precInfoP.do?precSeq='+seq;body=get(url);main=body.select_one('#contentBody');assert main is not None
    for tag in main.select('script,style,button,input,select'):tag.decompose()
    text=main.get_text('\n',strip=True);assert '판결' in text and len(text)>1000
    title=body.title.get_text(' ',strip=True).split('|')[0].strip();save(DATA/(sid+'.txt'),text)
    print('JUDGMENT',seq,len(text),flush=True)
    return dict(id=sid,title=title,category='판례',url=url,sha256=hashlib.sha256(text.encode()).hexdigest(),characters=len(text),rights='대한민국 저작권법 제7조 판결 원문. 사이트 UI 제외.',retrievedAt=datetime.now(timezone.utc).isoformat())

if __name__=='__main__':
    wanted=set(sys.argv[1:]);known={sid for sid,_ in STATUTES}|{'precedent-'+seq for seq in JUDGMENTS}
    if wanted-known:raise SystemExit('Unknown source: '+', '.join(sorted(wanted-known)))
    for sid,title in STATUTES:
        if wanted and sid not in wanted:continue
        entry=collect_statute(sid,title)
        # Saved after each source, so a run the site interrupts can be continued with the ids that are left.
        sources=json.loads((DATA/'sources.json').read_text(encoding='utf-8'))
        save(DATA/'sources.json',json.dumps([entry if s['id']==sid else s for s in sources] if any(s['id']==sid for s in sources) else sources+[entry],ensure_ascii=False,indent=2))
    for seq in JUDGMENTS:
        if wanted and 'precedent-'+seq not in wanted:continue
        entry=collect_judgment(seq)
        sources=json.loads((DATA/'sources.json').read_text(encoding='utf-8'))
        save(DATA/'sources.json',json.dumps([entry if s['id']==entry['id'] else s for s in sources] if any(s['id']==entry['id'] for s in sources) else sources+[entry],ensure_ascii=False,indent=2))
