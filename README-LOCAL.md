# 설치·운영

[시연](https://eumlog-evidence.vercel.app/demo) · [제품과 개인정보 흐름](README.md) · [재학습](ai/training/README.md)

## Claude Code에서 이어서 개발하기

Windows에서는 `Start-EUMLOG-Claude.cmd`를 두 번 클릭하세요. 터미널에서는 이 저장소 루트에서 `claude`를 실행해도 됩니다. 첫 실행에는 본인의 Claude 계정으로 로그인합니다. Windows에 CLI가 없다면 `winget install --id Anthropic.ClaudeCode --exact`로 설치한 뒤 새 터미널을 엽니다. Claude는 루트의 개발 안내와 Next.js 지침을 읽습니다. 첫 작업으로 “합성 시연 데이터를 기준으로 상담 대화에서 확인한 문장이 타임라인까지 가는 경로를 확인해 줘”라고 요청할 수 있습니다. [프로젝트 지침](CLAUDE.md) · [Claude Code 설치](https://code.claude.com/docs/en/setup) · [프로젝트 설정 범위](https://code.claude.com/docs/en/settings)

## 새 PC에서 시연 화면 열기

Node 22 이상을 설치한 뒤 저장소 루트에서 실행합니다. 빌드는 브라우저 음성·OCR·PDF용 Worker와 WebAssembly 파일을 준비합니다. 공개 시연은 버전 관리된 합성 원문을 읽으므로 Python이나 Google 계정 없이 관계도와 타임라인을 열 수 있습니다.

```powershell
npm ci
node scripts/init-local.mjs
npm run build
npm run start
```

브라우저에서 [로컬 시연](http://localhost:3000/demo)을 엽니다. 관계·시점 분석, 대화, 질문, 법률 근거 검색은 브라우저의 내장 엔진이 처리하므로 Python이나 API 키 없이 내 자료에도 바로 쓸 수 있습니다. 시연 화면의 **내 문장으로 직접 분석해 보기**나 사건의 대화 화면(**장면·기준일·정밀 모델**)에서 **정밀 이해 모델**을 켜면 브라우저가 huggingface.co에서 오픈소스 문장 모델(118MB)을 한 번 내려받아 기기에서 실행하고, 관계·사건 종류와 대화의 답을 더 정확하게 읽습니다. 이 호스트에 닿지 않는 망에서는 켜지지 않으며 내장 엔진만으로 계속 동작합니다. 암호화 보관함은 HTTPS 또는 localhost가 필요합니다. 브라우저 데이터를 지우거나 암호를 잃으면 복원하기 어려우므로 원본과 암호화 백업을 별도 보관하세요.

## 외부 AI 서비스 없이 동작합니다

분석·대화·법률 검색·자료 대조는 모두 이 저장소의 코드와 가중치로 실행합니다. 외부 AI API 키는 필요하지 않고, 설정할 곳도 없습니다. 선택 사항인 분석 PC(아래 ‘분석 PC 연결’)도 운영자가 직접 설치한 Python 분석기이며, 연결했을 때에만 자료 질문의 답변 작성에 쓰입니다.

| 변수 | 기본값 | 뜻 |
|---|---|---|
| `EUMLOG_WORKER_BURST` / `EUMLOG_WORKER_PER_MINUTE` | 20 / 4 | 연결 PC 분석기에 대한 사용자 한 명의 요청 한도와 분당 회복량. 접속 주소 기준으로는 그 두 배입니다. |
| `EUMLOG_WORKER_GLOBAL_BURST` / `EUMLOG_WORKER_GLOBAL_PER_MINUTE` | 60 / 30 | 서버 인스턴스 하나의 전체 한도 |
| `EUMLOG_CHAT_BURST` / `EUMLOG_CHAT_PER_MINUTE` | 20 / 20 | 대화 모델을 서버에서 실행하는 경로(`POST /api/ai/llm`)에 대한 사용자 한 명의 한도. 접속 주소 기준으로는 40입니다. |
| `EUMLOG_CHAT_GLOBAL_PER_MINUTE` | 240 | 같은 경로의 서버 인스턴스 전체 한도. 넘으면 429로 답합니다. |

한도는 서버 인스턴스의 메모리에서 계산하므로 여러 인스턴스가 뜨는 환경에서는 인스턴스마다 적용됩니다. 한도를 넘거나 분석 PC가 응답하지 않는 요청은 오류 없이 내장 엔진이 처리합니다.

## 내장 엔진 다시 학습하기

```powershell
npm run ai:engine
```

`ai/data`의 합성 문장으로 사건·관계·발화·짧은 답 분류기를 다시 학습해 `src/domain/ai/models`에 가중치를, `ai/training/engine-run.json`에 교차검증·평가 기록을 씁니다. 설정을 그룹 교차검증으로 고르기 때문에 1분쯤 걸리며 같은 데이터와 시드에서 같은 가중치가 나옵니다. 개념 사전(`src/domain/ai/lexicon.ts`), 특징(`features.ts`), 이름 인식 규칙(`mentions.ts`·`vocabulary.ts`)을 고친 뒤에는 반드시 다시 실행하세요. `chat-eval.json`과 `reply-acts.json`의 test, `corroboration-eval.json`의 test는 평가 전용이니 학습 문장으로 옮기거나 틀린 문장에 맞춰 규칙을 고치지 마세요.

정밀 이해 모델의 분류 헤드는 내장 분류기를 학습한 **뒤에** 학습합니다. 헤드와 내장 분류기를 섞는 비율이 내장 분류기의 점수에 맞춰 정해지기 때문입니다.

```powershell
npm run ai:understanding
npm run ai:check-understanding
```

처음 실행하면 문장 인코더(multilingual-e5-small 8비트 ONNX, 118MB)를 `ai/models/cache/understanding/`에 내려받고, 학습·평가 문장의 벡터를 같은 폴더에 저장합니다(Git에는 넣지 않음). 헤드는 `src/domain/ai/models/understanding.json`에, 기록은 `ai/training/understanding-run.json`에 씁니다. `understanding-eval.json`의 dev는 설정을 고르는 데 쓰고, test는 `--test`를 붙였을 때만 채점합니다. test는 평가 전용이니 평소에는 `--test`를 쓰지 말고, 틀린 문장에 맞춰 규칙이나 학습 자료를 고치지 마세요.

이야기 읽기 모델(`public/whole-text`)은 Python 3.11 이상에서 따로 가르칩니다. GPU는 쓰지 않으며 CPU 코어 4개로 35분 안팎, 메모리 4GB가 듭니다. 처음에 공개 모델 57MB를 고정 리비전에서 내려받아 `ai/models/koelectra-small-v3/`에 둡니다(Git에는 넣지 않음).

```powershell
pip install -r ai/whole_text/requirements.txt
```

```powershell
node --import tsx scripts/whole-text-rows.ts ai/whole_text/build/rows.jsonl
```

```powershell
python ai/whole_text/train.py ai/whole_text/build/rows.jsonl ai/whole_text/build/model.safetensors --epochs=4
```

```powershell
python ai/whole_text/export.py ai/whole_text/build/model.safetensors
```

`--hold=W78,W79`처럼 작성자를 빼고 가르치면 뺀 글에서 얼마나 맞는지 학습 도중에 보여 줍니다. 배포할 때는 `src/domain/ai/whole-text.ts`의 `WHOLE_TEXT.version`을 올리고 `node --import tsx scripts/record-whole-text.ts`로 잰 값을 남깁니다.

대화 도우미의 언어 모델은 따로 학습합니다.

```powershell
npm run ai:generator-search
```

```powershell
npm run ai:generator
```

첫 명령은 설정 여덟 가지를 비교합니다. 행위마다 한 문장을 빼 두고 나머지로 학습해 빼 둔 문장의 손실을 재며, 두 가지 분할에 대해 16번 학습하므로 CPU 코어 3~4개로 40분 안팎이 걸립니다. 결과는 `ai/training/generator-search.json`에 남습니다. 둘째 명령은 거기서 고른 설정과 반복 횟수로 모든 문장을 학습해 `src/domain/ai/models/generator.json`(int8 가중치)과 `ai/training/generator-run.json`(손실 곡선·선택 근거·표본 평가)을 씁니다. 같은 문장과 시드에서 같은 가중치가 나옵니다.

`src/domain/ai/nn/utterances.ts`의 안내 문장을 고치면 가중치의 말뭉치 해시가 맞지 않아 모델을 쓰지 않고 사람이 쓴 문장으로 답하므로, 문장을 고친 뒤에는 두 명령을 다시 실행하세요. 탐색 없이 둘째 명령만 실행하면 기본 설정으로 학습합니다. 생성 검증 규칙만 고쳤다면 `EVAL_ONLY=1`을 붙여 평가만 다시 합니다. `ONLY="wider,wider and deeper" SCHEDULE_EPOCHS=70`처럼 일부 설정만 다른 길이로 다시 비교할 수도 있습니다.

자료 대조 규칙을 고친 뒤에는 `npm run ai:check-corroboration`으로 다시 채점합니다.

## 대화 모델 다시 학습하기

질문·인사·감정에 답하는 대화 모델은 C 컴파일러(gcc, OpenMP)가 있는 PC나 서버에서 학습합니다. GPU는 필요 없습니다. Windows에서는 WSL이나 MSYS2의 gcc를 쓰세요.

```powershell
npm run ai:llm-router
```

```powershell
npm run ai:llm-corpus
```

```powershell
npm run ai:llm-check
```

```powershell
npm run ai:llm-train
```

```powershell
npm run ai:llm-export
```

차례로 주제 분류기 학습, 토크나이저와 대화 말뭉치 생성, C 학습기와 기준 구현의 일치 검사, 본 학습과 마무리 학습, 8비트 양자화와 기록 저장입니다. CPU 4코어에서 학습에 60분쯤 걸립니다. 토큰 파일과 체크포인트는 `ai/llm/build`에 생기며 저장소에 올리지 않습니다. 배포되는 것은 `src/domain/ai/llm`의 `weights.json`, `tokenizer.json`, `router.json`, `lexicon.json`입니다. 가중치와 토크나이저가 서로 맞지 않으면 앱은 모델을 쓰지 않고 대화 관리자의 정해 둔 문장으로 답하므로, 말뭉치를 다시 만들었으면 학습과 내보내기까지 마쳐야 합니다.

평가는 두 가지입니다. 첫 줄은 학습에서 빼 둔 대화를, 빼 둔 것을 보지 않은 가중치와 분류기로 채점합니다. 둘째 줄은 손으로 쓴 고정 문항을 배포 가중치로 채점하며 종류별 합계만 출력합니다.

```powershell
npm run ai:llm-eval -- --set valid --weights ai/llm/build/main/best.bin --router ai/llm/build/router-train.json --write
```

```powershell
npm run ai:llm-eval -- --set test --write
```

지식 문장(`src/domain/ai/llm/knowledge.ts`)과 대화 문형(`ai/llm/dialogue.ts`)을 고칠 때는 `--set dev`로 살펴보세요. `ai/data/llm-eval.json`의 test 문항은 학습 자료로 옮기거나 틀린 문항에 맞춰 고치지 마세요. 구조와 한계는 [대화 모델 문서](docs/llm.md)에 있습니다.

## 익명 본문을 분석할 PC 준비하기 (선택)

구성된 Windows PC에서는 `Start-EUMLOG.cmd`로 로컬 앱을, `Start-EUMLOG-Cloud.cmd`로 공개 웹의 분석기를 시작합니다. 새 PC에서는 Python 3.12, 환경과 호환되는 PyTorch, 공개 기본 모델 파일이 필요합니다. 아래 CUDA 설치 예시는 기존 RTX 3080 10GB 환경 기준입니다.

```powershell
python -m venv .venv
.venv\Scripts\python.exe -m pip install torch torchvision --index-url https://download.pytorch.org/whl/cu128
.venv\Scripts\python.exe -m pip install -r ai/requirements.txt
.venv\Scripts\python.exe -c "from transformers import AutoTokenizer,AutoModelForCausalLM; m='Qwen/Qwen3-0.6B'; o={'cache_dir':'ai/models/cache'}; AutoTokenizer.from_pretrained(m,**o); AutoModelForCausalLM.from_pretrained(m,**o)"
.venv\Scripts\python.exe -c "from transformers import AutoTokenizer,AutoModel; m='intfloat/multilingual-e5-small'; o={'cache_dir':'ai/models/cache'}; AutoTokenizer.from_pretrained(m,**o); AutoModel.from_pretrained(m,**o)"
node scripts/python.mjs download_dialogue.py
```

비공개 원본의 음성 인식과 OCR은 브라우저가 실행합니다. 최초 모델 다운로드에는 인터넷과 기기의 여유 공간이 필요합니다. 음성 모델 용량은 tiny 약 50MB, small 약 250MB이고 실행용 파일이 추가됩니다. Python 과거 음성 검사까지 재현할 경우 `node scripts/python.mjs install_speech.py`로 별도의 Whisper 캐시를 준비하세요.

## 계정·Vercel 설정

| 변수 | 사용처 |
|---|---|
| `GOOGLE_CLIENT_ID` | Google 웹 OAuth 클라이언트의 공개 Client ID. JavaScript 원본에 로컬·배포 주소를 각각 등록합니다. GIS ID 토큰 방식에는 Client Secret이 필요하지 않습니다. |
| `PASSWORD_LOGIN_ENABLED` | 기본 true. 기존 비밀번호 계정을 연결하고 Google 로그인을 확인한 뒤 false로 바꿀 수 있습니다. |
| `JWT_SECRET`, `ENCRYPTION_KEY` | 서버 전용 32자 이상의 장기 키. 기존 값이 있는 배포에서는 보존하고 별도 백업합니다. |
| `ACCOUNT_HASH_KEY` | 선택적 계정 검색용 장기 키. 없으면 ENCRYPTION_KEY, 다음으로 JWT_SECRET을 사용합니다. 프로필 생성 후 이 값을 임의 교체하면 가명 계정과의 대응을 잃습니다. |
| `FACTLINE_STORAGE_MODE`, `BLOB_READ_WRITE_TOKEN` | 계정·운영 상태 및 구버전 사본용 local 또는 private Blob. 토큰은 서버에서만 사용합니다. |
| `AI_WORKER_TOKEN`, `LOCAL_PYTHON` | 웹·분석 PC의 브리지 자격 증명, 로컬 가상환경 경로 재지정. |
| `EUMLOG_WORKER_*` | 선택. 연결 PC 분석기의 요청 한도. 위 표 참고. |
| `PRIVACY_MODE` | 기본값은 기기 보관. 이전 동작을 활성화하는 `legacy`는 원본을 기기에만 보관해야 하는 배포에 설정하지 않습니다. |

```powershell
vercel link
vercel env ls
vercel --prod
```

`main`에 병합하면 Git에 연결된 Vercel 프로젝트(`maze-factline`)가 자동으로 배포합니다. 문서에 적힌 공개 주소 `eumlog-evidence.vercel.app`은 다른 프로젝트라 따로 배포해야 바뀝니다. 위의 `vercel --prod`로 올리거나, Vercel API에서 이 저장소의 커밋을 지정해 그 프로젝트의 운영으로 배포합니다.

### 배포 보안

- **응답 헤더.** `next.config.ts`가 모든 응답에 붙입니다. 다른 사이트가 앱을 프레임에 넣지 못하게 하고(`frame-ancestors 'self'`, `X-Frame-Options`), 응답 형식을 추측하지 못하게 하며(`nosniff`), 쓰지 않는 기기 기능(카메라·위치 등)을 끕니다. 마이크는 음성 기록에 쓰므로 허용합니다. 어떤 스크립트를 실행할지 제한하는 정책은 아직 없습니다. 요청마다 nonce를 넣어야 하고 Google 로그인과 기기 모델에서 먼저 시험해야 합니다.
- **로그인·가입 시도.** 한 계정에 여덟 번까지, 그 뒤에는 2분에 한 번만 받습니다. 한 주소에서는 서른 번까지, 그 뒤에는 1분에 세 번입니다(`src/infrastructure/security/AttemptLimits.ts`).
- **요청 한도는 함수 인스턴스마다 따로 셉니다.** 로그인 시도와 `/api/ai`·`/api/private`의 한도는 프로세스 메모리에 있습니다. Vercel은 동시에 온 요청을 여러 인스턴스에 나누므로, 한 클라이언트가 한 인스턴스로 보내는 요청은 막지만 동시에 여러 개를 보내면 한도를 넘겨 처리됩니다(배포본에서 동시 요청 30건이 모두 처리되는 것을 확인했습니다). 이를 막으려면 Vercel 대시보드의 Firewall에서 `/api/` 경로에 요청 수 제한 규칙을 두세요. 이 저장소의 코드로는 설정할 수 없습니다.

Vercel 함수에는 Python 가중치를 넣지 않습니다. 분석은 브라우저의 내장 엔진이 맡으므로 연결 PC 없이도 서비스가 동작하며, 연결 PC는 답변 작성에 Qwen을 쓰고 싶을 때만 필요합니다. 기존 환경의 `.env.local`이나 운영 키는 덮어쓰지 마세요. 제공된 인증 설정 예시에는 실키가 없습니다. [Google ID 토큰 검증](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token)

## 검사

웹 서버를 실행한 상태에서 같은 로컬 환경 설정으로 아래 명령을 실행합니다. HTTP 검사는 자체 생성한 임시 합성 계정만 사용합니다. 신규 익명 자료 처리와 구버전 원본 업로드 검사는 서로 다른 저장 정책을 전제로 합니다. 구버전의 `check:local`, `check-voice`, `check-diagram` HTTP 업로드 경로는 기본 기기 보관 모드에서 차단됩니다.

```powershell
npm run lint
npm test
node scripts/check-guest.mjs
npm run ai:check-relations
npm run ai:check-training
node scripts/python.mjs timeline.py
node --env-file=.env.local --import tsx scripts/check-private.mjs
```

공개 환경에서는 `APP_URL`에 배포 주소를 주고 `node --import tsx scripts/check-private.mjs`를 실행합니다. 이 옵션은 구버전 로컬 파일을 직접 만드는 검사를 건너뜁니다. 실제 개인 Google 계정 선택과 동의는 별도로 확인해야 합니다.

## 저장·분석 한도

파일당 20MB, 녹음 20분, PDF 80쪽·스캔 12쪽입니다. 추출 본문은 대략 6만 자까지이며 익명 분석 요청은 본문 2만 자, 질문 1천 자까지 받습니다. 관계 후보는 첫 90문장 범위에서 추출합니다. 자동 관계도는 최근 자료 12개·관계 36개를 대상으로 그립니다. 기기 전체 백업은 암호화 JSON 100MB까지입니다. 브라우저 공간·코덱·성능은 기기마다 다릅니다. 연결 PC가 중단되면 내장 엔진이 대신 답합니다. 서버 지속 큐, 상시 GPU, 여러 기기 간 자동 원본 복제는 제공하지 않습니다.
