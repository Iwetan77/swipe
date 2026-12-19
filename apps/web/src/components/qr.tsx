'use client'

import QRCode from 'qrcode'
import { useEffect, useState } from 'react'

/** A QR code drawn as SVG, dark modules in card blue on paper. */
export function Qr({ value, label, size = 200 }: { value: string; label: string; size?: number }) {
  const [svg, setSvg] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    QRCode.toString(value, {
      type: 'svg',
      margin: 1,
      errorCorrectionLevel: 'M',
      color: { dark: '#10153AFF', light: '#00000000' },
    }).then((s) => live && setSvg(s))
    return () => {
      live = false
    }
  }, [value])
  return (
    <div
      className="qr"
      role="img"
      aria-label={label}
      style={{ width: size, height: size }}
      // biome-ignore lint/security/noDangerouslySetInnerHtml: SVG generated locally by qrcode from our own URL.
      dangerouslySetInnerHTML={svg ? { __html: svg } : undefined}
    />
  )
}
