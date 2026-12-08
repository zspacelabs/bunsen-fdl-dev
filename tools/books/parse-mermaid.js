// Parses every mermaid diagram of a book with the mermaid bundle the book
// ships, the one a reader's browser runs.
//
// Usage: node tools/books/parse-mermaid.js <mermaid.min.js> <file>...
//
// Run by `check-books.sh`, after the build, on the markdown sources and the
// built pages of a book.
//
// mdbook-mermaid only turns a fenced `mermaid` block into
// `<pre class="mermaid">`; nothing parses the diagram until a browser opens
// the page, and a diagram that does not parse is drawn as an error. So this
// loads the bundle into a node `vm` context with just enough of a browser
// stubbed for it to load, and calls `mermaid.parse` on:
//
// - each ```mermaid block of a `.md` file, and
// - each `<pre class="mermaid">` of a `.html` file, with its HTML escapes
//   undone: that is the text the browser gets, after every preprocessor.
//
// It parses and does not draw: a diagram that parses can still be laid out
// badly. Look at the page after changing one.
//
// It prints one line per diagram and a line of totals. The exit status is 1
// if a diagram does not parse, and 2 if the bundle does not load.
const fs = require('fs');
const vm = require('vm');

const [bundle, ...files] = process.argv.slice(2);
if (!bundle) {
  console.error('usage: node parse-mermaid.js <mermaid.min.js> <file>...');
  process.exit(2);
}

// Minimal browser stubs: enough for the bundle to load and for `parse`.
// `el()` is an object that answers any property and any call with another.
const noop = () => {};
const el = () =>
  new Proxy(function () {}, {
    get: (t, k) =>
      k === 'style' ? {} : k === 'childNodes' || k === 'children' ? [] : k === Symbol.toPrimitive ? () => '' : el(),
    apply: () => el(),
    set: () => true,
  });
const document = {
  createElement: () => el(),
  createElementNS: () => el(),
  createTextNode: () => el(),
  querySelector: () => null,
  querySelectorAll: () => [],
  getElementById: () => null,
  addEventListener: noop,
  body: el(),
  head: el(),
  documentElement: el(),
  readyState: 'complete',
};
// DOMPurify (which mermaid uses on flowchart labels) defines its hooks only
// when it sees a document node and an `Element`; with no
// `document.implementation` it then reports itself unsupported and passes
// text through unchanged, which is all a parse needs.
document.nodeType = 9;
function Element() {}
const window = {
  document,
  Element,
  addEventListener: noop,
  removeEventListener: noop,
  navigator: { userAgent: 'node' },
  location: { href: '' },
  setTimeout,
  clearTimeout,
  console,
};
const context = vm.createContext({
  window,
  self: window,
  document,
  navigator: window.navigator,
  location: window.location,
  addEventListener: noop,
  removeEventListener: noop,
  console,
  setTimeout,
  clearTimeout,
  structuredClone,
  TextEncoder,
  TextDecoder,
  URL,
  performance,
});
vm.runInContext(fs.readFileSync(bundle, 'utf8'), context, { filename: 'mermaid.min.js' });

// Where the bundle leaves `mermaid` depends on how it was built.
const pick = (m) => (m && m.parse ? m : m && m.default && m.default.parse ? m.default : null);
const mermaid =
  pick(context.mermaid) ||
  pick(context.window.mermaid) ||
  pick(vm.runInContext('typeof __esbuild_esm_mermaid === "undefined" ? undefined : __esbuild_esm_mermaid', context));
if (!mermaid) {
  console.error(`FAIL  ${bundle}: the bundle defines no mermaid with a parse function`);
  process.exit(2);
}

const unescapeHtml = (s) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');

(async () => {
  let bad = 0;
  let blocks = 0;
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    const built = file.endsWith('.html');
    const pattern = built ? /<pre class="mermaid">([\s\S]*?)<\/pre>/g : /^```mermaid\n([\s\S]*?)^```/gm;
    let match;
    while ((match = pattern.exec(text))) {
      blocks += 1;
      const line = text.slice(0, match.index).split('\n').length;
      try {
        const parsed = await mermaid.parse(built ? unescapeHtml(match[1]) : match[1]);
        console.log(`ok    ${file}:${line}  ${parsed.diagramType}`);
      } catch (e) {
        bad += 1;
        const message = String(e.message || e).split('\n').slice(0, 4).join(' | ');
        console.log(`FAIL  ${file}:${line}  ${message}`);
      }
    }
  }
  console.log(`${blocks} mermaid diagrams in ${files.length} files, ${bad} failed`);
  process.exit(bad ? 1 : 0);
})();
