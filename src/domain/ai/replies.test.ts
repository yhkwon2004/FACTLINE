import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { asksWhatCounts, cannotAttach, describesMaterial, keptAsText, materialReply, mayHave, notYet, offerReply, takesAway } from "./replies";

describe("a yes or a no to an offer", () => {
  it("reads a yes in the words of every age", () => {
    for (const message of [
      "네", "넵", "넹", "네네", "네넹", "넵넵", "넹넹", "옙", "예", "응", "응응", "웅", "어", "ㅇ", "ㅇㅇ", "ㅇㅋ", "ㅇㅋㅇㅋ", "ㅇㅋㄷㅋ", "오키", "오케이", "오키오키", "ok", "OK", "yes",
      "그래", "그래요", "그럼요", "그러죠", "그러세요", "그렇게 하세요", "그렇게 해 주세요", "그렇게 해요", "좋아요", "좋아", "좋지", "맞아요", "맞음", "물론이죠", "당연하지", "당연하죠", "당연", "콜", "고고",
      "ㄱㄱ", "그대로 적어 주세요", "기록으로 남겨 주세요", "타임라인에 적어 주세요", "이거 기록해 주세요", "이대로 기록해 줘", "꼭 남겨 주세요", "적어 주세요", "올려 주세요", "해 주세요", "해주세요", "기록해", "기록해요",
      "기록할게요", "남길게요", "적어줘", "기록 ㄱㄱ", "맞아 기록해", "부탁할게요", "기록 부탁드려요", "저장", "기록", "저장해 주세요", "기록해도 돼요", "기록해도 괜찮아요", "남겨도 돼요", "네ㅎㅎ", "네~", "넵!!",
      "네 꼭 좀 남겨 주세요", "기록해 놔", "남겨 둬", "네, 둘 다 기록해 주세요", "할게요", "하죠", "해", "이 내용 기록해 주세요", "이 문장 그대로 남겨 주세요", "네 맞아요 기록해 주세요", "기록해주시면 돼요",
      "남겨 주시면 좋겠어요", "글로라도 남겨 주세요", "부탁해요", "네 부탁드립니다", "기록하자", "기록하세요", "기록해 줄래요", "네, 사실이에요", "네 확실해요", "남겨 둘게요", "기록으로 둘게요", "글로 둬요", "기록해 둘게요",
      "타임라인에 둘게요",
      // Thanks beside it, and a wish that means one.
      "네 감사합니다", "해 주시면 감사하겠습니다", "좋을 것 같아요", "맞는 것 같아요",
    ])
      assert.equal(offerReply(message), "affirm", message);
  });

  it("reads a no, and a statement left as it is, for one", () => {
    for (const message of [
      "아니요", "아니", "아뇨", "아니에요", "아니야", "아님", "ㄴ", "ㄴㄴ", "노노", "no", "안 남길래요", "안 할래요", "안 할게요", "기록 안 할게요", "기록 안 해도 돼요", "안 남겨도 돼요", "굳이 안 해도 돼요",
      "필요 없어요", "필요없음", "필요 없을 것 같아요", "지워 주세요", "지워줘", "취소", "취소요", "취소할게요", "취소해 주세요", "빼 주세요", "이건 빼 주세요", "이건 빼고요", "빼고요", "기록 말고요", "이건 말고요",
      "없던 걸로 해 주세요", "없던 걸로 할게요", "기록은 됐어요", "됐어요", "이건 됐어요", "됐습니다", "괜찮아요", "기록은 괜찮아요", "아니요 괜찮아요", "패스할게요", "굳이요", "굳이", "기록하지 마세요", "남기지 마세요",
      "적지 마세요", "하지 마", "하지 마세요", "기록하지 말아 주세요", "남기지 않을래요", "기록하지 않아도 돼요", "남기고 싶지 않아요", "기록하기 싫어요", "싫어요", "싫어", "별로요", "아니요 기록하지 마세요",
      "그냥 지워 주세요", "네 기록하지 말아 주세요", "안 해도 될 것 같아요", "안 적을래요", "그냥 둘게요", "그대로 둘게요", "그대로 놔 주세요", "그냥 놔둬요", "지금은 둘게요",
    ])
      assert.equal(offerReply(message), "deny", message);
  });

  it("takes no message for an answer that holds another word, breaks off or says both", () => {
    for (const message of [
      "이거", "이 내용", "지금", "타임라인에", "기록하지", "기록 됐어요", "글쎄요", "없어요", "있어요", "김민수 기록해 주세요", "카톡이요", "나중에 할게요", "나중에", "잘 모르겠어요", "어제 기록해 주세요",
      "제가 기록했어요", "기록됐어요", "김민수가 때렸어요", "사실이에요", "몰라요", "그냥", "다시 적을게요", "잘못 적었어요", "아니 어제도 때렸어요", "회사요", "이거 말고 다른 거요",
      "좋아요, 취소해 주세요", "네?", "감사합니다", "",
    ])
      assert.equal(offerReply(message), null, message);
  });

  it("knows a wish to take the statement away from a plain no", () => {
    for (const message of ["취소할게요", "지워 주세요", "삭제해 줘", "빼 주세요", "없던 걸로 해 주세요"]) assert.ok(takesAway(message), message);
    for (const message of ["아니요", "안 할래요", "패스할게요", "괜찮아요"]) assert.ok(!takesAway(message), message);
  });
});

