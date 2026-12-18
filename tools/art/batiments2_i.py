"""Industrie, variantes 13 à 24 (voir batiments2.py). Chaque fonction dessine la variante v (0 à 11)."""
from batiments import *  # noqa: F401,F403
from batiments import C, P, Z0, FH  # noqa: F401
import math  # noqa: F401


def i1c(v, rnd):
    """Petite industrie et artisanat (niveau 1), lot de cour.
    0 forge / ferronnerie : petit atelier de pierre, cheminée de brique, grilles
    1 distillerie : chai en pierre, alambics de cuivre (cylindres 'pot'), tonneaux
    2 atelier de poterie avec four-bouteille en brique
    3 imprimerie : atelier à sheds, palettes de papier
    4 garage de poids lourds : grand hall, camions
    5 pépinière : serres basses, rangs d'arbustes
    6 moulin à eau / minoterie ancienne : bâtiment haut en pierre, toit de tuiles
    7 atelier de mécanique : bardage gris, voitures sur cour
    8 entrepôt frigorifique : bardage blanc lisse, groupes froids sur le toit
    9 recyclerie : hangar ouvert, bennes colorées
    10 fabrique de meubles : hall en bois, planches
    11 petite fromagerie industrielle : bâtiment blanc, cuves inox, camion-citerne
    """
    raise NotImplementedError


def i2c(v, rnd):
    """Industrie moyenne (niveau 2).
    0 briqueterie : four Hoffmann long et bas, haute cheminée en brique, piles de briques
    1 minoterie industrielle : tour de meunerie en béton et silos
    2 fonderie : halle sombre, cheminées, lingots
    3 tannerie au bord de l'eau : séchoirs à claire-voie en bois
    4 usine textile à sheds en brique
    5 conserverie : bâtiment crépi, cuves, camions
    6 plateforme de recyclage : tas de ferraille, grue, bennes
    7 usine d'électronique propre : volume blanc, verre, parking
    8 imprimerie industrielle : long hall bardé, quais
    9 usine de pneus : hall noir et gris, cheminée
    10 scierie industrielle : grand hangar, piles de grumes, séchoir
    11 usine de panneaux solaires : toit couvert de panneaux, bardage blanc
    """
    raise NotImplementedError


def i3c(v, rnd):
    """Grande industrie (niveau 3).
    0 terminal de conteneurs : piles de conteneurs colorés, portique
    1 pétrochimie : colonnes de distillation, torchère, sphères
    2 usine d'engrais : tour de granulation très haute, halls
    3 carrière et concasseur : tapis, tas de gravier, trémies
    4 papeterie géante : halls, cheminée, rouleaux
    5 usine ferroviaire : très long hall, wagons
    6 usine chimique avec tour de refroidissement
    7 gigafactory de batteries : immense hall blanc à toit plat, panneaux solaires
    8 usine d'aluminium : longues halles d'électrolyse, cheminées
    9 silos céréaliers géants en béton (alignés)
    10 laminoir : très longue halle rouillée, bobines d'acier
    11 data center : boîtes blanches, groupes de refroidissement, groupes électrogènes
    """
    raise NotImplementedError
