// Mode terrain : rapports photos créés sur téléphone, stockés dans l'appareil (IndexedDB)
// puis synchronisés dès que le réseau est là : rapport → base (rapports_photos), photos → stockage « rapports ».
import { openDB } from "idb";
import * as api from "./api";

let dbPromise = null;
function db() {
  if (!dbPromise) {
    dbPromise = openDB("tripode-terrain", 1, {
      upgrade(d) {
        d.createObjectStore("rapports", { keyPath: "localId" });
        const ph = d.createObjectStore("photos", { keyPath: "id" });
        ph.createIndex("rapport", "rapportId");
        d.createObjectStore("blobs", { keyPath: "id" });
      },
    });
  }
  return dbPromise;
}

const nouvelId = (p) => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/* ---------- Rapports ---------- */
export async function listerRapports() {
  const l = await (await db()).getAll("rapports");
  return l.sort((a, b) => String(b.majLe).localeCompare(String(a.majLe)));
}
export async function lireRapport(localId) { return (await db()).get("rapports", localId); }
export async function creerRapport(meta) {
  const r = {
    localId: nouvelId("t"), serverId: null, titre: meta.titre || "Rapport photographique",
    affaire: meta.affaire || "",
    client: meta.client || "", adresse: meta.adresse || "", codePostal: meta.codePostal || "", ville: meta.ville || "",
    typePrestation: meta.typePrestation || "", intro: meta.intro || "", conclusion: meta.conclusion || "", dateReleve: meta.dateReleve || new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10), // date locale (pas UTC)
    sections: [], desordres: [], termine: false, dirty: true, majLe: new Date().toISOString(), syncLe: null, erreur: "",
  };
  await (await db()).put("rapports", r);
  return r;
}
export async function majRapport(r, champs, marquer = true) {
  const n = { ...r, ...champs, ...(marquer ? { dirty: true, majLe: new Date().toISOString() } : {}) };
  await (await db()).put("rapports", n);
  return n;
}
export async function supprimerRapportLocal(localId) {
  const d = await db();
  const photos = await d.getAllFromIndex("photos", "rapport", localId);
  const tx = d.transaction(["rapports", "photos", "blobs"], "readwrite");
  photos.forEach((p) => { tx.objectStore("photos").delete(p.id); tx.objectStore("blobs").delete(p.id); });
  tx.objectStore("rapports").delete(localId);
  await tx.done;
}

/* ---------- Photos ---------- */
export async function listerPhotos(localId) {
  const l = await (await db()).getAllFromIndex("photos", "rapport", localId);
  return l.sort((a, b) => a.ordre - b.ordre);
}
// plan : { titre, ratio } pour un plan de localisation (plan d'évacuation, façade…), rangé à part des photos du rapport
export async function ajouterPhoto(rapport, { blob, vignette, date, geo, cap, sectionId, plan = null }) {
  const d = await db();
  const existantes = await d.getAllFromIndex("photos", "rapport", rapport.localId);
  const ordre = existantes.reduce((m, p) => Math.max(m, p.ordre), 0) + 1;
  const dt = date || new Date();
  const p2 = (n) => String(n).padStart(2, "0");
  const nom = `${plan ? "PLAN_" : "T"}${dt.getFullYear()}${p2(dt.getMonth() + 1)}${p2(dt.getDate())}_${p2(dt.getHours())}${p2(dt.getMinutes())}${p2(dt.getSeconds())}_${String(ordre).padStart(3, "0")}.jpg`;
  const p = {
    id: nouvelId("p"), rapportId: rapport.localId, ordre, nom, taille: blob.size, cle: `${nom}|${blob.size}`,
    date: dt.toISOString(), geo: geo || null, cap: cap ?? null, sectionId: sectionId || "",
    legende: "", gravite: "", desordres: [], formes: [], actif: true, stockId: null,
    ...(plan ? { estPlan: true, titrePlan: plan.titre || "", ratio: plan.ratio || 0.75, sectionId: plan.sectionId || "", ...(plan.bbox ? { bboxPlan: plan.bbox } : {}) } : {}),
  };
  const tx = d.transaction(["photos", "blobs"], "readwrite");
  tx.objectStore("photos").put(p);
  tx.objectStore("blobs").put({ id: p.id, blob, vignette });
  await tx.done;
  await majRapport(rapport, {});
  return p;
}
export async function majPhoto(p, champs) {
  const n = { ...p, ...champs };
  await (await db()).put("photos", n);
  const r = await lireRapport(p.rapportId);
  if (r) await majRapport(r, {});
  return n;
}
export async function supprimerPhoto(p) {
  const d = await db();
  const tx = d.transaction(["photos", "blobs"], "readwrite");
  tx.objectStore("photos").delete(p.id); tx.objectStore("blobs").delete(p.id);
  await tx.done;
  const r = await lireRapport(p.rapportId);
  if (r) await majRapport(r, {});
}
export async function lireBlob(id) { return (await db()).get("blobs", id); }

