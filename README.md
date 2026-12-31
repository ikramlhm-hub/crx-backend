# CRX Backend

API REST du projet CRX Marketplace — plateforme dédiée aux marques de mode indépendantes françaises.

---

## Stack technique

| Technologie | Rôle |
|---|---|
| Node.js 20 | Environnement d'exécution |
| TypeScript | Langage — typage statique |
| Fastify | Framework web |
| Prisma ORM | Accès base de données |
| PostgreSQL | Base de données |
| Docker | Conteneurisation |
| Zod | Validation des données entrantes |
| bcryptjs | Hashage des mots de passe |
| jsonwebtoken | Authentification JWT |
| node-cron | Tâches planifiées |
| Resend | Emails transactionnels |
| Cloudinary | Stockage et diffusion des photos d'articles |
| @fastify/multipart | Réception des fichiers (upload de photos) |
| Vitest | Tests automatisés |

---

## Architecture

Le backend suit une architecture **monolithe modulaire** organisée en 3 couches par module :

```
src/
├── modules/
│   ├── auth/           → Inscription, connexion, tokens JWT
│   ├── brands/         → Back-office marque
│   ├── products/       → Catalogue produits
│   ├── orders/         → Commandes
│   ├── credits/        → Système de crédits CRX
│   ├── admin/          → Dashboard et validation admin
│   ├── newsletter/     → Abonnements newsletter
│   └── uploads/        → Upload des photos d'articles
├── middlewares/
│   ├── authenticate.ts → Vérifie le token JWT
│   └── authorize.ts    → Vérifie le rôle utilisateur
├── lib/
│   ├── prisma.ts       → Instance Prisma
│   ├── resend.ts       → Instance Resend
│   └── storage.ts      → Stockage des photos (Cloudinary, ou mémoire en test)
├── jobs/
│   └── creditsCron.ts  → Attribution mensuelle automatique des crédits
├── emails/
│   ├── welcome.ts
│   ├── orderConfirmation.ts
│   └── newsletter.ts
└── app.ts              → Point d'entrée
```

Chaque module contient :
- `*.routes.ts` — définit les URLs et les protections d'accès
- `*.controller.ts` — reçoit la requête, appelle le service, renvoie la réponse
- `*.service.ts` — contient toute la logique métier

---

## Prérequis

- Node.js 20+
- Docker (optionnel pour le développement local)
- Une base de données PostgreSQL

---

## Installation

```bash
# Cloner le repo
git clone https://github.com/ikramlhm-hub/crx-backend.git
cd crx-backend

# Installer les dépendances
npm install

# Copier et configurer les variables d'environnement
cp .env.example .env
```

---

## Variables d'environnement

Créer un fichier `.env` à la racine :

```env
DATABASE_URL=postgresql://user:password@host/dbname?sslmode=require
JWT_SECRET=votre_secret_jwt
JWT_EXPIRES_IN=1h
REFRESH_TOKEN_EXPIRES_IN=7d
RESEND_API_KEY=re_votre_cle
CLOUDINARY_URL=cloudinary://<api_key>:<api_secret>@<cloud_name>
NODE_ENV=development
PORT=3001

# Base locale (db/docker-compose.yml)
POSTGRES_USER=crx_user
POSTGRES_PASSWORD=crx_password
POSTGRES_DB=crx_db
```

En local, `DATABASE_URL` pointe sur la base Docker : `postgresql://crx_user:crx_password@localhost:5433/crx_db`.

`CLOUDINARY_URL` se trouve dans la console Cloudinary : **Settings → API Keys → API environment variable**. Sans cette variable, l'upload de photos répond `503`.

---

## Lancer en développement

```bash
# Lancer la base PostgreSQL locale (port 5433)
docker compose --env-file .env -f db/docker-compose.yml up -d

# Appliquer les migrations
npx prisma migrate deploy

# Générer le client Prisma
npx prisma generate

# Insérer les données de démo
npx tsx --env-file=.env prisma/seed.ts

# Lancer le serveur en watch mode
npm run dev
```

