# 이음로그 개발

@AGENTS.md

이 저장소는 한국어로 첫 상담을 준비하는 증거 정리 앱이다. 한국어로 작업 내용을 설명하고, 기존 기능의 진입점부터 확인해 필요한 부분만 수정한다. 제품 결정과 시범 운영 범위는 [출시 기획](docs/launch-plan.md), 모델 데이터와 평가는 [학습 기록](ai/training/README.md), 새 PC 세팅은 [설치·운영](README-LOCAL.md)을 따른다.

## 기능을 찾을 곳

- **대화** — `src/presentation/components/CaseConversation.tsx`가 기기에서 대화 관리자 `src/domain/ai/interview.ts`를 호출한다. 기록 흐름(글 기록 → 자료 연결 → 빈칸 채우기)은 대화 관리자와 `src/domain/ai/nn`의 문장 모델이, 질문·인사·감정 같은 그 밖의 말은 `src/domain/ai/llm`의 자체 대화 모델이 답한다. 대화 모델의 구조·학습·평가는 [docs/llm.md](docs/llm.md)에 있다. `ai/interview.py`(E5·Qwen)는 선택 사항인 연결 PC 분석기의 경로다.
- **문장 분류** — `src/domain/ai/classifiers.ts`가 관계 종류·사건 종류·발화 의도·짧은 답을 읽는다. 기본은 저장소에서 학습한 내장 분류기(`src/domain/ai/models`)다. 사용자가 **정밀 이해 모델**을 켜면 `src/infrastructure/ai/understanding-model.ts`가 브라우저 워커에서 오픈소스 문장 인코더(multilingual-e5-small)를 실행해 문장 벡터를 넘기고, `src/domain/ai/understanding.ts`가 그 벡터를 읽는 헤드와 내장 점수를 합친다. 벡터는 선택 인자이며, 없으면 모든 경로가 내장 엔진만으로 같은 답을 내야 한다. 이름 인식 규칙은 `src/domain/ai/mentions.ts`와 `vocabulary.ts`에 있다. 성이나 호칭 없이 쓴 이름(“채율이가 …”)은 `src/domain/ai/names.ts`가 낱말 목록·이름 목록·이름 생김새 모델(`src/domain/ai/models`의 `words.json`, `given-names.json`, `name-shape.json`)과 문장의 근거를 함께 보고 읽는다. 낱말의 생김새에 기댄 읽기는 추정(`tentative`)이며 그 문장에서만 쓰고 사건의 다른 문장으로 옮기지 않는다. 성과 함께 썼지만 목록에 없는 이름(채여름 님, 제갈솜 씨)은 `src/domain/ai/whole-names.ts`가 읽는다.
- **사건 기록** — `src/domain/services/DeviceWorkspaceState.ts`가 기기 보관함의 확인 상태와 장면을 관리한다. `CaseIndex.ts`가 인물 × 시점 × 장면, 인용 위치, 녹음 구간을 타임라인·관계도·보고서에 연결한다. AI 초안과 사용자가 확인한 원문을 구분한다. 기록의 문장은 바꿔 쓰지 않는다: `src/domain/ai/sixw.ts`가 문장 속 표현 그대로 육하원칙으로 나누고, `src/domain/ai/labels.ts`가 관계도 선에 문장의 표현을 그대로 싣는다. 관계도의 역할·관계 색·‘나’ 중심 배치는 `src/domain/services/DiagramRoles.ts`에 있고, 역할은 사용자가 고른 표시일 뿐 책임을 판단하지 않는다.
- **누가 누구에게(행위 읽기)** — `src/domain/ai/acts.ts`가 문장을 절로 나눠 절마다 술어와 거기 적힌 사람을 모은다. 꾸밈말·인용·때와 까닭처럼 다른 절 안에 든 행위가 있었던 일인지, 전해 들은 말인지, 없던 일인지는 `held.ts`가 바깥 말로 정한다. `parties.ts`가 절마다 주어·상대·방향·종류·부인을 고르고(`models/acts.json`, 작은 신경망은 `party-net.ts`) 말한 방식의 단서는 `telling.ts`가 읽는다. 서술어의 성격은 `act-frames.ts`가 `models/act-frames.json`과 `act-sorts.json`에서 읽고, 빌려준 돈과 물건이 누구에게 있는지는 `lending.ts`, 옮긴 “-겠다고”가 약속인지 협박인지는 `promises.ts`, “경찰에 뺏겼다고 신고했어요”처럼 그랬다는 말을 듣기만 한 사람은 `told-to.ts`, “죽이겠다는 말을 들었어요”처럼 명사가 옮기는 말은 `carried.ts`, “저와 김민수는 부부예요” 같은 관계 소개는 `related.ts`가 가린다. 따옴표로 옮긴 말(“"내일 보자"라고”)은 `quoted-words.ts`가 옮긴 말끝(보자고)으로 바꿔 같은 규칙으로 읽히고(원문은 그대로 둔다), 따옴표 안에 문장이 여럿이면 `sayings.ts`가 문장마다 나눈다. 신청서의 “가해자: … / 피해자: …” 줄은 `form-lines.ts`·`form-labels.ts`가 읽는다. 놀이·운동·연기·실수는 `play.ts`, 고치고 돌보고 구한 일은 `harmless.ts`, 나중에 거두어지거나 사실이 아니었던 말은 `taken-back.ts`가 가린다. 보기만 한 사람·말린 사람을 빼는 규칙은 `acts.ts`의 `standsBy`·`looksOnFrom`에 있다. 사람을 뜻하는 낱말은 `people.ts`, 가려 쓴 이름은 `hidden-names.ts`에 있다. 이야기 속에서 누가 해를 입혔고 누가 도왔고 누가 보기만 했는지는 `parties.ts`의 `Discourse`가 절마다 기억하고, 주어가 빠진 절에서 후보를 빼는 규칙(`subjectChoices`)과 신경망의 입력에 함께 쓴다. `relations.ts`가 결과를 관계로 바꾸며 보이는 기준과 부인 판정이 거기 있다. 다른 사람이 둘 이상 나오는 글에서 해(폭행·파손·욕·협박)는 확신이 `HARM_SURE`에 못 미치면 사람을 적지 않는다: 엉뚱한 사람을 가해자로 보이는 것보다 비워 두는 편이 낫다. 비워 둔 문장은 후보의 `leftOpen`으로 표시되어 관계도 아래 “관계도에 없는 문장” 목록에 나온다. 글에 적히지 않은 사람을 채운 자리는 반드시 추정으로 표시한다.
- **이야기 읽기 모델(선택)** — 공개 한국어 인코더(KoELECTRA-Small-v3)를 이 저장소의 합성 글로 더 가르친 것(`public/whole-text`, 15.5MB)이 글 전체를 읽고, 절마다 누가 누구에게 한 일인지·해인지와 처음 보는 이름을 말한다. `src/domain/ai/whole-text.ts`가 그 의견을 읽기의 확률과 섞고, `names-seen.ts`가 이름을 `mentions.ts`에 넘기고, `wordpiece.ts`가 글을 인코더의 조각으로 나눈다. 브라우저에서는 `src/infrastructure/ai/whole-text-model.ts`와 Worker가 사용자가 켰을 때만 내려받아 실행하며(켜고 끄는 공통 부분은 `device-model.ts`), 여러 화면은 `device-reading.ts`의 `readingFor`로 정밀 이해 모델의 벡터와 함께 받는다. 없으면 모든 경로가 내장 엔진만으로 같은 답을 내야 한다. 학습과 내보내기는 `ai/whole_text/`, 학습 자료를 만드는 일은 `scripts/whole-text-rows.ts`와 `whole-text-names.ts`에 있다.
- **관계도** — 화면은 `RelationshipCanvas.tsx`, 카드로 묶는 일은 `src/domain/services/RelationshipGraph.ts`(부르는 말은 `PersonWords.ts`, 이름을 소개하는 문장은 `Introductions.ts`)다. 카드 자리는 `DiagramArrange.ts`·`DiagramChoice.ts`·`DiagramPlace.ts`, 선과 문구 자리는 `DiagramRouting.ts`, 저장한 설정을 지금 기록에 맞추는 일은 `DiagramAdopt.ts`, 인쇄의 번호 목록은 `DiagramKey.ts`와 `MapSheet.tsx`가 맡는다. draw.io 파일은 `DiagramDrawio*.ts`가 기기 안에서 만들고 읽으며, 원문·사건 이름·기록 id를 담지 않는다. 저장하지 않은 편집은 메모리나 암호화한 보관함에만 둔다.
- **녹음과 원본** — `VoiceRecorder.tsx`에서 직접 시작한 세션을 기기에 저장한다. `src/infrastructure/ai/browser-media.ts`는 기기 내 전사를 담당한다. 개발 테스트에는 `public/demo/`의 합성 사건과 `ai/fixtures/`의 합성 음성을 사용한다. 실제 상담 자료·계정 키를 프롬프트, 로그, 커밋에 담지 않는다.
- **배포** — Vercel은 웹 앱을 제공한다. 내장 엔진과 대화 모델은 브라우저에서 실행되고, 같은 대화 모델을 서버에서 실행하는 경로(`src/app/api/ai/llm`)가 있다. 연결된 분석 PC는 선택 사항이다. Claude Code는 이 저장소를 다루는 개발 도구다. 앱 안의 상담은 자체 모델 경로를 사용하며 외부 AI API를 쓰지 않는다. 정밀 이해 모델은 사용자가 켰을 때만 공개 모델 파일을, 이야기 읽기 모델은 사용자가 켰을 때만 앱 서버의 파일을 내려받아 기기에서 실행하고, 문장은 기기 밖으로 보내지 않는다.

