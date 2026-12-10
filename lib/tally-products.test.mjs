import test from 'node:test';
import assert from 'node:assert/strict';
import { applyWordFixes, fixCandidates, gradeOf, nameKey, piecesOf, proposeGroup, sizeOf, unitKind, wordCounts } from './tally-products.mjs';
import { parseItems } from './tally-parse.mjs';

test('what a Tally item name says', () => {
  assert.equal(sizeOf('LINEA BEIGE  600X1200MM (3PCS)   PRM'), '600x1200');
  assert.equal(sizeOf('K-12254   200x1200mm Prm'), '200x1200');
  assert.equal(sizeOf('GRACE PLAIN SMALL (19X16)'), null);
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
