export interface SubmitOnceEvent {
  target: EventTarget | null;
  submitter?: EventTarget | null;
  preventDefault(): void;
  stopImmediatePropagation(): void;
}

/**
 * Lets a form marked `data-submit-once` through the first time and blocks it after that, so
 * clicking again during a slow upload doesn't send it twice. The button shows a spinner. The mark
 * goes away with the form when the response replaces the page.
 */
export function guardResubmit(event: SubmitOnceEvent): boolean {
  const form = event.target as HTMLFormElement | null;
  if (form?.dataset?.submitOnce === undefined) return true;
  if (form.dataset.submitting !== undefined) {
    event.preventDefault();
    event.stopImmediatePropagation();
    return false;
  }
  form.dataset.submitting = "";
  (event.submitter as HTMLElement | null | undefined)?.classList.add("is-loading");
  return true;
}

/** Lets the form of this submit go again, when it failed without leaving the page. */
export function allowResubmit(event: Pick<SubmitOnceEvent, "target" | "submitter">): void {
  delete (event.target as HTMLFormElement).dataset.submitting;
  (event.submitter as HTMLElement | null | undefined)?.classList.remove("is-loading");
}

// Capture phase, to run before ClientRouter's own submit listener. Install after the confirm
// handler, so a cancelled confirm never marks the form.
export function installSubmitOnceHandler(doc: Pick<Document, "addEventListener">): void {
  doc.addEventListener("submit", (event) => guardResubmit(event as SubmitEvent), true);
}