## 실행과 검증

새 체크아웃에서 Node.js 22 이상으로 `npm ci`와 `node scripts/init-local.mjs`를 실행한다. 기존 작업 폴더에서는 먼저 설치·환경 상태를 확인한다.

| 목적 | 저장소 루트에서 실행 |
|---|---|
| 개발 서버와 공개 합성 시연 | `node scripts/prepare-browser-ai.mjs`, `npm run dev`, 브라우저에서 `http://localhost:3000/demo` |
| 도메인·권한 회귀 검사 | `npm test` |
| 타입과 프로덕션 빌드 | `npm run lint`, `npm run build` |
| 실제 상담 모델 검증 | 분석기와 웹 서버를 켠 뒤 `node --import tsx scripts/check-interview.mjs` |
| 녹음 구간 검증 | Chrome이 설치된 PC와 Node 22.13 이상에서 `node scripts/check-session-audio.mjs` |

대화 모델의 지식 문장(`src/domain/ai/llm/knowledge.ts`)이나 대화 문형(`ai/llm/dialogue.ts`)을 고치면 [docs/llm.md](docs/llm.md)의 순서대로 다시 학습한다. `ai/data/llm-eval.json`의 test는 평가 전용이므로 학습 자료로 옮기거나 틀린 문항에 맞춰 규칙을 고치지 않는다.

