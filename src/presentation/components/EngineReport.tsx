import engineRun from "../../../ai/training/engine-run.json";
import generatorRun from "../../../ai/training/generator-run.json";
import { Card } from "./UI";

const titles: Record<string, string> = { relation: "관계 유형", event: "사건 유형", intent: "발화 의도" };
const earlier: Record<string, string> = {
  relation: "같은 평가 문장에서 E5 + Ridge는 88.54%",
  event: "같은 평가 문장에서 E5 + Ridge는 70.83%",
  intent: "같은 평가 문장에서 E5 중심 벡터는 16개 중 16개",
};

/** Measured results of the in-house engine's classifiers, read from the training run. */
export function EngineReport() {
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold tracking-widest text-blue-700">BUILT-IN ENGINE</p>
          <h2 className="mt-2" id="engine">이음 엔진 v1 · 자체 개발</h2>
        </div>
        <span className="rounded-full bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-800">사전학습 가중치 없음 · 기기 실행</span>
      </div>
      <p className="mt-4 text-sm leading-7">
        문장 분리, 조사 분석, 인물·관계·시점 추출, 분류기 학습과 추론, BM25 검색, TextRank 요약, 근거 대조,
        기록 대화 관리, 자료 대조, 답 문장을 쓰는 언어 모델을 TypeScript로 직접 구현했습니다. 외부 AI 서비스를 쓰지 않고
        브라우저에서 실행되므로 자료를 기기 밖으로 보내지 않습니다.
      </p>
      <div className="mt-6 grid gap-3 md:grid-cols-3">
        {engineRun.runs.map((run) => (
          <div key={run.name} className="rounded-2xl bg-stone-50 p-4">
            <p className="text-xs text-slate-500">{titles[run.name] ?? run.name} · {run.labels.length}종</p>
            <p className="mt-2 text-2xl font-bold tracking-tight text-blue-950">
              {run.accuracy === null ? "—" : (run.accuracy * 100).toFixed(2) + "%"}
            </p>
            <p className="mt-2 text-xs leading-6 text-slate-600">
              학습 {run.trainingExamples.toLocaleString()} · 분리 평가 {run.heldOutExamples.toLocaleString()}문장
              <br />
              가중치 {run.activeFeatures.toLocaleString()}행 · {(run.bytes / 1024).toFixed(1)}KB · 학습 {run.seconds}초
              <br />
              {earlier[run.name]}
            </p>
          </div>
        ))}
      </div>
      <div className="mt-6 rounded-2xl bg-stone-50 p-4" id="generator">
        <p className="text-xs text-slate-500">대화 도우미의 언어 모델 · 직접 구현한 트랜스포머</p>
        <p className="mt-2 text-2xl font-bold tracking-tight text-blue-950">
          손실 {generatorRun.loss[0].loss.toFixed(2)} → {generatorRun.finalLoss.toFixed(2)}
          <span className="ml-2 text-sm font-normal text-slate-600">nats/토큰 · {generatorRun.optimizer.epochs}회 반복 · {Math.round(generatorRun.seconds)}초</span>
        </p>
        <p className="mt-2 text-xs leading-6 text-slate-600">
          {generatorRun.config.layers}층 · {generatorRun.config.heads}헤드 · 폭 {generatorRun.config.width} · 파라미터 {generatorRun.parameters.toLocaleString()}개 ·
          가중치 {(generatorRun.weights.bytes / 1024).toFixed(0)}KB
          <br />
          안내 문장 {generatorRun.corpus.sentences}개 · 대화 행위 {generatorRun.corpus.acts}종으로 처음부터 학습 (사전학습 가중치 없음)
          <br />
          배포 가중치 표본 {generatorRun.evaluation.trials.toLocaleString()}개 중 {generatorRun.evaluation.valid.toLocaleString()}개 검증 통과 ·
          서로 다른 문장 {generatorRun.evaluation.distinct}개 · 말뭉치에 없는 문장 {generatorRun.evaluation.novel}개
        </p>
        <p className="notice mt-3">{generatorRun.limitation}</p>
        <p className="mt-3 flex flex-wrap gap-4 text-sm text-blue-700">
          <a href="https://github.com/yhkwon2004/FACTLINE/blob/main/src/domain/ai/nn/transformer.ts">트랜스포머 구현</a>
          <a href="https://github.com/yhkwon2004/FACTLINE/blob/main/scripts/train-generator.ts">학습 코드</a>
          <a href="https://github.com/yhkwon2004/FACTLINE/blob/main/ai/training/generator-run.json">손실 곡선·표본</a>
        </p>
      </div>
      <details className="mt-4">
        <summary>학습 방법과 한계</summary>
        <p className="mt-3 text-sm leading-7">
          인물·날짜·숫자를 가린 문장에서 해시한 글자 3-gram, 단어, 문법 역할 순서, 그리고 사람이 작성한 개념
          사전의 개념·상위 개념을 특징으로 씁니다. 분류기는 직접 구현한 소프트맥스 회귀이며 예시 단위 AdaGrad와
          L2 규제로 학습합니다. 시드 {engineRun.runs[0].optimizer.seed}, 특징 차원 {engineRun.runs[0].optimizer.dimension.toLocaleString()}로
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
