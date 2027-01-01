import orderRun from "../../../ai/training/structure-order-run.json";
import lora from "../../../ai/training/lora-run.json";
import run from "../../../ai/training/latest-run.json";
import original from "../../../ai/training/baseline-metrics.json";
import {Card} from "./UI";
import {EngineReport} from "./EngineReport";
import {LlmReport} from "./LlmReport";
import {UnderstandingReport} from "./UnderstandingReport";
import {WholeTextReport} from "./WholeTextReport";
import {ModelChat} from "./ModelChat";
const names:Record<string,string>={communication:"대화",family:"가족",other:"기타",payment:"금전",threat:"협박",violence:"신체",work:"업무"};
const stages:Record<string,string>={dataset_ready:"데이터 준비",training_started:"학습 시작",model_fitted:"분류기 학습 완료",evaluation_completed:"평가 완료"};
export function TrainingReport({allowServer=false}:{allowServer?:boolean}={}){const m=run.metrics;return <div className="space-y-5" id="training-report">
 <ModelChat allowServer={allowServer}/>
 <LlmReport/>
 <WholeTextReport/>
 <UnderstandingReport/>
 <EngineReport/>
 <Card>
  <h2>한국어로 기록 정리 · 연결 PC 분석기</h2>
  <p className="muted mt-2">Qwen3-1.7B · LoRA · 학습 640쌍 · 1,280단계</p>
  <img className="mt-5 w-full" src="/demo/dialogue-loss.svg" width="900" height="300" alt="Qwen3-1.7B의 학습 손실. 1,280단계 중 마지막 20단계 평균은 0.00923입니다." />
  <details className="mt-4">
   <summary>학습 자료와 평가 보기</summary>
   <p className="mt-3 text-sm leading-7">합성 예시 400쌍, 공식 원문 120쌍, KLUE 관계 120쌍을 두 번 학습했습니다. 예시 응답을 비교해 배율 0.15를 선택했습니다. 아래 로그에는 전언·부인·법률 질문에서 나온 오류도 포함되어 있습니다.</p>
   <p className="mt-3 flex flex-wrap gap-4 text-sm text-blue-700"><a href="https://github.com/yhkwon2004/FACTLINE/blob/main/ai/training/dialogue-samples.json">학습에 쓴 640쌍</a><a href="https://github.com/yhkwon2004/FACTLINE/blob/main/ai/training/dialogue-run.json">단계별 손실</a><a href="https://github.com/yhkwon2004/FACTLINE/blob/main/ai/training/dialogue-evaluation.json">실제 응답 6개</a></p>
   <p className="mt-3 text-sm leading-7">별도로 학습한 KLUE 30종 관계 모델은 7,633개 검증 문장에서 일치율 57.15%를 기록했습니다. 최빈 유형을 일괄 예측한 59.91%보다 낮아 연구용으로 보관합니다.</p>
  </details>
 </Card>
 <Card><div className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-xs font-semibold tracking-widest text-emerald-700">TRAINING RECORD</p><h2 className="mt-2">실제 학습 실행 기록</h2></div><span className="rounded-full bg-emerald-100 px-3 py-2 text-xs font-semibold text-emerald-800">합성 데이터 · E5 + Ridge</span></div><div className="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-4">{[["학습 문장",m.training.toLocaleString()],["분리 평가",m.testing.toLocaleString()],["분류 일치율",(m.accuracy*100).toFixed(2)+"%"],["Macro F1",m.perClass["macro avg"]["f1-score"].toFixed(3)]].map(([label,value])=><div key={label} className="rounded-2xl bg-stone-50 p-4"><p className="text-xs text-slate-500">{label}</p><p className="mt-2 text-2xl font-bold tracking-tight text-emerald-950">{value}</p></div>)}</div><p className="notice mt-4">처음 보는 이름과 문장 틀로 평가했습니다. 실제 사건 정확도·법적 책임 판단 성능은 검증하지 않았습니다. 신체 행위 재현율은 50%로, 원문 확인이 필요합니다.</p><ol className="mt-5 grid gap-3 sm:grid-cols-2">{run.events.map(e=><li key={e.stage} className="rounded-xl border border-stone-200 p-3"><p className="text-sm font-semibold">{stages[e.stage]}</p><p className="mt-1 font-mono text-xs text-slate-500">{e.at} · +{e.seconds.toFixed(2)}s</p></li>)}</ol><p className="mt-4 text-xs text-slate-500">Ridge는 반복 epoch 곡선 대신 실제 처리 단계와 평가 결과를 기록합니다.</p></Card>
 <Card><h2>어떤 유형에서 틀렸나요?</h2><p className="muted mt-2">행: 정답 · 열: 예측 · 수치는 문장 수</p><div className="mt-4 overflow-x-auto"><table className="w-full text-center text-xs"><thead><tr><th className="p-2">정답 / 예측</th>{m.labels.map(l=><th className="p-2" key={l}>{names[l]}</th>)}</tr></thead><tbody>{m.confusionMatrix.map((row,i)=><tr key={m.labels[i]}><th className="p-2">{names[m.labels[i]]}</th>{row.map((v,j)=><td key={j} className={"p-3 border-2 border-white "+(i===j?"bg-emerald-100 text-emerald-950":v?"bg-rose-100 text-rose-900":"bg-stone-50 text-slate-400")}>{v}</td>)}</tr>)}</tbody></table></div></Card>
 <Card><h2>구조화 어댑터 · Qwen3-0.6B</h2><p className="muted mt-2">{lora.model.steps}회 최적화 · 마지막 20회 평균 {lora.model.finalMeanTrainingLoss.toFixed(4)} · {lora.model.seconds}초 · {lora.model.device}</p><svg viewBox="0 0 700 210" className="mt-4 w-full" role="img" aria-label="실제 LoRA 학습 152단계의 loss. 단계별 입력 난도로 변동하며 답변 정확도가 아닙니다."><line x1="36" x2="680" y1="175" y2="175" stroke="#cbd5cf"/><line x1="36" x2="36" y1="15" y2="175" stroke="#cbd5cf"/><polyline points={lora.events.map(e=>(36+(e.step-1)/Math.max(1,lora.events.length-1)*644)+","+(175-e.loss/Math.max(...lora.events.map(v=>v.loss))*150)).join(" ")} fill="none" stroke="#2d7e64" strokeWidth="2"/><text x="36" y="198" fontSize="11" fill="#64756c">step 1</text><text x="628" y="198" fontSize="11" fill="#64756c">step 152</text><text x="2" y="20" fontSize="10" fill="#64756c">{Math.max(...lora.events.map(v=>v.loss)).toFixed(1)}</text><text x="16" y="177" fontSize="10" fill="#64756c">0</text></svg><p className="text-xs text-slate-500">{lora.startedAt} 시작 · 샘플별 실제 loss, 평활화 없음. 답변 정확도는 별도 미측정.</p><a href="https://github.com/yhkwon2004/FACTLINE/blob/main/ai/training/lora-run.json" target="_blank" rel="noreferrer" className="mt-3 inline-block text-sm font-semibold text-emerald-800">원본 학습 로그 ↗</a></Card>
 <Card>
  <h2 id="structure-order">관계도 배치 학습</h2>
  <p className="muted mt-2">합성 관계도 {orderRun.sourceTrainGraphs}개로 학습 · 별도 {orderRun.testGraphs}개로 평가</p>
  <p className="mt-4 text-sm leading-7">같은 단에 놓인 인물의 순서를 기기에서 예측합니다. 카드 중심을 직선으로 이은 평가에서 교차는 관계도당 평균 {orderRun.means.inputOrder.crossings.toFixed(2)}회에서 {orderRun.means.guardedPrediction.crossings.toFixed(2)}회로 줄었습니다.</p>
  <details className="mt-4"><summary>평가 조건</summary><p className="mt-2 text-sm leading-7">처음 들어온 순서와 모델이 제안한 순서를 비교했습니다. 이 수치는 그룹 테두리와 최종 화살표를 그리기 전의 기하 측정값입니다.</p>
   <p className="mt-3 flex gap-4 text-sm text-blue-700"><a href="https://github.com/yhkwon2004/FACTLINE/blob/main/ai/train_structure_order.py">학습 코드</a><a href="https://github.com/yhkwon2004/FACTLINE/blob/main/ai/training/structure-order-run.json">평가 기록</a></p>
  </details>
 </Card>
 <Card><h2>모델별 학습 범위</h2><div className="overflow-x-auto mt-4"><table className="model-table"><thead><tr><th>구성</th><th>실제 수행</th><th>검증 범위</th></tr></thead><tbody><tr><th>관계 유형</th><td>E5 고정 + Ridge · {m.training}문장</td><td>{m.testing}문장 · {(m.accuracy*100).toFixed(2)}%</td></tr><tr><th>사건 유형</th><td>E5 고정 + Ridge · {original.trainingExamples}문장</td><td>{original.heldOutExamples}문장 · {(original.accuracy*100).toFixed(2)}%</td></tr><tr><th>구조화 LLM</th><td>Qwen3-0.6B LoRA · {original.llm.steps}회 최적화</td><td>평균 학습 loss {original.llm.finalMeanTrainingLoss.toFixed(4)} · 답변 정확도 아님</td></tr><tr><th>녹음·문자</th><td>기기 Whisper tiny·small / Tesseract</td><td>자체 추가 학습 없음</td></tr><tr><th>법령·판례</th><td>공식 원문 검색 인덱스</td><td>가중치 학습과 구분</td></tr></tbody></table></div></Card>
 <Card><h2>재현 가능한 자료</h2><div className="mt-4 flex flex-wrap gap-3 text-sm font-semibold text-emerald-800"><a href="https://github.com/yhkwon2004/FACTLINE/blob/main/ai/data/relation-supervision.json" target="_blank" rel="noreferrer">전체 합성 학습 데이터 ↗</a><a href="https://github.com/yhkwon2004/FACTLINE/blob/main/ai/training/latest-run.json" target="_blank" rel="noreferrer">원본 실행 로그 ↗</a><a href="https://github.com/yhkwon2004/FACTLINE/blob/main/ai/train_relations.py" target="_blank" rel="noreferrer">학습 코드 ↗</a></div><details className="mt-5 text-xs"><summary>자료 무결성 SHA-256</summary><p className="mt-3 break-all font-mono">Dataset: {run.datasetSha256}</p><p className="mt-2 break-all font-mono">Model: {run.modelSha256}</p></details></Card></div>;}
