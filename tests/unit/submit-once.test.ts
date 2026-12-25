import { describe, expect, it, vi } from "vitest";
import {
  allowResubmit,
  guardResubmit,
  installSubmitOnceHandler,
} from "../../src/lib/submit-once.ts";

function submitEvent(dataset: Record<string, string> | undefined) {
  const add = vi.fn();
  return {
    target: { dataset } as unknown as EventTarget,
    submitter: { classList: { add } } as unknown as EventTarget,
    preventDefault: vi.fn(),
    stopImmediatePropagation: vi.fn(),
    add,
  };
}

describe("guardResubmit", () => {
  it("lets a marked form through once and blocks it after that", () => {
    const dataset = { submitOnce: "" };
    const first = submitEvent(dataset);
    expect(guardResubmit(first)).toBe(true);
    expect(first.preventDefault).not.toHaveBeenCalled();
    expect(first.add).toHaveBeenCalledWith("is-loading");

    const second = submitEvent(dataset);
    expect(guardResubmit(second)).toBe(false);
    expect(second.preventDefault).toHaveBeenCalled();
    expect(second.stopImmediatePropagation).toHaveBeenCalled();
  });

  it("leaves other forms alone", () => {
    const dataset = {};
    expect(guardResubmit(submitEvent(dataset))).toBe(true);
    expect(guardResubmit(submitEvent(dataset))).toBe(true);
    expect(guardResubmit(submitEvent(undefined))).toBe(true);
  });

  it("listens in the capture phase, ahead of ClientRouter", () => {
    const addEventListener = vi.fn();
    installSubmitOnceHandler({ addEventListener });
    expect(addEventListener).toHaveBeenCalledWith("submit", expect.any(Function), true);
  });

  it("lets a form go again after it failed", () => {
    const remove = vi.fn();
    const event = submitEvent({ submitOnce: "" });
    guardResubmit(event);
    allowResubmit({ ...event, submitter: { classList: { remove } } as unknown as EventTarget });
    expect(remove).toHaveBeenCalledWith("is-loading");
    expect(guardResubmit(event)).toBe(true);
  });
});
