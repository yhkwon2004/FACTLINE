"use client";

import { useEffect, useSyncExternalStore } from "react";
import { BookOpenText, BrainCircuit, Download, Power, type LucideIcon } from "lucide-react";
import type { DeviceModel, DeviceModelState } from "../../infrastructure/ai/device-model";
import { UNDERSTANDING_SIZE, understandingModel } from "../../infrastructure/ai/understanding-model";
import { WHOLE_TEXT_SIZE, wholeTextModel } from "../../infrastructure/ai/whole-text-model";
import styles from "./UnderstandingSwitch.module.css";

const OFF: DeviceModelState = { status: "off", progress: 0 };

/** The state of a model on this device; starts loading it if the user turned it on before. */
function useDeviceModel(model: DeviceModel) {
  const state = useSyncExternalStore(model.onChange, model.state, () => OFF);
  useEffect(() => { model.resume(); }, [model]);
  return state;
}
/** Which of the models the user turned on are ready, for the line that says what reads their words. */
export function useDeviceModels() {
  const whole = useDeviceModel(wholeTextModel).status === "ready", precise = useDeviceModel(understandingModel).status === "ready";
  return [whole && "이야기 읽기 모델", precise && "정밀 이해 모델"].filter((name): name is string => !!name);
}

/** Turns one model on and off, and says what it does and what it costs: one download, after which it runs on this device. */
function ModelSwitch({ model, name, icon: Icon, does, offer }: { model: DeviceModel; name: string; icon: LucideIcon; does: string; offer: string }) {
  const state = useDeviceModel(model), percent = Math.round(state.progress * 100);
  return (
    <div className={styles.box} data-status={state.status} role="group" aria-label={name}>
      <Icon size={18} aria-hidden />
      {state.status === "ready" ? (
        <>
          <p><b>{name} 켜짐</b><small>{does} 이 기기에서만 실행돼요.</small></p>
          <button type="button" onClick={model.disable} aria-label={`${name} 끄기`}><Power size={14} aria-hidden />끄기</button>
        </>
      ) : state.status === "loading" ? (
        <p role="status" aria-live="polite">
          <b>{percent > 0 ? `${name} 받는 중 ${percent}%` : `${name} 준비 중…`}</b>
          <span className={styles.bar} aria-hidden><i style={{ width: `${Math.max(4, percent)}%` }} /></span>
          <small>받는 동안에도 내장 엔진으로 계속 쓸 수 있어요.</small>
        </p>
      ) : (
        <>
          <p>
            <b>{state.status === "failed" ? `${name}을 켜지 못했어요` : name}</b>
            <small>{state.status === "failed" ? state.message : offer}</small>
          </p>
          <button type="button" onClick={() => void model.enable()} aria-label={`${name} ${state.status === "failed" ? "다시 시도" : "켜기"}`}><Download size={14} aria-hidden />{state.status === "failed" ? "다시 시도" : "켜기"}</button>
        </>
      )}
    </div>
  );
}

export const WholeTextSwitch = () => (
  <ModelSwitch model={wholeTextModel} name="이야기 읽기 모델" icon={BookOpenText}
    does="글 전체를 함께 읽어 누구 이야기인지, 처음 보는 이름인지 더 잘 찾아요."
    offer={`글 전체를 함께 읽어, 누가 했는지 적지 않은 문장과 처음 보는 이름을 더 잘 찾아요. ${WHOLE_TEXT_SIZE}를 한 번 받아 이 기기에서 실행해요. 적은 글은 밖으로 나가지 않아요.`} />
);
export const PreciseSwitch = () => (
  <ModelSwitch model={understandingModel} name="정밀 이해 모델" icon={BrainCircuit}
    does="문장의 뜻을 읽어 분류를 더 정확하게 해요."
    offer={`문장의 뜻을 읽어 분류를 더 정확하게 해요. 오픈소스 문장 모델 ${UNDERSTANDING_SIZE}를 한 번 받아 이 기기에서 실행해요. 적은 문장은 밖으로 나가지 않아요.`} />
);
/** Both, the light one first. */
export const UnderstandingSwitch = () => <div className={styles.both}><WholeTextSwitch /><PreciseSwitch /></div>;
