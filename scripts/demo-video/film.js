// The film as a function of time: renderAt(t) puts every element where it is at second t.
// Nothing here runs on a clock, so each frame can be drawn and captured on its own.
const VIEW = { w: 1168, h: 730 }, SRC = { w: 1280, h: 800 }, ASPECT = VIEW.w / VIEW.h;
const DURATION = 57.6;
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const lerp = (a, b, k) => a + (b - a) * k;
const easeInOut = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
const easeOut = (x) => 1 - Math.pow(1 - x, 3);
const ramp = (t, a, b) => clamp01((t - a) / (b - a));
/** 0 → 1 over `fade` seconds after `from`, back to 0 over `fade` seconds before `to`. */
const window01 = (t, from, to, fade = 0.4) => Math.min(ramp(t, from, from + fade), 1 - ramp(t, to - fade, to));
const $ = (id) => document.getElementById(id);

let M, BASE, SHOTS;
const box = (frame, name) => {
  const found = M.frames[frame]?.boxes[name];
  if (!found) throw new Error(`no box ${name} on ${frame}`);
  return found;
};
const centre = (b) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
const union = (...boxes) => {
  const x = Math.min(...boxes.map((b) => b.x)), y = Math.min(...boxes.map((b) => b.y));
  return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
};
/** The part of the frame the camera shows to hold a box with room around it, in the shape of the view. */
function fit(b, pad = 40, minWidth = 560) {
  let w = Math.max(b.w + pad * 2, (b.h + pad * 2) * ASPECT, minWidth);
  if (w > SRC.w) w = SRC.w;
  const h = w / ASPECT;
  const x = Math.max(0, Math.min(SRC.w - w, b.x + b.w / 2 - w / 2));
  const y = Math.max(0, Math.min(SRC.h - h, b.y + b.h / 2 - h / 2));
  return { x, y, w, h };
}

const COPY = [
  { from: 6.6, to: 12.7, step: 0, tag: "01 · 대화로 기록", head: "있었던 일을\n말하듯 적으세요", sub: "녹음이나 자료가 없어도\n글로 먼저 남길 수 있습니다." },
  { from: 12.7, to: 17.0, step: 0, tag: "01 · 대화로 기록", head: "문장은 그대로,\n육하원칙으로", sub: "누가·언제·어디서·무엇을·어떻게·왜.\n모든 칸은 내가 쓴 표현 그대로입니다." },
  { from: 17.0, to: 24.6, step: 1, tag: "02 · 증거 연결", head: "가진 자료와\n기록을 대조합니다", sub: "인물·금액·날짜가 맞는지 확인해\n기록의 근거로 연결합니다." },
  { from: 24.6, to: 31.6, step: 2, tag: "03 · 날짜 선택", head: "기억나는 날짜는\n달력에서 바로", sub: "문장 밖에서 확인한 내용은\n따로 표시해 구분합니다." },
  { from: 31.6, to: 39.2, step: 3, tag: "04 · 관계도", head: "‘나’를 중심으로\n관계를 그립니다", sub: "가해자·피해자·증인·증거.\n역할과 사진은 내가 직접 고릅니다." },
  { from: 39.2, to: 44.1, step: 3, tag: "04 · 관계도", head: "관계는 색으로,\n근거는 선 위에", sub: "선마다 원문의 표현과\n날짜·금액이 그대로 붙습니다." },
  { from: 44.1, to: 48.7, step: 4, tag: "05 · 타임라인", head: "상담 전에,\n시간순으로 한 번에", sub: "글 기록과 연결한 증거를\n함께 정리해 가져갑니다." },
];
const FEATURE = { from: 6.4, to: 48.9 };

