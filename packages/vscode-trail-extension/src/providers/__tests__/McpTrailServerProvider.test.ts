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

const MCP_TRAIL_PACKAGE_JSON = path.resolve(__dirname, '../../../../mcp-trail/package.json');

describe('McpTrailServerProvider', () => {
    // VS Code は定義の版数が変わったときにツール一覧を取り直す。版数を固定値で持つと、
    // mcp-trail のツールを増減しても古い一覧が使われ続ける。
    it('VS Code へ渡す版数は mcp-trail の package.json の version と一致する', () => {
        const expected = (JSON.parse(fs.readFileSync(MCP_TRAIL_PACKAGE_JSON, 'utf8')) as { version: string }).version;
        const provider = new McpTrailServerProvider('/ext/dist');
        try {
            const token = { isCancellationRequested: false } as never;
            const [definition] = provider.provideMcpServerDefinitions(token) as unknown as Array<{ version?: string }>;
            expect(expected).toMatch(/^\d+\.\d+\.\d+/);
            expect(definition.version).toBe(expected);
        } finally {
            provider.dispose();
        }
    });
});
