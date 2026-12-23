import { defineAction } from "astro:actions";
import { z } from "astro/zod";
import { assertEnsembleAdmin, assertInEnsemble, requireUser } from "./utils";
import { createAnnouncement, updateAnnouncement, deleteAnnouncement } from "@lib/announcements";

export const announcements = {
  create: defineAction({
    accept: "form",
    input: z.object({
      ensembleId: z.string(),
      title: z.string().trim().min(1, "Title is required."),
      content: z.string().trim().min(1, "Content is required."),
      postToDiscord: z.enum(["on"]).optional(),
    }),
    handler: async (input, context) => {
      const user = requireUser(context);
      await assertEnsembleAdmin(input.ensembleId, user);
      await createAnnouncement({
        ensembleId: input.ensembleId,
        title: input.title,
        content: input.content,
        createdBy: user.id,
        creatorName: user.name,
        postToDiscord: input.postToDiscord === "on",
      });
    },
  }),

  update: defineAction({
    accept: "form",
    input: z.object({
      ensembleId: z.string(),
      announcementId: z.string(),
      title: z.string().trim().min(1, "Title is required."),
      content: z.string().trim().min(1, "Content is required."),
      postToDiscord: z.enum(["on"]).optional(),
    }),
    handler: async (input, context) => {
      const user = requireUser(context);
      await assertEnsembleAdmin(input.ensembleId, user);
      await assertInEnsemble("announcement", input.announcementId, input.ensembleId);
      await updateAnnouncement({
        announcementId: input.announcementId,
        ensembleId: input.ensembleId,
        title: input.title,
        content: input.content,
        creatorName: user.name,
        postToDiscord: input.postToDiscord === "on",
      });
    },
  }),

  delete: defineAction({
    accept: "form",
    input: z.object({
      ensembleId: z.string(),
      announcementId: z.string(),
    }),
    handler: async (input, context) => {
      const user = requireUser(context);
      await assertEnsembleAdmin(input.ensembleId, user);
      await assertInEnsemble("announcement", input.announcementId, input.ensembleId);
      await deleteAnnouncement(input.announcementId);
    },
  }),
};