function buildShots() {
  const typed = M.c1_typing, typeFrom = 7.5, typeTo = 10.5;
  const typing = Array.from({ length: typed }, (_, i) => ({ at: typeFrom + ((typeTo - typeFrom) * i) / (typed - 1), name: `c1_type_${String(i).padStart(2, "0")}` }));
  const card = box("c1_card", "card"), six = box("c1_card", "six"), chips = box("c1_card", "chips"), yes = box("c1_card", "yes");
  const offer = union(box("c1_offer", "bubble"), box("c1_offer", "chips")), link = box("c1_offer", "yes");
  const linked = box("c1_linked", "card"), support = box("c1_linked", "support");
  const when = box("c2_when", "when"), bubble = box("c2_when", "bubble");
  const date = box("c2_when", "date"), time = box("c2_when", "time"), answer = box("c2_when_time", "answer");
  const dated = box("c2_dated", "card"), datedSix = box("c2_dated", "six");
  const stage = box("m1_start", "stage"), inspector = box("m1_start", "inspector");
  const kim = box("m2_selected", "kim"), roles = box("m2_selected", "roles"), role = box("m2_selected", "role");
  const close = fit(union(box("m1_start", "me"), kim, box("m1_start", "choi")), 70, 700);
  const map = union(box("m8_wide", "me"), box("m8_wide", "kim"), box("m8_wide", "choi"), box("m8_wide", "proof"));
  const pair = fit(union(box("m8_wide", "me"), box("m8_wide", "kim")), 70, 640);
  // The whole map with the legend under it: the legend's entries start at the left edge of the canvas.
  const legend = box("m8_wide", "legend");
  const whole = fit({ x: legend.x + 8, y: map.y, w: 900, h: legend.y + legend.h - map.y }, 16);
  whole.y = legend.y + legend.h + 3 - whole.h;      // the view ends just under the legend
  const first = box("t1_timeline", "first");
  const line = { x: first.x - 30, y: first.y - 150, w: first.w + 60, h: 600 };
  return [
    {
      from: 6.6, where: "대화로 기록", frames: [{ at: 6.6, name: "c1_idle" }, ...typing],
      cam: [{ at: 6.6, rect: fit(box("c1_idle", "composer"), 60) }, { at: 10.6, rect: fit(box("c1_idle", "input"), 60, 800) }],
      key: [10.2, 10.95],
    },
    {
      from: 10.95, where: "대화로 기록", frames: [{ at: 10.95, name: "c1_card" }],
      cam: [{ at: 10.95, rect: fit(card, 40) }, { at: 12.7, rect: fit(card, 40) }, { at: 13.7, rect: fit(six, 40, 660) }, { at: 16.2, rect: fit(six, 40, 660) }, { at: 17.0, rect: fit(union(card, chips), 26) }],
      hl: [{ from: 13.6, to: 16.1, box: six, pad: 7 }],
      cursor: [{ at: 16.7, x: yes.x + 330, y: yes.y - 70 }, { at: 17.6, ...centre(yes) }], clicks: [17.8],
    },
    {
      from: 17.95, where: "대화로 기록", frames: [{ at: 17.95, name: "c1_offer" }],
      cam: [{ at: 17.95, rect: fit(offer, 44) }, { at: 20.3, rect: fit(offer, 30) }],
      cursor: [{ at: 17.95, x: link.x + 300, y: link.y - 130 }, { at: 18.9, x: link.x + 300, y: link.y - 130 }, { at: 19.8, ...centre(link) }], clicks: [20.05],
    },
    {
      from: 20.25, where: "대화로 기록", frames: [{ at: 20.25, name: "c1_linked" }],
      cam: [{ at: 20.25, rect: fit(linked, 34) }, { at: 21.5, rect: fit(linked, 34) }, { at: 22.5, rect: fit(support, 80, 720) }, { at: 24.7, rect: fit(support, 80, 720) }],
      hl: [{ from: 22.4, to: 24.4, box: support, pad: 6 }],
    },
    {
      from: 24.6, where: "대화로 기록", frames: [{ at: 24.6, name: "c2_when" }, { at: 26.2, name: "c2_when_date" }, { at: 27.4, name: "c2_when_time" }],
      cam: [{ at: 24.6, rect: fit(union(bubble, when), 40) }, { at: 25.6, rect: fit(union(bubble, when), 40) }, { at: 28.4, rect: fit(when, 90, 780) }],
      cursor: [{ at: 25.0, x: when.x + when.w - 60, y: when.y + when.h + 60 }, { at: 25.95, ...centre(date) }, { at: 26.5, ...centre(date) }, { at: 27.15, ...centre(time) }, { at: 27.65, ...centre(time) }, { at: 28.3, ...centre(answer) }],
      clicks: [26.15, 27.35, 28.5],
    },
    {
      from: 28.7, where: "대화로 기록", frames: [{ at: 28.7, name: "c2_dated" }],
      cam: [{ at: 28.7, rect: fit(dated, 34) }, { at: 29.5, rect: fit(dated, 34) }, { at: 30.4, rect: fit(datedSix, 40, 660) }, { at: 31.7, rect: fit(datedSix, 40, 660) }],
      hl: [{ from: 30.3, to: 31.5, box: datedSix, pad: 7 }],
    },
    {
      from: 31.6, where: "자료·관계도",
      frames: [{ at: 31.6, name: "m1_start" }, { at: 33.4, name: "m2_selected" }, { at: 34.9, name: "m3_role" }, { at: 36.4, name: "m4_photo" }, { at: 38.1, name: "m5_witness" }],
      cam: [{ at: 31.6, rect: close }, { at: 33.5, rect: close }, { at: 34.3, rect: fit(union(kim, roles), 60, 640) }, { at: 35.4, rect: fit(union(kim, roles), 60, 640) }, { at: 36.1, rect: fit(kim, 120, 600) }, { at: 37.3, rect: fit(kim, 120, 600) }, { at: 38.0, rect: close }, { at: 39.3, rect: close }],
      cursor: [{ at: 32.2, x: kim.x - 60, y: kim.y + kim.h + 120 }, { at: 33.2, ...centre(kim) }, { at: 33.8, ...centre(kim) }, { at: 34.7, ...centre(role) }, { at: 35.35, ...centre(role) }],
      clicks: [33.4, 34.9],
      hl: [{ from: 36.35, to: 37.25, box: box("m4_photo", "kim"), pad: 10 }],
    },
    {
      from: 39.2, where: "자료·관계도", frames: [{ at: 39.2, name: "m8_wide" }],
      cam: [{ at: 39.2, rect: pair }, { at: 40.9, rect: pair }, { at: 42.6, rect: whole }, { at: 44.2, rect: whole }],
    },
    {
      from: 44.1, where: "타임라인", frames: [{ at: 44.1, name: "t1_timeline" }],
      cam: [{ at: 44.1, rect: fit(line, 0, 1000) }, { at: 48.9, rect: fit({ ...line, y: line.y + 190 }, 0, 1000) }],
    },
  ].map((shot, index, all) => ({ ...shot, to: all[index + 1]?.from ?? FEATURE.to }));
}

