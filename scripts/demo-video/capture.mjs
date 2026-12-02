// Films the real app with a synthetic case: writes still frames and where things are on them.
//   node scripts/demo-video/capture.mjs <footageDir>      (ORIGIN defaults to the local production server)
// Needs Playwright with Chromium available to Node, and the app running (npm run build, then next start).
// Every name, sentence, file and face in the case is made up here; no real record is used.
import { createRequire } from "node:module"; import { mkdirSync, writeFileSync } from "node:fs";
const { chromium } = createRequire(import.meta.url)("playwright");
const origin = process.env.ORIGIN ?? "http://127.0.0.1:3100", out = process.argv[2];
mkdirSync(out, { recursive: true });
const VIEW = { width: 1280, height: 800 };
// The date and time fields are drawn by the browser in its own language, so the browser itself runs in Korean.
const browser = await chromium.launch({ args: ["--lang=ko-KR"], env: { ...process.env, LANG: "ko_KR.UTF-8", LANGUAGE: "ko" } });
const context = await browser.newContext({ viewport: VIEW, deviceScaleFactor: 2, locale: "ko-KR", timezoneId: "Asia/Seoul" });
const page = await context.newPage();
page.setDefaultTimeout(60000);
const manifest = { view: VIEW, frames: {} };
async function shot(name, boxes = {}) {
  await page.waitForTimeout(350);
  const found = {};
  for (const [key, locator] of Object.entries(boxes)) {
    if (!(await locator.count())) continue;
    const box = await locator.first().boundingBox();
    if (box) found[key] = { x: Math.round(box.x), y: Math.round(box.y), w: Math.round(box.width), h: Math.round(box.height) };
    else console.log("   (no box for", key, "in", name + ")");
  }
  await page.screenshot({ path: `${out}/${name}.jpg`, type: "jpeg", quality: 93 });
  manifest.frames[name] = { file: `${name}.jpg`, boxes: found };
  console.log("shot", name, Object.keys(found).join(","));
}
const unlock = async () => { await page.waitForTimeout(400); if (await page.getByLabel("보관함 암호").count()) { await page.getByLabel("보관함 암호").fill("synthetic-pass-123"); await page.getByRole("button", { name: "보관함 열기" }).click(); await page.waitForTimeout(600); } };
const assistant = () => page.locator("[class*=assistant]");
let n = 0;
const settle = async () => { await assistant().nth(++n - 1).waitFor({ timeout: 60000 }); await page.waitForFunction(() => !document.querySelector("[class*=chat] [role=status]")?.textContent?.match(/정리하고|보관하는 중|대조하고|읽는 중/)); await page.waitForTimeout(250); };
const input = () => page.getByLabel("내 메시지");
const chips = () => page.locator("[class*=chips]");
const chip = (text) => chips().getByRole("button", { name: text });
const cards = () => page.locator("section[aria-label='기록 카드']");
const centre = async (locator, block = "center") => { await locator.first().evaluate((el, block) => el.scrollIntoView({ block, behavior: "instant" }), block); await page.waitForTimeout(200); };

// A synthetic face for the photo scene: an illustration drawn here, nobody's likeness.
const avatar = await (async () => {
  const p = await context.newPage();
  await p.setViewportSize({ width: 320, height: 320 });
  await p.setContent(`<body style="margin:0"><svg xmlns="http://www.w3.org/2000/svg" width="320" height="320" viewBox="0 0 320 320">
    <rect width="320" height="320" fill="#f3c9b8"/><circle cx="160" cy="380" r="170" fill="#3d4a66"/>
    <rect x="138" y="196" width="44" height="50" rx="18" fill="#e8b49a"/><ellipse cx="160" cy="150" rx="62" ry="72" fill="#f0c3aa"/>
    <path d="M94 150 C86 70 150 52 190 66 C232 74 236 120 226 152 C214 118 190 104 150 106 C122 108 104 124 94 150Z" fill="#2c2f3a"/>
    <circle cx="137" cy="156" r="6" fill="#2c2f3a"/><circle cx="185" cy="156" r="6" fill="#2c2f3a"/>
    <path d="M142 190 Q161 202 180 190" fill="none" stroke="#9a5a4a" stroke-width="5" stroke-linecap="round"/></svg></body>`);
  const buffer = await p.screenshot({ clip: { x: 0, y: 0, width: 320, height: 320 } });
  await p.close();
  return buffer;
})();