/* ---------- Synchronisation ---------- */
// Données au format du module Rapports photos de l'appli bureau
export function donneesRapport(r, toutes) {
  const photos = toutes.filter((p) => !p.estPlan), plans = toutes.filter((p) => p.estPlan);
  // Plans de localisation : repérages « localisation » (photos placées sur le plan), images à part
  const localisations = plans.map((pl) => ({
    id: `loc_${pl.id}`, type: "localisation", photoCle: pl.cle, titre: pl.titrePlan || "", sectionId: pl.sectionId || "", ratio: pl.ratio || 0.75,
    points: photos.filter((p) => p.loc && p.loc.planId === pl.id).map((p) => ({ x: p.loc.x, y: p.loc.y, photoCle: p.cle })),
  }));
  return {
    version: 3, majLe: new Date().toISOString(), terrain: true, termine: !!r.termine,
    options: { parPage: 6, legende: "numero", avecDate: true, qualite: 1600, plan: true, tableau: true, synthese: true, ...(r.options || {}), titre: r.titre, intro: r.intro || "", conclusion: r.conclusion || "" },
    sections: r.sections, desordres: r.desordres, reperages: localisations,
    plansImages: plans.map((pl) => ({ cle: pl.cle, nom: pl.nom, stockId: pl.stockId, titre: pl.titrePlan || "" })),
    photos: photos.map((p, i) => ({
      cle: p.cle, nom: p.nom, ordre: i, actif: p.actif !== false, legende: p.legende, sectionId: p.sectionId, gravite: p.gravite,
      formes: p.formes, format: p.format || "vignette", recadrage: p.recadrage || null, desordres: p.desordres, stockId: p.stockId, geo: p.geo, cap: p.cap, date: p.date,
    })),
  };
}
let enCours = null;
const enregistrerServeur = async (r, toutes) => api.saveRapportPhotos({
  id: r.serverId, titre: r.titre, affaire: r.affaire, client: r.client, adresse: r.adresse, codePostal: r.codePostal,
  ville: r.ville, typePrestation: r.typePrestation, dateReleve: r.dateReleve, data: donneesRapport(r, toutes),
});
// Enregistre le rapport puis envoie les photos manquantes sur le serveur ; onEtat({ envoyees, total, message })
export function synchroniser(localId, onEtat = () => {}) {
  if (enCours) return enCours;
  enCours = (async () => {
    try {
      if (!navigator.onLine) return { ok: false, raison: "hors ligne" };
      let r = await lireRapport(localId);
      if (!r) return { ok: false };
      // 1er envoi : le rapport est créé sur le serveur pour obtenir son identifiant (dossier des photos)
      if (!r.serverId) {
        onEtat({ message: "Création du rapport sur le serveur…" });
        const row = await enregistrerServeur(r, await listerPhotos(localId));
        r = await majRapport(await lireRapport(localId), { serverId: row.id }, false);
      }
      const photos = await listerPhotos(localId);
      const aEnvoyer = photos.filter((p) => !p.stockId);
      for (let i = 0; i < aEnvoyer.length; i += 1) {
        if (!navigator.onLine) return { ok: false, raison: "hors ligne" };
        const p = aEnvoyer[i];
        onEtat({ envoyees: i, total: aEnvoyer.length, message: `Envoi des photos : ${i + 1} / ${aEnvoyer.length}` });
        const b = await lireBlob(p.id);
        if (!b) continue;
        const chemin = await api.envoyerPhoto(`r/${r.serverId}/${p.id}.jpg`, b.blob);
        await (await db()).put("photos", { ...p, stockId: chemin });
      }
      r = await lireRapport(localId);
      const toutes = await listerPhotos(localId);
      if (r.dirty || aEnvoyer.length) {
        onEtat({ message: "Enregistrement du rapport…" });
        await enregistrerServeur(r, toutes);
        const apres = await lireRapport(localId);
        // Une modification faite pendant l'envoi reste à synchroniser
        await majRapport(apres, { dirty: apres.majLe !== r.majLe, syncLe: new Date().toISOString(), erreur: "" }, false);
      }
      onEtat({ message: "" });
      return { ok: true };
    } catch (e) {
      const r = await lireRapport(localId);
      if (r) await majRapport(r, { erreur: e.message || String(e) }, false);
      onEtat({ message: "", erreur: e.message || String(e) });
      return { ok: false, raison: e.message };
    } finally { enCours = null; }
  })();
  return enCours;
}
export async function etatSync(r) {
  const photos = await listerPhotos(r.localId);
  return { attente: photos.filter((p) => !p.stockId).length, total: photos.length, aJour: !r.dirty && photos.every((p) => p.stockId) && !!r.serverId };
}
