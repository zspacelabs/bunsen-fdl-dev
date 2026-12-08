#!/usr/bin/env bash
# Builds the fdl book and checks what `mdbook build` only warns about, or
# does not look at.
#
# Usage: tools/books/check-books.sh [<book dir>...]
#
# With no argument it checks the fdl book, `fdl-book`. This is the one
# command for a developer and for CI: the `book` job of
# `.github/workflows/ci.yml` runs it.
#
# For each book, in this order:
#
# 1. `mdbook build`, into `<book dir>/target`. A failed build fails the
#    book.
# 2. The build log. Any warning or error in it fails the book, apart from
#    the notice that a preprocessor was built against another mdBook.
# 3. `check-html.py`: every page against its markdown source.
# 4. `check-links.py`: every link between pages, and its anchor.
# 5. `parse-mermaid.js`, if the book ships `mermaid.min.js`: every mermaid
#    block, in the source and in the built pages. The build does not parse
#    them; a browser would, and would show an error in place of the diagram.
#
# All five run even when an earlier one fails, so one run shows everything.
# The exit status is 0 if every book passed, 1 if a check failed, and 2 if
# the tools are not the pinned ones (`tool-versions.env`).
#
# Needs: mdbook and mdbook-mermaid at the pinned versions; node; python3
# (3.11 or later).
set -uo pipefail

here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
root=$(cd "$here/../.." && pwd)
# shellcheck source=tool-versions.env
source "$here/tool-versions.env"

# ── the tools ────────────────────────────────────────────────────────────────

tools_ok=1

pinned() { # <tool> <version>
    local got
    if ! got=$("$1" --version 2>/dev/null); then
        echo "MISSING  $1 (pinned: $2). Install it: cargo install --locked $1@$2"
        tools_ok=0
        return
    fi
    got=${got##* }
    got=${got#v}
    if [ "$got" = "$2" ]; then
        echo "ok       $1 $got"
    else
        echo "VERSION  $1 $got, pinned: $2. Install it: cargo install --locked $1@$2"
        tools_ok=0
    fi
}

present() { # <tool> <command that prints its version>...
    local tool=$1 got
    shift
    if got=$("$@" 2>&1 | head -n 1); then
        echo "ok       $tool: $got"
    else
        echo "MISSING  $tool"
        tools_ok=0
    fi
}

echo "== tools (pins: tools/books/tool-versions.env)"
pinned mdbook "$MDBOOK_VERSION"
pinned mdbook-mermaid "$MDBOOK_MERMAID_VERSION"
present node node --version
present python3 python3 --version
if [ "$tools_ok" -ne 1 ]; then
    echo "check-books.sh: the tools are not the pinned ones; nothing was checked" >&2
    exit 2
fi

# ── the books ────────────────────────────────────────────────────────────────

# Absolute paths first: the checks then run from the root of the repository,
# and name a file of a book in it by its path from there.
books=()
if [ $# -gt 0 ]; then
    for arg in "$@"; do
        books+=("$(cd "$arg" 2>/dev/null && pwd || echo "$arg")")
    done
else
    for toml in "$root"/fdl-book/book.toml; do
        books+=("$(dirname "$toml")")
    done
fi
cd "$root"

log=$(mktemp)
trap 'rm -f "$log"' EXIT

failed=()

check_book() { # <book dir>
    local book=${1#"$root"/} built bad=0 complaints
    if [ ! -f "$book/book.toml" ]; then
        echo "FAIL  not a book directory (no book.toml)"
        return 1
    fi
    built="$book/target"

    echo "-- mdbook build"
    if ! mdbook build "$book" --dest-dir "$(cd "$book" && pwd)/target" >"$log" 2>&1; then
        sed 's/\x1b\[[0-9;]*m//g' "$log"
        echo "FAIL  the build failed; the pages were not checked"
        return 1
    fi
    # The log, without colour codes. A complaint is a line of level WARN or
    # ERROR from mdBook or a preprocessor, or a "Warning:" / "Error:" line.
    complaints=$(sed 's/\x1b\[[0-9;]*m//g' "$log" |
        grep -E '(^|[[:space:]])(WARN|ERROR)[[:space:]]|Warning:|Error:' |
        grep -v -E 'built against (mdbook v|version )[0-9.]+')
    if [ -n "$complaints" ]; then
        echo "$complaints"
        echo "FAIL  the build log has $(echo "$complaints" | wc -l) warning(s) or error(s)"
        bad=1
    else
        echo "ok    no warning in the build log"
    fi

    echo "-- check-html.py"
    python3 -I "$here/check-html.py" "$book" "$built" || bad=1

    echo "-- check-links.py"
    python3 -I "$here/check-links.py" "$built" || bad=1

    if [ -f "$book/mermaid.min.js" ]; then
        echo "-- parse-mermaid.js"
        local files=()
        mapfile -t files < <(
            find "$book/src" -name '*.md' | sort
            find "$built" -name '*.html' ! -name print.html ! -name toc.html ! -name 404.html | sort
        )
        node "$here/parse-mermaid.js" "$book/mermaid.min.js" "${files[@]}" || bad=1
    fi
    return "$bad"
}

for book in "${books[@]}"; do
    echo
    echo "== ${book#"$root"/}"
    check_book "$book" || failed+=("$book")
done

echo
if [ ${#failed[@]} -gt 0 ]; then
    echo "FAILED: ${failed[*]#"$root"/}"
    exit 1
fi
echo "${#books[@]} book(s) built and checked: all passed"
