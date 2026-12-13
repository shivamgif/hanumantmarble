import test from 'node:test';
import assert from 'node:assert/strict';
import { finishFromName,
  COUNTED_BOX, applyWordFixes, cleanName, fixCandidates, itemType, itemUnit, gradeOf, indexProducts, nameKey, parseWordList, piecesGuess, piecesOf, proposeGroup, proposeProduct, sizeOf, unitKind, wordCounts,
} from './tally-products.mjs';
import { parseItems } from './tally-parse.mjs';

test('what a Tally item name says', () => {
  assert.equal(sizeOf('LINEA BEIGE  600X1200MM (3PCS)   PRM'), '600x1200');
  assert.equal(sizeOf('K-12254   200x1200mm Prm'), '200x1200');
  assert.equal(sizeOf('GRACE PLAIN SMALL (19X16)'), null);
  assert.equal(sizeOf('RIVA STRIP 1200X600 MM'), '600x1200', 'smaller side first, as the app writes sizes');
  assert.equal(piecesOf('LAVA 600X1200 MM PRM(3 PCS)'), 3);
  assert.equal(piecesOf('LYKRA  SILVER  600X1200MM(3pcs)  PRM.'), 3);
  assert.equal(piecesOf('ONYXO CLOUD   600X600MM   PRM'), null);
  assert.equal(gradeOf('LAMINA   GRIS  300X450MM  PRM.'), 'Premium');
  assert.equal(gradeOf('DCM 3106     300X450 MM PRE'), 'Premium');
  assert.equal(gradeOf('SAND BEIGE 600X600 COM'), 'Commercial');
  assert.equal(gradeOf('FAUCET'), null);
  assert.equal(nameKey('LINEA BEIGE  600X1200MM (3PCS)   PRM'), 'LINEA BEIGE');
  assert.equal(nameKey('LADY GUDIVA SILVER  600X1200MM (3PCS)  PRM-GVT'), 'LADY GUDIVA SILVER');
  assert.equal(nameKey('CALAKATTA GOLD 600X1200 PRM', new Map([['CALAKATTA', 'CALACATTA']])), 'CALACATTA GOLD');
  assert.equal(nameKey('K-6351 600X600 MM PRM'), nameKey('K 6351'), 'codes are part of the name');
  assert.notEqual(nameKey('K-6351 600X600 MM PRM'), nameKey('K-6352 600X600 MM PRM'));
});

test('spelling fixes: likely slips are proposed, codes are never touched', () => {
  const names = [
    ...Array(6).fill('SINGLE LEVER DIVERTER'), 'SINGAL LEVER DIVERTOR', 'TOILET SEAT COVER', 'TIOLET SEAT COVER',
    'TOILET BRUSH', 'TOILET ROLL', 'KA570002 WS RAIN SHOWER', 'KA570003 WS RAIN SHOWER', 'KA570004 SHOWER',
  ];
  const counts = wordCounts(names);
  assert.equal(counts.get('SINGLE'), 6);
  assert.equal(counts.has('KA570002'), false, 'codes are not words');
  const found = fixCandidates(counts);
  assert.deepEqual(found.map((c) => [c.word, c.fix]).sort(), [['DIVERTOR', 'DIVERTER'], ['TIOLET', 'TOILET']], 'swapped letters are one slip; SINGAL is two');
  assert.deepEqual(fixCandidates(counts, new Set(['TIOLET', 'DIVERTOR'])), [], 'decided words are not proposed again');
  const fixes = new Map([['SINGAL', 'SINGLE'], ['TIOLET', 'TOILET'], ['ARCADIA', null]]);
  assert.equal(applyWordFixes('SINGAL LEVER (TIOLET) ARCADIA K-12251-C SINGAL5', fixes), 'SINGLE LEVER (TOILET) ARCADIA K-12251-C SINGAL5');
});

test('a pasted spelling list', () => {
  const { words, bad } = parseWordList('tiolet → toilet\nSWANECK -> swan  neck\nARCADIA ok\n\nPEBBLE: right as it is\nDIVERTOR = DIVERTER\nK12 -> X\nSAME -> same\nhello world');
  assert.deepEqual([...words], [['TIOLET', 'TOILET'], ['SWANECK', 'SWAN NECK'], ['ARCADIA', null], ['PEBBLE', null], ['DIVERTOR', 'DIVERTER']]);
  assert.deepEqual(bad, ['K12 -> X', 'SAME -> same', 'hello world'], 'codes, no-change fixes and prose are refused');
  assert.equal(applyWordFixes('AZUREC+ 1200X1800', new Map([['AZUREC', 'AZURE C']])), 'AZURE C+ 1200X1800', 'a fix may split a word');
});

