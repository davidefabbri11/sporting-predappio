#!/usr/bin/env node

/**
 * Scraper per aggiornare dati da romagnasport.com:
 *   - Classifica e marcatori → classifica.json (solo prima squadra)
 *   - Risultati partite → matches.json (aggiorna risultati)
 *   - Marcatori per partita → matches.json (aggiorna marcatoriCasa/marcatoriTrasferta)
 *
 * Uso: node scripts/update-classifica.cjs
 *
 * Parametri romagnasport (stagione 2026/2027, anno = 2026):
 *   Prima squadra     id_squadra = 7449,  gir = 6  (1a Categoria Girone G)
 *   Juniores U19      id_squadra = 17556, gir = 21 (Juniores Provinciale Fo-Ce)
 *   Giovanissimi U15  id_squadra = 16449, gir = 81 (U.15 Provinciale Forlì Gir. A)
 */

const https = require('https');
const http = require('http');
const fs = require('fs');
const path = require('path');

const CONFIG = {
  anno: 2026,
  seasonFolder: '2026-2027',
  teamName: 'Sporting Predappio',
  teamAbbrev: 'Spo',
};

const TEAMS = [
  { label: 'Prima squadra', folder: 'prima-squadra', idSquadra: 7449, idGirone: 6, classifica: true },
  { label: 'Juniores U19', folder: 'giovanili/juniores', idSquadra: 17556, idGirone: 21, classifica: false },
  { label: 'Giovanissimi U15', folder: 'giovanili/giovanissimi', idSquadra: 16449, idGirone: 81, classifica: false },
];

// romagnasport keeps the official calendar date: anticipi and host-field turns
// (1-2 days off) are not reflected, so only larger shifts count as reschedules
const MAX_IGNORED_DATE_SHIFT_DAYS = 2;

// Players the source lists surname first when they have no profile page
const PLAYER_NAMES = {
  'Bance Abdoul Aziz': 'Abdoul Aziz Bance',
  'Turroni Fabio': 'Fabio Turroni',
};

const SEASON_DIR = path.join(__dirname, '..', 'src', 'data', 'seasons', CONFIG.seasonFolder);

// ── Fetch helper ──────────────────────────────────────────────

function fetchUrl(url, retries = 2) {
  const mod = url.startsWith('https') ? https : http;
  return new Promise((resolve, reject) => {
    mod
      .get(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible)' } }, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          return fetchUrl(res.headers.location, retries).then(resolve).catch(reject);
        }
        if (res.statusCode !== 200) {
          res.resume(); // unread responses keep the process alive
          if (retries > 0) return setTimeout(() => fetchUrl(url, retries - 1).then(resolve).catch(reject), 500);
          return reject(new Error(`HTTP ${res.statusCode}`));
        }
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        // romagnasport serves ISO-8859-1
        res.on('end', () => resolve(Buffer.concat(chunks).toString('latin1')));
      })
      .on('error', (err) => {
        if (retries > 0) setTimeout(() => fetchUrl(url, retries - 1).then(resolve).catch(reject), 500);
        else reject(err);
      });
  });
}

// ── Team name matching helpers ───────────────────────────────

