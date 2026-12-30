// Packs the game against the computer into one HTML file. Run: node build-solo.js
const fs = require('fs');
const read = (f) => fs.readFileSync(__dirname + '/public/' + f, 'utf8');
const scripts = ['engine.js', 'ai.js', 'table.js', 'ui.js']
  .map((f) => '<script>\n' + read(f).replace(/<\/script/g, '<\\/script') + '</script>').join('\n');
const head = `<title>304 card table</title>
<meta name="claude:search" content="304, the Sri Lankan partnership card game, played against three computer players. Bid, hide a trump card and take tricks on a green card table. A trick-taking game of the Jass family, related to the Indian game 28.">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Mukta:wght@400;600;700&family=Rozha+One&display=swap">
<style>
${read('style.css')}</style>`;
const body = `<claude-header><div id="bar"></div></claude-header>
<main id="app"></main>
<div id="sheet" hidden></div>
<div id="toast" role="status" hidden></div>
<script>window.SOLO_ONLY = true;</script>
${scripts}`;
fs.mkdirSync(__dirname + '/dist', { recursive: true });
fs.writeFileSync(__dirname + '/dist/304-solo.html',
  `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">\n${head}\n</head><body>\n${body}\n</body></html>\n`);
if (process.argv[2]) fs.writeFileSync(process.argv[2], head + '\n' + body + '\n');
