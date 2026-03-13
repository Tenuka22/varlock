import { describe, test } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execSync } from 'node:child_process';
import outdent from 'outdent';
import {
  EnvGraph,
  DotEnvFileDataSource,
  generateTsTypesSrc,
  generateRsTypesSrc,
  type TypeGenItemInfo
} from '../index';

describe('user schema type generation', () => {
  test('generate types and verify with cargo check and tsc', async () => {
    const schemaPath = path.join(process.cwd(), '.env.schema.example.txt');
    if (!fs.existsSync(schemaPath)) {
        console.warn(`Skipping test: ${schemaPath} not found`);
        return;
    }
    const schemaContent = fs.readFileSync(schemaPath, 'utf-8');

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

    const srcRs = await generateRsTypesSrc(items);
    console.log(srcRs)
    let hasCargo = false;
    try {
      execSync('cargo --version', { stdio: 'ignore' });
      hasCargo = true;
    } catch (e) {}

    if (hasCargo) {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'varlock-rust-check-'));
      try {
        // Setup minimal rust project
        execSync('cargo init --bin', { cwd: tmpDir, stdio: 'ignore' });
        fs.writeFileSync(path.join(tmpDir, 'src', 'env.rs'), srcRs);
        const usageLines = items.map(item => `    let _ = env.${item.key.toLowerCase()};`).join('\n');
        const mainRs = outdent`
          mod env;
          use env::{Env, EnvVar, EnvLoader, EnvMetadata};
          fn main() {
              let env = Env::from_env();
              ${usageLines}
              let _key = env::Env::get_key("public_item");
              let _desc = env::Env::get_description("APP_ENV");
              let var = EnvVar::AppEnv;
              let _val = env.get_value(var);
              let _raw = var.get();
          }
        `;
        fs.writeFileSync(path.join(tmpDir, 'src', 'main.rs'), mainRs);
        console.log('Running cargo check...');
        execSync('cargo check', { cwd: tmpDir, stdio: 'inherit' });
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    }

    const srcTs = await generateTsTypesSrc(items);
    console.log(srcTs)
    const tmpTsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'varlock-ts-check-'));
    try {
      // Setup minimal TS project
      execSync('bun init -y', { cwd: tmpTsDir, stdio: 'ignore' });
      fs.writeFileSync(path.join(tmpTsDir, 'env.d.ts'), srcTs);

      const mainTs = outdent`
        // Verify process.env augmentation
        const dbHost: string = process.env.DB_HOST!;
        const port: string = process.env.DB_PORT!;

        // Verify import.meta.env augmentation
        const appEnv: string = (import.meta as any).env.APP_ENV;

        // Verify that types were coerced correctly in the schema type (if we were using the library)
        // Since we are just checking the .d.ts, we'll just check that it compiles
        console.log({ dbHost, port, appEnv });
      `;
      fs.writeFileSync(path.join(tmpTsDir, 'index.ts'), mainTs);

      console.log('Running tsc check...');
      execSync('bun add typescript @types/node --dev', { cwd: tmpTsDir, stdio: 'ignore' });
      execSync('bun x tsc index.ts --noEmit --skipLibCheck --esModuleInterop --module esnext', { cwd: tmpTsDir, stdio: 'inherit' });
      console.log('TSC check passed successfully!');
    } finally {
      fs.rmSync(tmpTsDir, { recursive: true, force: true });
    }
  });
});
