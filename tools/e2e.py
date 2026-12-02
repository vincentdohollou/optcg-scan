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

    # Carte A reconnue en haut
    t0 = time.time()
    page.wait_for_function(
        "n => !document.getElementById('result').classList.contains('is-empty') && document.getElementById('result-name').textContent === n",
        arg=A["name"],
        timeout=30000,
    )
    check(True, f"carte A reconnue ({A['name']} {A['num']}) en {time.time() - t0:.1f} s après chargement")
    meta = page.inner_text("#result-meta")
    check(A["num"] in meta, f"numéro affiché : {meta!r}")
    price = page.inner_text("#result-price")
    check("€" in price, f"prix affiché : {price!r}")
    page.screenshot(path=f"{OUT}/1-scan.png")

    # Prix posé sur la carte filmée + bouton d'ajout actif avec le prix
    check(page.is_visible("#price-tag"), f"prix sur la carte filmée : {page.inner_text('#price-tag-value')!r}")
    check(page.is_enabled("#btn-add") and "€" in page.inner_text("#add-price"), f"bouton d'ajout : {page.inner_text('#btn-add')!r}")

    # Ajout volontaire : bouton, puis double tap sur l'image (même carte -> quantité 2, une seule ligne)
    page.click("#btn-add")
    page.wait_for_function("() => document.getElementById('lot-count').textContent.startsWith('1 ')", timeout=5000)
    check(True, "bouton : 1 carte dans le lot")
    box = page.locator("#stage").bounding_box()
    page.mouse.click(box["x"] + box["width"] / 2, box["y"] + 60)
    page.mouse.click(box["x"] + box["width"] / 2, box["y"] + 60)
    page.wait_for_function("() => document.getElementById('lot-count').textContent.startsWith('2 ')", timeout=5000)
    check(True, "double tap : 2 cartes dans le lot")
    page.screenshot(path=f"{OUT}/2-ajout.png")
    # Annuler retire un exemplaire
    page.click("#toast button")
    page.wait_for_function("() => document.getElementById('lot-count').textContent.startsWith('1 ')", timeout=5000)
    check(True, "annuler : retour à 1 carte")
    # Rien n'est ajouté tout seul quand une autre carte passe devant l'objectif
    page.wait_for_function(
        "n => document.getElementById('result-name').textContent === n", arg=B["name"], timeout=30000
    )
    count = page.inner_text("#lot-count")
    check(count.startswith("1 "), f"carte B reconnue sans ajout automatique : {count!r}")
    page.click("#btn-add")
    page.wait_for_function("() => document.getElementById('lot-count').textContent.startsWith('2 ')", timeout=5000)
    page.click("#btn-add")
    page.wait_for_function("() => document.getElementById('lot-count').textContent.startsWith('3 ')", timeout=5000)
    check(True, "carte B ajoutée deux fois : 3 cartes")
    time.sleep(2.6)  # laisse disparaître le message

    # Vue du lot
    page.click("#lot-open")
    page.wait_for_selector("#view-lot:not([hidden])")
    time.sleep(0.4)
    total = page.inner_text(".lot-total-big")
    check("€" in total, f"total du lot : {total!r}")
    lines = page.locator(".lot-items").first.locator(".lot-item").count()
    check(lines == 2, f"une ligne par carte : {lines} lignes")
    page.screenshot(path=f"{OUT}/3-lot.png")

    # Collection : ranger le lot, sauvegarder dans un fichier, vider, restaurer depuis le fichier
    page.on("dialog", lambda d: d.accept())
    page.get_by_role("button", name="Ranger dans ma collection").click()
    page.wait_for_function("() => document.getElementById('lot-count').textContent.startsWith('0 ')", timeout=5000)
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
    page.click("#result-thumb")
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
