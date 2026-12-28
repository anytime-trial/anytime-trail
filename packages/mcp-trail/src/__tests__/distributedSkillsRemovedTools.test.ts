import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

// 配布するスキル（packages/*/skills/**）が、削除した mcp-trail のツールを案内していないこと。
// 記録は判断ログ（log.md）への追記で行う（spec 31.trail/24 FR-JL-9）。知識グラフの検索と要約は廃止した。

const REMOVED_TOOLS = [
  'get_bug_causality',
  'get_review_history',
  'list_unaddressed_review_findings',
  'record_instruction',
  'list_review_target_hints',
  'record_doctrine_judgment',
  'record_human_decision',
  'record_delegated_approval',
  'resolve_underspecified_points',
  'resolve_drift',
  'detect_drift',
  'explain_drift',
  'link_review_to_commit',
  'search_caravan_book',
  'list_caravan_communities',
  'upsert_caravan_community_summaries',
  'list_instruction_judgments',
  'record_plan_snapshot',
  'verify_plan_snapshot',
  'get_odd_policy',
  'get_threat_framework',
  'evaluate_approval_policy',
  'get_doctrine_agreement',
  'evaluate_doctrine_gate',
  'get_acceptance_review',
  'evaluate_reverse_spec',
  'get_cochange_partners',
  'list_recurring_bugs',
] as const;

const PACKAGES_DIR = resolve(__dirname, '../../..');

function listFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? listFiles(full) : [full];
  });
}

function skillFiles(): string[] {
  return readdirSync(PACKAGES_DIR)
    .map((pkg) => join(PACKAGES_DIR, pkg, 'skills'))
    .filter((dir) => existsSync(dir) && statSync(dir).isDirectory())
    .flatMap(listFiles);
}

describe('配布スキルの記録ツール参照', () => {
  it('スキルが見つかる（走査先の誤りで空振りしない）', () => {
    expect(skillFiles().length).toBeGreaterThan(0);
  });

  it('削除したツール名を含まない', () => {
    const pattern = new RegExp(`\\b(${REMOVED_TOOLS.join('|')})\\b`, 'g');
    const hits = skillFiles().flatMap((file) =>
      readFileSync(file, 'utf8')
        .split('\n')
        .flatMap((line, i) =>
          [...line.matchAll(pattern)].map((m) => `${relative(PACKAGES_DIR, file)}:${i + 1}: ${m[1]}`),
        ),
    );
    expect(hits).toEqual([]);
  });
});
