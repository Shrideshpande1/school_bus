/**
 * Restore the hand-built tenant that `npm run seed -- --fresh` dropped.
 *
 * Narrow on purpose, in two different senses.
 *
 * It names the school it restores rather than trying to work out which tenants
 * are "missing" by comparing the oplog against the live database — an earlier
 * version did that and got it wrong, reporting the freshly seeded school as
 * lost. For a recovery that is not a risk worth running.
 *
 * And it reads the oplog in short, time-bounded windows rather than in one
 * pass. Matching `o.applyOps.o.schoolId` means looking inside an array on
 * nearly two million documents; asked as a single query that takes long enough
 * that the driver's own heartbeat times out, the topology is declared
 * unreachable, and — on this machine — mongod ends up wedged badly enough that
 * Docker cannot signal it. A `ts` range is the one thing the oplog is built to
 * seek on, so each window is a short query and the server is never tied up.
 *
 * What it restores:
 *   - Battewar Pre Primary (SCH-F8B46G) and every record belonging to it
 *   - shri@gmail.com, a parent on an older generation of the demo school
 *
 * Each document is replayed from its insert and then walked forward through
 * its updates, so it lands as it last stood — final password, final status —
 * not as it was first created. Documents whose `_id` already exists are
 * skipped: this only ever adds.
 *
 *   node --env-file=.env recover-oplog.mjs            report
 *   node --env-file=.env recover-oplog.mjs --apply    write
 */
import mongoose from 'mongoose';

const APPLY = process.argv.includes('--apply');
const OPLOG = 'mongodb://127.0.0.1:27017/local?directConnection=true';

/** The tenant to bring back, by the id the audit log named. */
const SCHOOL_ID = '6ac3ca033b03c48e0356908b';

/** Orphans worth keeping: accounts on tenants that are not coming back. */
const ALSO_USERS = ['shri@gmail.com'];

/** Transient by nature. Restoring a dead session or an old log helps nobody. */
const SKIP = new Set(['sessions', 'auditLogs', 'securityLogs', 'notifications', 'errorLogs']);

/** One hour of oplog per query. Small enough that none of them is slow. */
const WINDOW_SECONDS = 3600;

/** Apply one MongoDB `$v: 2` diff in place. */
function applyDiff(node, diff) {
  if (!diff || node === null || typeof node !== 'object') return node;

  for (const [key, value] of Object.entries(diff)) {
    if (key === 'i' || key === 'u') {
      for (const [f, v] of Object.entries(value)) node[f] = v;
    } else if (key === 'd') {
      for (const f of Object.keys(value)) delete node[f];
    } else if (key === 'a') {
      // Flags an array diff; its entries arrive as u<index> keys.
    } else if (/^u\d+$/.test(key) && Array.isArray(node)) {
      node[Number(key.slice(1))] = value;
    } else if (key.startsWith('s')) {
      const field = key.slice(1);
      if (node[field] == null) node[field] = {};
      applyDiff(node[field], value);
    }
  }
  return node;
}

