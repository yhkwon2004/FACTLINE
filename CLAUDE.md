# 이음로그 개발

@AGENTS.md

이 저장소는 한국어로 첫 상담을 준비하는 증거 정리 앱이다. 한국어로 작업 내용을 설명하고, 기존 기능의 진입점부터 확인해 필요한 부분만 수정한다. 제품 결정과 시범 운영 범위는 [출시 기획](docs/launch-plan.md), 모델 데이터와 평가는 [학습 기록](ai/training/README.md), 새 PC 세팅은 [설치·운영](README-LOCAL.md)을 따른다.

## 기능을 찾을 곳

- **대화** — `src/presentation/components/CaseConversation.tsx`에서 사용자가 익명화할 내용과 참고 문장을 검토한다. `ai/interview.py`가 E5 발화 분류와 Qwen 후속 질문 선택·답변을 담당한다.
- **사건 기록** — `src/domain/services/DeviceWorkspaceState.ts`가 기기 보관함의 확인 상태와 장면을 관리한다. `CaseIndex.ts`가 인물 × 시점 × 장면, 인용 위치, 녹음 구간을 타임라인·관계도·보고서에 연결한다. AI 초안과 사용자가 확인한 원문을 구분한다.
- **녹음과 원본** — `VoiceRecorder.tsx`에서 직접 시작한 세션을 기기에 저장한다. `src/infrastructure/ai/browser-media.ts`는 기기 내 전사를 담당한다. 개발 테스트에는 `public/demo/`의 합성 사건과 `ai/fixtures/`의 합성 음성을 사용한다. 실제 상담 자료·계정 키를 프롬프트, 로그, 커밋에 담지 않는다.
- **배포** — Vercel은 웹 앱을 제공하고 모델은 연결된 분석 PC에서 실행한다. Claude Code는 이 저장소를 다루는 개발 도구다. 앱 안의 상담은 자체 모델 경로를 사용한다.

## 실행과 검증

새 체크아웃에서 Node.js 22 이상으로 `npm ci`와 `node scripts/init-local.mjs`를 실행한다. 기존 작업 폴더에서는 먼저 설치·환경 상태를 확인한다.

| 목적 | 저장소 루트에서 실행 |
|---|---|
| 개발 서버와 공개 합성 시연 | `node scripts/prepare-browser-ai.mjs`, `npm run dev`, 브라우저에서 `http://localhost:3000/demo` |
| 도메인·권한 회귀 검사 | `npm test` |
| 타입과 프로덕션 빌드 | `npm run lint`, `npm run build` |
| 실제 상담 모델 검증 | 분석기와 웹 서버를 켠 뒤 `node --import tsx scripts/check-interview.mjs` |
| 녹음 구간 검증 | Chrome이 설치된 PC와 Node 22.13 이상에서 `node scripts/check-session-audio.mjs` |

공개 시연과 도메인 검사는 모델 다운로드 없이도 실행할 수 있다. 상담 모델을 변경하면 합성 메시지로 후속 질문, 시점, 원문 범위, 중단 응답까지 점검한다. Git에 포함되는 표준 프로젝트 설정은 `.claude/settings.json`에 두고 개인 설정은 `.claude/settings.local.json`에 둔다.
