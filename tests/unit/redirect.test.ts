import { describe, it, expect } from "vitest";
import { emailedRedirectPath, redirectQuery, safeRedirectPath } from "../../src/lib/redirect.ts";

describe("safeRedirectPath", () => {
  it("keeps same-site paths with their query and hash", () => {
    expect(safeRedirectPath("/ensembles")).toBe("/ensembles");
    expect(safeRedirectPath("/ensembles/choir/events?season=2026#next")).toBe(
      "/ensembles/choir/events?season=2026#next",
    );
    expect(safeRedirectPath("/checkin/ABC123")).toBe("/checkin/ABC123");
  });

  it("rejects absolute and protocol-relative URLs", () => {
    for (const redirect of [
      "https://evil.example",
      "http://evil.example/ensembles",
      "//evil.example",
      "//evil.example/ensembles",
      "/\\evil.example",
      "/\t/evil.example",
      "/\n/evil.example",
      "javascript:alert(1)",
      "ensembles",
      " /ensembles",
      "\\evil.example",
      "/\\/evil.example",
      "\\\\evil.example",
      "/\r/evil.example",
      "///evil.example",
      "https:evil.example",
      "https:/evil.example",
      "data:text/html,<script>alert(1)</script>",
      "JaVaScRiPt:alert(1)",
      "mailto:someone@evil.example",
    ]) {
      expect(safeRedirectPath(redirect), JSON.stringify(redirect)).toBeNull();
    }
  });

  it("normalizes same-site paths instead of letting them climb out", () => {
    expect(safeRedirectPath("/../../ensembles")).toBe("/ensembles");
    expect(safeRedirectPath("/ensembles/./choir")).toBe("/ensembles/choir");
  });

  it("keeps a path whose query contains another URL", () => {
    expect(safeRedirectPath("/login?next=https://evil.example")).toBe(
      "/login?next=https://evil.example",
    );
  });

  it("treats missing values as no redirect", () => {
    expect(safeRedirectPath(null)).toBeNull();
    expect(safeRedirectPath(undefined)).toBeNull();
    expect(safeRedirectPath("")).toBeNull();
  });
});

describe("emailedRedirectPath", () => {
  it("lets an invite and a check-in through", () => {
    expect(emailedRedirectPath("/invite/join?code=TEST1234")).toBe("/invite/join?code=TEST1234");
    expect(emailedRedirectPath("/checkin/CHECKIN1")).toBe("/checkin/CHECKIN1");
  });

  it("drops anything a stranger could write a message in", () => {
    for (const redirect of [
      undefined,
      "/ensembles",
      "/invite/join?code=$3000 is waiting",
      "/invite/join?code=TEST1234&note=visit-evil.example",
      "/invite/join?code=TEST1234#visit-evil.example",
      "/invite/join?code=" + "A".repeat(17),
      "/checkin/evil.example",
      "//evil.example/checkin/ABC",
    ]) {
      expect(emailedRedirectPath(redirect), String(redirect)).toBeNull();
    }
  });
});

describe("redirectQuery", () => {
  it("encodes the redirect and other parameters", () => {
    expect(redirectQuery("/invite/join?code=A1")).toBe("?redirect=%2Finvite%2Fjoin%3Fcode%3DA1");
    expect(redirectQuery("/a", { email: "a+b@example.com" })).toBe(
      "?email=a%2Bb%40example.com&redirect=%2Fa",
    );
  });

  it("drops an unsafe or missing redirect", () => {
    expect(redirectQuery("//evil.example")).toBe("");
    expect(redirectQuery(null)).toBe("");
  });
});
