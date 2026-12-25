import { Icon } from '@swipe/ui'
import { grouped } from '@/lib/format'
import { CopyValue } from './copy'
import { Qr } from './qr'
import './add-money.css'

/** Where to send a coin and how much of it. The one thing nobody can undo is the wrong network. */
export function SendCoin({
  coin,
  address,
  memo,
  send,
}: {
  coin: { symbol: string; chain: string }
  address: string
  memo?: string | null
  send: string
}) {
  return (
    <>
      <p className="addm-net">
        <Icon name="shield" size={18} />
        Only {coin.symbol} on {coin.chain}. Anything else is lost.
      </p>
      <Qr value={address} label="QR code of the address to send to" size={176} />
      <CopyValue label={`${coin.chain} address`} value={address} />
      {memo ? <CopyValue label="Memo (needed)" value={memo} /> : null}
      <CopyValue label="Amount" value={send} display={`${grouped(send)} ${coin.symbol}`} />
    </>
  )
}
