"""Commerce, variantes 13 à 24 (voir batiments2.py). Chaque fonction dessine la variante v (0 à 11)."""
from batiments import *  # noqa: F401,F403
from batiments import C, P, Z0, FH  # noqa: F401


def c1c(v, rnd):
    """Petits commerces (niveau 1).
    0 fromagerie : devanture vert sapin, immeuble crépi R+1
    1 poissonnerie : devanture bleu, store bleu et blanc, étal
    2 petite halle de marché ouverte à charpente et tuiles, étals colorés
    3 pizzeria avec terrasse et parasols rouges
    4 bureau de poste de village : jaune sur le bandeau, pierre, ardoise (sans logo)
    5 laverie automatique : devanture blanche vitrée, maison de ville
    6 caviste : devanture bordeaux, immeuble de pierre
    7 agence immobilière / auto-école : devanture bleu nuit, immeuble crème
    8 kiosque à journaux et food-truck sur une placette pavée, arbres
    9 jardinerie : petite serre, plantes en pots, parking
    10 boulangerie-pâtisserie de quartier, devanture rose, store blanc, R+2
    11 bar-restaurant routier à toit plat, parking avec un camion
    """
    raise NotImplementedError


def c2c(v, rnd):
    """Commerces moyens (niveau 2).
    0 halle de marché en fer et verre (style Baltard)
    1 brasserie Art nouveau d'angle, R+3, grande terrasse
    2 magasin de bricolage : hall bardé, parking
    3 hôtel 2 étoiles R+3, crépi, enseigne, volets
    4 immeuble de bureaux années 70 en béton, bandeaux de fenêtres, R+5
    5 théâtre à l'italienne : façade de pierre, colonnes, toit d'ardoise
    6 concession automobile vitrée, voitures exposées dehors
    7 restaurant rapide avec drive (toit plat, couleurs vives, parking)
    8 banque régionale en pierre, fronton, R+3
    9 bowling / salle de sport : grand volume bardé, enseigne
    10 immeuble mixte R+4 : commerces au rez-de-chaussée, bureaux vitrés au-dessus
    11 marché couvert en béton des années 30, voûte
    """
    raise NotImplementedError


def c3c(v, rnd):
    """Grands commerces et bureaux (niveau 3).
    0 tour de bureaux triangulaire / en biseau (gradins de verre)
    1 deux tours jumelles de bureaux sur un socle
    2 grand magasin Art nouveau à coupole de verre
    3 centre commercial avec parking sur le toit
    4 palais des congrès : grand volume de verre et toit en porte-à-faux
    5 tour de bureaux à flèche
    6 tour de verre vert d'eau à angles coupés, R+20
    7 immeuble de bureaux haussmannien rénové avec verrière en toit
    8 palace : grand hôtel de luxe en pierre, coupoles, drapeaux
    9 tour de bureaux à couronne illuminée
    10 siège de banque années 70 en béton brut, volumes empilés
    11 tour de bureaux à terrasses végétalisées en gradins
    """
    raise NotImplementedError
