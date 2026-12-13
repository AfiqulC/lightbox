"""Fill in the Mac App Store listing from store/mac-app-store/listing.json (run by .github/workflows/mac-app-store-listing.yml).

  python scripts/asc_listing.py store/mac-app-store [--build]

Sets the name, subtitle, description, keywords, URLs, copyright, categories, age rating, price (free), availability,
review notes and screenshots of the version being prepared, and, with --build, attaches the newest processed build.
It never submits for review. App Privacy and the reviewer contact details are left for the person to fill in on the
App Store Connect website. Each step is reported on its own, so one failure does not stop the rest.
"""
import hashlib, json, sys
from pathlib import Path

import requests

import asc

ROOT = "https://api.appstoreconnect.apple.com"
problems = []


class ApiError(Exception):
    pass


def req(method, path, body=None):
    url = path if path.startswith("http") else ROOT + (path if path.startswith("/v") else "/v1" + path)
    r = requests.request(method, url, json=body, timeout=120, headers={"Authorization": f"Bearer {asc.token()}"})
    if r.status_code >= 300:
        try:
            errs = r.json().get("errors", [])
        except ValueError:
            errs = []
        msg = "; ".join(f"{e.get('title')}: {e.get('detail')}" for e in errs) or r.text[:300]
        raise ApiError(f"{r.status_code} for {method} {url.split('?')[0].replace(ROOT, '')}: {msg}")
    return r.json() if r.content else {}


def step(label, fn, *a):
    try:
        out = fn(*a)
        print(f"OK    {label}" + (f": {out}" if isinstance(out, str) else ""))
        return out
    except Exception as e:  # report and carry on
        problems.append(label)
        print(f"FAIL  {label}: {e}")


def editable(items, key="appStoreState"):
    for it in items:
        if it["attributes"].get(key) in ("PREPARE_FOR_SUBMISSION", "DEVELOPER_REJECTED", "REJECTED", "METADATA_REJECTED",
                                          "INVALID_BINARY", "WAITING_FOR_REVIEW", None):
            return it
    return items[0] if items else None


