// Imported first by every script, so .env is loaded before any module reads process.env.
import { existsSync } from 'node:fs'

if (existsSync('.env')) process.loadEnvFile('.env')
