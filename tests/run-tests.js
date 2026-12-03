const { execSync } = require('node:child_process');

const BASE_URL = process.env.APP_URL || 'http://localhost:3000';

function runCmd(cmd) {
  return execSync(cmd, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
}

function mongoshEval(container, port, jsExpr) {
  const escaped = jsExpr.replace(/"/g, '\\"').replace(/\r?\n/g, ' ');
  return runCmd(`docker exec ${container} mongosh --port ${port} --quiet --eval "${escaped}"`);
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(`ÉCHEC : ${message}`);
  }
}

async function apiRequest(path, { method = 'GET', body, cookie } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (cookie) headers.Cookie = cookie;

  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined
  });

  const setCookie = res.headers.get('set-cookie');
  const data = await res.json().catch(() => null);
  return { status: res.status, data, setCookie };
}

async function login(email, password) {
  const res = await apiRequest('/api/auth/login', {
    method: 'POST',
    body: { email, password }
  });
  assert(res.status === 200, `Connexion échouée pour ${email} (HTTP ${res.status})`);
  const cookie = (res.setCookie || '').split(';')[0];
  assert(cookie.startsWith('token='), `Cookie JWT absent pour ${email}`);
  return { cookie, user: res.data.user, company: res.data.company };
}

async function test1AppAndIsolation() {
  console.log('\n======================================================================');
  console.log('TEST 1 : Fonctionnement de l\'application et isolation multi-entreprise');
  console.log('======================================================================');

  const health = await apiRequest('/api/health');
  console.log('GET /api/health ->', JSON.stringify(health.data));
  assert(health.status === 200 && health.data?.status === 'ok', 'API /api/health indisponible');

  const alice = await login('alice@acme.fr', 'acme123');
  const david = await login('david@globex.fr', 'globex123');

  const acmeProjects = await apiRequest('/api/projects', { cookie: alice.cookie });
  assert(acmeProjects.status === 200 && acmeProjects.data.length > 0, 'Aucun projet Acme Corp');
  const projectId = acmeProjects.data[0]._id;

  const created = await apiRequest(`/api/projects/${projectId}/tasks`, {
    method: 'POST',
    cookie: alice.cookie,
    body: {
      title: 'Tâche de vérification automatique Partie 2',
      description: 'Créée via mongos sur le cluster shardé',
      priority: 'high'
    }
  });
  assert(created.status === 201 && created.data?._id, 'Création tâche échouée');
  const taskId = created.data._id;
  console.log(`Tâche créée chez Acme Corp : ${taskId}`);

  const crossAccess = await apiRequest(`/api/tasks/${taskId}`, { cookie: david.cookie });
  console.log(`Tentative d'accès croisé depuis Globex -> HTTP ${crossAccess.status}`);
  assert(crossAccess.status === 404, `Isolation rompue : HTTP ${crossAccess.status}`);

  const del = await apiRequest(`/api/tasks/${taskId}`, { method: 'DELETE', cookie: alice.cookie });
  assert(del.status === 200, 'Suppression tâche de test échouée');
  console.log('OK : Application opérationnelle et isolation stricte vérifiée.');
}

async function test2Replication() {
  console.log('\n======================================================================');
  console.log('TEST 2 : Réplication (copie des données sur Primary et Secondaries)');
  console.log('======================================================================');

  const shards = [
    { name: 'shard1RS', nodes: ['taskflow-shard1a', 'taskflow-shard1b', 'taskflow-shard1c'] },
    { name: 'shard2RS', nodes: ['taskflow-shard2a', 'taskflow-shard2b', 'taskflow-shard2c'] }
  ];

  for (const shard of shards) {
    const statusJson = mongoshEval(
      shard.nodes[0],
      27018,
      'const s = rs.status(); print(JSON.stringify(s.members.map(m => ({ name: m.name, state: m.stateStr, health: m.health }))));'
    );
    const members = JSON.parse(statusJson);
    console.log(`\nReplica Set ${shard.name} :`);
    members.forEach((m) => console.log(`  - ${m.name} : ${m.state} (health=${m.health})`));

    assert(members.filter((m) => m.state === 'PRIMARY').length === 1, `${shard.name} sans PRIMARY`);
    assert(members.filter((m) => m.state === 'SECONDARY').length === 2, `${shard.name} sans 2 SECONDARY`);

    const counts = [];
    for (const node of shard.nodes) {
      const cnt = Number(
        mongoshEval(
          node,
          27018,
          'db.getMongo().setReadPref("secondaryPreferred"); print(db.getSiblingDB("taskflow").tasks.countDocuments());'
        )
      );
      counts.push({ node, count: cnt });
      console.log(`  Copie locale sur ${node} : ${cnt} tâches`);
    }

    assert(
      counts.every((c) => c.count === counts[0].count),
      `Incohérence de réplication dans ${shard.name}`
    );
  }

  console.log('\nOK : Chaque shard réplique identiquement ses données sur 1 Primary et 2 Secondaries.');
}

