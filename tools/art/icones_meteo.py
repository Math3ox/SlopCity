"""Icônes 16x16 de la météo, dans une planche à part (src/assets/icones-meteo.png).

Usage : python3 tools/art/icones_meteo.py src/assets/icones-meteo.png
Ordre : 0 soleil, 1 nuages, 2 pluie, 3 orage, 4 neige, 5 canicule, 6 lune, 7 crue, 8 catastrophes.
"""
from icones import PAL, I, blit

PAL.update({'c': (226, 232, 238), 'C': (160, 172, 186), 'D': (110, 120, 136),
            'u': (110, 170, 230), 'm': (232, 228, 200), 'M': (180, 176, 150),
            'f': (255, 120, 40), 'F': (200, 50, 30), 'e': (120, 150, 120), 'E': (80, 110, 100)})

I['sun'] = [
"................",
".......y........",
"..y....y....y...",
"...y.......y....",
"......kkkk......",
".....kyyyyk.....",
"....kyyyyyyk....",
".yy.kyyyyyYk.yy.",
"....kyyyyyYk....",
"....kyyyyYYk....",
".....kYYYYk.....",
"...y..kkkk..y...",
"..y.........y...",
".......y........",
".......y........",
"................"]
I['clouds'] = [
"................",
"................",
"................",
"......kkkk......",
".....kcccck.....",
"...kkcccccckk...",
"..kccccccccCk...",
".kcccccccccCCk..",
".kccccccccCCCCk.",
".kCCCCCCCCCCCCk.",
"..kkkkkkkkkkkk..",
"................",
"................",
"................",
"................",
"................"]
I['rain'] = [
"................",
"......kkkk......",
".....kCCCCk.....",
"...kkCCCCCCkk...",
"..kCCCCCCCCDk...",
".kCCCCCCCCCDDk..",
".kDDDDDDDDDDDk..",
"..kkkkkkkkkkk...",
"...u...u...u....",
"..u...u...u.....",
"................",
"....u...u...u...",
"...u...u...u....",
"................",
"................",
"................"]
I['storm'] = [
"................",
"......kkkk......",
".....kDDDDk.....",
"...kkDDDDDDkk...",
"..kDDDDDDDDdk...",
".kDDDDDDDDDddk..",
".kddddddddddddk.",
"..kkkkkykkkkkk..",
"......kyk.......",
".....kyyk.......",
"....kyyyyk......",
"......kyk.......",
".....kyk........",
".....kk.........",
"................",
"................"]
I['snow'] = [
"................",
".......w........",
"....w..w..w.....",
".....w.w.w......",
"......www.......",
"..wwwwwkwwwww...",
"......www.......",
".....w.w.w......",
"....w..w..w.....",
".......w........",
"................",
"..w.........w...",
".www.......www..",
"..w.........w...",
"................",
"................"]
I['heat'] = [
"................",
"......kkk.......",
".....kwwwk......",
".....kwFwk......",
".....kwFwk......",
".....kwFwk......",
".....kwFwk......",
".....kwFwk......",
"....kwFFFwk.....",
"...kwFFFFFwk....",
"...kwFFFFFwk....",
"...kwFFFFFwk....",
"....kwFFFwk.....",
".....kkkkk......",
"................",
"................"]
I['moon'] = [
"................",
"................",
".....kkkk.......",
"....kmmmk.......",
"...kmmmk........",
"..kmmmk.........",
"..kmmmk.........",
"..kmmmk.........",
"..kmmmmk....m...",
"..kMmmmmkkkk....",
"...kMMmmmmmk....",
"....kkMMMMk.....",
"......kkkk......",
"..........m.....",
"................",
"................"]
I['flood'] = [
"................",
"................",
".......kk.......",
"......kssk......",
".....kssssk.....",
"....kssssssk....",
"...kkkkkkkkkk...",
"....knnkuunk....",
".u..knnkuunk..u.",
"uuuuuuuuuuuuuuuu",
"bbbbbbbbbbbbbbbb",
".bbu.bbbbu.bbbb.",
"BBBBBBBBBBBBBBBB",
"................",
"................",
"................"]
I['disaster'] = [
"................",
".......kk.......",
"......kyyk......",
"......kyyk......",
".....kyyyyk.....",
".....kykkyk.....",
"....kyykkyyk....",
"....kyykkyyk....",
"...kyyykkyyyk...",
"...kyyykkyyyk...",
"..kyyyyyyyyyyk..",
"..kyyyyykkyyyk..",
".kyyyyyykkyyyyk.",
".kYYYYYYYYYYYYk.",
"..kkkkkkkkkkkk..",
"................"]

ORDER = ['sun', 'clouds', 'rain', 'storm', 'snow', 'heat', 'moon', 'flood', 'disaster']

if __name__ == '__main__':
    import sys
    from PIL import Image
    sheet = Image.new('RGBA', (16 * len(ORDER), 16), (0, 0, 0, 0))
    for k, name in enumerate(ORDER):
        blit(sheet, name, 16 * k, 0)
    sheet.save(sys.argv[1])
    for k, name in enumerate(ORDER):
        print(k, name)
