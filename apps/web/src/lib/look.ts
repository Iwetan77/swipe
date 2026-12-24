/** Light or dark, chosen in Settings and kept on this device. */
export type Look = 'light' | 'dark'

const SAVED = 'swipe.look'
const BAR = { light: '#fff1de', dark: '#1a1410' } as const

/** The look this page is in now. */
export const lookNow = (): Look =>
  document.documentElement.dataset.look === 'dark' ? 'dark' : 'light'

/** Change the look now, and for every visit after this one. */
export function setLook(look: Look) {
  if (look === 'dark') document.documentElement.dataset.look = 'dark'
  else delete document.documentElement.dataset.look
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', BAR[look])
  try {
    localStorage.setItem(SAVED, look)
  } catch {
    // Storage is off: the choice lasts until the page closes.
  }
}

/** Put the saved look on before anything is drawn. */
export const LOOK_SCRIPT = `try{if(localStorage.getItem('${SAVED}')==='dark'){document.documentElement.dataset.look='dark';var m=document.querySelector('meta[name="theme-color"]');if(m)m.content='${BAR.dark}'}}catch(e){}`
