import { cp } from 'node:fs/promises'
await cp('hosting/demo', 'dist/client/demo', { recursive: true })
