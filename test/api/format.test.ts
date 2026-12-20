import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { form } from '../../src/api/form'
import {
  __resetFormatterLoaderForTests,
  __setFormatterModuleForTests,
  __setFormatterPromiseForTests,
  type FormatterModule,
} from '../../src/core/formatter-loader'

const buildFixture = () => {
  document.body.innerHTML = `
    <form id="checkout-form">
      <input name="phone" />
      <input name="card" />
      <input name="amount" />
      <input name="notes" />
      <button type="submit">Send</button>
    </form>
  `
}

const phoneFormatter: FormatterModule = {
  format: (value, _type, _options) => {
    const digits = String(value ?? '')
      .replace(/\D/g, '')
      .slice(0, 10)
    const formatted =
      digits.length > 6
        ? `${digits.slice(0, 2)} ${digits.slice(2, 6)} ${digits.slice(6)}`
        : digits.length > 2
          ? `${digits.slice(0, 2)} ${digits.slice(2)}`
          : digits
    return { formatted, raw: digits, type: 'phone' }
  },
}

const numeralFormatter: FormatterModule = {
  format: (value, _type, _options) => {
    const digits = String(value ?? '').replace(/[^\d.]/g, '')
    const formatted = digits
      ? Number(digits).toLocaleString('en-US', {
          minimumFractionDigits: 0,
          maximumFractionDigits: 2,
        })
      : ''
    return { formatted, raw: digits, type: 'numeral' }
  },
}

// Deterministic DD/MM/YYYY fixture for caret tests.
const dateFormatter: FormatterModule = {
  format: (value, _type, _options) => {
    const digits = String(value ?? '')
      .replace(/\D/g, '')
      .slice(0, 8)
    let formatted = digits
    if (digits.length > 4) {
      formatted = `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`
    } else if (digits.length > 2) {
      formatted = `${digits.slice(0, 2)}/${digits.slice(2)}`
    }
    return { formatted, raw: digits, type: 'date' }
  },
}

const flush = () => new Promise<void>(resolve => setTimeout(resolve, 0))

