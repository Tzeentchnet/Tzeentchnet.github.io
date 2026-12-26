"""Refresh data/projects.json from GitHub (needs `gh` signed in). Uses no Claude credits.
Usage: python tools/build_data.py [--images]   (--images re-downloads and resizes screenshots; needs Pillow)"""
import io, json, re, subprocess, sys, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CAT = json.loads((ROOT / "tools/catalog.json").read_text("utf-8"))
OWNER, STATE = CAT["owner"], ROOT / "tools/.state"
COPY, OUT = ROOT / "tools/copy.json", ROOT / "data/projects.json"
QUERY = """query($c:String){user(login:"%s"){repositories(first:50,after:$c,privacy:PUBLIC,ownerAffiliations:OWNER){
pageInfo{hasNextPage endCursor} nodes{name description url isFork createdAt pushedAt stargazerCount primaryLanguage{name}
licenseInfo{spdxId} latestRelease{tagName} releases(first:10,orderBy:{field:CREATED_AT,direction:DESC}){nodes{isDraft}} parent{nameWithOwner url} defaultBranchRef{name}
readme:object(expression:"HEAD:README.md"){... on Blob{text}}}}}}""" % OWNER


def fetch():
    nodes, cursor = [], None
    while True:
        args = ["gh", "api", "graphql", "-f", "query=" + QUERY] + (["-f", "c=" + cursor] if cursor else [])
        page = json.loads(subprocess.run(args, capture_output=True, encoding="utf-8", check=True).stdout)["data"]["user"]["repositories"]
        nodes += page["nodes"]
        if not page["pageInfo"]["hasNextPage"]:
            return {n["name"]: n for n in nodes}
        cursor = page["pageInfo"]["endCursor"]


def readme_images(repo):
    text = (repo["readme"] or {}).get("text") or ""
    found = re.findall(r"!\[[^\]]*\]\(([^)\s]+)", text) + re.findall(r'<img[^>]+src="([^"]+)"', text)
    return [f.removeprefix("./") for f in found if not f.startswith("http")]


def release_link(repo):
    """GitHub's own "latest" address, so it never goes stale. It skips pre-releases and shows a single release,
    so projects with only pre-releases, or several add-ons (allReleases in catalog.json), get the full list."""
    if not any(not n["isDraft"] for n in repo["releases"]["nodes"]):
        return None
    single = repo["latestRelease"] and repo["name"] not in CAT.get("allReleases", [])
    return {"url": repo["url"] + ("/releases/latest" if single else "/releases")}


def make_image(job):
    from PIL import Image
    repo, branch, path, dest = job
    url = f"https://raw.githubusercontent.com/{OWNER}/{repo}/{branch}/{urllib.parse.quote(urllib.parse.unquote(path))}"
    im = Image.open(io.BytesIO(urllib.request.urlopen(url, timeout=30).read())).convert("RGB")
    im.thumbnail((1280, 1280))
    im.save(dest, "WEBP", quality=80, method=4)
    return dest.name


def main():
    repos, copy = fetch(), json.loads(COPY.read_text("utf-8")) if COPY.exists() else {}
    wanted = [(t, n) for t, names in CAT["projects"].items() for n in names]
    listed = {n for _, n in wanted}
    missing = sorted(listed - repos.keys())
    print("not public any more, skipped:", missing) if missing else None
    print("public but not in catalog.json:", ", ".join(sorted(repos.keys() - listed)))
    img_dir = ROOT / "assets/img"
    jobs, projects, source = [], [], {}
    for type_id, name in wanted:
        r = repos.get(name)
        if not r:
            continue
        if name in CAT.get("forkOf", {}):  # copies that GitHub does not mark as forks
            up = CAT["forkOf"][name]
            r["parent"] = {"nameWithOwner": up, "url": "https://github.com/" + up}
        images = []
        paths = readme_images(r)
        for i, tail in enumerate(CAT["images"].get(name, [])):
            # A full path names a file in the repo; a bare name is looked up in the README.
            path = tail if "/" in tail else next((p for p in paths if p.replace("/", "_").endswith(tail)), None)
            dest = img_dir / f"{name.lower()}-{i + 1}.webp"
            if path and "--images" in sys.argv:
                jobs.append((name, r["defaultBranchRef"]["name"], path, dest))
            elif not path:
                print("image gone from README:", name, tail)
            if path or dest.exists():
                images.append((dest, tail))
        c = copy.get(name, {})
        projects.append({
            "id": name, "type": type_id, "title": c.get("title", name), "subtitle": c.get("subtitle", ""),
            "blurb": c.get("blurb", r["description"] or ""), "tags": c.get("tags", []), "url": r["url"],
            "language": (r["primaryLanguage"] or {}).get("name"), "stars": r["stargazerCount"],
            "created": r["createdAt"][:10], "updated": r["pushedAt"][:10],
            "release": release_link(r),
            "forkOf": {"name": r["parent"]["nameWithOwner"], "url": r["parent"]["url"]} if r["parent"] else None,
            "featured": CAT["featured"].index(name) + 1 if name in CAT["featured"] else None, "images": images})
        text = re.sub(r"<[^>]+>|\[?!\[[^\]]*\]\([^)]*\)(\]\([^)]*\))?", "", (r["readme"] or {}).get("text") or "")
        source[name] = {"type": type_id, "description": r["description"], "images": CAT["images"].get(name, []),
                        "forkOf": (r["parent"] or {}).get("nameWithOwner"), "readme": re.sub(r"\s+", " ", text)[:1400]}
    if jobs:
        with ThreadPoolExecutor(6) as pool:
            print("images written:", len(list(pool.map(make_image, jobs))))
    if projects and any(p["images"] for p in projects):
        from PIL import Image
        for p in projects:
            alts = copy.get(p["id"], {}).get("alts", [])
            p["images"] = [{"src": f"assets/img/{d.name}", "w": s[0], "h": s[1], "alt": alts[i] if i < len(alts) else p["title"]}
                           for i, (d, _) in enumerate(p["images"]) if d.exists() for s in [Image.open(d).size]]
    STATE.mkdir(exist_ok=True)
    (STATE / "source.json").write_text(json.dumps(source, ensure_ascii=False, indent=1), "utf-8")
    OUT.write_text(json.dumps({"owner": OWNER, "types": CAT["types"], "projects": projects}, ensure_ascii=False, indent=1), "utf-8")
    print(len(projects), "projects ->", OUT)


if __name__ == "__main__":
    main()
