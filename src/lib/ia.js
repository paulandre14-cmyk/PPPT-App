// IA (Gemini ou Claude) appelée directement depuis le navigateur.
// Réglages partagés avec le module PPPT : base IndexedDB « pppt », magasin « kv », clé « cfg ».
// La clé d'API reste sur l'appareil : elle n'est ni synchronisée ni envoyée ailleurs qu'au fournisseur choisi.

const MODELES = { gemini: "gemini-3.5-flash", claude: "claude-haiku-5-5" };

function ouvrirBase_() {
  return new Promise((ok, ko) => {
    const r = indexedDB.open("pppt", 1);
    r.onupgradeneeded = () => { r.result.createObjectStore("kv"); r.result.createObjectStore("blobs"); };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => ko(r.error);
  });
}

export async function lireCfgIa() {
  try {
    const db = await ouvrirBase_();
    const cfg = await new Promise((ok) => { const q = db.transaction("kv").objectStore("kv").get("cfg"); q.onsuccess = () => ok(q.result); q.onerror = () => ok(null); });
    db.close();
    return { prov: "none", key: "", model: "", auto: true, ...(cfg || {}) };
  } catch { return { prov: "none", key: "", model: "", auto: true }; }
}

export async function ecrireCfgIa(cfg) {
  const db = await ouvrirBase_();
  await new Promise((ok, ko) => { const tx = db.transaction("kv", "readwrite"); tx.objectStore("kv").put(cfg, "cfg"); tx.oncomplete = ok; tx.onerror = () => ko(tx.error); });
  db.close();
}

export const iaPrete = (cfg) => !!cfg && (cfg.prov === "gemini" || cfg.prov === "claude") && !!(cfg.key || "").trim();

async function appeler_(cfg, prompt) {
  const model = cfg.model || MODELES[cfg.prov];
  const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 45000);
  try {
    if (cfg.prov === "gemini") {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: "POST", signal: ctl.signal, headers: { "content-type": "application/json", "x-goog-api-key": cfg.key },
        body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig: { temperature: 0.4 } }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(`Gemini ${r.status} : ${j.error?.message || "erreur"}`);
      return (j.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("");
    }
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST", signal: ctl.signal,
      headers: { "content-type": "application/json", "x-api-key": cfg.key, "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" },
      body: JSON.stringify({ model, max_tokens: 1200, messages: [{ role: "user", content: prompt }] }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`Claude ${r.status} : ${j.error?.message || "erreur"}`);
    return (j.content || []).filter((c) => c.type === "text").map((c) => c.text).join("");
  } catch (e) {
    if (e.name === "AbortError") throw new Error("délai dépassé (réseau lent ?)");
    if (e.message === "Failed to fetch") throw new Error("pas de réseau");
    throw e;
  } finally { clearTimeout(to); }
}

// Reformulation de l'introduction ou de la conclusion d'un rapport
export async function reformuler(cfg, texte, { champ = "introduction", typeRapport = "" } = {}) {
  const prompt = `Tu aides un architecte d'une agence française (Tripode Architecture) à rédiger un rapport${typeRapport ? ` de type « ${typeRapport} »` : ""}.
Reformule le texte ci-dessous, qui est ${champ === "conclusion" ? "la conclusion" : "l'introduction"} du rapport.

Règles :
- français professionnel, clair et concis, ton neutre et factuel, à la troisième personne ;
- garde tous les faits, noms, adresses, dates, chiffres et réserves, sans rien inventer ni ajouter ;
- corrige l'orthographe, la grammaire et la ponctuation ;
- longueur proche de l'original, en un ou deux paragraphes ;
- réponds uniquement par le texte reformulé, sans titre, sans guillemets, sans commentaire.

Texte :
${texte.trim()}`;
  const r = (await appeler_(cfg, prompt)).trim().replace(/^["«»\s]+|["«»\s]+$/g, "");
  if (!r) throw new Error("réponse vide");
  return r;
}