describe('format() integration', () => {
  let errorSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    buildFixture()
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    __resetFormatterLoaderForTests()
  })

  afterEach(() => {
    errorSpy.mockRestore()
    __resetFormatterLoaderForTests()
  })

  it('renames the visible to <field>_displayed and creates a hidden <field> raw mirror', async () => {
    __setFormatterModuleForTests(phoneFormatter)
    const api = form('checkout-form')
    api.format({ type: 'phone', field: 'phone' })

    const formElement = document.getElementById('checkout-form') as HTMLFormElement
    const visible = formElement.querySelector<HTMLInputElement>('input[name="phone_displayed"]')
    const mirror = formElement.querySelector<HTMLInputElement>('input[type="hidden"][name="phone"]')

    expect(visible).not.toBeNull()
    expect(mirror).not.toBeNull()
    expect(mirror?.getAttribute('data-formatter-raw-for')).toBe('phone')
  })

  it.each([10, undefined, 0, -1, 1.5])(
    'limits national digits only for a valid phone maxDigits (%s)',
    async maxDigits => {
      __setFormatterModuleForTests({
        format(value) {
          const raw = String(value).replace(/\D/g, '')
          return { formatted: raw.length === 10 ? '55-1234-5678' : raw, raw, type: 'phone' }
        },
      })
      const api = form('checkout-form')
      const input = api.getField('phone') as HTMLInputElement
      input.value = '551234567890123'
      api.format({ type: 'phone', field: 'phone', options: { country: 'MX', maxDigits } })
      await flush()
      const expected = maxDigits === 10 ? '5512345678' : '551234567890123'
      expect(api.getValue('phone')).toBe(expected)
      for (const inputType of ['insertFromPaste', 'insertReplacementText', 'insertText']) {
        input.value = '55-1234-567890123'
        input.dispatchEvent(new InputEvent('input', { inputType, bubbles: true }))
        expect(input.value).toBe(maxDigits === 10 ? '55-1234-5678' : expected)
        expect(api.getValue('phone')).toBe(expected)
      }
    }
  )

  it('writes the raw value to the hidden mirror and the formatted value to the visible on input', async () => {
    __setFormatterModuleForTests(phoneFormatter)
    const api = form('checkout-form')
    api.format({ type: 'phone', field: 'phone' })

    const visible = api.getField('phone_displayed') as HTMLInputElement
    visible.value = '5512345678'
    visible.dispatchEvent(new Event('input', { bubbles: true }))
    await flush()

    expect(visible.value).toBe('55 1234 5678')
    expect(api.getValue('phone') as string).toBe('5512345678')
    expect(api.getValue('phone_displayed') as string).toBe('55 1234 5678')
  })

  it('restores matching visible and canonical defaults on reset', async () => {
    __setFormatterModuleForTests(phoneFormatter)
    const source = document.querySelector<HTMLInputElement>('input[name="phone"]')!
    source.defaultValue = '5512345678'
    source.value = source.defaultValue
    const api = form('checkout-form')
    api.format({ type: 'phone', field: 'phone' })
    await flush()

    api.setValue('phone_displayed', '9999999999')
    api.reset()

    expect(api.getValue('phone_displayed')).toBe('55 1234 5678')
    expect(api.getValue('phone')).toBe('5512345678')
    expect(api.getData().data.phone).toBe('5512345678')
  })

  it('does not bind formatter listeners after destroy during loading', async () => {
    let resolveFormatter!: (formatter: FormatterModule) => void
    __setFormatterPromiseForTests(
      new Promise(resolve => {
        resolveFormatter = resolve
      })
    )
    const api = form('checkout-form')
    api.format({ type: 'phone', field: 'phone' })
    api.destroy()

    resolveFormatter(phoneFormatter)
    await flush()

    const formElement = document.getElementById('checkout-form')!
    expect(formElement.querySelector('input[name="phone"]')).not.toBeNull()
    expect(formElement.querySelector('[data-formatter-raw-for="phone"]')).toBeNull()
  })

  it('reuses a pre-authored hidden mirror and never duplicates it on re-bind', async () => {
    __setFormatterModuleForTests(phoneFormatter)

    const formElement = document.getElementById('checkout-form') as HTMLFormElement
    const preset = document.createElement('input')
    preset.type = 'hidden'
    preset.name = 'phone'
    preset.setAttribute('data-formatter-raw-for', 'phone')
    preset.value = 'preloaded'
    formElement.appendChild(preset)

    const api = form('checkout-form')
    api.format({ type: 'phone', field: 'phone' })

    const mirrors = formElement.querySelectorAll<HTMLInputElement>(
      'input[type="hidden"][name="phone"]'
    )
    expect(mirrors.length).toBe(1)
    expect(mirrors[0]).toBe(preset)
    // The preset value is preserved across re-binding.
    expect(preset.value).toBe('preloaded')
  })

  it('respects a pre-authored visible with the displayField name (no rename)', async () => {
    __setFormatterModuleForTests(phoneFormatter)
    const formElement = document.getElementById('checkout-form') as HTMLFormElement
    // Replace the canonical input with one already named with the
    // display suffix, so format() should pick it up as-is and
    // just create the hidden.
    const authored = document.createElement('input')
    authored.name = 'phone_displayed'
    formElement.replaceChild(authored, formElement.querySelector('input[name="phone"]')!)

    const api = form('checkout-form')
    api.format({ type: 'phone', field: 'phone' })

    expect(formElement.querySelectorAll('input[name="phone_displayed"]').length).toBe(1)
    expect(formElement.querySelectorAll('input[type="hidden"][name="phone"]').length).toBe(1)
  })

  it('formatAll applies the same configuration to several fields, each with its own pair', async () => {
    __setFormatterModuleForTests(numeralFormatter)
    const api = form('checkout-form')
    api.formatAll({ type: 'numeral', field: ['card', 'amount'] })

    const cardVisible = api.getField('card_displayed') as HTMLInputElement
    const amountVisible = api.getField('amount_displayed') as HTMLInputElement
    cardVisible.value = '1234'
    amountVisible.value = '56789'
    cardVisible.dispatchEvent(new Event('input', { bubbles: true }))
    amountVisible.dispatchEvent(new Event('input', { bubbles: true }))
    await flush()

    expect(cardVisible.value).toBe('1,234')
    expect(amountVisible.value).toBe('56,789')
    expect(api.getValue('card')).toBe('1234')
    expect(api.getValue('amount')).toBe('56789')
    expect(api.getValue('card_displayed')).toBe('1,234')
    expect(api.getValue('amount_displayed')).toBe('56,789')
  })

  it('rejects one displayField shared by multiple fields', async () => {
    __setFormatterModuleForTests(numeralFormatter)
    const api = form('checkout-form')

    api.formatAll({
      type: 'numeral',
      field: ['card', 'amount'],
      displayField: 'shared',
    })
    await flush()

    expect(errorSpy).toHaveBeenCalledWith(
      '[samline/forms] `displayField` can only be used when `field` is a string.'
    )
    expect(api.getField('card')).toBeInstanceOf(HTMLInputElement)
    expect(api.getField('shared')).toBeNull()
  })

  it('fires watchers on both the canonical and the display name on the same keystroke', async () => {
    __setFormatterModuleForTests(phoneFormatter)
    const api = form('checkout-form')
    api.format({ type: 'phone', field: 'phone' })
    await flush()

    const rawSeen: unknown[] = []
    const displayedSeen: unknown[] = []
    api.watch('phone', value => rawSeen.push(value))
    api.watch('phone_displayed', value => displayedSeen.push(value))

    const visible = api.getField('phone_displayed') as HTMLInputElement
    visible.value = '5512345678'
    visible.dispatchEvent(new Event('input', { bubbles: true }))
    await flush()

    expect(rawSeen[rawSeen.length - 1]).toBe('5512345678')
    expect(displayedSeen[displayedSeen.length - 1]).toBe('55 1234 5678')
  })

  it('reformats the visible when setValue writes the canonical name', async () => {
    __setFormatterModuleForTests(phoneFormatter)
    const api = form('checkout-form')
    api.format({ type: 'phone', field: 'phone' })
    await flush()

    api.setValue('phone', '5512345678')

    expect(api.getValue('phone')).toBe('5512345678')
    expect(api.getValue('phone_displayed')).toBe('55 1234 5678')
  })

  it('reformats the mirror when setValue writes the display name', async () => {
    __setFormatterModuleForTests(phoneFormatter)
    const api = form('checkout-form')
    api.format({ type: 'phone', field: 'phone' })
    await flush()

    api.setValue('phone_displayed', '5512345678')

    expect(api.getValue('phone')).toBe('5512345678')
    expect(api.getValue('phone_displayed')).toBe('55 1234 5678')
  })

  it('exposes both fields in getData()', async () => {
    __setFormatterModuleForTests(phoneFormatter)
    const api = form('checkout-form')
    api.format({ type: 'phone', field: 'phone' })

    const visible = api.getField('phone_displayed') as HTMLInputElement
    visible.value = '5512345678'
    visible.dispatchEvent(new Event('input', { bubbles: true }))
    await flush()

    const { data, formData } = api.getData()
    expect(data.phone).toBe('5512345678')
    expect(data.phone_displayed).toBe('55 1234 5678')
    expect(formData.get('phone')).toBe('5512345678')
    expect(formData.get('phone_displayed')).toBe('55 1234 5678')
  })

  it('keeps rapid Android input in order across animation frames', async () => {
    __setFormatterModuleForTests(phoneFormatter)
    const api = form('checkout-form')
    api.format({ type: 'phone', field: 'phone' })
    await flush()

    const visible = api.getField('phone_displayed') as HTMLInputElement
    visible.focus()
    const android = vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Android')
    const frames: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) =>
      frames.push(callback)
    )
    try {
      // The first separator appears on digit three. Digit four arrives before paint.
      for (const digit of '2025550123') {
        visible.setRangeText(digit, visible.selectionStart!, visible.selectionEnd!, 'end')
        visible.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }))
        if (visible.value.length === 5) frames.splice(0).forEach(callback => callback(16))
      }
      frames.forEach(callback => callback(32))
      expect(visible.value).toBe('20 2555 0123')
      expect(visible.selectionStart).toBe(visible.value.length)
      expect(api.getData().formData.get('phone')).toBe('2025550123')
    } finally {
      vi.unstubAllGlobals()
      android.mockRestore()
    }
  })

  it('keeps each queued Firefox Android phone digit in order through blur', async () => {
    __setFormatterModuleForTests(phoneFormatter)
    const api = form('checkout-form')
    const agent = vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Android Firefox')
    try {
      api.format({ type: 'phone', field: 'phone' })
      await flush()
      const field = api.getField('phone_displayed') as HTMLInputElement
      field.focus()
      let digits = ''
      for (const digit of '2025550123') {
        digits += digit
        field.setRangeText(digit, field.selectionStart!, field.selectionEnd!, 'end')
        field.dispatchEvent(
          new InputEvent('input', { bubbles: true, data: digit, inputType: 'insertText' })
        )
        expect(field.value).toBe(digits)
        expect(field.selectionStart).toBe(digits.length)
        expect(api.getValue('phone')).toBe(digits)
      }
      field.blur()
      expect(field.value).toBe('20 2555 0123')
      expect(api.getValue('phone')).toBe(digits)
    } finally {
      agent.mockRestore()
    }
  })

  it('keeps Android Firefox phone edits intact until blur and updates the mirror immediately', async () => {
    __setFormatterModuleForTests(phoneFormatter)
    const api = form('checkout-form')
    const agent = vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Android Firefox')
    try {
      api.format({ type: 'phone', field: 'phone' })
      await flush()
      const visible = api.getField('phone_displayed') as HTMLInputElement
      visible.focus()
      visible.value = '2025550123'
      visible.setSelectionRange(4, 4)
      visible.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true }))
      expect(api.getValue('phone')).toBe('')
      visible.dispatchEvent(new Event('compositionend', { bubbles: true }))
      expect(visible.value).toBe('2025550123')
      expect(visible.selectionStart).toBe(4)
      expect(api.getData().formData.get('phone')).toBe('2025550123')
      visible.blur()
      expect(visible.value).toBe('20 2555 0123')
      visible.focus()
      visible.value = '202555'
      api.destroy()
      visible.blur()
      expect(visible.value).toBe('202555')
    } finally {
      agent.mockRestore()
    }
  })

  it('preserves the caret position when typing at the end', async () => {
    __setFormatterModuleForTests(phoneFormatter)
    const api = form('checkout-form')
    api.format({ type: 'phone', field: 'phone' })

    const visible = api.getField('phone_displayed') as HTMLInputElement
    visible.value = '5512345678'
    visible.focus()
    visible.setSelectionRange(visible.value.length, visible.value.length)
    visible.dispatchEvent(new Event('input', { bubbles: true }))
    await flush()

    expect(visible.value).toBe('55 1234 5678')
    expect(visible.selectionStart).toBe(visible.value.length)
    expect(visible.selectionEnd).toBe(visible.value.length)
  })

  it('preserves the caret position when typing at the start of a formatted value', async () => {
    __setFormatterModuleForTests(phoneFormatter)
    const api = form('checkout-form')
    api.format({ type: 'phone', field: 'phone' })

    const visible = api.getField('phone_displayed') as HTMLInputElement
    visible.value = '5512345678'
    visible.dispatchEvent(new Event('input', { bubbles: true }))
    await flush()
    expect(visible.value).toBe('55 1234 5678')

    // Simulate the post-keystroke state: the user typed a '5' while
    // the caret was at index 0, so the input value is '5' + previous
    // content and the caret sits right after the inserted character
    // (at index 1). jsdom does not move the caret automatically when
    // we mutate `.value`, so we set it explicitly to mirror what the
    // browser would have produced.
    visible.value = '5' + visible.value
    visible.focus()
    visible.setSelectionRange(1, 1)
    visible.dispatchEvent(new Event('input', { bubbles: true }))
    await flush()

    expect(visible.value).toBe('55 5123 4567')
    expect(visible.selectionStart).toBe(1)
  })

  it('does not rewrite the value while an IME composes and formats once on compositionend', async () => {
    const format = vi.fn(phoneFormatter.format)
    __setFormatterModuleForTests({ format })
    const api = form('checkout-form')
    api.format({ type: 'phone', field: 'phone' })
    await flush()
    format.mockClear()

    const visible = api.getField('phone_displayed') as HTMLInputElement
    visible.value = '5512'
    visible.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true }))

    expect(format).not.toHaveBeenCalled()
    expect(visible.value).toBe('5512')
    expect(api.getValue('phone') as string).toBe('')

    visible.value = '5512345678'
    visible.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '5678' }))

    expect(format).toHaveBeenCalledOnce()
    expect(visible.value).toBe('55 1234 5678')
    expect(api.getValue('phone') as string).toBe('5512345678')
  })

  it('re-syncs controller state once after compositionend', async () => {
    __setFormatterModuleForTests(phoneFormatter)
    document.body.innerHTML = `
      <form id="checkout-form">
        <input name="phone" required />
      </form>
    `
    const api = form('checkout-form', { autoValidate: true })
    api.format({ type: 'phone', field: 'phone' })
    await flush()
    const visible = api.getField('phone_displayed') as HTMLInputElement
    const listener = vi.fn()
    api.subscribe(listener)
    listener.mockClear()

    visible.value = '5512'
    visible.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true }))

    // Mid-composition: nothing is validated or announced against the stale mirror.
    expect(listener).not.toHaveBeenCalled()
    expect(visible.getAttribute('aria-invalid')).not.toBe('true')

    visible.value = '5512345678'
    visible.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '5678' }))

    expect(listener).toHaveBeenCalledOnce()
    expect(visible.value).toBe('55 1234 5678')
    expect(visible.hasAttribute('css-filled')).toBe(true)
    expect(api.getState().errors.phone).toBeUndefined()
    expect(api.getValue('phone') as string).toBe('5512345678')
  })

  it('removes the compositionend listener on destroy()', async () => {
    const format = vi.fn(phoneFormatter.format)
    __setFormatterModuleForTests({ format })
    const api = form('checkout-form')
    api.format({ type: 'phone', field: 'phone' })
    await flush()
    const formElement = document.getElementById('checkout-form') as HTMLFormElement
    const visible = api.getField('phone_displayed') as HTMLInputElement
    api.destroy()
    format.mockClear()

    visible.value = '5512345678'
    formElement.dispatchEvent(new CompositionEvent('compositionend'))
    visible.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))

    expect(format).not.toHaveBeenCalled()
  })

  it('cleans up owned mirrors, restores the visible name, and detaches listeners on destroy()', async () => {
    __setFormatterModuleForTests(phoneFormatter)
    const api = form('checkout-form')
    api.format({ type: 'phone', field: 'phone' })
    await flush()

    const formElement = document.getElementById('checkout-form') as HTMLFormElement
    expect(formElement.querySelector('input[data-formatter-raw-for="phone"]')).not.toBeNull()
    expect(formElement.querySelector('input[name="phone_displayed"]')).not.toBeNull()

    api.destroy()

    expect(formElement.querySelector('input[data-formatter-raw-for="phone"]')).toBeNull()
    // The visible's name is restored so the form goes back to the
    // developer's authored state.
    expect(formElement.querySelector('input[name="phone"]')).not.toBeNull()
    expect(formElement.querySelector('input[name="phone_displayed"]')).toBeNull()
  })

  it('preserves the authored reset default after destroy()', async () => {
    __setFormatterModuleForTests(phoneFormatter)
    const formElement = document.getElementById('checkout-form') as HTMLFormElement
    const source = formElement.querySelector<HTMLInputElement>('input[name="phone"]')!
    source.defaultValue = '5512345678'
    source.value = source.defaultValue
    const api = form('checkout-form')
    api.format({ type: 'phone', field: 'phone' })
    await flush()

    api.destroy()
    const restored = formElement.querySelector<HTMLInputElement>('input[name="phone"]')!
    restored.value = 'changed'
    formElement.reset()

    expect(restored.value).toBe('5512345678')
  })

  it('keeps pre-existing raw mirrors untouched on destroy()', async () => {
    __setFormatterModuleForTests(phoneFormatter)
    const formElement = document.getElementById('checkout-form') as HTMLFormElement
    const preset = document.createElement('input')
    preset.type = 'hidden'
    preset.name = 'phone'
    preset.value = 'preloaded'
    formElement.appendChild(preset)

    const api = form('checkout-form')
    api.format({ type: 'phone', field: 'phone' })
    await flush()
    api.destroy()

    // The preset has no `data-formatter-raw-for` attribute, so the
    // controller does not own it and leaves it alone on destroy().
    expect(formElement.querySelector('input[type="hidden"][name="phone"]')).toBe(preset)
    expect(preset.value).toBe('preloaded')
  })

  it('falls back to console.error + no-op when the peer is missing', async () => {
    __setFormatterModuleForTests(null)
    const api = form('checkout-form')
    const returned = api.format({ type: 'phone', field: 'phone' })
    await flush()

    expect(returned).toBe(api)
    expect(errorSpy).toHaveBeenCalledTimes(1)
    expect(errorSpy.mock.calls[0]?.[0]).toContain('@samline/formatter')

    const formElement = document.getElementById('checkout-form') as HTMLFormElement
    // The visible was NOT renamed because the formatter is missing —
    // the no-op path leaves the DOM exactly as the developer
    // authored it.
    expect(formElement.querySelector('input[name="phone"]')).not.toBeNull()
    expect(formElement.querySelector('input[name="phone_displayed"]')).toBeNull()
    expect(
      formElement.querySelector('input[type="hidden"][data-formatter-raw-for="phone"]')
    ).toBeNull()
  })

  it('logs the missing-peer warning only once across multiple calls', async () => {
    __setFormatterModuleForTests(null)
    const api = form('checkout-form')
    api.format({ type: 'phone', field: 'phone' })
    api.formatAll({ type: 'numeral', field: ['card', 'amount'] })
    api.format({ type: 'phone', field: 'phone' })
    await flush()

    expect(errorSpy).toHaveBeenCalledTimes(1)
  })

  it('applies declarative formats from FormControllerOptions on mount', async () => {
    __setFormatterModuleForTests(phoneFormatter)
    const api = form('checkout-form', {
      formats: {
        phone: { type: 'phone', field: 'phone' },
      },
    })

    const visible = api.getField('phone_displayed') as HTMLInputElement
    visible.value = '5512345678'
    visible.dispatchEvent(new Event('input', { bubbles: true }))
    await flush()

    expect(visible.value).toBe('55 1234 5678')
    expect(api.getValue('phone')).toBe('5512345678')
  })

  it('honours a custom displayField name', async () => {
    __setFormatterModuleForTests(phoneFormatter)
    const api = form('checkout-form')
    api.format({ type: 'phone', field: 'phone', displayField: 'phoneVisible' })

    const visible = api.getField('phoneVisible') as HTMLInputElement
    visible.value = '5512345678'
    visible.dispatchEvent(new Event('input', { bubbles: true }))
    await flush()

    expect(visible.value).toBe('55 1234 5678')
    expect(api.getValue('phone')).toBe('5512345678')
    // The default display suffix was not used.
    expect(api.getField('phone_displayed')).toBeNull()
  })

  // === postDelimiterBackspace contract ===
  // jsdom does not run a real keyboard stack, so each deletion test sets
  // the visible value + caret to the post-deletion state and then
  // dispatches an `InputEvent` with the appropriate `inputType`. The
  // controller reads `event.inputType` (the same field the browser
  // exposes on real InputEvent instances) and walks the caret backwards
  // past any leading delimiter so it never ends up "jumping" past one.

  const dispatchDeletion = (
    field: HTMLInputElement,
    inputType: 'deleteContentBackward' | 'deleteContentForward' | 'deleteWordBackward'
  ) => {
    field.dispatchEvent(new InputEvent('input', { bubbles: true, inputType }))
  }

  it('pulls the caret back past a delimiter after deleteContentBackward removes the digit immediately after it', async () => {
    __setFormatterModuleForTests(phoneFormatter)
    const api = form('checkout-form')
    api.format({ type: 'phone', field: 'phone' })

    const visible = api.getField('phone_displayed') as HTMLInputElement
    visible.value = '5512345678'
    visible.dispatchEvent(new Event('input', { bubbles: true }))
    await flush()
    expect(visible.value).toBe('55 1234 5678')

    // Simulate the browser's natural backspace at position 9 (between
    // `5` and `6`). The digit `5` at position 8 is removed; the caret
    // lands at position 8 (between the second ` ` and `6`).
    visible.value = '55 1234 678'
    visible.focus()
    visible.setSelectionRange(8, 8)
    dispatchDeletion(visible, 'deleteContentBackward')
    await flush()

    // Formatter is idempotent on already-formatted input — the visible
    // value stays `55 1234 678`. The postDelimiterBackspace scan pulls
    // the caret from 8 (with ` ` on its left) back to 7 (between `4`
    // and ` `), so the next backspace deletes a digit, not a delimiter.
    expect(visible.value).toBe('55 1234 678')
    expect(visible.selectionStart).toBe(7)
  })

  it('re-anchors the caret after deleteContentBackward removes a delimiter itself', async () => {
    __setFormatterModuleForTests(phoneFormatter)
    const api = form('checkout-form')
    api.format({ type: 'phone', field: 'phone' })

    const visible = api.getField('phone_displayed') as HTMLInputElement
    visible.value = '5512345678'
    visible.dispatchEvent(new Event('input', { bubbles: true }))
    await flush()

    // Simulate the browser's natural backspace at position 8 (between
    // the second ` ` and `5`): the ` ` at position 7 is removed; the
    // caret lands at 7.
    visible.value = '55 12345678'
    visible.focus()
    visible.setSelectionRange(7, 7)
    dispatchDeletion(visible, 'deleteContentBackward')
    await flush()

    // Formatter re-inserts the delimiter (` `) at position 7. Caret
    // stays at 7 — between `4` and the re-inserted ` ` — so the next
    // backspace deletes `4`, not the delimiter.
    expect(visible.value).toBe('55 1234 5678')
    expect(visible.selectionStart).toBe(7)
  })

  it('re-anchors the caret after deleteWordBackward in the middle of a formatted value', async () => {
    __setFormatterModuleForTests(phoneFormatter)
    const api = form('checkout-form')
    api.format({ type: 'phone', field: 'phone' })

    const visible = api.getField('phone_displayed') as HTMLInputElement
    visible.value = '5512345678'
    visible.dispatchEvent(new Event('input', { bubbles: true }))
    await flush()

    // Simulate Cmd+Backspace at position 10 (between `6` and `7`). In
    // real browsers `deleteWordBackward` deletes the trailing word plus
    // its leading delimiter; we simulate the resulting state directly:
    // value `55 123458` (9 chars), caret at 7 (between `4` and `5`).
    visible.value = '55 123458'
    visible.focus()
    visible.setSelectionRange(7, 7)
    dispatchDeletion(visible, 'deleteWordBackward')
    await flush()

    // Formatter re-formats `55 123458` → `55 1234 58` (10 chars),
    // re-inserting the delimiter at position 7. Caret stays at 7
    // (between `4` and the re-inserted ` `) — the postDelimiterBackspace
    // scan would have pulled it back to 6 if the formatter had landed
    // one position earlier, but the cleave-style count matches the new
    // value's digit layout, so the scan correctly leaves the caret
    // anchored just before the re-inserted delimiter.
    expect(visible.value).toBe('55 1234 58')
    expect(visible.selectionStart).toBe(7)
  })

  it('pulls the caret back past the first slash when the cursor is parked after it in a DD/MM/YYYY date field', async () => {
    __setFormatterModuleForTests(dateFormatter)
    const api = form('checkout-form')
    api.format({ type: 'date', field: 'phone' })

    const visible = api.getField('phone_displayed') as HTMLInputElement
    visible.value = '12345678'
    visible.dispatchEvent(new Event('input', { bubbles: true }))
    await flush()
    expect(visible.value).toBe('12/34/5678')

    // Cursor parked right after the first `/` (position 3). Backspace
    // removes the `/`; the browser leaves the caret at position 2
    // (between `2` and the deleted position).
    visible.value = '1234/5678'
    visible.focus()
    visible.setSelectionRange(2, 2)
    dispatchDeletion(visible, 'deleteContentBackward')
    await flush()

    // Formatter re-formats to `12/34/5678`, re-inserting the `/`. Caret
    // stays at 2 — between `2` and the re-inserted `/` — so the next
    // backspace deletes `2`, not the slash.
    expect(visible.value).toBe('12/34/5678')
    expect(visible.selectionStart).toBe(2)
  })

  // === multiple sequential format() calls (regression) ===
  // Bug: when the form script calls `format(phone)`, `format(date)`,
  // `format(general)` in the same tick, the first phase 2 to resume
  // from `await loadFormatter()` used to iterate the whole bucket
  // and bind every entry with the first call's config. The other
  // calls then short-circuited on the "already bound" check,
  // leaving subsequent fields wired to the wrong formatter. The
  // easytrip registration form hit this and reported "phone works,
  // birth_date and tag_number don't" — the formatter was running
  // for all three, but birth_date and tag_number were being fed
  // through the phone formatter. The fix is to scope phase 2 to
  // the entries the current `applyFormat` call touched.

  it('binds each field to its own formatter when multiple format() calls run in the same tick', async () => {
    document.body.innerHTML = `
      <form id="multi-format-form">
        <input name="phone" type="tel" />
        <input name="birth_date" type="text" />
        <input name="tag_number" type="text" />
      </form>
    `

    // Each formatter stamps its type into the raw value so we can
    // tell which one ran. A real formatter would format the
    // visible; the wire-up test only cares that the right
    // formatter is invoked for the right field.
    const stamp = (type: string): FormatterModule => ({
      format: value => {
        const v = String(value ?? '').replace(/\s/g, '')
        return { formatted: `[${type}]${v}`, raw: `${type}:${v}`, type }
      },
    })
    const router: FormatterModule = {
      format: (value, type, options) => {
        if (type === 'phone') return stamp('phone').format(value, type, options)
        if (type === 'date') return stamp('date').format(value, type, options)
        if (type === 'general') return stamp('general').format(value, type, options)
        return { formatted: String(value), raw: String(value), type: String(type) }
      },
    }
    __setFormatterModuleForTests(router)

    const api = form('multi-format-form')

    // Three sequential format() calls in the same tick, mimicking
    // the easytrip registration form.
    api.format({ type: 'phone', field: 'phone', options: { country: 'MX' } })
    api.format({ type: 'date', field: 'birth_date', options: { datePattern: ['d', 'm', 'Y'] } })
    api.format({
      type: 'general',
      field: 'tag_number',
      options: { blocks: [8, 1], prefix: 'EASY' },
    })
    await flush()

    const formElement = document.getElementById('multi-format-form') as HTMLFormElement

    // Type into each field and verify the right formatter ran.
    const phoneVisible = formElement.querySelector<HTMLInputElement>(
      'input[name="phone_displayed"]'
    )!
    phoneVisible.value = '5512345678'
    phoneVisible.dispatchEvent(new Event('input', { bubbles: true }))
    await flush()
    expect(formElement.querySelector<HTMLInputElement>('input[name="phone"]')?.value).toBe(
      'phone:5512345678'
    )

    const bdVisible = formElement.querySelector<HTMLInputElement>(
      'input[name="birth_date_displayed"]'
    )!
    bdVisible.value = '25122026'
    bdVisible.dispatchEvent(new Event('input', { bubbles: true }))
    await flush()
    expect(formElement.querySelector<HTMLInputElement>('input[name="birth_date"]')?.value).toBe(
      'date:25122026'
    )

    const tagVisible = formElement.querySelector<HTMLInputElement>(
      'input[name="tag_number_displayed"]'
    )!
    tagVisible.value = '12345678'
    tagVisible.dispatchEvent(new Event('input', { bubbles: true }))
    await flush()
    expect(formElement.querySelector<HTMLInputElement>('input[name="tag_number"]')?.value).toBe(
      'general:12345678'
    )
  })

  // === visual attributes land on the visible, not the hidden ===
  // Bug: in 2.3.0, `handleDelegatedEvent` resolved the event target
  // to the canonical name and called `syncVisualState([canonical])`.
  // For a formatted field, the canonical is the hidden raw mirror
  // — which lives outside the project label wrapper. The project
  // CSS animates the label via `:has([css-filled])` on the label
  // parent, which only matches the visible (a child of the label).
  // Setting `css-filled` on the hidden left the label invisible.
  // The fix: `syncVisualState` targets the display name (the
  // visible's name) for formatted fields, so the visual attribute
  // lands on the right element.

  it('sets css-filled on the visible, not the hidden, so label CSS matches', async () => {
    __setFormatterModuleForTests(phoneFormatter)
    const api = form('checkout-form')
    api.format({ type: 'phone', field: 'phone' })
    await flush()

    const formElement = document.getElementById('checkout-form') as HTMLFormElement
    const visible = formElement.querySelector<HTMLInputElement>('input[name="phone_displayed"]')!
    const hidden = formElement.querySelector<HTMLInputElement>(
      'input[type="hidden"][name="phone"]'
    )!

    visible.value = '5512345678'
    visible.dispatchEvent(new Event('input', { bubbles: true }))
    await flush()

    expect(visible.hasAttribute('css-filled')).toBe(true)
    // The hidden is data-only; it should not carry visual
    // attributes the project's label CSS targets.
    expect(hidden.hasAttribute('css-filled')).toBe(false)
  })

  it('sets css-filled on the visible when setValue writes the canonical', async () => {
    __setFormatterModuleForTests(phoneFormatter)
    const api = form('checkout-form')
    api.format({ type: 'phone', field: 'phone' })
    await flush()

    const formElement = document.getElementById('checkout-form') as HTMLFormElement
    const visible = formElement.querySelector<HTMLInputElement>('input[name="phone_displayed"]')!
    const hidden = formElement.querySelector<HTMLInputElement>(
      'input[type="hidden"][name="phone"]'
    )!

    api.setValue('phone', '5512345678')

    expect(visible.hasAttribute('css-filled')).toBe(true)
    expect(hidden.hasAttribute('css-filled')).toBe(false)
  })

  it('keeps css-filled on the visible for non-formatted fields (regression guard)', async () => {
    // No format() call — the field has no mirror.
    const api = form('checkout-form', {
      autoValidate: true,
    })

    const formElement = document.getElementById('checkout-form') as HTMLFormElement
    const card = formElement.querySelector<HTMLInputElement>('input[name="card"]')!

    card.value = '4111111111111111'
    card.dispatchEvent(new Event('input', { bubbles: true }))
    await flush()

    expect(card.hasAttribute('css-filled')).toBe(true)
  })

  // === css-error lands on the visible, not the hidden ===
  // Bug reported in 2.3.0 / 2.3.2: `validate()`, `revalidate()`
  // and `setErrors()` all reach `syncVisualState` with the
  // **canonical** name as the key. For a formatted field, the
  // canonical is the hidden raw mirror — which lives at the end
  // of the form, outside the project label wrapper. The
  // project CSS animates the label via `:has([css-error])` on a
  // parent label, so setting the attribute on the hidden left
  // the label invisible. `css-filled` was already covered by
  // the user-typing path (`handleDelegatedEvent`) — the bug was
  // limited to the validate/setErrors/revalidate paths.
  //
  // The fix: `syncVisualState` resolves each input name to its
  // display name for the field lookup, and to its canonical
  // name for the error lookup. Both lookups happen on every
  // call so the fix is independent of the caller.

  it('validate() lands css-error on the visible, not the hidden', async () => {
    __setFormatterModuleForTests(phoneFormatter)
    const api = form('checkout-form', {
      autoValidate: true,
      validators: { phone: { pattern: /^\d{10}$/ } },
    })
    api.format({ type: 'phone', field: 'phone' })
    await flush()

    const formElement = document.getElementById('checkout-form') as HTMLFormElement
    const visible = formElement.querySelector<HTMLInputElement>('input[name="phone_displayed"]')!
    const hidden = formElement.querySelector<HTMLInputElement>(
      'input[type="hidden"][name="phone"]'
    )!

    api.setValue('phone', '123')
    api.validate()

    expect(api.getState().errors.phone).toBeDefined()
    expect(visible.hasAttribute('css-error')).toBe(true)
    expect(hidden.hasAttribute('css-error')).toBe(false)
  })

  it('validate(["phone"]) lands css-error on the visible, not the hidden', async () => {
    __setFormatterModuleForTests(phoneFormatter)
    const api = form('checkout-form', {
      autoValidate: true,
      validators: { phone: { pattern: /^\d{10}$/ } },
    })
    api.format({ type: 'phone', field: 'phone' })
    await flush()

    const formElement = document.getElementById('checkout-form') as HTMLFormElement
    const visible = formElement.querySelector<HTMLInputElement>('input[name="phone_displayed"]')!
    const hidden = formElement.querySelector<HTMLInputElement>(
      'input[type="hidden"][name="phone"]'
    )!

    api.setValue('phone', '123')
    api.validate(['phone'])

    expect(visible.hasAttribute('css-error')).toBe(true)
    expect(hidden.hasAttribute('css-error')).toBe(false)
  })

  it('revalidate() lands css-error on the visible, not the hidden', async () => {
    __setFormatterModuleForTests(phoneFormatter)
    const api = form('checkout-form', {
      autoValidate: true,
      validators: { phone: { pattern: /^\d{10}$/ } },
    })
    api.format({ type: 'phone', field: 'phone' })
    await flush()

    const formElement = document.getElementById('checkout-form') as HTMLFormElement
    const visible = formElement.querySelector<HTMLInputElement>('input[name="phone_displayed"]')!
    const hidden = formElement.querySelector<HTMLInputElement>(
      'input[type="hidden"][name="phone"]'
    )!

    api.setValue('phone', '123')
    api.revalidate()

    expect(visible.hasAttribute('css-error')).toBe(true)
    expect(hidden.hasAttribute('css-error')).toBe(false)
  })

  it('setErrors(["phone"]) (array form) lands css-error on the visible, not the hidden', async () => {
    __setFormatterModuleForTests(phoneFormatter)
    const api = form('checkout-form', { autoValidate: false })
    api.format({ type: 'phone', field: 'phone' })
    await flush()

    const formElement = document.getElementById('checkout-form') as HTMLFormElement
    const visible = formElement.querySelector<HTMLInputElement>('input[name="phone_displayed"]')!
    const hidden = formElement.querySelector<HTMLInputElement>(
      'input[type="hidden"][name="phone"]'
    )!

    api.setErrors(['phone'])

    expect(visible.hasAttribute('css-error')).toBe(true)
    expect(hidden.hasAttribute('css-error')).toBe(false)
  })

  it('setErrors({ phone: [...] }) (map form) lands css-error on the visible, not the hidden', async () => {
    __setFormatterModuleForTests(phoneFormatter)
    const api = form('checkout-form', { autoValidate: false })
    api.format({ type: 'phone', field: 'phone' })
    await flush()

    const formElement = document.getElementById('checkout-form') as HTMLFormElement
    const visible = formElement.querySelector<HTMLInputElement>('input[name="phone_displayed"]')!
    const hidden = formElement.querySelector<HTMLInputElement>(
      'input[type="hidden"][name="phone"]'
    )!

    api.setErrors({ phone: ['Phone is required.'] })

    expect(visible.hasAttribute('css-error')).toBe(true)
    expect(hidden.hasAttribute('css-error')).toBe(false)
  })

  it('clearErrors(["phone"]) clears css-error from the visible, not the hidden', async () => {
    __setFormatterModuleForTests(phoneFormatter)
    const api = form('checkout-form', { autoValidate: false })
    api.format({ type: 'phone', field: 'phone' })
    await flush()

    const formElement = document.getElementById('checkout-form') as HTMLFormElement
    const visible = formElement.querySelector<HTMLInputElement>('input[name="phone_displayed"]')!
    const hidden = formElement.querySelector<HTMLInputElement>(
      'input[type="hidden"][name="phone"]'
    )!

    api.setErrors(['phone'])
    expect(visible.hasAttribute('css-error')).toBe(true)

    api.clearErrors(['phone'])

    expect(visible.hasAttribute('css-error')).toBe(false)
    expect(hidden.hasAttribute('css-error')).toBe(false)
  })

  it('initial mount with autoValidate leaves the visible carrying css-error, not the hidden', async () => {
    // The mount-time `syncVisualState()` call uses
    // `getTrackedFieldNames()` which already includes both the
    // canonical and the display name. Make sure the resolution
    // path is correct: the visible is the element that ends up
    // with the attribute, the hidden is data-only.
    __setFormatterModuleForTests(phoneFormatter)
    const formElement = document.getElementById('checkout-form') as HTMLFormElement
    // Pre-populate the canonical hidden (developer scenario:
    // server-rendered hidden, visible empty, then format()
    // attaches). This is the case the bug report flagged.
    const preset = document.createElement('input')
    preset.type = 'hidden'
    preset.name = 'phone'
    preset.setAttribute('data-formatter-raw-for', 'phone')
    preset.value = '123'
    formElement.appendChild(preset)

    const api = form('checkout-form', {
      autoValidate: true,
      validators: { phone: { pattern: /^\d{10}$/ } },
    })
    api.format({ type: 'phone', field: 'phone' })
    await flush()
    api.validate()

    const visible = formElement.querySelector<HTMLInputElement>('input[name="phone_displayed"]')!
    const hidden = formElement.querySelector<HTMLInputElement>(
      'input[type="hidden"][name="phone"]'
    )!

    expect(visible.hasAttribute('css-error')).toBe(true)
    expect(hidden.hasAttribute('css-error')).toBe(false)
  })

  it('routes each validation errors from a formatted mirror to the visible field', async () => {
    __setFormatterModuleForTests(phoneFormatter)
    const api = form('checkout-form', {
      validators: {
        phone: { each: { pattern: /^\d{10}$/ } },
      },
    })
    api.format({ type: 'phone', field: 'phone' })
    await flush()

    api.setValue('phone', '123')

    const formElement = document.getElementById('checkout-form') as HTMLFormElement
    const visible = formElement.querySelector<HTMLInputElement>('input[name="phone_displayed"]')!
    const hidden = formElement.querySelector<HTMLInputElement>(
      'input[type="hidden"][name="phone"]'
    )!
    expect(visible.hasAttribute('css-error')).toBe(true)
    expect(hidden.hasAttribute('css-error')).toBe(false)
  })

  // === Regression: server pre-fill of a raw value corrupts the display ===
  // Bug report: easytrip's Blade re-render after a validation error
  // shipped `value="{{ old('birthday') }}"` carrying the canonical
  // raw Ymd (e.g. "19901212"). `@samline/formatter` v2.0.0+
  // defaults `interpretInputAs` to `'auto'`, which detects the
  // raw shape by the absence of delimiters and the digit length
  // matching the raw pattern, and segments the digits correctly.
  // The controller still injects `interpretInputAs: 'auto'`
  // explicitly for the initial pass and for mirror-source events
  // so the intent is documented in code and the behaviour is
  // robust against future formatter changes. The live input
  // listener explicitly uses display mode so user keystrokes and
  // delimiter-less full-length pastes stay in display order.
  // The same override applies to mirror-source events so
  // `setValue('birthday', '19901212')` round-trips correctly.

  // Build a formatter that mimics the peer v1.2.0+ default
  // (`interpretInputAs: 'display'`) so the test fails without
  // the `applyFormat` override and passes with it. Records every
  // call so the assertions can verify which mode was used.
  const buildRecordingDateFormatter = () => {
    const calls: Array<{
      value: string
      options: Record<string, unknown> | undefined
    }> = []
    const record = (value: unknown, options: Record<string, unknown> | undefined) => {
      calls.push({ value: String(value ?? ''), options })
    }
    // Mirrors the peer v2.0.0 `'auto'` heuristic. The default
    // date delimiter is `/`; the raw pattern for the test's
    // easTrip-style config is `['Y','m','d']` (8 digits).
    const interpretAuto = (
      digits: string,
      original: string,
      _opts: { interpretInputAs?: 'raw' | 'display' | 'auto' }
    ): 'raw' | 'display' => {
      const delimiter = '/'
      if (original.includes(delimiter)) return 'display'
      if (digits.length === 8) return 'raw'
      return 'display'
    }
    const formatter: FormatterModule = {
      format: (value, _type, options) => {
        const opts = (options ?? {}) as { interpretInputAs?: 'raw' | 'display' | 'auto' }
        record(value, options)
        const digits = String(value ?? '')
          .replace(/\D/g, '')
          .slice(0, 8)
        const interpretAs =
          opts.interpretInputAs === 'auto' || opts.interpretInputAs === undefined
            ? interpretAuto(digits, String(value ?? ''), opts)
            : opts.interpretInputAs
        if (interpretAs === 'raw') {
          // Raw Ymd → display d/m/Y (e.g. "19901212" → "12/12/1990")
          // and back to raw Ymd. Mirrors the peer's round-trip.
          if (digits.length === 8) {
            return {
              formatted: `${digits.slice(6, 8)}/${digits.slice(4, 6)}/${digits.slice(0, 4)}`,
              raw: digits,
              type: 'date',
            }
          }
          return { formatted: digits, raw: digits, type: 'date' }
        }
        // Default display d/m/Y: 8 raw digits in display order are
        // treated as day/month/year as typed (this is what produces
        // the corruption: "19901212" → "19/09/1212" via the peer).
        // Round-trip the raw by rearranging d/m/Y → Y/m/d.
        if (digits.length === 8) {
          return {
            formatted: `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4, 8)}`,
            raw: `${digits.slice(4, 8)}${digits.slice(2, 4)}${digits.slice(0, 2)}`,
            type: 'date',
          }
        }
        if (digits.length === 6) {
          return {
            formatted: `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`,
            raw: `${digits.slice(4)}${digits.slice(2, 4)}${digits.slice(0, 2)}`,
            type: 'date',
          }
        }
        return { formatted: digits, raw: digits, type: 'date' }
      },
    }
    return { formatter, calls }
  }

  it('reformats a server-pre-filled raw value into the display form on first bind', async () => {
    const { formatter, calls } = buildRecordingDateFormatter()
    __setFormatterModuleForTests(formatter)

    document.body.innerHTML = `
      <form id="birthday-form">
        <input name="birthday" value="19901212" />
      </form>
    `

    const api = form('birthday-form')
    api.format({
      type: 'date',
      field: 'birthday',
      options: {
        datePattern: ['d', 'm', 'Y'],
        delimiter: '/',
        dateRawPattern: ['Y', 'm', 'd'],
        dateRawPatternDelimiter: '',
      },
    })
    await flush()

    const formElement = document.getElementById('birthday-form') as HTMLFormElement
    const visible = formElement.querySelector<HTMLInputElement>('input[name="birthday_displayed"]')!
    const hidden = formElement.querySelector<HTMLInputElement>(
      'input[type="hidden"][name="birthday"]'
    )!

    // The raw Ymd is correctly segmented into the display form.
    expect(visible.value).toBe('12/12/1990')
    expect(hidden.value).toBe('19901212')
    expect(api.getValue('birthday')).toBe('19901212')
    expect(api.getValue('birthday_displayed')).toBe('12/12/1990')

    // The initial pass forced `interpretInputAs: 'auto'` so the
    // peer's heuristic detects the raw Ymd and segments the
    // digits correctly. (The peer defaults to 'auto' since
    // v2.0.0; the override is a defensive explicit declaration
    // of intent.)
    expect(calls).toHaveLength(1)
    expect(calls[0]?.value).toBe('19901212')
    expect(
      (calls[0]?.options as { interpretInputAs?: 'raw' | 'display' | 'auto' } | undefined)
        ?.interpretInputAs
    ).toBe('auto')
  })

  it('keeps the live input listener in display mode (does not force raw on keystrokes)', async () => {
    const { formatter, calls } = buildRecordingDateFormatter()
    __setFormatterModuleForTests(formatter)

    document.body.innerHTML = `
      <form id="birthday-form">
        <input name="birthday" />
      </form>
    `

    const api = form('birthday-form')
    api.format({
      type: 'date',
      field: 'birthday',
      options: {
        datePattern: ['d', 'm', 'Y'],
        delimiter: '/',
        dateRawPattern: ['Y', 'm', 'd'],
        dateRawPatternDelimiter: '',
      },
    })
    await flush()

    // Simulate a user keystroke in display order ("13/12/1990"
    // after editing one digit). The listener must NOT pass
    // `interpretInputAs: 'raw'` — what the user types is in
    // display order, and forcing 'raw' would scramble the digits.
    const formElement = document.getElementById('birthday-form') as HTMLFormElement
    const visible = formElement.querySelector<HTMLInputElement>('input[name="birthday_displayed"]')!
    visible.value = '13/12/1990'
    visible.dispatchEvent(new Event('input', { bubbles: true }))
    await flush()

    // The visible stays in display order, the hidden gets the Ymd.
    expect(visible.value).toBe('13/12/1990')
    expect(
      formElement.querySelector<HTMLInputElement>('input[type="hidden"][name="birthday"]')!.value
    ).toBe('19901213')

    // The listener declares the visible field's display-order
    // convention explicitly.
    const keystroke = calls[calls.length - 1]
    expect(keystroke?.value).toBe('13/12/1990')
    expect(
      (keystroke?.options as { interpretInputAs?: 'raw' | 'display' | 'auto' } | undefined)
        ?.interpretInputAs
    ).toBe('display')
  })

  it('keeps a full-length delimiter-less paste in display order', async () => {
    const { formatter, calls } = buildRecordingDateFormatter()
    __setFormatterModuleForTests(formatter)

    document.body.innerHTML = `
      <form id="paste-form">
        <input name="birthday" />
      </form>
    `

    const api = form('paste-form')
    api.format({
      type: 'date',
      field: 'birthday',
      options: {
        datePattern: ['d', 'm', 'Y'],
        delimiter: '/',
        dateRawPattern: ['Y', 'm', 'd'],
        dateRawPatternDelimiter: '',
      },
    })
    await flush()

    const formElement = document.getElementById('paste-form') as HTMLFormElement
    const visible = formElement.querySelector<HTMLInputElement>('input[name="birthday_displayed"]')!
    visible.value = '12121990'
    visible.dispatchEvent(new Event('input', { bubbles: true }))
    await flush()

    expect(visible.value).toBe('12/12/1990')
    expect(
      formElement.querySelector<HTMLInputElement>('input[type="hidden"][name="birthday"]')!.value
    ).toBe('19901212')
    expect(
      (
        calls[calls.length - 1]?.options as
          { interpretInputAs?: 'raw' | 'display' | 'auto' } | undefined
      )?.interpretInputAs
    ).toBe('display')
  })

  it('forwards the raw interpretation when setValue writes the canonical (date) name', async () => {
    const { formatter, calls } = buildRecordingDateFormatter()
    __setFormatterModuleForTests(formatter)

    document.body.innerHTML = `
      <form id="birthday-form">
        <input name="birthday" />
      </form>
    `

    const api = form('birthday-form')
    api.format({
      type: 'date',
      field: 'birthday',
      options: {
        datePattern: ['d', 'm', 'Y'],
        delimiter: '/',
        dateRawPattern: ['Y', 'm', 'd'],
        dateRawPatternDelimiter: '',
      },
    })
    await flush()

    calls.length = 0 // drop the initial pass

    // setValue('birthday', '19901212') — write the raw Ymd to the
    // canonical hidden. The handler runs from the mirror (the
    // event target is the hidden), so it must forward the raw
    // interpretation; otherwise the formatter would mis-segment
    // the raw into "19/09/1212".
    api.setValue('birthday', '19901212')

    const formElement = document.getElementById('birthday-form') as HTMLFormElement
    expect(
      formElement.querySelector<HTMLInputElement>('input[name="birthday_displayed"]')!.value
    ).toBe('12/12/1990')
    expect(
      formElement.querySelector<HTMLInputElement>('input[type="hidden"][name="birthday"]')!.value
    ).toBe('19901212')

    // The handler call from the mirror source forced
    // `interpretInputAs: 'auto'`.
    const mirrorCall = calls[calls.length - 1]
    expect(mirrorCall?.value).toBe('19901212')
    expect(
      (mirrorCall?.options as { interpretInputAs?: 'raw' | 'display' | 'auto' } | undefined)
        ?.interpretInputAs
    ).toBe('auto')
  })

  it('honours an explicit interpretInputAs set by the caller on the initial pass', async () => {
    const { formatter, calls } = buildRecordingDateFormatter()
    __setFormatterModuleForTests(formatter)

    document.body.innerHTML = `
      <form id="display-form">
        <input name="birthday" value="12/12/1990" />
      </form>
    `

    // The dev pre-rendered the visible with the display-formatted
    // value. They explicitly set `interpretInputAs: 'display'`
    // to tell the formatter "treat the initial value as display,
    // not raw". The override in `applyFormat` must respect that
    // and not clobber it with `'raw'`.
    const api = form('display-form')
    api.format({
      type: 'date',
      field: 'birthday',
      options: {
        datePattern: ['d', 'm', 'Y'],
        delimiter: '/',
        dateRawPattern: ['Y', 'm', 'd'],
        dateRawPatternDelimiter: '',
        interpretInputAs: 'display',
      },
    })
    await flush()

    const formElement = document.getElementById('display-form') as HTMLFormElement
    const visible = formElement.querySelector<HTMLInputElement>('input[name="birthday_displayed"]')!

    // Initial pass with display interpretation: the visible value
    // "12/12/1990" is passed through and the raw Ymd is extracted.
    expect(visible.value).toBe('12/12/1990')
    expect(
      formElement.querySelector<HTMLInputElement>('input[type="hidden"][name="birthday"]')!.value
    ).toBe('19901212')

    // The caller's `interpretInputAs: 'display'` is preserved
    // — the override only kicks in when the option is absent.
    expect(calls).toHaveLength(1)
    expect(
      (calls[0]?.options as { interpretInputAs?: 'raw' | 'display' | 'auto' } | undefined)
        ?.interpretInputAs
    ).toBe('display')
  })

  it('uses display interpretation when re-binding a visible value', async () => {
    const { formatter, calls } = buildRecordingDateFormatter()
    __setFormatterModuleForTests(formatter)

    document.body.innerHTML = `
      <form id="rebinding-form">
        <input name="birthday" value="12/12/1990" />
      </form>
    `

    const api = form('rebinding-form')
    api.format({
      type: 'date',
      field: 'birthday',
      options: {
        datePattern: ['d', 'm', 'Y'],
        delimiter: '/',
        dateRawPattern: ['Y', 'm', 'd'],
        dateRawPatternDelimiter: '',
      },
    })
    await flush()

    calls.length = 0

    // Re-call format() with a fresh options object. The
    // re-bind path runs the formatter on the current visible value,
    // so it declares display interpretation unless the caller chose
    // a mode explicitly.
    api.format({
      type: 'date',
      field: 'birthday',
      options: {
        datePattern: ['d', 'm', 'Y'],
        delimiter: '/',
        dateRawPattern: ['Y', 'm', 'd'],
        dateRawPatternDelimiter: '',
      },
    })
    await flush()

    // The re-bind call identifies its value as display-order input.
    expect(calls.length).toBeGreaterThan(0)
    const reBindCall = calls[calls.length - 1]
    expect(
      (reBindCall?.options as { interpretInputAs?: 'raw' | 'display' } | undefined)
        ?.interpretInputAs
    ).toBe('display')
  })
})