def main(folder, attach_build):
    L = json.loads((folder / "listing.json").read_text())
    app = next((a for a in req("GET", f"/apps?filter[bundleId]={asc.BUNDLE_ID}")["data"]
                if a["attributes"]["bundleId"] == asc.BUNDLE_ID), None)
    if not app:
        sys.exit(f"No app with the bundle ID {asc.BUNDLE_ID}: create it in App Store Connect first.")
    aid = app["id"]
    print(f"App: {app['attributes']['name']} ({aid}), primary language {app['attributes'].get('primaryLocale')}")

    infos = req("GET", f"/apps/{aid}/appInfos")["data"]
    info = editable(infos, "state") if any("state" in i["attributes"] for i in infos) else editable(infos)
    vers = req("GET", f"/apps/{aid}/appStoreVersions?filter[platform]=MAC_OS")["data"]
    ver = editable(vers)
    if not ver:
        sys.exit("No macOS version found in App Store Connect.")
    print(f"Version {ver['attributes']['versionString']} ({ver['attributes'].get('appStoreState')})")

    def app_info_text():
        locs = req("GET", f"/appInfos/{info['id']}/appInfoLocalizations")["data"]
        for loc in locs:
            req("PATCH", f"/appInfoLocalizations/{loc['id']}", {"data": {"type": "appInfoLocalizations", "id": loc["id"],
                "attributes": {"name": L["name"], "subtitle": L["subtitle"], "privacyPolicyUrl": L["privacyPolicyUrl"]}}})
        return ", ".join(l["attributes"]["locale"] for l in locs)

    def categories():
        req("PATCH", f"/appInfos/{info['id']}", {"data": {"type": "appInfos", "id": info["id"], "relationships": {
            "primaryCategory": {"data": {"type": "appCategories", "id": L["primaryCategory"]}},
            "secondaryCategory": {"data": {"type": "appCategories", "id": L["secondaryCategory"]}}}}})

    def content_rights():
        req("PATCH", f"/apps/{aid}", {"data": {"type": "apps", "id": aid,
                                             "attributes": {"contentRightsDeclaration": L["contentRights"]}}})

    def age_rating():
        d = req("GET", f"/appInfos/{info['id']}/ageRatingDeclaration")["data"]
        # Apple wants every question answered in one request: graded questions take NONE / INFREQUENT_OR_MILD /
        # FREQUENT_OR_INTENSE, yes/no questions take true or false. Anything not listed here is left as it is.
        graded = {"alcoholTobaccoOrDrugUseOrReferences", "contests", "gamblingSimulated", "gunsOrOtherWeapons",
                  "horrorOrFearThemes", "matureOrSuggestiveThemes", "medicalOrTreatmentInformation",
                  "profanityOrCrudeHumor", "sexualContentGraphicAndNudity", "sexualContentOrNudity",
                  "violenceCartoonOrFantasy", "violenceRealistic", "violenceRealisticProlongedGraphicOrSadistic"}
        yes_no = {"advertising", "ageAssurance", "datingAndRelationships", "gambling", "healthOrWellnessTopics", "lootBox",
                  "messagingAndChat", "parentalControls", "sharedLocation", "socialMedia", "socialMediaAgeRestricted",
                  "unrestrictedWebAccess", "userGeneratedContent"}
        attrs = {k: L["ageRating"].get(k, "NONE" if k in graded else False)
                 for k in d["attributes"] if k in graded | yes_no}
        req("PATCH", f"/ageRatingDeclarations/{d['id']}", {"data": {"type": "ageRatingDeclarations", "id": d["id"],
                                                                    "attributes": attrs}})
        left = [k for k, v in d["attributes"].items() if v is None and k not in attrs]
        return f"{len(attrs)} questions answered" + (f"; not answered: {', '.join(left)}" if left else "")

    def version_fields():
        build_ver = json.loads(Path("package.json").read_text())["version"]
        attrs = {"copyright": L["copyright"]}
        if ver["attributes"]["versionString"] != build_ver:
            attrs["versionString"] = build_ver
        req("PATCH", f"/appStoreVersions/{ver['id']}", {"data": {"type": "appStoreVersions", "id": ver["id"], "attributes": attrs}})
        return f"version {build_ver}, copyright"

    def version_text():
        locs = req("GET", f"/appStoreVersions/{ver['id']}/appStoreVersionLocalizations")["data"]
        for loc in locs:
            req("PATCH", f"/appStoreVersionLocalizations/{loc['id']}", {"data": {"type": "appStoreVersionLocalizations",
                "id": loc["id"], "attributes": {k: L[k] for k in
                    ("description", "keywords", "promotionalText", "supportUrl", "marketingUrl")}}})
        return locs

    def screenshots(locs):
        for loc in locs:
            sets = req("GET", f"/appStoreVersionLocalizations/{loc['id']}/appScreenshotSets")["data"]
            s = next((x for x in sets if x["attributes"]["screenshotDisplayType"] == "APP_DESKTOP"), None)
            if s:
                for old in req("GET", f"/appScreenshotSets/{s['id']}/appScreenshots")["data"]:
                    req("DELETE", f"/appScreenshots/{old['id']}")
            else:
                s = req("POST", "/appScreenshotSets", {"data": {"type": "appScreenshotSets",
                    "attributes": {"screenshotDisplayType": "APP_DESKTOP"},
                    "relationships": {"appStoreVersionLocalization": {"data": {"type": "appStoreVersionLocalizations",
                                                                               "id": loc["id"]}}}}})["data"]
            for name in L["screenshots"]:
                data = (folder / "screenshots" / name).read_bytes()
                shot = req("POST", "/appScreenshots", {"data": {"type": "appScreenshots",
                    "attributes": {"fileName": name, "fileSize": len(data)},
                    "relationships": {"appScreenshotSet": {"data": {"type": "appScreenshotSets", "id": s["id"]}}}}})["data"]
                for op in shot["attributes"]["uploadOperations"]:
                    part = data[op["offset"]:op["offset"] + op["length"]]
                    r = requests.request(op["method"], op["url"], data=part, timeout=120,
                                         headers={h["name"]: h["value"] for h in op.get("requestHeaders") or []})
                    if r.status_code >= 300:
                        raise ApiError(f"upload of {name} failed with {r.status_code}")
                req("PATCH", f"/appScreenshots/{shot['id']}", {"data": {"type": "appScreenshots", "id": shot["id"],
                    "attributes": {"uploaded": True, "sourceFileChecksum": hashlib.md5(data).hexdigest()}}})
        return f"{len(L['screenshots'])} uploaded"

    def price_free():
        pts = req("GET", f"/apps/{aid}/appPricePoints?filter[territory]=USA&limit=200")["data"]
        free = next(p for p in pts if float(p["attributes"]["customerPrice"]) == 0)
        req("POST", "/appPriceSchedules", {"data": {"type": "appPriceSchedules", "relationships": {
            "app": {"data": {"type": "apps", "id": aid}},
            "baseTerritory": {"data": {"type": "territories", "id": "USA"}},
            "manualPrices": {"data": [{"type": "appPrices", "id": "${free}"}]}}},
            "included": [{"type": "appPrices", "id": "${free}", "attributes": {"startDate": None},
                          "relationships": {"appPricePoint": {"data": {"type": "appPricePoints", "id": free["id"]}}}}]})

    def availability():
        terr = req("GET", "/territories?limit=200")["data"]
        req("POST", "/v2/appAvailabilities", {"data": {"type": "appAvailabilities",
            "attributes": {"availableInNewTerritories": True},
            "relationships": {"app": {"data": {"type": "apps", "id": aid}},
                              "territoryAvailabilities": {"data": [{"type": "territoryAvailabilities", "id": f"${{{t['id']}}}"}
                                                                   for t in terr]}}},
            "included": [{"type": "territoryAvailabilities", "id": f"${{{t['id']}}}", "attributes": {"available": True},
                          "relationships": {"territory": {"data": {"type": "territories", "id": t["id"]}}}} for t in terr]})
        return f"{len(terr)} countries and regions"

    def review_notes():
        attrs = {"notes": L["reviewNotes"], "demoAccountRequired": False}
        try:
            d = req("GET", f"/appStoreVersions/{ver['id']}/appStoreReviewDetail")["data"]
        except ApiError:
            d = None
        if d:
            req("PATCH", f"/appStoreReviewDetails/{d['id']}", {"data": {"type": "appStoreReviewDetails", "id": d["id"], "attributes": attrs}})
        else:
            req("POST", "/appStoreReviewDetails", {"data": {"type": "appStoreReviewDetails", "attributes": attrs,
                "relationships": {"appStoreVersion": {"data": {"type": "appStoreVersions", "id": ver["id"]}}}}})

    def build():
        version = json.loads(Path("package.json").read_text())["version"]
        bs = req("GET", f"/builds?filter[app]={aid}&filter[preReleaseVersion.platform]=MAC_OS"
                        f"&filter[preReleaseVersion.version]={version}&sort=-uploadedDate&limit=5")["data"]
        if not bs:
            raise ApiError(f"no {version} build uploaded yet")
        b = bs[0]
        st = b["attributes"]["processingState"]
        if st != "VALID":
            raise ApiError(f"build {b['attributes']['version']} is still {st}: run this again once Apple has processed it")
        req("PATCH", f"/appStoreVersions/{ver['id']}/relationships/build", {"data": {"type": "builds", "id": b["id"]}})
        return f"build {version} ({b['attributes']['version']})"

    only = [a.split("=", 1)[1] for a in sys.argv if a.startswith("--only=")]
    if only:  # e.g. --only=age_rating
        step(only[0], locals()[only[0]])
        sys.exit(1 if problems else 0)
    step("Name, subtitle, privacy policy URL", app_info_text)
    step("Categories", categories)
    step("Third-party content declaration", content_rights)
    step("Age rating", age_rating)
    step("Version number and copyright", version_fields)
    locs = step("Description, keywords, promotional text, URLs", version_text)
    if locs:
        step("Screenshots", screenshots, locs)
    step("Price: free", price_free)
    step("Availability", availability)
    step("Review notes", review_notes)
    if attach_build:
        step("Attach build", build)

    print("\nStill to do on the App Store Connect website: App Privacy (Data Not Collected) and the reviewer's"
          " contact name, phone and email under App Review Information.")
    if problems:
        sys.exit(f"{len(problems)} step(s) failed: " + ", ".join(problems))


if __name__ == "__main__":
    main(Path(sys.argv[1]), "--build" in sys.argv)
