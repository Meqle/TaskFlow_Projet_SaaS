const taskflowDb = db.getSiblingDB('taskflow');

let sampleUser = null;
for (let i = 0; i < 30; i++) {
  sampleUser = taskflowDb.users.findOne({ email: 'alice@acme.fr' });
  if (sampleUser) break;
  sleep(1000);
}

if (!sampleUser) {
  throw new Error('Utilisateur initial alice@acme.fr introuvable.');
}

if (taskflowDb.companies.countDocuments() >= 8) {
  quit(0);
}

const passwordHash = sampleUser.passwordHash;
const now = new Date();

const extraCompanies = [
  { name: 'NovaTech Solutions', slug: 'novatech', plan: 'enterprise', admin: ['Claire', 'Vidal', 'admin@novatech.fr'], member: ['Hugo', 'Roux', 'hugo@novatech.fr'] },
  { name: 'Veloce Logistique', slug: 'veloce', plan: 'pro', admin: ['Julien', 'Mercier', 'admin@veloce.fr'], member: ['Lea', 'Garnier', 'lea@veloce.fr'] },
  { name: 'Atelier Lumiere', slug: 'atelier-lumiere', plan: 'pro', admin: ['Camille', 'Faure', 'admin@atelier-lumiere.fr'], member: ['Lucas', 'Blanc', 'lucas@atelier-lumiere.fr'] },
  { name: 'Horizon Conseil', slug: 'horizon-conseil', plan: 'enterprise', admin: ['Nicolas', 'Girard', 'admin@horizon-conseil.fr'], member: ['Sarah', 'Lemoine', 'sarah@horizon-conseil.fr'] },
  { name: 'Solis Energie', slug: 'solis-energie', plan: 'pro', admin: ['Pauline', 'Andre', 'admin@solis-energie.fr'], member: ['Antoine', 'Chevalier', 'antoine@solis-energie.fr'] },
  { name: 'Cercle Media', slug: 'cercle-media', plan: 'free', admin: ['Romain', 'Lambert', 'admin@cercle-media.fr'], member: ['Ines', 'Bonnet', 'ines@cercle-media.fr'] }
];

const statuses = ['todo', 'in_progress', 'review', 'done'];
const priorities = ['low', 'medium', 'high'];

extraCompanies.forEach((entry, idx) => {
  if (taskflowDb.companies.findOne({ slug: entry.slug })) return;

  const companyId = new ObjectId();
  taskflowDb.companies.insertOne({
    _id: companyId,
    name: entry.name,
    slug: entry.slug,
    plan: entry.plan,
    createdAt: now,
    updatedAt: now
  });

  const adminId = new ObjectId();
  const memberId = new ObjectId();

  taskflowDb.users.insertMany([
    {
      _id: adminId,
      companyId,
      email: entry.admin[2],
      passwordHash,
      firstName: entry.admin[0],
      lastName: entry.admin[1],
      role: 'company_admin',
      active: true,
      createdAt: now
    },
    {
      _id: memberId,
      companyId,
      email: entry.member[2],
      passwordHash,
      firstName: entry.member[0],
      lastName: entry.member[1],
      role: 'member',
      active: true,
      createdAt: now
    }
  ]);

  const projectNames = [
    `Plateforme client ${entry.name}`,
    `Migration infrastructure ${entry.name}`
  ];

  projectNames.forEach((pName, pIdx) => {
    const projectId = new ObjectId();
    taskflowDb.projects.insertOne({
      _id: projectId,
      companyId,
      name: pName,
      description: `Projet de suivi opérationnel pour ${entry.name}`,
      notes: `Notes partagées du projet ${pName}.`,
      members: [adminId, memberId],
      status: 'active',
      createdBy: adminId,
      createdAt: now
    });

    const tasksBatch = [];
    for (let t = 0; t < 15; t++) {
      const st = statuses[t % statuses.length];
      tasksBatch.push({
        companyId,
        projectId,
        title: `Tâche ${pIdx + 1}.${t + 1} - ${entry.name}`,
        description: `Tâche de suivi générée pour ${entry.name}.`,
        status: st,
        position: Math.floor(t / statuses.length),
        priority: priorities[(idx + t) % priorities.length],
        labels: [pIdx === 0 ? 'Produit' : 'Infrastructure'],
        checklist: [
          { _id: new ObjectId(), text: 'Analyse initiale', done: t % 2 === 0 },
          { _id: new ObjectId(), text: 'Validation équipe', done: st === 'done' }
        ],
        assigneeId: t % 2 === 0 ? adminId : memberId,
        dueDate: new Date(now.getTime() + ((t % 10) - 2) * 86400000),
        comments: [],
        createdAt: now,
        updatedAt: now
      });
    }
    taskflowDb.tasks.insertMany(tasksBatch);
  });
});

print(`[init-fixtures] Base prête (${taskflowDb.companies.countDocuments()} entreprises, ${taskflowDb.tasks.countDocuments()} tâches).`);
