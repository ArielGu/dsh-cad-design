import { expect, test } from 'vitest'
import { resolveProfile, delegation } from '@dsh/codex-adapter/project-agent'
const source = `name="review"
model="openai.gpt-test"
model_reasoning_effort="xhigh"
developer_instructions="Only audit."`
const entry = {
  model: 'gpt-test',
  supportedReasoningEfforts: [{ reasoningEffort: 'xhigh', description: '' }],
}
test('matches the exact ID first, otherwise resolves an OpenAI prefix', () => {
  expect(
    resolveProfile('review', source, [
      entry,
      { ...entry, model: 'openai.gpt-test' },
    ]).model,
  ).toBe('openai.gpt-test')
  expect(
    delegation(resolveProfile('review', source, [entry]), 'Check'),
  ).toEqual({
    task_name: 'review',
    fork_turns: 'none',
    message: 'Only audit.\nCheck',
    model: 'gpt-test',
    reasoning_effort: 'xhigh',
  })
})
test('rejects wrong roles, missing models and unsupported effort', () => {
  expect(() => resolveProfile('other', source, [entry])).toThrow(
    'Invalid project profile',
  )
  expect(() => resolveProfile('review', source, [])).toThrow('unavailable')
  expect(() =>
    resolveProfile('review', source, [
      { ...entry, supportedReasoningEfforts: [] },
    ]),
  ).toThrow('unsupported')
})
