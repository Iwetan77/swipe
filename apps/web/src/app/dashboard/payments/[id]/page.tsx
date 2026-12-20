import type { Metadata } from 'next'
import { Payment } from './payment'

export const metadata: Metadata = { title: 'Payment' }

export default async function PaymentPage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params
  return <Payment id={id} />
}
