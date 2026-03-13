import fs from 'node:fs';
import {
  EnvGraph,
  DotEnvFileDataSource,
  generateTsTypesSrc,
  type TypeGenItemInfo
} from './src/env-graph/index';

async function run() {
  const schemaContent = fs.readFileSync('../../new.txt', 'utf-8');

  const g = new EnvGraph();

  await g.setRootDataSource(new DotEnvFileDataSource('.env.schema', {
    overrideContents: schemaContent
  }));

  await g.finishLoad();

  const items: Array<TypeGenItemInfo> = [];
  for (const key of g.sortedConfigKeys) {
    if (g.configSchema[key].defsForTypeGeneration.length) {
      items.push(await g.configSchema[key].getTypeGenInfo());
    }
  }

  const src = await generateTsTypesSrc(items);

  console.log('--- GENERATED TYPES ---');
  console.log(src);
  console.log('--- END ---');
}

run().catch(console.error);
