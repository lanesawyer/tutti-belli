import { defineAction, ActionError } from "astro:actions";
import { z } from "astro/zod";
import {
  addArrangementComment,
  approveArrangement,
  canReviewArrangements,
  declineArrangement,
  deleteArrangement,
  getArrangementById,
  getArrangementByVersion,
  getArrangementPermissions,
  reopenArrangement,
  setArrangementReviewGroup,
  updateArrangement,
} from "@lib/arrangements";
import { getEnsembleAccess } from "@lib/ensemble";
import { assertEnsembleAdmin, assertInEnsemble, assertPartsInEnsemble } from "./utils";

type User = { id: string; role: string };

/** The caller may decide on this arrangement, and it belongs to the ensemble in the form. */
async function assertCanDecide(ensembleId: string, arrangementId: string, user: User) {
  if (!(await canReviewArrangements(ensembleId, user))) {
    throw new ActionError({ code: "FORBIDDEN" });
  }
  const permissions = await arrangementPermissions(ensembleId, arrangementId, user);
  if (!permissions.canDecide) {
    throw new ActionError({
      code: "FORBIDDEN",
      message: "Someone else has to review your own arrangement.",
    });
  }
}

async function arrangementPermissions(ensembleId: string, arrangementId: string, user: User) {
  await assertInEnsemble("arrangement", arrangementId, ensembleId);
  const arrangement = await getArrangementById(arrangementId);
  if (!arrangement) throw new ActionError({ code: "NOT_FOUND" });
  return getArrangementPermissions(arrangement, user);
}

async function assertEnsembleAccess(ensembleId: string, user: User) {
  if (!(await getEnsembleAccess(user, ensembleId))) throw new ActionError({ code: "FORBIDDEN" });
}

const blankAsUnset = (value: unknown) => (value === "" ? undefined : value);

// Submitting an arrangement and uploading a new version carry large files, which actions reject,
// so they are API routes: see src/pages/ensembles/[id]/arrangements/.
export const arrangements = {
  comment: defineAction({
    accept: "form",
    input: z.object({
      ensembleId: z.string(),
      versionId: z.string(),
      content: z.string().trim().min(1, "Feedback can't be empty."),
    }),
    handler: async ({ ensembleId, versionId, content }, context) => {
      const user = context.locals.user;
      if (!user) throw new ActionError({ code: "UNAUTHORIZED" });
      await assertEnsembleAccess(ensembleId, user);
      await assertInEnsemble("arrangementVersion", versionId, ensembleId);
      const arrangement = await getArrangementByVersion(versionId);
      if (!arrangement) throw new ActionError({ code: "NOT_FOUND" });
      if (!(await getArrangementPermissions(arrangement, user)).canView) {
        throw new ActionError({ code: "FORBIDDEN" });
      }
      await addArrangementComment(versionId, user.id, content);
    },
  }),

  update: defineAction({
    accept: "form",
    input: z.object({
      ensembleId: z.string(),
      arrangementId: z.string(),
      title: z.string().trim().min(1, "A title is required."),
      composer: z.string().optional(),
      arranger: z.string().optional(),
      runTimeMinutes: z.preprocess(blankAsUnset, z.coerce.number().int().min(0).default(0)),
      runTimeSeconds: z.preprocess(blankAsUnset, z.coerce.number().int().min(0).max(59).default(0)),
      parts: z.array(z.string()).optional(),
      notes: z.string().optional(),
    }),
    handler: async ({ ensembleId, arrangementId, ...details }, context) => {
      const user = context.locals.user;
      if (!user) throw new ActionError({ code: "UNAUTHORIZED" });
      await assertEnsembleAccess(ensembleId, user);
      if (!(await arrangementPermissions(ensembleId, arrangementId, user)).canEdit) {
        throw new ActionError({ code: "FORBIDDEN" });
      }
      await assertPartsInEnsemble(details.parts ?? [], ensembleId);
      const { error } = await updateArrangement(arrangementId, details);
      if (error) throw new ActionError({ code: "BAD_REQUEST", message: error });
    },
  }),

  approve: defineAction({
    accept: "form",
    input: z.object({ ensembleId: z.string(), arrangementId: z.string(), versionId: z.string() }),
    handler: async ({ ensembleId, arrangementId, versionId }, context) => {
      const user = context.locals.user;
      if (!user) throw new ActionError({ code: "UNAUTHORIZED" });
      await assertCanDecide(ensembleId, arrangementId, user);
      await assertInEnsemble("arrangementVersion", versionId, ensembleId);
      const result = await approveArrangement(arrangementId, versionId, user.id);
      if (result.error !== undefined) {
        throw new ActionError({ code: "BAD_REQUEST", message: result.error });
      }
      return { songId: result.songId };
    },
  }),

  decline: defineAction({
    accept: "form",
    input: z.object({
      ensembleId: z.string(),
      arrangementId: z.string(),
      reason: z.string().trim().min(1, "Give a reason so the submitter knows what to change."),
    }),
    handler: async ({ ensembleId, arrangementId, reason }, context) => {
      const user = context.locals.user;
      if (!user) throw new ActionError({ code: "UNAUTHORIZED" });
      await assertCanDecide(ensembleId, arrangementId, user);
      const { error } = await declineArrangement(arrangementId, user.id, reason);
      if (error) throw new ActionError({ code: "BAD_REQUEST", message: error });
    },
  }),

  reopen: defineAction({
    accept: "form",
    input: z.object({ ensembleId: z.string(), arrangementId: z.string() }),
    handler: async ({ ensembleId, arrangementId }, context) => {
      const user = context.locals.user;
      if (!user) throw new ActionError({ code: "UNAUTHORIZED" });
      await assertCanDecide(ensembleId, arrangementId, user);
      const { error } = await reopenArrangement(arrangementId, user.id);
      if (error) throw new ActionError({ code: "BAD_REQUEST", message: error });
    },
  }),

  // Admins can delete any arrangement; submitters can withdraw their own until it's approved.
  delete: defineAction({
    accept: "form",
    input: z.object({ ensembleId: z.string(), arrangementId: z.string() }),
    handler: async ({ ensembleId, arrangementId }, context) => {
      const user = context.locals.user;
      if (!user) throw new ActionError({ code: "UNAUTHORIZED" });
      await assertEnsembleAccess(ensembleId, user);
      if (!(await arrangementPermissions(ensembleId, arrangementId, user)).canDelete) {
        throw new ActionError({ code: "FORBIDDEN" });
      }
      await deleteArrangement(arrangementId);
    },
  }),

  setReviewGroup: defineAction({
    accept: "form",
    input: z.object({ ensembleId: z.string(), groupId: z.string().optional() }),
    handler: async ({ ensembleId, groupId }, context) => {
      const user = context.locals.user;
      if (!user) throw new ActionError({ code: "UNAUTHORIZED" });
      await assertEnsembleAdmin(ensembleId, user);
      if (groupId) await assertInEnsemble("group", groupId, ensembleId);
      await setArrangementReviewGroup(ensembleId, groupId || null);
    },
  }),
};
