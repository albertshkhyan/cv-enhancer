import { guarded, handleCallback } from '../../server/hosted/handlers.js'
import { productionDeps } from '../../server/hosted/deps.js'

export const GET = (request: Request) => guarded(handleCallback)(request, productionDeps())
