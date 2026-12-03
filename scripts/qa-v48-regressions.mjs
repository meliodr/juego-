import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
const out=path.resolve('output/v48');fs.mkdirSync(out,{recursive:true});
for(const name of ['qa-upgrade-bahia','qa-optic-bahia','qa-bahia']){
  const source=fs.readFileSync(`scripts/${name}.mjs`,'utf8')
    .replaceAll('output/bahia-regression','output/v48/regression')
    .replaceAll('output/bahia-optic-regression','output/v48/optic')
    .replaceAll('output/bahia-qa','output/v48/bahia');
  const target=path.join(out,`${name}.mjs`);fs.writeFileSync(target,source);
  const result=spawnSync(process.execPath,[target],{stdio:'inherit'});
  if(result.status!==0)process.exit(result.status??1);
}
