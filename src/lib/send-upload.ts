import { allowResubmit } from "./submit-once";

/** What a route that takes an upload answers with, as JSON. */
export type UploadAnswer =
  /** Where to go next */
  { location: string } | { error: string };

const FAILED = "The upload didn't go through. Check your connection and try again.";
const LOGGED_OUT = "You've been logged out. Log in again in another tab, then try again here.";

export async function sendUpload(url: string, body: FormData): Promise<UploadAnswer> {
  try {
    const response = await fetch(url, { method: "POST", body });
    if (response.redirected && new URL(response.url).pathname === "/login") {
      return { error: LOGGED_OUT };
    }
    const answer: Partial<{ location: string; error: string }> = await response.json();
    if (response.ok && answer.location) return { location: answer.location };
    return { error: answer.error || FAILED };
  } catch {
    return { error: FAILED };
  }
}

/**
 * Sends a dialog's form marked `data-upload` without leaving the page (`upload` on `FormDialog`).
 * A browser can't pick files again by itself, so after an error the form has to stay as it is.
 *
 * Runs in the capture phase, ahead of ClientRouter. Install after the submit-once handler, which
 * stops a second submit from getting here.
 */
export function installUploadHandler(doc: Document, navigate: (href: string) => void) {
  doc.addEventListener(
    "submit",
    async (event) => {
      const form = event.target;
      if (!(form instanceof HTMLFormElement) || form.dataset.upload === undefined) return;
      event.preventDefault();
      const modal = form.closest(".modal");
      const problem = modal?.querySelector<HTMLElement>("[data-upload-error]");
      problem?.classList.add("is-hidden");

      const answer = await sendUpload(form.action, new FormData(form));
      // They may have gone to another page in the meantime.
      if (!form.isConnected) return;
      if ("location" in answer) {
        navigate(answer.location);
        return;
      }
      allowResubmit(event);
      modal?.classList.add("is-active");
      if (!problem) return;
      problem.textContent = answer.error;
      problem.classList.remove("is-hidden");
      problem.scrollIntoView({ block: "nearest" });
    },
    true,
  );
}
