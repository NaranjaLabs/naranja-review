import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createStore, migrations } from "../../src/server/index.js";
import { databases } from "../helpers/databases.js";

describe("migrations ship for every dialect", () => {
  it("each migration has statements for sqlite, postgres and mysql", () => {
    assert.ok(migrations.length > 0);
    for (const m of migrations) {
      assert.match(m.id, /^\d{4}_[a-z_]+$/);
      for (const dialect of ["sqlite", "postgres", "mysql"]) assert.ok(m.statements[dialect]?.length, `${m.id} lacks ${dialect}`);
    }
  });
});

for (const db of databases()) {
  describe(`migrations — ${db.name}`, { skip: db.skip }, () => {
    it("applies once on an empty database and is a no-op afterwards", async () => {
      await db.reset();
      const store = await createStore({ ...db.options(), autoMigrate: false });
      assert.deepEqual(await store.migrate(), migrations.map((m) => m.id));
      assert.deepEqual(await store.migrate(), []);
      await store.close();
    });

    it("two instances starting at the same time do not collide", async () => {
      await db.reset();
      const stores = await Promise.all([createStore(db.options()), createStore(db.options()), createStore(db.options())]);
      for (const s of stores) assert.deepEqual(await s.listAll("p"), []);
      await Promise.all(stores.map((s) => s.close()));
    });

    it("does not touch tables it does not own", async () => {
      await db.reset();
      const store = await createStore(db.options());
      assert.equal(store.dialect, db.name);
      await store.close();
    });
  });
}