Le serveur démarre sur `http://localhost:3001`

> `--env-file .env` est indispensable pour la commande Docker : sans lui, Compose cherche un `.env` dans `db/` et les identifiants ne correspondent plus à `DATABASE_URL`.

Pour modifier le schéma : éditer `prisma/schema.prisma` puis `npx prisma migrate dev --name <nom>`.

---

## Tests

```bash
npm test                                   # tous les tests
npx vitest run tests/uploads.test.ts       # un fichier
npx vitest run -t "uploads a photo"        # un test par son nom
```

Les tests utilisent la base définie dans `.env` et s'appuient sur les données du seed (compte marque `createur@crx.fr` / `password123`) : lancer le seed avant. En test, les photos ne sont pas envoyées à Cloudinary (stockage en mémoire).

---

## Lancer avec Docker

```bash
# Builder l'image
docker build -t crx-backend .

# Lancer le conteneur
docker run -p 3001:3001 --env-file .env crx-backend
```

---

## Scripts disponibles

| Commande | Description |
|---|---|
| `npm run dev` | Démarrage en développement avec hot reload |
| `npm run build` | Compilation TypeScript |
| `npm start` | Démarrage en production |
| `npm test` | Lancement des tests (Vitest) |

---

## Dockerfile expliqué

```dockerfile
# Image Node.js 20 Debian slim — nécessaire pour OpenSSL (requis par Prisma)
FROM node:20-slim

# Installation d'OpenSSL — indispensable pour la connexion chiffrée à PostgreSQL
RUN apt-get update -y && apt-get install -y openssl

WORKDIR /app

# Copie des dépendances en premier pour profiter du cache Docker
COPY package*.json ./
COPY prisma ./prisma/

# Installation exacte des versions définies dans package-lock.json
RUN npm ci

# Copie du code source
COPY . .

# Compilation TypeScript → JavaScript dans /dist
RUN npm run build

# Génération du client Prisma typé
RUN npx prisma generate

EXPOSE 10000

# Au démarrage : migrations puis lancement du serveur
CMD ["sh", "-c", "npx prisma migrate deploy && node dist/app.js"]
```

---

## Endpoints principaux

### Authentification
```
POST   /api/auth/register     Inscription (site web)
POST   /api/auth/apply        Candidature créateur complète (app créateur)
POST   /api/auth/login        Connexion
POST   /api/auth/logout       Déconnexion
POST   /api/auth/refresh      Renouvellement du token
```

#### `POST /api/auth/apply` (app créateur)

Inscription en 4 étapes de l'app : crée le compte (`BRAND`) et la marque **en attente de validation** (`pending`, inactive, 0 crédit) en une seule transaction, puis connecte directement le créateur. `POST /auth/register` n'est pas modifié.

```json
{
  "email": "jeanne@atelier.fr",
  "password": "8 caractères min, 1 chiffre",
  "firstName": "Jeanne",
  "lastName": "Martin",
  "birthDate": "1994-03-12",
  "phone": "+33612345678",
  "address": "12 rue des Ateliers",
  "postalCode": "75011",
  "country": "FR | BE | CH | LU | MC | CA",
  "brandName": "Atelier Jeanne",
  "siret": "14 chiffres",
  "designedBy": "ME | TEAM | EXTERNAL_STUDIO",
  "madeBy": "ME | WORKSHOP_IN_FRANCE | WORKSHOP_ABROAD",
  "hasAttested": true
}
```

Tous les champs sont obligatoires ; `hasAttested` doit valoir `true`. Les champs inconnus (ex. `role`) sont ignorés : le compte est toujours `BRAND`. Les espaces du téléphone sont retirés. Le slug de la marque vient de `brandName` (`atelier-jeanne`, puis `-2`, `-3`… en cas de doublon).

Réponse `201` (même forme que `login`) :

