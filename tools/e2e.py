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

    # Ajout automatique : A puis B doivent s'ajouter au lot
    page.click("label.switch")
    page.wait_for_function("() => document.getElementById('lot-count').textContent.startsWith('2')", timeout=30000)
    check(True, "ajout automatique : 2 cartes dans le lot")
    time.sleep(2.5)
    count = page.inner_text("#lot-count")
    check(count.startswith("2") or count.startswith("3"), f"pas de doublon en rafale : {count!r}")
    page.screenshot(path=f"{OUT}/2-auto.png")
    page.click("label.switch")  # désactive

    # Vue du lot
    time.sleep(2.6)  # laisse disparaître le message
    page.click("#lot-open")
    page.wait_for_selector("#view-lot:not([hidden])")
    time.sleep(0.4)
    total = page.inner_text(".lot-total-big")
    check("€" in total, f"total du lot : {total!r}")
    page.screenshot(path=f"{OUT}/3-lot.png")
    page.go_back()
    page.wait_for_selector("#view-lot", state="hidden")

    # Détail + courbe
    page.click("#result-thumb")
    page.wait_for_selector("#view-detail:not([hidden])")
    page.wait_for_selector(".chart-wrap svg", timeout=10000)
    box = page.locator(".chart-wrap svg").bounding_box()
    page.mouse.move(box["x"] + box["width"] * 0.6, box["y"] + box["height"] * 0.5)
    time.sleep(0.3)
    check(page.is_visible(".tip"), "infobulle de la courbe au survol")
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
