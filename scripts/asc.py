"""App Store Connect helper for the Mac App Store workflow (.github/workflows/mac-app-store.yml).

Uses the App Store Connect API key saved as repository secrets (ASC_ISSUER_ID, ASC_KEY_ID, ASC_KEY_P8).

  python scripts/asc.py prepare DIR   register the bundle ID if needed, make a fresh signing key, create the two
                                      Mac App Store certificates and a provisioning profile for this run, and
                                      write them to DIR (plus state.json for cleanup and env for the workflow)
  python scripts/asc.py cleanup DIR   revoke this run's certificates and delete its profile

Certificates live only for one run: apps already uploaded to the App Store are not affected when the
certificate that signed them is revoked (Apple re-signs App Store apps), and nothing secret has to be stored.
"""
import base64, json, os, secrets, sys, time
from pathlib import Path

import jwt, requests
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.hazmat.primitives.serialization import pkcs12
from cryptography.x509.oid import NameOID

API = "https://api.appstoreconnect.apple.com/v1"
BUNDLE_ID = "io.github.afiqulc.lightbox"
APP_NAME = "Lightbox Viewer"


def token():
    key = os.environ["ASC_KEY_P8"].strip()
    now = int(time.time())
    return jwt.encode({"iss": os.environ["ASC_ISSUER_ID"].strip(), "iat": now, "exp": now + 900, "aud": "appstoreconnect-v1"},
                      key, algorithm="ES256", headers={"kid": os.environ["ASC_KEY_ID"].strip(), "typ": "JWT"})


def call(method, path, body=None, ok=(200, 201, 204)):
    r = requests.request(method, API + path, json=body, timeout=60, headers={"Authorization": f"Bearer {token()}"})
    if r.status_code not in ok:
        errs = r.json().get("errors", []) if r.headers.get("content-type", "").startswith("application/json") else []
        msg = "; ".join(f"{e.get('title')}: {e.get('detail')}" for e in errs) or r.text[:300]
        sys.exit(f"App Store Connect said {r.status_code} for {method} {path.split('?')[0]}: {msg}")
    return r.json() if r.content else {}


def bundle_id():
    for b in call("GET", f"/bundleIds?filter[identifier]={BUNDLE_ID}&limit=50")["data"]:
        if b["attributes"]["identifier"] == BUNDLE_ID:
            return b["id"]
    print(f"Registering the bundle ID {BUNDLE_ID}")
    return call("POST", "/bundleIds", {"data": {"type": "bundleIds", "attributes": {
        "identifier": BUNDLE_ID, "name": APP_NAME, "platform": "MAC_OS"}}})["data"]["id"]


def prepare(out):
    out.mkdir(parents=True, exist_ok=True)
    state = {"certificates": [], "profile": None}
    sf = out / "state.json"
    try:
        bid = bundle_id()
        key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        csr = (x509.CertificateSigningRequestBuilder()
               .subject_name(x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "Lightbox Viewer CI")]))
               .sign(key, hashes.SHA256()))
        csr_b64 = base64.b64encode(csr.public_bytes(serialization.Encoding.DER)).decode()
        certs = {}
        for kind, ctype in (("app", "MAC_APP_DISTRIBUTION"), ("installer", "MAC_INSTALLER_DISTRIBUTION")):
            d = call("POST", "/certificates", {"data": {"type": "certificates", "attributes": {
                "certificateType": ctype, "csrContent": csr_b64}}})["data"]
            state["certificates"].append(d["id"]); sf.write_text(json.dumps(state))
            certs[kind] = x509.load_der_x509_certificate(base64.b64decode(d["attributes"]["certificateContent"]))
            print(f"Created {ctype} certificate: {certs[kind].subject.rfc4514_string()}")
        team = certs["app"].subject.get_attributes_for_oid(NameOID.ORGANIZATIONAL_UNIT_NAME)[0].value
        prof = call("POST", "/profiles", {"data": {"type": "profiles",
            "attributes": {"name": f"Lightbox MAS CI {int(time.time())}", "profileType": "MAC_APP_STORE"},
            "relationships": {"bundleId": {"data": {"type": "bundleIds", "id": bid}},
                              "certificates": {"data": [{"type": "certificates", "id": state["certificates"][0]}]}}}})["data"]
        state["profile"] = prof["id"]; sf.write_text(json.dumps(state))
        (out / "embedded.provisionprofile").write_bytes(base64.b64decode(prof["attributes"]["profileContent"]))
        pw = secrets.token_urlsafe(24)
        # legacy PKCS#12 encryption so the macOS keychain can import it
        enc = (serialization.PrivateFormat.PKCS12.encryption_builder().kdf_rounds(50000)
               .key_cert_algorithm(pkcs12.PBES.PBESv1SHA1And3KeyTripleDESCBC).hmac_hash(hashes.SHA1()).build(pw.encode()))
        (out / "app.p12").write_bytes(pkcs12.serialize_key_and_certificates(b"lightbox", key, certs["app"], None, enc))
        (out / "installer.cer").write_bytes(certs["installer"].public_bytes(serialization.Encoding.DER))  # same key as app.p12
        (out / "env").write_text(f"TEAM_ID={team}\nP12_PASSWORD={pw}\n")
        print(f"Team ID {team}; profile ready")
    except SystemExit:
        cleanup(out); raise


def cleanup(out):
    sf = out / "state.json"
    if not sf.exists():
        return
    state = json.loads(sf.read_text())
    if state.get("profile"):
        call("DELETE", f"/profiles/{state['profile']}", ok=(204, 404))
    for c in state.get("certificates", []):
        call("DELETE", f"/certificates/{c}", ok=(204, 404))
    sf.unlink()
    print("Revoked this run's certificates and deleted its profile")


if __name__ == "__main__":
    cmd, d = sys.argv[1], Path(sys.argv[2])
    {"prepare": prepare, "cleanup": cleanup}[cmd](d)
