import { describe, expect, it } from "vitest";
import {
  createEquipment,
  deleteEquipment,
  getEnsembleEquipment,
  updateEquipment,
} from "@lib/equipment";
import { createEnsemble, createUser } from "./fixtures.ts";

async function setup() {
  const admin = await createUser();
  return { a: await createEnsemble(admin.id), b: await createEnsemble(admin.id) };
}

describe("equipment", () => {
  it("lists an ensemble's own equipment by name, whatever the case", async () => {
    const { a, b } = await setup();
    await createEquipment(a.id, { name: "XLR cable", quantity: 6 });
    await createEquipment(a.id, { name: "laptop" });
    await createEquipment(a.id, { name: "Keyboard" });
    await createEquipment(b.id, { name: "Drum kit" });

    const equipment = await getEnsembleEquipment(a.id);
    expect(equipment.map((item) => item.name)).toEqual(["Keyboard", "laptop", "XLR cable"]);
    expect(equipment[0]).toMatchObject({ quantity: 1, condition: "good", location: null });
  });

  it("changes and deletes only the one it is given", async () => {
    const { a } = await setup();
    await createEquipment(a.id, { name: "Keyboard" });
    await createEquipment(a.id, { name: "Laptop" });
    const [keyboard, laptop] = await getEnsembleEquipment(a.id);

    await updateEquipment(keyboard.id, { name: "Keyboard", condition: "missing", notes: "Gone?" });
    expect(await getEnsembleEquipment(a.id)).toEqual([
      { ...keyboard, condition: "missing", notes: "Gone?" },
      laptop,
    ]);

    await deleteEquipment(keyboard.id);
    expect(await getEnsembleEquipment(a.id)).toEqual([laptop]);
  });
});
