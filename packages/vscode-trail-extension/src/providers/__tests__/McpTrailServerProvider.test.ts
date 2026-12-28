import * as fs from 'node:fs';
import * as path from 'node:path';

jest.mock('vscode', () => {
    const actual = jest.requireActual<Record<string, unknown>>('vscode');
    return {
        ...actual,
        workspace: {
            ...(actual.workspace as Record<string, unknown>),
            onDidChangeConfiguration: jest.fn(() => ({ dispose: jest.fn() })),
        },
        McpStdioServerDefinition: class {
            constructor(
                public readonly label: string,
                public readonly command: string,
                public readonly args: string[],
                public readonly env: Record<string, string | number | null>,
                public readonly version?: string,
            ) {}
        },
    };
});

import { McpTrailServerProvider } from '../McpTrailServerProvider';

function readVersion(packageJsonPath: string): string {
    const version = (JSON.parse(fs.readFileSync(packageJsonPath, 'utf8')) as { version: string }).version;
    expect(version).toMatch(/^\d+\.\d+\.\d+/);
    return version;
}

function providedVersion(): string | undefined {
    const provider = new McpTrailServerProvider('/ext/dist');
    try {
        const token = { isCancellationRequested: false } as never;
        const [definition] = provider.provideMcpServerDefinitions(token) as unknown as Array<{ version?: string }>;
        return definition.version;
    } finally {
        provider.dispose();
    }
}

// VS Code は、定義の版数が変わるとツール一覧の更新を促す（vscode.d.ts の McpStdioServerDefinition.version）。
// 版数を固定値で持つと、mcp-trail のツールを増減しても古い一覧が使われ続ける。
describe('McpTrailServerProvider が VS Code へ渡す版数', () => {
    const mcpTrailVersion = readVersion(path.resolve(__dirname, '../../../../mcp-trail/package.json'));
    const extensionVersion = readVersion(path.resolve(__dirname, '../../../package.json'));

    it('mcp-trail の package.json の version を含む', () => {
        expect(providedVersion()?.startsWith(`${mcpTrailVersion}+`)).toBe(true);
    });

    // mcp-trail の版はリリース手順で上がらない。同梱する拡張の版はリリースごとに上がるので、
    // 拡張の版も含めて、拡張を出すたびに一覧が取り直されるようにする。
    it('拡張の package.json の version を含む', () => {
        expect(providedVersion()).toBe(`${mcpTrailVersion}+extension.${extensionVersion}`);
    });
});
