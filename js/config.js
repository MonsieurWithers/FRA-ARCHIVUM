// =====================================================================
//  CONFIGURATION — à remplir une seule fois (voir README.md, étape 3)
// =====================================================================

export const SUPABASE_URL = 'https://bgwypytjxectiwuekqhr.supabase.co';
export const SUPABASE_ANON_KEY = 'sb_publishable_NWJqn4D3EZ2n5KqN2zlAJg_AWe9ST2m';

// Domaine technique des comptes : l'identifiant "mulder" devient
// "mulder@fra.example.com" côté Supabase. Ne pas changer après création des comptes.
export const EMAIL_DOMAIN = 'fra.example.com';

// Nom du système affiché sur le site
export const SYSTEM_NAME = 'ARCHIVUM';
export const AGENCY_NAME = 'Federal Research Agency';
export const CHARTER = 'Warden Act (1951)';

// Divisions de l'Agence (le code est stocké en base, ne pas le modifier ensuite)
export const DIVISIONS = [
  { code: 'DIR', name: 'Bureau du Directeur',                             chief: 'Directeur' },
  { code: 'RES', name: 'Division de Recherche',                           chief: 'Sous-Directeur' },
  { code: 'OPS', name: 'Division Opérationnelle',                         chief: 'Sous-Directeur' },
  { code: 'DIA', name: 'Division des Investigations et Acquisitions',     chief: 'Sous-Directeur' },
  { code: 'DNP', name: 'Division de Désinformation et Narration Publique', chief: 'Sous-Directeur' },
  { code: 'SAI', name: 'Division de la Sécurité et des Affaires Internes', chief: 'Sous-Directeur' },
  { code: 'ADM', name: 'Division Administrative',                         chief: 'Sous-Directeur' },
];

// Statuts proposés pour les agents (texte libre possible)
export const AFFILIATIONS = [
  'Personnel permanent', 'Contractuel externe — ex-FBI', 'Contractuel externe — ex-CIA',
  'Contractuel externe — ex-U.S. Marshals', 'Contractuel externe — ex-Rangers', 'Contractuel externe — ex-SWAT',
  'Chercheur civil', 'Personnel administratif civil',
];

// Nombre maximum de comptes joueurs (les comptes MJ ne comptent pas).
// Si tu changes ce nombre, change aussi la valeur dans supabase/schema.sql (fonction check_agent_limit).
export const MAX_AGENTS = 4;

// Niveaux d'accréditation (0 à 5) — libellés modifiables.
// Couleurs : nuances de gris (sobre). Pour revenir au code couleur officiel américain :
//   vert #007a33 · violet #502b85 · bleu #0033a0 · rouge #c8102e · orange #ff8c00 (texte noir) · jaune #fce83a (texte noir)
// marking = mention complète affichée dans les bandeaux.
export const LEVELS = [
  { name: 'NON CLASSIFIÉ',        short: 'U',    color: '#6d6d6d', fg: '#ffffff', marking: 'NON CLASSIFIÉ' },
  { name: 'DIFFUSION RESTREINTE', short: 'DR',   color: '#5c5c5c', fg: '#ffffff', marking: 'NON CLASSIFIÉ // USAGE OFFICIEL RESTREINT' },
  { name: 'CONFIDENTIEL',         short: 'C',    color: '#4a4a4a', fg: '#ffffff', marking: 'CONFIDENTIEL // FRA' },
  { name: 'SECRET',               short: 'S',    color: '#363636', fg: '#ffffff', marking: 'SECRET // WARDEN // NOFORN' },
  { name: 'TRÈS SECRET',          short: 'TS',   color: '#222222', fg: '#ffffff', marking: 'TRÈS SECRET // WARDEN // NOFORN' },
  { name: 'OBSCURUM',             short: 'TS/O', color: '#000000', fg: '#ffffff', marking: 'TRÈS SECRET // WARDEN-OBSCURUM // ORCON // NOFORN' },
];

// Catégories proposées pour les dossiers (tu peux en saisir d'autres)
export const CATEGORIES = [
  "Rapport d'incident", 'Entité', 'Artefact', 'Site', 'Personnel',
  'Protocole', 'Transcription', 'Mémo interne', 'Ordre de mission',
];
