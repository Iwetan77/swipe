import type { Metadata } from 'next'
import { ShopAddMoney } from './add'

export const metadata: Metadata = { title: 'Add money' }

export default function Page() {
  return <ShopAddMoney />
}
