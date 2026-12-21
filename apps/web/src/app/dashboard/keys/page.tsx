import type { Metadata } from 'next'
import { Keys } from './keys'
import './keys.css'

export const metadata: Metadata = { title: 'Keys' }

export default function KeysPage() {
  return <Keys />
}
