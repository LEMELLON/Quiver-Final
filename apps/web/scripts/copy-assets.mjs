// Copies browser-side parser assets (pdf.js worker/fonts, tesseract worker/core/lang) into public/.
import { createRequire } from 'node:module'
import { cpSync, mkdirSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const pub = join(here, '..', 'public')
// pnpm is strict: pdfjs-dist/tesseract.js are deps of doc-ingest, not of web.
const fromWeb = createRequire(join(here, '..', 'package.json'))
const fromIngest = createRequire(join(here, '..', 'node_modules', '@quiver', 'doc-ingest', 'package.json'))
const pkgDir = (req, name) => dirname(req.resolve(`${name}/package.json`))

const pdfjs = pkgDir(fromIngest, 'pdfjs-dist')
const tess = pkgDir(fromIngest, 'tesseract.js')
const core = pkgDir(createRequire(join(tess, 'package.json')), 'tesseract.js-core')
const eng = pkgDir(fromWeb, '@tesseract.js-data/eng')

const copy = (from, to, filter) => {
  mkdirSync(dirname(to), { recursive: true })
  cpSync(from, to, { recursive: true, filter })
}

copy(join(pdfjs, 'build', 'pdf.worker.mjs'), join(pub, 'pdf', 'pdf.worker.mjs'))
for (const d of ['cmaps', 'standard_fonts', 'wasm']) copy(join(pdfjs, d), join(pub, 'pdf', d))

copy(join(tess, 'dist', 'worker.min.js'), join(pub, 'ocr', 'worker.min.js'))
for (const f of readdirSync(core).filter((f) => /^tesseract-core.*\.(js|wasm)$/.test(f))) {
  copy(join(core, f), join(pub, 'ocr', 'core', f))
}
copy(join(eng, '4.0.0_best_int', 'eng.traineddata.gz'), join(pub, 'ocr', 'lang', 'eng.traineddata.gz'))
console.log('copy-assets: done')
