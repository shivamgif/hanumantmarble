// PDF page and pdfimages object index. The JPEGs are copied without recolouring.
export const pdf = {
  wall: 'Kajaria Ceramics wall_north_east.pdf',
  floor: 'Kajaria Eternity fullbody-catalogue-60x120-80x80-60x60.pdf',
  fixture: 'Cera Senator Catalogue October 2024_3.pdf',
}

function tile(type, name, page, index = 4) {
  const id = name.toLowerCase().replaceAll(' ', '-')
  return { type, id, name, page, index, image: '/showroom/' + id + '.jpg', face: '/showroom/' + id + (type === 'floor' ? '.webp' : '-face.webp'),
    brand: type === 'wall' ? 'Kajaria Ceramics' : 'Kajaria Eternity',
    size: type === 'wall' ? '300 × 600 mm' : '600 × 1200 mm' }
}
export const floors = [
  tile('floor', 'Delphi Crema', 18), tile('floor', 'Terrazzo Bianco', 5),
  tile('floor', 'Terrazzo Naturale', 11), tile('floor', 'Terrazzo Ash', 9),
  tile('floor', 'Delphi Gris', 23), tile('floor', 'Terrazzo Crema', 7),
]
export const walls = [
  tile('wall', 'Edmonton Gris', 133, 6), tile('wall', 'Cameo Bianca', 22, 3),
  tile('wall', 'Grey Travertine', 45, 6), tile('wall', 'Cameo Copper', 22, 5),
  tile('wall', 'Cameo Decor', 22, 4), tile('wall', 'Catania Decor', 22, 1),
  tile('wall', 'Shaze Green Decor', 156, 5), tile('wall', 'Charm Wenge', 56, 3),
  tile('wall', 'Castle Stone Sand', 115, 3), tile('wall', 'Castle Stone Gris', 115, 2),
  tile('wall', 'Castle Stone Earth', 115, 1), tile('wall', 'Charm Wallnut', 56, 4),
]
function fixture(id, name, size, page, color) {
  return { type: 'fixture', id, name, size, page, brand: 'CERA Senator', color }
}
export const options = {
  floor: floors, wall: walls,
  basin: [
    fixture('A2020113', 'Steffi', '450 × 450 × 140 mm', 29, '#ffffff'),
    fixture('A2020112', 'Sherry', '455 × 455 × 135 mm', 29, '#f7f7f7'),
    fixture('A2020116', 'Sancho', '470 × 345 × 150 mm', 29, '#ffffff'),
  ],
  mixer: [
    fixture('G1020101FG', 'Expression · Gold', '', 32, '#dbad63'),
    fixture('G1020101CH', 'Expression · Chrome', '', 32, '#d3d8de'),
    fixture('G1020101RG', 'Expression · Rose gold', '', 32, '#d19277'),
  ],
}
// Single pages cut by scripts/villa/pages.sh. The full wall catalogue is 50 MB.
export function catalogue(item) {
  return '/showroom/pages/' + item.type + '-' + item.page + '.pdf'
}

export const rooms = [
  ['approach', 'The Glass Villa', 'ग्लास विला', 0],
  ['foyer', 'Entrance', 'प्रवेश', .16],
  ['living', 'Living room', 'बैठक', .288],
  ['kitchen', 'Kitchen', 'रसोई', .412],
  ['stairs', 'Staircase', 'सीढ़ियाँ', .51],
  ['bedroom', 'Bedroom', 'बेडरूम', .662],
  ['bath', 'Bathroom', 'बाथरूम', .79],
  ['terrace', 'Terrace', 'छत', .914],
  ['view', 'Your villa', 'आपकी विला', 1],
].map(([id, en, hi, stop]) => ({ id, en, hi, stop }))

export const grout = { Ivory: '#eadfcc', Sand: '#ad9174', Silver: '#9f9e9c', Graphite: '#464442' }
export const patterns = ['Straight', 'Vertical', 'Staggered']
const finish = product => ({ id: product.id, joint: 'Sand', width: 2, pattern: 'Straight' })
export const defaults = {
  approach: { floor: finish(floors[4]) },
  foyer: { floor: finish(floors[1]), wall: finish(walls[3]) },
  living: { floor: finish(floors[0]), wall: finish(walls[1]) },
  kitchen: { floor: finish(floors[2]), wall: finish(walls[0]) },
  stairs: { wall: finish(walls[8]) },
  bedroom: { floor: finish(floors[5]), wall: finish(walls[7]) },
  bath: { floor: finish(floors[1]), wall: finish(walls[2]), basin: { id: options.basin[0].id }, mixer: { id: options.mixer[0].id } },
  terrace: { floor: finish(floors[3]), wall: finish(walls[9]) },
}

// New tiles and layouts for every room. Grout, joint width and fixtures stay as chosen.
export function randomLook(design, random=Math.random) {
  const pick = list => list[Math.floor(random()*list.length)]
  const used = {}
  return Object.fromEntries(Object.entries(design).map(([id, surfaces]) => [id, Object.fromEntries(
    Object.entries(surfaces).filter(([key]) => key === 'floor' || key === 'wall').map(([key, choice]) => {
      const tile = pick(options[key].filter(option => option.id !== choice.id && option.id !== used[key]))
      used[key] = tile.id
      return [key, { ...choice, id:tile.id, pattern:pick(patterns.filter(name => name !== choice.pattern)) }]
    }))]))
}
export const withLook = (design, look) => look ? Object.fromEntries(
  Object.entries(design).map(([id, surfaces]) => [id, { ...surfaces, ...look[id] }])) : design

export const labels = {
  floor: ['Floor', 'फ़र्श'], wall: ['Wall', 'दीवार'], mixer: ['Mixer', 'मिक्सर'], basin: ['Basin', 'बेसिन'],
}
export const product = (key, choice) => options[key].find(option => option.id === choice.id)

export function specification(design, lang = 'en') {
  return rooms.filter(room => design[room.id]).map(room => {
    const items = Object.entries(design[room.id]).map(([key, choice]) => {
      const item = product(key, choice)
      const finish = item.type === 'fixture' ? item.id : [choice.pattern, choice.joint, choice.width + ' mm grout'].join(', ')
      return [labels[key][lang === 'hi' ? 1 : 0], item.brand, item.name, item.size, finish].filter(Boolean).join(' · ')
    })
    return [room[lang], ...items].join('\n')
  }).join('\n\n')
}
