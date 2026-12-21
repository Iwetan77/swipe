import type { Metadata } from 'next'
import '../keys.css'
import { KeyDetail } from './key'

export const metadata: Metadata = { title: 'Key' }

export default async function KeyPage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params
  return <KeyDetail id={id} />
}
