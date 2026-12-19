import type { FieldFormatConfig, FormController, FormFieldElement } from '../core/types'
import {
  applyFormattedValue,
  ensureHiddenMirror,
  findHiddenMirror,
  findVisibleField,
  FORMATTER_RAW_ATTRIBUTE,
  renameVisibleField,
  restoreVisibleName,
} from '../vanilla/format-helpers'
import { loadFormatter } from '../core/formatter-loader'
import type { FormControllerHelpers, FormControllerState } from '../core/state'

type FormatEntry = {
  canonicalName: string
  displayName: string
  visible: HTMLInputElement | HTMLTextAreaElement
  mirror: HTMLInputElement
  mirrorIsOwned: boolean
  defaultVisible: string | null
  defaultRaw: string | null
  /** Bound after the formatter peer resolves. */
  handler: ((event: Event) => void) | null
}

const UNBOUND: ((event: Event) => void) | null = null

const registry = new WeakMap<FormControllerState, Map<string, FormatEntry>>()

const getRegistry = (state: FormControllerState): Map<string, FormatEntry> => {
  let bucket = registry.get(state)
  if (!bucket) {
    bucket = new Map<string, FormatEntry>()
    registry.set(state, bucket)
  }
  return bucket
}

const resolveFieldNames = (config: FieldFormatConfig): string[] =>
  Array.isArray(config.field) ? config.field : [config.field]

const addListener = (
  state: FormControllerState,
  target: EventTarget,
  type: string,
  handler: EventListener,
  capture = false
): void => {
  target.addEventListener(type, handler, capture)
  state.listeners.push({ element: target, type, handler, capture })
}

const readInputType = (event: Event): string | undefined => {
  const candidate = event as Partial<InputEvent>
  return typeof candidate.inputType === 'string' ? candidate.inputType : undefined
}

// Canonical mirrors use auto detection; visible input is always display-order.
type FormatValue = (value: string, canonical: boolean) => { formatted: string; raw: string }

const buildHandler = (
  visible: HTMLInputElement | HTMLTextAreaElement,
  mirror: HTMLInputElement,
  formatValue: FormatValue,
  deferDisplay: boolean
): ((event: Event) => void) => {
  const handler = (event: Event) => {
    if (!visible.isConnected || !mirror.isConnected) return

    // An IME is still composing: rewriting `.value` now would cancel the candidate text.
    // The same handler runs again on `compositionend`, once, with the committed value.
    if (event.type === 'input' && (event as InputEvent).isComposing) return

    const isVisible = event.target === visible
    const isMirror = event.target === mirror
    if (!isVisible && !isMirror) return

    const rawInput = isMirror ? mirror.value : visible.value
    const inputType = readInputType(event)
    const { formatted, raw } = formatValue(rawInput, isMirror)

    if (!formatted && !raw) {
      visible.value = ''
      if (mirror.value !== '') mirror.value = ''
      return
    }

    // Firefox Android can queue edits against the previous text. Rewriting it
    // while typing shifts those edits. Commit the display on blur instead.
    if (
      event.type !== 'blur' &&
      isVisible &&
      deferDisplay &&
      visible.ownerDocument.activeElement === visible
    ) {
      mirror.value = raw
      return
    }
    applyFormattedValue(visible, mirror, formatted, raw, inputType)
  }
  return handler
}

