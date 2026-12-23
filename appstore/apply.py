"""App Store の掲載情報（appstore/metadata.json とスクリーンショット）を App Store Connect に登録する。
TestFlight ワークフローを upload=store-apply で実行したときだけ動く。審査への提出はしない。
公開ログに出るので、結果の状態コードと Apple のエラーだけを出す（キーや個人情報は出さない）。
"""
import hashlib, json, os, sys, time, urllib.error, urllib.request
import jwt

ROOT = os.path.dirname(os.path.abspath(__file__))
META = json.load(open(os.path.join(ROOT, "metadata.json"), encoding="utf-8"))
SHOTS = {   # 画面の種類 → ファイル（並べる順）
    "APP_IPHONE_67": ["iphone-1-monitor.png", "iphone-2-timer.png", "iphone-3-monitor-timer.png", "iphone-4-welcome.png"],
    "APP_IPAD_PRO_3GEN_129": ["ipad-1-monitor.png", "ipad-2-timer.png", "ipad-3-monitor-timer.png", "ipad-4-welcome.png"],
}

kid = os.environ["ASC_KEY_ID"].strip(); iss = os.environ["ASC_ISSUER_ID"].strip()
key = open(os.path.expanduser(f"~/private_keys/AuthKey_{kid}.p8")).read()
tok = jwt.encode({"iss": iss, "iat": int(time.time()), "exp": int(time.time()) + 1200, "aud": "appstoreconnect-v1"},
                 key, algorithm="ES256", headers={"kid": kid, "typ": "JWT"})
failed = []


