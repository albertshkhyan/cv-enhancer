import { guarded, handleLogout } from '../../server/hosted/handlers.js'
import { productionDeps } from '../../server/hosted/deps.js'

export const POST = (request: Request) => guarded(handleLogout)(request, productionDeps())
