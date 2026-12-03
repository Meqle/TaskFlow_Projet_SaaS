# TaskFlow - Outil de gestion de projet SaaS (TD1 Partie 2)

Application web multi-entreprise de gestion de projets et de tâches avec tableau Kanban, déployée sur une architecture MongoDB distribuée intégrant réplication (Replica Sets) et partitionnement horizontal (Sharding).

Le code applicatif de la Partie 1 (serveur Express 5 / Mongoose et interface Vue 3) est conservé sans modification de ses fonctionnalités : seule la configuration de l'infrastructure Docker Compose et de la variable MONGO_URI évolue.

## 1. Prérequis

Docker et Docker Compose doivent être installés sur la machine. Node.js (version 18 ou supérieure) est uniquement utile si vous souhaitez lancer la suite de tests automatisés depuis l'hôte.

## 2. Lancement du cluster et de l'application

À la racine du projet, exécutez la commande unique suivante :

```bash
docker compose up -d --build
```

L'ensemble de l'infrastructure s'initialise automatiquement, sans aucune commande manuelle :
1. Les 7 instances mongod démarrent (1 serveur de configuration configsvr, 3 nœuds pour shard1RS et 3 nœuds pour shard2RS).
2. Le conteneur éphémère taskflow-init-rs initialise les trois Replica Sets (configRS, shard1RS, shard2RS) et attend l'élection d'un Primary dans chacun.
3. Le routeur taskflow-mongos démarre et se connecte au serveur de configuration.
4. Le conteneur éphémère taskflow-init-sharding ajoute shard1RS et shard2RS au cluster, active le sharding sur la base taskflow et sharde les collections projects et tasks sur la clé { companyId: "hashed" }.
5. L'application taskflow-app démarre, se connecte à mongos et crée les comptes initiaux.
6. Le conteneur éphémère taskflow-init-fixtures complète la base avec 6 entreprises clientes supplémentaires afin d'obtenir 8 entreprises et 198 tâches réparties sur les deux shards.

Comptez environ 30 à 45 secondes lors du tout premier lancement pour que l'élection des Replica Sets, la configuration du sharding et l'insertion des fixtures se terminent.

L'application est ensuite accessible à l'adresse :

http://localhost:3000

Pour arrêter le cluster (et supprimer les volumes si vous souhaitez repartir d'une base vierge) :

```bash
docker compose down -v
```

## 3. Comptes de démonstration

| Rôle | Entreprise | Adresse e-mail | Mot de passe |
| :--- | :--- | :--- | :--- |
| Super-admin plateforme | Plateforme globale | admin@taskflow.local | admin123 |
| Admin d'entreprise | Acme Corp | alice@acme.fr | acme123 |
| Membre | Acme Corp | bob@acme.fr | acme123 |
| Admin d'entreprise | Globex | david@globex.fr | globex123 |
| Admin d'entreprise | NovaTech Solutions | admin@novatech.fr | acme123 |
| Admin d'entreprise | Veloce Logistique | admin@veloce.fr | acme123 |

## 4. Exécution des tests automatisés

Une fois le cluster démarré (attendez que taskflow-init-fixtures soit terminé), lancez la suite de tests automatisés :

```bash
node tests/run-tests.js
```

Ce script vérifie automatiquement :
1. Le fonctionnement de l'application sur le cluster shardé et l'isolation multi-entreprise (code 404 en cas d'accès croisé).
2. La réplication effective sur les 3 nœuds de chaque shard (1 Primary et 2 Secondaries possédant exactement le même nombre de documents).
3. La répartition des collections tasks et projects entre shard1RS et shard2RS ainsi que le ciblage d'un seul shard par requête entreprise.
4. La tolérance à la panne : arrêt brutal du Primary de shard1RS, mesure du temps d'élection automatique d'un nouveau Primary, vérification de la continuité de service de l'application en lecture/écriture, puis redémarrage et réintégration automatique de l'ancien Primary.

## 5. Configuration (fichier .env)

La connexion de l'application passe exclusivement par la variable MONGO_URI définie dans .env :

```text
MONGO_URI=mongodb://mongos:27017/taskflow?w=majority&readPreference=primaryPreferred&retryWrites=true
```

## 6. Architecture des conteneurs

- 7 conteneurs mongod permanents : taskflow-configsvr (port 27019), taskflow-shard1a / shard1b / shard1c (port 27018), taskflow-shard2a / shard2b / shard2c (port 27018).
- 1 routeur mongos permanent : taskflow-mongos (port 27017).
- 1 conteneur applicatif permanent : taskflow-app (port 3000 exposé sur l'hôte).
- 3 conteneurs d'initialisation éphémères (exécutés une seule fois au démarrage) : taskflow-init-rs, taskflow-init-sharding, taskflow-init-fixtures.
