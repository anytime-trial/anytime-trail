import { z } from 'zod';

import {
  evaluateReverseSpec,
} from '@anytime-trial/markdown-eval-core';
import type {
  EvaluateReverseSpecOutput,
} from '@anytime-trial/markdown-eval-core';

export const EvaluateReverseSpecInputSchema = z.object({
  goldenFiles: z
    .array(
      z.object({
        relativePath: z
          .string()
          .describe(
            'candidate からの相対パス (例: "01-system-overview.ja.md")。先頭に "./" を付けない。documentGlob に合わないものと ".." を含むものは、結果のどこにも出ない',
          ),
        content: z.string().describe('ファイル本文。git show HEAD:... の出力をそのまま渡す'),
      }),
    )
    .describe('golden 側ファイル群'),
  candidateDir: z.string().describe('candidate ディレクトリの絶対パス'),
  documentGlob: z
    .string()
    .optional()
    .describe('ペアリング対象の glob パターン (picomatch。default: "**/*.ja.md")。否定・絶対パス・".." を含むパターンはどの文書にも合わない'),
  excludeGlobs: z
    .array(z.string())
    .optional()
    .describe('除外する glob パターン (picomatch。default: ["_eval/**"])。golden と candidate の両方に当てる。否定・絶対パス・".." を含むパターンは無視する'),
  maxExcerptChars: z
    .number()
    .int()
    .nonnegative()
    .optional()
    .describe('excerpt 切り出し上限文字数 (default: 15000)'),
});

export type EvaluateReverseSpecToolInput = z.infer<typeof EvaluateReverseSpecInputSchema>;

/**
 * MCP ツール evaluate_reverse_spec の handler。
 * 公開版の @anytime-trial/markdown-eval-core を呼ぶ薄いラッパー。LLM 推論は行わず、
 * ペアリング + heuristic スコア + excerpt と、読めなかった文書（unreadable）を返す。
 */
export async function handleEvaluateReverseSpec(
  input: EvaluateReverseSpecToolInput,
): Promise<EvaluateReverseSpecOutput> {
  return evaluateReverseSpec(input);
}
