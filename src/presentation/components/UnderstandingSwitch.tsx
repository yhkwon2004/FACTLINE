"use client";

import { useEffect, useSyncExternalStore } from "react";
import { BrainCircuit, Download, Power } from "lucide-react";
import {
  UNDERSTANDING_SIZE, disableUnderstanding, enableUnderstanding, onUnderstandingChange, resumeUnderstanding, understandingState,
  type UnderstandingState,
} from "../../infrastructure/ai/understanding-model";
import styles from "./UnderstandingSwitch.module.css";

const OFF: UnderstandingState = { status: "off", progress: 0 };

/** The state of the precise understanding model on this device; starts loading it if the user turned it on before. */
export function useUnderstanding() {
  const state = useSyncExternalStore(onUnderstandingChange, understandingState, () => OFF);
  useEffect(() => { resumeUnderstanding(); }, []);
  return state;
}

/**
 * Turns the precise understanding model on and off, and says what it costs: one
 * download, after which the model runs on this device like the rest of the engine.
 */
export function UnderstandingSwitch() {
  const state = useUnderstanding();
  const percent = Math.round(state.progress * 100);
  return (
    <div className={styles.box} data-status={state.status} role="group" aria-label="정밀 이해 모델">
      <BrainCircuit size={18} aria-hidden />
      {state.status === "ready" ? (
        <>
          <p><b>정밀 이해 모델 켜짐</b><small>문장의 뜻을 읽어 분류를 더 정확하게 해요. 이 기기에서만 실행돼요.</small></p>
          <button type="button" onClick={disableUnderstanding}><Power size={14} aria-hidden />끄기</button>
        </>
      ) : state.status === "loading" ? (
        <p role="status" aria-live="polite">
          <b>{percent > 0 ? `정밀 이해 모델 받는 중 ${percent}%` : "정밀 이해 모델 준비 중…"}</b>
          <span className={styles.bar} aria-hidden><i style={{ width: `${Math.max(4, percent)}%` }} /></span>
          <small>받는 동안에도 내장 엔진으로 계속 쓸 수 있어요.</small>
        </p>
      ) : (
        <>
          <p>
            <b>{state.status === "failed" ? "정밀 이해 모델을 켜지 못했어요" : "정밀 이해 모델"}</b>
            <small>{state.status === "failed" ? state.message : `오픈소스 문장 모델 ${UNDERSTANDING_SIZE}를 한 번 받아 이 기기에서 실행해요. 적은 문장은 밖으로 나가지 않아요.`}</small>
          </p>
          <button type="button" onClick={() => void enableUnderstanding()}><Download size={14} aria-hidden />{state.status === "failed" ? "다시 시도" : "켜기"}</button>
        </>
      )}
    </div>
  );
}