```json
{ "success": true, "data": { "accessToken": "…", "refreshToken": "…", "user": { "id": "cmx…", "email": "jeanne@atelier.fr", "role": "BRAND" } } }
```

Erreurs : `400` (champ invalide ou manquant, date de naissance inexistante ou future), `409` (email ou SIRET déjà utilisé).

#### Mot de passe oublié

```
POST   /api/auth/forgot-password    { "email": "…" }                         Envoie un lien par email
POST   /api/auth/reset-password     { "token": "…", "newPassword": "…" }     Choisit un nouveau mot de passe
PUT    /api/me/password             { "currentPassword", "newPassword" }     Change son mot de passe (connecté)
```

- `forgot-password` répond toujours `200` avec le même message, que l'email existe ou non (on ne révèle pas quels comptes existent). Un lien est valable 1 heure, un seul lien est valide à la fois, et au plus un email est envoyé par minute et par compte. Seul le hash du jeton est stocké.
- Le lien de l'email est `PASSWORD_RESET_URL?token=<jeton>` (défaut `https://crx-market.fr/reset-password`) : cette page web ou ce lien profond de l'app doit lire le `token` et appeler `reset-password`.
- `reset-password` : lien inconnu, expiré ou déjà utilisé → `400` « Lien invalide ou expiré ». En cas de succès, toutes les sessions du compte sont fermées (les refresh tokens sont supprimés).
- `PUT /me/password` : tout utilisateur connecté. Un mot de passe actuel incorrect répond `400` (pas `401`, sinon l'app tenterait un refresh du token). Les sessions ouvertes restent valables.
- Règle de mot de passe pour `apply`, `reset-password` et `PUT /me/password` : 8 caractères minimum dont 1 chiffre (72 max).

### Marques
```
GET    /api/brands            Liste des marques actives
GET    /api/brands/me         Mon profil marque (BRAND)
POST   /api/brands            Créer une marque (BRAND)
PATCH  /api/brands/me         Modifier son profil (BRAND)
```

### Produits
```
GET    /api/products          Catalogue complet
GET    /api/products/:id      Détail d'un produit
POST   /api/products          Créer un produit (BRAND)
PATCH  /api/products/:id      Modifier un produit (BRAND)
DELETE /api/products/:id      Supprimer un produit (BRAND)
```

### Commandes
```
GET    /api/orders            Mes commandes
POST   /api/orders            Créer une commande (CONSUMER)
```

### Crédits
```
GET    /api/credits           Mon solde et historique (BRAND)
POST   /api/credits/services  Demander un service (BRAND)
```

### Uploads
```
POST   /api/uploads/photos    Envoyer une photo d'article (BRAND)
```

Requête en `multipart/form-data` avec un seul champ `file` (JPEG, PNG, WebP ou HEIC, 10 Mo max). Réponse `201` :

```json
{ "success": true, "data": { "id": "cmx…", "url": "https://res.cloudinary.com/…" } }
```

La photo est stockée sur Cloudinary (`crx/articles/<brandId>/`) et enregistrée dans la table `Photo` sans article ; elle sera rattachée à l'article lors de sa publication. Erreurs : `400` (pas de fichier / pas multipart), `401`, `403`, `413` (trop lourde), `415` (format refusé).

Test rapide (PowerShell) :

```powershell
$token = (Invoke-RestMethod -Method Post -Uri http://localhost:3001/api/auth/login -ContentType "application/json" -Body '{"email":"createur@crx.fr","password":"password123"}').data.accessToken
curl.exe -X POST http://localhost:3001/api/uploads/photos -H "Authorization: Bearer $token" -F "file=@C:\chemin\vers\photo.jpg"
```

### Profil créateur (app créateur)
```
GET    /api/me    Profil du créateur connecté (BRAND)
```

Alimente l'accueil et l'écran Profil de l'app. Réponse `200` :

```json
{
  "success": true,
  "data": {
    "id": "cmx…",
    "email": "jeanne@atelier.fr",
    "firstName": null,
    "brandName": "Atelier Jeanne",
    "application": { "status": "PENDING | APPROVED | REJECTED", "submittedAt": "2026-11-28T10:00:00.000Z", "rejectionReason": null },
    "salesCount": 0,
    "freeSalesLimit": 10,
    "shopUrl": "https://crx-market.fr/marques/atelier-jeanne",
    "checklist": { "shopCreated": false, "hasArticle": false, "hasBankAccount": false, "shopShared": false },
    "orderNotificationsEnabled": true,
    "unreadNotifications": 0
  }
}
```

`salesCount` = unités vendues hors commandes annulées. `submittedAt` = création de la marque. `rejectionReason` n'est renseigné que si la candidature est refusée (motif envoyé par l'admin dans `PATCH /admin/brands/:id/reject`). `firstName` est renseigné par `POST /auth/apply` (`null` pour les comptes créés avec `/auth/register`). `hasBankAccount`, `shopShared` et `unreadNotifications` valent `false` / `0` en attendant leurs endpoints. L'URL de la boutique utilise `SHOP_BASE_URL` (défaut `https://crx-market.fr/marques`) : le site n'a pas encore de page marque.

