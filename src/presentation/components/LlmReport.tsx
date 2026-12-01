import corpus from "../../../ai/training/llm-corpus.json";
import evaluation from "../../../ai/training/llm-eval.json";
import router from "../../../ai/training/llm-router.json";
import run from "../../../ai/training/llm-run.json";
import check from "../../../ai/training/llm-trainer-check.json";
import { Card } from "./UI";

const percent = (value: number) => (value * 100).toFixed(1) + "%";
const kinds: Record<string, string> = { know: "지식 질문", chat: "인사·잡담", feel: "감정", outside: "범위 밖 요청", contains: "계산·이름", name: "이름 모름", more: "더 물어보기", say: "기록 밖 진술" };
const source = "https://github.com/yhkwon2004/FACTLINE/blob/main/";

/** What the conversation model is, how it was trained and how it scored, read from the run records. */
export function LlmReport() {
  const { test, valid } = evaluation;
  const unseen = valid.messagesNeverInTraining;
  const minutes = Math.round((run.finished?.seconds ?? 0) / 60);
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold tracking-widest text-blue-700">CONVERSATION MODEL</p>
          <h2 className="mt-2" id="llm">이음 대화 모델 · 처음부터 직접 학습</h2>
        </div>
        <span className="rounded-full bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-800">공개 모델·외부 API 없음 · 기기와 서버에서 실행</span>
      </div>
      <p className="mt-4 text-sm leading-7">
        질문과 인사, 감정에 답하는 언어 모델입니다. 디코더 전용 트랜스포머 {run.config.layers}층 · 폭 {run.config.width} · 파라미터 {run.parameters.toLocaleString()}개이고,
        이 저장소에서 쓴 지식 문장 {corpus.knowledge.sentences}개와 대화 문형으로 만든 대화 {corpus.train.conversations.toLocaleString()}건만으로 학습했습니다.
        증거·절차에 대한 답은 사람이 쓴 문장을 그대로 인용하고, 그 밖의 말은 정해진 낱말 안에서 한 토큰씩 씁니다.
      </p>
      <div className="mt-6 grid gap-3 md:grid-cols-3">
        <div className="rounded-2xl bg-stone-50 p-4">
          <p className="text-xs text-slate-500">고정 평가 · 손으로 쓴 {test.items}문항</p>
          <p className="mt-2 text-2xl font-bold tracking-tight text-blue-950">{percent(test.accuracy)}</p>
          <p className="mt-2 text-xs leading-6 text-slate-600">
            {Object.entries(test.byKind).map(([kind, total]) => `${kinds[kind] ?? kind} ${total.right}/${total.items}`).join(" · ")}
            <br />
            95% 구간 {percent(test.interval95[0])}–{percent(test.interval95[1])} · 합계만 확인 · 첫 채점 {percent(evaluation.testFirstScoring.accuracy)}
          </p>
        </div>
        <div className="rounded-2xl bg-stone-50 p-4">
          <p className="text-xs text-slate-500">학습에 없는 메시지 · 생성 대화 {unseen.items.toLocaleString()}건</p>
          <p className="mt-2 text-2xl font-bold tracking-tight text-blue-950">{percent(unseen.accuracy)}</p>
          <p className="mt-2 text-xs leading-6 text-slate-600">
            답 토큰 손실 {run.heldOut.replyLoss.toFixed(3)} (혼란도 {run.heldOut.replyPerplexity.toFixed(2)})
            <br />
            분류기: 주제 {percent(router.heldOut.topicFirst)} · 대화 종류 {percent(router.heldOut.kindRight)}
          </p>
        </div>
        <div className="rounded-2xl bg-stone-50 p-4">
          <p className="text-xs text-slate-500">크기와 속도</p>
          <p className="mt-2 text-2xl font-bold tracking-tight text-blue-950">{(run.shipped.bytes / 1e6).toFixed(1)}MB</p>
          <p className="mt-2 text-xs leading-6 text-slate-600">
            8비트 양자화 (손실 증가 {run.quantisation.lossIncrease.toFixed(4)})
            <br />
            응답 시간 중앙값 {test.milliseconds.median}ms · CPU 4코어에서 {minutes}분 학습
          </p>
        </div>
      </div>
      <p className="notice mt-4">
        무엇이든 답하는 범용 AI가 아닙니다. 학습한 범위(상황별 안내, 개념, 증거 보관, 앱 사용, 날짜·금액 계산, 일상적인 말) 밖의 질문에는 모른다고 답하도록 학습했습니다.
        평가 문항은 학습 자료와 같은 사람이 썼고 실제 사용자의 말이 아닙니다. 안내는 일반적인 정보이며 법률 자문이 아닙니다.
      </p>
      <details className="mt-4">
        <summary>어떻게 만들었나요</summary>
        <p className="mt-3 text-sm leading-7">
          토크나이저(BPE, 어휘 {corpus.tokenizer.vocabulary.toLocaleString()})와 모델, 학습기를 모두 직접 작성했습니다. 학습기는 표준 라이브러리만 쓰는 C이고,
          기울기 검사를 마친 TypeScript 구현과 같은 가중치·같은 문장에서 기울기가 일치하는지 비교했습니다(차이 최대 {Math.max(...check.gradient.sequences.map((entry) => entry.largestDifference)).toExponential(0)}).
          질문 문형과 주제의 일부는 생성 전에 빼 두어 검증에만 썼고, 측정이 끝난 뒤 빼 둔 문형까지 포함해 짧게 마무리 학습한 가중치를 배포합니다.
        </p>
        <p className="mt-3 text-sm leading-7">
          메시지가 오면 분류기가 지식 질문인지, 어떤 대화인지 읽습니다. 지식 질문이면 문단을 제안하고, 모델은 그 문단의 문장을 글자 그대로 말하는 것만 허용하는
          문법으로 답합니다. 그 밖의 말에는 학습용 답에 쓰인 낱말과 대화에서 복사한 낱말만으로 세 번 답을 쓰고, 검사를 통과한 것 가운데 가장 그럴듯한 것을 고릅니다.
          고정 평가에서 인용하면 안 되는 {test.quotedWhenItShouldNot.items}문항 중 문단을 인용한 것은 {test.quotedWhenItShouldNot.quoted}개, 정해 둔 문장으로 대체된 답은 {test.stockLineUsed.count}개였습니다.
        </p>
        <p className="mt-3 flex flex-wrap gap-4 text-sm text-blue-700">
          <a href={source + "docs/llm.md"}>구조·학습·평가와 한계</a>
          <a href={source + "ai/llm/train.c"}>학습기</a>
          <a href={source + "src/domain/ai/llm/knowledge.ts"}>지식 문장</a>
          <a href={source + "ai/training/llm-run.json"}>손실 곡선</a>
          <a href={source + "ai/data/llm-eval.json"}>평가 문항</a>
        </p>
      </details>
    </Card>
  );
}
