# Local model notices

- Qwen/Qwen3-0.6B: Apache-2.0. https://huggingface.co/Qwen/Qwen3-0.6B
- EUMLOG extraction adapter: derived from Qwen3-0.6B; base-model terms apply. The adapter is actually trained in `train.py`.
- intfloat/multilingual-e5-small: MIT. https://huggingface.co/intfloat/multilingual-e5-small
- EasyOCR: Apache-2.0. https://github.com/JaidedAI/EasyOCR
- Kiwi/kiwipiepy: Apache-2.0. https://github.com/bab2min/kiwipiepy
- Whisper small: model card license Apache-2.0. https://huggingface.co/openai/whisper-small
- langdetect: Apache-2.0. https://github.com/Mimino666/langdetect
- Pretendard: SIL OFL; included in public/fonts/LICENSE.txt.
- pypdfium2 and bundled PDFium retain their upstream notices in the installed package.

Pretrained base weights are downloaded during setup, never requested from a hosted inference endpoint. The compact delivery archive includes the trained adapter, classifier and retrieval index; pretrained base weights and Python/Node environments remain in the installed local project and are excluded from the archive.

Statutory and judgment text sources are documented separately in data/sources.json. Synthetic consultations are authored test/training examples, not real person records.

- PyAV: BSD-3-Clause wrapper; bundled FFmpeg and enabled codecs have separate upstream license obligations. Check the installed wheel notices before redistributing a binary application. https://github.com/PyAV-Org/PyAV

The repository includes only the compact trained heads, LoRA adapter/tokenizer and retrieval artifacts. Base model caches, environments and user evidence remain excluded. Exact LoRA samples and run hashes are in training/.

## 한국어 대화 어댑터와 공개 관계 데이터

