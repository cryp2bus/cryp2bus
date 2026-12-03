# Creates the synthetic TEST demo accounts through the Auth admin API of the TEST project.
# Passwords are generated and written only to C2B_DEMO_ACCOUNTS_FILE (never printed, never committed).
import json, os, secrets, string, subprocess, urllib.request, sys
REF = os.environ.get("C2B_TEST_REF", "qxymtmbdtlsuiuknpizl")
assert REF != "kcctcxoqtairukyjxblm", "never seed PROD"
tok = os.environ["C2B_SUPABASE_ACCESS_TOKEN"]
req = urllib.request.Request(f"https://api.supabase.com/v1/projects/{REF}/api-keys?reveal=true", headers={"Authorization": f"Bearer {tok}"})
keys = json.load(urllib.request.urlopen(req))
svc = [k["api_key"] for k in keys if k["name"] == "service_role"][0]
users = [
  ("staff-admin-1@demo.cryp2bus.test", "Demo Admin One"),
  ("staff-admin-2@demo.cryp2bus.test", "Demo Admin Two"),
  ("staff-ops@demo.cryp2bus.test", "Demo Ops"),
  ("staff-compliance@demo.cryp2bus.test", "Demo Compliance"),
  ("owner@nordlicht-demo.test", "Demo Owner Nordlicht"),
  ("trader@nordlicht-demo.test", "Demo Trader Nordlicht"),
  ("viewer@nordlicht-demo.test", "Demo Viewer Nordlicht"),
  ("owner@rotterdam-freight-demo.test", "Demo Owner Rotterdam"),
  ("owner@lumiere-demo.test", "Demo Owner Lumiere"),
  ("owner@alpine-demo.test", "Demo Owner Alpine"),
  ("owner@gulf-links-demo.test", "Demo Owner Gulf"),
]
path = os.environ.get("C2B_DEMO_ACCOUNTS_FILE") or sys.exit("set C2B_DEMO_ACCOUNTS_FILE (outside the repo, chmod 600)")
existing = {}
if os.path.exists(path):
    for line in open(path):
        if "\t" in line: e, p = line.rstrip("\n").split("\t", 1); existing[e] = p
out = {}
alphabet = string.ascii_letters + string.digits
for email, name in users:
    pw = existing.get(email) or ("Demo-" + "".join(secrets.choice(alphabet) for _ in range(16)))
    body = json.dumps({"email": email, "password": pw, "email_confirm": True, "user_metadata": {"full_name": name}}).encode()
    r = urllib.request.Request(f"https://{REF}.supabase.co/auth/v1/admin/users", data=body, method="POST",
        headers={"Authorization": f"Bearer {svc}", "apikey": svc, "Content-Type": "application/json"})
    try:
        res = json.load(urllib.request.urlopen(r)); out[email] = res["id"]; print("created", email)
    except urllib.error.HTTPError as e:
        print("skip", email, e.code, e.read()[:120])
    existing[email] = pw
fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
with os.fdopen(fd, "w") as f:
    f.write("# TEST demo accounts (cryp2bus-test only, synthetic). email<TAB>password\n")
    for e, p in existing.items(): f.write(f"{e}\t{p}\n")
