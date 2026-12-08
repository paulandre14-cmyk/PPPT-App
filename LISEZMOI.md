# PPPT Terrain – prototype

Appli web installable (PWA) pour les relevés de terrain PPPT. Fonctionne hors ligne. Les données restent sur le téléphone.

## Mise en ligne gratuite (GitHub Pages, ~5 min)

1. Sur github.com, crée un dépôt **public** nommé `pppt-terrain`.
2. « Add file › Upload files » : glisse **tous les fichiers de ce dossier** (index.html, sw.js, manifest.json, jszip.min.js, icon-192.png, icon-512.png), puis « Commit changes ».
3. Settings › Pages › Source : « Deploy from a branch », branche `main`, dossier `/ (root)` › Save.
4. Après 1 à 2 min, l'adresse est : `https://<ton-compte>.github.io/pppt-terrain/`

GitHub Pages ne publie que le code de l'appli. Tes photos et relevés ne quittent jamais le téléphone.

## Installation sur Android

1. Ouvre l'adresse dans **Chrome**.
2. Menu ⋮ › « Ajouter à l'écran d'accueil » › « Installer ».
3. Lance l'appli depuis son icône une fois avec du réseau. Elle fonctionne ensuite sans réseau.

## Utilisation

- **Création d'opération** : nombre de bâtiments, cages, étages, façades, combles, sous-sol et ses locaux, ascenseur, vide-ordures. L'appli génère l'arbre des lieux (Commun à l'opération › Bâtiment › Enveloppe / Sous-sol / Cage A… / Logements).
- **Lieu actif** : fil d'Ariane en haut (BAT 3 › Cage B › Escalier et paliers), boutons ◀ / « Lieu suivant ▶ » pour parcourir dans l'ordre de visite, arbre complet en touchant le lieu (récents, + Logement, + Lieu, Dupliquer un bâtiment, intitulé de façade pour le rapport).
- **Éléments** : proposés selon le lieu et groupés par chapitre du rapport (Murs, Plafond, Sol rattachés au bon chapitre selon le lieu). Niveau (RDC, R+1…) en pastille dans les escaliers et couloirs.
- **Gros bouton photo** : ouvre l'appareil photo, puis la fiche rapide (sujet, mesure, constats, priorité, communs / privatif, note texte ou vocale).
- **Classer plus tard** : la photo va dans « à classer ».
- **Fiche op. / syndic** (bouton en haut de la visite) : le descriptif du bâtiment (année, niveaux, logements…) et 16 questions au syndic (contrats, diagnostics, ravalement…), chacune avec un statut À demander / Demandé / Reçu / Sans objet et une réponse. « Copier la liste » prépare le texte du mail au syndic.
- **Couverture** : avancement par lot. Pour un point non vu, indique Absent / Inaccessible / À demander au syndic / Sans objet.
- **Export** : un ZIP contenant `rapport.html` (relevé illustré, ouvrable sur PC), `observations.csv` (Excel), `syndic.csv`, `donnees.json` et les photos renommées par lot. Tu peux le partager vers Drive ou par mail, ou le télécharger.

## IA (facultatif)

Écran d'accueil › bouton « IA : off » › choisis un fournisseur, colle ta clé, puis « Tester la connexion ».

- **Gemini** (gratuit) : clé sur https://aistudio.google.com › Get API key. Le nombre de requêtes par jour est limité. En offre gratuite, Google peut réutiliser les photos envoyées. Pour des photos de clients, passe en palier payant (quelques centimes).
- **Claude** (payant) : clé sur https://console.anthropic.com (crédit prépayé). Les données envoyées par l'API ne servent pas à l'entraînement par défaut.

Ce que fait l'IA (seulement avec du réseau) :
- **Analyse auto après photo** : propose le sujet, les constats, la portée, une priorité et une description. Les mesures ne sont reprises que si elles sont lisibles sur la photo ou dictées. Une alerte de seuil est ajoutée si besoin. Le résultat est marqué « IA · à vérifier » jusqu'à ce que tu le valides. Si tu as déjà choisi le sujet, l'IA ne l'écrase pas.
- **« Classer tout avec l'IA »** dans « à classer » : traite en lot les photos prises en rafale. Utile au retour au bureau.
- **« Dicter dans la note »** : dictée Android (Google) transformée en texte, que l'IA prend en compte.

La clé reste dans le téléphone : elle n'est jamais exportée et n'est pas sur GitHub. Tu peux la révoquer à tout moment depuis la console du fournisseur.

## Synchronisation (Supabase)

Bouton « Synchro » en haut de l'accueil › saisis ton adresse › ouvre le lien reçu par mail **sur le même appareil, dans Chrome**. Ensuite :
- tout est envoyé automatiquement au serveur du cabinet (projet Supabase `pppt`, Paris) dès qu'il y a du réseau ;
- sur un nouvel appareil ou sur le PC, connecte-toi avec la même adresse et tout est restauré ;
- l'indicateur affiche « Synchronisé », « n en attente » ou « Hors ligne ».

Réglage à faire une fois dans le tableau de bord Supabase, sinon le lien de connexion ne mène pas à l'appli : **Authentication › URL Configuration** :
- Site URL : `https://paulandre14-cmyk.github.io/PPPT-App/`
- Redirect URLs : ajouter `https://paulandre14-cmyk.github.io/PPPT-App/**`

Accès : seules les adresses présentes dans la table `membres` voient les données. Pour ajouter un collègue, ajoute son adresse dans cette table. Il faudra aussi un service d'envoi de mails (SMTP), car le service intégré de Supabase n'envoie qu'aux membres de l'organisation.

Offre gratuite : 1 Go de photos ; le projet se met en pause après 7 jours sans activité. Pour le relancer : tableau de bord Supabase › Restore.

## À savoir (prototype)

- Sans connexion à la synchro, rien n'est sauvegardé hors du téléphone : connecte-toi ou exporte en fin de visite.
- Ne pas vider les données de Chrome pour ce site : cela efface les relevés.
- Pour mettre à jour l'appli, remplace `index.html` sur GitHub. Si besoin, augmente aussi `pppt-v1` dans `sw.js`.
- Le référentiel (lots, sujets, constats, mesures) se trouve en tête du script de `index.html`, dans le tableau `SUJ`, et se modifie facilement.
