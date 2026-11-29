# Copies the shipped files from the work directory into the asset catalogue, under the file names the
# image sets use (ios/Cupmark/Assets.xcassets/<Name>.imageset/<file>).
# Usage: python3 scripts/art/catalogue.py <work dir> [catalogue dir]
import os, shutil, sys
work = sys.argv[1]
cat = sys.argv[2] if len(sys.argv) > 2 else os.path.join(os.path.dirname(__file__), '..', '..', 'ios', 'Cupmark', 'Assets.xcassets')
SETS = {
    'TitleMarble': ('final2/marble-b.jpg', 'title-marble.jpg'),
    'TitleShelfBack': ('final2/shelf-back.png', 'title-shelf-back.png'),
    'TitleShelfFront': ('final2/shelf-front.png', 'title-shelf-front.png'),
    'TitleBagKraft': ('final2/bag-kraft.png', 'title-bag-kraft.png'),
    'TitleBagBlack': ('final2/bag-black.png', 'title-bag-black.png'),
    'TitleBagCream': ('final2/bag-cream.png', 'title-bag-cream.png'),
    'TitleBagShadow': ('final2/bag-shadow.png', 'title-bag-shadow.png'),
    'TitlePillDark': ('final2/pill-dark-mid.png', 'title-pill-dark.png'),
    'TitlePillAmber': ('final2/pill-amber.png', 'title-pill-amber.png'),
    'IconSettings': ('final2/icons/gear.png', 'icon-settings.png'),
    'IconStatistics': ('final2/icons/statistics.png', 'icon-statistics.png'),
    'IconStatisticsCream': ('final2/icons/statistics-cream.png', 'icon-statistics-cream.png'),
    'IconScan': ('final2/icons/scan.png', 'icon-scan.png'),
    'IconScanDark': ('final2/icons/scan-dark.png', 'icon-scan-dark.png'),
    'IconBeanAmber': ('final2/icons/bean-amber.png', 'icon-bean-amber.png'),
    'IconBeanCream': ('final2/icons/bean-cream.png', 'icon-bean-cream.png'),
    'IconGallery': ('final2/icons/gallery.png', 'icon-gallery.png'),
    'IconCupShot': ('final2/icons/cup-shot.png', 'icon-cup-shot.png'),
    'IconAddBrew': ('final2/icons/add-brew.png', 'icon-add-brew.png'),
}
CONTENTS = '{\n  "images" : [\n    {\n      "filename" : "%s",\n      "idiom" : "universal"\n    }\n  ],\n  "info" : {\n    "author" : "xcode",\n    "version" : 1\n  }\n}\n'
for name, (src, dst) in SETS.items():
    d = os.path.join(cat, name + '.imageset')
    os.makedirs(d, exist_ok=True)
    shutil.copy(os.path.join(work, src), os.path.join(d, dst))
    open(os.path.join(d, 'Contents.json'), 'w').write(CONTENTS % dst)
print(len(SETS), 'image sets written')
