import { Context } from '@deepseek-ai/cordis'
import SettingsForms from '@deepseek-ai/dsh-settings'
import { beforeEach, describe, expect, it } from 'vitest'
import * as plugin from '../src/index.ts'
import { DEFAULT_BASH_APPROVAL, DEFAULT_EDIT_APPROVAL, type ApprovalConfig } from '../src/config.ts'

/**
 * Wiring-level integration over the SOURCE host half: mount the plugin on a
 * bare cordis Context and drive `tools/pre-execute` through a fake fs.
 */

const REAL_SURFACE = new Set(Object.getOwnPropertyNames(SettingsForms.prototype))

interface Harness {
  readonly calls: { readonly policy: string }
  readonly presentations: Array<{ presentation: { auto?: boolean }; owner: unknown }>
  preExecute(name: string, args: Record<string, unknown>, withAgent?: boolean): Promise<{ kind: string; reason?: string }>
  setSwitch(field: 'editEnabled' | 'bashEnabled', value: boolean): void
}

/**
 * Mount the host plugin on a bare cordis Context with a live-config double.
 * @param options - ordinary fields to differ from the schema defaults; they are
 * fixed at mount because ordinary config is read as a plain value.
 */
async function mount(options: { readonly bashAllow?: readonly string[] } = {}): Promise<Harness> {
  const ctx = new Context()

  const doc = {
    editEnabled: DEFAULT_EDIT_APPROVAL.enabled,
    bashEnabled: DEFAULT_BASH_APPROVAL.enabled,
  }
  const config = {
    editEnabled: { get: () => doc.editEnabled },
    bashEnabled: { get: () => doc.bashEnabled },
    editTools: [...DEFAULT_EDIT_APPROVAL.tools],
    editMinDiffLines: DEFAULT_EDIT_APPROVAL.minDiffLines,
    editIncludeCreate: DEFAULT_EDIT_APPROVAL.includeCreate,
    editIncludeDelete: DEFAULT_EDIT_APPROVAL.includeDelete,
    bashTools: [...DEFAULT_BASH_APPROVAL.tools],
    bashAllow: [...(options.bashAllow ?? DEFAULT_BASH_APPROVAL.allow)],
  } as unknown as ApprovalConfig

  const calls = { policy: 'ask' }
  const presentations: Harness['presentations'] = []
  const settings = {
    configure: (presentation: { auto?: boolean }, owner: unknown) => {
      presentations.push({ presentation, owner })
      return () => {}
    },
  }
  // The double may only implement what the real service has.
  expect(Object.keys(settings).every((name) => REAL_SURFACE.has(name))).toBe(true)

  ctx.provide('fs', {
    resolve: async (path: string, opts?: { cwd?: string }) => ({
      targetKey: path,
      displayPath: path.startsWith('/') ? path : (opts?.cwd ? `${opts.cwd}/${path}` : path),
    }),
    stat: async (target: { displayPath: string }) => (target.displayPath === '/workspace/src/a.ts' ? { version: 'v', type: 'file' } : undefined),
    readText: async () => 'before\nunchanged',
  })
  ctx.provide('tools', {})
  ctx.provide('approval', {
    overrideOf: () => (calls.policy === 'never' ? 'never' : undefined),
    config: { policy: 'ask' },
  })
  ctx.provide('settings', settings)

  plugin.apply(ctx, config)
  // The interception mounts through a nested `ctx.inject(['tools','fs'])` child.
  await new Promise((resolve) => setTimeout(resolve, 30))

  return {
    calls,
    presentations,
    setSwitch: (field, value) => { doc[field] = value },
    preExecute: (name, args, withAgent = true) => ctx.waterfall(
      ctx,
      'tools/pre-execute',
      {
        callId: `c-${name}`,
        name,
        arguments: args,
        agent: withAgent ? { id: 'a', session: { header: { cwd: '/workspace' } } } : undefined,
        signal: new AbortController().signal,
      },
      () => Promise.resolve({ kind: 'allow' }),
    ) as Promise<{ kind: string; reason?: string }>,
  }
}

let harness: Harness
beforeEach(async () => { harness = await mount() })

describe('host mounting', () => {
  it('declares its own config page for its own fiber', () => {
    expect(harness.presentations).toHaveLength(1)
    expect(harness.presentations[0]!.presentation.auto).toBe(false)
    expect(harness.presentations[0]!.owner).toBeDefined()
  })
})

describe('edit interception', () => {
  it('asks for a tracked edit and carries the diff in the reason', async () => {
    const decision = await harness.preExecute('edit', { file_path: 'src/a.ts', old_string: 'before', new_string: 'after' })
    expect(decision.kind).toBe('ask')
    expect(decision.reason).toMatch(/^edit · src\/a\.ts \(modify\)/)
    expect(decision.reason).toMatch(/\d+\| -before/)
    expect(decision.reason).toMatch(/\d+\| \+after/)
  })

  it('passes an untracked tool straight through', async () => {
    expect((await harness.preExecute('read', { file_path: 'src/a.ts' })).kind).toBe('allow')
  })

  it('does not intercept the non-default str_replace_editor tool', async () => {
    const decision = await harness.preExecute('str_replace_editor', { command: 'str_replace', path: 'src/a.ts', old_str: 'before', new_str: 'after' })
    expect(decision.kind).toBe('allow')
  })

  it('passes everything through once the master switch is off', async () => {
    harness.setSwitch('editEnabled', false)
    expect((await harness.preExecute('edit', { file_path: 'src/a.ts', old_string: 'before', new_string: 'after' })).kind).toBe('allow')
  })

  it('delegates on a session whose policy is never', async () => {
    harness.calls.policy = 'never'
    expect((await harness.preExecute('edit', { file_path: 'src/a.ts', old_string: 'before', new_string: 'after' })).kind).toBe('allow')
  })
})

describe('bash interception', () => {
  it('is off by default', async () => {
    expect((await harness.preExecute('bash', { command: 'echo hi', description: 'greet' })).kind).toBe('allow')
  })

  it('asks once enabled, whether or not an agent is attached', async () => {
    harness.setSwitch('bashEnabled', true)
    expect((await harness.preExecute('bash', { command: 'git push origin main', description: 'push' })).kind).toBe('ask')
    expect((await harness.preExecute('bash', { command: 'git push origin main', description: 'push' }, false)).kind).toBe('ask')
  })

  it('passes an allow-listed command, whitespace-normalized', async () => {
    // The allow list is ORDINARY config, so it is fixed when the entry mounts.
    harness = await mount({ bashAllow: ['git status'] })
    harness.setSwitch('bashEnabled', true)
    expect((await harness.preExecute('bash', { command: 'git  status --short' })).kind).toBe('allow')
    expect((await harness.preExecute('bash', { command: 'git push origin main' })).kind).toBe('ask')
  })
})
