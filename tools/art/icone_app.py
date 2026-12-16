"""Icône de l'application (exe, barre des tâches) : petite ville au pixel sur 32x32,
agrandie sans lissage en 1024x1024. `npx tauri icon` en tire ensuite toutes les tailles.

Usage : python3 tools/art/icone_app.py /tmp/icone-1024.png && npx tauri icon /tmp/icone-1024.png
"""
PAL = {
    'k': (40, 30, 34), 'S': (104, 170, 220), 's': (150, 200, 236), 'w': (246, 238, 214),
    'c': (226, 212, 180), 'C': (186, 168, 134), 'a': (84, 96, 120), 'A': (58, 66, 88),
    'b': (60, 110, 170), 'y': (250, 214, 100), 'r': (184, 84, 60), 'R': (130, 58, 44),
    'G': (86, 156, 70), 'H': (54, 110, 52), 'd': (96, 92, 96), 'W': (236, 236, 236),
}
ART = [
"................................",
"..kkkkkkkkkkkkkkkkkkkkkkkkkkkk..",
".kssssssssssssssssssssssssssssk.",
".ksssssssssssssskssssssssssssssk",
".kssssssssssssskakssssssssssssk.",
".ksssWWssssssssskssssssssssssk..",
".kssWWWWsssssssskaksssssssssssk.",
".ksssssssssssssskaakssssssssssk.",
".kSSSSSSSSSSSSSkaaakSSSSSSSSSSk.",
".kSSSSSSSSSSSSSkcccSkSSSSSSSSSk.",
".kSSSSSSSSSSSSkkcbckkkSSSSSSSSk.",
".kSSSSkkkkkkSkaakcccaakkkkkSSSk.",
".kSSSkaaaaaakaaakcccakrrrrrkSSk.",
".kSSkaaaaaaaakkkkcbckrrrrrrrkSk.",
".kSkkkkkkkkkkcccccccckkkkkkkkSk.",
".kSkccccccccccccccccckwwwwwwkSk.",
".kSkcbbcbbcbbcckbbbkckwbbwbbkSk.",
".kSkcbbcbbcbbcckbbbkckwbbwbbkSk.",
".kSkccccccccccckbbbkckwwwwwwkSk.",
".kSkkkkkkkkkkkkkbbbkkkwbbwbbkSk.",
".kGkcbbcbbcbbcckbbbkckwbbwbbkGk.",
".kGkcbbcbbcbbcckbbbkckwwwwwwkGk.",
".kGkccccccccccckkkkkckwyywwwkGk.",
".kHkCCyyCCCCyyCCCCCCCkwyywwwkHk.",
".kHkkkkkkkkkkkkkkkkkkkkkkkkkkHk.",
".kGGHGGHGGGHGGHGGGHGGHGGGHGGGGk.",
".kddddddddddddddddddddddddddddk.",
".kdddWWddddWWddddWWddddWWddddk..",
".kddddddddddddddddddddddddddddk.",
"..kkkkkkkkkkkkkkkkkkkkkkkkkkkk..",
"................................",
"................................"]

if __name__ == '__main__':
    import sys
    from PIL import Image
    img = Image.new('RGBA', (32, 32), (0, 0, 0, 0))
    px = img.load()
    rows = [list(r.ljust(32, '.')[:32]) for r in ART]
    # Cadre propre : bord noir sur les colonnes 1 et 30, quoi qu'en disent les lignes.
    for y in range(2, 29):
        rows[y][0] = rows[y][31] = '.'
        rows[y][1] = rows[y][30] = 'k'
    for y, row in enumerate(rows):
        for x, ch in enumerate(row):
            if ch != '.':
                px[x, y] = PAL[ch] + (255,)
    img.resize((1024, 1024), Image.NEAREST).save(sys.argv[1])
