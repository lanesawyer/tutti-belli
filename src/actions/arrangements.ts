import { defineAction, ActionError } from "astro:actions";
import { z } from "astro/zod";
import {
  addArrangementComment,
  approveArrangement,
  canReviewArrangements,
  declineArrangement,
  deleteArrangement,
  getArrangementById,
  getArrangementFileWithAccess,
  getArrangementPermissions,
  setArrangementReviewGroup,
} from "@lib/arrangements";
import { getEnsembleAccess } from "@lib/ensemble";
import { assertEnsembleAdmin, assertInEnsemble } from "./utils";

type User = { id: string; role: string };

async function assertCanReview(ensembleId: string, user: User) {
  if (!(await canReviewArrangements(ensembleId, user))) {
    throw new ActionError({ code: "FORBIDDEN" });
  }
}

async function assertEnsembleAccess(ensembleId: string, user: User) {
  if (!(await getEnsembleAccess(user, ensembleId))) throw new ActionError({ code: "FORBIDDEN" });
}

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
      // Whoever can open the file can comment on it.
      if (!(await getArrangementFileWithAccess(versionId, user))) {
        throw new ActionError({ code: "FORBIDDEN" });
      }
      await addArrangementComment(versionId, user.id, content);
    },
  }),

  approve: defineAction({
    accept: "form",
    input: z.object({ ensembleId: z.string(), arrangementId: z.string(), versionId: z.string() }),
    handler: async ({ ensembleId, arrangementId, versionId }, context) => {
      const user = context.locals.user;
      if (!user) throw new ActionError({ code: "UNAUTHORIZED" });
      await assertCanReview(ensembleId, user);
      await assertInEnsemble("arrangement", arrangementId, ensembleId);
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
    input: z.object({ ensembleId: z.string(), arrangementId: z.string() }),
    handler: async ({ ensembleId, arrangementId }, context) => {
      const user = context.locals.user;
      if (!user) throw new ActionError({ code: "UNAUTHORIZED" });
      await assertCanReview(ensembleId, user);
      await assertInEnsemble("arrangement", arrangementId, ensembleId);
      const { error } = await declineArrangement(arrangementId);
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
      await assertInEnsemble("arrangement", arrangementId, ensembleId);
      const arrangement = await getArrangementById(arrangementId);
      if (!arrangement) throw new ActionError({ code: "NOT_FOUND" });
      if (!(await getArrangementPermissions(arrangement, user)).canDelete) {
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