test('counted goods Tally keeps in box are not tiles', () => {
  assert.equal(itemUnit('box', 'ADHESIVE CX-1'), COUNTED_BOX);
  assert.equal(itemUnit('box', 'ARALDITE KLEAR 180 GM'), COUNTED_BOX);
  assert.equal(itemUnit('box', 'GROUD CREMA ( 1 Kg )'), COUNTED_BOX);
  assert.equal(itemUnit('box', 'SPACERS 3MM'), COUNTED_BOX);
  assert.equal(itemUnit('box', 'LINEA BEIGE 600X1200 MM (3PCS) PRM'), 'box');
  assert.equal(itemUnit('box', 'ROCO S-10067 (ENDLESS) (2PCS) PRM'), 'box', 'a tile without a size stays a tile');
  assert.equal(itemUnit('BAG', 'ADHESIVE VX-1'), 'BAG', 'only box changes');
  assert.equal(unitKind(COUNTED_BOX).category, 'bag');
  const g = proposeGroup({ group: 'NORTHWAVE', unit: COUNTED_BOX, names: ['ADHESIVE CX-1', 'ADHESIVE VX-1', 'ARALDITE KLEAR 26 GM'] },
    { types: [{ id: 1, name: 'Tile', category: 'tile' }, { id: 2, name: 'Adhesive', category: 'bag' }], divisions: [{ id: 9, name: 'Adhesive' }] });
  assert.equal(g.category, 'bag');
  assert.deepEqual(g.type, { id: 2 }, 'a counted type, not Tile');
  assert.deepEqual(g.division, { id: 9 });
  const index = indexProducts([{ id: 7, name: 'Adhesive CX-1', unit_of_measure: 'bag' }, { id: 8, name: 'Adhesive CX-1', unit_of_measure: 'box', size_label: '600x600' }]);
  assert.deepEqual(proposeProduct({ name: 'ADHESIVE CX-1', unit: COUNTED_BOX }, index), { kind: 'match', id: 7, check: false });
});

test('units decide the kind of product', () => {
  assert.deepEqual(unitKind('box'), { category: 'tile', unitLabel: null, uqc: 'BOX' });
  assert.deepEqual(unitKind('SQF'), { category: 'stone', unitLabel: null, uqc: 'SQF' });
  assert.deepEqual(unitKind('KG'), { category: 'bag', unitLabel: 'kg', uqc: 'KGS' });
  assert.deepEqual(unitKind('Set'), { category: 'bag', unitLabel: 'set', uqc: 'SET' });
});

test('group map proposals', () => {
  const brands = [{ id: 1, name: 'Kajaria' }, { id: 2, name: 'Fixura' }, { id: 3, name: 'Stone' }];
  const types = [{ id: 10, name: 'Tile', category: 'tile' }, { id: 11, name: 'Grout', category: 'bag' }, { id: 12, name: 'Granite', category: 'stone' }];
  const divisions = [{ id: 20, name: 'Ceramic' }, { id: 21, name: 'Adhesive' }, { id: 22, name: 'Stone' }];
  const ctx = { brands, types, divisions };

  const tiles = proposeGroup({ group: 'KAJARIA   WALL & FLOOR', unit: 'box', names: ['LINEA BEIGE 600X1200MM PRM'] }, { ...ctx, matchedDivisions: new Map([[20, 40], [21, 1]]) });
  assert.deepEqual(tiles, { category: 'tile', unitLabel: null, uqc: 'BOX', brand: { id: 1 }, type: { id: 10 }, division: { id: 20 } });

  const sanitary = proposeGroup({ group: 'NORTHWAVE SANITARY WARE', unit: 'pcs', names: ['F1014502CH SINK MIXER'] }, ctx);
  assert.deepEqual([sanitary.brand, sanitary.type, sanitary.division], [{ create: 'Northwave' }, { create: 'Sanitaryware' }, { create: 'Sanitaryware' }]);
  assert.equal(sanitary.unitLabel, 'pcs');

  const grout = proposeGroup({ group: 'SUNRISE MARBLE', unit: 'KG', names: ['FIXURA GROUT WHITE 1KG', 'FIXTURA GROUT IVORY 1KG', 'EPOXY GREY'] }, ctx);
  assert.deepEqual([grout.brand, grout.type, grout.division], [{ id: 2 }, { id: 11 }, { id: 21 }], 'brand from the names (one slip allowed)');

  const stone = proposeGroup({ group: 'MARBLE  & GRANITE', unit: 'SQF', names: ['BLACK GALAXY'] }, ctx);
  assert.deepEqual([stone.brand, stone.type, stone.division], [{ id: 3 }, { id: 12 }, { id: 22 }]);

  const decor = proposeGroup({ group: 'KAJARIA VITRO', unit: 'pcs', names: ['K-12254 200x1200mm Prm', 'K 12255 200X1200 MM PRM'] }, ctx);
  assert.deepEqual([decor.brand, decor.type], [{ id: 1 }, { create: 'Decor Tile' }]);
});

