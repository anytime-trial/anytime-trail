import { readFileSync } from 'node:fs';
import { join } from 'node:path';

interface ConfigProperty {
  readonly scope?: string;
}
interface Manifest {
  readonly capabilities?: {
    readonly untrustedWorkspaces?: {
      readonly supported?: boolean | 'limited';
      readonly description?: string;
      readonly restrictedConfigurations?: ReadonlyArray<string>;
    };
  };
  readonly contributes: {
    readonly configuration: { readonly properties: Record<string, ConfigProperty> };
  };
}

const PKG_DIR = join(__dirname, '..', '..');
const manifest = JSON.parse(readFileSync(join(PKG_DIR, 'package.json'), 'utf8')) as Manifest;
const properties = manifest.contributes.configuration.properties;

/** 送信先か認証情報を決める設定。開いたリポジトリの .vscode/settings.json から変えさせない。 */
const EXFILTRATION_KEYS = [
  'anytimeDatabase.s3.bucket',
  'anytimeDatabase.s3.region',
  'anytimeDatabase.s3.prefix',
  'anytimeDatabase.s3.accessKeyId',
  'anytimeDatabase.s3.secretAccessKey',
  'anytimeTrail.remote.provider',
  'anytimeTrail.remote.supabaseUrl',
  'anytimeTrail.remote.supabaseServiceRoleKey',
  'anytimeTrail.remote.supabaseAnonKey',
];

describe('package.json: 送信先と認証情報の設定', () => {
  it.each(EXFILTRATION_KEYS)('%s はワークスペース設定で上書きできない', (key) => {
    expect(properties[key]?.scope).toBe('machine');
  });

  it('信頼されていないワークスペースでは storagePath のワークスペース値を使わない', () => {
    const untrusted = manifest.capabilities?.untrustedWorkspaces;
    expect(untrusted?.supported).toBe('limited');
    expect(untrusted?.restrictedConfigurations).toEqual(
      expect.arrayContaining(['anytimeDatabase.storagePath']),
    );
  });

  it.each(['package.nls.json', 'package.nls.ja.json'])(
    '%s が untrustedWorkspaces の説明を持つ',
    (file) => {
      const nls = JSON.parse(readFileSync(join(PKG_DIR, file), 'utf8')) as Record<string, string>;
      expect(manifest.capabilities?.untrustedWorkspaces?.description).toBe(
        '%capabilities.untrustedWorkspaces.description%',
      );
      expect(nls['capabilities.untrustedWorkspaces.description']).toBeTruthy();
    },
  );
});

describe('build-database.sh', () => {
  it('ルートの node_modules/better-sqlite3 を別の Node 向けバイナリへ置き換えない', () => {
    const script = readFileSync(
      join(PKG_DIR, '..', '..', 'scripts', 'vscode-extension', 'build-database.sh'),
      'utf8',
    );
    expect(script).not.toMatch(/prebuild-install/);
  });
});
