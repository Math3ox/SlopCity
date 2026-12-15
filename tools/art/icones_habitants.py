"""Icônes 16x16 des habitants (humeurs), dans une planche à part pour ne pas
décaler la planche principale.

Usage : python3 tools/art/icones_habitants.py src/assets/icones-habitants.png
Ordre : 0 content, 1 mitigé, 2 mécontent.
"""
from icones import PAL, I, blit

PAL.update({'f': (250, 210, 80), 'F': (196, 146, 40), 'p': (236, 150, 60)})

I['happy'] = [
"................",
".....kkkkkk.....",
"...kkffffffkk...",
"..kffffffffffk..",
"..kffffffffffk..",
".kfffkffffkfffk.",
".kfffkffffkfffk.",
".kffffffffffffk.",
".kffffffffffffk.",
".kffkffffffkffk.",
".kfffkkkkkkfffk.",
"..kffffffffffk..",
"..kFffffffffFk..",
"...kkFFFFFFkk...",
".....kkkkkk.....",
"................"]
I['meh'] = [
"................",
".....kkkkkk.....",
"...kkffffffkk...",
"..kffffffffffk..",
"..kffffffffffk..",
".kfffkffffkfffk.",
".kfffkffffkfffk.",
".kffffffffffffk.",
".kffffffffffffk.",
".kffffffffffffk.",
".kffffkkkkffffk.",
"..kffffffffffk..",
"..kFffffffffFk..",
"...kkFFFFFFkk...",
".....kkkkkk.....",
"................"]
I['sad'] = [
"................",
".....kkkkkk.....",
"...kkppppppkk...",
"..kppppppppppk..",
"..kppkppppkppk..",
".kpppkppppkpppk.",
".kpppkppppkpppk.",
".kppppppppppppk.",
".kppppppppppppk.",
".kppppppppppppk.",
".kpppkkkkkkpppk.",
"..kpkppppppkpk..",
"..kRppppppppRk..",
"...kkRRRRRRkk...",
".....kkkkkk.....",
"................"]

ORDER = ['happy', 'meh', 'sad']

if __name__ == '__main__':
    import sys
    from PIL import Image
    sheet = Image.new('RGBA', (16 * len(ORDER), 16), (0, 0, 0, 0))
    for k, name in enumerate(ORDER):
        blit(sheet, name, 16 * k, 0)
    sheet.save(sys.argv[1])
