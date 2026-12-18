"""Habitat, variantes 13 à 24 (voir batiments2.py). Chaque fonction dessine la variante v (0 à 11)."""
from batiments import *  # noqa: F401,F403  primitives, palette P, C, Z0, FH, S…
from batiments import C, P, Z0, FH  # noqa: F401


def r1c(v, rnd):
    """Maisons (niveau 1), sur un lot de 16 × 16 m.
    0 longère bretonne en granit gris, ardoise, lucarnes, hortensias (haie)
    1 maison alsacienne à colombages colorés (crépi rose ou jaune), toit très raide de tuiles plates
    2 bastide provençale carrée, crépi ocre clair, tuiles canal, platane et allée de gravier
    3 maison landaise : colombages, crépi blanc, toit bas à large débord, pins (cyprès)
    4 maison de pêcheur de l'île de Ré : blanche, volets vert d'eau, toit de tuiles canal bas, rose trémière
    5 corps de ferme en U autour d'une cour (pierre, tuiles mécaniques), tas de foin
    6 maison en pierres dorées du Beaujolais, R+1, tuiles canal, vigne (rangs verts)
    7 maison à ossature bois contemporaine, toit monopente avec panneaux solaires (bleu foncé)
    8 pavillon de lotissement années 90 : crépi saumon, tuiles mécaniques, garage accolé, trampoline/piscine hors-sol
    9 maison de garde-barrière / maison de bourg en brique et pierre, petit toit d'ardoise
    10 maison cévenole en schiste (gris foncé), lauzes (ardoise sombre), terrasses
    11 maison avec pigeonnier du Sud-Ouest : corps crépi, tour carrée à toit pointu en tuiles
    """
    raise NotImplementedError


def r2c(v, rnd):
    """Petits collectifs et maisons de ville (niveau 2), lot pavé ou jardin.
    0 rangée de maisons de corons en brique, mitoyennes, petits jardins devant
    1 immeuble strasbourgeois à pans de bois R+3, toit très raide à lucarnes
    2 immeuble niçois R+3, façade rouge-ocre, volets verts, toit de tuiles canal bas
    3 immeuble de canuts lyonnais R+4, crépi jaune pâle, hautes fenêtres serrées
    4 villa Art nouveau en brique et pierre, bow-window, toit d'ardoise à épis
    5 petit HLM des années 50 en brique R+3, toit de tuiles à quatre pans
    6 maisons en bande contemporaines, enduit blanc, bardage bois, toits plats
    7 échoppes bordelaises : deux maisons basses en pierre blonde, toit caché derrière un parapet
    8 résidence étudiante R+4, bardage de couleurs vives par travées, toit plat
    9 immeuble à coursives extérieures R+3, béton clair, garde-corps métal
    10 immeuble de bourg breton en granit R+2, ardoise, lucarnes
    11 cité-jardin : deux maisons jumelles crépies, toit de tuiles, jardins et haies
    """
    raise NotImplementedError


def r3c(v, rnd):
    """Grands immeubles (niveau 3), lot pavé ou jardin.
    0 tour cylindrique de logements des années 70, balcons arrondis
    1 immeuble pyramide à gradins façon station balnéaire (balcons blancs en escalier)
    2 haussmannien d'angle à dôme d'ardoise
    3 immeuble Perret en béton classique (Le Havre), R+7, trame régulière, toit plat
    4 tour de logements récente en bois, R+10, balcons
    5 barre de grand ensemble en L, R+9, loggias
    6 immeuble coloré récent façon Confluence, volumes décalés, R+8
    7 tour en croix / étoile (plan en plusieurs ailes), R+12
    8 HBM parisien des années 30 en brique rouge R+7, bow-windows, cour
    9 tour aux jardins suspendus : balcons plantés d'arbres, R+12
    10 résidence seniors R+5, enduit crème, toit de tuiles, jardin
    11 immeuble de grande hauteur années 60 en mur-rideau, R+15
    """
    raise NotImplementedError
