import assert from "node:assert/strict";
import test from "node:test";
import { brought, fitted, held, isClear, leastScale, onScreen, pushed, sees, zoomed, EDGES } from "./diagram-camera";

const size = { width: 800, height: 600 }, still = { x: 0, y: 0, scale: 1 };
const card = (x: number, y: number) => ({ left: x - 90, right: x + 90, top: y - 66, bottom: y + 42 });

test("the whole map stands in the middle, as large as there is room", () => {
  const camera = fitted({ x: 0, y: 0, width: 1504, height: 400 }, size);
  assert.equal(camera.scale, 0.5);
  assert.deepEqual([camera.x, camera.y], [24, 200]);
  // A window that is low or narrow, as on a phone, spares less room round it.
  assert.equal(fitted({ x: 0, y: 0, width: 600, height: 170 }, { width: 750, height: 190 }).scale, 1);
  assert.equal(fitted({ x: 0, y: 0, width: 672, height: 100 }, { width: 356, height: 312 }).scale, 0.5);
  // A small map is not blown up.
  assert.equal(fitted({ x: 0, y: 0, width: 100, height: 100 }, size).scale, 1.4);
});

test("a card is not left under the zoom buttons", () => {
  const box = { x: 0, y: 0, width: 752, height: 552 }, bar = { left: 20, right: 240, top: 535, bottom: 580 }, corner = card(120, 500);
  const free = fitted(box, size, [card(400, 200)], [bar]), clear = fitted(box, size, [corner], [bar]);
  assert.equal(free.scale, 1);
  assert.ok(clear.scale < 1);
  assert.ok(onScreen(corner, clear).bottom < bar.top);
  // Where the width decides how large it is, it only moves up.
  const wide = { x: 0, y: 0, width: 1504, height: 900 };
  assert.equal(fitted(wide, size, [card(200, 890)], [bar]).scale, fitted(wide, size).scale);
});

test("the lowest of several buttons that a card would lie under does not count, the highest does", () => {
  const box = { x: 0, y: 0, width: 752, height: 552 }, left = { left: 20, right: 240, top: 540, bottom: 580 }, right = { left: 615, right: 790, top: 500, bottom: 560 }, corners = [card(120, 500), card(660, 500)];
  const both = fitted(box, size, corners, [left, right]);
  assert.ok(onScreen(corners[1], both).bottom < right.top);
  assert.ok(both.scale < fitted(box, size, corners, [left]).scale);
  // One that nothing lies under changes nothing.
  assert.deepEqual(fitted(box, size, [corners[0]], [left, right]), fitted(box, size, [corners[0]], [left]));
});

test("what can be seen as it is stays where it is", () => {
  const none = { top: 0, right: 0, bottom: 0, left: 0 }, bar = { left: 20, right: 240, top: 535, bottom: 580 };
  assert.equal(isClear(still, card(400, 550), size, none, [bar]), true);
  assert.equal(isClear(still, card(200, 550), size, none, [bar]), false);
  assert.equal(isClear(still, card(80, 300), size, none), false);
  // A panel lies over the right of the window.
  assert.equal(isClear(still, card(400, 300), size, { ...none, right: 300 }), true);
  assert.equal(isClear(still, card(480, 300), size, { ...none, right: 300 }), false);
});

test("the paper moves only as far as it has to for a card to be seen", () => {
  assert.equal(brought(still, card(400, 300), size), still);
  assert.deepEqual(brought(still, card(900, 300), size), { x: -(900 + 90 - (800 - 14)), y: 0, scale: 1 });
  // A panel over the lower half: the card goes above it.
  const over = { ...EDGES, bottom: 320 }, moved = brought(still, card(400, 500), size, over);
  assert.equal(onScreen(card(400, 500), moved).bottom, 600 - 320);
  // One that is larger than the room stands in its middle.
  const large = { left: 0, right: 2000, top: 0, bottom: 100 }, seen = onScreen(large, brought(still, large, size));
  assert.equal(seen.left + seen.right, 800);
});

test("the paper cannot be pushed out of sight, and says when it goes no further", () => {
  const box = { x: 0, y: 0, width: 1000, height: 800 };
  let camera = still, turns = 0;
  for (let next = pushed(camera, 0, -120, box, size); next && turns < 100; next = pushed(camera, 0, -120, box, size)) { camera = next; turns++; }
  assert.equal(camera.y, 140 - 800);
  assert.equal(pushed(camera, 0, -120, box, size), null);
  // A sideways tremble of the fingers does not keep the page from moving on.
  assert.equal(pushed(camera, 2, -120, box, size), null);
  assert.ok(pushed(camera, 0, 120, box, size));
  assert.equal(held({ x: 5000, y: 0, scale: 1 }, box, size).x, 800 - 140);
  // Of a drawing smaller than that all of it stays.
  assert.equal(held({ x: 5000, y: 0, scale: 0.1 }, box, size).x, 800 - 100);
});

test("zooming keeps the place under the pointer and stops at a size that can still be found", () => {
  const box = { x: 0, y: 0, width: 1504, height: 400 }, least = leastScale(box, size), at = { x: 300, y: 200 };
  assert.equal(least, 0.25);
  const near = zoomed({ x: 10, y: 20, scale: 0.8 }, 1.25, at, least);
  assert.equal(near.scale, 1);
  assert.ok(Math.abs((at.x - near.x) / near.scale - (at.x - 10) / 0.8) < 1e-9);
  assert.equal(zoomed(still, 0.001, at, least).scale, 0.25);
  // A map of many cards is shown smaller than that at first; it does not jump up when it is made smaller.
  assert.equal(zoomed({ x: 0, y: 0, scale: 0.05 }, 0.5, at, 0.25).scale, 0.05);
  assert.equal(zoomed(still, 100, at, least).scale, 2.5);
  assert.ok(leastScale({ x: 0, y: 0, width: 20000, height: 9000 }, size) < 0.05);
});

test("a card counts as seen while its middle is in the window", () => {
  assert.equal(sees(still, card(790, 300), size), true);
  assert.equal(sees(still, card(810, 300), size), false);
});
