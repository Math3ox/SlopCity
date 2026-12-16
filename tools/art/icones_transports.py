"""Icônes 16x16 des transports en commun, dans une planche à part pour ne pas
décaler la planche principale (src/assets/icones.png, partagée avec d'autres chantiers).

Usage : cd tools/art && python3 icones_transports.py ../../src/assets/icones-transports.png
Ordre : 0 transports (panneau), 1 bus, 2 tram, 3 métro.
"""
from icones import PAL, I, blit

PAL.update({'e': (232, 230, 220), 'v': (63, 122, 74), 'm': (60, 60, 64), 'a': (120, 116, 110),
            'j': (236, 200, 60), 'J': (170, 130, 30), 'c': (60, 150, 120), 'C': (36, 100, 80)})

I['transit'] = [
"................",
"..kkk...........",
"..kwk...........",
"..kkkrrrrrrkkk..",
"...r......rkwk..",
"...r......rkkk..",
"...r.....b......",
"..kkk..kkkbbbb..",
"..kwkbbkwk...b..",
"..kkk..kkk...b..",
"...c.....c..kkk.",
"...c.....c..kwk.",
"...c.....cccccc.",
"..kkk.......kkk.",
"..kwkcccccccc...",
"..kkk..........."]
I['bus'] = [
"................",
"................",
"..kkkkkkkkkkkk..",
".kbbbbbbbbbbbbk.",
".kbllkllkllklbk.",
".kbllkllkllklbk.",
".kbbbbbbbbbbbbk.",
".kbbbbbbbbbbbbk.",
".kBwwBBBBBBBByk.",
".kBBBBBBBBBBBBk.",
"..kkkkkkkkkkkk..",
"...kdk....kdk...",
"...kkk....kkk...",
"................",
"................",
"................"]
I['tram'] = [
"................",
".......k........",
"......k.k.......",
".....k...k......",
"..kkkkkkkkkkkk..",
".kccccccccccccc.",
".kcllkllkllklck.",
".kcllkllkllklck.",
".kcccccccccccck.",
".kCwwCCCCCCCCyk.",
"..kkkkkkkkkkkk..",
"...kdk....kdk...",
"kkkkkkkkkkkkkkkk",
"..k...k...k...k.",
"................",
"................"]
I['metro'] = [
"................",
"....kkkkkkkk....",
"...kjjjjjjjjk...",
"..kjjjjjjjjjjk..",
"..kjkkjjjjkkjk..",
"..kjkjkjjkjkjk..",
"..kjkjjkkjjkjk..",
"..kjkjjjjjjkjk..",
"..kjkjjjjjjkjk..",
"..kjjjjjjjjjjk..",
"...kjjjjjjjjk...",
"....kkkkkkkk....",
".......kk.......",
".......kk.......",
".....kkkkkk.....",
"................"]

ORDER = ['transit', 'bus', 'tram', 'metro']

if __name__ == '__main__':
    import sys
    from PIL import Image
    sheet = Image.new('RGBA', (16 * len(ORDER), 16), (0, 0, 0, 0))
    for k, name in enumerate(ORDER):
        blit(sheet, name, 16 * k, 0)
    sheet.save(sys.argv[1])