분류 학습 문장(`ai/data`), 개념 사전, 이름 인식 규칙을 고치면 `npm run ai:engine`, 이어서 `npm run ai:understanding` 순서로 다시 학습한다(뒤의 것은 처음에 문장 인코더 118MB를 내려받는다). 절차와 수치는 [학습 기록](ai/training/README.md)에 있다. `ai/data/understanding-eval.json`은 dev로만 설정을 고르고, test는 한 번 채점한 평가 전용이므로 `--test`로 다시 채점하거나 틀린 문장에 맞춰 규칙·학습 자료를 고치지 않는다.

행위 읽기의 규칙(`acts.ts`·`parties.ts`와 이 둘이 불러 쓰는 `held`·`telling`·`told-to`·`carried`·`promises`·`lending`·`people`·`hidden-names`·`quoted-words`·`play`·`harmless`·`taken-back`·`form-lines`·`form-labels`), 두 사전, 진술 학습 글(`ai/data/statement-supervision.json`)을 고치거나 이름 읽기·띄어쓰기를 다시 학습하면 맨 끝에 `npm run ai:acts`를 실행한다. `npm run ai:check-records`가 작성자 셋을 빼고 배운 모델로 채점하고, `-- --folds=4`는 모든 작성자를 네 묶음으로 나눠 처음 보는 모델로 채점한다(약 2분). `npm run ai:check-doers`는 보기만 한 사람·말린 사람·전하거나 들은 사람·함께 있던 사람이 가해자로 나오는 문장을 센다. 잘못은 0이어야 한다. `npm run ai:check-forms`는 문형으로 만든 표(말끝·조사·이름·물건 주인·신청서·해가 아닌 일 등)에서 잘못과 놓침을 센다(`-- --only=표,… --show=N --part=K/4`). `npm run ai:check-harms`는 여러 작성자가 쓴 글에서 앱이 보여 주는 해를 센다(dev, `-- --whole`은 이야기 읽기 모델과 함께). `ai/data/harm-eval.json`의 test 648글과 `ai/data/statement-eval.json`은 읽지 않는 자료라 `--test`로 합계만 보고, 내용에 맞춰 규칙이나 학습 글을 고치지 않는다. 새 규칙을 넣기 전에 표시된 학습 글 전체에서 그 규칙이 몇 번 맞는지 먼저 센다.

