// Run from the repository root with Poppler installed.
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdtempSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { floors, walls, pdf } from '../../components/showroom/catalog.mjs'

const folder = mkdtempSync(join(tmpdir(), 'kajaria-'))
mkdirSync('public/showroom', { recursive: true })
for (const { type, index, page, image, face } of [...floors, ...walls]) {
  const prefix = join(folder, type + page)
  execFileSync('pdfimages', ['-j', '-f', page, '-l', page, 'public/' + pdf[type], prefix])
  if (type === 'floor') { // Image 0 is the full-page face, 600 x 855 mm, about four times sharper.
    await sharp(prefix + '-000.jpg').rotate(90).resize(1024, 720).webp({ quality: 62 }).toFile('public' + face)
  }
  copyFileSync(prefix + '-' + String(index).padStart(3, '0') + '.jpg', 'public' + image)
}
