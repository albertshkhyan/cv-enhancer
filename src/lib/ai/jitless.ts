import { z } from 'zod'

// Zod probes `new Function` when a schema is built, to compile fast validators. The site's Content-Security-Policy
// forbids eval, so turn that off before any schema module loads: import this file first.
z.config({ jitless: true })