```
PATCH  /api/me/settings    { "orderNotificationsEnabled": true }                  Réglages de l'app (BRAND)
POST   /api/me/devices     { "pushToken": "…", "platform": "IOS | ANDROID" }     Enregistre l'appareil pour les push (BRAND)
```

- `PATCH /me/settings` renvoie `{ orderNotificationsEnabled }`.
- `POST /me/devices` est idempotent (l'app l'appelle à chaque démarrage) : un jeton déjà connu est réattribué au compte qui l'enregistre. Réponse `200` `{ id, platform }`. Les notifications ne sont pas encore envoyées : seul l'enregistrement existe.

### Articles (app créateur)
```
GET    /api/me/articles?status=live|offline   Mes articles (BRAND)
POST   /api/me/articles                       Publier un article (BRAND)
GET    /api/me/articles/:id                   Détail d'un article (BRAND)
PATCH  /api/me/articles/:id                   Modifier un article (BRAND)
PATCH  /api/me/articles/:id/status            Mettre en ligne / hors ligne (BRAND)
DELETE /api/me/articles/:id                   Supprimer un article (BRAND)
```

Un article est un `Product` : la création remplit aussi les champs lus par le site web (`price` en euros, `stock`, `sizes`, `images`, `isActive`). L'article est en ligne dès sa création. Les valeurs énumérées sont celles de la base (`T_SHIRTS`, `WORKSHOP_IN_FRANCE`…), sans conversion : la version camelCase (`tShirts`) est refusée en `400`, et les réponses renvoient les mêmes valeurs. Corps de `POST` :

```json
{
  "photoIds": ["<id renvoyé par /uploads/photos>", "…"],
  "name": "Sweat zippé bleu délavé",
  "category": "JACKETS | COATS | SHIRTS | T_SHIRTS | SWEATERS | TROUSERS | SKIRTS | DRESSES | ACCESSORIES",
  "audience": "WOMEN | MEN | UNISEX",
  "description": "600 caractères max (optionnel)",
  "materials": [{ "material": "Coton bio", "percent": 80 }, { "material": "Lin", "percent": 20 }],
  "madeBy": "ME | WORKSHOP_IN_FRANCE | WORKSHOP_ABROAD",
  "madeIn": "Paris",
  "priceCents": 12000,
  "stock": { "XS": 0, "S": 1, "M": 2, "L": 1, "XL": 0 },
  "preparationDelay": "ONE_TO_THREE_DAYS | THREE_TO_SEVEN_DAYS | ONE_TO_TWO_WEEKS",
  "parcelSize": "SMALL | MEDIUM | LARGE",
  "hasCertified": true
}
```

