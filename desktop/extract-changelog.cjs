const fs = require('fs');
const path = require('path');

const version = String(process.argv[2] || '').trim().replace(/^v/i, '');
const outPath = process.argv[3];
const changelogPath = path.join(__dirname, 'CHANGELOG.md');

if (!version || !outPath || !fs.existsSync(changelogPath)) {
  process.exit(0);
}

const content = fs.readFileSync(changelogPath, 'utf8');
const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const re = new RegExp(
  `^##\\s+v?${escaped}(?:\\s.*)?\\r?\\n([\\s\\S]*?)(?=^##\\s+|(?![\\s\\S]))`,
  'm',
);
const match = content.match(re);
if (match && match[1].trim()) {
  fs.writeFileSync(outPath, `${match[1].trim()}\n`, 'utf8');
}
