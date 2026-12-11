// Appli Tripode : accueil, connexion, module PPPT (page autonome) et module Rapports photos (bureau + terrain)
import React, { useEffect, useState, useCallback } from "react";
import { Camera, ClipboardList, FileText, LogOut, Monitor, Plus, Trash2, Loader2, RefreshCw } from "lucide-react";
import { supabase } from "./lib/supabase";
import * as api from "./rapports/api";
import { RapportPhotosModal, TerrainApp, chargerTripode, useRetour_, synchroModeles_ } from "./rapports/Rapports.jsx";

const BASE = import.meta.env.BASE_URL;
const estMobile = () => window.matchMedia("(pointer: coarse)").matches && Math.min(window.innerWidth, window.innerHeight) < 820;
const CLE_ECRAN = "tripode-ecran";

function Connexion() {
  const [email, setEmail] = useState("");
  const [etat, setEtat] = useState("");
  const envoyer = async (e) => {
    e.preventDefault();
    setEtat("Envoi…");
    const { error } = await supabase.auth.signInWithOtp({ email: email.trim(), options: { emailRedirectTo: window.location.origin + BASE } });
    setEtat(error ? "Erreur : " + error.message : "Lien envoyé : ouvre-le sur cet appareil, dans ce navigateur.");
  };
  return (
    <div className="tp-connexion">
      <form className="tp-carte-connexion" onSubmit={envoyer}>
        <img src={BASE + "pppt/logo.png"} alt="Tripode Architecture" className="tp-logo-connexion" />
        <h2>Connexion</h2>
        <p>Saisis ton adresse de l'agence : tu reçois un lien de connexion par mail.</p>
        <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="prenom.nom@tripode.archi" autoFocus />
        <button className="btn-primary" type="submit">Recevoir le lien</button>
        {etat && <p className="tp-etat">{etat}</p>}
      </form>
    </div>
  );
}

function Accueil({ session, ouvrir }) {
  return (
    <div className="tp-accueil">
      <header className="tp-tete">
        <img src={BASE + "pppt/logo.png"} alt="Tripode Architecture" />
        <span className="tp-user">{session.user.email}</span>
        <button className="btn-ghost btn-small" onClick={() => { if (window.confirm("Se déconnecter ? Les données non synchronisées restent sur l'appareil.")) supabase.auth.signOut(); }}><LogOut size={14} /> Déconnexion</button>
      </header>
      <div className="tp-modules">
        <a className="tp-module" href={BASE + "pppt/"}>
          <ClipboardList size={30} />
          <strong>PPPT</strong>
          <span>Relevés de terrain pour les plans pluriannuels de travaux</span>
        </a>
        <button className="tp-module" onClick={() => ouvrir(estMobile() ? "terrain" : "rapports")}>
          <Camera size={30} />
          <strong>Rapports photos</strong>
          <span>Visite sur site, désordres, plans de localisation et rapport PDF à la charte Tripode</span>
        </button>
      </div>
      <p className="tp-version">Version du {new Date(__BUILD_DATE__).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })}</p>
    </div>
  );
}

