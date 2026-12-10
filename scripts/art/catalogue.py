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
    'IconScan': ('final2/icons/scan.png', 'icon-scan.png'),
    'IconBean': ('final2/icons/bean-amber.png', 'icon-bean-amber.png'),
    'IconGallery': ('final2/icons/gallery.png', 'icon-gallery.png'),
    'IconCupShot': ('final2/icons/cup-shot.png', 'icon-cup-shot.png'),
    'IconAddBrew': ('final2/icons/add-brew.png', 'icon-add-brew.png'),
    # M2-T80: the function icons, one colour (cream), drawn as templates in the colour of the control (scripts/art/icons80.py)
    'IconShare': ('final2/icons80/share.png', 'icon-share.png'),
    'IconSignOut': ('final2/icons80/sign-out.png', 'icon-sign-out.png'),
    'IconDeleteAccount': ('final2/icons80/delete-account.png', 'icon-delete-account.png'),
    'IconWarning': ('final2/icons80/warning.png', 'icon-warning.png'),
    'IconLock': ('final2/icons80/lock.png', 'icon-lock.png'),
    'IconGroup': ('final2/icons80/group.png', 'icon-group.png'),
    'IconPlay': ('final2/icons80/play.png', 'icon-play.png'),
    'IconStop': ('final2/icons80/stop.png', 'icon-stop.png'),
    'IconReset': ('final2/icons80/reset.png', 'icon-reset.png'),
    'IconList': ('final2/icons80/list.png', 'icon-list.png'),
    'IconStar': ('final2/icons80/star.png', 'icon-star.png'),
    'IconStarFill': ('final2/icons80/star-fill.png', 'icon-star-fill.png'),
    'IconBookmarkFill': ('final2/icons80/bookmark-fill.png', 'icon-bookmark-fill.png'),
    'IconTrash': ('final2/icons80/trash.png', 'icon-trash.png'),
    'IconCloudIssue': ('final2/icons80/cloud-issue.png', 'icon-cloud-issue.png'),
    'IconCloudSlash': ('final2/icons80/cloud-slash.png', 'icon-cloud-slash.png'),
    'IconClock': ('final2/icons80/clock.png', 'icon-clock.png'),
    'IconSeal': ('final2/icons80/seal.png', 'icon-seal.png'),
    'IconHourglass': ('final2/icons80/hourglass.png', 'icon-hourglass.png'),
    'IconHand': ('final2/icons80/hand.png', 'icon-hand.png'),
    'IconClear': ('final2/icons80/clear.png', 'icon-clear.png'),
}
CONTENTS = '{\n  "images" : [\n    {\n      "filename" : "%s",\n      "idiom" : "universal"\n    }\n  ],\n  "info" : {\n    "author" : "xcode",\n    "version" : 1\n  }%s\n}\n'
# M14-T42: every Icon* set is a one-colour template (the call site and the family decide the colour); the Title* art is not.
# Brand* sets (original rendering intent) are not made by this script.
TEMPLATE = ',\n  "properties" : {\n    "template-rendering-intent" : "template"\n  }'
count = 0
for name, (src, dst) in SETS.items():
    if not os.path.exists(os.path.join(work, src)):
        continue  # a work directory that holds only the M2-T80 icons (or only the title screen) writes only those sets
    count += 1
    d = os.path.join(cat, name + '.imageset')
    os.makedirs(d, exist_ok=True)
    shutil.copy(os.path.join(work, src), os.path.join(d, dst))
    open(os.path.join(d, 'Contents.json'), 'w').write(CONTENTS % (dst, TEMPLATE if name.startswith('Icon') else ''))
print(count, 'image sets written')
