"""Explicit developer-only sync for metadata. Never invoked during coaching."""
import argparse
import json
from pathlib import Path
import re
import time
from urllib import request, robotparser
from urllib.parse import urlsplit
import xml.etree.ElementTree as ET

ORIGIN = "https://agenticskills.io"
INDEX = ORIGIN + "/skills"
CACHE = Path(__file__).resolve().parents[1] / ".local" / "agenticskills"
DATA = Path(__file__).parent / "data"
CATALOG = DATA / "agenticskills.json"
AGENT = "GHOST-SkillIndex/1.0"
_SLUG = re.compile(r"[a-z0-9][a-z0-9-]{0,119}")
_LIMIT = 2_000_000


def _text(value, limit=160):
    if (not isinstance(value, str) or not value.strip() or len(value) > limit or
            re.search(r"[\x00-\x1f<>\u202a-\u202e\u2066-\u2069]", value)):
        raise ValueError("Unexpected metadata field")
    return value.strip()


def _url(value, domain):
    url = urlsplit(_text(value, 700))
    if url.scheme != "https" or url.netloc != domain or not url.path.startswith("/"):
        raise ValueError("Unknown source URL host")
    return value


def parse_index(page, sitemap):
    """Check the visible count, structured item list and sitemap independently."""
    blocks = re.findall(r'<script type="application/ld\+json">(.*?)</script>', page, re.S)
    objects = []
    for block in blocks:
        value = json.loads(block)
        objects.extend(value if isinstance(value, list) else [value])
    listing = next((o["mainEntity"] for o in objects
                    if isinstance(o, dict) and o.get("@type") == "CollectionPage"), None)
    if not listing:
        raise ValueError("Missing public CollectionPage")
    names = {}
    for item in listing["itemListElement"]:
        slug = item["url"].removeprefix(INDEX + "/")
        if not item["url"].startswith(INDEX + "/") or not _SLUG.fullmatch(slug) or slug in names:
            raise ValueError("Unexpected or repeated skill ID")
        names[slug] = _text(item["name"])
    urls = [el.text for el in ET.fromstring(sitemap).iterfind(".//{*}loc")
            if el.text and el.text.startswith(INDEX + "/")]
    visible = re.search(r"(\d+)\s*curated agent skills", page.replace("<!-- -->", ""))
    if (not names or not visible or len(names) != int(visible[1])
            or len(names) != listing["numberOfItems"] or len(urls) != len(names)
            or set(urls) != {INDEX + "/" + slug for slug in names}):
        raise ValueError("Directory count or sitemap mismatch")
    return names


def parse_detail(page, slug, title, notes=None):
    """Decode public page data as JSON, not JavaScript. Drop all executable fields."""
    chunks = re.findall(r"self\.__next_f\.push\((\[1,.*?\])\)</script>", page, re.S)
    payload = "".join(json.loads(chunk)[1] for chunk in chunks)
    for match in re.finditer(r'"skill":(?=\{)', payload):
        item, _ = json.JSONDecoder().raw_decode(payload, match.end())
        if item.get("slug") == slug:
            break
    else:
        raise ValueError("Missing matching skill detail: " + slug)
    if item["name"] != title or not _SLUG.fullmatch(slug):
        raise ValueError("Inconsistent skill identity: " + slug)
    for field in ("tags", "platforms"):
        if not isinstance(item[field], list) or not item[field]:
            raise ValueError("Unexpected " + field + ": " + slug)
    if notes is not None:
        # Local reference only. Keep third-party prose out of prompts and the team repo.
        note = {k: item.get(k) for k in (
            "description", "longDescription", "whenToUse", "whenNotToUse", "faq",
            "quality", "price", "isOfficial", "untested", "addedAt",
        )}
        # Large strings in the page payload can be React references. Use the
        # matching public structured description rather than dereferencing JS.
        if str(note["longDescription"]).startswith("$"):
            blocks = re.findall(r'<script type="application/ld\+json">(.*?)</script>', page, re.S)
            descriptions = []
            for block in blocks:
                data = json.loads(block)
                for obj in (data if isinstance(data, list) else [data]):
                    if obj.get("@type") == "SoftwareApplication" and obj.get("name") == title:
                        descriptions.append(obj.get("description"))
            if not descriptions or not descriptions[0]:
                raise ValueError("Missing long description: " + slug)
            note["longDescription"] = descriptions[0]
        notes[slug] = note
    return {
        "slug": slug,
        "name": _text(title),
        "author": _text(item["author"]["name"]),
        "category": _text(item["category"]),
        "tags": [_text(t) for t in item["tags"]],
        "platforms": [_text(p) for p in item["platforms"]],
        "source": _url(item["githubUrl"], "github.com"),
        "skillMdUrl": _url(item["skillMdUrl"], "raw.githubusercontent.com") if item.get("skillMdUrl") else None,
        "listedLicense": _text(item.get("license") or "unknown"),
        "updated": _text(item["lastUpdated"]),
    }