test('Tally item list', () => {
  const xml = `<ENVELOPE><HEADER><VERSION>1</VERSION><STATUS>1</STATUS></HEADER><BODY><DESC><CMPINFO><STOCKITEM>0</STOCKITEM></CMPINFO></DESC><DATA><COLLECTION>
    <STOCKITEM NAME="LINEA BEIGE  600X1200MM (3PCS)   PRM" RESERVEDNAME=""><PARENT TYPE="String">KAJARIA  ETERNITY</PARENT><BASEUNITS TYPE="String">box</BASEUNITS><MASTERID TYPE="Number"> 1163</MASTERID><CLOSINGBALANCE TYPE="Quantity"> 22 box</CLOSINGBALANCE></STOCKITEM>
    <STOCKITEM NAME="007 FASNER &amp; BOLT" RESERVEDNAME=""><PARENT TYPE="String">NORTHWAVE SANITARY WARE</PARENT><BASEUNITS TYPE="String">pcs</BASEUNITS><MASTERID TYPE="Number"> 689</MASTERID><CLOSINGBALANCE TYPE="Quantity">-4 pcs</CLOSINGBALANCE></STOCKITEM>
    <STOCKITEM NAME="EMPTY" RESERVEDNAME=""><PARENT TYPE="String">X</PARENT><BASEUNITS TYPE="String">pcs</BASEUNITS><MASTERID TYPE="Number"> 7</MASTERID><CLOSINGBALANCE TYPE="Quantity"></CLOSINGBALANCE></STOCKITEM>
  </COLLECTION></DATA></BODY></ENVELOPE>`;
  const { items, error } = parseItems(xml);
  assert.equal(error, null);
  assert.deepEqual(items, [
    { name: 'LINEA BEIGE  600X1200MM (3PCS)   PRM', group: 'KAJARIA  ETERNITY', unit: 'box', masterId: 1163, closing: 22 },
    { name: '007 FASNER & BOLT', group: 'NORTHWAVE SANITARY WARE', unit: 'pcs', masterId: 689, closing: -4 },
    { name: 'EMPTY', group: 'X', unit: 'pcs', masterId: 7, closing: 0 },
  ]);
  assert.match(parseItems('<x').error, /could not be read|ENVELOPE/);
});

test('the app name for a product made from Tally', () => {
  const fixes = new Map([['SATUARIO', 'STATUARIO']]);
  assert.equal(cleanName('SATUARIO  WHITE 600X1200MM (3PCS)   PRM.', fixes), 'Statuario White');
  assert.equal(cleanName('KA570002 WS RAIN SHOWER'), 'KA570002 WS Rain Shower', 'codes stay as Tally has them');
  assert.equal(cleanName('NORTHWAVE TILE GROUT 1KG'), 'Northwave Tile Grout 1KG');
  assert.equal(cleanName('ROSSO MARBLE 600X1200 MM COM (2 PCS)'), 'Rosso Marble');
});

