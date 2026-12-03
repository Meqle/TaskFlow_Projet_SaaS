function initReplicaSet(host, config) {
  print(`[init-rs] Connexion à ${host} (${config._id})...`);
  let conn;
  for (let i = 0; i < 30; i++) {
    try {
      conn = new Mongo(`mongodb://${host}/?directConnection=true`);
      conn.getDB('admin').runCommand({ ping: 1 });
      break;
    } catch (e) {
      sleep(1000);
    }
  }
  if (!conn) {
    throw new Error(`Impossible de joindre ${host}`);
  }

  const adminDb = conn.getDB('admin');
  let alreadyInit = false;
  try {
    const status = adminDb.runCommand({ replSetGetStatus: 1 });
    if (status.ok === 1) {
      alreadyInit = true;
    }
  } catch (e) {
    // Non initialisé
  }

  if (!alreadyInit) {
    const res = adminDb.runCommand({ replSetInitiate: config });
    if (res.ok !== 1) {
      throw new Error(`Échec replSetInitiate (${config._id}): ${JSON.stringify(res)}`);
    }
  }

  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      const status = adminDb.runCommand({ replSetGetStatus: 1 });
      const primary = (status.members || []).find((m) => m.stateStr === 'PRIMARY');
      if (primary) {
        print(`[init-rs] ${config._id} prêt (PRIMARY: ${primary.name})`);
        return;
      }
    } catch (e) {
      // Élection en cours
    }
    sleep(1000);
  }
  throw new Error(`Aucun PRIMARY élu dans ${config._id}`);
}

initReplicaSet('configsvr:27019', {
  _id: 'configRS',
  configsvr: true,
  members: [{ _id: 0, host: 'configsvr:27019' }]
});

initReplicaSet('shard1a:27018', {
  _id: 'shard1RS',
  members: [
    { _id: 0, host: 'shard1a:27018', priority: 2 },
    { _id: 1, host: 'shard1b:27018', priority: 1 },
    { _id: 2, host: 'shard1c:27018', priority: 1 }
  ]
});

initReplicaSet('shard2a:27018', {
  _id: 'shard2RS',
  members: [
    { _id: 0, host: 'shard2a:27018', priority: 2 },
    { _id: 1, host: 'shard2b:27018', priority: 1 },
    { _id: 2, host: 'shard2c:27018', priority: 1 }
  ]
});
