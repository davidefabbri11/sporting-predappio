// Run with: node --test scripts/update-classifica.test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseGiornate, parseMarcatori, parseMarcatoriPartita, mergeMarcatori } = require('./update-classifica.cjs');

const roundPage = (casa, trasferta) => `
  <tr class="id-sq-focused-45 id-sq-focused-82  border-bottom" id="tr_ris_1"></tr>
  <tbody class="collapse" id="marcatori_1"><tr><td class="text-table-top">Altro 5' <br /></td><td class="text-table-top"></td></tr></tbody>
  <tr class="id-sq-focused-871 id-sq-focused-7449  border-bottom" id="tr_ris_2"></tr>
  <tbody class="collapse" id="marcatori_2"><tr><td class="text-table-top">${casa}</td><td class="text-table-top">${trasferta}</td></tr></tbody>`;

test('match scorers: reads our match only, with minutes, penalties and own goals', () => {
  const html = roundPage(
    `<a href="#">Alessio Ambrogetti</a> 16' (R) <br /> <a href="#">Lorenzo Dall'Agata</a> 06' <br />`,
    `Turroni Fabio (A) 24' <br />`
  );

  const result = parseMarcatoriPartita(html, 7449);

  assert.deepEqual(result, {
    marcatoriCasa: [{ nome: 'Alessio Ambrogetti', minuto: 16, rigore: true }, { nome: "Lorenzo Dall'Agata", minuto: 6 }],
    marcatoriTrasferta: [{ nome: 'Fabio Turroni', minuto: 24, autorete: true }],
  });
});

test('match scorers: omits unknown minutes', () => {
  const html = roundPage('<a href="#">Elia Coveri</a> <br /> <a href="#">Elia Coveri</a> <br />', '');

  const result = parseMarcatoriPartita(html, 7449);

  assert.deepEqual(result, { marcatoriCasa: [{ nome: 'Elia Coveri' }, { nome: 'Elia Coveri' }], marcatoriTrasferta: [] });
});

test('match scorers: null when our match has none published', () => {
  const html = '<tr class="id-sq-focused-7449 id-sq-focused-9 " id="tr_ris_2"></tr>';

  const result = parseMarcatoriPartita(html, 7449);

  assert.equal(result, null);
});

test('merge: accepts scorers only when they add up to the result', () => {
  const scorers = { marcatoriCasa: [{ nome: 'Elia Coveri' }], marcatoriTrasferta: [] };
  const right = { risultato: '1-0' };
  const wrong = { risultato: '2-0' };

  const results = [mergeMarcatori(right, scorers), mergeMarcatori(wrong, scorers)];

  assert.deepEqual(results, [true, false]);
  assert.deepEqual(right, { risultato: '1-0', ...scorers });
  assert.deepEqual(wrong, { risultato: '2-0' });
});

test('rounds: maps round numbers to page ids', () => {
  const html = `<select data-giornate-selectbox><option value="127482">1a giornata</option><option selected value="127483" >16a giornata (prossimo turno)</option></select>`;

  const result = parseGiornate(html);

  assert.deepEqual([...result], [[1, '127482'], [16, '127483']]);
});

test('scorer ranking: reads goals and penalties, ignores own goals', () => {
  const row = (nome, reti) => `<div class="row"><div class="col-12 col-lg-4"><a href="#">${nome}</a> </div><div class="col-12 col-lg-4"> Sporting Predappio </div><div class="col-12 col-lg-4"> ${reti} </div></div>`;
  const html = `<h1>Marcatori <i></i></h1>${row('Alessio Ambrogetti', '4 (1 su rigore)')}${row('Nicolò De Pascalis', '5')}<h1>Auto-marcatori <i></i></h1>${row('Fabio Turroni', '1')}`;

  const result = parseMarcatori(html);

  assert.deepEqual(result, [
    { nome: 'Nicolò De Pascalis', gol: 5 },
    { nome: 'Alessio Ambrogetti', gol: 4, rigori: 1 },
  ]);
});