async function test3Sharding() {
  console.log('\n======================================================================');
  console.log('TEST 3 : Sharding (répartition effective entre shard1RS et shard2RS)');
  console.log('======================================================================');

  const distTasks = JSON.parse(
    mongoshEval(
      'taskflow-mongos',
      27017,
      'const stats = db.getSiblingDB("taskflow").tasks.stats(); const out = {}; for (const [k, v] of Object.entries(stats.shards || {})) { out[k] = { count: v.count, sizeBytes: v.size }; } print(JSON.stringify({ total: stats.count, shards: out }));'
    )
  );
  console.log('Collection taskflow.tasks :', JSON.stringify(distTasks, null, 2));

  const distProjects = JSON.parse(
    mongoshEval(
      'taskflow-mongos',
      27017,
      'const stats = db.getSiblingDB("taskflow").projects.stats(); const out = {}; for (const [k, v] of Object.entries(stats.shards || {})) { out[k] = { count: v.count, sizeBytes: v.size }; } print(JSON.stringify({ total: stats.count, shards: out }));'
    )
  );
  console.log('Collection taskflow.projects :', JSON.stringify(distProjects, null, 2));

  const s1Tasks = distTasks.shards?.shard1RS?.count || 0;
  const s2Tasks = distTasks.shards?.shard2RS?.count || 0;
  assert(s1Tasks > 0 && s2Tasks > 0, `Données non réparties (shard1=${s1Tasks}, shard2=${s2Tasks})`);

  const explainInfo = JSON.parse(
    mongoshEval(
      'taskflow-mongos',
      27017,
      'const c = db.getSiblingDB("taskflow").companies.findOne({ slug: "acme" }); const exp = db.getSiblingDB("taskflow").tasks.find({ companyId: c._id }).explain("executionStats"); const winning = exp.queryPlanner.winningPlan; const shardsHit = (winning.shards || []).map(s => s.shardName); print(JSON.stringify({ company: c.name, shardsHit }));'
    )
  );
  console.log('Requête ciblée pour Acme Corp (companyId) -> shards interrogés :', explainInfo.shardsHit);
  assert(explainInfo.shardsHit.length === 1, 'Requête non ciblée sur un seul shard');

  console.log('OK : Données réparties sur les 2 shards et requêtes multi-tenant ciblées sur un seul shard.');
}

