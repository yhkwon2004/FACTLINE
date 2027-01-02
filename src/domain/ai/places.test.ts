import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { placeIn } from "./places";

describe("the place a statement tells", () => {
  const places = (rows: Record<string, string | null>) => {
    for (const [text, place] of Object.entries(rows)) assert.equal(placeIn(text), place, text);
  };

  it("reads the words people of every age use for a place", () => {
    places({
      "학교에서 김민수가 저를 때렸어요": "학교", "수학학원에서 친구가 제 가방을 숨겼어요": "수학학원", "자취방에서 룸메이트가 돈을 훔쳤어요": "자취방", "군대에서 선임이 저를 때렸어요": "군대",
      "물류센터에서 반장이 욕을 했어요": "물류센터", "지하철에서 누가 저를 만졌어요": "지하철", "횡단보도에서 차가 저를 쳤어요": "횡단보도", "요양원에서 요양보호사가 어머니를 밀쳤어요": "요양원",
      "경로당에서 옆집 사람이 욕을 했어요": "경로당", "길에서 모르는 사람이 때렸어요": "길", "부산에서 그 사람이 저를 때렸어요": "부산", "밭에서 이웃이 저를 밀쳤어요": "밭",
    });
  });

  it("keeps the whole name of it: whose it is, which floor and which side", () => {
    places({
      "우리 집 앞에서 소리를 질렀어요": "우리 집 앞", "어제 집에서 맞았어요": "집", "친구 집에서 친구 형이 저를 때렸어요": "친구 집", "팀장 차에서 팀장이 제 손을 잡았어요": "팀장 차",
      "김민수가 집에서 저를 때렸어요": "집", "본사 3층 회의실에서 팀장이 소리를 질렀어요": "본사 3층 회의실", "지하 1층 주차장에서 이웃이 저를 밀쳤어요": "지하 1층 주차장",
      "우리집에서 김민수가 저를 때렸어요": "우리집", "고깃집에서 손님이 저를 밀쳤어요": "고깃집", "할머니집에서 삼촌이 저를 때렸어요": "할머니집",
      "강남역 2번 출구 앞에서 모르는 사람이 때렸어요": "강남역 2번 출구 앞", "회사 근처 식당에서 부장이 제 어깨를 만졌어요": "회사 근처 식당",
    });
  });

  it("reads where one went, what was done online and what was done over the phone", () => {
    places({
      "학교에 갔는데 김민수가 저를 때렸어요": "학교", "집 앞에 찾아와서 소리를 질렀어요": "집 앞", "친구가 인스타에 제 사진을 올렸어요": "인스타", "단톡방에서 제 욕을 했어요": "단톡방",
      "전화로 욕을 했어요": "전화", "카톡으로 협박했어요": "카톡",
      "은행에 돈을 보냈어요": null, "경찰서에 신고했어요": null, "차로 저를 쳤어요": null,
    });
  });

  it("takes no place from what only looks like one, from someone it tells of or from where one came from", () => {
    places({
      "누가 제 가방에서 지갑을 훔쳐 갔어요": null, "제 계좌에서 돈이 빠져나갔어요": null, "그 상황에서 김민수가 저를 때렸어요": null, "우리 지역에서 유명한 사람이 저를 때렸어요": null, "모집에서 떨어졌어요": null,
      "사람들 앞에서 저를 때렸어요": null, "교회 집사님이 돈을 빌려 갔어요": null,
      "길에서 만난 사람이 저를 때렸어요": null, "옆집에 사는 남자가 저를 때렸어요": null, "편의점에서 일하는 형이 저를 때렸어요": null, "저는 카페에서 일하는 학생이에요": null,
      "편의점에서 일하는 중에 손님이 저를 때렸어요": "편의점",
      "회사에서 연락이 왔어요": null, "학교에서 문자를 보냈어요": null, "학교에서 돌아오는 길에 맞았어요": null,
      "회사에서 퇴근하고 집 앞에서 맞았어요": "집 앞", "학교에서 집에 오는 길에 공원에서 맞았어요": "공원", "버스에서 내리다가 넘어졌어요": "버스",
    });
  });
});