Contrôles : 2 à 8 photos appartenant à la marque et pas encore utilisées (la première est la photo principale), composition à 100 %, prix ≤ 10 000 €, au moins une pièce en stock (tailles XS à XL, ou TU). Réponse `201` avec l'article ; la liste renvoie un tableau du même format (`id`, `name`, `status`, `priceCents`, `stockTotal`, `salesCount`, `isUnique`, `mainPhotoUrl`, `statusMessage`, `photos`, et les champs du formulaire).

**Détail, modification, statut, suppression** : seuls les articles de la marque connectée sont accessibles ; l'article d'une autre marque répond `404` comme s'il n'existait pas.

- `GET /me/articles/:id` renvoie l'article (même format que la liste).
- `PATCH /me/articles/:id` accepte n'importe quel sous-ensemble des champs de création, sauf `hasCertified` (au moins un champ), avec les mêmes contrôles. `stock` remplace tout le stock par taille et peut être mis à `0` (article épuisé) ; `price`, `stock` et `sizes` du site web restent synchronisés. Si `photoIds` est envoyé (2 à 8), la liste remplace les photos de l'article : les photos retirées sont supprimées de la base et de Cloudinary. Une chaîne vide dans `description` l'efface.
- `PATCH /me/articles/:id/status` avec `{ "status": "live" | "offline" }` : un article hors ligne disparaît du site web mais reste dans `GET /me/articles?status=offline`.
- `DELETE /me/articles/:id` supprime l'article et ses photos (`200`). Refusé en `409` s'il a des commandes en cours (`PENDING`, `CONFIRMED`, `SHIPPED`), et aussi s'il a déjà été commandé (une ligne de commande pointe vers le produit) : dans ce cas, le mettre hors ligne.

### Admin
```
GET    /api/admin/stats                         Métriques globales
GET    /api/admin/brands                        Toutes les marques
PATCH  /api/admin/brands/:id/approve            Approuver une marque
PATCH  /api/admin/brands/:id/reject             Rejeter une marque
GET    /api/admin/services                      Demandes de services
PATCH  /api/admin/services/:id/approve          Approuver un service
PATCH  /api/admin/services/:id/reject           Rejeter un service
PATCH  /api/admin/services/:id/complete         Compléter un service
```

### Health check
```
GET    /health                Statut du serveur
```

---

## Système de crédits

Chaque marque dispose d'un portefeuille de crédits CRX :

- **1 000 crédits** offerts à l'inscription
- **+1 000 crédits** automatiquement le 1er de chaque mois (cron job)
- Utilisés pour acheter des services de visibilité

| Service | Coût |
|---|---|
| Homepage highlight | 200 crédits |
| Post réseaux sociaux | 300 crédits |
| Boutique physique partenaire | 500 crédits |
| Shooting photo produits | 400 crédits |
| Participation événement | 350 crédits |
| Inclusion newsletter | 250 crédits |

Si l'admin rejette une demande, les crédits sont automatiquement remboursés via une transaction Prisma atomique.

---

## Sécurité

- Mots de passe hashés avec **bcrypt** (facteur 12)
- Authentification par **JWT** — access token 1h, refresh token 7j
- Refresh token stocké en base et révocable à la déconnexion
- **CORS** configuré avec liste blanche de domaines
- Validation des données entrantes avec **Zod** sur toutes les routes
- Protection des routes par **rôle** (CONSUMER / BRAND / ADMIN) vérifiée côté serveur

---

## Production

| Service | URL |
|---|---|
| Backend | https://crx-backend.onrender.com |
| Health check | https://crx-backend.onrender.com/health |
| Frontend | https://crx-market.fr |

**Comptes de démonstration**

| Rôle | Email | Mot de passe |
|---|---|---|
| Admin | admin@crx.fr | admin123secure |
| Marque | ikram@crx.fr | motdepasse123 |
| Consommateur | rayan@crx.fr | motdepasse123 |

---

## Auteure

Ikram Lahmouri — M1 Développeur Full Stack — 20 Avril 2026
