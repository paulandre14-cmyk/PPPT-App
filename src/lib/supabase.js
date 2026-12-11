import { createClient } from "@supabase/supabase-js";

// Projet Supabase de l'agence (« pppt ») : même session que le module PPPT (même stockage du navigateur)
const SB_URL = "https://uthcyaoumtomcphqzdoa.supabase.co";
const SB_KEY = "sb_publishable_4Xl9xeEHJzAkAniNfcVDrg_ENuLBwQR";

export const supabase = createClient(SB_URL, SB_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: "implicit" },
});