def call(method, path, body=None):
    req = urllib.request.Request("https://api.appstoreconnect.apple.com" + path, method=method,
                                 data=json.dumps(body).encode() if body is not None else None,
                                 headers={"Authorization": "Bearer " + tok, "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req) as r:
            raw = r.read()
            return r.status, (json.loads(raw) if raw else {})
    except urllib.error.HTTPError as e:
        raw = e.read()
        try: return e.code, json.loads(raw or b"{}")
        except ValueError: return e.code, {}


def show(label, st, js):
    errs = [f"{e.get('title')}: {e.get('detail', '')}" for e in js.get("errors", [])]
    print(f"{label}: {st}", errs if errs else "")
    if st >= 400: failed.append(label)


st, js = call("GET", "/v1/apps?filter[bundleId]=jp.hrteammonitor.app")
app = js["data"][0]["id"]
loc = META["locale"]

# アプリ全体：他社の著作物を使っていない
show("contentRights", *call("PATCH", f"/v1/apps/{app}", {"data": {"type": "apps", "id": app,
     "attributes": {"contentRightsDeclaration": META["contentRights"]}}}))

# カテゴリー・サブタイトル・プライバシーポリシー（編集できる appInfo）
st, js = call("GET", f"/v1/apps/{app}/appInfos")
infos = [i for i in js.get("data", []) if (i["attributes"].get("appStoreState") or i["attributes"].get("state")) in
         ("PREPARE_FOR_SUBMISSION", "DEVELOPER_REJECTED", "REJECTED", "METADATA_REJECTED", "WAITING_FOR_REVIEW", None)]
info = infos[0]["id"] if infos else None
if not info:
    print("appInfo: 公開中で編集できないので、カテゴリー・名前は変更しません")
if info: show("categories", *call("PATCH", f"/v1/appInfos/{info}", {"data": {"type": "appInfos", "id": info, "relationships": {
    "primaryCategory": {"data": {"type": "appCategories", "id": META["primaryCategory"]}},
    "secondaryCategory": {"data": {"type": "appCategories", "id": META["secondaryCategory"]}}}}}))
st, js = call("GET", f"/v1/appInfos/{info}/appInfoLocalizations") if info else (200, {})
il = [l for l in js.get("data", []) if l["attributes"]["locale"] == loc]
if not info:
    pass
elif il:
    show("name/subtitle/privacyPolicyUrl", *call("PATCH", f"/v1/appInfoLocalizations/{il[0]['id']}", {"data": {
        "type": "appInfoLocalizations", "id": il[0]["id"],
        "attributes": {"name": META["name"], "subtitle": META["subtitle"], "privacyPolicyUrl": META["privacyPolicyUrl"]}}}))
else:
    print("appInfoLocalization が見つかりません:", loc); failed.append("appInfoLocalization")

# アプリ内課金（有料機能・買い切り）：審査中で編集できるバージョンがなくても登録できるよう、バージョンより先に。まだなければ作って、名前・値段・配信国・審査用スクショを入れる
IAP = META.get("iap")
if IAP:
    st, js = call("GET", f"/v1/apps/{app}/inAppPurchasesV2?filter[productId]={IAP['productId']}&limit=1")
    if js.get("data"):
        iap = js["data"][0]["id"]; print("iap: もうあります", js["data"][0]["attributes"].get("state"))
    else:
        st, js = call("POST", "/v2/inAppPurchases", {"data": {"type": "inAppPurchases",
            "attributes": {"name": IAP["refName"], "productId": IAP["productId"], "inAppPurchaseType": "NON_CONSUMABLE",
                           "reviewNote": IAP["reviewNote"]},
            "relationships": {"app": {"data": {"type": "apps", "id": app}}}}})
        show("iap create", st, js)
        iap = js["data"]["id"] if st < 400 else None
    if iap:
        st, js = call("GET", f"/v2/inAppPurchases/{iap}/inAppPurchaseLocalizations")
        il = [l for l in js.get("data", []) if l["attributes"]["locale"] == loc]
        body = {"name": IAP["name"], "description": IAP["description"]}
        if il:
            show("iap localization", *call("PATCH", f"/v1/inAppPurchaseLocalizations/{il[0]['id']}", {"data": {
                "type": "inAppPurchaseLocalizations", "id": il[0]["id"], "attributes": body}}))
        else:
            show("iap localization", *call("POST", "/v1/inAppPurchaseLocalizations", {"data": {"type": "inAppPurchaseLocalizations",
                "attributes": {"locale": loc, **body},
                "relationships": {"inAppPurchaseV2": {"data": {"type": "inAppPurchases", "id": iap}}}}}))
        # 値段（日本 500円）
        st, js = call("GET", f"/v2/inAppPurchases/{iap}/pricePoints?filter[territory]={IAP['territory']}&limit=8000")
        pp = [x["id"] for x in js.get("data", []) if x["attributes"].get("customerPrice") == IAP["price"]]
        if not pp:
            print("iap price: 値段が見つかりません", st); failed.append("iap price")
        else:
            show("iap price", *call("POST", "/v1/inAppPurchasePriceSchedules", {
                "data": {"type": "inAppPurchasePriceSchedules", "relationships": {
                    "inAppPurchase": {"data": {"type": "inAppPurchases", "id": iap}},
                    "baseTerritory": {"data": {"type": "territories", "id": IAP["territory"]}},
                    "manualPrices": {"data": [{"type": "inAppPurchasePrices", "id": "${p1}"}]}}},
                "included": [{"type": "inAppPurchasePrices", "id": "${p1}", "attributes": {"startDate": None},
                              "relationships": {"inAppPurchasePricePoint": {"data": {"type": "inAppPurchasePricePoints", "id": pp[0]}}}}]}))
        # 配信国（日本だけ。アプリと同じ）
        st, js = call("POST", "/v1/inAppPurchaseAvailabilities", {"data": {"type": "inAppPurchaseAvailabilities",
            "attributes": {"availableInNewTerritories": False},
            "relationships": {"inAppPurchase": {"data": {"type": "inAppPurchases", "id": iap}},
                              "availableTerritories": {"data": [{"type": "territories", "id": IAP["territory"]}]}}}})
        if st == 409: print("iap availability: 設定済み")
        else: show("iap availability", st, js)
        # 審査用のスクショ（購入の画面）
        st, js = call("GET", f"/v2/inAppPurchases/{iap}/appStoreReviewScreenshot")
        if js.get("data"):
            print("iap screenshot: 登録済み")
        else:
            data = open(os.path.join(ROOT, IAP["screenshot"]), "rb").read()
            st, js = call("POST", "/v1/inAppPurchaseAppStoreReviewScreenshots", {"data": {"type": "inAppPurchaseAppStoreReviewScreenshots",
                "attributes": {"fileName": os.path.basename(IAP["screenshot"]), "fileSize": len(data)},
                "relationships": {"inAppPurchaseV2": {"data": {"type": "inAppPurchases", "id": iap}}}}})
            if st >= 400:
                show("iap screenshot reserve", st, js)
            else:
                shot = js["data"]["id"]; ok = True
                for op in js["data"]["attributes"].get("uploadOperations") or []:
                    req = urllib.request.Request(op["url"], method=op["method"], data=data[op["offset"]: op["offset"] + op["length"]],
                                                 headers={h["name"]: h["value"] for h in op.get("requestHeaders", [])})
                    try:
                        with urllib.request.urlopen(req) as r: pass
                    except urllib.error.HTTPError as e:
                        ok = False; print(f"iap screenshot upload part: {e.code}")
                show("iap screenshot", *call("PATCH", f"/v1/inAppPurchaseAppStoreReviewScreenshots/{shot}", {"data": {
                    "type": "inAppPurchaseAppStoreReviewScreenshots", "id": shot,
                    "attributes": {"uploaded": ok, "sourceFileChecksum": hashlib.md5(data).hexdigest()}}}))

# バージョン 1.0：公開は手動（非公開配布の承認前に公開されないように）
st, js = call("GET", f"/v1/apps/{app}/appStoreVersions?filter[appStoreState]=PREPARE_FOR_SUBMISSION,DEVELOPER_REJECTED,REJECTED,METADATA_REJECTED&limit=1")
if not js.get("data"):
    # 編集できるバージョンがなければ、metadata.json の version で新しく作る（前の版の掲載情報は Apple が引き継ぐ）
    st, js = call("POST", "/v1/appStoreVersions", {"data": {"type": "appStoreVersions",
        "attributes": {"platform": "IOS", "versionString": META["version"]},
        "relationships": {"app": {"data": {"type": "apps", "id": app}}}}})
    show(f"create version {META['version']}", st, js)
    if st >= 400: raise SystemExit("バージョンを作れませんでした")
    js = {"data": [js["data"]]}
ver = js["data"][0]["id"]
vs = js["data"][0]["attributes"].get("versionString")
print("editing version:", vs)
if vs != META["version"]:
    show("versionString", *call("PATCH", f"/v1/appStoreVersions/{ver}", {"data": {"type": "appStoreVersions", "id": ver,
         "attributes": {"versionString": META["version"]}}}))
show("releaseType", *call("PATCH", f"/v1/appStoreVersions/{ver}", {"data": {"type": "appStoreVersions", "id": ver,
     "attributes": {"releaseType": META["releaseType"]}}}))

# 説明文など
st, js = call("GET", f"/v1/appStoreVersions/{ver}/appStoreVersionLocalizations")
vl = [l for l in js.get("data", []) if l["attributes"]["locale"] == loc]
if not vl:
    raise SystemExit(f"バージョンの {loc} の掲載情報が見つかりません")
vloc = vl[0]["id"]
show("description/keywords/promo/support/whatsNew", *call("PATCH", f"/v1/appStoreVersionLocalizations/{vloc}", {"data": {
    "type": "appStoreVersionLocalizations", "id": vloc, "attributes": {
        "description": META["description"], "keywords": META["keywords"],
        "promotionalText": META["promotionalText"], "supportUrl": META["supportUrl"],
        **({"whatsNew": META["whatsNew"]} if META.get("whatsNew") and META["version"] != "1.0" else {})}}}))

# 審査メモ（連絡先は App Store Connect の画面で入れてもらう）
st, js = call("GET", f"/v1/appStoreVersions/{ver}/appStoreReviewDetail")
if st == 200 and js.get("data"):
    rid = js["data"]["id"]
    if (js["data"]["attributes"].get("notes") or "") == META["reviewNotes"]:
        print("reviewNotes: 変更なし")
    else:
        st, js = call("PATCH", f"/v1/appStoreReviewDetails/{rid}", {"data": {"type": "appStoreReviewDetails", "id": rid,
                      "attributes": {"notes": META["reviewNotes"], "demoAccountRequired": False}}})
        if st == 409 and any("contact" in (e.get("detail") or "") for e in js.get("errors", [])):
            # 連絡先（名前・電話・メール）は App Store Connect の画面で入れてもらう。入れたあとにもう一度実行すれば更新される
            print("reviewNotes: 連絡先がまだ空なので更新できません（画面で連絡先を入れてから、もう一度実行）")
        else:
            show("reviewNotes", st, js)
else:
    show("reviewNotes", *call("POST", "/v1/appStoreReviewDetails", {"data": {"type": "appStoreReviewDetails",
         "attributes": {"notes": META["reviewNotes"], "demoAccountRequired": False},
         "relationships": {"appStoreVersion": {"data": {"type": "appStoreVersions", "id": ver}}}}}))

# スクリーンショット：種類ごとに入れ直す
st, js = call("GET", f"/v1/appStoreVersionLocalizations/{vloc}/appScreenshotSets?include=appScreenshots&limit=50")
sets = {s["attributes"]["screenshotDisplayType"]: s for s in js.get("data", [])}
for dtype, files in SHOTS.items():
    s = sets.get(dtype)
    if s:
        for old in (s.get("relationships", {}).get("appScreenshots", {}).get("data") or []):
            show(f"{dtype} remove old", *call("DELETE", f"/v1/appScreenshots/{old['id']}"))
        sid = s["id"]
    else:
        st, js = call("POST", "/v1/appScreenshotSets", {"data": {"type": "appScreenshotSets",
            "attributes": {"screenshotDisplayType": dtype},
            "relationships": {"appStoreVersionLocalization": {"data": {"type": "appStoreVersionLocalizations", "id": vloc}}}}})
        show(f"{dtype} set", st, js)
        if st >= 400: continue
        sid = js["data"]["id"]
    for name in files:
        data = open(os.path.join(ROOT, "screenshots", name), "rb").read()
        st, js = call("POST", "/v1/appScreenshots", {"data": {"type": "appScreenshots",
            "attributes": {"fileName": name, "fileSize": len(data)},
            "relationships": {"appScreenshotSet": {"data": {"type": "appScreenshotSets", "id": sid}}}}})
        if st >= 400: show(f"{name} reserve", st, js); continue
        shot = js["data"]["id"]
        ok = True
        for op in js["data"]["attributes"].get("uploadOperations") or []:
            part = data[op["offset"]: op["offset"] + op["length"]]
            req = urllib.request.Request(op["url"], method=op["method"], data=part,
                                         headers={h["name"]: h["value"] for h in op.get("requestHeaders", [])})
            try:
                with urllib.request.urlopen(req) as r: pass
            except urllib.error.HTTPError as e:
                ok = False; print(f"{name} upload part: {e.code}")
        show(f"{name}", *call("PATCH", f"/v1/appScreenshots/{shot}", {"data": {"type": "appScreenshots", "id": shot,
             "attributes": {"uploaded": ok, "sourceFileChecksum": hashlib.md5(data).hexdigest()}}}))

print("失敗:", failed if failed else "なし")
sys.exit(1 if failed else 0)
