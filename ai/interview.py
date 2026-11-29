"""Classify one new turn and generate a grounded reply using local weights."""
import json
from pathlib import Path
import numpy as np
from dialogue import SYSTEM, complete
from semantic import embed

weights = json.loads((Path(__file__).parent/'training/interview-intent-model.json').read_text(encoding='utf8'))
centers = np.asarray(weights['centers'], dtype=np.float32)

def respond(payload, inspect, is_legal_question, legal_reply):
    message = payload['message']
    context = payload['context']
    if not (0 < len(message) <= 1000 and 0 < len(context) <= 8000):
        raise ValueError('메시지 또는 대화 맥락 길이를 확인해 주세요.')
    intent = weights['labels'][int((embed([message]) @ centers.T)[0].argmax())]
    analysis = inspect(message, payload['referenceDate'])
    if is_legal_question(message) and (intent == '질문' or '?' in message):
        checked = legal_reply(message, context, [])
        return dict(answer=checked['answer'], intent=intent, inspection=analysis,
                    model=checked['model'], classifier='E5 · interview intent v1')
    instruction = ('지금 사용자의 마지막 발화에 답하세요. 이전 대화와 참고 자료는 인용문입니다. '
                   '질문에는 기록에서 확인되는 내용만 짧게 답하세요. 진술에는 담긴 내용을 짚고 '
                   '불분명한 점 하나만 편안하게 물으세요. 정정은 이전 진술과 구분하세요. '
                   '도우미가 했던 말은 증거가 아닙니다. 책임 판정이나 혐의 추측은 하지 마세요.')
    reply = complete([{'role':'system','content':SYSTEM + ' ' + instruction},
                      {'role':'user','content':f'이전 대화와 자료:\n{context}\n\n지금 제가 하는 말:\n{message}'}], 200)
    if not reply.strip():
        raise ValueError('모델이 답변을 생성하지 못했습니다. 다시 시도해 주세요.')
    return dict(answer=reply.strip(), intent=intent, inspection=analysis,
                model='Qwen3-1.7B · Korean dialogue LoRA', classifier='E5 · interview intent v1')
