# 학습 실행 자료

[학습 화면](https://eumlog-evidence.vercel.app/models) · [데이터 카드](../data/README.md) · [사용조건](../MODEL-NOTICES.md)

## 내장 엔진 · 이음 엔진 v1

브라우저에서 실행하는 분석 엔진의 분류기 세 개를 직접 구현한 소프트맥스 회귀로 학습합니다. 특징은 인물·날짜·숫자를 가린 문장의 해시한 글자 3-gram, 단어, 문법 역할 순서, 그리고 사람이 작성한 개념 사전의 개념과 상위 개념입니다. 예시 단위 AdaGrad, L2 규제, 시드 42, 특징 차원 65,536. 사전학습 가중치를 쓰지 않으며 학습은 몇 초 안에 끝납니다. [학습 코드](../../scripts/train-engine.ts) · [실행 기록·혼동행렬·해시](engine-run.json) · [개념 사전](../../src/domain/ai/lexicon.ts)

| 분류기 | 데이터 | 학습에 쓰지 않은 표현군에서의 일치율 |
|---|---|---|
| 관계 7종 | 합성 816 학습 / 157 평가 | 99.36% |
| 사건 6종 | 합성 360 학습 / 120 평가 | 71.67% |
| 발화 4종 | 합성 64 학습 / 16 평가 | 16개 중 15개 |

평가 문장은 학습 문장과 표현이 겹치지 않도록 나뉘어 있어, 단어 일치만으로는 맞히기 어렵습니다(기존 어휘 기준선 16.67%). 이 엔진에서는 개념 사전이 그 일반화를 맡습니다. 사전은 평가 문장에 맞추지 않고 일반적인 분쟁·상담 어휘로 작성했지만, 평가 분할의 오류를 한 번 본 뒤 상위 개념 특징을 추가했으므로 위 수치는 완전히 독립된 평가보다 낙관적일 수 있습니다. 같은 평가 문장에서 연결 PC의 E5 + Ridge 분류기는 관계 88.54%, 사건 70.83%였습니다. 모두 작은 합성 자료에서의 수치이며 실제 상담·사건 문장에서의 정확도를 뜻하지 않습니다.

```powershell
npm run ai:engine
```

## 자체 언어 모델 · 대화 도우미의 문장

대화 도우미가 하는 말은 직접 구현해 처음부터 학습한 디코더 전용 트랜스포머가 씁니다. 순전파, 역전파, Adam, 양자화, 증분 디코딩까지 모두 `src/domain/ai/nn`의 TypeScript이며 사전학습 가중치나 외부 라이브러리를 쓰지 않습니다. 모든 텐서의 해석적 기울기가 유한 차분과 일치하는지 검사합니다.

| 항목 | 값 |
|---|---|
| 구조 | 2층, 4헤드, 폭 48, 은닉 96, 문맥 69, 출력 임베딩 공유. 파라미터 55,244개 |
| 말뭉치 | 이 앱의 안내 문장 258개, 대화 행위 39종, 9,186토큰. 글자 단위(어휘 284) |
| 최적화 | Adam(β1 0.9, β2 0.98), 기울기 절단 1.0, 워밍업 후 코사인 감쇠, 최고 학습률 3e-3, 배치 8, 60회 반복, 시드 42 |
| 결과 | 282초(CPU), 손실 5.17 → 0.0706 nats/토큰. int8 양자화 가중치 77kB |
| 배포 가중치의 표본 | 행위마다 40개씩 1,560개 중 1,541개가 검증 통과. 서로 다른 문장 260개, 말뭉치에 없는 문장 3개 |

읽는 방법: 손실이 낮은 것은 258개 문장을 거의 외웠다는 뜻입니다. 일반 한국어 능력을 뜻하지 않으며, 이 모델은 일반 대화나 지식 질문에 답하지 못합니다. 모델이 쓴 문장은 (1) 그 행위에 실제로 나온 4글자 연쇄만 이어 가도록 제한하고 (2) 절마다 사람이 그 위치에 쓴 절인지 대조해 통과한 것만 사용합니다. 그래서 말뭉치에 없는 새 문장은 사람이 쓴 절을 다시 조합한 것이고, 통과하지 못한 표본은 사람이 쓴 문장으로 대체합니다. 4글자 제한만 두었을 때는 “아직 글로 옮기면 내용도 대조할 수 있어요”처럼 뜻이 어긋난 문장이 통과해 절 단위 검증을 추가했습니다. 이름·금액·날짜는 모델이 쓰지 않고 기록에서 옮겨 넣습니다. [손실 곡선·행위별 표본](generator-run.json) · [말뭉치](../../src/domain/ai/nn/utterances.ts) · [학습 코드](../../scripts/train-generator.ts)

```powershell
npm run ai:generator
```

## 한국어 기록 정리 · 연결 PC

Qwen3-1.7B의 q/v projection에 LoRA r8, alpha 16, dropout 0.05를 적용했습니다. seed 91, AdamW 6e-5, 개별 샘플 640쌍 × 2회로 1,280번 최적화했습니다. 저장한 로그상 소요 시간은 398.35초, 마지막 20회 평균 손실은 0.00923입니다. 구성은 합성 사례 240, 한국어 역할·부인·전언·예정 문형 변형 160, 공식 법률 원문 맥락 120, KLUE 관계를 문답으로 바꾼 자료 120쌍입니다. [정확한 입력·정답](dialogue-samples.json) · [학습 코드](../train_dialogue.py) · [실행 로그·해시](dialogue-run.json)

![실제 단계별 학습 손실](../../public/demo/dialogue-loss.svg)

소량의 비슷한 답변을 반복해 손실이 빠르게 낮아졌습니다. 어댑터를 강하게 적용했을 때 한국어 표현이 부자연스러워 소수 문장으로 배율 0, 0.15, 0.35를 비교하고 현재 설정 0.15를 선택했습니다. 추가 여섯 질문을 그대로 공개합니다. 예를 들어 전언의 뜻을 설명했지만 지정 키워드 ‘전언’을 쓰지 않은 응답, 최종 결론을 유보하면서 근거 없는 법률 설명을 생성한 응답이 있습니다. 서비스는 법률 관련 키워드가 있는 질문에 검색된 원문과 사전 정의한 확인 질문을 제시합니다. 이 평가로 독립적인 사실 정확도나 한국어 일반 능력을 추정할 수 없습니다. [배율 비교](dialogue-calibration.json) · [응답 원문](dialogue-evaluation.json)

## 관계 분류와 배치

구조도에서 같은 단의 인물 순서를 예측하는 모델을 추가했습니다. 기존 학습 그래프 480개의 노드 순서를 세 가지로 바꿔 12,396개 노드 예시로 학습했습니다. 별도 평가 그래프 120개에서 초기 순서와 예측 순서를 비교해 기하 비용이 낮은 쪽을 사용했습니다. 카드 중심을 잇는 선의 평균 교차는 1.77회에서 1.01회로 줄었습니다. 측정은 실제 카드 크기와 꺾인 화살표를 적용하기 전 단계에서 수행했습니다. [학습 코드](../train_structure_order.py) · [평가·해시](structure-order-run.json)

| 실행 | 데이터·측정 | 원본 |
|---|---|---|
| 사건 분류 · E5 고정 + Ridge | 합성 360 학습 / 120 평가, 6종 일치율 70.83% | [기존 실행 지표](baseline-metrics.json) |
| 서비스 관계 분류 · E5 고정 + Ridge | 합성 816 학습 / 157 평가, 7종 일치율 88.54%, Macro F1 0.883. 신체 유형 재현율 50%, 금전 유형 정밀도 66.7% | [단계·혼동행렬·해시](latest-run.json) |
| 공개 KLUE RE 연구 · 고정 E5 + Ridge | 8,493 학습 / 7,633 평가, 정확도 9.92%, Macro F1 0.103 | [실행·출처](korean-relations-run.json) |
| 공개 KLUE RE 연구 · E5 LoRA + 선형층 | 12,000 학습, 2회 반복·1,500단계. 같은 검증 7,633개에서 정확도 57.15%, Macro F1 0.197 | [종류별 결과·손실·해시](korean-pairs-run.json) |
| 구조화용 Qwen3-0.6B LoRA | 합성 문답 120쌍과 공식 원문 맥락 32쌍으로 152단계. 기존 구조화 작업용 | [학습쌍](lora-samples.json) · [원본 로그](lora-run.json) |
| 기기 내 배치 Ridge | 합성 그래프 480 학습 / 120 평가, 그래프당 후보 6개. 기하 목표의 최상위 후보 일치 61.67% | [설정·해시](layout-run.json) · [Python·브라우저 특징 대조](layout-parity.json) |
| 기기 내 좌표 생성 MLP | 같은 그래프 분할의 4,132개 학습 노드·962개 평가 노드. ReLU 8→24→16→2로 212회 학습. 합성 스프링 교사와의 정규화 좌표 MAE 0.02223 (초기 0.23027) | [학습 코드](../train_layout_generator.py) · [실제 지표·해시](layout-generator-run.json) · [브라우저 가중치](../../src/domain/services/layout-generator.json) |

KLUE 평가는 이미 주어진 개체 쌍의 관계 30종을 분류합니다. 학습 원문과 동일한 검증 문장을 제외했으며 문서 단위 독립성을 검증하지는 않았습니다. 가장 흔한 `no_relation`만 선택하는 기준은 4,573/7,633(59.91%)입니다. 위 두 KLUE 모델은 연구용으로 남기고 앱의 자동 관계 제안은 기존 7종 분류기와 원문 대조 규칙을 씁니다. 서로 다른 분류 과제의 정확도를 직접 비교할 수 없습니다.

## 재현

설치된 분석 PC의 저장소 루트에서 실행합니다. 이 명령은 데이터·가중치·실행 기록을 다시 생성하므로 기존 결과와 비교하려면 먼저 별도 작업 사본을 사용하세요. 사전학습 모델 판본, Python·CUDA 환경, 수집 시점이 달라지면 결과와 해시도 바뀔 수 있습니다. [설치](../../README-LOCAL.md)

```powershell
node scripts/python.mjs download_dialogue.py
node scripts/python.mjs expand_korean.py
node scripts/python.mjs train_korean_pairs.py
node scripts/python.mjs train_dialogue.py
node scripts/python.mjs calibrate_dialogue.py
node scripts/python.mjs check_dialogue.py
node scripts/python.mjs train_layout_generator.py
node scripts/python.mjs train_structure_order.py
.venv\Scripts\python.exe docs/plot_dialogue.py
npm run ai:check-training
```

기존 코퍼스 스냅샷을 그대로 사용할 때는 재수집할 필요가 없습니다. 선택한 법령·판례 스냅샷을 갱신할 때는 `node scripts/python.mjs expand_legal.py` 후 `npm run ai:index`를 실행합니다. 관계·배치 분류기 재학습 명령은 각각 `npm run ai:relations`, `npm run ai:layout`입니다. 시연 JSON은 `node scripts/python.mjs generate_demo.py`로 원문 4개를 실제 추론하여 다시 만들 수 있습니다. [실행 요약](demo-run.json)

기존 파이썬 음성 변환 검사 결과는 [audio-check.json](audio-check.json), 기기 브라우저용 음성 모델 판본과 파일 크기는 [browser-speech-models.json](browser-speech-models.json)에 있습니다.
