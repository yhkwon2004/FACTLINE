import assert from "node:assert/strict";

const base = process.env.APP_URL || "http://localhost:3000";
const enter = (cookie = "") => fetch(base + "/api/auth/guest", {
  method: "POST", redirect: "manual",
  headers: { accept: "application/json", "content-type": "application/json", cookie },
  body: JSON.stringify({next:"/vault/cases/new"}),
});
const me = async (cookie) => {
  const response = await fetch(base + "/api/auth/me", {headers:{cookie}});
  assert.equal(response.status, 200);
  return (await response.json()).session;
};
const first = await enter();
assert.equal(first.status, 200);
const {user,next} = await first.json();
assert.equal(user.isGuest, true);
assert.equal(next, "/vault/cases/new");
const cookies = first.headers.getSetCookie();
function cookiePair(name) {
  const cookie = cookies.find(item => item.startsWith(name + "="));
  assert.ok(cookie && cookie.includes("HttpOnly"));
  return cookie.split(";")[0];
}
const session = cookiePair("factline_session");
const device = cookiePair("eumlog_guest_return");
assert.equal((await me(session)).userId, user.id);
assert.equal(await me(device), null);
assert.ok(!(await fetch(base + "/api/private/migrate", {headers:{cookie:session}})).ok);
const exit = await fetch(base + "/api/auth/logout", {
  method:"POST", headers:{accept:"application/json", cookie:session}, redirect:"manual",
});
assert.equal(exit.status, 200);
assert.ok(exit.headers.getSetCookie().some(value => value.startsWith("factline_session=;")));
assert.ok(!exit.headers.getSetCookie().some(value => value.startsWith("eumlog_guest_return=")));
assert.equal(await me(""), null);
assert.equal((await (await enter(device)).json()).user.id, user.id);
assert.notEqual((await (await enter()).json()).user.id, user.id);
const [a,b] = await Promise.all([1,2].map(() => fetch(base + "/api/auth/google/config")));
const configs = await Promise.all([a.json(),b.json()]);
if (configs[0].configured) {
  assert.notEqual(configs[0].nonce, configs[1].nonce);
  assert.ok(a.headers.getSetCookie()[0].split("=")[0] !== b.headers.getSetCookie()[0].split("=")[0]);
}
console.log("PASS guest entry, member-only access, exit, same-browser return and fresh guest isolation");
console.log(configs[0].configured ? "PASS independent Google tab challenges" : "Google is not configured in this environment");
