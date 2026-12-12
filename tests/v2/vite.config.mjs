// Port de données réservé au build jetable de la recette hors ligne.
import { mergeConfig } from 'vite'
import base from '../../vite.config.ts'
export default (env) =>
  mergeConfig(base(env), {
    plugins: [
      {
        name: 'offline-access',
        enforce: 'pre',
        load(id) {
          if (id.endsWith('/src/engine/access.ts')) return 'export const networkAccess = window.testAccess'
        },
      },
    ],
  })
