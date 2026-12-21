import type { Metadata } from 'next'
import './settings.css'
import { Settings } from './settings'

export const metadata: Metadata = { title: 'Settings' }

export default function SettingsPage() {
  return <Settings />
}
