// Données du module Rapports photos : base « pppt » (table rapports_photos, stockage « rapports ») + fond IGN
import { supabase } from "../lib/supabase";

const SEAU = "rapports";

/* ---------- Rapports ---------- */
const mapRapport = (r) => ({
  id: r.id, titre: r.titre || "Rapport photographique", affaire: r.affaire || "",
  client: r.client || "", adresse: r.adresse || "", codePostal: r.code_postal || "", ville: r.ville || "",
  dateReleve: r.date_releve || "", typePrestation: r.type_prestation || "", data: r.data || null,
  createdAt: r.created_at, updatedAt: r.updated_at,
});
// Liste légère (sans le contenu des rapports)
export async function listerRapports() {
  const { data, error } = await supabase.from("rapports_photos")
    .select("id, titre, affaire, client, adresse, code_postal, ville, date_releve, type_prestation, created_at, updated_at, nb:data->photos")
    .order("updated_at", { ascending: false });
  if (error) throw error;
  return data.map((r) => ({ ...mapRapport(r), nbPhotos: Array.isArray(r.nb) ? r.nb.length : 0, terrain: false }));
}
export async function lireRapport(id) {
  const { data, error } = await supabase.from("rapports_photos").select("*").eq("id", id).single();
  if (error) throw error;
  return mapRapport(data);
}
export async function saveRapportPhotos(r) {
  const row = {
    titre: r.titre || "Rapport photographique", affaire: r.affaire || null,
    client: r.client || null, adresse: r.adresse || null, code_postal: r.codePostal || null, ville: r.ville || null,
    date_releve: r.dateReleve || null, type_prestation: r.typePrestation || null, data: r.data ?? null,
  };
  const q = r.id ? supabase.from("rapports_photos").update(row).eq("id", r.id).select().single() : supabase.from("rapports_photos").insert(row).select().single();
  const { data, error } = await q;
  if (error) throw error;
  return mapRapport(data);
}
export async function supprimerRapport(id) {
  const { data: fichiers } = await supabase.storage.from(SEAU).list(`r/${id}`, { limit: 1000 });
  if (fichiers?.length) await supabase.storage.from(SEAU).remove(fichiers.map((f) => `r/${id}/${f.name}`));
  const { error } = await supabase.from("rapports_photos").delete().eq("id", id);
  if (error) throw error;
}

/* ---------- Photos du mode terrain (stockage du serveur) ---------- */
export async function envoyerPhoto(chemin, blob) {
  const { error } = await supabase.storage.from(SEAU).upload(chemin, blob, { upsert: true, contentType: blob.type || "image/jpeg" });
  if (error) throw error;
  return chemin;
}
export async function telechargerPhoto(chemin, nom) {
  const { data, error } = await supabase.storage.from(SEAU).download(chemin);
  if (error) throw error;
  return new File([data], nom || chemin.split("/").pop(), { type: data.type || "image/jpeg" });
}

/* ---------- Fond de plan IGN (orthophotos) ---------- */

const IGN_COUCHE = "ORTHOIMAGERY.ORTHOPHOTOS";
async function lireImageIgn_(u, delai = 20000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), delai);
  try {
    const res = await fetch(u, { signal: ctrl.signal });
    if (!res.ok) { let d = ""; try { d = (await res.text()).slice(0, 120); } catch { /* corps illisible */ } throw new Error(`HTTP ${res.status}${d ? ` ${d}` : ""}`); }
    const blob = await res.blob();
    if (!blob.type.startsWith("image/")) { const d = (await blob.text()).replace(/\s+/g, " ").slice(0, 160); throw new Error(`réponse non image (${d})`); }
    return blob;
  } catch (e) { throw new Error(e.name === "AbortError" ? "délai dépassé" : (e.message === "Failed to fetch" ? "accès refusé par le navigateur (CORS / réseau)" : e.message)); }
  finally { clearTimeout(t); }
}
async function orthoParTuiles_(bbox, width, height, viaRelais) {
  const R = 20037508.342789244, [minx, miny, maxx, maxy] = bbox;
  const resCible = (maxx - minx) / width;
  const z = Math.max(1, Math.min(19, Math.ceil(Math.log2((2 * R) / (256 * resCible)))));
  const res = (2 * R) / 256 / 2 ** z, t = 256 * res;
  const x0 = Math.floor((minx + R) / t), x1 = Math.floor((maxx + R) / t), y0 = Math.floor((R - maxy) / t), y1 = Math.floor((R - miny) / t);
  if ((x1 - x0 + 1) * (y1 - y0 + 1) > 80) throw new Error("zone trop grande pour les tuiles");
  const c = document.createElement("canvas"); c.width = width; c.height = height;
  const ctx = c.getContext("2d"); ctx.fillStyle = "#ddd"; ctx.fillRect(0, 0, width, height);
  const taches = [];
  for (let x = x0; x <= x1; x += 1) for (let y = y0; y <= y1; y += 1) {
    const u = viaRelais ? `/api/ign-ortho?tile=${z},${x},${y}`
      : `https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=${IGN_COUCHE}&STYLE=normal&TILEMATRIXSET=PM&TILEMATRIX=${z}&TILEROW=${y}&TILECOL=${x}&FORMAT=image/jpeg`;
    taches.push(lireImageIgn_(u, 15000).then(createImageBitmap).then((img) => {
      const k = res / resCible;
      ctx.drawImage(img, (x * t - R - minx) / resCible, (R - y * t - maxy) / -resCible, 256 * k, 256 * k);
    }));
  }
  const r = await Promise.allSettled(taches);
  const ok = r.filter((x) => x.status === "fulfilled").length;
  if (!ok) throw new Error(r[0]?.reason?.message || "aucune tuile");
  return await new Promise((done) => c.toBlob(done, "image/jpeg", 0.85));
}

export async function fetchIgnOrtho(bbox, width, height) {
  const [minx, miny, maxx, maxy] = bbox;
  const wms = `https://data.geopf.fr/wms-r/wms?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=${IGN_COUCHE}&STYLES=&CRS=EPSG:3857&BBOX=${minx},${miny},${maxx},${maxy}&WIDTH=${width}&HEIGHT=${height}&FORMAT=image/jpeg`;
  const voies = [["WMS", () => lireImageIgn_(wms)], ["tuiles", () => orthoParTuiles_(bbox, width, height, false)]];
  const echecs = [];
  for (const [nom, f] of voies) {
    try { return await f(); } catch (e) { echecs.push(`${nom} : ${e.message}`); }
  }
  throw new Error(echecs.join(" · "));
}

/* ---------- Modèles de texte des rapports (partagés dans l'agence) ---------- */
export async function listerModeles() {
  const { data, error } = await supabase.from("modeles_rapport").select("type, titre, intro, conclusion, updated_at");
  if (error) throw error;
  return data;
}
export async function enregistrerModele(type, m) {
  const { error } = await supabase.from("modeles_rapport").upsert({ type, titre: m.titre, intro: m.intro, conclusion: m.conclusion, updated_at: new Date().toISOString() });
  if (error) throw error;
}
export async function supprimerModele(type) {
  const { error } = await supabase.from("modeles_rapport").delete().eq("type", type);
  if (error) throw error;
}
