import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TooManyAttempts, clientAddressOf, createAttemptLimits } from "./AttemptLimits";

describe("sign-in attempt limits", () => {
  it("stops the ninth try at one account and lets one more through every two minutes", () => {
    let now = 0;
    const limits = createAttemptLimits(() => now);
    for (let i = 0; i < 8; i++) limits.count("login", "someone@example.com", "203.0.113.5");
    assert.throws(() => limits.count("login", "someone@example.com", "203.0.113.5"), TooManyAttempts);
    // Another spelling of the same address is the same account; another account is not affected.
    assert.throws(() => limits.count("login", " Someone@Example.com ", "203.0.113.9"), TooManyAttempts);
    limits.count("login", "other@example.com", "203.0.113.5");
    now += 2 * 60_000;
    limits.count("login", "someone@example.com", "203.0.113.5");
    assert.throws(() => limits.count("login", "someone@example.com", "203.0.113.5"), TooManyAttempts);
  });
  it("stops an address that keeps trying new accounts, without locking out other addresses", () => {
    const limits = createAttemptLimits(() => 0);
    for (let i = 0; i < 30; i++) limits.count("register", `person${i}@example.com`, "203.0.113.7");
    assert.throws(() => limits.count("register", "person30@example.com", "203.0.113.7"), TooManyAttempts);
    limits.count("register", "person30@example.com", "203.0.113.8");
    // Signing in is counted apart from signing up.
    limits.count("login", "person0@example.com", "203.0.113.7");
  });
  it("reads the first address the host reports", () => {
    assert.equal(clientAddressOf(new Headers({ "x-forwarded-for": "203.0.113.5, 10.0.0.1" })), "203.0.113.5");
    assert.equal(clientAddressOf(new Headers()), undefined);
  });
});