const run = async () => {
  const local = await mongoose
    .createConnection(OPLOG, { serverSelectionTimeoutMS: 60_000, socketTimeoutMS: 120_000 })
    .asPromise();
  const target = await mongoose
    .createConnection(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 60_000 })
    .asPromise();

  const oplog = local.db.collection('oplog.rs');
  const sid = String(SCHOOL_ID);
  const sidOid = new mongoose.Types.ObjectId(sid);

  const state = new Map(); // "coll|_id" -> { coll, doc }
  const keyOf = (coll, id) => `${coll}|${String(id)}`;

  /** Does this document belong to what is being restored? */
  const mine = (coll, doc) =>
    (coll === 'schools' && String(doc._id) === sid) ||
    String(doc.schoolId ?? '') === sid ||
    (coll === 'users' && ALSO_USERS.includes(doc.email));

  const consider = (entry) => {
    if (!entry.ns?.startsWith('school_bus.')) return;
    const coll = entry.ns.slice('school_bus.'.length);
    if (SKIP.has(coll)) return;

    if (entry.op === 'i') {
      if (!mine(coll, entry.o)) return;
      /*
       * The document itself, not a copy. `structuredClone` looks like the safe
       * thing here and is the opposite: it has no idea what a BSON `ObjectId`
       * is, so it flattens every one into a plain `{ buffer }` object. The
       * documents would restore with every reference between them broken — a
       * school whose users point at nothing — and nothing would complain.
       */
      state.set(keyOf(coll, entry.o._id), { coll, doc: entry.o });
    } else if (entry.op === 'u') {
      const held = entry.o2?._id && state.get(keyOf(coll, entry.o2._id));
      if (!held) return;
      if (entry.o.$v === 2 && entry.o.diff) applyDiff(held.doc, entry.o.diff);
      else {
        for (const [f, v] of Object.entries(entry.o.$set ?? {})) held.doc[f] = v;
        for (const f of Object.keys(entry.o.$unset ?? {})) delete held.doc[f];
      }
    } else if (entry.op === 'd') {
      state.delete(keyOf(coll, entry.o._id));
    }
  };

  /* The range to walk, taken from the oplog itself. */
  const [firstEntry] = await oplog.find({}, { projection: { ts: 1 }, limit: 1 }).toArray();
  const [lastEntry] = await oplog
    .find({}, { projection: { ts: 1 }, sort: { $natural: -1 }, limit: 1 })
    .toArray();

  const from = firstEntry.ts.getHighBits();
  const to = lastEntry.ts.getHighBits();
  const windows = Math.ceil((to - from) / WINDOW_SECONDS);

  console.log(
    `Oplog ${new Date(from * 1000).toISOString()} → ${new Date(to * 1000).toISOString()}` +
      `  (${windows} windows of ${WINDOW_SECONDS / 60} min)\n`,
  );

  const walk = async (label, filter) => {
    let done = 0;
    let matched = 0;

    for (let t = from; t <= to; t += WINDOW_SECONDS) {
      const lo = new mongoose.mongo.Timestamp({ t, i: 0 });
      const hi = new mongoose.mongo.Timestamp({ t: t + WINDOW_SECONDS, i: 0 });

      const batch = await oplog.find({ ts: { $gte: lo, $lt: hi }, ...filter }).toArray();
      matched += batch.length;

      for (const entry of batch) {
        if (entry.o?.applyOps) for (const inner of entry.o.applyOps) consider(inner);
        else consider(entry);
      }

      done += 1;
      if (done % 100 === 0) process.stdout.write(`  ${label}: ${done}/${windows} windows\r`);
    }

    console.log(`  ${label}: ${windows} windows scanned, ${matched} entries matched`);
  };

  /*
   * Each pass asks its question twice over, because a write made inside a
   * transaction is not an entry of its own: it is nested in an `applyOps`
   * array, and a query that only looks at the top level silently misses it.
   * That is how the school document itself, and one of the seven accounts,
   * were missed on the first attempt.
   */
  await walk('creates', {
    $or: [
      { 'o.schoolId': sidOid },
      { 'o.applyOps.o.schoolId': sidOid },
      { 'o._id': sidOid },
      { 'o.applyOps.o._id': sidOid },
      { 'o.email': { $in: ALSO_USERS } },
      { 'o.applyOps.o.email': { $in: ALSO_USERS } },
    ],
  });

  const ids = [...state.values()].map(({ doc }) => doc._id);
  console.log(`  found ${ids.length} records; now collecting their later changes`);

  await walk('changes', {
    $or: [{ 'o2._id': { $in: ids } }, { 'o.applyOps.o2._id': { $in: ids } }],
  });

  /* What that adds up to. */
  const byColl = new Map();
  for (const { coll, doc } of state.values()) {
    if (!byColl.has(coll)) byColl.set(coll, []);
    byColl.get(coll).push(doc);
  }

  const school = (byColl.get('schools') ?? [])[0];
  console.log(
    `\nSchool: ${school ? `${school.name} (${school.publicId}, ${school.status})` : 'NOT FOUND'}\n`,
  );

  console.log('Records found:');
  let total = 0;
  for (const [coll, docs] of [...byColl].sort()) {
    total += docs.length;
    console.log(`  ${coll.padEnd(22)} ${String(docs.length).padStart(3)}`);
  }
  console.log(`  ${'TOTAL'.padEnd(22)} ${String(total).padStart(3)}\n`);

  console.log('Accounts:');
  for (const u of byColl.get('users') ?? []) {
    const here = String(u.schoolId) === sid ? '' : '   (other tenant)';
    console.log(
      `  ${(u.email ?? '?').padEnd(24)} ${(u.role ?? '').padEnd(18)} ` +
        `${String(u.status).padEnd(15)}${u.mustChangePassword ? 'invite not yet used' : 'own password set'}${here}`,
    );
  }

  if (!APPLY) {
    console.log('\nDry run. Nothing written. Re-run with --apply.');
    await local.close();
    await target.close();
    return;
  }

  console.log('\nWriting…');
  for (const [coll, docs] of byColl) {
    let written = 0;
    let skipped = 0;

    for (const doc of docs) {
      const exists = await target.db
        .collection(coll)
        .findOne({ _id: doc._id }, { projection: { _id: 1 } });

      if (exists) {
        skipped += 1;
        continue;
      }

      try {
        await target.db.collection(coll).insertOne(doc);
        written += 1;
      } catch (err) {
        console.log(`    ${coll} ${doc._id}: ${err.message.split('\n')[0]}`);
      }
    }

    console.log(
      `  ${coll.padEnd(22)} ${String(written).padStart(3)} restored${skipped ? `, ${skipped} already there` : ''}`,
    );
  }

  await local.close();
  await target.close();
};

run().catch(async (err) => {
  console.error(err.message);
  process.exit(1);
});