test('cleaner names, sizes and types for products made from Tally', () => {
  assert.equal(cleanName('(SIM) LUNA BEIGE H.G. 9MM POLISHED (1200X1800) PRM.'), 'Luna Beige H. G. 9mm Polished');
  assert.equal(cleanName('(SIM) LUNA GREY 9 MM POLISHED 1200X1200'), 'Luna Grey 9mm Polished');
  assert.equal(cleanName('VAR -NOVA GR MN-2 12X18'), 'Nova GR MN-2');
  assert.equal(cleanName('VAR-NOVA LT 10X24'), 'Nova LT');
  assert.equal(cleanName('ORBIT WHITE (P) 600X1200MM (3PCS) PRM-GVT'), 'Orbit White (P)');
  assert.equal(cleanName('ORBIT BEIGE - ENDLESS GVT 800X1600MM PRM'), 'Orbit Beige - Endless');
  assert.equal(cleanName('33186 PGVT 600X1200 MM'), '33186 PGVT', 'PGVT is not GVT');
  assert.equal(cleanName('570026-GM RAIN SHOWER 250X250MM (BRASS-GM)', new Map(), { tile: false }), '570026-GM Rain Shower 250x250mm (Brass-GM)', 'other goods keep their size');
  assert.equal(cleanName('111061-CP CSC G3/4" (20 MM)', new Map(), { tile: false }), '111061-CP CSC G3/4" (20mm)');
  assert.equal(sizeOf('NOVA LT 10X24'), '250x600', 'inches');
  assert.equal(sizeOf('NOVA GR 12X18'), '300x450');
  assert.equal(sizeOf('LIMA WHITE 75X300MM PRM'), '75x300');
  assert.equal(sizeOf('MOSAIC (20X20CM)'), '200x200');
  assert.equal(sizeOf('NOVA 7X9'), null, 'an inch size not in the table');
  assert.equal(sizeOf('BOARD (75X300MM) 4X8ft'), '75x300');
  assert.equal(gradeOf('AGATA BEIGE 300X600 MM RPM'), 'Premium');
  assert.equal(itemUnit('box', 'ARTIFY & LIMA (75X300MM) 4X8ft'), COUNTED_BOX, 'display boards are counted');
  assert.equal(itemType('EPOXY GROUT DUET-5KG LIGHT TAUPE', 'Adhesive'), 'Grout');
  assert.equal(itemType('TILES LEVELING CLIPS', 'Adhesive'), 'Spacer');
  assert.equal(itemType('TILE CLEANER ( 5 LT )', 'Adhesive'), 'Tile Care');
  assert.equal(itemType('ARALDITE KLEAR 26 GM', 'Adhesive'), 'Adhesive');
  assert.equal(itemType('570013 RAIN SHOWER 250X170 MM', 'Sanitaryware'), 'Sanitaryware', 'only tile care groups take a type from the name');
});

test('which app product a Tally item is', () => {
  const index = indexProducts([
    { id: 1, name: 'Linea Beige', size_label: '600x1200', pieces_per_box: 3, grade: 'Premium', unit_of_measure: 'box', brand_id: 7 },
    { id: 2, name: 'Linea Beige', size_label: '600x1200', pieces_per_box: 3, grade: 'Commercial', unit_of_measure: 'box', brand_id: 7 },
    { id: 3, name: 'Statuario Gold - GVT', size_label: '600x1200', pieces_per_box: 3, grade: 'Premium', unit_of_measure: 'box', brand_id: 7 },
    { id: 4, name: 'Onda Grey', size_label: '300x450', pieces_per_box: 6, grade: 'Premium', unit_of_measure: 'box', brand_id: 7 },
    { id: 5, name: 'Tile Grout White', size_label: null, pieces_per_box: null, grade: null, unit_of_measure: 'bag', brand_id: 8 },
    { id: 6, name: 'Onda Blue', size_label: '300x450', pieces_per_box: 8, grade: 'Premium', unit_of_measure: 'box', brand_id: 9 },
  ]);
  const box = (name) => proposeProduct({ name, unit: 'box' }, index);
  assert.deepEqual(box('LINEA BEIGE  600X1200MM (3PCS)  PRM'), { kind: 'match', id: 1, check: false }, 'grade decides');
  assert.deepEqual(box('LINEA BEIGE 600X1200MM'), { kind: 'pick', ids: [1, 2], why: 'several' }, 'no grade: both fit');
  assert.deepEqual(box('ONDA GREY 600X600 MM PRM'), { kind: 'pick', ids: [4], why: 'differs' }, 'name fits, size does not');
  assert.deepEqual(box('LINEA BEIGE 600X1200MM (4PCS) PRM'), { kind: 'pick', ids: [1, 2], why: 'differs' }, 'pieces differ');
  assert.deepEqual(box('MOSSO GREEN 600X600 PRM'), { kind: 'create' });
  assert.deepEqual(box('STATUARIO GOLD 600X1200MM PRM-GVT'), { kind: 'match', id: 3, check: false });
  const fixes = new Map([['SATUARIO', 'STATUARIO']]);
  assert.deepEqual(proposeProduct({ name: 'SATUARIO GOLD 600X1200 PRM', unit: 'box' }, indexProducts([{ id: 3, name: 'Statuario Gold', size_label: '600x1200', pieces_per_box: 3, grade: 'Premium', unit_of_measure: 'box' }], fixes), fixes),
    { kind: 'match', id: 3, check: true }, 'a match only after a spelling fix is checked');
  assert.deepEqual(proposeProduct({ name: 'TILE GROUT WHITE', unit: 'KG' }, index), { kind: 'match', id: 5, check: false }, 'counted goods by name');
  assert.deepEqual(proposeProduct({ name: 'LINEA BEIGE', unit: 'pcs' }, index), { kind: 'create' }, 'a tile is not a counted product');
  assert.equal(piecesGuess(index, '300x450', 9), 8, 'same size and brand first');
  assert.equal(piecesGuess(index, '300x450', 99), 6, 'else the most common for the size');
  assert.equal(piecesGuess(index, '800x1600', 7), null);
});