// Mode bureau : liste des rapports enregistrés sur le serveur
function RapportsBureau({ ouvrir }) {
  const [liste, setListe] = useState(null);
  const [erreur, setErreur] = useState("");
  const [ouvert, setOuvert] = useState(null); // rapport chargé, ou {} pour un nouveau
  const [q, setQ] = useState("");
  const charger = useCallback(async () => {
    setErreur("");
    try { setListe(await api.listerRapports()); } catch (e) { setErreur(e.message); setListe([]); }
  }, []);
  useEffect(() => { charger(); }, [charger]);
  const ouvrirRapport = async (r) => {
    try { setOuvert(await api.lireRapport(r.id)); } catch (e) { alert("Erreur : " + e.message); }
  };
  const supprimer = async (r) => {
    if (!window.confirm(`Supprimer définitivement le rapport « ${r.titre} »${r.affaire ? ` (${r.affaire})` : ""} et ses photos du serveur ?`)) return;
    try { await api.supprimerRapport(r.id); charger(); } catch (e) { alert("Erreur : " + e.message); }
  };
  const filtres = (liste || []).filter((r) => !q || [r.affaire, r.titre, r.client, r.adresse, r.ville].join(" ").toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="tp-bureau">
      <header className="tp-tete">
        <button className="tp-lien-logo" onClick={() => ouvrir("accueil")} title="Accueil"><img src={BASE + "pppt/logo.png"} alt="Tripode Architecture" /></button>
        <h1>Rapports photos</h1>
        <input className="tp-recherche" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Rechercher : affaire, client, ville…" />
        <button className="btn-ghost btn-small" onClick={charger} title="Actualiser"><RefreshCw size={14} /></button>
        <button className="btn-ghost btn-small" onClick={() => ouvrir("terrain")}><Camera size={14} /> Mode terrain</button>
        <button className="btn-primary" onClick={() => setOuvert({})}><Plus size={15} /> Nouveau rapport</button>
      </header>
      {erreur && <p className="tp-erreur">Lecture impossible : {erreur}</p>}
      {liste === null ? <p className="tp-vide"><Loader2 size={16} className="spin" /> Chargement…</p>
        : !filtres.length ? <p className="tp-vide">{liste.length ? "Aucun rapport ne correspond." : "Aucun rapport pour l'instant. Crée-le ici, ou sur site avec le mode terrain."}</p>
          : (
            <table className="tp-table">
              <thead><tr><th>Affaire</th><th>Rapport</th><th>Client</th><th>Adresse</th><th>Photos</th><th>Modifié le</th><th /></tr></thead>
              <tbody>
                {filtres.map((r) => (
                  <tr key={r.id} onClick={() => ouvrirRapport(r)}>
                    <td className="mono">{r.affaire || "—"}</td>
                    <td><FileText size={13} /> {r.titre}</td>
                    <td>{r.client || "—"}</td>
                    <td>{[r.adresse, r.codePostal, r.ville].filter(Boolean).join(" ") || "—"}</td>
                    <td>{r.nbPhotos}</td>
                    <td>{r.updatedAt ? new Date(r.updatedAt).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" }) : ""}</td>
                    <td><button className="icon-btn" title="Supprimer" onClick={(e) => { e.stopPropagation(); supprimer(r); }}><Trash2 size={14} /></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
      {ouvert && <RapportPhotosModal rapport={ouvert} onClose={() => { setOuvert(null); charger(); }} onSaved={() => {}} />}
    </div>
  );
}

export default function App() {
  const [session, setSession] = useState(undefined);
  const [ecran, setEcranEtat] = useState(() => { try { return sessionStorage.getItem(CLE_ECRAN) || "accueil"; } catch { return "accueil"; } });
  const setEcran = (e) => { setEcranEtat(e); try { sessionStorage.setItem(CLE_ECRAN, e); } catch { /* ignore */ } };
  // Bouton retour du téléphone dans un module : retour à l'accueil (et non sortie de l'appli)
  useRetour_(!!session && ecran !== "accueil", () => setEcran("accueil"));
  useEffect(() => {
    chargerTripode().catch(() => {});
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);
  // Modèles de texte de l'agence : chargés à la connexion et au retour du réseau
  useEffect(() => {
    if (!session) return undefined;
    synchroModeles_();
    window.addEventListener("online", synchroModeles_);
    return () => window.removeEventListener("online", synchroModeles_);
  }, [session?.user?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (session === undefined) return <div className="tp-vide"><Loader2 size={18} className="spin" /></div>;
  if (!session) return <Connexion />;
  if (ecran === "terrain") return <TerrainApp session={session} onAccueil={() => setEcran("accueil")} onBureau={() => setEcran("rapports")} />;
  if (ecran === "rapports") return <RapportsBureau ouvrir={setEcran} />;
  return <Accueil session={session} ouvrir={setEcran} />;
}
