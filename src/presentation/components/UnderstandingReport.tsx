import run from "../../../ai/training/understanding-run.json";
import { Card } from "./UI";
import { UnderstandingSwitch } from "./UnderstandingSwitch";

type Tally = { examples: number; correct: number; accuracy: number };
type Scores = { builtInBefore: Tally; builtIn: Tally; headOnly: Tally; combined: Tally };
const titles: Record<string, string> = { relation: "관계 유형", event: "사건 유형", intent: "발화 의도", reply: "짧은 답 이해" };
const percent = (tally: Tally) => (tally.accuracy * 100).toFixed(1) + "%";

/** Measured results of the precise understanding model, read from its training run, with the switch that turns it on. */
export function UnderstandingReport() {
  const megabytes = Math.round(run.encoder.bytes / 1_000_000);
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold tracking-widest text-blue-700">PRECISE UNDERSTANDING</p>
          <h2 className="mt-2" id="understanding">정밀 이해 모델 · 오픈소스 인코더 + 자체 분류 헤드</h2>
        </div>
        <span className="rounded-full bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-800">선택 사항 · {megabytes}MB · 기기 실행</span>
      </div>
      <p className="mt-4 text-sm leading-7">
        문장의 뜻을 숫자 벡터로 바꾸는 공개 모델({run.encoder.source}, {run.encoder.licence} 라이선스)을 브라우저에서 실행하고,
        그 벡터를 읽는 분류 헤드는 이 저장소에서 학습했습니다. 내장 엔진의 분류기와 점수를 합쳐서 판단합니다. 모델 파일은 처음 켤 때
        한 번 내려받고, 적은 문장은 기기 밖으로 나가지 않습니다. 켜지 않으면 내장 엔진만으로 동작합니다.
      </p>
      <div className="mt-4"><UnderstandingSwitch /></div>
      <div className="mt-6 grid gap-3 md:grid-cols-2">
        {Object.entries(run.tasks as unknown as Record<string, { labels: string[]; trainingSentences: number; mixing: { alpha: number }; dev: Scores; test?: Scores }>).map(([name, task]) => {
          const scored = task.test ?? task.dev;
          return (
            <div key={name} className="rounded-2xl bg-stone-50 p-4">
              <p className="text-xs text-slate-500">{titles[name] ?? name} · {task.labels.length}종</p>
              <p className="mt-2 text-2xl font-bold tracking-tight text-blue-950">
                {percent(scored.combined)}
                <span className="ml-2 text-sm font-normal text-slate-600">{task.test ? "평가 전용" : "설정용(dev)"} {scored.combined.examples}문장 · 결합</span>
              </p>
              <p className="mt-2 text-xs leading-6 text-slate-600">
                같은 문장에서 내장 엔진만: 이전 {percent(scored.builtInBefore)} → 학습 문장을 넓힌 뒤 {percent(scored.builtIn)}
                <br />
                헤드만 {percent(scored.headOnly)} · 결합 비율 {task.mixing.alpha} · 헤드 학습 {task.trainingSentences.toLocaleString()}문장
                {task.test && <><br />설정용(dev) {task.dev.combined.examples}문장에서는 결합 {percent(task.dev.combined)}</>}
              </p>
            </div>
          );
        })}
      </div>
      <p className="mt-4 text-xs leading-6 text-slate-600">{run.limitation}</p>
    </Card>
  );
}
