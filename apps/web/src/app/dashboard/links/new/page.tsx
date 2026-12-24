import type { Metadata } from 'next'
import '../../invoices/invoices.css'
import '../links.css'
import { NewLink } from './new-link'

export const metadata: Metadata = { title: 'New payment link' }

export default function NewLinkPage() {
  return <NewLink />
}
