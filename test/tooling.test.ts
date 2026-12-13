// eslint-disable-next-line no-restricted-imports -- Exercise Node and shell tools outside the plugin runtime.
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const directories: string[] = [];

function makeDir() {
  const directory = mkdtempSync(join(tmpdir(), 'flowmotion-tooling-'));
  directories.push(directory);
  return directory;
}

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe('install-plugin', () => {
  it('installs to a valid vault outside the home directory and rejects non-vaults', () => {
    const workspace = makeDir();
    const vault = join(workspace, 'vault');
    const dist = join(workspace, 'dist', 'plugin');
    mkdirSync(join(vault, '.obsidian'), { recursive: true });
    mkdirSync(dist, { recursive: true });
    for (const file of ['main.js', 'manifest.json', 'styles.css']) writeFileSync(join(dist, file), file);

    const script = resolve('scripts/install-plugin.mjs');
    const install = spawnSync(process.execPath, [script, vault], { cwd: workspace, encoding: 'utf8' });
    expect(install.status).toBe(0);
    expect(readFileSync(join(vault, '.obsidian', 'plugins', 'flowmotion', 'main.js'), 'utf8')).toBe('main.js');
    const invalid = spawnSync(process.execPath, [script, workspace], { cwd: workspace, encoding: 'utf8' });
    expect(invalid.status).not.toBe(0);
    expect(invalid.stderr).toContain('Not an Obsidian vault');
  });
});

describe('local Sonar scan', () => {
  // A copy of the script in an empty folder, with stand-ins for every tool it runs.
  function scan(tools: Record<'npm' | 'sonar-scanner' | 'curl', string>) {
    const workspace = makeDir();
    const scripts = join(workspace, 'scripts');
    const bin = join(workspace, 'bin');
    const reports = join(workspace, '.security');
    mkdirSync(scripts);
    mkdirSync(bin);
    mkdirSync(reports);
    copyFileSync('scripts/security-scan.sh', join(scripts, 'security-scan.sh'));
    writeFileSync(join(reports, 'sonar-issues.json'), '{"total":0}');
    for (const [name, body] of Object.entries(tools)) {
      writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`);
      chmodSync(join(bin, name), 0o755);
    }
    const result = spawnSync('bash', [join(scripts, 'security-scan.sh'), 'sonar'], {
      encoding: 'utf8',
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, SONAR_TOKEN: 'test-token' },
    });
    return { ...result, uploaded: existsSync(join(workspace, 'uploaded')), report: () => readFileSync(join(reports, 'sonar-issues.json'), 'utf8') };
  }

  it('fails and removes an incomplete report if fetching issues fails', () => {
    const result = scan({
      npm: 'exit 0',
      'sonar-scanner': 'echo "scan successful"',
      curl: 'echo "partial" > .security/sonar-issues.json\nexit 22',
    });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('could not fetch Sonar issues');
    expect(result.report).toThrow();
  });

  it('uploads nothing if the tests fail', () => {
    const result = scan({ npm: 'exit 1', 'sonar-scanner': 'echo uploaded > uploaded', curl: 'exit 0' });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('nothing uploaded');
    expect(result.uploaded).toBe(false);
    expect(result.report).toThrow();
  });
});

describe('desktop workflow', () => {
  it('includes pull requests targeting main', () => {
    const workflow = parse(readFileSync('.github/workflows/e2e.yml', 'utf8')) as {
      on: { push: { 'branches-ignore': string[] }; pull_request: unknown };
    };
    expect(workflow.on.push['branches-ignore']).toContain('main');
    expect(workflow.on).toHaveProperty('pull_request', null);
  });
});
