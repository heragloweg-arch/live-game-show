import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const migration = readFileSync('supabase/migrations/20261205000001_dedupe_content_and_fix_daily.sql', 'utf8');
const summary = readFileSync('src/components/match/MatchEndSummary.tsx', 'utf8');
const journey = readFileSync('src/services/game/soloJourneyProgress.ts', 'utf8');

function normalizedPromptKey(prompt: string) {
  return prompt.trim().replace(/#[0-9]+/g, '').replace(/[؟?]/g, '').replace(/[أإآ]/g, 'ا').replace(/\s+/g, '').toLowerCase();
}

describe('content release contract', () => {
  it('keeps the production Solo allocation at 500 unique challenges across 100 five-round stages', () => {
    expect(migration).toContain('v_count <> 500');
    expect(migration).toContain('v_unique <> 500');
    expect(migration).toContain('v_stages <> 100');
    expect(migration).toContain('v_min_rounds <> 5');
    expect(migration).toContain('v_max_rounds <> 5');
    expect(migration).toContain('DISTINCT ON (prompt_key)');
  });

  it('does not reintroduce the known generated duplicate prompts', () => {
    const prompts = [...migration.matchAll(/'([^']+\?)',\s*'normal'::difficulty_level/g)].map((match) => match[1]);
    const keys = prompts.map(normalizedPromptKey);
    expect(new Set(keys).size).toBe(keys.length);
    expect(migration).toContain('ما الشيء الذي يضيء السماء نهارًا؟');
    expect(migration).not.toContain('نجم في السماء؟');
  });

  it('explains the real 4-of-5 rule and asks the player to retry', () => {
    expect(journey).toContain('LEAF_REQUIRED_CORRECT = 4');
    expect(summary).toContain('ركز وخليك قدها');
    expect(summary).toContain('تحتاج ${requiredCorrect} إجابات صحيحة');
    expect(summary).toContain('إعادة الورقة');
    expect(summary).not.toContain('تحتاج إجابتين صحيحتين');
  });
});
