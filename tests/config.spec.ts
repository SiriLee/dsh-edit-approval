import { describe, expect, it } from 'vitest'
import { Config } from '../src/index.ts'
import {
  DEFAULT_BASH_ALLOW,
  DEFAULT_BASH_APPROVAL,
  DEFAULT_BASH_TOOLS,
  DEFAULT_EDIT_APPROVAL,
  DEFAULT_TOOLS,
  approvalSettings,
  type ApprovalConfig,
} from '../src/config.ts'
import {
  APPROVAL_SWITCH_FIELDS as CLIENT_SWITCH_FIELDS,
  SWITCH_DEFAULTS,
} from '../src/client/policy.ts'

/** The serialized Schemastery envelope the settings wire itself carries. */
interface SchemaEnvelope {
  readonly uid: string | number
  readonly refs: Record<string, {
    readonly dict?: Record<string, string | number>
    readonly meta?: { readonly volatile?: boolean }
  }>
}

/** The schema's volatile top-level field names, read from its own envelope. */
function volatileFieldsOfSchema(): string[] {
  const envelope = Config.toJSON() as SchemaEnvelope
  const root = envelope.refs[String(envelope.uid)]
  return Object.entries(root?.dict ?? {})
    .filter(([, ref]) => envelope.refs[String(ref)]?.meta?.volatile === true)
    .map(([name]) => name)
    .sort()
}

/** A store over a fake live config. */
function harness() {
  let editEnabled: boolean | undefined = true
  let bashEnabled: boolean | undefined = false
  const config = {
    editEnabled: { get: () => editEnabled },
    bashEnabled: { get: () => bashEnabled },
    editTools: [...DEFAULT_TOOLS],
    editMinDiffLines: 3,
    editIncludeCreate: false,
    editIncludeDelete: false,
    bashTools: [...DEFAULT_BASH_TOOLS],
    bashAllow: ['git status'],
  } as unknown as ApprovalConfig
  return {
    store: approvalSettings(config),
    setEdit: (value: boolean | undefined) => { editEnabled = value },
    setBash: (value: boolean | undefined) => { bashEnabled = value },
  }
}

describe('Config schema', () => {
  it('exposes exactly the settings card fields as volatile', () => {
    expect(volatileFieldsOfSchema()).toEqual(['bashEnabled', 'editEnabled'])
  })

  it('resolves the documented defaults, switches included', () => {
    const validated = Config['~standard'].validate({})
    const value = validated.value as ApprovalConfig
    expect(validated.issues).toBeUndefined()
    expect(value.editEnabled.get()).toBe(DEFAULT_EDIT_APPROVAL.enabled)
    expect(value.bashEnabled.get()).toBe(DEFAULT_BASH_APPROVAL.enabled)
    expect(value.editTools).toEqual([...DEFAULT_TOOLS])
    expect(value.editMinDiffLines).toBe(DEFAULT_EDIT_APPROVAL.minDiffLines)
    expect(value.editIncludeCreate).toBe(DEFAULT_EDIT_APPROVAL.includeCreate)
    expect(value.editIncludeDelete).toBe(DEFAULT_EDIT_APPROVAL.includeDelete)
    expect(value.bashTools).toEqual([...DEFAULT_BASH_TOOLS])
    expect(value.bashAllow).toEqual([...DEFAULT_BASH_ALLOW])
  })

  it('carries no field beyond the documented eight', () => {
    const value = Config['~standard'].validate({}).value as Record<string, unknown>
    expect(Object.keys(value).sort()).toEqual([
      'bashAllow', 'bashEnabled', 'bashTools',
      'editEnabled', 'editIncludeCreate', 'editIncludeDelete',
      'editMinDiffLines', 'editTools',
    ])
  })

  it('keeps str_replace_editor out of the default interception list', () => {
    expect([...DEFAULT_TOOLS]).toEqual(['write', 'edit'])
  })
})

describe('approvalSettings reads', () => {
  it('resolves the ordinary fields straight from the document', () => {
    const { store } = harness()
    expect(store.loadEdit()).toEqual({
      enabled: true,
      tools: [...DEFAULT_TOOLS],
      minDiffLines: 3,
      includeCreate: false,
      includeDelete: false,
    })
    expect(store.loadBash()).toEqual({
      enabled: false,
      tools: [...DEFAULT_BASH_TOOLS],
      allow: ['git status'],
    })
  })

  it('re-reads the live switches on every call (no captured snapshot)', () => {
    const { store, setEdit, setBash } = harness()
    expect(store.loadEdit().enabled).toBe(true)
    expect(store.loadBash().enabled).toBe(false)
    setEdit(false)
    setBash(true)
    expect(store.loadEdit().enabled).toBe(false)
    expect(store.loadBash().enabled).toBe(true)
  })

  it('falls back to the schema defaults when a switch reads undefined', () => {
    const { store, setEdit, setBash } = harness()
    setEdit(undefined)
    setBash(undefined)
    expect(store.loadEdit().enabled).toBe(DEFAULT_EDIT_APPROVAL.enabled)
    expect(store.loadBash().enabled).toBe(DEFAULT_BASH_APPROVAL.enabled)
  })
})

describe('client configuration contract', () => {
  it('states the same field list the schema makes volatile', () => {
    expect([...CLIENT_SWITCH_FIELDS].sort()).toEqual(volatileFieldsOfSchema())
  })

  it('states the same defaults the schema resolves', () => {
    const value = Config['~standard'].validate({}).value as ApprovalConfig
    expect(SWITCH_DEFAULTS.editEnabled).toBe(value.editEnabled.get())
    expect(SWITCH_DEFAULTS.bashEnabled).toBe(value.bashEnabled.get())
  })
})
