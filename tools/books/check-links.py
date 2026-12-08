"""Checks every link between the pages of a built mdBook.

Usage: python3 -I tools/books/check-links.py <built dir>

`<built dir>` is where `mdbook build` wrote the HTML. Run by
`check-books.sh`, after the build; it builds nothing itself.

mdBook turns `[text](other.md#anchor)` into a link to `other.html#anchor`
without looking for either. For each link in the `<main>` of each page,
this checks that the file exists and, if the link names an anchor, that the
target page has an element with that `id`.

Not checked: a link with a scheme (`https:`, `mailto:`), which leaves the
book; and the pages mdBook generates from the others (`print.html`,
`toc.html`, `404.html`).

It prints one line per broken link and a line of totals. The exit status is
1 if a link is broken.
"""

import pathlib
import re
import sys

GENERATED_PAGES = ("print.html", "toc.html", "404.html")


def main() -> int:
    if len(sys.argv) != 2:
        print(__doc__.split("\n\n")[1], file=sys.stderr)
        return 2
    built = pathlib.Path(sys.argv[1]).resolve()
    ids: dict[pathlib.Path, set[str]] = {}

    def ids_of(page: pathlib.Path) -> set[str]:
        if page not in ids:
            ids[page] = set(re.findall(r'\bid="([^"]+)"', page.read_text()))
        return ids[page]

    links = bad = 0
    for page in sorted(built.rglob("*.html")):
        if page.name in GENERATED_PAGES:
            continue
        found = re.search(r"<main>(.*?)</main>", page.read_text(), re.S)
        if not found:
            continue
        for href in re.findall(r'<a [^>]*href="([^"]+)"', found.group(1)):
            if re.match(r"[a-z]+:", href):
                continue
            links += 1
            path, _, anchor = href.partition("#")
            target = (page.parent / path).resolve() if path else page
            if not target.is_file():
                print(f"FAIL  {page.relative_to(built)}: no file {href}")
                bad += 1
            elif anchor and anchor not in ids_of(target):
                print(f"FAIL  {page.relative_to(built)}: no anchor {href}")
                bad += 1

    print(f"{links} links between pages, {bad} broken")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
