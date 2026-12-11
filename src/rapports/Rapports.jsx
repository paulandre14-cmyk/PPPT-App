// Module « Rapports photos » de l'appli Tripode : éditeur bureau (RapportPhotosModal) et mode terrain (TerrainApp).
import React, { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { AlertTriangle, ArrowLeft, Camera, Check, Eye, FileText, Folder, ImageIcon, Loader2, Pencil, Plus, Printer, Save, Trash2, Upload, X } from "lucide-react";
import { openDB } from "idb";
import { supabase } from "../lib/supabase";
import * as api from "./api";
import * as terrain from "./terrain";

let jsPDF = null;

let TRIPODE_LOGO_BASE64 = "", ORDRE_ARCHITECTES_BASE64 = "";

let L = null;

const memoImport_ = (fn) => { let p = null; return () => { if (!p) p = fn().catch((e) => { p = null; throw e; }); return p; }; };

const chargerPdf = memoImport_(() => import("jspdf").then((j) => { jsPDF = j.default || j.jsPDF; }));

export const chargerTripode = memoImport_(() => import("../lib/tripode").then((t) => {
  TRIPODE_LOGO_BASE64 = t.TRIPODE_LOGO_BASE64; ORDRE_ARCHITECTES_BASE64 = t.ORDRE_ARCHITECTES_BASE64;
}));

function fmtDate(d) {
  if (!d) return "—";
  const dt = new Date(d + "T00:00:00");
  if (isNaN(dt)) return d;
  return dt.toLocaleDateString("fr-FR", { day: "2-digit", month: "short", year: "numeric" });
}

function toLocalIso(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; }

function todayISO() { return toLocalIso(new Date()); }

function Field({ label, children, span }) {
  return <label className={"field" + (span ? " field-span" : "")}><span className="field-label">{label}</span>{children}</label>;
}

function Modal({ title, onClose, children, wide, extraWide, full }) {
  return (
    <div className="modal-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={"modal" + (wide ? " modal-wide" : "") + (extraWide ? " modal-extra-wide" : "") + (full ? " modal-full" : "")}>
        <div className="modal-head"><h3>{title}</h3><button className="icon-btn" onClick={onClose}><X size={18} /></button></div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

const triNaturel_ = (a, b) => a.localeCompare(b, "fr", { numeric: true, sensitivity: "base" });

const GRAVITES_PHOTO = [
  { id: "faible", label: "Faible", rgb: [46, 125, 50], css: "#2e7d32" },
  { id: "moyenne", label: "Moyenne", rgb: [214, 132, 0], css: "#d68400" },
  { id: "urgente", label: "Urgente", rgb: [198, 40, 40], css: "#c62828" },
];

const graviteInfo_ = (id) => GRAVITES_PHOTO.find((g) => g.id === id) || null;

// Types de rapport : titre, introduction et conclusion proposés (modifiables ensuite).
// Les textes sont des modèles : [client], [adresse] et [date] sont remplacés par les données du rapport.
const TYPES_RAPPORT_ = [
  { id: "Constat", titre: "Rapport de constat",
    intro: "À la demande de [client], Tripode Architecture s'est rendu sur place le [date] au [adresse] afin de constater l'état des lieux. Le présent rapport décrit les observations faites lors de la visite, illustrées par des photographies. Il ne comporte ni recherche des causes ni préconisation de travaux.",
    conclusion: "Les constatations ci-dessus reflètent l'état observé le jour de la visite, depuis les zones accessibles, sans sondage ni démontage." },
  { id: "Expertise", titre: "Rapport d'expertise",
    intro: "À la demande de [client], Tripode Architecture a procédé le [date] à l'examen technique du [adresse]. Le présent rapport présente les désordres relevés, l'analyse de leurs causes probables et les préconisations de reprise.",
    conclusion: "Les causes probables et les travaux de reprise sont précisés pour chaque désordre. Ces conclusions reposent sur un examen visuel des parties accessibles, sans sondage destructif ; des investigations complémentaires pourront être nécessaires pour les confirmer." },
  { id: "Diagnostic", titre: "Rapport de diagnostic",
    intro: "À la demande de [client], Tripode Architecture a réalisé le [date] le diagnostic du [adresse]. Le présent rapport décrit l'état des ouvrages observés, les désordres relevés classés par gravité et les préconisations de travaux, hiérarchisées par priorité.",
    conclusion: "Les désordres de gravité urgente sont à traiter sans délai ; les autres travaux peuvent être programmés selon les priorités indiquées. Ce diagnostic repose sur un examen visuel des parties accessibles, sans sondage destructif." },
];
const CHAMPS_MODELE_ = [["[client]", "Client"], ["[adresse]", "Adresse"], ["[date]", "Date du relevé"]];

// Modèles personnalisés par l'agence : copie locale (hors ligne) et table « modeles_rapport » du serveur
const CLE_MODELES_ = "tripode-modeles-rapport";
const lireModelesLocaux_ = () => { try { return JSON.parse(localStorage.getItem(CLE_MODELES_) || "{}") || {}; } catch { return {}; } };
let MODELES_PERSO_ = lireModelesLocaux_();
const ecouteursModeles_ = new Set();
function majModelesLocaux_(m) {
  MODELES_PERSO_ = m;
  try { localStorage.setItem(CLE_MODELES_, JSON.stringify(m)); } catch { /* stockage indisponible */ }
  ecouteursModeles_.forEach((f) => f());
}
function useModelesRapport_() {
  const [, setN] = useState(0);
  useEffect(() => { const f = () => setN((n) => n + 1); ecouteursModeles_.add(f); return () => { ecouteursModeles_.delete(f); }; }, []);
  return MODELES_PERSO_;
}
// Modèle en vigueur pour un type : version de l'agence, sinon le texte d'origine
function modeleBrut_(type) {
  const d = TYPES_RAPPORT_.find((x) => x.id === type); if (!d) return null;
  const p = MODELES_PERSO_[type];
  return p && !p.reinit ? { titre: p.titre ?? d.titre, intro: p.intro ?? d.intro, conclusion: p.conclusion ?? d.conclusion } : { titre: d.titre, intro: d.intro, conclusion: d.conclusion };
}
// Envoie les modifications faites hors ligne, puis reprend les modèles du serveur
let synchroModelesEnCours_ = null;
export function synchroModeles_() {
  if (synchroModelesEnCours_) return synchroModelesEnCours_;
  synchroModelesEnCours_ = (async () => {
    const avant = MODELES_PERSO_, loc = { ...avant };
    for (const [type, m] of Object.entries(loc)) {
      if (!m.attente) continue;
      if (m.reinit) { await api.supprimerModele(type); delete loc[type]; } else { await api.enregistrerModele(type, m); loc[type] = { ...m, attente: false }; }
    }
    const l = await api.listerModeles();
    const res = {};
    Object.entries(MODELES_PERSO_).forEach(([t, m]) => { if (m !== avant[t]) res[t] = m; }); // modifié pendant la synchro
    Object.entries(loc).forEach(([t, m]) => { if (m.attente && !res[t]) res[t] = m; }); // envoi en échec
    l.forEach((r) => { if (!res[r.type]) res[r.type] = { titre: r.titre, intro: r.intro, conclusion: r.conclusion, attente: false }; });
    majModelesLocaux_(res);
  })().catch(() => { /* hors ligne : la copie locale sert */ }).finally(() => { synchroModelesEnCours_ = null; });
  return synchroModelesEnCours_;
}
async function enregistrerModeles_(modifs) {
  const loc = { ...MODELES_PERSO_ };
  Object.entries(modifs).forEach(([t, m]) => { loc[t] = m === null ? { reinit: true, attente: true } : { ...m, attente: true }; });
  majModelesLocaux_(loc);
  await synchroModeles_();
  return !Object.values(MODELES_PERSO_).some((m) => m.attente);
}

// Remplit un modèle avec les données du rapport
function remplirModele_(tpl, m = {}) {
  const rue = (m.adresse || "").trim(), ville = (m.ville || "").trim(), client = (m.client || "").trim();
  const adr = [rue, [m.codePostal, m.ville].filter((x) => (x || "").trim()).join(" ")].filter(Boolean).join(", ");
  const d = m.dateReleve ? new Date(`${m.dateReleve}T12:00:00`) : new Date();
  let t = String(tpl || "");
  // client absent : « de [client] » → « du maître d'ouvrage »
  t = client ? t.split("[client]").join(client) : t.replace(/\bde \[client\]/g, "du maître d'ouvrage").split("[client]").join("le maître d'ouvrage");
  // rue absente : « au [adresse] » → « à Vaucresson », « du [adresse] » → « du site, à Vaucresson »
  if (!rue) t = t.replace(/\bau \[adresse\]/g, ville ? `à ${ville}` : "").replace(/\bdu \[adresse\]/g, ville ? `du site, à ${ville}` : "du site");
  t = t.split("[adresse]").join(adr || ville).split("[date]").join(d.toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" }));
  return t.replace(/[ \t]+/g, " ").replace(/ ([,.])/g, "$1").replace(/,\s*,/g, ",").trim();
}
const titresModeles_ = () => ["Rapport photographique", ...TYPES_RAPPORT_.flatMap((t) => [t.titre, modeleBrut_(t.id).titre])];
// Texte du modèle complété avec le client, l'adresse et la date du relevé
function modeleRapport_(type, m = {}) {
  const b = modeleBrut_(type); if (!b) return null;
  return { titre: b.titre, intro: remplirModele_(b.intro, m), conclusion: remplirModele_(b.conclusion, m) };
}
// Texte vide ou issu d'un modèle (remplaçable sans demander)
const texteModele_ = (v, m = {}) => {
  const x = (v || "").trim(); if (!x) return true;
  if (/^À la demande .+, Tripode Architecture (s'est rendu sur place|a procédé|a réalisé) /.test(x)) return true;
  return TYPES_RAPPORT_.some((t) => { const g = modeleRapport_(t.id, m); return t.conclusion === x || g.intro === x || g.conclusion === x; });
};
// Changement de type : titre, introduction et conclusion du modèle ; un texte rédigé n'est remplacé qu'après accord
function changementsType_(type, actuel, mission) {
  const mod = modeleRapport_(type, mission);
  const ch = {};
  if (titresModeles_().includes(actuel.titre || "")) ch.titre = mod ? mod.titre : "Rapport photographique";
  const modeles = texteModele_(actuel.intro, mission) && texteModele_(actuel.conclusion, mission);
  if (mod) { if (modeles || window.confirm(`Remplacer l'introduction et la conclusion par celles du modèle « ${type} » ?`)) { ch.intro = mod.intro; ch.conclusion = mod.conclusion; } }
  else { if (texteModele_(actuel.intro, mission)) ch.intro = ""; if (texteModele_(actuel.conclusion, mission)) ch.conclusion = ""; }
  return ch;
}
// Sous-titre de couverture : la prestation, sauf si le titre la dit déjà (« Rapport de diagnostic » / Diagnostic)
const sansAccents_ = (x) => String(x || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const prestationAffichee_ = (mission, titre) => { const p = (mission?.typePrestation || "").trim(); return p && !sansAccents_(titre).includes(sansAccents_(p)) ? p : ""; };
// Choix du type de rapport : Constat, Expertise, Diagnostic, ou Autre (texte libre)
function ChoixTypeRapport({ value, onChange, classe = "" }) {
  const standard = TYPES_RAPPORT_.some((t) => t.id === value);
  const [autre, setAutre] = useState(!!value && !standard);
  const ref = useRef(null);
  return (
    <div className={"type-rapport " + classe}>
      <div className="type-rapport-choix">
        {TYPES_RAPPORT_.map((t) => <button key={t.id} type="button" className={value === t.id && !autre ? "actif" : ""} onClick={() => { setAutre(false); onChange(t.id); }}>{t.id}</button>)}
        <button type="button" className={autre ? "actif" : ""} onClick={() => { setAutre(true); if (standard) onChange(""); setTimeout(() => ref.current?.focus(), 0); }}>Autre</button>
      </div>
      {autre && <input ref={ref} value={standard ? "" : value} onChange={(e) => onChange(e.target.value)} placeholder="Type de rapport (ex. État des lieux avant travaux)" />}
    </div>
  );
}

const SECTIONS_SUGGEREES = ["Vues générales", "Toiture", "Façade sur rue", "Façade sur cour", "Pignon", "Cheminées", "Zinguerie / gouttières", "Détails et désordres"];

const COULEURS_ANNOTATION = ["#e53935", "#fdd835", "#ffffff", "#1e88e5"];

const DESORDRES_COURANTS = ["Fissure", "Fissure traversante", "Microfissures / faïençage", "Éclat de béton", "Éclat de béton, armatures apparentes et corrodées", "Épaufrure", "Décollement d'enduit", "Enduit dégradé / pulvérulent", "Joint dégradé", "Coulures / salissures", "Mousses et végétation", "Humidité / traces d'infiltration", "Ardoise cassée", "Ardoises glissées / manquantes", "Tuiles déplacées / cassées", "Faîtage dégradé", "Solin dégradé", "Zinguerie dégradée", "Chéneau / gouttière obstrué(e)", "Descente EP dégradée", "Garde-corps corrodé", "Menuiserie dégradée", "Souche de cheminée dégradée", "Couvertine absente / déposée"];

const cleRapportPhoto_ = (file) => `${file.name}|${file.size}`;

async function lireExifPhoto_(file) {
  const out = {};
  try {
    const buf = await file.slice(0, 256 * 1024).arrayBuffer();
    const v = new DataView(buf);
    if (v.byteLength < 4 || v.getUint16(0) !== 0xffd8) return out;
    let off = 2;
    while (off + 4 <= v.byteLength && v.getUint8(off) === 0xff) {
      const marker = v.getUint8(off + 1);
      const len = v.getUint16(off + 2);
      if (marker === 0xda) break;
      if (marker === 0xe1 && off + 10 <= v.byteLength && v.getUint32(off + 4) === 0x45786966) {
        try { lireTiff_(v, off + 10, out); } catch { /* EXIF tronqué : on garde ce qui a été lu */ }
      }
      off += 2 + len;
    }
    const txt = new TextDecoder("latin1").decode(new Uint8Array(buf));
    const xmp = (nom) => { const m = txt.match(new RegExp(`${nom}(?:="|>)\\s*([+-]?[\\d.]+)`)); return m ? Number(m[1]) : null; };
    const yaw = xmp("GimbalYawDegree") ?? xmp("FlightYawDegree");
    if (yaw != null && Number.isFinite(yaw)) out.yaw = yaw;
    const h = xmp("RelativeAltitude");
    if (h != null && Number.isFinite(h)) out.hauteur = h;
    if (out.lat == null) { const la = xmp("GpsLatitude"), lo = xmp("GpsLongitude") ?? xmp("GpsLongtitude"); if (la && lo) { out.lat = la; out.lon = lo; } }
  } catch { /* fichier illisible : pas de métadonnées */ }
  return out;
}

function lireTiff_(v, t, out) {
  const le = v.getUint16(t) === 0x4949;
  const u16 = (o) => v.getUint16(t + o, le), u32 = (o) => v.getUint32(t + o, le);
  const ifd = (o) => { const n = u16(o), e = {}; for (let i = 0; i < n; i += 1) { const p = o + 2 + i * 12; e[u16(p)] = { count: u32(p + 4), p: p + 8 }; } return e; };
  const rat = (o) => u32(o) / (u32(o + 4) || 1);
  const ascii = (en) => { const o = en.count > 4 ? u32(en.p) : en.p; let s = ""; for (let i = 0; i < en.count - 1; i += 1) s += String.fromCharCode(v.getUint8(t + o + i)); return s; };
  const ifd0 = ifd(u32(4));
  if (ifd0[0x8769]) {
    const ex = ifd(u32(ifd0[0x8769].p));
    const d = ex[0x9003] ? ascii(ex[0x9003]) : "";
    const m = d.match(/^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/);
    if (m) out.date = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  }
  if (ifd0[0x8825]) {
    const g = ifd(u32(ifd0[0x8825].p));
    const dms = (en) => { const o = u32(en.p); return rat(o) + rat(o + 8) / 60 + rat(o + 16) / 3600; };
    if (g[2] && g[4]) {
      let lat = dms(g[2]), lon = dms(g[4]);
      if (g[1] && String.fromCharCode(v.getUint8(t + g[1].p)) === "S") lat = -lat;
      if (g[3] && String.fromCharCode(v.getUint8(t + g[3].p)) === "W") lon = -lon;
      if (lat || lon) { out.lat = lat; out.lon = lon; }
    }
    if (g[0x11]) { const cap = rat(u32(g[0x11].p)); if (Number.isFinite(cap)) out.yaw = cap; } // cap de prise de vue (smartphones)
  }
}

const epaisseurAnnotation_ = (w, h) => Math.max(2, Math.round(Math.max(w, h) * 0.005));

function boiteTexteAnnotation_(ctx, f, w, h) {
  const ep = epaisseurAnnotation_(w, h), fs = ep * 7 * (f.taille || 1), pad = fs * 0.3;
  ctx.save(); ctx.font = `bold ${fs}px Helvetica, Arial, sans-serif`;
  const lignes = String(f.texte || "").split("\n");
  const tw = Math.max(...lignes.map((l) => ctx.measureText(l).width), fs * 0.5);
  ctx.restore();
  const bw = tw + pad * 2, bh = lignes.length * fs * 1.15 + pad * 1.2;
  const fl = f.type === "legende" || f.type === "desordre";
  const ax = (fl ? f.x2 : f.x1) * w, ay = (fl ? f.y2 : f.y1) * h;
  // l'étiquette reste entièrement dans la photo
  const x = Math.max(0, Math.min(w - bw, fl ? ax - bw / 2 : ax - pad)), y = Math.max(0, Math.min(h - bh, ay - bh / 2));
  return { x, y, w: bw, h: bh, fs, pad, lignes };
}

function teteFleche_(ctx, xa, ya, x2, y2, t) {
  const a = Math.atan2(y2 - ya, x2 - xa);
  ctx.beginPath(); ctx.moveTo(xa, ya); ctx.lineTo(x2 - Math.cos(a) * t * 0.6, y2 - Math.sin(a) * t * 0.6); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(x2, y2); ctx.lineTo(x2 - t * Math.cos(a - 0.45), y2 - t * Math.sin(a - 0.45)); ctx.lineTo(x2 - t * Math.cos(a + 0.45), y2 - t * Math.sin(a + 0.45)); ctx.closePath(); ctx.fill();
}

function dessinerAnnotations_(ctx, formes, w, h) {
  const ep = epaisseurAnnotation_(w, h);
  (formes || []).forEach((f) => {
    ctx.save();
    ctx.strokeStyle = f.couleur; ctx.fillStyle = f.couleur; ctx.lineWidth = ep; ctx.lineCap = "round"; ctx.lineJoin = "round";
    ctx.shadowColor = "rgba(0,0,0,.55)"; ctx.shadowBlur = ep * 1.5;
    const x1 = f.x1 * w, y1 = f.y1 * h, x2 = f.x2 * w, y2 = f.y2 * h;
    if (f.type === "rect") ctx.strokeRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
    else if (f.type === "cercle") { ctx.beginPath(); ctx.ellipse((x1 + x2) / 2, (y1 + y2) / 2, Math.max(1, Math.abs(x2 - x1) / 2), Math.max(1, Math.abs(y2 - y1) / 2), 0, 0, 2 * Math.PI); ctx.stroke(); }
    else if (f.type === "fleche") teteFleche_(ctx, x1, y1, x2, y2, ep * 5);
    else if ((f.type === "texte" || f.type === "legende" || f.type === "desordre") && f.texte) {
      const b = boiteTexteAnnotation_(ctx, f, w, h);
      const deso = f.type === "desordre";
      if (deso) { ctx.beginPath(); ctx.arc(x1, y1, ep * 1.6, 0, 2 * Math.PI); ctx.fill(); }
      if (f.type === "legende" || deso) {
        // flèche du bord de l'étiquette vers le point visé (x1, y1)
        const cx = b.x + b.w / 2, cy = b.y + b.h / 2, dx = x1 - cx, dy = y1 - cy;
        const k = Math.min(Math.abs(dx) > 0 ? (b.w / 2) / Math.abs(dx) : Infinity, Math.abs(dy) > 0 ? (b.h / 2) / Math.abs(dy) : Infinity, 1);
        if (k < 1) teteFleche_(ctx, cx + dx * k, cy + dy * k, x1, y1, ep * 5);
      }
      ctx.shadowBlur = 0; ctx.fillStyle = "rgba(0,0,0,.65)"; ctx.fillRect(b.x, b.y, b.w, b.h);
      if (f.type === "legende" || deso) { ctx.strokeStyle = f.couleur; ctx.lineWidth = Math.max(1, ep * (deso ? 0.8 : 0.5)); ctx.strokeRect(b.x, b.y, b.w, b.h); }
      ctx.font = `bold ${b.fs}px Helvetica, Arial, sans-serif`; ctx.textBaseline = "middle"; ctx.fillStyle = deso ? "#fff" : f.couleur;
      b.lignes.forEach((l, i) => ctx.fillText(l, b.x + b.pad, b.y + b.pad * 0.6 + b.fs * 1.15 * (i + 0.5)));
    }
    ctx.restore();
  });
}

function distanceAnnotation_(ctx, f, w, h, x, y) {
  const x1 = f.x1 * w, y1 = f.y1 * h, x2 = f.x2 * w, y2 = f.y2 * h;
  const seg = (ax, ay, bx, by) => { const l2 = (bx - ax) ** 2 + (by - ay) ** 2; const t = l2 ? Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / l2)) : 0; return Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay)); };
  if (f.type === "fleche") return seg(x1, y1, x2, y2);
  if (f.type === "rect") {
    const l = Math.min(x1, x2), r = Math.max(x1, x2), t = Math.min(y1, y2), b = Math.max(y1, y2);
    return Math.min(seg(l, t, r, t), seg(r, t, r, b), seg(r, b, l, b), seg(l, b, l, t));
  }
  if (f.type === "cercle") {
    const cx = (x1 + x2) / 2, cy = (y1 + y2) / 2, rx = Math.max(1, Math.abs(x2 - x1) / 2), ry = Math.max(1, Math.abs(y2 - y1) / 2);
    return Math.abs(Math.hypot((x - cx) / rx, (y - cy) / ry) - 1) * Math.min(rx, ry);
  }
  const b = boiteTexteAnnotation_(ctx, f, w, h);
  const dansBoite = x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h ? 0 : Infinity;
  return f.type === "legende" || f.type === "desordre" ? Math.min(dansBoite, seg(b.x + b.w / 2, b.y + b.h / 2, x1, y1)) : dansBoite;
}

// Désordre placé sur la photo : étiquette « D1 Fissure » à jour (code, intitulé, couleur de gravité)
function resoudreDesordresFormes_(formes, desordres, codes, garder = false) {
  if (!formes || !formes.some((f) => f.type === "desordre")) return formes || [];
  if (!desordres) return formes;
  const parId = new Map(desordres.map((d) => [d.id, d]));
  return formes.flatMap((f) => {
    if (f.type !== "desordre") return [f];
    const d = parId.get(f.desordreId);
    if (!d) return garder ? [{ ...f, texte: "Désordre supprimé", couleur: "#888" }] : [];
    const g = graviteInfo_(d.gravite);
    return [{ ...f, texte: [codes && codes.get(d.id), d.titre].filter(Boolean).join(" ") || "Désordre", couleur: g ? g.css : f.couleur }];
  });
}

// Désordres rattachés à la photo après une annotation : un désordre placé est rattaché ;
// retirer un repère qui avait créé le rattachement le retire aussi
function liensDesordresApres_(desordresPhoto, anciennes, nouvelles) {
  const ids = new Set(desordresPhoto || []);
  const apres = new Set((nouvelles || []).filter((f) => f.type === "desordre").map((f) => f.desordreId));
  (anciennes || []).filter((f) => f.type === "desordre" && f.lie && !apres.has(f.desordreId)).forEach((f) => ids.delete(f.desordreId));
  apres.forEach((id) => ids.add(id));
  const res = [...ids];
  const avant = desordresPhoto || [];
  return res.length === avant.length && res.every((id) => avant.includes(id)) ? null : res;
}

async function chargerImage_(src) {
  return new Promise((ok, ko) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ko(new Error("Image illisible")); i.src = src; });
}

const estHeic_ = (f) => /\.(heic|heif)$/i.test(f.name) || /image\/hei[cf]/i.test(f.type || "");

async function convertirHeic_(file) {
  const nom = file.name.replace(/\.(heic|heif)$/i, ".jpg");
  // 1) Navigateur qui lit le HEIC (Safari) : décodage natif, réduit à 4096 px (limite des canvas sur iPad)
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, 4096 / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close && bmp.close();
    const blob = await new Promise((ok) => c.toBlob(ok, "image/jpeg", 0.92));
    if (blob) return new File([blob], nom, { type: "image/jpeg", lastModified: file.lastModified });
  } catch { /* navigateur sans HEIC natif (Chrome, Edge, Firefox) */ }
  // 2) Décodeur libheif récent (photos iPhone actuelles, y compris iOS 17/18)
  const { heicTo } = await import("heic-to");
  const blob = await heicTo({ blob: file, type: "image/jpeg", quality: 0.92 });
  return new File([blob], nom, { type: "image/jpeg", lastModified: file.lastModified });
}

async function lireExifHeic_(file) {
  const out = {};
  try {
    const buf = await file.arrayBuffer();
    const o = new Uint8Array(buf), v = new DataView(buf);
    for (let i = 0; i < o.length - 10; i += 1) {
      if (o[i] === 0x45 && o[i + 1] === 0x78 && o[i + 2] === 0x69 && o[i + 3] === 0x66 && o[i + 4] === 0 && o[i + 5] === 0
        && ((o[i + 6] === 0x49 && o[i + 7] === 0x49) || (o[i + 6] === 0x4d && o[i + 7] === 0x4d))) {
        try { lireTiff_(v, i + 6, out); } catch { /* EXIF tronqué */ }
        break;
      }
    }
  } catch { /* fichier illisible */ }
  return out;
}

function canvasPhoto_(img, maxPx, formes = [], rec = null) {
  const r = rec && rec.w > 0 && rec.h > 0 ? rec : { x: 0, y: 0, w: 1, h: 1 };
  const W = img.naturalWidth || img.width, H = img.naturalHeight || img.height;
  const sw = W * r.w, sh = H * r.h;
  const k = Math.min(1, maxPx / Math.max(sw, sh));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(sw * k)); c.height = Math.max(1, Math.round(sh * k));
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(img, W * r.x, H * r.y, sw, sh, 0, 0, c.width, c.height);
  if (formes && formes.length) {
    const recalees = formes.map((f) => ({ ...f, x1: (f.x1 - r.x) / r.w, y1: (f.y1 - r.y) / r.h, x2: (f.x2 - r.x) / r.w, y2: (f.y2 - r.y) / r.h }));
    dessinerAnnotations_(ctx, recalees, c.width, c.height);
  }
  return c;
}

async function preparerPhotoRapport_(file, maxPx, formes = [], recadrage = null) {
  const url = URL.createObjectURL(file);
  try {
    const img = await chargerImage_(url).catch(() => { throw new Error(`Image illisible : ${file.name}`); });
    const c = canvasPhoto_(img, maxPx, formes, recadrage);
    return { nom: file.name, dataUrl: c.toDataURL("image/jpeg", 0.82), w: c.width, h: c.height };
  } finally { URL.revokeObjectURL(url); }
}

async function decouperOriginal_(file, recadrage) {
  const url = URL.createObjectURL(file);
  try {
    const img = await chargerImage_(url);
    const c = canvasPhoto_(img, 100000, [], recadrage);
    return await new Promise((ok) => c.toBlob(ok, "image/jpeg", 0.93));
  } finally { URL.revokeObjectURL(url); }
}

const blobEnDataUrl_ = (blob) => new Promise((ok, ko) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = ko; r.readAsDataURL(blob); });

const PLAN_PHOTOS_W = 180, PLAN_PHOTOS_H = 205;

function cadragePlan_(points, vue = {}) {
  // Le cadrage se fait sur les positions GPS d'origine (lat0 / lon0) : corriger un point ne fait pas bouger le plan
  const merc = points.map((p) => ({ ...p, m: toMerc(p.lat, p.lon), m0: toMerc(p.lat0 ?? p.lat, p.lon0 ?? p.lon) }));
  const xs = merc.map((p) => p.m0[0]), ys = merc.map((p) => p.m0[1]);
  const latMoy = points.reduce((s, p) => s + p.lat, 0) / points.length;
  const kMerc = 1 / Math.cos((latMoy * Math.PI) / 180); // mètres Mercator par mètre réel
  let minx = Math.min(...xs), maxx = Math.max(...xs), miny = Math.min(...ys), maxy = Math.max(...ys);
  const marge = Math.max(25 * kMerc, 0.18 * Math.max(maxx - minx, maxy - miny));
  minx -= marge; maxx += marge; miny -= marge; maxy += marge;
  const ratio = PLAN_PHOTOS_W / PLAN_PHOTOS_H;
  const cx = (minx + maxx) / 2, cy = (miny + maxy) / 2;
  let w = maxx - minx, h = maxy - miny;
  if (w / h > ratio) h = w / ratio; else w = h * ratio;
  const zoom = Math.max(0.25, Math.min(8, Number(vue.zoom) || 1));
  w /= zoom; h /= zoom;
  const ccx = cx + (Number(vue.dx) || 0) * w, ccy = cy - (Number(vue.dy) || 0) * h;
  const bbox = [ccx - w / 2, ccy - h / 2, ccx + w / 2, ccy + h / 2].map((v) => Math.round(v * 10) / 10);
  const pts = merc.map((p) => ({ num: p.num, id: p.id, cle: p.cle, gravite: p.gravite, yaw: p.yaw, bulle: p.bulle, u: (p.m[0] - bbox[0]) / w, v: (bbox[3] - p.m[1]) / h }));
  return {
    bbox, largeurSolM: w / kMerc, w, h,
    points: pts.filter((p) => p.u >= 0 && p.u <= 1 && p.v >= 0 && p.v <= 1),
    horsCadre: pts.filter((p) => !(p.u >= 0 && p.u <= 1 && p.v >= 0 && p.v <= 1)).map((p) => p.num),
  };
}

function pointPlan_(f, options, extra = {}) {
  const a = options.planAjust || {}, c = f.cle;
  const pos = a.pos?.[c], cap = a.cap?.[c], bulle = a.bulle?.[c];
  return { cle: c, lat0: f.exif.lat, lon0: f.exif.lon, lat: pos ? pos.lat : f.exif.lat, lon: pos ? pos.lon : f.exif.lon, yaw: cap != null ? cap : f.exif.yaw, bulle: bulle || null, ...extra };
}

const mercVersLatLon_ = (x, y) => ({ lon: (x / MERC) * 180, lat: (Math.atan(Math.exp((y / MERC) * Math.PI)) * 360) / Math.PI - 90 });

function bullesPlan_(pts, W, H, tb) {
  const auto = placerBulles_(pts, W, H, tb);
  return pts.map((p, i) => (p.bulle ? { x: p.x + p.bulle.dx, y: p.y + p.bulle.dy } : auto[i]));
}

const _fondsPlan = new Map();

function fondPlanIgn_(bbox) {
  const cle = bbox.join(",");
  if (!_fondsPlan.has(cle)) {
    const pxW = 1200, pxH = Math.round(1200 * PLAN_PHOTOS_H / PLAN_PHOTOS_W);
    const p = api.fetchIgnOrtho(bbox, pxW, pxH).then(blobEnDataUrl_);
    p.catch(() => _fondsPlan.delete(cle)); // nouvel essai la prochaine fois
    _fondsPlan.set(cle, p);
  }
  return _fondsPlan.get(cle);
}

function groupesPlan_(photos, sections, options) {
  const global = [{ cle: "__global", photos, vue: options.planVue || {} }];
  if (!options.planParSection || !sections.length || !photos.length) return global;
  const ids = new Set(sections.map((s) => s.id));
  const cleDe = (f) => (ids.has(f.sectionId) ? f.sectionId : "");
  const res = [...sections.map((s) => s.id), ""].map((k) => ({ cle: k, photos: photos.filter((f) => cleDe(f) === k), vue: options.planVueSections?.[k] || {} })).filter((g) => g.photos.length);
  return res.length === 1 && res[0].cle === "" ? global : res;
}

async function preparerPlanPhotos_(points, vue) {
  const c = cadragePlan_(points, vue);
  let image = null, erreur = "";
  try { image = await fondPlanIgn_(c.bbox); } catch (e) { erreur = e.message; console.warn("Plan IGN indisponible", e); }
  return { ...c, image, erreur };
}

function placerBulles_(pts, W, H, taille = 1, pas = 7.5 * taille, dMin = 4 + 4 * taille) {
  if (!pts.length) return [];
  const marge = 3.5;
  const slots = [];
  for (let y = marge + 2.5; y <= H - marge - 2.5; y += pas) for (let x = marge + 3; x <= W - marge - 3; x += pas) {
    if (x < 34 && y > H - 14) continue; // coin de l'échelle
    if (x > W - 16 && y < 16) continue; // flèche du nord
    let d = Infinity; for (const p of pts) d = Math.min(d, Math.hypot(p.x - x, p.y - y));
    if (d >= dMin) slots.push({ x, y });
  }
  if (slots.length < pts.length) return pas > 3 ? placerBulles_(pts, W, H, taille, pas * 0.85, dMin * 0.8) : pts.map((p) => ({ x: p.x, y: p.y }));
  // Affectation gloutonne : à chaque tour, le couple point / emplacement libre le plus proche
  const res = new Array(pts.length), libres = slots.slice(), reste = pts.map((_, i) => i);
  while (reste.length) {
    let best = null;
    for (const i of reste) for (let j = 0; j < libres.length; j += 1) {
      const d = Math.hypot(pts[i].x - libres[j].x, pts[i].y - libres[j].y);
      if (!best || d < best.d) best = { i, j, d };
    }
    res[best.i] = libres[best.j]; libres.splice(best.j, 1); reste.splice(reste.indexOf(best.i), 1);
  }
  // Décroisement : échanger les bulles de deux lignes qui se croisent raccourcit le total, donc la boucle se termine
  const orient = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const croise = (p1, p2, p3, p4) => {
    const d1 = orient(p3, p4, p1), d2 = orient(p3, p4, p2), d3 = orient(p1, p2, p3), d4 = orient(p1, p2, p4);
    return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
  };
  for (let tour = 0, change = true; change && tour < 400; tour += 1) {
    change = false;
    for (let i = 0; i < pts.length; i += 1) for (let j = i + 1; j < pts.length; j += 1) {
      if (croise(pts[i], res[i], pts[j], res[j])) { [res[i], res[j]] = [res[j], res[i]]; change = true; }
    }
  }
  return res;
}

const RP_ = { mX: 15, W: 180, bas: 274, gap: 4, haut: 25 };

const RANG_GRAVITE_ = { faible: 1, moyenne: 2, urgente: 3 };

function graviteEffective_(p, desoParId) {
  let g = p.gravite || "";
  (p.desordres || []).forEach((id) => { const d = desoParId.get(id); if (d && (RANG_GRAVITE_[d.gravite] || 0) > (RANG_GRAVITE_[g] || 0)) g = d.gravite; });
  return g;
}

function codesDesordres_(desordres, photos) {
  const premier = new Map();
  photos.forEach((p) => (p.desordres || []).forEach((id) => { if (!premier.has(id)) premier.set(id, p.num); }));
  const ordre = desordres.map((d, i) => [d, i]).sort((a, b) => (premier.get(a[0].id) ?? 1e9) - (premier.get(b[0].id) ?? 1e9) || a[1] - b[1]).map(([d]) => d.id);
  return { codes: new Map(ordre.map((id, i) => [id, `D${i + 1}`])), ordre };
}

const LIGNES_FICHE_ = (mission, infos, nbPhotos, nbObs, options) => [
  ["Affaire", mission.code || "—"], ["Client", mission.client || "—"], ["Adresse du site", infos.adresse || "—"],
  ...(estCharteTripode_(options) ? [] : [["Date(s) de vol", infos.datesVol || "—"], ["Télépilote", infos.telepilote || "—"], ["Drone", infos.drone || "—"]]),
  ["Photographies", `${nbPhotos}${nbObs ? ` dont ${nbObs} avec observation` : ""}`], ["Rapport établi le", fmtDate(todayISO())],
];

const hFiche_ = (options) => (estCharteTripode_(options) ? 3 : 4) * 6.2 + 6;

const COLS_TABLEAU_ = [14, 78, 38, 18, 20, 12];

function planifierRapport_({ photos, sections = [], options, mission, desordres = [], reperages = [], planCles = [], mesure, couverture, edition = false }) {
  const { W, bas, gap } = RP_;
  const rowsPleine = options.parPage === 8 ? 4 : 3;
  const cellH = (bas - 25 - gap * (rowsPleine - 1)) / rowsPleine, cellW = (W - gap) / 2;
  const desoParId = new Map(desordres.map((d) => [d.id, d]));
  const { codes, ordre } = codesDesordres_(desordres, photos);
  const idsSections = new Set(sections.map((s) => s.id));
  photos.forEach((p) => {
    p.sectionId = idsSections.has(p.sectionId) ? p.sectionId : "";
    p.tags = (p.desordres || []).filter((id) => desoParId.has(id)).sort((a, b) => ordre.indexOf(a) - ordre.indexOf(b)).map((id) => codes.get(id));
    p.gEff = graviteEffective_(p, desoParId);
    p.page = null;
  });
  const capH = photos.some((p) => (p.legende || "").trim() || p.tags.length) ? 12 : (options.legende === "aucune" && !photos.some((p) => p.gEff) ? 0 : 5);
  const groupes = [];
  photos.forEach((p) => { const d = groupes[groupes.length - 1]; if (d && d.sectionId === p.sectionId) d.photos.push(p); else groupes.push({ sectionId: p.sectionId, photos: [p] }); });
  const avecSections = sections.length > 0 && groupes.some((g) => g.sectionId);
  const titreSection = (id) => sections.find((s) => s.id === id)?.titre || (avecSections ? "Autres photos" : "");
  // Désordres et observations isolées (photo avec gravité, sans désordre)
  const items = [];
  ordre.forEach((id) => {
    const d = desoParId.get(id), ph = photos.filter((p) => (p.desordres || []).includes(id));
    items.push({ cle: id, ref: codes.get(id), titre: d.titre || "—", gravite: d.gravite || "", photos: ph });
  });
  photos.filter((p) => p.gravite && !p.tags.length).forEach((p) => items.push({ cle: p.id, ref: `Ph. ${p.num}`, titre: p.legende || "—", gravite: p.gravite, photos: [p] }));
  const itemsGrav = items.filter((i) => i.gravite);
  const trier = (l) => l.map((x, i) => [x, i]).sort((a, b) => (RANG_GRAVITE_[b[0].gravite] || 0) - (RANG_GRAVITE_[a[0].gravite] || 0) || a[1] - b[1]).map(([x]) => x);
  // Tableaux des désordres : avec des sections, un tableau à la fin de chaque section (réglable)
  // et un tableau global en fin de rapport s'il est demandé ; sans section, le tableau unique habituel
  const sectionsPresentes = sections.length > 0 && photos.some((p) => idsSections.has(p.sectionId));
  const avecTableauxSections = sectionsPresentes && options.tableauSections !== false && items.length > 0;
  const avecTableau = items.length > 0 && (sectionsPresentes ? options.tableauGlobal === true : options.tableau !== false);
  const avecSynthese = options.synthese !== false && itemsGrav.length > 0;
  const avecConclusion = !!(options.conclusion && options.conclusion.trim());
  const compte = { urgente: 0, moyenne: 0, faible: 0 };
  itemsGrav.forEach((i) => { compte[i.gravite] += 1; });

  const pages = [];
  let y = 0;
  const page = () => pages[pages.length - 1];
  const nouvelle = () => { pages.push({ blocs: [] }); y = pages.length === 1 ? 0 : RP_.haut; };
  const ajout = (b, h) => { b.y = y; b.h = h; page().blocs.push(b); y += h; return b; };
  const place = (h) => { if (y + h > bas) nouvelle(); };
  const texte = (t, cle, taille = 9.5) => {
    const lh = taille * 0.46;
    t.trim().split(/\n/).forEach((par) => {
      (par.trim() ? mesure.lignes(par.trim(), W, taille) : [""]).forEach((l) => { place(lh); ajout({ type: "ligne", texte: l, taille, cle }, lh); });
      y += 1.2;
    });
    y += 2;
  };
  const entrees = [];
  const entree = (cle, titre) => { const e = { cle, titre, page: null }; entrees.push(e); return e; };
  const planGlobal = planCles.includes("__global");
  if (planGlobal) entree("plan", "Plan de repérage des prises de vue");
  if (avecSections) groupes.forEach((g, i) => entree(`g${i}`, `${titreSection(g.sectionId)} (${g.photos.length} photo${g.photos.length > 1 ? "s" : ""})`));
  else entree("photos", `Photographies (${photos.length})`);
  if (avecTableau) entree("tableau", sectionsPresentes ? "Tableau des désordres de l'opération" : "Tableau des désordres et observations");
  if (avecConclusion) entree("conclusion", "Conclusion");
  const pageEntree = (cle) => { const e = entrees.find((x) => x.cle === cle); if (e) e.page = pages.length; };

  // Page 1 : page de garde ou en-tête
  nouvelle();
  if (couverture) { ajout({ type: "couverture" }, 297); nouvelle(); }
  else ajout({ type: "entete" }, 40 + 6 + (prestationAffichee_(mission, options.titre) ? 4 : 0) + 3 + hFiche_(options) + 6);
  if (options.intro && options.intro.trim()) texte(options.intro, "intro");
  else if (edition) { ajout({ type: "texteVide", cle: "intro" }, 8); y += 2; }
  // Synthèse : décompte par gravité et points les plus graves
  if (avecSynthese) {
    const top = trier(itemsGrav).slice(0, 3);
    const h = 11 + 16 + top.length * 25 + (itemsGrav.length > top.length ? 5 : 0) + 3;
    place(h);
    ajout({ type: "synthese", top, compte, reste: itemsGrav.length - top.length }, h);
  }
  if (entrees.length >= 3) { const h = 11 + entrees.length * 5.6 + 5; place(h); ajout({ type: "sommaire", entrees }, h); }
  // Plan de repérage des prises de vue : page dédiée
  if (planGlobal) {
    nouvelle(); pageEntree("plan");
    ajout({ type: "titre", texte: "Plan de repérage des prises de vue" }, 11);
    ajout({ type: "plan", cle: "__global" }, 205 + 14);
    y = bas + 1;
  }
  // Repérage des désordres sur une photo d'ensemble
  const blocReperage = (rep, titre) => {
    const ratio = rep.ratio || 0.75;
    let iw = W, ih = W * ratio;
    if (ih > 165) { ih = 165; iw = ih / ratio; }
    place(11 + ih + 7);
    ajout({ type: "titre", texte: rep.type === "localisation" ? `Plan de localisation des photos${rep.titre ? ` — ${rep.titre}` : ""}` : titre }, 11);
    ajout({ type: "reperage", rep, iw, ih }, ih + 7);
  };
  // plans de localisation : seulement s'ils portent des photos du rapport
  const clesRetenues = new Set(photos.map((p) => p.cle).filter(Boolean));
  reperages = reperages.filter((r) => r.type !== "localisation" || (r.points || []).some((pt) => clesRetenues.has(pt.photoCle)));
  const repSection = (id) => reperages.filter((r) => r.sectionId && r.sectionId === id && idsSections.has(id));
  const repsGeneraux = reperages.filter((r) => !avecSections || !r.sectionId || !groupes.some((g) => g.sectionId === r.sectionId));
  repsGeneraux.forEach((r) => blocReperage(r, `Repérage des désordres${r.titre ? ` — ${r.titre}` : ""}`));
  // Photos, groupées par section ; vignettes 2 par rangée, « grande » sur toute la largeur, « pleine page » seule sur sa page
  const plansFaits = new Set();
  groupes.forEach((g, gi) => {
    if (avecSections && !planGlobal && planCles.includes(g.sectionId) && !plansFaits.has(g.sectionId)) {
      // Plan de repérage de la section : page dédiée, en tête de la section
      plansFaits.add(g.sectionId);
      nouvelle(); pageEntree(`g${gi}`);
      ajout({ type: "titre", texte: titreSection(g.sectionId), sectionId: g.sectionId }, 11);
      ajout({ type: "plan", cle: g.sectionId }, 205 + 14);
      y = bas + 1;
      repSection(g.sectionId).forEach((r) => blocReperage(r, `${titreSection(g.sectionId)} — repérage des désordres`));
    } else if (avecSections) {
      place(11 + cellH);
      pageEntree(`g${gi}`);
      ajout({ type: "titre", texte: titreSection(g.sectionId), sectionId: g.sectionId }, 11);
      repSection(g.sectionId).forEach((r) => blocReperage(r, "Repérage des désordres"));
    } else if (gi === 0) { place(cellH); pageEntree("photos"); }
    let attente = [];
    const vider = () => {
      if (!attente.length) return;
      place(cellH);
      ajout({ type: "rangee", cells: attente.map((p, i) => ({ p, x: i * (cellW + gap), w: cellW, h: cellH })) }, cellH);
      attente.forEach((p) => { p.page = pages.length; });
      y += gap; attente = [];
    };
    g.photos.forEach((p) => {
      const f = p.format || "vignette";
      if (f === "vignette") { attente.push(p); if (attente.length === 2) vider(); return; }
      vider();
      if (f === "grande") {
        const h = 2 * cellH + gap;
        place(h); ajout({ type: "rangee", cells: [{ p, x: 0, w: W, h }] }, h); p.page = pages.length; y += gap;
      } else {
        if (y > RP_.haut + 0.5) nouvelle();
        const h = bas - RP_.haut;
        ajout({ type: "rangee", cells: [{ p, x: 0, w: W, h }] }, h); p.page = pages.length; y = bas + 1;
      }
    });
    vider();
    // Désordres de la section (photos de la section uniquement)
    if (avecTableauxSections && g.sectionId && !groupes.slice(gi + 1).some((x) => x.sectionId === g.sectionId)) {
      const phSec = new Set(photos.filter((p) => p.sectionId === g.sectionId).map((p) => p.id));
      const itemsSec = items.map((it) => ({ ...it, photos: it.photos.filter((p) => phSec.has(p.id)) })).filter((it) => it.photos.length);
      if (itemsSec.length) {
        place(11 + 6.5 + 12);
        ajout({ type: "titre", texte: `${titreSection(g.sectionId)} — désordres et observations` }, 11);
        ajout({ type: "tabEntete" }, 6.5);
        trier(itemsSec).forEach((it, i) => {
          const l1 = mesure.lignes(it.titre, COLS_TABLEAU_[1] - 4, 8.5), l2 = mesure.lignes(titreSection(g.sectionId), COLS_TABLEAU_[2] - 4, 8.5);
          const l3 = mesure.lignes(it.photos.map((p) => p.num).join(", ") || "—", COLS_TABLEAU_[4] - 3, 8.5);
          const h = Math.max(l1.length, l2.length, l3.length) * 3.8 + 2.6;
          if (y + h > bas) { nouvelle(); ajout({ type: "tabEntete" }, 6.5); }
          ajout({ type: "tabLigne", it, l1, l2, l3, pair: i % 2 }, h);
        });
        y += 4;
      }
    }
  });
  // Tableau des désordres et observations (les plus graves d'abord)
  if (avecTableau) {
    place(32); pageEntree("tableau");
    ajout({ type: "titre", texte: sectionsPresentes ? "Tableau des désordres de l'opération" : "Tableau des désordres et observations" }, 11);
    ajout({ type: "tabCompte", compte, total: items.length }, 5);
    ajout({ type: "tabEntete" }, 6.5);
    trier(items).forEach((it, i) => {
      const loc = avecSections ? [...new Set(it.photos.map((p) => titreSection(p.sectionId)))].join(", ") || "—" : "—";
      const l1 = mesure.lignes(it.titre, COLS_TABLEAU_[1] - 4, 8.5), l2 = mesure.lignes(loc, COLS_TABLEAU_[2] - 4, 8.5);
      const l3 = mesure.lignes(it.photos.map((p) => p.num).join(", ") || "—", COLS_TABLEAU_[4] - 3, 8.5);
      const h = Math.max(l1.length, l2.length, l3.length) * 3.8 + 2.6;
      if (y + h > bas) { nouvelle(); ajout({ type: "tabEntete" }, 6.5); }
      ajout({ type: "tabLigne", it, l1, l2, l3, pair: i % 2 }, h);
    });
    y += 4;
  }
  if (avecConclusion) { place(25); pageEntree("conclusion"); ajout({ type: "titre", texte: "Conclusion" }, 11); texte(options.conclusion, "conclusion"); }
  else if (edition) { place(10); ajout({ type: "texteVide", cle: "conclusion" }, 8); }
  return { pages, cellH, cellW, capH, items, codes, desoParId, avecSections, titreSection, compte, photosParCle: new Map(photos.filter((p) => p.cle).map((p) => [p.cle, p])) };
}

function pointsReperage_(r, mep) {
  if (r.type === "localisation") {
    return (r.points || []).map((pt) => {
      const p = mep.photosParCle.get(pt.photoCle);
      return p ? { x: pt.x, y: pt.y, id: pt.photoCle, label: String(p.num), num: p.num, g: graviteInfo_(p.gEff || p.gravite), titre: p.legende || "" } : null;
    }).filter(Boolean).sort((a, b) => a.num - b.num);
  }
  return (r.points || []).filter((p) => mep.desoParId.has(p.desordreId)).map((p) => {
    const d = mep.desoParId.get(p.desordreId);
    return { x: p.x, y: p.y, id: p.desordreId, label: mep.codes.get(p.desordreId), g: graviteInfo_(d.gravite), titre: d.titre || "" };
  });
}

const legendeReperage_ = (r, pts) => (r.type === "localisation"
  ? (pts.length ? `Photos localisées : ${pts.map((p) => p.label).join(", ")}.` : "Aucune photo localisée sur ce plan.")
  : (pts.map((p) => `${p.label} : ${p.titre || "—"}`).join(" · ") || "Aucun désordre repéré."));

const CHARTES_RAPPORT_ = [["tripode", "Tripode Architecture (Versailles)"], ["alph", "Alph Architectes (Saint-Germain)"]];

const estCharteTripode_ = () => true;

function charteRapport_(options) {
  const agence = AGENCES_TRIPODE[options?.charte === "alph" ? "alph" : "tripode"];
  return { tripode: true, agence, logo: TRIPODE_LOGO_BASE64, ratio: 134 / 569, wCouv: 55, yCouv: 13, wEntete: 50, yEntete: 12, wSuite: 24, ySuite: 9.4, accent: TRIPODE_BLEU, fondTitre: [234, 241, 249], fondFiche: [243, 247, 252], auteur: options?.charte === "alph" ? "Alph Architectes et Associés" : "Tripode Architecture" };
}

function drawPiedTripode_(pdf, ag) {
  pdf.setFont("helvetica", "bold"); pdf.setFontSize(10); pdf.setTextColor(...TRIPODE_ORANGE); pdf.text("/", 20, 280.5);
  pdf.setFont("helvetica", "normal"); pdf.setFontSize(9.5); pdf.setTextColor(...TRIPODE_BLEU); pdf.text(ag.pied1, 24, 280.5);
  pdf.setFontSize(7.5); pdf.text(ag.pied2, 20, 285);
  if (ORDRE_ARCHITECTES_BASE64) drawLogoOA_(pdf, 146, 278.5);
  pdf.setTextColor(0, 0, 0);
}

function buildRapportPhotosPdf({ mission, photos, options, infos, sections = [], plan = null, sansGps = [], plans = null, desordres = [], reperages = [], couverture = null }) {
  const lesPlans = plans || (plan ? { __global: { ...plan, sansGps } } : {});
  const pdf = new jsPDF({ unit: "mm", format: "a4" });
  const { mX, W } = RP_, right = mX + W;
  const titreRapport = options.titre || "Rapport photographique";
  const mesure = { lignes: (t, w, taille, gras) => { pdf.setFont(PDF_FONT, gras ? "bold" : "normal"); pdf.setFontSize(taille); return pdf.splitTextToSize(String(t), w); } };
  const mep = planifierRapport_({ photos, sections, options, mission, desordres, reperages, planCles: Object.keys(lesPlans), mesure, couverture: !!couverture });
  const ch = charteRapport_(options);
  const logoClient = ch.tripode ? null : infos.logoClient;
  const enTeteSuite = () => {
    if (ch.logo) pdf.addImage(ch.logo, "PNG", mX, ch.ySuite, ch.wSuite, ch.wSuite * ch.ratio);
    pdf.setFont(PDF_FONT, "bold"); pdf.setFontSize(10); pdf.setTextColor(...BLACK);
    pdf.text(titreRapport, mX + ch.wSuite + 4, 12);
    pdf.setFont(PDF_FONT, "normal"); pdf.setFontSize(8.5); pdf.setTextColor(90, 90, 90);
    pdf.text([mission.code, infos.adresse].filter(Boolean).join(" — "), mX + ch.wSuite + 4, 16.5);
    pdf.setTextColor(...BLACK); pdf.setDrawColor(200); pdf.line(mX, 20.5, right, 20.5);
  };
  const titreBloc = (txt, yy) => {
    pdf.setFillColor(...ch.fondTitre); pdf.rect(mX, yy, W, 8, "F");
    pdf.setFillColor(...ch.accent); pdf.rect(mX, yy, 1.4, 8, "F");
    pdf.setFont(PDF_FONT, "bold"); pdf.setFontSize(11); pdf.setTextColor(...BLACK);
    pdf.text(txt, mX + 4, yy + 5.5);
  };
  const ficheMission = (y) => {
    const lignes = LIGNES_FICHE_(mission, infos, photos.length, photos.filter((p) => p.gEff).length, options);
    const colW = W / 2;
    pdf.setFillColor(...ch.fondFiche); pdf.setDrawColor(215); pdf.setLineWidth(0.2); pdf.rect(mX, y, W, hFiche_(options), "FD");
    lignes.forEach(([lib, val], i) => {
      const x = mX + 4 + (i % 2) * colW, yy = y + 6 + Math.floor(i / 2) * 6.2;
      pdf.setFont(PDF_FONT, "bold"); pdf.setFontSize(9); pdf.setTextColor(...BLACK); pdf.text(`${lib} :`, x, yy);
      pdf.setFont(PDF_FONT, "normal"); pdf.text(pdf.splitTextToSize(String(val), colW - 38)[0], x + 31, yy);
    });
  };
  const imageDans = (data, w0, h0, x, y, w, h, fond = true) => {
    if (fond) { pdf.setFillColor(248, 248, 248); pdf.rect(x, y, w, h, "F"); }
    const k = Math.min(w / w0, h / h0), iw = w0 * k, ih = h0 * k;
    pdf.addImage(data, "JPEG", x + (w - iw) / 2, y + (h - ih) / 2, iw, ih);
    return { x: x + (w - iw) / 2, y: y + (h - ih) / 2, w: iw, h: ih };
  };
  const pastille = (txt, x, yBase, rgb, taille = 6.3) => {
    pdf.setFont(PDF_FONT, "bold"); pdf.setFontSize(taille); const w = pdf.getTextWidth(txt) + 3;
    pdf.setFillColor(...rgb); pdf.roundedRect(x, yBase - 2.7, w, 3.6, 0.8, 0.8, "F");
    pdf.setTextColor(255, 255, 255); pdf.text(txt, x + 1.5, yBase - 0.2); pdf.setTextColor(...BLACK);
    return w;
  };
  const cellule = ({ p, x, w, h }, y) => {
    const cx = mX + x, zoneH = h - mep.capH;
    const r = imageDans(p.dataUrl, p.w, p.h, cx, y, w, zoneH);
    const grav = graviteInfo_(p.gEff);
    if (grav) { pdf.setDrawColor(...grav.rgb); pdf.setLineWidth(0.7); pdf.rect(r.x, r.y, r.w, r.h); pdf.setLineWidth(0.2); }
    if (!mep.capH) return;
    const ty = y + zoneH + 3.6;
    let tx = cx;
    const tete = p.legende || p.tags.length || options.legende !== "nom" ? `Photo ${p.num}` : `${p.num}. ${p.nom}`;
    pdf.setFont(PDF_FONT, "bold"); pdf.setFontSize(7.8); pdf.setTextColor(40, 40, 40);
    pdf.text(pdf.splitTextToSize(tete, w - 50)[0], tx, ty);
    tx += Math.min(w - 50, pdf.getTextWidth(tete)) + 2;
    if (grav) tx += pastille(grav.label.toUpperCase(), tx, ty, grav.rgb) + 1.5;
    p.tags.forEach((t) => {
      pdf.setFont(PDF_FONT, "bold"); pdf.setFontSize(6.6); const tw = pdf.getTextWidth(t) + 2.6;
      pdf.setDrawColor(40, 40, 40); pdf.setLineWidth(0.25); pdf.roundedRect(tx, ty - 2.7, tw, 3.6, 0.8, 0.8, "S");
      pdf.setTextColor(40, 40, 40); pdf.text(t, tx + 1.3, ty - 0.2); tx += tw + 1;
    });
    if (options.avecDate && p.date) {
      pdf.setFont(PDF_FONT, "normal"); pdf.setFontSize(7); pdf.setTextColor(120, 120, 120);
      pdf.text(`${p.date.toLocaleDateString("fr-FR")} ${p.date.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}`, cx + w, ty, { align: "right" });
    }
    if (p.legende) {
      pdf.setFont(PDF_FONT, "normal"); pdf.setFontSize(7.8); pdf.setTextColor(60, 60, 60);
      let l = pdf.splitTextToSize(p.legende.replace(/\s+/g, " ").trim(), w);
      if (l.length > 2) l = [l[0], l[1].replace(/\s*\S*$/, "") + " …"];
      pdf.text(l, cx, ty + 3.6);
    }
    pdf.setTextColor(...BLACK);
  };
  // Bulles d'étiquettes reliées à des points (plan des prises de vue, repérage des désordres)
  const bullesReliees = (pts, labels, couleurs, x0, y0, w, h, tb) => {
    const bulles = bullesPlan_(pts, w, h, tb);
    pts.forEach((p, i) => {
      const b = bulles[i];
      pdf.setDrawColor(30, 30, 30); pdf.setLineWidth(0.6); pdf.line(x0 + p.x, y0 + p.y, x0 + b.x, y0 + b.y);
      pdf.setDrawColor(255, 255, 255); pdf.setLineWidth(0.3); pdf.line(x0 + p.x, y0 + p.y, x0 + b.x, y0 + b.y);
    });
    pts.forEach((p, i) => { pdf.setFillColor(...couleurs[i]); pdf.setDrawColor(255, 255, 255); pdf.setLineWidth(0.35); pdf.circle(x0 + p.x, y0 + p.y, 0.9, "FD"); });
    pts.forEach((p, i) => {
      const b = bulles[i], label = labels[i];
      pdf.setFont(PDF_FONT, "bold"); pdf.setFontSize(7 * tb);
      const hb = 5 * tb, lw = Math.max(hb, pdf.getTextWidth(label) + 2.4 * tb);
      pdf.setFillColor(...couleurs[i]); pdf.setDrawColor(255, 255, 255); pdf.setLineWidth(0.4);
      pdf.roundedRect(x0 + b.x - lw / 2, y0 + b.y - hb / 2, lw, hb, hb / 2, hb / 2, "FD");
      pdf.setTextColor(255, 255, 255); pdf.text(label, x0 + b.x, y0 + b.y + hb * 0.2, { align: "center" });
    });
    pdf.setTextColor(...BLACK); pdf.setLineWidth(0.2);
  };
  const BLEU = [20, 60, 110];
  const tb = Number(options.tailleBulles) || 1;

  const dessiner = (b) => {
    if (b.type === "couverture") {
      if (ch.logo) pdf.addImage(ch.logo, "PNG", mX, ch.yCouv, ch.wCouv, ch.wCouv * ch.ratio);
      if (logoClient) pdf.addImage(logoClient.data, "PNG", right - 55, 16, 55, 55 * logoClient.ratio);
      let y = 52;
      pdf.setFont(PDF_FONT, "bold"); pdf.setFontSize(24); pdf.setTextColor(...BLACK);
      const lt = pdf.splitTextToSize(titreRapport.toUpperCase(), W);
      pdf.text(lt, mX, y); y += lt.length * 9;
      if (prestationAffichee_(mission, titreRapport)) { pdf.setFont(PDF_FONT, "normal"); pdf.setFontSize(13); pdf.setTextColor(80, 80, 80); pdf.text(prestationAffichee_(mission, titreRapport), mX, y); y += 6; }
      pdf.setFont(PDF_FONT, "normal"); pdf.setFontSize(11); pdf.setTextColor(80, 80, 80);
      pdf.text([mission.code, infos.adresse].filter(Boolean).join(" — "), mX, y + 1); pdf.setTextColor(...BLACK);
      const yPhoto = Math.max(y + 7, 78), hPhoto = 268 - hFiche_(options) - 8 - yPhoto;
      imageDans(couverture.dataUrl, couverture.w, couverture.h, mX, yPhoto, W, hPhoto, false);
      ficheMission(268 - hFiche_(options));
      return;
    }
    if (b.type === "entete") {
      if (ch.logo) pdf.addImage(ch.logo, "PNG", mX, ch.yEntete, ch.wEntete, ch.wEntete * ch.ratio);
      if (logoClient) pdf.addImage(logoClient.data, "PNG", right - 50, 12, 50, 50 * logoClient.ratio);
      let y = 40;
      pdf.setFont(PDF_FONT, "bold"); pdf.setFontSize(17); pdf.setTextColor(...BLACK); pdf.text(titreRapport.toUpperCase(), mX, y); y += 6;
      if (prestationAffichee_(mission, titreRapport)) { pdf.setFont(PDF_FONT, "normal"); pdf.setFontSize(10.5); pdf.setTextColor(80, 80, 80); pdf.text(prestationAffichee_(mission, titreRapport), mX, y); pdf.setTextColor(...BLACK); y += 4; }
      ficheMission(y + 3);
      return;
    }
    if (b.type === "ligne") { if (b.texte) { pdf.setFont(PDF_FONT, "normal"); pdf.setFontSize(b.taille); pdf.setTextColor(...BLACK); pdf.text(b.texte, mX, b.y + b.h * 0.72); } return; }
    if (b.type === "titre") { titreBloc(b.texte, b.y); return; }
    if (b.type === "synthese") {
      titreBloc("Synthèse", b.y);
      let y = b.y + 11;
      const cases = GRAVITES_PHOTO.slice().reverse();
      const cw = (W - 8) / 3;
      cases.forEach((g, i) => {
        const x = mX + i * (cw + 4), n = b.compte[g.id];
        pdf.setFillColor(248, 248, 246); pdf.setDrawColor(220); pdf.rect(x, y, cw, 12, "FD");
        pdf.setFillColor(...g.rgb); pdf.rect(x, y, 2, 12, "F");
        pdf.setFont(PDF_FONT, "bold"); pdf.setFontSize(15); pdf.setTextColor(...g.rgb); pdf.text(String(n), x + 6, y + 8.4);
        pdf.setFontSize(9.5); pdf.setTextColor(...BLACK); pdf.text(`${g.label.toLowerCase()}${n > 1 ? "s" : ""}`, x + 6 + pdf.getTextWidth(String(n)) * 1.6 + 2, y + 8);
      });
      y += 16;
      b.top.forEach((it) => {
        const g = graviteInfo_(it.gravite), p0 = it.photos[0];
        if (p0) imageDans(p0.dataUrl, p0.w, p0.h, mX, y, 34, 22);
        else { pdf.setFillColor(240); pdf.rect(mX, y, 34, 22, "F"); }
        const tx = mX + 38;
        pdf.setFont(PDF_FONT, "bold"); pdf.setFontSize(10); pdf.setTextColor(...BLACK); pdf.text(it.ref, tx, y + 4.5);
        pastille(g.label.toUpperCase(), tx + pdf.getTextWidth(it.ref) + 3, y + 4.5, g.rgb, 6.8);
        pdf.setFont(PDF_FONT, "normal"); pdf.setFontSize(9.5); pdf.setTextColor(...BLACK);
        let l = pdf.splitTextToSize(it.titre, W - 38); if (l.length > 2) l = [l[0], l[1].replace(/\s*\S*$/, "") + " …"];
        pdf.text(l, tx, y + 9.5);
        pdf.setFontSize(8.5); pdf.setTextColor(110, 110, 110);
        if (it.photos.length) pdf.text(`Photo${it.photos.length > 1 ? "s" : ""} ${it.photos.map((p) => p.num).join(", ")} — page ${it.photos[0].page}`, tx, y + 20);
        pdf.setTextColor(...BLACK);
        y += 25;
      });
      if (b.reste > 0) { pdf.setFont(PDF_FONT, "italic"); pdf.setFontSize(9); pdf.setTextColor(90, 90, 90); pdf.text(`… et ${b.reste} autre${b.reste > 1 ? "s" : ""} : voir le tableau des désordres et observations.`, mX, y + 2); pdf.setTextColor(...BLACK); }
      return;
    }
    if (b.type === "sommaire") {
      titreBloc("Sommaire", b.y);
      let yy = b.y + 11 + 3.5;
      pdf.setFontSize(9.5);
      b.entrees.forEach((e) => {
        pdf.setFont(PDF_FONT, "normal"); pdf.setTextColor(...BLACK);
        pdf.text(e.titre, mX + 3, yy);
        const n = String(e.page || "");
        pdf.text(n, right - 2, yy, { align: "right" });
        const x0 = mX + 5 + pdf.getTextWidth(e.titre), x1 = right - 4 - pdf.getTextWidth(n);
        pdf.setTextColor(170, 170, 170);
        if (x1 > x0) pdf.text(".".repeat(Math.max(0, Math.floor((x1 - x0) / pdf.getTextWidth(".")))), x0, yy);
        pdf.setTextColor(...BLACK);
        yy += 5.6;
      });
      return;
    }
    if (b.type === "plan") {
      const plan = lesPlans[b.cle];
      if (!plan) return;
      const sansGps = plan.sansGps || [];
      const pw = PLAN_PHOTOS_W, ph = PLAN_PHOTOS_H, px = mX, py = b.y;
      if (plan.image) pdf.addImage(plan.image, "JPEG", px, py, pw, ph);
      else { pdf.setFillColor(236, 236, 232); pdf.rect(px, py, pw, ph, "F"); pdf.setFont(PDF_FONT, "italic"); pdf.setFontSize(9); pdf.setTextColor(120); pdf.text("Fond de plan IGN indisponible — positions relatives uniquement", px + pw / 2, py + ph / 2, { align: "center" }); pdf.setTextColor(...BLACK); }
      pdf.setDrawColor(160); pdf.setLineWidth(0.3); pdf.rect(px, py, pw, ph);
      const ptsMm = plan.points.map((p) => ({ ...p, x: p.u * pw, y: p.v * ph }));
      ptsMm.forEach((p) => {
        if (p.yaw == null) return;
        const x = px + p.x, yy = py + p.y, a = (p.yaw * Math.PI) / 180, L = 6;
        pdf.setDrawColor(255, 255, 255); pdf.setLineWidth(0.9); pdf.line(x, yy, x + Math.sin(a) * L, yy - Math.cos(a) * L);
        pdf.setDrawColor(240, 140, 0); pdf.setLineWidth(0.5); pdf.line(x, yy, x + Math.sin(a) * L, yy - Math.cos(a) * L);
      });
      bullesReliees(ptsMm, ptsMm.map((p) => String(p.num)), ptsMm.map((p) => (graviteInfo_(p.gravite)?.rgb || BLEU)), px, py, pw, ph, tb);
      const mmParM = pw / plan.largeurSolM;
      const cible = plan.largeurSolM / 5, pas = [5, 10, 20, 25, 50, 100, 200, 250, 500, 1000];
      const lg = pas.reduce((a, s) => (Math.abs(s - cible) < Math.abs(a - cible) ? s : a), pas[0]);
      const ex = px + 4, ey = py + ph - 5;
      pdf.setFillColor(255, 255, 255); pdf.rect(ex - 2, ey - 5, lg * mmParM + 14, 8, "F");
      pdf.setFillColor(0, 0, 0); pdf.rect(ex, ey - 1, lg * mmParM, 1.4, "F");
      pdf.setFont(PDF_FONT, "normal"); pdf.setFontSize(7.5); pdf.text(`${lg} m`, ex + lg * mmParM + 1.5, ey + 0.4);
      const nx = px + pw - 8, ny = py + 6;
      pdf.setFillColor(255, 255, 255); pdf.circle(nx, ny + 1, 4.2, "F");
      pdf.setFillColor(0, 0, 0); pdf.triangle(nx, ny - 2.6, nx - 1.8, ny + 2, nx + 1.8, ny + 2, "F");
      pdf.setFont(PDF_FONT, "bold"); pdf.setFontSize(6.5); pdf.text("N", nx, ny + 4.6, { align: "center" });
      pdf.setFont(PDF_FONT, "normal"); pdf.setFontSize(7.8); pdf.setTextColor(90, 90, 90);
      pdf.text([
        "Point : position de prise de vue, relié à la bulle portant le n° de photo" + (plan.points.some((p) => p.yaw != null) ? " ; trait orange : direction de visée." : "."),
        "Couleur : gravité de l'observation (vert faible, orange moyenne, rouge urgente). Orthophotographie © IGN.",
        sansGps.length ? `Photos sans position GPS : ${sansGps.join(", ")}.` : "",
        plan.horsCadre?.length ? `Photos hors du cadre du plan : ${plan.horsCadre.join(", ")}.` : "",
      ].filter(Boolean), mX, py + ph + 4);
      pdf.setTextColor(...BLACK);
      return;
    }
    if (b.type === "reperage") {
      const r = b.rep;
      if (!r.dataUrl) return;
      const x0 = mX + (W - b.iw) / 2;
      pdf.addImage(r.dataUrl, "JPEG", x0, b.y, b.iw, b.ih);
      pdf.setDrawColor(160); pdf.setLineWidth(0.3); pdf.rect(x0, b.y, b.iw, b.ih);
      const pts0 = pointsReperage_(r, mep), pts = pts0.map((p) => ({ ...p, x: p.x * b.iw, y: p.y * b.ih }));
      bullesReliees(pts, pts.map((p) => p.label), pts.map((p) => (p.g?.rgb || BLEU)), x0, b.y, b.iw, b.ih, tb);
      pdf.setFont(PDF_FONT, "normal"); pdf.setFontSize(7.8); pdf.setTextColor(90, 90, 90);
      pdf.text(pdf.splitTextToSize(legendeReperage_(r, pts0), W)[0], mX, b.y + b.ih + 4.5);
      pdf.setTextColor(...BLACK);
      return;
    }
    if (b.type === "rangee") { b.cells.forEach((c) => cellule(c, b.y)); return; }
    if (b.type === "tabCompte") {
      const txt = GRAVITES_PHOTO.slice().reverse().map((g) => { const n = b.compte[g.id]; return n ? `${n} ${g.label.toLowerCase()}${n > 1 ? "s" : ""}` : ""; }).filter(Boolean).join(", ");
      pdf.setFont(PDF_FONT, "normal"); pdf.setFontSize(9); pdf.setTextColor(...BLACK);
      pdf.text(`${b.total} élément${b.total > 1 ? "s" : ""}${txt ? ` : ${txt}` : ""}.`, mX, b.y + 3.5);
      return;
    }
    if (b.type === "tabEntete") {
      pdf.setFillColor(...ch.accent); pdf.rect(mX, b.y, W, 6.5, "F");
      pdf.setFont(PDF_FONT, "bold"); pdf.setFontSize(8.5); pdf.setTextColor(255, 255, 255);
      let x = mX; ["Réf.", "Désordre / observation", "Localisation", "Gravité", "Photos", "Page"].forEach((t, i) => { pdf.text(t, x + 2, b.y + 4.5); x += COLS_TABLEAU_[i]; });
      pdf.setTextColor(...BLACK);
      return;
    }
    if (b.type === "tabLigne") {
      const it = b.it, g = graviteInfo_(it.gravite), yy = b.y + 4.2;
      if (b.pair) { pdf.setFillColor(247, 247, 244); pdf.rect(mX, b.y, W, b.h, "F"); }
      pdf.setFontSize(8.5);
      let x = mX;
      pdf.setFont(PDF_FONT, "bold"); pdf.text(it.ref, x + 2, yy); x += COLS_TABLEAU_[0];
      pdf.setFont(PDF_FONT, "normal"); pdf.text(b.l1, x + 2, yy); x += COLS_TABLEAU_[1];
      pdf.text(b.l2, x + 2, yy); x += COLS_TABLEAU_[2];
      if (g) { pdf.setFont(PDF_FONT, "bold"); pdf.setTextColor(...g.rgb); pdf.text(g.label, x + 2, yy); pdf.setTextColor(...BLACK); } else pdf.text("—", x + 2, yy);
      x += COLS_TABLEAU_[3];
      pdf.setFont(PDF_FONT, "normal"); pdf.text(b.l3, x + 2, yy); x += COLS_TABLEAU_[4];
      pdf.text(String(it.photos[0]?.page || "—"), x + 2, yy);
      pdf.setDrawColor(225); pdf.setLineWidth(0.2); pdf.line(mX, b.y + b.h, right, b.y + b.h);
    }
  };

  mep.pages.forEach((pg, i) => {
    if (i > 0) { pdf.addPage(); enTeteSuite(); }
    pg.blocs.forEach(dessiner);
  });
  const total = pdf.internal.getNumberOfPages();
  for (let p = 1; p <= total; p += 1) {
    pdf.setPage(p);
    drawPiedTripode_(pdf, ch.agence);
    pdf.setFont(PDF_FONT, "normal"); pdf.setFontSize(8); pdf.setTextColor(110, 110, 110);
    pdf.text(`${p} / ${total}`, right, 292, { align: "right" }); pdf.setTextColor(...BLACK);
  }
  return pdf;
}

function PhotoAnnotee({ url, formes: formesBrutes, recadrage = null, maxPx = 900, style, desordres = null, codes = null }) {
  const ref = useRef(null);
  const cleRec = recadrage ? [recadrage.x, recadrage.y, recadrage.w, recadrage.h].join(",") : "";
  const formes = resoudreDesordresFormes_(formesBrutes, desordres, codes);
  const cleFormes = JSON.stringify(formes || []);
  useEffect(() => {
    let annule = false;
    if (!url) return undefined;
    chargerImage_(url).then((img) => {
      if (annule || !ref.current) return;
      const src = canvasPhoto_(img, maxPx, formes, recadrage);
      const c = ref.current; c.width = src.width; c.height = src.height;
      c.getContext("2d").drawImage(src, 0, 0);
    }).catch(() => {});
    return () => { annule = true; };
  }, [url, cleFormes, cleRec, maxPx]); // eslint-disable-line react-hooks/exhaustive-deps
  return <canvas ref={ref} style={style} />;
}

const FORMATS_RECADRAGE = [["origine", "Comme la photo", "origine"], ["libre", "Libre", null], ["43", "4:3", 4 / 3], ["32", "3:2", 3 / 2], ["11", "Carré", 1], ["169", "16:9", 16 / 9], ["34", "Portrait 3:4", 3 / 4]];

function useRecadrage_(recadrage, dim) {
  const zone = useRef(null);
  const [r, setR] = useState(recadrage || { x: 0.1, y: 0.1, w: 0.8, h: 0.8 });
  const [format, setFormat] = useState(recadrage ? "libre" : "origine");
  const action = useRef(null);
  // « Comme la photo » : mêmes proportions que l'image d'origine
  const ratioDe = (id) => { const v = FORMATS_RECADRAGE.find((f) => f[0] === id)?.[2] || null; return v === "origine" ? (dim ? dim.w / dim.h : null) : v; };
  const ratioPx = ratioDe(format);
  const borne = (q) => {
    let { x, y, w, h } = q;
    w = Math.max(0.03, Math.min(1, w)); h = Math.max(0.03, Math.min(1, h));
    x = Math.max(0, Math.min(1 - w, x)); y = Math.max(0, Math.min(1 - h, y));
    return { x, y, w, h };
  };
  // Hauteur (en fraction) correspondant à une largeur pour le format imposé
  const hPour = (w, ratio) => (dim ? (w * dim.w) / ratio / dim.h : w);
  const appliquerFormat = (id) => {
    setFormat(id);
    const ratio = ratioDe(id);
    if (!ratio || !dim) return;
    setR((q) => {
      let w = q.w, h = hPour(w, ratio);
      if (h > 1) { h = 1; w = (h * dim.h * ratio) / dim.w; }
      const cx = q.x + q.w / 2, cy = q.y + q.h / 2;
      return borne({ x: cx - w / 2, y: cy - h / 2, w, h });
    });
  };
  const pos = (e) => { const bb = zone.current.getBoundingClientRect(); return [Math.min(1, Math.max(0, (e.clientX - bb.left) / bb.width)), Math.min(1, Math.max(0, (e.clientY - bb.top) / bb.height))]; };
  const debut = (e, mode) => {
    if (e.button !== undefined && e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    zone.current.setPointerCapture(e.pointerId);
    const [px, py] = pos(e);
    action.current = { mode, px, py, r0: r };
    if (mode === "nouveau") setR(borne({ x: px, y: py, w: 0.03, h: 0.03 }));
  };
  const bouge = (e) => {
    const ac = action.current; if (!ac) return;
    const [px, py] = pos(e), dx = px - ac.px, dy = py - ac.py, q = ac.r0;
    if (ac.mode === "deplacer") { setR(borne({ ...q, x: q.x + dx, y: q.y + dy })); return; }
    // Coin opposé fixe
    let ax, ay;
    if (ac.mode === "nouveau") { ax = ac.px; ay = ac.py; }
    else { ax = ac.mode.includes("o") ? q.x + q.w : q.x; ay = ac.mode.includes("n") ? q.y + q.h : q.y; }
    let w = Math.abs(px - ax), h = Math.abs(py - ay);
    if (ratioPx && dim) h = hPour(w, ratioPx);
    const x = px < ax ? ax - w : ax, y = py < ay ? ay - h : ay;
    setR(borne({ x, y, w, h }));
  };
  const fin = () => { action.current = null; };
  const valeur = () => (r.w > 0.995 && r.h > 0.995 ? null : { x: +r.x.toFixed(4), y: +r.y.toFixed(4), w: +r.w.toFixed(4), h: +r.h.toFixed(4) });
  const barreFormats = (
    <div className="annot-barre">
      <span className="reg-check-hint" style={{ margin: 0 }}>Format :</span>
      {FORMATS_RECADRAGE.map(([id, lib]) => <button key={id} type="button" className={"btn-small " + (format === id ? "btn-primary" : "btn-ghost")} onClick={() => appliquerFormat(id)}>{lib}</button>)}
      <span className="annot-sep" />
      <button type="button" className="btn-ghost btn-small" onClick={() => setR({ x: 0, y: 0, w: 1, h: 1 })}>Photo entière</button>
      {dim && <span className="reg-check-hint" style={{ margin: 0 }}>{Math.round(r.w * dim.w)} × {Math.round(r.h * dim.h)} px</span>}
    </div>
  );
  // Calque posé sur la photo (mêmes dimensions que l'image affichée)
  const calque = (contenu = null, style = {}) => (
    <div className="recad-cadre" ref={zone} style={style} onPointerDown={(e) => debut(e, "nouveau")} onPointerMove={bouge} onPointerUp={fin} onPointerCancel={fin}>
      {contenu}
      <div className="recad-sel" style={{ left: `${r.x * 100}%`, top: `${r.y * 100}%`, width: `${r.w * 100}%`, height: `${r.h * 100}%` }} onPointerDown={(e) => debut(e, "deplacer")}>
        {["no", "ne", "so", "se"].map((c) => <span key={c} className={`recad-poignee ${c}`} onPointerDown={(e) => debut(e, c)} />)}
      </div>
    </div>
  );
  // Proposition d'un cadre aux proportions de la photo, centré dans la zone q (fractions)
  const proposer = (q) => {
    const c = Math.min(q.w, q.h); // en fractions, mêmes proportions que la photo ⇔ largeur = hauteur
    setFormat("origine");
    setR(borne({ x: q.x + (q.w - c) / 2, y: q.y + (q.h - c) / 2, w: c, h: c }));
  };
  return { r, valeur, barreFormats, calque, proposer };
}

function RecadrageModal({ url, titre, recadrage, onSave, onClose }) {
  const [dim, setDim] = useState(null); // dimensions naturelles de la photo
  const rc = useRecadrage_(recadrage, dim);
  return (
    <Modal title={`Recadrer — ${titre}`} onClose={onClose} extraWide full>
      {rc.barreFormats}
      <div className="annot-zone annot-zone-ajustee">
        {rc.calque(<img src={url} alt="" draggable={false} onLoad={(e) => setDim({ w: e.target.naturalWidth, h: e.target.naturalHeight })} />)}
      </div>
      <div className="modal-actions annot-actions">
        <span className="reg-check-hint">Glisser sur la photo : nouveau cadre · glisser dans le cadre : le déplacer · coins : l'ajuster. La photo originale n'est pas modifiée.</span>
        {recadrage && <button className="btn-ghost" onClick={() => onSave(null)}>Retirer le recadrage</button>}
        <button className="btn-ghost" onClick={onClose}>Annuler</button>
        <button className="btn-primary" onClick={() => onSave(rc.valeur())}><Check size={16} /> Valider</button>
      </div>
    </Modal>
  );
}

function useAnnotateur_(photo, { onCommit = null, selRef = null, maxPx = 1600, compact = false, paletteRepliee = false, desordres = null, codes = null, nouveauDesordre = null } = {}) {
  const [paletteOuverte, setPaletteOuverte] = useState(false);
  const [dimsImg, setDimsImg] = useState(null); // { w, h } naturelles
  const ref = useRef(null);
  const imgRef = useRef(null);
  const texteRef = useRef(null);
  const [formes, setFormesEtat] = useState(photo.formes || []);
  const historique = useRef([]);
  const [encours, setEncours] = useState(null);
  const [sel, setSel] = useState(null); // index de l'annotation sélectionnée
  const [outil, setOutil] = useState(null); // aucun outil : toucher la photo ne trace rien
  const [desoActif, setDesoActif] = useState(null); // désordre à placer
  const [nouveauTitre, setNouveauTitre] = useState("");
  const [couleur, setCouleur] = useState(COULEURS_ANNOTATION[0]);
  const [texte, setTexte] = useState("");
  const [pret, setPret] = useState(false);
  const [commit, setCommit] = useState(0); // modification terminée (fin de tracé / déplacement)
  const action = useRef(null); // { mode: "dessin" | "deplacer" | "p1" | "p2", depart, origine }
  const setFormes = (fn, memoriser = true) => setFormesEtat((prev) => { if (memoriser) historique.current.push(prev); return typeof fn === "function" ? fn(prev) : fn; });
  const resoudre = (l) => resoudreDesordresFormes_(l, desordres, codes, true);
  const cleDeso = JSON.stringify((desordres || []).map((d) => [d.id, d.titre, d.gravite, codes && codes.get(d.id)]));
  useEffect(() => {
    chargerImage_(photo.url).then((img) => {
      imgRef.current = img;
      const c = ref.current, k = Math.min(1, maxPx / Math.max(img.naturalWidth, img.naturalHeight));
      setDimsImg({ w: img.naturalWidth, h: img.naturalHeight });
      c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      setPret(true);
    }).catch(() => alert("Photo illisible dans ce navigateur."));
  }, [photo.url]);
  useEffect(() => {
    const c = ref.current, img = imgRef.current;
    if (!pret || !c || !img) return;
    const ctx = c.getContext("2d");
    ctx.drawImage(img, 0, 0, c.width, c.height);
    dessinerAnnotations_(ctx, resoudre(encours ? [...formes, encours] : formes), c.width, c.height);
    // Sélection : contour pointillé et poignées (non reproduits dans le PDF)
    const f = sel != null ? resoudre(formes)[sel] : null;
    if (f) {
      const w = c.width, h = c.height, ep = epaisseurAnnotation_(w, h), r = ep * 2.2;
      ctx.save(); ctx.setLineDash([ep * 2, ep * 1.5]); ctx.strokeStyle = "#d89b3a"; ctx.lineWidth = Math.max(1, ep * 0.5);
      let bx, by, bw, bh;
      if (f.type === "texte" || f.type === "legende" || f.type === "desordre") { const b = boiteTexteAnnotation_(ctx, f, w, h); bx = b.x; by = b.y; bw = b.w; bh = b.h; }
      else { bx = Math.min(f.x1, f.x2) * w; by = Math.min(f.y1, f.y2) * h; bw = Math.abs(f.x2 - f.x1) * w; bh = Math.abs(f.y2 - f.y1) * h; }
      ctx.strokeRect(bx - ep, by - ep, bw + ep * 2, bh + ep * 2);
      ctx.setLineDash([]); ctx.fillStyle = "#fff"; ctx.strokeStyle = "#d89b3a"; ctx.lineWidth = Math.max(1, ep * 0.6);
      poignees(f).forEach(([x, y]) => { ctx.beginPath(); ctx.rect(x * w - r, y * h - r, r * 2, r * 2); ctx.fill(); ctx.stroke(); });
      ctx.restore();
    }
  }, [pret, formes, encours, sel, cleDeso]); // eslint-disable-line react-hooks/exhaustive-deps
  // Poignées d'ajustement : extrémités (flèche, cercle, cadre), point visé (texte fléché)
  function poignees(f) {
    if (f.type === "texte") return [];
    if (f.type === "legende" || f.type === "desordre") return [[f.x1, f.y1]];
    return [[f.x1, f.y1], [f.x2, f.y2]];
  }
  const selection = sel != null ? formes[sel] : null;
  useEffect(() => { if (selection && (selection.type === "texte" || selection.type === "legende")) setTexte(selection.texte || ""); }, [sel]); // eslint-disable-line react-hooks/exhaustive-deps

  const pos = (e) => { const r = ref.current.getBoundingClientRect(); return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))]; };
  const tolerance = () => { const c = ref.current, r = c.getBoundingClientRect(); return 9 * (c.width / r.width); };
  const toucher = (x, y) => {
    const c = ref.current, ctx = c.getContext("2d"), w = c.width, h = c.height, tol = tolerance();
    // poignées de l'annotation sélectionnée d'abord
    if (selection) {
      const p = poignees(selection);
      for (let i = 0; i < p.length; i += 1) if (Math.hypot((p[i][0] - x) * w, (p[i][1] - y) * h) < tol * 1.3) return { index: sel, mode: i === 0 ? "p1" : "p2" };
    }
    const aff = resoudre(formes);
    for (let i = aff.length - 1; i >= 0; i -= 1) if (distanceAnnotation_(ctx, aff[i], w, h, x * w, y * h) < tol) return { index: i, mode: "deplacer" };
    return null;
  };
  const debut = (e) => {
    const [x, y] = pos(e);
    const t = toucher(x, y);
    e.currentTarget.setPointerCapture(e.pointerId);
    if (t) {
      setSel(t.index);
      action.current = { mode: t.mode, index: t.index, depart: [x, y], origine: formes[t.index], memorise: false };
      return;
    }
    // Toucher hors annotation : désélectionne seulement ; sans outil choisi, rien n'est tracé
    if (sel != null || !outil) { setSel(null); action.current = null; return; }
    if (outil === "desordre") {
      const d = desordres && desordres.find((x) => x.id === desoActif);
      if (!d) { action.current = null; return; }
      action.current = { mode: "dessin" };
      setEncours({ type: "desordre", desordreId: d.id, lie: !(photo.desordres || []).includes(d.id), texte: d.titre || "Désordre", x1: x, y1: y, x2: x, y2: y, couleur });
      return;
    }
    if (outil === "texte") {
      const f = { type: "texte", x1: x, y1: y, x2: x, y2: y, couleur, texte: texte.trim() || "Texte" };
      setFormes((p) => [...p, f]); setSel(formes.length);
      setTimeout(() => { texteRef.current?.focus(); texteRef.current?.select(); }, 0);
      action.current = null;
      return;
    }
    action.current = { mode: "dessin" };
    setEncours({ type: outil, x1: x, y1: y, x2: x, y2: y, couleur, ...(outil === "legende" ? { texte: texte.trim() || "Texte" } : {}) });
  };
  const bouge = (e) => {
    const a = action.current; if (!a) return;
    const [x, y] = pos(e);
    if (a.mode === "dessin") { setEncours((f) => (f ? { ...f, x2: x, y2: y } : f)); return; }
    const dx = x - a.depart[0], dy = y - a.depart[1];
    if (Math.abs(dx) + Math.abs(dy) < 0.002) return;
    const o = a.origine;
    const maj = a.mode === "deplacer" ? { x1: o.x1 + dx, y1: o.y1 + dy, x2: o.x2 + dx, y2: o.y2 + dy }
      : a.mode === "p1" ? { x1: x, y1: y } : { x2: x, y2: y };
    setFormes((p) => p.map((f, i) => (i === a.index ? { ...f, ...maj } : f)), !a.memorise);
    a.memorise = true;
  };
  const fin = () => {
    const a = action.current; action.current = null;
    setCommit((n) => n + 1);
    if (!a || a.mode !== "dessin" || !encours) return;
    if (encours.type === "desordre") {
      // simple toucher : l'étiquette se place à côté du point touché
      let f = encours;
      if (Math.hypot(f.x2 - f.x1, f.y2 - f.y1) <= 0.03) f = { ...f, x2: Math.max(0.08, Math.min(0.92, f.x1 + (f.x1 < 0.6 ? 0.14 : -0.14))), y2: f.y1 > 0.2 ? f.y1 - 0.13 : f.y1 + 0.13 };
      setFormes((l) => [...l, f]); setSel(formes.length); setOutil(null); setEncours(null);
      return;
    }
    if (Math.hypot(encours.x2 - encours.x1, encours.y2 - encours.y1) > 0.01) {
      setFormes((f) => [...f, encours]);
      if (encours.type === "legende") { setSel(formes.length); setTimeout(() => { texteRef.current?.focus(); texteRef.current?.select(); }, 0); }
    }
    setEncours(null);
  };
  const modifierSel = (champs) => { if (sel == null) return; setFormes((p) => p.map((f, i) => (i === sel ? { ...f, ...champs } : f))); };
  const supprimerSel = () => { if (sel == null) return; setFormes((p) => p.filter((_, i) => i !== sel)); setSel(null); };
  const annuler = () => { const prev = historique.current.pop(); if (prev) { setFormesEtat(prev); setSel(null); } };
  const annulerTrace = () => { action.current = null; setEncours(null); };
  const choisirCouleur = (c) => { setCouleur(c); if (selection) modifierSel({ couleur: c }); };
  const saisirTexte = (v) => {
    setTexte(v);
    if (selection && (selection.type === "texte" || selection.type === "legende")) setFormesEtat((p) => p.map((f, i) => (i === sel ? { ...f, texte: v } : f)));
  };
  useEffect(() => {
    const touche = (e) => {
      if (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA") return;
      if ((e.key === "Delete" || e.key === "Backspace") && sel != null) { e.preventDefault(); supprimerSel(); }
      else if (e.key === "Escape" && sel != null) { e.stopPropagation(); setSel(null); if (selRef) selRef.current = false; }
      else if ((e.metaKey || e.ctrlKey) && e.key === "z") { e.preventDefault(); annuler(); }
    };
    window.addEventListener("keydown", touche);
    return () => window.removeEventListener("keydown", touche);
  });
  const OUTILS = [...(desordres ? [["desordre", "⚠ Désordre"]] : []), ["fleche", "↗ Flèche"], ["cercle", "◯ Cercle"], ["rect", "▭ Cadre"], ["texte", "T Texte"], ["legende", "T↗ Texte fléché"]];
  const avecTexte = (selection && (selection.type === "texte" || selection.type === "legende")) || (!selection && (outil === "texte" || outil === "legende"));
  const NOMS = { fleche: "Flèche", cercle: "Cercle", rect: "Cadre", texte: "Texte", legende: "Texte fléché", desordre: "Désordre" };
  // Choix de l'outil : toucher l'outil actif le désactive
  const choisirOutil = (id) => {
    setSel(null);
    if (outil === id && !selection) { setOutil(null); return; }
    setOutil(id);
    if (id === "desordre" && desordres && !desordres.some((d) => d.id === desoActif)) {
      // d'abord un désordre de la photo pas encore placé, sinon le premier
      const places = new Set(formes.filter((f) => f.type === "desordre").map((f) => f.desordreId));
      const lies = desordres.filter((d) => (photo.desordres || []).includes(d.id));
      setDesoActif((lies.find((d) => !places.has(d.id)) || lies[0] || desordres[0] || {}).id || null);
    }
  };
  const creerDesordre = async () => {
    const t = nouveauTitre.trim();
    if (!t || !nouveauDesordre) return;
    const id = await nouveauDesordre(t);
    setNouveauTitre("");
    if (id) { setDesoActif(id); setOutil("desordre"); }
  };
  const puceDeso = (d, actif, onClick) => { const g = graviteInfo_(d.gravite); return (
    <button key={d.id} type="button" className={"deso-chip" + (actif ? " actif" : "")} style={{ borderColor: g ? g.css : "#bbb" }} onClick={onClick}>
      <b style={{ background: g ? g.css : "#143c6e" }}>{(codes && codes.get(d.id)) || "D?"}</b>{(d.titre || "Sans titre").slice(0, 24)}
    </button>
  ); };
  const champNouveau = nouveauDesordre ? <span className="annot-deso-nouveau">
    <input className="annot-texte" list="annot-deso-sugg" value={nouveauTitre} onChange={(e) => setNouveauTitre(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); creerDesordre(); } }} placeholder="Nouveau désordre (ex. Fissure)" />
    <button type="button" className="btn-ghost btn-small" disabled={!nouveauTitre.trim()} onClick={creerDesordre}><Plus size={13} /> Créer</button>
    <datalist id="annot-deso-sugg">{DESORDRES_COURANTS.map((t) => <option key={t} value={t} />)}</datalist>
  </span> : null;
  // Signale les modifications terminées (pas pendant un glisser)
  const premier = useRef(true);
  useEffect(() => {
    if (premier.current) { premier.current = false; return; }
    if (onCommit && !action.current) onCommit(formes);
  }, [formes, commit]); // eslint-disable-line react-hooks/exhaustive-deps
  if (selRef) selRef.current = sel != null;
  const couleurActive = selection ? selection.couleur : couleur;
  // Couleurs : les 4 pastilles, ou une seule pastille qui déplie les 4 au toucher (terrain)
  const pastilles = paletteRepliee && !paletteOuverte
    ? <button type="button" className="annot-couleur actif" style={{ background: couleurActive }} onClick={() => setPaletteOuverte(true)} title="Changer de couleur" />
    : COULEURS_ANNOTATION.map((c) => <button key={c} type="button" className={"annot-couleur" + (couleurActive === c ? " actif" : "")} style={{ background: c }} onClick={() => { choisirCouleur(c); setPaletteOuverte(false); }} title={selection ? "Couleur de l'annotation sélectionnée" : "Couleur"} />);
  const OUTILS_COURTS = { desordre: "⚠ D", fleche: "↗", cercle: "◯", rect: "▭", texte: "T", legende: "T↗" };
  const barre = (
    <div className={"annot-barre" + (compact ? " annot-barre-compacte" : "")}>
      {OUTILS.map(([id, lib]) => <button key={id} type="button" className={"btn-small " + (outil === id && !selection ? "btn-primary" : "btn-ghost")} onClick={() => choisirOutil(id)} title={lib}>{compact ? OUTILS_COURTS[id] : lib}</button>)}
      <span className="annot-sep" />
      {pastilles}
      <span className="annot-sep" />
      <button type="button" className="btn-ghost btn-small" disabled={!historique.current.length} onClick={annuler} title="Annuler la dernière modification (Cmd+Z)">↶{compact ? "" : " Annuler"}</button>
      {!compact && <button type="button" className="btn-ghost btn-small" disabled={!formes.length} onClick={() => { setFormes([]); setSel(null); }}><Trash2 size={13} /> Tout effacer</button>}
    </div>
  );
  const choixDeso = !selection && outil === "desordre";
  const barre2 = (compact || paletteRepliee) && !selection && !avecTexte && !choixDeso ? null : choixDeso ? (
    <div className="annot-barre annot-barre-2 annot-deso">
      {desordres.length ? <>
        <span className="reg-check-hint" style={{ margin: 0 }}>Désordre à placer :</span>
        {desordres.map((d) => puceDeso(d, d.id === desoActif, () => setDesoActif(d.id)))}
        <span className="reg-check-hint" style={{ margin: 0, flexBasis: "100%" }}>{desoActif ? "Touche l'endroit du désordre sur la photo (ou glisse jusqu'à l'emplacement de l'étiquette)." : "Choisis le désordre à placer."}</span>
      </> : <span className="reg-check-hint" style={{ margin: 0 }}>Aucun désordre dans ce rapport : crée-le ci-dessous.</span>}
      {champNouveau}
    </div>
  ) : (
    <div className={"annot-barre annot-barre-2" + (selection ? " annot-sel" : "")}>
      {selection ? <>
        <strong>{NOMS[selection.type]} sélectionné{selection.type === "legende" || selection.type === "fleche" ? "e" : ""}</strong>
        {selection.type === "desordre" && desordres && <>
          {desordres.map((d) => puceDeso(d, d.id === selection.desordreId, () => modifierSel({ desordreId: d.id, lie: !(photo.desordres || []).includes(d.id) })))}
          <span>Taille</span>
          <input type="range" min={60} max={200} step={10} value={Math.round((selection.taille || 1) * 100)} onChange={(e) => modifierSel({ taille: Number(e.target.value) / 100 })} />
        </>}
        {(selection.type === "texte" || selection.type === "legende") && <>
          <input ref={texteRef} className="annot-texte" value={texte} onChange={(e) => saisirTexte(e.target.value)} placeholder="Texte" />
          <span>Taille</span>
          <input type="range" min={60} max={200} step={10} value={Math.round((selection.taille || 1) * 100)} onChange={(e) => modifierSel({ taille: Number(e.target.value) / 100 })} />
        </>}
        <button type="button" className="btn-ghost btn-small annot-suppr" onClick={supprimerSel}><Trash2 size={13} /> Supprimer</button>
        <button type="button" className="btn-ghost btn-small" onClick={() => setSel(null)}>Terminer</button>
      </> : avecTexte ? <>
        <input ref={texteRef} className="annot-texte" value={texte} onChange={(e) => saisirTexte(e.target.value)} placeholder="Texte à placer (modifiable ensuite)" />
        <span className="reg-check-hint" style={{ margin: 0 }}>{outil === "legende" ? "Appuie sur le désordre et glisse jusqu'à l'endroit du texte." : "Clique sur la photo pour placer le texte."}</span>
      </> : <span className="reg-check-hint" style={{ margin: 0 }}>{outil ? "Glisse sur la photo pour tracer. " : "Choisis un outil, puis glisse sur la photo. "}Clique sur une annotation existante pour la modifier, la déplacer ou la supprimer.</span>}
    </div>
  );
  const canvasEl = (style = {}) => <canvas ref={ref} onPointerDown={debut} onPointerMove={bouge} onPointerUp={fin} onPointerCancel={fin} style={{ cursor: !outil ? "default" : outil === "texte" && !selection ? "text" : "crosshair", ...style }} />;
  const zone = (classe) => (
    <div className={classe}>
      <canvas ref={ref} onPointerDown={debut} onPointerMove={bouge} onPointerUp={fin} onPointerCancel={fin} style={{ cursor: !outil ? "default" : outil === "texte" && !selection ? "text" : "crosshair" }} />
      {!pret && <p className="reg-check-hint"><Loader2 size={12} className="spin" /> Chargement…</p>}
    </div>
  );
  return { formes, barre, barre2, zone, canvasEl, dims: dimsImg, pret, annulerTrace };
}

function AnnotateurInline({ photo, onCommit, selRef, entete, apres, modeRecad = false, finRecad, demarrerRecad, compact = false, paletteRepliee = false, desordres = null, codes = null, nouveauDesordre = null, pleineLargeur = false }) {
  const zoomRef = useRef(null);
  const a = useAnnotateur_(photo, { onCommit, selRef, maxPx: 3000, compact, paletteRepliee, desordres, codes, nouveauDesordre });
  const rc = useRecadrage_(photo.recadrage, a.dims);
  const boite = useRef(null);
  const [taille, setTaille] = useState(null); // taille affichée de la photo à 100 % (px)
  const [vz, setVz] = useState({ z: 1, x: 0, y: 0 });
  const vzRef = useRef(vz); vzRef.current = vz;
  const espace = useRef(false);
  const pan = useRef(null);
  // Photo ajustée à la zone (zoom 100 %)
  useEffect(() => {
    const el = boite.current; if (!el || !a.dims) return undefined;
    // Photo recadrée (hors réglage du recadrage) : seule la partie retenue est affichée, à la taille de la zone
    const rv = photo.recadrage && !modeRecad ? photo.recadrage : { x: 0, y: 0, w: 1, h: 1 };
    const maj = () => {
      const cw = a.dims.w * rv.w, ch = a.dims.h * rv.h;
      const m = pleineLargeur ? 0 : 12; // terrain : la photo occupe toute la largeur
      const k = Math.min((el.clientWidth - m) / cw, (el.clientHeight - m) / ch);
      setTaille({ w: Math.max(50, cw * k), h: Math.max(50, ch * k), k, rv });
    };
    maj();
    const ro = new ResizeObserver(maj); ro.observe(el);
    return () => ro.disconnect();
  }, [a.dims, photo.recadrage, modeRecad]); // eslint-disable-line react-hooks/exhaustive-deps
  const borneVz = (v) => {
    const el = boite.current; if (!el || !taille || v.z <= 1.001) return { z: 1, x: 0, y: 0 };
    // la photo agrandie reste en partie visible
    const mx = (taille.w * v.z) * 0.5, my = (taille.h * v.z) * 0.5;
    return { z: v.z, x: Math.max(-mx, Math.min(mx, v.x)), y: Math.max(-my, Math.min(my, v.y)) };
  };
  // Zoom autour d'un point de l'écran (cx, cy)
  const zoomer = (facteur, cx, cy) => {
    const el = boite.current; if (!el) return;
    const v = vzRef.current, z2 = Math.max(1, Math.min(10, v.z * facteur));
    const bb = el.getBoundingClientRect();
    const px = (cx ?? bb.left + bb.width / 2) - (bb.left + bb.width / 2), py = (cy ?? bb.top + bb.height / 2) - (bb.top + bb.height / 2);
    const k = z2 / v.z;
    setVz(borneVz({ z: z2, x: px - (px - v.x) * k, y: py - (py - v.y) * k }));
  };
  useEffect(() => {
    const el = boite.current; if (!el) return undefined;
    const roue = (e) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) zoomer(Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0025)), e.clientX, e.clientY);
      else if (vzRef.current.z > 1) setVz((v) => borneVz({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }));
    };
    // Safari : pincement du trackpad
    let z0 = 1;
    const gDebut = (e) => { e.preventDefault(); z0 = vzRef.current.z; };
    const gChange = (e) => { e.preventDefault(); zoomer((z0 * e.scale) / vzRef.current.z, e.clientX, e.clientY); };
    el.addEventListener("wheel", roue, { passive: false });
    // Cmd + molette ailleurs sur la page photo (panneau) : pas de zoom du navigateur
    const page = el.closest(".rpe-photo");
    const rouePage = (e) => { if ((e.ctrlKey || e.metaKey) && !el.contains(e.target)) e.preventDefault(); };
    page?.addEventListener("wheel", rouePage, { passive: false });
    el.addEventListener("gesturestart", gDebut); el.addEventListener("gesturechange", gChange);
    const bas = (e) => { if (e.code === "Space" && !/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) { espace.current = true; e.preventDefault(); el.style.cursor = "grab"; } };
    const haut = (e) => { if (e.code === "Space") { espace.current = false; el.style.cursor = ""; } };
    window.addEventListener("keydown", bas); window.addEventListener("keyup", haut);
    return () => {
      page?.removeEventListener("wheel", rouePage);
      el.removeEventListener("wheel", roue); el.removeEventListener("gesturestart", gDebut); el.removeEventListener("gesturechange", gChange);
      window.removeEventListener("keydown", bas); window.removeEventListener("keyup", haut);
    };
  }); // eslint-disable-line react-hooks/exhaustive-deps
  // Deux doigts (tactile) : pincer pour zoomer, glisser pour déplacer ; un doigt reste pour annoter
  const doigts = useRef(new Map());
  const pince = useRef(null);
  const centre = () => { const bb = boite.current.getBoundingClientRect(); return { x: bb.left + bb.width / 2, y: bb.top + bb.height / 2 }; };
  const etatDoigts = () => { const [p1, p2] = [...doigts.current.values()]; return { d: Math.hypot(p2.x - p1.x, p2.y - p1.y) || 1, x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 }; };
  // Barre d'espace + glisser, ou bouton du milieu : déplacer la photo agrandie
  const panDebut = (e) => {
    if (e.pointerType === "touch") {
      doigts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (doigts.current.size === 2) {
        a.annulerTrace();
        const c = centre(), d = etatDoigts(), v = vzRef.current;
        pince.current = { d0: d.d, v, px: (d.x - c.x - v.x) / v.z, py: (d.y - c.y - v.y) / v.z };
        e.preventDefault(); e.stopPropagation();
        return;
      }
    }
    if (!(espace.current || e.button === 1) || vzRef.current.z <= 1) return;
    e.preventDefault(); e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    pan.current = { x: e.clientX, y: e.clientY, v: vzRef.current };
  };
  const panBouge = (e) => {
    if (e.pointerType === "touch" && doigts.current.has(e.pointerId)) {
      doigts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pince.current && doigts.current.size >= 2) {
        e.preventDefault(); e.stopPropagation();
        const c = centre(), d = etatDoigts(), q = pince.current;
        const z = Math.max(1, Math.min(10, q.v.z * (d.d / q.d0)));
        setVz(borneVz({ z, x: d.x - c.x - z * q.px, y: d.y - c.y - z * q.py }));
        return;
      }
    }
    const p = pan.current; if (!p) return; e.stopPropagation(); setVz(borneVz({ ...p.v, x: p.v.x + e.clientX - p.x, y: p.v.y + e.clientY - p.y }));
  };
  const panFin = (e) => {
    if (e.pointerType === "touch") {
      doigts.current.delete(e.pointerId);
      if (pince.current) { e.stopPropagation(); if (doigts.current.size < 2) pince.current = null; return; }
    }
    if (pan.current) { e.stopPropagation(); pan.current = null; }
  };
  // La partie de la photo visible à l'écran devient le recadrage
  const recadrerVue = () => {
    const bz = zoomRef.current?.getBoundingClientRect(), bb = boite.current?.getBoundingClientRect();
    if (!bz || !bb) return;
    const l = Math.max(bz.left, bb.left), t = Math.max(bz.top, bb.top), r = Math.min(bz.right, bb.right), b = Math.min(bz.bottom, bb.bottom);
    if (r <= l || b <= t) return;
    const f = (v) => +Math.max(0, Math.min(1, v)).toFixed(4);
    // fractions de la zone affichée, ramenées à la photo entière si elle est déjà recadrée
    const rv = taille?.rv || { x: 0, y: 0, w: 1, h: 1 };
    const q0 = { x: (l - bz.left) / bz.width, y: (t - bz.top) / bz.height, w: (r - l) / bz.width, h: (b - t) / bz.height };
    const q = { x: f(rv.x + q0.x * rv.w), y: f(rv.y + q0.y * rv.h), w: f(q0.w * rv.w), h: f(q0.h * rv.h) };
    // Proposition aux proportions de la photo, à confirmer (ou ajuster)
    rc.proposer(q);
    demarrerRecad();
    setVz({ z: 1, x: 0, y: 0 });
  };
  const rec = photo.recadrage;
  const dimStyle = taille ? { width: taille.w, height: taille.h } : { visibility: "hidden" };
  // Terrain : hauteur de la zone photo selon les proportions de la photo (cadre pleine largeur)
  const rvA = photo.recadrage && !modeRecad ? photo.recadrage : { w: 1, h: 1 };
  const ratioPhoto = a.dims ? (a.dims.h * rvA.h) / (a.dims.w * rvA.w) : 0.75;
  return <>
    <div className="rpe-photo-centre" style={pleineLargeur ? { "--ratio": ratioPhoto } : undefined}>
      <div className="rpe-annot" ref={boite} onPointerDownCapture={panDebut} onPointerMoveCapture={panBouge} onPointerUpCapture={panFin} onPointerCancelCapture={panFin}>
        <div className="rpe-zoomable" ref={zoomRef} style={{ ...dimStyle, overflow: "hidden", transform: `translate(${vz.x}px, ${vz.y}px) scale(${vz.z})` }}>
          {a.canvasEl(taille && a.dims ? {
            position: "absolute", display: "block", maxWidth: "none", maxHeight: "none", pointerEvents: modeRecad ? "none" : "auto",
            width: a.dims.w * taille.k, height: a.dims.h * taille.k, left: -taille.rv.x * a.dims.w * taille.k, top: -taille.rv.y * a.dims.h * taille.k,
          } : { width: "100%", height: "100%", display: "block" })}
          {modeRecad && rc.calque(null, { position: "absolute", inset: 0 })}
        </div>
        {!a.pret && <p className="reg-check-hint" style={{ position: "absolute" }}><Loader2 size={12} className="spin" /> Chargement…</p>}
      </div>
      <div className={"rpe-zoom-ctrl" + (vz.z > 1 || modeRecad ? " zoome" : "")}>
        <button type="button" onClick={() => zoomer(1 / 1.4)} disabled={vz.z <= 1} title="Dézoomer">−</button>
        <span>{Math.round(vz.z * 100)} %</span>
        <button type="button" onClick={() => zoomer(1.4)} title="Zoomer (Cmd + molette)">+</button>
        <button type="button" onClick={() => setVz({ z: 1, x: 0, y: 0 })} disabled={vz.z <= 1} title="Photo entière">Ajuster</button>
        {vz.z > 1 && !modeRecad && <button type="button" className="rpe-zoom-valider" onClick={recadrerVue} title="Proposer un recadrage sur la partie visible, aux proportions de la photo (l'original n'est pas modifié)"><Check size={12} /> Valider ce cadrage</button>}
        {modeRecad && <>
          <button type="button" className="rpe-zoom-valider" onClick={() => finRecad(rc.valeur())} title="Appliquer ce recadrage à la photo du rapport"><Check size={12} /> Confirmer le cadrage</button>
          <button type="button" onClick={() => finRecad(undefined)}>Annuler</button>
        </>}
      </div>
    </div>
    <div className="rpe-photo-outils">
      {entete}
      {modeRecad ? (
        <div className="rpe-bloc rpe-annot-barres rpe-recad-bloc">
          <div className="rpe-bloc-titre"><span>✂ Recadrer</span></div>
          {rc.barreFormats}
          <p className="reg-check-hint" style={{ margin: "0 0 6px" }}>Glisser sur la photo : nouveau cadre · dans le cadre : le déplacer · coins : l'ajuster. L'original n'est pas modifié.</p>
          <div className="rpe-boutons">
            <button type="button" className="btn-primary btn-small" onClick={() => finRecad(rc.valeur())}><Check size={13} /> Confirmer le cadrage</button>
            <button type="button" className="btn-ghost btn-small" onClick={() => finRecad(undefined)}>Annuler</button>
            {rec && <button type="button" className="btn-ghost btn-small" onClick={() => finRecad(null)}>Retirer le recadrage</button>}
          </div>
        </div>
      ) : (
        <div className={"rpe-bloc rpe-annot-barres" + (compact ? " compact" : "")}>
          {!compact && <div className="rpe-bloc-titre"><span>Annoter</span><span className="reg-check-hint" style={{ margin: 0, fontWeight: 400 }}>enregistré automatiquement</span></div>}
          {a.barre}{a.barre2}
        </div>
      )}
      {apres}
    </div>
  </>;
}

function AnnotationPhotoModal({ photo, onSave, onClose }) {
  const a = useAnnotateur_(photo);
  return (
    <Modal title={`Annoter — ${photo.file.name}`} onClose={onClose} extraWide full>
      {a.barre}
      {a.barre2}
      {a.zone("annot-zone annot-zone-ajustee")}
      <div className="modal-actions annot-actions">
        <span className="reg-check-hint">Suppr : effacer l'annotation sélectionnée · Échap : désélectionner · Cmd+Z : annuler. La photo originale n'est pas modifiée.</span>
        <button className="btn-ghost" onClick={onClose}>Annuler</button>
        <button className="btn-primary" onClick={() => onSave(a.formes)}><Save size={16} /> Valider les annotations</button>
      </div>
    </Modal>
  );
}

function TexteAuto({ value, onChange, style, placeholder, className }) {
  const ref = useRef(null);
  useEffect(() => { const t = ref.current; if (t) { t.style.height = "auto"; t.style.height = t.scrollHeight + "px"; } }, [value, style?.fontSize]);
  return <textarea ref={ref} rows={1} className={className} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} style={style} />;
}

function ChampLegende({ value, onChange, focus, onBlur, style, className }) {
  const ref = useRef(null);
  useEffect(() => { if (focus && ref.current) { const t = ref.current; t.focus(); t.setSelectionRange(t.value.length, t.value.length); } }, [focus]);
  return <textarea ref={ref} className={className} rows={2} value={value} placeholder="Ajouter une légende ou une observation…" onChange={(e) => onChange(e.target.value)} onBlur={onBlur} style={style} />;
}

function PlanReperageEditable({ geoloc, retenues, options, setO, vue = options.planVue, setVue = (v) => setO("planVue", v), fondPlan, rechargerFond, cliquer, mm, pt, gravitePhoto = (f) => f.gravite }) {
  const W = PLAN_PHOTOS_W, H = PLAN_PHOTOS_H;
  const vuePlan = { zoom: 1, dx: 0, dy: 0, ...(vue || {}) };
  const tb = Number(options.tailleBulles) || 1;
  const svgRef = useRef(null);
  const [glisse, setGlisse] = useState(null); // { x0, y0, ox, oy } en mm
  const [deverrouille, setDeverrouille] = useState(false); // cadrage modifiable seulement après déverrouillage explicite
  const setVuePlan = (v) => setVue({ ...vuePlan, ...v });
  const zoomer = (f) => setVuePlan({ zoom: Math.max(0.25, Math.min(8, Math.round(vuePlan.zoom * f * 100) / 100)) });
  const decaler = (fx, fy) => setVuePlan({ dx: Math.round((vuePlan.dx + fx) * 1000) / 1000, dy: Math.round((vuePlan.dy + fy) * 1000) / 1000 });
  const ajust = options.planAjust || {};
  const nbAjust = ["pos", "cap", "bulle"].reduce((n, k) => n + Object.keys(ajust[k] || {}).length, 0);
  const [el, setEl] = useState(null); // élément en cours de déplacement : { type: "pos" | "bulle" | "cap", id, x, y, bouge }
  const c = cadragePlan_(geoloc.map((f) => pointPlan_(f, options, { id: f.id, gravite: gravitePhoto(f), num: retenues.indexOf(f) + 1 })), vuePlan);
  const ptsMm = c.points.map((p) => {
    const q = { ...p, x: p.u * W, y: p.v * H };
    if (el && el.bouge && el.id === p.id && el.type === "pos") { q.x = el.x; q.y = el.y; }
    if (el && el.bouge && el.id === p.id && el.type === "cap") q.yaw = (Math.atan2(el.x - q.x, -(el.y - q.y)) * 180) / Math.PI;
    return q;
  });
  ptsMm.forEach((q) => { if (el && el.bouge && el.id === q.id && el.type === "bulle") q.bulle = { dx: el.x - q.x, dy: el.y - q.y }; });
  const bulles = bullesPlan_(ptsMm, W, H, tb);
  // Corrections manuelles, enregistrées par photo
  const setAjust = (type, cleP, val) => {
    const a = { pos: { ...(ajust.pos || {}) }, cap: { ...(ajust.cap || {}) }, bulle: { ...(ajust.bulle || {}) } };
    if (val == null) delete a[type][cleP]; else a[type][cleP] = val;
    setO("planAjust", a);
  };
  const debutEl = (e, type, p) => {
    if (!deverrouille) return;
    e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId);
    const m = mmDepuis(e);
    setEl({ type, id: p.id, cle: p.cle, x: m.x, y: m.y, bouge: false });
  };
  const bougeEl = (e) => { if (!el) return; e.stopPropagation(); const m = mmDepuis(e); setEl((x) => ({ ...x, x: m.x, y: m.y, bouge: x.bouge || Math.hypot(m.x - x.x, m.y - x.y) > 0.4 })); };
  const finEl = (e) => {
    if (!el) return;
    e.stopPropagation();
    const p = ptsMm.find((q) => q.id === el.id);
    if (!el.bouge) { if (el.type === "bulle") cliquer(e, el.id); }
    else if (p && el.type === "pos") { const [a0, , a1] = c.bbox; const x = a0 + (el.x / W) * (a1 - a0), y = c.bbox[3] - (el.y / H) * (c.bbox[3] - c.bbox[1]); setAjust("pos", el.cle, mercVersLatLon_(x, y)); }
    else if (p && el.type === "cap") setAjust("cap", el.cle, Math.round(((p.yaw % 360) + 360) % 360));
    else if (p && el.type === "bulle") setAjust("bulle", el.cle, { dx: Math.round((el.x - p.x) * 10) / 10, dy: Math.round((el.y - p.y) * 10) / 10 });
    setEl(null);
  };
  const reinitPoint = (p) => { const a = { pos: { ...(ajust.pos || {}) }, cap: { ...(ajust.cap || {}) }, bulle: { ...(ajust.bulle || {}) } }; delete a.pos[p.cle]; delete a.cap[p.cle]; delete a.bulle[p.cle]; setO("planAjust", a); };
  const cle = c.bbox.join(",");
  // Fond affiché : l'image du cadrage courant, sinon la précédente recalée sur le nouveau cadre
  const fond = fondPlan?.image ? fondPlan : fondPlan?.ancien;
  const placeFond = (f) => {
    const [a0, b0, a1, b1] = c.bbox, w = a1 - a0, h = b1 - b0;
    return { x: ((f.bbox[0] - a0) / w) * W, y: ((b1 - f.bbox[3]) / h) * H, width: ((f.bbox[2] - f.bbox[0]) / w) * W, height: ((f.bbox[3] - f.bbox[1]) / h) * H };
  };
  const mmDepuis = (e) => { const r = svgRef.current.getBoundingClientRect(); return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H }; };
  const debut = (e) => { if (!deverrouille || e.target.closest(".rp-plan-bulle")) return; e.currentTarget.setPointerCapture(e.pointerId); const m = mmDepuis(e); setGlisse({ x0: m.x, y0: m.y, ox: 0, oy: 0 }); };
  const bouge = (e) => { if (!glisse) return; const m = mmDepuis(e); setGlisse((g) => ({ ...g, ox: m.x - g.x0, oy: m.y - g.y0 })); };
  const fin = () => { if (!glisse) return; if (Math.abs(glisse.ox) + Math.abs(glisse.oy) > 0.5) decaler(-glisse.ox / W, -glisse.oy / H); setGlisse(null); };
  const roulette = (e) => { if (!deverrouille) return; e.preventDefault(); e.stopPropagation(); zoomer(e.deltaY > 0 ? 1 / 1.15 : 1.15); };
  useEffect(() => {
    const el = svgRef.current; if (!el) return undefined;
    el.addEventListener("wheel", roulette, { passive: false });
    return () => el.removeEventListener("wheel", roulette);
  });
  const tr = glisse ? `translate(${glisse.ox} ${glisse.oy})` : undefined;
  return (
    <div style={{ position: "relative" }}>
      <div className="rp-plan-outils rp-plan-outils-flottants">
        <button type="button" className={"rp-plan-verrou" + (deverrouille ? " actif" : "")} onClick={() => setDeverrouille((v) => !v)} title={deverrouille ? "Verrouiller le plan" : "Déverrouiller pour recadrer le plan, corriger les positions, les directions et déplacer les bulles"}>{deverrouille ? "🔓 Verrouiller le plan" : "🔒 Modifier le plan"}</button>
        {deverrouille && <>
          <button type="button" onClick={() => zoomer(1.25)} title="Zoomer">+</button>
          <button type="button" onClick={() => zoomer(0.8)} title="Dézoomer">−</button>
          <button type="button" onClick={() => decaler(-0.1, 0)} title="Décaler vers l'ouest">←</button>
          <button type="button" onClick={() => decaler(0, -0.1)} title="Décaler vers le nord">↑</button>
          <button type="button" onClick={() => decaler(0, 0.1)} title="Décaler vers le sud">↓</button>
          <button type="button" onClick={() => decaler(0.1, 0)} title="Décaler vers l'est">→</button>
          <button type="button" onClick={() => setVue({ zoom: 1, dx: 0, dy: 0 })} title="Recadrer sur toutes les photos du plan">Recadrer</button>
          {nbAjust > 0 && <button type="button" onClick={() => { if (window.confirm("Annuler toutes les corrections manuelles (positions, directions, bulles) ?")) setO("planAjust", {}); }} title="Revenir aux positions GPS et au placement automatique">↺ Corrections ({nbAjust})</button>}
        </>}
        <span>Bulles</span>
        <input type="range" min={60} max={180} step={5} value={Math.round(tb * 100)} onChange={(e) => setO("tailleBulles", Number(e.target.value) / 100)} title={`Taille des bulles : ${Math.round(tb * 100)} %`} />
        <span className="rp-plan-zoom">{Math.round(vuePlan.zoom * 100)} % · {Math.round(c.largeurSolM)} m</span>
      </div>
      <svg ref={svgRef} className={"rp-plan" + (deverrouille ? " rp-plan-libre" : "") + (glisse ? " rp-plan-glisse" : "")} viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", height: mm(H), display: "block" }}
        onPointerDown={debut} onPointerMove={bouge} onPointerUp={fin} onPointerCancel={fin}>
        <defs><clipPath id="rp-plan-clip"><rect width={W} height={H} /></clipPath></defs>
        <rect width={W} height={H} fill="#e6e8e1" />
        <g clipPath="url(#rp-plan-clip)">
          <g transform={tr}>
            {fond?.image && <image href={fond.image} {...placeFond(fond)} preserveAspectRatio="none" />}
            {ptsMm.map((p) => p.yaw == null ? null : <line key={`d${p.id}`} x1={p.x} y1={p.y} x2={p.x + Math.sin(p.yaw * Math.PI / 180) * 6} y2={p.y - Math.cos(p.yaw * Math.PI / 180) * 6} stroke="#f08c00" strokeWidth="0.5" />)}
            {deverrouille && !glisse && ptsMm.map((p) => p.yaw == null ? null : (
              <circle key={`h${p.id}`} className="rp-plan-poignee" cx={p.x + Math.sin(p.yaw * Math.PI / 180) * 6} cy={p.y - Math.cos(p.yaw * Math.PI / 180) * 6} r="1.3" fill="#f08c00" stroke="#fff" strokeWidth="0.3"
                onPointerDown={(e) => debutEl(e, "cap", p)} onPointerMove={bougeEl} onPointerUp={finEl}><title>Glisser : corriger la direction de visée</title></circle>
            ))}
            {!glisse && ptsMm.map((p, j) => <g key={`l${p.id}`}><line x1={p.x} y1={p.y} x2={bulles[j].x} y2={bulles[j].y} stroke="#1e1e1e" strokeWidth="0.6" /><line x1={p.x} y1={p.y} x2={bulles[j].x} y2={bulles[j].y} stroke="#fff" strokeWidth="0.3" /></g>)}
            {ptsMm.map((p) => { const g = graviteInfo_(p.gravite), corrige = ajust.pos?.[p.cle]; return (
              <g key={`p${p.id}`}>
                <circle cx={p.x} cy={p.y} r="0.9" fill={g ? g.css : "#143c6e"} stroke={corrige ? "#f08c00" : "#fff"} strokeWidth="0.35" />
                {deverrouille && !glisse && <circle className="rp-plan-poignee" cx={p.x} cy={p.y} r="2.2" fill="transparent" stroke={el?.id === p.id && el.type === "pos" ? "#d89b3a" : "rgba(255,255,255,.7)"} strokeWidth="0.25" strokeDasharray="0.6 0.5"
                  onPointerDown={(e) => debutEl(e, "pos", p)} onPointerMove={bougeEl} onPointerUp={finEl} onDoubleClick={(e) => { e.stopPropagation(); reinitPoint(p); }}><title>{`Photo ${p.num} — glisser : corriger la position${corrige ? " · double-clic : revenir au GPS" : ""}`}</title></circle>}
              </g>
            ); })}
            {!glisse && ptsMm.map((p, j) => { const g = graviteInfo_(p.gravite), hb = 5 * tb, lw = Math.max(hb, String(p.num).length * 1.9 * tb + 2.4 * tb); return (
              <g key={`b${p.id}`} className={"rp-plan-bulle" + (deverrouille ? " deplacable" : "")} onClick={(e) => { if (!deverrouille) cliquer(e, p.id); }}
                onPointerDown={(e) => debutEl(e, "bulle", p)} onPointerMove={bougeEl} onPointerUp={finEl}>
                <rect x={bulles[j].x - lw / 2} y={bulles[j].y - hb / 2} width={lw} height={hb} rx={hb / 2} fill={g ? g.css : "#143c6e"} stroke="#fff" strokeWidth="0.4" />
                <text x={bulles[j].x} y={bulles[j].y + hb * 0.21} textAnchor="middle" fontSize={2.9 * tb} fontWeight="700" fill="#fff" fontFamily="Times New Roman, serif">{p.num}</text>
              </g>
            ); })}
          </g>
        </g>
        <rect width={W} height={H} fill="none" stroke="#a0a0a0" strokeWidth="0.3" />
      </svg>
      <div className="rp-plan-etat" style={{ fontSize: pt(8) }}>
        {fondPlan?.cle === cle && fondPlan?.erreur
          ? <span style={{ color: "#c62828" }}>Orthophoto IGN indisponible : {fondPlan.erreur} <button type="button" className="btn-ghost btn-small" onClick={rechargerFond}>Réessayer</button></span>
          : fondPlan?.cle === cle && fondPlan.image ? (deverrouille ? "Glisser le fond : décaler · molette : zoom · glisser un point (cercle pointillé) : corriger la position · glisser la pointe orange : corriger la direction · glisser une bulle : la déplacer · double-clic sur un point : revenir au GPS." : "Orthophotographie © IGN — cadrage verrouillé. Échelle et nord ajoutés dans le PDF.")
          : "Chargement de l'orthophoto IGN…"}
        {c.horsCadre.length > 0 && <span> · Hors cadre : {c.horsCadre.join(", ")}</span>}
      </div>
    </div>
  );
}

function VuePagesRapport({ fichiers, minis = {}, imagesPlans = {}, majDesordre = null, sections, options, setO, mission, infos, logoClient, selection, cliquer, setAnnoter, majFichiers, basculer, renommerSection, deplacer, glisse, setGlisse, survol, setSurvol, ajouter, datePhoto, geoloc, fondPlan, rechargerFond, desordres, reperages, ouvrirReperage, pdfPret }) {
  // Visuels Tripode (logo, Ordre des architectes) chargés à la demande quand la charte Tripode est choisie
  const [, setVisuelsTripode] = useState(0);
  useEffect(() => { if (estCharteTripode_(options)) chargerTripode().then(() => setVisuelsTripode((n) => n + 1)).catch(() => {}); }, [options.charte]);
  const boite = useRef(null);
  const [kAjuste, setK] = useState(3.4); // pixels par millimètre pour une page à la largeur de la zone
  const [zoom, setZoomEtat] = useState(() => { try { return Number(localStorage.getItem("tripode-rapport-zoom")) || 1; } catch { return 1; } });
  const setZoom = (z) => { const v = Math.max(0.15, Math.min(1, Math.round(z * 1000) / 1000)); setZoomEtat(v); try { localStorage.setItem("tripode-rapport-zoom", String(v)); } catch { /* stockage indisponible */ } };
  const k = Math.max(0.4, kAjuste * zoom);
  // Cmd / Ctrl + molette (ou pincement) : zoom des pages uniquement, jamais celui du navigateur,
  // y compris en butée (15 % / 100 %) et sur le reste de la fenêtre du rapport
  const zoomRef = useRef(zoom); zoomRef.current = zoom;
  useEffect(() => {
    const el = boite.current; if (!el) return undefined;
    const roue = (e) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      const f = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.004));
      setZoom(zoomRef.current * f);
    };
    const fenetre = el.closest(".rpe") || el.closest(".modal");
    const bloque = (e) => { if ((e.ctrlKey || e.metaKey) && !el.contains(e.target)) e.preventDefault(); };
    const geste = (e) => e.preventDefault(); // Safari : pincement
    el.addEventListener("wheel", roue, { passive: false });
    fenetre?.addEventListener("wheel", bloque, { passive: false });
    fenetre?.addEventListener("gesturestart", geste); fenetre?.addEventListener("gesturechange", geste);
    return () => {
      el.removeEventListener("wheel", roue); fenetre?.removeEventListener("wheel", bloque);
      fenetre?.removeEventListener("gesturestart", geste); fenetre?.removeEventListener("gesturechange", geste);
    };
  }); // eslint-disable-line react-hooks/exhaustive-deps
  const [edition, setEdition] = useState(null); // photo dont on saisit la première légende
  const [editTexte, setEditTexte] = useState(null); // "intro" | "conclusion"
  useEffect(() => {
    const el = boite.current; if (!el) return undefined;
    const maj = () => setK(Math.max(1, Math.min(4.6, (el.clientWidth - 28) / 210)));
    maj();
    const ro = new ResizeObserver(maj); ro.observe(el);
    return () => ro.disconnect();
  }, [pdfPret]); // la zone n'existe qu'une fois le module de mise en page chargé
  // Mesure du texte avec jsPDF : découpage des lignes identique au PDF
  const docMesure = useMemo(() => (pdfPret && jsPDF ? new jsPDF({ unit: "mm", format: "a4" }) : null), [pdfPret]);
  const mm = (v) => `${(v * k).toFixed(1)}px`;
  const pt = (v) => `${(v * 0.3528 * k).toFixed(2)}px`;
  const retenues = fichiers.filter((f) => f.actif);
  const exclues = fichiers.filter((f) => !f.actif);
  const actuel = new Map(fichiers.map((f) => [f.id, f])); // état courant (la mise en page peut avoir quelques instants de retard)
  const mini = (f) => (f ? minis[f.id] : undefined);
  const photosNow = retenues.map((f, i) => ({ f, id: f.id, cle: f.cle, num: i + 1, nom: f.file.name, legende: f.legende, gravite: f.gravite, sectionId: f.sectionId, format: f.format, desordres: f.desordres || [] }));
  const couverture = options.couverture ? fichiers.find((f) => f.cle === options.couverture) : null;
  const plansGr = options.plan && geoloc.length ? groupesPlan_(geoloc, sections, options) : [];
  const reps = reperages.filter((r) => fichiers.some((f) => f.cle === r.photoCle) || imagesPlans[r.photoCle]);
  // Mise en page : recalculée tout de suite si la structure change (ordre, sections, formats, options…),
  // et 0,3 s après la dernière frappe pour les textes (légendes, titres, introduction…), pour que la saisie reste fluide.
  const cleStruct = JSON.stringify([photosNow.map((p) => [p.id, p.sectionId, p.format, p.gravite, p.desordres]), sections.map((x) => x.id), { ...options, intro: 0, conclusion: 0, titre: 0 }, (desordres || []).map((d) => [d.id, d.gravite]), reps.map((r) => [r.id, r.points?.length]), plansGr.map((g) => g.cle), couverture?.id || "", mission?.typePrestation || "", !!docMesure]);
  const cleTexte = JSON.stringify([photosNow.map((p) => p.legende || ""), sections.map((x) => x.titre), options.intro || "", options.conclusion || "", options.titre || "", desordres || []]);
  const [texteDiff, setTexteDiff] = useState(cleTexte);
  useEffect(() => { if (texteDiff === cleTexte) return undefined; const t = setTimeout(() => setTexteDiff(cleTexte), 300); return () => clearTimeout(t); }, [cleTexte, texteDiff]);
  const cache = useRef({ struct: null, texte: null, mep: null, photos: null });
  if (!docMesure) return <p className="reg-check-hint"><Loader2 size={12} className="spin" /> Préparation de la mise en page…</p>;
  const mesure = { lignes: (t, w, taille, gras) => { docMesure.setFont(PDF_FONT, gras ? "bold" : "normal"); docMesure.setFontSize(taille); return docMesure.splitTextToSize(String(t), w); } };
  if (!cache.current.mep || cache.current.struct !== cleStruct || cache.current.texte !== texteDiff) {
    cache.current = { struct: cleStruct, texte: texteDiff, photos: photosNow,
      mep: planifierRapport_({ photos: photosNow, sections, options, mission, desordres, reperages: reps, planCles: plansGr.map((g) => g.cle), mesure, couverture: !!couverture, edition: true }) };
  }
  const { mep, photos } = cache.current;
  const parId = new Map(photos.map((p) => [p.id, p]));
  const total = mep.pages.length;
  const setPhoto = (id, champs) => majFichiers((prev) => prev.map((x) => (x.id === id ? { ...x, ...champs } : x)));
  const cycleGravite = (f) => { const ordre = ["", "faible", "moyenne", "urgente"]; setPhoto(f.id, { gravite: ordre[(ordre.indexOf(f.gravite || "") + 1) % ordre.length] }); };
  const titreBande = (contenu) => <div className="rp-titre" style={{ height: mm(8), fontSize: pt(11), paddingLeft: mm(3.5) }}>{contenu}</div>;
  const dropSur = (e, idCible, sectionId) => { e.preventDefault(); e.stopPropagation(); if (glisse) deplacer(glisse, idCible, sectionId); else ajouter(e.dataTransfer.files); setGlisse(null); setSurvol(null); };
  const logoSrc = (b64) => (b64.startsWith("data:") ? b64 : `data:image/png;base64,${b64}`);
  const ch = charteRapport_(options);
  const logoCl = ch.tripode ? "" : logoClient;
  const ficheMission = () => (
    <div className="rp-fiche-mission" style={{ height: mm(hFiche_(options)), padding: `${mm(2.5)} ${mm(4)}`, fontSize: pt(9), boxSizing: "border-box" }}>
      {LIGNES_FICHE_(mission, infos, photos.length, photos.filter((p) => p.gEff).length, options).map(([l, v]) => <div key={l}><b>{l} :</b> <span>{v}</span></div>)}
    </div>
  );

  const cellule = (c) => {
    const p = c.p, f = actuel.get(p.id) || p.f, g = graviteInfo_(p.gEff), sel = selection.includes(f.id);
    return (
      <div key={f.id} className={"rp-cell" + (sel ? " rp-sel" : "") + (survol === f.id && glisse !== f.id ? " rp-cible" : "") + (glisse === f.id ? " rp-glisse" : "")}
        style={{ position: "absolute", left: mm(c.x), top: 0, width: mm(c.w), height: mm(c.h) }}
        onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); if (survol !== f.id) setSurvol(f.id); }}
        onDrop={(e) => dropSur(e, f.id)}>
        <div className="rp-img" style={{ height: mm(c.h - mep.capH) }}
          draggable onDragStart={(e) => { setGlisse(f.id); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", f.id); }} onDragEnd={() => { setGlisse(null); setSurvol(null); }}
          onClick={(e) => cliquer(e, f.id)} onDoubleClick={() => setAnnoter(f.id)} title="Clic : sélectionner · double-clic : ouvrir (légende, annotations, recadrage…) · glisser : déplacer">
          {!mini(f) ? <span className="rapport-conv">{f.conversion === "erreur" ? "HEIC illisible" : f.url ? <Loader2 size={14} className="spin" /> : "Conversion HEIC…"}</span>
            : f.formes?.length || f.recadrage
              ? <PhotoAnnotee url={mini(f)} formes={f.formes} desordres={desordres} codes={mep.codes} recadrage={f.recadrage} style={{ maxWidth: "100%", maxHeight: "100%", outline: g ? `2px solid ${g.css}` : "none" }} />
              : <img src={mini(f)} alt="" draggable={false} loading="lazy" decoding="async" style={{ outline: g ? `2px solid ${g.css}` : "none" }} />}
          <span className="rp-outils">
            <button type="button" title="Annoter" onClick={(e) => { e.stopPropagation(); setAnnoter(f.id); }}><Pencil size={12} /></button>
            <button type="button" title="Retirer du rapport" onClick={(e) => { e.stopPropagation(); basculer(f.id); }}><X size={12} /></button>
          </span>
        </div>
        {mep.capH > 0 && (
          <div className="rp-cap" style={{ height: mm(mep.capH), fontSize: pt(7.8) }}>
            <div className="rp-cap-l1">
              <b>{f.legende || p.tags.length || options.legende !== "nom" ? `Photo ${p.num}` : `${p.num}. ${f.file.name}`}</b>
              <button type="button" className={"rp-grav" + (f.gravite ? "" : " rp-grav-vide")} style={f.gravite ? { background: graviteInfo_(f.gravite).css } : (g ? { color: g.css, borderColor: g.css, opacity: 1 } : {})} onClick={() => cycleGravite(f)} title="Clic : changer la gravité de la photo">{f.gravite ? graviteInfo_(f.gravite).label.toUpperCase() : g ? g.label.toUpperCase() : "+ gravité"}</button>
              {p.tags.map((t) => <span key={t} className="rp-tag">{t}</span>)}
              {mep.capH < 12 && <button type="button" className="rp-grav rp-grav-vide" onClick={() => setEdition(f.id)}>+ légende</button>}
              {options.avecDate && datePhoto(f) && <span className="rp-date">{datePhoto(f).toLocaleDateString("fr-FR")} {datePhoto(f).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}</span>}
            </div>
            {mep.capH >= 12 && <ChampLegende className="rp-leg" value={f.legende} focus={edition === f.id} onBlur={() => edition === f.id && setEdition(null)} onChange={(v) => setPhoto(f.id, { legende: v })} style={{ fontSize: pt(7.8) }} />}
          </div>
        )}
        {mep.capH === 0 && <button type="button" className="rp-ajout-leg" onClick={() => setEdition(f.id)}>+ légende</button>}
        {mep.capH < 12 && edition === f.id && (
          <ChampLegende className="rp-leg rp-leg-flottante" value={f.legende} focus onBlur={() => setEdition(null)} onChange={(v) => setPhoto(f.id, { legende: v })} style={{ fontSize: pt(9) }} />
        )}
      </div>
    );
  };

  const repere = (b) => {
    const r = b.rep, f = fichiers.find((x) => x.cle === r.photoCle);
    const loc = r.type === "localisation";
    const srcImg = f ? (mini(f) || f.url) : imagesPlans[r.photoCle]?.url;
    const pts0 = pointsReperage_(r, mep);
    const pts = pts0.map((p) => ({ ...p, x: p.x * b.iw, y: p.y * b.ih }));
    const tb = Number(options.tailleBulles) || 1;
    const bulles = placerBulles_(pts, b.iw, b.ih, tb);
    return (
      <div style={{ position: "relative", height: "100%" }}>
        <div className="rp-rep" style={{ position: "absolute", left: mm((180 - b.iw) / 2), width: mm(b.iw), height: mm(b.ih), cursor: loc ? "default" : undefined }} onClick={() => !loc && ouvrirReperage(r.id)} title={loc ? "Plan de localisation (photos placées sur le terrain)" : "Clic : modifier le repérage"}>
          {srcImg && <img src={srcImg} alt="" style={{ width: "100%", height: "100%", display: "block" }} draggable={false} />}
          <svg viewBox={`0 0 ${b.iw} ${b.ih}`} style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }}>
            {pts.map((p, j) => <g key={`l${p.id}`}><line x1={p.x} y1={p.y} x2={bulles[j].x} y2={bulles[j].y} stroke="#1e1e1e" strokeWidth="0.6" /><line x1={p.x} y1={p.y} x2={bulles[j].x} y2={bulles[j].y} stroke="#fff" strokeWidth="0.3" /></g>)}
            {pts.map((p) => { const g = p.g; return <circle key={`p${p.id}`} cx={p.x} cy={p.y} r="0.9" fill={g ? g.css : "#143c6e"} stroke="#fff" strokeWidth="0.35" />; })}
            {pts.map((p, j) => { const g = p.g, code = p.label, hb = 5 * tb, lw = Math.max(hb, code.length * 1.9 * tb + 2.4 * tb); return (
              <g key={`b${p.id}`}>
                <rect x={bulles[j].x - lw / 2} y={bulles[j].y - hb / 2} width={lw} height={hb} rx={hb / 2} fill={g ? g.css : "#143c6e"} stroke="#fff" strokeWidth="0.4" />
                <text x={bulles[j].x} y={bulles[j].y + hb * 0.21} textAnchor="middle" fontSize={2.9 * tb} fontWeight="700" fill="#fff" fontFamily="Times New Roman, serif">{code}</text>
              </g>
            ); })}
          </svg>
          {!loc && <span className="rp-rep-modif">📍 Modifier le repérage</span>}
        </div>
        <div style={{ position: "absolute", top: mm(b.ih + 1.5), fontSize: pt(7.8), color: "#5a5a5a", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", width: "100%" }}>
          {legendeReperage_(r, pts0)}
        </div>
      </div>
    );
  };

  const contenu = (b) => {
    if (b.type === "ligne") return <div className="rp-ligne" style={{ fontSize: pt(b.taille), lineHeight: mm(b.h) }} onClick={() => setEditTexte(b.cle)} title="Clic : modifier">{b.texte || " "}</div>;
    if (b.type === "texteVide") return <div className="rp-texte-vide" style={{ fontSize: pt(9.5) }} onClick={() => setEditTexte(b.cle)}>{b.cle === "intro" ? "+ Introduction : contexte de l'intervention, objet du relevé… (facultatif)" : "+ Conclusion : synthèse des constats, recommandations… (facultatif)"}</div>;
    if (b.type === "titre") {
      const s = sections.find((x) => x.id === b.sectionId);
      return (
        <div onDragOver={(e) => e.preventDefault()} onDrop={(e) => dropSur(e, null, b.sectionId)}>
          {titreBande(s ? <input className="rp-titre-input" value={s.titre} onChange={(e) => renommerSection(s.id, e.target.value)} style={{ fontSize: pt(11) }} /> : b.texte)}
        </div>
      );
    }
    if (b.type === "synthese") {
      const cw = (180 - 8) / 3;
      return (
        <div>
          {titreBande("Synthèse")}
          <div style={{ display: "flex", gap: mm(4), marginTop: mm(3) }}>
            {GRAVITES_PHOTO.slice().reverse().map((g) => (
              <div key={g.id} className="rp-syn-case" style={{ width: mm(cw), height: mm(12), borderLeft: `${mm(2)} solid ${g.css}`, fontSize: pt(9.5) }}>
                <b style={{ color: g.css, fontSize: pt(15) }}>{b.compte[g.id]}</b> {g.label.toLowerCase()}{b.compte[g.id] > 1 ? "s" : ""}
              </div>
            ))}
          </div>
          {b.top.map((it) => { const g = graviteInfo_(it.gravite), p0 = it.photos[0]; return (
            <div key={it.cle} className="rp-syn-ligne" style={{ height: mm(25), marginTop: it === b.top[0] ? mm(4) : 0 }} onClick={(e) => p0 && cliquer(e, p0.id)}>
              <div className="rp-syn-img" style={{ width: mm(34), height: mm(22) }}>{p0 && <img src={mini(p0.f) || p0.f.url} alt="" />}</div>
              <div style={{ fontSize: pt(9.5), minWidth: 0 }}>
                <div><b style={{ fontSize: pt(10) }}>{it.ref}</b> <span className="rp-grav" style={{ background: g.css }}>{g.label.toUpperCase()}</span></div>
                <div className="rp-syn-titre">{it.titre}</div>
                {it.photos.length > 0 && <div style={{ color: "#777", fontSize: pt(8.5) }}>Photo{it.photos.length > 1 ? "s" : ""} {it.photos.map((p) => p.num).join(", ")} — page {it.photos[0].page}</div>}
              </div>
            </div>
          ); })}
          {b.reste > 0 && <div style={{ fontStyle: "italic", color: "#5a5a5a", fontSize: pt(9) }}>… et {b.reste} autre{b.reste > 1 ? "s" : ""} : voir le tableau des désordres et observations.</div>}
        </div>
      );
    }
    if (b.type === "sommaire") return (
      <div>
        {titreBande("Sommaire")}
        <div style={{ height: mm(3) }} />
        {b.entrees.map((e) => <div key={e.cle} className="rp-som" style={{ fontSize: pt(9.5), height: mm(5.6), paddingLeft: mm(3) }}><span>{e.titre}</span><i /><span>{e.page || ""}</span></div>)}
      </div>
    );
    if (b.type === "plan") {
      const gp = plansGr.find((x) => x.cle === b.cle);
      if (!gp) return null;
      const setVue = gp.cle === "__global" ? (v) => setO("planVue", v) : (v) => setO("planVueSections", { ...(options.planVueSections || {}), [gp.cle]: v });
      return <PlanReperageEditable key={gp.cle} geoloc={gp.photos} vue={gp.vue} setVue={setVue} retenues={retenues} options={options} setO={setO} fondPlan={fondPlan?.[gp.cle]} rechargerFond={rechargerFond} cliquer={cliquer} mm={mm} pt={pt} gravitePhoto={(f) => parId.get(f.id)?.gEff || f.gravite} />;
    }
    if (b.type === "reperage") return repere(b);
    if (b.type === "rangee") return <div style={{ position: "relative", height: "100%" }}>{b.cells.map(cellule)}</div>;
    if (b.type === "tabCompte") {
      const txt = GRAVITES_PHOTO.slice().reverse().map((g) => { const n = b.compte[g.id]; return n ? `${n} ${g.label.toLowerCase()}${n > 1 ? "s" : ""}` : ""; }).filter(Boolean).join(", ");
      return <div style={{ fontSize: pt(9) }}>{b.total} élément{b.total > 1 ? "s" : ""}{txt ? ` : ${txt}` : ""}.</div>;
    }
    const grille = { display: "grid", gridTemplateColumns: COLS_TABLEAU_.map((c) => mm(c)).join(" "), fontSize: pt(8.5) };
    if (b.type === "tabEntete") return <div className="rp-tab-entete" style={{ ...grille, height: "100%" }}>{["Réf.", "Désordre / observation", "Localisation", "Gravité", "Photos", "Page"].map((t) => <span key={t}>{t}</span>)}</div>;
    if (b.type === "tabLigne") {
      const it = b.it, g = graviteInfo_(it.gravite);
      return (
        <div className={"rp-tab-ligne" + (b.pair ? " pair" : "")} style={{ ...grille, height: "100%" }} onClick={(e) => it.photos[0] && cliquer(e, it.photos[0].id)}>
          <b>{it.ref}</b>
          {majDesordre && desordres.some((d) => d.id === it.cle)
            ? <input className="rp-tab-titre" value={desordres.find((d) => d.id === it.cle).titre || ""} placeholder="Intitulé du désordre" title="Corriger l'intitulé du désordre"
                onClick={(e) => e.stopPropagation()} onChange={(e) => majDesordre(it.cle, { titre: e.target.value })} style={{ fontSize: "inherit" }} />
            : <span>{b.l1.join(" ")}</span>}
          <span>{b.l2.join(" ")}</span>
          <span style={g ? { color: g.css, fontWeight: 700 } : {}}>{g ? g.label : "—"}</span><span>{b.l3.join(" ")}</span><span>{it.photos[0]?.page || "—"}</span>
        </div>
      );
    }
    return null;
  };

  const pageUne = (b) => {
    if (b.type === "couverture") {
      const lt = mesure.lignes((options.titre || "Rapport photographique").toUpperCase(), 180, 24, true);
      const yt = 52 + lt.length * 9 + (prestationAffichee_(mission, options.titre) ? 6 : 0);
      const yPhoto = Math.max(yt + 7, 78), hPhoto = 268 - hFiche_(options) - 8 - yPhoto;
      return (
        <div key="cv" style={{ position: "absolute", inset: 0 }}>
          {ch.logo && <img src={logoSrc(ch.logo)} alt="" style={{ position: "absolute", left: mm(15), top: mm(ch.yCouv), width: mm(ch.wCouv) }} />}
          {logoCl && <img src={logoSrc(logoCl)} alt="" style={{ position: "absolute", right: mm(15), top: mm(16), width: mm(55) }} />}
          <textarea className="rp-titre-rapport rp-titre-couv" rows={lt.length} value={options.titre} onChange={(e) => setO("titre", e.target.value)} style={{ position: "absolute", left: mm(15), width: mm(180), top: mm(52 - 8), fontSize: pt(24), lineHeight: mm(9) }} />
          <div style={{ position: "absolute", left: mm(15), top: mm(52 + lt.length * 9 - 4.5), fontSize: pt(13), color: "#555" }}>{prestationAffichee_(mission, options.titre)}</div>
          <div style={{ position: "absolute", left: mm(15), top: mm(yt - 2.5), fontSize: pt(11), color: "#555" }}>{[mission.code, infos.adresse].filter(Boolean).join(" — ")}</div>
          <div className="rp-couv-photo" style={{ position: "absolute", left: mm(15), width: mm(180), top: mm(yPhoto), height: mm(hPhoto) }} onClick={(e) => cliquer(e, couverture.id)} title="Photo de couverture (clic : fiche de la photo)">
            <img src={mini(couverture) || couverture.url} alt="" />
          </div>
          <div style={{ position: "absolute", left: mm(15), width: mm(180), top: mm(268 - hFiche_(options)) }}>{ficheMission()}</div>
        </div>
      );
    }
    return (
      <div key="et" style={{ position: "absolute", left: mm(15), width: mm(180), top: 0 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", height: mm(33), paddingTop: mm(8), boxSizing: "border-box" }}>
          {ch.logo ? <img src={logoSrc(ch.logo)} alt="" style={{ width: mm(ch.wEntete), marginTop: mm(ch.yEntete - 8) }} /> : <span />}
          {logoCl && <img src={logoSrc(logoCl)} alt="" style={{ width: mm(50), marginTop: mm(4) }} />}
        </div>
        <input className="rp-titre-rapport" value={options.titre} onChange={(e) => setO("titre", e.target.value)} style={{ fontSize: pt(17) }} />
        {prestationAffichee_(mission, options.titre) && <div style={{ fontSize: pt(10.5), color: "#555", height: mm(4) }}>{prestationAffichee_(mission, options.titre)}</div>}
        <div style={{ marginTop: mm(3) }}>{ficheMission()}</div>
      </div>
    );
  };

  // Zone d'édition de l'introduction / conclusion, posée sur la première ligne du texte
  const editeurTexte = (n) => {
    if (!editTexte) return null;
    const b = mep.pages[n].blocs.find((x) => x.cle === editTexte);
    const premiere = mep.pages.findIndex((pg) => pg.blocs.some((x) => x.cle === editTexte));
    if (!b || premiere !== n) return null;
    return (
      <div className="rp-edit-texte" style={{ top: mm(b.y), left: mm(15), width: mm(180) }}>
        <TexteAuto className="rp-texte" value={options[editTexte] || ""} onChange={(v) => setO(editTexte, v)} placeholder={editTexte === "intro" ? "Introduction" : "Conclusion"} style={{ fontFamily: "Times New Roman, Times, serif", fontSize: pt(9.5), lineHeight: 1.35, minHeight: mm(25) }} />
        <button type="button" className="btn-primary btn-small" onClick={() => setEditTexte(null)}>Terminé</button>
      </div>
    );
  };

  // Nombre de pages par ligne pour la vue mosaïque
  const parLigne = (n) => { const w = boite.current ? boite.current.clientWidth - 48 : 210 * kAjuste; return Math.max(0.15, Math.min(1, Math.floor(((w - (n - 1) * 14) / n / 210 / kAjuste) * 100) / 100)); };
  return (
    <div className="rp-vue">
    <div className="rp-zoom">
      <button type="button" className="btn-ghost btn-small" onClick={() => setZoom(zoom - 0.1)} title="Dézoomer">−</button>
      <input type="range" min={15} max={100} step={1} value={Math.round(zoom * 100)} onChange={(e) => setZoom(Number(e.target.value) / 100)} />
      <button type="button" className="btn-ghost btn-small" onClick={() => setZoom(zoom + 0.1)} title="Zoomer">+</button>
      <span className="rp-zoom-val">{Math.round(zoom * 100)} %</span>
      <button type="button" className={"btn-small " + (zoom === 1 ? "btn-primary" : "btn-ghost")} onClick={() => setZoom(1)}>Pleine largeur</button>
      <button type="button" className="btn-ghost btn-small" onClick={() => setZoom(parLigne(2))}>2 pages</button>
      <button type="button" className="btn-ghost btn-small" onClick={() => setZoom(parLigne(4))}>Mosaïque</button>
    </div>
    <div className={"rp-boite" + (zoom < 0.55 ? " rp-mini" : "")} ref={boite}>
      {mep.pages.map((pg, n) => (
        <div key={n} className={"rp-page" + (ch.tripode ? " rp-charte-tripode" : "")} style={{ width: mm(210), height: mm(297) }}>
          {n > 0 && (
            <div className="rp-entete-suite" style={{ position: "absolute", left: mm(15), right: mm(15), top: 0, height: mm(20.5), fontSize: pt(8.5) }}>
              {ch.logo ? <img src={logoSrc(ch.logo)} alt="" style={{ width: mm(ch.wSuite), marginRight: mm(ch.tripode ? 1 : 0) }} /> : null}
              <div><b style={{ fontSize: pt(10) }}>{options.titre || "Rapport photographique"}</b><br /><span>{[mission.code, infos.adresse].filter(Boolean).join(" — ")}</span></div>
            </div>
          )}
          {pg.blocs.map((b, i) => (b.type === "couverture" || b.type === "entete" ? pageUne(b)
            : <div key={i} className={"rp-bloc rp-bloc-" + b.type} style={{ top: mm(b.y), left: mm(15), width: mm(180), height: mm(b.h) }}>{contenu(b)}</div>))}
          {editeurTexte(n)}
          {/* Pied de page identique au PDF : filet, mentions légales, numéro de page */}
          {ch.tripode ? <>
            <div className="rp-pied-txt rp-pied-tripode" style={{ left: mm(20), top: mm(280.5 - 3), fontSize: pt(9.5) }}><b style={{ fontSize: pt(10), width: mm(4), display: "inline-block" }}>/</b>{ch.agence.pied1}</div>
            <div className="rp-pied-txt rp-pied-tripode" style={{ left: mm(20), top: mm(285 - 2.5), fontSize: pt(7.5) }}>{ch.agence.pied2}</div>
            {ORDRE_ARCHITECTES_BASE64 && <img src={logoSrc(ORDRE_ARCHITECTES_BASE64)} alt="" style={{ position: "absolute", left: mm(146), top: mm(278.5), width: mm(38.8) }} />}
          </> : null}
          <div className="rp-pied-txt" style={{ right: mm(15), top: mm(292 - 2.8), fontSize: pt(8), color: "#6e6e6e" }}>{n + 1} / {total}</div>
        </div>
      ))}
      {exclues.length > 0 && (
        <div className="rp-exclues">
          <b>Photos exclues ({exclues.length})</b> — clic pour les remettre dans le rapport
          <div>{exclues.map((f) => <img key={f.id} src={mini(f)} alt="" title={f.file.name} onClick={() => basculer(f.id)} loading="lazy" />)}</div>
        </div>
      )}
      <p className="reg-check-hint" style={{ textAlign: "center", width: "100%" }}>Mise en page identique au PDF. Clic sur un texte pour le modifier · Zoom : curseur ou Ctrl + molette.</p>
    </div>
    </div>
  );
}

function ReperageModal({ rep, fichiers, desordres, codes, sections, onSave, onDelete, onClose, nouveauDesordre }) {
  const [r, setR] = useState(() => ({ points: [], ...rep }));
  const [actif, setActif] = useState(() => desordres.find((d) => !(rep.points || []).some((p) => p.desordreId === d.id))?.id || desordres[0]?.id || "");
  const [titreNouveau, setTitreNouveau] = useState("");
  const zone = useRef(null);
  const glisse = useRef(null);
  const f = fichiers.find((x) => x.cle === r.photoCle);
  const pos = (e) => { const b = zone.current.getBoundingClientRect(); return { x: Math.min(1, Math.max(0, (e.clientX - b.left) / b.width)), y: Math.min(1, Math.max(0, (e.clientY - b.top) / b.height)) }; };
  const placer = (e) => {
    if (glisse.current) return;
    if (!actif) { alert("Crée ou choisis d'abord un désordre dans la liste."); return; }
    const p = pos(e);
    setR((x) => ({ ...x, points: [...x.points.filter((q) => q.desordreId !== actif), { desordreId: actif, ...p }] }));
    const suivant = desordres.find((d) => d.id !== actif && !r.points.some((q) => q.desordreId === d.id));
    if (suivant) setActif(suivant.id);
  };
  const debutGlisse = (e, id) => { e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId); glisse.current = { id, bouge: false }; };
  const bouge = (e) => { const g = glisse.current; if (!g) return; g.bouge = true; const p = pos(e); setR((x) => ({ ...x, points: x.points.map((q) => (q.desordreId === g.id ? { ...q, ...p } : q)) })); };
  const finGlisse = (e) => { const g = glisse.current; if (!g) return; e.stopPropagation(); if (!g.bouge) setActif(g.id); setTimeout(() => { glisse.current = null; }, 0); };
  const retirer = (id) => setR((x) => ({ ...x, points: x.points.filter((q) => q.desordreId !== id) }));
  const valider = () => {
    const img = zone.current?.querySelector("img");
    const ratio = img && img.naturalWidth ? img.naturalHeight / img.naturalWidth : r.ratio || 0.75;
    onSave({ ...r, ratio });
  };
  return (
    <Modal title="Repérage des désordres sur une photo d'ensemble" onClose={onClose} extraWide full>
      <div className="rep-barre">
        <Field label="Photo d'ensemble">
          <select value={r.photoCle} onChange={(e) => setR((x) => ({ ...x, photoCle: e.target.value }))}>
            {fichiers.map((x) => <option key={x.cle} value={x.cle}>{x.file.name}{x.legende ? ` — ${x.legende.slice(0, 40)}` : ""}</option>)}
          </select>
        </Field>
        <Field label="Section du rapport">
          <select value={r.sectionId || ""} onChange={(e) => setR((x) => ({ ...x, sectionId: e.target.value }))}>
            <option value="">— Avant les photos —</option>
            {sections.map((s) => <option key={s.id} value={s.id}>{s.titre}</option>)}
          </select>
        </Field>
        {!r.sectionId && <Field label="Titre"><input value={r.titre || ""} onChange={(e) => setR((x) => ({ ...x, titre: e.target.value }))} placeholder="Ex : Façade sur rue" /></Field>}
      </div>
      <div className="rep-corps">
        <div className="rep-liste">
          <strong>Désordre à placer</strong>
          {desordres.map((d) => {
            const place = r.points.some((q) => q.desordreId === d.id), g = graviteInfo_(d.gravite);
            return (
              <div key={d.id} className={"rep-item" + (actif === d.id ? " actif" : "")} onClick={() => setActif(d.id)}>
                <b style={{ background: g ? g.css : "#143c6e" }}>{codes.get(d.id) || "D?"}</b>
                <span>{d.titre || "Sans titre"}</span>
                {place ? <button type="button" title="Retirer du repérage" onClick={(e) => { e.stopPropagation(); retirer(d.id); }}>✓ ✕</button> : <i>à placer</i>}
              </div>
            );
          })}
          <div className="rep-nouveau">
            <input value={titreNouveau} onChange={(e) => setTitreNouveau(e.target.value)} placeholder="Nouveau désordre…" onKeyDown={(e) => { if (e.key === "Enter" && titreNouveau.trim()) { setActif(nouveauDesordre(titreNouveau.trim())); setTitreNouveau(""); } }} />
            <button type="button" className="btn-ghost btn-small" disabled={!titreNouveau.trim()} onClick={() => { setActif(nouveauDesordre(titreNouveau.trim())); setTitreNouveau(""); }}><Plus size={13} /></button>
          </div>
          <p className="reg-check-hint">Clic sur la photo : place le désordre choisi (ou le déplace s'il est déjà placé). Glisser une pastille : la déplacer.</p>
        </div>
        <div className="rep-zone">
         <div className="rep-cadre" ref={zone} onClick={placer} onPointerMove={bouge}>
          {f ? <img src={f.url} alt="" draggable={false} /> : <p>Photo introuvable : recharge le dossier de photos.</p>}
          {r.points.map((q) => { const d = desordres.find((x) => x.id === q.desordreId); if (!d) return null; const g = graviteInfo_(d.gravite); return (
            <span key={q.desordreId} className={"rep-pin" + (actif === q.desordreId ? " actif" : "")} style={{ left: `${q.x * 100}%`, top: `${q.y * 100}%`, background: g ? g.css : "#143c6e" }}
              onPointerDown={(e) => debutGlisse(e, q.desordreId)} onPointerUp={finGlisse} onClick={(e) => e.stopPropagation()}>{codes.get(q.desordreId)}</span>
          ); })}
         </div>
        </div>
      </div>
      <div className="modal-actions">
        {rep.id && onDelete && <button className="btn-ghost annot-suppr" onClick={() => { if (window.confirm("Supprimer ce repérage ?")) onDelete(rep.id); }}><Trash2 size={15} /> Supprimer le repérage</button>}
        <span style={{ flex: 1 }} />
        <button className="btn-ghost" onClick={onClose}>Annuler</button>
        <button className="btn-primary" onClick={valider} disabled={!f}><Save size={16} /> Valider le repérage</button>
      </div>
    </Modal>
  );
}

const dossiersDb_ = () => openDB("tripode-dossiers", 1, { upgrade(d) { d.createObjectStore("liens"); } });

async function lireLiensDossiers_(cle) { try { return (await (await dossiersDb_()).get("liens", cle)) || null; } catch { return null; } }

async function ecrireLiensDossiers_(cle, v) { try { await (await dossiersDb_()).put("liens", v, cle); } catch { /* navigateur sans IndexedDB */ } }

async function lireDossierPhotos_(handle, chemin = handle.name, out = []) {
  for await (const [nom, h] of handle.entries()) {
    if (nom.startsWith(".")) continue;
    if (h.kind === "directory") await lireDossierPhotos_(h, `${chemin}/${nom}`, out);
    else if (/\.(jpe?g|png|webp|heic|heif)$/i.test(nom)) out.push({ file: await h.getFile(), chemin: `${chemin}/${nom}` });
  }
  return out;
}

async function autorisationDossier_(handle, demander) {
  try {
    if ((await handle.queryPermission({ mode: "read" })) === "granted") return true;
    return demander ? (await handle.requestPermission({ mode: "read" })) === "granted" : false;
  } catch { return false; }
}

const normTitre_ = (t) => String(t || "").trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

const miniDb_ = () => openDB("tripode-miniatures", 1, { upgrade(d) { d.createObjectStore("mini"); } });

async function miniaturePhoto_(blob, cle) {
  let db = null;
  try { db = await miniDb_(); const c = await db.get("mini", cle); if (c?.blob) return URL.createObjectURL(c.blob); } catch { /* pas de cache */ }
  const bmp = await createImageBitmap(blob, { imageOrientation: "from-image" });
  const k = Math.min(1, 1024 / Math.max(bmp.width, bmp.height));
  const cv = document.createElement("canvas"); cv.width = Math.max(1, Math.round(bmp.width * k)); cv.height = Math.max(1, Math.round(bmp.height * k));
  cv.getContext("2d").drawImage(bmp, 0, 0, cv.width, cv.height); bmp.close?.();
  const mini = await new Promise((ok) => cv.toBlob(ok, "image/jpeg", 0.82));
  if (!mini) throw new Error("miniature");
  try { if (db) await db.put("mini", { blob: mini, t: Date.now() }, cle); } catch { /* quota */ }
  return URL.createObjectURL(mini);
}

async function menageMiniatures_() {
  try {
    const db = await miniDb_(); const n = await db.count("mini"); if (n <= 4000) return;
    const cles = await db.getAllKeys("mini"), vals = await db.getAll("mini");
    const ordre = cles.map((k, i) => [k, vals[i]?.t || 0]).sort((a, b) => a[1] - b[1]).slice(0, n - 3000);
    const tx = db.transaction("mini", "readwrite"); ordre.forEach(([k]) => tx.store.delete(k)); await tx.done;
  } catch { /* sans importance */ }
}

async function analyserPhoto_(blob) {
  const bmp = await createImageBitmap(blob, { resizeWidth: 512, resizeQuality: "medium" });
  const w = bmp.width, h = bmp.height;
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  const g = c.getContext("2d", { willReadFrequently: true }); g.drawImage(bmp, 0, 0);
  const d = g.getImageData(0, 0, w, h).data, gris = new Float32Array(w * h);
  for (let i = 0; i < w * h; i += 1) gris[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
  let n = 0, s1 = 0, s2 = 0;
  for (let y = 1; y < h - 1; y += 1) for (let x = 1; x < w - 1; x += 1) {
    const i = y * w + x, l = gris[i - 1] + gris[i + 1] + gris[i - w] + gris[i + w] - 4 * gris[i];
    s1 += l; s2 += l * l; n += 1;
  }
  const c2 = document.createElement("canvas"); c2.width = 9; c2.height = 8;
  const g2 = c2.getContext("2d", { willReadFrequently: true }); g2.drawImage(bmp, 0, 0, 9, 8);
  const p = g2.getImageData(0, 0, 9, 8).data, lum = (x, y) => { const k = (y * 9 + x) * 4; return p[k] + p[k + 1] + p[k + 2]; };
  let hash = "";
  for (let y = 0; y < 8; y += 1) for (let x = 0; x < 8; x += 1) hash += lum(x, y) > lum(x + 1, y) ? "1" : "0";
  bmp.close?.();
  return { net: s2 / n - (s1 / n) ** 2, hash };
}

const distanceHash_ = (a, b) => { let n = 0; for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) n += 1; return n; };

const OPTIONS_RAPPORT_DEFAUT = { titre: "Rapport photographique", parPage: 6, legende: "numero", avecDate: false, qualite: 1600, intro: "", conclusion: "", plan: true, tableau: true };

export function RapportPhotosModal({ rapport = {}, onClose, onSaved }) {
  const sauve = rapport.data || null;
  // Informations du rapport : reprises de la mission liée, ou saisies pour un rapport indépendant
  const [meta, setMeta] = useState(() => ({
    id: rapport.id || null, affaire: rapport.affaire || "", client: rapport.client || "", adresse: rapport.adresse || "",
    codePostal: rapport.codePostal || "", ville: rapport.ville || "", dateReleve: rapport.dateReleve || "", typePrestation: rapport.typePrestation || "",
  }));
  const mission = { id: null, code: meta.affaire, client: meta.client, adresse: meta.adresse, codePostal: meta.codePostal, ville: meta.ville, typePrestation: meta.typePrestation, datePrevue: meta.dateReleve, lieu: "" };
  const setM_ = (k, v) => { setMeta((p) => ({ ...p, [k]: v })); setModifie(true); };
  // Chaque photo : { id, cle, file, url (aperçu local), actif, legende, sectionId, gravite, formes, exif }
  const [fichiers, setFichiers] = useState([]);
  const [sections, setSections] = useState(() => sauve?.sections || []);
  const [desordres, setDesordres] = useState(() => sauve?.desordres || []);
  const [reperages, setReperages] = useState(() => sauve?.reperages || []);
  const [repEdite, setRepEdite] = useState(null); // repérage ouvert dans l'éditeur
  const [desoOuvert, setDesoOuvert] = useState(false);
  const [options, setOptions] = useState(() => ({ ...OPTIONS_RAPPORT_DEFAUT, ...(sauve?.options || {}), intro: sauve?.options?.intro ?? sauve?.options?.commentaire ?? "" }));
  const [selection, setSelection] = useState([]);
  const [annoter, setAnnoter] = useState(null);
  const [recadrer, setRecadrer] = useState(null); // { id, detail }
  const [apercuPdf, setApercuPdf] = useState("");
  const [etat, setEtat] = useState("");
  // Aperçu du PDF ouvert : Échap le ferme (avant les autres raccourcis de l'éditeur)
  useEffect(() => {
    if (!apercuPdf) return undefined;
    const k = (e) => { if (e.key === "Escape") { e.stopImmediatePropagation(); e.preventDefault(); URL.revokeObjectURL(apercuPdf); setApercuPdf(""); } };
    window.addEventListener("keydown", k, true);
    return () => window.removeEventListener("keydown", k, true);
  }, [apercuPdf]);
  const [enCours, setEnCours] = useState(false);
  const [modifie, setModifie] = useState(false);
  const [onglet, setOnglet] = useState("photos"); // panneau latéral : photos | rapport | sections | desordres
  const [editeur, setEditeur] = useState(false); // page de modification d'une photo (grande photo + outils)
  const [derniereSauvegarde, setDerniereSauvegarde] = useState(sauve?.majLe || "");
  const fichiersRef = useRef([]);
  fichiersRef.current = fichiers;
  // Miniatures d'affichage, fabriquées une à une en tâche de fond
  const [minis, setMinis] = useState({}); // id → URL de la miniature
  const minisRef = useRef({});
  const fabriqueMinis = useRef(false);
  useEffect(() => {
    if (fabriqueMinis.current) return;
    fabriqueMinis.current = true;
    (async () => {
      for (;;) {
        const f = fichiersRef.current.find((x) => x.url && !minisRef.current[x.id]);
        if (!f) break;
        let u;
        try { u = await miniaturePhoto_(f.affichage || f.file, `${f.file.name}|${f.file.size}|${f.file.lastModified}`); } catch { u = f.url; }
        minisRef.current = { ...minisRef.current, [f.id]: u };
        setMinis(minisRef.current);
      }
      fabriqueMinis.current = false;
    })();
  }, [fichiers]);
  useEffect(() => { menageMiniatures_(); }, []);
  useEffect(() => () => {
    fichiersRef.current.forEach((f) => URL.revokeObjectURL(f.url)); // libère les aperçus à la fermeture
    Object.values(minisRef.current).forEach((u) => URL.revokeObjectURL(u));
  }, []);
  const [vue, setVueEtat] = useState(() => { try { return localStorage.getItem("tripode-rapport-vue") || "grille"; } catch { return "grille"; } });
  const setVue = (v) => { setVueEtat(v); try { localStorage.setItem("tripode-rapport-vue", v); } catch { /* stockage indisponible */ } };
  const clientTripode = false;
  const [pdfPret, setLogosPrets] = useState(false);
  useEffect(() => { Promise.all([chargerPdf(), chargerTripode()]).then(() => setLogosPrets(true)).catch(() => {}); }, []);
  const setO = (k, v) => { setOptions((p) => ({ ...p, [k]: v })); setModifie(true); };
  // Type de rapport : propose le titre, l'introduction et la conclusion du modèle (sans écraser un texte déjà rédigé)
  const [modelesOuverts, setModelesOuverts] = useState(false);
  const choisirType = (type) => {
    setM_("typePrestation", type);
    const ch = changementsType_(type, options, meta);
    if (Object.keys(ch).length) { setOptions((p) => ({ ...p, ...ch })); setModifie(true); }
  };
  const cheminPhoto = (f) => f.chemin || f.file.webkitRelativePath || f.file.name;
  // Les photos restent regroupées par section (ordre des sections, puis « sans section ») ; ordre conservé à l'intérieur
  const regrouper = (liste, secs = sections) => {
    const rang = (f) => { const i = secs.findIndex((s) => s.id === f.sectionId); return i < 0 ? secs.length : i; };
    return liste.map((f, i) => [f, i]).sort((a, b) => rang(a[0]) - rang(b[0]) || a[1] - b[1]).map(([f]) => f);
  };
  const majFichiers = (fn) => { setFichiers((prev) => regrouper(fn(prev))); setModifie(true); };

  // liste : fichiers, ou { file, chemin, sectionId } (dossier lu sur l'ordinateur).
  // Les sous-dossiers du dossier choisi deviennent des sections (créées si besoin).
  const ajouter = (liste) => {
    const elements = [...liste].map((x) => (x instanceof File ? { file: x, chemin: x.webkitRelativePath || "" } : x));
    const imgs = elements.map((x) => x.file).filter((f) => /^image\/(jpeg|png|webp|heic|heif)$/i.test(f.type) || /\.(jpe?g|png|webp|heic|heif)$/i.test(f.name));
    const infoPar = new Map(elements.map((x) => [x.file, x]));
    const secs = sections.slice();
    const sectionPourDossier = (titre) => {
      let s0 = secs.find((x) => normTitre_(x.titre) === normTitre_(titre));
      if (!s0) { s0 = { id: `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, titre: titre.trim() }; secs.push(s0); }
      return s0.id;
    };
    const savedPar = new Map((sauve?.photos || []).map((p) => [p.cle, p]));
    const savedNom = new Map((sauve?.photos || []).map((p) => [p.nom, p]));
    const idsSections = new Set(sections.map((s) => s.id));
    let reprises = 0;
    const vus = new Set(fichiersRef.current.map((f) => f.cle));
    const nouveaux = imgs.filter((f) => !vus.has(cleRapportPhoto_(f))).map((file) => {
      vus.add(cleRapportPhoto_(file));
      const cle = cleRapportPhoto_(file);
      const s = savedPar.get(cle) || savedNom.get(file.name);
      if (s) reprises += 1;
      return {
        id: `${cle}|${file.lastModified}`, cle, file, url: estHeic_(file) ? null : URL.createObjectURL(file),
        chemin: infoPar.get(file)?.chemin || "",
        affichage: null, conversion: estHeic_(file) ? "attente" : "",
        actif: s ? s.actif !== false : true, legende: s?.legende || "",
        // Section : celle du rapport enregistré, sinon celle du dossier lié à une section, sinon le sous-dossier
        sectionId: s && idsSections.has(s.sectionId) ? s.sectionId : (() => {
          const info = infoPar.get(file) || {};
          if (info.sectionId && secs.some((x) => x.id === info.sectionId)) return info.sectionId;
          const parts = String(info.chemin || "").split("/").filter(Boolean);
          return parts.length >= 3 ? sectionPourDossier(parts[1]) : "";
        })(),
        gravite: s?.gravite || "", formes: s?.formes || [], ordre: s ? s.ordre : null,
        // Photos du mode terrain : position, cap et date enregistrés au moment de la prise de vue
        exif: s?.geo || s?.date ? { lat: s.geo?.lat, lon: s.geo?.lon, yaw: s.cap ?? undefined, date: s.date ? new Date(s.date) : undefined } : null,
        stockId: s?.stockId || null, geo: s?.geo || null, cap: s?.cap ?? null, dateTerrain: s?.date || null,
        format: s?.format || "vignette", desordres: s?.desordres || [], recadrage: s?.recadrage || null,
      };
    }).sort((a, b) => triNaturel_(cheminPhoto(a), cheminPhoto(b)));
    // Détails (copies recadrées d'une photo) du rapport enregistré : recréés à partir de la photo d'origine
    (sauve?.photos || []).filter((sp) => String(sp.cle).includes("#")).forEach((sp) => {
      const base = nouveaux.find((n) => n.cle === String(sp.cle).split("#")[0]);
      if (!base || vus.has(sp.cle)) return;
      vus.add(sp.cle);
      nouveaux.push({ ...base, id: `${sp.cle}|${base.file.lastModified}`, cle: sp.cle, actif: sp.actif !== false, legende: sp.legende || "", gravite: sp.gravite || "",
        sectionId: idsSections.has(sp.sectionId) ? sp.sectionId : "", formes: sp.formes || [], ordre: sp.ordre, format: sp.format || "vignette", desordres: sp.desordres || [], recadrage: sp.recadrage || null });
    });
    // Photos déjà chargées sans section, retrouvées dans un dossier lié à une section : rangées dans cette section
    const aRanger = new Map();
    elements.forEach((x) => { if (x.sectionId) aRanger.set(cleRapportPhoto_(x.file), x.sectionId); });
    const deplacees = fichiersRef.current.filter((f) => !f.sectionId && aRanger.has(f.cle.split("#")[0])).length;
    if (!nouveaux.length && !deplacees && secs.length === sections.length) return;
    const nouvellesSections = secs.length > sections.length;
    if (nouvellesSections || deplacees) setModifie(true);
    if (nouvellesSections) setSections(secs);
    setFichiers((prev) => {
      // Ordre : celui du rapport enregistré pour les photos reprises, puis les autres par nom
      const tout = [...prev.map((f) => (!f.sectionId && aRanger.has(f.cle.split("#")[0]) ? { ...f, sectionId: aRanger.get(f.cle.split("#")[0]) } : f)), ...nouveaux];
      if (sauve && !prev.length) tout.sort((a, b) => (a.ordre ?? 1e6) - (b.ordre ?? 1e6));
      return regrouper(tout, secs);
    });
    if (nouvellesSections) setEtat(`Sections créées d'après les sous-dossiers : ${secs.slice(sections.length).map((x) => x.titre).join(", ")}.`);
    if (reprises) setEtat(`${reprises} photo(s) reprise(s) du rapport enregistré (légendes, sections, gravité, annotations).`);
    // Métadonnées (date, GPS, orientation) lues en arrière-plan
    nouveaux.forEach((n) => {
      if (n.exif) return;
      (estHeic_(n.file) ? lireExifHeic_(n.file) : lireExifPhoto_(n.file)).then((exif) => setFichiers((prev) => prev.map((f) => (f.id === n.id ? { ...f, exif } : f))));
    });
    // Conversion des HEIC en JPEG, une par une (lourd en mémoire)
    const heics = nouveaux.filter((n) => estHeic_(n.file));
    if (heics.length) (async () => {
      let ok = 0; const echecs = [];
      for (let i = 0; i < heics.length; i += 1) {
        const n = heics[i];
        setEtat(`Conversion des photos HEIC en JPEG : ${i + 1} / ${heics.length}…`);
        try {
          const jpg = await convertirHeic_(n.file);
          const url = URL.createObjectURL(jpg);
          setFichiers((prev) => prev.map((f) => (f.id === n.id ? { ...f, affichage: jpg, url, conversion: "" } : f)));
          ok += 1;
        } catch (e) {
          console.warn("HEIC", n.file.name, e);
          echecs.push(`${n.file.name} : ${e?.message || e}`);
          setFichiers((prev) => prev.map((f) => (f.id === n.id ? { ...f, conversion: "erreur" } : f)));
        }
      }
      setEtat(`${ok} photo(s) HEIC converties en JPEG${echecs.length ? ` — illisibles : ${echecs.join(" ; ")}` : ""} (les originaux HEIC restent utilisés pour l'export).`);
    })();
  };
  const datePhoto = (f) => f.exif?.date || (f.file.lastModified ? new Date(f.file.lastModified) : null);
  // Rapport du mode terrain : les photos sont sur le Drive, on les recharge automatiquement
  const photosServeur = (sauve?.photos || []).filter((p) => p.stockId);
  // Plans de localisation venus du terrain (plan d'évacuation, façade…) : images chargées depuis le Drive, hors photos du rapport
  const [imagesPlans, setImagesPlans] = useState({}); // cle → { url, file }
  useEffect(() => {
    const l = (sauve?.plansImages || []).filter((x) => x.stockId);
    if (!l.length) return;
    (async () => {
      for (const pl of l) {
        try { const f = await api.telechargerPhoto(pl.stockId, pl.nom); setImagesPlans((m) => ({ ...m, [pl.cle]: { file: f, url: URL.createObjectURL(f) } })); }
        catch (e) { console.warn("plan de localisation", pl.nom, e); }
      }
    })();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [chargeServeur, setChargeServeur] = useState(null); // { fait, total, erreurs }
  const chargerDepuisServeur = async () => {
    const aCharger = photosServeur.filter((p) => !fichiersRef.current.some((f) => f.cle === p.cle));
    if (!aCharger.length) return;
    const erreurs = [];
    setChargeServeur({ fait: 0, total: aCharger.length, erreurs });
    for (let i = 0; i < aCharger.length; i += 6) {
      const lot = aCharger.slice(i, i + 6);
      const res = await Promise.allSettled(lot.map((p) => api.telechargerPhoto(p.stockId, p.nom)));
      const ok = [];
      res.forEach((r, j) => { if (r.status === "fulfilled") ok.push(r.value); else erreurs.push(`${lot[j].nom} (${r.reason?.message || "erreur"})`); });
      if (ok.length) ajouter(ok);
      setChargeServeur({ fait: Math.min(aCharger.length, i + 6), total: aCharger.length, erreurs });
    }
  };
  useEffect(() => { if (photosServeur.length) chargerDepuisServeur(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Sélection : clic = une photo ; Cmd/Ctrl/Maj + clic = plusieurs
  const cliquer = (e, id) => {
    if (e.metaKey || e.ctrlKey) setSelection((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
    else if (e.shiftKey && selection.length) {
      const ids = fichiers.map((f) => f.id), a = ids.indexOf(selection[selection.length - 1]), b = ids.indexOf(id);
      const plage = ids.slice(Math.min(a, b), Math.max(a, b) + 1);
      setSelection((s) => [...new Set([...s, ...plage])]);
    } else setSelection([id]);
    setEditeur(false);
  };
  const ouvrirPhoto = (id) => { setSelection([id]); setEditeur(true); };
  const modifierSel = (champs) => majFichiers((prev) => prev.map((f) => (selection.includes(f.id) ? { ...f, ...champs } : f)));
  const basculer = (id) => majFichiers((prev) => prev.map((f) => (f.id === id ? { ...f, actif: !f.actif } : f)));

  // Réorganisation par glisser-déposer : la photo prend la place (et la section) de la vignette visée
  const [glisse, setGlisse] = useState(null);
  const [survol, setSurvol] = useState(null);
  const deplacer = (idSource, idCible, sectionCible) => {
    if (!idSource || idSource === idCible) return;
    majFichiers((prev) => {
      const l = prev.slice();
      const from = l.findIndex((f) => f.id === idSource);
      if (from < 0) return prev;
      const [x] = l.splice(from, 1);
      const cible = idCible ? l.find((f) => f.id === idCible) : null;
      const moved = { ...x, sectionId: cible ? cible.sectionId : (sectionCible ?? x.sectionId) };
      const to = cible ? l.indexOf(cible) : l.length;
      l.splice(to, 0, moved);
      return l;
    });
  };
  const trier = (mode) => majFichiers((prev) => prev.slice().sort((a, b) => (mode === "date" ? ((datePhoto(a)?.getTime() || 0) - (datePhoto(b)?.getTime() || 0)) || triNaturel_(cheminPhoto(a), cheminPhoto(b)) : triNaturel_(cheminPhoto(a), cheminPhoto(b)))));
  const toutes = (actif) => majFichiers((prev) => prev.map((f) => ({ ...f, actif })));
  // Tri assisté (à la demande) : suggère des photos floues ou quasi identiques. N'exclut rien tout seul.
  // Les photos déjà travaillées (légende, annotation, désordre, gravité, couverture) ne sont jamais suggérées.
  const [suggestions, setSuggestions] = useState(null); // Map id → texte, ou null
  const analysesRef = useRef(new Map()); // id → { net, hash }
  const [triEnCours, setTriEnCours] = useState(false);
  const travaillee = (f) => !!((f.legende || "").trim() || f.formes?.length || f.desordres?.length || f.gravite || f.recadrage || options.couverture === f.cle);
  const lancerTri = async () => {
    setTriEnCours(true);
    try {
      const liste = fichiersRef.current.filter((f) => f.actif && !f.cle.includes("#") && f.conversion !== "attente" && f.conversion !== "erreur");
      for (let i = 0; i < liste.length; i += 1) {
        const f = liste[i];
        if (analysesRef.current.has(f.id)) continue;
        setEtat(`Analyse des photos (netteté, doublons) : ${i + 1} / ${liste.length}…`);
        try { analysesRef.current.set(f.id, await analyserPhoto_(f.affichage || f.file)); } catch (e) { console.warn("analyse", f.file.name, e); }
      }
      const an = liste.filter((f) => analysesRef.current.has(f.id)).map((f) => ({ f, ...analysesRef.current.get(f.id), t: datePhoto(f)?.getTime() || null }));
      const sugg = new Map();
      // Quasi-doublons : empreintes très proches et prises à moins de 2 min d'écart ; on garde la plus nette du groupe
      const vus = new Set();
      an.forEach((a) => {
        if (vus.has(a.f.id)) return;
        const groupe = an.filter((b) => !vus.has(b.f.id) && distanceHash_(a.hash, b.hash) <= 6 && (a.t == null || b.t == null || Math.abs(a.t - b.t) <= 120000));
        groupe.forEach((b) => vus.add(b.f.id));
        if (groupe.length < 2) return;
        const garde = groupe.reduce((m, b) => (travaillee(b.f) ? b : travaillee(m.f) ? m : b.net > m.net ? b : m));
        const numGarde = retenues.indexOf(garde.f) + 1;
        groupe.filter((b) => b !== garde).forEach((b) => sugg.set(b.f.id, `≈ n° ${numGarde}`));
      });
      // Floues : nettement moins nettes que la médiane de la série (comparaison relative, utile à partir de 5 photos)
      if (an.length >= 5) {
        const med = an.map((a) => a.net).sort((x, y) => x - y)[Math.floor(an.length / 2)];
        an.forEach((a) => { if (a.net < med * 0.3 && !sugg.has(a.f.id)) sugg.set(a.f.id, "Floue ?"); });
      }
      liste.forEach((f) => { if (travaillee(f)) sugg.delete(f.id); });
      setSuggestions(sugg);
      const nbD = [...sugg.values()].filter((v) => v.startsWith("≈")).length;
      setEtat(sugg.size ? `Tri assisté : ${nbD} quasi-doublon(s) et ${sugg.size - nbD} photo(s) peut-être floue(s) signalée(s). Rien n'est exclu tant que tu ne le demandes pas.` : "Tri assisté : aucune photo floue ni quasi-doublon détecté.");
    } finally { setTriEnCours(false); }
  };
  const exclureSuggestions = () => {
    const ids = new Set(suggestions.keys());
    majFichiers((prev) => prev.map((f) => (ids.has(f.id) ? { ...f, actif: false } : f)));
    setEtat(`${ids.size} photo(s) exclue(s) du rapport — elles restent dans la liste (barrées) : clic sur ✕ ou « Tout inclure » pour les reprendre.`);
    setSuggestions(null);
  };
  const vider = () => { fichiers.forEach((f) => URL.revokeObjectURL(f.url)); setFichiers([]); setSelection([]); };

  // Sections
  const ajouterSection = (titre = "") => {
    const s = { id: `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, titre: titre || "Nouvelle section" };
    setSections((p) => [...p, s]); setModifie(true);
    if (selection.length) { const secs = [...sections, s]; setFichiers((prev) => regrouper(prev.map((f) => (selection.includes(f.id) ? { ...f, sectionId: s.id } : f)), secs)); }
  };
  const renommerSection = (id, titre) => { setSections((p) => p.map((s) => (s.id === id ? { ...s, titre } : s))); setModifie(true); };
  const deplacerSection = (id, d) => {
    const i = sections.findIndex((s) => s.id === id), j = i + d;
    if (j < 0 || j >= sections.length) return;
    const secs = sections.slice(); [secs[i], secs[j]] = [secs[j], secs[i]];
    setSections(secs); setFichiers((prev) => regrouper(prev, secs)); setModifie(true);
  };
  const supprimerSection = (id) => {
    const secs = sections.filter((s) => s.id !== id);
    setSections(secs); setFichiers((prev) => regrouper(prev.map((f) => (f.sectionId === id ? { ...f, sectionId: "" } : f)), secs)); setModifie(true);
  };

  const retenues = fichiers.filter((f) => f.actif);
  const geolocalisees = retenues.filter((f) => f.exif?.lat != null);
  const exifEnCours = fichiers.some((f) => !f.exif);
  // Orthophoto du plan de repérage, chargée dès que les positions sont connues (affichée dans la vue Pages)
  const [fondPlan, setFondPlan] = useState(null);
  const [essaiFond, setEssaiFond] = useState(0);
  const rechargerFond = () => setEssaiFond((n) => n + 1);
  // Un fond par plan (plan global, ou un par section) : fondPlan = { [clé du plan]: { cle, bbox, image, erreur, ancien } }
  const groupesFond = options.plan && vue === "pages" && !exifEnCours ? groupesPlan_(geolocalisees, sections, options) : [];
  const cleGeoloc = groupesFond.map((g) => `${g.cle}:` + g.photos.map((f) => `${f.exif.lat},${f.exif.lon}`).join(";") + `|${g.vue.zoom || 1},${g.vue.dx || 0},${g.vue.dy || 0}`).join("/");
  useEffect(() => {
    if (!cleGeoloc) return undefined;
    let annule = false;
    const t = setTimeout(() => {
      groupesFond.forEach((g) => {
        const c = cadragePlan_(g.photos.map((f) => ({ lat: f.exif.lat, lon: f.exif.lon })), g.vue);
        const cle = c.bbox.join(",");
        const maj = (fn) => setFondPlan((tout) => ({ ...(tout || {}), [g.cle]: fn(tout?.[g.cle]) }));
        // l'image précédente reste affichée (recalée) pendant le chargement de la nouvelle
        maj((p) => (p ? { ...p, enCours: p.cle !== cle } : null));
        fondPlanIgn_(c.bbox).then((image) => { if (!annule) maj(() => ({ cle, bbox: c.bbox, image, erreur: "" })); })
          .catch((e) => { if (!annule) maj((p) => ({ cle, bbox: c.bbox, image: null, erreur: e.message, ancien: p?.image ? p : p?.ancien })); });
      });
    }, 450);
    return () => { annule = true; clearTimeout(t); };
  }, [cleGeoloc, essaiFond]); // eslint-disable-line react-hooks/exhaustive-deps


  // Sauvegarde du rapport dans la mission (les photos restent sur l'ordinateur / le Drive)
  // Photos du dernier enregistrement : celles qui ne sont pas (encore) rechargées sont conservées telles quelles,
  // pour qu'un enregistrement (automatique ou non) ne perde jamais leurs légendes, annotations…
  const photosSauvees = useRef(sauve?.photos || []);
  const serialiser = () => {
    const charges = new Set(fichiers.map((f) => f.cle));
    const absentes = fichiers.length ? photosSauvees.current.filter((p) => !charges.has(p.cle)) : photosSauvees.current;
    const d = serialiserCharges_();
    d.photos = [...d.photos, ...absentes.map((p, i) => ({ ...p, ordre: d.photos.length + i }))];
    return d;
  };
  const serialiserCharges_ = () => ({
    version: 3, majLe: new Date().toISOString(), options, sections, desordres, reperages, plansImages: sauve?.plansImages || [],
    photos: fichiers.map((f, i) => ({ cle: f.cle, nom: f.file.name, ordre: i, actif: f.actif, legende: f.legende, sectionId: f.sectionId, gravite: f.gravite, formes: f.formes, format: f.format || "vignette", desordres: f.desordres || [], recadrage: f.recadrage || null,
      ...(f.stockId ? { stockId: f.stockId, geo: f.geo, cap: f.cap, date: f.dateTerrain } : {}) })),
  });
  const sauveDepuisOuverture = useRef(false);
  const [autoEtat, setAutoEtat] = useState(""); // état de l'enregistrement automatique
  const enCoursSauve = useRef(false);
  const enregistrer = async (silencieux = false, auto = false) => {
    while (enCoursSauve.current) await new Promise((ok) => setTimeout(ok, 100)); // un enregistrement à la fois
    enCoursSauve.current = true;
    if (auto) setAutoEtat("Enregistrement…");
    const version = versionModif.current;
    try {
      const data = serialiser();
      const champs = {};
      const row = await api.saveRapportPhotos({ ...meta, ...champs, titre: options.titre, data });
      setMeta((p) => ({ ...p, id: row.id }));
      photosSauvees.current = data.photos;
      setDerniereSauvegarde(data.majLe);
      // modifications faites pendant l'envoi : elles seront enregistrées au tour suivant
      if (versionModif.current === version) setModifie(false);
      setAutoEtat(`Enregistré à ${new Date(data.majLe).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}`);
      if (auto) sauveDepuisOuverture.current = true; else onSaved && onSaved(row);
      if (!silencieux) setEtat(`Rapport enregistré (${data.photos.length} photos, légendes, sections, désordres et annotations).`);
      return true;
    } catch (e) {
      setAutoEtat("⚠ Non enregistré : " + (e.message || e));
      if (!silencieux) alert("Enregistrement impossible : " + e.message);
      return false;
    } finally { enCoursSauve.current = false; }
  };
  // ── Annuler / rétablir (Cmd+Z / Cmd+Maj+Z) : instantanés du rapport, regroupés par pause de 0,6 s ──
  const histo = useRef({ pile: [], i: -1 });
  const restaure = useRef(false);
  const [histoEtat, setHistoEtat] = useState({ annuler: false, retablir: false });
  const majHistoEtat = () => setHistoEtat({ annuler: histo.current.i > 0, retablir: histo.current.i < histo.current.pile.length - 1 });
  useEffect(() => {
    if (restaure.current) { restaure.current = false; return undefined; }
    const t = setTimeout(() => {
      const h = histo.current, snap = { fichiers, sections, options, desordres, reperages };
      const der = h.pile[h.i];
      if (der && der.fichiers === fichiers && der.sections === sections && der.options === options && der.desordres === desordres && der.reperages === reperages) return;
      // l'historique commence quand les photos sont chargées (on n'annule pas leur chargement)
      if (!der || (!der.fichiers.length && fichiers.length)) { h.pile = [snap]; h.i = 0; majHistoEtat(); return; }
      h.pile = [...h.pile.slice(0, h.i + 1), snap].slice(-100);
      h.i = h.pile.length - 1;
      majHistoEtat();
    }, 600);
    return () => clearTimeout(t);
  }, [fichiers, sections, options, desordres, reperages]); // eslint-disable-line react-hooks/exhaustive-deps
  const allerHisto = (d) => {
    const h = histo.current, der = h.pile[h.i];
    // modification encore en attente d'enregistrement dans l'historique : on la prend en compte d'abord
    if (der && (der.fichiers !== fichiers || der.sections !== sections || der.options !== options || der.desordres !== desordres || der.reperages !== reperages)) {
      h.pile = [...h.pile.slice(0, h.i + 1), { fichiers, sections, options, desordres, reperages }].slice(-100);
      h.i = h.pile.length - 1;
    }
    const j = h.i + d;
    if (j < 0 || j >= h.pile.length) return;
    h.i = j;
    const v = h.pile[j];
    restaure.current = true;
    setFichiers(v.fichiers); setSections(v.sections); setOptions(v.options); setDesordres(v.desordres); setReperages(v.reperages);
    setModifie(true); majHistoEtat();
  };
  // Enregistrement automatique : 2,5 s après la dernière modification
  const versionModif = useRef(0);
  useEffect(() => { if (modifie) versionModif.current += 1; }, [modifie, fichiers, sections, options, desordres, reperages, meta]);
  useEffect(() => {
    if (!modifie || enCours) return undefined;
    if (!fichiers.length && !meta.id) return undefined; // rien à enregistrer encore
    if (fichiers.some((f) => f.conversion === "attente")) return undefined;
    const t = setTimeout(() => { enregistrer(true, true); }, 2500);
    return () => clearTimeout(t);
  }, [modifie, enCours, fichiers, sections, options, desordres, reperages, meta]); // eslint-disable-line react-hooks/exhaustive-deps
  // ── Dossiers de l'ordinateur liés au rapport (dossier principal et un dossier par section) ──
  const pickerDispo = typeof window !== "undefined" && typeof window.showDirectoryPicker === "function";
  const [liens, setLiens] = useState({ racine: null, sections: {} });
  const [liensCharges, setLiensCharges] = useState(false);
  const inputDossierRef = useRef(null);
  const handlesLiens = (l = liens) => [
    ...(l.racine ? [{ h: l.racine, sectionId: "" }] : []),
    ...Object.entries(l.sections || {}).filter(([id]) => sections.some((x) => x.id === id)).map(([id, h]) => ({ h, sectionId: id })),
  ];
  const lirePhotosLiens = async (liste) => {
    const items = [];
    for (const { h, sectionId } of liste) (await lireDossierPhotos_(h)).forEach((x) => items.push({ ...x, sectionId }));
    return items;
  };
  // À l'ouverture d'un rapport enregistré : dossiers liés retrouvés ; rechargés d'office si le navigateur a gardé l'autorisation
  useEffect(() => {
    if (!meta.id || !pickerDispo) return;
    let annule = false;
    (async () => {
      const l = await lireLiensDossiers_(meta.id);
      if (annule || !l || (!l.racine && !Object.keys(l.sections || {}).length)) return;
      setLiens({ racine: l.racine || null, sections: l.sections || {} });
      const tous = handlesLiens(l);
      const ok = [];
      for (const x of tous) if (await autorisationDossier_(x.h, false)) ok.push(x);
      if (annule || ok.length < tous.length || !ok.length) return;
      setEtat("Lecture des dossiers liés…");
      const items = await lirePhotosLiens(ok);
      if (annule) return;
      setLiensCharges(true); ajouter(items); setEtat(`${items.length} photo(s) rechargée(s) depuis les dossiers liés.`);
    })().catch((e) => console.warn("dossiers liés", e));
    return () => { annule = true; };
  }, [meta.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // Les liens sont mémorisés dès que le rapport a un identifiant (premier enregistrement)
  useEffect(() => { if (meta.id && (liens.racine || Object.keys(liens.sections).length)) ecrireLiensDossiers_(meta.id, liens); }, [meta.id, liens]);
  const rechargerLiens = async () => {
    try {
      const tous = handlesLiens();
      const ok = [];
      for (const x of tous) if (await autorisationDossier_(x.h, true)) ok.push(x);
      if (!ok.length) { setEtat("Accès aux dossiers refusé par le navigateur."); return; }
      setEtat("Lecture des dossiers liés…");
      const items = await lirePhotosLiens(ok);
      setLiensCharges(true); ajouter(items);
      setEtat(`${items.length} photo(s) lue(s) depuis ${ok.length} dossier(s) lié(s)${ok.length < tous.length ? ` (${tous.length - ok.length} refusé(s))` : ""}.`);
    } catch (e) { setEtat("Lecture des dossiers impossible : " + (e?.message || e)); }
  };
  // Choix d'un dossier : principal (ses sous-dossiers deviennent des sections) ou celui d'une section
  const choisirDossier = async (sectionId = "") => {
    if (!pickerDispo) { if (!sectionId) inputDossierRef.current?.click(); return; }
    let h;
    try { h = await window.showDirectoryPicker({ id: sectionId ? "tripode-section" : "tripode-photos", mode: "read" }); } catch { return; } // annulé
    try {
      setEtat(`Lecture de « ${h.name} »…`);
      const items = (await lireDossierPhotos_(h)).map((x) => ({ ...x, sectionId }));
      setLiens((p) => (sectionId ? { ...p, sections: { ...p.sections, [sectionId]: h } } : { ...p, racine: h }));
      setLiensCharges(true); setModifie(true);
      ajouter(items);
      setEtat(`${items.length} photo(s) lue(s) dans « ${h.name} ». Dossier lié au rapport${meta.id ? "" : " (mémorisé au premier enregistrement)"}.`);
    } catch (e) { setEtat("Lecture du dossier impossible : " + (e?.message || e)); }
  };
  const delierSection = (id) => setLiens((p) => { const sec = { ...p.sections }; delete sec[id]; return { ...p, sections: sec }; });

  const fermer = async () => {
    // enregistrement automatique : les dernières modifications sont enregistrées à la fermeture, sans question
    if (modifie && (fichiers.length || meta.id)) {
      const ok = await enregistrer(true, true);
      if (!ok && !window.confirm("L'enregistrement a échoué. Fermer quand même (les dernières modifications seront perdues) ?")) return;
    }
    if (sauveDepuisOuverture.current) onSaved && onSaved();
    onClose();
  };

  // Construit le PDF des photos retenues, dans l'ordre affiché
  const construirePdf = async (apercu) => {
    if (fichiers.some((f) => f.conversion === "attente")) throw new Error("Conversion des photos HEIC en cours : patiente quelques secondes.");
    setEtat("Chargement du module PDF…");
    const tripode = true;
    await Promise.all([chargerPdf(), tripode ? chargerTripode() : null]);
    const photos = [];
    for (let i = 0; i < retenues.length; i += 1) {
      const f = retenues[i];
      setEtat(`Préparation des photos ${i + 1} / ${retenues.length}…`);
      try {
        const p = await preparerPhotoRapport_(f.affichage || f.file, apercu ? 900 : Number(options.qualite), resoudreDesordresFormes_(f.formes, desordres, codesDeso), f.recadrage);
        photos.push({ ...p, id: f.id, cle: f.cle, num: photos.length + 1, date: datePhoto(f), legende: (f.legende || "").trim(), gravite: f.gravite, sectionId: f.sectionId, exif: f.exif, format: f.format || "vignette", desordres: f.desordres || [] });
      } catch (e) { console.warn(e); }
    }
    if (!photos.length) throw new Error("Aucune photo lisible (format HEIC non pris en charge par ce navigateur ?)");
    const plans = {};
    const pts = photos.filter((p) => p.exif?.lat != null);
    if (options.plan && pts.length) {
      const desoMap = new Map(desordres.map((d) => [d.id, d]));
      const parId = new Map(fichiers.map((f) => [f.id, f]));
      const ids = new Set(sections.map((s) => s.id));
      for (const g of groupesPlan_(pts, sections, options)) {
        setEtat(`Plan de repérage${g.cle === "__global" ? "" : ` — ${sections.find((s) => s.id === g.cle)?.titre || "autres photos"}`} (orthophoto IGN)…`);
        const plan = await preparerPlanPhotos_(g.photos.map((p) => pointPlan_({ cle: parId.get(p.id)?.cle, exif: p.exif }, options, { num: p.num, gravite: graviteEffective_(p, desoMap) })), g.vue);
        if (!plan.image && plan.erreur) setEtat(`Orthophoto IGN indisponible (${plan.erreur}) — plan sans fond.`);
        const duPlan = g.cle === "__global" ? () => true : (p) => (ids.has(p.sectionId) ? p.sectionId : "") === g.cle;
        plans[g.cle] = { ...plan, sansGps: photos.filter((p) => p.exif?.lat == null && duPlan(p)).map((p) => p.num) };
      }
    }
    // Photo de couverture et photos de repérage (pleine qualité, sans annotations pour le repérage)
    let couverture = null;
    const fCouv = options.couverture ? fichiers.find((f) => f.cle === options.couverture) : null;
    if (fCouv) { setEtat("Photo de couverture…"); try { couverture = await preparerPhotoRapport_(fCouv.affichage || fCouv.file, apercu ? 1200 : 2200, resoudreDesordresFormes_(fCouv.formes, desordres, codesDeso), fCouv.recadrage); } catch (e) { console.warn(e); } }
    const reps = [];
    for (const r of reperages) {
      const f = fichiers.find((x) => x.cle === r.photoCle);
      const src = f ? (f.affichage || f.file) : imagesPlans[r.photoCle]?.file;
      if (!src) continue;
      setEtat(r.type === "localisation" ? "Plan de localisation…" : "Repérage des désordres…");
      try { const im = await preparerPhotoRapport_(src, apercu ? 1200 : 2000); reps.push({ ...r, dataUrl: im.dataUrl, ratio: im.h / im.w }); } catch (e) { console.warn(e); }
    }
    setEtat("Mise en page du PDF…");
    const infos = infosRapport();
    const pdf = buildRapportPhotosPdf({ mission, photos, options, infos, sections, plans, desordres, reperages: reps, couverture });
    pdf.setProperties({ title: nomPdfRapport.replace(/\.pdf$/, ""), subject: `Rapport photographique — affaire ${mission.code || ""}`, author: charteRapport_(options).auteur, creator: "Tripode" });
    // Numéro de chaque photo dans le rapport (sert à nommer les fichiers exportés)
    const numeros = new Map(photos.map((p) => [p.id, p.num]));
    return { pdf, nb: photos.length, ignorees: retenues.length - photos.length, planSansFond: Object.values(plans).some((x) => !x.image), numeros };
  };
  const infosRapport = () => {
    const tripode = clientTripode;
    return {
      adresse: capitalizeAddress_(`${mission.adresse ? mission.adresse.trim() + ", " : ""}${mission.codePostal || ""} ${mission.ville || ""}`.trim()) || mission.lieu || "",
      datesVol: mission.datePrevue ? fmtDate(mission.datePrevue) : "", telepilote: "", drone: "",
      logoClient: null,
    };
  };
  const nomBase = `${mission.code || "Rapport photos"}${mission.ville ? " - " + mission.ville : ""}`;
  const nettoyerNom = (n) => n.replace(/[\\/:*?"<>|]+/g, "-");
  const nomPdfRapport = nettoyerNom(`${nomBase} - Rapport photos.pdf`);
  // Fichier photo exporté : code mission + numéro de la photo dans le rapport + nom d'origine
  // Photo recadrée : copie du cadre en pleine définition (JPEG) ; sinon le fichier d'origine
  const fichierExport = async (f) => (f.recadrage ? decouperOriginal_(f.affichage || f.file, f.recadrage) : f.file);
  const nomPhotoExport = (f, num) => nettoyerNom(`${mission.code ? mission.code + " - " : ""}Photo ${String(num).padStart(3, "0")} - ${f.recadrage ? f.file.name.replace(/\.[^.]+$/, "") + " (recadrée).jpg" : f.file.name}`);
  const generer = async (apercu = false) => {
    if (!retenues.length) { alert(fichiers.length ? "Aucune photo sélectionnée." : "Ajoute d'abord les photos (dossier ou sélection)."); return; }
    setEnCours(true);
    try {
      const { pdf, nb, ignorees, planSansFond } = await construirePdf(apercu);
      const suffixe = `${ignorees ? `, ${ignorees} illisible(s) ignorée(s)` : ""}${planSansFond ? " — fond IGN indisponible, plan sans orthophoto" : ""}`;
      if (apercu) {
        if (apercuPdf) URL.revokeObjectURL(apercuPdf);
        setApercuPdf(URL.createObjectURL(pdf.output("blob")));
        setEtat(`Aperçu : ${nb} photo(s)${suffixe} (images allégées pour l'aperçu).`);
      } else {
        pdf.save(nomPdfRapport);
        const ok = modifie ? await enregistrer(true) : false;
        setEtat(`PDF généré : ${nb} photo(s)${suffixe}.${ok ? " Rapport enregistré dans la mission." : ""}`);
      }
    } catch (e) { setEtat(""); alert("Erreur : " + e.message); }
    finally { setEnCours(false); }
  };
  // Export des photos retenues (fichiers originaux, renumérotés dans l'ordre) + le PDF, dans un sous-dossier
  // créé sur l'ordinateur (Chrome / Edge) ; sinon téléchargement d'un ZIP avec la même arborescence.
  const exporterDossier = async () => {
    if (!retenues.length) { alert("Aucune photo sélectionnée."); return; }
    const nomDossier = `${nomBase} - Photos`.replace(/[\\/:*?"<>|]+/g, "-");
    let parent = null;
    if (window.showDirectoryPicker) {
      try { parent = await window.showDirectoryPicker({ id: "tripode-rapports-photos", mode: "readwrite" }); }
      catch (e) { if (e.name === "AbortError") return; parent = null; }
    }
    setEnCours(true);
    try {
      const { pdf, numeros } = await construirePdf(false);
      const pdfBlob = pdf.output("blob");
      const nomPdf = nomPdfRapport;
      const aExporter = retenues.filter((f) => numeros.has(f.id));
      const nomPhoto = (f) => nomPhotoExport(f, numeros.get(f.id));
      if (parent) {
        const dir = await parent.getDirectoryHandle(nomDossier, { create: true });
        const ecrire = async (nom, blob) => { const h = await dir.getFileHandle(nom, { create: true }); const w = await h.createWritable(); await w.write(blob); await w.close(); };
        for (let i = 0; i < aExporter.length; i += 1) { setEtat(`Copie des photos ${i + 1} / ${aExporter.length}…`); await ecrire(nomPhoto(aExporter[i]), await fichierExport(aExporter[i])); }
        await ecrire(nomPdf, pdfBlob);
        setEtat(`Dossier créé : « ${parent.name} / ${nomDossier} » — ${aExporter.length} photo(s) originales (pleine définition), numérotées comme dans le rapport, + le rapport PDF.`);
      } else {
        setEtat("Préparation du ZIP…");
        const JSZip = (await import("jszip")).default;
        const zip = new JSZip();
        const d = zip.folder(nomDossier);
        for (const f of aExporter) d.file(nomPhoto(f), await fichierExport(f));
        d.file(nomPdf, pdfBlob);
        const blob = await zip.generateAsync({ type: "blob" }, (m) => setEtat(`Préparation du ZIP… ${Math.round(m.percent)} %`));
        const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `${nomDossier}.zip`; a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 60000);
        setEtat(`ZIP téléchargé : ${nomDossier}.zip (ce navigateur ne permet pas d'écrire directement dans un dossier).`);
      }
      if (modifie) await enregistrer(true);
    } catch (e) { setEtat(""); alert("Erreur : " + e.message); }
    finally { setEnCours(false); }
  };

  // Groupes affichés (mêmes groupes que dans le PDF)
  const groupesUi = [...sections.map((s) => ({ id: s.id, titre: s.titre, items: fichiers.filter((f) => f.sectionId === s.id) })),
    { id: "", titre: sections.length ? "Sans section (en fin de rapport)" : "", items: fichiers.filter((f) => !f.sectionId || !sections.some((s) => s.id === f.sectionId)) }];
  const selFichiers = fichiers.filter((f) => selection.includes(f.id));
  const unique = selFichiers.length === 1 ? selFichiers[0] : null;
  const naviguer = (d) => { if (!unique) return; const i = fichiers.indexOf(unique), j = i + d; if (fichiers[j]) setSelection([fichiers[j].id]); };
  const valeurCommune = (k) => { const v = [...new Set(selFichiers.map((f) => f[k] || ""))]; return v.length === 1 ? v[0] : "__mixte"; };
  const sectionSel = valeurCommune("sectionId"), graviteSel = valeurCommune("gravite");
  const formatSel = [...new Set(selFichiers.map((f) => f.format || "vignette"))].length === 1 ? (selFichiers[0]?.format || "vignette") : "__mixte";
  // Désordres : codes D1, D2… dans l'ordre de première apparition dans le rapport
  const { codes: codesDeso, ordre: ordreDeso } = codesDesordres_(desordres, retenues.map((f, i) => ({ num: i + 1, desordres: f.desordres || [] })));
  const desordresTries = ordreDeso.map((id) => desordres.find((d) => d.id === id)).filter(Boolean);
  const nbPhotosDeso = (id) => fichiers.filter((f) => f.actif && (f.desordres || []).includes(id)).length;
  const majDesordre = (id, champs) => { setDesordres((l) => l.map((d) => (d.id === id ? { ...d, ...champs } : d))); setModifie(true); };
  function creerDesordre(titre, surSelection = true) {
    const d = { id: `d${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, titre: titre || "", gravite: (surSelection && selFichiers.length === 1 && selFichiers[0].gravite) || "" };
    setDesordres((l) => [...l, d]); setModifie(true); setDesoOuvert(true);
    if (surSelection && selection.length) majFichiers((prev) => prev.map((f) => (selection.includes(f.id) ? { ...f, desordres: [...(f.desordres || []), d.id] } : f)));
    return d.id;
  }
  const supprimerDesordre = (id) => {
    if (!window.confirm("Supprimer ce désordre ? Les photos restent dans le rapport.")) return;
    setDesordres((l) => l.filter((d) => d.id !== id));
    majFichiers((prev) => prev.map((f) => ((f.desordres || []).includes(id) ? { ...f, desordres: f.desordres.filter((x) => x !== id) } : f)));
    setReperages((l) => l.map((r) => ({ ...r, points: (r.points || []).filter((p) => p.desordreId !== id) })));
  };
  const basculerDesordreSel = (id) => {
    const tous = selFichiers.every((f) => (f.desordres || []).includes(id));
    majFichiers((prev) => prev.map((f) => (!selection.includes(f.id) ? f : { ...f, desordres: tous ? (f.desordres || []).filter((x) => x !== id) : [...new Set([...(f.desordres || []), id])] })));
  };
  function ouvrirReperage(id, photo) {
    if (id) { const r = reperages.find((x) => x.id === id); if (r) setRepEdite(r); return; }
    const f = photo || selFichiers[0] || retenues[0] || fichiers[0];
    if (!f) return;
    const existant = reperages.find((r) => r.photoCle === f.cle);
    setRepEdite(existant || { photoCle: f.cle, sectionId: sections.some((x) => x.id === f.sectionId) ? f.sectionId : "", titre: "", points: [] });
  }

  const vignette = (f) => {
    const n = f.actif ? retenues.indexOf(f) + 1 : null;
    const g = graviteInfo_(f.gravite);
    return (
      <div key={f.id} role="button" tabIndex={0}
        className={"rapport-vignette" + (f.actif ? "" : " rapport-off") + (selection.includes(f.id) ? " rapport-sel" : "") + (glisse === f.id ? " rapport-glisse" : "") + (survol === f.id && glisse !== f.id ? " rapport-cible" : "")}
        onClick={(e) => cliquer(e, f.id)}
        onDoubleClick={() => ouvrirPhoto(f.id)}
        draggable
        onDragStart={(e) => { setGlisse(f.id); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", f.id); }}
        onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); if (survol !== f.id) setSurvol(f.id); }}
        onDrop={(e) => { e.preventDefault(); e.stopPropagation(); if (glisse) deplacer(glisse, f.id); else ajouter(e.dataTransfer.files); setGlisse(null); setSurvol(null); }}
        onDragEnd={() => { setGlisse(null); setSurvol(null); }}
        title={`${cheminPhoto(f)}\nclic : sélectionner · double-clic : ouvrir (légende, annotations, recadrage…) · Cmd/Maj + clic : plusieurs · glisser : déplacer`}>
        {minis[f.id] && f.recadrage ? <PhotoAnnotee url={minis[f.id]} recadrage={f.recadrage} maxPx={360} style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
          : minis[f.id] ? <img src={minis[f.id]} alt="" loading="lazy" decoding="async" draggable={false} />
          : <span className="rapport-conv">{f.conversion === "erreur" ? "HEIC illisible" : f.url ? <Loader2 size={14} className="spin" /> : <><Loader2 size={14} className="spin" /> Conversion HEIC…</>}</span>}
        <button type="button" className="rapport-coche" onClick={(e) => { e.stopPropagation(); basculer(f.id); }} title={f.actif ? "Retirer du rapport" : "Inclure dans le rapport"}>{f.actif ? n : "✕"}</button>
        <span className="rapport-badges">
          {g && <span className="rapport-grav" style={{ background: g.css }} title={`Gravité : ${g.label}`} />}
          {f.formes?.length > 0 && <span className="rapport-badge" title={`${f.formes.length} annotation(s)`}>✎</span>}
          {f.recadrage && <span className="rapport-badge" title="Photo recadrée">✂</span>}
          {f.exif?.lat != null && <span className="rapport-badge" title="Position GPS disponible">⌖</span>}
          {(f.desordres || []).length > 0 && <span className="rapport-badge" title="Désordres">{(f.desordres || []).map((id) => codesDeso.get(id)).filter(Boolean).join(" ")}</span>}
          {f.format && f.format !== "vignette" && <span className="rapport-badge" title={f.format === "grande" ? "Grande photo" : "Pleine page"}>{f.format === "grande" ? "⬒" : "⬛"}</span>}
          {options.couverture === f.cle && <span className="rapport-badge" title="Photo de couverture">★</span>}
          {f.actif && suggestions?.has(f.id) && <span className="rapport-badge rapport-sugg" title={suggestions.get(f.id).startsWith("≈") ? `Quasi identique à la photo ${suggestions.get(f.id).slice(5)}, plus nette` : "Nettement moins nette que les autres photos de la série"}>{suggestions.get(f.id)}</span>}
        </span>
        <span className={"rapport-nom" + (f.legende ? " rapport-leg" : "")}>{f.legende || f.file.name}</span>
      </div>
    );
  };

  // Page de modification : ←/→ pour naviguer, Échap pour revenir à la mise en page
  useEffect(() => {
    if (!editeur) return undefined;
    const touche = (e) => {
      if (annoter || recadrer || repEdite) return;
      if (e.key === "Escape" && annotSelRef.current) return; // Échap désélectionne d'abord l'annotation
      if (e.key === "Escape" && modeRecad) { e.preventDefault(); e.stopPropagation(); setModeRecad(false); return; }
      // curseur sur la photo : les flèches changent de photo même si un champ a le focus
      const champ = !survolPhoto.current && (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA" || e.target.tagName === "SELECT");
      if (!champ && (e.key === "ArrowLeft" || e.key === "ArrowRight")) { e.preventDefault(); if (survolPhoto.current) document.activeElement?.blur?.(); }
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setEditeur(false); setSelection([]); }
      else if (!champ && e.key === "ArrowLeft") naviguer(-1);
      else if (!champ && e.key === "ArrowRight") naviguer(1);
    };
    window.addEventListener("keydown", touche, true);
    return () => window.removeEventListener("keydown", touche, true);
  });
  const ouvertEditeur = editeur && unique;
  // Cmd+Z / Cmd+Maj+Z (ou Cmd+Y) dans la mise en page ; dans un champ de texte, l'annulation reste celle du texte
  useEffect(() => {
    if (editeur) return undefined;
    const touche = (e) => {
      if (!(e.metaKey || e.ctrlKey) || annoter || recadrer || repEdite) return;
      if (/INPUT|TEXTAREA|SELECT/.test(e.target.tagName) || e.target.isContentEditable) return;
      const k = e.key.toLowerCase();
      if (k === "z" && !e.shiftKey) { e.preventDefault(); allerHisto(-1); }
      else if ((k === "z" && e.shiftKey) || k === "y") { e.preventDefault(); allerHisto(1); }
    };
    window.addEventListener("keydown", touche);
    return () => window.removeEventListener("keydown", touche);
  });
  // Échap : quitte la sélection (hors page de la photo)
  useEffect(() => {
    if (editeur || !selection.length) return undefined;
    const touche = (e) => {
      if (annoter || recadrer || repEdite) return;
      if (e.key === "Escape") {
        e.preventDefault(); e.stopPropagation();
        setSelection([]);
        if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) document.activeElement.blur();
        return;
      }
      // Suppr / ⌫ : sortir les photos sélectionnées du rapport (elles restent dans « Photos exclues »)
      if ((e.key === "Delete" || e.key === "Backspace") && !/INPUT|TEXTAREA|SELECT/.test(e.target.tagName) && !e.target.isContentEditable) {
        const ids = new Set(selection);
        const n = fichiers.filter((f) => ids.has(f.id) && f.actif).length;
        e.preventDefault(); e.stopPropagation();
        if (!n) return;
        majFichiers((prev) => prev.map((f) => (ids.has(f.id) ? { ...f, actif: false } : f)));
        setSelection([]);
      }
    };
    window.addEventListener("keydown", touche, true);
    return () => window.removeEventListener("keydown", touche, true);
  });
  const annotSelRef = useRef(false);
  const survolPhoto = useRef(false);
  const [modeRecad, setModeRecad] = useState(false); // recadrage sur place dans la page photo
  useEffect(() => { setModeRecad(false); }, [unique?.id, editeur]);

  // Réglages d'une ou plusieurs photos (page de modification, ou sélection multiple dans le panneau)
  const champsFiche = ({ sansFormat = false } = {}) => <>
    <Field label="Section">
      <select value={sectionSel} onChange={(e) => modifierSel({ sectionId: e.target.value })}>
        {sectionSel === "__mixte" && <option value="__mixte">(plusieurs)</option>}
        <option value="">— Sans section —</option>
        {sections.map((s) => <option key={s.id} value={s.id}>{s.titre}</option>)}
      </select>
    </Field>
    <Field label="Gravité de l'observation">
      <div className="rapport-gravites">
        <button type="button" className={graviteSel === "" ? "actif" : ""} onClick={() => modifierSel({ gravite: "" })}>Aucune</button>
        {GRAVITES_PHOTO.map((g) => <button type="button" key={g.id} className={graviteSel === g.id ? "actif" : ""} style={graviteSel === g.id ? { background: g.css, borderColor: g.css, color: "#fff" } : { color: g.css, borderColor: g.css }} onClick={() => modifierSel({ gravite: g.id })}>{g.label}</button>)}
      </div>
    </Field>
    {!sansFormat && <Field label="Format dans le rapport">
      <div className="rapport-gravites">
        {[["vignette", "Vignette"], ["grande", "Grande"], ["pleine", "Pleine page"]].map(([id, lib]) => <button type="button" key={id} className={formatSel === id ? "actif" : ""} onClick={() => modifierSel({ format: id })}>{lib}</button>)}
      </div>
    </Field>}
    <Field label="Désordres visibles">
      <div className="fiche-desos">
        {desordresTries.map((d) => { const n = selFichiers.filter((f) => (f.desordres || []).includes(d.id)).length; const g = graviteInfo_(d.gravite); return (
          <button type="button" key={d.id} className={"deso-chip" + (n === selFichiers.length ? " actif" : n ? " partiel" : "")} style={{ borderColor: g ? g.css : "#bbb" }} onClick={() => basculerDesordreSel(d.id)} title={d.titre}>
            <b style={{ background: g ? g.css : "#143c6e" }}>{codesDeso.get(d.id)}</b>{(d.titre || "Sans titre").slice(0, 28)}
          </button>
        ); })}
        <button type="button" className="btn-ghost btn-small" onClick={() => creerDesordre(unique?.legende || "")}><Plus size={12} /> Nouveau</button>
      </div>
      {/* Intitulés des désordres de la photo : corrigeables ici */}
      {desordresTries.filter((d) => selFichiers.some((f) => (f.desordres || []).includes(d.id))).map((d) => { const g = graviteInfo_(d.gravite); return (
        <div key={d.id} className="fiche-deso-edit">
          <b style={{ background: g ? g.css : "#143c6e" }}>{codesDeso.get(d.id)}</b>
          <input value={d.titre} onChange={(e) => majDesordre(d.id, { titre: e.target.value })} placeholder="Intitulé du désordre" list="deso-sugg-fiche" />
          <select value={d.gravite || ""} onChange={(e) => majDesordre(d.id, { gravite: e.target.value })} title="Gravité du désordre">
            <option value="">—</option>{GRAVITES_PHOTO.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
          </select>
        </div>
      ); })}
      <datalist id="deso-sugg-fiche">{DESORDRES_COURANTS.map((t) => <option key={t} value={t} />)}</datalist>
    </Field>
    <div className="rpe-boutons">
      {unique && !ouvertEditeur && <button type="button" className="btn-ghost btn-small" onClick={() => setAnnoter(unique.id)}><Pencil size={13} /> Annoter{unique.formes?.length ? ` (${unique.formes.length})` : ""}</button>}
      {unique && unique.url && !(ouvertEditeur && modeRecad) && <button type="button" className="btn-ghost btn-small" onClick={() => (ouvertEditeur ? setModeRecad(true) : setRecadrer({ id: unique.id }))} title="Recadrer cette photo dans le rapport (l'original n'est pas modifié)">✂ Recadrer{unique.recadrage ? " ✓" : ""}</button>}
      {unique && <button type="button" className={"btn-small " + (options.couverture === unique.cle ? "btn-primary" : "btn-ghost")} onClick={() => setO("couverture", options.couverture === unique.cle ? "" : unique.cle)}>{options.couverture === unique.cle ? "✓ Photo de couverture" : "Photo de couverture"}</button>}
      {unique && <button type="button" className="btn-ghost btn-small" onClick={() => ouvrirReperage(null, unique)}>📍 Repérer les désordres sur cette photo</button>}
      <button type="button" className="btn-ghost btn-small" onClick={() => modifierSel({ actif: !(unique ? unique.actif : selFichiers.every((f) => f.actif)) })}>
        {(unique ? unique.actif : selFichiers.every((f) => f.actif)) ? "Exclure du rapport" : "Inclure dans le rapport"}
      </button>
    </div>
  </>;

  const ONGLETS = [["photos", "Photos"], ["rapport", "Rapport"], ["sections", `Sections${sections.length ? ` (${sections.length})` : ""}`], ["desordres", `Désordres${desordres.length ? ` (${desordres.length})` : ""}`]];

  return (
    <Modal title={`Rapport photos — ${mission.code ? `${mission.code} · ` : ""}${options.titre || "sans titre"}`} onClose={fermer} full>
      <div className="rpe">
        {/* ── Mise en page (toute la hauteur) ── */}
        <div className="rpe-centre rapport-depot" onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => { e.preventDefault(); if (glisse) { deplacer(glisse, null); setGlisse(null); setSurvol(null); } else ajouter(e.dataTransfer.files); }}>
          {fichiers.length === 0 ? (
            <div className="rpe-vide">
              <p>Glisse les photos ici, ou choisis un dossier : toutes les images qu'il contient seront reprises, triées par nom. Les sous-dossiers deviennent des sections.</p>
              <div style={{ display: "flex", gap: 8, justifyContent: "center", flexWrap: "wrap" }}>
                <button type="button" className="btn-primary" onClick={() => choisirDossier("")}><Folder size={15} /> Choisir un dossier</button>
                <label className="btn-ghost" style={{ cursor: "pointer" }}><Plus size={15} /> Ajouter des photos<input type="file" accept="image/*" multiple hidden onChange={(e) => { ajouter(e.target.files); e.target.value = ""; }} /></label>
              </div>
            </div>
          ) : vue === "pages" ? (
            <VuePagesRapport fichiers={fichiers} minis={minis} imagesPlans={imagesPlans} majDesordre={majDesordre} sections={sections} options={options} setO={setO} mission={mission} infos={infosRapport()}
              logoClient={clientTripode ? TRIPODE_LOGO_BASE64 : ""} selection={selection} cliquer={cliquer} setAnnoter={ouvrirPhoto} majFichiers={majFichiers}
              basculer={basculer} renommerSection={renommerSection} deplacer={deplacer} glisse={glisse} setGlisse={setGlisse} survol={survol} setSurvol={setSurvol}
              ajouter={ajouter} datePhoto={datePhoto} geoloc={geolocalisees} fondPlan={fondPlan} rechargerFond={rechargerFond}
              desordres={desordres} reperages={reperages} ouvrirReperage={ouvrirReperage} pdfPret={pdfPret} />
          ) : <div className="rapport-groupes rpe-grille">{groupesUi.filter((g) => g.id || g.items.length || !sections.length).map((g) => (
            <div key={g.id || "_sans"} className="rapport-groupe"
              onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); }}
              onDrop={(e) => { e.preventDefault(); e.stopPropagation(); if (glisse) deplacer(glisse, null, g.id); else ajouter(e.dataTransfer.files); setGlisse(null); setSurvol(null); }}>
              {g.titre && <div className="rapport-groupe-titre">{g.titre} <span>{g.items.length}</span></div>}
              <div className={"rapport-grille" + (fichiers.length > 100 ? " rapport-grille-longue" : "")}>{g.items.map(vignette)}{!g.items.length && <span className="rapport-vide">Glisse des photos ici</span>}</div>
            </div>
          ))}</div>}
        </div>

        {/* ── Panneau latéral : tous les réglages ── */}
        <aside className="rpe-cote">
          <div className="rpe-cote-tete">
            <span className="rp-bascule">
              <button type="button" className={vue === "pages" ? "actif" : ""} onClick={() => setVue("pages")}>Pages</button>
              <button type="button" className={vue === "grille" ? "actif" : ""} onClick={() => setVue("grille")}>Grille</button>
            </span>
            <span className="rpe-histo">
              <button type="button" disabled={!histoEtat.annuler} onClick={() => allerHisto(-1)} title="Annuler (Cmd+Z)">↶</button>
              <button type="button" disabled={!histoEtat.retablir} onClick={() => allerHisto(1)} title="Rétablir (Cmd+Maj+Z)">↷</button>
            </span>
            <span className="rpe-compte"><ImageIcon size={13} /> {retenues.length} / {fichiers.length} photo(s)</span>
          </div>
          <div className="rpe-onglets">
            {ONGLETS.map(([id, lib]) => <button key={id} type="button" className={onglet === id ? "actif" : ""} onClick={() => setOnglet(id)}>{lib}</button>)}
          </div>
          <div className="rpe-cote-corps">
            {sauve?.terrain && !sauve?.termine && <p className="rapport-reprise" style={{ background: "#fff5e6", color: "#8a5a00" }}><AlertTriangle size={13} /> Rapport en cours sur le terrain (téléphone) : il sera mis à jour par le téléphone tant que la visite n'est pas terminée ; vos modifications ici pourraient être remplacées.</p>}
            {chargeServeur && <p className="rapport-reprise">{chargeServeur.fait < chargeServeur.total ? <Loader2 size={13} className="spin" /> : <Check size={13} />} Photos du terrain chargées depuis le serveur : {chargeServeur.fait} / {chargeServeur.total}{chargeServeur.erreurs.length ? ` — échecs : ${chargeServeur.erreurs.join(", ")}` : ""}</p>}
            {sauve && !fichiers.length && !photosServeur.length && (
              <p className="rapport-reprise"><Save size={13} /> Rapport enregistré le {new Date(sauve.majLe).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })} : {sauve.photos?.length || 0} photo(s), {(sauve.photos || []).filter((p) => p.legende).length} légende(s), {(sauve.photos || []).filter((p) => p.gravite).length} observation(s), {sections.length} section(s). Choisis à nouveau le même dossier de photos : tout sera réappliqué.</p>
            )}
            {!liensCharges && handlesLiens().length > 0 && (
              <p className="rapport-reprise">
                <button type="button" className="btn-primary btn-small" onClick={rechargerLiens}><Folder size={13} /> Recharger les photos depuis {[liens.racine?.name, ...Object.entries(liens.sections).filter(([id]) => sections.some((x) => x.id === id)).map(([, h]) => h.name)].filter(Boolean).map((n) => `« ${n} »`).join(", ")}</button>
                {" "}Dossiers liés à ce rapport : le navigateur demande l'autorisation de les relire.
              </p>
            )}
            {suggestions?.size > 0 && (
              <div className="rapport-sugg-barre">
                <span>🔍 {suggestions.size} photo(s) signalée(s) (badge orange). Les photos légendées, annotées ou liées à un désordre ne sont jamais signalées.</span>
                <button type="button" className="btn-ghost btn-small" onClick={() => setSelection([...suggestions.keys()])}>Sélectionner pour vérifier</button>
                <button type="button" className="btn-ghost btn-small" onClick={exclureSuggestions}>Exclure ces {suggestions.size} photo(s)</button>
                <button type="button" className="btn-ghost btn-small" onClick={() => setSuggestions(null)}>Ignorer</button>
              </div>
            )}

            {unique && !ouvertEditeur && (
              <div className="rpe-bloc rpe-multi">
                <div className="rpe-bloc-titre"><span title={cheminPhoto(unique)}>{unique.actif ? `Photo ${retenues.indexOf(unique) + 1}` : "Photo exclue"} · <span style={{ fontWeight: 400 }}>{unique.file.name}</span></span><button type="button" className="rapport-lien" onClick={() => setSelection([])}>désélectionner</button></div>
                <Field label="Format dans le rapport">
                  <div className="rapport-gravites">
                    {[["vignette", "Vignette"], ["grande", "Grande"], ["pleine", "Pleine page"]].map(([id, lib]) => <button type="button" key={id} className={formatSel === id ? "actif" : ""} onClick={() => modifierSel({ format: id })}>{lib}</button>)}
                  </div>
                </Field>
                <div className="rpe-boutons">
                  <button type="button" className="btn-primary btn-small" onClick={() => ouvrirPhoto(unique.id)}>Ouvrir la photo (double-clic)</button>
                  <button type="button" className="btn-ghost btn-small" onClick={() => modifierSel({ actif: !unique.actif })}>{unique.actif ? "Exclure du rapport" : "Inclure dans le rapport"}</button>
                </div>
              </div>
            )}
            {selFichiers.length > 1 && (
              <div className="rpe-bloc rpe-multi">
                <div className="rpe-bloc-titre"><span>{selFichiers.length} photos sélectionnées</span><button type="button" className="rapport-lien" onClick={() => setSelection([])}>désélectionner</button></div>
                <p className="reg-check-hint" style={{ margin: "0 0 6px" }}>Les choix ci-dessous s'appliquent à toutes.</p>
                {champsFiche()}
              </div>
            )}

            {onglet === "photos" && <>
              <div className="rpe-bloc">
                <div className="rpe-bloc-titre"><span>Photos</span></div>
                <div className="rpe-boutons">
                  <button type="button" className="btn-ghost btn-small" onClick={() => choisirDossier("")}
                    title="Choisir le dossier des photos. Ses sous-dossiers deviennent des sections (ex. « Toiture », « Façade nord »)."><Folder size={13} /> {liens.racine ? `Dossier : ${liens.racine.name}` : "Choisir un dossier"}</button>
                  <label className="btn-ghost btn-small" style={{ cursor: "pointer" }}><Plus size={13} /> Ajouter des photos
                    <input type="file" accept="image/*" multiple hidden onChange={(e) => { ajouter(e.target.files); e.target.value = ""; }} />
                  </label>
                </div>
              </div>
              {fichiers.length > 0 && <>
                <div className="rpe-bloc">
                  <div className="rpe-bloc-titre"><span>Ordre et tri</span></div>
                  <div className="rpe-boutons">
                    <button className="btn-ghost btn-small" onClick={() => trier("nom")} title="Ordre alphabétique des fichiers (à l'intérieur de chaque section)">Trier par nom</button>
                    <button className="btn-ghost btn-small" onClick={() => trier("date")} title="Ordre de prise de vue (à l'intérieur de chaque section)">Trier par date</button>
                    <button className="btn-ghost btn-small" onClick={lancerTri} disabled={triEnCours} title="Signale les photos floues et les quasi-doublons (rafales). Ne retire rien : tu choisis ensuite.">{triEnCours ? <Loader2 size={13} className="spin" /> : "🔍"} Repérer flous et doublons</button>
                  </div>
                </div>
                <div className="rpe-bloc">
                  <div className="rpe-bloc-titre"><span>Sélection</span></div>
                  <div className="rpe-boutons">
                    <button className="btn-ghost btn-small" onClick={() => toutes(true)}>Tout inclure</button>
                    <button className="btn-ghost btn-small" onClick={() => toutes(false)}>Tout exclure</button>
                    <button className="btn-ghost btn-small" onClick={() => { setEditeur(false); setSelection(fichiers.map((f) => f.id)); }}>Tout sélectionner</button>
                    <button className="btn-ghost btn-small" onClick={vider}><Trash2 size={13} /> Vider</button>
                  </div>
                </div>
              </>}
            </>}

            {onglet === "rapport" && <>
              <div className="rpe-bloc">
                <div className="rpe-bloc-titre"><span>Affaire et site</span></div>
                <Field label="N° d'affaire"><input value={meta.affaire} onChange={(e) => setM_("affaire", e.target.value)} placeholder="Ex : 23190" /></Field>
                <>
                  <Field label="Client"><input value={meta.client} onChange={(e) => setM_("client", e.target.value)} placeholder="Ex : SDC 12 rue…" /></Field>
                  <Field label="Adresse du site"><input value={meta.adresse} onChange={(e) => setM_("adresse", e.target.value)} /></Field>
                  <div className="rpe-deux">
                    <Field label="CP"><input value={meta.codePostal} onChange={(e) => setM_("codePostal", e.target.value)} /></Field>
                    <Field label="Ville"><input value={meta.ville} onChange={(e) => setM_("ville", e.target.value)} /></Field>
                  </div>
                  <Field label="Date du relevé"><input type="date" value={meta.dateReleve} onChange={(e) => setM_("dateReleve", e.target.value)} /></Field>
                  <Field label="Type de rapport"><ChoixTypeRapport value={meta.typePrestation} onChange={choisirType} />
                    <button type="button" className="modeles-lien" onClick={() => setModelesOuverts(true)}>⚙ Modèles de texte…</button></Field>
                </>
              </div>
              <div className="rpe-bloc">
                <div className="rpe-bloc-titre"><span>Présentation</span></div>
                <Field label="Mise en page"><select value={options.charte || "tripode"} onChange={(e) => setO("charte", e.target.value)}>{CHARTES_RAPPORT_.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
                <Field label="Titre du rapport"><input value={options.titre} onChange={(e) => setO("titre", e.target.value)} /></Field>
                <Field label="Vignettes par page"><select value={options.parPage} onChange={(e) => setO("parPage", Number(e.target.value))}><option value={6}>6 (2 × 3, plus grandes)</option><option value={8}>8 (2 × 4)</option></select></Field>
                <Field label="Photos sans légende"><select value={options.legende} onChange={(e) => setO("legende", e.target.value)}><option value="numero">Numéro seul</option><option value="nom">Numéro + nom du fichier</option><option value="aucune">Rien</option></select></Field>
                <Field label="Qualité des images"><select value={options.qualite} onChange={(e) => setO("qualite", Number(e.target.value))}><option value={2400}>Haute définition (zoom à l'écran)</option><option value={1600}>Standard (impression)</option><option value={1000}>Légère (envoi par mail)</option></select></Field>
              </div>
              <div className="rpe-bloc">
                <div className="rpe-bloc-titre"><span>Contenu</span></div>
                <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  <label className="rapport-check"><input type="checkbox" checked={options.avecDate} onChange={(e) => setO("avecDate", e.target.checked)} /> Date et heure de prise de vue</label>
                  <label className="rapport-check"><input type="checkbox" checked={options.synthese !== false} onChange={(e) => setO("synthese", e.target.checked)} /> Page de synthèse (gravités, points urgents)</label>
                  {sections.length > 0 ? <>
                    <label className="rapport-check"><input type="checkbox" checked={options.tableauSections !== false} onChange={(e) => setO("tableauSections", e.target.checked)} /> Tableau des désordres à la fin de chaque section</label>
                    <label className="rapport-check"><input type="checkbox" checked={options.tableauGlobal === true} onChange={(e) => setO("tableauGlobal", e.target.checked)} /> Tableau global des désordres en fin de rapport</label>
                  </> : <label className="rapport-check"><input type="checkbox" checked={options.tableau} onChange={(e) => setO("tableau", e.target.checked)} /> Tableau des désordres et observations</label>}
                  <span className="rapport-check">Page de garde : {options.couverture ? <>{(fichiers.find((f) => f.cle === options.couverture)?.file.name) || options.couverture.split("|")[0]} <button type="button" className="rapport-lien" onClick={() => setO("couverture", "")}>retirer</button></> : <i>aucune (ouvrir une photo, puis « Photo de couverture »)</i>}</span>
                  <label className="rapport-check" title={geolocalisees.length ? "" : "Aucune photo retenue ne contient de position GPS"}><input type="checkbox" checked={options.plan} onChange={(e) => setO("plan", e.target.checked)} disabled={!geolocalisees.length} /> Plan de repérage {fichiers.length ? `(${exifEnCours ? "lecture…" : `${geolocalisees.length} photo(s) géolocalisée(s)`})` : ""}</label>
                  {options.plan && sections.length > 0 && geolocalisees.length > 0 && (
                    <label className="rapport-check" title="Un plan par section, chacun cadré sur les photos de sa section et placé en tête de la section">
                      <input type="checkbox" checked={!!options.planParSection} onChange={(e) => setO("planParSection", e.target.checked)} /> Un plan par section (au lieu d'un plan global)
                    </label>
                  )}
                </div>
              </div>
              <div className="rpe-bloc">
                <div className="rpe-bloc-titre"><span>Textes</span></div>
                <Field label="Introduction (facultatif)"><textarea rows={4} value={options.intro} onChange={(e) => setO("intro", e.target.value)} placeholder="Contexte de l'intervention, objet du relevé…" /></Field>
                <Field label="Conclusion (facultatif)"><textarea rows={4} value={options.conclusion} onChange={(e) => setO("conclusion", e.target.value)} placeholder="Synthèse des constats, recommandations, suites à donner…" /></Field>
              </div>
            </>}

            {onglet === "sections" && (
              <div className="rpe-bloc">
                <div className="rpe-bloc-titre"><span>Sections</span></div>
                <div className="rpe-sections">
                  {sections.map((s, i) => (
                    <div key={s.id} className="rapport-section-chip">
                      <input value={s.titre} list="rapport-sections-sugg" onChange={(e) => renommerSection(s.id, e.target.value)} />
                      {pickerDispo && <button type="button" className={liens.sections[s.id] ? "lie" : ""} onClick={() => choisirDossier(s.id)}
                        title={liens.sections[s.id] ? `Dossier lié : « ${liens.sections[s.id].name} ». Cliquer pour en choisir un autre.` : "Lier un dossier de l'ordinateur à cette section : ses photos y seront rangées"}>📁{liens.sections[s.id] ? <small> {liens.sections[s.id].name}</small> : null}</button>}
                      {liens.sections[s.id] && <button type="button" onClick={() => delierSection(s.id)} title="Délier le dossier (les photos restent)">⊘</button>}
                      <button type="button" onClick={() => deplacerSection(s.id, -1)} disabled={i === 0} title="Monter">↑</button>
                      <button type="button" onClick={() => deplacerSection(s.id, 1)} disabled={i === sections.length - 1} title="Descendre">↓</button>
                      <button type="button" onClick={() => supprimerSection(s.id)} title="Supprimer la section (les photos restent)">✕</button>
                    </div>
                  ))}
                  {!sections.length && <p className="reg-check-hint">Aucune section. Les sous-dossiers du dossier de photos deviennent automatiquement des sections.</p>}
                  <select className="rapport-section-ajout" value="" onChange={(e) => { if (e.target.value) ajouterSection(e.target.value === "__autre" ? "" : e.target.value); }}>
                    <option value="">+ Ajouter une section{selection.length ? ` (avec les ${selection.length} photo(s) sélectionnée(s))` : ""}</option>
                    {SECTIONS_SUGGEREES.filter((t) => !sections.some((s) => s.titre === t)).map((t) => <option key={t} value={t}>{t}</option>)}
                    <option value="__autre">Autre (à nommer)…</option>
                  </select>
                  <datalist id="rapport-sections-sugg">{SECTIONS_SUGGEREES.map((t) => <option key={t} value={t} />)}</datalist>
                </div>
              </div>
            )}

            {onglet === "desordres" && (
              <div className="rpe-bloc rapport-desordres">
                <div className="rpe-bloc-titre"><span>Désordres</span></div>
                <div className="rpe-boutons">
                  <button type="button" className="btn-ghost btn-small" onClick={() => creerDesordre("")}><Plus size={13} /> Nouveau désordre{selection.length ? ` (sur ${selection.length} photo(s))` : ""}</button>
                  <button type="button" className="btn-ghost btn-small" disabled={!fichiers.length} onClick={() => ouvrirReperage(null)} title="Placer les désordres sur une photo d'ensemble (façade, toiture…)">📍 Repérage sur photo d'ensemble{reperages.filter((r) => r.type !== "localisation").length ? ` (${reperages.filter((r) => r.type !== "localisation").length})` : ""}</button>
                </div>
                <div className="deso-liste">
                  {desordresTries.length === 0 && <p className="reg-check-hint">Aucun désordre. Un désordre regroupe une ou plusieurs photos ; il reçoit un code D1, D2… dans l'ordre du rapport.</p>}
                  {desordresTries.map((d) => (
                    <div key={d.id} className="deso-ligne">
                      <b className="deso-code" style={{ background: graviteInfo_(d.gravite)?.css || "#143c6e" }}>{codesDeso.get(d.id)}</b>
                      <input value={d.titre} onChange={(e) => majDesordre(d.id, { titre: e.target.value })} placeholder="Intitulé du désordre (ex : éclat de béton, armatures apparentes)" list="deso-sugg" />
                      <select value={d.gravite || ""} onChange={(e) => majDesordre(d.id, { gravite: e.target.value })}>
                        <option value="">Gravité —</option>
                        {GRAVITES_PHOTO.map((g) => <option key={g.id} value={g.id}>{g.label}</option>)}
                      </select>
                      <span className="deso-nb" style={nbPhotosDeso(d.id) ? {} : { color: "#c26a00", fontWeight: 700 }} title={nbPhotosDeso(d.id) ? "" : "Ce désordre n'est lié à aucune photo : ouvrez la photo et touchez sa pastille"}>{nbPhotosDeso(d.id) ? `${nbPhotosDeso(d.id)} photo(s)` : "⚠ aucune photo"}</span>
                      <button type="button" className="btn-ghost btn-small" disabled={!selection.length} onClick={() => basculerDesordreSel(d.id)} title="Associer / dissocier les photos sélectionnées">{selection.length ? "↔ sélection" : "—"}</button>
                      <button type="button" className="btn-ghost btn-small annot-suppr" onClick={() => supprimerDesordre(d.id)} title="Supprimer le désordre"><Trash2 size={13} /></button>
                    </div>
                  ))}
                  {reperages.some((r) => r.type !== "localisation") && <div className="deso-reps">Repérages : {reperages.filter((r) => r.type !== "localisation").map((r) => <button key={r.id} type="button" className="btn-ghost btn-small" onClick={() => ouvrirReperage(r.id)}>📍 {r.sectionId ? sections.find((x) => x.id === r.sectionId)?.titre || "section" : r.titre || "général"}</button>)}</div>}
                </div>
                <datalist id="deso-sugg">{DESORDRES_COURANTS.map((t) => <option key={t} value={t} />)}</datalist>
              </div>
            )}
          </div>
          <div className="rpe-cote-pied">
            {etat && <p className="reg-check-hint rpe-etat">{enCours && <Loader2 size={12} className="spin" />} {etat}</p>}
            {autoEtat && <p className={"reg-check-hint rpe-auto" + (autoEtat.startsWith("⚠") ? " rpe-auto-err" : "")}>{autoEtat.startsWith("Enregistré") ? <Check size={12} /> : autoEtat === "Enregistrement…" ? <Loader2 size={12} className="spin" /> : null} {autoEtat}</p>}
            <button className="btn-primary" disabled={enCours || !retenues.length} onClick={() => generer(false)}><Printer size={16} /> {enCours ? "Génération…" : "Générer le PDF"}</button>
            <div className="rpe-pied-grille">
              <button className="btn-ghost btn-small" disabled={enCours} onClick={() => enregistrer(false)} title={derniereSauvegarde ? `Dernier enregistrement : ${new Date(derniereSauvegarde).toLocaleString("fr-FR")}` : "Enregistre légendes, sections, gravité, annotations et ordre"}><Save size={14} /> Enregistrer{modifie ? " *" : ""}</button>
              <button className="btn-ghost btn-small" disabled={enCours || !retenues.length} onClick={() => generer(true)}><Eye size={14} /> Aperçu du PDF</button>
              <button className="btn-ghost btn-small" disabled={enCours || !retenues.length} onClick={exporterDossier} title="Crée un dossier « code mission - Photos » avec les photos retenues (originales, numérotées dans l'ordre) et le rapport PDF"><Folder size={14} /> Exporter (dossier)</button>
              
            </div>
          </div>
        </aside>

        {/* ── Page de modification d'une photo ── */}
        {ouvertEditeur && (() => {
          const entete = <>
            <div className="rpe-photo-nav">
              <button type="button" className="btn-ghost btn-small" onClick={() => { setEditeur(false); setSelection([]); }} title="Retour à la mise en page (Échap)"><ArrowLeft size={14} /> Mise en page</button>
              <span className="rpe-photo-pos">{fichiers.indexOf(unique) + 1} / {fichiers.length}</span>
              <button type="button" className="btn-ghost btn-small" onClick={() => naviguer(-1)} disabled={fichiers.indexOf(unique) === 0} title="Photo précédente (←)">◀</button>
              <button type="button" className="btn-ghost btn-small" onClick={() => naviguer(1)} disabled={fichiers.indexOf(unique) === fichiers.length - 1} title="Photo suivante (→)">▶</button>
            </div>
            <div className="rpe-photo-nom" title={cheminPhoto(unique)}><b>{unique.actif ? `Photo ${retenues.indexOf(unique) + 1}` : "Exclue"}</b> · {unique.file.name}</div>
            <p className="reg-check-hint" style={{ margin: "0 0 6px" }}>
              {datePhoto(unique) ? datePhoto(unique).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" }) : ""}
              {unique.exif?.hauteur != null ? ` · h ${Math.round(unique.exif.hauteur)} m` : ""}
              {unique.exif?.lat != null ? " · GPS ✓" : unique.exif ? " · pas de GPS" : ""}
            </p>
            <Field label="Légende / observation"><textarea key={unique.id} rows={4} value={unique.legende} onChange={(e) => modifierSel({ legende: e.target.value })} placeholder="Ex : fissure en about de balcon, 3e étage, façade rue" /></Field>
          </>;
          const apres = <>{champsFiche({ sansFormat: true })}</>;
          return (
            <div className="rpe-photo" onMouseOver={(e) => { survolPhoto.current = !!e.target.closest?.(".rpe-photo-centre"); }} onMouseLeave={() => { survolPhoto.current = false; }}>
              {!unique.url ? <>
                <div className="rpe-photo-centre"><div className="rpe-photo-img"><div className="rapport-conv">{unique.conversion === "erreur" ? "HEIC illisible" : <><Loader2 size={14} className="spin" /> Conversion HEIC…</>}</div></div></div>
                <div className="rpe-photo-outils">{entete}{apres}</div>
              </> : <AnnotateurInline key={unique.id} photo={unique} selRef={annotSelRef} entete={entete} apres={apres}
                modeRecad={modeRecad} demarrerRecad={() => setModeRecad(true)} finRecad={(rec) => { if (rec !== undefined) { const id = unique.id; majFichiers((prev) => prev.map((x) => (x.id === id ? { ...x, recadrage: rec } : x))); } setModeRecad(false); }}
                desordres={desordresTries} codes={codesDeso} nouveauDesordre={(t) => creerDesordre(t, false)}
                onCommit={(formes) => { const id = unique.id; majFichiers((prev) => prev.map((x) => { if (x.id !== id) return x; const l = liensDesordresApres_(x.desordres, x.formes, formes); return l ? { ...x, formes, desordres: l } : { ...x, formes }; })); }} />}
            </div>
          );
        })()}
      </div>
      {modelesOuverts && <EditeurModeles typeInitial={meta.typePrestation} mission={meta} onFermer={() => setModelesOuverts(false)} onAppliquer={(t) => { choisirType(t); setModelesOuverts(false); }} />}
      {apercuPdf && (
        <div className="rapport-apercu rpe-apercu">
          <div className="rpe-apercu-tete">
            <strong>Aperçu du PDF</strong>
            <span className="reg-check-hint">{etat}</span>
            <button className="btn-ghost btn-small" onClick={() => { URL.revokeObjectURL(apercuPdf); setApercuPdf(""); }}><X size={13} /> Fermer l'aperçu</button>
          </div>
          <iframe title="Aperçu du rapport" src={apercuPdf} />
        </div>
      )}
      {recadrer && (() => {
        const f = fichiers.find((x) => x.id === recadrer.id);
        if (!f) return null;
        return <RecadrageModal url={f.url} titre={f.file.name} recadrage={f.recadrage}
          onClose={() => setRecadrer(null)}
          onSave={(rec) => { majFichiers((prev) => prev.map((x) => (x.id === f.id ? { ...x, recadrage: rec } : x))); setRecadrer(null); }} />;
      })()}
      {repEdite && (
        <ReperageModal rep={repEdite} fichiers={fichiers} desordres={desordresTries} codes={codesDeso} sections={sections}
          nouveauDesordre={(titre) => creerDesordre(titre, false)}
          onClose={() => setRepEdite(null)}
          onDelete={(id) => { setReperages((l) => l.filter((r) => r.id !== id)); setModifie(true); setRepEdite(null); }}
          onSave={(r) => { const id = r.id || `r${Date.now().toString(36)}`; setReperages((l) => (l.some((x) => x.id === id) ? l.map((x) => (x.id === id ? { ...r, id } : x)) : [...l, { ...r, id }])); setModifie(true); setRepEdite(null); }} />
      )}
      {annoter && (() => {
        const f = fichiers.find((x) => x.id === annoter);
        return f ? <AnnotationPhotoModal photo={f} onClose={() => setAnnoter(null)} onSave={(formes) => { majFichiers((prev) => prev.map((x) => (x.id === annoter ? { ...x, formes } : x))); setAnnoter(null); }} /> : null;
      })()}
    </Modal>
  );
}

const num = (v) => Number(String(v ?? "").replace(",", ".")) || 0;

const MERC = 20037508.34;

const toMerc = (lat, lon) => [lon * MERC / 180, (Math.log(Math.tan(((90 + lat) * Math.PI) / 360)) / (Math.PI / 180)) * MERC / 180];

const AGENCES_TRIPODE = {
  tripode: {
    agence: "AGENCE VERSAILLES", agenceLignes: ["23 rue des Etats Généraux", "78000 Versailles", "contact@tripode.archi", "www.tripode.archi", "09 75 24 54 09"],
    raison: "SARL TRIPODE ARCHITECTURE", adresse: "23 rue des Etats Généraux 78000 Versailles", siret: "849 541 479 00028",
    representant: "Hubert Fontant", signataire: "Tripode Architecture",
    pied1: "SARL TRIPODE ARCHITECTURE - SIRET 849 541 479 00028", pied2: "23 rue des États-Généraux, 78000 Versailles - CNOA S20518 - contact@tripode.archi",
  },
  alph: {
    agence: "AGENCE SAINT-GERMAIN", agenceLignes: ["16 rue du Gast", "78100 Saint-Germain-en-Laye", "contact@tripode.archi", "www.tripode.archi", "01 30 87 07 20"],
    raison: "SAS ALPH ARCHITECTES ET ASSOCIES", adresse: "23 rue des Etats Généraux 78000 Versailles", siret: "979 474 608 00010",
    representant: "Hubert Fontant", signataire: "Tripode Architecture",
    pied1: "SAS ALPH Architectes et Associés - SIRET 979 474 608 00010", pied2: "23 rue des États-Généraux, 78000 Versailles - CNOA S24317 - contact@tripode.archi",
  },
};



const TRIPODE_BLEU = [6, 86, 162], TRIPODE_ORANGE = [182, 127, 87];

function drawLogoOA_(pdf, x, y) {
  pdf.addImage(ORDRE_ARCHITECTES_BASE64, "PNG", x, y, 38.8, 38.8 * (92 / 510)); // « Inscrit à l'Ordre des architectes », taille du modèle Tripode
}

const PDF_FONT = "times";

const BLACK = [0, 0, 0];





function capitalizeAddress_(str) {
  if (!str) return str;
  const lowerParticles = new Set(["de", "du", "des", "la", "le", "les", "d", "l", "en", "sur", "sous", "aux", "au", "et"]);
  // Chaque partie d'un nom composé est traitée séparément (Saint-Germain-en-Laye, rue d'Angiviller).
  // Une particule reste en minuscule seulement si elle suit un autre mot (« rue de la Paix », « Vitry-sur-Seine »),
  // pas en début d'adresse ni après le code postal (« 78230 Le Pecq »).
  return str.replace(/\p{L}+/gu, (word, offset, full) => {
    const lower = word.toLowerCase();
    const before = full.slice(0, offset).replace(/\s+$/, "");
    const prev = before.slice(-1);
    if (lowerParticles.has(lower) && prev && (/\p{L}/u.test(prev) || prev === "-" || prev === "'")) return lower;
    return lower.charAt(0).toUpperCase() + lower.slice(1);
  });
}

const normNomClient = (str) => (str || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

async function reduirePhoto_(file, maxPx, qualite = 0.85) {
  const url = URL.createObjectURL(file);
  try {
    const img = await chargerImage_(url);
    const k = Math.min(1, maxPx / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas");
    c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise((ok) => c.toBlob(ok, "image/jpeg", qualite));
    return blob;
  } finally { URL.revokeObjectURL(url); }
}

const boussole_ = { cap: null, actif: false };

function activerBoussole_() {
  if (boussole_.actif) return;
  const ecoute = (e) => {
    if (typeof e.webkitCompassHeading === "number") boussole_.cap = e.webkitCompassHeading;
    else if (e.absolute && typeof e.alpha === "number") boussole_.cap = (360 - e.alpha) % 360;
  };
  const brancher = () => { boussole_.actif = true; window.addEventListener("deviceorientationabsolute", ecoute); window.addEventListener("deviceorientation", ecoute); };
  try {
    if (typeof DeviceOrientationEvent !== "undefined" && typeof DeviceOrientationEvent.requestPermission === "function") {
      DeviceOrientationEvent.requestPermission().then((r) => { if (r === "granted") brancher(); }).catch(() => {});
    } else brancher();
  } catch { /* pas de boussole */ }
}

// Bouton « retour » du téléphone (Android) / geste retour (iPhone) : ferme l'écran ouvert par-dessus
// (page photo, aperçu, rapport, module…) au lieu de quitter l'appli. Une entrée d'historique par écran ouvert.
const retour_ = { pile: [], ignorer: 0 };
if (typeof window !== "undefined") {
  window.addEventListener("popstate", () => {
    if (retour_.ignorer > 0) { retour_.ignorer -= 1; return; }
    const haut = retour_.pile.pop();
    if (haut) haut.fermer();
  });
}
export function useRetour_(actif, fermer) {
  const ref = useRef(fermer); ref.current = fermer;
  useEffect(() => {
    if (!actif) return undefined;
    const entree = { ferme: false, fermer: () => { entree.ferme = true; ref.current(); } };
    retour_.pile.push(entree);
    window.history.pushState({ ecranApp: retour_.pile.length }, "");
    return () => {
      const i = retour_.pile.indexOf(entree);
      if (i >= 0) retour_.pile.splice(i, 1);
      if (!entree.ferme) { retour_.ignorer += 1; window.history.back(); } // fermé par un bouton : on retire son entrée
    };
  }, [actif]);
}

function ordonnerTerrain_(photos, sections) {
  const rang = (p) => { const i = sections.findIndex((s) => s.id === p.sectionId); return i < 0 ? sections.length : i; };
  return photos.map((p, i) => [p, i]).sort((a, b) => rang(a[0]) - rang(b[0]) || a[1] - b[1]).map(([p]) => p);
}

const OPTIONS_TERRAIN_ = { parPage: 6, legende: "numero", avecDate: true, plan: true, tableau: true, synthese: true };

const ReconnaissanceVocale_ = typeof window !== "undefined" ? (window.SpeechRecognition || window.webkitSpeechRecognition) : null;

function BoutonDictee({ onTexte, court = false }) {
  const [actif, setActif] = useState(false);
  const rec = useRef(null);
  if (!ReconnaissanceVocale_) return null;
  const basculer = () => {
    if (actif) { rec.current?.stop(); return; }
    const r = new ReconnaissanceVocale_();
    r.lang = "fr-FR"; r.interimResults = false; r.continuous = false;
    r.onresult = (e) => { const t = [...e.results].map((x) => x[0].transcript).join(" ").trim(); if (t) onTexte(t); };
    r.onend = () => setActif(false); r.onerror = () => setActif(false);
    rec.current = r; setActif(true); r.start();
  };
  return <button type="button" className={"tr-micro" + (actif ? " actif" : "")} onClick={basculer} title="Dicter la légende">{actif ? (court ? "●" : "● écoute…") : (court ? "🎤" : "🎤 Dicter")}</button>;
}

function PagePhotoTerrain({ p, num, total, url, rapport, codes, onMaj, onFermer, onNav, onNouveauDesordre, onCreerDesordre, onSupprimer, onPhotoSuivante, rapide = false, onLocaliser, titrePlanLoc = "", onMajDesordre }) {
  const [legende, setLegende] = useState(p.legende || "");
  const [modeRecad, setModeRecad] = useState(false);
  const selRef = useRef(false);
  const legRef = useRef(legende); legRef.current = legende;
  const pRef = useRef(p); pRef.current = p;
  useEffect(() => { setLegende(p.legende || ""); setModeRecad(false); }, [p.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const onMajRef = useRef(onMaj); onMajRef.current = onMaj;
  const enregistrerLegende = () => { if (legRef.current !== (pRef.current.legende || "")) onMajRef.current({ legende: legRef.current }); };
  useEffect(() => () => enregistrerLegende(), []); // fermeture par le bouton retour : la légende en cours est gardée // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const t = setTimeout(enregistrerLegende, 800); return () => clearTimeout(t); }, [legende]); // eslint-disable-line react-hooks/exhaustive-deps
  const quitter = (fn) => () => { enregistrerLegende(); fn(); };
  const g0 = p.gravite || "";
  // Bandeau fixe en haut de l'écran : photo précédente / suivante et OK
  const bandeau = (
    <div className="tr-pp-nav tr-pp-bandeau">
      <button type="button" onClick={quitter(() => onNav(-1))} disabled={num === 1}>‹</button>
      <strong>Photo {num} / {total}</strong>
      <button type="button" onClick={quitter(() => onNav(1))} disabled={num === total}>›</button>
      <button type="button" className="tr-pp-ok" onClick={quitter(onFermer)}>OK</button>
    </div>
  );
  const entete = <>
    <div className="tr-pp-leg">
      <textarea rows={1} value={legende} onChange={(e) => setLegende(e.target.value)} onBlur={enregistrerLegende} placeholder="Légende / observation" />
      <BoutonDictee court onTexte={(t) => setLegende((l) => (l.trim() ? `${l.trim()} ${t}` : t.charAt(0).toUpperCase() + t.slice(1)))} />
    </div>
    <div className="tr-gravites tr-pp-grav">
      {[{ id: "", label: "Aucune", css: "#666" }, ...GRAVITES_PHOTO].map((g) => (
        <button key={g.id || "0"} type="button" className={g0 === g.id ? "actif" : ""} style={g0 === g.id ? { background: g.css, borderColor: g.css, color: "#fff" } : { borderColor: g.css, color: g.css }} onClick={() => onMaj({ gravite: g.id })}>{g.label}</button>
      ))}
      <button type="button" className={"tr-pp-loc" + (p.loc ? " ok" : "")} onClick={() => { enregistrerLegende(); onLocaliser(); }} title={p.loc ? `Localisée${titrePlanLoc ? ` sur « ${titrePlanLoc} »` : ""} : toucher pour modifier` : "Placer la photo sur un plan"}>📍{p.loc ? "✓" : ""}</button>
    </div>
    <button type="button" className="tr-gros tr-pp-suivante" onClick={() => { enregistrerLegende(); onPhotoSuivante(); }}><Camera size={20} /> Photo suivante</button>
  </>;
  const desordresChips = (
    <div className="fiche-desos tr-pp-desos">
      {rapport.desordres.map((d) => { const on = (p.desordres || []).includes(d.id), g = graviteInfo_(d.gravite); return (
        <button key={d.id} type="button" className={"deso-chip" + (on ? " actif" : "")} style={{ borderColor: g ? g.css : "#bbb" }} onClick={() => onMaj({ desordres: on ? p.desordres.filter((x) => x !== d.id) : [...(p.desordres || []), d.id] })}>
          <b style={{ background: g ? g.css : "#143c6e" }}>{codes.get(d.id) || "D?"}</b>{(d.titre || "Sans titre").slice(0, 22)}
        </button>
      ); })}
      <button type="button" className="deso-chip" onClick={() => onNouveauDesordre(legende)}><b style={{ background: "#2c6a3a" }}>+</b>Désordre</button>
      {rapport.desordres.filter((d) => (p.desordres || []).includes(d.id)).map((d) => (
        <div key={d.id} className="fiche-deso-edit">
          <b style={{ background: graviteInfo_(d.gravite)?.css || "#143c6e" }}>{codes.get(d.id) || "D?"}</b>
          <input value={d.titre || ""} onChange={(e) => onMajDesordre(d.id, { titre: e.target.value })} placeholder="Intitulé du désordre" />
        </div>
      ))}
    </div>
  );
  // Saisie à la volée : légende, gravité, annotation, désordres ; le reste se règle plus tard
  const apresRapide = <>
    {desordresChips}
    <button type="button" className="tr-pp-suppr" onClick={() => { legRef.current = pRef.current.legende || ""; onSupprimer(); }}><Trash2 size={14} /> Supprimer la photo</button>
  </>;
  const apres = rapide ? apresRapide : <>
    <div className="tr-champ">Format dans le rapport
      <div className="tr-gravites">
        {[["vignette", "Vignette"], ["grande", "Grande"], ["pleine", "Pleine page"]].map(([id, lib]) => <button key={id} type="button" className={(p.format || "vignette") === id ? "actif tr-fmt" : "tr-fmt"} onClick={() => onMaj({ format: id })}>{lib}</button>)}
      </div>
    </div>
    <div className="tr-champ">Section
      <select value={p.sectionId || ""} onChange={(e) => onMaj({ sectionId: e.target.value })}>
        <option value="">Sans section</option>{rapport.sections.map((x) => <option key={x.id} value={x.id}>{x.titre}</option>)}
      </select>
    </div>
    <div className="tr-champ">Désordres visibles
      <div className="fiche-desos">
        {rapport.desordres.map((d) => { const on = (p.desordres || []).includes(d.id), g = graviteInfo_(d.gravite); return (
          <button key={d.id} type="button" className={"deso-chip" + (on ? " actif" : "")} style={{ borderColor: g ? g.css : "#bbb" }} onClick={() => onMaj({ desordres: on ? p.desordres.filter((x) => x !== d.id) : [...(p.desordres || []), d.id] })}>
            <b style={{ background: g ? g.css : "#143c6e" }}>{codes.get(d.id) || "D?"}</b>{(d.titre || "Sans titre").slice(0, 26)}
          </button>
        ); })}
        <button type="button" className="deso-chip" onClick={() => onNouveauDesordre(legende)}><b style={{ background: "#2c6a3a" }}>+</b>Nouveau</button>
      </div>
      {rapport.desordres.filter((d) => (p.desordres || []).includes(d.id)).map((d) => (
        <div key={d.id} className="fiche-deso-edit">
          <b style={{ background: graviteInfo_(d.gravite)?.css || "#143c6e" }}>{codes.get(d.id) || "D?"}</b>
          <input value={d.titre || ""} onChange={(e) => onMajDesordre(d.id, { titre: e.target.value })} placeholder="Intitulé du désordre" />
        </div>
      ))}
    </div>
    <div className="tr-actions">
      {!modeRecad && <button type="button" onClick={() => setModeRecad(true)}>✂ Recadrer{p.recadrage ? " ✓" : ""}</button>}
      <button type="button" onClick={() => onMaj({ actif: p.actif === false })}>{p.actif === false ? "Remettre dans le rapport" : "Exclure du rapport"}</button>
      <button type="button" className="danger" onClick={() => { legRef.current = pRef.current.legende || ""; onSupprimer(); }}><Trash2 size={17} /> Supprimer</button>
    </div>
  </>;
  return (
    <div className={"tr-page-photo" + (rapide ? " rapide" : "")}>
      {bandeau}
      {!url ? <div className="rpe-photo-centre"><div className="rapport-conv">…</div></div> : (
        <AnnotateurInline key={p.id} photo={{ ...p, url, formes: p.formes || [] }} selRef={selRef} entete={entete} apres={apres} compact paletteRepliee pleineLargeur
          desordres={rapport.desordres} codes={codes} nouveauDesordre={async (t) => (await onCreerDesordre(t))?.id}
          onCommit={(formes) => { const l = liensDesordresApres_(pRef.current.desordres, pRef.current.formes, formes); onMaj(l ? { formes, desordres: l } : { formes }); }}
          modeRecad={modeRecad} demarrerRecad={() => setModeRecad(true)}
          finRecad={(rec) => { if (rec !== undefined) onMaj({ recadrage: rec }); setModeRecad(false); }} />
      )}
    </div>
  );
}

function ApercuTerrain({ rapport, photos, vignettes, localisations = [], imagesPlans = {}, majPhoto, majRapport, reordonner, onOuvrir, onFermer, onPdf, pdfEnCours }) {
  const [selection, setSelection] = useState([]);
  const [glisse, setGlisse] = useState(null);
  const [survol, setSurvol] = useState(null);
  const [reglages, setReglages] = useState(false);
  const [pdfPret, setPdfPret] = useState(false);
  const [fondPlan, setFondPlan] = useState(null);
  const [relance, setRelance] = useState(0);
  useEffect(() => { chargerPdf().then(() => setPdfPret(true)).catch(() => {}); }, []);
  const fichiers = photos.map((p) => ({
    id: p.id, cle: p.cle, file: { name: p.nom, size: p.taille, lastModified: 0 }, url: vignettes[p.id]?.photo,
    legende: p.legende || "", gravite: p.gravite || "", sectionId: p.sectionId || "", format: p.format || "vignette",
    desordres: p.desordres || [], formes: p.formes || [], recadrage: p.recadrage || null, actif: p.actif !== false,
    exif: p.geo ? { lat: p.geo.lat, lon: p.geo.lon, yaw: p.cap } : {}, dateTerrain: p.date,
  }));
  const minis = Object.fromEntries(photos.map((p) => [p.id, vignettes[p.id]?.vignette || vignettes[p.id]?.photo]));
  const options = { ...OPTIONS_TERRAIN_, ...(rapport.options || {}), titre: rapport.titre, intro: rapport.intro || "", conclusion: rapport.conclusion || "" };
  const setO = (k, v) => (["titre", "intro", "conclusion"].includes(k) ? majRapport({ [k]: v }) : majRapport({ options: { ...(rapport.options || {}), [k]: v } }));
  const parId = new Map(photos.map((p) => [p.id, p]));
  // Modifications venant de la mise en page : enregistrées photo par photo, ordre compris
  const majFichiers = (fn) => {
    const suiv = fn(fichiers);
    const CH = ["legende", "gravite", "sectionId", "format", "desordres", "formes", "recadrage", "actif"];
    suiv.forEach((f) => {
      const avant = fichiers.find((x) => x.id === f.id); if (!avant) return;
      const champs = {};
      CH.forEach((k) => { if (JSON.stringify(f[k]) !== JSON.stringify(avant[k])) champs[k] = f[k]; });
      if (Object.keys(champs).length) majPhoto(parId.get(f.id), champs);
    });
    if (suiv.map((f) => f.id).join() !== fichiers.map((f) => f.id).join()) reordonner(suiv.map((f) => f.id));
  };
  const deplacerDe = (id, d) => {
    const ids = fichiers.map((f) => f.id), i = ids.indexOf(id), j = i + d;
    if (i < 0 || j < 0 || j >= ids.length) return;
    const f = fichiers[i], cible = fichiers[j];
    if ((cible.sectionId || "") !== (f.sectionId || "")) { majPhoto(parId.get(id), { sectionId: cible.sectionId || "" }); return; } // change de section
    [ids[i], ids[j]] = [ids[j], ids[i]]; reordonner(ids);
  };
  const m = rapport.mission;
  const mission = m || { code: "", client: rapport.client, adresse: rapport.adresse, codePostal: rapport.codePostal, ville: rapport.ville, typePrestation: rapport.typePrestation };
  const infos = { adresse: capitalizeAddress_(`${mission.adresse ? mission.adresse.trim() + ", " : ""}${mission.codePostal || ""} ${mission.ville || ""}`.trim()), datesVol: fmtDate(rapport.dateReleve), telepilote: "", drone: "" };
  const retenues = fichiers.filter((f) => f.actif);
  const geoloc = retenues.filter((f) => f.exif?.lat != null);
  // Fond IGN du plan de repérage (si réseau)
  const groupesFond = options.plan && navigator.onLine ? groupesPlan_(geoloc, rapport.sections, options) : [];
  const cleFond = groupesFond.map((g) => `${g.cle}:` + g.photos.map((f) => `${f.exif.lat},${f.exif.lon}`).join(";") + `|${g.vue.zoom || 1},${g.vue.dx || 0},${g.vue.dy || 0}`).join("/") + `#${relance}`;
  useEffect(() => {
    if (!groupesFond.length) return undefined;
    let annule = false;
    const t = setTimeout(() => {
      groupesFond.forEach((g) => {
        const c = cadragePlan_(g.photos.map((f) => ({ lat: f.exif.lat, lon: f.exif.lon })), g.vue);
        const cle = c.bbox.join(",");
        const maj = (fn) => setFondPlan((tout) => ({ ...(tout || {}), [g.cle]: fn(tout?.[g.cle]) }));
        fondPlanIgn_(c.bbox).then((image) => { if (!annule) maj(() => ({ cle, bbox: c.bbox, image, erreur: "" })); })
          .catch((e) => { if (!annule) maj((p) => ({ cle, bbox: c.bbox, image: null, erreur: e.message, ancien: p?.image ? p : p?.ancien })); });
      });
    }, 450);
    return () => { annule = true; clearTimeout(t); };
  }, [cleFond]); // eslint-disable-line react-hooks/exhaustive-deps
  const sel = selection.length === 1 ? fichiers.find((f) => f.id === selection[0]) : null;
  const numSel = sel ? retenues.indexOf(sel) + 1 : 0;
  return (
    <div className="tr-apercu">
      <div className="tr-apercu-tete">
        <button type="button" onClick={onFermer}>‹ Photos</button>
        <strong>Aperçu du rapport</strong>
        <button type="button" onClick={() => setReglages(true)}>Réglages</button>
      </div>
      <div className="rpe-centre tr-apercu-pages">
        <VuePagesRapport fichiers={fichiers} minis={minis} sections={rapport.sections} options={options} setO={setO} mission={mission} infos={infos}
          logoClient="" selection={selection} cliquer={(e, id) => setSelection((s) => (s.length === 1 && s[0] === id ? [] : [id]))} setAnnoter={(id) => onOuvrir(id)}
          majFichiers={majFichiers} basculer={(id) => { const f = parId.get(id); if (f) majPhoto(f, { actif: f.actif === false }); }}
          renommerSection={(id, t) => majRapport({ sections: rapport.sections.map((x) => (x.id === id ? { ...x, titre: t } : x)) })}
          deplacer={() => {}} glisse={glisse} setGlisse={setGlisse} survol={survol} setSurvol={setSurvol} ajouter={() => {}}
          datePhoto={(f) => (f.dateTerrain ? new Date(f.dateTerrain) : null)} geoloc={geoloc} fondPlan={fondPlan} rechargerFond={() => setRelance((n) => n + 1)}
          desordres={rapport.desordres} reperages={localisations} imagesPlans={imagesPlans} ouvrirReperage={() => {}} pdfPret={pdfPret} />
      </div>
      <div className="tr-apercu-barre">
        {sel ? <>
          <span className="tr-apercu-sel">{sel.actif ? `Photo ${numSel}` : "Exclue"}</span>
          <div className="tr-seg">
            {[["vignette", "Vign."], ["grande", "Grande"], ["pleine", "Pleine"]].map(([id, lib]) => <button key={id} type="button" className={(sel.format || "vignette") === id ? "actif" : ""} onClick={() => majPhoto(parId.get(sel.id), { format: id })}>{lib}</button>)}
          </div>
          <button type="button" onClick={() => deplacerDe(sel.id, -1)} title="Avancer">◀</button>
          <button type="button" onClick={() => deplacerDe(sel.id, 1)} title="Reculer">▶</button>
          <button type="button" onClick={() => { majPhoto(parId.get(sel.id), { actif: !sel.actif }); if (sel.actif) setSelection([]); }}>{sel.actif ? "Exclure" : "Remettre"}</button>
          <button type="button" onClick={() => setSelection([])} title="Désélectionner">✕</button>
          <button type="button" className="tr-apercu-ouvrir" onClick={() => onOuvrir(sel.id)}>Ouvrir</button>
        </> : <>
          <span className="tr-gris">Touchez une photo pour la régler</span>
          <button type="button" className="tr-apercu-pdf" onClick={onPdf} disabled={pdfEnCours}><FileText size={16} /> PDF</button>
        </>}
      </div>
      {reglages && (
        <div className="tr-feuille">
          <div className="tr-feuille-tete"><strong>Réglages du rapport</strong><button type="button" onClick={() => setReglages(false)}>OK</button></div>
          <label className="tr-champ">Mise en page<select value={options.charte || "tripode"} onChange={(e) => setO("charte", e.target.value)}>{CHARTES_RAPPORT_.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
          <div className="tr-champ">Type de rapport<ChoixTypeRapport classe="tr" value={rapport.typePrestation || ""} onChange={(type) => {
            majRapport({ typePrestation: type, ...changementsType_(type, rapport, rapport) });
          }} /></div>
          <label className="tr-champ">Titre<input value={rapport.titre || ""} onChange={(e) => majRapport({ titre: e.target.value })} /></label>
          <label className="tr-champ">Photos par page<select value={options.parPage} onChange={(e) => setO("parPage", Number(e.target.value))}><option value={6}>6 (plus grandes)</option><option value={8}>8</option></select></label>
          <label className="tr-champ">Photos sans légende<select value={options.legende} onChange={(e) => setO("legende", e.target.value)}><option value="numero">Numéro seul</option><option value="nom">Numéro + nom</option><option value="aucune">Rien</option></select></label>
          <div className="tr-champ">Contenu
            <label className="tr-coche"><input type="checkbox" checked={options.avecDate} onChange={(e) => setO("avecDate", e.target.checked)} /> Date et heure des photos</label>
            <label className="tr-coche"><input type="checkbox" checked={options.synthese !== false} onChange={(e) => setO("synthese", e.target.checked)} /> Page de synthèse</label>
            {rapport.sections.length > 0 ? <>
              <label className="tr-coche"><input type="checkbox" checked={options.tableauSections !== false} onChange={(e) => setO("tableauSections", e.target.checked)} /> Désordres à la fin de chaque section</label>
              <label className="tr-coche"><input type="checkbox" checked={options.tableauGlobal === true} onChange={(e) => setO("tableauGlobal", e.target.checked)} /> Tableau global des désordres en fin de rapport</label>
            </> : <label className="tr-coche"><input type="checkbox" checked={options.tableau} onChange={(e) => setO("tableau", e.target.checked)} /> Tableau des désordres</label>}
            <label className="tr-coche"><input type="checkbox" checked={options.plan} onChange={(e) => setO("plan", e.target.checked)} /> Plan de repérage (réseau nécessaire)</label>
          </div>
          <label className="tr-champ">Introduction<textarea rows={4} value={rapport.intro || ""} onChange={(e) => majRapport({ intro: e.target.value })} /></label>
          <label className="tr-champ">Conclusion<textarea rows={4} value={rapport.conclusion || ""} onChange={(e) => majRapport({ conclusion: e.target.value })} /></label>
        </div>
      )}
    </div>
  );
}

// Géocodage d'une adresse (Géoplateforme IGN, puis Base Adresse Nationale en secours)
async function geocoder_(q) {
  const urls = [`https://data.geopf.fr/geocodage/search?q=${encodeURIComponent(q)}&limit=1`, `https://api-adresse.data.gouv.fr/search/?q=${encodeURIComponent(q)}&limit=1`];
  let derniere = null;
  for (const u of urls) {
    try {
      const r = await fetch(u); if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const f = (await r.json()).features?.[0];
      if (!f) return null;
      const [lon, lat] = f.geometry.coordinates;
      return { lat, lon, label: f.properties?.label || q };
    } catch (e) { derniere = e; }
  }
  throw derniere || new Error("géocodage indisponible");
}

// Vue aérienne (orthophoto IGN) centrée sur l'adresse de la mission ou sur la position GPS, utilisée comme plan
const LARGEURS_VUE_ = [40, 70, 120, 200, 350, 600]; // largeur couverte au sol (m)
function VueAerienne({ adresse, gps, onValider, onFermer }) {
  const [q, setQ] = useState(adresse || "");
  const [centre, setCentre] = useState(null); // { lat, lon, label }
  const [iL, setIL] = useState(2);
  const [img, setImg] = useState(null); // { url, blob, bbox }
  const [etat, setEtat] = useState("");
  const [glisse, setGlisse] = useState(null);
  const zone = useRef(null), geste = useRef(null), requete = useRef(0);
  const W = 1600, H = 1200;
  const chercher = async (texte) => {
    if (!texte.trim()) return;
    setEtat("Recherche de l'adresse…");
    try { const r = await geocoder_(texte.trim()); if (!r) { setEtat("Adresse introuvable : précise-la, ou utilise ta position."); return; } setCentre(r); }
    catch (e) { setEtat(`Recherche impossible (${e.message}). Vérifie le réseau, ou utilise ta position.`); }
  };
  const maPosition = () => {
    if (gps && !gps.perdu) { setCentre({ lat: gps.lat, lon: gps.lon, label: "Ma position" }); return; }
    if (!navigator.geolocation) { setEtat("Position indisponible sur cet appareil."); return; }
    setEtat("Recherche de la position…");
    navigator.geolocation.getCurrentPosition((p) => setCentre({ lat: p.coords.latitude, lon: p.coords.longitude, label: "Ma position" }),
      () => setEtat("Position introuvable : autorise la localisation, ou saisis l'adresse."), { enableHighAccuracy: true, timeout: 20000, maximumAge: 30000 });
  };
  // Au départ : l'adresse de la mission, sinon la position
  useEffect(() => { if (adresse && adresse.trim()) chercher(adresse); else maPosition(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!centre) return undefined;
    const n = ++requete.current;
    const [cx, cy] = toMerc(centre.lat, centre.lon);
    const mw = LARGEURS_VUE_[iL] / Math.cos((centre.lat * Math.PI) / 180), mh = (mw * H) / W; // échelle de Mercator
    const bbox = [cx - mw / 2, cy - mh / 2, cx + mw / 2, cy + mh / 2];
    setEtat("Chargement de la vue aérienne…");
    api.fetchIgnOrtho(bbox, W, H).then(async (blob) => {
      // mention de la source, incrustée dans l'image
      const bmp = await createImageBitmap(blob);
      const c = document.createElement("canvas"); c.width = W; c.height = H;
      const ctx = c.getContext("2d"); ctx.drawImage(bmp, 0, 0, W, H); bmp.close?.();
      ctx.font = "bold 22px Helvetica, Arial, sans-serif"; const t = "Orthophoto © IGN"; const tw = ctx.measureText(t).width;
      ctx.fillStyle = "rgba(255,255,255,.75)"; ctx.fillRect(W - tw - 20, H - 36, tw + 20, 36); ctx.fillStyle = "#222"; ctx.fillText(t, W - tw - 10, H - 11);
      const b2 = await new Promise((ok) => c.toBlob(ok, "image/jpeg", 0.88));
      if (n !== requete.current) return;
      setImg((ancien) => { if (ancien) URL.revokeObjectURL(ancien.url); return { url: URL.createObjectURL(b2), blob: b2, bbox }; });
      setEtat("");
    }).catch((e) => { if (n === requete.current) setEtat(`Vue aérienne indisponible (${e.message}).`); });
    return undefined;
  }, [centre, iL]);
  // Glisser la vue : recentre la photo aérienne
  const bas = (e) => { if (e.target.closest("button")) return; e.currentTarget.setPointerCapture?.(e.pointerId); geste.current = { x: e.clientX, y: e.clientY }; };
  const bouge = (e) => { const g = geste.current; if (g) setGlisse({ dx: e.clientX - g.x, dy: e.clientY - g.y }); };
  const haut = (e) => {
    const g = geste.current; geste.current = null; setGlisse(null);
    if (!g || !centre || !zone.current) return;
    const dx = e.clientX - g.x, dy = e.clientY - g.y;
    if (Math.hypot(dx, dy) < 6) return;
    const largeurPx = zone.current.getBoundingClientRect().width;
    const mParPx = LARGEURS_VUE_[iL] / largeurPx; // mètres au sol par pixel affiché
    const lat = centre.lat + (dy * mParPx) / 111320, lon = centre.lon - (dx * mParPx) / (111320 * Math.cos((centre.lat * Math.PI) / 180));
    setCentre({ ...centre, lat, lon });
  };
  return (
    <div className="tr-feuille tr-aerien">
      <div className="tr-feuille-tete"><strong>Vue aérienne</strong><button type="button" onClick={onFermer}>Annuler</button></div>
      <div className="tr-aerien-recherche">
        <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") chercher(q); }} placeholder="Adresse" />
        <button type="button" onClick={() => chercher(q)} disabled={!q.trim()}>Chercher</button>
        <button type="button" onClick={maPosition} title="Centrer sur ma position">⌖ Ma position</button>
      </div>
      <div className="tr-aerien-vue" ref={zone} onPointerDown={bas} onPointerMove={bouge} onPointerUp={haut} onPointerCancel={() => { geste.current = null; setGlisse(null); }}>
        {img ? <img src={img.url} alt="" draggable={false} style={glisse ? { transform: `translate(${glisse.dx}px, ${glisse.dy}px)` } : {}} /> : <div className="tr-aerien-vide" />}
        {etat && <span className="tr-aerien-etat">{etat.startsWith("Chargement") || etat.startsWith("Recherche") ? <Loader2 size={13} className="spin" /> : null} {etat}</span>}
        <div className="tr-aerien-zoom">
          <button type="button" onClick={() => setIL((i) => Math.min(LARGEURS_VUE_.length - 1, i + 1))} disabled={iL === LARGEURS_VUE_.length - 1}>−</button>
          <span>≈ {LARGEURS_VUE_[iL]} m</span>
          <button type="button" onClick={() => setIL((i) => Math.max(0, i - 1))} disabled={iL === 0}>+</button>
        </div>
      </div>
      <p className="tr-gris">{centre ? `${centre.label} · glisse la vue pour la décaler, − / + pour l'élargir ou la resserrer.` : "Saisis l'adresse ou utilise ta position."}</p>
      <button type="button" className="tr-gros" disabled={!img || !!glisse || etat.startsWith("Chargement")} onClick={() => onValider(img.blob, img.bbox)}><Check size={18} /> Utiliser comme plan</button>
    </div>
  );
}

// Point d'une photo géolocalisée sur un plan géoréférencé (vue aérienne), en fractions du plan
function ptGpsSurPlan_(plan, photo) {
  if (!plan?.bboxPlan || !photo?.geo || photo.geo.lat == null) return null;
  const [minx, miny, maxx, maxy] = plan.bboxPlan, [mx, my] = toMerc(photo.geo.lat, photo.geo.lon);
  const x = (mx - minx) / (maxx - minx), y = (maxy - my) / (maxy - miny);
  return x >= 0 && x <= 1 && y >= 0 && y <= 1 ? { x: +x.toFixed(4), y: +y.toFixed(4), gps: true } : null;
}

// Modèles de texte par type de rapport : modifiables, enregistrés pour toute l'agence
function EditeurModeles({ typeInitial, mission = null, onAppliquer = null, onFermer }) {
  useModelesRapport_();
  const types = TYPES_RAPPORT_.map((t) => t.id);
  const [type, setType] = useState(types.includes(typeInitial) ? typeInitial : types[0]);
  const [brouillons, setBrouillons] = useState(() => Object.fromEntries(types.map((t) => [t, modeleBrut_(t)])));
  const [etat, setEtat] = useState("");
  const focus = useRef({ champ: "intro", el: null });
  const b = brouillons[type];
  const origine = TYPES_RAPPORT_.find((t) => t.id === type);
  const modifie = (t) => JSON.stringify(brouillons[t]) !== JSON.stringify(modeleBrut_(t));
  const maj = (champ, val) => { setBrouillons((x) => ({ ...x, [type]: { ...x[type], [champ]: val } })); setEtat(""); };
  // Insère [client], [adresse] ou [date] à l'endroit du curseur
  const inserer = (jeton) => {
    const { champ, el } = focus.current, txt = b[champ] || "";
    const a = el && el.selectionStart != null ? el.selectionStart : txt.length, z = el && el.selectionEnd != null ? el.selectionEnd : txt.length;
    maj(champ, txt.slice(0, a) + jeton + txt.slice(z));
    setTimeout(() => { if (el) { el.focus(); el.setSelectionRange(a + jeton.length, a + jeton.length); } }, 0);
  };
  const enregistrer = async () => {
    const modifs = {};
    types.forEach((t) => { if (modifie(t)) { const x = brouillons[t], o = TYPES_RAPPORT_.find((y) => y.id === t); modifs[t] = x.titre === o.titre && x.intro === o.intro && x.conclusion === o.conclusion ? null : x; } });
    if (!Object.keys(modifs).length) { setEtat("Aucune modification."); return; }
    setEtat("Enregistrement…");
    const ok = await enregistrerModeles_(modifs);
    setEtat(ok ? "Enregistré pour toute l'agence." : "Enregistré sur cet appareil ; il sera partagé au retour du réseau.");
  };
  const champ = (cle, libelle, rows) => (
    <label className="tr-champ">{libelle}
      <textarea rows={rows} value={b[cle]} onFocus={(e) => { focus.current = { champ: cle, el: e.target }; }} onChange={(e) => maj(cle, e.target.value)} />
    </label>
  );
  return (
    <div className="tr-feuille modeles-feuille">
      <div className="tr-feuille-tete"><strong>Modèles de texte</strong><button type="button" onClick={onFermer}>Fermer</button></div>
      <p className="tr-gris">Textes proposés à chaque nouveau rapport selon son type. Ils sont partagés avec toute l'agence.</p>
      <div className="type-rapport tr"><div className="type-rapport-choix" style={{ gridTemplateColumns: `repeat(${types.length}, 1fr)` }}>
        {types.map((t) => <button key={t} type="button" className={t === type ? "actif" : ""} onClick={() => setType(t)}>{t}{modifie(t) ? " •" : ""}</button>)}
      </div></div>
      <label className="tr-champ">Titre<input value={b.titre} onChange={(e) => maj("titre", e.target.value)} /></label>
      {champ("intro", "Introduction", 7)}
      {champ("conclusion", "Conclusion", 5)}
      <div className="modeles-jetons"><span className="tr-gris">Insérer :</span>{CHAMPS_MODELE_.map(([j, l]) => <button key={j} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => inserer(j)} title={`Remplacé par : ${l.toLowerCase()}`}>{j}</button>)}</div>
      {mission && <div className="modeles-apercu"><span className="ia-titre">Aperçu avec ce rapport</span><p>{remplirModele_(b.intro, mission)}</p><p>{remplirModele_(b.conclusion, mission)}</p></div>}
      <div className="modeles-actions">
        <button type="button" className="tr-gros" onClick={enregistrer}><Check size={18} /> Enregistrer les modèles</button>
        {onAppliquer && <button type="button" className="tr-gros tr-gros-clair" onClick={async () => { if (modifie(type)) await enregistrer(); onAppliquer(type); }}>Appliquer « {type} » à ce rapport</button>}
        <button type="button" className="modeles-origine" disabled={b.titre === origine.titre && b.intro === origine.intro && b.conclusion === origine.conclusion}
          onClick={() => { if (window.confirm(`Revenir aux textes d'origine pour « ${type} » ? (à enregistrer ensuite)`)) { setBrouillons((x) => ({ ...x, [type]: { titre: origine.titre, intro: origine.intro, conclusion: origine.conclusion } })); setEtat(""); } }}>Revenir aux textes d'origine</button>
      </div>
      {etat && <p className="modeles-etat">{etat}</p>}
    </div>
  );
}

// Terrain : type de rapport, titre, introduction et conclusion (depuis la page principale du rapport)
function FeuilleTexteRapport({ rapport, onMaj, onFermer }) {
  const [v, setV] = useState({ titre: rapport.titre || "", intro: rapport.intro || "", conclusion: rapport.conclusion || "" });
  const vRef = useRef(v); vRef.current = v;
  const rRef = useRef(rapport); rRef.current = rapport;
  const enregistrer = () => { const c = vRef.current, r = rRef.current; const ch = {}; ["titre", "intro", "conclusion"].forEach((k) => { if (c[k] !== (r[k] || "")) ch[k] = c[k]; }); if (Object.keys(ch).length) onMaj(ch); };
  useEffect(() => { const t = setTimeout(enregistrer, 700); return () => clearTimeout(t); }, [v]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => enregistrer(), []); // eslint-disable-line react-hooks/exhaustive-deps
  const ajouter = (k) => (t) => setV((x) => ({ ...x, [k]: x[k].trim() ? `${x[k].trim()} ${t}` : t.charAt(0).toUpperCase() + t.slice(1) }));
  const [modeles, setModeles] = useState(false);
  const choisir = (type) => {
    const ch = changementsType_(type, { ...rapport, ...vRef.current }, rapport);
    setV((x) => ({ ...x, ...ch })); onMaj({ typePrestation: type, ...vRef.current, ...ch });
  };
  if (modeles) return <EditeurModeles typeInitial={rapport.typePrestation} mission={rapport} onFermer={() => setModeles(false)} onAppliquer={(type) => { choisir(type); setModeles(false); }} />;
  return (
    <div className="tr-feuille tr-texte-rapport">
      <div className="tr-feuille-tete"><strong>Rapport</strong><button type="button" onClick={() => { enregistrer(); onFermer(); }}>OK</button></div>
      <div className="tr-champ"><span className="tr-champ-tete">Type de rapport <button type="button" className="modeles-lien" onClick={() => { enregistrer(); setModeles(true); }}>⚙ Modèles de texte</button></span>
        <ChoixTypeRapport classe="tr" value={rapport.typePrestation || ""} onChange={choisir} /></div>
      <label className="tr-champ">Titre<input value={v.titre} onChange={(e) => setV((x) => ({ ...x, titre: e.target.value }))} /></label>
      <div className="tr-champ"><span className="tr-champ-tete">Introduction <BoutonDictee court onTexte={ajouter("intro")} /></span>
        <textarea rows={6} value={v.intro} onChange={(e) => setV((x) => ({ ...x, intro: e.target.value }))} placeholder="Contexte et objet de l'intervention" /></div>
      <div className="tr-champ"><span className="tr-champ-tete">Conclusion <BoutonDictee court onTexte={ajouter("conclusion")} /></span>
        <textarea rows={6} value={v.conclusion} onChange={(e) => setV((x) => ({ ...x, conclusion: e.target.value }))} placeholder="Synthèse, priorités, réserves" /></div>
    </div>
  );
}

function LocalisationPlan({ plans, photo, numero, numeros, planInitial, onValider, onFermer, onAjouterPlan }) {
  const [planId, setPlanId] = useState(planInitial && plans.some((x) => x.id === planInitial) ? planInitial : plans[0]?.id);
  const plan = plans.find((x) => x.id === planId);
  const ptDepart = (id) => (photo.loc && photo.loc.planId === id ? { x: photo.loc.x, y: photo.loc.y } : ptGpsSurPlan_(plans.find((x) => x.id === id), photo));
  const [pt, setPt] = useState(() => ptDepart(planId));
  useEffect(() => { setPt(ptDepart(planId)); setVz({ z: 1, x: 0, y: 0 }); }, [planId]); // eslint-disable-line react-hooks/exhaustive-deps
  const [vz, setVz] = useState({ z: 1, x: 0, y: 0 });
  const vzRef = useRef(vz); vzRef.current = vz;
  const zone = useRef(null), img = useRef(null);
  const doigts = useRef(new Map()), geste = useRef(null);
  const borne = (v) => (v.z <= 1.001 ? { z: 1, x: 0, y: 0 } : v);
  const centre = () => { const b = zone.current.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; };
  const deux = () => { const [a, b] = [...doigts.current.values()]; return { d: Math.hypot(b.x - a.x, b.y - a.y) || 1, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; };
  const bas = (e) => {
    e.currentTarget.setPointerCapture?.(e.pointerId);
    doigts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const v = vzRef.current;
    if (doigts.current.size === 2) { const c = centre(), d = deux(); geste.current = { type: "pince", d0: d.d, v, px: (d.x - c.x - v.x) / v.z, py: (d.y - c.y - v.y) / v.z }; }
    else geste.current = { type: "un", x0: e.clientX, y0: e.clientY, t0: Date.now(), v, bouge: false };
  };
  const bouge = (e) => {
    if (!doigts.current.has(e.pointerId)) return;
    doigts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = geste.current; if (!g) return;
    if (g.type === "pince" && doigts.current.size >= 2) {
      const c = centre(), d = deux(), z = Math.max(1, Math.min(8, g.v.z * (d.d / g.d0)));
      setVz(borne({ z, x: d.x - c.x - z * g.px, y: d.y - c.y - z * g.py }));
    } else if (g.type === "un") {
      const dx = e.clientX - g.x0, dy = e.clientY - g.y0;
      if (Math.hypot(dx, dy) > 8) g.bouge = true;
      if (g.bouge && g.v.z > 1) setVz({ ...g.v, x: g.v.x + dx, y: g.v.y + dy });
    }
  };
  const haut = (e) => {
    const g = geste.current;
    doigts.current.delete(e.pointerId);
    if (g?.type === "un" && !g.bouge && Date.now() - g.t0 < 600 && img.current) {
      // toucher : place le repère
      const b = img.current.getBoundingClientRect();
      const x = (e.clientX - b.left) / b.width, y = (e.clientY - b.top) / b.height;
      if (x >= 0 && x <= 1 && y >= 0 && y <= 1) setPt({ x: +x.toFixed(4), y: +y.toFixed(4) });
    }
    if (doigts.current.size === 0) geste.current = null;
    else if (g?.type === "pince") geste.current = { type: "fin" };
  };
  const roue = (e) => { if (!(e.ctrlKey || e.metaKey)) return; const z = Math.max(1, Math.min(8, vzRef.current.z * Math.exp(-e.deltaY * 0.004))); setVz((v) => borne({ ...v, z })); };
  const autres = plan ? numeros.filter((n) => n.loc && n.loc.planId === plan.id && n.id !== photo.id) : [];
  if (!plans.length) return (
    <div className="tr-feuille tr-loc">
      <div className="tr-feuille-tete"><strong>Localiser la photo {numero}</strong><button type="button" onClick={onFermer}>Fermer</button></div>
      <p className="tr-gris">Aucun plan pour ce rapport. Photographiez le plan d'évacuation, un plan de niveau ou une façade, ou importez une image enregistrée sur le téléphone.</p>
      <button type="button" className="tr-gros" onClick={() => onAjouterPlan("aerien")}>🛰 Vue aérienne</button>
      <button type="button" className="tr-gros tr-gros-clair" onClick={() => onAjouterPlan(false)}><Camera size={18} /> Photographier un plan</button>
      <button type="button" className="tr-gros tr-gros-clair" onClick={() => onAjouterPlan(true)}><ImageIcon size={18} /> Importer une image</button>
    </div>
  );
  return (
    <div className="tr-loc-page">
      <div className="tr-loc-tete">
        <button type="button" onClick={onFermer}>‹</button>
        <strong>Photo {numero} — touchez le plan</strong>
        <button type="button" className="tr-pp-ok" disabled={!pt} onClick={() => onValider({ planId, x: pt.x, y: pt.y })}>OK</button>
      </div>
      <div className="tr-loc-onglets">
        {plans.map((x) => <button key={x.id} type="button" className={x.id === planId ? "actif" : ""} onClick={() => setPlanId(x.id)}>{x.titrePlan || "Plan"}</button>)}
        <button type="button" onClick={() => onAjouterPlan(null)} title="Ajouter un plan">＋</button>
      </div>
      <div className="tr-loc-zone" ref={zone} onPointerDown={bas} onPointerMove={bouge} onPointerUp={haut} onPointerCancel={haut} onWheel={roue}>
        <div className="tr-loc-plan" style={{ transform: `translate(${vz.x}px, ${vz.y}px) scale(${vz.z})` }}>
          {plan?.url && <img ref={img} src={plan.url} alt="" draggable={false} />}
          {autres.map((n) => <span key={n.id} className="tr-loc-autre" style={{ left: `${n.loc.x * 100}%`, top: `${n.loc.y * 100}%`, transform: `translate(-50%, -50%) scale(${1 / vz.z})` }}>{n.num}</span>)}
          {pt && <span className="tr-loc-moi" style={{ left: `${pt.x * 100}%`, top: `${pt.y * 100}%`, transform: `translate(-50%, -50%) scale(${1 / vz.z})` }}>{numero}</span>}
        </div>
      </div>
      <div className="tr-loc-pied">
        {photo.loc && <button type="button" onClick={() => onValider(null)}>Retirer la localisation</button>}
        <span className="tr-gris">{pt?.gps ? "Position GPS proposée : touche le plan pour l'ajuster · " : ""}{vz.z > 1 ? "Glisser pour déplacer · pincer pour zoomer" : "Pincer pour zoomer"}</span>
        <button type="button" className="tr-loc-ok" disabled={!pt} onClick={() => onValider({ planId, x: pt.x, y: pt.y })}>OK</button>
      </div>
    </div>
  );
}

export function TerrainApp({ session, onAccueil, onBureau }) {
  const [rapports, setRapports] = useState([]);
  const [etats, setEtats] = useState({});
  const [courant, setCourant] = useState(null); // rapport ouvert
  const [photos, setPhotos] = useState([]);
  const [vignettes, setVignettes] = useState({}); // id → URL
  const [fiche, setFiche] = useState(null); // id de la photo ouverte
  const [annoter, setAnnoter] = useState(null);
  const [nouveau, setNouveau] = useState(false);
  const [desoOuvert, setDesoOuvert] = useState(false);
  const [texteOuvert, setTexteOuvert] = useState(false); // type, intro, conclusion
  const [apercu, setApercu] = useState(false);
  const [ficheRapide, setFicheRapide] = useState(false); // page photo allégée, ouverte juste après la prise de vue
  const [modeSel, setModeSel] = useState(false); // sélection de plusieurs photos
  const [selTerrain, setSelTerrain] = useState([]);
  const [surligne, setSurligne] = useState(null); // photo touchée une fois (un 2e toucher rapide l'ouvre)
  const [plansOuvert, setPlansOuvert] = useState(false); // feuille des plans de localisation
  const [aerien, setAerien] = useState(false); // vue aérienne à prendre comme plan
  const [vueSec, setVueSec] = useState("__toutes"); // section affichée dans la grille
  const [localiser, setLocaliser] = useState(null); // id de la photo à placer sur un plan
  const [dernierPlan, setDernierPlan] = useState(null);
  const inputPlanPhoto = useRef(null), inputPlanFichier = useRef(null);
  const dernierToucher = useRef({ id: null, t: 0 });
  const [enLigne, setEnLigne] = useState(navigator.onLine);
  const [sync, setSync] = useState({ message: "" });
  const [section, setSection] = useState("");
  const [gps, setGps] = useState(null); // { lat, lon, acc, t }
  const [traitement, setTraitement] = useState("");
  const [pdfEnCours, setPdfEnCours] = useState(false);
  const inputPhoto = useRef(null);
  const inputGalerie = useRef(null);
  const capAuClic = useRef(null);

  const rafraichirListe = useCallback(async () => {
    const l = await terrain.listerRapports();
    setRapports(l);
    const e = {};
    for (const r of l) e[r.localId] = await terrain.etatSync(r);
    setEtats(e);
  }, []);
  useEffect(() => { rafraichirListe(); }, [rafraichirListe]);
  useEffect(() => {
    const on = () => setEnLigne(true), off = () => setEnLigne(false);
    window.addEventListener("online", on); window.addEventListener("offline", off);
    return () => { window.removeEventListener("online", on); window.removeEventListener("offline", off); };
  }, []);
  // GPS en continu quand un rapport est ouvert
  useEffect(() => {
    if (!courant || !navigator.geolocation) return undefined;
    const id = navigator.geolocation.watchPosition(
      (p) => setGps({ lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy, t: Date.now() }),
      () => setGps((g) => g && { ...g, perdu: true }),
      { enableHighAccuracy: true, maximumAge: 10000, timeout: 30000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [courant?.localId]);
  // Synchronisation : au retour du réseau, toutes les minutes, et après chaque changement
  const lancerSync = useCallback(async (localId) => {
    const ids = localId ? [localId] : (await terrain.listerRapports()).map((r) => r.localId);
    for (const id of ids) {
      const r = await terrain.lireRapport(id);
      if (!r) continue;
      const e = await terrain.etatSync(r);
      if (e.aJour) continue;
      await terrain.synchroniser(id, (x) => setSync(x));
    }
    await rafraichirListe();
    if (courant) setCourant(await terrain.lireRapport(courant.localId));
    if (courant) setPhotos(await terrain.listerPhotos(courant.localId));
  }, [rafraichirListe, courant]);
  const syncRef = useRef(lancerSync); syncRef.current = lancerSync;
  useEffect(() => { if (enLigne) syncRef.current(); }, [enLigne]);
  useEffect(() => { const t = setInterval(() => { if (navigator.onLine) syncRef.current(); }, 60000); return () => clearInterval(t); }, []);
  const minuteur = useRef(null);
  const syncBientot = () => { clearTimeout(minuteur.current); minuteur.current = setTimeout(() => { if (navigator.onLine) syncRef.current(); }, 4000); };

  // Vignettes (URL locales) des photos du rapport ouvert
  const chargerPhotos = async (r) => {
    const l = await terrain.listerPhotos(r.localId);
    setPhotos(l);
    const v = { ...vignettes };
    for (const p of l) if (!v[p.id]) { const b = await terrain.lireBlob(p.id); if (b) v[p.id] = { vignette: URL.createObjectURL(b.vignette || b.blob), photo: URL.createObjectURL(b.blob) }; }
    setVignettes(v);
  };
  const ouvrir = async (r) => { activerBoussole_(); setCourant(r); setSection(r.sections[r.sections.length - 1]?.id || ""); await chargerPhotos(r); };
  const fermerRapport = () => { setCourant(null); setPhotos([]); setFiche(null); setModeSel(false); setSelTerrain([]); rafraichirListe(); };
  // Mise à jour du rapport : affichée tout de suite (saisie fluide), enregistrée sur le téléphone ensuite, dans l'ordre
  const courantRef = useRef(courant); courantRef.current = courant;
  const majCourant = async (champs) => {
    const opt = { ...courantRef.current, ...champs };
    courantRef.current = opt; setCourant(opt);
    const n = await terrain.majRapport(opt, {});
    if (courantRef.current === opt) { courantRef.current = n; setCourant(n); }
    syncBientot();
    return n;
  };

  // Prise de vue : réduction à ~3000 px, vignette, position et cap au moment du déclenchement
  const prendre = (galerie) => {
    capAuClic.current = boussole_.cap;
    (galerie ? inputGalerie : inputPhoto).current?.click();
  };
  const recevoir = async (liste, depuisGalerie) => {
    const fichiersRecus = [...liste];
    if (!fichiersRecus.length) return;
    let derniere = null;
    for (let i = 0; i < fichiersRecus.length; i += 1) {
      let f = fichiersRecus[i];
      setTraitement(fichiersRecus.length > 1 ? `Préparation ${i + 1} / ${fichiersRecus.length}…` : "Préparation de la photo…");
      try {
        const exif = estHeic_(f) ? await lireExifHeic_(f) : await lireExifPhoto_(f);
        if (estHeic_(f)) f = await convertirHeic_(f);
        const blob = await reduirePhoto_(f, 3000, 0.85);
        const vignette = await reduirePhoto_(f, 420, 0.75);
        const frais = gps && !gps.perdu && Date.now() - gps.t < 120000;
        const geo = !depuisGalerie && frais ? { lat: gps.lat, lon: gps.lon, acc: Math.round(gps.acc) } : (exif.lat != null ? { lat: exif.lat, lon: exif.lon } : (frais ? { lat: gps.lat, lon: gps.lon, acc: Math.round(gps.acc) } : null));
        const capBrut = !depuisGalerie && capAuClic.current != null ? capAuClic.current : exif.yaw;
        const cap = capBrut != null && Number.isFinite(capBrut) ? Math.round(((capBrut % 360) + 360) % 360) : null;
        const p = await terrain.ajouterPhoto(courant, { blob, vignette, date: depuisGalerie && exif.date ? exif.date : new Date(), geo, cap, sectionId: section });
        setVignettes((v) => ({ ...v, [p.id]: { vignette: URL.createObjectURL(vignette), photo: URL.createObjectURL(blob) } }));
        setPhotos((l) => [...l, p]);
        derniere = p;
      } catch (e) { alert(`Photo illisible : ${f.name} (${e.message})`); }
    }
    setTraitement("");
    // Photo prise à l'instant : sa page s'ouvre directement (légende, gravité… puis « Photo suivante »)
    if (!depuisGalerie && derniere) { setFicheRapide(true); setFiche(derniere.id); }
    setCourant(await terrain.lireRapport(courant.localId));
    syncBientot();
    setTimeout(() => window.scrollTo({ top: document.body.scrollHeight, behavior: "smooth" }), 100);
  };
  const majPhoto = async (p, champs) => { const n = await terrain.majPhoto(p, champs); setPhotos((l) => l.map((x) => (x.id === p.id ? n : x))); setCourant(await terrain.lireRapport(courant.localId)); syncBientot(); return n; };

  // Sections et désordres du rapport
  const ajouterSection = async (titre) => {
    if (!titre) return;
    const s = { id: `s${Date.now().toString(36)}`, titre };
    await majCourant({ sections: [...courant.sections, s] });
    setSection(s.id);
    return s.id;
  };
  const creerDesordre = async (titre, pourPhoto) => {
    const d = { id: `d${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, titre: titre || "", gravite: pourPhoto?.gravite || "" };
    await majCourant({ desordres: [...courant.desordres, d] });
    if (pourPhoto) await majPhoto(pourPhoto, { desordres: [...(pourPhoto.desordres || []), d.id] });
    return d;
  };
  const photosR = photos.filter((p) => !p.estPlan); // photos du rapport (hors plans de localisation)
  const plansL = photos.filter((p) => p.estPlan).map((p) => ({ ...p, url: vignettes[p.id]?.photo }));
  const photosOrd = courant ? ordonnerTerrain_(photosR, courant.sections) : photosR;
  // Plans de localisation : photographiés sur place ou importés
  const recevoirPlan = async (liste, { titre: titreDefaut = "", bbox = null } = {}) => {
    const fs = [...liste]; if (!fs.length) return;
    let dernier = null;
    for (const f0 of fs) {
      let f = f0;
      setTraitement("Préparation du plan…");
      try {
        if (estHeic_(f)) f = await convertirHeic_(f);
        const blob = await reduirePhoto_(f, 3000, 0.88);
        const vignette = await reduirePhoto_(f, 420, 0.75);
        const bmp = await createImageBitmap(blob); const ratio = bmp.height / bmp.width; bmp.close?.();
        const n = photos.filter((x) => x.estPlan).length + 1;
        const defaut = titreDefaut || (n === 1 ? "Plan" : `Plan ${n}`);
        const titre = (window.prompt("Nom du plan (niveau, façade…) — une section du même nom regroupera ses photos", defaut) || defaut).trim();
        const sectionId = await sectionPourPlan(titre);
        const pl = await terrain.ajouterPhoto(courantRef.current, { blob, vignette, date: new Date(), plan: { titre, ratio, sectionId, bbox } });
        setVignettes((v) => ({ ...v, [pl.id]: { vignette: URL.createObjectURL(vignette), photo: URL.createObjectURL(blob) } }));
        setPhotos((l) => [...l, pl]);
        dernier = pl;
      } catch (e) { alert(`Plan illisible : ${f0.name} (${e.message})`); }
    }
    setTraitement("");
    if (dernier) setDernierPlan(dernier.id);
    // Vue aérienne IGN : elle remplace le plan de repérage automatique (réactivable dans les réglages)
    if (dernier && bbox) await majCourant({ options: { ...(courantRef.current.options || {}), plan: false } });
    setCourant(await terrain.lireRapport(courant.localId));
    syncBientot();
  };
  // Chaque plan a sa section (même nom) : les photos localisées sur le plan y sont rangées automatiquement
  const sectionPourPlan = async (titre) => {
    const cur = courantRef.current;
    const ex = cur.sections.find((x) => normTitre_(x.titre) === normTitre_(titre));
    if (ex) return ex.id;
    const sx = { id: `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 4)}`, titre };
    await majCourant({ sections: [...cur.sections, sx] });
    return sx.id;
  };
  const ajouterPlan = (depuisFichier) => { (depuisFichier === false ? inputPlanPhoto : inputPlanFichier).current?.click(); };
  const supprimerPlan = async (pl) => {
    const n = photosR.filter((p) => p.loc?.planId === pl.id).length;
    if (!window.confirm(`Supprimer le plan « ${pl.titrePlan || "Plan"} »${n ? ` ? ${n} photo(s) y sont localisées : leur localisation sera retirée.` : " ?"}`)) return;
    for (const p of photosR.filter((x) => x.loc?.planId === pl.id)) await majPhoto(p, { loc: null });
    await terrain.supprimerPhoto(pl);
    setPhotos((l) => l.filter((x) => x.id !== pl.id));
    // Dernière vue aérienne supprimée : le plan de repérage automatique revient
    if (pl.bboxPlan && !plansL.some((x) => x.id !== pl.id && x.bboxPlan)) await majCourant({ options: { ...(courantRef.current.options || {}), plan: true } });
    setCourant(await terrain.lireRapport(courant.localId)); syncBientot();
  };
  // Repérages « localisation » pour l'aperçu et le PDF
  const localisations = plansL.map((pl) => ({ id: `loc_${pl.id}`, type: "localisation", photoCle: pl.cle, titre: pl.titrePlan || "", ratio: pl.ratio || 0.75, sectionId: pl.sectionId || "",
    points: photosR.filter((p) => p.loc && p.loc.planId === pl.id).map((p) => ({ x: p.loc.x, y: p.loc.y, photoCle: p.cle })) }));
  const imagesPlans = Object.fromEntries(plansL.map((pl) => [pl.cle, { url: pl.url }]));
  const { codes: codesDeso } = courant ? codesDesordres_(courant.desordres, photosOrd.filter((p) => p.actif !== false).map((p, i) => ({ num: i + 1, desordres: p.desordres }))) : { codes: new Map() };
  // Actions sur plusieurs photos sélectionnées
  const quitterSel = () => { setModeSel(false); setSelTerrain([]); };
  const selPhotos = () => photos.filter((p) => !p.estPlan && selTerrain.includes(p.id));
  const appliquerSel = async (champs) => { for (const p of selPhotos()) await majPhoto(p, champs); quitterSel(); };
  const supprimerSel = async () => {
    const l = selPhotos();
    if (!l.length || !window.confirm(`Supprimer ${l.length} photo(s) de ce rapport ?`)) return;
    for (const p of l) await terrain.supprimerPhoto(p);
    const ids = new Set(l.map((p) => p.id));
    setPhotos((x) => x.filter((p) => !ids.has(p.id)));
    setCourant(await terrain.lireRapport(courant.localId)); syncBientot(); quitterSel();
  };
  const sectionSel = async (v) => {
    if (!v) return;
    let id = v;
    if (v === "__nouvelle") { const t = window.prompt("Nom de la nouvelle section"); if (!t || !t.trim()) return; const sx = { id: `s${Date.now().toString(36)}`, titre: t.trim() }; await majCourant({ sections: [...courant.sections, sx] }); id = sx.id; }
    else if (v === "__sans") id = "";
    await appliquerSel({ sectionId: id });
  };
  // Nouvel ordre (aperçu) : ordre enregistré photo par photo
  const reordonner = async (ids) => {
    const parId = new Map(photos.map((p) => [p.id, p]));
    const nv = [];
    for (let i = 0; i < ids.length; i += 1) { const p = parId.get(ids[i]); if (!p) continue; nv.push(p.ordre === i + 1 ? p : await terrain.majPhoto(p, { ordre: i + 1 })); }
    setPhotos([...nv, ...photos.filter((p) => p.estPlan)]); setCourant(await terrain.lireRapport(courant.localId)); syncBientot();
  };

  // PDF sur place (plan IGN si le réseau est disponible)
  const genererPdf = async () => {
    const aMettre = photosOrd.filter((p) => p.actif !== false);
    if (!aMettre.length) { alert("Aucune photo."); return; }
    setPdfEnCours(true);
    try {
      await chargerPdf();
      const liste = [];
      for (let i = 0; i < aMettre.length; i += 1) {
        const p = aMettre[i];
        setTraitement(`PDF : photo ${i + 1} / ${aMettre.length}…`);
        const b = await terrain.lireBlob(p.id);
        const im = await preparerPhotoRapport_(new File([b.blob], p.nom, { type: "image/jpeg" }), 1400, resoudreDesordresFormes_(p.formes, courant.desordres, codesDeso), p.recadrage || null);
        liste.push({ ...im, id: p.id, cle: p.cle, num: i + 1, date: new Date(p.date), legende: (p.legende || "").trim(), gravite: p.gravite, sectionId: p.sectionId, format: p.format || "vignette", desordres: p.desordres, exif: p.geo ? { lat: p.geo.lat, lon: p.geo.lon, yaw: p.cap } : {} });
      }
      let plan = null;
      const pts = liste.filter((p) => p.exif.lat != null);
      const optionsPlan = { ...OPTIONS_TERRAIN_, ...(courant.options || {}) };
      if (optionsPlan.plan && navigator.onLine && pts.length) {
        setTraitement("PDF : plan de repérage…");
        const desoMap = new Map(courant.desordres.map((d) => [d.id, d]));
        plan = await preparerPlanPhotos_(pts.map((p) => ({ num: p.num, lat: p.exif.lat, lon: p.exif.lon, yaw: p.exif.yaw, gravite: graviteEffective_(p, desoMap) })), {});
      }
      const m = courant.mission;
      const mission = m || { code: "", client: courant.client, adresse: courant.adresse, codePostal: courant.codePostal, ville: courant.ville, typePrestation: courant.typePrestation };
      const infos = {
        adresse: capitalizeAddress_(`${mission.adresse ? mission.adresse.trim() + ", " : ""}${mission.codePostal || ""} ${mission.ville || ""}`.trim()),
        datesVol: fmtDate(courant.dateReleve), telepilote: "", drone: "", logoClient: null,
      };
      const options = { ...OPTIONS_TERRAIN_, ...(courant.options || {}), titre: courant.titre, intro: courant.intro || "", conclusion: courant.conclusion || "" };
      const reps = [];
      for (const r of localisations) {
        if (!r.points.length) continue;
        const pl = plansL.find((x) => x.cle === r.photoCle);
        setTraitement(`PDF : plan « ${r.titre || "Plan"} »…`);
        try { const b = await terrain.lireBlob(pl.id); const im = await preparerPhotoRapport_(new File([b.blob], pl.nom, { type: "image/jpeg" }), 2000); reps.push({ ...r, dataUrl: im.dataUrl, ratio: im.h / im.w }); } catch (e) { console.warn(e); }
      }
      if (estCharteTripode_(options)) await chargerTripode();
      const pdf = buildRapportPhotosPdf({ mission, photos: liste, options, infos, sections: courant.sections, plan, sansGps: liste.filter((p) => p.exif.lat == null).map((p) => p.num), desordres: courant.desordres, reperages: reps });
      const nom = `${mission.code ? mission.code + " - " : ""}${(courant.titre || "Rapport photos").replace(/[\\/:*?"<>|]+/g, "-")}.pdf`;
      pdf.setProperties({ title: nom.replace(/\.pdf$/, ""), author: charteRapport_(options).auteur });
      const fichier = new File([pdf.output("blob")], nom, { type: "application/pdf" });
      if (navigator.canShare && navigator.canShare({ files: [fichier] })) await navigator.share({ files: [fichier], title: nom });
      else { const a = document.createElement("a"); a.href = URL.createObjectURL(fichier); a.download = nom; a.click(); }
    } catch (e) { if (e.name !== "AbortError") alert("PDF impossible : " + e.message); }
    finally { setPdfEnCours(false); setTraitement(""); }
  };

  const terminer = async () => {
    if (!window.confirm("Terminer la visite ? Le rapport sera envoyé et pourra être poursuivi sur ordinateur (mode bureau).")) return;
    await majCourant({ termine: true });
    if (navigator.onLine) await terrain.synchroniser(courant.localId, setSync);
    fermerRapport();
  };
  const supprimerLocal = async (r) => {
    const e = etats[r.localId];
    if (!e?.aJour && !window.confirm("Ce rapport n'est pas entièrement synchronisé : des photos seront perdues. Supprimer quand même de ce téléphone ?")) return;
    if (e?.aJour && !window.confirm("Retirer ce rapport du téléphone ? Il reste disponible en mode bureau, avec ses photos sur le serveur.")) return;
    await terrain.supprimerRapportLocal(r.localId);
    rafraichirListe();
  };

  const pastilleSync = (r) => {
    const e = etats[r.localId];
    if (!e) return null;
    if (e.aJour) return <span className="tr-etat ok">✓ synchronisé</span>;
    if (r.erreur) return <span className="tr-etat err" title={r.erreur}>⚠ erreur d'envoi</span>;
    return <span className="tr-etat att">⏳ {e.attente ? `${e.attente} photo(s) à envoyer` : "à enregistrer"}</span>;
  };
  const barreEtat = (
    <div className={"tr-reseau" + (enLigne ? "" : " hors")}>
      {enLigne ? (sync.message || (sync.erreur ? `Erreur : ${sync.erreur}` : "En ligne")) : "Hors connexion — tout est enregistré sur le téléphone"}
    </div>
  );

  // Bouton retour du téléphone : ferme la page photo / l'aperçu / les désordres, puis revient à la liste
  useRetour_(!!courant, () => fermerRapport());
  useRetour_(apercu && !!courant, () => setApercu(false));
  useRetour_(desoOuvert && !!courant, () => setDesoOuvert(false));
  useRetour_(texteOuvert && !!courant, () => setTexteOuvert(false));
  useRetour_(!!fiche && !!courant, () => setFiche(null));
  useRetour_(modeSel && !!courant, () => { setModeSel(false); setSelTerrain([]); });
  useRetour_(plansOuvert && !!courant, () => setPlansOuvert(false));
  useRetour_(aerien && !!courant, () => setAerien(false));
  useRetour_(!!localiser && !!courant, () => setLocaliser(null));

  /* ----- Liste des rapports ----- */
  if (!courant) return (
    <div className="tr-app">
      <header className="tr-tete">
        <img src={import.meta.env.BASE_URL + "icon-192.png"} alt="" onClick={onAccueil} />
        <div><strong>Rapports photos</strong><span>{session.user.email}</span></div>
        <button type="button" onClick={onBureau}>Bureau</button>
        <button type="button" onClick={onAccueil}>Accueil</button>
      </header>
      {barreEtat}
      <button type="button" className="tr-gros" onClick={() => { activerBoussole_(); setNouveau(true); }}><Camera size={22} /> Nouveau rapport</button>
      {rapports.length === 0 && <p className="tr-vide">Aucun rapport sur ce téléphone. Les rapports synchronisés se retrouvent aussi en mode bureau.</p>}
      {rapports.map((r) => (
        <div key={r.localId} className="tr-carte" onClick={() => ouvrir(r)}>
          <div className="tr-carte-l1">{r.affaire ? <b className="tr-code">{r.affaire}</b> : <b className="tr-code indep">Sans n° d'affaire</b>}{r.termine && <span className="tr-etat ok">terminé</span>}<span className="tr-date">{new Date(r.majLe).toLocaleDateString("fr-FR")}</span></div>
          <strong>{r.titre}</strong>
          <span className="tr-gris">{[r.mission?.client || r.client, r.mission ? [r.mission.adresse, r.mission.ville].filter(Boolean).join(", ") : [r.adresse, r.ville].filter(Boolean).join(", ")].filter(Boolean).join(" — ")}</span>
          <div className="tr-carte-l1">{etats[r.localId] && <span className="tr-gris">{etats[r.localId].total} photo(s)</span>}{pastilleSync(r)}
            <button type="button" className="tr-suppr" onClick={(e) => { e.stopPropagation(); supprimerLocal(r); }}><Trash2 size={15} /></button>
          </div>
        </div>
      ))}
      {nouveau && <NouveauRapportTerrain onClose={() => setNouveau(false)} onCree={async (r) => { setNouveau(false); await rafraichirListe(); ouvrir(r); }} />}
    </div>
  );

  /* ----- Rapport ouvert ----- */
  const photoFiche = fiche ? photos.find((p) => p.id === fiche) : null;
  const photosVisibles = photosOrd.filter((p) => vueSec === "__toutes" || (courant.sections.some((x) => x.id === p.sectionId) ? p.sectionId : "") === vueSec);
  const titreSec = (id) => courant.sections.find((s) => s.id === id)?.titre || "";
  return (
    <div className="tr-app tr-avec-barre">
      <header className="tr-tete">
        <button type="button" className="tr-retour" onClick={fermerRapport}>‹</button>
        <div><strong>{courant.titre}</strong><span>{courant.mission ? `${courant.mission.code} — ${courant.mission.ville || ""}` : [courant.client, courant.ville].filter(Boolean).join(" — ")}</span></div>
        <button type="button" className={modeSel ? "tr-sel-actif" : ""} onClick={() => (modeSel ? quitterSel() : setModeSel(true))} disabled={!photosR.length}>{modeSel ? "Annuler" : "Sélection"}</button>
        <button type="button" onClick={() => setDesoOuvert(true)}>Désordres ({courant.desordres.length})</button>
      </header>
      {barreEtat}
      <div className="tr-infos">
        <span className={gps && !gps.perdu ? (gps.acc <= 15 ? "ok" : "moyen") : "ko"}>⌖ {gps && !gps.perdu ? `GPS ±${Math.round(gps.acc)} m` : "GPS en attente…"}</span>
        <span className={boussole_.cap != null ? "ok" : "ko"}>🧭 {boussole_.cap != null ? "boussole" : "pas de boussole"}</span>
        <span>{photosR.length} photo(s)</span>
        <button type="button" className="tr-plans-btn" onClick={() => setPlansOuvert(true)}>🗺 Plans{plansL.length ? ` (${plansL.length})` : ""}</button>
      </div>
      <button type="button" className="tr-texte-btn" onClick={() => setTexteOuvert(true)}>
        <span>📝 <b>{courant.typePrestation || "Type de rapport"}</b></span>
        <span className={courant.intro?.trim() ? "ok" : ""}>Intro {courant.intro?.trim() ? "✓" : "—"}</span>
        <span className={courant.conclusion?.trim() ? "ok" : ""}>Conclusion {courant.conclusion?.trim() ? "✓" : "—"}</span>
      </button>
      <div className="tr-sections">
        {(() => {
          const nb = (id) => photosR.filter((p) => (courant.sections.some((x) => x.id === p.sectionId) ? p.sectionId : "") === id).length;
          // toucher une section : affiche ses photos (et les prochaines photos y iront) ;
          // en mode Sélection, y range les photos sélectionnées
          const choisir = async (id) => {
            if (modeSel && selTerrain.length) await appliquerSel({ sectionId: id });
            setVueSec(id); setSection(id);
          };
          return <>
            <button type="button" className={vueSec === "__toutes" ? "actif" : ""} onClick={() => setVueSec("__toutes")}>Toutes <i>{photosR.length}</i></button>
            {courant.sections.map((x) => <button key={x.id} type="button" className={vueSec === x.id ? "actif" : ""} onClick={() => choisir(x.id)}>{x.titre} <i>{nb(x.id)}</i></button>)}
            <button type="button" className={vueSec === "" ? "actif" : ""} onClick={() => choisir("")}>Sans section <i>{nb("")}</i></button>
          </>;
        })()}
        <select value="" onChange={async (e) => {
          const v = e.target.value; let titre = v;
          if (v === "__autre") { titre = (window.prompt("Nom de la section") || "").trim(); if (!titre) return; }
          const id = await ajouterSection(titre);
          if (id) { if (modeSel && selTerrain.length) await appliquerSel({ sectionId: id }); setVueSec(id); }
        }}>
          <option value="">+ Section</option>
          {SECTIONS_SUGGEREES.filter((t) => !courant.sections.some((s) => s.titre === t)).map((t) => <option key={t} value={t}>{t}</option>)}
          <option value="__autre">Autre…</option>
        </select>
      </div>
      <p className="tr-gris tr-aide">{modeSel ? (selTerrain.length ? <>Touchez une section pour y ranger <b>{selTerrain.length} photo(s)</b></> : "Touchez les photos à sélectionner") : <>Les prochaines photos iront dans : <b>{titreSec(section) || "Sans section"}</b></>}</p>
      <div className="tr-grille">
        {photosVisibles.map((p) => {
          const g = graviteInfo_(graviteEffective_(p, new Map(courant.desordres.map((d) => [d.id, d]))));
          const n = p.actif === false ? "✕" : photosOrd.filter((x) => x.actif !== false).indexOf(p) + 1;
          return (
            <button key={p.id} type="button" className={"tr-vign" + (p.actif === false ? " tr-vign-off" : "") + (modeSel && selTerrain.includes(p.id) ? " tr-vign-sel" : "") + (!modeSel && surligne === p.id ? " tr-vign-touchee" : "")}
              onClick={() => {
                if (modeSel) { setSelTerrain((l) => (l.includes(p.id) ? l.filter((x) => x !== p.id) : [...l, p.id])); return; }
                // double toucher : ouvre la page de la photo ; simple toucher : la repère seulement
                const d = dernierToucher.current, now = Date.now();
                if (d.id === p.id && now - d.t < 450) { dernierToucher.current = { id: null, t: 0 }; setSurligne(null); setFicheRapide(false); setFiche(p.id); return; }
                dernierToucher.current = { id: p.id, t: now }; setSurligne(p.id);
              }} style={g ? { outline: `3px solid ${g.css}` } : {}}>
              {!vignettes[p.id] ? <span className="rapport-conv">…</span>
                : p.formes?.length || p.recadrage ? <PhotoAnnotee url={vignettes[p.id].vignette} formes={p.formes} desordres={courant.desordres} codes={codesDeso} maxPx={420} recadrage={p.recadrage} style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
                : <img src={vignettes[p.id].vignette} alt="" />}
              <b>{n}</b>
              {modeSel && <span className={"tr-coche-sel" + (selTerrain.includes(p.id) ? " on" : "")}>{selTerrain.includes(p.id) ? "✓" : ""}</span>}
              <span className="tr-vign-badges">{p.legende ? "✎" : ""}{(p.desordres || []).map((id) => codesDeso.get(id)).filter(Boolean).join(" ")}{p.stockId ? "" : " ⏳"}</span>
              {p.sectionId && <i>{titreSec(p.sectionId)}</i>}
            </button>
          );
        })}
      </div>
      {traitement && <div className="tr-toast"><Loader2 size={14} className="spin" /> {traitement}</div>}
      {modeSel ? (
      <div className="tr-barre tr-barre-sel">
        <div className="tr-sel-l1">
          <strong>{selTerrain.length} sélectionnée(s)</strong>
          <button type="button" onClick={() => setSelTerrain(photosVisibles.every((p) => selTerrain.includes(p.id)) ? [] : photosVisibles.map((p) => p.id))}>{photosVisibles.length && photosVisibles.every((p) => selTerrain.includes(p.id)) ? "Aucune" : "Tout"}</button>
        </div>
        <div className="tr-sel-l2">
          <select value="" disabled={!selTerrain.length} onChange={(e) => sectionSel(e.target.value)}>
            <option value="">Section…</option>
            {courant.sections.map((x) => <option key={x.id} value={x.id}>{x.titre}</option>)}
            <option value="__sans">Sans section</option>
            <option value="__nouvelle">+ Nouvelle section…</option>
          </select>
          <select value="" disabled={!selTerrain.length} onChange={(e) => { if (e.target.value) appliquerSel({ gravite: e.target.value === "__aucune" ? "" : e.target.value }); }}>
            <option value="">Gravité…</option>
            <option value="__aucune">Aucune</option>
            {GRAVITES_PHOTO.map((g) => <option key={g.id} value={g.id}>{g.label}</option>)}
          </select>
          <button type="button" disabled={!selTerrain.length} onClick={() => appliquerSel({ actif: false })}>Exclure</button>
          <button type="button" className="danger" disabled={!selTerrain.length} onClick={supprimerSel}><Trash2 size={16} /></button>
        </div>
      </div>
      ) : (
      <div className="tr-barre">
        <button type="button" onClick={() => prendre(true)} title="Ajouter depuis la galerie"><ImageIcon size={22} /><span>Galerie</span></button>
        <button type="button" className="tr-declencheur" onClick={() => prendre(false)} disabled={!!traitement}><Camera size={30} /></button>
        <button type="button" onClick={() => setApercu(true)} disabled={!photosR.length}><Eye size={22} /><span>Aperçu</span></button>
        <button type="button" onClick={genererPdf} disabled={pdfEnCours || !photosR.length}><FileText size={22} /><span>PDF</span></button>
        <button type="button" onClick={terminer}><Check size={22} /><span>Terminer</span></button>
      </div>
      )}
      <input ref={inputPhoto} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { recevoir(e.target.files, false); e.target.value = ""; }} />
      <input ref={inputGalerie} type="file" accept="image/*" multiple hidden onChange={(e) => { recevoir(e.target.files, true); e.target.value = ""; }} />

      {apercu && (
        <ApercuTerrain rapport={courant} photos={photosOrd} vignettes={vignettes} localisations={localisations} imagesPlans={imagesPlans} majPhoto={majPhoto} majRapport={majCourant} reordonner={reordonner}
          onOuvrir={(id) => { setFicheRapide(false); setFiche(id); }} onFermer={() => setApercu(false)} onPdf={genererPdf} pdfEnCours={pdfEnCours} />
      )}
      {photoFiche && (
        <PagePhotoTerrain p={photoFiche} rapide={ficheRapide} onMajDesordre={(id, ch) => majCourant({ desordres: courantRef.current.desordres.map((x) => (x.id === id ? { ...x, ...ch } : x)) })} onLocaliser={() => setLocaliser(photoFiche.id)} titrePlanLoc={plansL.find((x) => x.id === photoFiche.loc?.planId)?.titrePlan || ""} num={photosOrd.indexOf(photoFiche) + 1} total={photosOrd.length} url={vignettes[photoFiche.id]?.photo} rapport={courant} codes={codesDeso}
          onMaj={(champs) => majPhoto(photoFiche, champs)} onFermer={() => setFiche(null)}
          onNav={(d) => { const i = photosOrd.indexOf(photoFiche) + d; if (photosOrd[i]) setFiche(photosOrd[i].id); }}
          onNouveauDesordre={(t) => creerDesordre(t, photoFiche)} onCreerDesordre={(t) => creerDesordre(t, null)} onPhotoSuivante={() => prendre(false)}
          onSupprimer={async () => { if (!window.confirm("Supprimer cette photo ?")) return; await terrain.supprimerPhoto(photoFiche); setFiche(null); setPhotos((l) => l.filter((x) => x.id !== photoFiche.id)); setCourant(await terrain.lireRapport(courant.localId)); syncBientot(); }} />
      )}
      {annoter && (() => {
        const p = photos.find((x) => x.id === annoter);
        return p ? <AnnotationPhotoModal photo={{ url: vignettes[p.id]?.photo, file: { name: `Photo ${photos.indexOf(p) + 1}` }, formes: p.formes }} onClose={() => setAnnoter(null)} onSave={async (formes) => { await majPhoto(p, { formes }); setAnnoter(null); }} /> : null;
      })()}
      {localiser && (() => {
        const ph = photos.find((x) => x.id === localiser);
        if (!ph) return null;
        const nums = photosOrd.filter((x) => x.actif !== false).map((x, i) => ({ id: x.id, num: i + 1, loc: x.loc }));
        const numero = nums.find((x) => x.id === ph.id)?.num || "•";
        return <LocalisationPlan key={plansL.length} plans={plansL} photo={ph} numero={numero} numeros={nums} planInitial={ph.loc?.planId || dernierPlan}
          onAjouterPlan={(fichier) => (fichier === null ? setPlansOuvert(true) : fichier === "aerien" ? setAerien(true) : ajouterPlan(fichier))} onFermer={() => setLocaliser(null)}
          onValider={async (loc) => {
            const pl = loc ? plansL.find((x) => x.id === loc.planId) : null;
            // photo localisée sur un plan : rangée dans la section de ce plan
            await majPhoto(ph, { loc, ...(pl && pl.sectionId && courant.sections.some((x) => x.id === pl.sectionId) ? { sectionId: pl.sectionId } : {}) });
            if (loc) setDernierPlan(loc.planId);
            setLocaliser(null);
          }} />;
      })()}
      {plansOuvert && (
        <div className="tr-feuille tr-plans">
          <div className="tr-feuille-tete"><strong>Plans de localisation</strong><button type="button" onClick={() => setPlansOuvert(false)}>OK</button></div>
          <p className="tr-gris">Plan d'évacuation, plan de niveau, façade… Chaque photo peut ensuite être placée sur un plan (bouton 📍 Localiser de la photo).</p>
          {plansL.map((pl) => (
            <div key={pl.id} className="tr-plan-ligne">
              {vignettes[pl.id] && <img src={vignettes[pl.id].vignette} alt="" />}
              <div>
                <input value={pl.titrePlan || ""} placeholder="Nom du plan" onChange={(e) => { const v = e.target.value; setPhotos((l) => l.map((x) => (x.id === pl.id ? { ...x, titrePlan: v } : x))); }} onBlur={(e) => majPhoto(photos.find((x) => x.id === pl.id), { titrePlan: e.target.value.trim() })} />
                <select value={pl.sectionId || ""} onChange={async (e) => {
                  let v = e.target.value;
                  if (v === "__nouvelle") v = await sectionPourPlan(pl.titrePlan || "Plan");
                  await majPhoto(photos.find((x) => x.id === pl.id), { sectionId: v });
                  // les photos déjà localisées sur ce plan suivent
                  if (v) for (const p of photosR.filter((x) => x.loc?.planId === pl.id)) await majPhoto(p, { sectionId: v });
                }}>
                  <option value="">Section : aucune</option>
                  {courant.sections.map((x) => <option key={x.id} value={x.id}>Section : {x.titre}</option>)}
                  <option value="__nouvelle">+ Section « {pl.titrePlan || "Plan"} »</option>
                </select>
                <span className="tr-gris">{photosR.filter((p) => p.loc?.planId === pl.id).length} photo(s) localisée(s)</span>
              </div>
              <button type="button" onClick={() => supprimerPlan(pl)}><Trash2 size={15} /></button>
            </div>
          ))}
          <button type="button" className="tr-gros" onClick={() => setAerien(true)}>🛰 Vue aérienne {[courant.adresse, courant.ville].some((x) => (x || "").trim()) ? "de l'adresse" : "de ma position"}</button>
          <button type="button" className="tr-gros tr-gros-clair" onClick={() => ajouterPlan(false)}><Camera size={18} /> Photographier un plan</button>
          <button type="button" className="tr-gros tr-gros-clair" onClick={() => ajouterPlan(true)}><ImageIcon size={18} /> Importer une image</button>
        </div>
      )}
      {aerien && courant && (
        <VueAerienne adresse={[courant.adresse, [courant.codePostal, courant.ville].filter(Boolean).join(" ")].filter((x) => (x || "").trim()).join(", ")} gps={gps}
          onFermer={() => setAerien(false)}
          onValider={async (blob, bbox) => { setAerien(false); await recevoirPlan([new File([blob], "vue-aerienne.jpg", { type: "image/jpeg" })], { titre: "Vue aérienne", bbox }); }} />
      )}
      <input ref={inputPlanPhoto} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { recevoirPlan(e.target.files); e.target.value = ""; }} />
      <input ref={inputPlanFichier} type="file" accept="image/*" multiple hidden onChange={(e) => { recevoirPlan(e.target.files); e.target.value = ""; }} />
      {texteOuvert && <FeuilleTexteRapport rapport={courant} onMaj={(ch) => majCourant(ch)} onFermer={() => setTexteOuvert(false)} />}
      {desoOuvert && (
        <div className="tr-feuille">
          <div className="tr-feuille-tete"><strong>Désordres</strong><button type="button" onClick={() => setDesoOuvert(false)}>Fermer</button></div>
          {courant.desordres.length === 0 && <p className="tr-gris">Aucun désordre. Crée-les depuis une photo ou ici.</p>}
          {courant.desordres.map((d) => (
            <div key={d.id} className="tr-deso">
              <b className="tr-code" style={{ background: graviteInfo_(d.gravite)?.css || "#143c6e" }}>{codesDeso.get(d.id)}</b>
              <input value={d.titre} list="deso-sugg-terrain" placeholder="Intitulé" onChange={(e) => majCourant({ desordres: courant.desordres.map((x) => (x.id === d.id ? { ...x, titre: e.target.value } : x)) })} />
              <select value={d.gravite} onChange={(e) => majCourant({ desordres: courant.desordres.map((x) => (x.id === d.id ? { ...x, gravite: e.target.value } : x)) })}>
                <option value="">—</option>{GRAVITES_PHOTO.map((g) => <option key={g.id} value={g.id}>{g.label}</option>)}
              </select>
              <button type="button" onClick={async () => { if (!window.confirm("Supprimer ce désordre ?")) return; await majCourant({ desordres: courant.desordres.filter((x) => x.id !== d.id) }); for (const p of photos.filter((x) => (x.desordres || []).includes(d.id))) await majPhoto(p, { desordres: p.desordres.filter((x) => x !== d.id) }); }}><Trash2 size={15} /></button>
            </div>
          ))}
          <button type="button" className="tr-gros" onClick={() => creerDesordre("")}><Plus size={18} /> Nouveau désordre</button>
          <datalist id="deso-sugg-terrain">{DESORDRES_COURANTS.map((t) => <option key={t} value={t} />)}</datalist>
        </div>
      )}
    </div>
  );
}

function NouveauRapportTerrain({ onClose, onCree }) {
  const [titre, setTitre] = useState("Rapport photographique");
  const [type, setType] = useState("");
  const [affaire, setAffaire] = useState("");
  const [client, setClient] = useState(""), [adresse, setAdresse] = useState(""), [ville, setVille] = useState(""), [cp, setCp] = useState("");
  const [busy, setBusy] = useState(false);
  const creer = async () => {
    setBusy(true);
    const mod = modeleRapport_(type, { client, adresse, codePostal: cp, ville });
    const r = await terrain.creerRapport({ titre, affaire: affaire.trim(), client, adresse, codePostal: cp, ville, typePrestation: type.trim(), intro: mod?.intro || "", conclusion: mod?.conclusion || "" });
    onCree(r);
  };
  return (
    <div className="tr-feuille">
      <div className="tr-feuille-tete"><strong>Nouveau rapport</strong><button type="button" onClick={onClose}>Annuler</button></div>
      <div className="tr-champ">Type de rapport<ChoixTypeRapport classe="tr" value={type} onChange={(t) => { setType(t); const mod = modeleRapport_(t); if (mod && titresModeles_().includes(titre)) setTitre(mod.titre); else if (!mod && titresModeles_().slice(1).includes(titre)) setTitre("Rapport photographique"); }} /></div>
      <label className="tr-champ">Titre<input value={titre} onChange={(e) => setTitre(e.target.value)} /></label>
      <label className="tr-champ">N° d'affaire<input value={affaire} onChange={(e) => setAffaire(e.target.value)} placeholder="Ex : 23190" inputMode="numeric" /></label>
      <label className="tr-champ">Client<input value={client} onChange={(e) => setClient(e.target.value)} /></label>
      <label className="tr-champ">Adresse<input value={adresse} onChange={(e) => setAdresse(e.target.value)} /></label>
      <div style={{ display: "flex", gap: 8 }}>
        <label className="tr-champ" style={{ width: 100 }}>CP<input value={cp} onChange={(e) => setCp(e.target.value)} inputMode="numeric" /></label>
        <label className="tr-champ" style={{ flex: 1 }}>Ville<input value={ville} onChange={(e) => setVille(e.target.value)} /></label>
      </div>
      <button type="button" className="tr-gros" disabled={busy} onClick={creer}><Camera size={20} /> Commencer la visite</button>
    </div>
  );
}


