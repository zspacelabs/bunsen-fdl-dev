"""Checks the built pages of an mdBook against its markdown source.

Usage: python3 -I tools/books/check-html.py <book dir> <built dir>

`<built dir>` is where `mdbook build` wrote the HTML. Run by
`check-books.sh`, after the build; it builds nothing itself.

`mdbook build` succeeds when a preprocessor has left a page wrong: a TeX
error is a warning and the source stays in the page, and a graph placed
directly after a fenced block turns the rest of the page into escaped text.
So, for every chapter
that `SUMMARY.md` lists, this checks that:

- the source and the page exist;
- no page holds the HTML of a plugin as escaped text;
- no fence marker is left in the text of a page;
- with `[preprocessor.graphviz]`: there is one inline SVG for each
  `dot process` block, and each block directly follows a paragraph of plain
  text (not a heading, list, table, quote, or another block);
- with `[preprocessor.mermaid]`: there is one `<pre class="mermaid">` for
  each `mermaid` block (whether it parses is `parse-mermaid.js`'s check);
- with `[preprocessor.katex]`: there is one KaTeX span for each `$…$` and
  `$$…$$` outside code, and no stray `$`, raw TeX or KaTeX error is left in
  the text.

The checks of a plugin run only for a book whose `book.toml` configures it:
in a book without KaTeX, a `$` is a dollar sign.

It prints one line per chapter, the problems of a chapter under its line,
and a line of totals. The exit status is 1 if a chapter has a problem.

The patterns are those of the pinned tools (`tool-versions.env`).
"""

import html
import pathlib
import re
import sys
import tomllib

ESCAPED_PLUGIN_OUTPUT = (
    '&lt;div class="mdbook-graphviz',
    '&lt;span class="katex',
    "&lt;svg",
    "&lt;pre class",
)

# A line that starts one of these is not a paragraph of plain text.
NOT_PLAIN_TEXT = ("|", "- ", "* ", "#", ">", "```", "$$", " ", "\t")


def strip_code(markdown: str) -> str:
    """The markdown without its fenced blocks and code spans."""
    markdown = re.sub(r"^```.*?^```\s*$", "", markdown, flags=re.S | re.M)
    return re.sub(r"`[^`\n]*`", "", markdown)


def graphs_not_after_plain_text(markdown: str) -> list[str]:
    """A problem for each `dot process` block that breaks the rule of `book.toml`."""
    problems = []
    lines = markdown.splitlines()
    for i, line in enumerate(lines):
        if line.strip() != "```dot process":
            continue
        j = i - 1
        while j >= 0 and not lines[j].strip():
            j -= 1
        block = []
        while j >= 0 and lines[j].strip():
            block.append(lines[j])
            j -= 1
        if not block or any(b.startswith(NOT_PLAIN_TEXT) or re.match(r"\d+\. ", b) for b in block):
            problems.append(f"line {i + 1}: a graph that does not follow a plain paragraph")
    return problems


def visible_text(main: str) -> str:
    """The text of a page as a reader sees it, without code, graphs and equations."""
    text = re.sub(r"<pre.*?</pre>", "", main, flags=re.S)
    text = re.sub(r"<code.*?</code>", "", text, flags=re.S)
    text = re.sub(r"<svg.*?</svg>", "", text, flags=re.S)
    text = re.sub(r'<span class="katex">.*?</span></span></span>', "", text, flags=re.S)
    return html.unescape(re.sub(r"<[^>]+>", "", text))


