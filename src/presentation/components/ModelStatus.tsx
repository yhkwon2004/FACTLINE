"use client";
import { useEffect, useState } from "react";
import { ArrowUpRight, Cpu, MonitorSmartphone, RefreshCw } from "lucide-react";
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
                자체 AI · 이음 엔진
              </th>
              <td>
                항상 사용 가능 · 이 기기에서 실행
                <br />
                <span className="muted">
                  관계·시점 분석, 대화와 증거 기록, 답변 문장 생성, 법률 근거 검색, 상담 준비 요약. 직접 구현하고 학습한
                  모델이며 자료를 전송하지 않습니다.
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
                  선택 사항입니다. 운영자가 자기 PC에서 Kiwi · 다국어 E5 · Qwen3 LoRA를 실행할 때, 사용자가 승인한 익명
                  본문에 한해 답변 작성에 쓸 수 있습니다. 받은 답은 자체 AI가 원문과 대조합니다.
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
          외부 AI 서비스(API)는 사용하지 않습니다. PC 분석기가 없거나 응답하지 않아도 모든 기능이 자체 AI로
          동작합니다. 어느 엔진도 사실의 진위나 법적 책임을 판정하지 않습니다.
        </p>
      </Card>
      <TrainingReport allowServer />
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
          재학습하지 않습니다. 음성·사진 읽기와 분석, 대화는 사용자 기기에서 실행합니다. 연결 PC 분석기를 직접 선택한
          경우에만 확인한 익명 본문을 그 PC로 전송합니다.
        </p>
      </Card>
    </div>
  );
}
