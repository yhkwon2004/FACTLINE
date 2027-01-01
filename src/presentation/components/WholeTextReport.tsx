import run from "../../../ai/training/whole-text-run.json";
import { Card } from "./UI";
import { WholeTextSwitch } from "./UnderstandingSwitch";

type Harms = { wrongTexts: number; shown: number; right: number; wanted: number; found: number };
const share = (part: number, whole: number) => `${((100 * part) / whole).toFixed(1)}%`;

/** Measured results of the model that reads whole texts, read from its training run, with the switch that turns it on. */
export function WholeTextReport() {
  const { encoder, data, harms, names } = run, rows: Array<[string, (h: Harms) => string, boolean]> = [
    ["엉뚱한 사람이 나온 글", (h) => `${share(h.wrongTexts, harms.texts)} (${h.wrongTexts}/${harms.texts})`, false],
    ["보인 해 가운데 맞은 것", (h) => `${share(h.right, h.shown)} (${h.right}/${h.shown})`, true],
    ["표시된 해 가운데 찾은 것", (h) => `${share(h.found, h.wanted)} (${h.found}/${h.wanted})`, true],
  ];
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold tracking-widest text-blue-700">WHOLE-TEXT READING</p>
          <h2 className="mt-2" id="whole-text">이야기 읽기 모델 · 한국어 인코더를 더 가르친 것</h2>
        </div>
        <span className="rounded-full bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-800">선택 사항 · {Math.round(encoder.bytes / 1_000_000)}MB · 기기 실행</span>
      </div>
      <p className="mt-4 text-sm leading-7">
        “그 뒤로도 가방을 던졌어요”처럼 누가 했는지 적지 않은 문장은 앞뒤 이야기를 함께 읽어야 누구 일인지 알 수 있습니다. 공개 한국어 인코더({encoder.source}, {encoder.licence})를
        이 저장소의 합성 진술 {data.texts.toLocaleString()}글로 더 가르쳐, 문장마다 누가 누구에게 한 일인지와 처음 보는 이름이 어디 있는지 말하게 했습니다. 내장 엔진의 읽기와 합쳐
        판단하며, 켜지 않으면 내장 엔진만으로 동작합니다. 파일은 한 번 내려받고, 읽은 글은 기기 밖으로 나가지 않습니다.
      </p>
      <div className="mt-4"><WholeTextSwitch /></div>
      <div className="mt-6 overflow-x-auto">
        <table className="w-full min-w-[420px] text-sm">
          <caption className="pb-2 text-left text-xs text-slate-600">읽거나 배우지 않고 떼어 둔 글 {harms.texts}개에서 누가 해를 입혔는지 읽은 결과</caption>
          <thead><tr className="border-b border-stone-200 text-left text-xs text-slate-500"><th className="py-2 font-medium">재는 것</th><th className="py-2 font-medium">내장 엔진만</th><th className="py-2 font-medium">이야기 읽기 모델과 함께</th></tr></thead>
          <tbody>{rows.map(([title, value]) => <tr key={title} className="border-b border-stone-100"><th scope="row" className="py-2 pr-3 text-left font-normal">{title}</th><td className="py-2 pr-3">{value(harms.without)}</td><td className="py-2 font-semibold text-blue-950">{value(harms.with)}</td></tr>)}</tbody>
        </table>
      </div>
      <p className="mt-4 text-xs leading-6 text-slate-600">
        이름: 목록에 없는 이름을 성이나 호칭 없이 쓴 문장에서 읽은 이름이 {names.dev.without}/{names.dev.of} → {names.dev.with}/{names.dev.of}, 잘못 읽은 것은 {names.dev.wrongWithout} → {names.dev.wrongWith}개입니다(고치면서 읽은 문장).
        공개 말뭉치 KLUE의 사람 이름 {names.klue.of.toLocaleString()}곳에서는 찾은 비율이 {share(names.klue.without, names.klue.of)} → {share(names.klue.with, names.klue.of)}, 읽은 것 가운데 사람인 비율이 {names.klue.precisionWithout}% → {names.klue.precisionWith}%입니다.
        이 말뭉치로는 가르치지 않았습니다. {run.limitation}
      </p>
    </Card>
  );
}