function at(track, t, ease = easeInOut) {
  if (t <= track[0].at) return track[0];
  for (let i = 1; i < track.length; i++) {
    if (t <= track[i].at) {
      const a = track[i - 1], b = track[i], k = ease(ramp(t, a.at, b.at));
      return { a, b, k };
    }
  }
  return track[track.length - 1];
}
function camera(shot, t) {
  const found = at(shot.cam, t);
  if (!found.a) return found.rect;
  const { a, b, k } = found;
  return { x: lerp(a.rect.x, b.rect.x, k), y: lerp(a.rect.y, b.rect.y, k), w: lerp(a.rect.w, b.rect.w, k), h: lerp(a.rect.h, b.rect.h, k) };
}

const pending = [];
function drawLayer(layer, shot, t, opacity) {
  layer.style.opacity = opacity;
  if (opacity <= 0) return;
  const frame = [...shot.frames].reverse().find((f) => t >= f.at) ?? shot.frames[0];
  const img = layer.querySelector("img"), src = BASE + M.frames[frame.name].file;
  if (img.dataset.src !== src) { img.dataset.src = src; img.src = src; }
  pending.push(img.decode().catch(() => {}));
  const rect = camera(shot, Math.min(Math.max(t, shot.from), shot.to)), scale = VIEW.w / rect.w;
  img.style.transform = `translate(${-rect.x * scale}px, ${-rect.y * scale}px) scale(${scale})`;
  const place = (p) => ({ x: (p.x - rect.x) * scale, y: (p.y - rect.y) * scale });

  const hl = layer.querySelector(".hl"), mark = (shot.hl ?? []).find((h) => t >= h.from - 0.05 && t <= h.to + 0.05);
  if (mark) {
    const k = window01(t, mark.from, mark.to, 0.3), grow = lerp(14, 0, easeOut(ramp(t, mark.from, mark.from + 0.45)));
    const p = place({ x: mark.box.x - mark.pad, y: mark.box.y - mark.pad });
    Object.assign(hl.style, { display: "block", opacity: k, left: p.x - grow + "px", top: p.y - grow + "px", width: (mark.box.w + mark.pad * 2) * scale + grow * 2 + "px", height: (mark.box.h + mark.pad * 2) * scale + grow * 2 + "px" });
  } else hl.style.display = "none";

  const cursor = layer.querySelector(".cursor"), ripple = layer.querySelector(".ripple"), track = shot.cursor;
  if (track && t >= track[0].at - 0.01 && t <= shot.to) {
    const found = at(track, t), point = found.a ? { x: lerp(found.a.x, found.b.x, found.k), y: lerp(found.a.y, found.b.y, found.k) } : found;
    const p = place(point), press = (shot.clicks ?? []).find((c) => t >= c - 0.12 && t <= c + 0.5);
    const down = press !== undefined ? 1 - 0.14 * (1 - Math.abs(ramp(t, press - 0.12, press + 0.12) * 2 - 1)) : 1;
    Object.assign(cursor.style, { display: "block", left: p.x + "px", top: p.y + "px", opacity: ramp(t, track[0].at, track[0].at + 0.25), transform: `scale(${down})` });
    if (press !== undefined && t >= press) {
      const k = ramp(t, press, press + 0.5);
      Object.assign(ripple.style, { display: "block", left: p.x + "px", top: p.y + "px", opacity: 1 - k, transform: `scale(${1 + easeOut(k) * 3.4})` });
    } else ripple.style.display = "none";
  } else { cursor.style.display = "none"; ripple.style.display = "none"; }
}

