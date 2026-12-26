import { defineAction } from "astro:actions";
import { z } from "astro/zod";
import { createEquipment, deleteEquipment, updateEquipment } from "@lib/equipment";
import { assertEnsembleAdmin, assertInEnsemble, requireUser } from "./utils";

const details = {
  name: z.string().trim().min(1, "Name is required."),
  quantity: z.coerce
    .number()
    .int("Quantity must be a whole number.")
    .min(1, "Quantity must be at least 1.")
    .default(1),
  location: z.string().optional(),
  condition: z.enum(["good", "needs_repair", "missing"]).default("good"),
  notes: z.string().optional(),
};

/** Text that was left empty is saved as none. */
function withoutEmptyText<T extends { location?: string; notes?: string }>(input: T) {
  return {
    ...input,
    location: input.location?.trim() || null,
    notes: input.notes?.trim() || null,
  };
}

export const equipment = {
  create: defineAction({
    accept: "form",
    input: z.object({ ensembleId: z.string(), ...details }),
    handler: async ({ ensembleId, ...input }, context) => {
      const user = requireUser(context);
      await assertEnsembleAdmin(ensembleId, user);
      await createEquipment(ensembleId, withoutEmptyText(input));
    },
  }),

  update: defineAction({
    accept: "form",
    input: z.object({ ensembleId: z.string(), equipmentId: z.string(), ...details }),
    handler: async ({ ensembleId, equipmentId, ...input }, context) => {
      const user = requireUser(context);
      await assertEnsembleAdmin(ensembleId, user);
      await assertInEnsemble("equipment", equipmentId, ensembleId);
      await updateEquipment(equipmentId, withoutEmptyText(input));
    },
  }),

  delete: defineAction({
    accept: "form",
    input: z.object({ ensembleId: z.string(), equipmentId: z.string() }),
    handler: async ({ ensembleId, equipmentId }, context) => {
      const user = requireUser(context);
      await assertEnsembleAdmin(ensembleId, user);
      await assertInEnsemble("equipment", equipmentId, ensembleId);
      await deleteEquipment(equipmentId);
    },
  }),
};
