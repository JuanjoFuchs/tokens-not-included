"""Is the version just published served by the npm registry, whole? The release workflow's last step.

    python scripts/registry_served.py <package> <version> [--limit 600] [--every 30]

Asks the registry for the version's own document until it answers (a 404 means not served yet), downloads the tarball
it names, and compares the tarball's sha512 with the integrity the document lists. Exit 0 when it is served and whole,
and also when the limit passes with nothing served: npm accepted the publish already (the step before this one says so),
and on v0.1.0 it served the version about four minutes after a one-minute check had failed the job. That case prints a
GitHub warning, "published, not yet served", instead. Exit 1 when the tarball's sha512 is not its listed integrity."""
import argparse
import base64
import hashlib
import json
import sys
import time
import urllib.error
import urllib.request

REGISTRY = "https://registry.npmjs.org"
EXIT = {"served": 0, "not-yet-served": 0, "integrity-mismatch": 1}


class NotFound(Exception):
    """The registry answered 404: not served yet."""


def fetch(url: str) -> bytes:
    try:
        with urllib.request.urlopen(url, timeout=60) as r:
            return r.read()
    except urllib.error.HTTPError as e:
        if e.code == 404:
            raise NotFound(url) from e
        raise


def sri(data: bytes) -> str:
    """The subresource-integrity string npm lists for a tarball: sha512-<base64>."""
    return "sha512-" + base64.b64encode(hashlib.sha512(data).digest()).decode()


def wait(package: str, version: str, get=fetch, sleep=time.sleep, now=time.monotonic, limit: float = 600,
         every: float = 30) -> str:
    """Waits until `package@version` is served and whole: "served", "not-yet-served" past `limit` seconds, or
    "integrity-mismatch". A network error other than 404 is waited through like a 404."""
    start = now()
    while True:
        try:
            doc = json.loads(get(f"{REGISTRY}/{package}/{version}"))
            dist = doc["dist"]
            got = sri(get(dist["tarball"]))
            if got != dist["integrity"]:
                print(f"{package}@{version}: the tarball's sha512 is {got}, its listed integrity {dist['integrity']}")
                return "integrity-mismatch"
            print(f"{package}@{version} is served, its tarball whole ({got[:24]}...), after {now() - start:.0f} s")
            return "served"
        except (NotFound, urllib.error.URLError, TimeoutError):
            pass
        if now() - start >= limit:
            print(f"::warning::{package}@{version} is published (the publish step said so) and not yet served by the "
                  f"registry after {limit:.0f} s; check https://www.npmjs.com/package/{package}/v/{version}")
            return "not-yet-served"
        sleep(every)


def main() -> int:
    p = argparse.ArgumentParser(description="Is the version just published served by the npm registry, whole?")
    p.add_argument("package")
    p.add_argument("version")
    p.add_argument("--limit", type=float, default=600, help="seconds to wait for it to be served (default 600)")
    p.add_argument("--every", type=float, default=30, help="seconds between asks (default 30)")
    a = p.parse_args()
    return EXIT[wait(a.package, a.version, limit=a.limit, every=a.every)]


if __name__ == "__main__":
    sys.exit(main())