test('sameProductKey: a space or a hyphen in a code is the same product', async () => {
  const { sameProductKey } = await import('./tally-products.mjs');
  const a = sameProductKey({ name: 'K 12626', size: '600x1200', grade: 'Premium' });
  assert.equal(a, sameProductKey({ name: 'K-12626', size: '600x1200', grade: 'Premium' }));
  assert.equal(a, sameProductKey({ name: ' k  12626 ', size: '600x1200', grade: 'Premium' }));
  assert.notEqual(a, sameProductKey({ name: 'K 12626', size: '600x600', grade: 'Premium' }));
  assert.notEqual(a, sameProductKey({ name: 'K 12626', size: '600x1200', grade: 'Standard' }));
  assert.notEqual(a, sameProductKey({ name: 'K 1262', size: '600x1200', grade: 'Premium' }));
});

test('proposeProduct: words split or joined match, and are marked to check', () => {
  const index = indexProducts([
    { id: 1, name: 'Ropewood Light', size_label: '300x450', pieces_per_box: 6, grade: 'Premium', unit_of_measure: 'box' },
    { id: 2, name: 'K- 4087 AJ', size_label: '400x400', pieces_per_box: 5, grade: 'Premium', unit_of_measure: 'box' },
    { id: 3, name: 'Brickvilla Naturale', size_label: '300x600', pieces_per_box: 5, grade: 'Premium', unit_of_measure: 'box' },
  ]);
  assert.deepEqual(proposeProduct({ name: 'ROPE WOOD LIGHT 300X450 MM PRM', unit: 'box' }, index), { kind: 'match', id: 1, check: true });
  assert.deepEqual(proposeProduct({ name: 'K-4087AJ 400X400 MM PRM', unit: 'box' }, index), { kind: 'match', id: 2, check: true });
  assert.deepEqual(proposeProduct({ name: 'BRICK VILLA NATURALE 300X600 MM PRM', unit: 'box' }, index), { kind: 'match', id: 3, check: true });
  // A different size is still a pick, and a different name is still new.
  assert.equal(proposeProduct({ name: 'ROPE WOOD LIGHT 300X600 MM PRM', unit: 'box' }, index).kind, 'pick');
  assert.deepEqual(proposeProduct({ name: 'ROPE WOOD DARK 300X450 MM PRM', unit: 'box' }, index), { kind: 'create' });
});

test('an older product that differs only by finish, series or code letter is offered, never made again', () => {
  const index = indexProducts([
    { id: 1, name: 'Vancouver Highlighter V/VF', size_label: '300x450', pieces_per_box: 6, unit_of_measure: 'box' },
    { id: 2, name: 'Avon Marfil ( Endless)', size_label: '600x1200', pieces_per_box: 3, unit_of_measure: 'box' },
    { id: 3, name: 'K 4044 M', size_label: '400x400', pieces_per_box: 5, unit_of_measure: 'box' },
  ]);
  const box = (name) => proposeProduct({ name, unit: 'box' }, index);
  assert.deepEqual(box('VANCOUVER  H/L V/VF 300X450 MM PRM'), { kind: 'pick', ids: [1], why: 'similar' });
  assert.deepEqual(box('AVON MARFIL 600X1200MM PRM (3PCS)'), { kind: 'pick', ids: [2], why: 'similar' });
  assert.deepEqual(box('K 4044       400X400 MM PRM'), { kind: 'pick', ids: [3], why: 'similar' });
  assert.deepEqual(box('K 4045 400X400 MM PRM'), { kind: 'create' }, 'another code is another product');
});

test('finishFromName: one finish word in the name, else none', () => {
  assert.equal(finishFromName('CRYSTAL CUBE M/M  300X450 MM PRM'), null);
  assert.equal(finishFromName('ONDA GREY POL 600X600 PRM'), 'Polished');
  assert.equal(finishFromName('RIVO MATT 300X600'), 'Matte');
  assert.equal(finishFromName('LINEA HG'), 'Polished');
  assert.equal(finishFromName('STONE CARVING 600X1200'), 'Carving');
  assert.equal(finishFromName('MIX MATT POLISHED'), null);
  assert.equal(finishFromName('MATERIAL BEIGE'), null);
});
