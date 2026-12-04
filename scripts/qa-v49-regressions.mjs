import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const relativeDirectory = process.env.IMPACT_REGRESSION_OUTPUT ?? 'output/v49/regressions';
const previewPort = process.env.IMPACT_REGRESSION_PORT ?? '4177';
const directory = path.resolve(relativeDirectory);
fs.mkdirSync(directory, {recursive:true});
const suites = [
  ['qa-v48','output/v48/new-cases','v48-actions'],
  ['qa-upgrade-bahia','output/bahia-regression','movement'],
  ['qa-optic-bahia','output/bahia-optic-regression','optics'],
  ['qa-bahia','output/bahia-qa','bahia'],
];
const outcomes=[];
for (const [name, destination, label] of suites) {
  const source = fs.readFileSync(`scripts/${name}.mjs`, 'utf8')
    .replaceAll('127.0.0.1:4175', `127.0.0.1:${previewPort}`)
    .replaceAll(destination, `${relativeDirectory}/${label}`)
    .replaceAll('output/v48/new-cases.log', `${relativeDirectory}/v48-actions.log`);
  const file = path.join(directory, `${name}.mjs`);
  fs.writeFileSync(file, source);
  const result = spawnSync(process.execPath, [file], {encoding:'utf8'});
  fs.writeFileSync(path.join(directory, `${label}.log`), `${result.stdout ?? ''}\n${result.stderr ?? ''}`);
  outcomes.push({suite:label, exitCode:result.status});
  console.log(`${label}: ${result.status === 0 ? 'PASS' : 'FAIL'}`);
}
fs.writeFileSync(path.join(directory,'outcomes.json'),JSON.stringify(outcomes,null,2));
if(outcomes.some(test=>test.exitCode!==0)) process.exitCode=1;
