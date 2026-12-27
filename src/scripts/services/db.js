import PouchDB from "pouchdb-browser";

angular.module("financier").provider("db", function () {
  const that = this;

  that.adapter = null;

  this.$get = (Budget, BudgetOpened, budgetManager, $http, $rootScope) => {
    let db, sync, changes;
    const budgetsOpenedApi = budgetsOpened();

    create();

    return {
      budget,
      budgets: budgets(),
      budgetsOpened: budgetsOpenedApi,
      get _pouch() {
        return db;
      },
      destroy,
      sync: {
        start: startSync,
        cancel: cancelSync,
      },
    };

    function cancelSync() {
      if (sync) {
        sync.cancel();
      }

      if (changes) {
        changes.cancel();
      }
    }

    function startSync(dbName, isValidSub) {
      const options = {
        live: true,
        retry: true,
        batch_size: 500,
      };

      cancelSync();

      const host = window.location.host;

      if (isValidSub) {
        sync = db
          .sync(`https://${host}/db/${dbName}`, options)
          .on("paused", function () {
            $rootScope.$apply(() => {
              // user went offline
              $rootScope.$broadcast("syncStatus:update", "complete");
            });
          });
      } else {
        sync = PouchDB.replicate(
          `https://${host}/db/${dbName}`,
          db,
          options,
        ).on("paused", function () {
          $rootScope.$apply(() => {
            // user went offline
            $rootScope.$broadcast("syncStatus:update", "subscription_ended");
          });
        });
      }

      sync
        .on("change", () => {
          $rootScope.$broadcast("syncStatus:update", "syncing");
        })
        .on("active", () => {
          $rootScope.$apply(() => {
            $rootScope.$broadcast("syncStatus:update", "syncing");
          });
          // replicate resumed (e.g. user went back online)
        })
        .on("denied", () => {
          $rootScope.$apply(() => {
            $rootScope.$broadcast("syncStatus:update", "error");
            // a document failed to replicate (e.g. due to permissions)
          });
        })
        .on("complete", () => {
          $rootScope.$broadcast("syncStatus:update", "error");
          // handle complete
        })
        .on("error", (err) => {
          $rootScope.$apply(() => {
            console.log("sync error", err);

            $rootScope.$broadcast("syncStatus:update", "error");
            // handle error
          });
        });

      changes = db
        .changes({
          since: "now",
          live: true,
          include_docs: true,
        })
        .on("change", (change) => {
          // received a change
          $rootScope.$apply(() => {
            $rootScope.$broadcast("pouchdb:change", change);
          });

          if (!change.deleted && BudgetOpened.contains(change.id)) {
            budgetsOpenedApi.resolveConflicts(change.id);
          }
        })
        .on("error", (err) => {
          // handle errors
          console.log("error subscribing to changes feed", err);
        });
    }

    function destroy() {
      cancelSync();

      return db.destroy().then(create);
    }

    function create() {
      db = new PouchDB("financier", {
        adapter: that.adapter,
        size: 50,
        auto_compaction: true,
      });
    }

    function budget(budgetId) {
      return budgetManager(db, budgetId);
    }

    function budgets() {
      function put(budget) {
        return db.put(budget.toJSON()).then((res) => {
          budget._rev = res.rev;
        });
      }

      function get(id) {
        return db.get(`${Budget.prefix}${id}`).then((b) => {
          const budget = new Budget(b);
          budget.subscribe(put);

          return budget;
        });
      }

      function all() {
        return db
          .allDocs({
            include_docs: true /* eslint camelcase:0 */,
            startkey: Budget.startKey,
            endkey: Budget.endKey,
          })
          .then((res) => {
            const budgets = [];
            for (let i = 0; i < res.rows.length; i++) {
              const budget = new Budget(res.rows[i].doc);
              budget.subscribe(put);

              budgets.push(budget);
            }

            return budgets;
          });
      }

      return {
        all,
        put,
        get,
      };
    }

    function budgetsOpened() {
      const MAX_AUTO_RESOLVE_CONFLICTS = 10;
      const resolving = new Map();
      const pending = new Set();

      function parseTs(value) {
        const ts = typeof value === "string" ? Date.parse(value) : NaN;
        return Number.isNaN(ts) ? -Infinity : ts;
      }

      function resolveConflicts(docId) {
        if (resolving.has(docId)) {
          pending.add(docId);
          return resolving.get(docId);
        }

        const targetDb = db;
        const promise = (async () => {
          try {
            for (let attempt = 0; attempt < 3; attempt++) {
              const doc = await targetDb.get(docId, { conflicts: true });
              const conflicts = doc._conflicts;
              if (
                !conflicts ||
                !conflicts.length ||
                conflicts.length > MAX_AUTO_RESOLVE_CONFLICTS
              ) {
                return;
              }

              const openRevs = await targetDb.get(docId, {
                open_revs: conflicts,
              });
              const winnerTs = parseTs(doc.opened);
              let bestOpened = doc.opened;
              let bestTs = winnerTs;

              for (const entry of openRevs) {
                const candidate = entry && entry.ok;
                if (!candidate || candidate._deleted) {
                  continue;
                }
                const ts = parseTs(candidate.opened);
                if (
                  ts > bestTs ||
                  (ts === bestTs &&
                    ts > winnerTs &&
                    candidate.opened > bestOpened)
                ) {
                  bestTs = ts;
                  bestOpened = candidate.opened;
                }
              }

              if (bestTs > winnerTs) {
                const clean = { ...doc, opened: bestOpened };
                delete clean._conflicts;
                try {
                  await targetDb.put(clean);
                } catch (err) {
                  if (err && err.status === 409 && attempt < 2) {
                    continue;
                  }
                  throw err;
                }
              }

              await targetDb.bulkDocs(
                conflicts.map((rev) => ({
                  _id: docId,
                  _rev: rev,
                  _deleted: true,
                })),
              );
              return;
            }
          } catch (err) {
            if (targetDb === db && (!err || err.status !== 404)) {
              console.log("error resolving budget-opened conflicts", err);
            }
          } finally {
            if (resolving.get(docId) === promise) {
              resolving.delete(docId);
            }
            if (pending.delete(docId) && targetDb === db) {
              resolveConflicts(docId);
            }
          }
        })();

        resolving.set(docId, promise);
        return promise;
      }

      async function put(budgetOpened) {
        const payload = { ...budgetOpened.toJSON() };
        delete payload._conflicts;

        if (payload._deleted) {
          for (let attempt = 0; attempt < 3; attempt++) {
            try {
              const doc = await db.get(payload._id, { conflicts: true });
              const conflicts = doc._conflicts || [];
              const revs =
                conflicts.length <= MAX_AUTO_RESOLVE_CONFLICTS
                  ? [...conflicts, doc._rev]
                  : [doc._rev];
              const res = await db.bulkDocs(
                revs.map((rev) => ({
                  _id: payload._id,
                  _rev: rev,
                  _deleted: true,
                })),
              );
              const nonConflictErr = res.find(
                (r) => r && r.error && r.status !== 409,
              );
              if (nonConflictErr) {
                throw nonConflictErr;
              }
              const last = res[res.length - 1];
              if (last && last.ok) {
                budgetOpened._rev = last.rev;
              }
              const conflictErr = res.find(
                (r) => r && r.error && r.status === 409,
              );
              if (!conflictErr) {
                return;
              }
              if (attempt === 2) {
                throw conflictErr;
              }
            } catch (err) {
              if (err && err.status === 404) {
                return;
              }
              throw err;
            }
          }
          return;
        }

        let docToPut = payload;
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            const res = await db.put(docToPut);
            budgetOpened._rev = res.rev;
            return;
          } catch (err) {
            if (!err || err.status !== 409 || attempt === 2) {
              throw err;
            }

            let latest;
            try {
              latest = await db.get(payload._id);
            } catch (getErr) {
              if (getErr && getErr.status === 404) {
                return;
              }
              throw getErr;
            }

            if (parseTs(payload.opened) <= parseTs(latest.opened)) {
              budgetOpened.data = latest;
              return;
            }

            docToPut = { ...latest, opened: payload.opened };
          }
        }
      }

      function get(id) {
        const docId = `${BudgetOpened.prefix}${id}`;
        return db.get(docId, { conflicts: true }).then((doc) => {
          const hasConflicts =
            doc._conflicts &&
            doc._conflicts.length > 0 &&
            doc._conflicts.length <= MAX_AUTO_RESOLVE_CONFLICTS;
          delete doc._conflicts;

          const budgetOpened = new BudgetOpened(doc);
          budgetOpened.subscribe(put);

          if (hasConflicts) {
            resolveConflicts(docId);
          }

          return budgetOpened;
        });
      }

      function all() {
        return db
          .allDocs({
            include_docs: true,
            conflicts: true,
            startkey: BudgetOpened.startKey,
            endkey: BudgetOpened.endKey,
          })
          .then((res) => {
            const budgetsOpened = {};

            for (let i = 0; i < res.rows.length; i++) {
              const doc = res.rows[i].doc;
              const hasConflicts =
                doc._conflicts &&
                doc._conflicts.length > 0 &&
                doc._conflicts.length <= MAX_AUTO_RESOLVE_CONFLICTS;
              delete doc._conflicts;

              const budgetOpened = new BudgetOpened(doc);
              budgetOpened.subscribe(put);

              budgetsOpened[budgetOpened.id] = budgetOpened;

              if (hasConflicts) {
                resolveConflicts(doc._id);
              }
            }

            return budgetsOpened;
          });
      }

      return {
        all,
        put,
        get,
        resolveConflicts,
      };
    }
  };
});