// Session, vault and a case (not filmed).
await page.goto(origin + "/login", { waitUntil: "networkidle" });
await page.getByRole("button", { name: /게스트로 시작/ }).click();
await page.waitForURL(/\/vault/);
await page.getByLabel("새 보관함 암호").fill("synthetic-pass-123");
await page.getByLabel("보관함 암호 확인").fill("synthetic-pass-123");
await page.getByRole("button", { name: /보관함 만들기/ }).click();
await page.getByRole("heading", { name: "어떤 기록을 남길까요?" }).waitFor();
await page.goto(origin + "/vault/cases/new?start=conversation", { waitUntil: "networkidle" });
await unlock();
await page.getByLabel("사건 이름").fill("빌려준 돈과 그 뒤의 일");
await page.getByRole("button", { name: "만들기" }).click();
await page.waitForURL(/\/vault\/cases\/[0-9a-f-]{36}\/conversation/);
await page.getByRole("heading", { name: "대화로 기록" }).waitFor();
const caseUrl = page.url().replace(/\/conversation.*/, "");

// A stored file first, so the first statement finds something to back it.
{
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), chips().getByRole("button", { name: "자료부터 올릴게요" }).click()]);
  await chooser.setFiles({ name: "이체내역.txt", mimeType: "text/plain", buffer: Buffer.from("이체 내역\n2026년 11월 29일 김민수에게 30만원을 송금했다.\n", "utf8") });
  await settle();
}

// Scene: say it as it happened → the sentence, unchanged, laid out by 육하원칙.
const first = "11월 29일 오후 3시쯤 회사 회의실에서 저는 김민수에게 30만 원을 빌려줬어요.";
await centre(input());
await shot("c1_idle", { input: input(), composer: page.locator("[class*=composer]") });
for (let k = 2, i = 0; k <= first.length + 1; k += 2, i++) {
  await input().fill(first.slice(0, Math.min(k, first.length)));
  await page.waitForTimeout(40);
  await page.screenshot({ path: `${out}/c1_type_${String(i).padStart(2, "0")}.jpg`, type: "jpeg", quality: 93 });
  manifest.frames[`c1_type_${String(i).padStart(2, "0")}`] = { file: `c1_type_${String(i).padStart(2, "0")}.jpg`, boxes: {} };
  manifest.c1_typing = i + 1;
}
await input().press("Enter");
await settle();
await centre(cards().last());
await shot("c1_card", { card: cards().last(), six: cards().last().locator("dl"), quote: cards().last().locator("li b").first(), chips: chips(), yes: chip("네, 기록해 주세요") });
console.log("   card:", (await cards().last().innerText()).replace(/\n+/g, " | ").slice(0, 300));

// Scene: the stored file is offered and linked.
await chip("네, 기록해 주세요").click();
await settle();
await centre(chips(), "end");
await shot("c1_offer", { bubble: assistant().last(), chips: chips(), yes: chip("네, 연결해 주세요") });
console.log("   offer:", (await assistant().last().innerText()).replace(/\n+/g, " | ").slice(0, 300));
await chip("네, 연결해 주세요").click();
await settle();
await centre(cards().first());
await shot("c1_linked", { card: cards().first(), support: cards().first().locator("[class*=support]").first(), head: cards().first().locator("h3") });
console.log("   linked:", (await cards().first().innerText()).replace(/\n+/g, " | ").slice(0, 400));

// Scene: a statement without a date → the calendar answers "when".
const second = "집 앞에서 김민수가 저를 밀쳤어요.";
await input().fill(second);
await input().press("Enter");
await settle();
await chip("네, 기록해 주세요").click();
await settle();
if (await chip("지금은 없어요").count()) { await chip("지금은 없어요").click(); await settle(); }
const when = page.getByRole("group", { name: "달력에서 날짜 고르기" });
await when.waitFor();
await centre(when);
await shot("c2_when", { bubble: assistant().last(), when, date: when.locator("input[type=date]"), time: when.locator("input[type=time]"), answer: when.getByRole("button") });
await when.locator("input[type=date]").fill("2026-12-01");
await shot("c2_when_date", { when, date: when.locator("input[type=date]"), time: when.locator("input[type=time]"), answer: when.getByRole("button") });
await when.locator("input[type=time]").fill("21:00");
await input().focus();
await shot("c2_when_time", { when, date: when.locator("input[type=date]"), time: when.locator("input[type=time]"), answer: when.getByRole("button") });
await when.getByRole("button", { name: "이 날짜로 답하기" }).click();
await settle();
await centre(cards().last());
await shot("c2_dated", { card: cards().last(), six: cards().last().locator("dl") });
console.log("   dated:", (await cards().last().innerText()).replace(/\n+/g, " | ").slice(0, 300));