낱말 목록·이름 목록·이름 생김새 모델을 만드는 자료(`ai/data/names.json`, `ai/data/places.json`, 생활 낱말 `ai/data/everyday-words.json`, `scripts/train-names.ts`)를 고치면 먼저 `npm run ai:names`를 실행하고(처음에 공개 사전 두 종 35MB를 내려받는다), 띄어쓰기 복원 모델(`src/domain/ai/spacing.ts`와 붙여 쓴 구간을 사전 낱말로 읽는 낱말 격자 `spacing-lattice.ts`, 그 목록 `models/spacing-words.json`)도 그 목록과 학습 문장을 읽으므로 `npm run ai:spacing`을, 이름 읽기가 분류기의 입력을 바꾸므로 이어서 위의 두 학습을 다시 한다. 띄어쓰기는 `node --import tsx scripts/check-spacing.ts`, 메신저 메시지 분류는 `node --import tsx scripts/check-messages.ts`로 dev를 채점하고, `ai/data/spacing-eval.json`과 `ai/data/message-eval.json`의 test도 마지막에 한 번 합계만 채점한다. 이름 읽기는 `npm run ai:check-names`로 dev를 채점하고, 성과 함께 쓴 처음 보는 이름은 `-- --whole`로, 이야기 읽기 모델과 함께는 `-- --encoder`로 채점한다(`ai/data/whole-name-eval.json`의 test는 합계만 본다). `ai/data/name-eval.json`의 test도 한 번 채점한 평가 전용이므로 `--test`로 다시 채점하거나 틀린 문장에 맞춰 근거·목록을 고치지 않는다.

이야기 읽기 모델은 행위 읽기의 규칙이나 `acts.json`을 고쳐도 다시 가르치지 않아도 된다(절의 자리와 사람이 적힌 자리만 물어본다). 진술 학습 글이나 `ai/data/harm-stories.json`을 늘렸을 때 [학습 기록](ai/training/README.md)의 순서로 다시 가르치고, `whole-text.ts`의 `WHOLE_TEXT.version`을 올린 뒤 `node --import tsx scripts/record-whole-text.ts`로 잰 값을 남긴다. 평가 문장의 이름과 test 글은 학습 자료에 넣지 않는다.

`npm run ai:engine`과 `npm run ai:spacing`은 지난 기록(`ai/training/engine-run.json`, `ai/training/spacing-run.json`)의 설정과 나누는 기준을 읽어, 분명히 나은 것이 없으면 그대로 둔다(한 문장 차이나 서로 엇갈린 몇 문장 때문에 설정이 바뀌어 수치가 흔들리던 것을 막는다). 격자의 규칙(`spacing-lattice.ts`)이나 낱말을 시작하는 규칙(`spacing.ts`의 `startsOf`)을 고치면 `npm run ai:spacing`부터, `scripts/spacing-words.ts`나 격자의 한 음절 낱말 목록(`ONE_NOUN`·`ONE_FUNCTION`·`ONE_COUNTER`, 어간을 고를 때 읽는다)을 고치면 `npm run ai:names`부터 다시 한다.

공개 시연과 도메인 검사는 모델 다운로드 없이도 실행할 수 있다. 상담 모델을 변경하면 합성 메시지로 후속 질문, 시점, 원문 범위, 중단 응답까지 점검한다. Git에 포함되는 표준 프로젝트 설정은 `.claude/settings.json`에 두고 개인 설정은 `.claude/settings.local.json`에 둔다.
