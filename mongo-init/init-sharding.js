const adminDb = db.getSiblingDB('admin');
const configDb = db.getSiblingDB('config');

function ensureShard(shardId, connectionStr) {
  if (configDb.shards.findOne({ _id: shardId })) return;

  const res = adminDb.runCommand({ addShard: connectionStr });
  if (res.ok !== 1) {
    throw new Error(`Erreur addShard (${shardId}): ${JSON.stringify(res)}`);
  }
  print(`[init-sharding] Shard ${shardId} ajouté.`);
}

ensureShard('shard1RS', 'shard1RS/shard1a:27018,shard1b:27018,shard1c:27018');
ensureShard('shard2RS', 'shard2RS/shard2a:27018,shard2b:27018,shard2c:27018');

const dbName = 'taskflow';
const dbEntry = configDb.databases.findOne({ _id: dbName });
if (!dbEntry || !dbEntry.partitioned) {
  const res = adminDb.runCommand({ enableSharding: dbName });
  if (res.ok !== 1 && res.codeName !== 'AlreadyInitialized') {
    throw new Error(`Erreur enableSharding: ${JSON.stringify(res)}`);
  }
}

function ensureShardedCollection(collName, shardKey) {
  const ns = `${dbName}.${collName}`;
  const existing = configDb.collections.findOne({ _id: ns });
  if (existing && !existing.dropped) return;

  db.getSiblingDB(dbName).getCollection(collName).createIndex(shardKey);
  const res = adminDb.runCommand({
    shardCollection: ns,
    key: shardKey,
    numInitialChunks: 4
  });
  if (res.ok !== 1) {
    throw new Error(`Erreur shardCollection (${ns}): ${JSON.stringify(res)}`);
  }
  print(`[init-sharding] Collection ${ns} shardée.`);
}

ensureShardedCollection('projects', { companyId: 'hashed' });
ensureShardedCollection('tasks', { companyId: 'hashed' });