// A third statement (not filmed) so the map has a witness.
await input().fill("최유나가 그 장면을 봤다고 저에게 말했어요.");
await input().press("Enter");
await settle();
await chip("네, 기록해 주세요").click();
await settle();

// Scene: the map starts from "나".
await page.goto(caseUrl, { waitUntil: "networkidle" });
await unlock();
const editor = page.getByRole("region", { name: "관계도 편집기" });
await editor.locator("g.diagram-node").first().waitFor();
const node = (label) => editor.locator("g.diagram-node", { has: page.locator(`title:text-matches("^${label}( ·|$)")`) });
const inspector = editor.getByRole("complementary", { name: "관계도 속성" });
const mapBoxes = () => ({ editor, stage: editor.locator(".diagram-stage"), inspector, me: node("나"), kim: node("김민수"), choi: node("최유나"), legend: editor.locator(".diagram-legend"), proof: node("이체내역.txt") });
await centre(editor);
console.log("   cards:", (await editor.locator("g.diagram-node > title").allTextContents()).join(" | "));
await shot("m1_start", mapBoxes());
await node("김민수").click();
await shot("m2_selected", { ...mapBoxes(), roles: inspector.getByRole("group", { name: "역할" }), role: inspector.getByRole("group", { name: "역할" }).getByRole("button", { name: "가해자" }) });
await inspector.getByRole("group", { name: "역할" }).getByRole("button", { name: "가해자" }).click();
await shot("m3_role", { ...mapBoxes(), roles: inspector.getByRole("group", { name: "역할" }), silhouettes: inspector.getByRole("group", { name: "실루엣" }), photo: inspector.getByRole("button", { name: "사진 올리기" }) });
await inspector.getByLabel("인물 사진 파일").setInputFiles({ name: "합성-얼굴.png", mimeType: "image/png", buffer: avatar });
await node("김민수").locator("image").waitFor();
await shot("m4_photo", { ...mapBoxes(), photo: inspector.getByRole("button", { name: "다른 사진 올리기" }) });
await node("최유나").click();
await inspector.getByRole("group", { name: "역할" }).getByRole("button", { name: "증인" }).click();
await shot("m5_witness", { ...mapBoxes(), roles: inspector.getByRole("group", { name: "역할" }) });
await inspector.getByRole("button", { name: "선택 해제" }).click();
await shot("m6_starter", { ...mapBoxes(), starter: inspector.locator(".diagram-starter"), files: inspector.getByLabel("보관한 자료를 증거 카드로 추가") });
await inspector.getByLabel("보관한 자료를 증거 카드로 추가").selectOption({ label: "이체내역.txt" });
await inspector.getByRole("button", { name: "선택 해제" }).click();
await editor.getByRole("button", { name: "나 중심" }).first().click();
await editor.getByRole("button", { name: "저장" }).click();
await editor.getByText(/저장됨 · v1/).waitFor();
if (await editor.locator(".diagram-banner.is-notice button").count()) await editor.locator(".diagram-banner.is-notice button").first().click();
await page.waitForTimeout(400);
await centre(editor);
await shot("m7_final", mapBoxes());
// The same map, wide.
await editor.getByRole("button", { name: "전체 화면 편집" }).click();
await page.waitForTimeout(600);
await shot("m8_wide", { stage: editor.locator(".diagram-stage"), legend: editor.locator(".diagram-legend"), me: node("나"), kim: node("김민수"), choi: node("최유나"), proof: node("이체내역.txt") });
await editor.getByRole("button", { name: "전체 화면 닫기" }).click();

// Scene: the timeline.
await page.goto(caseUrl + "/timeline", { waitUntil: "networkidle" });
await unlock();
await page.locator(".device-timeline").waitFor();
await page.waitForTimeout(600);
await centre(page.locator(".device-timeline"), "start");
await shot("t1_timeline", { timeline: page.locator(".device-timeline"), first: page.locator(".device-timeline h2").first(), six: page.locator(".device-timeline dl").first() });
console.log("   timeline:", (await page.locator(".device-timeline").innerText()).replace(/\n+/g, " | ").slice(0, 400));

writeFileSync(`${out}/manifest.json`, JSON.stringify(manifest, null, 1));
await browser.close();
console.log("frames:", Object.keys(manifest.frames).length);
