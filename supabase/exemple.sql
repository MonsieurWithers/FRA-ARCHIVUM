-- Contenu d'exemple (optionnel) : 3 dossiers pour tester le site.
-- À lancer APRÈS schema.sql, dans Supabase > SQL Editor.

with d as (
  insert into public.documents (code, title, category, division, clearance, published, listed, sort_order)
  values ('ADM-0001', 'Note d''orientation à l''attention du personnel nouvellement affecté', 'Mémo interne', 'ADM', 0, true, true, 1)
  returning id
)
insert into public.document_contents (document_id, summary, body)
select id, 'Règles générales applicables à tout agent affecté à la Federal Research Agency.', '# Objet
Vous avez été affecté à la **Federal Research Agency**. La présente note précise les obligations qui s''imposent à vous dès votre prise de fonction.

## Obligations
- Votre accès à l''information est strictement limité à votre niveau d''habilitation et au besoin d''en connaître.
- Toute consultation d''archives est consignée par la Division de la Sécurité et des Affaires Internes.
- Votre accord de non-divulgation est à durée illimitée. Il survit à la fin de votre affectation.
- Vous serez convoqué à des évaluations psychométriques périodiques. Toute absence sera signalée.

## Organisation de l''Agence
L''Agence est placée sous l''autorité d''un Directeur. Chaque division est dirigée par un Sous-Directeur qui ne rend compte qu''au Directeur.

> Toute question relative à la nature de vos missions doit être adressée à votre supérieur hiérarchique direct, et à lui seul.

{{Bienvenue parmi nous. — Service du personnel}}'
from d;

with d as (
  insert into public.documents (code, title, category, division, clearance, published, listed, sort_order)
  values ('DIA-0147', 'Rapport d''incident — Motel Starlight, chambre 14', 'Rapport d''incident', 'DIA', 2, true, true, 2)
  returning id
)
insert into public.document_contents (document_id, summary, body)
select id, 'Disparition de trois clients en 48 heures. Phénomène de boucle temporelle suspecté. Couverture : fuite de monoxyde de carbone (DNP).', '# Résumé
Entre le 3 et le 5 mars, trois clients ont réservé la chambre 14. Aucun n''a été revu. Le registre porte leurs signatures **à des dates qui n''ont pas encore eu lieu**.

## Constatations
- Horloge murale bloquée sur 03:14
- Odeur d''ozone persistante
- Agent contractuel [[Harold Kessler]] (ex-FBI) : maux de tête, perte de mémoire de 40 minutes

> 03:14 — KESSLER : La porte est fermée de l''intérieur.
> 03:14 — KESSLER : La porte est fermée de l''intérieur.

## Mesures prises
Récit de couverture transmis à la Division de Désinformation et Narration Publique : intoxication au monoxyde de carbone. L''agent Kessler est placé en observation par la SAI.

---
Statut : **CONFINEMENT EN COURS**'
from d;

with d as (
  insert into public.documents (code, title, category, division, clearance, published, listed, sort_order)
  values ('DIR-0007', 'Directive 7 — Application de la section 9 du Warden Act', 'Protocole', 'DIR', 5, true, true, 3)
  returning id
)
insert into public.document_contents (document_id, summary, body)
select id, '', '# Directive 7
En cas de [[manifestation de classe Omega]] sur le territoire national, le Directeur est autorisé à [[procéder à la neutralisation du site]] sans notification préalable au Conseil de sécurité nationale.

L''exécution est confiée à l''unité [[T.B.E.]]. Aucune trace administrative ne sera conservée.'
from d;

-- Code d'accès dérogatoire du dossier DIR-0007 : "paperclip"
insert into public.document_secrets (document_id, password)
select id, 'paperclip' from public.documents where code = 'DIR-0007'
on conflict (document_id) do update set password = excluded.password;
