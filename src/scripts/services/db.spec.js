import PouchDB from "pouchdb-browser";

describe("db", function () {
  let db, BudgetOpened;

  beforeEach(
    angular.mock.module("financier", (dbProvider) => {
      dbProvider.adapter = "memory";
    }),
  );

  beforeEach(inject((_db_, _BudgetOpened_) => {
    db = _db_;
    BudgetOpened = _BudgetOpened_;
  }));

  afterEach(async () => {
    await db.destroy();
  });

  it("should return an object", () => {
    expect(typeof db).toBe("object");
  });

  describe("budgets", () => {
    it("should return an object", () => {
      expect(typeof db.budgets).toBe("object");
    });

    it("all() should return empty array", async () => {
      const res = await db.budgets.all();

      expect(Array.isArray(res)).toBe(true);

      expect(res.length).toBe(0);
    });

    it("all() should return budgets", async () => {
      await db._pouch.bulkDocs([
        {
          _id: "budget_1234",
        },
        {
          _id: "budget_2345",
        },
      ]);

      const res = await db.budgets.all();

      expect(res[0].constructor.name).toBe("Budget");
      expect(res[0]._id).toBe("budget_1234");
      expect(res[1]._id).toBe("budget_2345");
    });

    // eslint-disable-next-line vitest/no-commented-out-tests
    // it("put() should add budget", async () => {
    //   const b = new Budget();

    //   await db.budgets.put(b);
    //   const res = await db._pouch.allDocs({
    //     include_docs: true,
    //     startkey: "budget_",
    //     endkey: "budget_\uffff",
    //   });
    //   // expect(res.rows[0].id).toBe(b._id);
    //   expect(res.rows[0].doc).toBe(b.toJSON());
    // });
  });

  describe("budgetsOpened", () => {
    async function seedConflicts(pouch, docId, baseRev, leaves) {
      const baseHash = baseRev.split("-")[1];
      await pouch.bulkDocs(
        leaves.map((leaf) => ({
          _id: docId,
          _rev: `2-${leaf.revSuffix}`,
          _revisions: { start: 2, ids: [leaf.revSuffix, baseHash] },
          ...(leaf.opened !== undefined ? { opened: leaf.opened } : {}),
        })),
        { new_edits: false },
      );
    }

    it("deletes losing conflicts without bumping winner rev when winner is newest", async () => {
      const docId = "budget-opened_b1";
      const base = await db._pouch.put({
        _id: docId,
        opened: "2026-12-01T00:00:00.000Z",
      });
      await seedConflicts(db._pouch, docId, base.rev, [
        { revSuffix: "zzz", opened: "2026-12-06T12:00:00.000Z" },
        { revSuffix: "aaa", opened: "2026-12-05T12:00:00.000Z" },
      ]);

      await db.budgetsOpened.resolveConflicts(docId);

      const after = await db._pouch.get(docId, { conflicts: true });
      expect(after._rev).toBe("2-zzz");
      expect(after.opened).toBe("2026-12-06T12:00:00.000Z");
      expect(after._conflicts).toBeUndefined();
    });

    it("promotes newer opened timestamp from a losing conflict leaf and deletes conflicts", async () => {
      const docId = "budget-opened_b2";
      const base = await db._pouch.put({
        _id: docId,
        opened: "2026-12-01T00:00:00.000Z",
      });
      await seedConflicts(db._pouch, docId, base.rev, [
        { revSuffix: "zzz", opened: "2026-12-02T00:00:00.000Z" },
        { revSuffix: "aaa", opened: "2026-12-06T15:30:00.000Z" },
      ]);

      await db.budgetsOpened.resolveConflicts(docId);

      const after = await db._pouch.get(docId, { conflicts: true });
      expect(after.opened).toBe("2026-12-06T15:30:00.000Z");
      expect(after._conflicts).toBeUndefined();
    });

    it("get() and all() strip _conflicts and trigger resolution", async () => {
      const docId = "budget-opened_b3";
      const base = await db._pouch.put({
        _id: docId,
        opened: "2026-12-01T00:00:00.000Z",
      });
      await seedConflicts(db._pouch, docId, base.rev, [
        { revSuffix: "zzz", opened: "2026-12-06T10:00:00.000Z" },
        { revSuffix: "aaa", opened: "2026-12-02T00:00:00.000Z" },
      ]);

      const record = await db.budgetsOpened.get("b3");
      expect(record.toJSON()._conflicts).toBeUndefined();

      const all = await db.budgetsOpened.all();
      expect(all.b3.toJSON()._conflicts).toBeUndefined();

      await db.budgetsOpened.resolveConflicts(docId);
      const after = await db._pouch.get(docId, { conflicts: true });
      expect(after._conflicts).toBeUndefined();
    });

    it("resolves conflicts cleanly even when open() races with get()'s background resolution", async () => {
      const docId = "budget-opened_open-race";
      const base = await db._pouch.put({
        _id: docId,
        opened: "2026-12-01T00:00:00.000Z",
      });
      // Winning rev ("zzz") is older than losing conflict ("aaa") so resolveConflicts must put()
      await seedConflicts(db._pouch, docId, base.rev, [
        { revSuffix: "zzz", opened: "2026-12-02T00:00:00.000Z" },
        { revSuffix: "aaa", opened: "2026-12-05T00:00:00.000Z" },
      ]);

      const record = await db.budgetsOpened.get("open-race");
      await record.open(new Date("2026-12-06T12:00:00.000Z"));
      await db.budgetsOpened.resolveConflicts(docId);

      const after = await db._pouch.get(docId, { conflicts: true });
      expect(after.opened).toBe("2026-12-06T12:00:00.000Z");
      expect(after._conflicts).toBeUndefined();
    });

    it("put() merges max(opened) on 409 stale _rev without resurrecting deleted docs", async () => {
      const docId = "budget-opened_race";
      const rev1 = await db._pouch.put({
        _id: docId,
        opened: "2026-12-06T10:00:00.000Z",
      });
      await db._pouch.put({
        _id: docId,
        _rev: rev1.rev,
        opened: "2026-12-06T11:00:00.000Z",
      });

      const staleNewer = new BudgetOpened({
        _id: docId,
        _rev: rev1.rev,
        opened: "2026-12-06T12:00:00.000Z",
      });
      await db.budgetsOpened.put(staleNewer);

      const after = await db._pouch.get(docId);
      expect(after.opened).toBe("2026-12-06T12:00:00.000Z");

      const staleOlder = new BudgetOpened({
        _id: docId,
        _rev: rev1.rev,
        opened: "2026-12-06T11:30:00.000Z",
      });
      await db.budgetsOpened.put(staleOlder);
      expect((await db._pouch.get(docId))._rev).toBe(after._rev);
      expect(staleOlder.opened.toISOString()).toBe("2026-12-06T12:00:00.000Z");

      await db._pouch.remove(docId, after._rev);
      await db.budgetsOpened.put(staleNewer);
      await expect(db._pouch.get(docId)).rejects.toMatchObject({ status: 404 });
    });

    it("remove() deletes winner and all conflict leaves without resurrection", async () => {
      const docId = "budget-opened_rm";
      const base = await db._pouch.put({
        _id: docId,
        opened: "2026-12-01T00:00:00.000Z",
      });
      await seedConflicts(db._pouch, docId, base.rev, [
        { revSuffix: "zzz", opened: "2026-12-02T00:00:00.000Z" },
        { revSuffix: "aaa", opened: "2026-12-03T00:00:00.000Z" },
      ]);

      const record = new BudgetOpened({ _id: docId, _rev: "2-zzz" });
      record.subscribe(db.budgetsOpened.put);
      await record.remove();

      await expect(db._pouch.get(docId)).rejects.toMatchObject({ status: 404 });
    });

    it("skips client-side conflict resolution when conflict count exceeds safe threshold", async () => {
      const docId = "budget-opened_many";
      const base = await db._pouch.put({
        _id: docId,
        opened: "2026-12-01T00:00:00.000Z",
      });
      const leaves = Array.from({ length: 12 }, (_, i) => ({
        revSuffix: `rev${String(i).padStart(2, "0")}`,
        opened: `2026-12-${String(i + 2).padStart(2, "0")}T00:00:00.000Z`,
      }));
      await seedConflicts(db._pouch, docId, base.rev, leaves);

      const getSpy = vi.spyOn(db._pouch, "get");
      const bulkSpy = vi.spyOn(db._pouch, "bulkDocs");

      try {
        await db.budgetsOpened.resolveConflicts(docId);
        expect(bulkSpy).not.toHaveBeenCalled();
        expect(
          getSpy.mock.calls.some(([, opts]) => opts && opts.open_revs),
        ).toBe(false);
      } finally {
        getSpy.mockRestore();
        bulkSpy.mockRestore();
      }

      const after = await db._pouch.get(docId, { conflicts: true });
      expect(after._conflicts).toHaveLength(11);
    });

    it("converges two offline devices with 0 conflicts after replication", async () => {
      const peerDb = new PouchDB(`financier-peer-${Date.now()}`, {
        adapter: "memory",
      });

      try {
        const docId = "budget-opened_sync";
        await db._pouch.put({
          _id: docId,
          opened: "2026-12-01T00:00:00.000Z",
        });
        await db._pouch.replicate.to(peerDb);

        const local = await db.budgetsOpened.get("sync");
        await local.open(new Date("2026-12-06T10:00:00.000Z"));

        const peerDoc = await peerDb.get(docId);
        await peerDb.put({ ...peerDoc, opened: "2026-12-06T12:00:00.000Z" });

        await db._pouch.replicate.from(peerDb);
        await db._pouch.replicate.to(peerDb);
        expect(
          (await db._pouch.get(docId, { conflicts: true }))._conflicts,
        ).toHaveLength(1);

        await db.budgetsOpened.resolveConflicts(docId);
        await db._pouch.replicate.to(peerDb);

        const localAfter = await db._pouch.get(docId, { conflicts: true });
        const peerAfter = await peerDb.get(docId, { conflicts: true });
        expect(localAfter.opened).toBe("2026-12-06T12:00:00.000Z");
        expect(localAfter._conflicts).toBeUndefined();
        expect(peerAfter.opened).toBe("2026-12-06T12:00:00.000Z");
        expect(peerAfter._conflicts).toBeUndefined();
        expect(peerAfter._rev).toBe(localAfter._rev);
      } finally {
        await peerDb.destroy();
      }
    });
  });
});
