import { postAction } from "./post-action";

export interface Membership {
  userId: string;
  role?: string | null;
}

/**
 * Runs `ManageMembersDialog`, on a page that has one. Every change is saved as it is made. One that
 * can't be saved is put back and explained, so the dialog always shows what is stored. The page
 * behind it is reloaded on closing if anything changed.
 */
export function initMembershipModal(): void {
  const modal = document.getElementById("members-modal");
  const data = document.getElementById("members-data")?.dataset;
  if (!modal || !data) return;
  // Picks the action (`groups.setMember`) and the field naming what is being edited (`groupId`).
  const kind = data.kind as "group" | "season";
  const ensembleId = data.ensembleId ?? "";
  // Who is in each group or season, by its ID. Kept up to date as changes are saved.
  const memberships: Record<string, Membership[]> = JSON.parse(data.memberships || "{}");
  const errorBox = modal.querySelector<HTMLElement>("[data-membership-error]");
  const rows = [...modal.querySelectorAll<HTMLElement>("[data-user-id]")].map((el) => ({
    userId: el.dataset.userId ?? "",
    checkbox: el.querySelector("input")!,
    roleWrapper: el.parentElement?.querySelector<HTMLElement>(".member-role-select") ?? null,
  }));

  let ownerId = "";
  let changed = false;
  let saving: Promise<void> = Promise.resolve();

  const membershipOf = (userId: string) =>
    (memberships[ownerId] ?? []).find((m) => m.userId === userId);

  function render({ userId, checkbox, roleWrapper }: (typeof rows)[number]) {
    const membership = membershipOf(userId);
    checkbox.checked = membership !== undefined;
    if (!roleWrapper) return;
    roleWrapper.style.display = membership ? "" : "none";
    roleWrapper.querySelector("select")!.value = membership?.role ?? "";
  }

  function showError(message: string | null) {
    if (!errorBox) return;
    errorBox.textContent = message ?? "";
    errorBox.classList.toggle("is-hidden", message === null);
  }

  /** Saves one change, then shows what is now stored for that person. */
  function save(
    row: (typeof rows)[number],
    control: HTMLInputElement | HTMLSelectElement,
    action: string,
    fields: Record<string, string>,
    apply: (members: Membership[]) => Membership[],
  ) {
    control.disabled = true;
    const id = ownerId;
    const request = postAction(`${kind}s.${action}`, {
      ensembleId,
      [`${kind}Id`]: id,
      userId: row.userId,
      ...fields,
    }).then((error) => {
      if (error === null) {
        memberships[id] = apply(memberships[id] ?? []);
        changed = true;
      }
      showError(error);
      control.disabled = false;
      render(row);
    });
    saving = Promise.all([saving, request]).then(() => {});
  }

  document.querySelectorAll<HTMLElement>("[data-members-of]").forEach((btn) => {
    btn.addEventListener("click", () => {
      ownerId = btn.dataset.membersOf ?? "";
      showError(null);
      rows.forEach(render);
    });
  });

  for (const row of rows) {
    const { userId, checkbox, roleWrapper } = row;
    checkbox.addEventListener("change", () => {
      const member = checkbox.checked;
      save(row, checkbox, "setMember", { member: String(member) }, (members) => [
        ...members.filter((m) => m.userId !== userId),
        ...(member ? [{ userId, role: null }] : []),
      ]);
    });

    const select = roleWrapper?.querySelector("select");
    select?.addEventListener("change", () => {
      const role = select.value;
      save(row, select, "setMemberRole", { role }, (members) =>
        members.map((m) => (m.userId === userId ? { ...m, role } : m)),
      );
    });
  }

  modal.addEventListener("click", async (event) => {
    const target = event.target as HTMLElement;
    if (!target.closest("[data-modal-close], .modal-background")) return;
    await saving;
    if (changed) window.location.reload();
  });
}
