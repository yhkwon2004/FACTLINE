import engineRun from "../../../ai/training/engine-run.json";
import corroborationRun from "../../../ai/training/corroboration-run.json";
import generatorRun from "../../../ai/training/generator-run.json";
import { Card } from "./UI";

const titles: Record<string, string> = { relation: "관계 유형", event: "사건 유형", intent: "발화 의도", reply: "짧은 답 이해" };
/** What the same two evaluations scored before the wider training sentences were added. */
const before: Record<string, string> = {
  relation: "학습 문장을 넓히기 전(1,014문장): 분리 평가 100%, 대화 말투 98.0%",
  event: "학습 문장을 넓히기 전(504문장): 분리 평가 83.3%, 대화 말투 88.9%",
  intent: "학습 문장을 넓히기 전(192문장): 분리 평가 16개 중 15개, 대화 말투 96.9%",
  reply: "학습 문장을 넓히기 전(196문장): 분리 평가 92.9%. ‘네’, ‘지금은 없어요’ 같은 답을 읽고, 확신할 때만 답으로 받아들입니다.",
};
const percent = (value: number | null | undefined) => (value === null || value === undefined ? "—" : (value * 100).toFixed(1) + "%");

/** Measured results of the in-house engine's classifiers, read from the training run. */
export function EngineReport() {
  // Wordings added since the settings were last compared are learned with the basic one, and there is no comparison to show.
  const selection = generatorRun.selection as { selected: { validation: number }; compared: Array<{ name: string; bestValidation: number; bestEpoch: number; finalValidation: number }> } | null;
  const baseline = selection?.compared.find((setting) => setting.name === "base");
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold tracking-widest text-blue-700">BUILT-IN ENGINE</p>
          <h2 className="mt-2" id="engine">이음 엔진 v2 · 자체 개발</h2>
        </div>
        <span className="rounded-full bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-800">사전학습 가중치 없음 · 기기 실행</span>
      </div>
      <p className="mt-4 text-sm leading-7">
        문장 분리, 조사 분석, 인물·관계·시점 추출, 분류기 학습과 추론, BM25 검색, TextRank 요약, 근거 대조,
        기록 대화 관리, 자료 대조, 답 문장을 쓰는 언어 모델을 TypeScript로 직접 구현했습니다. 외부 AI 서비스를 쓰지 않고
        브라우저에서 실행되므로 자료를 기기 밖으로 보내지 않습니다.
      </p>
      <div className="mt-6 grid gap-3 md:grid-cols-2">
        {engineRun.runs.map((run) => {
          const chat = run.conversational.examples ? run.conversational : null;
          const decision = "decision" in run ? run.decision : null;
          return (
            <div key={run.name} className="rounded-2xl bg-stone-50 p-4">
              <p className="text-xs text-slate-500">{titles[run.name] ?? run.name} · {run.labels.length}종</p>
              <p className="mt-2 text-2xl font-bold tracking-tight text-blue-950">
                {percent(chat ? chat.accuracy : run.accuracy)}
                <span className="ml-2 text-sm font-normal text-slate-600">
                  {chat ? `대화 말투 평가 ${chat.examples}문장` : `분리 평가 ${run.heldOutExamples}문장`}
                </span>
              </p>
              <p className="mt-2 text-xs leading-6 text-slate-600">
                {chat && <>분리 평가(기존 표현군) {percent(run.accuracy)} · {run.heldOutExamples}문장<br /></>}
                학습 {run.trainingExamples.toLocaleString()}문장{run.trainingExamplesWithVariants > run.trainingExamples ? ` (말투 변형 포함 ${run.trainingExamplesWithVariants.toLocaleString()})` : ""} ·
                그룹 교차검증 {percent(run.crossValidation.accuracy)} ±{(run.crossValidation.deviation * 100).toFixed(1)}
                <br />
                확률 보정 온도 {run.calibration.temperature} (보정 오차 {run.calibration.errorBefore.toFixed(3)} → {run.calibration.errorAfter.toFixed(3)}) ·
                가중치 {(run.bytes / 1024).toFixed(1)}KB
                {decision && <><br />확신 기준 {decision.threshold} 이상일 때: 분리 평가에서 맞은 비율 {percent(decision.heldOut.precision)}, 읽어 낸 비율 {percent(decision.heldOut.coverage)}, 잘못 ‘네’로 읽은 답 {decision.heldOut.wrongAffirm}개</>}
                <br />
                {before[run.name]}
              </p>
            </div>
          );
        })}
      </div>
      <div className="mt-3 rounded-2xl bg-stone-50 p-4" id="corroboration">
        <p className="text-xs text-slate-500">진술과 자료 대조 · 규칙 기반</p>
        <p className="mt-2 text-2xl font-bold tracking-tight text-blue-950">
          {corroborationRun.test.offer.offered}개 제안 중 {Math.round(corroborationRun.test.offer.precision * corroborationRun.test.offer.offered)}개 적절
          <span className="ml-2 text-sm font-normal text-slate-600">고정 평가 {corroborationRun.test.cases}사례</span>
        </p>
        <p className="mt-2 text-xs leading-6 text-slate-600">
          연결해야 할 자료 {corroborationRun.test.offer.shouldOffer}개 중 {Math.round(corroborationRun.test.offer.recall * corroborationRun.test.offer.shouldOffer)}개를 찾았고,
          금액·날짜 차이나 부인 {corroborationRun.test.difference.shouldFlag}건을 모두 표시했습니다. 규칙을 고칠 때 본 {corroborationRun.dev.cases}사례에서는 {percent(corroborationRun.dev.accuracy)}.
          놓친 자료는 기록 카드나 타임라인에서 직접 연결할 수 있습니다. 합성 사례이며 실제 자료에서의 정확도가 아닙니다.
        </p>
      </div>
      <div className="mt-6 rounded-2xl bg-stone-50 p-4" id="generator">
        <p className="text-xs text-slate-500">대화 도우미의 언어 모델 · 직접 구현한 트랜스포머</p>
        <p className="mt-2 text-2xl font-bold tracking-tight text-blue-950">
          {selection ? <>검증 손실 {baseline ? baseline.bestValidation.toFixed(2) + " → " : ""}{selection.selected.validation.toFixed(2)}
            <span className="ml-2 text-sm font-normal text-slate-600">nats/글자 · 학습에서 빼 둔 문장 기준 · 설정 {selection.compared.length}가지 비교</span></>
            : <>학습 손실 {generatorRun.trainingCrossEntropy.toFixed(2)}<span className="ml-2 text-sm font-normal text-slate-600">nats/글자 · 배운 문장 기준</span></>}
        </p>
        <p className="mt-2 text-xs leading-6 text-slate-600">
          {generatorRun.config.layers}층 · {generatorRun.config.heads}헤드 · 폭 {generatorRun.config.width} · 파라미터 {generatorRun.parameters.toLocaleString()}개 ·
          가중치 {(generatorRun.weights.bytes / 1000).toFixed(0)}kB
          <br />
          안내 문장 {generatorRun.corpus.sentences}개 · 대화 행위 {generatorRun.corpus.acts}종으로 처음부터 학습 (사전학습 가중치 없음) ·
          AdamW 감쇠 {generatorRun.optimizer.weightDecay} · 라벨 스무딩 {generatorRun.optimizer.labelSmoothing} · 드롭아웃 {generatorRun.optimizer.dropout}
          <br />
          {baseline && <>정규화 없는 기준 설정은 {baseline.bestEpoch}회째가 가장 낮았고 끝까지 학습하면 {baseline.finalValidation.toFixed(2)}까지 다시 올랐습니다. </>}
          고른 설정으로 전체 문장을 {generatorRun.optimizer.epochs}회 학습 · {Math.round(generatorRun.seconds)}초
          <br />
          배포 가중치 표본 {generatorRun.evaluation.trials.toLocaleString()}개 중 {generatorRun.evaluation.valid.toLocaleString()}개 검증 통과 ·
          서로 다른 문장 {generatorRun.evaluation.distinct}개 · 말뭉치에 없는 문장 {generatorRun.evaluation.novel}개
        </p>
        <p className="notice mt-3">{generatorRun.limitation}</p>
        <p className="mt-3 flex flex-wrap gap-4 text-sm text-blue-700">
          <a href="https://github.com/yhkwon2004/FACTLINE/blob/main/src/domain/ai/nn/transformer.ts">트랜스포머 구현</a>
          <a href="https://github.com/yhkwon2004/FACTLINE/blob/main/scripts/train-generator.ts">학습 코드</a>
          <a href="https://github.com/yhkwon2004/FACTLINE/blob/main/ai/training/generator-search.json">설정 비교</a>
          <a href="https://github.com/yhkwon2004/FACTLINE/blob/main/ai/training/generator-run.json">손실 곡선·표본</a>
        </p>
      </div>
      <details className="mt-4">
        <summary>학습 방법과 한계</summary>
        <p className="mt-3 text-sm leading-7">
          인물·날짜·숫자를 가린 문장에서 해시한 글자 3-gram, 단어, 문법 역할 순서, 그리고 사람이 작성한 개념
          사전의 개념·상위 개념을 특징으로 씁니다. 분류기는 직접 구현한 소프트맥스 회귀이며 예시 단위 AdaGrad와
          L2 규제로 학습하고, 학습 후반의 가중치를 평균해 씁니다. 규제 세기와 반복 횟수, 말투 변형 사용 여부는 학습 문장만으로
          그룹 교차검증(같은 표현의 변형은 같은 묶음)을 해서 고르고, 교차검증의 예측으로 확률 보정 온도를 맞춥니다. 평가 문장은
          고르는 데 쓰지 않았습니다. 여기의 두 평가는 학습할 때마다 채점해 온 문장이고, 한 번만 채점한 평가는 아래 정밀 이해 모델의
          표에 있습니다. 시드 {engineRun.runs[0].optimizer.seed}, 특징 차원 {engineRun.runs[0].optimizer.dimension.toLocaleString()}로
          같은 데이터에서 같은 가중치가 나옵니다.
        </p>
        <p className="notice mt-3">{engineRun.limitation}</p>
        <p className="mt-3 flex flex-wrap gap-4 text-sm text-blue-700">
          <a href="https://github.com/yhkwon2004/FACTLINE/blob/main/scripts/train-engine.ts">학습 코드</a>
          <a href="https://github.com/yhkwon2004/FACTLINE/blob/main/ai/training/engine-run.json">실행 기록·혼동행렬</a>
          <a href="https://github.com/yhkwon2004/FACTLINE/tree/main/src/domain/ai">엔진 소스</a>
        </p>
      </details>
    </Card>
  );
}
