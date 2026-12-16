"""Icônes 16x16 de la vie de la ville, dans une planche à part pour ne pas
décaler la planche principale (src/assets/icones.png, partagée avec d'autres chantiers).

Usage : python3 tools/art/icones_vie.py src/assets/icones-vie.png
Ordre : 0 décharge, 1 square, 2 jardin, 3 pétanque, 4 délinquance, 5 pollution, 6 ordures, 7 parcs.
"""
from icones import PAL, I, blit

PAL.update({'e': (232, 230, 220), 'v': (63, 122, 74), 'V': (47, 94, 57), 'c': (200, 176, 122),
            'C': (170, 140, 90), 'm': (60, 60, 64), 'a': (120, 116, 110), 'A': (150, 146, 140)})

I['landfill'] = [
"................",
"................",
"................",
"...kkkkkkkk.....",
"..kvvvvvvvvk....",
"..kVVVVVVVVkkk..",
"..keeeeeeeekllk.",
"..keeeeeeeeklllk",
"..kvvvvvvvvkeeek",
"..keeeeeeeekeeek",
".kkkkkkkkkkkkkkk",
".kdddkkkkkkdddk.",
".kdgdk....kdgdk.",
"..kdk......kdk..",
"................",
"................"]
I['square'] = [
"................",
"......kkkk......",
"....kkGGGGkk....",
"...kGGGGGGHGk...",
"...kGGGGGHGHk...",
"...kGGGGGGHHk...",
"....kkGHHHkk....",
"......knk.......",
"......knk.......",
"..kkkkknkkkkk...",
"..knnnnnnnnnk...",
"..kNkkkkkkkNk...",
"..kNk.....kNk...",
"..kkk.....kkk...",
"................",
"................"]
I['garden'] = [
"................",
".......k........",
"......kGk.......",
"......kGk.......",
".....kGGHk......",
".....kGGHk......",
"....kGGGHHk.....",
"....kGGGHHk.....",
"...kGGGGHHHk....",
"...kkkkkkkkk....",
".kccccckccccck..",
".kcGGGckcGGGck..",
".kcGHGckcGHGck..",
".kccccckccccck..",
".kkkkkkkkkkkkk..",
"................"]
I['boules'] = [
"................",
"................",
"....kkkk........",
"...kAAAak.......",
"..kAwAaaak......",
"..kAAaaamk......",
"..kaaaammk......",
"...kammmk.......",
"....kkkk...kk...",
"..........krrk..",
"..........kRRk..",
"...........kk...",
".kkkkkkkkkkkkkk.",
".kccccccccccccck",
".kkkkkkkkkkkkkk.",
"................"]
I['crime'] = [
"................",
"................",
"...kkkkkkkkkk...",
"..kmmmmmmmmmmk..",
".kmmmmmmmmmmmmk.",
".kmkkkmmmmkkkmk.",
".kkwwkkmmkkwwkk.",
".kmkkkmmmmkkkmk.",
".kmmmmmmmmmmmmk.",
"..kmmmmmmmmmmk..",
"...kkkkkkkkkk...",
"................",
"......krk.......",
".....krrrk......",
"......krk.......",
"................"]
I['pollution'] = [
"................",
"....kkkk........",
"...kaAAak.kkk...",
"..kaAAAAakAAak..",
"..kaaAAaaaAAak..",
"...kaaaakaaak...",
"....kkkk.kkk....",
"......kkk.......",
".....kaaak......",
".....kaaak......",
"......kak.......",
"....kkkdkkk.....",
"....kdddddk.....",
"....kdgdgdk.....",
"....kdddddk.....",
"....kkkkkkk....."]
I['garbage'] = [
"................",
"......k.k.......",
".......k........",
"......kmk.......",
".....kmmmk......",
"....kmmwmmk.....",
"...kmmmmwmmk....",
"...kmmmmmmmk....",
"..kmmmmmmmmmk...",
"..kmmmmmmmmmkk..",
"..kmmmmmmmmkvvk.",
"...kmmmmmmkvvVk.",
"....kkkkkkkvVVk.",
"..........kkkk..",
"................",
"................"]

ORDER = ['landfill', 'square', 'garden', 'boules', 'crime', 'pollution', 'garbage', 'square']

if __name__ == '__main__':
    import sys
    from PIL import Image
    sheet = Image.new('RGBA', (16 * len(ORDER), 16), (0, 0, 0, 0))
    for k, name in enumerate(ORDER):
        blit(sheet, name, 16 * k, 0)
    sheet.save(sys.argv[1])
    for k, name in enumerate(ORDER):
        print(k, name)
