import type { Metadata } from 'next'
import './links.css'
import { Links } from './links'

export const metadata: Metadata = { title: 'Payment links' }

export default function LinksPage() {
  return <Links />
}
