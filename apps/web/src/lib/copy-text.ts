/**
 * Copy to the clipboard. Some in-app browsers, and plain http on a phone, refuse the modern way, so
 * the old one is tried too. False when neither worked.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    const box = document.createElement('textarea')
    box.value = text
    box.readOnly = true
    box.style.cssText = 'position:fixed;top:0;opacity:0'
    document.body.append(box)
    box.select()
    try {
      return document.execCommand('copy')
    } catch {
      return false
    } finally {
      box.remove()
    }
  }
}