function setup(manifest, base) {
  M = manifest; BASE = base; SHOTS = buildShots();
  return { duration: DURATION, shots: SHOTS.length };
}

async function renderAt(t) {
  pending.length = 0;
  // Backgrounds: night for the opening and the trust scene, daylight for everything else.
  const hook = window01(t, 0, 3.9, 0.5), trust = window01(t, 48.7, 53.0, 0.5);
  $("navy").style.opacity = 1;
  $("light").style.opacity = Math.min(ramp(t, 3.5, 4.3), 1 - trust);
  $("blob1").style.transform = `translate(${Math.sin(t / 7) * 60}px, ${Math.cos(t / 9) * 40}px)`;
  $("blob2").style.transform = `translate(${Math.cos(t / 8) * 50}px, ${Math.sin(t / 6) * 36}px)`;

  // Opening lines.
  $("hook").style.opacity = hook > 0 ? 1 : 0;
  for (const [id, from] of [["hook1", 0.35], ["hook2", 1.35]]) {
    const k = easeOut(ramp(t, from, from + 0.7)) * (1 - ramp(t, 3.4, 3.9));
    Object.assign($(id).style, { opacity: k, transform: `translateY(${lerp(34, 0, easeOut(ramp(t, from, from + 0.7)))}px)` });
  }

  // Name and promise.
  const logo = window01(t, 4.0, 6.6, 0.4);
  $("logo").style.opacity = logo;
  document.querySelectorAll("#logo .bars span").forEach((bar, i) => { bar.style.transform = `scaleY(${easeOut(ramp(t, 4.05 + i * 0.1, 4.6 + i * 0.1))})`; });
  const word = easeOut(ramp(t, 4.15, 4.8));
  Object.assign(document.querySelector("#logo .word").style, { transform: `translateY(${lerp(26, 0, word)}px)` });
  for (const [selector, from] of [["#logo .ko", 4.5], ["#logo .tag", 4.9]]) {
    const k = easeOut(ramp(t, from, from + 0.6));
    Object.assign(document.querySelector(selector).style, { opacity: k, transform: `translateY(${lerp(22, 0, k)}px)` });
  }

  // Feature scenes.
  const feature = window01(t, FEATURE.from, FEATURE.to, 0.45);
  $("feature").style.opacity = feature;
  if (feature > 0) {
    const enter = easeOut(ramp(t, FEATURE.from, FEATURE.from + 0.9));
    $("win").style.transform = `translateY(${lerp(70, 0, enter)}px) scale(${lerp(0.965, 1, enter)})`;
    const copy = COPY.find((c) => t >= c.from && t < c.to) ?? (t < COPY[0].from ? COPY[0] : COPY[COPY.length - 1]);
    $("tag").textContent = copy.tag; $("head").textContent = copy.head; $("sub").textContent = copy.sub;
    const show = Math.min(ramp(t, copy.from + 0.05, copy.from + 0.5), 1 - ramp(t, copy.to - 0.22, copy.to));
    const first = copy === COPY[0] ? ramp(t, copy.from, copy.from + 0.5) : 1, last = copy === COPY[COPY.length - 1] ? 1 : 0;
    const visible = last ? ramp(t, copy.from + 0.05, copy.from + 0.5) : show;
    ["tag", "head", "sub"].forEach((id, i) => {
      const k = easeOut(clamp01(visible * 1.25 - i * 0.12));
      Object.assign($(id).style, { opacity: k * first, transform: `translateY(${lerp(20, 0, k)}px)` });
    });
    document.querySelectorAll("#dots span").forEach((dot, i) => dot.classList.toggle("on", i <= copy.step));

    const index = Math.max(0, SHOTS.findLastIndex((shot) => t >= shot.from)), shot = SHOTS[index], next = SHOTS[index + 1];
    $("where").textContent = "이음로그 · " + shot.where;
    // The next shot fades in over the last moments of this one.
    const blend = next ? ramp(t, shot.to - 0.28, shot.to) : 0;
    drawLayer($("layerA"), shot, t, 1);
    if (next && blend > 0) drawLayer($("layerB"), next, next.from, easeInOut(blend)); else $("layerB").style.opacity = 0;
    const key = shot.key && t >= shot.key[0] && t <= shot.key[1];
    Object.assign($("key").style, { opacity: key ? window01(t, shot.key[0], shot.key[1], 0.18) : 0, transform: `scale(${key && t > shot.key[0] + 0.3 && t < shot.key[0] + 0.48 ? 0.94 : 1})` });
  }

  // Why it can be trusted.
  $("trust").style.opacity = trust > 0 ? 1 : 0;
  const head = easeOut(ramp(t, 49.0, 49.6)) * (1 - ramp(t, 52.6, 53.0));
  Object.assign($("trustHead").style, { opacity: head, transform: `translateY(${lerp(26, 0, easeOut(ramp(t, 49.0, 49.6)))}px)` });
  document.querySelectorAll("#trust li").forEach((item, i) => {
    const k = easeOut(ramp(t, 49.5 + i * 0.35, 50.1 + i * 0.35));
    Object.assign(item.style, { opacity: k * (1 - ramp(t, 52.6, 53.0)), transform: `translateY(${lerp(40, 0, k)}px)` });
  });

  // Close.
  const outro = ramp(t, 53.0, 53.6) * (1 - ramp(t, DURATION - 0.7, DURATION - 0.1));
  $("outro").style.opacity = outro;
  document.querySelectorAll("#outro .bars span").forEach((bar, i) => { bar.style.transform = `scaleY(${easeOut(ramp(t, 53.1 + i * 0.1, 53.7 + i * 0.1))})`; });
  for (const [selector, from] of [["#outro h2", 53.6], ["#outro .url", 54.1], ["#outro small", 54.6]]) {
    const k = easeOut(ramp(t, from, from + 0.6));
    Object.assign(document.querySelector(selector).style, { opacity: k, transform: `translateY(${lerp(22, 0, k)}px)` });
  }
  // The film ends on the night colour, as it began.
  if (t > DURATION - 0.7) $("light").style.opacity = 1 - ramp(t, DURATION - 0.7, DURATION - 0.1);

  await Promise.all(pending);
  await document.fonts.ready;
}
window.setup = setup;
window.renderAt = renderAt;
