// Run from the repository root with Poppler installed.
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdtempSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { floors, walls, pdf } from '../../components/showroom/catalog.mjs'

const folder = mkdtempSync(join(tmpdir(), 'kajaria-'))
mkdirSync('public/showroom', { recursive: true })
for (const { type, index, page, image } of [...floors, ...walls]) {
  const prefix = join(folder, type + page)
  execFileSync('pdfimages', ['-j', '-f', page, '-l', page, 'public/' + pdf[type], prefix])
  copyFileSync(prefix + '-' + String(index).padStart(3, '0') + '.jpg', 'public' + image)
}