class NoRedirect(request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def _download(path):
    # Every URL is a fixed directory path or a previously validated slug.
    req = request.Request(ORIGIN + path, headers={"User-Agent": AGENT})
    with request.build_opener(NoRedirect).open(req, timeout=20) as response:
        body = response.read(_LIMIT + 1)
    if len(body) > _LIMIT:
        raise ValueError("Unexpected page size")
    return body.decode("utf-8")


def _save(path, contents):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(contents, encoding="utf-8", newline="\n")
    tmp.replace(path)


def build(cache=CACHE, refresh=False, notes=None):
    policy = robotparser.RobotFileParser()
    if refresh:
        policy.parse(_download("/robots.txt").splitlines())

    def read(path):
        file = cache / (path[1:].replace("/", "_") + ".raw")
        if refresh:
            if not policy.can_fetch(AGENT, ORIGIN + path):
                raise ValueError("Restricted path")
            time.sleep(max(1, policy.crawl_delay(AGENT) or 0))
            content = _download(path)
            _save(file, content)
            return content
        return file.read_text(encoding="utf-8")

    page = read("/skills")
    names = parse_index(page, read("/sitemap.xml"))
    version = re.search(r"Index live · v([\d.]+)", page.replace("<!-- -->", ""))
    if not version:
        raise ValueError("Missing directory version")
    records = []
    for slug, title in names.items():
        try:
            records.append(parse_detail(read("/skills/" + slug), slug, title, notes))
        except (ValueError, KeyError, TypeError) as exc:
            raise ValueError("Invalid detail for " + slug) from exc
    return {"version": 1, "directory": INDEX, "directoryVersion": version[1],
            "count": len(records), "skills": sorted(records, key=lambda x: x["slug"])}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--refresh", action="store_true", help="download with permission, otherwise use local cache")
    parser.add_argument("--check", action="store_true", help="compare with checked-in metadata without changing it")
    ns = parser.parse_args()
    notes = {}
    catalog = build(refresh=ns.refresh, notes=notes)
    topic_ids = [line.split("\t")[0] for line in (DATA / "topics.tsv").read_text(encoding="utf-8").splitlines()]
    if sorted(topic_ids) != [row["slug"] for row in catalog["skills"]]:
        added = set(notes).difference(topic_ids)
        removed = set(topic_ids).difference(notes)
        raise SystemExit(f"Review Korean topics before updating. Added {sorted(added)}, removed {sorted(removed)}")
    if ns.check:
        if json.loads(CATALOG.read_text(encoding="utf-8")) != catalog:
            raise SystemExit("Metadata differs from snapshot")
    else:
        _save(CACHE / "notes.json", json.dumps(notes, ensure_ascii=False, indent=2) + "\n")
        _save(CATALOG, json.dumps(catalog, ensure_ascii=False, indent=2) + "\n")
    print(f"{catalog['count']} skills, directory {catalog['directoryVersion']}")


if __name__ == "__main__":
    main()