function normalizeTeamName(name) {
  return name
    .toLowerCase()
    .replace(/^(a\.?s\.?d?\.?|a\.?c\.?|u\.?s\.?|g\.?s\.?|f\.?c\.?|pol\.?|s\.?c\.?)\s+/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function teamsMatch(a, b) {
  const na = normalizeTeamName(a);
  const nb = normalizeTeamName(b);
  if (na === nb) return true;
  if (na.includes(nb) || nb.includes(na)) return true;
  // Fallback: first 6 chars match (handles abbreviations)
  if (na.length >= 6 && nb.length >= 6 && na.substring(0, 6) === nb.substring(0, 6)) return true;
  return false;
}

// ── HTML parsing helpers ──────────────────────────────────────

function extractCells(rowHtml) {
  const cells = [];
  const cellRegex = /<td[^>]*>([\s\S]*?)<\/td>/gi;
  let m;
  while ((m = cellRegex.exec(rowHtml)) !== null) {
    cells.push(m[1].replace(/<[^>]+>/g, '').trim());
  }
  return cells;
}

function stripHtml(html) {
  return html
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(n))
    .trim();
}

// ── Parse classifica ──────────────────────────────────────────

function parseClassifica(html) {
  const rows = [];
  // Match ALL table rows
  const rowRegex = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
  let match;

  while ((match = rowRegex.exec(html)) !== null) {
    const cells = extractCells(match[1]);
    // The classifica table has 10 cells per row
    // Cell[0] contains "POS\nTeamName", cells[1..8] = Pt, PG, V, N, P, GF, GS, DR
    if (cells.length >= 9) {
      // First cell may contain position + team name
      const firstCell = cells[0].replace(/\s+/g, ' ').trim();
      const posMatch = firstCell.match(/^(\d+)\s+(.+)/);

      if (posMatch) {
        const pos = parseInt(posMatch[1]);
        const squadra = posMatch[2].trim();
        const punti = parseInt(cells[1]);

        if (isNaN(punti) || !squadra) continue;

        rows.push({
          pos,
          squadra,
          punti,
          pg: parseInt(cells[2]) || 0,
          v: parseInt(cells[3]) || 0,
          n: parseInt(cells[4]) || 0,
          p: parseInt(cells[5]) || 0,
          gf: parseInt(cells[6]) || 0,
          gs: parseInt(cells[7]) || 0,
        });
      }
    }
  }

  return rows;
}

function parseGiornata(html) {
  // Try multiple patterns
  const m1 = html.match(/(\d+)[aª]\s*(?:GIORNATA|giornata)/i);
  if (m1) return parseInt(m1[1]);
  const m2 = html.match(/Giornata\s+(\d+)/i);
  if (m2) return parseInt(m2[1]);
  return 0;
}

// ── Parse marcatori ───────────────────────────────────────────

function parseMarcatori(html) {
  // Own goals are listed in a second table with the same markup
  const table = html.split('Auto-marcatori <')[0];
  // Three consecutive columns: name, team, "4 (1 su rigore)"
  const rowRegex = /<div class="col-12 col-lg-4">([\s\S]*?)<\/div>\s*<div class="col-12 col-lg-4">[\s\S]*?<\/div>\s*<div class="col-12 col-lg-4">([\s\S]*?)<\/div>/g;
  const marcatori = [];

  for (const [, nome, reti] of table.matchAll(rowRegex)) {
    const entry = { nome: stripHtml(nome), gol: parseInt(stripHtml(reti)) };
    if (!entry.gol) continue;
    const rigori = reti.match(/\((\d+) su rigore\)/);
    if (rigori) entry.rigori = parseInt(rigori[1]);
    marcatori.push(entry);
  }

  return marcatori.sort((a, b) => b.gol - a.gol);
}

// ── Parse match results from statistiche_squadra ──────────────

function parseMatchResults(html) {
  const results = [];
  // Match rows that contain "giornata" (actual match rows)
  const rowRegex = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
  let match;

  while ((match = rowRegex.exec(html)) !== null) {
    const rowHtml = match[1];
    // Only process rows with giornata data
    if (!rowHtml.includes('giornata')) continue;

    // Extract date: <td data-label="Data">DD/MM/YYYY</td>
    const dateMatch = rowHtml.match(/data-label="Data"[^>]*>(\d{2}\/\d{2}\/\d{4})/);
    if (!dateMatch) continue;

    // Extract teams from <div class="incontro">
    const incontroMatch = rowHtml.match(/<div class="incontro">([\s\S]*?)<\/div>\s*<\/td>/);
    if (!incontroMatch) continue;

    // Teams are in separate <div> tags within incontro
    const teamDivs = [];
    const divRegex = /<div(?![^>]*class="separator")[^>]*>([^<]+)<\/div>/g;
    let d;
    while ((d = divRegex.exec(incontroMatch[1])) !== null) {
      const name = d[1].trim();
      if (name && name !== '-') teamDivs.push(name);
    }

    if (teamDivs.length < 2) continue;

    // Extract result: "X - Y" format (with spaces around dash)
    const resultMatch = rowHtml.match(/(\d+)\s*-\s*(\d+)\s*<\/td>\s*$/);
    let risultato = null;
    if (resultMatch) {
      risultato = `${resultMatch[1]}-${resultMatch[2]}`;
    }

    // Extract giornata: <td data-label="Giornata">Na giornata</td>
    const giornataMatch = rowHtml.match(/data-label="Giornata"[^>]*>(\d+)a giornata/);

    const [dd, mm, yyyy] = dateMatch[1].split('/');
    results.push({
      giornata: giornataMatch ? parseInt(giornataMatch[1]) : null,
      data: `${yyyy}-${mm}-${dd}`,
      casa: teamDivs[0],
      trasferta: teamDivs[1],
      risultato,
    });
  }

  return results;
}

// ── Parse scorers of a single match ───────────────────────────

/** Round number → id used by the source's round pages */
function parseGiornate(html) {
  const select = html.match(/data-giornate-selectbox[\s\S]*?<\/select>/);
  const options = select ? select[0].matchAll(/value="(\d+)"[^>]*>\s*(\d+)a giornata/g) : [];
  return new Map([...options].map(([, id, numero]) => [parseInt(numero), id]));
}

/** "<a>Name</a> 16' (R) <br />": (R) is a penalty, (A) an own goal, listed under the side that benefits */
function parseGoals(cellHtml) {
  return cellHtml
    .split(/<br\s*\/?>/)
    .map((line) => stripHtml(line).replace(/\s+/g, ' '))
    .filter(Boolean)
    .map((line) => {
      const minuto = line.match(/(\d+)'(?:\s|$)/);
      const nome = line.replace(/\((R|A)\)/g, '').replace(/\d+'(?=\s|$)/, '').trim();
      const entry = { nome: PLAYER_NAMES[nome] || nome };
      if (minuto && parseInt(minuto[1]) > 0) entry.minuto = parseInt(minuto[1]);
      if (line.includes('(R)')) entry.rigore = true;
      if (line.includes('(A)')) entry.autorete = true;
      return entry;
    });
}

function parseMarcatoriPartita(html, idSquadra) {
  const row = html.match(new RegExp(`<tr class="[^"]*id-sq-focused-${idSquadra} [^"]*" id="tr_ris_(\\d+)"`));
  if (!row) return null;
  const body = html.match(new RegExp(`id="marcatori_${row[1]}"[^>]*>([\\s\\S]*?)</tbody>`));
  if (!body) return null;
  const cells = [...body[1].matchAll(/<td class="text-table-top">([\s\S]*?)<\/td>/g)];
  if (cells.length < 2) return null;
  return { marcatoriCasa: parseGoals(cells[0][1]), marcatoriTrasferta: parseGoals(cells[1][1]) };
}

// ── Merge results into existing matches.json ──────────────────

function mergeMatchResults(existingMatches, scrapedResults) {
  let updatedResults = 0;
  let updatedDates = 0;
  const unmatched = [];

  for (const partita of existingMatches.partite) {
    // Match by giornata when available: fuzzy team names can confuse first and second leg
    const found = scrapedResults.find((r) => {
      if (r.giornata !== null) return r.giornata === partita.giornata;
      return teamsMatch(r.casa, partita.casa) && teamsMatch(r.trasferta, partita.trasferta);
    });

    if (!found) {
      if (partita.risultato === null) {
        unmatched.push(`G${partita.giornata} ${partita.casa} vs ${partita.trasferta}`);
      }
      continue;
    }

    // Update result if missing
    if (partita.risultato === null && found.risultato) {
      partita.risultato = found.risultato;
      if (partita.nota === 'Rinviata' || partita.nota === 'RINVIATA') {
        delete partita.nota;
      }
      console.log(`   ✅ G${partita.giornata} ${partita.casa} vs ${partita.trasferta}: ${found.risultato}`);
      updatedResults++;
    }

    // Update date if changed (for rescheduled matches)
    const shiftDays = Math.abs(Date.parse(found.data) - Date.parse(partita.data)) / 86400000;
    if (found.data && shiftDays > MAX_IGNORED_DATE_SHIFT_DAYS) {
      console.log(`   📅 G${partita.giornata} ${partita.casa} vs ${partita.trasferta}: data ${partita.data} → ${found.data}`);
      partita.data = found.data;
      updatedDates++;
    }
  }

  if (unmatched.length > 0) {
    console.log(`   ⚠️  ${unmatched.length} partite senza risultato non trovate online:`);
    for (const u of unmatched) {
      console.log(`      - ${u}`);
    }
  }

  return updatedResults + updatedDates;
}

// ── Merge scorers into a match ────────────────────────────────

/** Returns false, leaving the match untouched, when the scorers don't add up to the result */
function mergeMarcatori(partita, { marcatoriCasa, marcatoriTrasferta }) {
  if (`${marcatoriCasa.length}-${marcatoriTrasferta.length}` !== partita.risultato) return false;
  partita.marcatoriCasa = marcatoriCasa;
  partita.marcatoriTrasferta = marcatoriTrasferta;
  return true;
}

// ── Main ──────────────────────────────────────────────────────

async function updateTeam(team) {
  const dataDir = path.join(SEASON_DIR, team.folder);
  const classificaPath = path.join(dataDir, 'classifica.json');
  const matchesPath = path.join(dataDir, 'matches.json');

  console.log(`\n══ ${team.label} ══`);

  // ── 1. Classifica (also the source of the round ids) ──
  const classificaUrl = `https://www.romagnasport.com/tuttocalcio/classifica.php?gir=${team.idGirone}&anno=${CONFIG.anno}`;
  console.log('📊 Scaricando classifica...');
  const classificaHtml = await fetchUrl(classificaUrl);
  const classifica = parseClassifica(classificaHtml);
  const giornata = parseGiornata(classificaHtml);

  if (team.classifica) {
    if (classifica.length === 0) {
      console.log('⚠️  Nessun dato nella classifica. Formato pagina cambiato?');
      console.log('   Aggiorna manualmente classifica.json');
    } else {
      console.log(`   ✅ ${classifica.length} squadre (giornata ${giornata})`);
    }

    // ── 2. Marcatori ──
    const marcatoriUrl = `https://www.romagnasport.com/tuttocalcio/marcatori.php?id_girone=${team.idGirone}&anno=${CONFIG.anno}&id_squadra=${team.idSquadra}`;
    console.log('⚽ Scaricando marcatori...');
    const marcatoriHtml = await fetchUrl(marcatoriUrl);
    const marcatori = parseMarcatori(marcatoriHtml);
    console.log(`   ✅ ${marcatori.length} marcatori`);

    // Save classifica - preserve existing marcatori if new parse fails
    if (classifica.length > 0) {
      const today = new Date().toISOString().split('T')[0];
      let finalMarcatori = marcatori;
      if (marcatori.length === 0 && fs.existsSync(classificaPath)) {
        const existing = JSON.parse(fs.readFileSync(classificaPath, 'utf-8'));
        if (existing.marcatori && existing.marcatori.length > 0) {
          finalMarcatori = existing.marcatori;
          console.log('   ℹ️  Marcatori non trovati, mantenuti dati esistenti');
        }
      }
      const classificaData = { aggiornamento: today, giornata, classifica, marcatori: finalMarcatori };
      fs.writeFileSync(classificaPath, JSON.stringify(classificaData, null, 2) + '\n');
      console.log(`\n   💾 ${path.relative(process.cwd(), classificaPath)} aggiornato`);
    }
  }

  // ── 3. Risultati partite ──
  const statsUrl = `https://www.romagnasport.com/tuttocalcio/statistiche_squadra.php?id_squadra=${team.idSquadra}&anno=${CONFIG.anno}`;
  console.log('\n📅 Scaricando risultati partite...');
  const statsHtml = await fetchUrl(statsUrl);
  const scrapedResults = parseMatchResults(statsHtml);
  console.log(`   ✅ ${scrapedResults.length} risultati trovati`);

  let matchesModified = false;
  let existingMatches;
  if (fs.existsSync(matchesPath)) {
    existingMatches = JSON.parse(fs.readFileSync(matchesPath, 'utf-8'));
  }

  if (scrapedResults.length > 0 && existingMatches) {
    const updated = mergeMatchResults(existingMatches, scrapedResults);

    if (updated > 0) {
      matchesModified = true;
      console.log(`   💾 ${updated} aggiornamenti in matches.json`);
    } else {
      console.log('   ℹ️  Nessun nuovo risultato da aggiornare');
    }
  }

  // ── 4. Marcatori per partita ──
  const giornate = parseGiornate(classificaHtml);
  const senzaMarcatori = (existingMatches?.partite ?? []).filter(
    (p) => p.risultato !== null && p.risultato !== '0-0' && !p.marcatoriCasa?.length && !p.marcatoriTrasferta?.length
  );
  console.log(`\n📋 ${senzaMarcatori.length} partite senza marcatori`);

  for (const partita of senzaMarcatori) {
    const label = `G${partita.giornata} ${partita.casa} vs ${partita.trasferta}`;
    const idGiornata = giornate.get(partita.giornata);
    if (!idGiornata) {
      console.log(`   ⚠️  ${label}: giornata non trovata online`);
      continue;
    }
    const url = `https://www.romagnasport.com/ajax/get_giornata_new.php?id_giornata=${idGiornata}&anno=${CONFIG.anno}&gir=${team.idGirone}`;
    let html;
    try {
      html = await fetchUrl(url);
    } catch (err) {
      // Keep the results already read; the scorers are retried on the next run
      console.log(`   ⚠️  ${label}: marcatori non scaricati (${err.message})`);
      process.exitCode = 1;
      continue;
    }
    const trovati = parseMarcatoriPartita(html, team.idSquadra);
    if (!trovati) {
      console.log(`   ℹ️  ${label}: marcatori non pubblicati`);
    } else if (mergeMarcatori(partita, trovati)) {
      matchesModified = true;
      console.log(`   ✅ ${label}`);
    } else {
      console.log(`   ⚠️  ${label}: i marcatori non corrispondono al risultato ${partita.risultato}, ignorati`);
    }
  }

  // Save matches.json once if anything changed
  if (matchesModified && existingMatches) {
    fs.writeFileSync(matchesPath, JSON.stringify(existingMatches, null, 2) + '\n');
    console.log(`\n   💾 ${path.relative(process.cwd(), matchesPath)} aggiornato`);
  }

  // ── Riepilogo ──
  const noi = classifica.find((t) => t.squadra.includes('Sporting'));
  if (noi) {
    console.log(`\n🏆 ${team.label}: ${noi.pos}° posto con ${noi.punti} punti`);
    console.log(`   ${noi.v}V ${noi.n}N ${noi.p}P | Gol: ${noi.gf}-${noi.gs} (${noi.gf - noi.gs > 0 ? '+' : ''}${noi.gf - noi.gs})`);
  }
}

async function main() {
  console.log('🔄 Aggiornamento dati da romagnasport.com...');

  let failed = false;
  for (const team of TEAMS) {
    try {
      await updateTeam(team);
    } catch (err) {
      failed = true;
      console.error(`❌ ${team.label} - Errore:`, err.message);
      console.log('💡 Se il formato è cambiato, aggiorna i file manualmente');
    }
  }
  console.log('');
  if (failed) process.exit(1);
}

if (require.main === module) main();

module.exports = { parseGiornate, parseMarcatori, parseMarcatoriPartita, mergeMarcatori };