- Qwen Team의 Qwen3-1.7B에 한국어 기록 정리용 LoRA를 추가했습니다. 기본 모델과 토크나이저는 Apache 2.0으로 제공됩니다. 사용한 버전은 `model-revisions.json`에, 변경된 가중치와 설정은 `models/dialogue-adapter/`에 있습니다. [Qwen3-1.7B 모델 카드](https://huggingface.co/Qwen/Qwen3-1.7B/tree/70d244cc86ccca08cf5af4e1e306ecf908b1ad5e) · [Apache 2.0](APACHE-2.0.txt)
- KLUE Benchmark 연구진의 **KLUE RE** 데이터에서 문장·두 개체·관계 레이블을 사용했습니다. Park et al.의 원저작물에서 120개 예시를 선별해 한국어 질문·답변을 추가했고 각 예시에 원래 GUID를 보존했습니다. 학습 자료는 `training/dialogue-samples.json`입니다. `source`가 KLUE로 시작하는 레코드와 이를 이용한 이 프로젝트의 대화 어댑터 및 연구용 개체쌍 분류 가중치(`models/korean-pairs/`)를 CC BY-SA 4.0으로 배포합니다. 각 기본 모델의 저작권 고지와 라이선스도 유지됩니다. [KLUE 연구 논문](https://arxiv.org/abs/2105.09680) · [고정한 데이터 버전](https://huggingface.co/datasets/klue/klue/tree/349481ec73fff722f88e0453ca05c77a447d967c/re) · [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)
- 나머지 대화 학습 예시는 프로젝트에서 만든 합성 예시 400개와 국가법령정보센터 원문을 인용해 작성한 예시 120개입니다. 원문별 출처·해시·수집일을 확인할 수 있습니다. [법령·판례 출처 목록](data/sources.json)
- 정밀 이해 모델(선택)은 Liang Wang 등의 **multilingual-e5-small**(MIT)을 문장 인코더로 씁니다. 사용자가 켜면 브라우저가 ONNX 변환본의 고정 리비전에서 8비트 파일을 내려받아 기기에서 실행합니다. 인코더 가중치는 바꾸지 않았고 저장소에 넣지 않습니다. 저장소에는 이 프로젝트에서 학습한 분류 헤드(`src/domain/ai/models/understanding.json`)만 있습니다. [원본 모델](https://huggingface.co/intfloat/multilingual-e5-small) · [ONNX 변환본의 고정 리비전](https://huggingface.co/Xenova/multilingual-e5-small/tree/761b726dd34fb83930e26aab4e9ac3899aa1fa78) · [논문](https://arxiv.org/abs/2402.05672)
- 이야기 읽기 모델(선택)은 박장원의 **KoELECTRA-Small-v3**(Apache-2.0)를 이 프로젝트의 합성 진술(`data/statement-supervision.json`)로 더 학습한 것입니다. 낱말 임베딩을 뺀 모든 가중치가 바뀌었고, ONNX로 옮겨 8비트로 줄였습니다(`../public/whole-text/encoder.onnx`). 낱말 목록 `vocab.txt`는 원본 그대로이고 `head.json`은 이 프로젝트에서 학습했습니다. 사용자가 켜면 브라우저가 앱 서버에서 한 번 내려받아 기기에서 실행합니다. 리비전과 파일의 sha256은 `whole_text/encoder.py`에 고정했습니다. [원본 모델](https://huggingface.co/monologg/koelectra-small-v3-discriminator/tree/7488f8db0f208beff4a1f3f9bb3ed04650a89ed7) · [저장소](https://github.com/monologg/KoELECTRA) · [Apache 2.0](APACHE-2.0.txt)
- 브라우저는 공개 ONNX 변환 Whisper tiny 또는 small의 고정 리비전을 내려받아 기기에서 실행합니다. 변환 모델과 원본 모델의 출처를 함께 표기합니다. [ONNX tiny](https://huggingface.co/onnx-community/whisper-tiny/tree/ff4177021cc41f7db950912b73ea4fdf7d01d8e7) · [ONNX small](https://huggingface.co/onnx-community/whisper-small/tree/36050c46d777d46dc4b5f43f6d90574fc38f8732) · [Whisper tiny](https://huggingface.co/openai/whisper-tiny) · [Whisper small](https://huggingface.co/openai/whisper-small)

## 이름 읽기의 낱말·이름 목록

- **open-korean-text 2.1.0**(Open Korean Text Processor · Apache-2.0)의 목록에서 일상 낱말(명사·부사·감탄사·접속사·관형사·수식어·속어·지명), 동사·형용사 어간과 동사 어미, 이름(이름 목록, 국회의원·가수 이름에서 성을 뗀 이름), 그리고 낱말이 글에 쓰인 빈도 목록(`freq/entity-freq.txt.gz`)을 읽었습니다. Maven Central의 jar를 sha256으로 고정해 씁니다. [저장소](https://github.com/open-korean-text/open-korean-text) · [고정한 파일](https://repo1.maven.org/maven2/org/openkoreantext/open-korean-text/2.1.0/open-korean-text-2.1.0.jar)
- **mecab-ko-dic**(은전한닢 프로젝트 · 이용운, 유영호 · Apache-2.0)을 Python용으로 묶은 꾸러미(PyPI `mecab-ko-dic` 1.0.0)의 시스템 사전 `sys.dic`에서 일반 명사, 지명·인명으로 표시된 고유 명사, 부사·감탄사·관형사·대명사, 용언 어간과 어미, 어근, 그리고 항목마다 매겨진 비용(드물수록 큼)을 읽었습니다. 인명 항목에서는 성을 떼어 낸 이름과 그 이름이 몇 개의 성과 함께 나오는지만 쓰고, 성과 이름을 합친 형태는 저장소와 앱에 넣지 않습니다. 꾸러미는 사전의 판 번호를 적어 두지 않아, 이 문서는 고정한 파일과 해시로만 판을 가리킵니다. [원 사전](https://bitbucket.org/eunjeon/mecab-ko-dic/) · [꾸러미](https://pypi.org/project/mecab-ko-dic/1.0.0/)
- 두 사전에서 낱말을 골라 합치고 형태를 바꾼 파생 자료가 `src/domain/ai/models/words.json`(낱말 목록)과 `given-names.json`(이름 목록)이고, `name-shape.json`은 그 낱말·이름과 이 저장소에서 쓴 이름(`data/names.json`)으로 이 프로젝트에서 학습한 가중치입니다. 원본 사전은 저장소에 넣지 않고 학습할 때 내려받습니다. 고정한 주소·해시·개수는 `training/names-model.json`과 `scripts/train-names.ts`에 있습니다. [Apache 2.0](APACHE-2.0.txt)
- **KLUE NER**(CC BY-SA 4.0)은 엔진이 이름으로 읽은 자리가 표시된 사람과 겹치는지 세는 점검에만 썼습니다. 이 문장으로 아무것도 학습하지 않았고, 문장과 그 파생 자료를 저장소와 앱에 넣지 않았습니다. 고정한 리비전과 체크섬은 `prepare_name_audit.py`에 있습니다. [고정한 데이터 버전](https://huggingface.co/datasets/klue/klue/tree/349481ec73fff722f88e0453ca05c77a447d967c/ner) · [KLUE 연구 논문](https://arxiv.org/abs/2105.09680)