// Phase one mutates the DOM synchronously; phase two binds only this call's entries.
const applyFormat = async (
  state: FormControllerState,
  helpers: FormControllerHelpers,
  config: FieldFormatConfig
): Promise<void> => {
  if (!state.element || !state.api) return
  if (Array.isArray(config.field) && config.displayField) {
    console.error('[samline/forms] `displayField` can only be used when `field` is a string.')
    return
  }

  const formatType = config.type
  const formatOptions = config.options
  const fieldNames = resolveFieldNames(config)
  const bucket = getRegistry(state)

  const phase1Entries: FormatEntry[] = []

  // Phase 1: establish the visible/canonical pair synchronously.
  for (const fieldName of fieldNames) {
    const displayName = config.displayField ?? `${fieldName}_displayed`

    // Accept either a canonical visible field or a pre-authored display field.
    const canonicalFields = helpers.getFieldsByName(fieldName) as FormFieldElement[]
    const candidate = canonicalFields.find(
      (f): f is HTMLInputElement | HTMLTextAreaElement =>
        (f instanceof HTMLInputElement && f.type !== 'hidden') || f instanceof HTMLTextAreaElement
    )
    const visible = candidate ?? findVisibleField(state.element, displayName)
    if (!visible) continue

    const existing = bucket.get(fieldName)

    const mirror = findHiddenMirror(state.element, fieldName)
    const mirrorIsOwned = existing?.mirrorIsOwned ?? !mirror
    renameVisibleField(visible, displayName)
    const entry = existing ?? {
      canonicalName: fieldName,
      displayName,
      visible,
      mirror: mirror ?? ensureHiddenMirror(state.element, fieldName),
      mirrorIsOwned,
      defaultVisible: null,
      defaultRaw: null,
      handler: UNBOUND,
    }
    entry.displayName = displayName
    bucket.set(fieldName, entry)
    state.formattedFields.set(fieldName, { config, displayName, mirrorIsOwned })
    phase1Entries.push(entry)
  }

  // Phase 2: load the peer, bind listeners, and normalize initial values.
  const formatter = await loadFormatter({ phone: formatType === 'phone' })
  if (state.isDestroyed || !formatter) {
    rollbackPhase1(phase1Entries, bucket, state.formattedFields)
    return
  }

  const phone = formatType === 'phone'
  const deferDisplay = phone && /Android.*Firefox/i.test(navigator.userAgent)
  const formatValue: FormatValue = (value, canonical) => {
    // Never infer a national limit from the country of an international number.
    const limit = formatOptions?.maxDigits
    if (phone && typeof limit === 'number' && Number.isSafeInteger(limit) && limit > 0) {
      const digits = value.replace(/\D/g, '')
      if (digits.length > limit) value = digits.slice(0, limit)
    }
    const options =
      formatOptions?.interpretInputAs === undefined
        ? { ...formatOptions, interpretInputAs: canonical ? 'auto' : 'display' }
        : formatOptions
    return formatter.format(value, formatType, options)
  }

  for (const entry of phase1Entries) {
    if (entry.handler !== UNBOUND) {
      // Reformat without duplicating the existing capture listener.
      const current = entry.visible.value
      if (current !== '') {
        const { formatted, raw } = formatValue(current, false)
        applyFormattedValue(entry.visible, entry.mirror, formatted, raw)
      }
      continue
    }

    const handler = buildHandler(entry.visible, entry.mirror, formatValue, deferDisplay)
    addListener(state, state.element, 'input', handler, true)
    addListener(state, state.element, 'compositionend', handler, true)
    if (deferDisplay) addListener(state, entry.visible, 'blur', handler)
    entry.handler = handler

    const initial = entry.visible.value
    if (initial !== '') {
      // Initial values may be canonical server data; preserve explicit modes.
      const { formatted, raw } = formatValue(initial, true)
      applyFormattedValue(entry.visible, entry.mirror, formatted, raw)
    } else if (entry.mirrorIsOwned && entry.mirror.value !== '') {
      entry.mirror.value = ''
    }
    entry.defaultVisible = entry.visible.value
    entry.defaultRaw = entry.mirror.value
  }
}

export const resetFormattedFields = (state: FormControllerState): void => {
  const bucket = registry.get(state)
  if (!bucket) return
  for (const entry of bucket.values()) {
    if (entry.defaultVisible !== null) entry.visible.value = entry.defaultVisible
    if (entry.defaultRaw !== null) entry.mirror.value = entry.defaultRaw
  }
}

// Restore only entries touched by the current call when peer loading fails.
const rollbackPhase1 = (
  entries: FormatEntry[],
  bucket: Map<string, FormatEntry>,
  registry: FormControllerState['formattedFields']
): void => {
  for (const entry of entries) {
    if (entry.visible.isConnected) {
      restoreVisibleName(entry.visible, entry.canonicalName)
    }
    if (entry.mirrorIsOwned && entry.mirror.isConnected) {
      entry.mirror.remove()
    }
    bucket.delete(entry.canonicalName)
    registry.delete(entry.canonicalName)
  }
}

export const createFormat =
  (state: FormControllerState, helpers: FormControllerHelpers) =>
  (config: FieldFormatConfig): FormController => {
    if (state.isDestroyed) return state.api!
    if (!state.element) return state.api!

    void applyFormat(state, helpers, config)

    return state.api!
  }

export const createFormatAll = createFormat

export const resolveCanonicalForName = (
  state: FormControllerState,
  name: string
): string | null => {
  const bucket = registry.get(state)
  if (!bucket) return null
  for (const [canonical, entry] of bucket) {
    if (canonical === name || entry.displayName === name) return canonical
  }
  return null
}

export const resolveDisplayNameForName = (state: FormControllerState, name: string): string => {
  const bucket = registry.get(state)
  if (!bucket) return name
  for (const [canonical, entry] of bucket) {
    if (canonical === name || entry.displayName === name) return entry.displayName
  }
  return name
}

export const cleanupFormatRegistry = (state: FormControllerState): void => {
  if (!state.element) {
    registry.delete(state)
    return
  }

  const bucket = registry.get(state)
  if (!bucket) {
    state.element
      .querySelectorAll<HTMLInputElement>(`[${FORMATTER_RAW_ATTRIBUTE}]`)
      .forEach(node => node.remove())
    return
  }

  for (const [fieldName, entry] of bucket) {
    if (entry.handler !== UNBOUND) {
      entry.visible.removeEventListener('blur', entry.handler)
      state.element.removeEventListener('input', entry.handler, true)
      state.element.removeEventListener('compositionend', entry.handler, true)
    }
    if (entry.visible.isConnected) {
      restoreVisibleName(entry.visible, fieldName)
    }
    if (entry.mirrorIsOwned && entry.mirror.isConnected) {
      entry.mirror.remove()
    }
    bucket.delete(fieldName)
    state.formattedFields.delete(fieldName)
  }

  // Remove any orphaned mirrors defensively.
  state.element
    .querySelectorAll<HTMLInputElement>(`[${FORMATTER_RAW_ATTRIBUTE}]`)
    .forEach(node => node.remove())
}
