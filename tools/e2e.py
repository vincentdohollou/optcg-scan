"""Test de bout en bout de l'appli dans Chrome avec une fausse caméra.

Prérequis : données de test construites (tools/make-fixtures.mjs + embed + build avec
IMG_BASE=./fixture-img/), appli construite (npm run build) et servie (npx vite preview --port 4173),
vidéo de caméra factice /tmp/fakecam.y4m et /tmp/e2e-cards.json (cartes attendues).

Usage : python3 tools/e2e.py [url] [dossier_captures]
"""
import json
import sys
import time

from playwright.sync_api import sync_playwright

URL = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:4173/"
OUT = sys.argv[2] if len(sys.argv) > 2 else "/tmp/e2e"
CHROME = "/usr/bin/google-chrome"
cards = json.load(open("/tmp/e2e-cards.json"))
A, B = cards["A"], cards["B"]

import os

os.makedirs(OUT, exist_ok=True)
errors = []


def check(cond, msg):
    print(("OK   " if cond else "FAIL ") + msg)
    if not cond:
        errors.append(msg)


with sync_playwright() as p:
    browser = p.chromium.launch(
        executable_path=CHROME,
        headless=True,
        args=[
            "--use-fake-ui-for-media-stream",
            "--use-fake-device-for-media-stream",
            "--use-file-for-fake-video-capture=/tmp/fakecam.y4m",
        ],
    )
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, permissions=["camera"])
    page = ctx.new_page()
    logs = []
    page.on("console", lambda m: logs.append(f"[{m.type}] {m.text}"))
    page.on("pageerror", lambda e: logs.append(f"[pageerror] {e}"))
    page.goto(URL)
    page.wait_for_selector("#boot", state="hidden", timeout=60000)
    check(True, "chargement terminé")

    def wait_lock(card, fresh=False, timeout=30000):
        """Attend que la carte soit reconnue (cadre vert). fresh : au début d'un passage devant l'objectif."""
        if fresh:
            page.wait_for_function("() => document.getElementById('app').dataset.scan === 'none'", timeout=timeout)
        page.wait_for_function(
            "n => document.getElementById('app').dataset.scan === 'locked' && document.getElementById('result-name').textContent === n",
            arg=card["name"], timeout=timeout,
        )

    def double_tap():
        g = page.locator("#guide").bounding_box()
        x, y = g["x"] + g["width"] / 2, g["y"] + g["height"] / 2
        page.mouse.click(x, y)
        page.mouse.click(x, y)

    dest = lambda: page.inner_text("#dest-count")

    # Avant toute carte : position du cadre, qui ne doit plus bouger ensuite
    page.wait_for_function("() => document.getElementById('app').dataset.scan === 'none'", timeout=30000)
    guide_before = page.locator("#guide").bounding_box()
    check(page.evaluate("document.body.dataset.mode") == "lot", "mode Prix par défaut")

    # Carte A reconnue : nom, deux prix côte à côte, image officielle dans le cadre
    t0 = time.time()
    wait_lock(A)
    check(True, f"carte A reconnue ({A['name']} {A['num']}) en {time.time() - t0:.1f} s après chargement")
    meta = page.inner_text("#result-meta")
    check(A["num"] in meta, f"numéro affiché : {meta!r}")
    cm, tcg = page.inner_text("#p-cm"), page.inner_text("#p-tcg")
    check("€" in cm and "$" in tcg, f"deux prix côte à côte : Cardmarket {cm!r}, TCGplayer {tcg!r}")
    check(page.locator(".pcol.ref").count() == 1, "un seul prix en couleur (celui qui compte dans les totaux)")
    src = page.get_attribute("#ref-img", "src") or ""
    check(page.evaluate("document.getElementById('guide').classList.contains('has-ref')") and str(A["id"]) in src,
          f"image officielle dans le cadre : {src.rsplit('/', 1)[-1]!r}")
    guide_after = page.locator("#guide").bounding_box()
    check(guide_before == guide_after, f"le cadre ne bouge pas à la reconnaissance ({guide_after['width']:.0f} x {guide_after['height']:.0f})")
    page.screenshot(path=f"{OUT}/1-scan.png")

    # Mode Prix : bouton, double tap refusé sur la même carte, « +1 exemplaire », annuler
    wait_lock(A, fresh=True)
    label = page.inner_text("#add-label")
    check(label == "Ajouter au lot", f"bouton : {label!r}")
    page.click("#btn-add")
    page.wait_for_function("() => document.getElementById('dest-count').textContent.startsWith('1 ')", timeout=5000)
    check(True, "bouton : 1 carte dans le lot")
    time.sleep(0.65)
    double_tap()
    page.wait_for_function("() => document.getElementById('toast').innerText.includes('Déjà ajoutée')", timeout=3000)
    check(dest().startswith("1 "), f"double tap sur la même carte refusé (pas de doublon) : {dest()!r}")
    check(page.inner_text("#add-label").startswith("+1 exemplaire"), f"bouton après ajout : {page.inner_text('#add-label')!r}")
    page.click("#btn-add")
    page.wait_for_function("() => document.getElementById('dest-count').textContent.startsWith('2 ')", timeout=5000)
    check("Dans le lot ×2" in page.inner_text("#ref-tag"), f"étiquette sur l'image : {page.inner_text('#ref-tag')!r}")
    page.screenshot(path=f"{OUT}/2-ajout.png")
    page.click("#toast button")
    page.wait_for_function("() => document.getElementById('dest-count').textContent.startsWith('1 ')", timeout=5000)
    check(True, "annuler : retour à 1 carte")

    # Rien n'est ajouté tout seul quand une autre carte passe ; carte B : double tap, puis +1
    wait_lock(B, fresh=True)
    check(dest().startswith("1 "), f"carte B reconnue sans ajout automatique : {dest()!r}")
    time.sleep(0.3)
    page.screenshot(path=f"{OUT}/1b-carte-b.png")
    double_tap()
    page.wait_for_function("() => document.getElementById('dest-count').textContent.startsWith('2 ')", timeout=5000)
    check(True, "double tap sur une nouvelle carte : ajoutée")
    time.sleep(0.65)
    page.click("#btn-add")
    page.wait_for_function("() => document.getElementById('dest-count').textContent.startsWith('3 ')", timeout=5000)
    check(True, "carte B ajoutée deux fois : 3 cartes")
    time.sleep(2.6)  # laisse disparaître le message

    # Vue du lot
    page.click("#dest-open")
    page.wait_for_selector("#view-lot:not([hidden])")
    time.sleep(0.4)
    total = page.inner_text(".lot-total-big")
    check("€" in total, f"total du lot : {total!r}")
    lines = page.locator(".lot-items").first.locator(".lot-item").count()
    check(lines == 2, f"une ligne par carte : {lines} lignes")
    page.screenshot(path=f"{OUT}/3-lot.png")
    # Ajout depuis une fiche ouverte par-dessus le lot : le lot est à jour au retour
    page.locator("#lot-body .lot-items .lot-item img").first.click()
    page.wait_for_selector("#view-detail:not([hidden])")
    page.get_by_role("button", name="+ Ajouter au lot").click()
    page.go_back()
    page.wait_for_selector("#view-detail", state="hidden")
    page.wait_for_function("() => document.querySelector('#lot-body .lot-head .muted').textContent.startsWith('4 ')", timeout=5000)
    check(True, "lot à jour au retour d'une fiche (ajout depuis la fiche)")
    page.locator("#lot-body .lot-items .lot-item").first.get_by_role("button", name="Retirer un exemplaire").click()
    page.wait_for_function("() => document.querySelector('#lot-body .lot-head .muted').textContent.startsWith('3 ')", timeout=5000)
    # Export CSV lisible par Excel en français (virgule décimale)
    with page.expect_download() as dl:
        page.get_by_role("button", name="Exporter (CSV)").click()
    csv = open(dl.value.path(), encoding="utf-8-sig").read()
    check("6,46" in csv and "6.46" not in csv, "export CSV : prix avec virgule décimale")
    page.go_back()
    page.wait_for_selector("#view-lot", state="hidden")

    # Mode Collection : le double tap range directement dans la collection, avec animation
    page.click(".mode-seg button[data-mode=coll]")
    check(page.evaluate("document.body.dataset.mode") == "coll", "mode Collection")
    wait_lock(A, fresh=True)
    check(page.inner_text("#add-label") == "Ajouter à ma collection", f"bouton en mode Collection : {page.inner_text('#add-label')!r}")
    double_tap()
    page.wait_for_function("() => document.getElementById('dest-count').textContent.startsWith('+1 ')", timeout=5000)
    flew = page.evaluate("!!document.querySelector('.fly')")
    check(True, f"double tap : carte dans la collection, session {dest()!r} (animation en cours : {flew})")
    check("Dans ta collection" in page.inner_text("#ref-tag"), f"étiquette : {page.inner_text('#ref-tag')!r}")
    time.sleep(0.25)
    page.screenshot(path=f"{OUT}/2b-collection-ajout.png")
    time.sleep(0.6)
    page.click("#dest-open")
    page.wait_for_selector("#view-session:not([hidden])")
    n = page.locator("#session-body .lot-item").count()
    check(n == 1, f"vue de la session : {n} ligne")
    time.sleep(0.5)
    page.screenshot(path=f"{OUT}/2c-session.png")
    page.locator("#session-body .lot-item button").first.click()
    page.wait_for_selector("#session-body .empty-state", timeout=5000)
    check(True, "retirer depuis la session : la carte sort de la collection")
    page.go_back()
    page.wait_for_selector("#view-session", state="hidden")
    page.click(".mode-seg button[data-mode=lot]")
    check(page.evaluate("document.body.dataset.mode") == "lot", "retour au mode Prix")
    time.sleep(2.6)

    # Pause : la caméra est coupée (batterie), puis repart
    track = "document.getElementById('video').srcObject?.getVideoTracks()[0]?.readyState"
    page.click("#btn-pause")
    page.wait_for_function(f"() => {track} === 'ended'", timeout=5000)
    check(True, "pause : caméra coupée")
    page.click("#paused")
    page.wait_for_function(f"() => {track} === 'live'", timeout=10000)
    page.wait_for_function("() => document.getElementById('app').dataset.scan === 'locked'", timeout=30000)
    check(True, "reprise : caméra rallumée et reconnaissance repartie")

    # Collection : ranger le lot, sauvegarder dans un fichier, vider, restaurer depuis le fichier
    page.on("dialog", lambda d: d.accept())
    page.click("#dest-open")
    page.wait_for_selector("#view-lot:not([hidden])")
    page.get_by_role("button", name="Ranger dans ma collection").click()
    page.wait_for_function("() => document.getElementById('dest-count').textContent.startsWith('0 ')", timeout=5000)
    check(True, "lot rangé dans la collection (lot vidé)")
    page.go_back()
    page.wait_for_selector("#view-lot", state="hidden")
    check("✓ ×" in page.inner_text("#result-meta"), f"carte possédée signalée en haut : {page.inner_text('#result-meta')!r}")
    page.click("#btn-collection")
    page.wait_for_selector("#view-collection:not([hidden])")
    time.sleep(0.6)
    head = page.inner_text("#collection-body .pf-sub")
    check("3 cartes" in head and "2 références" in head, f"collection : {head!r}")
    # Vue portefeuille : variation en € et %, courbe, hausses / baisses, % par carte
    page.wait_for_selector("#collection-body .pf-change .delta.pill", timeout=15000)
    chg = page.inner_text("#collection-body .pf-change")
    check("%" in chg and "€" in chg, f"portefeuille, variation : {chg!r}")
    check(page.locator("#collection-body .pf-head .chart-wrap svg").count() == 1, "portefeuille : courbe de la valeur")
    secs = page.locator("#collection-body .section").all_inner_texts()
    check(any("hausses" in x.lower() or "baisses" in x.lower() for x in secs), f"sections : {secs}")
    check(page.locator("#collection-body .lot-items .li-price .delta.pill").count() >= 2, "variation affichée sur chaque carte")
    page.get_by_role("button", name="7 j").click()
    page.wait_for_function("() => document.querySelector('#collection-body .pf-change')?.innerText.includes('7 jours')", timeout=10000)
    check(True, f"période 7 jours : {page.inner_text('#collection-body .pf-change')!r}")
    page.get_by_role("button", name="1 m").click()
    page.wait_for_selector("#collection-body .pf-change .delta.pill", timeout=15000)
    time.sleep(0.5)
    page.screenshot(path=f"{OUT}/8-collection.png", full_page=False)
    page.locator("#collection-body").evaluate("el => el.scrollTo(0, 560)")
    time.sleep(0.3)
    page.screenshot(path=f"{OUT}/9-collection-bas.png")
    page.locator("#collection-body").evaluate("el => el.scrollTo(0, 0)")
    with page.expect_download() as dl:
        page.get_by_role("button", name="Enregistrer dans un fichier").click()
    backup = f"{OUT}/sauvegarde.json"
    dl.value.save_as(backup)
    data = json.load(open(backup))
    check(data.get("app") == "op-scan" and sum(x["qty"] for x in data["collection"]) == 3, f"fichier de sauvegarde : {len(data['collection'])} références, {len(data['archive'])} lot(s) archivé(s)")
    page.get_by_role("button", name="Vider la collection").click()
    page.wait_for_selector("#collection-body .empty-state")
    check(True, "collection vidée")
    page.set_input_files("#collection-body input[type=file]", backup)
    page.wait_for_selector(".confirm-panel")
    page.get_by_role("button", name="Remplacer ce qui est sur l'appareil").click()
    page.wait_for_function("() => document.querySelector('#collection-body .pf-sub')?.innerText.includes('3 cartes')", timeout=5000)
    check(True, "collection restaurée depuis le fichier (3 cartes)")
    page.go_back()
    page.wait_for_selector("#view-collection", state="hidden")

    # Détail + courbe
    page.click("#result-head")
    page.wait_for_selector("#view-detail:not([hidden])")
    page.wait_for_selector("#detail-body .chart-wrap svg", timeout=10000)
    box = page.locator("#detail-body .chart-wrap svg").bounding_box()
    page.mouse.move(box["x"] + box["width"] * 0.6, box["y"] + box["height"] * 0.5)
    time.sleep(0.3)
    check(page.is_visible("#detail-body .tip"), "infobulle de la courbe au survol")
    graded = page.get_attribute("#link-graded", "href") or ""
    check(graded.startswith("https://www.ebay.com/sch/") and "LH_Sold=1" in graded and "PSA%2010" in graded,
          "lien ventes PSA 10 (eBay)")
    page.screenshot(path=f"{OUT}/4-detail.png", full_page=False)
    page.locator("#detail-body").evaluate("el => el.scrollTo(0, 99999)")
    page.screenshot(path=f"{OUT}/5-detail-bas.png")
    page.go_back()

    # Recherche
    page.click("#btn-search")
    page.fill("#search-input", "op01-00")
    page.wait_for_selector(".results li")
    n = page.locator(".results li").count()
    check(n >= 3, f"recherche « op01-00 » : {n} résultats")
    page.screenshot(path=f"{OUT}/6-recherche.png")

    # Version vue seulement sur Cardmarket (comme une Treasure Rare française) : trouvée par la
    # recherche, fiche sans image ni TCGplayer, prix Cardmarket, ajout au lot possible
    page.fill("#search-input", "op02-005")
    page.wait_for_selector(".results li")
    rows = page.locator(".results li").all_inner_texts()
    cm_only = [r for r in rows if "Cardmarket V." in r]
    check(len(rows) >= 2 and len(cm_only) == 1, f"recherche « op02-005 » : version Cardmarket trouvée ({len(rows)} résultats)")
    page.locator(".results li", has_text="Cardmarket V.").locator("button").click()
    page.wait_for_selector("#cm-only-note")
    big = page.inner_text("#detail-body .big")
    img = page.get_attribute("#detail-body .detail-img img", "src") or ""
    tcg_link = page.locator("#detail-body a", has_text="TCGplayer").count()
    check("85" in big and img.endswith("no-image.svg") and tcg_link == 0,
          f"fiche de la version Cardmarket : prix {big!r}, image de remplacement, pas de lien TCGplayer")
    page.screenshot(path=f"{OUT}/6b-version-cardmarket.png")
    page.locator("#detail-body button", has_text="Ajouter au lot").click()
    time.sleep(0.3)
    in_lot = page.evaluate("() => JSON.parse(localStorage['opscan.lot.v1']).items.map(i => i.id)")
    check(any(i >= 100_000_000 for i in in_lot), "version Cardmarket ajoutée au lot")
    page.go_back()
    page.go_back()

    # Réglages
    page.click("#btn-settings")
    page.wait_for_selector("#view-settings:not([hidden])")
    time.sleep(0.4)
    page.screenshot(path=f"{OUT}/7-reglages.png")
    page.go_back()

    bad = [l for l in logs if "error" in l.lower()]
    check(not bad, "aucune erreur JavaScript" + ("" if not bad else f" : {bad[:5]}"))
    for l in logs[-15:]:
        print("   ", l)
    browser.close()

print("\nRésultat :", "SUCCÈS" if not errors else f"{len(errors)} ÉCHEC(S)")
sys.exit(1 if errors else 0)
