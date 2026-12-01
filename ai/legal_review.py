"""Evidence coverage questions, never a finding that legal elements are satisfied."""
import re
ISSUES=[
 ('직장·임금','임금|급여|퇴직|직장.*괴롭|부당.*해고',[
  ('근로 관계','근로계약|고용|입사|직원','계약서와 실제 근무 형태를 확인하세요.'),
  ('지급과 근무 내역','급여|임금|입금|출근|근무','약정한 지급일·금액과 근무·입금 원본을 대조하세요.'),
  ('구체적 경위','반복|지시|폭언|불이익','일시·행위자·반복 여부와 주변 자료를 확인하세요.')],
  ['근로기준법 제43조','근로기준법 제76조의2'],'근로자성·사업장 규모·행위 맥락 등 적용 조건을 별도로 확인해야 합니다.'),
 ('온라인 표현','유포|명예훼손|모욕|게시글|단체방',[
  ('표현 원문','게시|욕설|발언|메시지','앞뒤 맥락을 포함한 정확한 표현을 보관하세요.'),
  ('전달 범위','공개|단체|수신|공유','누가 보았는지, 전파 범위와 대상을 확인하세요.'),
  ('근거와 성격','사실|의견|근거|허위','표현의 근거·목적과 사실 주장인지 의견인지 확인하세요.')],
  ['형법 제307조','형법 제311조','정보통신망이용촉진및정보보호등에관한법률 제70조'],'불쾌한 표현만으로 법적 책임을 단정하지 않습니다.'),
 ('반복 접촉','스토킹|반복.*연락|반복.*전화|원치.*방문|따라다니',[
  ('반복과 의사','반복|거부|원치|차단','접촉 횟수·시점과 거부 의사에 관한 원본을 확인하세요.'),
  ('접촉 경위','전화|문자|방문|접근','장소·방법과 앞뒤 사정을 분리해 기록하세요.')],
  ['스토킹범죄의처벌등에관한법률 제2조','스토킹범죄의처벌등에관한법률 제18조'],'정의와 사건 당시 적용 법령·보호조치의 범위를 확인하세요.'),
 ('녹음·개인정보','녹음|주민등록|개인정보|전화번호|주소.*공개',[
  ('수집과 대화 참여','동의|참여|녹음|대화','취득 경위와 대화 참여 여부를 확인하세요.'),
  ('제공 범위','공유|제공|전달|공개','전달할 항목·상대방·목적과 필요한 범위를 확인하세요.')],
  ['통신비밀보호법 제3조'],'녹음·보관·전달은 서로 다른 행위입니다. 취득 적법성과 이용 범위를 별도로 검토해야 합니다.'),
 ('금전·차용','돈|만원|송금|차용|빌려|투자|계좌',[
  ('재산 이전','송금|입금|지급|보냈|교부','계좌 원본과 금액·수취인을 확인하세요.'),
  ('거래 당시 설명','거짓|속였|기망|약속|설명','돈을 보내기 전에 들은 구체적 설명과 원문이 필요합니다.'),
  ('설명과 지급의 연결','믿고|때문에|그래서','그 설명을 믿고 지급했는지 당시 자료를 확인하세요.'),
  ('당시 사정','변제|갚을|능력|의사','거래 당시 의사·능력과 단순 미변제를 구분해야 합니다.')],
  ['형법 제347조','민법 제750조'],'단순 송금이나 미변제만으로 사기를 판단할 수 없습니다.'),
 ('신체 행위','때렸|맞았|폭행|밀쳤|상해|다쳤',[
  ('구체적 행위','때렸|맞았|밀쳤|잡아|발로|주먹','행위자·상대방과 구체적 행동을 대조하세요.'),
  ('피해와 경위','진단|상처|다쳤|치료|통증','진료 기록, 사진, 발생 경위를 함께 확인하세요.'),
  ('다른 근거','목격|영상|녹음|사진|메시지','독립된 원본과 진술 간 일치·차이를 확인하세요.')],
  ['형법 제260조','형법 제257조','민법 제750조'],'형사·민사·학교 조치의 요건과 증명 기준은 다릅니다.'),
 ('위협 표현','협박|죽이|해치|가만두지',[
  ('표현 원문','죽이|해치|가만두지|협박','앞뒤 대화와 정확한 표현을 보관하세요.'),
  ('전달과 맥락','문자|메시지|전화|직접|대화','누가 누구에게 어떤 상황에서 전달했는지 확인하세요.')],
  ['형법 제283조'],'표현의 맥락·전달 경위와 사건 당시 법령을 확인해야 합니다.')]

# Wording that marks a supplementary provision in the snapshots that do not say so themselves.
SUPPLEMENTARY=re.compile(r'적용례|경과조치|시행일|부칙|다른 법률의 개정|유효기간|에 관한 특례\)|한한다\)|포함한다\)')
def supplementary(entry):
    return entry['part']=='supplementary' if entry.get('part') else bool(SUPPLEMENTARY.search(entry['citation']))
def cited(corpus,cite):
    """The indexed article a checklist entry names. A supplementary provision that shares its number is not that article."""
    law,article=cite.split(' ')
    return next((c for c in corpus if c['title']==law and re.search(r'(?<!\d)'+article+r'\s*\(',c['citation']) and not supplementary(c)),None)

def review(text,corpus):
    found=[]
    for title,trigger,checks,citations,note in ISSUES:
        if not re.search(trigger,text):continue
        rows=[]
        for label,pattern,question in checks:
            match=re.search(r'[^\n.!?]*(?:'+pattern+r')[^\n.!?]*',text)
            rows.append(dict(label=label,status='mentioned' if match else 'missing',quote=match.group().strip()[:300] if match else None,question=question))
        refs=[item for item in (cited(corpus,cite) for cite in citations) if item]
        found.append(dict(title=title,checks=rows,references=refs,note=note))
    return dict(issues=found,notice='언급 여부를 찾는 확인 목록입니다. 사실 인정·법률 요건 충족·승소 확률을 계산하지 않습니다.')

if __name__=='__main__':
    r=review('김민수가 이서연에게 5만원을 송금했다.',[])
    assert r['issues'][0]['checks'][0]['status']=='mentioned'
    assert r['issues'][0]['checks'][1]['status']=='missing'
    assert not review('도서관에서 공부했다.',[])['issues']
    rows=[dict(title='근로기준법',citation='근로기준법 부칙 <법률 제8372호, 2007. 4. 11.> 제43조(임금에 관한 경과조치)',part='supplementary'),dict(title='근로기준법',citation='근로기준법 제43조(임금 지급)',part='main'),dict(title='근로기준법',citation='근로기준법 제76조의2(직장 내 괴롭힘의 금지)',part='main')]
    assert [x['citation'] for x in review('임금을 받지 못했다.',rows)['issues'][0]['references']]==['근로기준법 제43조(임금 지급)','근로기준법 제76조의2(직장 내 괴롭힘의 금지)']
    assert cited([dict(title='형법',citation='형법 제1조 (시행일)')],'형법 제1조') is None
    print('PASS source coverage separates payment from deception and intent; cited articles are never supplementary provisions')