describe("an answer to whether there is material", () => {
  it("keeps the statement as text when that is what is asked for", () => {
    for (const message of [
      "그대로 적어 주세요", "기록으로 남겨 주세요", "글로만 남길게요", "글 기록으로 둘게요", "자료 없이 기록할게요", "자료 없이 할게요", "기록만 해 주세요", "기록해 주세요", "네, 기록해 주세요", "그냥 기록해 주세요", "글로만요",
      "글만요", "그냥 글로 할게요", "이대로 둘게요", "그대로 둘게요", "그냥 둘게요", "저장해 주세요", "남겨 주세요", "자료 없이요", "글 기록만요", "없어도 그냥 기록해 주세요",
    ])
      assert.ok(keptAsText(message), message);
    for (const message of [
      "네", "연결해 주세요", "올려 주세요", "있어요", "취소할게요", "안 할래요", "네 부탁드려요", "해 주세요", "기록 안 할게요", "기록이 있어요", "자료가 없어요", "추가해 주세요",
    ])
      assert.ok(!keptAsText(message), message);
  });

  it("knows that there is some, that there is none and that it has to be looked for", () => {
    for (const message of [
      "있어요", "있음", "있습니다", "있죠", "있긴 해요", "있긴 한데요", "있는데요", "카톡이요", "녹음이요", "사진이요", "사진 있음", "캡처요", "캡처본 있어요", "문자랑 카톡이요", "문자하고 사진 있어요", "카톡밖에 없어요",
      "녹음은 없고 문자는 있어요", "카톡은 있는데 녹음은 없어요", "캡처해 뒀어요", "녹음했어요", "녹음해 놨어요", "사진 찍어 뒀어요", "사진 찍었어요", "갖고 있어요", "녹음 파일이요", "이체 내역이요", "통장 내역 있어요",
      "진단서 있어요", "병원 진단서요", "카톡 대화 캡처요", "상처 사진이요", "제가 찍은 사진 있어요", "사진 몇 장 있어요", "카톡뿐이에요", "CCTV요", "cctv 있어요", "네 카톡이요", "음 문자요",
    ])
      assert.equal(materialReply(message), "have", message);
    for (const message of [
      "없음", "없슴", "없죠", "없지", "없다", "없는 듯", "없는 것 같아요", "업어요", "업음", "없을 거예요", "없을걸요", "자료 없음", "증거 없음", "아무것도 없음", "그런 거 없음",
    ])
      assert.equal(materialReply(message), "lack", message);
    for (const message of ["있을 거예요", "찾아보면 있을 것 같아요", "있을걸요", "있을지도 몰라요", "CCTV가 있을 거예요", "아마 집에 있을 거예요"]) assert.equal(materialReply(message), "defer", message);
    assert.ok(mayHave("찾아보면 있을 것 같아요") && !mayHave("걔가 또 집 앞에 있을 거예요"));
  });

  it("knows that there is some, but none to attach now", () => {
    for (const message of [
      // It cannot be done here and now.
      "지금은 못 올려요", "지금은 안 돼요", "지금은 올리기 어려워요", "지금은 올릴 수 없어요", "여기선 못 올려요", "지금 밖이라서 못 올려요", "회사에 있어서 지금은 안 돼요", "지금 회사라 안 돼요", "차단당해서 못 봐요", "비밀번호를 몰라서 못 열어요",
      // It is not there yet.
      "진단서는 아직 못 받았어요", "cctv는 아직 못 봤어요", "아직 안 찍었어요", "아직 확인 못 했어요", "아직 준비가 안 됐어요", "아직 못 구했어요", "아직 못 찾았어요", "네 근데 지금은 못 올려요",
      // It has to be looked for, asked for or fetched.
      "찾아봐야 해요", "찾아봐야 할 것 같아요", "cctv 확인해 봐야 해요", "병원에 물어봐야 해요", "찾는 중이에요", "모으고 있어요", "준비 중이에요", "진단서 신청했어요", "신청해 뒀어요", "병원에 요청해 놨어요", "진단서 끊으려고요", "진단서는 내일 뗄 거예요",
      // Someone else has it, or it lies somewhere else.
      "경찰에 냈어요", "사진은 경찰서에 제출했어요", "변호사한테 줬어요", "경찰이 가지고 있어요", "동생이 갖고 있어요", "집에 있어요", "사진은 회사에 있어요", "동생 폰에 있어요", "집에 두고 왔어요",
    ])
      assert.ok(notYet(message) && materialReply(message) === "defer", message);
    for (const message of [
      // A matter of its own, whatever has not come yet.
      "아직 돈을 못 받았어요", "월급은 아직 못 받았어요", "근로계약서는 아직 못 받았어요", "아직 못 받았어요", "김민수가 아직 안 갚았어요", "아직도 괴롭혀요", "아직 안 잡혔어요", "경찰이 안 왔어요",
      // Someone and not something, and what was asked of whom.
      "김민수가 집에 있어요", "김민수가 제 휴대폰을 가지고 있어요", "산재 신청했어요", "회사에 휴가를 요청했어요", "경찰에 신고했어요", "진단서를 회사에 제출했어요", "김민수한테 줬어요",
      "무서워서 못 나가요", "어두워서 못 봤어요", "지금은 안 해요", "지금은 학교에 못 가요", "무서워서 잠을 못 자요",
      // At hand.
      "제가 갖고 있어요", "폰에 있어요", "컴퓨터에 있어요", "진단서를 끊었어요", "사진 있어요",
    ])
      assert.ok(!notYet(message), message);
  });

  it("takes what the material is, told by who made or sent it, for the answer", () => {
    for (const message of [
      "김민수가 보낸 문자예요", "자료는 김민수가 보낸 문자예요", "엄마가 찍어 준 사진이에요", "친구가 찍은 영상이요", "사장님이 보낸 카톡이요", "김민수가 쓴 각서예요", "저한테 온 협박 문자예요", "병원에서 받은 진단서예요",
      "그동안 받은 문자들이요", "네 김민수가 저를 때린 영상이에요", "김민수가 보낸 거예요", "제가 찍은 거요", "엄마가 써 준 거예요",
    ])
      assert.ok(describesMaterial(message), message);
    for (const message of [
      // An act, a place and a person are not material, and what is gone cannot be attached.
      "김민수가 문자를 보냈어요", "김민수가 한 거예요", "거기가 병원이에요", "김민수가 일하는 회사예요", "김민수가 지운 문자예요", "지금은 못 보는 영상이에요", "문자예요", "무슨 자료요", "이건 어떤 사진이에요", "제가 아는 형이에요",
    ])
      assert.ok(!describesMaterial(message), message);
  });

  it("knows a question about what counts as material, and that attaching does not work", () => {
    for (const message of ["영수증도 돼요?", "통장 내역도 되나요?", "이런 것도 증거가 돼요?", "사진도 돼요?", "카톡도 되나요", "어떤 게 자료예요?", "동영상도 올릴 수 있어요?", "이것도 돼요?", "카톡 캡처도 증거로 쓸 수 있어요?", "손글씨도 되나요?"])
      assert.ok(asksWhatCounts(message), message);
    for (const message of ["신고하면 돼요?", "이거 해도 돼요?", "고소할 수 있어요?", "사진을 지워도 돼요?", "녹음하면 불법이에요?", "증거는 뭐가 필요해요?", "사진", "카톡이요", "카톡도 자료예요"]) assert.ok(!asksWhatCounts(message), message);
    for (const message of ["올릴 줄 몰라요", "어떻게 올리는지 몰라요", "첨부하는 방법을 모르겠어요", "파일이 안 올라가요", "용량이 커서 안 올라가요", "첨부가 안 돼요"]) assert.ok(cannotAttach(message), message);
    for (const message of ["사진을 안 보내 줬어요", "김민수가 영상을 안 올려요", "월급이 안 올라가요", "연락이 안 돼요", "김민수가 사진을 올렸어요"]) assert.ok(!cannotAttach(message), message);
  });

  it("takes what someone did with a message or a picture for a statement, not for material", () => {
    for (const message of [
      "김민수가 사진을 찍었다고 했어요", "네", "어제요", "회사요", "카톡으로 욕했어요", "문자 보냈어요", "김민수가 카톡으로 협박했어요", "대화했어요", "통화했어요", "증거가 필요해요", "나중에요", "병원에 갔어요", "사진을 보냈어요",
      "영상통화했어요", "월급이 안 들어왔어요",
    ])
      assert.equal(materialReply(message), null, message);
  });
});
