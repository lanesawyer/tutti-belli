import { db, eq, sql, Equipment } from "@db";

export type EquipmentCondition = typeof Equipment.$inferSelect.condition;

export type EquipmentDetails = Pick<
  typeof Equipment.$inferInsert,
  "name" | "quantity" | "location" | "condition" | "notes"
>;

export const EQUIPMENT_CONDITIONS = {
  good: { label: "Good", color: "success" },
  needs_repair: { label: "Needs repair", color: "warning" },
  missing: { label: "Missing", color: "danger" },
} as const satisfies Record<EquipmentCondition, { label: string; color: string }>;

export async function getEnsembleEquipment(ensembleId: string) {
  return await db
    .select()
    .from(Equipment)
    .where(eq(Equipment.ensembleId, ensembleId))
    .orderBy(sql`${Equipment.name} collate nocase`)
    .all();
}

export async function createEquipment(ensembleId: string, details: EquipmentDetails) {
  await db.insert(Equipment).values({ id: crypto.randomUUID(), ensembleId, ...details });
}

export async function updateEquipment(equipmentId: string, details: EquipmentDetails) {
  await db.update(Equipment).set(details).where(eq(Equipment.id, equipmentId));
}

export async function deleteEquipment(equipmentId: string) {
  await db.delete(Equipment).where(eq(Equipment.id, equipmentId));
}