async function test4Failover() {
  console.log('\n======================================================================');
  console.log('TEST 4 : Panne du Primary et reprise automatique sans intervention');
  console.log('======================================================================');

  const targetShard = mongoshEval(
    'taskflow-mongos',
    27017,
    'const c = db.getSiblingDB("taskflow").companies.findOne({ slug: "acme" }); const exp = db.getSiblingDB("taskflow").tasks.find({ companyId: c._id }).explain("executionStats"); print((exp.queryPlanner.winningPlan.shards || [])[0].shardName);'
  ).trim();
  const shardPrefix = targetShard === 'shard2RS' ? 'shard2' : 'shard1';
  const probeContainer = `taskflow-${shardPrefix}a`;

  const members = JSON.parse(
    mongoshEval(
      probeContainer,
      27018,
      'print(JSON.stringify(rs.status().members.map(m => ({ name: m.name, state: m.stateStr }))));'
    )
  );
  const currentPrimary = members.find((m) => m.state === 'PRIMARY');
  assert(currentPrimary, `Aucun PRIMARY trouvé dans ${targetShard}`);

  const hostShort = currentPrimary.name.split(':')[0];
  const primaryContainer = `taskflow-${hostShort}`;
  const survivorContainer = hostShort.endsWith('a') ? `taskflow-${shardPrefix}b` : `taskflow-${shardPrefix}a`;

  console.log(`Shard hébergeant Acme Corp : ${targetShard}`);
  console.log(`PRIMARY actuel de ${targetShard} : ${primaryContainer}`);
  console.log(`Simulation de panne : arrêt brutal de ${primaryContainer}...`);

  const startTime = Date.now();
  runCmd(`docker stop ${primaryContainer}`);

  let newPrimary = null;
  try {
    for (let i = 0; i < 45; i++) {
      await sleep(1000);
      try {
        const st = JSON.parse(
          mongoshEval(
            survivorContainer,
            27018,
            'print(JSON.stringify(rs.status().members.map(m => ({ name: m.name, state: m.stateStr, health: m.health }))));'
          )
        );
        const elected = st.find((m) => m.state === 'PRIMARY' && m.name !== currentPrimary.name);
        if (elected) {
          newPrimary = elected.name;
          break;
        }
      } catch {
        // Élection en cours
      }
    }

    const failoverSec = ((Date.now() - startTime) / 1000).toFixed(1);
    assert(newPrimary, 'Aucun nouveau PRIMARY élu');
    console.log(`Nouveau PRIMARY élu automatiquement : ${newPrimary} (en ${failoverSec}s)`);

    let appRecovered = false;
    let lastError = null;
    for (let attempt = 1; attempt <= 10; attempt++) {
      try {
        const alice = await login('alice@acme.fr', 'acme123');
        const projs = await apiRequest('/api/projects', { cookie: alice.cookie });
        assert(projs.status === 200 && projs.data.length > 0, 'Lecture projets impossible');

        const taskRes = await apiRequest(`/api/projects/${projs.data[0]._id}/tasks`, {
          method: 'POST',
          cookie: alice.cookie,
          body: {
            title: 'Tâche créée pendant la panne du Primary',
            description: 'Test de continuité de service',
            priority: 'high'
          }
        });
        assert(taskRes.status === 201 && taskRes.data?._id, 'Écriture tâche impossible');
        await apiRequest(`/api/tasks/${taskRes.data._id}`, { method: 'DELETE', cookie: alice.cookie });
        appRecovered = true;
        break;
      } catch (e) {
        lastError = e;
        await sleep(1500);
      }
    }
    assert(appRecovered, `Reprise applicative échouée : ${lastError?.message}`);
    console.log(`OK : L'application répond en lecture et en écriture alors que ${primaryContainer} est arrêté.`);
  } finally {
    console.log(`Redémarrage de ${primaryContainer} pour vérifier la réintégration...`);
    runCmd(`docker start ${primaryContainer}`);
    let rejoined = false;
    for (let i = 0; i < 30; i++) {
      await sleep(1000);
      try {
        const st = JSON.parse(
          mongoshEval(
            survivorContainer,
            27018,
            'print(JSON.stringify(rs.status().members.map(m => ({ name: m.name, state: m.stateStr, health: m.health }))));'
          )
        );
        const node = st.find((m) => m.name === currentPrimary.name);
        if (node && node.health === 1 && (node.state === 'SECONDARY' || node.state === 'PRIMARY')) {
          console.log(`${primaryContainer} a rejoint le Replica Set automatiquement (état : ${node.state}).`);
          rejoined = true;
          break;
        }
      } catch {
        // Attente
      }
    }
    assert(rejoined, `${primaryContainer} n'a pas réintégré le Replica Set`);
  }
}

async function main() {
  console.log('Lancement de la suite de tests automatisés — TaskFlow TD1 Partie 2');
  await test1AppAndIsolation();
  await test2Replication();
  await test3Sharding();
  await test4Failover();
  console.log('\n======================================================================');
  console.log('TOUS LES TESTS ONT RÉUSSI.');
  console.log('======================================================================');
}

main().catch((err) => {
  console.error('\nERREUR PENDANT LES TESTS :', err.message);
  process.exit(1);
});
