import type { Metadata } from 'next'
import { Start } from './start'

export const metadata: Metadata = { title: 'Set up' }

export default function StartPage() {
  return <Start />
}
