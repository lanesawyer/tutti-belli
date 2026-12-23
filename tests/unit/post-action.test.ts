import { afterEach, describe, expect, it, vi } from "vitest";
import { postAction } from "../../src/lib/post-action.ts";

describe("postAction", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("posts the fields to the action and returns null when it worked", async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetch);

    expect(await postAction("tasks.markComplete", { taskId: "t1", userId: "u1" })).toBeNull();

    const [url, { method, body }] = fetch.mock.calls[0];
    expect([url, method]).toEqual(["/_actions/tasks.markComplete", "POST"]);
    expect(Object.fromEntries(body)).toEqual({ taskId: "t1", userId: "u1" });
  });

  it("words the action's error", async () => {
    const error = { type: "AstroActionError", code: "FORBIDDEN" };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(error, { status: 403 })));
    expect(await postAction("tasks.markComplete", {})).toMatch(/permission/);
  });

  it.each([
    ["the request fails", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["the answer isn't JSON", async () => new Response("<h1>Bad gateway</h1>", { status: 502 })],
  ])("asks to try again when %s", async (_, answer) => {
    vi.stubGlobal("fetch", vi.fn(answer));
    expect(await postAction("tasks.markComplete", {})).toMatch(/connection/);
  });
});
