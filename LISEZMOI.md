# Tripode — Terrain

Appli web installable (PWA) de l'agence Tripode Architecture. Elle fonctionne hors ligne. Adresse : https://paulandre14-cmyk.github.io/PPPT-App/

## Modules

- **PPPT** (`public/pppt/`) : relevés de terrain pour les plans pluriannuels de travaux. C'est l'appli PPPT d'origine (page autonome), inchangée ; ses relevés restent sur le téléphone et se synchronisent avec la base de l'agence.
- **Rapports photos** (`src/rapports/`) :
  - mode terrain sur téléphone : photos, légendes dictées, gravité, désordres, annotations, plans de localisation, aperçu et PDF ; le rapport et ses photos se synchronisent dès qu'il y a du réseau ;
  - mode bureau sur ordinateur : liste des rapports, éditeur complet (mise en page, sections, repérages, désordres), PDF à la charte Tripode Architecture ou Alph Architectes.

## Données

Projet Supabase « pppt » (Paris) :
- `items` + stockage `medias` : relevés PPPT ;
- `rapports_photos` + stockage `rapports` (dossier `r/<id du rapport>/`) : rapports photos.

Accès : seules les adresses de la table `membres` voient les données. Connexion par lien reçu par mail.

Réglage Supabase (Authentication › URL Configuration) :
- Site URL : `https://paulandre14-cmyk.github.io/PPPT-App/`
- Redirect URLs : `https://paulandre14-cmyk.github.io/PPPT-App/**`

## Développement et publication

- `npm install`, puis `npm run dev` (local) ou `npm run build`.
- Chaque envoi sur `main` construit l'appli et la publie sur GitHub Pages (`.github/workflows/pages.yml`). Réglage du dépôt : Settings › Pages › Source : « GitHub Actions ».

## À venir

- Connexion avec les comptes Google de l'agence et enregistrement dans le Drive Tripode (projet Google Cloud à créer par l'administrateur Workspace).
- Module PPPT réécrit sur le moteur des rapports photos.
