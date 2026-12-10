// 书库目录's credit line and display title for the bundled textbooks (libraryCatalog.mjs). Only the publisher, no
// authors: the manifest's own `authors` or `publisher` wins when it has one. `title` replaces a manifest title
// that is a file name; without it the manifest title stays. See docs/library.md « 书库目录 ».
// (12-04: moved here from content/textbook-credits.json, which the Mac build does not copy; server/ ships whole.)
export const TEXTBOOK_CREDITS = Object.freeze({
  'latelier-a1': { publisher: 'Didier' },
  'latelier-a1-cahier': { publisher: 'Didier' },
  'latelier-a2': { publisher: 'Didier' },
  'latelier-a2-cahier': { publisher: 'Didier' },
  'latelier-b1': { publisher: 'Didier', title: "L'atelier B1" },
  'latelier-b1-cahier': { publisher: 'Didier', title: "L'atelier B1 · Cahier" },
  'latelier-b2': { publisher: 'Didier', title: "L'atelier B2" },
  'latelier-b2-cahier': { publisher: 'Didier', title: "L'atelier B2 · Cahier" },
  'edito-student': { publisher: 'Didier' },
  'edito-workbook': { publisher: 'Didier' },
})
