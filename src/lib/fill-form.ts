/**
 * Fills a form from values by field name, the shape `submittedFields` returns. Fields without a
 * value are cleared, so a dialog's form can be reused for the next record. Hidden inputs without one
 * are left alone: they hold what is the same every time, such as the ensemble. File inputs can't be
 * set.
 */
export function fillForm(form: HTMLFormElement, fields: Record<string, string[] | undefined>) {
  for (const el of form.elements) {
    const isInput = el instanceof HTMLInputElement;
    if (!isInput && !(el instanceof HTMLSelectElement) && !(el instanceof HTMLTextAreaElement)) {
      continue;
    }
    if (!el.name) continue;
    if (el.type === "hidden" && !(el.name in fields)) continue;
    const values = fields[el.name] ?? [];
    if (isInput && (el.type === "checkbox" || el.type === "radio")) {
      el.checked = values.includes(el.value);
    } else if (!isInput || el.type !== "file") {
      el.value = values[0] ?? "";
    }
  }
}

function formById(id: string | undefined): HTMLFormElement | null {
  const form = id ? document.getElementById(id) : null;
  return form instanceof HTMLFormElement ? form : null;
}

/**
 * Lets a button fill in a form before its dialog opens, so one dialog can serve every row:
 * `data-fill-form="<form id>"` and `data-fields={JSON.stringify({ songId: [song.id], … })}`,
 * usually next to `data-modal-open`. An element of the dialog with `data-field-text="<field>"` shows
 * that field's value, to say which record it is about.
 */
export function installFillFormHandler(doc: Document) {
  doc.addEventListener("click", (event) => {
    const button = (event.target as Element).closest<HTMLElement>("[data-fill-form]");
    const form = formById(button?.dataset.fillForm);
    if (!button || !form) return;
    const fields: Record<string, string[]> = JSON.parse(button.dataset.fields || "{}");
    fillForm(form, fields);
    const modal = form.closest(".modal");
    for (const el of modal?.querySelectorAll<HTMLElement>("[data-field-text]") ?? []) {
      el.textContent = fields[el.dataset.fieldText!]?.[0] ?? "";
    }
    // What was wrong with the last thing sent doesn't apply to another record.
    modal?.querySelector("[data-rejected-form]")?.remove();
  });
}

/**
 * Fills a rejected form in again as it was sent, from the `data-rejected-form="<form id>"` and
 * `data-fields` of its `FormError`, and opens the dialog or `<details>` it is in.
 */
export function reopenRejectedForm() {
  const rejected = document.querySelector<HTMLElement>("[data-rejected-form]");
  const form = formById(rejected?.dataset.rejectedForm);
  if (!rejected || !form) return;
  fillForm(form, JSON.parse(rejected.dataset.fields || "{}"));
  const modal = form.closest(".modal");
  if (modal) {
    modal.classList.add("is-active");
    return;
  }
  const details = form.closest("details");
  if (details) details.open = true;
  // The form may be far down the page, where nobody would see that it was rejected.
  rejected.scrollIntoView({ block: "center" });
}
