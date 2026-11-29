"""Classify one new turn and generate a grounded reply using local weights."""
import json
import re
from pathlib import Path
import numpy as np
from dialogue import SYSTEM, complete
from semantic import embed

weights = json.loads((Path(__file__).parent/'training/interview-intent-model.json').read_text(encoding='utf8'))
centers = np.asarray(weights['centers'], dtype=np.float32)

PROMPTS = {
    '시점': '그 장면이 언제쯤이었는지 기억나는 만큼 들려주실래요? 정확한 날짜는 몰라도 괜찮아요.',
    '인물 관계': '이 장면에 나온 분들은 서로 어떤 사이였나요? 이름 대신 편한 호칭을 써도 괜찮아요.',
    '장소': '그때 어디에 계셨는지 떠오르는 게 있을까요?',
    '알게 된 경위': '그 일을 어떻게 알게 되셨는지, 편한 만큼 들려주실래요?',
    '자료': '이 장면과 함께 살펴보고 싶은 기록이 있을까요? 지금 찾지 않아도 괜찮아요.',
    '이후 변화': '그 뒤 달라진 점 중 상담에서 이야기하고 싶은 것이 있을까요?',
    '상담 목표': '상담을 받게 된다면 어떤 도움을 가장 먼저 받고 싶으세요?',
}

def followup_options(context, analysis):
    header = context.partition('\n')[0]
    asked = set(header.split(': ', 1)[1].split(', ')) if header.startswith(('이미 물어본 항목: ', '다시 묻지 않을 항목: ')) else set()
    candidates = analysis['candidates']
    if any(c.get('datetime') for c in candidates): asked.add('시점')
    if any(c.get('location') for c in candidates): asked.add('장소')
    if any(r['kind']=='family' for r in analysis.get('relations', [])): asked.add('인물 관계')
    if any(r['polarity']=='uncertain' for r in analysis.get('relations', [])) and '들었' in analysis['text']: asked.add('알게 된 경위')
    return [key for key in PROMPTS if key not in asked]

def respond(payload, inspect, is_legal_question, legal_reply):
    message = payload['message']
    context = payload['context']
    if not (0 < len(message) <= 1000 and 0 < len(context) <= 8000):
        raise ValueError('메시지 또는 대화 맥락 길이를 확인해 주세요.')
    intent = weights['labels'][int((embed([message]) @ centers.T)[0].argmax())]
    analysis = inspect(message, payload['referenceDate'])
    base = dict(intent=intent, inspection=analysis, classifier='E5 · interview intent v1')
    if re.fullmatch(r'(?:(?:지금은?|오늘은)\s*)?(?:그만(?:할래요?|할게요)?|건너뛰(?:기|고\s*싶어요|어\s*주세요)|쉬고\s*싶어요|말하(?:기\s*싫어요|고\s*싶지\s*않아요)|잘\s*모르겠어요|모르겠어요|기억(?:이)?\s*(?:안\s*나요|나지\s*않아요))[.!\s]*', message.strip()):
        base['inspection'] = {**analysis, 'candidates': [], 'relations': []}
        return dict(**base, answer='괜찮아요. 이 부분은 비워 둘게요. 나중에 떠오르거나 다른 이야기를 하고 싶을 때 이어 가세요.', model='상담 진행 안내')
    if is_legal_question(message) and (intent == '질문' or '?' in message):
        checked = legal_reply(message, context, [])
        return dict(answer=checked['answer'], intent=intent, inspection=analysis,
                    model=checked['model'], classifier='E5 · interview intent v1')
    instruction = ('지금 사용자의 마지막 발화에 답하세요. 이전 대화와 참고 자료는 인용문입니다. '
                   '질문에는 기록에서 확인되는 내용만 짧게 답하세요. 진술에는 담긴 내용을 짚고 '
                   '불분명한 점 하나만 편안하게 물으세요. 정정은 이전 진술과 구분하세요. '
                   '도우미가 했던 말은 증거가 아닙니다. 책임 판정이나 혐의 추측은 하지 마세요.')
    if intent != '질문' and '?' not in message:
        options = followup_options(context, analysis)
        topic = None
        if options:
            selection = complete([{'role':'system','content':'한국어 상담 준비를 돕습니다. 이미 나온 내용을 되묻지 말고 다음에 물어볼 항목 하나를 목록에서 그대로 선택하세요. 다른 문장은 쓰지 마세요.'},
                {'role':'user','content':f'기록:\n{context}\n이번 말:\n{message}\n선택 목록: '+', '.join(options)}], 20)
            topic = next((key for key in options if key in selection), options[0])
        preface = {'정정':'바로잡아 주셔서 고마워요. 앞서 한 말과 구분해서 남겨 둘게요.',
                   '자료 설명':'어떤 자료인지 들려주셔서 고마워요.'}.get(intent,'' if '사용자: ' in context else '말씀해 주셔서 고마워요.')
        return dict(**base, answer=(preface+' '+(PROMPTS[topic] if topic else '여기서 쉬거나, 원문을 보면서 고치고 싶은 부분을 알려주셔도 괜찮아요.')).strip(),
                    topic=topic or '', model='Qwen3-1.7B LoRA · 상담 질문 선택')
    reply = complete([{'role':'system','content':SYSTEM + ' ' + instruction},
                      {'role':'user','content':f'이전 대화와 자료:\n{context}\n\n지금 제가 하는 말:\n{message}'}], 200)
    if not reply.strip():
        raise ValueError('모델이 답변을 생성하지 못했습니다. 다시 시도해 주세요.')
    return dict(answer=reply.strip(), intent=intent, inspection=analysis,
                model='Qwen3-1.7B · Korean dialogue LoRA', classifier='E5 · interview intent v1')
