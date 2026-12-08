#!/usr/bin/env bash
# Installs the tools that build the fdl book, at the versions pinned in
# `tool-versions.env`, into `<prefix>/bin`.
#
# Usage: tools/books/install-tools.sh <prefix>
#
# This is what the book jobs of `.github/workflows/` run. It is for x86_64
# Linux only; elsewhere, install the same versions with cargo:
# `cargo install --locked mdbook@<version> mdbook-mermaid@<version>`.
#
# Both are downloaded from their projects' GitHub releases (static musl
# binaries), and each archive is held to the SHA-256 in `tool-versions.env`.
# A tool already in `<prefix>/bin` at the pinned version is left alone.
#
# Needs: curl, sha256sum, tar.
set -euo pipefail

if [ $# -ne 1 ]; then
    sed -n '2,6p' "${BASH_SOURCE[0]}" >&2
    exit 2
fi
if [ "$(uname -s)-$(uname -m)" != "Linux-x86_64" ]; then
    echo "install-tools.sh: for x86_64 Linux only; see CONTRIBUTING.md" >&2
    exit 2
fi

here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=tool-versions.env
source "$here/tool-versions.env"

mkdir -p "$1/bin"
prefix=$(cd "$1" && pwd)
bin="$prefix/bin"

# Succeeds if `<bin>/<tool> --version` ends in the pinned version.
have() { # <tool> <version>
    local got
    got=$("$bin/$1" --version 2>/dev/null) || return 1
    got=${got##* }
    [ "${got#v}" = "$2" ]
}

# Downloads <url> into the work directory and holds it to <sha256>.
fetch() { # <url> <sha256>
    local file=${1##*/}
    curl --proto '=https' --tlsv1.2 -sSfL --retry 3 -o "$work/$file" "$1"
    echo "$2  $work/$file" | sha256sum --check --strict --quiet
}

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

target=x86_64-unknown-linux-musl

if have mdbook "$MDBOOK_VERSION"; then
    echo "mdbook $MDBOOK_VERSION: already installed"
else
    archive="mdbook-v$MDBOOK_VERSION-$target.tar.gz"
    fetch "https://github.com/rust-lang/mdBook/releases/download/v$MDBOOK_VERSION/$archive" "$MDBOOK_SHA256"
    tar -xzf "$work/$archive" -C "$bin" mdbook
    echo "mdbook $MDBOOK_VERSION: downloaded"
fi


if have mdbook-mermaid "$MDBOOK_MERMAID_VERSION"; then
    echo "mdbook-mermaid $MDBOOK_MERMAID_VERSION: already installed"
else
    archive="mdbook-mermaid-v$MDBOOK_MERMAID_VERSION-$target.tar.gz"
    fetch "https://github.com/badboy/mdbook-mermaid/releases/download/v$MDBOOK_MERMAID_VERSION/$archive" "$MDBOOK_MERMAID_SHA256"
    tar -xzf "$work/$archive" -C "$bin" mdbook-mermaid
    echo "mdbook-mermaid $MDBOOK_MERMAID_VERSION: downloaded"
fi