def check_chapter(markdown: str, main: str, plugins: set[str]) -> tuple[dict[str, int], list[str]]:
    """The counts of one chapter's source, and the problems of its page."""
    problems = []
    counts = {"dot": 0, "mermaid": 0, "display": 0, "inline": 0}
    visible = visible_text(main)

    for needle in ESCAPED_PLUGIN_OUTPUT:
        if needle in main:
            problems.append(f"escaped plugin output: {needle}")
    if "```" in visible:
        problems.append("a fence marker in the text")

    if "graphviz" in plugins:
        counts["dot"] = len(re.findall(r"^```dot process\s*$", markdown, re.M))
        divs = len(re.findall(r'<div class="mdbook-graphviz-output">', main))
        svgs = len(re.findall(r'<div class="mdbook-graphviz-output">\s*(?:<!--.*?-->\s*)*<svg\s', main, re.S))
        problems += graphs_not_after_plain_text(markdown)
        if divs != counts["dot"] or svgs != counts["dot"]:
            problems.append(f"dot blocks {counts['dot']}, graphviz divs {divs}, svgs {svgs}")

    if "mermaid" in plugins:
        counts["mermaid"] = len(re.findall(r"^```mermaid\s*$", markdown, re.M))
        pres = len(re.findall(r'<pre class="mermaid">', main))
        if pres != counts["mermaid"]:
            problems.append(f"mermaid blocks {counts['mermaid']}, pre.mermaid {pres}")

    if "katex" in plugins:
        prose = strip_code(markdown)
        counts["display"] = len(re.findall(r"\$\$.*?\$\$", prose, re.S))
        without_display = re.sub(r"\$\$.*?\$\$", "", prose, flags=re.S)
        counts["inline"] = len(re.findall(r"\$[^$\n]+?\$", without_display))
        math = counts["display"] + counts["inline"]
        displays = len(re.findall(r'<span class="katex-display">', main))
        spans = len(re.findall(r'<span class="katex">', main))
        if displays != counts["display"]:
            problems.append(f"display math {counts['display']}, katex-display {displays}")
        if spans != math:
            problems.append(f"math {math}, katex spans {spans}")
        if "$" in visible:
            at = visible.index("$")
            problems.append(f"a stray $ in the text: …{visible[max(0, at - 40) : at + 40]!r}")
        if "katex-error" in main or "ParseError" in main:
            problems.append("a KaTeX error in the page")
        if re.search(r"\\(frac|mathit|begin|operatorname|partial|lambda)", visible):
            problems.append("raw TeX in the text")

    return counts, problems


def main() -> int:
    if len(sys.argv) != 3:
        print(__doc__.split("\n\n")[1], file=sys.stderr)
        return 2
    book, built = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])
    config = tomllib.loads((book / "book.toml").read_text())
    plugins = set(config.get("preprocessor", {}))
    src = book / config.get("book", {}).get("src", "src")
    chapters = re.findall(r"\(([^)]+\.md)\)", (src / "SUMMARY.md").read_text())

    bad = 0
    totals = {"dot": 0, "mermaid": 0, "display": 0, "inline": 0}
    for chapter in chapters:
        source, page = src / chapter, built / chapter.replace(".md", ".html")
        if not source.exists():
            print(f"FAIL  {chapter}: no source {source}")
            bad += 1
            continue
        if not page.exists():
            print(f"FAIL  {chapter}: no page {page}")
            bad += 1
            continue
        found = re.search(r"<main>(.*?)</main>", page.read_text(), re.S)
        if not found:
            print(f"FAIL  {chapter}: no <main> in {page}")
            bad += 1
            continue
        counts, problems = check_chapter(source.read_text(), found.group(1), plugins)
        for key in totals:
            totals[key] += counts[key]
        status = "FAIL" if problems else "ok  "
        print(
            f"{status}  {chapter}: dot {counts['dot']}, mermaid {counts['mermaid']}, "
            f"math {counts['display']}+{counts['inline']}"
        )
        for problem in problems:
            print(f"        {problem}")
        bad += bool(problems)

    print(
        f"{len(chapters)} chapters (plugins: {', '.join(sorted(plugins)) or 'none'}); "
        f"{totals['dot']} dot, {totals['mermaid']} mermaid, "
        f"{totals['display'] + totals['inline']} equations; {bad} with problems"
    )
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
