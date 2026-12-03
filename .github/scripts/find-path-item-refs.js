const fs = require('node:fs');
const path = require('node:path');

function findReferences(document, spec) {
  return Object.entries(document.paths ?? {})
    .filter(([, item]) => typeof item?.$ref === 'string')
    .map(([path, item]) => ({spec, path, ref: item.$ref}));
}

if (require.main === module) {
  const [source, target, report] = process.argv.slice(2);
  if (process.argv.length !== 5) {
    console.error('Usage: find-path-item-refs.js SOURCE_API_DIRECTORY TARGET_API_DIRECTORY OUTPUT_JSON');
    process.exit(1);
  }

  const versions = fs.readdirSync(source, {withFileTypes: true})
    .filter(entry => entry.isDirectory())
    .map(entry => entry.name)
    .sort();
  const findings = versions.flatMap(version => {
    const relative = path.join(version, 'openapi.json');
    const file = path.join(source, relative);
    if (!fs.statSync(file, {throwIfNoEntry: false})?.isFile()) return [];
    return findReferences(JSON.parse(fs.readFileSync(file, 'utf8')), path.join(target, relative));
  });
  fs.writeFileSync(report, JSON.stringify(findings));
  console.log(`Found ${findings.length} path item references`);
}

module.exports = {findReferences};
