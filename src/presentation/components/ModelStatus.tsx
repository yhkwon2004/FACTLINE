"use client";
import { useEffect, useState } from "react";
import { ArrowUpRight, Cpu, MonitorSmartphone, RefreshCw, Sparkles } from "lucide-react";
import sources from "../../../ai/data/sources.json";
import { engineStatus, type EngineStatus } from "../../infrastructure/ai/private-analysis";
import { TrainingReport } from "./TrainingReport";
import { Button, Card } from "./UI";

export function ModelStatus() {
  const [status, setStatus] = useState<EngineStatus | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  async function load(refresh = false) {
    setBusy(true);
    setError("");
    try {
      setStatus(await engineStatus(refresh));
    } catch (e) {
      setError(e instanceof Error ? e.message : "상태 확인 실패");
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void load();
  }, []);
  const claude = status?.engines.claude;
  const worker = status?.engines.worker;
  return (
    <div className="space-y-5">
      <div className="page-heading">
        <div>
          <h1>내 AI</h1>
          <p>어떤 엔진이 무엇을 처리하고, 자료가 어디까지 가는지 확인하세요.</p>
        </div>
        <Button variant="outline" disabled={busy} onClick={() => void load(true)}>
          <RefreshCw size={15} />
          새로고침
        </Button>
      </div>
      {error ? (
        <p role="alert" className="notice error">
          {error}
        </p>
      ) : null}
      <Card>
        <h2>지금 사용할 수 있는 엔진</h2>
        <table className="model-table mt-5">
          <tbody>
            <tr>
              <th scope="row">
                <Cpu size={16} className="mr-2 inline" aria-hidden="true" />
                내장 엔진
              </th>
              <td>
                항상 사용 가능 · 이 기기에서 실행
                <br />
                <span className="muted">
                  관계·시점 분석, 타임라인 후보, 질문 답변, 법률 근거 검색, 상담 준비 요약. 자료를 전송하지 않습니다.
                </span>
              </td>
            </tr>
            <tr>
              <th scope="row">
                <Sparkles size={16} className="mr-2 inline" aria-hidden="true" />
                확장 AI · Claude
              </th>
              <td>
                {!status ? "확인 중…" : claude?.available ? `연결됨 · ${claude.model}` : claude?.configured ? "일시적으로 사용할 수 없음" : "설정되지 않음"}
                <br />
                <span className="muted">
                  사용자가 가릴 표현을 확인하고 승인한 익명 본문만 Anthropic API로 보내 답변 문장을 만듭니다. 받은 답은
                  내장 엔진이 원문과 대조합니다.
                </span>
              </td>
            </tr>
            <tr>
              <th scope="row">
                <MonitorSmartphone size={16} className="mr-2 inline" aria-hidden="true" />
                연결 PC 분석기
              </th>
              <td>
                {!status ? "확인 중…" : worker?.available ? "연결됨" : "연결되지 않음"}
                <br />
                <span className="muted">
                  선택 사항입니다. Kiwi · 다국어 E5 · Qwen3 LoRA를 실행하는 PC가 켜져 있을 때 답변 작성에 쓸 수 있습니다.
                </span>
              </td>
            </tr>
            <tr>
              <th scope="row">녹음·사진 읽기</th>
              <td>기기 내 Whisper tiny 또는 small · Tesseract 한국어·영어</td>
            </tr>
          </tbody>
        </table>
        <p className="notice">
          확장 AI나 PC 분석기가 응답하지 않으면 같은 요청을 내장 엔진이 처리합니다. 어느 엔진도 사실의 진위나 법적
          책임을 판정하지 않습니다.
        </p>
      </Card>
      <TrainingReport />
      <Card>
        <h2>수집한 공식 원문</h2>
        <p className="muted mt-2">법령의 시행일과 사건 당시 법령은 원문에서 확인해 주세요.</p>
        {sources.map((s) => (
          <a href={s.url} target="_blank" rel="noreferrer" key={s.id} className="source-link">
            {s.title}
            <ArrowUpRight size={13} className="inline ml-2" />
            <span>
              {s.category} · {s.characters.toLocaleString()}자 · 수집 {new Date(s.retrievedAt).toLocaleDateString("ko-KR")}
            </span>
          </a>
        ))}
      </Card>
      <Card>
        <h2>학습과 개인정보</h2>
        <p className="muted mt-3 leading-7">
          학습에 사용한 상담 예시는 직접 작성한 합성 데이터입니다. 실제 상담기록을 수집하거나 사용자의 자료로
          재학습하지 않습니다. 음성·사진 읽기와 기본 분석은 사용자 기기에서 실행하고, 확장 AI를 직접 선택한 경우에만
          확인한 익명 본문을 전송합니다.
        </p>
      </Card>
    </div>
  );
}
