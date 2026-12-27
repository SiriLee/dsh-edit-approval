/**
 * Settings adapter for this plugin's single profile entry.
 *
 * The two `*Enabled` switches are `.volatile()` fields, so the settings card
 * can update them live; the remaining fields are ordinary config read once
 * when the entry mounts. This module is pure and has no host imports so the
 * defaults and fallbacks stay unit-testable.
 */

import type { Volatile } from '@deepseek-ai/cordis'
import type { EditApprovalSettings } from './guard.ts'
import type { BashApprovalSettings } from './bash-guard.ts'

/** Tool names the edit-approval feature intercepts by default. */
export const DEFAULT_TOOLS: readonly string[] = ['write', 'edit']

/** Tool names the bash-approval feature intercepts by default. */
export const DEFAULT_BASH_TOOLS: readonly string[] = ['bash']

/** Command prefixes the bash-approval feature always passes, by default. */
export const DEFAULT_BASH_ALLOW: readonly string[] = []

/** The edit-approval defaults: schema defaults and resolved fallbacks. */
export const DEFAULT_EDIT_APPROVAL: EditApprovalSettings = {
  enabled: true,
  tools: DEFAULT_TOOLS,
  minDiffLines: 0,
  includeCreate: true,
  includeDelete: true,
}

/** The bash-approval defaults: schema defaults and resolved fallbacks. */
export const DEFAULT_BASH_APPROVAL: BashApprovalSettings = {
  enabled: false,
  tools: DEFAULT_BASH_TOOLS,
  allow: DEFAULT_BASH_ALLOW,
}

/** The live configuration this plugin reads. */
export interface ApprovalConfig {
  /** Edit-approval master switch (volatile: the settings card writes it live). */
  readonly editEnabled: Volatile<boolean>
  /** Bash-approval master switch (volatile: the settings card writes it live). */
  readonly bashEnabled: Volatile<boolean>
  /** Intercepted edit-tool names. */
  readonly editTools: string[]
  /** Ask only when a change touches at least this many lines. */
  readonly editMinDiffLines: number
  /** Whether creating a new file asks. */
  readonly editIncludeCreate: boolean
  /** Whether clearing/emptying a file asks. */
  readonly editIncludeDelete: boolean
  /** Intercepted command-tool names. */
  readonly bashTools: string[]
  /** Always-allow command prefixes; matched after whitespace normalization. */
  readonly bashAllow: string[]
}

/** Resolved per-feature settings the guards consume. */
export interface ApprovalSettings {
  /** The resolved edit-approval settings (always schema-valid). */
  loadEdit(): EditApprovalSettings
  /** The resolved bash-approval settings. */
  loadBash(): BashApprovalSettings
}

/**
 * Read the entry's live `Config` into per-feature settings.
 *
 * The switches are re-read on every call, so a settings-card write is visible
 * at the next interception without a remount.
 */
export function approvalSettings(config: ApprovalConfig): ApprovalSettings {
  return {
    loadEdit: () => ({
      enabled: config.editEnabled.get() ?? DEFAULT_EDIT_APPROVAL.enabled,
      tools: config.editTools,
      minDiffLines: config.editMinDiffLines,
      includeCreate: config.editIncludeCreate,
      includeDelete: config.editIncludeDelete,
    }),
    loadBash: () => ({
      enabled: config.bashEnabled.get() ?? DEFAULT_BASH_APPROVAL.enabled,
      tools: config.bashTools,
      allow: config.bashAllow,
    }),
  }
}
